import electron from 'electron';
const { app, BrowserWindow, Menu, protocol, net } = electron;
type BrowserWindowType = InstanceType<typeof electron.BrowserWindow>;
import { join } from 'node:path';
import { registerIpc } from './ipc';
import { getStream, streamCache } from './providers/youtube';
import { rerouteOnFailure } from './resolver';
import { initAuth } from './providers/auth';

const STREAM_TTL = 5 * 60 * 60 * 1000;

function cachedStream(videoId: string): { url: string; quality: unknown; source?: string; track?: unknown } | null {
  const c = streamCache.get(videoId);
  return c && Date.now() - c.ts < STREAM_TTL ? c : null;
}

// Remote debugging in dev only — lets tooling drive/inspect the renderer
if (process.env.NODE_ENV !== 'production') {
  app.commandLine.appendSwitch('remote-debugging-port', '9222');
}

// Stream requests are served through a privileged custom protocol:
// wavy-stream://s/<videoId>  — videoId lives in the PATH (not host) because
// URL hosts get lowercased and video IDs are case-sensitive.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'wavy-stream',
    privileges: { standard: true, stream: true, supportFetchAPI: true }
  }
]);

function createWindow(): BrowserWindowType {
  const win = new BrowserWindow({
    width: 1120,
    height: 720,
    minWidth: 880,
    minHeight: 560,
    frame: false,
    backgroundColor: '#0b0b0f',
    show: false,
    title: 'Wavy',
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

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  }

  return win;
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  initAuth();
  registerIpc();

  protocol.handle('wavy-stream', async (req) => {
    const videoId = new URL(req.url).pathname.replace(/^\//, '');
    if (!videoId) return new Response('bad request', { status: 400 });

    // multi-source: resolveAny may have cached a Monochrome/JioSaavn URL —
    // only fall back to the YouTube resolver when the cache is cold
    let stream = cachedStream(videoId);
    const cachedWasHit = !!stream;
    console.log(`[wavy-stream] ${videoId} cache=${stream ? 'HIT' : 'MISS'}`);
    if (!stream) stream = await getStream(videoId);
    if (!stream) {
      console.error('[wavy-stream] unresolvable:', videoId);
      return new Response('unresolvable stream', { status: 502 });
    }

    const headers: Record<string, string> = {};
    const range = req.headers.get('range');
    if (range) headers.Range = range;

    const res = await net.fetch(stream.url, { headers });
    console.log(`[wavy-stream] ${videoId} upstream=${res.status} ct=${res.headers.get('content-type')} host=${new URL(stream.url).host} range=${range ?? '-'}`);

    // youtube URLs expire/rotate (403); alternate sources may 429/5xx (rate limits) —
    // either way, invalidate the cache entry and cascade to the next source once
    if (res.status === 403 || (res.status >= 400 && cachedWasHit && stream.source !== 'youtube')) {
      console.log(`[wavy-stream] ${res.status} from ${stream.source ?? 'youtube'} → rerouting`, videoId);
      const fresh = await rerouteOnFailure(videoId, stream.source);
      if (fresh) {
        const updated = streamCache.get(videoId);
        if (updated) {
          // keep the player's quality chip honest after a reroute
          BrowserWindow.getAllWindows().forEach((w) =>
            w.webContents.send('wavy:quality', { videoId, quality: updated.quality })
          );
          const retry = await net.fetch(updated.url, { headers });
          return sniffedAudio(retry);
        }
      }
    }

    return sniffedAudio(res);
  });

  /** Chromium's media pipeline needs a real audio mime type — some upstreams
   *  (Monochrome FLAC) serve application/octet-stream. Sniff magic bytes. */
  async function sniffedAudio(res: Response): Promise<Response> {
    const ct = res.headers.get('content-type') ?? '';
    if (ct.startsWith('audio/') || !res.body) return res;
    const reader = res.body.getReader();
    const { value: first, done } = await reader.read();
    const sniff = mimeFromMagic(first);
    const headers = new Headers(res.headers);
    if (sniff) headers.set('content-type', sniff);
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
            const hex = [...buf.slice(0, 20)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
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
