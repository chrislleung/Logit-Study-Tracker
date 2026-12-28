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
  const buildRoot = path.join(root, 'build');
  const server = http.createServer((request, response) => {
    const requested = decodeURIComponent((request.url || '/').split('?')[0]);
    const relative = requested === '/' ? 'index.html' : requested.replace(/^\/+/, '');
    const candidate = path.resolve(buildRoot, relative);
    const filePath = candidate.startsWith(buildRoot) && fs.existsSync(candidate) ? candidate : path.join(buildRoot, 'index.html');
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
    const names = ['semesters', 'subjects', 'sessions', 'syncOutbox', 'syncCheckpoints', 'syncConflicts'];
    const result = await new Promise((resolve, reject) => {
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
    await signIn(b.window, email, password);
    const workspaces = await waitForConvergence(a, b, 120 * 3600);
    console.log('Migration converged');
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
