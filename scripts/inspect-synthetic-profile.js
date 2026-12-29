const fs=require('node:fs');
const path=require('node:path');
module.exports=function inspectClosedProfile(profile,markers) {
  if (!/^logit-(history|packaged-session)-/.test(path.basename(path.dirname(profile))) && !/^logit-sync-[ab]-/.test(path.basename(profile))) throw Error('Expected disposable test profile');
  const needles=markers.flatMap(marker=>['utf8','utf16le'].map(enc=>Buffer.from(marker,enc)));
  const overlap=Math.max(...needles.map(n=>n.length));
  const chunk=Buffer.alloc(1024*1024);
  for (const file of fs.readdirSync(profile,{recursive:true})) {
    const full=path.join(profile,file);
    if (!fs.lstatSync(full).isFile()) continue;
    const fd=fs.openSync(full,'r');
    try {
      let tail=Buffer.alloc(0);
      for (;;) {
        const length=fs.readSync(fd,chunk,0,chunk.length,null);
        if (!length) break;
        const block=Buffer.concat([tail,chunk.subarray(0,length)]);
        const match=needles.findIndex(value=>block.includes(value));
        if (match>=0) throw Error('Plaintext fixture '+Math.floor(match/2)+' in '+file);
        tail=block.subarray(-overlap);
      }
    } finally { fs.closeSync(fd); }
  }
  console.log('No UTF-8 or UTF-16 test sentinels found in closed account profile');
}
