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
  await openIndexedDb(page, guestDbName, async (databaseName, storeNames, { label, hours }) => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = database.transaction(storeNames, 'readwrite');
    for (const storeName of storeNames) tx.objectStore(storeName).clear();
    const semester = { id: 1, stableId: `semester-${label}`, name: `${label} semester`, archived: false, updatedAt: new Date().toISOString(), deletedAt: null };
    const subject = { id: 1, stableId: `subject-${label}`, semesterId: 1, name: `${label} subject`, assignmentTypes: [], updatedAt: new Date().toISOString(), deletedAt: null };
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
  const window = await app.firstWindow({ timeout: 15000 });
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
  await window.waitForTimeout(1000);
  await window.getByText('Calendar', { exact: true }).click();
  await window.getByRole('button', { name: new RegExp(email) }).waitFor({ timeout: 15000 });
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

async function addStudyLog(window, hours) {
  await window.getByText('Tracker', { exact: true }).click();
  await window.getByRole('button', { name: '+ Add Log' }).click();
  const modal = window.locator('.modal-overlay:has(input[type="datetime-local"]) .modal-content');
  await modal.waitFor();
  const start = new Date(Date.UTC(2026, 5, 1, 10, 0, 0));
  const end = new Date(start.getTime() + hours * 3600000);
  const fields = modal.locator('input[type="datetime-local"]');
  await fields.nth(0).fill(start.toISOString().slice(0, 16));
  await fields.nth(1).fill(end.toISOString().slice(0, 16));
  await modal.getByRole('button', { name: 'Save' }).click();
  await modal.waitFor({ state: 'hidden' });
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
    return {
      accountId,
      ...result,
      totalSeconds: result.sessions.reduce((sum, row) => sum + Number(row.durationSeconds || 0), 0),
      pending: result.syncOutbox.filter(row => ['pending', 'retry'].includes(row.status)).length,
      checkpoint: result.syncCheckpoints[0] || null
    };
  }, { guestDbName });
}

async function waitForConvergence(a, b, expectedSeconds) {
  const deadline = Date.now() + 45000;
  let latest;
  while (Date.now() < deadline) {
    latest = await Promise.all([readWorkspace(a.window), readWorkspace(b.window)]);
    if (latest.every(value => value.totalSeconds === expectedSeconds && value.pending === 0 && value.checkpoint?.cursor)) return latest;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for convergence: ${JSON.stringify(latest)}`);
}

async function queryBackend(userId) {
  const headers = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` };
  const response = await fetch(`${supabaseUrl}/rest/v1/logit_records?user_id=eq.${encodeURIComponent(userId)}&select=entity,record_id,payload,deleted_at`, { headers });
  if (!response.ok) throw new Error(`Backend query failed (${response.status})`);
  return response.json();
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
    await signUp(a.window, email, password);
    await signIn(b.window, email, password);
    const workspaces = await waitForConvergence(a, b, 120 * 3600);
    await addStudyLog(a.window, 1);
    const afterA = await waitForConvergence(a, b, 121 * 3600);
    const addedOnA = afterA[0].sessions.filter(row => !workspaces[0].sessions.some(previous => previous.stableId === row.stableId));
    if (addedOnA.length !== 1 || addedOnA[0].durationSeconds !== 3600) throw new Error('Device A study log did not persist with a stable identity');
    await addStudyLog(b.window, 1);
    const afterB = await waitForConvergence(a, b, 122 * 3600);
    const stableIds = afterB.map(value => value.sessions.filter(row => !row.deletedAt).map(row => row.stableId).sort().join('|'));
    if (stableIds[0] !== stableIds[1]) throw new Error('Bidirectional study-log identities did not converge');
    await Promise.all([a.app.close(), b.app.close()]);
    [a, b] = await Promise.all([launch(profileA), launch(profileB)]);
    const restarted = await waitForConvergence(a, b, 122 * 3600);
    const backend = await queryBackend(workspaces[0].accountId);
    const backendSeconds = backend.filter(row => row.entity === 'sessions').reduce((sum, row) => sum + Number(row.payload?.durationSeconds || 0), 0);
    if (backendSeconds !== 122 * 3600) throw new Error(`Backend total was ${backendSeconds / 3600}h`);
    if (backend.filter(row => row.entity === 'sessions').length !== 7) throw new Error('Backend session count did not preserve both historical datasets and two new logs');
    if (restarted[0].sessions.length !== 7 || restarted[1].sessions.length !== 7) throw new Error('Restart duplicated or lost synchronized study logs');
    console.log(JSON.stringify({ ok: true, scenario: 'authenticated-two-instance-bidirectional-study-log-save', email, accountId: workspaces[0].accountId, local: restarted.map(value => ({ totalHours: value.totalSeconds / 3600, sessions: value.sessions.length, pending: value.pending, cursor: value.checkpoint.cursor })), backend: { totalHours: backendSeconds / 3600, records: backend.length } }));
  } finally {
    await Promise.all([a?.app.close().catch(() => {}), b?.app.close().catch(() => {})]);
    fs.rmSync(profileA, { recursive: true, force: true });
    fs.rmSync(profileB, { recursive: true, force: true });
    await new Promise(resolve => rendererServer?.server.close(resolve));
  }
}

main().catch(error => { console.error(JSON.stringify({ ok: false, error: String(error) })); process.exitCode = 1; });
