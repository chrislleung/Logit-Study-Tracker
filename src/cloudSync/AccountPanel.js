import AccountSettings from './AccountSettings';
import { liveQuery } from 'dexie';
import SyncCenter from './SyncCenter';
import { CircleUserRound } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { createSupabaseClient, getSupabaseConfig, loadSession, saveSession, clearSession } from './supabaseClient';
import { getProfileStorage, setProfileStorage, getRuntimeProfile, workspaceName } from './profile';
import { migrateGuestWorkspace } from './workspaceMigration';
import { exportWorkspace, serializeWorkspace, parseWorkspace, mergeWorkspace } from './portability';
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
  const [center, setCenter] = useState(false);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [session, setSession] = useState(null);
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
    const savedSession = { ...nextSession, workspaceId: workspaceName(getRuntimeProfile(), userId) };
    await saveSession(savedSession);

    setProfileStorage('activeAccountId', userId, getRuntimeProfile(), null);

    onSessionChange?.(nextSession);
    window.location.reload();
  };

  const submit = async event => {
    event.preventDefault();
    if (!configured) return setMessage('Cloud sync is not configured for this build. Guest mode remains available.');
    setBusy(true); setMessage('');
    try {
      const client = createSupabaseClient();
      if (mode === 'magic') await client.sendMagicLink(email);
      else {
        const result = mode === 'sign-up' ? await client.signUp(email, password) : await client.signIn(email, password);
        const nextSession = result.session || result;
        if (!nextSession.access_token) throw new Error('Authentication succeeded without a session. Check email confirmation settings.');
        if (!getProfileStorage('activeAccountId', getRuntimeProfile(), null)) {
          await migrateGuestWorkspace(database, getRuntimeProfile(), nextSession.user.id);
        }
        await finish(nextSession);
      }
      setMessage(mode === 'magic' ? 'Check your email for the sign-in link.' : 'Signed in.');
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  };

  const signOut = async () => {
    const accountId = session?.user?.id || session?.user_id;
    setBusy(true);
    window.dispatchEvent(new Event('logit-sign-out'));
    createSupabaseClient()?.signOut(session.access_token).catch(() => {});
    if (accountId) {
      const lockResult = await lockWorkspace(database, accountId);
      if (lockResult.offlineUnlockEnabled) setProfileStorage('lastLockedAccountId', accountId, getRuntimeProfile(), null);
    }
    await clearSession();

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
    try { const data = parseWorkspace(await file.text(), 'json'); const result = await mergeWorkspace(database, data); setMessage(`Imported ${result.inserted} records; skipped ${result.skippedDuplicates} duplicates.`); }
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
        <button onClick={lockOffline}>Lock offline workspace</button>
      </> : center && session ? <SyncCenter database={database} status={status} color={color} onClose={() => setCenter(false)} /> : session && settings ?
      <AccountSettings session={session} back={() => setSettings(false)} center={() => setCenter(true)}>
        <div style={{ borderTop: `1px solid ${text}`, paddingTop: '8px', marginBottom: '10px' }}>
          <strong>Workspace security</strong>
          <label style={{ display: 'block', marginTop: '6px', fontSize: '0.8rem' }}>Offline unlock credential
            <input aria-label="Offline unlock credential" type="password" minLength="8" value={offlinePin} onChange={event => setOfflinePin(event.target.value)} placeholder="At least 8 characters" />
          </label>
          <label style={{ display: 'block', marginTop: '6px', fontSize: '0.8rem' }}><input type="checkbox" checked={offlineUnlockEnabled} onChange={event => configureOfflineUnlock(event.target.checked)} /> Allow offline unlock on this device</label>
          <small style={{ display: 'block', marginTop: '5px', opacity: 0.75 }}>Recovery snapshots are encrypted. Open tables remain on disk; offline unlock never creates a cloud session.</small>
        </div>
      </AccountSettings> : session ? <>
        <div style={{ marginBottom: '12px' }}>Signed in as <strong>{session.user?.email || 'account'}</strong></div>
        <button style={{width:'100%',padding:8,marginBottom:8}} onClick={() => setSettings(true)}>Account settings</button>
        <button style={{width:'100%',padding:8,marginBottom:12}} onClick={() => setCenter(true)}>Sync Center &middot; {indicator}</button>

        <button disabled={busy} onClick={() => signOut().catch(error => { setMessage(error.message); setBusy(false); })} style={{ width: '100%', padding: '8px' }}>Sign out on this device</button>
      </> : <>
        {lockedAccountId && <div style={{ borderBottom: `1px solid ${text}`, paddingBottom: '10px', marginBottom: '10px' }}>
          <strong>Offline workspace</strong>
          <p style={{ fontSize: '0.8rem', opacity: 0.8 }}>Unlock the last account locally. This does not sign in to cloud services.</p>

          <button onClick={unlockOffline} style={{ width: '100%', marginTop: '6px' }}>Unlock workspace offline</button>
        </div>}
        <div style={{ display: 'flex', gap: '5px', marginBottom: '10px' }}>
          <button onClick={() => setMode('sign-in')}>Sign in</button><button onClick={() => setMode('sign-up')}>Create account</button><button onClick={() => setMode('magic')}>Email link</button>
        </div>
        <form onSubmit={submit} style={{ display: 'grid', gap: '8px' }}>
          <input aria-label="Email" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" />
          {mode !== 'magic' && <input aria-label="Password" type="password" required minLength="8" value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" />}
          <button disabled={busy} type="submit">{busy ? 'Working…' : mode === 'sign-up' ? 'Create account' : mode === 'magic' ? 'Send email link' : 'Sign in'}</button>
        </form>
        <p style={{ fontSize: '0.8rem', opacity: 0.8 }}>Connecting an account uploads eligible structured study data after local migration.</p>
        <div style={{ borderTop: `1px solid ${text}`, paddingTop: '8px', marginTop: '8px' }}>
          <strong>Data portability</strong>
          <div style={{ display: 'flex', gap: '5px', marginTop: '6px' }}><button onClick={() => downloadExport('json')}>Export JSON</button><button onClick={() => downloadExport('csv')}>Export CSV</button></div>
          <label style={{ display: 'block', marginTop: '6px', fontSize: '0.8rem' }}>Import JSON <input type="file" accept="application/json,.json" onChange={importExport} /></label>
        </div>
      </>}
      {message && <p role="status" style={{ color: color, fontSize: '0.8rem' }}>{message}</p>}
    </div>}
  </div>;
}
