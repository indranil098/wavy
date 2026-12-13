import { contextBridge, ipcRenderer } from 'electron';
import type { PipAction, PipHello, PipSize, PipSnapshot } from '../shared/pip';

// Channel names duplicated from src/shared/pip.ts ON PURPOSE: sandboxed
// preloads cannot require relative chunk files, so this preload must be a
// single self-contained bundle and cannot share a chunk with the main
// preload. Keep these strings in sync with shared/pip.ts.
const PIP_HELLO = 'wavy:pip:hello';
const PIP_STATE = 'wavy:pip:state';
const PIP_PIN = 'wavy:pip:pin';
const PIP_ACTION = 'wavy:pip:action';
const PIP_RESIZE = 'wavy:pip:resize';
const PIP_CLOSE = 'wavy:pip:close';

/**
 * The PiP card's entire bridge — seven channels and nothing else. The card
 * previously shared the main window's full preload, which meant every
 * `wavy:` channel (auth, updater, library mutation…) was one confused-
 * deputy away from a window that should only ever say "next track".
 */
contextBridge.exposeInMainWorld('wavyPip', {
  pipHello: () => ipcRenderer.invoke(PIP_HELLO) as Promise<PipHello>,
  onPipState: (cb: (state: PipSnapshot) => void) => {
    const handler = (_e: unknown, state: PipSnapshot) => cb(state);
    ipcRenderer.on(PIP_STATE, handler);
    return () => ipcRenderer.removeListener(PIP_STATE, handler);
  },
  onPipPin: (cb: (pinned: boolean) => void) => {
    const handler = (_e: unknown, pinned: boolean) => cb(pinned);
    ipcRenderer.on(PIP_PIN, handler);
    return () => ipcRenderer.removeListener(PIP_PIN, handler);
  },
  pipSetPinned: (pinned: boolean) => ipcRenderer.send(PIP_PIN, !!pinned),
  pipAction: (action: PipAction) => ipcRenderer.send(PIP_ACTION, action),
  pipResize: (size: PipSize) => ipcRenderer.send(PIP_RESIZE, size),
  pipClose: () => ipcRenderer.send(PIP_CLOSE)
});
