const fs=require('node:fs');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const valid=/^[a-f0-9-]{36}$/;
const maximum=1024*1024+64;
function space(folder,n) {
  const stat=fs.statfsSync(folder);
  if (stat.bavail*stat.bsize<n+64*1024*1024) throw Error('Insufficient disk space');
}
async function digest(file) {
  const hash=createHash('sha256');
  for await (const block of fs.createReadStream(file)) hash.update(block);
  return hash.digest('hex');
}
module.exports=function independentFiles(folder,dialog) {
  fs.mkdirSync(folder,{recursive:true});
  const target=id=>path.join(folder,id+'.logit');
  const temporary=id=>target(id)+'.partial';
  const pending=new Set();
  // Only this application's unpublished, randomly named staging files.
  for (const name of fs.readdirSync(folder)) {
    if (/^[a-f0-9-]{36}\.logit\.partial$/.test(name)) fs.unlinkSync(path.join(folder,name));
  }
  return async function archive(action,id,arg,length) {
    if (action==='list') return fs.readdirSync(folder).filter(n=>/^[a-f0-9-]{36}\.logit$/.test(n))
      .map(n=>({id:n.slice(0,36),created:fs.statSync(path.join(folder,n)).mtimeMs,parts:true}));
    if (action==='begin') {
      const key=randomUUID();
      space(folder,0);
      fs.writeFileSync(temporary(key),'',{flag:'wx'});
      pending.add(key);
      return key;
    }
    if (typeof id!=='string' || !valid.test(id)) throw Error('Invalid archive ID');
    const file=pending.has(id)?temporary(id):target(id);
    if (action==='size') return fs.statSync(file).size;
    if (action==='read') {
      if (!Number.isSafeInteger(arg) || arg<0 || !Number.isInteger(length) || length<1 || length>maximum) throw Error('Invalid range');
      const fd=fs.openSync(file,'r');
      try {
        const bytes=Buffer.alloc(length);
        if (fs.readSync(fd,bytes,0,length,arg)!==length) throw Error('Incomplete archive');
        return bytes;
      } finally {fs.closeSync(fd);}
    }
    if (action==='export' && !pending.has(id)) {
      const choice=await dialog.showSaveDialog({title:'Save encrypted Logit copy',defaultPath:path.basename(file),filters:[{name:'Logit archive',extensions:['logit']}]});
      if (choice.canceled) return false;
      const out=choice.filePath;
      if (!out.toLowerCase().endsWith('.logit') || fs.existsSync(out)) throw Error('Choose a new .logit file');
      space(path.dirname(out),fs.statSync(file).size);
      const stage=out+'.'+randomUUID()+'.partial';
      await fs.promises.copyFile(file,stage,fs.constants.COPYFILE_EXCL);
      try {
        if (await digest(file)!==await digest(stage)) throw Error('Copy verification failed');
        await fs.promises.link(stage,out);
      } finally {await fs.promises.unlink(stage);}
      return true;
    }
    if (!pending.has(id)) throw Error('No open archive');
    if (action==='append') {
      if (!(arg instanceof Uint8Array) || !arg.length || arg.length>maximum) throw Error('Invalid archive block');
      space(folder,arg.length);
      fs.appendFileSync(file,arg);
    } else if (action==='publish') {
      const fd=fs.openSync(file,'r+');
      try {fs.fsyncSync(fd);} finally {fs.closeSync(fd);}
      fs.linkSync(file,target(id));
      pending.delete(id);
      fs.unlinkSync(file);
    } else if (action==='abort') {
      fs.unlinkSync(file);
      pending.delete(id);
    } else throw Error('Unknown archive operation');
  };
};
