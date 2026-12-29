const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright');

const root = path.resolve(__dirname, '..');
const electronPath = require('electron');
const supabaseUrl = process.env.REACT_APP_SUPABASE_URL;
const anonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !anonKey || !serviceRoleKey) throw new Error('Set REACT_APP_SUPABASE_URL, REACT_APP_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY for local acceptance');

const env = { ...process.env, LOGIT_ELECTRON_TEST_BUILD: '1', BROWSER: 'none' };
if (supabaseUrl !== 'http://127.0.0.1:54321') throw new Error('Local Supabase only');
delete env.SUPABASE_SERVICE_ROLE_KEY;
delete env.ELECTRON_RUN_AS_NODE;

const stores = ['semesters', 'subjects', 'sessions', 'assessments', 'gradeEntries', 'syncOutbox', 'syncCheckpoints', 'syncConflicts', 'workspaceMeta'];
const guestDbName = 'StudyTrackerDB-logit-profile-v1-guest-guest';

async function startRendererServer() {
  const buildRoot = path.join(root, process.env.LOGIT_BACKUP_TEST==='1' ? 'dist/backup-renderer' : 'build');
  const server = http.createServer((request, response) => {
    const requested = decodeURIComponent((request.url || '/').split('?')[0]);
    const relative = requested === '/' ? 'index.html' : requested.replace(/^\/+/, '');
    const candidate = path.resolve(buildRoot, relative);
    const filePath = candidate.startsWith(buildRoot+path.sep) && fs.existsSync(candidate) ? candidate : path.join(buildRoot, 'index.html');
    const extension = path.extname(filePath);
    const contentType = extension === '.js' ? 'text/javascript' : extension === '.css' ? 'text/css' : extension === '.svg' ? 'image/svg+xml' : 'text/html';
    response.writeHead(200, { 'Content-Type': contentType });
    fs.createReadStream(filePath).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

function openIndexedDb(page, databaseName, callback, parameters = {}) {
  return page.evaluate(async ({ databaseName, stores, callbackSource, parameters }) => {
    const callback = new Function(`return (${callbackSource})`)();
    return callback(databaseName, stores, parameters);
  }, { databaseName, stores, callbackSource: callback.toString(), parameters });
}

async function seedGuest(page, label, hours) {
  await page.waitForFunction(async name => (await indexedDB.databases()).some(db => db.name === name && db.version >= 50),guestDbName);
  await openIndexedDb(page, guestDbName, async (databaseName, storeNames, { label, hours }) => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = database.transaction(storeNames, 'readwrite');
    for (const storeName of storeNames) tx.objectStore(storeName).clear();
    const semester = { id: 1, stableId: `semester-${label}`, name: `${label} semester`, archived: false, updatedAt: new Date().toISOString(), deletedAt: null };
    const subject = { id: 1, stableId: `subject-${label}`, semesterId: 1, name: `${label} subject`, assignmentTypes: ['Review'], updatedAt: new Date().toISOString(), deletedAt: null };
    tx.objectStore('semesters').put(semester);
    tx.objectStore('subjects').put(subject);
    const durations = hours === 100 ? [40, 30, 30] : [10, 10];
    durations.forEach((value, index) => tx.objectStore('sessions').put({
      id: index + 1,
      stableId: `session-${label}-${index + 1}`,
      semesterId: 1,
      subjectId: 1,
      subject: subject.name,
      durationSeconds: value * 3600,
      startTime: `2026-01-${String(index + 1).padStart(2, '0')}T10:00:00.000Z`,
      endTime: `2026-01-${String(index + 1).padStart(2, '0')}T${String(10 + value).padStart(2, '0')}:00:00.000Z`,
      tag: label,
      updatedAt: new Date().toISOString(),
      deletedAt: null
    }));
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); });
    database.close();
  }, { label, hours });
}

async function launch(profileRoot) {
  const app = await electron.launch({
    executablePath: electronPath,
    args: [`--user-data-dir=${profileRoot}`, '--disable-gpu', '--in-process-gpu', '--no-sandbox', root, '--logit-test-build'],
    env,
    timeout: 15000
  });
  if (!await app.evaluate(({ app }, expected) => app.getPath('userData') === expected, profileRoot)) throw new Error('Unexpected profile path');
  const window = await app.firstWindow({ timeout: 15000 });
  window.setDefaultTimeout(20000);
  await window.waitForLoadState('domcontentloaded');
  return { app, window };
}

async function signUp(window, email, password) {
  await window.getByText('Calendar', { exact: true }).click();
  await window.locator('button').filter({ hasText: 'Guest' }).first().waitFor({ timeout: 15000 });
  await window.locator('button').filter({ hasText: 'Guest' }).first().click();
  await window.getByRole('button', { name: 'Create account' }).click();
  await window.getByLabel('Email').fill(email);
  await window.getByLabel('Password').fill(password);
  await window.getByRole('button', { name: 'Create account' }).last().click();
  await window.getByRole('button', { name: new RegExp(email) }).waitFor({ timeout: 15000 });
  await window.getByText('Calendar', { exact: true }).click();
}

async function signIn(window, email, password) {
  await window.getByText('Calendar', { exact: true }).click();
  await window.locator('button').filter({ hasText: 'Guest' }).first().waitFor({ timeout: 15000 });
  await window.locator('button').filter({ hasText: 'Guest' }).first().click();
  await window.getByLabel('Email').fill(email);
  await window.getByLabel('Password').fill(password);
  await window.locator('form').getByRole('button', { name: 'Sign in' }).click();
  await window.waitForTimeout(1000);
  await window.getByText('Calendar', { exact: true }).click();
  await window.getByRole('button', { name: new RegExp(email) }).waitFor({ timeout: 15000 });
}

async function addStudyLog(window, hours, day = 1) {
  await window.getByText('Tracker', { exact: true }).click();
  await window.getByRole('button', { name: '+ Add Log' }).click();
  const modal = window.locator('.modal-overlay:has(input[type="datetime-local"]) .modal-content');
  await modal.waitFor();
  const start = new Date(Date.UTC(2026, 5, day, 10, 0, 0));
  const end = new Date(start.getTime() + hours * 3600000);
  const fields = modal.locator('input[type="datetime-local"]');
  await fields.nth(0).fill(start.toISOString().slice(0, 16));
  await fields.nth(1).fill(end.toISOString().slice(0, 16));
  await modal.getByRole('button', { name: 'Save' }).click();
  try { await modal.waitFor({ state: 'hidden', timeout: 10000 }); }
  catch (error) { throw new Error(`Study log save modal remained open: ${await window.locator('body').innerText()} | ${error.message}`); }
}

async function editLogByDate(window, month, day, hours, year = 2026, semester, tag) {
  await window.reload();
  await window.waitForLoadState('domcontentloaded');
  await window.getByText('Calendar', { exact: true }).waitFor({ timeout: 15000 });
  if (semester) await window.locator('.tab').filter({hasText:semester}).locator('span').first().click();
  await window.getByText('Tracker', { exact: true }).click();
  await window.getByRole('button', { name: /Session History/ }).click();
  await window.locator('#session-history-content').waitFor({ timeout: 15000 });
  const dateText = `${month}/${day}/${year}`;
  const row = window.locator('#session-history-content tbody tr').filter({ hasText: dateText }).first();
  await row.waitFor({ timeout: 10000 });
  if (await row.count() === 0) throw new Error(`No editable session for ${dateText}: ${await window.locator('#session-history-content').innerText().catch(() => '<history unavailable>')}`);
  if (await row.locator('button').count() === 0) throw new Error(`Session row has no action buttons for ${dateText}: ${await row.innerText()}`);
  await row.locator('button').first().click();
  const modal = window.locator('.modal-overlay:has(input[type="datetime-local"]) .modal-content');
  const fields = modal.locator('input[type="datetime-local"]');
  if (tag) await modal.locator('select').nth(1).selectOption(tag);
  const start = new Date(Date.UTC(year, month - 1, day, 10, 0, 0));
  const end = new Date(start.getTime() + hours * 3600000);
  await fields.nth(0).fill(start.toISOString().slice(0, 16));
  await fields.nth(1).fill(end.toISOString().slice(0, 16));
  await modal.getByRole('button', { name: 'Save' }).click();
  try { await modal.waitFor({ state: 'hidden', timeout: 10000 }); }
  catch (error) { throw new Error(`Study log edit modal remained open: ${await window.locator('body').innerText()} | ${error.message}`); }
}

async function deleteLogByDate(window, month, day, year = 2026) {
  await window.reload();
  await window.waitForLoadState('domcontentloaded');
  await window.getByText('Calendar', { exact: true }).waitFor({ timeout: 15000 });
  await window.getByText('Tracker', { exact: true }).click();
  await window.getByRole('button', { name: /Session History/ }).click();
  await window.locator('#session-history-content').waitFor({ timeout: 15000 });
  const row = window.locator('#session-history-content tbody tr').filter({ hasText: `${month}/${day}/${year}` }).first();
  await row.waitFor({ timeout: 10000 });
  if (await row.count() === 0) throw new Error(`No deletable session for ${month}/${day}/${year}: ${await window.locator('#session-history-content').innerText().catch(() => '<history unavailable>')}`);
  if (await row.locator('button').count() < 2) throw new Error(`Session row has no delete button for ${month}/${day}/${year}: ${await row.innerText()}`);
  await row.locator('button').nth(1).click();
  await window.getByRole('button', { name: 'OK' }).click();
}

async function setSupabaseOffline(application, offline) {
  const context = application.context();
  if (offline) await context.route(`${supabaseUrl}/**`, route => route.abort('internetdisconnected'));
  else await context.unroute(`${supabaseUrl}/**`);
}

async function readWorkspace(window) {
  return window.evaluate(async ({ guestDbName }) => {
    const accountId = localStorage.getItem('logit-profile-v1-guest-guest:activeAccountId');
    if (!accountId) return { accountId: null };
    const name = `StudyTrackerDB-logit-profile-v1-guest-${accountId}`;
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const names = ['semesters', 'subjects', 'assessments','workspaceMeta','sessions', 'syncOutbox', 'syncCheckpoints', 'syncConflicts'];
    const raw = await new Promise((resolve, reject) => {
      const tx = database.transaction(names, 'readonly');
      const values = {};
      let remaining = names.length;
      for (const storeName of names) {
        const request = tx.objectStore(storeName).getAll();
        request.onsuccess = () => { values[storeName] = request.result; if (--remaining === 0) resolve(values); };
        request.onerror = () => reject(request.error);
      }
    });
    database.close();
    for (const rows of Object.values(raw)) for (const row of rows) {
      if (!row.ref || ['subject','durationSeconds','tag','payload','localPayload','remotePayload','basePayload','source','timer'].some(key=>key in row))
        throw new Error('Sensitive field in raw store');
    }
    const result = await window.__logitRecovery?.read(names);
    if (!result) return {accountId:null};
    const activeSessions = result.sessions.filter(row => !row.deletedAt);
    return {
      accountId,
      ...result,
      activeSessions,
      totalSeconds: activeSessions.reduce((sum, row) => sum + Number(row.durationSeconds || 0), 0),
      pending: result.syncOutbox.filter(row => ['pending', 'retry'].includes(row.status)).length,
      checkpoint: result.syncCheckpoints[0] || null
    };
  }, { guestDbName });
}

async function waitForConvergence(a, b, expectedSeconds, check = () => true) {
  const deadline = Date.now() + 45000;
  let latest;
  while (Date.now() < deadline) {
    latest = await Promise.all([readWorkspace(a.window), readWorkspace(b.window)]);
    if (latest.every(value => value.totalSeconds === expectedSeconds && value.pending === 0 && value.checkpoint?.cursor && check(value))) return latest;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error('Convergence timeout '+JSON.stringify(latest.map(v => ({hours:v.totalSeconds/3600,pending:v.pending,conflicts:v.syncConflicts.filter(c => c.status==='open').map(c => c.fields.map(f => f.field))}))));
}

async function waitForLocal(window, expectedSeconds, expectedPending) {
  const deadline = Date.now() + 15000;
  let latest;
  while (Date.now() < deadline) {
    latest = await readWorkspace(window);
    if (latest.totalSeconds === expectedSeconds && (expectedPending === undefined || latest.pending === expectedPending)) return latest;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for local state: ${JSON.stringify(latest)}`);
}

async function queryBackend(userId) {
  const headers = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` };
  const response = await fetch(`${supabaseUrl}/rest/v1/logit_records?user_id=eq.${encodeURIComponent(userId)}&select=entity,record_id,payload,deleted_at`, { headers });
  if (!response.ok) throw new Error(`Backend query failed (${response.status})`);
  return response.json();
}

async function verifyOfflineAndDevices(a,b,email,password,hours) {
    await b.window.reload();
    await b.window.getByRole('button',{name:new RegExp(email)}).click();
    await b.window.getByRole('button',{name:'Account settings',exact:true}).click();
    await b.window.getByText('This session',{exact:true}).waitFor().catch(async error => {
      throw new Error(error.message + ' ' + await b.window.locator('section[aria-label="Account settings"]').innerText());
    });
    await b.window.getByLabel('Offline unlock credential').fill('synthetic-offline-test');
    await b.window.getByLabel('Allow offline unlock on this device').click();
    await b.window.getByText('Offline unlock enabled for this device.').waitFor();
    if (!await b.window.getByLabel('Allow offline unlock on this device').isChecked()) throw new Error('PIN not enabled');
    await b.window.getByRole('button',{name:'Back',exact:true}).click();
    await setSupabaseOffline(b.app,true);
    await Promise.all([b.window.waitForEvent('domcontentloaded'), b.window.getByRole('button',{name:'Sign out on this device'}).click()]);
    await b.window.getByRole('button',{name:'Guest',exact:true}).click();
    await Promise.all([b.window.waitForEvent('domcontentloaded'), b.window.getByRole('button',{name:'Unlock workspace offline'}).click()]);
    await b.window.getByLabel('Offline unlock credential').fill('synthetic-offline-test');
    await b.window.getByRole('button',{name:'Unlock',exact:true}).click();
    await waitForLocal(b.window,hours*3600,0);
    if (await b.window.evaluate(async () => Boolean(await window.logitDesktop.loadAuthSession()))) throw new Error('Offline unlock created a session');
    await addStudyLog(b.window,1,5);
    await waitForLocal(b.window,(hours+1)*3600,1);
    await b.window.getByRole('button',{name:'Offline',exact:true}).click();
    await b.window.getByRole('button',{name:'Lock offline workspace'}).click();
    await b.window.getByRole('button',{name:'Guest',exact:true}).waitFor();
    await setSupabaseOffline(b.app,false);
    await signIn(b.window,email,password);
    const final = await waitForConvergence(a,b,(hours+1)*3600);
    console.log('Offline sign-out, PIN access, isolated edit, relock and reauthentication converged');
    await a.window.reload();
    await a.window.getByRole('button',{name:new RegExp(email)}).click();
    await a.window.getByRole('button',{name:'Account settings',exact:true}).click();
    const revoke = a.window.getByRole('button',{name:'Revoke sync access'});
    await revoke.first().waitFor();
    const otherSessions = await revoke.count();
    for (let i=0; i<otherSessions; i++) {
      await revoke.first().click();
      await a.window.getByRole('button',{name:'Confirm revocation'}).click();
      await a.window.getByText('Revoked',{exact:true}).nth(i).waitFor();
    }
    await b.window.getByTitle('Synchronization status').filter({hasText:'Access revoked'}).waitFor();
    console.log('Device list and remote session revocation verified');
    return final;
}

async function recoveryEdges(a,b,email) {
  const assert = require('node:assert/strict');
  const act = (instance,method,...args) => instance.window.evaluate(([name,args]) => window.__logitRecovery[name](...args),[method,args]);
  const wait = async (instance,check,description) => {
    const deadline = Date.now()+40000;
    while (Date.now()<deadline) {
      const state=await readWorkspace(instance.window);
      if (!state.pending && check(state)) return state;
      await instance.window.waitForTimeout(400);
    }
    throw new Error('Recovery timeout '+description);
  };
  const course = s => s.subjects.find(c => c.stableId === 'subject-device-a');
  const task = s => s.assessments.find(r => r.stableId === 'synthetic-exam');
  const conflict = s => s.syncConflicts.find(c=>c.recordId==='synthetic-exam' && c.status==='open');
  const aCourse = course(await readWorkspace(a.window)).id;
  const aTask = await act(a,'add','assessments',{name:'Exam',type:'Review',date:'2026-10-10',subjectId:aCourse,stableId:'synthetic-exam'});
  const state = await wait(b,s=>task(s),'create assignment');
  const bTask=task(state).id;
  await setSupabaseOffline(b.app,true);
  await act(b,'edit','assessments',bTask,{name:'Local revision'});
  await act(a,'remove','subjects',aCourse);
  await wait(a,s=>course(s).deletedAt,'parent deletion');
  await setSupabaseOffline(b.app,false);
  await wait(b,s=>course(s).deletedAt && task(s).name==='Local revision','child modification');
  await wait(a,s=>task(s).name==='Local revision','child replay');
  await act(a,'remove','assessments',aTask);
  await wait(b,s=>task(s).deletedAt,'child deletion');
  await assert.rejects(act(b,'restore','assessments',bTask),/parent/);
  await b.window.getByRole('button',{name:new RegExp(email)}).click();
  await b.window.getByRole('button',{name:/Sync Center/}).click();
  const restore = text => b.window.getByText(text).locator('..').getByRole('button',{name:'Restore'}).click();
  await restore(/subjects .*device-a subject/);
  await wait(a,s=>!course(s).deletedAt,'course recovery');
  await restore(/assessments .*Local revision/);
  await wait(a,s=>!task(s).deletedAt && task(s).subjectId===course(s).id,'assignment recovery');
  await assert.rejects(act(b,'restore','assessments',bTask),/unavailable/);
  console.log('PASS parent deletion, child edit, parent-first UI restore, repeated restore');
  await setSupabaseOffline(b.app,true);
  await act(b,'edit','assessments',bTask,{name:'Disconnected'});
  await act(a,'remove','assessments',aTask);
  await wait(a,s=>task(s).deletedAt,'edit against deletion');
  await setSupabaseOffline(b.app,false);
  const old=conflict(await wait(b,s=>conflict(s),'edit/delete conflict'));
  assert.ok(old.remotePayload.deletedAt);
  await act(a,'restore','assessments',aTask);
  await act(a,'edit','assessments',aTask,{name:'Intervening change'});
  const latest=conflict(await wait(b,s=>conflict(s)?.remotePayload.name==='Intervening change','third change'));
  await assert.rejects(act(b,'resolve',old.id,{revision:old.revision,choices:{deletedAt:{choice:'local'}}}),/Review/);
  assert.equal(latest.localPayload.name,'Disconnected');
  await b.window.getByLabel('Resolve name').selectOption('remote');
  await b.window.getByRole('button',{name:'Apply resolution'}).click();
  const resolved = await wait(b,s=>!conflict(s) && task(s).name==='Intervening change','new decision');
  await wait(a,s=>task(s)._sync.version===task(resolved)._sync.version,'resolution acknowledged on A');
  await act(a,'remove','assessments',aTask);
  await wait(b,s=>task(s).deletedAt,'intentional deletion');
  await b.window.getByRole('button',{name:'Back',exact:true}).click();
  await b.window.getByRole('button',{name:'Account settings',exact:true}).click();
  const data = {format:'logit-workspace',version:1,entities:{assessments:[
    {name:'Old backup',stableId:'synthetic-exam',subjectId:1},
    {name:'Unresolved',stableId:'orphan-exam',subjectId:999}
  ]}};
  for (let i=0;i<2;i++) {
    await b.window.getByLabel('Import JSON').setInputFiles({name:'old.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    await b.window.getByText(/Retained 1 for review/).waitFor();
  }
  const after=await wait(b,s=>s.workspaceMeta.some(r=>r.source?.stableId==='orphan-exam'),'unresolved relationship');
  assert.equal(after.workspaceMeta.filter(r=>r.source?.stableId==='orphan-exam').length,1);
  assert.ok(task(after).deletedAt);
  assert.equal(after.assessments.length,1);
  if (process.argv.includes('--backups')) {
    await verifyBackup(b);
    const restored=await readWorkspace(b.window);
    assert.ok(task(restored).deletedAt);
    assert.equal(restored.sessions.length,after.sessions.length);
    assert.equal(restored.totalSeconds,after.totalSeconds);
    console.log('PASS encrypted manual, pre-import and guest backup merge preserves deletions and totals');
  }
  console.log('PASS edit/delete, intervening edit, stale decision, historical tombstone and orphan retention');
}

async function verifyBackup(b) {
    const assert=require('node:assert/strict');
    const click=name=>b.window.getByRole('button',{name,exact:true}).click();
    const file={name:'private-sentinel.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 synthetic test fixture')};
    await b.window.getByLabel('Save local PDF').setInputFiles(file);
    await b.window.getByText('Verified and saved on this device.').waitFor();
    await b.window.getByLabel('Save local PDF').setInputFiles(file);
    await b.window.getByText('This file is already saved.').waitFor();
    await click('Back');
    await click('Account settings');
    await b.window.getByText('private-sentinel.pdf (31').waitFor();
    const raw=await b.window.evaluate(async ()=>{
      const id=localStorage.getItem('logit-profile-v1-guest-guest:activeAccountId');
      const db=await new Promise((resolve,reject)=>{
        const req=indexedDB.open('StudyTrackerDB-logit-profile-v1-guest-'+id);
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      const rows=await new Promise((resolve,reject)=>{
        const req=db.transaction('workspaceVault').objectStore('workspaceVault').getAll();
        req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
      });
      db.close();
      return JSON.stringify(rows.filter(row=>row.id.startsWith('asset:document:')));
    });
    assert.notEqual(raw,'[]');
    assert.ok(!raw.includes(file.name) && !raw.includes(file.buffer.toString('base64')));
    console.log('PASS local PDF verification, encrypted persistence and duplicate prevention');
    await click('Save manual backup');
    await b.window.getByText('Backup saved and verified.').waitFor();
    if (process.argv.includes('--document-restore')) {
      // Corrupt only the synthetic document. The previous verified slot must
      // survive a failed replacement even when the vault cannot decrypt a file.
      const original=await b.window.evaluate(async()=>{
        const read=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
        const db=await read(indexedDB.open('StudyTrackerDB-logit-profile-v1-guest-'+localStorage.getItem('logit-profile-v1-guest-guest:activeAccountId')));
        const store=db.transaction('workspaceVault','readwrite').objectStore('workspaceVault');
        const rows=await read(store.getAll());
        const doc=rows.find(row=>row.id.startsWith('asset:document:'));
        await read(store.put({...doc,ciphertext:'AAAA'}));
        db.close();
        return rows.find(row=>row.id==='manual-backup').ciphertext;
      });
      await click('Save manual backup');
      await b.window.getByText('Backup failed. Previous copy retained.').waitFor();
      const retained=await b.window.evaluate(async()=>{
        const read=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
        const db=await read(indexedDB.open('StudyTrackerDB-logit-profile-v1-guest-'+localStorage.getItem('logit-profile-v1-guest-guest:activeAccountId')));
        const slot=await read(db.transaction('workspaceVault').objectStore('workspaceVault').get('manual-backup'));
        db.close();
        return slot.ciphertext;
      });
      assert.ok(original && original===retained);
      console.log('PASS unreadable document aborted replacement and previous ciphertext is unchanged');
    }
    b.window.once('dialog',dialog=>dialog.accept());
    await click('Remove local PDF');
    await b.window.getByText('Local copy removed.').waitFor();
    for(const slot of process.argv.includes('--document-restore')?['Manual backup']:['Manual backup','Before last import','Original guest records']) {
      await click('Preview '+slot);
      await click('Merge backup');
      await b.window.getByText(/Restored 0 records/).waitFor();
      if (slot==='Manual backup') {
        await b.window.getByText(/Recovered 1 media/).waitFor();
        await b.window.getByText('private-sentinel.pdf (31').waitFor();
        const bytes=await b.window.evaluate(async()=>{
          let blob;
          const create=URL.createObjectURL;
          const click=HTMLAnchorElement.prototype.click;
          try {
            URL.createObjectURL=value=>{blob=value;return 'blob:test';};
            HTMLAnchorElement.prototype.click=()=>{};
            Array.from(document.querySelectorAll('button')).find(el=>el.textContent==='Export plaintext PDF').click();
            for(let i=0;i<100 && !blob;i++) await new Promise(resolve=>setTimeout(resolve,50));
            return await blob.text();
          } finally { URL.createObjectURL=create;HTMLAnchorElement.prototype.click=click; }
        });
        assert.equal(bytes,file.buffer.toString());
        console.log('PASS removed PDF recovered byte-for-byte from manual backup');
      }
    }
}

async function main() {
  const profileA = fs.mkdtempSync(path.join(os.tmpdir(), 'logit-sync-a-'));
  const profileB = fs.mkdtempSync(path.join(os.tmpdir(), 'logit-sync-b-'));
  const email = `logit-e2e-${Date.now()}@example.test`;
  const password = 'LogitE2E!12345';
  let a;
  let b;
  let rendererServer;
  try {
    rendererServer = await startRendererServer();
    env.LOGIT_ELECTRON_TEST_URL = rendererServer.url;
    [a, b] = await Promise.all([launch(profileA), launch(profileB)]);
    await seedGuest(a.window, 'device-a', 100);
    await seedGuest(b.window, 'device-b', 20);
    await Promise.all([a.window.reload(), b.window.reload()]);
    await Promise.all([a.window.waitForLoadState('domcontentloaded'), b.window.waitForLoadState('domcontentloaded')]);
    console.log('Profiles isolated and seeded');
    await signUp(a.window, email, password);
    if (process.argv.includes('--lifecycle')) {
      const lost=process.argv.includes('--lost-response');
      const disrupt=async mode=>a.app.evaluate((_,mode)=>{
        const original=global.fetch;
        global.fetch=async(url,options)=>{
          if (!String(url).endsWith('/rpc/logit_request_account_deletion')) return original(url,options);
          global.fetch=original;
          if (mode==='keep') {
            const response=await original(url,options);
            if (!response.ok) throw Error('Fixture request failed');
            await response.text();
          }
          throw Error('Synthetic connection failure');
        };
      },mode);
      await require('./verify-account-deletion')(a.window,email,password,process.argv.includes('--crash') || lost?async(removed=true)=>{
        const journal=path.join(profileA,'logit-removal.bin');
        const assert=require('node:assert/strict');
        assert.ok(fs.existsSync(journal) && !fs.readFileSync(journal).includes(email));
        await a.app.close();
        a=await launch(profileA);
        if (!removed) {
          await a.window.getByRole('button',{name:new RegExp(email)}).waitFor();
          assert.equal(fs.existsSync(journal),false);
          assert.ok(fs.existsSync(path.join(profileA,'logit-auth-session.bin')));
          return a.window;
        }
        await a.window.getByRole('button',{name:'Guest',exact:true}).waitFor();
        assert.equal(fs.existsSync(journal),false);
        assert.equal(fs.existsSync(path.join(profileA,'logit-auth-session.bin')),false);
        assert.deepEqual(fs.readdirSync(path.join(profileA,'logit-workspace-keys')),[]);
        return a.window;
      }:null,lost?disrupt:null);
      return;
    }
    await signIn(b.window, email, password);
    if (process.argv.includes('--media')) {
      await require('./verify-media')(a,b,email,async()=>{
        await b.app.close();
        b=await launch(profileB);
        return b.window;
      });
      const markers=['synthetic-relay-user','synthetic-relay-password','exchange-check.pdf','%PDF-1.5 synthetic offline sentinel','private academic attachment','course-material.txt',
        Buffer.from('%PDF-1.5 synthetic offline sentine').toString('base64').slice(0,40),
        'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=='];
      await Promise.all([a.app.close(),b.app.close()]);
      a=b=null;
      for (const profile of [profileA,profileB]) require('./inspect-synthetic-profile')(profile,markers);
      return;
    }
    const workspaces = await waitForConvergence(a, b, 120 * 3600);
    console.log('Migration converged');
    if (process.argv.includes('--document-restore')) {
      await b.window.getByRole('button',{name:new RegExp(email)}).click();
      await b.window.getByRole('button',{name:'Account settings',exact:true}).click();
      await verifyBackup(b);
      await b.app.close();
      b=null;
      require('./inspect-synthetic-profile')(profileB,['private-sentinel.pdf','%PDF-1.4 synthetic test fixture']);
      return;
    }
    if (process.argv.includes('--diagnostics')) {
      const assert=require('node:assert/strict');
      const {execFileSync}=require('node:child_process');
      const page=a.window;
      const uid=await page.evaluate(()=>localStorage.getItem('logit-profile-v1-guest-guest:activeAccountId'));
      assert.match(uid,/^[0-9a-f-]{36}$/);
      const events=()=>execFileSync('docker',['exec','supabase_db_logit-cloud-sync','psql','-U','postgres','-d','postgres','-At','-v','ON_ERROR_STOP=1','-c',
        "select event from logit_private.diagnostics where owner='"+uid+"'"],{encoding:'utf8'}).trim();
      const open=async window=>{
        await window.getByRole('button',{name:new RegExp('Account: '+email)}).click();
        await window.getByRole('button',{name:'Account settings',exact:true}).click();
        const toggle=window.getByLabel('Share optional diagnostics on this device');
        await window.locator('label:has-text("Share optional diagnostics") input:enabled').waitFor();
        return toggle;
      };
      const toggle=await open(page);
      assert.equal(await toggle.isChecked(),false);
      assert.equal(events(),'');
      const sent=page.waitForResponse(r=>r.url().endsWith('/rpc/logit_diagnostic') && r.request().method()==='POST');
      const [response]=await Promise.all([sent,toggle.click()]);
      assert.equal(response.ok(),true);
      assert.deepEqual(response.request().postDataJSON(),{event_name:'app_open'});
      assert.equal(events(),'app_open');
      assert.equal(await (await open(b.window)).isChecked(),false);
      await toggle.click();
      await page.getByText('Diagnostics disabled.').waitFor();
      await page.getByText('Erase optional diagnostics').click();
      await page.getByText('Optional events erased for this account.').waitFor();
      await page.reload();
      assert.equal(await (await open(page)).isChecked(),false);
      await waitForConvergence(a,b,120*3600);
      assert.equal(events(),'');
      console.log('PASS diagnostic default, exact payload, second device isolation, opt-out, erase and reload');
      return;
    }
    if (process.argv.includes('--switch')) {
      const assert=require('node:assert/strict');
      const page=a.window;
      const click=name=>page.getByRole('button',{name,exact:true}).click();
      const account=address=>page.getByRole('button',{name:new RegExp('Account: '+address)});
      const change='Sign out and switch or add account';
      await account(email).click();
      await click('Account settings');
      await page.getByLabel('Remember my email on this device').check();
      await click('Back');
      await click(change);
      await page.getByText('Previously used accounts').waitFor();
      const second='second-'+email;
      await click('Create account');
      await page.getByLabel('Email',{exact:true}).fill(second);
      await page.getByLabel('Password',{exact:true}).fill(password);
      await page.getByRole('button',{name:'Create account'}).last().click();
      await account(second).click();
      const other=await readWorkspace(page);
      assert.notEqual(other.accountId,workspaces[0].accountId);
      assert.equal(other.sessions.length,0);
      assert.equal(other.syncOutbox.length,0);
      await click(change);
      await click(email);
      assert.equal(await page.getByLabel('Email',{exact:true}).inputValue(),email);
      await page.getByLabel('Password',{exact:true}).fill(password);
      await page.getByRole('button',{name:'Sign in',exact:true}).last().click();
      await account(email).waitFor();
      await waitForConvergence(a,b,432000);
      console.log('PASS second account empty, remembered email requires fresh sign-in, first account restored');
      return;
    }
    if (process.argv.includes('--offline-timers')) {
      const button=(i,name)=>i.window.getByRole('button',{name,exact:true});
      const both=async fn=>Promise.all([a,b].map(fn));
      await both(async i=>{
        await i.window.locator('.tab').filter({hasText:'device-a semester'}).locator('span').first().click();
        await i.window.getByText('Tracker',{exact:true}).click();
        await i.window.locator('.timer-container select').first().selectOption({label:'device-a subject'});
        await setSupabaseOffline(i.app,true);
      });
      await a.window.waitForTimeout(3500);
      await both(i=>button(i,'Start Studying').click());
      await a.window.waitForTimeout(4500);
      await both(i=>button(i,'Stop').click());
      await both(i=>setSupabaseOffline(i.app,false));
      const deadline=Date.now()+45000;
      let result;
      while (Date.now()<deadline) {
        result=await both(i=>readWorkspace(i.window));
        if (result.every(r=>!r.pending && r.sessions.filter(row=>row.timerId).length===2)) break;
        await a.window.waitForTimeout(500);
      }
      const pair=result[0].sessions.filter(row=>row.timerId);
      if(pair.length!==2 || result[1].sessions.filter(r=>r.timerId).length!==2) throw new Error('Offline timer reconciliation failed');
      await both(async i=>{
        const total=await i.window.getByText('Semester Total',{exact:true}).locator('..').locator('.summary-time').innerText();
        const parts=total.match(/[0-9]+/g).map(Number);
        const extra=parts[0]*3600+parts[1]*60+parts[2]-360000;
        if (extra<=0 || extra>=pair[0].durationSeconds+pair[1].durationSeconds) throw new Error('Overlapping total '+total);
      });
      await a.window.getByRole('button',{name:new RegExp(email)}).click();
      await a.window.getByRole('button',{name:/Sync Center/}).click();
      await a.window.getByText(/Overlapping study timers/).click();
      await button(a,'Move to deleted records').first().click();
      const limit=Date.now()+10000;
      while (!(await readWorkspace(a.window)).sessions.some(r=>r.timerId && r.deletedAt)) {
        if(Date.now()>limit) throw new Error('Overlap decision was not persisted');
        await a.window.waitForTimeout(150);
      }
      const selected=(await readWorkspace(a.window)).sessions.find(r=>r.timerId && !r.deletedAt);
      const after=await waitForConvergence(a,b,432000+selected.durationSeconds);
      if (after.some(r=>r.sessions.filter(s=>s.timerId && !s.deletedAt).length!==1)) throw new Error('Overlap resolution did not converge');
      console.log('PASS offline timers preserved, overlap excluded from both semester totals, review and resolution synchronized');
      return;
    }
    if (process.argv.includes('--timers')) {
      const assert=require('node:assert/strict');
      const button=(i,name)=>i.window.getByRole('button',{name,exact:true});
      await Promise.all([a,b].map(i=>i.window.getByText('Tracker',{exact:true}).click()));
      await a.window.locator('.timer-container select').first().selectOption({label:'device-a subject'});
      await button(a,'Start Studying').click();
      await button(b,'Pause').waitFor();
      await b.window.waitForTimeout(1300);
      await button(b,'Pause').click();
      await button(a,'Resume').waitFor();
      await b.app.close();
      b=await launch(profileB);
      await button(b,'Resume').waitFor();
      await button(a,'Resume').click();
      await button(b,'Pause').waitFor();
      await Promise.all([a,b].map(i=>button(i,'Stop').click()));
      const check = async () => {
        const deadline=Date.now()+40000;
        while (Date.now()<deadline) {
          const rows=await Promise.all([a,b].map(i=>readWorkspace(i.window)));
          if (rows.every(r=>r.sessions?.some(s=>s.timerId))) {
            const pair=rows.map(r=>r.sessions.filter(s=>s.timerId));
            assert.ok(pair.every(v=>v.length===1 && v[0].durationSeconds>0));
            assert.equal(pair[0][0].stableId,pair[1][0].stableId);
            assert.equal(rows[0].totalSeconds,rows[1].totalSeconds);
            assert.equal((await queryBackend(rows[0].accountId)).filter(r=>r.payload.timerId).length,1);
            return pair[0][0].durationSeconds;
          }
          await a.window.waitForTimeout(500);
        }
        throw new Error('No finalized timer on both devices');
      };
      const seconds=await check();
      await Promise.all([a.app.close(),b.app.close()]);
      [a,b]=await Promise.all([launch(profileA),launch(profileB)]);
      for (const i of [a,b]) await button(i,'Start Studying').waitFor();
      await a.window.waitForTimeout(5000);
      assert.equal(await check(),seconds);
      console.log('PASS start A, pause B, paused restart B, resume A, concurrent stops, single finalized session and both restarts',seconds);
      return;
    }
    if (process.argv.includes('--recovery-edges')) {
      await recoveryEdges(a,b,email);
      if (process.argv.includes('--backups')) {
        await b.app.close();
        b=null;
        require('./inspect-synthetic-profile')(profileB,['private-sentinel.pdf','%PDF-1.4 synthetic test fixture',Buffer.from('%PDF-1.4 synthetic test fixture').toString('base64').slice(0,32)]);
      }
      return;
    }
    if (process.argv.includes('--devices-only')) {
      await verifyOfflineAndDevices(a,b,email,password,120);
      return;
    }
    await addStudyLog(a.window, 1);
    const afterA = await waitForConvergence(a, b, 121 * 3600);
    const addedOnA = afterA[0].sessions.filter(row => !workspaces[0].sessions.some(previous => previous.stableId === row.stableId));
    if (addedOnA.length !== 1 || addedOnA[0].durationSeconds !== 3600) throw new Error('Device A study log did not persist with a stable identity');
    await addStudyLog(b.window, 1, 2);
    const afterB = await waitForConvergence(a, b, 122 * 3600);
    const stableIds = afterB.map(value => value.sessions.filter(row => !row.deletedAt).map(row => row.stableId).sort().join('|'));
    if (stableIds[0] !== stableIds[1]) throw new Error('Bidirectional study-log identities did not converge');

    await editLogByDate(a.window, 6, 1, 2);
    await waitForConvergence(a, b, 123 * 3600);
    await editLogByDate(b.window, 6, 2, 3);
    await waitForConvergence(a, b, 125 * 3600);
    await deleteLogByDate(b.window, 6, 2);
    const afterDelete = await waitForConvergence(a, b, 122 * 3600);
    if (afterDelete.some(value => value.activeSessions.length !== 6 || value.sessions.length !== 7)) throw new Error('UI delete did not retain exactly one local tombstone');

    await setSupabaseOffline(b.app, true);
    await addStudyLog(b.window, 4, 3);
    await editLogByDate(b.window, 1, 2, 4);
    await deleteLogByDate(b.window, 1, 1);
    const offlineLocal = await waitForLocal(b.window, 110 * 3600, undefined);
    if (offlineLocal.pending === 0) throw new Error('Offline UI mutations did not enter the sync outbox');
    await a.app.close();
    await b.app.close();
    [a, b] = await Promise.all([launch(profileA), launch(profileB)]);
    await setSupabaseOffline(b.app, true);
    const restartedOffline = await waitForLocal(b.window, 110 * 3600, undefined);
    if (restartedOffline.pending === 0) throw new Error('Offline pending mutations did not survive restart');
    await addStudyLog(a.window, 5, 4);
    await waitForLocal(a.window, 127 * 3600, undefined);
    await setSupabaseOffline(b.app, false);
    const reconnected = await waitForConvergence(a, b, 115 * 3600);
    if (reconnected.some(value => value.activeSessions.length !== 7 || value.sessions.length !== 9)) throw new Error('Offline replay produced duplicate or missing session records');

    await Promise.all([a.app.close(), b.app.close()]);
    [a, b] = await Promise.all([launch(profileA), launch(profileB)]);
    const restarted = await waitForConvergence(a, b, 115 * 3600);
    const backend = await queryBackend(workspaces[0].accountId);
    const backendSessions = backend.filter(row => row.entity === 'sessions');
    const backendActive = backendSessions.filter(row => !row.deleted_at);
    const backendSeconds = backendActive.reduce((sum, row) => sum + Number(row.payload?.durationSeconds || 0), 0);
    if (backendSeconds !== 115 * 3600) throw new Error(`Backend active total was ${backendSeconds / 3600}h`);
    if (backendSessions.length !== 9 || backendSessions.filter(row => row.deleted_at).length < 2) throw new Error(`Backend did not retain session tombstones: ${JSON.stringify(backendSessions.map(row => ({ recordId: row.record_id, deletedAt: row.deleted_at, duration: row.payload?.durationSeconds })))}`);
    if (restarted.some(value => value.activeSessions.length !== 7 || value.sessions.length !== 9)) throw new Error('Restart duplicated or lost synchronized study logs');
    console.log('Baseline migration, edit, deletion, offline replay and restart passed');
    await setSupabaseOffline(b.app,true);
    await editLogByDate(b.window,6,3,6);
    await waitForLocal(b.window,117*3600);
    await editLogByDate(a.window,6,3,7,2026,'device-b semester');
    await waitForLocal(a.window,118*3600,0);
    await setSupabaseOffline(b.app,false);
    async function openCenter(page) {
      await page.getByRole('button',{name:new RegExp(email)}).click();
      await page.getByRole('button',{name:/Sync Center/}).click();
    }
    await b.window.reload();
    await openCenter(b.window);
    await b.window.getByLabel('Resolve durationSeconds').waitFor({timeout:30000});
    await b.app.close();
    b = await launch(profileB);
    await openCenter(b.window);
    const conflicts = (await readWorkspace(b.window)).syncConflicts.filter(row => row.status === 'open');
    if (conflicts.length !== 1 || conflicts[0].localPayload.durationSeconds !== 21600 || conflicts[0].remotePayload.durationSeconds !== 25200) throw new Error('Candidate loss or duplicate conflict');
    for (const select of await b.window.locator('select[aria-label^="Resolve "]').all()) await select.selectOption('remote');
    await b.window.getByLabel('Resolve durationSeconds').selectOption('custom');
    await b.window.getByLabel('Custom durationSeconds').fill('28800');
    await b.window.getByRole('button',{name:'Apply resolution'}).click();
    const resolved = await waitForConvergence(a,b,119*3600);
    if (resolved.some(value => value.syncConflicts.some(c => c.status === 'open'))) throw new Error('Unresolved conflict');
    await b.window.getByText(/2026-06-02.*3 h/).locator('..').getByRole('button',{name:'Restore'}).click();
    const recovered = await waitForConvergence(a,b,122*3600);
    if (recovered.some(value => value.activeSessions.length !== 8 || value.sessions.length !== 9)) throw new Error('Restoration duplicated records');
    const finalRows = await queryBackend(workspaces[0].accountId);
    if (finalRows.filter(r => r.entity === 'sessions' && !r.deleted_at).reduce((sum,r) => sum+r.payload.durationSeconds,0) !== 122*3600) throw new Error('Restored backend mismatch');
    console.log('One durable conflict, custom resolution to 119h, restored to 122h on both profiles and backend');
    async function race(local,remote,tag) {
      await setSupabaseOffline(b.app,true);
      await editLogByDate(b.window,6,3,local,2026,undefined,tag);
      await waitForLocal(b.window,(114+local)*3600);
      await editLogByDate(a.window,6,3,remote,2026,'device-b semester');
      await waitForLocal(a.window,(114+remote)*3600,0);
      await setSupabaseOffline(b.app,false);
      await b.window.reload();
      await openCenter(b.window);
    }
    await race(8,9,'Review');
    const merged = await waitForConvergence(a,b,123*3600,v => v.activeSessions.some(r => r.durationSeconds === 32400 && r.tag === 'Review'));
    if (merged.some(v => !v.activeSessions.some(r => r.durationSeconds === 32400 && r.tag === 'Review') ||
      v.syncConflicts.some(c => c.status === 'open'))) throw new Error('Independent edit merge failed');
    console.log('Independent tag and duration edits merged on both devices');
    for (const [choice,local,remote] of [['local',10,11],['remote',11,12]]) {
      await race(local,remote);
      await b.window.getByLabel('Resolve durationSeconds').waitFor({timeout:30000});
      for (const select of await b.window.locator('select[aria-label^="Resolve "]').all()) await select.selectOption(choice);
      await b.window.getByRole('button',{name:'Apply resolution'}).click();
      const result = await waitForConvergence(a,b,(114+(choice === 'local' ? local : remote))*3600);
      if (result.some(v => v.syncConflicts.some(c => c.status === 'open'))) throw new Error('Conflict remained open');
      console.log(choice+' resolution converged');
    }
    const last = await waitForConvergence(a,b,126*3600);
    const final = await verifyOfflineAndDevices(a,b,email,password,126);
    console.log(JSON.stringify({ ok: true, scenario: 'encrypted-workspace-sync-regression', beforeOfflineHours:last.map(v => v.totalSeconds/3600), finalHours:final.map(v => v.totalSeconds/3600), beforeRecovery: restarted.map(value => ({ totalHours: value.totalSeconds / 3600, activeSessions: value.activeSessions.length, storedSessions: value.sessions.length, pending: value.pending, cursor: value.checkpoint.cursor })), backendBeforeRecovery: { activeTotalHours: backendSeconds / 3600, sessionRows: backendSessions.length, tombstones: backendSessions.filter(row => row.deleted_at).length, records: backend.length } }));
  } finally {
    await Promise.all([a?.app.close().catch(() => {}), b?.app.close().catch(() => {})]);
    fs.rmSync(profileA, { recursive: true, force: true });
    fs.rmSync(profileB, { recursive: true, force: true });
    await new Promise(resolve => rendererServer?.server.close(resolve));
  }
}

main().catch(error => { console.error(JSON.stringify({ ok: false, error: error.stack || String(error) })); process.exitCode = 1; });
