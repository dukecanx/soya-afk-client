const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('soya', {
  version: () => ipcRenderer.invoke('app:version'),
  onUpdate: (cb) => ipcRenderer.on('update', (_e, s) => cb(s)),
  checkUpdate: () => ipcRenderer.send('update:check'),
  installUpdate: () => ipcRenderer.send('update:install')
});
