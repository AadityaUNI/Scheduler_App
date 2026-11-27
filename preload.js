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
});
