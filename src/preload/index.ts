import type { Track, QualityInfo } from '../shared/types';
import type { AuthAccount } from '../shared/account';
import type { UpdaterEvent } from '../main/updater';
import electronRenderer from 'electron/renderer';
const { contextBridge, ipcRenderer } = electronRenderer;

contextBridge.exposeInMainWorld('wavy', {
  search: (query: string) => ipcRenderer.invoke('wavy:search', query),
  radio: (videoId: string) => ipcRenderer.invoke('wavy:radio', videoId),
  opusUrl: (videoId: string) => ipcRenderer.invoke('wavy:opus-url', videoId),
  opusBytes: (videoId: string) => ipcRenderer.invoke('wavy:opus-bytes', videoId),
  analyze: (input: { videoId: string; pcm: Float32Array; sampleRate: number; durationSec?: number }) =>
    ipcRenderer.invoke('wavy:analysis', input),
  getAnalysis: (videoId: string) => ipcRenderer.invoke('wavy:analysis:get', videoId),
  resolve: (input: { videoId: string; source?: string; title?: string; author?: string; album?: string; duration?: number }) => ipcRenderer.invoke('wavy:resolve', input),
  lyrics: (input: {
    videoId: string;
    title: string;
    author: string;
    album?: string;
    duration?: number;
    provider?: string;
  }) => ipcRenderer.invoke('wavy:lyrics', input),
  providers: () => ipcRenderer.invoke('wavy:providers'),
  authStatus: () => ipcRenderer.invoke('wavy:auth:status'),
  authConnect: () => ipcRenderer.invoke('wavy:auth:connect'),
  authDisconnect: () => ipcRenderer.invoke('wavy:auth:disconnect'),
  onAuthChanged: (cb: (info: { authed: boolean; account: AuthAccount | null }) => void) => {
    ipcRenderer.on('wavy:auth-changed', (_e, info) => cb(info));
  },
  homefeed: () => ipcRenderer.invoke('wavy:homefeed'),
  homefeedMore: () => ipcRenderer.invoke('wavy:homefeed:more'),
  homefeedRefresh: () => ipcRenderer.invoke('wavy:homefeed:refresh'),
  playlist: (id: string) => ipcRenderer.invoke('wavy:playlist', id),
  collection: (id: string) => ipcRenderer.invoke('wavy:collection', id),
  suggestions: (q: string) => ipcRenderer.invoke('wavy:suggestions', q),
  libraryGet: () => ipcRenderer.invoke('wavy:library:get'),
  libraryPatch: (
    patch: {
      recents?: Track[];
      likes?: Record<string, boolean>;
      likedTracks?: Track[];
      session?: { queue: Track[]; index: number } | null;
      settings?: { streamSource?: string };
    }
  ) => ipcRenderer.invoke('wavy:library:patch', patch),
  imgdata: (url: string) => ipcRenderer.invoke('wavy:imgdata', url),
  onQuality: (cb: (info: { videoId: string; quality: QualityInfo; rerouted?: boolean }) => void) => {
    ipcRenderer.on('wavy:quality', (_e, info) => cb(info));
  },
  window: (action: 'minimize' | 'maximize' | 'close') => ipcRenderer.send('wavy:window', action),
  appVersion: () => ipcRenderer.invoke('wavy:app:version'),
  updaterCheck: () => ipcRenderer.invoke('wavy:updater:check') as Promise<unknown>,
  updaterInstall: () => ipcRenderer.send('wavy:updater:install'),
  onUpdater: (cb: (info: UpdaterEvent) => void) => {
    ipcRenderer.on('wavy:updater', (_e, info: UpdaterEvent) => cb(info));
  }
});
