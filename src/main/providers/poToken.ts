import { BrowserWindow, ipcMain, app, type BrowserWindow as ElectronBrowserWindow } from 'electron';
type BrowserWindowType = ElectronBrowserWindow;
import { join } from 'node:path';
import { guardAppWindow } from '../windowGuards';

/**
 * Owns the hidden attestation window — a real Chromium context where BotGuard
 * attests for real (shimmed Node environments mint rejected fallback tokens).
 * The main process asks it to mint content-bound PO tokens per video.
 */

interface PendingRequest {
  resolve: (token: string | null) => void;
  timer: NodeJS.Timeout;
}

const pending = new Map<number, PendingRequest>();
let win: BrowserWindowType | null = null;
let ready = false;
let reqId = 0;

function createWindow(): BrowserWindowType {
  const w = new BrowserWindow({
    show: false,
    width: 480,
    height: 360,
    title: 'wavy-attest',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/attest.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  guardAppWindow(w, join(import.meta.dirname, '../renderer'));

  if (process.env.ELECTRON_RENDERER_URL) {
    void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}/attest.html`);
  } else {
    void w.loadFile(join(import.meta.dirname, '../renderer/attest.html'));
  }

  w.on('closed', () => {
    win = null;
    ready = false;
  });

  return w;
}

export async function ensureAttestWindow(): Promise<BrowserWindowType> {
  if (win && !win.isDestroyed() && ready) return win;
  if (!win || win.isDestroyed()) {
    win = createWindow();
    ready = false;
  }
  if (!ready) {
    await new Promise<void>((resolve, reject) => {
      const started = Date.now();
      const check = setInterval(() => {
        if (ready) {
          clearInterval(check);
          resolve();
        } else if (Date.now() - started > 60000) {
          clearInterval(check);
          reject(new Error('attest window did not become ready in 60s'));
        }
      }, 50);
    });
  }
  return win!;
}

ipcMain.on('wavy-attest:ready', (e) => {
  // Only our own attest window may drive the mint plumbing.
  if (win && e.sender !== win.webContents) return;
  ready = true;
});

ipcMain.on('wavy-attest:result', (e, id: number, token: string | null) => {
  if (!win || e.sender !== win.webContents) return;
  const safeToken = typeof token === 'string' && token.length <= 8192 ? token : null;
  const p = pending.get(id);
  if (p) {
    clearTimeout(p.timer);
    pending.delete(id);
    p.resolve(safeToken);
  }
});

/**
 * Mint a PO token bound to `binding` (videoId for playback streams).
 * Returns null on any failure — playback must degrade gracefully, not crash.
 */
export async function mintContentPot(binding: string): Promise<string | null> {
  // Bindings are video ids; anything else is a caller bug, not a mint request.
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(binding ?? '')) return null;
  try {
    const w = await ensureAttestWindow();
    const id = ++reqId;
    return await new Promise<string | null>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve(null);
      }, 30000);
      pending.set(id, { resolve, timer });
      w.webContents.send('wavy-attest:mint', id, binding);
    });
  } catch (err) {
    console.error('[wavy] attest error:', err);
    return null;
  }
}

export function shutdownAttest(): void {
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
  ready = false;
}

app.on('will-quit', () => {
  shutdownAttest();
});
