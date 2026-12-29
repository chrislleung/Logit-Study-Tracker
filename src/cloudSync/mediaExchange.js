import {getSupabaseConfig,loadSession} from './supabaseClient';
import {readPrivateAsset,storePrivateAsset} from './workspaceSecurity';

import {digest,slotFor,readEdition,receiveEdition,synchronizeImages} from './customizationMedia';
export {digest};

const sourceRecord=(db,ticket)=>slotFor(ticket)?readEdition(db,ticket):readDocument(db,ticket.media_id);
const limit=8*1024*1024;
const chunk=16*1024;
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export async function readDocument(db,id) {
  const record=await readPrivateAsset(db,'document:'+id);
  const bytes=Uint8Array.from(atob(record.body),ch=>ch.charCodeAt(0));
  if (record.id!==id || bytes.length!==record.size || await digest(bytes)!==record.hash)
    throw new Error('File verification failed');
  return {...record,bytes};
}

function check(ticket) {
  if (!Number.isInteger(ticket.bytes) || ticket.bytes<5 || ticket.bytes>limit ||
      !/^[a-f0-9]{64}$/.test(ticket.digest) || !/^[a-f0-9-]{36}$/.test(ticket.media_id) ||
      (!slotFor(ticket) && !/\.pdf$/i.test(ticket.filename)) || /[\\/:*?"<>|\u202a-\u202e]/.test(ticket.filename) ||
      /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(ticket.filename)) throw Error('Invalid file');
}

async function save(db,ticket,bytes) {
  check(ticket);
  if (bytes.length!==ticket.bytes || (!slotFor(ticket) && String.fromCharCode(...bytes.slice(0,5))!=='%PDF-') ||
    await digest(bytes)!==ticket.digest) throw Error('Invalid transfer');
  let body='';
  for (let i=0;i<bytes.length;i+=chunk) body+=String.fromCharCode(...bytes.subarray(i,i+chunk));
  if (slotFor(ticket)) return receiveEdition(db,ticket,bytes,btoa(body));
  const id=ticket.media_id;
  const previous=await readPrivateAsset(db,'document:'+id);
  if (previous && previous.hash!==ticket.digest) throw Error('Local version conflict');
  await storePrivateAsset(db,'document:'+id,{id,name:ticket.filename,hash:ticket.digest,size:bytes.length,body:btoa(body)});
  if ((await readDocument(db,id)).hash!==ticket.digest) throw Error('Verification failed');
}

async function localSdp(pc,description) {
  await pc.setLocalDescription(description);
  for (let i=0;i<50 && pc.iceGatheringState!=='complete';i++) await pause(100);
  return pc.localDescription.sdp;
}

function iceServers() {
  const servers=[];
  const stun=process.env.REACT_APP_LOGIT_STUN;
  if (stun && /^stuns?:/.test(stun)) servers.push({urls:stun});
  return servers;
}

export function startExchange(db,account,update) {
  const config=getSupabaseConfig();
  const peers=new Map();
  const fallback=new Map();
  const started=new Map();
  let stopped=false,polling=false,timer;
  let state={files:[],tickets:[],progress:{}};
  function publish(patch) {
    state={...state,...patch};
    if (!stopped) update(state);
  }
  async function rpc(action,args={}) {
    const session=await loadSession();
    if (stopped || db.__logitWorkspaceAccountId!==account || db.__logitWorkspaceLocked ||
      session?.user?.id!==account) throw Error('Workspace changed');
    const response=await fetch(config.url+'/rest/v1/rpc/logit_media',{
      method:'POST',cache:'no-store',headers:{apikey:config.anonKey,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
      body:JSON.stringify({action,args}),signal:AbortSignal.timeout(10000)
    });
    if (!response.ok || stopped) throw Error('Media operation unavailable');
    return response.json();
  }
  function close(id) {
    const peer=peers.get(id);
    if (peer) { peers.delete(id);peer.pc.close(); }
  }
  function progress(id,label) {
    publish({progress:{...state.progress,[id]:label}});
  }
  async function storage(ticket,operation,body) {
    const session=await loadSession();
    if (stopped || session?.user?.id!==account || db.__logitWorkspaceLocked) throw Error();
    const response=await fetch(config.url+'/functions/v1/logit-media?'+new URLSearchParams({ticket:ticket.id,operation}),{
      method:'POST',body,cache:'no-store',signal:AbortSignal.timeout(20000),
      headers:{apikey:config.anonKey,Authorization:'Bearer '+session.access_token,'Content-Type':'application/octet-stream'}
    });
    if (!response.ok || stopped) throw Error();
    return response;
  }
  async function viaStorage(ticket,source) {
    const {id}=ticket;
    check(ticket);
    if (fallback.get(id)>Date.now()) return;
    close(id);
    fallback.set(id,Date.now()+7000);
    if (source) {
      progress(id,'Uploading temporary copy');
      const record=await sourceRecord(db,ticket);
      if (record.hash!==ticket.digest) throw Error();
      await storage(ticket,'upload',record.bytes);
      progress(id,'Awaiting verified receipt');
      fallback.set(id,Infinity);
    } else {
      progress(id,'Waiting for temporary copy');
      await window.logitDesktop.developmentSpace(ticket.bytes);
      const response=await storage(ticket,'download');
      const bytes=new Uint8Array(await response.arrayBuffer());
      await rpc('authorize',{id});
      await save(db,ticket,bytes);
      await rpc('received',{id,digest:ticket.digest});
      let suffix='';
      try { await storage(ticket,'cleanup'); }
      catch { suffix=' · cleanup queued'; }
      publish({receipt:'Verified Storage receipt · '+ticket.filename+suffix});
      window.dispatchEvent(new Event('logit-documents'));
    }
  }
  async function connect(ticket,source) {
    const {id,bytes:size}=ticket;
    check(ticket);
    const pc=new RTCPeerConnection({iceServers:iceServers()});
    const peer={pc};
    peers.set(id,peer);
    const active=()=>!stopped && peers.get(id)===peer;
    const failed=()=>{
      if (!active()) return;
      close(id);progress(id,'Interrupted');
    };
    const report=n=>progress(id,'WebRTC '+Math.floor(n*100/size)+'%');
    pc.onconnectionstatechange=()=>{if (pc.connectionState==='failed') failed();};
    progress(id,'Connecting');
    if (source) {
      const record=await sourceRecord(db,ticket);
      if (record.hash!==ticket.digest || record.size!==size) throw Error('Source changed');
      const channel=pc.createDataChannel('logit-file');
      channel.onopen=async()=>{
        try {
          for (let pos=0;pos<size;pos+=chunk) {
            while (channel.bufferedAmount>256*1024 && active()) await pause(20);
            if (pos%(512*1024)===0) await rpc('authorize',{id});
            if (!active()) return;
            channel.send(record.bytes.slice(pos,pos+chunk));
            report(Math.min(size,pos+chunk));
          }
        } catch { failed(); }
      };
      await rpc('offer',{id,sdp:await localSdp(pc,await pc.createOffer())});
    } else {
      await window.logitDesktop.developmentSpace(size);
      const buffer=new Uint8Array(size);
      let offset=0;
      pc.ondatachannel=({channel})=>{
        if (peer.channel || channel.label!=='logit-file') return failed();
        peer.channel=channel;
        channel.binaryType='arraybuffer';
        channel.onmessage=async({data})=>{
          try {
            if (!active() || !(data instanceof ArrayBuffer) || data.byteLength!==Math.min(chunk,size-offset) || offset===size) throw Error();
            buffer.set(new Uint8Array(data),offset);
            offset+=data.byteLength;
            report(offset);
            if (offset===size) {
              await rpc('authorize',{id});
              if (!active()) return;
              await save(db,ticket,buffer);
              await rpc('received',{id,digest:ticket.digest});
              close(id);
              publish({receipt:'Verified WebRTC receipt · '+ticket.filename});
              window.dispatchEvent(new Event('logit-documents'));
            }
          } catch { failed(); }
        };
      };
      await pc.setRemoteDescription({type:'offer',sdp:ticket.offer});
      await rpc('answer',{id,sdp:await localSdp(pc,await pc.createAnswer())});
    }
  }
  async function poll() {
    if (stopped || polling) return;
    polling=true;
    try {
      const result=await rpc('list');
      if (stopped) return;
      publish({...result,offline:false});
      try { publish({...await synchronizeImages(db,result,rpc),imageError:false}); }
      catch { publish({imageError:true}); }
      for (const id of peers.keys()) if (!result.tickets.some(t=>t.id===id)) close(id);
      for (const id of started.keys()) {
        if (result.tickets.some(t=>t.id===id)) continue;
        started.delete(id);fallback.delete(id);
      }
      for (const ticket of result.tickets) {
        const {id}=ticket;
        if (ticket.waiting) continue;
        const source=ticket.source===result.device;
        const peer=peers.get(id);
        if (!started.has(id)) started.set(id,Date.now());
        try {
          const elapsed=Date.now()-started.get(id);
          if (fallback.has(id) || state.progress[id]==='Interrupted' ||
              (elapsed>20000 && !peer?.pc.remoteDescription) || elapsed>60000 ||
              (elapsed>20000 && peer?.pc.connectionState!=='connected')) {
            await viaStorage(ticket,source);
          } else if (peer) {
            if (source && ticket.answer && !peer.pc.remoteDescription)
              await peer.pc.setRemoteDescription({type:'answer',sdp:ticket.answer});
          } else if (!state.progress[id] && (source || ticket.offer)) {
            if (source ? ticket.offer : ticket.answer) throw Error();
            await connect(ticket,source);
          }
        } catch { close(id);progress(id,fallback.has(id)?'Waiting for Storage · retrying':'Interrupted'); }
      }
    } catch {
      for (const id of peers.keys()) close(id);
      publish({offline:true,files:[]});
    } finally {
      polling=false;
      if (!stopped) timer=setTimeout(poll,state.tickets.length ? 1200 : 7000);
    }
  }
  poll();
  return {
    async act(action,args) {
      if (action==='retry') {
        fallback.set(args.id,0);
        clearTimeout(timer);
        await poll();
        return;
      }
      if (action==='policy') {
        await storePrivateAsset(db,'media-policy',{threshold:args.threshold});
        publish({threshold:args.threshold});
        return;
      }
      if (action==='cancel') {
        const ticket=state.tickets.find(t=>t.id===args.id);
        if (ticket && slotFor(ticket) && ticket.recipient===state.device)
          await storePrivateAsset(db,'declined:edition:'+ticket.media_id+':'+ticket.digest,true);
        close(args.id);
      }
      await rpc(action,args);
      clearTimeout(timer);
      await poll();
    },
    stop() {
      stopped=true;clearTimeout(timer);
      for (const id of peers.keys()) close(id);
    }
  };
}
