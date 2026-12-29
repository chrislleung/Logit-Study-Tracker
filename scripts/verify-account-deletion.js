const assert=require('node:assert/strict');
module.exports=async function verify(page,email,password,restart,disrupt) {
  const account=()=>page.getByRole('button',{name:new RegExp(email)});
  const click=name=>page.getByRole('button',{name,exact:true}).click();
  const pin='independent vault '+Date.now();
  const guest=()=>page.getByRole('button',{name:'Guest',exact:true});
  await page.waitForFunction(async()=>{
    const data=await window.__logitRecovery.read(['syncOutbox']);
    return data && data.syncOutbox.length && data.syncOutbox.every(op=>op.status==='complete');
  });
  const uid=await page.evaluate(async()=>(await window.logitDesktop.loadAuthSession()).user.id);
  const dialogs=[];
  const handle=async dialog=>{dialogs.push(dialog.message());await dialog.accept();};
  page.on('dialog',handle);
  for (const mode of ['keep','remove']) {
    await account().click();
    await click('Account settings');
    if (mode==='keep' && process.argv.includes('--archive')) {
      await page.getByLabel('Attach to class').selectOption('subject-device-a');
      await page.getByLabel('Save attachment').setInputFiles({name:'independent.txt',mimeType:'text/plain',buffer:Buffer.from('independent test body')});
      await page.getByText('Verified and saved on this device.').waitFor();
    }
    await page.getByText('Delete account',{exact:true}).click();
    await page.getByLabel('Local data on deletion').selectOption(mode);
    if (mode==='keep') {
      await page.getByLabel('New archive passphrase').fill(pin);
      await page.getByLabel('Repeat archive passphrase').fill(pin);
    }
    await page.getByLabel('Confirm account email').fill(email);
    if (disrupt) await disrupt(mode);
    else if (restart) await page.evaluate(mode=>{
      const original=indexedDB.deleteDatabase.bind(indexedDB);
      indexedDB.deleteDatabase=name=>{
        if (mode==='keep') {
          window.cleanupInterrupted=true;
          return new EventTarget();
        }
        const req=original(name);
        req.addEventListener('success',event=>{
          event.stopImmediatePropagation();
          window.cleanupInterrupted=true;
        });
        return req;
      };
    },mode);
    await click('Schedule account deletion');
    if (disrupt) {
      await page.getByText(/Restart to check account status/).waitFor();
      assert.ok(await page.evaluate(async id=>(await indexedDB.databases()).some(d=>d.name.endsWith(id)),uid));
      page=await restart(mode==='keep');
      page.on('dialog',handle);
      if (mode==='remove') {
        await page.waitForFunction(async()=>{
          const data=await window.__logitRecovery.read(['sessions']);
          return data && data.sessions.reduce((n,r)=>n+r.durationSeconds,0)===360000;
        });
        console.log('PASS unsubmitted request preserved workspace and session');
        return;
      }
      console.log('PASS confirmed lost response with server before removing workspace');
    } else if (restart) {
      await page.waitForFunction(()=>window.cleanupInterrupted);
      page=await restart();
      page.on('dialog',handle);
      console.log('PASS resumed cleanup '+(mode==='keep'?'before':'after')+' IndexedDB removal');
    }
    await guest().waitFor().catch(async error=>{
      console.error(await page.locator('details').filter({hasText:'Schedule account deletion'}).innerText());
      throw error;
    });
    if (!restart) assert.ok(dialogs.at(-1).startsWith('Deletion scheduled.'),dialogs.at(-1));
    assert.equal(await page.evaluate(async id=>(await indexedDB.databases()).some(d=>d.name.endsWith(id)),uid),false);
    await guest().click();
    await page.getByText(/Independent copy ·/).waitFor();
    assert.equal(await page.getByText(/Independent copy ·/).count(),1);
    if (mode==='keep') {
      await page.getByText(/Independent copy ·/).click();
      await page.getByLabel('Archive passphrase',{exact:true}).fill(pin);
      await page.evaluate(()=>{
        const create=URL.createObjectURL;
        URL.createObjectURL=blob=>{window.archive=blob;return create.call(URL,blob);};
        HTMLAnchorElement.prototype.click=()=>{};
      });
      await click('Export plaintext archive');
      await page.waitForFunction(()=>!!window.archive);
      const data=await page.evaluate(async()=>JSON.parse(await window.archive.text()));
      assert.equal(data.entities.sessions.reduce((s,r)=>s+r.durationSeconds,0),360000);
      assert.doesNotMatch(JSON.stringify(data),/access_token|refresh_token|offlineWrap|workspace-vault/);
      await page.getByLabel('Email',{exact:true}).fill(email);
      await page.getByLabel('Password',{exact:true}).fill(password);
      await page.locator('form').getByRole('button',{name:'Sign in',exact:true}).click();
      await account().waitFor();
      assert.ok(dialogs.at(-1).includes('Recover this account'));
      await page.waitForFunction(async()=>{
        const data=await window.__logitRecovery.read(['sessions','syncOutbox']);
        return data && data.sessions.reduce((s,r)=>s+r.durationSeconds,0)===360000 &&
          data.syncOutbox.every(op=>op.status==='complete');
      });
      console.log('Verified detached archive and recovered 100 hours');
      if (process.argv.includes('--archive')) {
        await account().click();
        await click('Account settings');
        await page.getByText('Recover independent archive media').click();
        const preview=value=>page.getByLabel('Preview archive media').setInputFiles({name:'copy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
        const tampered=structuredClone(data);
        Object.values(tampered.assets).find(v=>v?.name==='independent.txt').hash='0'.repeat(64);
        await preview(tampered);
        await page.getByText('File verification failed.').waitFor();
        await preview(data);
        await page.getByText('independent.txt · Class · device-a subject').waitFor();
        await click('Recover missing media');
        await page.getByText('Recovered 1 new media versions.').waitFor();
        await page.getByText('Class · device-a subject',{exact:true}).waitFor();
        await preview(data);
        await page.getByText('independent.txt · Already saved').waitFor();
        await click('Recover missing media');
        await page.getByText('Recovered 0 new media versions.').waitFor();
        await click('Back');
        await account().click();
        console.log('PASS independent attachment, tamper rejection, course link, duplicate prevention');
      }
    }
  }
  console.log('Verified account removal with and without retained copy');
};
