const { app, BrowserWindow, ipcMain, dialog, nativeTheme, Menu, shell, net } = require('electron');
const fs = require('fs');
const path = require('path');
const Logic = require('./src/logic.js');
const Catalog = require('./src/catalog.js');

const THEME = {
  dark: { bg: '#0a0a0a', symbol: '#c7c7c7' },
  light: { bg: '#fafafa', symbol: '#404040' },
};
const TITLEBAR_HEIGHT = 52;

let win = null;

// ---------- Storage ----------

const dataDir = () => app.getPath('userData');
const dataFile = () => path.join(dataDir(), 'data.json');
const tmpFile = () => path.join(dataDir(), 'data.json.tmp');
const backupFile = () => path.join(dataDir(), 'data.backup.json');

function timestamp() {
  const d = new Date();
  const p = Logic.pad2;
  return `${Logic.toISODate(d)}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// Returns { data, notice } where notice explains any recovery that happened.
function loadData() {
  const file = dataFile();
  if (!fs.existsSync(file)) return { data: Logic.emptyData(), notice: null };

  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    // Can't read it: leave the file alone and refuse to overwrite it this session.
    return { data: Logic.emptyData(), notice: { kind: 'unreadable', message: err.message, path: file } };
  }

  let reason;
  try {
    const result = Logic.validateData(JSON.parse(raw));
    if (result.ok) return { data: result.data, notice: null };
    reason = result.error;
  } catch (err) {
    reason = `The file isn't valid JSON (${err.message}).`;
  }

  const corruptPath = path.join(dataDir(), `data.corrupt-${timestamp()}.json`);
  fs.renameSync(file, corruptPath);
  return { data: Logic.emptyData(), notice: { kind: 'corrupt', message: reason, path: corruptPath } };
}

let writesBlocked = false;

function writeData(data) {
  if (writesBlocked) throw new Error('Saving is disabled because the existing data file could not be read.');
  const result = Logic.validateData(data);
  if (!result.ok) throw new Error(`Refusing to save invalid data: ${result.error}`);

  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(tmpFile(), JSON.stringify(result.data, null, 2), 'utf8');
  if (fs.existsSync(dataFile())) fs.copyFileSync(dataFile(), backupFile());
  fs.renameSync(tmpFile(), dataFile());
}

// ---------- IPC ----------

ipcMain.handle('data:load', () => {
  const { data, notice } = loadData();
  if (notice && notice.kind === 'unreadable') writesBlocked = true;
  return { data, notice, path: dataFile() };
});

ipcMain.handle('data:save', (_e, data) => {
  try {
    writeData(data);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('data:export', async (_e, data) => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Export Study Tracker data',
    defaultPath: path.join(app.getPath('documents'), `study-tracker-${Logic.todayLocal()}.json`),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePath) return { canceled: true };
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return { ok: true, path: filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('data:import', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    title: 'Import Study Tracker data',
    filters: [{ name: 'JSON', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (canceled || !filePaths.length) return { canceled: true };
  try {
    const result = Logic.validateData(JSON.parse(fs.readFileSync(filePaths[0], 'utf8')));
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, data: result.data, path: filePaths[0] };
  } catch (err) {
    return { ok: false, error: `Couldn't read that file: ${err.message}` };
  }
});

ipcMain.handle('data:reveal', () => {
  shell.showItemInFolder(fs.existsSync(dataFile()) ? dataFile() : dataDir());
});

// ---------- Problem catalogs (LeetCode, USACO) ----------

const bundledCatalogFile = () => path.join(__dirname, 'src', 'data', 'catalog.json');
const cachedCatalogFile = () => path.join(dataDir(), 'catalog.json');

function readCatalog(file) {
  try {
    const cat = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Catalog.isValidCatalog(cat) ? cat : null;
  } catch (err) {
    return null;
  }
}

// The newer of the copy shipped with the app and the last refreshed copy.
ipcMain.handle('catalog:get', () => {
  const bundled = readCatalog(bundledCatalogFile());
  const cached = readCatalog(cachedCatalogFile());
  if (cached && (!bundled || cached.fetchedAt > bundled.fetchedAt)) return cached;
  return bundled;
});

async function fetchJson(url) {
  const res = await net.fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (study-tracker)' } });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return res.json();
}

ipcMain.handle('catalog:refresh', async () => {
  try {
    const [lc, us] = await Promise.all([fetchJson(Catalog.SOURCES.leetcode), fetchJson(Catalog.SOURCES.usaco)]);
    const cat = {
      fetchedAt: new Date().toISOString(),
      leetcode: Catalog.normalizeLeetcode(lc),
      usaco: Catalog.normalizeUsaco(us),
    };
    if (!Catalog.isValidCatalog(cat)) {
      return { ok: false, error: 'The downloaded lists looked incomplete, so the current list was kept.' };
    }
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(cachedCatalogFile(), JSON.stringify(cat), 'utf8');
    return { ok: true, catalog: cat };
  } catch (err) {
    return { ok: false, error: `Couldn't download the problem lists (${err.message}). Check your internet connection.` };
  }
});

// Problem links open in the user's browser; only web links are allowed.
ipcMain.handle('link:open', (_e, url) => {
  if (!Logic.isHttpUrl(url)) return { ok: false };
  shell.openExternal(url.trim());
  return { ok: true };
});

// ---------- Window ----------

function themeColors() {
  return nativeTheme.shouldUseDarkColors ? THEME.dark : THEME.light;
}

function createWindow() {
  const colors = themeColors();
  win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: 'Study Tracker',
    show: false,
    backgroundColor: colors.bg,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: colors.bg, symbolColor: colors.symbol, height: TITLEBAR_HEIGHT },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.once('ready-to-show', () => win.show());

  // Keep links out of the app window.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

nativeTheme.on('updated', () => {
  if (!win) return;
  const colors = themeColors();
  win.setBackgroundColor(colors.bg);
  win.setTitleBarOverlay({ color: colors.bg, symbolColor: colors.symbol, height: TITLEBAR_HEIGHT });
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  Menu.setApplicationMenu(null);
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
