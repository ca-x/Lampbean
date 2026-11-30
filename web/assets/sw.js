import { cached, cachedShelf, hasSavedPdf, remember, rememberSession, saveShelf, shelfSession, signOut } from '/assets/offline.js';
import { apiCache } from '/assets/api-cache.js';
import { pdfCacheName, pdfCachePrefix, savePdfRuntime } from '/assets/pdf-offline.js';

import { digests, version } from '/assets/app/version.js';

const cacheName = 'lampbean-reading-v6-' + version;
const pageFiles = new Map(['/reader','/import','/transfer'].map(path => [path, '/assets' + path + '.html']));
const stamp = '/assets/app/version.js';
const pdfAsset = path => path.startsWith('/assets/pdf/');
const shelfPaths = new Set(['/me', '/me/avatar', '/docs', '/annotations', '/collections', '/folders', '/stats/books', '/stats/daily', '/stats/goal']);
const shelfResource = /^\/(?:docs\/[^/]+\/(?:cover|toc)|collections\/[^/]+\/docs)$/;
const authPaths = new Set(['/auth/login', '/auth/register', '/auth/local']);
const logoutMarker = 'lampbean-pending-logout';
let logoutPending;
const markerReady = caches.has(logoutMarker).then(pending => { logoutPending = pending; });
let revoking;
let shellPaths;
let identitySaved;

async function verifiedCopy(previous, path, digest) {
  if (!previous) return;
  try {
    const response = await previous.match(path);
    if (!response?.ok) return;
    const hash = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer());
    if (btoa(String.fromCharCode(...new Uint8Array(hash))) === digest) return response;
  } catch { /* Evicted or unreadable old entries are downloaded again. */ }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const manifest = await fetch('/offline-shell.json', {cache:'no-cache'});
    if (!manifest.ok) throw new Error('Offline manifest unavailable');
    const shell = await manifest.json();
    const keys = await caches.keys();
    const previousName = keys.filter(k => k.startsWith('lampbean-reading-v') && k !== cacheName).at(-1);
    const previous = previousName && await caches.open(previousName);
    const cache = await caches.open(cacheName);
    const downloads = [];
    for (const [path, digest] of Object.entries(digests)) {
      if (pdfAsset(path)) continue;
      const stored = await verifiedCopy(previous, path, digest);
      if (stored) await cache.put(path, stored);
      else downloads.push(new Request(path, {priority:'low', integrity:'sha256-' + digest}));
    }
    await cache.addAll(downloads);
    // Unrelated shell updates reuse the PDF cache without scanning the book database.
    const olderRuntime = keys.some(k => k.startsWith(pdfCachePrefix) && k !== pdfCacheName);
    const legacyRuntime = previous && await previous.match('/assets/pdf/pdf.mjs');
    if ((olderRuntime || legacyRuntime) && await hasSavedPdf()) await savePdfRuntime();
    // A deployment can change while a worker is installing. Publish only a complete, matching build.
    const marker = await fetch(stamp, {cache:'no-cache'});
    if (!marker.ok || !(await marker.clone().text()).startsWith('export const version = ' + JSON.stringify(version) + ';')) {
      throw new Error('Offline build changed during installation');
    }
    await cache.put(stamp, marker);
    await cache.put('/offline-shell.json', Response.json(shell));
    // A waiting update leaves existing tabs and their lazy chunks on the previous snapshot.
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k=>k.startsWith('lampbean-reading-v') && k!==cacheName).map(k=>caches.delete(k)));
    await Promise.all(keys.filter(k=>k.startsWith(pdfCachePrefix) && k!==pdfCacheName).map(k=>caches.delete(k)));
    await self.clients.claim();
    try {
      const seed = async path => {
        const {response, saved} = await shelf(new Request(new URL('/api/v1' + path, self.location.origin)), path);
        await saved;
        return response;
      };
      await seed('/status');
      if((await seed('/me')).ok)await Promise.all(['/docs','/collections','/folders','/annotations'].map(seed));
    } catch { /* An already installed reader can activate offline. */ }
  })());
});
async function notifyLogout(scope, disconnected = false) {
  if (scope && !await signOut(scope, disconnected)) return;
  if (disconnected && scope?.owner) {
    logoutPending = true;
    await caches.open(logoutMarker);
  }
  for (const client of await self.clients.matchAll({includeUncontrolled:true})) client.postMessage({type:'signed-out',owner:scope?.owner});
}

// An offline logout clears local data immediately. Revoke the surviving HttpOnly cookie on reconnect.
async function revokePendingLogout() {
  const previous = await cached('@pending-logout');
  if (previous) {
    const me = await fetch('/api/v1/me', {cache:'no-store'});
    if (!me.ok && me.status !== 401) throw new Error('Session check unavailable');
    if (me.ok && (await me.json()).id === previous) {
      const res = await fetch('/api/v1/auth/logout', {method:'POST', cache:'no-store'});
      if (!res.ok && res.status !== 401) throw new Error('Sign-out unavailable');
    }
  }
  await caches.delete(logoutMarker);
  logoutPending = false;
}
async function sessionFetch(request, options) {
  await markerReady;
  if (logoutPending) {
    revoking ||= revokePendingLogout().finally(() => { revoking = null; });
    await revoking;
  }
  return fetch(request, options);
}

async function shelf(request, path) {
  const scope = path === '/status' ? null : shelfSession().catch(() => null);
  const authenticated = path !== '/me' && path !== '/status' ? identitySaved : null;
  const url = new URL(request.url), resource = url.pathname + url.search;
  let response;
  try {
    // Always validate the current cookie before allowing the browser to reuse a private HTTP response.
    const send = path === '/status' ? fetch : sessionFetch;
    response = await send(request, {cache:request.cache === 'no-store' ? 'no-store' : apiCache(path, request.method, request.headers)});
  } catch (error) {
    await authenticated;
    const current = await scope;
    if (path === '/me' && current && !current.owner && current.generation) {
      return {response:Response.json({}, {status:401, headers:{'Cache-Control':'no-store'}})};
    }
    const body = path === '/status' ? await cached('@status') : await cachedShelf(current, resource);
    if (!body) throw error;
    return {response:new Response(body,{headers:{'Content-Type':body.type,'Cache-Control':'no-store','X-Lampbean-Offline':'1'}})};
  }
  if (response.ok) {
    const copy = response.clone();
    const saved = (async () => {
      const body = await copy.blob();
      if (path === '/status') return remember('@status', body);
      await authenticated;
      const owner = path === '/me' ? JSON.parse(await body.text()).id : undefined;
      await saveShelf(await scope, resource, body, owner);
    })().catch(() => {}); // The online response is usable even if this device runs out of cache space.
    return {response, saved};
  }
  if (path === '/me' && (response.status === 401 || response.status === 403)) {
    const expected = await scope;
    if (expected?.owner) await notifyLogout(expected);
  }
  return {response};
}
async function staticFile(request, url) {
  if (url.searchParams.has('token') || url.pathname.startsWith('/bridge/')) return sessionFetch(request);
  const cache = await caches.open(pdfAsset(url.pathname) ? pdfCacheName : cacheName);
  let path = pageFiles.get(url.pathname) || url.pathname;
  if (/^\/(?:[a-z-]+|index\.html)?$/.test(path)) {
    shellPaths ||= cache.match('/offline-shell.json').then(async r => new Set(r ? await r.json() : []));
    if ((await shellPaths).has(path)) path = '/assets/library.html';
  }
  const digest = digests[path];
  if (!digest && path !== stamp && path !== '/offline-shell.json') return fetch(request);
  const saved = await cache.match(path);
  if (saved) return saved;
  if (!digest) return fetch(request);
  const response = await fetch(request, {integrity:'sha256-' + digest});
  if (response.ok && response.type === 'basic') await cache.put(path, response.clone());
  return response;
}
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(url.origin!==self.location.origin)return;
  if (!url.pathname.startsWith('/api/v1/')) {
    if(req.method==='GET')event.respondWith(staticFile(req,url));
    return;
  }
  const path=url.pathname.substring('/api/v1'.length);
  if(req.headers.has('Authorization') || req.headers.has('x-transfer-key') || req.headers.has('x-transfer-code'))return;
  if(path==='/auth/logout' && req.method==='POST'){
    const scope = shelfSession().catch(() => null);
    event.respondWith((async () => {
      let res;
      try { res = await sessionFetch(req); } catch {
        await notifyLogout(await scope, true);
        return new Response(null, {status:204, headers:{'Cache-Control':'no-store'}});
      }
      if (res.ok || res.status === 401) await notifyLogout(await scope);
      return res;
    })());
  } else if(req.method==='POST' && authPaths.has(path)){
    const scope = shelfSession().catch(() => null);
    event.respondWith(sessionFetch(req).then(async res=>{
      if(res.ok){
        const data=await res.clone().json();
        if(data.user?.id){
          const status={mode:path==='/auth/local'?'local':'server',registered:true};
          const expected = await scope;
          if (expected) await rememberSession(status,data.user,expected).catch(()=>{});
        }
      }
      return res;
    }));
  } else if(req.method==='GET' && (shelfPaths.has(path)||path==='/status'||shelfResource.test(path))){
    const result = shelf(req, path);
    event.respondWith(result.then(({response}) => response));
    const saved = result.then(({saved}) => saved).catch(() => {});
    if (path === '/me') identitySaved = saved;
    event.waitUntil(saved);
  } else if (logoutPending !== false) {
    event.respondWith(sessionFetch(req));
  }
});
