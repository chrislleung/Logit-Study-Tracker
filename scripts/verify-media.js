const assert=require('node:assert/strict');
const crypto=require('node:crypto');
module.exports=async function verify(a,b,email) {
  const source=a.window,recipient=b.window;
  const name='exchange-check.pdf';
  const buffer=Buffer.concat([Buffer.from('%PDF-1.5 synthetic offline sentinel'),crypto.randomBytes(734901)]);
  const expected=crypto.createHash('sha256').update(buffer).digest('hex');
  const click=(page,label)=>page.getByRole('button',{name:label,exact:true}).click();
  async function settings(page) {
    await page.getByRole('button',{name:new RegExp(email)}).click();
    await click(page,'Account settings');
  }
  try {
    await Promise.all([settings(source),settings(recipient)]);
    await source.getByLabel('Save local PDF').setInputFiles({name,mimeType:'application/pdf',buffer});
    await click(source,'Make PDF available');
    const storage=process.argv.includes('--storage');
    if (storage) {
      // Real Chromium ICE, restricted to relay candidates without TURN.
      for (const page of [source,recipient]) await page.evaluate(()=>{
        const Native=window.RTCPeerConnection;
        window.RTCPeerConnection=class extends Native {
          constructor(){super({iceTransportPolicy:'relay',iceServers:[]});}
        };
      });
    }
    const method=storage?'Storage':'WebRTC';
    await click(recipient,'Request PDF');
    await recipient.getByText('Verified '+method+' receipt · '+name).waitFor({timeout:80000});
    await recipient.reload();
    await settings(recipient);
    await recipient.context().setOffline(true);
    await recipient.evaluate(()=>{
      const create=URL.createObjectURL;
      URL.createObjectURL=blob=>{window.receivedBlob=blob;return create.call(URL,blob);};
      HTMLAnchorElement.prototype.click=()=>{};
    });
    await click(recipient,'Export plaintext PDF');
    await recipient.waitForFunction(()=>!!window.receivedBlob);
    const result=await recipient.evaluate(async()=>{
      const bytes=await window.receivedBlob.arrayBuffer();
      return {size:bytes.byteLength,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')};
    });
    assert.equal(result.hash,expected);
    assert.equal(result.size,buffer.length);
    const raw=await recipient.evaluate(async()=>{
      const account=localStorage.getItem('logit-profile-v1-guest-guest:activeAccountId');
      const read=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
      const db=await read(indexedDB.open('StudyTrackerDB-logit-profile-v1-guest-'+account));
      const rows=await read(db.transaction('workspaceVault').objectStore('workspaceVault').getAll());
      db.close();
      return rows.filter(r=>r.id.startsWith('asset:document:'));
    });
    assert.equal(raw.length,1);
    assert.ok(raw[0].ciphertext);
    assert.doesNotMatch(JSON.stringify(raw),/exchange-check|offline sentinel|JVBERi/);
    console.log(method+' receipt, reload, offline export, SHA-256 and encrypted PDF envelope passed',result.size);
  } catch (e) {
    for (const page of [source,recipient]) console.error((await page.locator('body').innerText()).slice(0,1500));
    throw e;
  }
};
