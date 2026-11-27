import { app, BrowserWindow, Menu, protocol, net, type BrowserWindow as ElectronBrowserWindow } from 'electron';
type BrowserWindowType = ElectronBrowserWindow;
import { join } from 'node:path';
import { registerIpc } from './ipc';
import { installThumbnailToolbar } from './taskbar';
import { initUpdater } from './updater';
import { getStream, streamCache } from './providers/youtube';
import { rerouteOnFailure } from './resolver';
import { initAuth } from './providers/auth';
import { flushLibrary } from './library';
import { shutdownAnalysis } from './analysis/analyzer';
import { getMime, setMime, invalidateMime } from './mimeCache';
import type { QualityInfo } from '../shared/types';

const STREAM_TTL = 5 * 60 * 60 * 1000;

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

// Remote debugging in dev only — lets tooling drive/inspect the renderer
if (process.env.NODE_ENV !== 'production') {
  app.commandLine.appendSwitch('remote-debugging-port', '9222');
}

// Motion budget: render at the display's refresh rate. Let Chromium pace the
// compositor from the real display signal — `disable-frame-rate-limit` does the
// opposite of its name: it removes the vsync cap, so a 60Hz panel can be asked
// for 600+ frames a second and the GPU falls behind the audio clock. GPU
// rasterization and zero-copy are still worth keeping.
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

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
      corsEnabled: true,
      bypassCSP: true
    }
  }
]);


function createWindow(): BrowserWindowType {
  const win = new BrowserWindow({
    width: 1920,
    height: 1078,
    useContentSize: true,
    minWidth: 880,
    minHeight: 560,
    frame: false,
    backgroundColor: '#0b0b0f',
    show: false,
    title: 'Wavy',
    icon: join(import.meta.dirname, '../../resources/icon.ico'),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // a music player's visuals must keep animating when unfocused
      backgroundThrottling: false
    }
  });

  win.once('ready-to-show', () => win.show());

  installThumbnailToolbar(win);

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }

  return win;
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
  initAuth();
  registerIpc();
  initUpdater();

  protocol.handle('wavy-stream', async (req) => {
    const videoId = new URL(req.url).pathname.replace(/^\//, '');
    if (!videoId) return new Response('bad request', { status: 400 });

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

    let res = await net.fetch(stream.url, { headers });
    console.log(`[wavy-stream] ${videoId} upstream=${res.status} ct=${res.headers.get('content-type')} host=${new URL(stream.url).host} range=${range ?? '-'}`);

    // Any upstream failure is a dead source: never hand its error body to the
    // media pipeline (a 429 JSON page was being served as audio). Invalidate and
    // cascade once, then give up with a real error status.
    // Also: `createMediaElementSource` needs CORS headers on the response or
    // the Web Audio graph captures the element and outputs silence.
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type'
    };
    if (res.status >= 400) {
      console.log(`[wavy-stream] ${res.status} from ${stream.source ?? 'youtube'} → rerouting`, videoId);
      const fresh = await rerouteOnFailure(videoId, stream.source);
      const updated = fresh ? streamCache.get(videoId) : null;
      if (!updated) {
        console.error('[wavy-stream] no source left for', videoId);
        return new Response('source unavailable', { status: 502, headers: cors });
      }
      // keep the player's quality chip honest after a reroute — and tell the
      // renderer to restart the track: a byte offset from a different file is
      // garbage (or instantly "ends"), so the new source is served from 0
      BrowserWindow.getAllWindows().forEach((w) =>
        w.webContents.send('wavy:quality', { videoId, quality: updated.quality, rerouted: true })
      );
      // the new source is a different file: restart at bytes=0, never replay
      // the old byte offset across the codec change
      res = await net.fetch(updated.url);
      console.log(`[wavy-stream] ${videoId} retry upstream=${res.status} ct=${res.headers.get('content-type')}`);
      if (res.status >= 400) return new Response('source unavailable', { status: 502, headers: cors });
      stream = updated;
      // the source (and often the codec) changed — the old sniff no longer applies
      invalidateMime(videoId);
    }

    return typedAudio(res, videoId, stream.quality?.codec, range, cors);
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

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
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
  flushLibrary();
});

// CI/dev smoke test: verify search → PO token → full-range streaming, then exit.
if (process.env.WAVY_SMOKE) {
  void app.whenReady().then(() => {
    setTimeout(async () => {
      try {
        const { search, getStream } = await import('./providers/youtube');
        const tracks = await search('daft punk one more time');
        console.log('[smoke] tracks:', tracks.length);
        if (!tracks.length) throw new Error('no tracks');
        const s = await getStream(tracks[0].videoId);
        if (!s) throw new Error('no stream');
        console.log('[smoke] quality:', JSON.stringify(s.quality), '| pot:', s.url.includes('pot='));
        // byte-level inspection across several tracks
        for (const t of tracks.slice(0, 6)) {
          try {
            const st = await getStream(t.videoId);
            if (!st) { console.log(`[smoke] ${t.videoId} resolve=NULL (${t.title.slice(0, 30)})`); continue; }
            const r = await net.fetch(st.url, { headers: { range: 'bytes=0-255' } });
            const buf = new Uint8Array(await r.arrayBuffer());
            const hex = Array.from(buf.slice(0, 20), (b) => b.toString(16).padStart(2, '0')).join(' ');
            console.log(`[smoke] ${t.videoId} q=${st.quality.bitrate}k status=${r.status} ct=${r.headers.get('content-type')} first20=${hex} (${t.title.slice(0, 30)})`);
          } catch (e) {
            console.log(`[smoke] ${t.videoId} bytecheck failed: ${String(e).slice(0, 80)}`);
          }
        }
        for (const spec of ['bytes=0-1023', 'bytes=2000000-2000999', 'bytes=5000000-5000999']) {
          if (!s) break;
          const r = await net.fetch(s.url, { headers: { range: spec } });
          console.log('[smoke]', spec, '→', r.status);
        }
        console.log('[smoke] DONE');
      } catch (err) {
        console.error('[smoke] FAILED:', err);
      } finally {
        app.quit();
      }
    }, 1500);
  });
}
