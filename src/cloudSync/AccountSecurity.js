import {db} from '../db';
import {readPrivateAsset,storePrivateAsset} from './workspaceSecurity';
import React, { useState } from 'react';
import {createSupabaseClient,loadSession,saveSession} from './supabaseClient';

export default function AccountSecurity({session}) {
  const [photo,setPhoto]=useState(null);
  React.useEffect(()=>{readPrivateAsset(db,'portrait').then(setPhoto).catch(()=>setMessage('Profile photo unavailable'));},[]);
  React.useEffect(()=>{
    const receive=({detail})=>{if (detail.slot==='portrait') setPhoto(detail.url);};
    window.addEventListener('logit-customization',receive);
    return ()=>window.removeEventListener('logit-customization',receive);
  },[]);
  const upload=event=>{
    const file=event.target.files[0];
    if (!file || !['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>2097152) return setMessage('Choose a PNG, JPEG or WebP under 2 MB.');
    const reader=new FileReader();
    reader.onload=async ()=>{
      try {await storePrivateAsset(db,'portrait',reader.result);setPhoto(reader.result);}
      catch {setMessage('Profile photo could not be saved.');}
    };
    reader.readAsDataURL(file);
  };
  const metadata = session.user.user_metadata || {};
  const [profile,setProfile] = useState(metadata);
  const [factor,setFactor] = useState(session.user.factors?.find(f=>f.factor_type==='totp'));
  const [code,setCode] = useState('');
  const [password,setPassword] = useState('');
  const [current,setCurrent] = useState('');
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const act = async action => {
    setBusy(true);setMessage('');
    try {
      const client = createSupabaseClient();
      const active = await loadSession();
      if (active?.user.id !== session.user.id) throw new Error('Sign in again.');
      let next = active;
      if (action === 'profile') {
        const data = Object.fromEntries(['display_name','university','program','bio'].map(k=>[k,profile[k] || '']));
        next.user = await client.updateUser(active,{data});
      } else if (action === 'password') {
        const fresh = await client.signIn(active.user.email,current);
        if (fresh.user.id !== active.user.id) throw new Error('Authentication failed');
        await client.signOut(fresh.access_token);
        next.user = await client.updateUser(active,{password});
        setPassword('');setCurrent('');
      } else if (action === 'enroll') {
        const user = await client.user(active);
        for (const f of user.factors || []) if (f.status==='unverified' && f.factor_type==='totp') await client.unenroll(active,f.id);
        setFactor(await client.enroll(active));
        return;
      } else {
        next = {...await client.verifyFactor(active,factor.id,code),workspaceId:active.workspaceId};
        if (action === 'remove') await client.unenroll(next,factor.id);
        next.user = await client.user(next);
      }
      await saveSession(next);
      window.location.reload();
    } catch (error) {setMessage(error.message);}
    finally {setBusy(false);}
  };
  return <fieldset disabled={busy} style={{display:'grid',gap:8,minWidth:0}}>
    <legend>Private profile</legend>
    {photo && <img src={photo} width="64" height="64" alt="Profile" style={{borderRadius:'50%',objectFit:'cover'}}/>}
    <label>Profile photo<input type="file" accept="image/png,image/jpeg,image/webp" onChange={upload}/></label>
    {Object.entries({display_name:'Display name',university:'University',program:'Academic program',bio:'Biography'}).map(([key,label]) =>
      <label key={key}>{label}<input maxLength={key==='bio'?500:100} style={{width:'96%'}} value={profile[key] || ''} onChange={e=>setProfile({...profile,[key]:e.target.value})}/></label>)}
    <button onClick={()=>act('profile')}>Save profile</button>
    <strong>Sign-in methods</strong>
    {(session.user.identities || []).map(i=><span key={i.identity_id || i.id}>{i.provider}</span>)}
    <input type="password" aria-label="Current password" placeholder="Current password" value={current} onChange={e=>setCurrent(e.target.value)}/>
    <input type="password" aria-label="New password" placeholder="New password" value={password} onChange={e=>setPassword(e.target.value)}/>
    <button disabled={!current || password.length<8} onClick={()=>act('password')}>Change password</button>
    <strong>Authenticator app</strong>
    {factor?.status==='verified' || factor?.totp ? <>
      {factor.totp && <label>Enter this setup key in your authenticator app <code style={{overflowWrap:'anywhere'}}>{factor.totp.secret}</code></label>}
      <input aria-label="Authenticator code" inputMode="numeric" value={code} onChange={e=>setCode(e.target.value)}/>
      <button disabled={!/^[0-9]{6}$/.test(code)} onClick={()=>act(factor.totp?'verify':'remove')}>{factor.totp?'Verify and enable':'Verify and remove authenticator'}</button>
    </> : <button onClick={()=>act('enroll')}>Set up authenticator</button>}
    {message && <p role="status">{message}</p>}
  </fieldset>;
}
