const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');

// Enable hardware WebGL & lift Chromium memory pressure throttling for large RAWs
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-webgl');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('disable-background-timer-throttling');

const MIME_MAP = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.dng': 'image/x-adobe-dng',
  '.arw': 'image/x-sony-arw',
  '.cr2': 'image/x-canon-cr2',
  '.cr3': 'image/x-canon-cr3',
  '.nef': 'image/x-nikon-nef',
  '.raf': 'image/x-fuji-raf',
  '.rw2': 'image/x-panasonic-rw2',
  '.orf': 'image/x-olympus-orf',
  '.pef': 'image/x-pentax-pef',
};

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: '#0b0b0c',
    title: 'FilmSim Pocket',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      webgl: true,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    win.loadURL(devUrl);
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

ipcMain.handle('filmsim:open-files', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Open Photos & RAW Files',
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: 'Photos & Camera RAW',
        extensions: [
          'jpg', 'jpeg', 'png', 'webp', 'avif', 'heic', 'heif', 'bmp',
          'dng', 'arw', 'cr2', 'cr3', 'nef', 'raf', 'rw2', 'orf', 'pef',
        ],
      },
      { name: 'All Files', extensions: ['*'] },
    ],
  });

  if (result.canceled || !result.filePaths.length) return [];

  const entries = [];
  for (const filePath of result.filePaths) {
    try {
      const buf = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      entries.push({
        name: path.basename(filePath),
        mimeType: MIME_MAP[ext] || 'application/octet-stream',
        data: new Uint8Array(buf),
      });
    } catch {
      // Skip unreadable files
    }
  }
  return entries;
});

ipcMain.handle('filmsim:save-file', async (_event, payload) => {
  const filename = typeof payload?.filename === 'string' ? path.basename(payload.filename) : 'export.jpg';
  const ext = path.extname(filename).replace('.', '').toLowerCase() || 'jpg';
  const filterName =
    ext === 'zip' ? 'ZIP Archive' : ext === 'png' ? 'PNG Image' : 'JPEG Image';

  const result = await dialog.showSaveDialog({
    title: 'Save Export',
    defaultPath: filename,
    filters: [
      { name: filterName, extensions: [ext] },
      { name: 'All Files', extensions: ['*'] },
    ],
  });

  if (result.canceled || !result.filePath) {
    return { saved: false };
  }

  const data = payload?.data instanceof Uint8Array ? Buffer.from(payload.data) : Buffer.from([]);
  await fs.promises.writeFile(result.filePath, data);
  return { saved: true, path: result.filePath };
});

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
