import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type {
  LockState,
  PublicStudyState,
  StudyData,
  TimerState,
  WidgetMode,
  WindowApi,
} from './src/shared/types';

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: WindowApi = {
  platform: process.platform,
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data: StudyData) => ipcRenderer.invoke('data:save', data),
  exportData: (data: StudyData) => ipcRenderer.invoke('data:export', data),
  importData: () => ipcRenderer.invoke('data:import'),
  revealDataFile: () => ipcRenderer.invoke('data:reveal'),
  getCatalog: () => ipcRenderer.invoke('catalog:get'),
  refreshCatalog: () => ipcRenderer.invoke('catalog:refresh'),
  openLink: (url: string) => ipcRenderer.invoke('link:open', url),
  onZoomChanged: (cb: (factor: number) => void) => subscribe<number>('zoom:changed', cb),
  // Saves made in the other window (app or widget).
  onDataChanged: (cb: (data: StudyData) => void) => subscribe<StudyData>('data:changed', cb),
  openWidget: () => ipcRenderer.invoke('widget:open'),
  closeWidget: () => ipcRenderer.invoke('widget:close'),
  widgetState: () => ipcRenderer.invoke('widget:state'),
  setWidgetPinned: (on: boolean) => ipcRenderer.invoke('widget:pin', on),
  setWidgetAtLogin: (on: boolean) => ipcRenderer.invoke('widget:login', on),
  setWidgetMode: (mode: WidgetMode) => ipcRenderer.invoke('widget:mode', mode),
  openApp: () => ipcRenderer.invoke('app:open'),
  // Focus lock (widget): closes chosen apps until the timer runs out.
  lockState: () => ipcRenderer.invoke('lock:state'),
  setLockApps: (apps: string[]) => ipcRenderer.invoke('lock:apps', apps),
  startLock: (opts: { minutes: number; apps: string[] }) => ipcRenderer.invoke('lock:start', opts),
  runningApps: () => ipcRenderer.invoke('lock:running'),
  onLockChanged: (cb: (state: LockState) => void) => subscribe<LockState>('lock:changed', cb),
  // Group Study Timer & Supabase sync (all network calls stay in main process).
  studyLoad: () => ipcRenderer.invoke('study:load'),
  studySaveTimer: (timer: TimerState) => ipcRenderer.invoke('study:saveTimer', timer),
  studySetProfile: (profile: string | { displayName: string }) => ipcRenderer.invoke('study:setProfile', profile),
  studyCreateGroup: (payload: { name: string; displayName?: string }) => ipcRenderer.invoke('study:createGroup', payload),
  studyJoinGroup: (payload: { inviteCode: string; displayName?: string }) => ipcRenderer.invoke('study:joinGroup', payload),
  studyLeaveGroup: (groupId?: string | null) => ipcRenderer.invoke('study:leaveGroup', groupId),
  studyRefreshGroups: () => ipcRenderer.invoke('study:refreshGroups'),
  studyGetBoard: (groupId?: string | null) => ipcRenderer.invoke('study:getBoard', groupId),
  studyGetWeeklyBoard: (payload: { groupId?: string | null; weekStart: string }) =>
    ipcRenderer.invoke('study:getWeeklyBoard', payload),
  onStudyChanged: (cb: (state: PublicStudyState) => void) => subscribe<PublicStudyState>('study:changed', cb),
};

contextBridge.exposeInMainWorld('api', api);
