const assert=require('node:assert/strict');
module.exports=async function verify(page,email,password) {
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
  page.on('dialog',async dialog=>{dialogs.push(dialog.message());await dialog.accept();});
  for (const mode of ['keep','remove']) {
    await account().click();
    await click('Account settings');
    await page.getByText('Delete account',{exact:true}).click();
    await page.getByLabel('Local data on deletion').selectOption(mode);
    if (mode==='keep') {
      await page.getByLabel('New archive passphrase').fill(pin);
      await page.getByLabel('Repeat archive passphrase').fill(pin);
    }
    await page.getByLabel('Confirm account email').fill(email);
    await click('Schedule account deletion');
    await guest().waitFor().catch(async error=>{
      console.error(await page.locator('details').filter({hasText:'Schedule account deletion'}).innerText());
      throw error;
    });
    assert.ok(dialogs.at(-1).startsWith('Deletion scheduled.'),dialogs.at(-1));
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
    }
  }
  console.log('Verified account removal with and without retained copy');
};
