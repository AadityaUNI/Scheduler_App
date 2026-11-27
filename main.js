const { app, BrowserWindow, ipcMain, dialog, nativeTheme, Menu, shell, net, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const Logic = require('./src/logic.js');
const Catalog = require('./src/catalog.js');

const THEME = {
  dark: { bg: '#0a0a0a', symbol: '#c7c7c7' },
  light: { bg: '#fafafa', symbol: '#404040' },
};
const TITLEBAR_HEIGHT = 52;

let win = null;     // the full app
let widget = null;  // the small "today" window that sits on the desktop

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
  return result.data;
}

// ---------- IPC ----------

// The app window and the widget both edit the same data. The file is read
// once; after that this copy is the source of truth, and every save is passed
// on to the other window so neither overwrites the other with stale data.
let current = null;
let loadNotice = null; // kept so whichever window opens later still hears about it

ipcMain.handle('data:load', () => {
  if (!current) {
    const { data, notice } = loadData();
    if (notice && notice.kind === 'unreadable') writesBlocked = true;
    current = data;
    loadNotice = notice;
  }
  return { data: current, notice: loadNotice, path: dataFile() };
});

ipcMain.handle('data:save', (e, data) => {
  try {
    current = writeData(data);
    for (const w of [win, widget]) {
      if (w && !w.isDestroyed() && w.webContents !== e.sender) w.webContents.send('data:changed', current);
    }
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

// ---------- Zoom (Ctrl + / Ctrl - / Ctrl 0, Ctrl + mouse wheel) ----------
// The app menu is turned off, which also removes Electron's built-in zoom
// shortcuts, so they're handled here. The level is remembered between runs.

const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const settingsFile = () => path.join(dataDir(), 'settings.json');

function readSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch (e) {
    return {};
  }
}

function writeSettings(patch) {
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify({ ...readSettings(), ...patch }, null, 2));
  } catch (e) {
    // Not worth bothering the user about; zoom just won't be remembered.
  }
}

function savedZoom() {
  const z = Number(readSettings().zoom);
  return ZOOM_STEPS.includes(z) ? z : 1;
}

function setZoom(factor, { save = true } = {}) {
  if (!win) return;
  win.webContents.setZoomFactor(factor);
  win.webContents.send('zoom:changed', factor);
  if (save) writeSettings({ zoom: factor });
}

// dir: 1 = in, -1 = out, 0 = reset to 100%.
function stepZoom(dir) {
  if (!win) return;
  if (dir === 0) {
    setZoom(1);
    return;
  }
  const cur = win.webContents.getZoomFactor();
  const next = dir > 0
    ? ZOOM_STEPS.find((z) => z > cur + 0.001)
    : [...ZOOM_STEPS].reverse().find((z) => z < cur - 0.001);
  if (next) setZoom(next);
}

function zoomKey(input) {
  if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return null;
  if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') return 1;
  if (input.key === '-' || input.key === '_' || input.code === 'NumpadSubtract') return -1;
  if (input.key === '0' || input.code === 'Numpad0') return 0;
  return null;
}

function themeColors() {
  return nativeTheme.shouldUseDarkColors ? THEME.dark : THEME.light;
}

function createWindow() {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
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

  win.webContents.on('before-input-event', (e, input) => {
    const dir = zoomKey(input);
    if (dir === null) return;
    e.preventDefault();
    stepZoom(dir);
  });
  win.webContents.on('zoom-changed', (_e, direction) => stepZoom(direction === 'in' ? 1 : -1));
  win.webContents.on('did-finish-load', () => setZoom(savedZoom(), { save: false }));

  // Keep links out of the app window.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
}

// ---------- Desktop widget ----------
// A small window with today's planned time windows; ticking one logs it.
// Closing the app window leaves the widget running on its own.

const WIDGET_SIZE = { width: 300, height: 420 };

// Saved bounds, if they still land on a connected screen.
function widgetBounds() {
  const b = readSettings().widgetBounds;
  const valid = b && [b.x, b.y, b.width, b.height].every(Number.isFinite);
  if (valid) {
    const area = screen.getDisplayMatching(b).workArea;
    const visible = b.x < area.x + area.width - 40 && b.x + b.width > area.x + 40
      && b.y >= area.y - 10 && b.y < area.y + area.height - 40;
    if (visible) return b;
  }
  // Default: bottom-right corner of the main screen.
  const area = screen.getPrimaryDisplay().workArea;
  return {
    ...WIDGET_SIZE,
    x: area.x + area.width - WIDGET_SIZE.width - 16,
    y: area.y + area.height - WIDGET_SIZE.height - 16,
  };
}

function widgetPinned() {
  return readSettings().widgetPinned !== false;
}

function openWidget() {
  if (widget) {
    widget.show();
    widget.focus();
    return;
  }
  widget = new BrowserWindow({
    ...widgetBounds(),
    minWidth: 240,
    minHeight: 160,
    maxWidth: 520,
    title: 'Study Tracker – Today',
    frame: false,
    show: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: widgetPinned(),
    backgroundColor: themeColors().bg,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  widget.loadFile(path.join(__dirname, 'src', 'widget.html'));
  widget.once('ready-to-show', () => widget.show());
  widget.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  widget.webContents.on('will-navigate', (e) => e.preventDefault());

  let saveTimer = null;
  const saveBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (widget && !widget.isDestroyed()) writeSettings({ widgetBounds: widget.getBounds() });
    }, 400);
  };
  widget.on('move', saveBounds);
  widget.on('resize', saveBounds);
  widget.on('close', () => {
    clearTimeout(saveTimer);
    writeSettings({ widgetBounds: widget.getBounds() });
  });
  widget.on('closed', () => { widget = null; });
  writeSettings({ widgetOpen: true });
}

// Login items only make sense for the built app. The portable .exe unpacks to
// a temp folder each run, so register the real .exe the user launched.
function loginExe() {
  if (!app.isPackaged) return null;
  return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
}

function widgetState() {
  const exe = loginExe();
  return {
    pinned: widget ? widget.isAlwaysOnTop() : widgetPinned(),
    loginAvailable: !!exe,
    openAtLogin: exe ? app.getLoginItemSettings({ path: exe, args: ['--widget'] }).openAtLogin : false,
  };
}

ipcMain.handle('widget:open', () => openWidget());
ipcMain.handle('widget:close', () => {
  // Closed on purpose: don't bring it back next time the app starts.
  writeSettings({ widgetOpen: false });
  if (widget) widget.close();
});
ipcMain.handle('widget:state', () => widgetState());
ipcMain.handle('widget:pin', (_e, on) => {
  writeSettings({ widgetPinned: !!on });
  if (widget) widget.setAlwaysOnTop(!!on);
  return widgetState();
});
ipcMain.handle('widget:login', (_e, on) => {
  const exe = loginExe();
  if (exe) app.setLoginItemSettings({ openAtLogin: !!on, path: exe, args: ['--widget'] });
  return widgetState();
});
ipcMain.handle('app:open', () => createWindow());

nativeTheme.on('updated', () => {
  const colors = themeColors();
  if (widget) widget.setBackgroundColor(colors.bg);
  if (!win) return;
  win.setBackgroundColor(colors.bg);
  win.setTitleBarOverlay({ color: colors.bg, symbolColor: colors.symbol, height: TITLEBAR_HEIGHT });
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // "StudyTracker.exe --widget" opens just the widget (used for start at login).
  const wantsWidgetOnly = (argv) => argv.includes('--widget');

  app.on('second-instance', (_e, argv) => {
    if (wantsWidgetOnly(argv)) openWidget();
    else createWindow();
  });

  Menu.setApplicationMenu(null);
  app.whenReady().then(() => {
    if (wantsWidgetOnly(process.argv)) {
      openWidget();
      return;
    }
    createWindow();
    if (readSettings().widgetOpen) openWidget();
  });
  app.on('window-all-closed', () => app.quit());
}
