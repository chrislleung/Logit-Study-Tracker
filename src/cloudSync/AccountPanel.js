import React, { useState } from 'react';
import { createSupabaseClient, getSupabaseConfig, loadSession, saveSession, clearSession } from './supabaseClient';
import { setActiveWorkspace } from './context';
import { createWorkspaceDescriptor } from './workspace';
import { getProfileStorage, setProfileStorage, getRuntimeProfile, workspaceName } from './profile';
import { migrateGuestWorkspace } from './workspaceMigration';

export default function AccountPanel({ database, color = '#61dafb', background = '#282c34', text = '#fff', onSessionChange }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const session = loadSession();
  const configured = Boolean(getSupabaseConfig());

  const finish = (nextSession) => {
    const userId = nextSession.user?.id || nextSession.user_id;
    if (!userId) throw new Error('Supabase did not return a user identity');
    saveSession({ ...nextSession, workspaceId: workspaceName(getRuntimeProfile(), userId) });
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
        if (!getProfileStorage('activeAccountId', getRuntimeProfile(), null)) await migrateGuestWorkspace(database, getRuntimeProfile(), nextSession.user.id);
        finish(nextSession);
      }
      setMessage(mode === 'magic' ? 'Check your email for the sign-in link.' : 'Signed in.');
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  };

  const signOut = async () => {
    try { if (session) await createSupabaseClient()?.signOut(session.access_token); } catch { /* local sign-out must work offline */ }
    clearSession();
    setProfileStorage('activeAccountId', '', getRuntimeProfile(), null);
    onSessionChange?.(null);
    window.location.reload();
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
      </>}
      {message && <p role="status" style={{ color: color, fontSize: '0.8rem' }}>{message}</p>}
    </div>}
  </div>;
}
