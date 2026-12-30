import IndependentRecovery from './IndependentRecovery';
import ArchiveMedia from './ArchiveMedia';
import {startExchange} from './mediaExchange';
import {useDiagnostics} from './Diagnostics';
import AccountDeletion,{IndependentCopies} from './AccountDeletion';
import PrivateDocuments from './PrivateDocuments';
import DevelopmentImport from './DevelopmentImportPanel';
import AccountSettings from './AccountSettings';
import { liveQuery } from 'dexie';
import SyncCenter from './SyncCenter';
import { CircleUserRound } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { createSupabaseClient, getSupabaseConfig, loadSession, saveSession, clearSession } from './supabaseClient';
import { getProfileStorage, setProfileStorage, getRuntimeProfile, workspaceName } from './profile';
import { migrateGuestWorkspace } from './workspaceMigration';
import { inspectBackup, restoreBackup, saveManualBackup, exportWorkspace, serializeWorkspace, parseWorkspace, mergeWorkspace } from './portability';
import { lockWorkspace, enableOfflineUnlock, disableOfflineUnlock, getWorkspaceSecurityStatus } from './workspaceSecurity';


export default function AccountPanel({ database, status, color = '#61dafb', background = '#282c34', text = '#fff', onSessionChange }) {
  const [counts, setCounts] = useState({ pending:0, conflicts:0 });
  useEffect(() => {
    const sub = liveQuery(async () => ({
      pending:await database.syncOutbox.where('status').anyOf('pending','retry').count(),
      conflicts:await database.syncConflicts.where('status').equals('open').count()
    })).subscribe(setCounts);
    return () => sub.unsubscribe();
  },[database]);
  const indicator = counts.conflicts ? counts.conflicts+' conflict(s)' : counts.pending ? counts.pending+' pending' : status;
  const [settings, setSettings] = useState(false);
  const [backupRevision,refreshBackup]=useState(0);
  const [preview,setPreview]=useState(null);
  const [center, setCenter] = useState(false);
  const [open, setOpen] = useState(() => sessionStorage.getItem('logit-switch')==='1');
  const [recent,setRecent]=useState([]);
  useEffect(()=>{
    sessionStorage.removeItem('logit-switch');
    window.logitDesktop?.recentAccounts?.().then(setRecent).catch(()=>setMessage('Could not open saved addresses.'));
  },[]);
  const [mode, setMode] = useState('sign-in');
  const [email, setEmail] = useState('');
  const [code,setCode] = useState('');
  const [step,setStep] = useState(null);
  const [google,setGoogle] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [session, setSession] = useState(null);
  const [media,setMedia]=useState({files:[],tickets:[],progress:{}});
  const [exchange,setExchange]=useState(null);
  const account=session?.user?.id;
  const diagnostics=useDiagnostics(database,account,status,media.receipt);
  useEffect(()=>{
    if (!account || !window.logitDesktop || account!==database.__logitWorkspaceAccountId) return;
    const worker=startExchange(database,account,setMedia);
    setExchange(worker);
    return ()=>{worker.stop();setExchange(null);setMedia({files:[],tickets:[],progress:{}});};
  },[database,account]);
  const [offlinePin, setOfflinePin] = useState('');
  const [offlineUnlockEnabled, setOfflineUnlockEnabled] = useState(false);
  const [lockedAccountId] = useState(() => getProfileStorage('lastLockedAccountId', getRuntimeProfile(), null) || '');
  useEffect(() => {
    let mounted = true;
    loadSession().then(async value => { if (mounted) { setSession(value); if (value) setOfflineUnlockEnabled((await getWorkspaceSecurityStatus(database)).offlineUnlockEnabled); } });
    return () => { mounted = false; };
  }, [database]);
  const configured = Boolean(getSupabaseConfig());

  const finish = async (nextSession) => {
    const userId = nextSession.user?.id || nextSession.user_id;
    if (!userId) throw new Error('Supabase did not return a user identity');
    if (session && session.user.id!==userId) throw new Error('Sign out before changing accounts.');
    const client=createSupabaseClient();
    const deadline=await client.deletionStatus(nextSession);
    if (deadline) {
      if (!window.confirm('Deletion is scheduled for '+new Date(deadline).toLocaleString()+'. Recover this account and resume synchronization?')) {
        await client.signOut(nextSession.access_token).catch(()=>{});
        throw Error('Account remains scheduled for deletion.');
      }
      if (!await client.recoverAccount(nextSession)) throw Error('Recovery unavailable. Check the deadline and sign in again.');
    }
    const savedSession = { ...nextSession, workspaceId: workspaceName(getRuntimeProfile(), userId) };
    await saveSession(savedSession);
    if (!session) {
      try {
        const owner = getProfileStorage('guestMigrationOwner');
        if (deadline) {
          // Restore from the server without uploading guest rows a second time.
          if (!owner) setProfileStorage('guestMigrationOwner',userId);
        } else if (!owner || owner===userId) {
          await migrateGuestWorkspace(database,getRuntimeProfile(),userId);
          setProfileStorage('guestMigrationOwner',userId);
        }
      }
      catch (error) { await clearSession(); throw error; }
    }

    setProfileStorage('activeAccountId', userId, getRuntimeProfile(), null);

    onSessionChange?.(nextSession);
    window.location.reload();
  };

  const accept = async (value,recovery=false) => {
    const client = createSupabaseClient();
    const user = await client.user(value);
    const factor = user.factors?.find(f => f.factor_type === 'totp' && f.status === 'verified');
    const claims = JSON.parse(atob(value.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
    if (factor && claims.aal !== 'aal2') {
      setStep({type:'totp',value,factor:factor.id,recovery});
      setCode(''); setMessage('Enter your authenticator code.'); return;
    }
    if (!user.email_confirmed_at) throw new Error('Verify your email first.');
    if (recovery) {
      setPassword(''); setStep({type:'password',value}); setMessage('Choose a new password.'); return;
    }

    await finish({...value,user});
  };

  const googleStart = async link => {
    try {
      setMessage('');
      await window.logitDesktop.startGoogle(link);
      setGoogle(true);
    } catch { setMessage('Unable to open Google sign-in. Check your provider configuration.'); }
  };
  useEffect(() => {
    if (!configured || !window.logitDesktop?.pollGoogle) return;
    let running = false;
    const poll = async () => {
      if (running) return;
      running = true;
      try {
        const result = await window.logitDesktop.pollGoogle();
        setGoogle(!!result.pending);
        if (result.session || result.error || result.pending) setOpen(true);
        if (result.session) await accept(result.session);
        if (result.error) setMessage(result.error);
      } catch (error) {setMessage(error.message);}
      finally { running = false; }
    };
    const timer = setInterval(poll,1000);
    return () => clearInterval(timer);
    // Each poll uses the current workspace and account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[configured,database,session]);

  const submit = async event => {
    event.preventDefault();
    if (!configured) return setMessage('Cloud sync is not configured for this build. Guest mode remains available.');
    setBusy(true); setMessage('');
    try {
      const client = createSupabaseClient();
      if (step?.type === 'password') {
        await client.updateUser(step.value,{password});
        await accept(step.value);
      } else if (step?.type === 'totp') {
        await accept(await client.verifyFactor(step.value,step.factor,code),step.recovery);
      } else if (step) {
        await accept(await client.verifyEmail(email,code,step.type),step.type==='recovery');
      } else if (mode === 'magic' || mode === 'recover') {
        if (mode === 'magic') await client.sendMagicLink(email);
        else await client.resetPassword(email);
        setStep({type:mode==='magic'?'email':'recovery'}); setCode('');
        setMessage('Enter the code from your email.');
      } else {
        const result = mode === 'sign-up' ? await client.signUp(email,password) : await client.signIn(email,password);
        const value = result.session || result;
        if (value.access_token) await accept(value);
        else {setStep({type:'signup'});setMessage('Enter the verification code from your email.');}
      }
    } catch (error) {setMessage(error.message);} finally {setBusy(false);}
  };

  const signOut = async (switching=false) => {
    const accountId = session?.user?.id || session?.user_id;
    await window.logitDesktop?.cancelGoogle?.();
    setBusy(true);
    window.dispatchEvent(new Event('logit-sign-out'));
    createSupabaseClient()?.signOut(session.access_token).catch(() => {});
    if (accountId) {
      const lockResult = await lockWorkspace(database, accountId);
      if (lockResult.offlineUnlockEnabled) setProfileStorage('lastLockedAccountId', accountId, getRuntimeProfile(), null);
    }
    await clearSession();
    if (switching) sessionStorage.setItem('logit-switch','1');

    setProfileStorage('offlineUnlocked','');
    setProfileStorage('activeAccountId', '', getRuntimeProfile(), null);
    onSessionChange?.(null);
    window.location.reload();
  };

  const unlockOffline = () => {
    setProfileStorage('activeAccountId', lockedAccountId, getRuntimeProfile(), null);
    setProfileStorage('offlineUnlocked', '1', getRuntimeProfile(), null);
    window.location.reload();
  };

  const lockOffline = async () => {
    const accountId = getProfileStorage('activeAccountId', getRuntimeProfile(), null);
    try {
      await lockWorkspace(database, accountId, { pin: offlinePin });
      setProfileStorage('activeAccountId', '', getRuntimeProfile(), null);
      setProfileStorage('offlineUnlocked', '', getRuntimeProfile(), null);
      setProfileStorage('lastLockedAccountId', accountId, getRuntimeProfile(), null);
      window.location.reload();
    } catch (error) { setMessage(error.message); }
  };

  const configureOfflineUnlock = async enabled => {
    const accountId = session?.user?.id || session?.user_id;
    try {
      if (enabled) { await enableOfflineUnlock(database, accountId, offlinePin); setOfflineUnlockEnabled(true); setOfflinePin(''); setMessage('Offline unlock enabled for this device.'); }
      else { await disableOfflineUnlock(database, accountId); setOfflineUnlockEnabled(false); setMessage('Offline unlock disabled.'); }
    } catch (error) { setMessage(error.message); }
  };

  const downloadExport = async format => {
    const data = await exportWorkspace(database);
    const blob = new Blob([serializeWorkspace(data, format)], { type: format === 'csv' ? 'text/csv' : 'application/json' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `logit-workspace-${new Date().toISOString().slice(0, 10)}.${format}`; link.click(); URL.revokeObjectURL(link.href);
  };

  const importExport = async event => {
    const file = event.target.files?.[0]; if (!file) return;
    try { if (file.size>32*1024*1024) throw new Error('File exceeds 32 MiB'); const data = parseWorkspace(await file.text(), file.name.toLowerCase().endsWith('.csv')?'csv':'json'); const result = await mergeWorkspace(database, data); setMessage(`Imported ${result.inserted} records; skipped ${result.skippedDuplicates} duplicates. Retained ${result.review} for review.`); }
    catch (error) { setMessage(`Import failed: ${error.message}`); }
    event.target.value = '';
  };

  return <div style={{ position: 'relative' }}>
    <button onClick={() => { setOpen(!open); setCenter(false); setSettings(false); }} style={{ background: session ? color : 'rgba(255,255,255,0.05)', color: session ? '#000' : text, border: 'none', borderRadius: '18px', padding: '7px 12px', cursor: 'pointer', fontWeight: 'bold' }}>
      <CircleUserRound size={16} style={{verticalAlign:'middle'}}/> {session ? `Account: ${session.user?.email || 'signed in'}` : getProfileStorage('offlineUnlocked') === '1' ? 'Offline' : 'Guest'}
    </button>
    {session && <button title="Synchronization status" style={{color,background:'transparent',border:0,cursor:'pointer'}}
      onClick={() => { setOpen(true); setCenter(true); }}>{indicator}</button>}
    {open && <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', right: 0, top: '42px', zIndex: 1100, width: center || settings ? 'min(430px, 80vw)' : '290px', maxHeight: '70vh', overflowY:'auto', padding: '16px', borderRadius: '8px', background, color: text, border: `1px solid ${color}`, boxShadow: '0 5px 18px rgba(0,0,0,.35)' }}>
      {!session && getProfileStorage('offlineUnlocked') === '1' ? <>
        <strong>Offline workspace</strong>
        <PrivateDocuments key={backupRevision} database={database}/>
        <button onClick={lockOffline}>Lock offline workspace</button>
      </> : center && session ? <SyncCenter database={database} media={media} exchange={exchange} status={status} color={color} onClose={() => setCenter(false)} /> : session && settings ?
      <AccountSettings session={session} back={() => setSettings(false)} center={() => setCenter(true)}>
        <div style={{ borderTop: `1px solid ${text}`, paddingTop: '8px', marginBottom: '10px' }}>
          <strong>Workspace security</strong>
          <label style={{ display: 'block', marginTop: '6px', fontSize: '0.8rem' }}>Offline unlock credential
            <input aria-label="Offline unlock credential" type="password" minLength="8" value={offlinePin} onChange={event => setOfflinePin(event.target.value)} placeholder="At least 8 characters" />
          </label>
          <label style={{ display: 'block', marginTop: '6px', fontSize: '0.8rem' }}><input type="checkbox" checked={offlineUnlockEnabled} onChange={event => configureOfflineUnlock(event.target.checked)} /> Allow offline unlock on this device</label>
          <small style={{ display: 'block', marginTop: '5px', opacity: 0.75 }}>Academic payloads are encrypted. Lookup keys remain on disk. offline unlock never creates a cloud session.</small>
        </div>
        {window.logitDesktop?.startGoogle && !session.user.identities?.some(i=>i.provider==='google') && <button disabled={google} onClick={() => googleStart(true)}>Link Google account</button>}
        {window.logitDesktop?.rememberCurrent && <>
          <h4>Privacy</h4>
          {diagnostics}
          <label><input type="checkbox" checked={recent.includes(session.user.email)} onChange={e=>window.logitDesktop.rememberCurrent(e.target.checked).then(setRecent).catch(()=>setMessage('Could not update saved addresses.'))}/> Remember my email on this device</label>
          <p>Anyone using this profile can see remembered addresses. Each sign-in requires authentication.</p>
        </>}
        <PrivateDocuments key={backupRevision} database={database} exchange={exchange} media={media}/>
        <h4>Encrypted local backups</h4>
        <p>Manual backups include study records, private documents, preferred versions, portrait and GIFs. Saving replaces the manual copy on this device. Automatic backups cover records only.</p>
        <button disabled={busy} onClick={async ()=>{
          setBusy(true);setPreview(null);
          try {await saveManualBackup(database);setMessage('Backup saved and verified.');}
          catch {setMessage('Backup failed. Previous copy retained.');}
          finally {setBusy(false);}
        }}>Save manual backup</button>
        {Object.entries({'manual-backup':'Manual backup','before-merge':'Before last import','guest-before-import':'Original guest records'}).map(([id,title])=>
          <button key={id} disabled={busy} onClick={async ()=>{
            setBusy(true);setMessage('');setPreview(null);
            try {setPreview({...await inspectBackup(database,id),title});}
            catch(error){setMessage(error.message);}
            finally {setBusy(false);}
          }}>Preview {title}</button>)}
        {preview && <div>
          <p>{preview.title} &middot; {preview.records} records saved {new Date(preview.created).toLocaleString()}. {preview.media} media items and version choices. Only missing items will be added. Study records sync. Restart to refresh customization. Existing records and deletions stay unchanged.</p>
          <button disabled={busy} onClick={async ()=>{
            setBusy(true);
            try {
              const result=await restoreBackup(database,preview);
              refreshBackup(n=>n+1);
              setMessage('Restored '+result.inserted+' records. Preserved '+result.skippedDuplicates+' existing. Retained '+result.review+' for review. Recovered '+result.media+' media items or choices.');
              setPreview(null);
            } catch(error){setMessage(error.message);}
            finally {setBusy(false);}
          }}>Merge backup</button>
          <button disabled={busy} onClick={()=>setPreview(null)}>Cancel restore</button>
        </div>}
        <h4>Data portability</h4>
        {window.logitDesktop?.developmentSpace && <ArchiveMedia db={database} refresh={()=>refreshBackup(n=>n+1)}/> }
        <p>These plaintext exports include academic data. Store them privately.</p>
        <button onClick={()=>downloadExport('json')}>Export JSON</button>
        <button onClick={()=>downloadExport('csv')}>Export CSV</button>
        <h4>Import study records</h4>
        <p>New records sync to this account. Existing and deleted records are preserved.</p>
        <label>Import JSON or CSV <input type="file" accept="application/json,.json,.csv" onChange={importExport}/></label>
        {window.logitDesktop?.accountRemoval && <AccountDeletion database={database} session={session}/>}
      </AccountSettings> : session ? <>
        <div style={{ marginBottom: '12px' }}>Signed in as <strong>{session.user?.email || 'account'}</strong></div>
        <button style={{width:'100%',padding:8,marginBottom:8}} onClick={() => setSettings(true)}>Account settings</button>
        <button style={{width:'100%',padding:8,marginBottom:12}} onClick={() => setCenter(true)}>Sync Center &middot; {indicator}</button>

        <button disabled={busy || google} onClick={() => signOut(true).catch(error=>{setMessage(error.message);setBusy(false);})}>Sign out and switch or add account</button>
        <button disabled={busy || google} onClick={() => signOut().catch(error => { setMessage(error.message); setBusy(false); })} style={{ width: '100%', padding: '8px' }}>Sign out on this device</button>
      </> : <>
        {!step && recent.length>0 && <section><strong>Previously used accounts</strong>
          {recent.map(address=><button key={address} onClick={()=>{setEmail(address);setPassword('');setMode('sign-in');}}>{address}</button>)}
          <button onClick={()=>window.logitDesktop.forgetAccounts().then(()=>setRecent([])).catch(()=>setMessage('Unable to forget addresses.'))}>Forget all addresses</button>
        </section>}
        {lockedAccountId && <div style={{ borderBottom: `1px solid ${text}`, paddingBottom: '10px', marginBottom: '10px' }}>
          <strong>Offline workspace</strong>
          <p style={{ fontSize: '0.8rem', opacity: 0.8 }}>Unlock the last account locally. This does not sign in to cloud services.</p>

          <button onClick={unlockOffline} style={{ width: '100%', marginTop: '6px' }}>Unlock workspace offline</button>
        </div>}
        {!step && <div style={{ display:'flex',flexWrap:'wrap',gap:5,marginBottom:10 }}>
          <button onClick={() => setMode('sign-in')}>Sign in</button><button onClick={() => setMode('sign-up')}>Create account</button><button onClick={() => setMode('magic')}>Email code</button>
          <button onClick={() => setMode('recover')}>Forgot password?</button>
          {configured && window.logitDesktop?.startGoogle && <button disabled={google} onClick={() => googleStart(false)}>Continue with Google</button>}
        </div>}
        <form onSubmit={submit} style={{ display: 'grid', gap: '8px' }}>
          {!step && <input aria-label="Email" type="email" required value={email} onChange={e=>setEmail(e.target.value)}/>}
          {step && step.type!=='password' ? <input aria-label="Verification code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,10}" required value={code} onChange={e=>setCode(e.target.value)}/> :
            (step || !['magic','recover'].includes(mode)) && <input aria-label="Password" type="password" required minLength="8" value={password} onChange={e=>setPassword(e.target.value)}/>}
          <button disabled={busy || google} type="submit">{busy?'Working...':step?step.type==='password'?'Save new password':'Verify code':mode==='sign-up'?'Create account':mode==='sign-in'?'Sign in':'Send email code'}</button>
          {step && <button type="button" onClick={()=>{setStep(null);setCode('');setPassword('');setMessage('');}}>Cancel</button>}
        </form>
        <p style={{ fontSize: '0.8rem', opacity: 0.8 }}>{getProfileStorage('guestMigrationOwner') ? 'Additional accounts start separately. Use export and import to copy guest records.' : 'Connecting an account uploads eligible structured study data after local migration.'}</p>
        <div style={{ borderTop: `1px solid ${text}`, paddingTop: '8px', marginTop: '8px' }}>
          <strong>Data portability</strong>
          <div style={{ display: 'flex', gap: '5px', marginTop: '6px' }}><button onClick={() => downloadExport('json')}>Export JSON</button><button onClick={() => downloadExport('csv')}>Export CSV</button></div>
          <label style={{ display: 'block', marginTop: '6px', fontSize: '0.8rem' }}>Import JSON or CSV <input type="file" accept="application/json,.json,.csv" onChange={importExport} /></label>
        </div>
      </>}
      {!session && !database.__logitWorkspaceAccountId && <IndependentCopies/>}
      {window.logitDesktop?.independentFiles && ((session && settings) || (!session && !database.__logitWorkspaceAccountId)) && <IndependentRecovery db={database}/>}
      {window.logitDesktop?.developmentProfiles && <DevelopmentImport db={database}/>}
      {google && <button onClick={() => window.logitDesktop.cancelGoogle()}>Cancel Google sign-in</button>}
      {message && <p role="status" style={{ color: color, fontSize: '0.8rem' }}>{message}</p>}
    </div>}
  </div>;
}
