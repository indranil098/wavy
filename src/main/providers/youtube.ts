import { Innertube, Platform } from 'youtubei.js';
import type { Track, QualityInfo, StreamInfo } from '../../shared/types';
import { widestThumb, upscaleThumb, type ThumbLike } from '../../shared/thumbs';
import { pickKind, textOf, type FeedItem, type FeedSection, type MoodItem } from '../../shared/feed';
import { mintContentPot } from './poToken';
import { playerEvalShim } from './playerEval';
import { storedCookie } from './auth';
import { likeRequest } from '../../shared/like';
import { scoreVersion, versionQueries, type VersionTarget } from '../../shared/audioVersion';
import { getLibrary, forgetAudioVersion, setAudioVersion, audioMissIsFresh, rememberAudioMiss } from '../library';
import { logError, mainLog } from '../log';
import {
  collectFeedSections,
  firstThumbList,
  flattenShelves,
  headerFrom,
  mapSearchItem,
  mapSongRows,
  panelCandidate,
  parseClock,
  pickBestAudio,
  qualityFrom,
  sectionsFrom,
  trackFromRow,
  type AudioFormat,
  type FeedSession,
  type MusicVideoConfigs,
  type PageHeader,
  type RawRow,
  type SearchItem,
  type SearchResults
} from './youtubeParse';

export type { SearchItem, SearchResults } from './youtubeParse';

// youtube.js (v18) requires a JS evaluator for deciphering stream URLs.
// The extracted player script is remote code: it runs in an isolated vm
// context with code generation disabled (see playerEval.ts), never with
// main-process privileges.
(Platform.shim as { eval: unknown }).eval = playerEvalShim;

let yt: Innertube | null = null;
let ytAuthed: Innertube | null = null;
let authedWith: string | null = null;

export async function getClient(): Promise<Innertube> {
  // signed-in client (account home feed, history, playlists) — rebuilt if cookies change
  const cookie = storedCookie();
  if (cookie) {
    if (!ytAuthed || authedWith !== cookie.slice(0, 64)) {
      ytAuthed = await Innertube.create({ cookie });
      authedWith = cookie.slice(0, 64);
    }
    return ytAuthed;
  }
  ytAuthed = null;
  if (!yt) {
    yt = await Innertube.create();
  }
  return yt;
}

export function isSignedIn(): boolean {
  return !!storedCookie();
}

/**
 * Ask YouTube whether the stored cookie is still a live session.
 *
 * A bare `account_menu` call is NOT a valid probe: without SAPISIDHASH the
 * server answers `logged_in:"0"` even for a perfectly good session, so using
 * it as the check signed the user out on every launch. youtubei.js builds the
 * proper authenticated context, so trust its session flag instead.
 */
export async function probeSession(
  cookieOverride?: string
): Promise<'valid' | 'invalid' | 'unknown'> {
  const cookie = cookieOverride ?? storedCookie();
  if (!cookie) return 'invalid';
  try {
    const client = await Innertube.create({ cookie });
    return client.session.logged_in ? 'valid' : 'invalid';
  } catch (err) {
    // Could not reach YouTube (offline, 429, a captcha wall): the session may
    // still be fine, so this must not sign anyone out on its own.
    mainLog('auth', `session probe failed: ${String(err).slice(0, 160)}`);
    return 'unknown';
  }
}

export async function isSessionValid(cookieOverride?: string): Promise<boolean> {
  return (await probeSession(cookieOverride)) === 'valid';
}

/** Best-effort account profile via YouTube Music itself (only when signed in). */
export async function getClientAccountInfo(): Promise<{ name: string; email: string; thumb: string } | null> {
  const cookie = storedCookie();
  if (!cookie) return null;
  try {
    const client = await getClient();
    // AccountInfo exposes `contents` → AccountItemSection.contents[AccountItem];
    // the profile lives on snake_case object fields, not `name`/`thumbnail`.
    const info = (await client.account.getInfo()) as unknown as {
      contents?: {
        contents?: Array<{
          account_name?: { toString(): string };
          account_byline?: { toString(): string };
          account_photo?: Array<{ url?: string; width?: number }>;
        }>;
      };
    };
    const item = info.contents?.contents?.find((c) => c.account_name);
    const name = item?.account_name?.toString?.()?.trim();
    if (name) {
      const photo = widestThumb(item?.account_photo);
      return {
        name,
        email: item?.account_byline?.toString?.()?.trim() ?? '',
        // account photos arrive as s48/s88 variants — request a crisp size
        thumb: upscaleThumb(photo) ?? ''
      };
    }
    console.warn('[wavy] account getInfo had no AccountItem; using account_menu');
  } catch (err) {
    console.error('[wavy] account info failed:', String(err).slice(0, 120));
  }
  return accountInfoFromClient();
}

/**
 * Fallback: call the InnerTube account menu through an authenticated client.
 * A raw fetch with a bare Cookie header is rejected (no SAPISIDHASH), so the
 * request has to go through youtubei.js, which signs it properly.
 */
async function accountInfoFromClient(): Promise<{ name: string; email: string; thumb: string } | null> {
  try {
    const client = await getClient();
    if (!client.session.logged_in) return null;
    const response = (await client.actions.execute('/account/account_menu', {
      client: 'WEB_REMIX',
      parse: false
    } as never)) as unknown;
    const header = findKey(response, 'activeAccountHeaderRenderer') as
      | {
          accountName?: { runs?: Array<{ text?: string }> };
          email?: { runs?: Array<{ text?: string }> };
          accountPhoto?: { thumbnails?: Array<{ url?: string; width?: number }> };
        }
      | undefined;
    const name = header?.accountName?.runs?.[0]?.text?.trim();
    if (!name) return null;
    const photo = widestThumb(header?.accountPhoto?.thumbnails);
    return {
      name,
      email: header?.email?.runs?.[0]?.text?.trim() ?? '',
      thumb: upscaleThumb(photo) ?? ''
    };
  } catch (err) {
    console.warn('[wavy] account menu failed:', String(err).slice(0, 120));
    return null;
  }
}

/** Depth-limited search for the first object carrying `key`. */
function findKey(node: unknown, key: string, depth = 0): unknown {
  if (!node || typeof node !== 'object' || depth > 12) return undefined;
  if (Array.isArray(node)) {
    for (const v of node) {
      const hit = findKey(v, key, depth + 1);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  const obj = node as Record<string, unknown>;
  if (key in obj) return obj[key];
  for (const v of Object.values(obj)) {
    const hit = findKey(v, key, depth + 1);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

// ---------------------------------------------------------------- search


const SEARCH_CAP = 20;

/**
 * Full search mapped into kinds — BitChord's grouped results. Videos and
 * podcasts never map (audio-only app); every kind is capped.
 */
export async function searchEverything(query: string): Promise<SearchResults> {
  if (!query.trim()) return { top: [], songs: [], albums: [], artists: [], playlists: [] };
  const client = await getClient();
  const res = await client.music.search(query);
  const out: SearchResults = { top: [], songs: [], albums: [], artists: [], playlists: [] };
  const seen = new Set<string>();
  const add = (item: SearchItem) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    if (item.kind === 'artist') out.artists.push(item);
    else if (item.kind === 'album') out.albums.push(item);
    else if (item.kind === 'playlist') out.playlists.push(item);
    else out.songs.push(item);
  };
  for (const shelf of flattenShelves(res as never)) {
    // MusicCardShelf is YouTube's "Top result" card — its title/subtitle name the kind
    if (shelf.type === 'MusicCardShelf') {
      const card = shelf.contents as unknown as Array<Record<string, unknown>>;
      const cardNode = (shelf as unknown as {
        on_tap?: { payload?: { videoId?: string } };
        navigation_endpoint?: { payload?: { videoId?: string; browseId?: string } };
      });
      const videoId = cardNode.on_tap?.payload?.videoId ?? cardNode.navigation_endpoint?.payload?.videoId;
      const browseId = cardNode.navigation_endpoint?.payload?.browseId;
      const id = browseId ?? videoId;
      if (id) {
        const kind: SearchItem['kind'] = /^artist/i.test(shelf.title)
          ? 'artist'
          : id.startsWith('MPREb')
            ? 'album'
            : id.startsWith('UC')
              ? 'artist'
              : videoId
                ? 'song'
                : 'playlist';
        const first = card[0] as
          | { thumbnails?: Array<{ url: string; width?: number }>; artists?: Array<{ name?: string }> }
          | undefined;
        const thumb = first ? widestThumb(first.thumbnails) : undefined;
        add({
          id,
          kind,
          title: shelf.title,
          subtitle: first?.artists?.[0]?.name ?? '',
          thumb: thumb ? upscaleThumb(thumb) : undefined,
          author: first?.artists?.[0]?.name ?? ''
        });
      }
      // the card's inner rows are real results too
      for (const raw of shelf.contents) {
        const mapped = mapSearchItem(raw);
        if (mapped) add(mapped.item);
      }
      continue;
    }
    for (const raw of shelf.contents) {
      const mapped = mapSearchItem(raw);
      if (mapped) add(mapped.item);
    }
  }
  // BitChord's Top Results: the card, then the leading result of each kind
  for (const group of [out.songs, out.albums, out.artists, out.playlists]) {
    const first = group.find((i) => !out.top.some((t) => t.id === i.id));
    if (first && out.top.length < 3) out.top.push(first);
  }
  for (const key of ['songs', 'albums', 'artists', 'playlists'] as const) {
    out[key] = out[key].slice(0, SEARCH_CAP);
  }
  return out;
}

// ------------------------------------------------------------ home feed

export type { FeedItem, FeedSection } from '../../shared/feed';

/**
 * The paged feed, BitChord-style: the first page paints fast and later pages
 * arrive through `fetchHomeMore()` while a sentinel is still 600px from the
 * bottom. The session owns the opaque continuation, the seen-sets for dedupe
 * and the natural-end tolerance ("did not have any content" = the end).
 */

let feedSession: FeedSession | null = null;

export function resetFeedSession(): void {
  feedSession = null;
}

interface RawFeedPage {
  sections?: Array<{ header?: unknown; contents?: Array<Record<string, unknown>> }>;
  has_continuation?: boolean;
  getContinuation?: () => Promise<unknown>;
}

function feedContinuation(feed: RawFeedPage): (() => Promise<unknown>) | null {
  const next = feed.getContinuation;
  if (!feed.has_continuation || typeof next !== 'function') return null;
  // bind — calling the method detached throws on its private #continuation field
  return () => next.call(feed);
}

/** First page plus enough continuation pages for a full first paint. */
export async function fetchHomePage(): Promise<{ shelves: FeedSection[]; hasMore: boolean }> {
  const client = await getClient();
  const feed = (await client.music.getHomeFeed()) as unknown as RawFeedPage;
  const session: FeedSession = { continuation: null, seenIds: new Set(), seenTitles: new Set() };
  feedSession = session;
  const shelves: FeedSection[] = [];
  collectFeedSections(feed.sections ?? [], shelves, session);
  session.continuation = feedContinuation(feed);
  // Our feed pages are thin (2-4 shelves each) — a first paint of only those
  // reads as a broken home. Pull continuation pages until the first paint has
  // real depth (BitChord's pages are fatter, so their first page suffices).
  for (let guard = 0; guard < 4 && shelves.length < 8 && session.continuation; guard++) {
    const page = await doFetchHomeMore();
    shelves.push(...page.shelves);
    if (!page.hasMore) break;
  }
  return { shelves, hasMore: !!session.continuation };
}

/** The next page from the held continuation. Empty shelves = the natural end. */
let homeMoreInflight: Promise<{ shelves: FeedSection[]; hasMore: boolean }> | null = null;

export function fetchHomeMore(): Promise<{ shelves: FeedSection[]; hasMore: boolean }> {
  if (homeMoreInflight) return homeMoreInflight;
  homeMoreInflight = doFetchHomeMore().finally(() => {
    homeMoreInflight = null;
  });
  return homeMoreInflight;
}

async function doFetchHomeMore(): Promise<{ shelves: FeedSection[]; hasMore: boolean }> {
  const session = feedSession;
  if (!session?.continuation) return { shelves: [], hasMore: false };
  const next = session.continuation;
  session.continuation = null; // consume — concurrent callers get the empty end
  let feed: RawFeedPage;
  try {
    feed = (await next()) as RawFeedPage;
  } catch (err) {
    // BitChord's orEnd(): YouTube offers one more page than it has; the
    // "did not have any content" message and the internal '#continuation'
    // TypeError are both the end of the list, anything else still is a failure.
    if (/did not have any content|no continuation|#continuation/i.test(String(err))) {
      return { shelves: [], hasMore: false };
    }
    throw err;
  }
  const shelves: FeedSection[] = [];
  collectFeedSections(feed.sections ?? [], shelves, session);
  session.continuation = feedContinuation(feed);
  return { shelves, hasMore: !!session.continuation };
}

/** The whole crawl in one call — kept for the smoke test. */
export async function getHomeFeed(): Promise<FeedSection[]> {
  await fetchHomePage();
  const out: FeedSection[] = [];
  for (let guard = 0; guard < 12; guard++) {
    const page = await fetchHomeMore();
    out.push(...page.shelves);
    if (!page.hasMore) break;
  }
  return out;
}





/** Album page: header, the real track list and its "more like this" shelves. */
async function albumPage(client: Innertube, albumId: string): Promise<{
  header: PageHeader;
  tracks: Track[];
  sections: FeedSection[];
}> {
  const album = (await client.music.getAlbum(albumId)) as unknown as {
    header?: unknown;
    contents?: RawRow[];
    sections?: unknown[];
    url?: string;
  };
  const header = headerFrom(album.header);
  const headerArtist = header.artists.map((a) => a.name).filter(Boolean).join(', ');
  const tracks = (album.contents ?? [])
    .map((row) => trackFromRow(row, { album: header.title, albumId, art: header.thumb, artist: headerArtist }))
    .filter((t): t is Track => !!t);
  return { header, tracks, sections: sectionsFrom(album.sections) };
}

/**
 * Album track lists (MPREb… ids). getPlaylist returns an empty shell for
 * albums — the dedicated album browse carries the real track list.
 */
async function albumTracks(client: Innertube, albumId: string): Promise<Track[]> {
  const page = await albumPage(client, albumId);
  if (page.tracks.length) return page.tracks;
  console.warn(`[wavy] album ${albumId}: parsed browse empty, trying raw extraction`);
  return rawAlbumTracks(client, albumId);
}


/**
 * Album track list straight from the raw browse JSON — the rescue path for
 * album pages the version's parser can't fully model. Rows are
 * musicResponsiveListItemRenderer nodes under a musicShelfRenderer; their
 * fields (playlistItemData.videoId, flexColumn runs, fixedColumn clock) are
 * read by hand, so a missing parser class can never blank the shelf again.
 */
async function rawAlbumTracks(client: Innertube, albumId: string): Promise<Track[]> {
  const resp = (await client.actions.execute('/browse', {
    browseId: albumId,
    client: 'YTMUSIC',
    skip_auth_check: true
  })) as { data?: unknown };
  const data = resp?.data;
  if (!data || typeof data !== 'object') return [];

  const rows: Array<Record<string, unknown>> = [];
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    if (n && typeof n === 'object') {
      const o = n as Record<string, unknown>;
      const list = o.musicResponsiveListItemRenderer;
      if (list) rows.push(...(Array.isArray(list) ? (list as Array<Record<string, unknown>>) : [list as Record<string, unknown>]));
      for (const k of Object.keys(o)) if (k !== 'musicResponsiveListItemRenderer') walk(o[k]);
    }
  };
  walk(data);

  // album art + title from the page header; rows without their own art inherit it
  let headerArt: ThumbLike[] | undefined;
  let headerTitle: string | undefined;
  const findHeader = (n: unknown): void => {
    if ((headerArt && headerTitle) || !n || typeof n !== 'object') return;
    if (Array.isArray(n)) {
      n.forEach(findHeader);
      return;
    }
    const o = n as Record<string, unknown>;
    if (o.musicResponsiveHeaderRenderer) {
      const h = o.musicResponsiveHeaderRenderer as Record<string, unknown>;
      headerArt = headerArt ?? firstThumbList(h);
      const title = h.title as { runs?: Array<{ text?: string }> } | undefined;
      headerTitle = headerTitle ?? (title?.runs?.map((r) => r.text ?? '').join('').trim() || undefined);
    }
    if (o.microformatDataRenderer && !headerArt) {
      const t = (o.microformatDataRenderer as Record<string, unknown>).thumbnail;
      if (t) headerArt = firstThumbList(t);
    }
    for (const k of Object.keys(o)) if (k !== 'musicResponsiveHeaderRenderer' && k !== 'microformatDataRenderer') findHeader(o[k]);
  };
  findHeader(data);

  const seen = new Set<string>();
  const out: Track[] = [];
  for (const row of rows) {
    type RawRun = { text?: string; navigationEndpoint?: { browseEndpoint?: { browseId?: string } } };
    const o = row as {
      playlistItemData?: { videoId?: string };
      navigationEndpoint?: { watchEndpoint?: { videoId?: string } };
      flexColumns?: Array<{ musicResponsiveListItemFlexColumnRenderer?: { text?: { runs?: RawRun[] } } }>;
      fixedColumns?: Array<{ musicResponsiveListItemFixedColumnRenderer?: { text?: { runs?: RawRun[] } } }>;
    };
    const videoId =
      o.playlistItemData?.videoId ??
      o.navigationEndpoint?.watchEndpoint?.videoId ??
      undefined;
    const runsOf = (col: number): string =>
      o.flexColumns?.[col]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((r) => r.text ?? '').join('') ?? '';
    const title = runsOf(0).trim();
    if (!videoId || !title || seen.has(videoId)) continue;
    // music-video rows inside an album edition say so plainly
    const badge = (o.flexColumns ?? []).map((_, i) => runsOf(i)).join(' ');
    if (/\bvideo\b/i.test(badge) && !/\bvideo\b/i.test(title)) continue;
    const fixed = o.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.map((r) => r.text ?? '').join('') ?? undefined;
    // keep the artist link even on the rescue path
    const authorId = o.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs
      ?.map((run) => run.navigationEndpoint?.browseEndpoint?.browseId)
      .find((linked) => !!linked && linked.startsWith('UC'));
    const thumb = firstThumbList(row) ?? headerArt;
    seen.add(videoId);
    out.push({
      videoId,
      title,
      author: runsOf(1).trim(),
      authorId,
      album: headerTitle,
      albumId,
      duration: parseClock(fixed),
      thumb: thumb ? upscaleThumb(widestThumb(thumb)) : undefined
    });
  }
  if (!out.length) {
    console.warn(`[wavy] raw album extract empty for ${albumId}; renderer keys:`, (() => {
      const keys = new Map<string, number>();
      const count = (n: unknown): void => {
        if (Array.isArray(n)) { n.forEach(count); return; }
        if (n && typeof n === 'object') {
          for (const k of Object.keys(n as Record<string, unknown>)) {
            if (k.endsWith('Renderer')) keys.set(k, (keys.get(k) ?? 0) + 1);
            count((n as Record<string, unknown>)[k]);
          }
        }
      };
      count(data);
      return [...keys.entries()].map(([k, v]) => `${k}:${v}`).join(' ');
    })());
  }
  return out;
}

/** Playlist / mix page: header, every page of its track list, and which rows are videos. */
async function playlistPage(
  client: Innertube,
  playlistId: string
): Promise<{ header: PageHeader; tracks: Track[]; videoIds: Set<string> }> {
  type PlaylistPage = {
    header?: unknown;
    items?: RawRow[];
    has_continuation?: boolean;
    getContinuation?: () => Promise<unknown>;
  };
  let page = (await client.music.getPlaylist(playlistId)) as unknown as PlaylistPage;
  const header = headerFrom(page.header);
  const out: Track[] = [];
  const seen = new Set<string>();
  // YouTube Music marks a row 'video' when it is a music-video upload rather
  // than the catalogue recording. Only the row carries that distinction — the
  // Track it becomes does not — so it is collected here while it is still
  // visible, for Liked Music to re-read as the song it promotes.
  const videoIds = new Set<string>();
  let guard = 0;
  while (page && guard++ < 20) {
    for (const row of page.items ?? []) {
      if (!row.id || seen.has(row.id)) continue;
      const track = trackFromRow(row);
      if (!track) continue;
      seen.add(row.id);
      if ((row as { item_type?: string }).item_type === 'video') videoIds.add(track.videoId);
      out.push(track);
    }
    if (!page.has_continuation || typeof page.getContinuation !== 'function') break;
    try {
      page = (await page.getContinuation()) as PlaylistPage;
    } catch (err) {
      console.warn('[wavy] playlist continuation stopped:', String(err).slice(0, 120));
      break;
    }
  }
  return { header, tracks: out, videoIds };
}

/** Load a playlist / album / mix into playable tracks (follows continuation pages). */
export async function getPlaylistTracks(playlistId: string): Promise<Track[]> {
  if (!playlistId) return [];
  const client = await getClient();
  if (playlistId.startsWith('MPREb') || playlistId.startsWith('MPR')) {
    return albumTracks(client, playlistId);
  }
  return (await playlistPage(client, playlistId)).tracks;
}


/**
 * True when YouTube's own metadata says this id is a music video (a separate
 * upload with its own still and length), not the catalogue recording. This is
 * the authoritative signal: album and playlist rows label the real songs
 * `MUSIC_VIDEO_TYPE_OMV` too, so the row's videoType cannot be trusted, while
 * `music.getInfo` reports the page's own type — `ATV` is the catalogue cut.
 */
async function isMusicVideoId(client: Innertube, videoId: string): Promise<boolean> {
  try {
    const info = (await client.music.getInfo(videoId)) as unknown as {
      tabs?: Array<{
        content?: {
          content?: {
            contents?: Array<{
              endpoint?: {
                payload?: { watchEndpointMusicSupportedConfigs?: MusicVideoConfigs };
              };
            }>;
          };
        };
      }>;
    };
    const rows = info.tabs?.[0]?.content?.content?.contents ?? [];
    for (const row of rows) {
      const type =
        row.endpoint?.payload?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType;
      if (!type) continue;
      return type === 'MUSIC_VIDEO_TYPE_OMV' || type === 'MUSIC_VIDEO_TYPE_UGC';
    }
    return false;
  } catch {
    // an unresolvable id is not a reason to blank the row
    return false;
  }
}

/**
 * First-page playlist preview for the Daily Discovery hero. Unlike
 * getPlaylistTracks this never follows continuations: Discover Mix can be
 * 100+ songs and the hero only needs the opening handful, so start-up pays
 * for one request instead of a full crawl.
 *
 * The hero is the app's front door, so a music video must never reach it: the
 * mix happily mixes official videos and uploads in with the recordings, and
 * their rows carry no view count to spot them by. Rows are filtered against
 * YouTube's own per-video type before the handful is taken.
 */
export async function getPlaylistPreview(playlistId: string, limit = 16): Promise<Track[]> {
  if (!playlistId) return [];
  const cap = Math.max(1, Math.min(30, Math.floor(limit) || 16));
  const client = await getClient();
  if (playlistId.startsWith('MPREb') || playlistId.startsWith('MPR')) {
    return (await albumTracks(client, playlistId)).slice(0, cap);
  }
  type PlaylistPage = { items?: RawRow[] };
  const page = (await client.music.getPlaylist(playlistId)) as unknown as PlaylistPage;
  const rows: RawRow[] = [];
  const seen = new Set<string>();
  for (const row of page.items ?? []) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
  }
  // The mix interleaves videos with recordings and its rows carry no view
  // count, so each candidate is checked against YouTube's own type. Fetched in
  // small batches: enough to fill the row, never the whole mix at once.
  const out: Track[] = [];
  for (let at = 0; at < rows.length && out.length < cap; at += 8) {
    const batch = rows.slice(at, at + 8);
    const verdicts = await Promise.all(batch.map((row) => isMusicVideoId(client, row.id!)));
    for (let i = 0; i < batch.length && out.length < cap; i++) {
      if (verdicts[i]) continue;
      const track = trackFromRow(batch[i]!);
      if (track) out.push(track);
    }
  }
  return out;
}

/**
 * Mood/genre buttons from the signed-in Explore page. YouTube Music has no
 * getMoods() in youtubei.js v18, so read the navigation buttons directly.
 * The Explore page is account-scoped, which is what makes the row personal.
 */
export async function getMoods(): Promise<MoodItem[]> {
  const client = await getClient();
  type Explore = {
    sections?: Array<{ header?: unknown; contents?: Array<Record<string, unknown>> }>;
  };
  const explore = (await client.music.getExplore()) as unknown as Explore;
  const out: MoodItem[] = [];
  const seen = new Set<string>();
  for (const section of explore.sections ?? []) {
    if (!/mood/i.test(textOf(section.header))) continue;
    for (const raw of section.contents ?? []) {
      const name = textOf(raw.button_text).trim();
      const payload = (raw.endpoint as { payload?: { browseId?: string; params?: string } } | undefined)?.payload;
      const browseId = payload?.browseId;
      const params = payload?.params;
      if (!name || !browseId || !params) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ title: name, browseId, params });
    }
  }
  return out;
}

type MoodCard = {
  title?: unknown;
  navigationEndpoint?: { browseEndpoint?: { browseId?: string } };
};

/** Depth-first: the first real playlist card in a mood category browse. */
function firstPlaylistCard(node: unknown): { title: string; id: string; thumb?: string } | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = firstPlaylistCard(child);
      if (found) return found;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  for (const key of ['musicTwoRowItemRenderer', 'musicResponsiveListItemRenderer']) {
    const raw = obj[key];
    if (!raw || typeof raw !== 'object') continue;
    const card = raw as MoodCard;
    const title = textOf(card.title).trim();
    const id = card.navigationEndpoint?.browseEndpoint?.browseId ?? '';
    if (!title || !id) continue;
    if (!id.startsWith('VL') && !id.startsWith('PL') && !id.startsWith('RD')) continue;
    const thumb = upscaleThumb(widestThumb(firstThumbList(card)));
    return { title, id, thumb };
  }
  for (const value of Object.values(obj)) {
    const found = firstPlaylistCard(value);
    if (found) return found;
  }
  return null;
}

/**
 * Open a mood without inventing a second collection page: tap a mood, take
 * the first playlist YouTube offers for it, and hand that to the existing
 * playlist view. Cached in main for the session, so reopening is instant.
 */
export async function getMoodPlaylist(browseId: string, params: string): Promise<FeedItem | null> {
  if (!browseId || !params) return null;
  const client = await getClient();
  const response = (await client.actions.execute('/browse', {
    browseId,
    params,
    client: 'YTMUSIC'
  })) as unknown as { data?: unknown };
  const data = response?.data ?? response;
  const card = firstPlaylistCard(data);
  if (!card) return null;
  return {
    id: card.id.replace(/^VL/, ''),
    kind: 'playlist',
    title: card.title,
    subtitle: 'Playlist',
    thumb: card.thumb
  };
}

/* ------------------------------------------------------------------ account */

/** YouTube Music's Liked Music is just this playlist id. */
const LIKED_PLAYLIST_ID = 'LM';

/**
 * The playlists saved in the signed-in user's YouTube Music library.
 *
 * `FEmusic_library_landing` is login-gated (Actions throws for a guest), so a
 * signed-out caller gets an empty list rather than an exception — the Library
 * tab simply has nothing to show. Continuations are followed with the same
 * bounded guard the playlist reader uses.
 */
export async function getAccountPlaylists(): Promise<FeedItem[]> {
  const client = await getClient();
  if (!client.session.logged_in) {
    mainLog('library', 'skipped: not signed in');
    return [];
  }
  try {
    /* The first page gives a SectionList whose `contents` is an ARRAY of
       shelves. A continuation gives a single Grid/MusicShelf, so its `contents`
       is that one object. Both are normalised to a list of shelves here — the
       mismatch used to throw and throw away everything already parsed. */
    type Shelf = { items?: RawRow[]; contents?: RawRow[] };
    type LibraryPage = {
      contents?: Shelf | Shelf[];
      has_continuation?: boolean;
      getContinuation?: () => Promise<unknown>;
    };
    const shelvesOf = (page: LibraryPage): Shelf[] => {
      const c = page?.contents;
      if (!c) return [];
      if (Array.isArray(c)) return c;
      return [c as Shelf];
    };
    let page = (await client.music.getLibrary()) as unknown as LibraryPage;
    const out: FeedItem[] = [];
    const seen = new Set<string>();
    let guard = 0;
    while (page && guard++ < 20) {
      const lists = shelvesOf(page);
      mainLog('library', `page ${guard}: ${lists.length} shelf(es)`);
      for (const list of lists) {
        const rows = list.items ?? list.contents ?? [];
        mainLog('library', `  shelf has ${rows.length} row(s)`);
        for (const raw of rows) {
          const item = raw as RawRow & { subtitle?: unknown; description?: unknown };
          const id = item.id;
          const title = (textOf(item.title) || textOf(item.name)).trim();
          if (!id || !title || seen.has(id)) continue;
          seen.add(id);
          const kind = pickKind({ type: undefined, item_type: item.item_type, id });
          const thumbs = item.thumbnails ?? (Array.isArray(item.thumbnail) ? item.thumbnail : item.thumbnail?.contents);
          const thumb = widestThumb(thumbs);
          out.push({
            id,
            kind,
            title,
            subtitle: textOf(item.subtitle).split('•')[0].trim() || 'Playlist',
            thumb
          });
        }
      }
      if (!page.has_continuation || typeof page.getContinuation !== 'function') break;
      try {
        page = (await page.getContinuation()) as LibraryPage;
      } catch (err) {
        logError('library', err);
        break;
      }
    }
    mainLog('library', `parsed ${out.length} playlist(s)`);
    return out;
  } catch (err) {
    logError('library', err);
    return [];
  }
}

/**
 * Write a like to the YouTube account, or take it back.
 *
 * This is the account-level rating endpoint (`like/like` · `like/removelike`),
 * the only like write this version of youtubei.js exposes — there is no
 * music-scoped rate call. Returns false when the write could not be made, so
 * the caller can roll its optimistic UI back instead of lying.
 */
export async function setRemoteLike(videoId: string, liked: boolean): Promise<boolean> {
  if (!videoId) return false;
  const client = await getClient();
  if (!client.session.logged_in) return false;
  const { endpoint, body } = likeRequest(videoId, liked);
  try {
    // Do not use client.interact.like(): youtubei.js v18 sends a bare string
    // target, and YouTube now answers 400 INVALID_ARGUMENT for it. The endpoint
    // accepts { target: { videoId } } (verified against the live account API).
    await client.actions.execute(endpoint, body);
  } catch (err) {
    const detail = String(err).slice(0, 240);
    console.warn('[wavy] like write failed:', detail);
    mainLog('account', `like write failed ${videoId} liked=${liked}: ${detail}`);
    return false;
  }
  if (!liked) await unlikeReplacedVideos(client, videoId);
  return true;
}

/**
 * Removes the like still standing on a video this song replaced.
 *
 * A song that reached Liked Music as a music video is liked by YouTube under
 * the *video's* id. Unliking the song alone leaves that like in place, so the
 * next sync finds the video again and the entry comes back — the heart would
 * look broken. The mapping is read from the library and dropped once used.
 */
async function unlikeReplacedVideos(client: Innertube, audioVideoId: string): Promise<void> {
  const versions = getLibrary().audioVersions ?? {};
  const sources = Object.entries(versions)
    .filter(([, track]) => track?.videoId === audioVideoId)
    .map(([videoId]) => videoId);
  for (const sourceId of sources) {
    try {
      const { endpoint, body } = likeRequest(sourceId, false);
      await client.actions.execute(endpoint, body);
      forgetAudioVersion(sourceId);
      audioVersionMemo.delete(sourceId);
    } catch (err) {
      console.warn('[wavy] replaced-video unlike failed:', String(err).slice(0, 160));
    }
  }
}

/**
 * How many video likes one sync will look up.
 *
 * Bounded because each lookup is a search: a library made mostly of music
 * videos would otherwise hold the like sync open behind a long chain of
 * requests. Anything past the cap keeps its video row until a later launch.
 */
const MAX_VIDEO_LOOKUPS = 60;

/** Resolved this session already — [null] means "asked, no song turned up". */
const audioVersionMemo = new Map<string, Track | null>();

/** The best of [rows] that really is the recording behind [track]. */
function bestCatalogueMatch(rows: Track[], track: Track, target: VersionTarget): Track | null {
  let best: { track: Track; score: number } | null = null;
  for (const row of rows) {
    if (row.videoId === track.videoId) continue;
    const score = scoreVersion(
      {
        videoId: row.videoId,
        title: row.title,
        artist: row.author,
        duration: typeof row.duration === 'number' ? row.duration : null
      },
      target
    );
    if (score === null) continue;
    if (!best || score > best.score) best = { track: row, score };
  }
  return best?.track ?? null;
}

/**
 * The catalogue release a liked music video stands for.
 *
 * YouTube Music's Liked Music is a list of the videos the account rated, and a
 * music-video upload is one of them. The song is what belongs in a library, so
 * the video is swapped for it: same title, same artist, the release's own id,
 * square artwork and its runtime. Resolution is a search on the cleaned title
 * and takes the closest song match — never the first row, which is how a
 * library ends up playing a cover under the right name.
 *
 * Returns the video unchanged when nothing convincing turns up. Playing a
 * video's own audio track beats quietly substituting the wrong recording.
 */
async function catalogueVersionOf(track: Track): Promise<Track> {
  if (audioVersionMemo.has(track.videoId)) return audioVersionMemo.get(track.videoId) ?? track;
  const stored = getLibrary().audioVersions?.[track.videoId];
  if (stored?.videoId) {
    audioVersionMemo.set(track.videoId, stored);
    return stored;
  }
  // A video with no song behind it — a Coke Studio session, a bhajan, a live
  // take — is asked about once, not on every launch. The answer is remembered
  // for a while rather than forever: a catalogue does grow.
  if (audioMissIsFresh(track.videoId)) {
    audioVersionMemo.set(track.videoId, null);
    return track;
  }
  const target: VersionTarget = {
    title: track.title,
    artist: track.author,
    duration: typeof track.duration === 'number' ? track.duration : null
  };
  for (const query of versionQueries(target)) {
    let rows: Track[] = [];
    try {
      rows = await search(query);
    } catch {
      rows = [];
    }
    // search() hands back Tracks, whose credit is `author`; the matcher speaks
    // `artist`, and reading the wrong field silently uncredits every row.
    const hit = bestCatalogueMatch(rows, track, target);
    if (!hit) continue;
    audioVersionMemo.set(track.videoId, hit);
    setAudioVersion(track.videoId, hit);
    mainLog('library', `liked video ${track.videoId} → ${hit.videoId} (${hit.title})`);
    return hit;
  }
  audioVersionMemo.set(track.videoId, null);
  rememberAudioMiss(track.videoId);
  mainLog('library', `liked video ${track.videoId} has no song match: ${track.title}`);
  return track;
}

/**
 * Rewrites a liked list so its music videos read as their songs.
 *
 * Two likes of the same recording — the song and its video — collapse into the
 * one entry, because the library should not show a duplicate just because
 * YouTube stores them separately.
 */
async function resolveLikedVideos(
  tracks: Track[],
  videoIds: Set<string>,
  maxLookups = MAX_VIDEO_LOOKUPS
): Promise<Track[]> {
  if (!videoIds.size) return tracks;
  const lookups = tracks
    .map((track, index) => ({ track, index }))
    .filter(({ track }) => videoIds.has(track.videoId))
    .slice(0, maxLookups);
  const out = [...tracks];
  for (let at = 0; at < lookups.length; at += 4) {
    const batch = lookups.slice(at, at + 4);
    const resolved = await Promise.all(batch.map(({ track }) => catalogueVersionOf(track)));
    resolved.forEach((track, i) => {
      out[batch[i]!.index] = track;
    });
  }
  const seen = new Set<string>();
  return out.filter((track) => {
    if (seen.has(track.videoId)) return false;
    seen.add(track.videoId);
    return true;
  });
}

/**
 * The account's Liked Music, as playable songs. Null when signed out.
 *
 * Liked Music is whatever the account rated, videos included — a music video
 * liked on the watch page lands in the same list as a song liked on its own
 * page. A library should be made of recordings, so video rows are re-read as
 * the catalogue release they promote before the list is returned; see
 * [catalogueVersionOf].
 */
export async function fetchLikedTracks(): Promise<Track[] | null> {
  const client = await getClient();
  if (!client.session.logged_in) return null;
  try {
    const page = await playlistPage(client, LIKED_PLAYLIST_ID);
    return await resolveLikedVideos(page.tracks, page.videoIds);
  } catch (err) {
    console.warn('[wavy] liked songs read failed:', String(err).slice(0, 160));
    return null;
  }
}

/** Video rows an import will re-read as their catalogue songs (searches are the cost). */
const MAX_IMPORT_VIDEO_LOOKUPS = 120;

export interface YoutubeImportCollection {
  kind: 'playlist' | 'album' | 'track';
  title: string;
  subtitle?: string;
  thumb?: string;
  tracks: Track[];
}

/**
 * A pasted YouTube Music link as an importable track list — the collection
 * endpoint, plus the Liked Music rule that a music-video row becomes the
 * song it promotes. Albums go through `getCollectionPage` (its raw-extraction
 * fallback); playlists read `playlistPage` directly so the video rows are
 * still visible while they can be swapped. Unresolvable rows stay as their
 * own audio — playing a video's audio track beats importing nothing.
 */
export async function importYoutubeCollection(link: {
  kind: 'playlist' | 'album' | 'track';
  id: string;
}): Promise<YoutubeImportCollection> {
  if (link.kind === 'track') {
    const meta = await lookupVideoMetadata(link.id);
    if (!meta) throw new Error("That YouTube link didn't come back with a playable song.");
    return {
      kind: 'track',
      title: meta.title,
      tracks: [
        {
          videoId: link.id,
          title: meta.title,
          author: meta.author,
          album: meta.album,
          duration: meta.duration
        }
      ]
    };
  }
  if (link.kind === 'album') {
    const page = await getCollectionPage(link.id);
    if (!page.tracks.length) throw new Error('That album came back with no playable songs.');
    return { kind: 'album', title: page.title, subtitle: page.subtitle, thumb: page.thumb, tracks: page.tracks };
  }
  const client = await getClient();
  const bareId = link.id.replace(/^VL/, '');
  let page: Awaited<ReturnType<typeof playlistPage>>;
  try {
    page = await playlistPage(client, bareId);
  } catch {
    throw new Error(
      "That playlist couldn't be read — it may be private, deleted, or unavailable where you are."
    );
  }
  const tracks = await resolveLikedVideos(page.tracks, page.videoIds, MAX_IMPORT_VIDEO_LOOKUPS);
  if (!tracks.length) {
    throw new Error('That playlist came back with no playable songs — it may be private or empty.');
  }
  return {
    kind: 'playlist',
    title: page.header.title || 'Imported playlist',
    subtitle: page.header.subtitle || undefined,
    thumb: page.header.thumb,
    tracks
  };
}

/** Add one song to one of the user's playlists. */
export async function addTrackToPlaylist(playlistId: string, videoId: string): Promise<boolean> {
  if (!playlistId || !videoId) return false;
  const client = await getClient();
  if (!client.session.logged_in) return false;
  try {
    // the edit endpoint needs the bare playlist id, not the VL-prefixed browse id
    await client.playlist.addVideos(playlistId.replace(/^VL/, ''), [videoId]);
    return true;
  } catch (err) {
    console.warn('[wavy] playlist add failed:', String(err).slice(0, 160));
    return false;
  }
}

/** A whole album / playlist / artist page — the app's one collection endpoint. */
export interface CollectionPage {
  id: string;
  kind: 'album' | 'playlist' | 'artist';
  title: string;
  subtitle?: string;
  description?: string;
  thumb?: string;
  /** wide header art for the artist hero */
  banner?: string;
  audience?: string;
  tracks: Track[];
  sections: FeedSection[];
}

export async function getCollectionPage(id: string): Promise<CollectionPage> {
  const collectionId = String(id ?? '').trim();
  if (!collectionId) throw new Error('missing collection id');
  const client = await getClient();

  if (collectionId.startsWith('MPREb') || collectionId.startsWith('MPR')) {
    const page = await albumPage(client, collectionId);
    let tracks = page.tracks;
    if (!tracks.length) {
      // The parsed browse can come back empty on current signed-in layouts
      // (youtubei.js drops the shelf when a row fails to parse). The raw JSON
      // still carries the track list — extract it directly before giving up.
      console.warn(`[wavy] album ${collectionId}: parsed browse empty, trying raw extraction`);
      tracks = await rawAlbumTracks(client, collectionId);
    }
    if (!tracks.length) throw new Error('album page returned no tracks (both parsed and raw)');
    return {
      id: collectionId,
      kind: 'album',
      title: page.header.title || 'Album',
      subtitle: page.header.subtitle || 'Album',
      description: page.header.description || undefined,
      thumb: page.header.thumb,
      tracks,
      sections: page.sections
    };
  }

  if (collectionId.startsWith('UC')) {
    const artist = (await client.music.getArtist(collectionId)) as unknown as {
      header?: unknown;
      sections?: unknown[];
    };
    const header = headerFrom(artist.header);
    const sections = artist.sections ?? [];
    const top = sections.find((s) => (s as { type?: string }).type === 'MusicShelf') as
      | {
          contents?: RawRow[];
          endpoint?: { payload?: { browseId?: string } };
        }
      | undefined;
    // The five-row shelf is only a teaser. Its endpoint is the artist's full
    // song playlist, so follow it and show the complete list instead of
    // pretending five tracks are the whole discography.
    let rows: RawRow[] = top?.contents ?? [];
    const allSongsId = top?.endpoint?.payload?.browseId;
    if (allSongsId) {
      try {
        const full = (await client.music.getPlaylist(allSongsId.replace(/^VL/, ''))) as unknown as {
          contents?: RawRow[];
        };
        if (full.contents && full.contents.length > rows.length) rows = full.contents;
      } catch (err) {
        console.warn('[wavy] artist all-songs failed:', String(err).slice(0, 120));
      }
    }
    const seen = new Set<string>();
    const tracks: Track[] = [];
    // on an artist page the header names the artist, so rows that omit artists[]
    // still get their byline from the page they were listed on
    const pageArtist = header.title || header.artists.map((a) => a.name).join(', ');
    for (const row of rows) {
      const track = trackFromRow(row, { artist: pageArtist });
      if (!track || seen.has(track.videoId)) continue;
      seen.add(track.videoId);
      tracks.push(track);
    }
    return {
      id: collectionId,
      kind: 'artist',
      title: header.title || 'Artist',
      subtitle: header.audience || 'Artist',
      description: header.description || undefined,
      thumb: header.thumb,
      banner: header.banner ?? header.thumb,
      audience: header.audience,
      tracks,
      sections: sectionsFrom(sections.filter((s) => s !== top))
    };
  }

  const page = await playlistPage(client, collectionId);
  return {
    id: collectionId,
    kind: 'playlist',
    title: page.header.title || 'Playlist',
    subtitle: page.header.subtitle || 'Playlist',
    description: page.header.description || undefined,
    thumb: page.header.thumb,
    tracks: page.tracks,
    sections: []
  };
}


/** Live search suggestions (YouTube Music's own). */
export async function getSearchSuggestions(query: string): Promise<string[]> {
  if (!query.trim()) return [];
  try {
    const client = await getClient();
    const raw = (await client.music.getSearchSuggestions(query)) as unknown as Array<{
      contents?: Array<{ suggestion?: { toString(): string } }>;
    }>;
    const out: string[] = [];
    for (const entry of raw ?? []) {
      for (const c of entry.contents ?? []) {
        const text = c.suggestion?.toString?.() ?? '';
        if (text && !out.includes(text)) out.push(text);
      }
    }
    return out;
  } catch {
    return [];
  }
}


export async function search(query: string): Promise<Track[]> {
  if (!query) return [];
  const client = await getClient();
  const res = await client.music.search(query, { type: 'song' });
  return mapSongRows(res);
}

/**
 * A cookieless client pinned to en/US, kept only for import matching. The
 * signed-in client's search rankings swing wildly by account history (a
 * "dai dai shakira" query can answer with "Hips Don't Lie"), which made
 * Spotify matching flaky run-to-run; the guest ranking is stable and
 * returns the catalogue song first. Falls back to the signed-in search if
 * the guest client can't be built.
 */
let guestClient: Innertube | null = null;
let guestClientPromise: Promise<Innertube> | null = null;
async function getGuestClient(): Promise<Innertube> {
  if (guestClient) return guestClient;
  guestClientPromise ??= Innertube.create({ lang: 'en', location: 'US' })
    .then((c) => {
      guestClient = c;
      return c;
    })
    .catch((err) => {
      guestClientPromise = null;
      throw err;
    });
  return guestClientPromise;
}

export async function searchForMatch(query: string): Promise<Track[]> {
  if (!query) return [];
  try {
    const client = await getGuestClient();
    const res = await client.music.search(query, { type: 'song' });
    const items = mapSongRows(res);
    if (items.length) return items;
  } catch {
    mainLog('match', `guest search failed for "${query.slice(0, 60)}", falling back`);
  }
  return search(query);
}

// ---------------------------------------------------------------- radio


/**
 * The radio YouTube Music would play after [videoId]: its "RDAMVM" mix, as
 * Innertube.next asks for it on the phone — BitChord api.ts §AutoPlay.
 * Only catalogue (audio) cuts come back; video cuts are dropped.
 */
export async function fetchRadio(videoId: string): Promise<Track[]> {
  if (!videoId) return [];
  const client = await getClient();
  const panel = (await client.music.getUpNext(videoId, true)) as unknown as { contents?: unknown[] };
  const rows = panel.contents ?? [];
  const out: Track[] = [];
  for (const raw of rows) {
    const candidate = panelCandidate(raw);
    if (candidate && candidate.track.videoId !== videoId) out.push(candidate.track);
  }
  return out;
}

// ---------------------------------------------------------------- stream

interface CachedStream {
  url: string;
  quality: QualityInfo;
  ts: number;
  /** set when resolved from an alternate source (addon / monochrome / jiosaavn) */
  source?: 'addon' | 'monochrome' | 'jiosaavn' | 'youtube';
  /** track metadata kept for re-routing when this source dies */
  track?: { videoId: string; title: string; author: string; album?: string; duration?: number; isrc?: string };
  /** match confidence when resolved via an alternate source */
  confidence?: number;
}

export const streamCache = new Map<string, CachedStream>();
const STREAM_TTL = 5 * 60 * 60 * 1000; // URLs expire in ~6h; re-resolve at 5h
const STREAM_CACHE_CAP = 300;
const NEGATIVE_TTL = 60 * 1000; // a total resolve failure isn't retried for 60s

/**videoIds whose full resolve recently failed — stops dead tracks loop-resolving. */
const failedAt = new Map<string, number>();

/** Parallel callers (Chromium fires several range requests at once) share one resolve. */
const inflight = new Map<string, Promise<{ url: string; quality: QualityInfo } | null>>();

/**
 * One writer for the stream cache: merging keeps `track`/`confidence` from a
 * previous alternate-source resolve, which rerouteOnFailure needs to find the
 * next source when a URL dies. A blind `set()` used to strip them and
 * permanently pin the track to the YouTube path.
 */
export function cacheStream(
  videoId: string,
  entry: Partial<CachedStream> & Pick<CachedStream, 'url' | 'quality'>
): void {
  failedAt.delete(videoId);
  const prev = streamCache.get(videoId);
  streamCache.set(videoId, {
    ...prev,
    ...entry,
    ts: Date.now()
  });
  // LRU-ish cap: drop the oldest entry when over budget
  while (streamCache.size > STREAM_CACHE_CAP) {
    const oldest = streamCache.keys().next().value;
    if (oldest === undefined) break;
    streamCache.delete(oldest);
  }
}

/**
 * Canonical track metadata for a videoId. Alternate sources are searched with
 * this, so feed plays (which carry no duration or real artist) are matched as
 * strictly as search results are.
 */
export async function lookupVideoMetadata(
  videoId: string
): Promise<{ title: string; author: string; album?: string; duration?: number } | null> {
  if (!videoId) return null;
  try {
    const client = await getClient();
    const info = (await client.music.getInfo(videoId)) as unknown as {
      basic_info?: {
        title?: string;
        duration?: number;
        author?: string;
        channel?: { name?: string };
        album?: string | null;
      };
    };
    const b = info.basic_info;
    if (!b?.title) return null;
    return {
      title: b.title,
      author: b.author || b.channel?.name || '',
      album: b.album ?? undefined,
      duration: b.duration
    };
  } catch {
    return null;
  }
}



async function streamUrlFor(format: AudioFormat, player: unknown): Promise<string | undefined> {
  if (format.url) return format.url;
  if (typeof format.decipher === 'function') return format.decipher(player);
  return undefined;
}

/**
 * Resolve a deciphered, playable audio URL for a videoId (internal — main process only).
 * Primary: Music client (itag 251, opus ~160kbps @ 48kHz — the YTM "high" tier).
 * Fallback: iOS client (plain AAC URLs, no decipher needed).
 */
export async function getStream(
  videoId: string,
  force = false
): Promise<{ url: string; quality: QualityInfo } | null> {
  if (!videoId) return null;

  const cached = streamCache.get(videoId);
  if (!force && cached && Date.now() - cached.ts < STREAM_TTL) {
    return { url: cached.url, quality: cached.quality };
  }

  // a recent total failure short-circuits — pressing play on a dead track must
  // not restart the full multi-client resolve on every media retry
  const failed = failedAt.get(videoId);
  if (!force && failed && Date.now() - failed < NEGATIVE_TTL) return null;

  const running = inflight.get(videoId);
  if (running && !force) return running;

  const job = resolveStreamInternal(videoId)
    .catch((err) => {
      console.error('[wavy] getStream failed:', String(err).slice(0, 120));
      return null;
    })
    .finally(() => inflight.delete(videoId));
  inflight.set(videoId, job);
  return job;
}

async function resolveStreamInternal(videoId: string): Promise<{ url: string; quality: QualityInfo } | null> {
  const client = await getClient();

  // Content-bound PO token per video — this is what lifts the GVS size gate.
  // Pass it to the player call through youtubei.js's `po_token` option (the
  // library's intended path), and still attach `pot=` to the media URL because
  // the CDN checks that query parameter on its own.
  const pot = await mintContentPot(videoId);
  const playerOpts: { po_token?: string } = pot ? { po_token: pot } : {};

  type Attempt = {
    best?: AudioFormat;
    url?: string;
    musicOk: boolean;
    iosOk: boolean;
  };

  async function resolveOnce(opts: { po_token?: string }): Promise<Attempt> {
    let best: AudioFormat | undefined;
    let url: string | undefined;
    let musicOk = false;
    let iosOk = false;

    // 1) Music client — proper YouTube Music quality
    try {
      const info = (await client.music.getInfo(videoId, opts)) as unknown as {
        streaming_data?: { adaptive_formats?: AudioFormat[] };
      };
      best = pickBestAudio(info.streaming_data?.adaptive_formats ?? []);
      if (best) {
        url = await streamUrlFor(best, (client as unknown as { session?: { player?: unknown } }).session?.player);
        if (url) musicOk = true;
      }
    } catch (err) {
      console.error('[wavy] music getInfo failed:', err);
      best = undefined;
    }

    // 2) Fallback: iOS client returns plain, decipher-free URLs
    if (!url) {
      try {
        const info = (await client.getInfo(videoId, { client: 'IOS', ...opts })) as unknown as {
          streaming_data?: { adaptive_formats?: AudioFormat[] };
        };
        best = pickBestAudio(info.streaming_data?.adaptive_formats ?? []);
        if (best) {
          url = await streamUrlFor(best, (client as unknown as { session?: { player?: unknown } }).session?.player);
          if (url) iosOk = true;
        }
      } catch (err) {
        console.error('[wavy] ios getInfo failed:', err);
        best = undefined;
      }
    }
    return { best, url, musicOk, iosOk };
  }

  let attempt = await resolveOnce(playerOpts);
  // A rejected or stale token must not cost the track — retry the player
  // calls without it before declaring the stream dead.
  if ((!attempt.best || !attempt.url) && playerOpts.po_token) {
    console.warn(`[wavy] player rejected the content PO token for ${videoId}; retrying without it`);
    attempt = await resolveOnce({});
  }

  const { best, url: resolvedUrl, musicOk, iosOk } = attempt;
  if (!best || !resolvedUrl) {
    console.error(`[wavy] no stream for ${videoId} | music:${musicOk ? 'ok' : 'fail'} ios:${iosOk ? 'ok' : 'fail'}`);
    failedAt.set(videoId, Date.now());
    return null;
  }
  let url = resolvedUrl;
  if (pot && !url.includes('pot=')) {
    url = `${url}&pot=${pot}`;
  }

  const quality = qualityFrom(best);
  // merge, not replace — keep any track/confidence metadata a previous
  // alternate-source resolve stored for rerouting
  cacheStream(videoId, { url, quality, source: 'youtube' });
  return { url, quality };
}

/** IPC-facing resolve — never leaks the raw stream URL to the renderer. */
export async function resolveStream(videoId: string, force = false): Promise<StreamInfo | null> {
  const s = await getStream(videoId, force);
  if (!s) return null;
  return { videoId, quality: s.quality };
}
