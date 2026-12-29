const base=Deno.env.get('SUPABASE_URL')!;
const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const anon=Deno.env.get('SUPABASE_ANON_KEY')!;
const bucket='/storage/v1/object/logit-temporary';
const headers={
  'access-control-allow-origin':'*',
  'access-control-allow-methods':'POST, OPTIONS',
  'access-control-allow-headers':'authorization, apikey, content-type',
  'cache-control':'no-store',
  'content-type':'application/octet-stream',
  'x-content-type-options':'nosniff'
};
const reply=(status:number,data:Uint8Array|null=null)=>new Response(data,{status,headers});
async function api(path:string,method:string,body?:object|Uint8Array,auth?:string) {
  const binary=body instanceof Uint8Array;
  return await fetch(base+path,{
    method,redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{apikey:auth?anon:service,Authorization:auth || 'Bearer '+service,
      'Content-Type':binary?'application/octet-stream':'application/json'},
    body:binary?body:JSON.stringify(body)
  });
}
async function remove(prefixes:string[]) {
  if (!prefixes.length) return reply(204);
  const response=await api(bucket,'DELETE',{prefixes});
  await response.body?.cancel();
  return reply(response.ok?204:503);
}
async function bounded(message:Request|Response,size:number) {
  const reader=message.body?.getReader();
  if (!reader) throw Error();
  const bytes=new Uint8Array(size);
  let offset=0;
  try {
    while (true) {
      const {value,done}=await reader.read();
      if (done) break;
      bytes.set(value,offset);
      offset+=value.length;
    }
  } finally { await reader.cancel(); }
  if (offset!==size) throw Error();
  return bytes;
}
Deno.serve(async request=>{
  if (request.method==='OPTIONS') return reply(204);
  if (request.method!=='POST') return reply(405);
  try {
    const auth=request.headers.get('authorization');
    if (!auth?.startsWith('Bearer ')) return reply(401);
    const query=new URL(request.url).searchParams;
    const ticket=query.get('ticket');
    const operation=query.get('operation');
    if (!ticket && !operation) {
      const length=Number(request.headers.get('content-length'));
      if (length<1 || length>256) return reply(400);
      const {cleanup,purge}=JSON.parse(new TextDecoder().decode(await bounded(request,length)));
      if (purge) {
        const batch=await api('/rest/v1/rpc/logit_expired_accounts','POST',{capability:purge});
        if (!batch.ok) return reply(403);
        const ids:string[]=await batch.json();
        let failed=false;
        for (const id of ids) {
          const deleted=await api('/auth/v1/admin/users/'+encodeURIComponent(id),'DELETE');
          if (!deleted.ok) failed=true;
          await deleted.body?.cancel();
        }
        return reply(failed?503:204);
      }
      const result=await api('/rest/v1/rpc/logit_cleanup_batch','POST',{capability:cleanup});
      if (!result.ok) return reply(403);
      return await remove(await result.json());
    }
    const authorize=async(reserve=false)=>{
      const result=await api('/rest/v1/rpc/logit_storage_'+(reserve?'reserve':'access'),'POST',{ticket,operation},auth);
      if (!result.ok) throw Error();
      return await result.json();
    };
    const started=Date.now();
    const item=await authorize(true);
    if (operation==='cleanup') return await remove([item.path]);
    const upload=operation==='upload';
    if (!upload && !item.ready) return reply(404);
    if (upload && item.ready) return reply(204);
    const path=bucket+'/'+item.path;
    const input=upload?request:await api(path,'GET');
    if (input instanceof Response && !input.ok) return reply(503);
    const bytes=await bounded(input,item.bytes);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
    if (digest!==item.digest) return reply(422);
    // Recheck both device registrations and the original expiry after I/O.
    if (Date.now()-started>25000) return reply(408);
    await authorize();
    if (Date.now()-started>40000) return reply(408);
    if (!upload) return reply(200,bytes);
    const result=await api(path,'POST',bytes);
    await result.body?.cancel();
    return reply(result.ok?204:503);
  } catch { return reply(403); }
});
