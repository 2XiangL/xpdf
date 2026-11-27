const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('xpdfHost', {
  openDocument: () => ipcRenderer.invoke('dialog:open'),
  reopenFile: (recent) => ipcRenderer.invoke('file:reopen', recent),
  storageGet: (key) => ipcRenderer.invoke('storage:get', key),
  storageSet: (key, value) => ipcRenderer.invoke('storage:set', key, value),
  storageRemove: (key) => ipcRenderer.invoke('storage:remove', key),
  secretsSet: (profileId, apiKey) => ipcRenderer.invoke('secrets:set', profileId, apiKey),
  secretsHint: (profileId) => ipcRenderer.invoke('secrets:hint', profileId),
  secretsClear: (profileId) => ipcRenderer.invoke('secrets:clear', profileId),
  streamStart: (payload) => ipcRenderer.invoke('ai:start', payload),
  streamCancel: (requestId) => ipcRenderer.invoke('ai:cancel', requestId),
  onStreamEvent: (callback) => {
    ipcRenderer.on('ai:event', (_event, payload) => {
      callback(payload);
    });
  },
  listModels: (payload) => ipcRenderer.invoke('ai:listModels', payload),
  testConnection: (payload) => ipcRenderer.invoke('ai:test', payload),
  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowToggleMaximize: () => ipcRenderer.send('window:toggleMaximize'),
  windowClose: () => ipcRenderer.send('window:close'),
});
