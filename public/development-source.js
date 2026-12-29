const { app, BrowserWindow, dialog, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');

const directory = 'http_localhost_3000.indexeddb.leveldb';
const origin = 'http://localhost:3000/';
const readerFlag = '--logit-snapshot-reader';
const max = 128 * 1024 * 1024;

function space(root, bytes) {
  const {bavail,bsize} = fs.statfsSync(root);
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bavail*bsize < bytes*4 + 64*1024*1024)
    throw new Error('Insufficient free space for import and recovery copy');
}

// FileShare.None prevents LevelDB opening its LOCK while either store is copied.
// Never create a missing source lock. Only known LevelDB files may be copied.
const copyScript = String.raw`
$ErrorActionPreference = 'Stop'
$locks = @()
try {
  $acl = New-Object Security.AccessControl.DirectorySecurity
  $acl.SetAccessRuleProtection($true,$false)
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
  $rule = New-Object Security.AccessControl.FileSystemAccessRule($user,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  $acl.AddAccessRule($rule)
  Set-Acl -LiteralPath $env:LOGIT_TO -AclObject $acl
  $total = 0
  foreach ($relative in ($env:LOGIT_STORES | ConvertFrom-Json)) {
    $dir = Join-Path $env:LOGIT_FROM $relative
    $to = Join-Path $env:LOGIT_TO $relative
    $lock = Join-Path $dir 'LOCK'
    if ((Get-Item -LiteralPath $lock).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Link' }
    $locks += [IO.File]::Open($lock,'Open','Read','None')
    [IO.Directory]::CreateDirectory($to) | Out-Null
    foreach ($file in Get-ChildItem -Force -LiteralPath $dir) {
      if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint -or $file.PSIsContainer) { throw 'Unsafe file' }
      if ($file.Name -in 'LOCK','LOG','LOG.old') { continue }
      if ($file.Name -notmatch '^(CURRENT|MANIFEST-\d+|\d+\.(log|ldb|sst))$') { throw 'Unsupported file' }
      $total += $file.Length
      if ($total -gt 128MB) { throw 'Size' }
      [IO.File]::Copy($file.FullName,(Join-Path $to $file.Name),$false)
    }
  }
} finally { foreach ($handle in $locks) { $handle.Dispose() } }
`;

function recognized(root) {
  try {
    if (!/^[a-z]:\\/i.test(root)) return false;
    const db = path.join(root,'IndexedDB',directory);
    for (let p=db; p!==path.dirname(p); p=path.dirname(p))
      if (!fs.lstatSync(p).isDirectory()) return false;
    return ['CURRENT','LOCK'].every(name=>fs.lstatSync(path.join(db,name)).isFile()) &&
      !fs.existsSync(db.replace(/leveldb$/,'blob'));
  } catch { return false; }
}

async function snapshot(root) {
  if (!recognized(root)) throw new Error('Select the closed Electron profile containing localhost:3000 IndexedDB');
  const stores = [path.join('IndexedDB',directory)];
  const local = path.join(root,'Local Storage','leveldb');
  const shared=fs.realpathSync(root).toLowerCase()===fs.realpathSync(app.getPath('userData')).toLowerCase();
  if (fs.existsSync(local) && !shared) {
    if (![local,path.dirname(local)].every(p=>fs.lstatSync(p).isDirectory())) throw new Error('Linked storage is unsupported');
    stores.push(path.join('Local Storage','leveldb'));
  }

  const parent=path.join(app.getPath('userData'),'development-snapshots');
  fs.mkdirSync(parent,{recursive:true});
  if (!fs.lstatSync(parent).isDirectory()) throw Error('Unsafe staging folder');
  space(parent,max);
  const tmp = fs.mkdtempSync(path.join(parent,'snapshot-'));
  try {
    try {
      await promisify(execFile)(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
        ['-NoProfile','-NonInteractive','-Command',copyScript],{
          windowsHide:true,timeout:30000,env:{...process.env,LOGIT_FROM:root,LOGIT_TO:tmp,LOGIT_STORES:JSON.stringify(stores)}
        });
    } catch { throw new Error('Close development Logit and retry. Direct import requires unlinked Windows stores and at most 128 MiB. Otherwise use JSON.'); }
    const args = [...(app.isPackaged ? [] : [app.getAppPath()]),readerFlag,'--user-data-dir='+tmp,'--disable-gpu'];
    let stdout;
    try {
      ({stdout}=await promisify(execFile)(process.execPath,args,{windowsHide:true,timeout:45000,maxBuffer:48*1024*1024}));
      const data=JSON.parse(Buffer.from(stdout.split('LOGIT_RESULT:')[1].trim(),'base64').toString());
      const preferences=shared ? await readSharedSettings() : null;
      for (const db of data) {
        db.namespace=createHash('sha256').update(fs.realpathSync(root).toLowerCase()+'/'+db.name).digest('hex');
        if (shared) db.settings=preferences;
      }
      return data;
    } catch { throw new Error('No readable supported Logit guest database. Use a Logit JSON export.'); }
  } finally {
    await fs.promises.rm(tmp,{recursive:true,force:true,maxRetries:8,retryDelay:150});
  }
}

// Runs only against a disposable copy. No source code, preload, cookies,
// service workers or network responses are loaded into this origin.
function readSettings() {
  const settings={};
  for (const suffix of ['Color','Accent','Bg','Text','DailyGoal','GoalColor','LeftGif','RightGif','GifSize','GifSpacing']) {
    const key='studyTracker'+suffix;
    const value=localStorage.getItem(key);
    if (value!==null) settings[key]=value;
  }
  return settings;
}

// A shared Electron userData root already has Local Storage open. Read only
// the development origin's preference allowlist through that Chromium session.
async function readSharedSettings() {
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  try {
    const html='<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'">';
    await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html),{baseURLForDataURL:origin});
    return await win.webContents.executeJavaScript('('+readSettings.toString()+')()');
  } finally { win.destroy(); }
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
    const db=await request(indexedDB.open(name));
    const tables=['semesters','subjects','sessions','assessments','gradeEntries'];
    const tx=db.transaction(tables,'readonly');
    const entities=Object.fromEntries(await Promise.all(tables.map(async key=>{
      const store=tx.objectStore(key);
      if (store.keyPath!=='id' || await request(store.count())>100000) throw Error();
      return [key,await request(store.getAll())];
    })));
    db.close();
    result.push({name,version:version/10,entities,settings});
  }
  if (!result.length) throw Error();
  return JSON.stringify(result,(key,v)=>{
    if (['__proto__','constructor','prototype','_sync','_expired'].includes(key) ||
        /^(?:password|token|accessToken|refreshToken|providerToken|providerRefreshToken|serviceRoleKey|apiKey|encryptionKey|workspaceKey|offlineWrap|filePath|localPath|secret|credentials|authorization)$/i.test(key.replace(/[-_]/g,'')))
      return undefined;
    if (v && typeof v==='object' && !Array.isArray(v) && Object.getPrototypeOf(v)!==Object.prototype) throw Error();
    return v;
  });
}

async function runReader() {
  const root=app.getPath('userData');
  if (!process.argv.includes('--user-data-dir='+root) || path.basename(path.dirname(root))!=='development-snapshots' ||
      !/^snapshot-[A-Za-z0-9]{6}$/.test(path.basename(root))) throw Error('Expected a disposable snapshot');
  const ses=session.defaultSession;
  ses.webRequest.onBeforeRequest((details,callback)=>callback({cancel:details.url!==origin}));
  ses.protocol.handle('http',()=>new Response('<!doctype html>',{headers:{'Content-Type':'text/html','Content-Security-Policy':"default-src 'none'"}}));
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  await win.loadURL(origin);
  const json=await win.webContents.executeJavaScript('('+readGuest.toString()+')(('+readSettings.toString()+')())');
  if (Buffer.byteLength(json)>32*1024*1024) throw Error();
  process.stdout.write('LOGIT_RESULT:'+Buffer.from(json).toString('base64')+'\n',()=>app.exit());
}

async function cleanup() {
  const parent=path.join(app.getPath('userData'),'development-snapshots');
  if (!fs.existsSync(parent) || !fs.lstatSync(parent).isDirectory()) return;
  for (const entry of await fs.promises.readdir(parent,{withFileTypes:true})) {
    if (entry.isDirectory() && /^snapshot-[a-zA-Z0-9]{6}$/.test(entry.name))
      await fs.promises.rm(path.join(parent,entry.name),{recursive:true,force:true,maxRetries:4});
  }
}

function register(handle,test) {
  const roots=new Map();
  let busy=false;
  handle('development-list',()=>{
    roots.clear();
    const base=test ? process.env.LOGIT_FIXTURES : app.getPath('appData');
    if (base) for (const name of ['logit','study-tracker']) {
      const root=path.join(base,name);
      if (recognized(root)) roots.set(name,root);
    }
    return [...roots.keys()];
  });
  handle('development-space',bytes=>space(app.getPath('userData'),bytes));
  handle('development-read',async name=>{
    if (busy) throw Error('Snapshot already in progress');
    busy=true;
    try {
      let root=roots.get(name);
      if (name===null) {
        const selection=await dialog.showOpenDialog({title:'Select closed Logit development profile',properties:['openDirectory']});
        if (selection.canceled) return null;
        root=selection.filePaths[0];
      }
      if (!root) throw Error('Unknown profile');
      return await snapshot(root);
    } finally { busy=false; }
  });
}
module.exports={cleanup,register,runReader,reader:process.argv.includes(readerFlag)};
