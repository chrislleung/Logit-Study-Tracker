const assert=require('node:assert/strict');
const crypto=require('node:crypto');
module.exports=async function verify(a,b,email,restart) {
  const source=a.window;
  let recipient=b.window;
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
    const turn=process.argv.includes('--turn');
    if (turn) {
      await source.getByText('Optional TURN relay').click();
      await source.getByLabel('TURN address').fill('turns:127.0.0.1:53491?transport=tcp');
      await source.getByLabel('Relay username').fill('synthetic-relay-user');
      await source.getByLabel('Relay password').fill('synthetic-relay-password');
      await click(source,'Save relay');
      await source.getByText('Relay saved for new connections.').waitFor();
      await source.reload();
      await settings(source);
      await source.getByText('Optional TURN relay').click();
      await source.getByText('turns:127.0.0.1:53491?transport=tcp',{exact:true}).waitFor();
      await source.evaluate(()=>{
        const Native=window.RTCPeerConnection;
        window.RTCPeerConnection=class extends Native {
          constructor(config) {
            super(config);
            window.hasRelay=config.iceServers.some(item=>item.username==='synthetic-relay-user' &&
              item.credential==='synthetic-relay-password' && item.urls==='turns:127.0.0.1:53491?transport=tcp');
          }
        };
      });
    }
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
    const interrupt=process.argv.includes('--interrupt');
    const method=storage || interrupt?'Storage':'WebRTC';
    if (process.argv.includes('--attachments')) {
      const upload=(p,name)=>p.getByLabel('Save attachment',{exact:true}).setInputFiles({
        name:name+'.txt',mimeType:'text/plain',buffer:Buffer.from('private academic attachment '+name)
      });
      await source.getByLabel('Attach to class').selectOption('subject-device-a');
      await upload(source,'course-material');
      await click(source,'Make attachment available');
      await click(recipient,'Request attachment');
      await recipient.getByText('Verified '+method+' receipt · course-material.txt').waitFor({timeout:80000});
      await recipient.getByText('Class · device-a subject',{exact:true}).waitFor();
      async function edit(p,name) {
        await p.getByLabel('Document version').selectOption({index:1});
        await upload(p,name);
        const line=p.getByText(new RegExp('^'+name+'[.]txt ')).first();
        await line.getByRole('button',{name:'Make attachment available'}).click();
      }
      await Promise.all([edit(source,'revision-one'),edit(recipient,'revision-two')]);
      await click(recipient,'Request attachment');
      await recipient.getByText('Verified '+method+' receipt · revision-one.txt').waitFor({timeout:80000});
      await recipient.getByText(/^revision-one[.]txt /).first().getByRole('button',{name:'Prefer this version'}).click();
      await recipient.getByText('Preferred on this device').waitFor();
      await recipient.reload();
      await settings(recipient);
      await recipient.getByText('Preferred on this device').waitFor();
      assert.equal(await recipient.getByText('Class · device-a subject',{exact:true}).count(),3);
      assert.equal(await recipient.getByText('Export plaintext attachment',{exact:true}).count(),3);
      console.log('PASS encrypted attachment, stable class link, independent revisions and persistent local preference');
      return;
    }
    if (process.argv.includes('--images')) {
      const png=await source.evaluate(()=>{
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=4;
        canvas.getContext('2d').fillRect(0,0,3,3);
        return canvas.toDataURL();
      });
      await source.getByLabel('Profile photo',{exact:true}).setInputFiles({name:'photo.png',mimeType:'image/png',buffer:Buffer.from(png.split(',')[1],'base64')});
      await recipient.getByAltText('Profile',{exact:true}).waitFor({timeout:55000});
      assert.equal(await recipient.getByAltText('Profile',{exact:true}).getAttribute('src'),png);
      await source.getByRole('button',{name:new RegExp(email)}).click();
      await source.getByText('Tracker',{exact:true}).click();
      await source.getByRole('button',{name:'⚙️'}).click();
      const gif='R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
      await source.getByLabel('Upload Left GIF').setInputFiles({name:'left.gif',mimeType:'image/gif',buffer:Buffer.from(gif,'base64')});
      await recipient.getByText(/Verified .* receipt · left.gif/).waitFor({timeout:55000});
      await recipient.reload();
      await settings(recipient);
      assert.equal(await recipient.getByAltText('Profile',{exact:true}).getAttribute('src'),png);
      await click(recipient,'Sync Center and deleted records');
      await recipient.getByText(/Media versions/).click();
      assert.equal(await recipient.getByAltText('left.gif').getAttribute('src'),'data:image/gif;base64,'+gif);
      await click(recipient,'Back');
      const change=async(page,color)=>{
        const next=await page.evaluate(color=>{
          const canvas=document.createElement('canvas');
          canvas.width=canvas.height=4;
          const ctx=canvas.getContext('2d');
          ctx.fillStyle=color;ctx.fillRect(0,0,4,4);
          return canvas.toDataURL();
        },color);
        await page.getByLabel('Profile photo',{exact:true}).setInputFiles({name:'edited.png',mimeType:'image/png',buffer:Buffer.from(next.split(',')[1],'base64')});
        return next;
      };
      await source.reload();
      await settings(source);
      await recipient.getByLabel('Profile photo',{exact:true}).waitFor({state:'attached'});
      const [red,blue]=await Promise.all([change(source,'red'),change(recipient,'blue')]);
      await recipient.getByText(/Verified .* receipt · portrait.png/).waitFor({timeout:60000});
      assert.equal(await recipient.getByAltText('Profile',{exact:true}).getAttribute('src'),blue);
      await click(recipient,'Sync Center and deleted records');
      await recipient.getByText(/Media versions/).click();
      const versions=recipient.getByAltText('portrait.png');
      const urls=await versions.evaluateAll(items=>items.map(i=>i.src));
      assert.ok([png,blue,red].every(url=>urls.includes(url)));
      await versions.nth(urls.indexOf(red)).locator('..').getByRole('button',{name:'Use this version'}).click();
      await recipient.getByText('Local version selected.').waitFor();
      await recipient.reload();
      await settings(recipient);
      assert.equal(await recipient.getByAltText('Profile',{exact:true}).getAttribute('src'),red);
      console.log('Automatic portrait and GIF receipt, simultaneous image edits, retained versions, selection and reload passed');
      return;
    }
    await source.getByLabel('Save local PDF').setInputFiles({name,mimeType:'application/pdf',buffer});
    await click(source,'Make PDF available');
    if (interrupt) {
      await source.evaluate(()=>{
        const send=RTCDataChannel.prototype.send;
        let total=0;
        RTCDataChannel.prototype.send=function(chunk) {
          if (total>=131072) {
            window.clippedBytes=total;
            this.close();
            throw Error('Synthetic interruption');
          }
          total+=chunk.byteLength;
          return send.call(this,chunk);
        };
      });
      await recipient.route('**/functions/v1/logit-media?*operation=download',route=>route.abort('internetdisconnected'));
    }
    if (process.argv.includes('--queue')) {
      await recipient.getByRole('button',{name:'Request PDF'}).waitFor();
      await source.context().setOffline(true);
      await recipient.waitForTimeout(27000);
      await click(recipient,'Request PDF');
      await recipient.getByText('Cancel transfer',{exact:true}).waitFor();
      await click(recipient,'Cancel transfer');
      await recipient.getByRole('button',{name:'Cancel transfer'}).waitFor({state:'hidden'});
      await click(recipient,'Request PDF');
      await recipient.getByText('Cancel transfer',{exact:true}).waitFor();
      await recipient.getByText(/Waiting for source/).waitFor();
      recipient=await restart();
      await settings(recipient);
      await recipient.getByText('Cancel transfer',{exact:true}).waitFor();
      await source.context().setOffline(false);
      console.log('Cancelled, requeued, reloaded while source offline, then reconnected');
    } else await click(recipient,'Request PDF');
    if (interrupt) {
      await source.getByText(/Awaiting verified receipt/).waitFor({timeout:50000});
      assert.equal(await source.evaluate(()=>window.clippedBytes),131072);
      assert.equal(await recipient.getByRole('button',{name:'Export plaintext PDF'}).count(),0);
      await source.context().setOffline(true);
      recipient=await restart();
      await settings(recipient);
      console.log('PASS stopped partial channel, disconnected source and restarted before Storage receipt');
    }
    await recipient.getByText('Verified '+method+' receipt · '+name).waitFor({timeout:80000});
    if (turn) {
      assert.equal(await source.evaluate(()=>window.hasRelay),true);
      await click(source,'Remove relay');
      await source.getByText('Relay removed for new connections.').waitFor();
      console.log('PASS encrypted relay configuration, reload, ICE constructor and removal');
    }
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
    for (const page of [source,recipient]) console.error((await page.locator('body').innerText()).slice(1100,1800));
    throw e;
  }
};
