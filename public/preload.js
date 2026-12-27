const { contextBridge, ipcRenderer } = require('electron');

// Minimal allowlist: renderer code can request only the existing video-window
// actions. It cannot access Node, filesystem, Electron internals, or tokens.
contextBridge.exposeInMainWorld('logitDesktop', {
  openVideoWindow: customVideoUrl => ipcRenderer.send('open-video-window', customVideoUrl || null),
  closeVideoWindow: () => ipcRenderer.send('close-video-window')
});

