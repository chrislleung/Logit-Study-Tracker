import React,{useEffect,useState,useRef} from 'react';
import Dexie from 'dexie';
import {getProfileStorage,setProfileStorage,getRuntimeProfile,workspaceName} from './profile';
import {createSupabaseClient,loadSession} from './supabaseClient';
import {retain,recover,localSource} from './IndependentRecovery';
import {lockWorkspace,unwrapWorkspaceKey,decryptJson} from './workspaceSecurity';

function archives() {
  const db=new Dexie('Logit-independent-'+getRuntimeProfile());
  db.version(1).stores({copies:'id'});
  return db;
}
async function readCopy(record,password) {
  const key=await unwrapWorkspaceKey(record.wrap,password,record.id);
  return decryptJson(record,key,record.id);
}
export function IndependentCopies() {
  const [copies,setCopies]=useState([]);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    const local=archives();
    const previous=getProfileStorage('hasIndependentArchive')?local.copies.toArray():[];
    Promise.all([previous,window.logitDesktop?.independentFiles?.('list') || []])
      .then(([old,current])=>setCopies([...old,...current]))
      .catch(()=>setMessage('Archive unavailable')).finally(()=>local.close());
  },[]);
  return <>
    {copies.map(copy=><details key={copy.id}>
      <summary>Independent copy · {new Date(copy.created).toLocaleString()}</summary>
      {copy.parts && <button onClick={async()=>{
        try {
          const saved=await window.logitDesktop.independentFiles('export',copy.id);
          setMessage(saved?'Encrypted copy saved.':'Save cancelled.');
        } catch {setMessage('Could not save. Choose a new filename on a drive with free space.');}
      }}>Save encrypted copy</button>}
      <form onSubmit={async event=>{
        event.preventDefault();
        const pin=event.target.elements.pin;
        try {
          const source=copy.parts && await localSource(copy.id);
          if(source.size>32*1024*1024) return setMessage('Use Save encrypted copy for archives over 32 MiB.');
          const data=source?await recover(source,pin.value,null,null,true):await readCopy(copy,pin.value);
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
  const controller=useRef();
  const [creating,setCreating]=useState(false);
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
        controller.current=new AbortController();
        setCreating(true);
        try {await retain(database,form.pin.value,Number(form.partSize.value),controller.current.signal);}
        finally {setCreating(false);}
        controller.current.signal.throwIfAborted();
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
          <label>Encrypted part size<select name="partSize" defaultValue="262144">
            <option value="65536">64 KiB</option><option value="262144">256 KiB</option><option value="1048576">1 MiB</option>
          </select></label>
          <input required type="password" name="pin" minLength={12} aria-label="New archive passphrase"/>
          <input required type="password" name="repeat" minLength={12} aria-label="Repeat archive passphrase"/>
        </>}
        <input required type="email" name="identity" aria-label="Confirm account email"/>
        <button>Schedule account deletion</button>
      </fieldset>
      {creating && <button type="button" onClick={()=>controller.current.abort()}>Cancel archive creation</button>}
    </form>
    {message && <p role="status">{message}</p>}
  </details>;
}
