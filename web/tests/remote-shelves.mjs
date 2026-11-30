import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

// Match the endpoints that the actual OpenDAL WebDAV client will call.
const files = new Map([
  ['Waters.txt', 'Rivers collect rainfall from the land before reaching the sea.'],
  ['Geology.txt', 'Sediment accumulates in layers that preserve a record of change.'],
]);
let reads = 0;
const requests = [];
const provider = http.createServer((request, response) => {
  requests.push(request.method + ' ' + request.url);
  if (request.headers.authorization !== 'Bearer browser-test-token') {
    response.writeHead(401).end();
  } else if (request.method === 'PROPFIND' && request.url === '/dav/') {
    const row = (name, properties) => '<response><href>/dav/' + name + '</href><propstat><prop>' + properties
      + '<getlastmodified>Sun, 01 May 2022 06:39:47 GMT</getlastmodified></prop>'
      + '<status>HTTP/1.1 200 OK</status></propstat></response>';
    const entries = Array.from(files, ([file, body]) => row(file,
      '<getetag>one</getetag><getcontentlength>' + Buffer.byteLength(body) + '</getcontentlength>'));
    response.writeHead(207, {'Content-Type':'application/xml'}).end('<multistatus xmlns="DAV:">'
      + row('', '<resourcetype><collection/></resourcetype>') + entries.join('') + '</multistatus>');
  } else {
    const content = files.get(request.url?.slice('/dav/'.length));
    if (!content || request.method !== 'GET') { response.writeHead(404).end(); return; }
    reads++;
    response.writeHead(200, {'Content-Type':'text/plain', 'Content-Length':Buffer.byteLength(content)}).end(content);
  }
});
provider.listen(0, '127.0.0.1');
await once(provider, 'listening');

const directory = await mkdtemp(join(tmpdir(), 'lampbean-remote-browser-'));
const binary = resolve(process.argv[2] || 'target/debug/rd-server');
const env = {...process.env, LAMPBEAN_REMOTE_ALLOW_PRIVATE:'1'};
for (const key of ['LAMPBEAN_ADMIN_USERNAME','LAMPBEAN_ADMIN_PASSWORD','LAMPBEAN_ADMIN_PASSWORD_FILE','LAMPBEAN_ONEDRIVE_CLIENT_ID']) delete env[key];
const server = spawn(binary, ['--listen','127.0.0.1:0','--data-dir',join(directory,'library')], {env,stdio:['ignore','pipe','inherit']});
const lines = createInterface({input:server.stdout});
let browser;
const errors = [];
const button = (page, name) => page.getByRole('button', {name,exact:true});
const link = (page, name) => page.getByRole('link', {name,exact:true});
const textbox = (page, name) => page.getByRole('textbox', {name,exact:true});
const saveScreenshot = async (page, name) => {
  const output = process.env.LAMPBEAN_REMOTE_SCREENSHOTS;
  if (output) { await mkdir(output, {recursive:true}); await page.screenshot({path:join(output,name + '.png')}); }
};
const watch = page => page.on('pageerror', error => errors.push(error.message));
const withinViewport = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth
  && [...document.querySelectorAll('[role=dialog]')].every(dialog => dialog.scrollWidth <= dialog.clientWidth + 1));

try {
  let origin;
  for await (const line of lines) { origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]; if (origin) break; }
  assert.ok(origin, 'The browser test requires a running Lampbean server.');
  const api = origin + '/api/v1';
  browser = await chromium.launch({headless:true, ...(process.env.CHROME_BIN && {executablePath:process.env.CHROME_BIN})});
  const desktop = await browser.newContext({locale:'en-US', viewport:{width:1230,height:800}});
  const request = desktop.request;
  const auth = {name:'Cloud reader',password:randomUUID()};
  assert.ok((await request.post(api + '/auth/register', {data:auth})).ok());
  assert.ok((await request.post(api + '/docs?name=Desk.txt', {data:'A book already on this shelf.',
    headers:{'Content-Type':'application/octet-stream'}})).ok());
  const reports = await (await request.post(api + '/folders', {data:{name:'Reports'}})).json();
  assert.ok(reports.id);

  const page = await desktop.newPage();
  watch(page);
  const release = Promise.withResolvers();
  await desktop.route('**/api/v1/remote/sources', async route => { await release.promise; await route.continue(); }, {times:1});
  const cloudRequest = page.waitForRequest('**/api/v1/remote/sources');
  await page.goto(origin);
  await cloudRequest;
  try {
    await link(page,'Read · Desk').waitFor();
    assert.equal(await page.locator('.lb-cloud-status').count(),0);
  } finally { release.resolve(); }

  await link(page,'Settings').click();
  await page.getByRole('tab',{name:'Plugins',exact:true}).click();
  const webdav = page.getByRole('switch',{name:'Enable WebDAV'});
  await webdav.focus();
  await page.keyboard.press('Space');
  await button(page,'Add shelf · WebDAV').click();
  const connect = page.getByRole('dialog',{name:'Connect WebDAV'});
  await textbox(connect,'Shelf name').fill('Archive');
  await textbox(connect,'Endpoint').fill('http://127.0.0.1:' + provider.address().port + '/dav');
  const token = connect.getByLabel(/^Token/);
  await token.fill('browser-test-token');
  assert.equal(await token.getAttribute('type'),'password');
  const connected = page.waitForResponse(response => response.url() === api + '/remote/sources' && response.request().method() === 'POST');
  await button(connect,'Connect shelf').click();
  const connection = await connected;
  assert.ok(connection.ok(), 'Connect WebDAV returned ' + connection.status() + ' ' + await connection.text() + '\n' + requests.join('\n'));
  await button(page,'Refresh · Archive').waitFor();
  await saveScreenshot(page,'desktop-plugins');
  await button(page,'Refresh · Archive').click();
  await page.getByText('Shelf refreshed.',{exact:true}).waitFor();
  await link(page,'Bookshelf').click();
  await link(page,'Remote shelves 2 to download').click();
  await page.getByRole('heading',{name:'Remote shelves'}).waitFor();
  const source = page.getByRole('combobox',{name:'Source'});
  assert.match(await source.innerText(),/All sources/);
  await saveScreenshot(page,'desktop-catalogue');
  assert.equal(await withinViewport(page),true);

  await source.click();
  await page.getByRole('option',{name:'Archive',exact:true}).click();
  await page.getByRole('searchbox',{name:'Search remote shelves',exact:true}).fill('Waters.txt');
  const remoteBook = button(page,'Download and read · Waters');
  await remoteBook.press('Enter');
  const download = page.getByRole('dialog',{name:'Download book',exact:true});
  await download.getByRole('combobox',{name:'Save to folder'}).waitFor();
  await page.keyboard.press('Escape');
  await download.waitFor({state:'hidden'});
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Download and read · Waters');
  await remoteBook.press('Enter');
  assert.equal(reads,0,'Selecting a cloud book does not start its download');
  await download.getByRole('combobox',{name:'Save to folder'}).click();
  await page.getByRole('option',{name:'Reports',exact:true}).click();
  await saveScreenshot(page,'desktop-destination');
  const downloadResponse = () => page.waitForResponse(response => response.url().endsWith('/download') && response.ok());
  const firstDownload = downloadResponse();
  await button(download,'Download and read').click();
  const firstResponse = await firstDownload;
  const firstRequest = firstResponse.request().postDataJSON();
  const book = await firstResponse.json();
  assert.equal(firstRequest.folder_id,reports.id);
  assert.equal(firstRequest.redownload,false);
  assert.match(firstRequest.request_id,/^[0-9a-f-]{36}$/);
  assert.equal(book.cloud_downloaded,true);
  await page.locator('#article .rd-book').getByText(files.get('Waters.txt'),{exact:true}).waitFor();

  const annotation = {id:'my-note', type:'highlight', quote:'Rivers collect rainfall',
    locator_start:{v:1,kind:'reflow',doc_hash:book.hash,section:0,para:0,offset:0}};
  assert.ok((await request.post(api + '/docs/' + book.id + '/annotations', {data:annotation})).ok());
  await page.goto(origin + '/?shelf=remote');
  await link(page,'Read · Waters').waitFor();
  await button(page,'Download again · Waters').click();
  const again = page.getByRole('dialog',{name:'Download book again',exact:true});
  assert.match(await again.getByRole('combobox',{name:'Save to folder'}).innerText(),/Reports/);
  const secondDownload = downloadResponse();
  await button(again,'Download again and read').click();
  const secondResponse = await secondDownload;
  assert.equal(secondResponse.request().postDataJSON().redownload,true);
  assert.equal((await secondResponse.json()).id,book.id);
  assert.equal(reads,2);
  await page.locator('#article .rd-book').waitFor();
  assert.ok((await (await request.get(api + '/docs/' + book.id + '/annotations')).json()).some(row => row.id === annotation.id));

  const socket = page.waitForEvent('websocket');
  await page.goto(origin + '/?shelf=remote');
  await link(page,'Read · Waters').waitFor();
  await socket;
  assert.equal((await request.delete(api + '/docs/' + book.id)).status(),204);
  await button(page,'Download and read · Waters').waitFor();
  assert.ok((await request.post(api + '/trash/' + book.id + '/restore')).ok());
  await link(page,'Read · Waters').waitFor();

  await link(page,'Download history').click();
  const historyHeading = page.getByRole('heading',{name:'Download history'});
  await historyHeading.waitFor();
  assert.ok((await historyHeading.boundingBox()).y < 400);
  const history = page.locator('.st-download-history');
  await history.getByText('Downloaded again').waitFor();
  assert.equal(await history.getByText('Waters',{exact:true}).count(),2);
  await saveScreenshot(page,'desktop-history');
  await button(page,'Clear history').click();
  const confirm = page.getByRole('dialog',{name:'Clear download history?'});
  await confirm.getByText('Downloaded books will stay in the library.').waitFor();
  await button(confirm,'Cancel').click();
  await confirm.waitFor({state:'hidden'});
  assert.equal(await history.getByText('Waters',{exact:true}).count(),2);
  await button(page,'Clear history').click();
  await button(confirm,'Clear history').click();
  await page.getByText('No downloads recorded.').waitFor();
  assert.ok((await request.get(api + '/docs/' + book.id)).ok());

  await page.goto(origin);
  const checked = link(page,'Read · Waters').locator('.lb-cloud-status');
  await checked.waitFor();
  assert.equal(await checked.getAttribute('aria-label'),'Downloaded to library');
  assert.equal(await link(page,'Read · Waters').count(),1);
  assert.equal(await link(page,'Read · Desk').locator('.lb-cloud-status').count(),0);
  await page.waitForFunction(async id => {
    const {shelfSession,cachedShelf} = await import('/assets/offline.js');
    const cached = await cachedShelf(await shelfSession(), '/api/v1/docs');
    return !!cached && JSON.parse(await cached.text()).some(row => row.id === id);
  },book.id);
  await desktop.setOffline(true);
  await page.reload();
  await checked.waitFor();
  await link(page,'Read · Waters').click();
  await page.locator('#article .rd-book').getByText(files.get('Waters.txt'),{exact:true}).waitFor();
  await desktop.setOffline(false);

  const mobile = await browser.newContext({locale:'zh-CN',viewport:{width:375,height:812},isMobile:true,hasTouch:true,
    reducedMotion:'reduce',colorScheme:'dark'});
  assert.ok((await mobile.request.post(api + '/auth/login',{data:auth})).ok());
  const phone = await mobile.newPage();
  watch(phone);
  await phone.goto(origin + '/?shelf=remote');
  await phone.getByRole('heading',{name:'远程书架',exact:true}).waitFor();
  await button(phone,'下载并阅读 · Geology').waitFor();
  await saveScreenshot(phone,'mobile-catalogue');
  await button(phone,'下载并阅读 · Geology').tap();
  const rootDownload = phone.getByRole('dialog',{name:'下载书籍',exact:true});
  assert.match(await rootDownload.getByRole('combobox',{name:'保存到文件夹'}).innerText(),/书架根目录/);
  assert.equal(await withinViewport(phone),true);
  await saveScreenshot(phone,'mobile-destination');
  const rootResponse = phone.waitForResponse(response => response.url().endsWith('/download') && response.ok());
  await button(rootDownload,'下载并阅读').tap();
  assert.equal((await rootResponse).request().postDataJSON().folder_id,null);
  await phone.locator('#article .rd-book').waitFor();
  await phone.setViewportSize({width:844,height:390});
  await phone.goto(origin + '/?shelf=remote');
  await button(phone,'列表').tap();
  await button(phone,'重新下载 · Geology').waitFor();
  assert.equal(await withinViewport(phone),true);
  await phone.setViewportSize({width:375,height:812});

  // The UI state machine is exercised without using a real Microsoft account.
  let polls = 0, authorized = null;
  const clientID = randomUUID();
  await mobile.route('**/api/v1/remote/onedrive/authorize', async route => {
    assert.equal(route.request().postDataJSON().client_id,clientID);
    await route.fulfill({json:{id:'microsoft-login',user_code:'BOOK-1234',verification_uri:'https://microsoft.com/devicelogin',expires_in:60,interval:1}});
  });
  await mobile.route('**/api/v1/remote/onedrive/authorize/microsoft-login', route =>
    route.fulfill({json:{status:++polls > 1 ? 'authorized' : 'pending',interval:1}}));
  await mobile.route('**/api/v1/remote/sources', async route => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    authorized = route.request().postDataJSON();
    await route.fulfill({json:{id:'microsoft-login',name:authorized.name,provider:'onedrive',enabled:true}});
  });
  await phone.goto(origin + '/settings#plugins');
  await phone.getByRole('switch',{name:'启用 Microsoft OneDrive'}).tap();
  await button(phone,'添加书架 · Microsoft OneDrive').tap();
  const microsoft = phone.getByRole('dialog',{name:'连接 Microsoft OneDrive'});
  await button(microsoft,'改用访问令牌').tap();
  assert.equal(await microsoft.getByLabel('访问令牌',{exact:true}).getAttribute('type'),'password');
  await button(microsoft,'使用微软登录').tap();
  await textbox(microsoft,'书架名称').fill('OneDrive archive');
  await microsoft.getByRole('textbox',{name:/应用程序（客户端）ID/}).fill(clientID);
  await button(microsoft,'使用微软账号登录').tap();
  await textbox(microsoft,'登录代码').waitFor();
  assert.equal(await withinViewport(phone),true);
  await saveScreenshot(phone,'mobile-microsoft');
  await microsoft.getByText('已登录微软账号。').waitFor();
  await button(microsoft,'连接书架').tap();
  await microsoft.waitFor({state:'hidden'});
  assert.deepEqual(authorized,{name:'OneDrive archive',provider:'onedrive',options:{},authorization_id:'microsoft-login'});

  await page.goto(origin + '/settings#plugins');
  await webdav.click();
  await page.getByText('WebDAV · Disabled',{exact:true}).waitFor();
  await page.goto(origin + '/?shelf=remote');
  await page.getByText('No remote shelves connected',{exact:true}).waitFor();
  await page.goto(origin + '/settings#plugins');
  await webdav.click();
  await button(page,'Disconnect · Archive').click();
  const disconnect = page.getByRole('dialog',{name:'Disconnect shelf?'});
  await button(disconnect,'Disconnect').click();
  await page.getByText('Shelf disconnected.').waitFor();
  await page.goto(origin);
  await link(page,'Read · Waters').locator('.lb-cloud-status').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Remote shelf browser checks passed for real WebDAV, downloads to folder and root, history, trash, restore, offline reading, provider disable and disconnect, mobile, and mocked OneDrive device sign-in.');
} finally {
  await browser?.close();
  provider.closeAllConnections();
  provider.close();
  if (server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  await rm(directory,{recursive:true,force:true});
}
