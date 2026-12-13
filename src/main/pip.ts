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
import type { PipAction, PipHello, PipIslandPosition, PipOpenOptions, PipSize, PipSnapshot } from '../shared/pip';
import { guardAppWindow } from './windowGuards';

/**
 * Picture in picture is a real window, not an overlay: it survives the main
 * window being hidden and stays above other apps while pinned. The audio never
 * lives here — the main renderer keeps playing, and this window is a remote
 * control with a face. Position and height are owned by this process because
 * only it can move a native window.
 */

const COMPACT_WIDTH = 360;
const COMPACT_HEIGHT = 96;
const EXPANDED_WIDTH = 440;
const EDGE = 8;

let pip: BrowserWindow | null = null;
let owner: BrowserWindow | null = null;
let pinned = true;
let appliedPosition: PipIslandPosition = 'top-center';
let quitting = false;
let lastState: PipSnapshot | null = null;
let registered = false;
let saveTimer: NodeJS.Timeout | null = null;

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

function boundsFile(): string {
  return join(app.getPath('userData'), 'pip-window.json');
}

/** Saved native-window placement. `position` is the last preset applied, so reopening only jumps when the setting changes. */
type PipBounds = { x: number; y: number; width: number; height: number; position: PipIslandPosition };

function isPipIslandPosition(value: unknown): value is PipIslandPosition {
  return value === 'top-center' || value === 'top-left' || value === 'top-right' || value === 'bottom-center' || value === 'bottom-right';
}

function readBounds(): PipBounds | null {
  try {
    const raw = JSON.parse(readFileSync(boundsFile(), 'utf8')) as Partial<PipBounds>;
    if (
      typeof raw.x === 'number' && Number.isFinite(raw.x) &&
      typeof raw.y === 'number' && Number.isFinite(raw.y) &&
      typeof raw.width === 'number' && Number.isFinite(raw.width) &&
      typeof raw.height === 'number' && Number.isFinite(raw.height)
    ) {
      return {
        x: raw.x,
        y: raw.y,
        width: raw.width,
        height: raw.height,
        position: isPipIslandPosition(raw.position) ? raw.position : 'top-center'
      };
    }
  } catch {
    // First run (or the old bottom-anchor-only file): migrate to the selected preset.
  }
  return null;
}

function saveBounds(): void {
  if (!pip || pip.isDestroyed()) return;
  try {
    const b = pip.getBounds();
    writeFileSync(boundsFile(), JSON.stringify({ ...b, position: appliedPosition }));
  } catch {
    // a window position is a convenience; never fail a close over it
  }
}

function scheduleSave(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveBounds();
  }, 220);
}

function presetOrigin(position: PipIslandPosition, width: number, height: number, work: Electron.Rectangle): { x: number; y: number } {
  const x = position.endsWith('right')
    ? work.x + work.width - width - EDGE
    : position === 'top-left'
      ? work.x + EDGE
      : work.x + (work.width - width) / 2;
  const y = position.startsWith('bottom')
    ? work.y + work.height - height - EDGE
    : work.y + EDGE;
  return {
    x: clamp(x, work.x + EDGE, work.x + work.width - width - EDGE),
    y: clamp(y, work.y + EDGE, work.y + work.height - height - EDGE)
  };
}

function openBounds(saved: PipBounds | null, position: PipIslandPosition): PipBounds {
  const width = saved && saved.position === position ? clamp(Math.round(saved.width), 300, 560) : COMPACT_WIDTH;
  const height = saved && saved.position === position ? clamp(Math.round(saved.height), COMPACT_HEIGHT, 900) : COMPACT_HEIGHT;
  const probe = saved ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : null;
  const display = probe
    ? screen.getDisplayMatching(probe)
    : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const work = display.workArea;
  if (saved && saved.position === position) {
    const cx = saved.x + saved.width / 2;
    const right = saved.x + saved.width;
    const bottom = saved.y + saved.height;
    const x = position === 'top-center' || position === 'bottom-center'
      ? cx - width / 2
      : position.endsWith('right')
        ? right - width
        : saved.x;
    const y = position.startsWith('bottom') ? bottom - height : saved.y;
    return {
      x: clamp(x, work.x + EDGE, work.x + work.width - width - EDGE),
      y: clamp(y, work.y + EDGE, work.y + work.height - height - EDGE),
      width,
      height,
      position
    };
  }
  const { x, y } = presetOrigin(position, width, height, work);
  return { x, y, width, height, position };
}

function moveToPosition(position: PipIslandPosition): void {
  if (!pip || pip.isDestroyed()) return;
  const b = pip.getBounds();
  const work = screen.getDisplayMatching(b).workArea;
  const { x, y } = presetOrigin(position, b.width, b.height, work);
  appliedPosition = position;
  pip.setBounds({ x, y, width: b.width, height: b.height });
  scheduleSave();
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

function createPipWindow(position: PipIslandPosition): BrowserWindow {
  const bounds = openBounds(readBounds(), position);
  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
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
      // PiP-only preload (seven channels) — never the main bridge.
      preload: join(import.meta.dirname, '../preload/pip.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // the card's equalizer and record keep animating when the app is hidden
      backgroundThrottling: false
    }
  });

  win.setMenuBarVisibility(false);
  guardAppWindow(win, join(import.meta.dirname, '../renderer'));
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
    saveBounds();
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

export function openPip(ownerWin: BrowserWindow, pin: boolean, position?: PipIslandPosition): boolean {
  if (ownerWin.isDestroyed()) return false;
  owner = ownerWin;
  pinned = !!pin;
  const nextPosition = isPipIslandPosition(position) ? position : appliedPosition;

  if (pip && !pip.isDestroyed()) {
    if (nextPosition !== appliedPosition) moveToPosition(nextPosition);
    applyPin();
    pip.showInactive();
    pip.webContents.send(PIP_PIN, pinned);
    return true;
  }

  try {
    appliedPosition = nextPosition;
    pip = createPipWindow(appliedPosition);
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
  saveBounds();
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

function resizePip(size: PipSize | number): void {
  if (!pip || pip.isDestroyed()) return;
  const rawWidth = typeof size === 'number' ? EXPANDED_WIDTH : size?.width;
  const rawHeight = typeof size === 'number' ? size : size?.height;
  if (!Number.isFinite(rawWidth) || !Number.isFinite(rawHeight)) return;
  const nextWidth = clamp(Math.round(rawWidth as number), 300, 560);
  const nextHeight = clamp(Math.round(rawHeight as number), 72, 900);
  const b = pip.getBounds();
  if (nextWidth === b.width && nextHeight === b.height) return;

  const area = screen.getDisplayMatching(b).workArea;
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const workCx = area.x + area.width / 2;
  // Morph around the edge the island is actually resting on. A centred
  // island stays centred; a dragged island grows from its nearest corner
  // instead of snapping back to a preset mid-animation.
  const x = Math.abs(cx - workCx) <= Math.max(90, b.width * 0.35)
    ? cx - nextWidth / 2
    : cx < workCx
      ? b.x
      : b.x + b.width - nextWidth;
  const y = cy < area.y + area.height * 0.35
    ? b.y
    : cy > area.y + area.height * 0.65
      ? b.y + b.height - nextHeight
      : cy - nextHeight / 2;

  pip.setBounds({
    x: clamp(x, area.x + EDGE, area.x + area.width - nextWidth - EDGE),
    y: clamp(y, area.y + EDGE, area.y + area.height - nextHeight - EDGE),
    width: nextWidth,
    height: nextHeight
  });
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
    return openPip(sender, options?.pinned !== false, options?.position);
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
    if (isPipIslandPosition(state?.pipIslandPosition) && state.pipIslandPosition !== appliedPosition) {
      moveToPosition(state.pipIslandPosition);
    }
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

  ipcMain.on(PIP_RESIZE, (e, size: PipSize) => {
    if (!isPipSender(e.sender)) return;
    resizePip(size);
  });

  ipcMain.handle(PIP_HELLO, (e): PipHello => {
    if (!isPipSender(e.sender)) return { pinned, state: null };
    return { pinned, state: lastState };
  });
}
