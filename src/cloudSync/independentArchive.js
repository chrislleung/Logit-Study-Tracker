import {wrapWorkspaceKey,unwrapWorkspaceKey,encryptJson,decryptJson} from './workspaceSecurity';

const footer=1024;
const min=64*1024, max=1024*1024;
const check=ok=>{if(!ok) throw Error('Incomplete or invalid Logit archive');};
const encode=s=>new TextEncoder().encode(s);
const decode=b=>new TextDecoder('utf-8',{fatal:true}).decode(b);
const aes=raw=>crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
const context=id=>'logit-parts:1:'+id;
const validSize=n=>Number.isInteger(n) && n>=min && n<=max;
const limit=index=>(index===0?32:16)*1024*1024;
const parameters=(id,index,iv)=>({name:'AES-GCM',iv,additionalData:encode(context(id)+':'+index)});

// Each frame contains length, random nonce and authenticated continuation byte + payload.
// The fixed footer authenticates the exact frame and entry counts without an unbounded index.
export async function writer(id,password,size,append,signal) {
  check(validSize(size) && password.length>=12);
  const raw=crypto.getRandomValues(new Uint8Array(32));
  const wrap=await wrapWorkspaceKey(raw,password,context(id));
  const key=await aes(raw);
  let count=0,entries=0;
  return {
    async add(value) {
      const bytes=encode(JSON.stringify(value));
      check(bytes.length<=limit(entries));
      for(let start=0;start<bytes.length;start+=size) {
        signal?.throwIfAborted();
        const chunk=bytes.subarray(start,start+size);
        const plain=new Uint8Array(chunk.length+1);
        plain[0]=Number(start+chunk.length===bytes.length);
        plain.set(chunk,1);
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const cipher=await crypto.subtle.encrypt(parameters(id,count++,iv),key,plain);
        const frame=new Uint8Array(16+cipher.byteLength);
        new DataView(frame.buffer).setUint32(0,frame.length-4);
        frame.set(iv,4);
        frame.set(new Uint8Array(cipher),16);
        await append(frame);
      }
      entries++;
    },
    async finish() {
      signal?.throwIfAborted();
      check(entries>0);
      const manifest=await encryptJson({count,entries,size},raw,context(id));
      const tail=encode(JSON.stringify({version:1,id,wrap,manifest}).padEnd(footer));
      check(tail.length===footer);
      await append(tail);
    }
  };
}

export async function* readArchive(source,password,signal) {
  const end=source.size-footer;
  check(Number.isSafeInteger(end) && end>0);
  const tail=decode(await source.read(end,footer));
  const {version,id,wrap,manifest}=JSON.parse(tail);
  if(version!==1) throw Error('Unsupported archive version');
  check(typeof id==='string' && /^[a-f0-9-]{36}$/.test(id) &&
    JSON.stringify({version,id,wrap,manifest}).padEnd(footer)===tail);
  const raw=await unwrapWorkspaceKey(wrap,password,context(id));
  const {count,entries,size}=await decryptJson(manifest,raw,context(id));
  check(validSize(size) && Number.isSafeInteger(count) && count>0 && count<=end/34 &&
    Number.isSafeInteger(entries) && entries>0 && entries<=count);
  const key=await aes(raw);
  let offset=0,index=0,total=0,chunks=[];
  for(let n=0;n<count;n++) {
    signal?.throwIfAborted();
    const header=await source.read(offset,4);
    const length=new DataView(header.buffer,header.byteOffset,4).getUint32(0);
    offset+=4;
    check(length>=30 && length<=size+29 && offset+length<=end);
    const frame=await source.read(offset,length);
    offset+=length;
    const bytes=new Uint8Array(await crypto.subtle.decrypt(parameters(id,n,frame.slice(0,12)),key,frame.slice(12)));
    total+=bytes.length-1;
    check(total<=limit(index) && (bytes[0]===1 || (bytes[0]===0 && bytes.length===size+1)));
    chunks.push(bytes.subarray(1));
    if(bytes[0]) {
      const joined=new Uint8Array(total);
      let pos=0;
      for(const chunk of chunks) {joined.set(chunk,pos);pos+=chunk.length;}
      chunks=[];total=0;
      index++;
      yield JSON.parse(decode(joined));
    }
  }
  signal?.throwIfAborted();
  check(offset===end && index===entries && !chunks.length);
}
