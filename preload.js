const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('monitor', {
  scan: () => ipcRenderer.invoke('scan'),
  onDisplaysChanged: (callback) => {
    ipcRenderer.on('displays:changed', () => callback());
  },
  readSettings: () => ipcRenderer.invoke('settings:read'),
  setAutostart: (enabled) => ipcRenderer.invoke('settings:autostart', enabled),
  setShortcut: (shortcut) => ipcRenderer.invoke('settings:shortcut', shortcut),
  onSettingsChanged: (callback) => {
    ipcRenderer.on('settings:changed', (_event, settings) => callback(settings));
  },
  switchInput: (monitorId, input) => ipcRenderer.invoke('monitor:input', monitorId, input),
  capabilities: (force) => ipcRenderer.invoke('capabilities', force),
  identify: () => ipcRenderer.invoke('identify'),
  list: () => ipcRenderer.invoke('profiles:list'),
  exportProfiles: () => ipcRenderer.invoke('profiles:export'),
  importProfiles: () => ipcRenderer.invoke('profiles:import'),
  save: (profile) => ipcRenderer.invoke('profiles:save', profile),
  remove: (id) => ipcRenderer.invoke('profiles:remove', id),
  apply: (id) => ipcRenderer.invoke('profiles:apply', id),
  onTrayApplied: (callback) => {
    ipcRenderer.on('profiles:tray-applied', (_event, entries, results) => callback(entries, results));
  },
});
