import {
  app,
  BrowserWindow,
  Menu,
  Notification,
  dialog,
  ipcMain,
  nativeTheme,
  net,
  screen,
  shell,
  type BrowserWindowConstructorOptions,
  type Input,
  type Rectangle,
  type WebContents,
} from 'electron';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import * as Catalog from '../src/shared/catalog';
import * as Focus from '../src/shared/focus-lock';
import * as Logic from '../src/shared/logic';
import * as StudyTimer from '../src/shared/study-timer';
import type {
  ActiveLock,
  Catalog as CatalogData,
  DataLoadNotice,
  LockState,
  PublicStudyState,
  StudyData,
  StudyGroup,
  StudyStore,
  SupabaseConfig,
  SyncStatus,
  WidgetMode,
  WidgetState,
} from '../src/shared/types';
import { createClient, type GroupSyncClient, type GroupSyncError } from './group-sync';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase-config';

// Compiled file runs from dist-electron/electron/main.js; resolve repo/asar root cleanly.
const APP_ROOT = path.resolve(__dirname, '..', '..');

const THEME = {
  dark: { bg: '#0a0a0a', symbol: '#c7c7c7' },
  light: { bg: '#fafafa', symbol: '#404040' },
};
const TITLEBAR_HEIGHT = 52;

const BUILTIN_SUPABASE_CONFIG: SupabaseConfig = {
  url: SUPABASE_URL,
  anonKey: SUPABASE_ANON_KEY,
};

let win: BrowserWindow | null = null; // the full app
let widget: BrowserWindow | null = null; // the small "today" window that sits on the desktop

// ---------- Storage ----------

const dataDir = () => app.getPath('userData');
const dataFile = () => path.join(dataDir(), 'data.json');
const tmpFile = () => path.join(dataDir(), 'data.json.tmp');
const backupFile = () => path.join(dataDir(), 'data.backup.json');

function timestamp(): string {
  const d = new Date();
  const p = Logic.pad2;
  return `${Logic.toISODate(d)}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// Returns { data, notice } where notice explains any recovery that happened.
function loadData(): { data: StudyData; notice: DataLoadNotice | null } {
  const file = dataFile();
  if (!fs.existsSync(file)) return { data: Logic.emptyData(), notice: null };

  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    // Can't read it: leave the file alone and refuse to overwrite it this session.
    return {
      data: Logic.emptyData(),
      notice: { kind: 'unreadable', message: (err as Error).message, path: file },
    };
  }

  let reason: string;
  try {
    const result = Logic.validateData(JSON.parse(raw));
    if (result.ok) return { data: result.data, notice: null };
    reason = result.error;
  } catch (err) {
    reason = `The file isn't valid JSON (${(err as Error).message}).`;
  }

  const corruptPath = path.join(dataDir(), `data.corrupt-${timestamp()}.json`);
  fs.renameSync(file, corruptPath);
  return { data: Logic.emptyData(), notice: { kind: 'corrupt', message: reason, path: corruptPath } };
}

let writesBlocked = false;

function writeData(data: unknown): StudyData {
  if (writesBlocked) throw new Error('Saving is disabled because the existing data file could not be read.');
  const result = Logic.validateData(data);
  if (!result.ok) throw new Error(`Refusing to save invalid data: ${result.error}`);

  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(tmpFile(), JSON.stringify(result.data, null, 2), 'utf8');
  if (fs.existsSync(dataFile())) fs.copyFileSync(dataFile(), backupFile());
  fs.renameSync(tmpFile(), dataFile());
  return result.data;
}

// ---------- Data IPC ----------

// The app window and the widget both edit the same data. The file is read
// once; after that this copy is the source of truth, and every save is passed
// on to the other window so neither overwrites the other with stale data.
let current: StudyData | null = null;
let loadNotice: DataLoadNotice | null = null; // kept so whichever window opens later still hears about it

ipcMain.handle('data:load', () => {
  if (!current) {
    const { data, notice } = loadData();
    if (notice && notice.kind === 'unreadable') writesBlocked = true;
    current = data;
    loadNotice = notice;
  }
  return { data: current, notice: loadNotice, path: dataFile() };
});

ipcMain.handle('data:save', (e, data: unknown) => {
  try {
    current = writeData(data);
    for (const w of [win, widget]) {
      if (w && !w.isDestroyed() && w.webContents !== e.sender) w.webContents.send('data:changed', current);
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
});

ipcMain.handle('data:export', async (_e, data: unknown) => {
  const { canceled, filePath } = await (win
    ? dialog.showSaveDialog(win, {
        title: 'Export Study Tracker data',
        defaultPath: path.join(app.getPath('documents'), `study-tracker-${Logic.todayLocal()}.json`),
        filters: [{ name: 'JSON', extensions: ['json'] }],
      })
    : dialog.showSaveDialog({
        title: 'Export Study Tracker data',
        defaultPath: path.join(app.getPath('documents'), `study-tracker-${Logic.todayLocal()}.json`),
        filters: [{ name: 'JSON', extensions: ['json'] }],
      }));
  if (canceled || !filePath) return { canceled: true };
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
    return { ok: true, path: filePath };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
});

ipcMain.handle('data:import', async () => {
  const { canceled, filePaths } = await (win
    ? dialog.showOpenDialog(win, {
        title: 'Import Study Tracker data',
        filters: [{ name: 'JSON', extensions: ['json'] }],
        properties: ['openFile'],
      })
    : dialog.showOpenDialog({
        title: 'Import Study Tracker data',
        filters: [{ name: 'JSON', extensions: ['json'] }],
        properties: ['openFile'],
      }));
  if (canceled || !filePaths.length) return { canceled: true };
  try {
    const result = Logic.validateData(JSON.parse(fs.readFileSync(filePaths[0], 'utf8')));
    if (!result.ok) return { ok: false, error: result.error };
    return { ok: true, data: result.data, path: filePaths[0] };
  } catch (err) {
    return { ok: false, error: `Couldn't read that file: ${(err as Error).message}` };
  }
});

ipcMain.handle('data:reveal', () => {
  shell.showItemInFolder(fs.existsSync(dataFile()) ? dataFile() : dataDir());
});

// ---------- Problem catalogs (LeetCode, USACO) ----------

const bundledCatalogFile = () => path.join(APP_ROOT, 'src', 'data', 'catalog.json');
const cachedCatalogFile = () => path.join(dataDir(), 'catalog.json');

function readCatalog(file: string): CatalogData | null {
  try {
    const cat = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Catalog.isValidCatalog(cat) ? cat : null;
  } catch {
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

async function fetchJson(url: string): Promise<unknown> {
  const res = await net.fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (study-tracker)' } });
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`);
  return res.json();
}

ipcMain.handle('catalog:refresh', async () => {
  try {
    const [lc, us] = await Promise.all([
      fetchJson(Catalog.SOURCES.leetcode),
      fetchJson(Catalog.SOURCES.usaco),
    ]);
    const cat: CatalogData = {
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
    return {
      ok: false,
      error: `Couldn't download the problem lists (${(err as Error).message}). Check your internet connection.`,
    };
  }
});

// Problem links open in the user's browser; only web links are allowed.
ipcMain.handle('link:open', (_e, url: unknown) => {
  if (!Logic.isHttpUrl(url)) return { ok: false };
  shell.openExternal(url.trim());
  return { ok: true };
});

// ---------- Group Study Timer & Supabase Sync ----------

const studyFile = () => path.join(dataDir(), 'study-groups.json');
const studyTmpFile = () => path.join(dataDir(), 'study-groups.json.tmp');
const studyBackupFile = () => path.join(dataDir(), 'study-groups.backup.json');

let studyStore: StudyStore | null = null;
let studyWritesBlocked = false;
let studyVersion = 0;
let historySyncNeeded = false;
let syncStatus: SyncStatus = 'idle';
let syncError: string | null = null;
let syncInFlight = false;
let syncQueued = false;

function normalizeGroupMeta(g: unknown): StudyGroup | null {
  if (!g || typeof g !== 'object') return null;
  const raw = g as Record<string, unknown>;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Study Group',
    invite_code: typeof raw.invite_code === 'string' ? raw.invite_code : '',
    member_count: Number.isFinite(Number(raw.member_count)) ? Number(raw.member_count) : 1,
    studying_count: Number.isFinite(Number(raw.studying_count)) ? Number(raw.studying_count) : 0,
  };
}

function writeStudyStore(store: StudyStore): StudyStore {
  if (studyWritesBlocked) return store;
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(studyTmpFile(), JSON.stringify(store, null, 2), 'utf8');
  if (fs.existsSync(studyFile())) fs.copyFileSync(studyFile(), studyBackupFile());
  fs.renameSync(studyTmpFile(), studyFile());
  return store;
}

function loadStudyStore(): StudyStore {
  const file = studyFile();
  if (!fs.existsSync(file)) {
    const fresh = StudyTimer.emptyStudyStore();
    try {
      writeStudyStore(fresh);
    } catch {
      // Ignore initial persistence error; keep in-memory store.
    }
    return fresh;
  }

  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    studyWritesBlocked = true;
    return StudyTimer.emptyStudyStore();
  }

  try {
    const parsed = JSON.parse(raw);
    const { store, needsSave, rolledOver } = StudyTimer.normalizeStudyStore(parsed);
    const hasPastHistory = Object.keys(store.dailyHistory || {}).some(
      (d) => d !== store.timer.day && (store.dailyHistory![d] || 0) > 0
    );
    if (rolledOver) {
      historySyncNeeded = true;
      if (store.groups.length > 0) store.pendingSync = true;
    } else if (hasPastHistory) {
      historySyncNeeded = true;
    }
    if (needsSave || rolledOver) {
      try {
        writeStudyStore(store);
      } catch {
        // Ignore
      }
    }
    return store;
  } catch {
    const corruptPath = path.join(dataDir(), `study-groups.corrupt-${timestamp()}.json`);
    try {
      fs.renameSync(file, corruptPath);
    } catch {
      // Ignore
    }
    const fresh = StudyTimer.emptyStudyStore();
    try {
      writeStudyStore(fresh);
    } catch {
      // Ignore
    }
    return fresh;
  }
}

function ensureStudyStore(): StudyStore {
  if (!studyStore) studyStore = loadStudyStore();
  return studyStore;
}

function createSyncClient(): GroupSyncClient {
  return createClient(BUILTIN_SUPABASE_CONFIG);
}

function publicStudyState(): PublicStudyState {
  const s = ensureStudyStore();
  return {
    version: studyVersion,
    profile: {
      userId: s.profile.userId,
      displayName: s.profile.displayName,
    },
    timer: s.timer,
    activeGroupId: s.activeGroupId,
    groups: s.groups,
    dailyHistory: s.dailyHistory || {},
    supabaseConfigured: true,
    lastSyncedAt: s.lastSyncedAt,
    pendingSync: s.pendingSync,
    syncStatus,
    syncError,
  };
}

function broadcastStudy(excludeSender: WebContents | null = null): void {
  const payload = publicStudyState();
  for (const w of [win, widget]) {
    if (w && !w.isDestroyed() && w.webContents !== excludeSender) {
      w.webContents.send('study:changed', payload);
    }
  }
}

async function flushPendingSyncIfNeeded(client: GroupSyncClient): Promise<void> {
  const s = ensureStudyStore();
  if ((!s.pendingSync && !historySyncNeeded) || s.groups.length === 0) return;
  const targetVersion = studyVersion;
  if (s.pendingSync) {
    await client.syncStudyStatus({
      profile: s.profile,
      timer: s.timer,
      nowMs: Date.now(),
    });
    if (studyVersion === targetVersion) {
      s.pendingSync = false;
    }
  }
  if (historySyncNeeded) {
    await client.syncStudyHistory({
      profile: s.profile,
      logs: StudyTimer.historyLogEntries(s.dailyHistory, s.timer, Date.now()),
    });
    if (studyVersion === targetVersion) {
      historySyncNeeded = false;
    }
  }
  s.lastSyncedAt = new Date().toISOString();
  syncStatus = 'synced';
  syncError = null;
  writeStudyStore(s);
}

async function triggerBackgroundSync(): Promise<void> {
  const s = ensureStudyStore();
  if (s.groups.length === 0) {
    const changed = s.pendingSync || syncStatus !== 'idle' || syncError !== null;
    s.pendingSync = false;
    historySyncNeeded = false;
    syncStatus = 'idle';
    syncError = null;
    if (changed) {
      writeStudyStore(s);
      broadcastStudy();
    }
    return;
  }

  if (syncInFlight) {
    syncQueued = true;
    return;
  }

  syncInFlight = true;
  try {
    do {
      syncQueued = false;
      const store = ensureStudyStore();
      if (store.groups.length === 0) {
        store.pendingSync = false;
        historySyncNeeded = false;
        syncStatus = 'idle';
        syncError = null;
        writeStudyStore(store);
        broadcastStudy();
        break;
      }

      const targetVersion = studyVersion;
      syncStatus = 'syncing';
      syncError = null;
      broadcastStudy();

      try {
        const client = createSyncClient();
        await client.syncStudyStatus({
          profile: store.profile,
          timer: store.timer,
          nowMs: Date.now(),
        });
        if (studyVersion === targetVersion) {
          store.pendingSync = false;
        }
        if (historySyncNeeded) {
          await client.syncStudyHistory({
            profile: store.profile,
            logs: StudyTimer.historyLogEntries(store.dailyHistory, store.timer, Date.now()),
          });
          if (studyVersion === targetVersion) {
            historySyncNeeded = false;
          }
        }
        store.lastSyncedAt = new Date().toISOString();
        syncStatus = 'synced';
        syncError = null;
        writeStudyStore(store);
        broadcastStudy();
      } catch (err) {
        const syncErr = err as GroupSyncError | undefined;
        store.pendingSync = true;
        syncStatus = syncErr?.offline ? 'offline' : 'error';
        syncError = syncErr ? syncErr.message : 'Sync failed.';
        writeStudyStore(store);
        broadcastStudy();
        if (!syncQueued) break;
      }
    } while (syncQueued || ensureStudyStore().pendingSync || historySyncNeeded);
  } finally {
    syncInFlight = false;
  }
}

ipcMain.handle('study:load', () => {
  const s = ensureStudyStore();
  const nowMs = Date.now();
  const rolled = StudyTimer.normalizeTimer(s.timer, nowMs);
  if (rolled.day !== s.timer.day) {
    s.dailyHistory = StudyTimer.recordTimerInHistory(s.dailyHistory, s.timer, nowMs);
    s.dailyHistory = StudyTimer.recordTimerInHistory(s.dailyHistory, rolled, nowMs);
    studyVersion++;
    s.timer = rolled;
    historySyncNeeded = true;
    if (s.groups.length > 0) s.pendingSync = true;
    writeStudyStore(s);
  }
  if (s.groups.length > 0 && (s.pendingSync || historySyncNeeded)) {
    void triggerBackgroundSync();
  }
  return publicStudyState();
});

ipcMain.handle('study:saveTimer', (e, timer: unknown) => {
  const s = ensureStudyStore();
  const nowMs = Date.now();
  const normalized = StudyTimer.normalizeTimer(timer, nowMs);
  if (s.timer.day !== normalized.day) {
    s.dailyHistory = StudyTimer.recordTimerInHistory(s.dailyHistory, s.timer, nowMs);
    historySyncNeeded = true;
  }
  s.dailyHistory = StudyTimer.recordTimerInHistory(s.dailyHistory, normalized, nowMs);
  s.timer = normalized;
  studyVersion++;
  s.pendingSync = s.groups.length > 0;
  writeStudyStore(s);
  broadcastStudy(e.sender);
  void triggerBackgroundSync();
  return { ok: true, state: publicStudyState() };
});

ipcMain.handle('study:setProfile', (_e, payload: string | { displayName?: unknown } | undefined) => {
  const rawName = typeof payload === 'string' ? payload : payload?.displayName;
  const v = StudyTimer.validateDisplayName(rawName);
  if (!v.ok) return { ok: false, error: v.error, state: publicStudyState() };
  const s = ensureStudyStore();
  s.profile.displayName = v.value;
  studyVersion++;
  s.pendingSync = s.groups.length > 0;
  writeStudyStore(s);
  broadcastStudy();
  void triggerBackgroundSync();
  return { ok: true, state: publicStudyState() };
});

ipcMain.handle('study:createGroup', async (_e, payload: { name?: unknown; displayName?: unknown } = {}) => {
  const s = ensureStudyStore();
  if (payload.displayName !== undefined) {
    const vd = StudyTimer.validateDisplayName(payload.displayName);
    if (!vd.ok) return { ok: false, error: vd.error, state: publicStudyState() };
    s.profile.displayName = vd.value;
  }
  const vg = StudyTimer.validateGroupName(payload.name);
  if (!vg.ok) return { ok: false, error: vg.error, state: publicStudyState() };

  try {
    const nowMs = Date.now();
    const client = createSyncClient();
    const group = await client.createStudyGroup({
      name: vg.value,
      profile: s.profile,
      timer: s.timer,
      nowMs,
    });
    const meta = normalizeGroupMeta({
      ...group,
      member_count: 1,
      studying_count: s.timer.status === 'studying' ? 1 : 0,
    });
    if (meta) {
      s.groups = [...s.groups.filter((g) => g.id !== meta.id), meta];
      s.activeGroupId = meta.id;
    }
    const logs = StudyTimer.historyLogEntries(s.dailyHistory, s.timer, nowMs);
    if (logs.some((entry) => entry.study_day !== s.timer.day && entry.accumulated_seconds > 0)) {
      try {
        await client.syncStudyHistory({ profile: s.profile, logs });
        historySyncNeeded = false;
      } catch {
        historySyncNeeded = true;
      }
    }
    s.pendingSync = false;
    s.lastSyncedAt = new Date().toISOString();
    syncStatus = 'synced';
    syncError = null;
    studyVersion++;
    writeStudyStore(s);
    broadcastStudy();
    return { ok: true, group, state: publicStudyState() };
  } catch (err) {
    const syncErr = err as GroupSyncError | undefined;
    return {
      ok: false,
      error: syncErr ? syncErr.message : 'Could not create group.',
      offline: Boolean(syncErr?.offline),
      state: publicStudyState(),
    };
  }
});

ipcMain.handle('study:joinGroup', async (_e, payload: { inviteCode?: unknown; displayName?: unknown } = {}) => {
  const s = ensureStudyStore();
  if (payload.displayName !== undefined) {
    const vd = StudyTimer.validateDisplayName(payload.displayName);
    if (!vd.ok) return { ok: false, error: vd.error, state: publicStudyState() };
    s.profile.displayName = vd.value;
  }
  const vc = StudyTimer.validateInviteCode(payload.inviteCode);
  if (!vc.ok) return { ok: false, error: vc.error, state: publicStudyState() };

  try {
    const nowMs = Date.now();
    const client = createSyncClient();
    const group = await client.joinStudyGroup({
      inviteCode: vc.value,
      profile: s.profile,
      timer: s.timer,
      nowMs,
    });
    const meta = normalizeGroupMeta(group);
    if (meta) {
      const existing = s.groups.find((g) => g.id === meta.id);
      s.groups = existing
        ? s.groups.map((g) => (g.id === meta.id ? { ...g, ...meta } : g))
        : [...s.groups, meta];
      s.activeGroupId = meta.id;
    }
    const logs = StudyTimer.historyLogEntries(s.dailyHistory, s.timer, nowMs);
    if (logs.some((entry) => entry.study_day !== s.timer.day && entry.accumulated_seconds > 0)) {
      try {
        await client.syncStudyHistory({ profile: s.profile, logs });
        historySyncNeeded = false;
      } catch {
        historySyncNeeded = true;
      }
    }
    s.pendingSync = false;
    s.lastSyncedAt = new Date().toISOString();
    syncStatus = 'synced';
    syncError = null;
    studyVersion++;
    writeStudyStore(s);
    broadcastStudy();
    return { ok: true, group, state: publicStudyState() };
  } catch (err) {
    const syncErr = err as GroupSyncError | undefined;
    return {
      ok: false,
      error: syncErr ? syncErr.message : 'Could not join group.',
      offline: Boolean(syncErr?.offline),
      state: publicStudyState(),
    };
  }
});

ipcMain.handle('study:leaveGroup', async (_e, groupId?: string | null) => {
  const s = ensureStudyStore();
  const targetId = groupId || s.activeGroupId;
  if (!targetId) {
    return { ok: false, error: 'No study group selected.', state: publicStudyState() };
  }

  try {
    const client = createSyncClient();
    await client.leaveStudyGroup({ groupId: targetId, profile: s.profile });
    s.groups = s.groups.filter((g) => g.id !== targetId);
    if (s.activeGroupId === targetId) {
      s.activeGroupId = s.groups[0]?.id || null;
    }
    if (s.groups.length === 0) {
      s.pendingSync = false;
      historySyncNeeded = false;
    }
    studyVersion++;
    writeStudyStore(s);
    broadcastStudy();
    return { ok: true, state: publicStudyState() };
  } catch (err) {
    const syncErr = err as GroupSyncError | undefined;
    return {
      ok: false,
      error: syncErr ? syncErr.message : 'Could not leave group.',
      offline: Boolean(syncErr?.offline),
      state: publicStudyState(),
    };
  }
});

ipcMain.handle('study:refreshGroups', async () => {
  const s = ensureStudyStore();
  try {
    const client = createSyncClient();
    await flushPendingSyncIfNeeded(client);
    const rows = await client.getMyGroups({
      profile: s.profile,
      studyDay: StudyTimer.studyDayKey(),
    });
    s.groups = rows.map(normalizeGroupMeta).filter((g): g is StudyGroup => g !== null);
    if (!s.groups.some((g) => g.id === s.activeGroupId)) {
      s.activeGroupId = s.groups[0]?.id || null;
    }
    if (s.groups.length === 0) {
      s.pendingSync = false;
      historySyncNeeded = false;
    }
    s.lastSyncedAt = new Date().toISOString();
    syncStatus = 'synced';
    syncError = null;
    studyVersion++;
    writeStudyStore(s);
    broadcastStudy();
    return { ok: true, groups: s.groups, state: publicStudyState() };
  } catch (err) {
    const syncErr = err as GroupSyncError | undefined;
    syncStatus = syncErr?.offline ? 'offline' : 'error';
    syncError = syncErr ? syncErr.message : 'Could not refresh groups.';
    broadcastStudy();
    return {
      ok: false,
      error: syncError,
      offline: Boolean(syncErr?.offline),
      state: publicStudyState(),
    };
  }
});

ipcMain.handle('study:getBoard', async (_e, groupId?: string | null) => {
  const s = ensureStudyStore();
  const targetId = groupId || s.activeGroupId;
  if (!targetId) {
    return { ok: false, error: 'No study group selected.', state: publicStudyState() };
  }

  if (s.groups.some((g) => g.id === targetId) && s.activeGroupId !== targetId) {
    s.activeGroupId = targetId;
    studyVersion++;
    writeStudyStore(s);
    broadcastStudy();
  }

  try {
    const client = createSyncClient();
    await flushPendingSyncIfNeeded(client);
    const board = await client.getGroupBoard({ groupId: targetId, profile: s.profile });
    if (board && board.group) {
      const idx = s.groups.findIndex((g) => g.id === board.group.id);
      if (idx >= 0) {
        s.groups[idx] = { ...s.groups[idx], ...board.group };
      }
    }
    s.lastSyncedAt = new Date().toISOString();
    syncStatus = 'synced';
    syncError = null;
    writeStudyStore(s);
    broadcastStudy();
    return { ok: true, board, state: publicStudyState() };
  } catch (err) {
    const syncErr = err as GroupSyncError | undefined;
    const msg = syncErr ? syncErr.message : 'Could not load group board.';
    if (msg.includes('You are not a member of this group')) {
      s.groups = s.groups.filter((g) => g.id !== targetId);
      if (s.activeGroupId === targetId) {
        s.activeGroupId = s.groups[0]?.id || null;
      }
      if (s.groups.length === 0) {
        s.pendingSync = false;
        historySyncNeeded = false;
      }
      studyVersion++;
      writeStudyStore(s);
      broadcastStudy();
      return { ok: false, error: msg, removed: true, state: publicStudyState() };
    }
    syncStatus = syncErr?.offline ? 'offline' : 'error';
    syncError = msg;
    broadcastStudy();
    return {
      ok: false,
      error: msg,
      offline: Boolean(syncErr?.offline),
      state: publicStudyState(),
    };
  }
});

ipcMain.handle(
  'study:getWeeklyBoard',
  async (_e, payload: { groupId?: string | null; weekStart?: unknown } = {}) => {
    if (!Logic.isValidISODate(payload?.weekStart)) {
      return { ok: false, error: 'Invalid week start date.', state: publicStudyState() };
    }
    const weekStart = Logic.weekStart(payload.weekStart);
    const weekEnd = Logic.addDays(weekStart, 6);
    const s = ensureStudyStore();
    const targetId = payload?.groupId || s.activeGroupId;
    if (!targetId) {
      return { ok: false, error: 'No study group selected.', state: publicStudyState() };
    }

    if (s.groups.some((g) => g.id === targetId) && s.activeGroupId !== targetId) {
      s.activeGroupId = targetId;
      studyVersion++;
      writeStudyStore(s);
      broadcastStudy();
    }

    try {
      const client = createSyncClient();
      await flushPendingSyncIfNeeded(client);
      const board = await client.getGroupWeeklyBoard({
        groupId: targetId,
        profile: s.profile,
        weekStart,
        weekEnd,
      });
      if (board && board.group) {
        const idx = s.groups.findIndex((g) => g.id === board.group.id);
        if (idx >= 0) {
          s.groups[idx] = { ...s.groups[idx], ...board.group };
        }
      }
      s.lastSyncedAt = new Date().toISOString();
      syncStatus = 'synced';
      syncError = null;
      writeStudyStore(s);
      broadcastStudy();
      return { ok: true, board, state: publicStudyState() };
    } catch (err) {
      const syncErr = err as GroupSyncError | undefined;
      const msg = syncErr ? syncErr.message : 'Could not load weekly group board.';
      if (msg.includes('You are not a member of this group')) {
        s.groups = s.groups.filter((g) => g.id !== targetId);
        if (s.activeGroupId === targetId) {
          s.activeGroupId = s.groups[0]?.id || null;
        }
        if (s.groups.length === 0) {
          s.pendingSync = false;
          historySyncNeeded = false;
        }
        studyVersion++;
        writeStudyStore(s);
        broadcastStudy();
        return { ok: false, error: msg, removed: true, state: publicStudyState() };
      }
      syncStatus = syncErr?.offline ? 'offline' : 'error';
      syncError = msg;
      broadcastStudy();
      return {
        ok: false,
        error: msg,
        offline: Boolean(syncErr?.offline),
        state: publicStudyState(),
      };
    }
  }
);

// ---------- Window & Zoom ----------
// The app menu is turned off, which also removes Electron's built-in zoom
// shortcuts, so they're handled here. The level is remembered between runs.

const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const settingsFile = () => path.join(dataDir(), 'settings.json');

interface AppSettings {
  zoom?: number;
  widgetMode?: WidgetMode;
  widgetBounds?: Rectangle;
  widgetTaskBounds?: Rectangle;
  widgetPinned?: boolean;
  widgetOpen?: boolean;
  lockApps?: string[];
  lock?: ActiveLock | null;
}

function readSettings(): AppSettings {
  try {
    const s = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    return s && typeof s === 'object' ? (s as AppSettings) : {};
  } catch {
    return {};
  }
}

function writeSettings(patch: Partial<AppSettings>): void {
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify({ ...readSettings(), ...patch }, null, 2));
  } catch {
    // Not worth bothering the user about; zoom just won't be remembered.
  }
}

function savedZoom(): number {
  const z = Number(readSettings().zoom);
  return ZOOM_STEPS.includes(z) ? z : 1;
}

function setZoom(factor: number, { save = true }: { save?: boolean } = {}): void {
  if (!win) return;
  win.webContents.setZoomFactor(factor);
  win.webContents.send('zoom:changed', factor);
  if (save) writeSettings({ zoom: factor });
}

// dir: 1 = in, -1 = out, 0 = reset to 100%.
function stepZoom(dir: -1 | 0 | 1): void {
  if (!win) return;
  if (dir === 0) {
    setZoom(1);
    return;
  }
  const cur = win.webContents.getZoomFactor();
  const next =
    dir > 0
      ? ZOOM_STEPS.find((z) => z > cur + 0.001)
      : [...ZOOM_STEPS].reverse().find((z) => z < cur - 0.001);
  if (next) setZoom(next);
}

function zoomKey(input: Input): -1 | 0 | 1 | null {
  if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return null;
  if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') return 1;
  if (input.key === '-' || input.key === '_' || input.code === 'NumpadSubtract') return -1;
  if (input.key === '0' || input.code === 'Numpad0') return 0;
  return null;
}

function themeColors() {
  return nativeTheme.shouldUseDarkColors ? THEME.dark : THEME.light;
}

function createWindow(): void {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  const colors = themeColors();
  const winOpts: BrowserWindowConstructorOptions = {
    width: 1100,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: 'Study Tracker',
    show: false,
    backgroundColor: colors.bg,
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    webPreferences: {
      preload: path.join(APP_ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
  if (process.platform !== 'darwin') {
    winOpts.titleBarOverlay = { color: colors.bg, symbolColor: colors.symbol, height: TITLEBAR_HEIGHT };
  }
  win = new BrowserWindow(winOpts);

  void win.loadFile(path.join(APP_ROOT, 'dist-renderer', 'index.html'));
  win.once('ready-to-show', () => win?.show());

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
  win.on('closed', () => {
    win = null;
  });
}

// ---------- Desktop widget ----------
// A small window with today's planned time windows; ticking one logs it.
// Closing the app window leaves the widget running on its own.

const WIDGET_SIZE = { width: 300, height: 470 };
// Tasks mode (this week's to-do list) gets a bigger window. Each mode keeps
// its own size and place, so switching back restores the small window.
const TASKS_SIZE = { width: 360, height: 580 };
const boundsKey = (mode: WidgetMode): 'widgetTaskBounds' | 'widgetBounds' =>
  mode === 'tasks' ? 'widgetTaskBounds' : 'widgetBounds';

function widgetMode(): WidgetMode {
  return readSettings().widgetMode === 'tasks' ? 'tasks' : 'today';
}

function onScreen(b: Rectangle | undefined): b is Rectangle {
  const valid = Boolean(b && [b.x, b.y, b.width, b.height].every(Number.isFinite));
  if (!valid || !b) return false;
  const area = screen.getDisplayMatching(b).workArea;
  return (
    b.x < area.x + area.width - 40 &&
    b.x + b.width > area.x + 40 &&
    b.y >= area.y - 10 &&
    b.y < area.y + area.height - 40
  );
}

// First switch to tasks mode: grow from the current window, keeping whichever
// corner is nearest the screen edge in place, and stay on screen.
function grownBounds(from: Rectangle): Rectangle {
  const area = screen.getDisplayMatching(from).workArea;
  const width = Math.min(Math.max(from.width, TASKS_SIZE.width), area.width);
  const height = Math.min(Math.max(from.height + 120, TASKS_SIZE.height), area.height);
  const rightSide = from.x + from.width / 2 > area.x + area.width / 2;
  const bottomSide = from.y + from.height / 2 > area.y + area.height / 2;
  let x = rightSide ? from.x + from.width - width : from.x;
  let y = bottomSide ? from.y + from.height - height : from.y;
  x = Math.min(Math.max(x, area.x), area.x + area.width - width);
  y = Math.min(Math.max(y, area.y), area.y + area.height - height);
  return { x: Math.round(x), y: Math.round(y), width, height };
}

// Saved bounds for the current mode, if they still land on a connected screen.
function widgetBounds(): Rectangle {
  const settings = readSettings();
  const mode = widgetMode();
  const b = settings[boundsKey(mode)];
  if (onScreen(b)) return b;
  if (mode === 'tasks') {
    const small = onScreen(settings.widgetBounds) ? settings.widgetBounds : null;
    if (small) return grownBounds(small);
  }
  // Default: bottom-right corner of the main screen.
  const area = screen.getPrimaryDisplay().workArea;
  const size = mode === 'tasks' ? TASKS_SIZE : WIDGET_SIZE;
  return {
    ...size,
    x: area.x + area.width - size.width - 16,
    y: area.y + area.height - size.height - 16,
  };
}

function setWidgetMode(mode: unknown): void {
  const next: WidgetMode = mode === 'tasks' ? 'tasks' : 'today';
  const prev = widgetMode();
  if (next === prev) return;
  if (!widget || widget.isDestroyed()) {
    writeSettings({ widgetMode: next });
    return;
  }
  const from = widget.getBounds();
  writeSettings({ [boundsKey(prev)]: from, widgetMode: next });
  const saved = readSettings()[boundsKey(next)];
  widget.setBounds(
    onScreen(saved) ? saved : next === 'tasks' ? grownBounds(from) : { ...from, ...WIDGET_SIZE }
  );
}

function widgetPinned(): boolean {
  return readSettings().widgetPinned !== false;
}

function openWidget(): void {
  if (widget) {
    widget.show();
    widget.focus();
    return;
  }
  widget = new BrowserWindow({
    ...widgetBounds(),
    minWidth: 240,
    minHeight: 240,
    maxWidth: 520,
    title: 'Study Tracker – Today',
    frame: false,
    show: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: widgetPinned(),
    backgroundColor: themeColors().bg,
    webPreferences: {
      preload: path.join(APP_ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void widget.loadFile(path.join(APP_ROOT, 'dist-renderer', 'widget.html'));
  widget.once('ready-to-show', () => widget?.show());
  widget.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  widget.webContents.on('will-navigate', (e) => e.preventDefault());

  let saveTimer: NodeJS.Timeout | null = null;
  const saveBounds = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (widget && !widget.isDestroyed()) {
        writeSettings({ [boundsKey(widgetMode())]: widget.getBounds() });
      }
    }, 400);
  };
  widget.on('move', saveBounds);
  widget.on('resize', saveBounds);
  widget.on('close', () => {
    if (saveTimer) clearTimeout(saveTimer);
    if (widget && !widget.isDestroyed()) {
      writeSettings({ [boundsKey(widgetMode())]: widget.getBounds() });
    }
  });
  widget.on('closed', () => {
    widget = null;
  });
  writeSettings({ widgetOpen: true });
}

// Login items only make sense for the built app. The portable .exe unpacks to
// a temp folder each run, so register the real .exe the user launched.
function loginExe(): string | null {
  if (!app.isPackaged) return null;
  if (process.platform === 'win32') return process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  if (process.platform === 'darwin') return process.execPath;
  return null;
}

function loginItemOptions(openAtLogin?: boolean): Electron.Settings {
  const opts: Electron.Settings = { args: ['--widget'] };
  const exe = loginExe();
  if (process.platform === 'win32' && exe) opts.path = exe;
  if (openAtLogin !== undefined) opts.openAtLogin = Boolean(openAtLogin);
  return opts;
}

function widgetState(): WidgetState {
  const exe = loginExe();
  return {
    pinned: widget ? widget.isAlwaysOnTop() : widgetPinned(),
    mode: widgetMode(),
    loginAvailable: Boolean(exe),
    openAtLogin: exe ? app.getLoginItemSettings(loginItemOptions()).openAtLogin : false,
  };
}

ipcMain.handle('widget:open', () => openWidget());
ipcMain.handle('widget:close', () => {
  // Closed on purpose: don't bring it back next time the app starts.
  writeSettings({ widgetOpen: false });
  if (widget) widget.close();
});
ipcMain.handle('widget:state', () => widgetState());
ipcMain.handle('widget:pin', (_e, on: unknown) => {
  writeSettings({ widgetPinned: Boolean(on) });
  if (widget) widget.setAlwaysOnTop(Boolean(on));
  return widgetState();
});
ipcMain.handle('widget:login', (_e, on: unknown) => {
  const exe = loginExe();
  if (exe) app.setLoginItemSettings(loginItemOptions(Boolean(on)));
  return widgetState();
});
ipcMain.handle('widget:mode', (_e, mode: unknown) => setWidgetMode(mode));
ipcMain.handle('app:open', () => createWindow());

// ---------- Focus lock ----------
// Started from the widget: for a set time, the chosen apps are closed as soon
// as they start. There is deliberately no way to stop it early; quitting
// Study Tracker is the emergency exit. The lock is saved, so if the app is
// opened again before the time is up it carries on.

const FOCUS_LOCK_SUPPORTED = process.platform === 'win32';
let lock: ActiveLock | null = null;
let lockTimer: NodeJS.Timeout | null = null;
let lockBusy = false; // a tasklist check is still running
const lastToast = new Map<string, number>(); // exe -> time of the last "blocked" notification

function savedLockApps(): string[] {
  const saved = readSettings().lockApps;
  return Focus.normalizeApps(Array.isArray(saved) ? saved : Focus.DEFAULT_APPS);
}

function lockState(): LockState {
  if (!FOCUS_LOCK_SUPPORTED) {
    return { active: false, until: null, apps: [], now: Date.now(), supported: false };
  }
  return {
    active: Boolean(lock),
    until: lock ? lock.until : null,
    apps: lock ? lock.apps : savedLockApps(),
    now: Date.now(),
    supported: true,
  };
}

function broadcastLock(): void {
  const s = lockState();
  for (const w of [win, widget]) {
    if (w && !w.isDestroyed()) w.webContents.send('lock:changed', s);
  }
}

function endLock(): void {
  if (lockTimer) clearInterval(lockTimer);
  lockTimer = null;
  lock = null;
  lastToast.clear();
  writeSettings({ lock: null });
  broadcastLock();
}

function run(cmd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) =>
      resolve(err ? null : stdout)
    );
  });
}

function toastBlocked(exes: string[]): void {
  if (!lock || !Notification.isSupported()) return;
  const now = Date.now();
  const fresh = exes.filter((e) => now - (lastToast.get(e) || 0) > 30000);
  if (!fresh.length) return;
  fresh.forEach((e) => lastToast.set(e, now));
  const ends = new Date(lock.until).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  new Notification({
    title: `Closed ${fresh.map(Focus.displayName).join(', ')}`,
    body: `Focus lock is on until ${ends}.`,
    silent: true,
  }).show();
}

async function enforceLock(): Promise<void> {
  if (!lock) return;
  if (lock.until <= Date.now()) {
    endLock();
    return;
  }
  if (lockBusy) return;
  lockBusy = true;
  try {
    const out = await run('tasklist', ['/fo', 'csv', '/nh']);
    if (!out || !lock) return;
    const hits = Focus.blockedRunning(Focus.parseTasklist(out), lock.apps);
    if (!hits.length) return;
    await run('taskkill', ['/f', '/t', ...hits.flatMap((h) => ['/im', h])]);
    toastBlocked(hits);
  } finally {
    lockBusy = false;
  }
}

function beginLock(saved: ActiveLock): void {
  if (!FOCUS_LOCK_SUPPORTED) return;
  lock = saved;
  writeSettings({ lock });
  if (lockTimer) clearInterval(lockTimer);
  lockTimer = setInterval(() => {
    void enforceLock();
  }, 1500);
  void enforceLock();
  broadcastLock();
}

ipcMain.handle('lock:state', () => lockState());

ipcMain.handle('lock:apps', (_e, apps: unknown) => {
  if (!FOCUS_LOCK_SUPPORTED) {
    return { ok: false, error: 'Focus lock is only available on Windows.', state: lockState() };
  }
  if (lock) {
    return { ok: false, error: "The app list can't change while a lock is running.", state: lockState() };
  }
  writeSettings({ lockApps: Focus.normalizeApps(apps) });
  return { ok: true, state: lockState() };
});

ipcMain.handle('lock:start', (_e, { minutes, apps }: { minutes?: unknown; apps?: unknown } = {}) => {
  if (!FOCUS_LOCK_SUPPORTED) {
    return { ok: false, error: 'Focus lock is only available on Windows.', state: lockState() };
  }
  if (lock) {
    return { ok: false, error: 'A lock is already running.', state: lockState() };
  }
  const m = Focus.validateMinutes(minutes);
  if (!m.ok) return { ok: false, error: m.error, state: lockState() };
  const list = Focus.normalizeApps(apps);
  if (!list.length) return { ok: false, error: 'Add at least one app to block.', state: lockState() };
  writeSettings({ lockApps: list });
  beginLock({ until: Date.now() + m.value * 60000, apps: list });
  return { ok: true, state: lockState() };
});

// Programs with a window open right now, offered as suggestions.
ipcMain.handle('lock:running', async () => {
  if (!FOCUS_LOCK_SUPPORTED) return [];
  const out = await run('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    "Get-Process | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.ProcessName + '.exe' }",
  ]);
  if (!out) return [];
  return [...new Set(out.split(/\r?\n/).map((n) => n.trim().toLowerCase()).filter(Boolean))]
    .filter((n) => !Focus.PROTECTED.has(n))
    .sort();
});

nativeTheme.on('updated', () => {
  const colors = themeColors();
  if (widget) widget.setBackgroundColor(colors.bg);
  if (!win) return;
  win.setBackgroundColor(colors.bg);
  if (process.platform !== 'darwin' && typeof win.setTitleBarOverlay === 'function') {
    win.setTitleBarOverlay({ color: colors.bg, symbolColor: colors.symbol, height: TITLEBAR_HEIGHT });
  }
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // "StudyTracker.exe --widget" opens just the widget (used for start at login).
  const wantsWidgetOnly = (argv: string[]) => argv.includes('--widget');

  app.on('second-instance', (_e, argv) => {
    if (wantsWidgetOnly(argv)) openWidget();
    else createWindow();
  });

  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
    );
  } else {
    Menu.setApplicationMenu(null);
  }
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.local.studytracker'); // lets Windows show our notifications
  }
  void app.whenReady().then(() => {
    if (FOCUS_LOCK_SUPPORTED) {
      const saved = Focus.activeLock(readSettings().lock);
      if (saved) beginLock(saved);
      else if (readSettings().lock) writeSettings({ lock: null });
    }
    if (wantsWidgetOnly(process.argv)) {
      openWidget();
      return;
    }
    createWindow();
    if (readSettings().widgetOpen) openWidget();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}
