const { contextBridge, ipcRenderer } = require('electron');

// Minimal allowlist: renderer code can request video actions and encrypted
// session operations only. It cannot access Node, filesystem, or Electron internals.
contextBridge.exposeInMainWorld('logitDesktop', {
  testMode: process.argv.includes('--logit-isolated-test') && process.env.LOGIT_ELECTRON_TEST_BUILD === '1',
  openVideoWindow: customVideoUrl => ipcRenderer.send('open-video-window', customVideoUrl || null),
  closeVideoWindow: () => ipcRenderer.send('close-video-window'),
  startGoogle: link => ipcRenderer.invoke('google-start',link === true),
  cancelGoogle: () => ipcRenderer.invoke('google-cancel'),
  pollGoogle: () => ipcRenderer.invoke('google-poll'),
  loadAuthSession: () => ipcRenderer.invoke('auth-session-load'),
  saveAuthSession: session => ipcRenderer.invoke('auth-session-save', session),
  clearAuthSession: () => ipcRenderer.invoke('auth-session-clear'),
  loadWorkspaceKey: accountId => ipcRenderer.invoke('workspace-key-load', accountId),
  saveWorkspaceKey: (accountId, encodedKey) => ipcRenderer.invoke('workspace-key-save', accountId, encodedKey)
});
