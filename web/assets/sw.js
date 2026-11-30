import { activeOwner, cached, remember, setOwner, signOut, rememberSession } from '/assets/offline.js';

import { version } from '/assets/app/version.js';

const cacheName = 'lampbean-reading-v6-' + version;
const readerAssets = [
  '/reader', '/import', '/transfer', '/assets/import.js', '/assets/transfer.js', '/assets/lan.js', '/logo.png', '/assets/register-offline.js', '/assets/reader.css', '/assets/base.css',
  '/assets/reader.js', '/assets/reader-type.js', '/assets/reader-notes.css', '/assets/common.js', '/assets/icons.js', '/assets/fluent.js',
  '/assets/en.ftl', '/assets/zh-CN.ftl', '/assets/offline.js', '/assets/pdf-page.js',
  '/assets/pdf/pdf.mjs', '/assets/pdf/worker.mjs'
];
const shelfPaths = new Set(['/me', '/me/avatar', '/docs', '/annotations', '/collections', '/folders', '/stats/books', '/stats/daily', '/stats/goal']);
const shelfResource = /^\/(?:docs\/[^/]+\/(?:cover|toc)|collections\/[^/]+\/docs)$/;
const authPaths = new Set(['/auth/login', '/auth/register', '/auth/local']);
let shellPaths;

async function publicFiles() {
  const res = await fetch('/offline-shell.json');
  if (!res.ok) throw new Error('Offline manifest unavailable');
  return (await res.json()).filter(path => typeof path==='string' && path.startsWith('/') && !path.startsWith('//'));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const shell = await publicFiles();
    await cache.addAll([...new Set([...readerAssets, ...shell])]);
    await cache.put('/offline-shell.json', Response.json(shell));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k=>k.startsWith('lampbean-reading-v') && k!==cacheName).map(k=>caches.delete(k)));
    await self.clients.claim();
    try {
      const seed=path=>shelf(new Request(new URL('/api/v1'+path,self.location.origin)),path);
      await seed('/status');
      if((await seed('/me')).ok)await Promise.all(['/docs','/collections','/folders','/annotations'].map(seed));
    } catch { /* An already installed reader can activate offline. */ }
  })());
});
async function notifyLogout() {
  await signOut();
  for (const client of await self.clients.matchAll({includeUncontrolled:true})) client.postMessage({type:'signed-out'});
}

async function shelf(request, path) {
  let owner = await activeOwner();
  const url = new URL(request.url);
  const key = () => path==='/status' ? '@status' : owner+'/http/'+url.pathname+url.search;
  try {
    const res = await fetch(request);
    if (res.ok) {
      if (path==='/me') {
        owner = (await res.clone().json()).id;
        await setOwner(owner);
      }
      if (path === '/status' || owner && owner === await activeOwner()) await remember(key(), await res.clone().blob());
    } else if (path==='/me' && res.status===401) await signOut();
    return res;
  } catch (error) {
    if (!owner && path!=='/status') throw error;
    const saved=await cached(key());
    if (!saved) throw error;
    return new Response(saved,{headers:{'Content-Type':saved.type,'Cache-Control':'no-store','X-Lampbean-Offline':'1'}});
  }
}
async function staticFile(request, url) {
  const cache=await caches.open(cacheName);
  shellPaths ||= cache.match('/offline-shell.json').then(async r=>new Set(r?await r.json():[]));
  const known = readerAssets.includes(url.pathname) || url.pathname.startsWith('/assets/pdf/') || (await shellPaths).has(url.pathname);
  if (!known || url.searchParams.has('token')) return fetch(request);
  try {
    const res = await fetch(request);
    if (res.ok && res.type==='basic') await cache.put(url.pathname,res.clone());
    return res;
  } catch (error) {
    const saved=await cache.match(url.pathname);
    if (saved) return saved;
    throw error;
  }
}
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(url.origin!==self.location.origin)return;
  if (!url.pathname.startsWith('/api/v1/')) {
    if(req.method==='GET')event.respondWith(staticFile(req,url));
    return;
  }
  const path=url.pathname.substring('/api/v1'.length);
  if(req.headers.has('Authorization'))return;
  if(path==='/auth/logout' && req.method==='POST'){
    event.respondWith(fetch(req).then(async res=>{if(res.ok)await notifyLogout();return res;}));
  } else if(req.method==='POST' && authPaths.has(path)){
    event.respondWith(fetch(req).then(async res=>{
      if(res.ok){
        const data=await res.clone().json();
        if(data.user?.id){
          const status={mode:path==='/auth/local'?'local':'server',registered:true};
          await rememberSession(status,data.user).catch(()=>{});
        }
      }
      return res;
    }));
  } else if(req.method==='GET' && (shelfPaths.has(path)||path==='/status'||shelfResource.test(path))){
    event.respondWith(shelf(req,path));
  }
});
