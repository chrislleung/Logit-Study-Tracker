import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { openWorkspaceDatabase } from './cloudSync/workspaceMigration';
import { initializeWorkspaceEncryption, unlockWorkspace, lockWorkspace, enableOfflineUnlock, disableOfflineUnlock, persistWorkspaceSnapshot, getWorkspaceSecurityStatus } from './cloudSync/workspaceSecurity';

// --- CHANGE THIS IMPORT ---
import { HashRouter as Router } from 'react-router-dom'; 
// --------------------------

if (window.logitDesktop?.testMode) {
  const opened = new Map();
  const getDatabase = async accountId => {
    if (!opened.has(accountId)) {
      const database = openWorkspaceDatabase('electron-security-test', accountId);
      await database.open();
      opened.set(accountId, database);
    }
    return opened.get(accountId);
  };
  window.__logitWorkspaceSecurityTest = {
    async seed(accountId, records) {
      const database = await getDatabase(accountId);
      await database.sessions.clear();
      await database.syncOutbox.clear();
      await database.syncConflicts.clear();
      await database.sessions.bulkAdd(records);
      await initializeWorkspaceEncryption(database, accountId);
      await unlockWorkspace(database, accountId);
      return getWorkspaceSecurityStatus(database);
    },
    async snapshot(accountId) { return persistWorkspaceSnapshot(await getDatabase(accountId)); },
    async inspect(accountId) {
      const database = await getDatabase(accountId);
      return { vault: await database.workspaceVault.get('workspace-vault'), sessions: await database.sessions.toArray(), outbox: await database.syncOutbox.toArray(), conflicts: await database.syncConflicts.toArray() };
    },
    async corrupt(accountId) {
      const database = await getDatabase(accountId);
      const vault = await database.workspaceVault.get('workspace-vault');
      await database.workspaceVault.put({ ...vault, ciphertext: `${vault.ciphertext.slice(0, -2)}AA` });
    },
    async enableOffline(accountId, pin) { return enableOfflineUnlock(await getDatabase(accountId), accountId, pin); },
    async disableOffline(accountId) { return disableOfflineUnlock(await getDatabase(accountId), accountId); },
    async lock(accountId, options) { return lockWorkspace(await getDatabase(accountId), accountId, options); },
    async unlock(accountId, pin) { return unlockWorkspace(await getDatabase(accountId), accountId, pin); },
    async recover(accountId, pin) {
      const database = await getDatabase(accountId);
      await initializeWorkspaceEncryption(database, accountId);
      return unlockWorkspace(database, accountId, pin);
    },
    async close(accountId) { const database = opened.get(accountId); if (database) { database.close(); opened.delete(accountId); } }
  };
}

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(
  <React.StrictMode>
    <Router>
      <App />
    </Router>
  </React.StrictMode>
);
