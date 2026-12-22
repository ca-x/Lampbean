import { batch, openUrl, Picker, platform, signal, Storage, UrlScheme, WebView } from "nsh";
import type { Operations, Paths, Schemas } from "./generated-api";
import * as shelfCache from "./shelf-cache";
import { setLocale } from "nsh/i18n";
import { bridgeUrl, formats, isCloudBook, layouts, materials, shelfDepths, resolveShelfBackboard, readerPath, serverOrigin } from "./model";
import { sendPicked, uploadLimits } from "./uploads";
import type { Appearance, Book, CloudBook, Connection, Layout, Locale, Locator, Material, ShelfBackboard, ShelfDepth, Mode, NativeLibrary, RemoteBook, Section, ShelfBook, Sort, User } from "./model";
import { applyDisplay, eink } from "./display";
import { language, tr, type Word } from "./strings";

export const tab = signal<Section>("shelf"), mode = signal<Mode>("web");
export const connection = signal<Connection | null>(null), origin = signal("");
export const ready = signal(false), loading = signal(false), working = signal(false);
export const offline = signal(false);
export const initialAdmin = signal(false), serverLocal = signal(false);
export const connectionRequested = signal(false);
export function deviceLibrary() { return mode() === "local" || (mode() === "web" && serverLocal()); }
export const books = signal<Book[]>([]), recent = signal<Record<string, number>>({});
export const remoteBooks = signal<RemoteBook[]>([]), downloading = signal<string | null>(null);
export const remoteAvailable = signal(false);
export const onlineBooksAvailable = signal(false);
export const status = signal(""), error = signal(""), refreshed = signal(0);
export const material = signal<Material>("oak"), shelfDepth = signal<ShelfDepth>("continuous");
export const shelfBackboard = signal<ShelfBackboard>("off");
export const layout = signal<Layout>("grid"), sort = signal<Sort>("recent");
export const langPref = signal<Locale>("system"), colorPref = signal<Appearance>("system");
export const native = signal<NativeLibrary | null>(null);
export const destination = signal<{ url: string; path: string; title: string } | null>(null);
export const searchFocus = signal(0), revision = signal(0);
let generation = 0, refreshSerial = 0, pageSerial = 0;
let profilePending = false;
let pendingFiles: string[] = [];
export const confirmFiles = signal<string[]>([]);
let clearReaderAccess: (origin: string) => Promise<void>;
const prefix = "lampbean.";
function save(key: string, value: string) { void Storage.setItem(prefix + key, value).catch(report); }
function load(key: string) { return Storage.getItem(prefix + key).catch(() => null); }
export function chooseLanguage(v: Locale) { langPref.set(v); setLocale(v === "system" ? null : v); save("language", v); }
let hasDisplayPreference = false;
export function chooseEink(enabled:boolean) { hasDisplayPreference=true; applyDisplay(enabled,colorPref()); save("eink",enabled?"1":"0"); }
export function chooseColor(v: Appearance) { colorPref.set(v); applyDisplay(eink(),v); save("appearance", v); }
export function chooseLayout(v: Layout) { layout.set(v); save("layout", v); }
export function chooseMaterial(v: Material) { material.set(v); save("material", v); }
export function chooseShelfDepth(value:ShelfDepth) { shelfDepth.set(value); save("shelfDepth",value); }
export function chooseShelfBackboard(value:ShelfBackboard) { shelfBackboard.set(value); save("shelfBackboard",value); }
export function chooseSort(v: Sort) { sort.set(v); save("sort", v); }
export function go(v: Section, showConnection = false) {
  connectionRequested.set(showConnection); tab.set(v); error.set(""); status.set("");
}
export function findBook() { go("shelf"); searchFocus.update(n => n + 1); }

export class ApiError extends Error {
  constructor(readonly statusCode: number, message: string) { super(message); }
}
class TransportError extends Error {}
export const isTransportFailure = (e:unknown) => e instanceof TransportError;
export function report(e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  error.set(message || tr("unknownError")); status.set("");
}
export async function action(run: () => Promise<void>) {
  if (working()) return;
  working.set(true); error.set(""); status.set("");
  const epoch = generation;
  try { await run(); } catch (e) { if (epoch === generation) report(e); }
  finally { if (epoch === generation) { working.set(false); flushFiles(); } }
}

interface Target { origin: string; token: string }
export async function request(path: string, init: RequestInit = {}, target: Target = connection() ?? {origin:origin(),token:""}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (target.token) headers.set("Authorization", "Bearer " + target.token);
  const revalidate = (init.method || "GET").toUpperCase() === "GET" && path.split("?", 1)[0] === "/docs" && !headers.has("Authorization");
  const epoch = generation;
  const res = await fetch(target.origin + "/api/v1" + path, {
    cache: revalidate ? "no-cache" : "no-store", ...init, headers, credentials: native() ? "omit" : "same-origin", redirect: "error"
  }).catch((cause: unknown) => { throw new TransportError(tr("unreachable"), {cause}); });
  if ((res.status === 401 || res.status === 403) && path !== "/auth/logout" && mode() !== "local" && target.origin === origin() && epoch === generation) {
    if (connection()) { reset(mode(), target.origin); ready.set(true); loading.set(false); }
    await shelfCache.forget(target.origin);
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => null);
    const known: Word | undefined = res.status === 401 ? (path === "/auth/login" ? "invalidLogin" : "expired") : res.status === 403 ? "denied" : undefined;
    throw new ApiError(res.status, known ? tr(known) : detail?.message || (tr("unknownError") + " (" + res.status + ")"));
  }
  return res;
}
export async function api<T>(path: string, method = "GET", body?: unknown, target?: Target): Promise<T> {
  const res = await request(path, { method, ...(body === undefined ? {} : {headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}) }, target);
  return res.status === 204 ? undefined as T : await res.json() as T;
}

type GetPaths = { [P in keyof Paths]: Paths[P] extends { get: { responses: { "200": unknown } } } ? P : never }[keyof Paths];
type Relative<P> = P extends `/api/v1/${infer Rest}` ? `/${Rest}` : never;
export type GetPath = Relative<GetPaths>;
export type GetResult<P extends GetPath> = Paths[`/api/v1${P}`] extends {get:{responses:{"200":infer R}}} ? R : never;
export function get<P extends GetPath>(path: P, target?: Target) {
  return api<GetResult<P>>(path, "GET", undefined, target);
}

export async function chooseTimeZone(tz: string) {
  const conn = connection();
  if (!conn || offline() || tz === (conn.user.tz || "UTC")) return;
  await action(async () => {
    const user = await api<Schemas["User"]>("/me", "PATCH", {tz}, conn);
    if (conn !== connection() || offline()) return;
    if (user.id !== conn.user.id || user.tz !== tz) throw new Error(tr("unknownError"));
    adoptProfile(conn, user);
    status.set(tr("saved"));
  });
}

function adoptProfile(conn: Connection, user: User) {
  if (connection() !== conn || user.id !== conn.user.id) return;
  connection.set({...conn, user});
  if (mode() !== "local") void shelfCache.rememberProfile(conn.origin, user).catch(() => {
    if (connection()?.user === user) status.set(tr("cacheFull"));
  });
}

function reset(next: Mode, base: string) {
  profilePending = false;
  ++generation; ++pageSerial; if (connection()) pendingFiles = []; confirmFiles.set([]);
  batch(() => {
    mode.set(next); offline.set(false); origin.set(base); connection.set(null); books.set([]); recent.set({});
    remoteBooks.set([]); remoteAvailable.set(false); onlineBooksAvailable.set(false); downloading.set(null);
    refreshed.set(0); tab.set("shelf"); ready.set(false); loading.set(true); working.set(false);
    destination.set(null); initialAdmin.set(false); serverLocal.set(false); error.set(""); status.set("");
  });
  return generation;
}
function recentKey(conn: Connection) {
  return "recent." + (mode() === "local" ? "local" : conn.origin) + "." + conn.user.id;
}
async function signedIn(conn: Connection, epoch: number) {
  if (epoch !== generation) return;
  if (!conn.user?.id || (native() && !conn.token)) throw new Error(tr("invalidLogin"));
  if (mode() !== "local") await shelfCache.rememberUser(conn.origin, conn.user, serverLocal()).catch(() => status.set(tr("cacheFull")));
  const raw = await load(recentKey(conn));
  if (epoch !== generation) return;
  let opened: Record<string, number> = {};
  try { opened = JSON.parse(raw || "{}") || {}; } catch { /* An older preference may be invalid. */ }
  batch(() => { origin.set(conn.origin); connection.set(conn); recent.set(opened); ready.set(true); loading.set(false); });
  await refresh();
  if (pendingFiles.length && connection() === conn) void importPaths(pendingFiles.splice(0));
}
async function restoreShelf(base:string, epoch:number, live:Connection|null) {
  const cached = await shelfCache.active(base);
  if (!cached || epoch !== generation || (live && cached.user.id !== live.user.id)) return false;
  const conn = live ?? {origin:base,token:"",user:cached.user};
  const raw = await load(recentKey(conn));
  if (epoch !== generation) return false;
  let opened:Record<string,number> = {};
  try { opened = JSON.parse(raw || "{}") || {}; } catch { /* older preference */ }
  batch(() => {
    offline.set(true); serverLocal.set(cached.local); books.set(cached.books); refreshed.set(cached.updated);
    remoteBooks.set([]); remoteAvailable.set(false); onlineBooksAvailable.set(false); downloading.set(null);
    recent.set(opened); connection.set(conn); ready.set(true); loading.set(false); error.set("");
  });
  return true;
}
export function observeAccount() {
  return Storage.on("change", event => {
    const conn = connection();
    if (!conn || mode() === "local") return;
    if ((event.key == null || event.key === shelfCache.ownerKey(conn.origin)) && event.value !== conn.user.id) {
      reset(mode(), conn.origin); ready.set(true); loading.set(false);
    }
  });
}
export async function refresh() {
  let conn = connection();
  const seq = ++refreshSerial;
  if (!conn) return;
  if (offline()) { await inspectServer(conn.origin); return; }
  const epoch = generation;
  loading.set(true); error.set("");
  try {
    if (profilePending) {
      const user = await get("/me", conn);
      if (connection() !== conn || seq !== refreshSerial) return;
      adoptProfile(conn, user);
      conn = connection()!;
      profilePending = false;
    }
    const [docs, remote, sources] = await Promise.allSettled([get("/docs", conn), get("/remote/books", conn), get("/remote/sources", conn)]);
    if (conn !== connection() || seq !== refreshSerial) return;
    if (docs.status === "rejected") throw docs.reason;
    const list = docs.value;
    const supported = remote.status === "fulfilled" && Array.isArray(remote.value);
    const cloud = supported ? remote.value : [];
    const hasOnlineBooks = sources.status === "fulfilled" && Array.isArray(sources.value)
      && sources.value.some(source => source.provider === "zlibrary" && source.enabled);
    const now = Date.now();
    batch(() => { books.set(list); remoteBooks.set(cloud); remoteAvailable.set(supported); onlineBooksAvailable.set(hasOnlineBooks); refreshed.set(now); revision.update(n => n + 1); });
    if (remote.status === "rejected" && !isTransportFailure(remote.reason) &&
        !(remote.reason instanceof ApiError && remote.reason.statusCode === 404)) report(remote.reason);
    if (mode() !== "local") await shelfCache.rememberBooks(conn.origin,conn.user.id,list,now).catch(() => {
      if (conn === connection() && seq === refreshSerial) status.set(tr("cacheFull"));
    });
  } catch (e) {
    if (conn !== connection() || seq !== refreshSerial) return;
    if (e instanceof TransportError && mode() !== "local" && await restoreShelf(conn.origin,epoch,conn)) return;
    report(e);
  } finally { if (seq === refreshSerial) loading.set(false); }
}

export async function openLocal() {
  const host = native();
  if (!host) return;
  const epoch = reset("local", "");
  try {
    const conn = await host.open();
    if (generation !== epoch) return;
    save("mode", "local"); serverLocal.set(true);
    await signedIn({...conn,user:await get("/me",conn)}, epoch);
  } catch (e) { if (epoch === generation) { report(e); ready.set(true); loading.set(false); } }
}
export async function inspectServer(value: string) {
  const base = serverOrigin(value);
  if (!base) { report(new Error(tr("badOrigin"))); return; }
  const previous = connection();
  const live = previous?.origin === base ? previous : null;
  const epoch = reset(native() ? "remote" : "web", base);
  try {
    const target = {origin:base, token:live?.token ?? ""};
    const userRequest = native() && !target.token ? null : shelfCache.isSignedOut(base).then(signedOut =>
      signedOut || generation !== epoch ? null : get("/me", target));
    // Let an authorization refusal invalidate the snapshot before considering an offline restore.
    const [statusResult, userResult] = await Promise.allSettled([get("/status", target), userRequest]);
    if (generation !== epoch) return;
    if (statusResult.status === "fulfilled") {
      const info = statusResult.value;
      initialAdmin.set(info.mode === "server" && !info.registered); serverLocal.set(info.mode === "local");
      if (native()) { save("mode","remote"); save("server",base); }
    }
    if (userResult.status === "rejected" && !(userResult.reason instanceof ApiError && userResult.reason.statusCode === 401)) throw userResult.reason;
    if (statusResult.status === "rejected") throw statusResult.reason;
    if (userResult.status === "fulfilled" && userResult.value) await signedIn({...target,user:userResult.value}, epoch);
  } catch (e) {
    if (epoch === generation && !(e instanceof TransportError && await restoreShelf(base,epoch,live))) report(e);
  }
  finally { if (epoch === generation) { ready.set(true); loading.set(false); } }
}
export async function start(host: NativeLibrary | undefined, clearReader: (origin: string) => Promise<void>) {
  clearReaderAccess = clearReader;
  native.set(host ?? null);
  const [language, appearance, grid, order, previousMode, server, surface, einkPref, depth, backboard] = await Promise.all(
    ["language","appearance","layout","sort","mode","server","material","eink","shelfDepth","shelfBackboard"].map(load));
  if (language === "en" || language === "zh-CN") { langPref.set(language); setLocale(language); }
  if (appearance === "light" || appearance === "dark") colorPref.set(appearance);
  hasDisplayPreference=einkPref==="1" || einkPref==="0";
  applyDisplay(einkPref==="1",colorPref());
  const restoredMaterial = materials.find(v => v === surface);
  if (restoredMaterial) material.set(restoredMaterial);
  shelfDepth.set(shelfDepths.find(v=>v===depth) ?? "continuous");
  const restoredBackboard = resolveShelfBackboard(backboard, material());
  shelfBackboard.set(restoredBackboard);
  if (backboard === "1" || backboard === "0") save("shelfBackboard", restoredBackboard);
  layout.set(layouts.find(v=>v===grid) ?? "grid");
  if (order === "added" || order === "title" || order === "progress") sort.set(order);
  if (host) {
    if (previousMode === "remote" && serverOrigin(server || "")) await inspectServer(server!);
    else await openLocal();
  } else await retryWeb();
}
export async function retryWeb() {
  try {
    const launch = UrlScheme.url();
    const base = launch && serverOrigin(new URL(launch).origin);
    await inspectServer(base || new URL(new Request("/").url).origin);
  }
  catch (e) { report(e); ready.set(true); loading.set(false); }
}
export async function authenticate(name: string, password: string) {
  if (!name.trim() || !password) { report(new Error(tr("signInFields"))); return; }
  await action(async () => {
    const epoch = generation, base = origin();
    const client = platform.select({ios:platform.idiom==="pad"?"iPad":"iPhone", android:"Android", macos:"macOS", windows:"Windows", linux:"Linux", default:"Web"});
    const result = await api<Schemas["SignedIn"]>(initialAdmin() ? "/auth/register" : "/auth/login", "POST", {name:name.trim(),password,client_name:"Lampbean · "+client}, {origin:base,token:""});
    await signedIn({origin:base,token:native() ? result.token : "",user:result.user}, epoch);
  });
}
export async function signOut() {
  const conn = connection();
  if (!conn) return;
  const localRecent = recentKey(conn);
  const epoch = reset(mode(), conn.origin);
  // Drop the active identity before any operation that needs the network. A
  // later launch must require explicit sign-in even if an old cookie survives.
  await shelfCache.forget(conn.origin, true);
  await Storage.removeItem(prefix + localRecent);
  try {
    await Promise.all([
      clearReaderAccess(conn.origin),
      (!native() || conn.token) ? api("/auth/logout", "POST", undefined, conn).catch(e => {
        if (!(e instanceof ApiError && e.statusCode === 401)) throw e;
      }) : Promise.resolve()
    ]);
  } catch (e) { if (epoch === generation) report(e); }
  finally { if (epoch === generation) { ready.set(true); loading.set(false); } }
}

export async function openPage(path: string, title: string, external = false) {
  const conn = connection(), seq = ++pageSerial;
  if (!conn) return;
  if (offline() && native()) { error.set(tr("bridgeOffline")); return; }
  try {
    const pageOrigin = conn.origin;
    let url: string;
    const embedded = !!native() && !external && await WebView.available();
    let target=path;
    if (!embedded && hasDisplayPreference && /^\/(reader|transfer|import)(\?|$)/.test(path)) {
      const page=new URL(path,pageOrigin);
      page.searchParams.set("lbDisplay",eink()?"eink":"normal");
      target=page.pathname+page.search+page.hash;
    }
    if (native()) {
      await native()?.beforePage?.(pageOrigin);
      const bridge = await api<{url:string}>("/bridge","POST",{path:target},conn);
      try { url = bridgeUrl(pageOrigin, bridge.url); } catch { throw new Error(tr("handoffError")); }
    } else { url = new URL(target, pageOrigin).href; }
    if (connection() !== conn || seq !== pageSerial) return;
    if (path === "/settings#account") profilePending = true;
    if (embedded) destination.set({url, path, title});
    else {
      const result = await openUrl(url);
      if (!result.opened) throw new Error(tr("viewError"));
    }
  } catch (e) { if (conn === connection() && seq === pageSerial) report(e); }
}
export async function inlineTransferURL() {
  const conn = connection(), host = native();
  if (!conn || !host || !await WebView.available()) return null;
  await host.beforePage?.(conn.origin);
  if (connection() !== conn) return null;
  const query = new URLSearchParams({lang:language(), view:"native", lbDisplay:eink()?"eink":"normal", appearance:colorPref()});
  const bridge = await api<{url:string}>("/bridge","POST",{path:"/transfer?"+query},conn);
  return connection() === conn ? bridgeUrl(conn.origin, bridge.url) : null;
}
export function openBook(id: string, title: string, locator?: Locator) {
  const conn = connection();
  if (!conn) return;
  const opened = {...recent(), [id]:Date.now()}; recent.set(opened); save(recentKey(conn), JSON.stringify(opened));
  return openPage(readerPath(id, language(), locator), title);
}
export function downloadBook(entry: CloudBook, request: Operations["downloadRemoteBook"]["body"], done: () => void) {
  const conn = connection(), id = entry.remoteId;
  if (!conn || offline()) return;
  const epoch = generation;
  return action(async () => {
    downloading.set(id);
    try {
      const doc = await api<Book>("/remote/books/" + encodeURIComponent(id) + "/download", "POST", request, conn);
      if (epoch !== generation || offline()) return;
      // A refresh started before the import may still contain the cloud entry.
      const seq = ++refreshSerial;
      const book = {...doc, cloud_downloaded:true};
      const list = [book, ...books().filter(b => b.id !== book.id)];
      const now = Date.now();
      batch(() => {
        books.set(list); remoteBooks.update(entries => entries.map(b => b.id===id?{...b,doc_id:book.id}:b));
        loading.set(false); refreshed.set(now); revision.update(n => n + 1);
      });
      const saved = mode() === "local" ? Promise.resolve() :
        shelfCache.rememberBooks(conn.origin,conn.user.id,list,now).catch(() => {
          if (epoch === generation && seq === refreshSerial) status.set(tr("cacheFull"));
        });
      done();
      await Promise.all([saved, openBook(book.id, book.title)]);
    } catch (e) {
      if (epoch === generation) {
        const message = tr("cloudDownloadError",{name:entry.title}) + " " + (e instanceof Error ? e.message : tr("unknownError"));
        throw new Error(message,{cause:e});
      }
    } finally {
      if (epoch === generation) downloading.set(null);
    }
  });
}
export function openShelfBook(book: ShelfBook, locator?: Locator) {
  const id = isCloudBook(book) ? book.docId : book.id;
  if (id) return openBook(id, book.title, locator);
}
export function openPlugins() {
  return openPage("/settings#plugins", tr("plugins"));
}
export function openDownloadHistory() {
  return openPage("/settings#download-history", tr("downloadHistory"));
}
export function openOnlineBooks() {
  return openPage("/?shelf=remote&online=zlibrary&lang=" + language(), tr("findBooksOnline"));
}
export function closePage() { ++pageSerial; destination.set(null); void refresh(); }
export function smallPage(page: "transfer" | "import") {
  return openPage("/" + page + "?lang=" + language(), tr(page === "transfer" ? "transfer" : "importBooks"),page==="import" && platform.os==="android");
}
export function openNoteCards(annotationId?:string) {
  const path=annotationId===undefined?"/settings#note-cards":"/notes?card="+encodeURIComponent(annotationId)+"&lang="+language();
  // Android's NSH WebView lacks file inputs and blob downloads. Both pages
  // use the same browser so the export sees pictures saved in preferences.
  void openPage(path,tr(annotationId===undefined?"noteCardPrefs":"exportNoteCard"),platform.os==="android");
}
type SelectedFile = { file: File | null; name: string; size: number };
async function importBatch<T>(items: T[], name: (item:T)=>string, send: (item:T,conn:Connection)=>Promise<void>) {
  const conn = connection();
  if (!conn || !items.length) return;
  let count = 0;
  const problems: string[] = [];
  for (const item of items) {
    if (connection() !== conn) return;
    status.set(tr("importing", {name:name(item)}));
    try { await send(item, conn); count++; } catch (e) { problems.push((e instanceof Error ? e.message : String(e))); }
  }
  if (connection() !== conn) return;
  await refresh(); status.set(tr("imported",{n:count}));
  if (problems.length) error.set(problems.join("\n"));
}
async function upload(files:SelectedFile[],owner:Connection,limits:Awaited<ReturnType<typeof uploadLimits>>) {
  if (connection()!==owner) return;
  const ready=files.filter((f):f is SelectedFile & {file:File}=>f.file!==null);
  await importBatch(ready,f=>f.name,(f,conn)=>sendPicked(f.file,f.name,conn,limits));
  if (ready.length<files.length && connection()===owner) await smallPage("import");
}
export function importFiles() {
  return action(async () => {
    const conn=connection();
    if (!conn) return;
    const limits=await uploadLimits(conn);
    if (conn!==connection()) return;
    // The NSH picker returns eager file bytes. The shared import page gets a
    // browser File handle and lets the user retry or resume without reloading it.
    if (limits) { await smallPage("import"); return; }
    const files = await Picker.pickFiles({multiple:true,filters:[{name:tr("library"),extensions:formats}]});
    await upload(files,conn,limits);
  });
}
export function importDrop(files: SelectedFile[]) {
  return action(async()=>{const conn=connection();if(conn && files.length) await upload(files,conn,await uploadLimits(conn));});
}
export function importPaths(paths: string[]) {
  if (!connection() || working()) { pendingFiles.push(...paths); return; }
  if (mode()!=="local") {
    confirmFiles.update(previous=>[...previous,...paths]);
    return;
  }
  return openPaths(paths);
}
export function confirmUpload(accept:boolean) {
  if (working()) return;
  const paths=confirmFiles();
  confirmFiles.set([]);
  if (accept && paths.length) return openPaths(paths);
}
function openPaths(paths:string[]) {
  const send=native()?.importPath;
  if (!send) return;
  return action(async()=>{
    const owner=connection();
    let first="";
    await importBatch(paths,p=>p.split(/[\\/]/).pop() || p,async (path,conn)=>{
      const id=await send(path,conn);
      if (!first) first=id;
    });
    if (first && owner===connection()) {
      const book=books().find(book=>book.id===first);
      if (book) await openBook(first,book.title);
    }
  });
}

function flushFiles() {
  if (connection() && !working() && pendingFiles.length) {
    const files = pendingFiles; pendingFiles = []; void importPaths(files);
  }
}
