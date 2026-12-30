// Synthetic files only. The temporary source and destination may be on different drives.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const open=require('../public/independent-files');
const folder=fs.mkdtempSync(path.join(os.tmpdir(),'logit-parts-test-'));
const destination=fs.mkdtempSync(path.resolve(__dirname,'../dist/parts-test-'));
const filePath=path.join(destination,'recovered.logit');
const dialog={showSaveDialog:async()=>({filePath})};
async function run() {
  const files=open(folder,dialog);
  const id=await files('begin');
  const block=crypto.randomBytes(1024*1024);
  const hash=crypto.createHash('sha256');
  for(let i=0;i<129;i++) {
    block.writeUInt32BE(i);
    hash.update(block);
    await files('append',id,block);
  }
  assert.deepEqual(await files('list'),[]);
  await files('publish',id);
  assert.equal(await files('size',id),129*1024*1024);
  assert.ok(await files('export',id));
  await assert.rejects(files('export',id),/new .logit/);
  const copied=crypto.createHash('sha256');
  for await (const part of fs.createReadStream(filePath)) copied.update(part);
  assert.equal(copied.digest('hex'),hash.digest('hex'));
  const cancelled=await files('begin');
  await files('abort',cancelled);
  const abandoned=await files('begin');
  await files('append',abandoned,block);
  const stat=fs.statfsSync;
  try {
    fs.statfsSync=()=>({bavail:0,bsize:4096});
    await assert.rejects(files('begin'),/Insufficient disk space/);
    await assert.rejects(files('append',abandoned,block),/Insufficient disk space/);
  } finally {fs.statfsSync=stat;}
  const reopened=open(folder,dialog);
  assert.deepEqual(fs.readdirSync(folder),[id+'.logit']);
  assert.deepEqual((await reopened('list')).map(c=>c.id),[id]);
  assert.equal((await reopened('read',id,128*1024*1024,4)).readUInt32BE(),128);
  assert.deepEqual(fs.readdirSync(destination),['recovered.logit']);
  console.log('PASS 129 MiB file, hash, no overwrite, simulated disk exhaustion, cancellation, interrupted cleanup and prior copy',
    path.parse(folder).root,'to',path.parse(destination).root);
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{
  for(const dir of [folder,destination]) fs.rmSync(dir,{recursive:true,force:true});
});
