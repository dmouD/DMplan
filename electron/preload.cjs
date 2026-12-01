const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dmplanAPI', {
  getPlatformInfo: () => ipcRenderer.invoke('dmplan:getPlatformInfo'),
  loadDatabase: () => ipcRenderer.invoke('dmplan:loadDatabase'),
  saveDatabase: (jsonString) => ipcRenderer.invoke('dmplan:saveDatabase', jsonString),
  openDataFolder: () => ipcRenderer.invoke('dmplan:openDataFolder'),
  exportFile: (options) => ipcRenderer.invoke('dmplan:exportFile', options),
  importFile: (options) => ipcRenderer.invoke('dmplan:importFile', options),
});
