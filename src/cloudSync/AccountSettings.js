import AccountSecurity from './AccountSecurity';
import React, { useEffect, useState } from 'react';
import { createSupabaseClient, loadSession } from './supabaseClient';

export default function AccountSettings({session,back,center,children}) {
  const [devices,setDevices] = useState([]);
  const [current,setCurrent] = useState(null);
  const [message,setMessage] = useState('Checking devices...');
  const [selected,setSelected] = useState(null);
  const [busy,setBusy] = useState(false);
  const loadDevices = async () => {
    const client = createSupabaseClient();
    const active = await loadSession();
    if (!active || active.user.id !== session.user.id) throw new Error('Sign in again');
    setCurrent(await client.registerDevice(active));
    setDevices(await client.devices(active));
    setMessage('');
  };
  useEffect(() => {
    loadDevices().catch(() => setMessage('Device list unavailable. Check your connection or sign in again.'));
    // The panel is scoped to the session that opened it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[session]);
  const revoke = async () => {
    setBusy(true);
    try {
      const active = await loadSession();
      if (active?.user.id !== session.user.id || !await createSupabaseClient().revokeDevice(active,selected)) throw new Error();
      setSelected(null);
      await loadDevices();
    } catch { setMessage('Could not confirm revocation. Reopen settings to check.'); }
    finally { setBusy(false); }
  };
  return <section aria-label="Account settings">
    <button onClick={back} style={{float:'right'}}>Back</button>
    <h3>Account settings</h3>
    <h4>Profile</h4>
    <p>{session.user.email}</p>
    <button onClick={center}>Sync Center and deleted records</button>
    <AccountSecurity session={session}/>
    <h4>Devices</h4>
    <small>Each sign-in creates a session. Revoking one stops cloud sync for that session. Local copies stay on the device.</small>
    {message && <p role="status">{message}</p>}
    {devices.map(device => <div key={device.id} style={{padding:'12px 0',borderBottom:'1px solid currentColor'}}>
      <strong>{device.name} ({device.platform})</strong>
      <div>Last seen {new Date(device.last_seen_at).toLocaleString()}</div>
      {current === device.id ? <span>This session</span> : device.revoked_at ? <span>Revoked</span> :
        selected === device.id ? <>
          <button disabled={busy} onClick={revoke}>Confirm revocation</button>
          <button onClick={() => setSelected(null)}>Cancel</button>
        </> : <button onClick={() => setSelected(device.id)}>Revoke sync access</button>}
    </div>)}
    {children}
  </section>;
}
