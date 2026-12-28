// Launch only the isolated guest verification output. Never install the NSIS package.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const asar = require('@electron/asar');
const { _electron: electron } = require('playwright');

async function main() {
  const dir = process.env.LOGIT_GUEST_OUTPUT || 'dist/guest-package-1228';
  assert.match(dir, /^dist\/guest-package-[a-f0-9]+$/);
  const output = path.resolve(__dirname,'..',dir,'win-unpacked');
  const executablePath = path.join(output,'logit.exe');
  const archive = path.join(output,'resources/app.asar');
  assert.equal(JSON.parse(asar.extractFile(archive,'package.json')).main,'build/main.js');
  const files = asar.listPackage(archive).map(f => f.replaceAll('\\','/'));
  const renderer = files.find(f => /^\/build\/static\/js\/main\..*\.js$/.test(f));
  assert.ok(renderer);
  assert.ok(!files.some(f => f.includes('/node_modules/react-scripts/')));
  const script = asar.extractFile(archive,path.normalize(renderer.slice(1))).toString();
  assert.doesNotMatch(script,/127\.0\.0\.1:54321|sb_secret_|SUPABASE_SERVICE_ROLE_KEY/);
  const helper=path.join(output,'resources/extraResources/distraction_detector.exe');
  assert.ok(fs.existsSync(helper),'Packaged detector missing');
  const hash = file => require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  assert.equal(hash(helper),hash(path.resolve(__dirname,'../dist/native/distraction_detector/distraction_detector.exe')));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(),'logit-packaged-guest-'));
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.LOGIT_ELECTRON_TEST_BUILD;
  let app;
  try {
    const result = require('node:child_process').spawnSync(helper,['--self-test'],{
      cwd:path.dirname(helper),windowsHide:true,encoding:'utf8',timeout:120000,
      env:{...env,PYTHONUTF8:'1',YOLO_CONFIG_DIR:profile,YOLO_OFFLINE:'true'}
    });
    if (result.status!==0 || !result.stdout.includes('LOGIT_DETECTOR_PASS')) throw new Error(result.stderr || 'Detector self-test failed');
    console.log('PASS packaged detector weights, inference and phone-size check');
    app = await electron.launch({executablePath,args:['--user-data-dir='+profile,'--disable-gpu'],env,timeout:30000});
    const runtime = await app.evaluate(({app}) => ({packaged:app.isPackaged,path:app.getPath('userData')}));
    assert.deepEqual(runtime,{packaged:true,path:profile});
    const page = await app.firstWindow({timeout:20000});
    const connected = page.waitForEvent('console',{predicate:m=>m.text().includes('Connected to Python AI Monitor'),timeout:90000});
    await page.getByRole('button',{name:'Guest',exact:true}).waitFor({timeout:20000});
    assert.ok(page.url().startsWith('file:'));
    assert.ok(await page.evaluate(() => !window.logitDesktop.testMode && !window.__logitWorkspaceSecurityTest && !window.require));
    await connected;
    console.log('PASS packaged guest UI, isolated profile, production preload, no local Supabase in renderer');
  } finally {
    if (app) await app.close();
    fs.rmSync(profile,{recursive:true,force:true});
  }
}
main().catch(error => {console.error(error.message);process.exitCode=1;});
