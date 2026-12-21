const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('filmsimNative', {
  isNative: true,
  isDesktop: true,
  platform: process.platform,
  maxEdgePx: 12288,
  openFiles: () => ipcRenderer.invoke('filmsim:open-files'),
  saveFile: (filename, data, mimeType) =>
    ipcRenderer.invoke('filmsim:save-file', { filename, data, mimeType }),
});
