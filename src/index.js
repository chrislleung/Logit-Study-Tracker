import { addRecord,updateRecord,deleteRecord,restoreRecord } from './cloudSync/persistence';
import { resolveStoredConflict } from './cloudSync/conflicts';
import { setActiveWorkspace } from './cloudSync/context';
import { createWorkspaceDescriptor } from './cloudSync/workspace';
import { getRuntimeProfile } from './cloudSync/profile';
import { db } from './db';
import { finishRemoval } from './cloudSync/AccountDeletion';
import { resumeGuestPreferences } from './cloudSync/developmentImport';
import { loadSession } from './cloudSync/supabaseClient';
import { getProfileStorage, setProfileStorage, workspaceName } from './cloudSync/profile';
import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { openWorkspaceDatabase } from './cloudSync/workspaceMigration';
import { loadPreferences, protectedWrite, initializeWorkspaceEncryption, unlockWorkspace, lockWorkspace, enableOfflineUnlock, disableOfflineUnlock, persistWorkspaceSnapshot, getWorkspaceSecurityStatus } from './cloudSync/workspaceSecurity';

// --- CHANGE THIS IMPORT ---
import { HashRouter as Router } from 'react-router-dom'; 
// --------------------------

if (window.logitDesktop?.testMode) {
  window.__logitRecovery = {
    read:async names => {
      if (!db.__logitWorkspaceAccountId || db.__logitWorkspaceLocked) return null;
      return db.transaction('r',names.map(name=>db[name]),async () => {
        const result={};
        for(const name of names) result[name]=await db[name].toArray();
        return result;
      });
    },
    add:(entity,row) => addRecord(db,entity,row),
    edit:(entity,id,patch) => updateRecord(db,entity,id,patch),
    remove:(entity,id) => deleteRecord(db,entity,id),
    restore:(entity,id) => restoreRecord(db,entity,id),
    resolve:(id,options) => resolveStoredConflict(db,id,options)
  };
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
    async failSnapshot(accountId) {
      const database = await getDatabase(accountId);
      try {
        await protectedWrite(database,[],async () => {
          // IndexedDB accepts BigInt but the JSON vault cannot serialize it.
          await database.sessions.add({ stableId:'rollback', durationSeconds:window.BigInt(42) });
          await database.syncOutbox.add({ operationId:'rollback', status:'pending' });
        });
      } catch (error) {
        return /BigInt/i.test(error.message) && !await database.syncOutbox.get('rollback')
          && !await database.sessions.where('stableId').equals('rollback').first();
      }
      return false;
    },
    async snapshot(accountId) { return persistWorkspaceSnapshot(await getDatabase(accountId)); },
    async inspect(accountId) {
      const database = await getDatabase(accountId);
      const raw = await new Promise((resolve,reject)=>{
        const request = database.backendDB().transaction('sessions').objectStore('sessions').getAll();
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
      });
      return { raw, vault: await database.workspaceVault.get('workspace-vault'), sessions: await database.sessions.toArray(), outbox: await database.syncOutbox.toArray(), conflicts: await database.syncConflicts.toArray() };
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
      await initializeWorkspaceEncryption(database, accountId, pin);
      return unlockWorkspace(database, accountId, pin);
    },
    async close(accountId) { const database = opened.get(accountId); if (database) { database.close(); opened.delete(accountId); } }
  };
}

const root = ReactDOM.createRoot(document.getElementById('root'));
function OfflineGate({ account }) {
  const [error,setError] = React.useState('');
  const [busy,setBusy] = React.useState(false);
  const submit = async event => {
    event.preventDefault();
    const pin = event.currentTarget.elements.pin.value;
    setBusy(true);
    try {
      await unlockWorkspace(db,account,pin);
      await renderApp();
    } catch {
      setError('Unable to unlock. Check your credential and try again.');
      setTimeout(() => setBusy(false),2000);
    }
  };
  return <form onSubmit={submit} style={{margin:'15vh auto',maxWidth:360}}>
    <h2>Unlock offline workspace</h2>
    <input aria-label="Offline unlock credential" name="pin" type="password" required minLength={8}/>
    <button disabled={busy}>Unlock</button>
    <button type="button" onClick={() => {
      setProfileStorage('activeAccountId','');
      setProfileStorage('offlineUnlocked','');
      window.location.reload();
    }}>Return to guest</button>
    <p role="status">{error}</p>
  </form>;
}

async function mount() {
  if (window.logitDesktop?.accountRemoval) {
    try {
      const job=await window.logitDesktop.accountRemoval('resume');
      if (job) {
        await finishRemoval(db,job);
        window.alert('Local removal completed. Recovery deadline '+new Date(job.deadline).toLocaleString());
        window.location.reload();
        return;
      }
    } catch {
      root.render(<main><p>Account removal needs attention. Reconnect and open the original Logit profile to finish cleanup.</p>
        <button onClick={()=>window.location.reload()}>Retry removal check</button>
        <button onClick={async()=>{
          if (!window.confirm('Only unconfirmed requests can be set aside. This keeps local data and does not cancel server deletion. Sign in again to check the deadline.')) return;
          try {
            await window.logitDesktop.accountRemoval('defer');
            setProfileStorage('activeAccountId','');
            setProfileStorage('offlineUnlocked','');
            window.location.reload();
          } catch {window.alert('Unable to defer. Retry cleanup from the original profile.');}
        }}>Keep local data if unconfirmed and return to Guest</button></main>);
      return;
    }
  }
  const account = getProfileStorage('activeAccountId');
  if (account) {
    const session = await loadSession();
    if (session?.user?.id === account && session.workspaceId === workspaceName(undefined, account)) {
      await initializeWorkspaceEncryption(db,account);
      await unlockWorkspace(db,account);
    } else if (!session && getProfileStorage('offlineUnlocked') === '1') {
      root.render(<OfflineGate account={account}/>);
      return;
    } else {
      setProfileStorage('activeAccountId','');
      window.location.reload();
      return;
    }
  }
  await renderApp();
}
async function renderApp() {
  if (!getProfileStorage('activeAccountId')) {
    try { await resumeGuestPreferences(db); }
    catch { window.alert('Imported settings could not be applied. Free local storage and restart or restore the development backup.'); }
  }
  const preferences=await loadPreferences(db,getProfileStorage('activeAccountId'));
  setActiveWorkspace(createWorkspaceDescriptor({ profile:getRuntimeProfile(), accountId:getProfileStorage('activeAccountId') }));
  root.render(
  <React.StrictMode>
    <Router>
      <App preferences={preferences} />
    </Router>
  </React.StrictMode>
);

}
mount().catch(() => root.render(<p>Workspace locked. Recovery failed. Your saved vault was retained.</p>));
