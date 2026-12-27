import React, { useEffect, useState } from 'react';
import { createSupabaseClient, getSupabaseConfig, loadSession, saveSession, clearSession } from './supabaseClient';
import { setActiveWorkspace } from './context';
import { createWorkspaceDescriptor } from './workspace';
import { getProfileStorage, setProfileStorage, getRuntimeProfile, workspaceName } from './profile';
import { migrateGuestWorkspace } from './workspaceMigration';
import { exportWorkspace, serializeWorkspace, parseWorkspace, mergeWorkspace } from './portability';

export default function AccountPanel({ database, color = '#61dafb', background = '#282c34', text = '#fff', onSessionChange }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [session, setSession] = useState(null);
  useEffect(() => {
    let mounted = true;
    loadSession().then(value => { if (mounted) setSession(value); });
    return () => { mounted = false; };
  }, []);
  const configured = Boolean(getSupabaseConfig());

  const finish = async (nextSession) => {
    const userId = nextSession.user?.id || nextSession.user_id;
    if (!userId) throw new Error('Supabase did not return a user identity');
    const savedSession = { ...nextSession, workspaceId: workspaceName(getRuntimeProfile(), userId) };
    await saveSession(savedSession);
    setSession(savedSession);
    setProfileStorage('activeAccountId', userId, getRuntimeProfile(), null);
    setActiveWorkspace(createWorkspaceDescriptor({ profile: getRuntimeProfile(), accountId: userId }));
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
    try { if (session) await createSupabaseClient()?.signOut(session.access_token); } catch { /* local sign-out must work offline */ }
    await clearSession();
    setSession(null);
    setProfileStorage('activeAccountId', '', getRuntimeProfile(), null);
    onSessionChange?.(null);
    window.location.reload();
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
    <button onClick={() => setOpen(!open)} style={{ background: session ? color : 'rgba(255,255,255,0.05)', color: session ? '#000' : text, border: 'none', borderRadius: '18px', padding: '7px 12px', cursor: 'pointer', fontWeight: 'bold' }}>
      {session ? `Account: ${session.user?.email || 'signed in'}` : 'Guest'}
    </button>
    {open && <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', right: 0, top: '42px', zIndex: 1100, width: '290px', padding: '16px', borderRadius: '8px', background, color: text, border: `1px solid ${color}`, boxShadow: '0 5px 18px rgba(0,0,0,.35)' }}>
      {session ? <>
        <div style={{ marginBottom: '12px' }}>Signed in as <strong>{session.user?.email || 'account'}</strong></div>
        <button onClick={signOut} style={{ width: '100%', padding: '8px' }}>Sign out on this device</button>
      </> : <>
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
