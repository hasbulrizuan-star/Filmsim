const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('filmsimNative', {
  isNative: true,
  isDesktop: true,
  platform: process.platform,
  maxEdgePx: 12288,
  openFiles: () => ipcRenderer.invoke('filmsim:openFiles'),
  saveFile: (filename, data, mimeType) =>
    ipcRenderer.invoke('filmsim:saveFile', { filename, data, mimeType }),
  chooseSaveDir: () => ipcRenderer.invoke('filmsim:chooseSaveDir'),
  saveFileToDir: (dir, filename, data, mimeType) =>
    ipcRenderer.invoke('filmsim:saveFileToDir', { dir, filename, data, mimeType }),
});
