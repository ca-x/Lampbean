import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

// A real, isolated origin lets us hold one authenticated response across a real account switch.
const work = await mkdtemp(join(tmpdir(), 'lampbean-offline-'));
const binary = resolve(process.argv[2] || '../target/debug/rd-server');
const env = { ...process.env };
for (const key of ['LAMPBEAN_ADMIN_USERNAME','LAMPBEAN_ADMIN_PASSWORD','LAMPBEAN_ADMIN_PASSWORD_FILE']) delete env[key];
const server = spawn(binary, ['--listen','127.0.0.1:0','--data-dir',join(work,'library')], {env,stdio:['ignore','pipe','inherit']});
const lines = createInterface({input:server.stdout});
let upstream;
for await (const line of lines) { upstream = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]; if (upstream) break; }
assert.ok(upstream);
const lateUrl = '/api/v1/docs?pending=1';
const received = Promise.withResolvers(), release = Promise.withResolvers();
const requests = [];
let disconnected = false, docsStatus = 0;
const gateway = http.createServer((req, res) => {
  if (disconnected) { req.socket.destroy(); return; }
  if (docsStatus && req.url === '/api/v1/docs') { res.writeHead(docsStatus).end(); return; }
  const remote = http.request(upstream + req.url, {method:req.method, headers:req.headers}, async incoming => {
    requests.push({path:req.url, status:incoming.statusCode, conditional:!!req.headers['if-none-match']});
    if (req.url === lateUrl) { received.resolve(); await release.promise; }
    res.writeHead(incoming.statusCode, incoming.headers);
    incoming.pipe(res);
  });
  remote.on('error', () => res.destroy());
  req.pipe(remote);
});
gateway.listen(0,'127.0.0.1');
await once(gateway,'listening');
const origin = 'http://127.0.0.1:' + gateway.address().port;
const profile = () => chromium.launchPersistentContext(join(work,'profile'), {
  executablePath:process.env.CHROME_BIN, locale:'en-US', headless:true,
});
let ctx;
try {
  ctx = await profile();
  const auth = {name:'First reader', password:randomUUID()}, other = {name:'Second reader', password:randomUUID()};
  const a = await ctx.request.post(origin + '/api/v1/auth/register', {data:auth});
  assert.equal(a.ok(), true);
  const ownerA = (await a.json()).user.id;
  assert.ok((await ctx.request.patch(origin + '/api/v1/settings/registration', {data:{open:true}})).ok());
  const png = await readFile(new URL('../assets/library-icon.png', import.meta.url));
  const imported = await ctx.request.post(origin + '/api/v1/docs?name=First-shelf.png', {data:png, headers:{'Content-Type':'application/octet-stream'}});
  assert.ok(imported.ok());
  const pagePath = '/api/v1/docs/' + (await imported.json()).id + '/pages/0/img';
  const home = await ctx.newPage();
  await home.goto(origin);
  await home.getByRole('link', {name:/Read · First-shelf/}).waitFor();
  await home.waitForFunction(() => !!navigator.serviceWorker.controller);
  let probe = await ctx.newPage();
  await probe.goto(origin + '/health');
  await probe.waitForFunction(async id => !!(await (await import('/assets/offline.js')).cached(id + '/http//api/v1/docs')), ownerA);

  // Keep the entries store locked until the online GET has been delivered.
  await probe.evaluate(() => new Promise(resolve => {
    const req = indexedDB.open('lampbean-reader');
    req.onsuccess = () => {
      const tx = req.result.transaction('entries','readwrite'), store = tx.objectStore('entries');
      let holding = true;
      window.releaseWriter = () => { holding = false; };
      function next() { store.get('@owner').onsuccess = () => { resolve(); if (holding) next(); }; }
      next();
      tx.oncomplete = () => req.result.close();
    };
  }));
  try {
    const body = await probe.evaluate(async () => (await fetch('/api/v1/docs?writer=1', {signal:AbortSignal.timeout(5000)})).json());
    assert.equal(body.length,1);
  } finally { await probe.evaluate(() => window.releaseWriter()); }
  await probe.waitForFunction(async id => !!(await (await import('/assets/offline.js')).cached(id + '/http//api/v1/docs?writer=1')), ownerA);

  const get = path => probe.evaluate(async url => {
    const r = await fetch(url, {cache:'no-cache'}); await r.arrayBuffer(); return r.status;
  }, path);
  const listValidator = await probe.evaluate(async () => (await fetch('/api/v1/docs', {cache:'no-cache'})).headers.get('ETag'));
  if (listValidator) {
    assert.equal(await get('/api/v1/docs'),200);
    assert.ok(requests.some(r => r.path === '/api/v1/docs' && r.status === 304 && r.conditional));
  }
  assert.equal(await get(pagePath),200);
  assert.equal(await get(pagePath),200);
  assert.ok(requests.some(r => r.path === pagePath && r.status === 304 && r.conditional));
  for (docsStatus of [401,403,404,503]) assert.equal(await get('/api/v1/docs'),docsStatus);
  docsStatus = 0;

  const initialScope = await probe.evaluate(async () => (await import('/assets/offline.js')).shelfSession());
  const late = get(lateUrl);
  await received.promise;
  assert.equal(await probe.evaluate(async () => (await fetch('/api/v1/auth/logout',{method:'POST'})).ok),true);
  const ownerB = await probe.evaluate(async credentials => {
    const r = await fetch('/api/v1/auth/register', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(credentials)});
    return (await r.json()).user.id;
  },other);
  assert.notEqual(ownerA,ownerB);
  assert.deepEqual(await probe.evaluate(async scope => {
    const {readerSession, readerEntry, cached} = await import('/assets/offline.js');
    const prior = await readerSession(scope, scope.owner);
    const key = scope.owner + '/late-reader-write';
    const outcome = await readerEntry(scope, 'readwrite', entries => entries.put('late', key))
      .then(() => 'saved', error => error.name);
    return [prior, outcome, await cached(key)];
  },initialScope), [null, 'AbortError', undefined]);
  const signedInCookies = await ctx.cookies(origin);
  release.resolve();
  assert.equal(await late,200);
  assert.equal(await get(pagePath),404);
  const second = await probe.evaluate(async () => (await fetch('/api/v1/docs?name=Second-shelf.txt', {
    method:'POST', headers:{'Content-Type':'application/octet-stream'}, body:'Private pages for the second reader.',
  })).json());
  assert.deepEqual(await probe.evaluate(async () => (await (await fetch('/api/v1/docs')).json()).map(d => d.id)),[second.id]);
  await probe.waitForFunction(async ([id,book]) => {
    const {activeOwner,cached} = await import('/assets/offline.js');
    const body = await cached(id + '/http//api/v1/docs');
    return await activeOwner() === id && body && JSON.parse(await body.text())[0]?.id === book;
  },[ownerB, second.id]);
  assert.equal(await probe.evaluate(async ([a,b]) => {
    const {cached} = await import('/assets/offline.js');
    return !!(await cached(a + '/http//api/v1/docs') || await cached(a + '/http/' + '/api/v1/docs?pending=1') || await cached(b + '/http//api/v1/docs?pending=1'));
  },[ownerA,ownerB]),false);
  const session = await ctx.newCDPSession(probe);
  await session.send('Network.clearBrowserCache');
  await ctx.close();

  disconnected = true;
  ctx = await profile(); await ctx.setOffline(true);
  probe = await ctx.newPage(); await probe.goto(origin);
  await probe.getByRole('link',{name:'Read · ' + second.title,exact:true}).waitFor();
  assert.equal(await probe.getByRole('link',{name:/Read · First-shelf/}).count(),0);
  const privatePaths = await probe.evaluate(async () => {
    const results = [];
    for (const key of await caches.keys()) for (const req of await (await caches.open(key)).keys()) {
      if (new URL(req.url).pathname.startsWith('/api/')) results.push(req.url);
    }
    return results;
  });
  assert.deepEqual(privatePaths,[]);
  assert.equal(await probe.evaluate(async book => {
    const r = await fetch('/api/v1/docs'); return r.headers.get('X-Lampbean-Offline') === '1' && (await r.json())[0]?.id === book;
  },second.id),true);
  for (const path of ['/assets/app/ui.css','/assets/reader.css','/assets/app/type/typography.css','/assets/app/type/MapleMono-CN-Regular.woff2','/assets/app/type/LXGWWenKai-Regular.woff2']) {
    assert.equal(await get(path),200);
  }
  await probe.goto(origin + '/settings');
  await probe.getByRole('button',{name:'Sign out',exact:true}).click();
  await probe.waitForURL('**/login');
  await ctx.close();
  disconnected = true;
  ctx = await profile(); await ctx.setOffline(true);
  probe = await ctx.newPage(); await probe.goto(origin);
  await probe.getByLabel('Username',{exact:true}).waitFor();
  assert.equal(await probe.getByRole('link',{name:/Read ·/}).count(),0);
  assert.equal(await probe.evaluate(async () => !!(await (await import('/assets/offline.js')).activeOwner())),false);
  // Model a browser that kept its HttpOnly cookie across the offline restart.
  await ctx.addCookies(signedInCookies);
  disconnected = false;
  assert.equal((await ctx.request.get(origin + '/api/v1/me')).status(),200);
  await ctx.setOffline(false);
  assert.equal(await get('/api/v1/me'),401);
  assert.equal((await ctx.request.get(origin + '/api/v1/me')).status(),401);
  assert.equal(await probe.getByRole('link',{name:/Read ·/}).count(),0);
  console.log('Passed: nonblocking GET, authenticated 304 and cross-account 404, delayed write after logout, HTTP errors, offline styles/fonts and cold shelf, offline logout and server revocation on reconnect.');
} finally {
  release.resolve(); await ctx?.close();
  gateway.closeAllConnections(); gateway.close();
  const stopped = once(server,'exit'); server.kill(); await stopped;
  await rm(work,{recursive:true,force:true});
}
