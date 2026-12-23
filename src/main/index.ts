import { app, BrowserWindow, Menu, protocol, type BrowserWindow as ElectronBrowserWindow } from 'electron';
type BrowserWindowType = ElectronBrowserWindow;
import { join } from 'node:path';
import { readFileSync, writeFileSync, statSync, createReadStream } from 'node:fs';
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { findDownloadedFilePath } from './importedDownloads';
import { mimeForAudioExtension } from '../shared/imported';
import { registerIpc } from './ipc';
import { installThumbnailToolbar } from './taskbar';
import { initUpdater, installUpdate, observeUpdater, updaterAvailable } from './updater';
import { createSplash, type Splash } from './splash';
import { pipIsOpen, preparePipQuit, registerPipIpc } from './pip';
import { getStream, streamCache } from './providers/youtube';
import { noteHostFailure, noteHostResult } from './providers/streamSources';
import { rerouteOnFailure } from './resolver';
import { initAuth } from './providers/auth';
import { flushLibrary } from './library';
import { initDiscordRpc, registerDiscordIpc, shutdownDiscordRpc } from './discordRpc';
import { shutdownAnalysis } from './analysis/analyzer';
import { getMime, setMime, invalidateMime } from './mimeCache';
import { installFetchLimits } from './net';
import { markTrustedSender, withTrustedSenderGuard } from './trustedSender';
import { guardAppWindow } from './windowGuards';
import { installPermissionPolicy } from './permissions';
import { safeNetFetch } from './safeNet';
import type { QualityInfo } from '../shared/types';

// Before anything reaches YouTube: Node's fetch caps response headers at
// 16 KiB, which YouTube Music now exceeds — see ./net.ts.
installFetchLimits();

const STREAM_TTL = 5 * 60 * 60 * 1000;
/**
 * Time-to-headers deadline for an upstream fetch. 22s, not 12s: several
 * addon FLAC hosts are free-tier and cold-start slower than that, and
 * killing them at 12s is what flipped playback FLAC → AAC via reroute.
 * The timer clears the moment headers arrive, so a slow start never
 * truncates the body — it only delays declaring a URL dead.
 */
const UPSTREAM_TIMEOUT = 22_000;

type CachedStream = {
  url: string;
  quality: QualityInfo;
  ts?: number;
  source?: string;
  track?: unknown;
};

function cachedStream(videoId: string): CachedStream | null {
  const c = streamCache.get(videoId);
  return c && c.ts && Date.now() - c.ts < STREAM_TTL ? c : null;
}

// A crash during startup or playback used to be a silent black window.
process.on('uncaughtException', (err) => {
  console.error('[wavy] uncaught exception:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[wavy] unhandled rejection:', reason);
});

// Remote debugging is a development aid only — never in a packaged build.
// The gate is app.isPackaged (not NODE_ENV, which a packaged launch does not
// set). Another dev session may already own 9222, so allow an override.
if (!app.isPackaged && process.env.NODE_ENV !== 'production') {
  app.commandLine.appendSwitch(
    'remote-debugging-port',
    process.env.WAVY_REMOTE_DEBUG_PORT || '9222'
  );
}

// Motion budget: render at the display's refresh rate. Let Chromium pace the
// compositor from the real display signal — `disable-frame-rate-limit` does the
// opposite of its name: it removes the vsync cap, so a 60Hz panel can be asked
// for 600+ frames a second and the GPU falls behind the audio clock. GPU
// rasterization and zero-copy are still worth keeping.
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

// One Wavy per user: a second launch (double-clicking the icon / Start menu
// entry while Wavy is already running) focuses the existing window instead
// of spawning a second player fighting over the same library file.
let mainWin: BrowserWindowType | null = null;
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const target = mainWin && !mainWin.isDestroyed() ? mainWin : null;
    if (!target) return;
    if (target.isMinimized()) target.restore();
    if (!target.isVisible()) target.show();
    target.focus();
  });
}

// Stream requests are served through a privileged custom protocol:
// wavy-stream://s/<videoId>  — videoId lives in the PATH (not host) because
// URL hosts get lowercased and video IDs are case-sensitive.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'wavy-stream',
    privileges: {
      standard: true,
      stream: true,
      supportFetchAPI: true,
      // createMediaElementSource needs CORS-clean access for Web Audio —
      // without `corsEnabled` the graph captures the element and outputs
      // silence (a known Chromium behaviour for non-CORS custom schemes)
      corsEnabled: true
      // No bypassCSP: the app's own CSP already allows wavy-stream media,
      // and exempting the scheme from CSP would exempt it everywhere.
    }
  }
]);


let isQuitting = false;

type SavedWinState = { x?: number; y?: number; width: number; height: number; maximized?: boolean };

function loadWinState(): SavedWinState | null {
  try {
    const raw = JSON.parse(readFileSync(join(app.getPath('userData'), 'window-state.json'), 'utf8')) as SavedWinState;
    if (typeof raw.width !== 'number' || typeof raw.height !== 'number') return null;
    if (raw.width < 880 || raw.height < 560) return null;
    return raw;
  } catch {
    return null;
  }
}

function saveWinState(win: BrowserWindowType): void {
  try {
    if (win.isDestroyed()) return;
    const b = win.isMaximized() ? win.getNormalBounds() : win.getBounds();
    writeFileSync(
      join(app.getPath('userData'), 'window-state.json'),
      JSON.stringify({ ...b, maximized: win.isMaximized() })
    );
  } catch {
    // a failed save must never break window management
  }
}

function createWindow(): { win: BrowserWindowType; ready: Promise<void> } {
  const savedWinState = loadWinState();
  const win = new BrowserWindow({
    width: savedWinState?.width ?? 1920,
    height: savedWinState?.height ?? 1078,
    ...(savedWinState && typeof savedWinState.x === 'number' && typeof savedWinState.y === 'number'
      ? { x: savedWinState.x, y: savedWinState.y }
      : {}),
    useContentSize: true,
    minWidth: 880,
    minHeight: 560,
    frame: false,
    backgroundColor: '#131318',
    show: false,
    title: 'Wavy',
    icon: join(import.meta.dirname, '../../resources/icon.ico'),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // a music player's visuals must keep animating when unfocused
      backgroundThrottling: false
    }
  });

  mainWin = win;
  // The only window trusted to use the wavy: bridge, and pinned to the
  // app's own pages (see windowGuards.ts).
  markTrustedSender(win.webContents);
  guardAppWindow(win, join(import.meta.dirname, '../renderer'));
  win.on('closed', () => {
    if (mainWin === win) mainWin = null;
  });
  // Caption-button glyphs (maximize vs restore) are renderer state driven by
  // main: broadcast every transition, and persist bounds for the next launch.
  const sendWinState = () => {
    if (!win.isDestroyed()) win.webContents.send('wavy:window-state', win.isMaximized());
  };
  win.on('maximize', () => {
    sendWinState();
    saveWinState(win);
  });
  win.on('unmaximize', () => {
    sendWinState();
    saveWinState(win);
  });
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveWinState(win), 400);
  };
  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);
  win.on('close', () => saveWinState(win));

  // Open full-window by default (or whatever the last session left). Maximizing
  // while hidden works and avoids a visible resize between the splash
  // hand-off and the first frame.
  if (!savedWinState || savedWinState.maximized) win.maximize();

  // The splash owns the hand-off: the app stays hidden until it has painted
  // behind the loader card, so opening Wavy never flashes an empty frame.
  const ready = new Promise<void>((resolve) => win.once('ready-to-show', () => resolve()));

  installThumbnailToolbar(win);

  // Closing the app while the card is up folds the main window away instead
  // of killing the audio it still owns. Closing the card brings it back.
  win.on('close', (e) => {
    if (isQuitting || !pipIsOpen()) return;
    e.preventDefault();
    win.hide();
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }

  return { win, ready };
}

type BootPhase = 'pending' | 'none' | 'downloading' | 'installing';
// a helper, not an inline ternary: TypeScript would freeze the narrowed type of
// a `let` initialised with a literal and then reject the closure that changes it
const initialBootPhase = (): BootPhase => (updaterAvailable() ? 'pending' : 'none');

const SPLASH_MIN_MS = 1100;
const UPDATE_WAIT_MS = 7000;
const DOWNLOAD_WAIT_MS = 15000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Launch sequence: the app loads behind the splash while the updater makes its
 * first check. No update (or dev build) → the app takes over after a beat. An
 * update that finishes downloading while the splash is still up installs
 * itself; one that is still going after the wait budget gives the screen back
 * and keeps reporting in the sidebar.
 */
async function boot(win: BrowserWindowType, ready: Promise<void>, splash: Splash): Promise<void> {
  let phase = initialBootPhase();
  let next = '';
  let shown = false;
  const showApp = () => {
    if (shown) return;
    shown = true;
    if (!win.isDestroyed()) {
      win.setProgressBar(-1);
      win.show();
      win.focus();
    }
    splash.close();
  };
  const off = observeUpdater((info) => {
    if (info.type === 'checking') {
      splash.set({ state: 'checking' });
    } else if (info.type === 'available') {
      phase = 'downloading';
      next = info.next;
      splash.set({ state: 'downloading', percent: 0, detail: `v${info.next}` });
    } else if (info.type === 'downloading') {
      if (!win.isDestroyed()) win.setProgressBar(Math.min(1, Math.max(0, (info.percent ?? 0) / 100)));
      phase = 'downloading';
      splash.set({ state: 'downloading', percent: info.percent, detail: next ? `v${next}` : undefined });
    } else if (info.type === 'ready') {
      phase = 'installing';
      splash.set({ state: 'installing' });
      // let the "Restarting to update…" line land before the window goes away
      setTimeout(() => installUpdate(), 650);
      // if the installer cannot take over (quitAndInstall throws, the app stays
      // up), the splash must not become a dead end
      setTimeout(showApp, 8000);
    } else if (info.type === 'idle') {
      phase = 'none';
    } else if (info.type === 'error') {
      phase = 'none';
      splash.set({ state: 'error' });
    }
  });
  if (phase === 'pending') splash.set({ state: 'checking' });

  const waitFor = async (done: () => boolean, budget: number) => {
    const until = Date.now() + budget;
    while (!done() && Date.now() < until) await sleep(100);
  };

  try {
    // even a renderer that never signals ready must not trap the splash
    await Promise.all([Promise.race([ready, sleep(12000)]), sleep(SPLASH_MIN_MS)]);
    await waitFor(() => phase !== 'pending', UPDATE_WAIT_MS);
    if (phase === 'downloading') await waitFor(() => phase === 'installing', DOWNLOAD_WAIT_MS);
  } catch {
    /* never let a boot failure keep the window hidden */
  } finally {
    off();
  }

  if (phase === 'installing') return;
  showApp();
}

/**
 * MIME types discovered by sniffing, keyed by videoId — state lives in
 * mimeCache.ts so every cache writer invalidates together.
 */

/** Fallback MIME from the resolved codec, for ranges we cannot sniff. */
function mimeFromCodec(codec?: string | null): string | null {
  switch (codec) {
    case 'FLAC':
      return 'audio/flac';
    case 'AAC':
      return 'audio/mp4';
    case 'OPUS':
      return 'audio/webm';
    default:
      return null;
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  installPermissionPolicy();
  initAuth();
  registerIpc();
  registerPipIpc();
  withTrustedSenderGuard(() => registerDiscordIpc());
  initDiscordRpc();

  /**
   * A song saved by Import Your Music plays from disk — no network, no
   * expiring URL — with the range support the media element needs to seek.
   */
  /**
   * CORS for wavy-stream responses: echo only our own origins (the dev
   * server, or 'null' for the packaged file:// page). A wildcard would let
   * any framed context that reaches the scheme read the stream; ours are
   * the only windows that load it, and this keeps it that way.
   */
  function streamCorsOrigin(req: Request): string | null {
    const origin = req.headers.get('origin');
    if (!origin || origin === 'null') return 'null';
    const devOrigin = process.env.ELECTRON_RENDERER_URL;
    if (devOrigin && origin.startsWith(devOrigin)) return origin;
    return null;
  }
  function streamCors(req: Request): Record<string, string> {
    const origin = streamCorsOrigin(req);
    return {
      ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}),
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type'
    };
  }

  function serveLocalAudio(req: Request, filePath: string): Response {
    const size = statSync(filePath).size;
    const cors = streamCors(req);
    const headers = new Headers(cors);
    headers.set('content-type', mimeForAudioExtension(extname(filePath)));
    headers.set('accept-ranges', 'bytes');
    const range = req.headers.get('range')?.match(/bytes=(\d*)-(\d*)/);
    let start = 0;
    let end = size - 1;
    let status = 200;
    if (range) {
      if (range[1]) start = Number(range[1]);
      if (range[2]) end = Number(range[2]);
      if (range[1] && !range[2]) end = size - 1;
      if (!range[1] && range[2]) {
        // suffix range: the last N bytes
        start = Math.max(0, size - Number(range[2]));
        end = size - 1;
      }
      if (start >= size || end < start) {
        headers.set('content-range', `bytes */${size}`);
        headers.set('content-length', '0');
        return new Response(null, { status: 416, headers });
      }
      start = Math.min(start, Math.max(0, size - 1));
      end = Math.min(end, size - 1);
      status = 206;
      headers.set('content-range', `bytes ${start}-${end}/${size}`);
    }
    headers.set('content-length', String(end - start + 1));
    const body = Readable.toWeb(createReadStream(filePath, { start, end })) as unknown as BodyInit;
    return new Response(body, { status, headers });
  }

  protocol.handle('wavy-stream', async (req) => {
    const videoId = new URL(req.url).pathname.replace(/^\//, '');
    if (!videoId) return new Response('bad request', { status: 400 });

    const localFile = findDownloadedFilePath(videoId);
    if (localFile) {
      console.log(`[wavy-stream] ${videoId} local=${localFile}`);
      return serveLocalAudio(req, localFile);
    }

    // multi-source: resolveAny may have cached a Monochrome/JioSaavn URL —
    // only fall back to the YouTube resolver when the cache is cold
    let stream = cachedStream(videoId);
    console.log(`[wavy-stream] ${videoId} cache=${stream ? 'HIT' : 'MISS'}`);
    if (!stream) stream = await getStream(videoId);
    if (!stream) {
      console.error('[wavy-stream] unresolvable:', videoId);
      return new Response('unresolvable stream', { status: 502 });
    }

    const headers: Record<string, string> = {};
    const range = req.headers.get('range');
    if (range) headers.Range = range;

    // Also: `createMediaElementSource` needs CORS headers on the response or
    // the Web Audio graph captures the element and outputs silence. Only
    // our own origins are echoed back (see streamCors).
    const cors = streamCors(req);

    // A cached URL that has quietly died can leave the socket hanging open
    // instead of answering 403. Without a deadline the media element sits on
    // 0:00 forever with no error to react to, so every upstream fetch — first
    // try and reroute — gets one.
    async function fetchUpstream(url: string, opts: { headers?: Record<string, string> } = {}) {
      // The deadline covers the wait for headers and nothing else. A signal from
      // AbortSignal.timeout() stays armed for the life of the response, so it
      // would slice the audio body at the 12s mark — the track would simply stop
      // mid-song. Disarm the timer the moment the response arrives.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT);
      try {
        const res = await safeNetFetch(url, { ...opts, signal: controller.signal });
        clearTimeout(timer);
        return res;
      } catch (err) {
        clearTimeout(timer);
        console.error(`[wavy-stream] upstream error: ${String(err).slice(0, 120)}`);
        return null;
      }
    }

    // A range that starts past byte 0 is an offset into the OLD file. A reroute
    // can only restart at byte 0 of the new one, so such a request is answered
    // with a failure and the renderer reopens the new source at its position.
    const midFile = !!range && !/^bytes=0*-/.test(range);

    const res = await fetchUpstream(stream.url, { headers });
    // the URL is dead, not merely unhappy — reroute discards it before asking
    // for a new one, so this cannot re-serve the same corpse
    if (!res) return dead(stream, 'timeout', midFile);
    console.log(`[wavy-stream] ${videoId} upstream=${res.status} ct=${res.headers.get('content-type')} host=${new URL(stream.url).host} range=${range ?? '-'}`);

    // Any upstream failure is a dead source: never hand its error body to the
    // media pipeline (a 429 JSON page was being served as audio). Invalidate and
    // cascade once, then give up with a real error status.
    if (res.status >= 400) return dead(stream, String(res.status), midFile);

    return typedAudio(res, videoId, stream.quality?.codec, range, cors);

    /** Invalidate, pick the next source, restart from byte 0, or give up. */
    async function dead(
      prev: NonNullable<ReturnType<typeof cachedStream>>,
      why: string,
      midFile: boolean
    ) {
      console.log(`[wavy-stream] ${why} from ${prev.source ?? 'youtube'} → rerouting`, videoId);
      // Mid-play failures feed the host breaker too; otherwise a replay asks the
      // same dead host again and again.
      const status = Number(why);
      if (Number.isFinite(status)) noteHostResult(prev.url, status);
      else noteHostFailure(prev.url, true);
      const fresh = await rerouteOnFailure(videoId, prev.source);
      const updated = fresh ? streamCache.get(videoId) : null;
      if (!updated) {
        console.error('[wavy-stream] no source left for', videoId);
        return new Response('source unavailable', { status: 502, headers: cors });
      }
      // the new source is a different file: restart at bytes=0, never replay
      // the old byte offset across the codec change
      const retry = await fetchUpstream(updated.url);
      if (!retry) return new Response('source unavailable', { status: 502, headers: cors });
      console.log(`[wavy-stream] ${videoId} retry upstream=${retry.status} ct=${retry.headers.get('content-type')}`);
      if (retry.status >= 400) return new Response('source unavailable', { status: 502, headers: cors });
      // only now — with a live replacement in hand — tell the renderer:
      // it deck-swaps to the new source at the same playback position.
      // (Broadcasting before the retry raced the swap against a source
      // that might itself be dead.)
      BrowserWindow.getAllWindows().forEach((w) =>
        w.webContents.send('wavy:quality', { videoId, quality: updated.quality, rerouted: true })
      );
      // the source (and often the codec) changed — the old sniff no longer applies
      invalidateMime(videoId);
      if (midFile) {
        void retry.body?.cancel();
        return new Response('source changed', { status: 503, headers: cors });
      }
      return typedAudio(retry, videoId, updated.quality?.codec, undefined, cors);
    }
  });

  /**
   * Chromium's media pipeline needs a real audio mime type — some upstreams
   * (Monochrome FLAC) serve application/octet-stream. Sniff magic bytes on the
   * opening request and remember the answer for every later range.
   */
  async function typedAudio(
    res: Response,
    videoId: string,
    codec: string | null | undefined,
    range: string | null | undefined,
    cors: Record<string, string>
  ): Promise<Response> {
    const ct = res.headers.get('content-type') ?? '';
    if (ct.startsWith('audio/')) {
      setMime(videoId, ct);
      const h = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) h.set(k, v);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
    }

    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(cors)) headers.set(k, v);
    const known = getMime(videoId) ?? mimeFromCodec(codec);
    const atStart = !range || /bytes=0-/.test(range);

    // A mid-file range cannot be sniffed; reuse what we already know.
    if (!atStart || !res.body) {
      const mime = known ?? mimeFromCodec(codec);
      if (mime) headers.set('content-type', mime);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    }

    const reader = res.body.getReader();
    const { value: first, done } = await reader.read();
    const sniff = mimeFromMagic(first) ?? known ?? mimeFromCodec(codec);
    if (sniff) {
      setMime(videoId, sniff);
      headers.set('content-type', sniff);
    }
    console.log(`[wavy-sniff] ${videoId} ct=${ct} → ${sniff ?? 'unknown'} firstLen=${first?.byteLength ?? 0}`);
    const rest = new ReadableStream({
      start(controller) {
        if (first) controller.enqueue(first);
        if (done) {
          controller.close();
          return;
        }
        void pump(reader, controller);
      },
      cancel() {
        void reader.cancel();
      }
    });
    return new Response(rest, { status: res.status, headers });
  }

  async function pump(reader: ReadableStreamDefaultReader<Uint8Array>, controller: ReadableStreamDefaultController) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        controller.enqueue(value);
      }
      controller.close();
    } catch (err) {
      controller.error(err);
    }
  }

  function mimeFromMagic(b?: Uint8Array): string | null {
    if (!b || b.length < 12) return null;
    if (b[0] === 0x66 && b[1] === 0x4c && b[2] === 0x61 && b[3] === 0x43) return 'audio/flac'; // fLaC
    if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'audio/ogg'; // OggS
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'audio/mpeg'; // ID3
    if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'audio/mpeg'; // mpeg frame sync
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'audio/mp4'; // ftyp
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm'; // EBML
    return null;
  }

  const { win, ready } = createWindow();
  const splash = createSplash(app.getVersion());
  // the observer must exist before the update check starts, or a fast "no
  // update" answer would never reach the splash
  void boot(win, ready, splash).catch((err) => {
    console.error('[wavy] splash hand-off failed:', err);
    if (!win.isDestroyed()) win.show();
    splash.close();
  });
  initUpdater();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      const reopened = createWindow();
      void reopened.ready.then(() => reopened.win.show());
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// the analysis worker holds a 2.5 MB wasm instance — don't leave it running
app.on('will-quit', () => {
  shutdownAnalysis();
});

// the 400ms library debounce must not eat the user's last actions — likes,
// queue changes and recents set right before quitting are flushed here
app.on('before-quit', () => {
  isQuitting = true;
  preparePipQuit();
  shutdownDiscordRpc();
  flushLibrary();
});

// (The old WAVY_SMOKE block was removed in the Dec 2026 hardening pass:
// an env flag that runs searches and byte-checks streams on launch is a
// debugging backdoor in a shipped binary. Smoke coverage lives in tests.)
