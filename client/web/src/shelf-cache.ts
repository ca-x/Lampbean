import { Storage } from "nsh";
import type { Schemas } from "./generated-api";
import type { Book, User } from "./model";

// No tokens, passwords, cover bytes or book content belong in NSH preferences.
const root = (origin: string) => "lampbean.shelf.v1." + encodeURIComponent(origin);
export const ownerKey = (origin: string) => root(origin) + ".owner";
const libraryKey = (origin: string, id: string) => root(origin) + ".user." + encodeURIComponent(id);
const signedOut = "!signed-out";
interface Snapshot { user: User; local: boolean; books: Book[]; updated: number; folders?: Schemas["Folder"][] }
let pending: Promise<unknown> = Promise.resolve();
function ordered<T>(work: () => Promise<T>): Promise<T> {
  const result = pending.then(work, work);
  pending = result.catch(() => {});
  return result;
}
export function isSignedOut(origin: string) {
  return Storage.getItem(ownerKey(origin)).then(v => v === signedOut);
}
async function read(origin:string, owner:string): Promise<Snapshot | null> {
  const raw = await Storage.getItem(libraryKey(origin, owner));
  if (!raw) return null;
  try {
    const data: Snapshot = JSON.parse(raw);
    return data.user?.id === owner && Array.isArray(data.books) ? data : null;
  } catch { return null; }
}
export function active(origin: string) {
  return ordered(async () => {
    const id = await Storage.getItem(ownerKey(origin));
    if (!id || id === signedOut) return null;
    const snapshot = await read(origin, id);
    return await Storage.getItem(ownerKey(origin)) === id ? snapshot : null;
  });
}
export function rememberUser(origin:string, user:User, local:boolean) {
  return ordered(async () => {
    const key = ownerKey(origin), prior = await Storage.getItem(key);
    const same = prior === user.id ? await read(origin, user.id) : null;
    if (prior && prior !== user.id && prior !== signedOut) {
      await Storage.removeItem(key);
      await Storage.removeItem(libraryKey(origin, prior));
    }
    const {id, name, role, tz, locale, quota_bytes, disabled} = user;
    const data:Snapshot = {user:{id,name,role,tz,locale,quota_bytes,disabled}, local,
      books:same?.books ?? [], updated:same?.updated ?? 0, folders:same?.folders};
    await Storage.setItem(libraryKey(origin, id), JSON.stringify(data));
    await Storage.setItem(key, id);
  });
}
export function rememberBooks(origin:string, id:string, books:Book[], updated:number) {
  return ordered(async () => {
    if (await Storage.getItem(ownerKey(origin)) !== id) return;
    const old = await read(origin,id);
    if (old) await Storage.setItem(libraryKey(origin,id),JSON.stringify({...old, books, updated}));
  });
}
export function forget(origin:string, explicit = false) {
  return ordered(async () => {
    const key = ownerKey(origin), id = await Storage.getItem(key);
    if (explicit) await Storage.setItem(key, signedOut);
    else if (id !== signedOut) await Storage.removeItem(key);
    if (id && id !== signedOut) await Storage.removeItem(libraryKey(origin,id));
  });
}

export function rememberFolders(origin:string, id:string, folders:Schemas["Folder"][]) {
  return ordered(async () => {
    if (await Storage.getItem(ownerKey(origin)) !== id) return;
    const old = await read(origin,id);
    if (old) await Storage.setItem(libraryKey(origin,id), JSON.stringify({...old, folders}));
  });
}
