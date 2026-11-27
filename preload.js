const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  exportData: (data) => ipcRenderer.invoke('data:export', data),
  importData: () => ipcRenderer.invoke('data:import'),
  revealDataFile: () => ipcRenderer.invoke('data:reveal'),
  getCatalog: () => ipcRenderer.invoke('catalog:get'),
  refreshCatalog: () => ipcRenderer.invoke('catalog:refresh'),
  openLink: (url) => ipcRenderer.invoke('link:open', url),
  onZoomChanged: (cb) => ipcRenderer.on('zoom:changed', (_e, factor) => cb(factor)),
  // Saves made in the other window (app or widget).
  onDataChanged: (cb) => ipcRenderer.on('data:changed', (_e, data) => cb(data)),
  openWidget: () => ipcRenderer.invoke('widget:open'),
  closeWidget: () => ipcRenderer.invoke('widget:close'),
  widgetState: () => ipcRenderer.invoke('widget:state'),
  setWidgetPinned: (on) => ipcRenderer.invoke('widget:pin', on),
  setWidgetAtLogin: (on) => ipcRenderer.invoke('widget:login', on),
  openApp: () => ipcRenderer.invoke('app:open'),
});
