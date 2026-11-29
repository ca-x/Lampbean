import { signal, Storage, WebView } from "nsh";
import { tr } from "./web/src/strings";

interface Cleanup {
  id: number;
  origin: string;
  finish: (revoked: boolean, error?: Error) => void;
}
const cleanupRequest = signal<Cleanup | null>(null);
const pendingKey = (origin: string) => "lampbean.reader-logout." + encodeURIComponent(origin);
let sequence = 0;
let queue = Promise.resolve();

function ordered(work: () => Promise<void>) {
  const next = queue.then(work);
  queue = next.catch(() => {});
  return next;
}

// The reader's cache and HttpOnly cookie live in the WebView's data store.
// Loading an HTML string with the library's base URL lets us erase the
// offline identity even when no page or script can be downloaded.
function cleanupHtml(request: Cleanup) {
  return `<!doctype html><meta charset="utf-8"><script>
    (async () => {
      function reply(result) { window.nsh.postMessage(${request.id} + ":" + result); }
      try {
        if (location.origin !== ${JSON.stringify(request.origin)}) throw Error("Unexpected reader origin");
        localStorage.removeItem("lampbean.last-owner");
        await new Promise((resolve, reject) => {
          const open = indexedDB.open("lampbean-reader");
          let absent = false;
          // Opening an absent database would otherwise create an empty v1
          // database and prevent the reader from creating its stores later.
          open.onupgradeneeded = () => { absent = true; open.transaction.abort(); };
          open.onerror = () => absent ? resolve() : reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains("entries")) { db.close(); resolve(); return; }
            const tx = db.transaction("entries", "readwrite");
            tx.objectStore("entries").clear();
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onabort = () => { db.close(); reject(tx.error); };
          };
        });
      } catch { reply("error"); return; }
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 4000);
      try {
        const res = await fetch("/api/v1/auth/logout", {
          method: "POST", credentials: "same-origin", redirect: "error", signal: abort.signal
        });
        reply(res.ok || res.status === 401 ? "revoked" : "pending");
      } catch { reply("pending"); }
      finally { clearTimeout(timer); }
    })();
  </script>`;
}

async function clean(origin: string, requireRevocation: boolean) {
  const revoked = await new Promise<boolean>((resolve, reject) => {
    const id = ++sequence;
    const timeout = setTimeout(() => finish(false, new Error(tr("clearSessionError"))), 12000);
    function finish(value: boolean, error?: Error) {
      if (cleanupRequest()?.id !== id) return;
      clearTimeout(timeout);
      cleanupRequest.set(null);
      if (error) reject(error); else resolve(value);
    }
    cleanupRequest.set({id, origin, finish});
  });
  if (revoked) await Storage.removeItem(pendingKey(origin));
  else if (requireRevocation) throw new Error(tr("clearSessionError"));
}

export function signOutReader(origin: string) {
  return ordered(async () => {
    if (!await WebView.available()) return;
    // This marker contains no credential or identity. A lost connection or
    // interrupted exit retries before another account can open a bridge.
    await Storage.setItem(pendingKey(origin), "1");
    await clean(origin, false);
  });
}

export function finishReaderSignOut(origin: string) {
  return ordered(async () => {
    if (await Storage.getItem(pendingKey(origin)) && await WebView.available())
      await clean(origin, true);
  });
}

export function ReaderSession() {
  return <If when={cleanupRequest()}>{get => {
    const request = get();
    function received(data: string) {
      const [id, result] = data.split(":");
      if (id !== String(request.id)) return;
      if (result === "revoked" || result === "pending") request.finish(result === "revoked");
      else request.finish(false, new Error(tr("clearSessionError")));
    }
    return <WebView html={cleanupHtml(request)} baseUrl={request.origin + "/"} allowOrigin={request.origin}
      style={{position:"absolute", width:1, height:1, opacity:0}} accessible={false}
      onMessage={e => received(e.data)} onError={() => request.finish(false, new Error(tr("clearSessionError")))}/>;
  }}</If>;
}
