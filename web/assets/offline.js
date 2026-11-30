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
// Check legacy saves during shell upgrades without loading private book blobs.
export async function hasSavedPdf() {
  const db = await database();
  return new Promise((resolve, reject) => {
    const req = db.transaction('entries').objectStore('entries').openKeyCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor || /^[^/]+\/[^/]+\/file$/.test(cursor.key)) resolve(!!cursor);
      else cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}
export async function enqueue(op, positionKey) {
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['outbox','entries'],'readwrite'),store=tx.objectStore('outbox'),entries=tx.objectStore('entries');
    entries.get('@owner').onsuccess=event=>{
      if(event.target.result!==op.owner){tx.abort();return;}
      if(positionKey)entries.put(op.data,positionKey);
      store.getAll().onsuccess=e=>{
        const prior=e.target.result.filter(x=>x.owner===op.owner&&x.doc_id===op.doc_id&&x.entity===op.entity&&x.id===op.id).sort((a,b)=>a.created-b.created).at(-1);
        if(prior){op.after=prior.op_id;op.created=Math.max(op.created,prior.created+1);}
        store.put(op);
      };
    };
    tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error || new DOMException('Library session changed','AbortError'));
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

// Read the account and logout generation in the same transaction as each private cache operation.
async function scopedEntries(mode, operation) {
  const db = await database();
  return new Promise((resolve,reject) => {
    const tx = db.transaction('entries', mode), entries = tx.objectStore('entries');
    const owner = entries.get('@owner'), generation = entries.get('@session-generation');
    let result;
    generation.onsuccess = () => { result = operation(entries, {owner:owner.result, generation:generation.result || 0}); };
    tx.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

export const shelfSession = () => scopedEntries('readonly', (_, scope) => scope);
const sameSession = (a, b) => a && a.owner === b.owner && a.generation === b.generation;

function adoptOwner(entries, current, owner) {
  if (owner === current.owner) return;
  entries.put(owner, '@owner');
  entries.put(current.generation + 1, '@session-generation');
}

// The worker may already have applied this same /me response.
export function readerSession(expected, owner) {
  return scopedEntries('readwrite', (entries, current) => {
    if (!sameSession(expected, current)) {
      if (current.owner === owner && expected.owner !== owner && current.generation === expected.generation + 1) return current;
      return null;
    }
    adoptOwner(entries, current, owner);
    return {owner, generation:current.generation + Number(current.owner !== owner)};
  });
}

export async function readerEntry(scope, mode, operation) {
  const stale = Symbol();
  const result = await scopedEntries(mode, (entries, current) =>
    sameSession(scope, current) ? operation(entries) : stale);
  if (result === stale) throw new DOMException('Library session changed', 'AbortError');
  return result;
}

export function cachedShelf(scope, resource) {
  return scopedEntries('readonly', (entries, current) => {
    if (current.owner && sameSession(scope, current)) return entries.get(current.owner + '/http/' + resource);
  });
}

export function saveShelf(scope, resource, body, authenticatedOwner) {
  return scopedEntries('readwrite', (entries, current) => {
    if (!sameSession(scope, current)) return;
    const owner = authenticatedOwner || current.owner;
    if (!owner) return;
    if (authenticatedOwner) adoptOwner(entries, current, owner);
    entries.put(body, owner + '/http/' + resource);
  });
}

// Seed the same responses as the worker on the first visit, before it controls this tab.
export function rememberSession(status, user, expected) {
  return scopedEntries('readwrite', (entries, current) => {
    if (expected && !sameSession(expected, current)) return;
    const body = value => new Blob([JSON.stringify(value)], {type:'application/json'});
    entries.put(body(status), '@status');
    if (user) {
      adoptOwner(entries, current, user.id);
      entries.put(body(user), user.id + '/http//api/v1/me');
    }
  });
}

// The generation also invalidates responses which started before this logout and finished afterwards.
export function signOut(expected, revokeOnReconnect = false) {
  return scopedEntries('readwrite', (entries, current) => {
    if (expected && !sameSession(expected, current)) return;
    if (!current.owner && current.generation) return true;
    const status = entries.get('@status');
    status.onsuccess = () => {
      entries.clear();
      entries.put(current.generation + 1, '@session-generation');
      if (revokeOnReconnect && current.owner) entries.put(current.owner, '@pending-logout');
      if (status.result) entries.put(status.result, '@status');
    };
    return true;
  });
}
