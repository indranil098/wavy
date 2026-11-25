import electron from 'electron';
const { ipcMain, BrowserWindow, net } = electron;
import { search, resolveStream } from './providers/youtube';
import { getLyrics } from './providers/lyrics';
import { LYRICS_SOURCES } from './providers/lyricsSources';
import { loadLibrary, getLibrary, patchLibrary } from './library';
import type { LyricLine, Track } from '../shared/types';

export function registerIpc() {
  ipcMain.handle('wavy:search', (_e, query: string) => search(String(query ?? '').trim()));

  ipcMain.handle('wavy:resolve', (_e, videoId: string) => resolveStream(String(videoId ?? '')));

  ipcMain.handle('wavy:providers', () =>
    LYRICS_SOURCES.map((s) => ({ id: s.id, name: s.name, wordLevel: s.wordLevel, note: s.note }))
  );

  ipcMain.handle(
    'wavy:lyrics',
    (_e, input: { videoId: string; title: string; author: string; album?: string; duration?: number; provider?: string }) =>
      getLyrics(input, input.provider ?? 'auto')
  );

  ipcMain.handle('wavy:library:get', () => {
    loadLibrary();
    return getLibrary();
  });

  ipcMain.handle(
    'wavy:library:patch',
    (_e, patch: { recents?: Track[]; likes?: Record<string, boolean>; session?: { queue: Track[]; index: number } | null }) =>
      patchLibrary(patch)
  );

  // CORS-proof image bytes for canvas color extraction — proxied through main
  const imgCache = new Map<string, string>();
  ipcMain.handle('wavy:imgdata', async (_e, url: string) => {
    const hit = imgCache.get(url);
    if (hit) return hit;
    const res = await net.fetch(url);
    if (!res.ok) throw new Error(`imgdata ${res.status}`);
    const ct = res.headers.get('content-type') ?? 'image/jpeg';
    const buf = Buffer.from(await res.arrayBuffer());
    const dataUrl = `data:${ct};base64,${buf.toString('base64')}`;
    if (imgCache.size > 80) imgCache.clear();
    imgCache.set(url, dataUrl);
    return dataUrl;
  });

  ipcMain.on('wavy:window', (e, action: string) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win) return;
    if (action === 'minimize') win.minimize();
    else if (action === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
    else if (action === 'close') win.close();
  });
}
