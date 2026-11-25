import electron from 'electron';
const { ipcMain, BrowserWindow, net } = electron;
import { search } from './providers/youtube';
import { resolveForPlayback } from './resolver';
import { getLyrics } from './providers/lyrics';
import { LYRICS_SOURCES } from './providers/lyricsSources';
import { loadLibrary, getLibrary, patchLibrary } from './library';
import { openAuthWindow, signOut, storedAccount, isAuthed } from './providers/auth';
import { getHomeFeed, getPlaylistTracks, isSignedIn, getSearchSuggestions } from './providers/youtube';
import type { LyricLine, Track } from '../shared/types';

export function registerIpc() {
  ipcMain.handle('wavy:auth:status', () => ({ authed: isAuthed(), account: storedAccount() ?? null }));

  ipcMain.handle('wavy:auth:connect', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const done = await new Promise<boolean>((resolve) => {
      void openAuthWindow((ok) => resolve(ok));
    });
    // after cookies are captured, pull the account profile through YouTube Music
    let account: { name: string; email: string; thumb: string } | null = null;
    try {
      const client = await (await import('./providers/youtube')).getClientAccountInfo();
      account = client;
    } catch {
      account = null;
    }
    if (done) void win?.webContents.send('wavy:auth-changed', { authed: true, account });
    return { authed: done, account };
  });

  ipcMain.handle('wavy:auth:disconnect', async (e) => {
    await signOut();
    void e.sender.send('wavy:auth-changed', { authed: false, account: null });
    return { authed: false, account: null };
  });

  ipcMain.handle('wavy:homefeed', () => getHomeFeed());
  ipcMain.handle('wavy:suggestions', (_e, q: string) => getSearchSuggestions(String(q ?? '')));
  ipcMain.handle('wavy:playlist', (_e, playlistId: string) => getPlaylistTracks(String(playlistId ?? '')));


  ipcMain.handle('wavy:search', (_e, query: string) => search(String(query ?? '').trim()));

  ipcMain.handle(
    'wavy:resolve',
    (
      _e,
      input: { videoId: string; source?: string; title?: string; author?: string; album?: string; duration?: number }
    ) =>
      resolveForPlayback(
        String(input?.videoId ?? ''),
        input?.title
          ? {
              videoId: String(input?.videoId ?? ''),
              title: input.title,
              author: input?.author ?? '',
              album: input?.album,
              duration: input?.duration
            }
          : null,
        input?.source ?? 'auto'
      )
  );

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
    (_e, patch: { recents?: Track[]; likes?: Record<string, boolean>; session?: { queue: Track[]; index: number } | null; settings?: { streamSource?: string } }) =>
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
