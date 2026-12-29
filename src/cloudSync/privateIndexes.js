// The authenticated vault is the only durable payload. IndexedDB keeps lookup
// keys and opaque references to an in-process projection rebuilt on unlock.
const fields = ['id','stableId','semesterId','subjectId','deletedAt','workspaceId',
  'recordId','operationId','entity','status','nextAttemptAt','createdAt'];

export function installPrivateIndexes(db) {
  const entries = new Map();
  const current = new Map();
  let enabled = false;
  db.privateIndexes = {
    enable() { enabled=true; },
    clear() { entries.clear(); current.clear(); }
  };
  db.use({
    stack:'dbcore',level:-10,name:'Logit private projection',
    create(core) {
      return {...core,table(name) {
        const table=core.table(name);
        if (name==='workspaceVault') return table;
        const primary=table.schema.primaryKey.keyPath;
        function decode(row) {
          if (row == null || !enabled) return row;
          const source=entries.get(row.ref);
          if (!source || source.table!==name || source.id!==row[primary]) throw new Error('Workspace index expired. Reopen the workspace.');
          return {...window.structuredClone(source.value),[primary]:source.id};
        }
        return {...table,
          mutate(req) {
            if (!enabled || !req.values) return table.mutate(req);
            if (!req.trans.objectStoreNames.contains('workspaceVault')) throw new Error('Private writes require a vault transaction for '+name);
            const values=req.values.map(row=>{
              const ref=window.crypto.randomUUID();
              const index={ref};
              for (const field of fields) if (row[field]!=null) index[field]=row[field];
              entries.set(ref,{table:name,value:window.structuredClone(row)});
              return index;
            });
            req.trans.addEventListener('abort',()=>values.forEach(row=>entries.delete(row.ref)),{once:true});
            return table.mutate({...req,values}).then(result=>{
              values.forEach(({ref},i)=>{
                if (result.failures[i]) { entries.delete(ref); return; }
                const id=result.results[i];
                entries.get(ref).id=id;
                const key=JSON.stringify([name,id]);
                req.trans.addEventListener('complete',()=>{
                  entries.delete(current.get(key));
                  current.set(key,ref);
                },{once:true});
              });
              return result;
            });
          },
          get:req=>table.get(req).then(decode),
          getMany:req=>table.getMany(req).then(rows=>rows.map(decode)),
          query:req=>table.query(req).then(reply=>req.values ? {...reply,result:reply.result.map(decode)} : reply),
          openCursor:req=>table.openCursor(req).then(cursor=>{
            if (!cursor || !req.values || !enabled) return cursor;
            return new Proxy(cursor,{
              get(target,key) {
                if (key==='value') return decode(target.value);
                const value=target[key];
                return typeof value==='function' ? value.bind(target) : value;
              }
            });
          })
        };
      }};
    }
  });
}
