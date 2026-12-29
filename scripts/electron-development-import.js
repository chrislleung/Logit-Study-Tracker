const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {_electron}=require('playwright');

const base=fs.mkdtempSync(path.join(os.tmpdir(),'logit-history-'));
const root=path.resolve(__dirname,'..');
const source=path.join(base,'study-tracker');
const target=path.join(base,'destination');
const env={...process.env,LOGIT_FIXTURES:base,LOGIT_ELECTRON_TEST_BUILD:'1'};
delete env.ELECTRON_RUN_AS_NODE;
delete env.LOGIT_ELECTRON_TEST_URL;
delete env.SUPABASE_SERVICE_ROLE_KEY;
const apps=new Set();
async function launch(profile) {
  const packaged=profile===target && process.argv.includes('--packaged');
  if (packaged) assert.match(env.LOGIT_GUEST_OUTPUT,/^dist\/guest-package-[a-f0-9]+$/);
  const app=await _electron.launch({
    executablePath:packaged?path.join(root,env.LOGIT_GUEST_OUTPUT,'win-unpacked','logit.exe'):require('electron'),
    env:packaged?{...env,LOGIT_ELECTRON_TEST_BUILD:'',LOGIT_FIXTURES:''}:env,
    args:['--user-data-dir='+profile,'--disable-gpu',...(packaged?[]:['--no-sandbox',root,'--logit-test-build'])]});
  apps.add(app);
  if (packaged) {
    const isolated=await app.evaluate(({app},dir)=>{
      app.setPath('appData',dir);
      return app.isPackaged && app.getPath('appData')===dir;
    },base);
    assert.equal(isolated,true);
  }
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile);
  const page=await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.waitForLoadState('domcontentloaded');
  return {app,page};
}
function fingerprint(dir) {
  const hash=createHash('sha256');
  for (const file of fs.readdirSync(dir,{recursive:true}).sort()) {
    const name=path.join(dir,file);
    if (fs.statSync(name).isFile()) hash.update(file).update(fs.readFileSync(name));
  }
  return hash.digest('hex');
}
async function seed({app,page},version,overlap=false) {
  await app.evaluate(({session})=>{session.defaultSession.protocol.handle('http',()=>new Response('<html></html>',{headers:{'Content-Type':'text/html'}}));});
  await page.goto('http://localhost:3000/');
  await seedGuest(page,version,overlap);
}
async function seedGuest(page,version,overlap=false) {
  await page.evaluate(async ({v,overlap})=>{
    localStorage.setItem('studyTrackerDailyGoal','7');
    localStorage.setItem('studyTrackerLeftGif','data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==');
    localStorage.setItem('access_token','do-not-import');
    const req=indexedDB.open(v===1?'StudyTrackerDB':'StudyTrackerDB-logit-profile-v1-dev-guest',10*v);
    const rows={
      semesters:[{id:1,name:'Historical',archived:false}],
      subjects:[{id:1,semesterId:1,name:'Mechanics'}],
      sessions:[{id:1,semesterId:1,subject:'Mechanics',durationSeconds:7200,startTime:'2026-01-01T10:00:00Z',endTime:'2026-01-01T12:00:00Z'}],
      assessments:[{id:1,subjectId:1,name:'Test',notes:'import sentinel',nested:{refresh_token:'do-not-import'}}],
      gradeEntries:[{id:1,subjectId:1,category:'Test',score:5},{id:2,subjectId:99},{id:3,subjectId:1,deletedAt:'2025-01-01'}]
    };
    if (overlap) {
      rows.semesters.push({id:2,name:'Second term',archived:false});
      rows.subjects.push({id:2,semesterId:2,name:'Mechanics II'});
      rows.sessions.push({id:2,semesterId:2,subjectId:2,subject:'Mechanics II',durationSeconds:7200,
        startTime:'2026-01-01T10:00:01Z',endTime:'2026-01-01T12:00:01Z'});
    }
    req.onupgradeneeded=()=>{
      for (const [name,list] of Object.entries(rows)) {
        const table=req.result.createObjectStore(name,{keyPath:'id',autoIncrement:true});
        for (const row of list) {
          if (v>=2 && name==='sessions' && row.id===1) row.subjectId=1;
          if (v>=4) row.stableId=name+':'+row.id;
          table.add(row);
        }
      }
    };
    await new Promise((resolve,reject)=>{req.onsuccess=resolve;req.onerror=reject;});
    window.fixture=req.result;
  },{v:version,overlap});
}
async function openPanel(page,label='Guest') {
  await page.getByRole('button',{name:label}).first().click();
  await page.getByRole('button',{name:/Logit 2/}).click({clickCount:5});
}
async function preview(page,n) {
  await page.getByText('Preview study-tracker').click();
  await page.getByText('7200 study seconds',{exact:false}).waitFor();
  await page.getByText('Expected · '+n+' new · '+(5-n)+' duplicates · 2 for review').waitFor();
}
async function commit(page,n,settings=false) {
  if (settings) await page.getByLabel(/Apply .* preferences/).check();
  await page.getByLabel(/Replace the previous/).check();
  await page.getByText('Back up and import').click();
  await page.getByText('Verified '+n+' imported',{exact:false}).waitFor();
  await Promise.all([page.waitForEvent('domcontentloaded'),page.getByText('Restart Logit').click()]);
}
async function guestRows(page) {
  return page.evaluate(async()=>{
    const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const db=await request(indexedDB.open('StudyTrackerDB-logit-profile-v1-guest-guest'));
    const tables=['semesters','sessions','subjects','assessments','gradeEntries','workspaceMeta'];
    const tx=db.transaction(tables);
    const data=Object.fromEntries(await Promise.all(tables.map(async k=>[k,await request(tx.objectStore(k).getAll())])));
    db.close();
    return data;
  });
}
async function accountTest() {
  const url=process.env.REACT_APP_SUPABASE_URL;
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url!=='http://127.0.0.1:54321' || !key) throw Error('Local Supabase required');
  const profile=path.join(base,'account');
  const {page}=await launch(profile);
  const email='logit-import-'+Date.now()+'@example.test';
  page.on('pageerror',error=>console.error(error.message));
  try {
    await page.getByRole('button',{name:'Guest'}).first().click();
    await page.getByRole('button',{name:'Create account'}).click();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('LocalImport!1278');
    await page.getByRole('button',{name:'Create account'}).last().click();
    await openPanel(page,new RegExp(email));
    await preview(page,5);
    await commit(page,5,true);
    await openPanel(page,new RegExp(email));
    const uid=await page.evaluate(async()=>(await window.logitDesktop.loadAuthSession()).user.id);
    const headers={apikey:key,Authorization:'Bearer '+key};
    let records=[];
    for (let i=0;i<40;i++) {
      const response=await fetch(url+'/rest/v1/logit_records?user_id=eq.'+encodeURIComponent(uid),{headers});
      assert.equal(response.status,200);
      records=(await response.json()).filter(r=>r.record_id.startsWith('dev-'));
      if (records.length===5) break;
      await page.waitForTimeout(500);
    }
    assert.equal(records.length,5);
    assert.equal(records.find(r=>r.entity==='sessions').payload.durationSeconds,7200);
    assert.equal(records.find(r=>r.entity==='sessions').payload.subjectStableId,records.find(r=>r.entity==='subjects').record_id);
    const snapshot=await page.evaluate(async()=>window.__logitRecovery.read(['workspaceMeta','sessions','assessments']));
    assert.equal(snapshot.assessments[0].notes,'import sentinel');
    assert.equal(snapshot.workspaceMeta.filter(r=>r.workspaceId.startsWith('review:')).length,2);
    const vault=await page.evaluate(async()=>{
      const read=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
      const awaitedId=(await window.logitDesktop.loadAuthSession()).user.id;
      const name=(await indexedDB.databases()).find(d=>d.name.endsWith((awaitedId))).name;
      const db=await read(indexedDB.open(name));
      const data=await read(db.transaction('workspaceVault').objectStore('workspaceVault').getAll());
      db.close();
      return data;
    });
    assert.ok(vault.find(r=>r.id==='development-backup').ciphertext);
    assert.ok(vault.find(r=>r.id==='asset:preferences').ciphertext);
    assert.doesNotMatch(JSON.stringify(vault),/import sentinel|R0lGOD/);
    page.once('dialog',d=>d.accept());
    await page.getByText('Merge development backup').click();
    await page.getByText('Backup restored.').waitFor();
    console.log('Account UI, encrypted backup and preferences, backup merge and 5 backend records passed');
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(0,1100));
    throw error;
  }
}
async function main() {
  const version=Number(process.env.LOGIT_HISTORY_VERSION || 1);
  assert.ok([1,2,3,4,5].includes(version));
  if (process.argv.includes('--fallback')) {
    const server=require('./export-development')(32197);
    await new Promise((resolve,reject)=>server.once('error',reject).listen(32197,'127.0.0.1',resolve));
    const edge=await require('playwright').chromium.launch({channel:'msedge',headless:true});
    try {
      const browser=await edge.newPage({serviceWorkers:'block'});
      await browser.goto('http://127.0.0.1:32197/logit-export');
      await seedGuest(browser,version);
      await browser.locator('input').fill('sample-1');
      const {page}=await launch(target);
      for (const count of [5,0]) {
        await browser.locator('button').click();
        const [download]=await Promise.all([browser.waitForEvent('download'),browser.locator('a').click()]);
        const file=path.join(base,'export.json');
        await download.saveAs(file);
        assert.ok(!fs.readFileSync(file,'utf8').includes('do-not-import'));
        await openPanel(page);
        await page.getByLabel('Logit JSON export').setInputFiles(file);
        await page.getByText('Expected · '+count+' new · '+(5-count)+' duplicates · 2 for review').waitFor();
        await commit(page,count,true);
        await page.waitForFunction(()=>localStorage.studyTrackerDailyGoal==='7' && localStorage.studyTrackerLeftGif);
        assert.equal((await guestRows(page)).sessions.length,1);
      }
      assert.equal(await browser.evaluate(()=>window.fixture.version),version*10);
      console.log('PASS isolated Edge export, Electron import, GIF, settings, credential filtering and repeat');
    } finally { await edge.close();server.close(); }
    return;
  }
  const historical=await launch(source);
  await seed(historical,version);
  if (process.argv.includes('--shared')) {
    await historical.app.close();
    apps.delete(historical.app);
    const store=path.join(source,'IndexedDB','http_localhost_3000.indexeddb.leveldb');
    const hash=fingerprint(store);
    const shared=await launch(source);
    const result=await shared.page.evaluate(async()=>{
      await window.logitDesktop.developmentProfiles();
      return window.logitDesktop.developmentSnapshot('study-tracker');
    });
    assert.equal(result[0].settings.studyTrackerDailyGoal,'7');
    assert.equal(result[0].settings.access_token,undefined);
    await openPanel(shared.page);
    await preview(shared.page,5);
    await commit(shared.page,5,true);
    await shared.page.waitForFunction(()=>localStorage.studyTrackerDailyGoal==='7');
    assert.equal((await guestRows(shared.page)).sessions[0].durationSeconds,7200);
    assert.equal(fingerprint(store),hash);
    console.log('PASS shared userData, preference allowlist, imported duration and unchanged development IndexedDB');
    return;
  }
  const {page}=await launch(target);
  page.on('pageerror',error=>console.error(error.message));
  const discover=()=>page.evaluate(()=>window.logitDesktop.developmentProfiles());
  const read=()=>page.evaluate(()=>window.logitDesktop.developmentSnapshot('study-tracker'));
  assert.deepEqual(await discover(),['study-tracker']);
  await assert.rejects(read(),/Close development/);
  await historical.app.close();
  apps.delete(historical.app);
  const before=fingerprint(source);
  const [data]=await read();
  assert.equal(data.version,version);
  assert.equal(data.entities.sessions[0].durationSeconds,7200);
  assert.equal(data.settings.studyTrackerDailyGoal,'7');
  assert.equal(data.settings.access_token,undefined);
  assert.equal(fingerprint(source),before);
  console.log('Closed snapshot, live refusal, preferences and source hash passed');
  if (process.argv.includes('--account')) {
    await accountTest();
    for (const app of apps) await app.close();
    apps.clear();
    require('./inspect-synthetic-profile')(path.join(base,'account'),['import sentinel','R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','do-not-import']);
    assert.equal(fingerprint(source),before);
    return;
  }
  try {
    await openPanel(page);
    const initial=await guestRows(page);
    await preview(page,5);
    await page.getByText('Cancel',{exact:true}).click();
    assert.deepEqual(await guestRows(page),initial);
    await preview(page,5);
    // Abort after inserts have begun. Dexie must discard the backup and all writes.
    await page.evaluate(()=>{
      const original=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(...args) {
        if (this.name==='sessions') {
          IDBObjectStore.prototype.add=original;
          throw Error('Simulated interruption');
        }
        return original.apply(this,args);
      };
    });
    await page.getByLabel(/Replace the previous/).check();
    await page.getByText('Back up and import').click();
    await page.getByText(/Simulated interruption/).waitFor();
    assert.deepEqual(await guestRows(page),initial);
    await commit(page,5,true);
    await openPanel(page);
    const rows=await guestRows(page);
    assert.equal(rows.sessions.length,1);
    assert.equal(rows.sessions[0].subjectId,rows.subjects.find(r=>r.name==='Mechanics').id);
    assert.equal(rows.sessions[0].semesterId,rows.semesters.find(r=>r.name==='Historical').id);
    assert.equal(rows.gradeEntries[0].subjectId,rows.sessions[0].subjectId);
    assert.equal(rows.assessments[0].subjectId,rows.sessions[0].subjectId);
    assert.equal(await page.evaluate(()=>localStorage.studyTrackerLeftGif),data.settings.studyTrackerLeftGif);
    page.once('dialog',d=>d.accept());
    await page.getByText('Restore guest backup').click();
    await page.getByText('Backup restored.').waitFor();
    await Promise.all([page.waitForEvent('domcontentloaded'),page.getByText('Restart Logit').click()]);
    await openPanel(page);
    assert.deepEqual(await guestRows(page),initial);
    await preview(page,5);await commit(page,5);
    await openPanel(page);
    await preview(page,0);await commit(page,0);
    await page.getByText('Guest',{exact:true}).first().waitFor();
    assert.equal((await guestRows(page)).sessions.length,1);
    await openPanel(page);
    await page.getByText('Import review (2)').click();
    const subject=(await guestRows(page)).subjects.find(s=>s.name==='Mechanics');
    await page.getByLabel('Link subjects').selectOption(String(subject.id));
    await page.getByText('Import as separate record').click();
    await page.getByText('Import review (1)').waitFor();
    await page.getByText('Keep in archive only').click();
    await page.getByText('Import review (0)').waitFor();
    const reviewed=await guestRows(page);
    assert.equal(reviewed.gradeEntries.length,2);
    assert.ok(reviewed.gradeEntries.every(r=>r.subjectId===subject.id));
    assert.equal(fingerprint(source),before);
    console.log('Review relinking and historical deletion archive passed');
    if (process.argv.includes('--overlap')) {
      const folder=path.join(base,'logit');
      const partial=await launch(folder);
      await seed(partial,2,true);
      await partial.app.close();
      apps.delete(partial.app);
      const secondHash=fingerprint(folder);
      await page.reload();
      await openPanel(page);
      await page.getByText('Preview logit',{exact:true}).click();
      await page.getByText('Expected · 3 new · 0 duplicates · 7 for review').waitFor();
      await page.getByText(/Possible legacy duplicate/).waitFor();
      await commit(page,3);
      await openPanel(page);
      const combined=await guestRows(page);
      assert.equal(combined.sessions.length,2);
      assert.equal(combined.sessions.reduce((n,r)=>n+r.durationSeconds,0),14400);
      assert.equal(combined.sessions.find(s=>s.subject==='Mechanics II').subjectId,combined.subjects.find(s=>s.name==='Mechanics II').id);
      await page.getByText('Preview logit',{exact:true}).click();
      await page.getByText('Expected · 0 new · 3 duplicates · 7 for review').waitFor();
      await commit(page,0);
      assert.equal(fingerprint(folder),secondHash);
      assert.equal(fingerprint(source),before);
      console.log('PASS partial overlap, migrated numeric IDs, similar timestamps, preserved review rows and repeat');
    }
    console.log('UI cancellation, preview, relationships, GIF, rollback and repeat import passed');
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(0,1100));
    throw error;
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{
  for (const app of apps) await app.close();
  fs.rmSync(base,{recursive:true,force:true,maxRetries:5});
});
