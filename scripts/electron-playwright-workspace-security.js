const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright');

const root = path.resolve(__dirname, '..');
const electronPath = require('electron');
const accountA = '11111111-1111-4111-8111-111111111111';
const accountB = '22222222-2222-4222-8222-222222222222';
const pin = 'synthetic-correct-pin';
const sentinel = 'SYNTHETIC-ACADEMIC-SENTINEL-DO-NOT-LEAK';
const profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'logit-workspace-security-'));
const mark = () => {};
const env = { ...process.env, LOGIT_ELECTRON_TEST_BUILD: '1', BROWSER: 'none' };
delete env.ELECTRON_RUN_AS_NODE;

async function launch() {
  mark('launching');
    const app = await electron.launch({ executablePath: electronPath, args: [`--user-data-dir=${profileRoot}`, '--disable-gpu', '--in-process-gpu', '--no-sandbox', root, '--logit-test-build'], env, timeout: 15000 });
  if (!await app.evaluate(({app},expected) => app.getPath('userData') === expected,profileRoot)) throw new Error('Unexpected workspace profile');
  const window = await app.firstWindow({ timeout: 15000 });
  await window.waitForLoadState('domcontentloaded');
  await window.waitForFunction(() => Boolean(window.__logitWorkspaceSecurityTest), null, { timeout: 10000 });
  mark('renderer-ready');
  return { app, window };
}

async function call(window, method, ...args) {
  return window.evaluate(async ({ method, args }) => window.__logitWorkspaceSecurityTest[method](...args), { method, args });
}

async function main() {
  let instance;
  try {
    instance = await launch();
    mark('seed');
    await instance.window.evaluate(async ({ accountA }) => window.logitDesktop.saveAuthSession({ access_token: 'synthetic-token', refresh_token: 'synthetic-refresh', user: { id: accountA } }), { accountA });
    await call(instance.window, 'seed', accountA, [{ id: 1, stableId: 'session-sentinel', durationSeconds: 600, subject: sentinel, updatedAt: new Date().toISOString(), deletedAt: null }]);
    await call(instance.window, 'enableOffline', accountA, pin);
    await call(instance.window, 'snapshot', accountA);
    if (!await call(instance.window,'failSnapshot',accountA)) throw new Error('Snapshot failure did not roll back record and outbox');
    mark('inspect-open');
    const open = await call(instance.window, 'inspect', accountA);
    if (!open.vault?.ciphertext || open.vault.ciphertext.includes(sentinel) || !open.sessions.some(row => row.subject === sentinel)) throw new Error('Open workspace snapshot inspection failed');
    if (!open.raw[0]?.ref || JSON.stringify(open.raw).includes(sentinel) || 'durationSeconds' in open.raw[0]) throw new Error('Open store contains academic payload');
    await call(instance.window, 'lock', accountA);
    const locked = await call(instance.window, 'inspect', accountA);
    if (locked.sessions.length || locked.outbox.length || locked.conflicts.length || locked.vault.ciphertext.includes(sentinel)) throw new Error('Locked workspace retained plaintext rows');
    await instance.window.evaluate(() => window.logitDesktop.clearAuthSession());
    await instance.app.close();
    instance = null;

    mark('offline-restart');
    instance = await launch();
    const wrongPin = await instance.window.evaluate(async ({ accountA, pin }) => {
      try { await window.__logitWorkspaceSecurityTest.unlock(accountA, pin); return false; } catch (error) { return error.code === 'WORKSPACE_UNLOCK_FAILED'; }
    }, { accountA, pin: 'synthetic-wrong-pin' });
    if (!wrongPin) throw new Error('Incorrect offline credential was accepted');
    await call(instance.window, 'unlock', accountA, pin);
    mark('offline-unlocked');
    const restored = await call(instance.window, 'inspect', accountA);
    if (!restored.sessions.some(row => row.subject === sentinel)) throw new Error('Offline unlock did not restore academic records');
    const otherAccount = await call(instance.window, 'inspect', accountB);
    if (otherAccount.vault || otherAccount.sessions.some(row => row.subject === sentinel)) throw new Error('Account isolation failed');

    await call(instance.window, 'snapshot', accountA);
    await instance.app.close();
    instance = null;
    mark('crash-restart');
    instance = await launch();
    await call(instance.window, 'recover', accountA, pin);
    mark('crash-recovered');
    const recovered = await call(instance.window, 'inspect', accountA);
    if (!recovered.sessions.some(row => row.subject === sentinel)) throw new Error('Crash-recovery snapshot was not retained');
    await call(instance.window, 'lock', accountA, { pin });
    await call(instance.window, 'corrupt', accountA);
    const tamperRejected = await instance.window.evaluate(async accountA => {
      try { await window.__logitWorkspaceSecurityTest.unlock(accountA, 'synthetic-correct-pin'); return false; } catch (error) { return error.code === 'WORKSPACE_DECRYPT_FAILED'; }
    }, accountA);
    if (!tamperRejected) throw new Error('Corrupted vault was accepted');

    console.log(JSON.stringify({ ok: true, isolatedProfile: true, snapshotRollback:true, encryptedAtRest: true, lockedTablesCleared: true, offlineUnlock: true, wrongCredentialRejected: true, accountIsolation: true, crashRecovery: true, tamperRejected: true }));
  } finally {
    await instance?.app.close().catch(() => {});
    fs.rmSync(profileRoot, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(JSON.stringify({ ok: false, error: String(error) })); process.exitCode = 1; });
