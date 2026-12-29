import React,{useState} from 'react';
import {parseWorkspace} from './portability';
import {previewDevelopment,importDevelopment,restoreDevelopment} from './developmentImport';
import manifest from '../../package.json';
import ImportReview from './ImportReview';

export default function DevelopmentImport({db}) {
  const [clicks,tap]=useState(0);
  const [profiles,list]=useState([]);
  const [sources,select]=useState([]);
  const [plan,show]=useState(null);
  const [settings,apply]=useState(false);
  const [confirmed,confirm]=useState(false);
  const [message,report]=useState('');
  const [busy,wait]=useState(false);
  const [done,finish]=useState(false);
  const desktop=window.logitDesktop;
  const account=!!db.__logitWorkspaceAccountId;
  async function run(status,action) {
    wait(true);report(status);
    try { report(await action() || ''); }
    catch (error) { report(error.message); }
    finally { wait(false); }
  }
  function reset() { show(null);select([]);confirm(false);apply(false);report(''); }
  async function preview(source) {
    show(await previewDevelopment(db,source));
    select([]);
  }
  function read(name) {
    reset();
    run('Checking source locks and reading snapshot…',async()=>{
      const options=await desktop.developmentSnapshot(name);
      if (options?.length===1) await preview(options[0]);
      else select(options || []);
    });
  }
  if (clicks<5) return <button style={{background:'none',color:'inherit',border:0,opacity:0.65,marginTop:12}}
    onClick={()=>{tap(clicks+1);if(clicks===4) run('Looking for profiles…',async()=>{list(await desktop.developmentProfiles());});}}>Logit {manifest.version}</button>;
  return <section style={{borderTop:'1px solid currentColor',marginTop:12,paddingTop:12,fontSize:13}}>
    <strong>Import Development Data</strong>
    {!account && !busy && !plan && <ImportReview db={db}/>}
    <fieldset disabled={busy} style={{display:'grid',gap:8,border:0,padding:'8px 0',minWidth:0}}>
      {done ? <button onClick={()=>window.location.reload()}>Restart Logit to refresh</button> : plan ? <>
        <div>Destination · {account?'Account (will sync)':'Guest (local only)'}</div>
        {Object.entries(plan.counts).map(([name,n])=><div key={name}>{name} · {n}</div>)}
        <div>{plan.seconds} study seconds before overlap review</div>
        <div>Expected · {plan.outcome.inserted} new · {plan.outcome.skippedDuplicates} duplicates · {plan.outcome.review} for review</div>
        {Object.entries(plan.outcome.reasons).map(([reason,n])=><div key={reason}>{reason} · {n}</div>)}
        <div>{Object.keys(plan.settings).filter(k=>k.endsWith('Gif')).length} GIFs · {plan.ignored} unsupported preferences. External files and private account documents excluded.</div>
        {!!Object.keys(plan.settings).length && <label><input type="checkbox" checked={settings} onChange={e=>apply(e.target.checked)}/>Apply {Object.keys(plan.settings).length} preferences including GIFs</label>}
        <label><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>Replace the previous development backup with a verified {account?'encrypted':'local'} backup before import</label>
        <button disabled={!confirmed} onClick={()=>run('Verifying backup and importing…',async()=>{
          const r=await importDevelopment(db,plan,settings);
          finish(true);reset();
          return 'Verified '+r.inserted+' imported, '+r.skippedDuplicates+' duplicates, '+r.review+' retained for review.';
        })}>Back up and import</button>
        <button onClick={reset}>Cancel</button>
      </> : sources.length ? <>
        {sources.map(s=><button key={s.name} onClick={()=>run('Validating…',()=>preview(s))}>{s.name} v{s.version}</button>)}
        <button onClick={reset}>Cancel</button>
      </> : <>
        Close development Logit first. Preview makes a temporary plaintext copy of localhost IndexedDB and available local storage, which can contain private data. Access is limited to your Windows user. Logit removes it after reading and retries on startup after a crash. Use JSON instead to avoid this copy.
        {profiles.map(name=><button key={name} onClick={()=>read(name)}>Preview {name}</button>)}
        <button onClick={()=>read(null)}>Choose profile folder</button>
        <label>Logit JSON export<input type="file" accept=".json" style={{maxWidth:'100%'}} onChange={e=>{
          const file=e.target.files[0];e.target.value='';
          if (file) run('Validating…',async()=>{
            if (file.size>32*1024*1024) throw Error('Export exceeds 32 MiB');
            const text=await file.text();
            const data=JSON.parse(text.replace(/^\uFEFF/,''));
            if (data?.format==='logit-development') {
              if (data.version!==1 || !/^[a-f0-9]{64}$/.test(data.namespace) || typeof data.namespace!=='string')
                throw Error('Invalid development export');
              await preview(data);
            } else await preview({entities:parseWorkspace(text).entities});
          });
        }}/></label>
        <button onClick={()=>{
          if (window.confirm(account?'Merge missing backup records and replace preferences? Synced changes are preserved.':'Replace guest records with the pre-import backup? Later guest changes will be lost.'))
            run('Restoring…',async()=>{await restoreDevelopment(db);finish(true);return 'Backup restored.';});
        }}>{account?'Merge development backup':'Restore guest backup'}</button>
      </>}
    </fieldset>
    <div role="status">{message}</div>
  </section>;
}
