import { ipcMain, BrowserWindow, app } from 'electron';
import { resolveForPlayback } from './resolver';
import { getLyrics } from './providers/lyrics';
import { LYRICS_SOURCES } from './providers/lyricsSources';
import { ensureLibraryLoaded, getLibrary, patchLibrary } from './library';
import { probeAddon } from './addons';
import { detectAtmos } from './atmos';
import type { AddonRef } from '../shared/addons';
import {
  openAuthWindow,
  signOut,
  storedAccount,
  storedCookie,
  saveAccount,
  clearStoredAuth,
  refreshStoredCookie
} from './providers/auth';
import { fetchHomeMore, fetchHomePage, fetchRadio, getCollectionPage, getPlaylistTracks, getPlaylistPreview, getMoods, getMoodPlaylist, isSignedIn, getSearchSuggestions, lookupVideoMetadata, probeSession, resetFeedSession, searchEverything, streamCache } from './providers/youtube';
import { runAnalysis, getAnalysis } from './analysis/analyzer';
import { resolveImportLink, removeImportedPlaylist } from './importService';
import {
  startImportDownload,
  cancelImportDownload,
  removeImportedFiles,
  openImportedFolder
} from './importedDownloads';
import { checkForUpdate, installUpdate } from './updater';
import { cacheImage, fetchImageDataUrl } from './imgdata';
import { safeNetFetch } from './safeNet';
import { withTrustedSenderGuard } from './trustedSender';
import { openExternalHttps } from './windowGuards';
import { logError, mainLog } from './log';
import { setMediaToolbarState, setNowPlaying } from './taskbar';
import type { Track } from '../shared/types';
import type { FeedItem, FeedSection, MoodItem } from '../shared/feed';

/** Background analysis downloads must never hang the automix gate. */
const OPUS_FETCH_TIMEOUT_MS = 20_000;

export function registerIpc() {
  // Every channel registered below refuses senders that are not the main
  // window (see trustedSender.ts) — the bridge is main-only by construction.
  withTrustedSenderGuard(() => {
  /**
   * Session probing is expensive (a fresh Innertube per call) and every renderer
   * reload asks. Cache the verdict briefly, and never wipe the stored bundle on
   * a single negative — a transient network blip used to sign the user out.
   * Three consecutive negatives is a genuinely dead session.
   */
  let sessionCache: { ok: boolean; ts: number } | null = null;
  let invalidStrikes = 0;
  const SESSION_TTL = 5 * 60 * 1000;
  // Moods and their first playlist are account-scoped and slow (a category
  // browse is ~1 MB), so keep both for the session. Auth changes clear them.
  let moodCache: { key: string; items: MoodItem[]; ts: number } | null = null;
  // A browse that started before a sign-in/out must never populate the next
  // account's cache. The epoch makes every in-flight mood result disposable.
  let authEpoch = 0;
  const moodPlaylistCache = new Map<string, FeedItem | null>();
  // An impatient double-click used to fire the same ~1 MB browse twice.
  const moodPlaylistPending = new Map<string, Promise<FeedItem | null>>();
  const MOOD_TTL = 6 * 60 * 60 * 1000;

  ipcMain.handle('wavy:auth:status', async () => {
    // A captured bundle outlives the Google session inside it. Prefer the live
    // partition (cookies rotate server-side), then fall back to the stored blob.
    const live = await refreshStoredCookie().catch(() => null);
    const cookie = live ?? storedCookie();
    if (!cookie) {
      invalidStrikes = 0;
      sessionCache = null;
      return { authed: false, account: null };
    }
    if (!sessionCache || Date.now() - sessionCache.ts > SESSION_TTL) {
      const verdict = await probeSession(cookie).catch(() => 'unknown' as const);
      if (verdict === 'unknown') {
        // Offline or YouTube unreachable: never sign someone out over a blip.
        sessionCache = { ok: true, ts: Date.now() };
        return { authed: true, account: storedAccount() ?? null };
      }
      sessionCache = { ok: verdict === 'valid', ts: Date.now() };
      if (verdict === 'valid') {
        invalidStrikes = 0;
      } else {
        invalidStrikes++;
        mainLog('auth', `session rejected by YouTube (strike ${invalidStrikes}/3)`);
        if (invalidStrikes >= 3) {
          mainLog('auth', 'clearing stored session after three rejections');
          clearStoredAuth();
          sessionCache = null;
          invalidStrikes = 0;
        }
        // A bundle YouTube refuses is not a connection. Saying it is was how
        // a broken sign-in ended up showing Disconnect over an empty app.
        return { authed: false, account: null };
      }
    } else if (!sessionCache.ok) {
      return { authed: false, account: null };
    }
    let account = storedAccount() ?? null;
    if (!account) {
      try {
        const { getClientAccountInfo } = await import('./providers/youtube');
        account = await getClientAccountInfo();
        saveAccount(account);
      } catch {
        account = null;
      }
    }
    return { authed: true, account };
  });

  ipcMain.handle('wavy:auth:connect', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const done = await new Promise<boolean>((resolve) => {
      // the window only reports success once youtube.com has accepted the
      // captured bundle — a Google cookie alone is not a YouTube session
      void openAuthWindow(resolve, probeSession);
    });
    // a fresh session invalidates any cached probe verdict
    sessionCache = null;
    invalidStrikes = 0;
    if (!done) return { authed: false, account: null };
    // the feed is account-scoped — drop the paged session and the cache
    authEpoch++;
    feedCache = null;
    moodCache = null;
    moodPlaylistCache.clear();
    moodPlaylistPending.clear();
    resetFeedSession();
    // after cookies are captured, pull the account profile through YouTube Music
    let account: { name: string; email: string; thumb: string } | null = null;
    try {
      const client = await (await import('./providers/youtube')).getClientAccountInfo();
      account = client;
    } catch {
      account = null;
    }
    saveAccount(account);
    void win?.webContents.send('wavy:auth-changed', { authed: true, account });
    return { authed: true, account };
  });

  ipcMain.handle('wavy:auth:disconnect', async (e) => {
    // Invalidate mood requests before the cookies change, not after.
    authEpoch++;
    await signOut();
    feedCache = null;
    moodCache = null;
    moodPlaylistCache.clear();
    moodPlaylistPending.clear();
    void e.sender.send('wavy:auth-changed', { authed: false, account: null });
    return { authed: false, account: null };
  });

  // home feed cache — the renderer reloads / re-mounts often and the feed is a
  // multi-second crawl; 5 minutes keyed by auth state keeps it instant. The
  // paged session (continuations, dedupe) lives in main across calls.
  let feedCache: { key: string; sections: FeedSection[]; ts: number } | null = null;
  const FEED_TTL = 5 * 60 * 1000;

  /** One crawl, with the failure written down — the renderer only ever shows
   *  a generic banner, so without this a broken feed leaves nothing to debug. */
  async function loadFeed(): Promise<FeedSection[]> {
    resetFeedSession();
    try {
      const page = await fetchHomePage();
      return page.shelves;
    } catch (err) {
      logError('home-feed', err);
      throw err;
    }
  }

  async function fetchFeedCached(): Promise<FeedSection[]> {
    const key = isSignedIn() ? 'authed' : 'anon';
    if (feedCache && feedCache.key === key && Date.now() - feedCache.ts < FEED_TTL) {
      return feedCache.sections;
    }
    const sections = await loadFeed();
    feedCache = { key, sections, ts: Date.now() };
    return sections;
  }

  ipcMain.handle('wavy:homefeed', () => fetchFeedCached());
  ipcMain.handle('wavy:homefeed:more', () => fetchHomeMore());
  ipcMain.handle('wavy:homefeed:refresh', async () => {
    feedCache = null;
    const sections = await loadFeed();
    feedCache = { key: isSignedIn() ? 'authed' : 'anon', sections, ts: Date.now() };
    return sections;
  });
  ipcMain.handle('wavy:suggestions', (_e, q: string) => getSearchSuggestions(String(q ?? '')));
  ipcMain.handle('wavy:playlist', (_e, playlistId: string) => getPlaylistTracks(String(playlistId ?? '')));
  // first page only — the hero/row need the opening songs, not a 100-track crawl
  ipcMain.handle('wavy:playlist:preview', (_e, playlistId: string, limit?: number) =>
    getPlaylistPreview(String(playlistId ?? ''), Number(limit) || 16)
  );
  ipcMain.handle('wavy:moods', async () => {
    const epoch = authEpoch;
    const key = isSignedIn() ? 'authed' : 'anon';
    if (moodCache && moodCache.key === key && Date.now() - moodCache.ts < MOOD_TTL) {
      return moodCache.items;
    }
    try {
      const items = await getMoods();
      // The account changed while Explore was loading; this row belongs to
      // nobody in the current session.
      if (epoch !== authEpoch) return [];
      moodCache = { key, items, ts: Date.now() };
      return items;
    } catch (err) {
      logError('moods', err);
      throw err;
    }
  });
  ipcMain.handle('wavy:mood-playlist', async (_e, browseId: string, params: string) => {
    // The first playlist a mood opens can be personalised; never hand one
    // account the playlist cached for another.
    const epoch = authEpoch;
    const key = `${epoch}|${isSignedIn() ? 'authed' : 'anon'}|${browseId}|${params}`;
    if (moodPlaylistCache.has(key)) return moodPlaylistCache.get(key) ?? null;
    const pending = moodPlaylistPending.get(key);
    if (pending) return pending;
    const request = getMoodPlaylist(String(browseId ?? ''), String(params ?? ''))
      .then((item) => {
        if (epoch !== authEpoch) return null;
        moodPlaylistCache.set(key, item);
        return item;
      })
      .finally(() => {
        if (moodPlaylistPending.get(key) === request) moodPlaylistPending.delete(key);
      });
    moodPlaylistPending.set(key, request);
    return request;
  });
  // album / playlist / artist page in one shape — the renderer never guesses
  ipcMain.handle('wavy:collection', (_e, id: string) => getCollectionPage(String(id ?? '')));

  // the signed-in user's own music library — playlists, and the account's likes
  ipcMain.handle('wavy:account:playlists', async () => {
    const { getAccountPlaylists } = await import('./providers/youtube');
    return getAccountPlaylists();
  });
  ipcMain.handle('wavy:account:liked', async () => {
    const { fetchLikedTracks } = await import('./providers/youtube');
    return fetchLikedTracks();
  });
  ipcMain.handle('wavy:account:like', async (_e, videoId: string, liked: boolean) => {
    const { setRemoteLike } = await import('./providers/youtube');
    return setRemoteLike(String(videoId ?? ''), !!liked);
  });
  ipcMain.handle('wavy:account:playlist-add', async (_e, playlistId: string, videoId: string) => {
    const { addTrackToPlaylist } = await import('./providers/youtube');
    return addTrackToPlaylist(String(playlistId ?? ''), String(videoId ?? ''));
  });


  ipcMain.handle('wavy:search', (_e, query: string) => searchEverything(String(query ?? '').trim()));
  ipcMain.handle('wavy:radio', (_e, videoId: string) => fetchRadio(String(videoId ?? '')));

  // downloads the small YouTube opus stream bytes for [videoId] (3-5 MB) —
  // never the lossless file (15-30 MB) the user is hearing, and never an
  // alternate source: Monochrome throttles bursts with 429. Analysis is
  // best-effort, so the whole fetch is bounded and force-re-resolves once.
  ipcMain.handle('wavy:opus-bytes', async (_e, videoId: string) => {
    const id = String(videoId ?? '');
    const { getStream } = await import('./providers/youtube');
    for (let attempt = 0; attempt < 2; attempt++) {
      // force on retry: a cached URL may be stale (QUIC errors, expired sig)
      const stream = await getStream(id, attempt > 0).catch(() => null);
      if (!stream?.url) continue;
      // A cached entry may point at an alternate source — analysis wants the
      // YouTube stream. Check the cached *source*, not the host: the lossless
      // pool spans a rotating set of community domains, so a hostname pattern
      // let a 15–30 MB FLAC through instead of the ~4 MB opus file.
      const cached = streamCache.get(id);
      if (cached?.source && cached.source !== 'youtube') {
        console.log(`[wavy] opus-bytes ${id}: skipping ${cached.source} stream`);
        continue;
      }
      try {
        const res = await safeNetFetch(stream.url, { signal: AbortSignal.timeout(OPUS_FETCH_TIMEOUT_MS) });
        if (!res.ok) {
          console.warn(`[wavy] opus-bytes ${id} attempt ${attempt + 1}: HTTP ${res.status}`);
          continue;
        }
        return await res.arrayBuffer();
      } catch (err) {
        console.warn(
          `[wavy] opus-bytes ${id} attempt ${attempt + 1} failed:`,
          String(err).slice(0, 120)
        );
      }
    }
    return null;
  });

  // automix analysis: the renderer decodes (Chromium handles every codec) and
  // ships mono PCM; the analysis runs in a worker so main keeps serving audio
  // (cached to disk so it's a one-time cost per videoId)
  ipcMain.handle(
    'wavy:analysis',
    async (
      _e,
      input: { videoId: string; pcm: Float32Array; sampleRate: number; durationSec?: number }
    ) => {
      const pcm = Float32Array.from(input.pcm ?? []);
      const rate = Number(input.sampleRate ?? 0);
      // Bound the work per call: a 15-minute mono track at 44.1 kHz is
      // ~40M samples; anything beyond that, an implausible rate, or a
      // malformed id is refused rather than analysed.
      const MAX_PCM_SAMPLES = 44_100 * 60 * 15;
      const videoId = String(input.videoId ?? '');
      if (!pcm.length || !(rate >= 8_000 && rate <= 192_000) || pcm.length > MAX_PCM_SAMPLES) return null;
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(videoId)) return null;
      const rawDur = Number(input.durationSec ?? NaN);
      const dur = Number.isFinite(rawDur) && rawDur > 0 ? Math.min(rawDur, 900) : pcm.length / rate;
      return runAnalysis(videoId, pcm, rate, dur);
    }
  );
  ipcMain.handle('wavy:analysis:get', (_e, videoId: string) => getAnalysis(String(videoId ?? '')));

  ipcMain.handle(
    'wavy:resolve',
    (
      _e,
      input: { videoId: string; source?: string; title?: string; author?: string; album?: string; duration?: number }
    ) =>
      resolveForPlayback(
        String(input?.videoId ?? ''),
        input?.title
          ? {
              videoId: String(input?.videoId ?? ''),
              title: input.title,
              author: input?.author ?? '',
              album: input?.album,
              duration: input?.duration
            }
          : null,
        input?.source ?? 'auto'
      )
  );

  // A few source rows (mostly station tails) arrive without a duration, which
  // left blank times in Recent. Resolve those ids lazily, four at a time, and
  // keep the answers for the rest of the session.
  const durationCache = new Map<string, number>();
  const durationJobs = new Map<string, Promise<number | null>>();
  function lookupDuration(videoId: string): Promise<number | null> {
    const cached = durationCache.get(videoId);
    if (cached) return Promise.resolve(cached);
    const pending = durationJobs.get(videoId);
    if (pending) return pending;
    const job = lookupVideoMetadata(videoId)
      .then((meta) => {
        const seconds = Math.round(Number(meta?.duration));
        if (Number.isFinite(seconds) && seconds > 0) {
          durationCache.set(videoId, seconds);
          return seconds;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => durationJobs.delete(videoId));
    durationJobs.set(videoId, job);
    return job;
  }
  ipcMain.handle('wavy:track-durations', async (_e, videoIds: string[]) => {
    const ids = [...new Set((Array.isArray(videoIds) ? videoIds : []).map((id) => String(id ?? '')).filter(Boolean))].slice(0, 24);
    const out: Record<string, number> = {};
    for (let at = 0; at < ids.length; at += 4) {
      const batch = ids.slice(at, at + 4);
      const found = await Promise.all(batch.map(async (id) => [id, await lookupDuration(id)] as const));
      for (const [id, seconds] of found) {
        if (seconds) out[id] = seconds;
      }
    }
    return out;
  });

  /**
   * Backfill track metadata for rows that were stored incomplete — a saved
   * recent or a restored queue entry whose artist was dropped at ingest time
   * shows no byline until something re-supplies it. Same cache discipline as
   * durations: four at a time, kept for the session.
   */
  const metaCache = new Map<string, { title?: string; author?: string; album?: string; duration?: number }>();
  const metaJobs = new Map<string, Promise<{ title?: string; author?: string; album?: string; duration?: number } | null>>();
  ipcMain.handle('wavy:track-meta', async (_e, videoIds: string[]) => {
    const ids = [...new Set((Array.isArray(videoIds) ? videoIds : []).map((id) => String(id ?? '')).filter(Boolean))].slice(0, 24);
    const out: Record<string, { title?: string; author?: string; album?: string; duration?: number }> = {};
    const one = (videoId: string) => {
      const hit = metaCache.get(videoId);
      if (hit) return Promise.resolve(hit);
      const pending = metaJobs.get(videoId);
      if (pending) return pending;
      const job = lookupVideoMetadata(videoId)
        .then((meta) => {
          if (meta) metaCache.set(videoId, meta);
          return meta;
        })
        .catch(() => null)
        .finally(() => metaJobs.delete(videoId));
      metaJobs.set(videoId, job);
      return job;
    };
    for (let at = 0; at < ids.length; at += 4) {
      const batch = ids.slice(at, at + 4);
      const found = await Promise.all(batch.map(async (id) => [id, await one(id)] as const));
      for (const [id, meta] of found) {
        if (meta) out[id] = meta;
      }
    }
    return out;
  });

  ipcMain.handle('wavy:providers', () =>
    LYRICS_SOURCES.map((s) => ({ id: s.id, name: s.name, wordLevel: s.wordLevel, note: s.note }))
  );

  ipcMain.handle(
    'wavy:lyrics',
    (
      _e,
      input: {
        videoId: string;
        title: string;
        author: string;
        album?: string;
        duration?: number;
        provider?: string;
        apiKey?: string;
      }
    ) =>
      getLyrics(
        input,
        input.provider ?? 'auto',
        typeof input.apiKey === 'string' ? input.apiKey.trim().slice(0, 256) : undefined
      )
  );

  ipcMain.handle('wavy:library:get', () => {
    // once per session — reloading here would revert patches still inside
    // patchLibrary's debounce window (see ensureLibraryLoaded)
    ensureLibraryLoaded();
    return getLibrary();
  });

  ipcMain.handle(
    'wavy:library:patch',
    (_e, patch: { recents?: Track[]; likes?: Record<string, boolean>; session?: { queue: Track[]; index: number } | null; settings?: { streamSource?: string; losslessBase?: string; addons?: AddonRef[] } }) =>
      patchLibrary(patch)
  );

  // Library → Import Your Music: a pasted YouTube Music / Spotify link becomes
  // a stored playlist of playable (audio-only) tracks; the download handlers
  // save those tracks' audio files for offline playback.
  ipcMain.handle('wavy:import:add', (_e, url: string) => resolveImportLink(String(url ?? '')));
  ipcMain.handle('wavy:import:download', (_e, playlistId: string, videoIds?: string[]) =>
    startImportDownload(
      String(playlistId ?? ''),
      Array.isArray(videoIds) ? videoIds.map((v) => String(v ?? '')).filter(Boolean) : undefined
    )
  );
  ipcMain.handle('wavy:import:download-cancel', (_e, playlistId: string) =>
    cancelImportDownload(String(playlistId ?? ''))
  );
  ipcMain.handle('wavy:import:remove', async (_e, playlistId: string) => {
    const id = String(playlistId ?? '');
    await removeImportedFiles(id);
    return removeImportedPlaylist(id);
  });
  ipcMain.handle('wavy:import:open-folder', (_e, playlistId: string) =>
    openImportedFolder(String(playlistId ?? ''))
  );

  // vet a pasted manifest before it reaches the library, so a bad address is a
  // sentence in Settings instead of a silent miss at playback
  ipcMain.handle('wavy:addon:probe', (_e, address: string) => probeAddon(String(address ?? '')));
  ipcMain.handle('wavy:atmos:status', () => detectAtmos());

  // CORS-proof image bytes for canvas color extraction — proxied through main
  // (re-insertion LRU: clearing wholesale used to evict the art on screen)
  const imgCache = new Map<string, string>();
  ipcMain.handle('wavy:imgdata', async (_e, url: string) => {
    const key = String(url ?? '');
    const hit = imgCache.get(key);
    if (hit) {
      imgCache.delete(key);
      imgCache.set(key, hit);
      return hit;
    }
    // Policy (allowlisted artwork hosts, https only, capped, magic-byte
    // sniffed, redirects re-checked) lives in imgdata.ts — this handler is
    // only the bounded cache.
    const dataUrl = await fetchImageDataUrl(key);
    cacheImage(imgCache, key, dataUrl);
    return dataUrl;
  });

  ipcMain.handle('wavy:window:maximized', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    return win ? win.isMaximized() : false;
  });

  ipcMain.on('wavy:window', (e, action: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (action === 'minimize') {
      win.minimize();
    } else if (action === 'maximize') {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else if (action === 'close') {
      win.close();
    }
  });

  // the renderer reports play/pause so the Windows taskbar thumbnail buttons can
  // show the right glyph in the middle of the row
  ipcMain.on('wavy:media-state', (_e, playing: boolean) => {
    setMediaToolbarState(!!playing);
  });

  // what is playing, in short — the name the taskbar preview and Alt-Tab show
  // for the window instead of a second "Wavy"
  ipcMain.on('wavy:now-playing', (_e, info: { title?: string; author?: string } | null) => {
    setNowPlaying(info);
  });

  // updater actions from the sidebar / settings
  ipcMain.handle('wavy:app:version', () => app.getVersion());
  ipcMain.handle('wavy:updater:check', () => checkForUpdate());
  ipcMain.on('wavy:updater:install', () => installUpdate());
  // the update popup's "view on GitHub" link lands here: https only, so a
  // compromised renderer can never ask the shell to open file:// or smb://
  ipcMain.on('wavy:open-external', (_e, url: unknown) => {
    if (typeof url === 'string') openExternalHttps(url);
  });
  });
}
