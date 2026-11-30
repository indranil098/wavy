import { BrowserWindow, app, ipcMain, screen, type WebContents } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PIP_ACTION,
  PIP_CLOSE,
  PIP_HELLO,
  PIP_OPEN,
  PIP_PIN,
  PIP_RESIZE,
  PIP_STATE,
  PIP_VISIBILITY
} from '../shared/pip';
import type { PipAction, PipHello, PipOpenOptions, PipSnapshot } from '../shared/pip';

/**
 * Picture in picture is a real window, not an overlay: it survives the main
 * window being hidden and stays above other apps while pinned. The audio never
 * lives here — the main renderer keeps playing, and this window is a remote
 * control with a face. Position and height are owned by this process because
 * only it can move a native window.
 */

const WIDTH = 388;
const DEFAULT_HEIGHT = 234;
const EDGE = 8;

let pip: BrowserWindow | null = null;
let owner: BrowserWindow | null = null;
let pinned = true;
let quitting = false;
let lastState: PipSnapshot | null = null;
let registered = false;
let saveTimer: NodeJS.Timeout | null = null;

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

function boundsFile(): string {
  return join(app.getPath('userData'), 'pip-window.json');
}

/** Bottom-edge anchor: growing for lyrics must not make the card creep up. */
type PipAnchor = { x: number; bottom: number };

function readAnchor(): PipAnchor | null {
  try {
    const raw = JSON.parse(readFileSync(boundsFile(), 'utf8')) as Partial<PipAnchor>;
    if (typeof raw.x === 'number' && Number.isFinite(raw.x) && typeof raw.bottom === 'number' && Number.isFinite(raw.bottom)) {
      return { x: raw.x, bottom: raw.bottom };
    }
  } catch {
    // first run, or the file was hand-edited — fall back to the corner
  }
  return null;
}

function saveAnchor(): void {
  if (!pip || pip.isDestroyed()) return;
  try {
    const b = pip.getBounds();
    writeFileSync(boundsFile(), JSON.stringify({ x: b.x, bottom: b.y + b.height }));
  } catch {
    // a window position is a convenience; never fail a close over it
  }
}

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveAnchor();
  }, 220);
}

function openBounds(anchor: PipAnchor | null): { x: number; y: number } {
  const probe = anchor ? { x: anchor.x, y: anchor.bottom - DEFAULT_HEIGHT, width: WIDTH, height: DEFAULT_HEIGHT } : null;
  const display = probe
    ? screen.getDisplayMatching(probe)
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const work = display.workArea;
  const x = anchor
    ? clamp(anchor.x, work.x + EDGE, work.x + work.width - WIDTH - EDGE)
    : Math.max(work.x + EDGE, work.x + work.width - WIDTH - 28);
  const bottom = anchor
    ? clamp(anchor.bottom, work.y + DEFAULT_HEIGHT, work.y + work.height - EDGE)
    : work.y + work.height - 44;
  const y = clamp(bottom - DEFAULT_HEIGHT, work.y + EDGE, work.y + work.height - DEFAULT_HEIGHT - EDGE);
  return { x, y };
}

function applyPin(): void {
  if (!pip || pip.isDestroyed()) return;
  applyPinFor(pip);
}

function broadcastPin(): void {
  if (owner && !owner.isDestroyed()) owner.webContents.send(PIP_PIN, pinned);
  if (pip && !pip.isDestroyed()) pip.webContents.send(PIP_PIN, pinned);
}

export function setPipPinned(value: boolean): void {
  pinned = !!value;
  applyPin();
  broadcastPin();
}

function applyPinFor(win: BrowserWindow): void {
  win.setAlwaysOnTop(pinned, 'floating');
  win.setVisibleOnAllWorkspaces(pinned, { visibleOnFullScreen: true });
  // Pinned needs no taskbar entry; unpinned is an ordinary window and must
  // stay reachable after another app takes the foreground.
  win.setSkipTaskbar(pinned);
}

function createPipWindow(anchor: PipAnchor | null): BrowserWindow {
  const { x, y } = openBounds(anchor);
  const win = new BrowserWindow({
    width: WIDTH,
    height: DEFAULT_HEIGHT,
    x,
    y,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: false,
    show: false,
    title: 'Wavy — Now Playing',
    icon: join(import.meta.dirname, '../../resources/icon.ico'),
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // the card's equalizer and record keep animating when the app is hidden
      backgroundThrottling: false
    }
  });

  win.setMenuBarVisibility(false);
  applyPinFor(win);

  win.webContents.on('did-fail-load', () => {
    // A blank transparent window is worse than no window; the main app returns.
    if (!win.isDestroyed()) win.close();
  });

  win.on('moved', scheduleSave);
  win.on('resized', scheduleSave);
  win.on('close', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveAnchor();
  });
  win.on('closed', () => {
    const restore = owner;
    pip = null;
    lastState = null;
    if (restore && !restore.isDestroyed()) {
      restore.webContents.send(PIP_VISIBILITY, false);
      // closing the card should never strand a hidden app: bring it back
      if (!quitting && !restore.isVisible()) {
        if (restore.isMinimized()) restore.restore();
        restore.show();
        restore.focus();
      }
    }
    owner = null;
  });

  win.webContents.on('did-finish-load', () => {
    if (!pip || pip.isDestroyed()) return;
    pip.webContents.send(PIP_PIN, pinned);
    if (lastState) pip.webContents.send(PIP_STATE, lastState);
  });

  win.once('ready-to-show', () => {
    // showInactive keeps focus in the app the listener was using, while the
    // card still appears in front. Pinning decides whether it stays there.
    pip?.showInactive();
  });

  const url = process.env.ELECTRON_RENDERER_URL;
  if (url) void win.loadURL(`${url}/pip.html`);
  else void win.loadFile(join(import.meta.dirname, '../renderer/pip.html'));

  return win;
}

export function openPip(ownerWin: BrowserWindow, pin: boolean): boolean {
  if (ownerWin.isDestroyed()) return false;
  owner = ownerWin;
  pinned = !!pin;

  if (pip && !pip.isDestroyed()) {
    applyPin();
    pip.showInactive();
    pip.webContents.send(PIP_PIN, pinned);
    return true;
  }

  try {
    pip = createPipWindow(readAnchor());
  } catch (err) {
    console.error('[wavy] could not open picture-in-picture:', err);
    pip = null;
    return false;
  }

  if (!ownerWin.isDestroyed()) ownerWin.webContents.send(PIP_VISIBILITY, true);
  return true;
}

export function closePip(): void {
  if (pip && !pip.isDestroyed()) pip.close();
}

export function pipIsOpen(): boolean {
  return !!pip && !pip.isDestroyed();
}

export function preparePipQuit(): void {
  quitting = true;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  saveAnchor();
}

function expandFromPip(): void {
  const win = owner;
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send(PIP_ACTION, { type: 'expand' });
  }
  closePip();
}

function resizePip(height: number): void {
  if (!pip || pip.isDestroyed()) return;
  const next = Math.max(170, Math.min(900, Math.round(height)));
  const b = pip.getBounds();
  if (next === b.height) return;
  const area = screen.getDisplayMatching(b).workArea;
  const bottom = b.y + b.height;
  const y = clamp(bottom - next, area.y + EDGE, area.y + area.height - next - EDGE);
  pip.setBounds({ x: b.x, y, width: b.width, height: next });
}

function isOwnerSender(sender: WebContents): boolean {
  return !!owner && !owner.isDestroyed() && sender === owner.webContents;
}

function isPipSender(sender: WebContents): boolean {
  return !!pip && !pip.isDestroyed() && sender === pip.webContents;
}

export function registerPipIpc(): void {
  if (registered) return;
  registered = true;

  ipcMain.handle(PIP_OPEN, (e, options: PipOpenOptions) => {
    const sender = BrowserWindow.fromWebContents(e.sender);
    if (!sender || sender === pip) return false;
    return openPip(sender, options?.pinned !== false);
  });

  ipcMain.on(PIP_CLOSE, (e) => {
    if (isOwnerSender(e.sender) || isPipSender(e.sender)) closePip();
  });

  ipcMain.on(PIP_PIN, (e, value: boolean) => {
    if (isOwnerSender(e.sender) || isPipSender(e.sender)) setPipPinned(!!value);
  });

  ipcMain.on(PIP_STATE, (e, state: PipSnapshot) => {
    if (!isOwnerSender(e.sender)) return;
    lastState = state;
    if (pip && !pip.isDestroyed()) pip.webContents.send(PIP_STATE, state);
  });

  ipcMain.on(PIP_ACTION, (e, action: PipAction) => {
    if (!isPipSender(e.sender) || !action || typeof action.type !== 'string') return;
    if (action.type === 'close') {
      closePip();
      return;
    }
    if (action.type === 'expand') {
      expandFromPip();
      return;
    }
    if (action.type === 'seek' && !Number.isFinite(action.time)) return;
    if (owner && !owner.isDestroyed()) owner.webContents.send(PIP_ACTION, action);
  });

  ipcMain.on(PIP_RESIZE, (e, height: number) => {
    if (!isPipSender(e.sender) || !Number.isFinite(height)) return;
    resizePip(height);
  });

  ipcMain.handle(PIP_HELLO, (e): PipHello => {
    if (!isPipSender(e.sender)) return { pinned, state: null };
    return { pinned, state: lastState };
  });
}
