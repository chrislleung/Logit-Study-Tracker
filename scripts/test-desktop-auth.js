const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {createDesktopAuth} = require('../public/desktop-auth');
const directory = fs.mkdtempSync(path.join(os.tmpdir(),'logit-google-'));
const config = {url:'http://127.0.0.1:54321',anonKey:'fixture'};
let browser, exchanges=0,time=Date.now();
const key = crypto.randomBytes(32);
const storage = {
  isEncryptionAvailable:()=>true,
  encryptString(text){
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm',key,iv);
    return Buffer.concat([iv,cipher.update(text),cipher.final(),cipher.getAuthTag()]);
  },
  decryptString(data){
    const decipher = crypto.createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
    decipher.setAuthTag(data.subarray(-16));
    return Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]).toString();
  }
};
const code='code-fixture-123456789';
const options = {directory,config,storage,now:()=>time,currentSession:()=>null,
  openExternal:url=>{browser=new URL(url);},
  async request(url,options){
    exchanges++;
    assert.equal(url,config.url+'/auth/v1/token?grant_type=pkce');
    const body=JSON.parse(options.body);
    assert.equal(body.auth_code,code);
    assert.equal(crypto.createHash('sha256').update(body.code_verifier).digest('base64url'),browser.searchParams.get('code_challenge'));
    return {ok:true,json:async()=>({user:{id:'synthetic'},access_token:'fixture',provider_token:'discard'})};
  }};
let auth=createDesktopAuth(options);
async function main(){
  await auth.start();
  assert.equal(browser.pathname,'/auth/v1/authorize');
  const callback=browser.searchParams.get('redirect_to');
  const file=path.join(directory,'oauth-pending.bin');
  const snapshot=fs.readFileSync(file);
  assert.ok(!snapshot.includes('verifier'));
  const send = url => fetch(url,{headers:{Connection:'close'}}).then(r=>r.status);
  assert.equal(await send(callback+'x?code='+code),400);
  assert.equal(await send(callback+'?code=a'),400);
  assert.equal(await send(callback+'?code='+code+'&code='+code),400);
  auth.cancel();
  await assert.rejects(send(callback+'?code='+code));
  fs.writeFileSync(file,snapshot);
  auth=createDesktopAuth(options);
  await auth.resume();
  assert.equal(await send(callback+'?code='+code),200);
  assert.equal(auth.poll().session.provider_token,undefined);
  assert.ok(!fs.existsSync(file));
  await auth.start();
  assert.equal(await send(callback+'?code='+code),400);
  time+=301000;
  assert.equal(await send(browser.searchParams.get('redirect_to')+'?code='+code),400);
  assert.equal(exchanges,1);
  auth.cancel();
  let owner='first',returned='second',redirect;
  auth=createDesktopAuth({...options,currentSession:()=>({user:{id:owner},access_token:'test'}),
    async request(url){
      if (url.includes('identities/authorize')) {
        redirect=new URL(url).searchParams.get('redirect_to');
        return {ok:true,json:async()=>({url:'https://accounts.google.com/o/oauth2/v2/auth'})};
      }
      return {ok:true,json:async()=>({user:{id:returned,identities:[{provider:'google'}]},access_token:'test'})};
    }});
  await auth.start(true);
  assert.equal(await send(redirect+'?code='+code),400);
  assert.ok(auth.poll().error);
  returned='first';
  await auth.start(true);
  owner='changed';
  assert.equal(await send(redirect+'?code='+code),400);
  owner='first';
  await auth.start(true);
  assert.equal(await send(redirect+'?code='+code),200);
  assert.equal(auth.poll().linked,true);
  console.log('PASS simulated link, changed owner and mismatched provider identity rejection');
  console.log('PASS PKCE challenge, state, malformed/expired/replayed requests, cancellation and restored encrypted pending state');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  auth.cancel();fs.rmSync(directory,{recursive:true,force:true});
});
