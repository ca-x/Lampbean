import { createHash } from "crypto";
import type { Operations, Schemas } from "./generated-api";
import type { Connection } from "./model";
import * as s from "./service";
import { tr } from "./strings";

type Limits = s.GetResult<"/uploads/limits">;
type Session = Schemas["AccountUpload"];

export async function uploadLimits(conn:Connection) {
  try {
    const limits=await s.get("/uploads/limits",conn);
    if (!Number.isSafeInteger(limits.chunk_bytes) || limits.chunk_bytes<1 ||
        !Number.isSafeInteger(limits.max_book_bytes) || limits.max_book_bytes<1) throw new Error(tr("invalidUpload"));
    return limits;
  }
  catch (e) { if (e instanceof s.ApiError && e.statusCode===404) return null; throw e; }
}

export function uploadProgress(conn:Connection,name:string,phase:string,percent:number) {
  if (s.connection()!==conn) return;
  const key=phase==="checking"?"checkingFile":phase==="parsing"?"parsingFile":phase==="retrying"?"retryingFile":"sendingFile";
  s.status.set(tr(key,{name,percent}));
}

export async function sendPicked(file:File,name:string,conn:Connection,limits:Limits|null) {
  const size=file.size;
  if (limits && size>limits.max_book_bytes) throw new Error(tr("bookLimit",{limit:limits.max_book_bytes/1048576}));
  const headers={"Content-Type":"application/octet-stream"};
  if (!limits || size<=limits.chunk_bytes) {
    await s.request("/docs?name="+encodeURIComponent(name),{method:"POST",headers,body:file},conn);
    return;
  }
  const chunk=limits.chunk_bytes;
  function current() { if (s.connection()!==conn) throw new Error(tr("expired")); }
  const hash=createHash("sha256");
  const readSize=Math.min(chunk,256*1024);
  for (let at=0;at<size;at+=readSize) {
    current();uploadProgress(conn,name,"checking",Math.floor(at*100/size));
    hash.update(new Uint8Array(await file.slice(at,at+readSize).arrayBuffer()));
  }
  const body:Operations["beginAccountUpload"]["body"]={name,size,owner:conn.user.id,sha256:hash.digest("hex")};
  const begin=()=>s.api<Session>("/uploads","POST",body,conn);
  let path="";
  for (let attempt=0;;attempt++) {
    current();
    try {
      let session:Session;
      if (!path) session=await begin();
      else {
        try { session=await s.api<Session>(path,"GET",undefined,conn); }
        catch (e) { if (!(e instanceof s.ApiError) || e.statusCode!==404) throw e; current();session=await begin(); }
      }
      if (!session.id || session.chunk_bytes!==chunk) throw new Error(tr("invalidUpload"));
      path="/uploads/"+encodeURIComponent(session.id);
      let doc=session.doc_id;
      if (!doc) {
        let at=session.received;
        const valid=(value:number)=>Number.isSafeInteger(value) && value>=0 && value<=size && (value===size || value%chunk===0);
        if (!valid(at)) throw new Error(tr("invalidUpload"));
        while (at<size) {
          current();uploadProgress(conn,name,"uploading",Math.floor(at*100/size));
          const end=Math.min(size,at+chunk);
          const answer=await s.request(path+"/chunks/"+(at/chunk),{method:"PUT",headers,body:file.slice(at,end)},conn);
          const {received}=await answer.json();
          if (!valid(received) || received<end) throw new Error(tr("invalidUpload"));
          at=received;
        }
        current();uploadProgress(conn,name,"parsing",100);
        doc=(await s.api<{doc_id:string}>(path+"/finish","POST",undefined,conn)).doc_id;
      }
      if (!doc) throw new Error(tr("invalidUpload"));
      current();await s.api("/docs/"+encodeURIComponent(doc),"GET",undefined,conn);
      return;
    } catch (e) {
      current();
      const retry=s.isTransportFailure(e) || (e instanceof s.ApiError && (e.statusCode===404 || e.statusCode===408 || e.statusCode===429 || e.statusCode>=500));
      if (!retry || attempt>=2) throw e;
      uploadProgress(conn,name,"retrying",0);await new Promise(resolve=>setTimeout(resolve,350*2**attempt));
    }
  }
}
