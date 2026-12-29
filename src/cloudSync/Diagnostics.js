import React,{useEffect,useState} from 'react';
import {getSupabaseConfig,loadSession} from './supabaseClient';
import {readPrivateAsset,storePrivateAsset} from './workspaceSecurity';

const events=new Set(['app_open','sync_retry','direct_receipt','storage_receipt','erase']);

async function send(database,event) {
  if (!events.has(event)) return;
  const session=await loadSession();
  if (!session || session.user.id!==database.__logitWorkspaceAccountId || database.__logitWorkspaceLocked) throw Error();
  const config=getSupabaseConfig();
  const response=await fetch(config.url+'/rest/v1/rpc/logit_diagnostic',{
    method:'POST',cache:'no-store',headers:{apikey:config.anonKey,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({event_name:event}),signal:AbortSignal.timeout(8000)
  });
  if (!response.ok) throw Error();
}

export function useDiagnostics(db,account,status,receipt) {
  const [consent,setConsent]=useState(null);
  const enabled=!!account && consent?.account===account && consent.db===db && consent.selected;
  const [message,setMessage]=useState('');
  const [sent]=useState(()=>new Set());
  useEffect(()=>{
    let active=true;
    setConsent(null);
    setMessage('');
    if (account && db.__logitWorkspaceAccountId===account)
      readPrivateAsset(db,'diagnostics').then(value=>{
        if (active) setConsent({account,db,selected:value===true});
      }).catch(()=>{if(active) setConsent(null);});
    return ()=>{active=false;};
  },[account,db]);
  useEffect(()=>{
    if (!enabled || !account) return;
    const report=event=>{
      const key=account+event+new Date().toISOString().slice(0,10);
      if (sent.has(key)) return;
      sent.add(key);
      send(db,event).catch(()=>sent.delete(key));
    };
    if (status==='synced') report('app_open');
    if (status==='retrying') report('sync_retry');
    if (receipt) report(receipt.startsWith('Verified Storage')?'storage_receipt':'direct_receipt');
  },[sent,enabled,account,db,status,receipt]);
  return <div>
    <label><input type="checkbox" disabled={!consent || consent.account!==account || consent.db!==db} checked={!!enabled} onChange={async e=>{
      const selected=e.target.checked;
      try {
        await storePrivateAsset(db,'diagnostics',selected);
        setConsent({account,db,selected});setMessage(selected?'Diagnostics enabled.':'Diagnostics disabled.');
      } catch {setMessage('Could not save this preference.');}
    }}/> Share optional diagnostics on this device</label>
    <p>Off by default. When enabled, Logit records whether you opened the app, retried sync, or received files directly or through Storage each day. These events are linked to your account for up to 30 days. They are pseudonymous, not anonymous. No study content, filenames or paths are included. Essential security and quota records remain separate.</p>
    <button onClick={async()=>{
      try { await send(db,'erase');setMessage('Optional events erased for this account.'); }
      catch {setMessage('Could not erase events. Check your connection.');}
    }}>Erase optional diagnostics</button>
    {message && <p role="status">{message}</p>}
  </div>;
}
