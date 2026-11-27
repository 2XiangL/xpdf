const { randomUUID } = require('node:crypto');
const { existsSync, readFileSync, writeFileSync } = require('node:fs');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { app, BrowserWindow, dialog, ipcMain, net, protocol, safeStorage } = require('electron');

if (process.env.XPDF_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.XPDF_USER_DATA));
}

const APP_ROOT = path.resolve(__dirname, '..');
const RENDERER_DIST = path.join(APP_ROOT, 'dist');
const IS_DEV = process.argv.includes('--dev');
const DEV_URL = process.env.XPDF_DEV_URL ?? (IS_DEV ? 'http://localhost:5173' : null);
const KEY_PLACEHOLDER = '@@XPDF_API_KEY@@';
const DEBUG_PORT = process.env.XPDF_DEBUG_PORT;


if (DEBUG_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', String(DEBUG_PORT));
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'xpdf',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

let mainWindow = null;

function dataFile(name) {
  return path.join(app.getPath('userData'), name);
}

let storage = {};
let storageLoaded = false;

function loadStorage() {
  if (storageLoaded) return storage;
  storageLoaded = true;
  try {
    storage = JSON.parse(readFileSync(dataFile('storage.json'), 'utf8'));
  } catch {
    storage = {};
  }
  return storage;
}

function persistStorage() {
  try {
    writeFileSync(dataFile('storage.json'), JSON.stringify(storage, null, 2));
  } catch (error) {
    console.error('[xpdf] could not persist storage', error);
  }
}

let secrets = {};
let secretsLoaded = false;

function loadSecrets() {
  if (secretsLoaded) return secrets;
  secretsLoaded = true;
  try {
    secrets = JSON.parse(readFileSync(dataFile('secrets.json'), 'utf8'));
  } catch {
    secrets = {};
  }
  return secrets;
}

function persistSecrets() {
  try {
    writeFileSync(dataFile('secrets.json'), JSON.stringify(secrets, null, 2));
  } catch (error) {
    console.error('[xpdf] could not persist secrets', error);
  }
}

async function encryptionAvailable() {
  try {
    if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
      return await safeStorage.isAsyncEncryptionAvailable();
    }
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
}

async function encryptSecret(value) {
  if (typeof safeStorage.encryptStringAsync === 'function') {
    const raw = await safeStorage.encryptStringAsync(value);
    const result =
      raw && typeof raw === 'object' && 'result' in raw ? raw.result : raw;
    return Buffer.isBuffer(result) ? result : Buffer.from(result);
  }
  return safeStorage.encryptString(value);
}

async function decryptSecret(buffer) {
  if (typeof safeStorage.decryptStringAsync === 'function') {
    const raw = await safeStorage.decryptStringAsync(buffer);
    const result =
      raw && typeof raw === 'object' && 'result' in raw ? raw.result : raw;
    if (typeof result === 'string') return result;
    if (result instanceof Uint8Array) return Buffer.from(result).toString('utf8');
    return String(result);
  }
  return safeStorage.decryptString(buffer);
}

async function storeApiKey(profileId, apiKey) {
  if (!(await encryptionAvailable())) {
    throw new Error('OS credential protection is unavailable');
  }
  const encrypted = await encryptSecret(apiKey);
  loadSecrets();
  secrets[profileId] = encrypted.toString('base64');
  persistSecrets();
}

async function readApiKey(profileId) {
  loadSecrets();
  const encoded = secrets[profileId];
  if (!encoded || !(await encryptionAvailable())) return null;
  try {
    return await decryptSecret(Buffer.from(encoded, 'base64'));
  } catch {
    return null;
  }
}

async function keyHint(profileId) {
  const key = await readApiKey(profileId);
  if (!key) return null;
  return `••••${key.slice(-4)}`;
}

function isValidEndpoint(urlString) {
  try {
    const url = new URL(urlString);
    if (url.protocol === 'https:') return true;
    if (url.protocol === 'http:') {
      return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname);
    }
    return false;
  } catch {
    return false;
  }
}

async function injectKey(headers, profileId, allowEmptyKey = false) {
  const key = await readApiKey(profileId);
  if (!key && !allowEmptyKey) throw new Error('NO_KEY');
  const result = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    const text = String(value);
    if (!text.includes(KEY_PLACEHOLDER)) {
      result[name] = text;
      continue;
    }
    if (!key) continue;
    result[name] = text.split(KEY_PLACEHOLDER).join(key);
  }
  return result;
}

function registerProtocol() {
  protocol.handle('xpdf', async (request) => {
    try {
      const url = new URL(request.url);
      let pathname = decodeURIComponent(url.pathname);
      if (pathname === '/' || pathname === '') pathname = '/index.html';
      const target = path.normalize(path.join(RENDERER_DIST, pathname));
      if (!target.startsWith(RENDERER_DIST)) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!existsSync(target)) {
        return new Response('Not found', { status: 404 });
      }
      const upstream = await net.fetch(pathToFileURL(target).toString());
      const headers = new Headers(upstream.headers);
      headers.set(
        'content-security-policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; child-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
      );
      return new Response(upstream.body, {
        status: upstream.status,
        headers,
      });
    } catch (error) {
      return new Response(String(error), { status: 500 });
    }
  });
}

function createWindow() {
  const bounds = loadStorage().windowBounds?.data ?? null;
  const options = {
    width: 1280,
    height: 800,
    minWidth: 1200,
    minHeight: 760,
    frame: false,
    backgroundColor: '#e9ebef',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
  if (
    bounds &&
    Number.isFinite(bounds.x) &&
    Number.isFinite(bounds.y) &&
    Number.isFinite(bounds.width) &&
    Number.isFinite(bounds.height)
  ) {
    options.x = Math.round(bounds.x);
    options.y = Math.round(bounds.y);
    options.width = Math.round(bounds.width);
    options.height = Math.round(bounds.height);
  }

  mainWindow = new BrowserWindow(options);
  mainWindow.once('ready-to-show', () => mainWindow?.show());

  if (DEV_URL) {
    void mainWindow.loadURL(DEV_URL);
  } else {
    void mainWindow.loadURL('xpdf://app/index.html');
  }

  let saveTimer = null;
  const saveBounds = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      loadStorage();
      storage.windowBounds = { version: 1, data: mainWindow.getBounds() };
      persistStorage();
    }, 250);
  };
  mainWindow.on('resize', saveBounds);
  mainWindow.on('move', saveBounds);
  mainWindow.on('close', saveBounds);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

const activeRequests = new Map();

function sendStreamEvent(sender, payload) {
  if (sender.isDestroyed()) return;
  sender.send('ai:event', payload);
}

function registerIpc() {
  ipcMain.handle('dialog:open', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const filePath = result.filePaths[0];
    const buffer = await readFile(filePath);
    return {
      docId: `file:${randomUUID()}`,
      title: path.basename(filePath, path.extname(filePath)),
      bytes: new Uint8Array(buffer),
      fileName: path.basename(filePath),
      path: filePath,
    };
  });

  ipcMain.handle('file:reopen', async (_event, recent) => {
    const filePath = recent?.source?.path;
    if (!filePath || !existsSync(filePath)) return null;
    const buffer = await readFile(filePath);
    return {
      docId: recent.docId,
      title: path.basename(filePath, path.extname(filePath)),
      bytes: new Uint8Array(buffer),
      fileName: path.basename(filePath),
      path: filePath,
    };
  });

  ipcMain.handle('storage:get', (_event, key) => loadStorage()[key]);
  ipcMain.handle('storage:set', (_event, key, value) => {
    loadStorage();
    storage[key] = value;
    persistStorage();
  });
  ipcMain.handle('storage:remove', (_event, key) => {
    loadStorage();
    delete storage[key];
    persistStorage();
  });

  ipcMain.handle('secrets:set', async (_event, profileId, apiKey) => {
    await storeApiKey(profileId, apiKey);
  });
  ipcMain.handle('secrets:hint', async (_event, profileId) => keyHint(profileId));
  ipcMain.handle('secrets:clear', (_event, profileId) => {
    loadSecrets();
    delete secrets[profileId];
    persistSecrets();
  });

  ipcMain.on('window:minimize', () => mainWindow?.minimize());
  ipcMain.on('window:toggleMaximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.on('window:close', () => mainWindow?.close());

  ipcMain.handle('ai:start', async (event, payload) => {
    const { requestId, url, headers, body, profileId, allowEmptyKey } = payload ?? {};
    const sender = event.sender;
    if (!requestId || typeof url !== 'string') return;
    if (!isValidEndpoint(url)) {
      sendStreamEvent(sender, {
        requestId,
        type: 'error',
        status: 400,
        body: 'Invalid provider endpoint URL',
      });
      return;
    }
    let authHeaders;
    try {
      authHeaders = await injectKey(headers, profileId, allowEmptyKey);
    } catch {
      sendStreamEvent(sender, {
        requestId,
        type: 'error',
        status: 401,
        body: 'No API key is stored for this provider',
      });
      return;
    }

    const controller = new AbortController();
    activeRequests.set(requestId, controller);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: authHeaders,
        body: body ?? '',
        signal: controller.signal,
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        sendStreamEvent(sender, {
          requestId,
          type: 'error',
          status: response.status,
          body: text,
        });
        return;
      }
      if (!response.body) {
        sendStreamEvent(sender, {
          requestId,
          type: 'error',
          status: 502,
          body: 'The provider returned an empty response body',
        });
        return;
      }
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done || controller.signal.aborted) break;
        if (value) {
          sendStreamEvent(sender, { requestId, type: 'chunk', chunk: value });
        }
      }
      sendStreamEvent(sender, { requestId, type: 'done' });
    } catch (error) {
      if (controller.signal.aborted) {
        sendStreamEvent(sender, { requestId, type: 'done' });
      } else {
        sendStreamEvent(sender, {
          requestId,
          type: 'error',
          status: 0,
          body: error instanceof Error ? error.message : String(error),
        });
      }
    } finally {
      activeRequests.delete(requestId);
    }
  });

  ipcMain.handle('ai:cancel', (_event, requestId) => {
    activeRequests.get(requestId)?.abort();
  });

  ipcMain.handle('ai:listModels', async (_event, payload) => {
    const { url, headers, profileId, allowEmptyKey } = payload ?? {};
    if (!isValidEndpoint(url)) {
      return { ok: false, status: 400, body: 'Invalid provider endpoint URL' };
    }
    let authHeaders;
    try {
      authHeaders = await injectKey(headers, profileId, allowEmptyKey);
    } catch {
      return { ok: false, status: 401, body: 'No API key is stored for this provider' };
    }
    try {
      const response = await fetch(url, { method: 'GET', headers: authHeaders });
      const text = await response.text().catch(() => '');
      return { ok: response.ok, status: response.status, body: text };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        body: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle('ai:test', async (_event, payload) => {
    const { url, headers, body, profileId, allowEmptyKey } = payload ?? {};
    if (!isValidEndpoint(url)) {
      return { ok: false, status: 400, body: 'Invalid provider endpoint URL' };
    }
    let authHeaders;
    try {
      authHeaders = await injectKey(headers, profileId, allowEmptyKey);
    } catch {
      return { ok: false, status: 401, body: 'No API key is stored for this provider' };
    }
    const startedAt = Date.now();
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: authHeaders,
        body: body ?? '',
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        return { ok: false, status: response.status, body: text };
      }
      if (response.body) {
        const reader = response.body.getReader();
        await reader.read();
        await reader.cancel().catch(() => undefined);
      }
      return { ok: true, latencyMs: Date.now() - startedAt };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        body: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

app.whenReady().then(() => {
  registerProtocol();
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});



