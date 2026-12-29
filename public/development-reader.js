function readSettings() {
  const settings={};
  for (const suffix of ['Color','Accent','Bg','Text','DailyGoal','GoalColor','LeftGif','RightGif','GifSize','GifSpacing']) {
    const key='studyTracker'+suffix;
    const value=localStorage.getItem(key);
    if (value!==null) settings[key]=value;
  }
  return settings;
}

async function readGuest(settings) {
  const dbs=(await indexedDB.databases()).filter(d=>/^StudyTrackerDB(?:-logit-profile-v1-[\w-]+-guest)?$/.test(d.name));
  const request=req=>new Promise((resolve,reject)=>{
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  const result=[];
  for (const {name,version} of dbs) {
    if (![10,20,30,40,50].includes(version)) throw Error();
    const opening=indexedDB.open(name);
    opening.onupgradeneeded=()=>opening.transaction.abort();
    const db=await request(opening);
    try {
    if (db.version!==version) throw Error();
    const tables=['semesters','subjects','sessions','assessments','gradeEntries'];
    const tx=db.transaction(tables,'readonly');
    const entities=Object.fromEntries(await Promise.all(tables.map(async key=>{
      const store=tx.objectStore(key);
      if (store.keyPath!=='id' || await request(store.count())>100000) throw Error();
      return [key,await request(store.getAll())];
    })));

    result.push({name,version:version/10,entities,settings});
    } finally { db.close(); }
  }
  if (!result.length) throw Error();
  return JSON.stringify(result,(key,v)=>{
    if (['__proto__','constructor','prototype','_sync','_expired'].includes(key) ||
        /^(?:password|idToken|authSession|sessionToken|privateKey|token|accessToken|refreshToken|providerToken|providerRefreshToken|serviceRoleKey|apiKey|encryptionKey|workspaceKey|offlineWrap|filePath|localPath|secret|credentials|authorization)$/i.test(key.replace(/[-_]/g,'')))
      return undefined;
    if (v && typeof v==='object' && !Array.isArray(v) && Object.getPrototypeOf(v)!==Object.prototype) throw Error();
    return v;
  });
}


module.exports={readSettings,readGuest};
