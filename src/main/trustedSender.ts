import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';

/**
 * Only windows main itself created as app surfaces may use the privileged
 * `wavy:` bridge. A window with no preload (the Google sign-in window, the
 * splash) or a future window can never invoke these channels just by
 * reaching ipcRenderer — sender identity is checked in main, where the
 * invoking webContents cannot be spoofed by page script.
 */

const trustedIds = new Set<number>();

export function markTrustedSender(wc: WebContents): void {
  trustedIds.add(wc.id);
  wc.once('destroyed', () => trustedIds.delete(wc.id));
}

export function isTrustedSender(wc: WebContents): boolean {
  return trustedIds.has(wc.id);
}

export function assertTrustedSender(e: { sender: WebContents }, channel: string): void {
  if (!trustedIds.has(e.sender.id)) {
    throw new Error(`untrusted IPC sender for ${channel}`);
  }
}

type AnyListener = (e: IpcMainInvokeEvent, ...args: never[]) => unknown;

/**
 * Run `register` with ipcMain.handle/on temporarily wrapped so every
 * channel registered inside refuses untrusted senders. Registrations made
 * outside (PiP's, which check their own senders) are untouched.
 */
export function withTrustedSenderGuard<T>(register: () => T): T {
  const originalHandle = ipcMain.handle.bind(ipcMain);
  const originalOn = ipcMain.on.bind(ipcMain);
  const handle = originalHandle as unknown as (channel: string, listener: AnyListener) => void;
  const on = originalOn as unknown as (channel: string, listener: AnyListener) => void;

  ipcMain.handle = ((channel: string, listener: AnyListener) =>
    handle(channel, (e, ...args) => {
      assertTrustedSender(e, channel);
      return listener(e, ...args);
    })) as unknown as typeof ipcMain.handle;

  ipcMain.on = ((channel: string, listener: AnyListener) =>
    on(channel, (e, ...args) => {
      assertTrustedSender(e, channel);
      listener(e, ...args);
    })) as unknown as typeof ipcMain.on;

  try {
    return register();
  } finally {
    ipcMain.handle = originalHandle;
    ipcMain.on = originalOn;
  }
}
