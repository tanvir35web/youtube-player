const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  load: (text) => ipcRenderer.invoke('load', text),
  win: (action) => ipcRenderer.send('win', action),
  onPlay: (cb) => ipcRenderer.on('play', (_e, url) => cb(url)),
  onHot: (cb) => ipcRenderer.on('hot', (_e, v) => cb(v)),
  onMaximized: (cb) => ipcRenderer.on('maximized', (_e, v) => cb(v)),
});
