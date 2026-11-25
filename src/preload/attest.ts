import electronRenderer from 'electron/renderer';
const { contextBridge, ipcRenderer } = electronRenderer;

// Bridge for the hidden attestation window (PO token factory)
contextBridge.exposeInMainWorld('wavyAttest', {
  ready: () => ipcRenderer.send('wavy-attest:ready'),
  onRequest: (cb: (id: number, binding: string) => void) => {
    ipcRenderer.on('wavy-attest:mint', (_e, id: number, binding: string) => void cb(id, binding));
  },
  reply: (id: number, token: string | null) => ipcRenderer.send('wavy-attest:result', id, token)
});
