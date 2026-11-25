import electron from 'electron';
const { ipcMain, BrowserWindow } = electron;
import { search, resolveStream } from './providers/youtube';

export function registerIpc() {
  ipcMain.handle('wavy:search', (_e, query: string) => search(String(query ?? '').trim()));

  ipcMain.handle('wavy:resolve', (_e, videoId: string) => resolveStream(String(videoId ?? '')));

  ipcMain.on('wavy:window', (e, action: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (action === 'minimize') win.minimize();
    else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === 'close') win.close();
  });
}
