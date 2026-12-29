// Local, static page only. No uploads, file access or browser profile discovery.
const http=require('node:http');
const {randomBytes}=require('node:crypto');
const {readSettings,readGuest}=require('../public/development-reader');

async function download() {
  const status=document.querySelector('output');
  status.textContent='';
  try {
    const label=document.querySelector('input').value.trim();
    if (!label || navigator.serviceWorker?.controller) throw Error();
    const sources=JSON.parse(await readGuest(readSettings()));
    for (const source of sources) {
      const bytes=new TextEncoder().encode(JSON.stringify([location.origin,source.name,label]));
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      const namespace=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      const blob=new Blob([JSON.stringify({format:'logit-development',version:1,namespace,
        entities:source.entities,settings:source.settings})],{type:'application/json'});
      if (blob.size>32*1024*1024) throw Error();
      const link=document.createElement('a');
      link.href=URL.createObjectURL(blob);
      link.textContent='Save private JSON for '+source.name+' v'+source.version;
      link.download='logit-development-'+namespace.slice(0,12)+'.json';
      status.append(document.createElement('br'),link);
    }
  } catch {
    status.textContent='Enter a profile label and check the origin, service worker, guest schema and 32 MiB limit.';
  }
}
function exporter(port) {
  return http.createServer((req,res)=>{
    if (req.method!=='GET' || req.url!=='/logit-export' ||
        !['localhost:'+port,'127.0.0.1:'+port].includes(req.headers.host)) {
      res.writeHead(404).end();return;
    }
    const nonce=randomBytes(18).toString('base64');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-"+nonce+"'"});
    res.end('<!doctype html><title>Logit guest export</title><h1>Export development data</h1>'+
      '<p>Use only an isolated copy with all other tabs closed. The JSON contains unencrypted academic records and preferences including GIFs. Keep it private.</p>'+
      '<label>Unique profile label (reuse for repeat exports) <input maxlength="80"></label> '+
      '<button>Read guest data</button><output></output><script nonce="'+nonce+'">'+
      [readSettings,readGuest,download].join('\n')+'\ndocument.querySelector("button").onclick=download;</script>');
  });
}
if (require.main===module) {
  const port=Number(process.argv[2]);
  if (!Number.isInteger(port) || port<1024 || port>65535) throw Error('Supply the original development port (1024 to 65535)');
  exporter(port).listen(port,'127.0.0.1',()=>console.log('Open the original loopback host on port '+port+' at /logit-export'));
}
module.exports=exporter;
