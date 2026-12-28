// Two fresh contexts. No access to an existing Edge profile or network.
const {chromium}=require('playwright');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..',process.env.BUILD_PATH || 'build');
const origin='http://localhost:3000';
const name='StudyTrackerDB-logit-profile-v1-guest-guest';
async function fixture(browser,version) {
  const context=await browser.newContext({serviceWorkers:'block'});
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin) return route.abort();
    if(url.pathname==='/seed') return route.fulfill({contentType:'text/html',body:'<title>Fixture</title>'});
    const file=path.resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1));
    if(!file.startsWith(root+path.sep) || !require('fs').existsSync(file)) return route.abort();
    return route.fulfill({path:file});
  });
  const page=await context.newPage();
  await page.goto(origin+'/seed');
  await page.evaluate(({name,version})=>new Promise((resolve,reject)=>{
    const req=indexedDB.open(name,version*10);
    req.onupgradeneeded=()=>{
      const schema={semesters:['archived'],subjects:['semesterId'],sessions:['semesterId','subject'],
        assessments:['subjectId','type'],gradeEntries:['subjectId','category']};
      if(version===2) schema.sessions.push('subjectId');
      for(const [table,fields] of Object.entries(schema)) {
        const store=req.result.createObjectStore(table,{keyPath:'id',autoIncrement:true});
        for(const field of fields) store.createIndex(field,field);
      }
      const table=key=>req.transaction.objectStore(key);
      table('semesters').put({id:1,name:'Historic '+version,archived:false});
      for(const id of [1,2,3]) table('subjects').put({id,name:id===1?'A':'B',semesterId:1,assignmentTypes:[]});
      for(const id of [1,2]) table('sessions').put({id,semesterId:1,subject:id===1?'A':'B',
        ...(version===2 && id===1?{subjectId:1}:{}),durationSeconds:version*60,startTime:'2025-01-01T10:00:00Z'});
    };
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{req.result.close();resolve();};
  }),{name,version});
  await page.goto(origin);
  await page.getByRole('button',{name:'Guest',exact:true}).click();
  await page.getByLabel('Import JSON or CSV').setInputFiles({name:'collision.json',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({format:'logit-workspace',version:1,entities:{
      semesters:[{id:1,stableId:'semesters:1',name:'Different'}],
      subjects:[{id:7,semesterId:1,name:'Foreign child',stableId:'foreign-child'}]}}))});
  await page.getByText('Imported 0 records; skipped 0 duplicates. Retained 2 for review.').waitFor({timeout:10000});
  await page.reload();
  await page.getByRole('button',{name:'Guest',exact:true}).waitFor();
  const result=await page.evaluate(name=>new Promise((resolve,reject)=>{
    const req=indexedDB.open(name);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result, tables=['semesters','subjects','sessions','workspaceMeta'];
      const tx=db.transaction(tables), data={version:db.version};
      for(const table of tables) {
        const rows=tx.objectStore(table).getAll();
        rows.onsuccess=()=>{data[table]=rows.result;};
      }
      tx.oncomplete=()=>{db.close();resolve(data);};
    };
  }),name);
  assert.equal(result.version,50);
  assert.equal(result.semesters[0].name,'Historic '+version);
  assert.equal(result.subjects.length,3);
  assert.equal(result.sessions.length,2);
  assert.equal(result.sessions[0].subjectId,1);
  assert.equal(result.sessions[1].subjectId,undefined);
  assert.equal(result.sessions.reduce((n,row)=>n+row.durationSeconds,0),120*version);
  assert.equal(result.workspaceMeta.filter(r=>r.workspaceId.startsWith('review:')).length,2);
  await context.close();
}
(async()=>{
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try {
    await Promise.all([1,2].map(version=>fixture(browser,version)));
    console.log('PASS isolated Edge contexts v1/v2 upgrades, ambiguity, ID collisions, totals and reload');
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
