const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright');

const root = path.resolve(__dirname, '..');
const electronPath = require('electron');
const profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'logit-electron-playwright-'));
const env = { ...process.env, LOGIT_ELECTRON_TEST_BUILD: '1', BROWSER: 'none' };
delete env.ELECTRON_RUN_AS_NODE;

let electronApp;
const diagnostics = { console: [], pageErrors: [], requestFailures: [] };

async function main() {
  electronApp = await electron.launch({
    executablePath: electronPath,
    args: [`--user-data-dir=${profileRoot}`, '--disable-gpu', '--in-process-gpu', '--no-sandbox', root, '--logit-test-build'],
    env,
    timeout: 15000
  });

  electronApp.on('console', (message) => {
    diagnostics.console.push(`${message.type()}: ${message.text()}`);
  });
  electronApp.on('window', (page) => {
    page.on('pageerror', (error) => diagnostics.pageErrors.push(String(error)));
    page.on('requestfailed', (request) => {
      diagnostics.requestFailures.push(`${request.method()} ${request.url()} :: ${request.failure()?.errorText || 'unknown'}`);
    });
  });

  const window = await electronApp.firstWindow({ timeout: 15000 });
  await window.waitForLoadState('domcontentloaded');
  await window.waitForFunction(() => document.body.innerText.trim().length > 0, null, { timeout: 15000 });
  const title = await window.title();
  const bodyText = await window.locator('body').innerText();
  const url = window.url();

  if (!url.startsWith('file://')) throw new Error(`Expected built renderer file URL, got ${url}`);
  if (!bodyText.trim()) throw new Error('Built renderer loaded an empty document');
  if (diagnostics.pageErrors.length) throw new Error(`Renderer errors: ${diagnostics.pageErrors.join('; ')}`);

  console.log(JSON.stringify({
    ok: true,
    title,
    url,
    bodyTextSample: bodyText.replace(/\s+/g, ' ').slice(0, 160),
    requestFailures: diagnostics.requestFailures,
    profileRoot
  }));
}

main()
  .catch((error) => {
    console.error(JSON.stringify({ ok: false, error: String(error), diagnostics }));
    process.exitCode = 1;
  })
  .finally(async () => {
    if (electronApp) await electronApp.close().catch(() => {});
    fs.rmSync(profileRoot, { recursive: true, force: true });
  });
