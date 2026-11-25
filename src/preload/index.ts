import electronRenderer from 'electron/renderer';
const { contextBridge, ipcRenderer } = electronRenderer;

contextBridge.exposeInMainWorld('wavy', {
  search: (query: string) => ipcRenderer.invoke('wavy:search', query),
  resolve: (videoId: string) => ipcRenderer.invoke('wavy:resolve', videoId),
  window: (action: 'minimize' | 'maximize' | 'close') => ipcRenderer.send('wavy:window', action)
});
