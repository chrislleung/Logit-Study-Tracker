module.exports=function register({app,fs,path,safeStorage,privateHandler,authConfig,readSecureSession,
  workspaceKeyPath,rememberAddress,clearSecureSession,origin}) {
  const file=()=>path.join(app.getPath('userData'),'logit-removal.bin');
  function save(value) {
    const tmp=file()+'.tmp';
    fs.writeFileSync(tmp,safeStorage.encryptString(JSON.stringify(value)),{mode:0o600,flush:true});
    fs.renameSync(tmp,file());
  }
  function read() {
    if (!fs.existsSync(file())) return null;
    const job=JSON.parse(safeStorage.decryptString(fs.readFileSync(file())));
    if (job.origin!==origin() || job.server!==authConfig()?.url) throw Error('Open the original Logit installation to finish removal');
    return job;
  }
  const remove=()=>fs.rmSync(file(),{force:true});
  async function verify(job,request) {
    const session=readSecureSession();
    const config=authConfig();
    if (!job.account || session?.user?.id!==job.account || session.workspaceId!==job.workspace)
      throw Error('Session changed');
    const rpc=request?'request_account_deletion':'deletion_status';
    const response=await fetch(config.url+'/rest/v1/rpc/logit_'+rpc,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),body:'{}',
      headers:{apikey:config.anonKey,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'}
    });
    if (!response.ok) {
      if (request && [400,401,403].includes(response.status)) remove();
      throw Error('Cannot verify deletion. A recent sign-in is required.');
    }
    const deadline=await response.json();
    if (!request && deadline===null) { remove();return null; }
    if (typeof deadline!=='string' || !Number.isFinite(Date.parse(deadline))) throw Error('Invalid deadline');
    job.deadline=deadline;
    save(job);
    return job;
  }
  let busy=false;
  privateHandler('account-removal',async(action,account)=>{
    if (busy) throw Error('Removal in progress');
    busy=true;
    try {
      let job=read();
      if (action==='schedule') {
        const session=readSecureSession();
        if (job || !account || account!==session?.user?.id || !session.workspaceId) throw Error('Check the active workspace');
        job={account,email:session.user.email,workspace:session.workspaceId,origin:origin(),server:authConfig().url};
        save(job);
        job=await verify(job,true);
      } else if (action==='defer') {
        if (!job || job.deadline) throw Error('Cannot defer confirmed removal');
        const current=readSecureSession();
        if (current && current.user.id!==job.account) throw Error('Session changed');
        clearSecureSession();
        remove();
        return;
      } else if (action==='finish') {
        if (!job?.deadline || job.account!==account) throw Error('Confirmation required');
        const current=readSecureSession();
        if (current && current.user.id!==job.account) throw Error('Session changed');
        rememberAddress(job.email,false);
        fs.rmSync(workspaceKeyPath(account),{force:true});
        clearSecureSession();
        remove();
        return;
      } else if (action==='resume') {
        if (job && !job.deadline) job=await verify(job,false);
      } else throw Error('Unknown removal action');
      return job && {account:job.account,workspace:job.workspace,deadline:job.deadline};
    } finally {busy=false;}
  });
};
