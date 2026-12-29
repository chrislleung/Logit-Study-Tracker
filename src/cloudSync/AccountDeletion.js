import React,{useEffect,useState} from 'react';
import Dexie from 'dexie';
import {getProfileStorage,setProfileStorage,getRuntimeProfile,workspaceName} from './profile';
import {createSupabaseClient,loadSession} from './supabaseClient';
import {exportWorkspace,serializeWorkspace} from './portability';
import {readPrivateAsset,lockWorkspace,wrapWorkspaceKey,unwrapWorkspaceKey,encryptJson,decryptJson} from './workspaceSecurity';

function archives() {
  const db=new Dexie('Logit-independent-'+getRuntimeProfile());
  db.version(1).stores({copies:'id'});
  return db;
}
async function readCopy(record,password) {
  const key=await unwrapWorkspaceKey(record.wrap,password,record.id);
  return decryptJson(record,key,record.id);
}
async function retain(database,password) {
  const data=await database.transaction('r',database.tables,async()=>{
    const copy=JSON.parse(serializeWorkspace(await exportWorkspace(database)));
    copy.assets={};
    for (const key of await database.workspaceVault.toCollection().primaryKeys()) {
      if (!/^asset:(portrait$|preferences$|document:|edition:)/.test(key)) continue;
      copy.assets[key]=await readPrivateAsset(database,key.slice(6));
    }
    copy.review=await database.workspaceMeta.where('workspaceId').startsWith('review:').toArray();
    return copy;
  });
  const id=window.crypto.randomUUID();
  await window.logitDesktop.developmentSpace(new Blob([JSON.stringify(data)]).size);
  const key=window.crypto.getRandomValues(new Uint8Array(32));
  const wrap=await wrapWorkspaceKey(key,password,id);
  const envelope=await encryptJson(data,key,id);
  const local=archives();
  try {
    await local.copies.add({id,created:data.exportedAt,wrap,...envelope});
    const verified=await readCopy(await local.copies.get(id),password);
    if (JSON.stringify(verified)!==JSON.stringify(data)) throw Error('Archive could not be verified');
  } finally { local.close(); }
}

export function IndependentCopies() {
  const [copies,setCopies]=useState([]);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if (!getProfileStorage('hasIndependentArchive')) return;
    const local=archives();
    local.copies.toArray().then(setCopies).catch(()=>setMessage('Archive unavailable')).finally(()=>local.close());
  },[]);
  return <>
    {copies.map(copy=><details key={copy.id}>
      <summary>Independent copy · {new Date(copy.created).toLocaleString()}</summary>
      <form onSubmit={async event=>{
        event.preventDefault();
        const pin=event.target.elements.pin;
        try {
          const data=await readCopy(copy,pin.value);
          pin.value='';
          const link=document.createElement('a');
          link.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
          link.download='logit-independent.json';
          link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),30000);
          setMessage('Import the JSON explicitly to merge academic records. For files, choose Recover independent archive media in Account settings.');
        } catch {setMessage('Check the passphrase and archive.');}
      }}>
        <input type="password" name="pin" required aria-label="Archive passphrase"/>
        <button>Export plaintext archive</button>
      </form>
    </details>)}
    {message && <p role="status">{message}</p>}
  </>;
}

export async function finishRemoval(database,job) {
  const {account,workspace}=job;
  const active=getProfileStorage('activeAccountId');
  if (!account || workspace!==workspaceName(undefined,account) || (active && active!==account))
    throw Error('Open the original profile to finish removal');
  const name='StudyTrackerDB-'+workspace;
  if (database.name===name) await database.delete();
  else await Dexie.delete(name);
  if (getProfileStorage('lastLockedAccountId')===account) setProfileStorage('lastLockedAccountId','');
  setProfileStorage('offlineUnlocked','');
  setProfileStorage('activeAccountId','');
  await window.logitDesktop.accountRemoval('finish',account);
}

export default function AccountDeletion({database,session}) {
  const [choice,setChoice]=useState('');
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function submit(event) {
    event.preventDefault();
    const form=event.target.elements;
    if (choice==='keep' && form.pin.value!==form.repeat.value) return setMessage('Passphrases must match.');
    if (form.identity.value!==session.user.email) return setMessage('Enter your account email to confirm.');
    if (!window.confirm('Schedule permanent account deletion and remove the connected workspace from this device?')) return;
    setBusy(true);
    let deadline;
    try {
      const client=createSupabaseClient();
      const active=await loadSession();
      const account=active?.user.id;
      if (!account || account!==session.user.id || database.__logitWorkspaceAccountId!==account) throw Error('Account changed');
      if (await database.syncOutbox.where('status').anyOf('pending','retry','conflict').count() ||
          await database.syncConflicts.where('status').equals('open').count())
        throw Error('Finish syncing and resolve outstanding conflicts before removing the workspace.');
      if (choice==='keep') {
        await retain(database,form.pin.value);
        setProfileStorage('hasIndependentArchive','1');
      }
      const job=await window.logitDesktop.accountRemoval('schedule',account);
      deadline=job.deadline;
      window.dispatchEvent(new Event('logit-sign-out'));
      await lockWorkspace(database,account,{disableOfflineUnlock:true});
      await finishRemoval(database,job);
      await client.signOut(active.access_token).catch(()=>{});
      window.alert('Deletion scheduled. Sign in again to recover before '+new Date(deadline).toLocaleString());
      window.location.reload();
    } catch (error) {
      if (deadline) {
        window.alert('Cloud deletion scheduled. Local removal was interrupted. Check this device before disposal.');
        window.location.reload();
      } else {
        setMessage(error.message+' Restart to check account status before retrying.');
        setBusy(false);
      }
    }
  }
  return <details>
    <summary>Delete account</summary>
    <p>Sign in within five minutes of this request. Sync stops immediately. Sign back in within 30 days to recover. Other devices can retain local copies. Provider backups may persist longer.</p>
    <form onSubmit={submit}>
      <fieldset disabled={busy} style={{display:'grid',gap:8,minWidth:0}}>
        <select required aria-label="Local data on deletion" value={choice} onChange={e=>setChoice(e.target.value)}>
          <option value="">Choose local data handling</option>
          <option value="keep">Keep an encrypted independent copy</option>
          <option value="remove">Remove this device’s account data</option>
        </select>
        {choice==='keep' && <>
          <p>Guest can export the archive with this passphrase. It contains academic records, review items, preferences and supported local media. Backups and login information are excluded. Lost passphrases cannot be recovered.</p>
          <input required type="password" name="pin" minLength={12} aria-label="New archive passphrase"/>
          <input required type="password" name="repeat" minLength={12} aria-label="Repeat archive passphrase"/>
        </>}
        <input required type="email" name="identity" aria-label="Confirm account email"/>
        <button>Schedule account deletion</button>
      </fieldset>
    </form>
    {message && <p role="status">{message}</p>}
  </details>;
}
