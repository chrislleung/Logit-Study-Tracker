const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const http=require('node:http');
const https=require('node:https');
const crypto=require('node:crypto');
const { _electron:electron }=require('playwright');
const asar=require('@electron/asar');

const output=process.env.LOGIT_ACCOUNT_OUTPUT;
assert.match(output,/^dist\/account-package-[a-f0-9]{32}$/);
const runtime=path.resolve(output,'win-unpacked');
const archive=path.join(runtime,'resources/app.asar');
const config=JSON.parse(asar.extractFile(archive,'build/auth-config.json'));
assert.equal(config.url,'https://127.0.0.1:43892');
assert.equal(JSON.parse(Buffer.from(config.anonKey.split('.')[1],'base64url')).role,'anon');
const email='packaged-'+crypto.randomUUID()+'@example.test';
const password=crypto.randomUUID()+'!a9';
const root=fs.mkdtempSync(path.join(os.tmpdir(),'logit-packaged-session-'));
const directory=path.join(root,'profile');
const certFile=path.join(root,'loopback.pem');
const leaf=require('selfsigned').generate([{name:'commonName',value:'127.0.0.1'}],{
  keySize:2048,algorithm:'sha256',days:1,extensions:[
    {name:'basicConstraints',cA:true},{name:'subjectAltName',altNames:[{type:7,ip:'127.0.0.1'}]}
  ]
});
fs.writeFileSync(certFile,leaf.cert);
const normalize=cert=>cert.replace(/\s/g,'');
const gateway=https.createServer({key:leaf.private,cert:leaf.cert},(req,res)=>{
  if (req.headers.host!=='127.0.0.1:43892' || !/^\/(auth|rest|functions)\/v1\//.test(req.url)) {
    res.writeHead(404);res.end();return;
  }
  const upstream=http.request({hostname:'127.0.0.1',port:54321,path:req.url,method:req.method,
    headers:{...req.headers,host:'127.0.0.1:54321'}},reply=>{
    res.writeHead(reply.statusCode,reply.headers);
    reply.pipe(res);
  });
  upstream.on('error',()=>{res.writeHead(502);res.end();});
  req.pipe(upstream);
});
let app;
async function launch(directory=path.join(root,'profile')) {
  const env={...process.env,NODE_EXTRA_CA_CERTS:certFile};
  for (const key of ['ELECTRON_RUN_AS_NODE','LOGIT_ELECTRON_TEST_BUILD','LOGIT_ELECTRON_TEST_URL','SUPABASE_SERVICE_ROLE_KEY']) delete env[key];
  app=await electron.launch({executablePath:path.join(runtime,'logit.exe'),args:['--user-data-dir='+directory,'--disable-gpu'],env});
  assert.ok(await app.evaluate(({app,session},{directory,cert})=>{
    if (!app.isPackaged || app.getPath('userData')!==directory) return false;
    // Trust only this run's public loopback certificate, only in this test process.
    session.defaultSession.setCertificateVerifyProc(({hostname,certificate},done)=>{
      if (hostname==='127.0.0.1' && certificate.data.replace(/\s/g,'')===cert) return done(0);
      done(-3);
    });
    return true;
  },{directory,cert:normalize(leaf.cert)}));
  const page=await app.firstWindow({timeout:30000});
  await page.waitForLoadState('domcontentloaded');
  assert.ok(page.url().startsWith('file:'));
  assert.ok(await page.evaluate(()=>!window.logitDesktop.testMode && !window.__logitRecovery && !window.require));
  page.on('requestfailed',req=>console.error(new URL(req.url()).pathname,req.failure()?.errorText));
  return page;
}
async function main(){
  await new Promise((resolve,reject)=>gateway.once('error',reject).listen(43892,'127.0.0.1',resolve));
  const page=await launch();
  await page.getByRole('button',{name:'Guest',exact:true}).waitFor();
  // Capture the outbound test URL without starting a browser or contacting Google.
  await app.evaluate(({shell})=>{
    shell.openExternal=async url=>{globalThis.testAuthorize=url;};
  });
  const begin=async()=>{
    await page.evaluate(()=>window.logitDesktop.startGoogle(false));
    const url=new URL(await app.evaluate(()=>globalThis.testAuthorize));
    assert.equal(url.origin,config.url);
    assert.equal(url.searchParams.get('provider'),'google');
    const target=new URL(url.searchParams.get('redirect_to'));
    assert.equal(target.origin,'http://127.0.0.1:43891');
    return target.toString();
  };
  const callback=await begin();
  const send=target=>fetch(target,{headers:{Connection:'close'}}).then(r=>r.status);
  assert.equal(await send(callback+'?code=x'),400);
  await page.evaluate(()=>window.logitDesktop.cancelGoogle());
  const replacement=await begin();
  assert.notEqual(replacement,callback);
  assert.equal(await send(callback+'?code=expired-fixture-code'),400);
  assert.equal(await send(replacement+'?error=access_denied'),400);
  await assert.rejects(send(replacement+'?code=expired-fixture-code'));
  console.log('PASS packaged loopback callback state, cancellation and replay rejection');
  await page.evaluate(async()=>{
    const read=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const db=await read(indexedDB.open('StudyTrackerDB-logit-profile-v1-guest-guest'));
    const tx=db.transaction(['semesters','subjects','sessions'],'readwrite');
    tx.objectStore('semesters').put({id:17,stableId:'term-fixture',name:'Packaged test',archived:false});
    tx.objectStore('subjects').put({id:18,stableId:'subject-fixture',semesterId:17,name:'Synthetic',assignmentTypes:[]});
    tx.objectStore('sessions').put({id:19,stableId:'session-fixture',subjectId:18,semesterId:17,subject:'Synthetic',
      startTime:'2026-01-30T10:00:00Z',endTime:'2026-01-30T12:00:00Z',durationSeconds:7200});
    await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=reject;});
    db.close();
  });
  await page.getByRole('button',{name:'Guest',exact:true}).click();
  await page.getByRole('button',{name:'Create account'}).click();
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Create account'}).last().click();
  const account=p=>p.getByRole('button',{name:new RegExp(email)});
  await account(page).waitFor({timeout:25000}).catch(async error=>{
    console.error(await page.locator('[role=status]').allTextContents());throw error;
  });
  await page.waitForFunction(()=>document.querySelector('[title="Synchronization status"]')?.textContent==='synced');
  const auth=await page.evaluate(()=>window.logitDesktop.loadAuthSession());
  const response=await fetch('http://127.0.0.1:54321/rest/v1/logit_records?entity=eq.sessions',{
    headers:{apikey:config.anonKey,Authorization:'Bearer '+auth.access_token}
  });
  assert.equal(response.status,200);
  const rows=await response.json();
  assert.equal(rows.length,1);
  assert.equal(rows[0].payload.durationSeconds,7200);
  assert.equal(rows[0].payload.subjectStableId,'subject-fixture');
  await app.close();app=null;
  require('./inspect-synthetic-profile')(directory,[auth.access_token,auth.refresh_token,password]);
  const reopened=await launch();
  await account(reopened).waitFor({timeout:25000});
  assert.equal(await reopened.evaluate(async()=>(await window.logitDesktop.loadAuthSession()).user.id),auth.user.id);
  const dialogs=[];
  reopened.on('dialog',async dialog=>{dialogs.push(dialog.message());await dialog.accept();});
  await account(reopened).click();
  await reopened.getByRole('button',{name:'Account settings',exact:true}).click();
  await reopened.getByLabel('Display name').fill('Archive fixture');
  await Promise.all([reopened.waitForEvent('domcontentloaded'),reopened.getByRole('button',{name:'Save profile'}).click()]);
  await reopened.waitForFunction(async()=> (await window.logitDesktop.loadAuthSession())?.user.user_metadata.display_name==='Archive fixture');
  await reopened.waitForLoadState('domcontentloaded');
  await account(reopened).click();
  await reopened.getByRole('button',{name:'Account settings',exact:true}).click();
  assert.equal(await reopened.getByLabel('Display name').inputValue(),'Archive fixture');
  console.log('PASS packaged profile editing');
  const pin=crypto.randomUUID();
  const fixture=Buffer.from('archive bytes '.repeat(12000));
  await reopened.getByLabel('Attach to class').selectOption('subject-fixture');
  await reopened.getByLabel('Save attachment').setInputFiles({name:'recovery.txt',mimeType:'text/plain',buffer:fixture});
  await reopened.getByText('Verified and saved on this device.').waitFor();
  await reopened.getByLabel('Save attachment').setInputFiles({name:'second.md',mimeType:'text/markdown',buffer:Buffer.from('# Second')});
  await reopened.getByText(/^second\.md \(/).first().waitFor();
  await reopened.getByText('Delete account',{exact:true}).click();
  await reopened.getByLabel('Local data on deletion').selectOption('keep');
  await reopened.getByLabel('Encrypted part size').selectOption('65536');
  await reopened.getByLabel('New archive passphrase').fill(pin);
  await reopened.getByLabel('Repeat archive passphrase').fill(pin);
  await reopened.getByLabel('Confirm account email').fill(email);
  await reopened.getByRole('button',{name:'Schedule account deletion'}).click();
  await reopened.getByRole('button',{name:'Guest',exact:true}).waitFor({timeout:25000});
  assert.ok(dialogs.at(-1).startsWith('Deletion scheduled.'));
  assert.equal(await reopened.evaluate(async id=>(await indexedDB.databases()).some(d=>d.name.endsWith(id)),auth.user.id),false);
  assert.equal(fs.existsSync(path.join(directory,'logit-removal.bin')),false);
  assert.equal(fs.existsSync(path.join(directory,'logit-auth-session.bin')),false);
  assert.deepEqual(fs.readdirSync(path.join(directory,'logit-workspace-keys')),[]);
  console.log('PASS packaged account deletion request and local cleanup');
  await reopened.getByRole('button',{name:'Guest',exact:true}).click();
  await reopened.getByText(/Independent copy ·/).click();
  const transfer=path.resolve(output,'transfer-'+crypto.randomUUID()+'.logit');
  await app.evaluate(({dialog},filePath)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath});},transfer);
  await reopened.getByRole('button',{name:'Save encrypted copy'}).click();
  await reopened.getByText('Encrypted copy saved.').waitFor();
  await app.close();app=null;
  const other=await launch(path.join(root,'other'));
  await other.getByRole('button',{name:'Guest',exact:true}).click();
  await other.getByText('Recover encrypted copy').click();
  const verify=async()=>{
    await other.getByLabel('Encrypted copy file').setInputFiles(transfer);
    await other.getByLabel('Recovery passphrase').fill(pin);
    await other.getByText('Verify encrypted copy').click();
    await other.getByText(/Verified 3 records, 7200 study seconds/).waitFor();
  };
  await verify();
  // Inject an interrupted read after structured records have been merged provisionally.
  await other.evaluate(()=>{
    const original=File.prototype.slice;
    File.prototype.slice=function(start,...args) {
      if(start>0 && start<this.size-1024) {
        File.prototype.slice=original;
        throw Error('Injected late part read failure');
      }
      return original.call(this,start,...args);
    };
  });
  await other.getByText('Merge encrypted copy').click();
  await other.getByText(/Recovery stopped.*Injected late/).waitFor();
  console.log('PASS interrupted restore rejected before commit');
  await verify();
  await other.getByText('Merge encrypted copy').click();
  await other.getByText(/Imported 3 records and 0 media/).waitFor();
  console.log('PASS portable encrypted recovery into fresh Guest without original account');
  const newEmail='restore-'+crypto.randomUUID()+'@example.test';
  await other.getByRole('button',{name:'Create account'}).click();
  await other.getByLabel('Email',{exact:true}).fill(newEmail);
  await other.getByLabel('Password',{exact:true}).fill(crypto.randomUUID()+'!a9');
  await other.getByRole('button',{name:'Create account'}).last().click();
  await other.getByRole('button',{name:new RegExp(newEmail)}).click();
  await other.getByRole('button',{name:'Account settings',exact:true}).click();
  await other.getByText('Recover encrypted copy').click();
  await verify();
  await other.getByText('Merge encrypted copy').click();
  await other.getByText(/Imported 0 records and 2 media/).waitFor();
  await other.getByText('Class · Synthetic',{exact:true}).first().waitFor();
  await other.evaluate(()=>{
    URL.createObjectURL=blob=>{window.received=blob;return 'blob:test';};
    HTMLAnchorElement.prototype.click=()=>{};
  });
  await other.getByText(/^recovery\.txt \(/).first().getByText('Export plaintext attachment').first().click();
  await other.waitForFunction(()=>!!window.received);
  assert.equal(await other.evaluate(()=>window.received.text()),fixture.toString());
  fs.unlinkSync(transfer);
  console.log('PASS independent destination account, linked multi-part attachment and byte comparison');

  await app.close();app=null;
  require('./inspect-synthetic-profile')(directory,[auth.access_token,auth.refresh_token,password]);
  console.log('PASS packaged HTTPS authentication, encrypted session restart, two-hour synchronization and stable relationship');
}
main().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(async()=>{
  if (app) await app.close().catch(()=>{});
  gateway.closeAllConnections();
  gateway.close();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:200});
});
