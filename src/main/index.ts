import electron from 'electron';
const { app, BrowserWindow, Menu, protocol, net } = electron;
type BrowserWindowType = InstanceType<typeof electron.BrowserWindow>;
import { join } from 'node:path';
import { registerIpc } from './ipc';
import { getStream } from './providers/youtube';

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
  registerIpc();

  protocol.handle('wavy-stream', async (req) => {
    const videoId = new URL(req.url).pathname.replace(/^\//, '');
    if (!videoId) return new Response('bad request', { status: 400 });

    const stream = await getStream(videoId);
    if (!stream) {
      console.error('[wavy-stream] unresolvable:', videoId);
      return new Response('unresolvable stream', { status: 502 });
    }

    const headers: Record<string, string> = {};
    const range = req.headers.get('range');
    if (range) headers.Range = range;

    const res = await net.fetch(stream.url, { headers });
    console.log(`[wavy-stream] ${videoId} upstream=${res.status} ct=${res.headers.get('content-type')} range=${range ?? '-'}`);

    // Stream URLs expire / rotate — on 403, re-resolve once and retry.
    if (res.status === 403) {
      console.log('[wavy-stream] 403 → re-resolving', videoId);
      const fresh = await getStream(videoId, true);
      if (fresh) {
        const retry = await net.fetch(fresh.url, { headers });
        return new Response(retry.body, { status: retry.status, headers: retry.headers });
      }
    }

    return new Response(res.body, { status: res.status, headers: res.headers });
  });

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
