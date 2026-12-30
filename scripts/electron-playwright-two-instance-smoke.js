const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright');

const root = path.resolve(__dirname, '..');
const electronPath = require('electron');
const env = { ...process.env, LOGIT_ELECTRON_TEST_BUILD: '1', BROWSER: 'none' };
delete env.ELECTRON_RUN_AS_NODE;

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

async function main() {
  const profileA = fs.mkdtempSync(path.join(os.tmpdir(), 'logit-electron-a-'));
  const profileB = fs.mkdtempSync(path.join(os.tmpdir(), 'logit-electron-b-'));
  let instanceA;
  let instanceB;

  try {
    [instanceA, instanceB] = await Promise.all([launch(profileA), launch(profileB)]);
    await Promise.all([instanceA, instanceB].map(({ window }) =>
      window.waitForFunction(() => document.body.innerText.trim().length > 0, null, { timeout: 15000 })
    ));
    const [urlA, urlB] = [instanceA.window.url(), instanceB.window.url()];
    await instanceA.window.evaluate(() => localStorage.setItem('logit.integration.marker', 'instance-a'));
    const markerA = await instanceA.window.evaluate(() => localStorage.getItem('logit.integration.marker'));
    const markerB = await instanceB.window.evaluate(() => localStorage.getItem('logit.integration.marker'));
    const [bodyA, bodyB] = await Promise.all([
      instanceA.window.locator('body').innerText(),
      instanceB.window.locator('body').innerText()
    ]);

    if (!urlA.startsWith('file://') || !urlB.startsWith('file://')) throw new Error('Both instances must load the built renderer');
    if (markerA !== 'instance-a' || markerB !== null) throw new Error('Electron profiles are not isolated');
    if (!bodyA.trim() || !bodyB.trim()) throw new Error('One of the renderer instances is empty');

    console.log(JSON.stringify({
      ok: true,
      independentProfiles: true,
      urlA,
      urlB,
      bodySamples: [bodyA, bodyB].map((body) => body.replace(/\s+/g, ' ').slice(0, 100))
    }));
  } finally {
    await Promise.all([
      instanceA?.app.close().catch(() => {}),
      instanceB?.app.close().catch(() => {})
    ]);
    fs.rmSync(profileA, { recursive: true, force: true });
    fs.rmSync(profileB, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: String(error) }));
  process.exitCode = 1;
});
