// A library is identified by the API origin (IndexedDB's boundary) and owner.
let opening;
function database() {
  return opening ||= new Promise((resolve,reject) => {
    const req=indexedDB.open('lampbean-reader',1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('entries');req.result.createObjectStore('outbox',{keyPath:'op_id'});};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
async function request(store, mode, fn) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,mode), result=fn(tx.objectStore(store)); let value;
    result.onsuccess=()=>{value=result.result}; tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
  });
}
export const cached=key=>request('entries','readonly',s=>s.get(key));
export const remember=(key,value)=>request('entries','readwrite',s=>s.put(value,key));
export async function enqueue(op) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('outbox','readwrite'),store=tx.objectStore('outbox');
    store.getAll().onsuccess=e=>{
      const prior=e.target.result.filter(x=>x.owner===op.owner&&x.doc_id===op.doc_id&&x.entity===op.entity&&x.id===op.id).sort((a,b)=>a.created-b.created).at(-1);
      if(prior){op.after=prior.op_id;op.created=Math.max(op.created,prior.created+1);}
      store.put(op);
    };
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
  });
}
export const changes=async owner=>(await request('outbox','readonly',s=>s.getAll())).filter(x=>x.owner===owner).sort((a,b)=>a.created-b.created);
export async function acknowledge(op,receipt) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('outbox','readwrite'),store=tx.objectStore('outbox');
    store.getAll().onsuccess=e=>{
      for(const next of e.target.result.filter(row=>row.after===op.op_id)){
        delete next.after;next.base_seq=receipt.seq;next.id=receipt.id;
        if(next.entity==='annotation')next.data.id=receipt.id;
        store.put(next);
      }
      store.delete(op.op_id);
    };
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
  });
}

export const activeOwner=()=>cached('@owner');
export const setOwner=id=>remember('@owner',id);

// Seed the same responses as the worker on the first visit, before it controls this tab.
export async function rememberSession(status, user) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('entries','readwrite'), entries=tx.objectStore('entries');
    const body=value=>new Blob([JSON.stringify(value)],{type:'application/json'});
    entries.put(body(status),'@status');
    if(user){
      entries.put(user.id,'@owner');
      entries.put(body(user),user.id+'/http//api/v1/me');
    }
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}

// A signed-out browser must not reopen the previous reader from its offline cache.
// Pending writes stay scoped to their author and can replay after that author signs in.
export async function signOut() {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('entries','readwrite');
    const entries=tx.objectStore('entries');
    const status=entries.get('@status');
    status.onsuccess=()=>{
      entries.clear();
      if(status.result)entries.put(status.result,'@status');
    };
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error);
  });
}
