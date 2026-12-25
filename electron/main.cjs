const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeTheme,
  protocol,
  session,
  shell,
} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_SCHEME = 'filmsim';
const APP_HOST = 'app';
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const OPEN_FILTERS = [
  {
    name: 'Photos & Camera RAW',
    extensions: [
      'jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'avif', 'tif', 'tiff',
      'dng', 'arw', 'cr2', 'cr3', 'nef', 'nrw', 'raf', 'rw2', 'orf', 'pef',
      'srw', '3fr', 'iiq', 'rwl', 'erf', 'mrw', 'x3f', 'raw',
    ],
  },
  {
    name: 'Camera RAW only',
    extensions: [
      'dng', 'arw', 'cr2', 'cr3', 'nef', 'nrw', 'raf', 'rw2', 'orf', 'pef',
      'srw', '3fr', 'iiq', 'rwl', 'erf', 'mrw', 'x3f', 'raw',
    ],
  },
  {
    name: 'Standard images',
    extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'avif', 'tif', 'tiff'],
  },
  { name: 'All files', extensions: ['*'] },
];

const EXT_TO_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.dng': 'image/x-adobe-dng',
};

// Must be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

nativeTheme.themeSource = 'dark';

let mainWindow = null;

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function resolveSafeDistFile(requestUrl) {
  const url = new URL(requestUrl);
  let pathname = decodeURIComponent(url.pathname || '/');
  if (pathname === '/' || pathname === '') {
    pathname = '/index.html';
  }
  const relativePath = pathname.replace(/^\/+/, '');
  const resolved = path.resolve(DIST_DIR, relativePath);
  const relToDist = path.relative(DIST_DIR, resolved);
  if (relToDist.startsWith('..') || path.isAbsolute(relToDist)) {
    return null;
  }
  if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
    return resolved;
  }
  // SPA fallback only for extension-less routes
  if (!path.extname(resolved)) {
    const fallback = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(fallback)) return fallback;
  }
  return null;
}

function sanitizeFilename(name) {
  const base = path.basename(String(name || 'FilmSim_export.jpg'));
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return cleaned || 'FilmSim_export.jpg';
}

function registerProtocolHandler() {
  protocol.handle(APP_SCHEME, async (request) => {
    const filePath = resolveSafeDistFile(request.url);
    if (!filePath) {
      return new Response('Not found', { status: 404 });
    }
    try {
      const data = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
          // Enable crossOriginIsolated so threaded libraw-wasm-mt (1.6.0+) can use SharedArrayBuffer
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'credentialless',
        },
      });
    } catch {
      return new Response('Internal error', { status: 500 });
    }
  });
}

function registerIpcHandlers() {
  ipcMain.handle('filmsim:openFiles', async () => {
    const win = mainWindow || BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win || undefined, {
      title: 'Open photos or RAW files',
      properties: ['openFile', 'multiSelections'],
      filters: OPEN_FILTERS,
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return [];
    }
    const items = [];
    for (const filePath of res.filePaths) {
      try {
        const buf = await fs.promises.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        items.push({
          name: path.basename(filePath),
          data: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
          mimeType: EXT_TO_MIME[ext] || 'application/octet-stream',
        });
      } catch {
        // Skip unreadable files
      }
    }
    return items;
  });

  ipcMain.handle('filmsim:saveFile', async (_event, payload) => {
    const win = mainWindow || BrowserWindow.getFocusedWindow();
    const safeName = sanitizeFilename(payload?.filename);
    const ext = path.extname(safeName).replace('.', '').toLowerCase();
    const filters =
      ext === 'png'
        ? [{ name: 'PNG image', extensions: ['png'] }]
        : ext === 'zip'
          ? [{ name: 'ZIP archive', extensions: ['zip'] }]
          : ext === 'json'
            ? [{ name: 'FilmSim Preset', extensions: ['json'] }]
            : [{ name: 'JPEG image', extensions: ['jpg', 'jpeg'] }];

    const defaultDir =
      ext === 'json'
        ? app.getPath('documents') || app.getPath('downloads')
        : app.getPath('pictures') || app.getPath('downloads');
    const dialogTitle = ext === 'json' ? 'Save FilmSim preset' : 'Save exported photo';
    const res = await dialog.showSaveDialog(win || undefined, {
      title: dialogTitle,
      defaultPath: path.join(defaultDir, safeName),
      filters,
    });
    if (res.canceled || !res.filePath) {
      return { saved: false, cancelled: true };
    }
    const rawData = payload?.data;
    if (!rawData) {
      return { saved: false, error: 'Empty export buffer' };
    }
    const nodeBuf = Buffer.isBuffer(rawData)
      ? rawData
      : Buffer.from(rawData.buffer, rawData.byteOffset, rawData.byteLength);
    await fs.promises.writeFile(res.filePath, nodeBuf);
    return {
      saved: true,
      path: path.dirname(res.filePath),
      filename: path.basename(res.filePath),
    };
  });

  ipcMain.handle('filmsim:chooseSaveDir', async () => {
    const win = mainWindow || BrowserWindow.getFocusedWindow();
    const defaultDir = app.getPath('pictures') || app.getPath('downloads');
    const res = await dialog.showOpenDialog(win || undefined, {
      title: 'Choose folder for exported photos',
      defaultPath: defaultDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
      return null;
    }
    return res.filePaths[0];
  });

  ipcMain.handle('filmsim:saveFileToDir', async (_event, payload) => {
    const targetDir = typeof payload?.dir === 'string' ? payload.dir : '';
    if (!targetDir || !fs.existsSync(targetDir)) {
      return { saved: false, error: 'Selected folder does not exist.' };
    }
    const safeName = sanitizeFilename(payload?.filename);
    const outPath = path.join(targetDir, safeName);
    const rawData = payload?.data;
    if (!rawData) {
      return { saved: false, error: 'Empty export buffer' };
    }
    const nodeBuf = Buffer.isBuffer(rawData)
      ? rawData
      : Buffer.from(rawData.buffer, rawData.byteOffset, rawData.byteLength);
    await fs.promises.writeFile(outPath, nodeBuf);
    return {
      saved: true,
      path: targetDir,
      filename: safeName,
    };
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.ico');
  const winOptions = {
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 540,
    backgroundColor: '#0b0b0c',
    darkTheme: true,
    autoHideMenuBar: true,
    show: false,
    title: 'FilmSim Pocket',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  };
  if (fs.existsSync(iconPath)) {
    winOptions.icon = iconPath;
  }

  mainWindow = new BrowserWindow(winOptions);
  mainWindow.removeMenu();

  mainWindow.once('ready-to-show', () => {
    if (mainWindow) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
}

function configurePermissions() {
  const ses = session.defaultSession;
  const allowed = new Set(['media', 'clipboard-sanitized-write', 'fullscreen']);

  ses.setPermissionCheckHandler((webContents, permission) => {
    const url = webContents?.getURL?.() || '';
    if (url.startsWith(`${APP_SCHEME}://`) && allowed.has(permission)) {
      return true;
    }
    return false;
  });

  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents?.getURL?.() || '';
    if (url.startsWith(`${APP_SCHEME}://`) && allowed.has(permission)) {
      callback(true);
      return;
    }
    callback(false);
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.filmsimpocket.app');
    }
    configurePermissions();
    registerProtocolHandler();
    registerIpcHandlers();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
