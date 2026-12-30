const { contextBridge, ipcRenderer } = require('electron');

// Minimal allowlist: renderer code can request video actions and encrypted
// session operations only. It cannot access Node, filesystem, or Electron internals.
contextBridge.exposeInMainWorld('logitDesktop', {
  developmentProfiles: () => ipcRenderer.invoke('development-list'),
  developmentSnapshot: name => ipcRenderer.invoke('development-read',name),
  developmentSpace: bytes => ipcRenderer.invoke('development-space',bytes),
  independentFiles: (...args) => ipcRenderer.invoke('independent-files',...args),
  testMode: ipcRenderer.sendSync('logit-test-mode'),
  monitorKey: () => ipcRenderer.invoke('monitor-key'),
  openVideoWindow: customVideoUrl => ipcRenderer.send('open-video-window', customVideoUrl || null),
  closeVideoWindow: () => ipcRenderer.send('close-video-window'),
  startGoogle: link => ipcRenderer.invoke('google-start',link === true),
  cancelGoogle: () => ipcRenderer.invoke('google-cancel'),
  pollGoogle: () => ipcRenderer.invoke('google-poll'),
  loadAuthSession: () => ipcRenderer.invoke('auth-session-load'),
  saveAuthSession: session => ipcRenderer.invoke('auth-session-save', session),
  recentAccounts: () => ipcRenderer.invoke('recent-accounts'),
  rememberCurrent: enabled => ipcRenderer.invoke('remember-current',enabled === true),
  forgetAccounts: () => ipcRenderer.invoke('forget-accounts'),
  clearAuthSession: () => ipcRenderer.invoke('auth-session-clear'),
  loadWorkspaceKey: accountId => ipcRenderer.invoke('workspace-key-load', accountId),
  accountRemoval: (action,account) => ipcRenderer.invoke('account-removal',action,account),
  saveWorkspaceKey: (accountId, encodedKey) => ipcRenderer.invoke('workspace-key-save', accountId, encodedKey)
});
