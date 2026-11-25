import type { Track } from '../shared/types';
import electronRenderer from 'electron/renderer';
const { contextBridge, ipcRenderer } = electronRenderer;

contextBridge.exposeInMainWorld('wavy', {
  search: (query: string) => ipcRenderer.invoke('wavy:search', query),
  resolve: (videoId: string) => ipcRenderer.invoke('wavy:resolve', videoId),
  lyrics: (input: {
    videoId: string;
    title: string;
    author: string;
    album?: string;
    duration?: number;
    provider?: string;
  }) => ipcRenderer.invoke('wavy:lyrics', input),
  providers: () => ipcRenderer.invoke('wavy:providers'),
  libraryGet: () => ipcRenderer.invoke('wavy:library:get'),
  libraryPatch: (
    patch: { recents?: Track[]; likes?: Record<string, boolean>; session?: { queue: Track[]; index: number } | null }
  ) => ipcRenderer.invoke('wavy:library:patch', patch),
  imgdata: (url: string) => ipcRenderer.invoke('wavy:imgdata', url),
  window: (action: 'minimize' | 'maximize' | 'close') => ipcRenderer.send('wavy:window', action)
});
