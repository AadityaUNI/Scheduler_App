"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
function subscribe(channel, cb) {
    const listener = (_event, payload) => cb(payload);
    electron_1.ipcRenderer.on(channel, listener);
    return () => {
        electron_1.ipcRenderer.removeListener(channel, listener);
    };
}
const api = {
    platform: process.platform,
    loadData: () => electron_1.ipcRenderer.invoke('data:load'),
    saveData: (data) => electron_1.ipcRenderer.invoke('data:save', data),
    exportData: (data) => electron_1.ipcRenderer.invoke('data:export', data),
    importData: () => electron_1.ipcRenderer.invoke('data:import'),
    revealDataFile: () => electron_1.ipcRenderer.invoke('data:reveal'),
    getCatalog: () => electron_1.ipcRenderer.invoke('catalog:get'),
    refreshCatalog: () => electron_1.ipcRenderer.invoke('catalog:refresh'),
    openLink: (url) => electron_1.ipcRenderer.invoke('link:open', url),
    onZoomChanged: (cb) => subscribe('zoom:changed', cb),
    // Saves made in the other window (app or widget).
    onDataChanged: (cb) => subscribe('data:changed', cb),
    openWidget: () => electron_1.ipcRenderer.invoke('widget:open'),
    closeWidget: () => electron_1.ipcRenderer.invoke('widget:close'),
    widgetState: () => electron_1.ipcRenderer.invoke('widget:state'),
    setWidgetPinned: (on) => electron_1.ipcRenderer.invoke('widget:pin', on),
    setWidgetAtLogin: (on) => electron_1.ipcRenderer.invoke('widget:login', on),
    setWidgetMode: (mode) => electron_1.ipcRenderer.invoke('widget:mode', mode),
    openApp: () => electron_1.ipcRenderer.invoke('app:open'),
    // Focus lock (widget): closes chosen apps until the timer runs out.
    lockState: () => electron_1.ipcRenderer.invoke('lock:state'),
    setLockApps: (apps) => electron_1.ipcRenderer.invoke('lock:apps', apps),
    startLock: (opts) => electron_1.ipcRenderer.invoke('lock:start', opts),
    runningApps: () => electron_1.ipcRenderer.invoke('lock:running'),
    onLockChanged: (cb) => subscribe('lock:changed', cb),
    // Group Study Timer & Supabase sync (all network calls stay in main process).
    studyLoad: () => electron_1.ipcRenderer.invoke('study:load'),
    studySaveTimer: (timer) => electron_1.ipcRenderer.invoke('study:saveTimer', timer),
    studySetProfile: (profile) => electron_1.ipcRenderer.invoke('study:setProfile', profile),
    studyCreateGroup: (payload) => electron_1.ipcRenderer.invoke('study:createGroup', payload),
    studyJoinGroup: (payload) => electron_1.ipcRenderer.invoke('study:joinGroup', payload),
    studyLeaveGroup: (groupId) => electron_1.ipcRenderer.invoke('study:leaveGroup', groupId),
    studyRefreshGroups: () => electron_1.ipcRenderer.invoke('study:refreshGroups'),
    studyGetBoard: (groupId) => electron_1.ipcRenderer.invoke('study:getBoard', groupId),
    studyGetWeeklyBoard: (payload) => electron_1.ipcRenderer.invoke('study:getWeeklyBoard', payload),
    onStudyChanged: (cb) => subscribe('study:changed', cb),
};
electron_1.contextBridge.exposeInMainWorld('api', api);
