import React,{useState,useEffect} from 'react';
import {readPrivateAsset,storePrivateAsset} from './workspaceSecurity';

const slot='turn-relay';
export function relayServer({urls,username,credential}) {
  const match=/^turns?:([a-z0-9.-]+):([1-9][0-9]{0,4})(?:\?transport=(tcp|udp))?$/.exec(urls);
  if (!match || Number(match[2])>65535 || match[1].length>253 ||
      match[1].split('.').some(part=>!part || part.length>63 || /^-|-$/.test(part)) ||
      (urls.startsWith('turns:') && match[3]==='udp') ||
      [username,credential].some(v=>typeof v!=='string' || !v.trim() || v.length>512 || /[\r\n]/.test(v)))
    throw Error('Invalid relay settings');
  return {urls,username,credential};
}

export async function iceServers(db) {
  const servers=[];
  const stun=process.env.REACT_APP_LOGIT_STUN;
  if (stun && /^stuns?:/.test(stun)) servers.push({urls:stun});
  const relay=await readPrivateAsset(db,slot);
  if (relay) servers.push(relayServer(relay));
  return servers;
}

export default function TurnSettings({db}) {
  const [host,setHost]=useState('');
  const [message,report]=useState('');
  const [busy,setBusy]=useState(true);
  useEffect(()=>{
    let live=true;
    readPrivateAsset(db,slot).then(value=>{if(live) setHost(value?.urls || '');})
      .catch(()=>{if(live) report('Could not read relay settings.');})
      .finally(()=>{if(live) setBusy(false);});
    return ()=>{live=false;};
  },[db]);
  async function save(event) {
    event.preventDefault();
    const form=event.currentTarget;
    setBusy(true);
    try {
      const relay=event.nativeEvent.submitter?.value==='clear'?null:relayServer(Object.fromEntries(new FormData(form)));
      await storePrivateAsset(db,slot,relay);
      form.reset();
      setHost(relay?.urls || '');
      report(relay?'Relay saved for new connections.':'Relay removed for new connections.');
    } catch {report('Check the TURN address, port and credentials. Previous settings retained.');}
    finally {setBusy(false);}
  }
  return <details>
    <summary>Optional TURN relay</summary>
    <p>Use a trusted service. The relay can see network addresses and traffic volume and may charge for use. Credentials stay encrypted on this device and are used to authenticate to the relay. Prefer TLS and short-lived credentials.</p>
    <p>{host || 'No relay configured'}</p>
    <form onSubmit={save} autoComplete="off">
      <fieldset disabled={busy}>
        <label>TURN address<input name="urls" placeholder="turns:relay.example.org:5349?transport=tcp"/></label>
        <label>Relay username<input name="username" autoComplete="off"/></label>
        <label>Relay password<input name="credential" type="password" autoComplete="new-password"/></label>
        <button type="submit" value="save">Save relay</button>
        {host && <button type="submit" value="clear">Remove relay</button>}
      </fieldset>
    </form>
    <div role="status">{message}</div>
  </details>;
}
