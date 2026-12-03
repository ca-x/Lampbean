import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { seedBooks } from './book-fixtures.mjs';

const directory = await mkdtemp(join(tmpdir(), 'lampbean-zlibrary-browser-'));
const env = { ...process.env };
for (const key of ['LAMPBEAN_ADMIN_USERNAME', 'LAMPBEAN_ADMIN_PASSWORD', 'LAMPBEAN_ADMIN_PASSWORD_FILE', 'LAMPBEAN_ZLIBRARY_PROXY']) delete env[key];
env.LAMPBEAN_ZLIBRARY_MIRRORS = ' https://Approved.Example./ ';
const server = spawn(resolve(process.argv[2] || 'target/debug/rd-server'), ['--listen', '127.0.0.1:0', '--data-dir', directory], {
  env, stdio:['ignore', 'pipe', 'inherit'],
});
const lines = createInterface({ input:server.stdout });
const button = (scope, name) => scope.getByRole('button', { name, exact:true });
let browser;
try {
  let origin;
  for await (const line of lines) {
    origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) break;
  }
  assert.ok(origin, 'Lampbean must start before exercising the catalog');
  const api = origin + '/api/v1';
  browser = await chromium.launch({ headless:true, ...(process.env.CHROME_BIN && { executablePath:process.env.CHROME_BIN }) });
  const context = await browser.newContext({ locale:'en-US', viewport:{ width:390, height:844 }, serviceWorkers:'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const request = context.request;
  assert.ok((await request.post(api + '/auth/register', { data:{ name:'Catalog reader', password:randomUUID() } })).ok());
  const [document] = await seedBooks(request, api);
  const folder = await (await request.post(api + '/folders', { data:{ name:'Reference' } })).json();
  assert.ok(folder.id);

  const source = { id:'z-library-catalog', name:'Z-Library', provider:'zlibrary', enabled:true, last_synced_at:1, undownloaded_count:0 };
  const sourcePath = api + '/remote/zlibrary/sources';
  const sessionKey = randomUUID(), replacementSession = randomUUID();
  let mirror = 'https://mirror.example', proxyMode = 'custom';
  let connected = false, tested = false, selected = false, downloaded = false;
  await context.route(api + '/remote/sources', route => route.fulfill({ json:connected ? [source] : [] }));
  await context.route(sourcePath, async route => {
    assert.equal(route.request().method(), 'POST');
    const input = route.request().postDataJSON();
    assert.equal(input.mirror, mirror);
    assert.deepEqual(input.auth, { method:'session', user_id:'42', user_key:sessionKey });
    assert.deepEqual(input.proxy, { mode:'custom', url:'socks5h://proxy.example:1080' });
    connected = true;
    await route.fulfill({ json:source });
  });
  await context.route(api + '/remote/sources/' + source.id + '/sync', async route => {
    tested = true;
    await route.fulfill({ json:source });
  });
  await context.route(sourcePath + '/' + source.id, async route => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json:{ mirror, proxy_mode:proxyMode } });
    }
    assert.equal(route.request().method(), 'PUT');
    const input = route.request().postDataJSON();
    if (proxyMode === 'custom') {
      assert.deepEqual(input, { name:source.name, mirror:'https://Mirror.Example./', proxy:{ mode:'direct' } });
      proxyMode = 'direct';
    } else {
      assert.deepEqual(input, { name:source.name, mirror:'https://replacement.example',
        auth:{ method:'session', user_id:'42', user_key:replacementSession } });
      mirror = input.mirror;
    }
    await route.fulfill({ json:source });
  });
  const searchPages = [];
  const resultFor = page => ({ reference:page === 1 ? '21:ab11cd' : '22:ab12cd', title:'Garden atlas ' + page, author:'A. Reader',
    language:'english', format:'epub', year:2024, size:512 });
  await context.route(sourcePath + '/' + source.id + '/search', async route => {
    const body = route.request().postDataJSON();
    assert.deepEqual(body, { query:'Garden atlas', format:'epub', language:'english', page:body.page });
    searchPages.push(body.page);
    await route.fulfill({ json:{ books:[resultFor(body.page)], page:body.page, has_more:body.page === 1 } });
  });
  await context.route(sourcePath + '/' + source.id + '/books', async route => {
    assert.deepEqual(route.request().postDataJSON(), { reference:'22:ab12cd' });
    selected = true;
    await route.fulfill({ json:{ id:'online-edition' } });
  });
  await context.route(api + '/remote/books/online-edition/download', async route => {
    assert.ok(selected);
    const body = route.request().postDataJSON();
    assert.equal(body.folder_id, folder.id);
    assert.equal(body.redownload, false);
    assert.match(body.request_id, /^[\da-f-]{36}$/);
    downloaded = true;
    await route.fulfill({ json:document });
  });

  await page.goto(origin + '/settings#plugins');
  const enable = page.getByRole('switch', { name:'Enable Z-Library' });
  assert.equal(await enable.getAttribute('aria-checked'), 'false');
  await enable.click();
  await button(page, 'Add shelf · Z-Library').click();
  const connect = page.getByRole('dialog', { name:'Connect Z-Library' });
  assert.deepEqual(await connect.locator('datalist option').evaluateAll(options => options.map(option => option.value)),
    ['https://zlib.bz', 'https://approved.example']);
  await connect.getByLabel('Mirror URL').fill(mirror);
  const pick = async (name, next) => {
    await page.getByRole('combobox', { name, exact:true }).click();
    await page.getByRole('option', { name:next, exact:true }).click();
  };
  await pick('Account connection', 'Import an existing session');
  await connect.getByLabel('remix_userid').fill('42');
  await connect.getByLabel('remix_userkey').fill(sessionKey);
  await pick('Connection proxy', 'Custom proxy');
  await connect.getByLabel('Proxy URL').fill('socks5h://proxy.example:1080');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await button(connect, 'Connect shelf').click();
  await connect.waitFor({ state:'hidden' });
  await button(page, 'Test connection · Z-Library').click();
  await page.getByText('Connection test passed.').waitFor();
  await button(page, 'Edit connection · Z-Library').click();
  const edit = page.getByRole('dialog', { name:'Edit Z-Library connection' });
  await edit.getByLabel('Mirror URL').fill('https://Mirror.Example./');
  await edit.getByText('Keep current session').waitFor();
  await pick('Connection proxy', 'Direct connection');
  await button(page, 'Save connection').click();
  await edit.waitFor({ state:'hidden' });

  await button(page, 'Edit connection · Z-Library').click();
  await edit.getByLabel('Mirror URL').fill('https://replacement.example');
  await edit.getByText('Sign in again or import a session for the new mirror.').waitFor();
  await edit.getByLabel('Z-Library email').waitFor();
  await pick('Account connection', 'Import an existing session');
  await edit.getByLabel('remix_userid').fill('42');
  await edit.getByLabel('remix_userkey').fill(replacementSession);
  await button(edit, 'Save connection').click();
  await edit.waitFor({ state:'hidden' });
  assert.equal(mirror, 'https://replacement.example');

  await page.goto(origin + '/?shelf=remote');
  await page.getByRole('link', { name:'Find books online' }).click();
  await pick('Format', 'EPUB');
  await pick('Language', 'English');
  const query = page.getByRole('searchbox', { name:'Title, author or ISBN' });
  await query.fill('Garden atlas');
  await query.press('Enter');
  await button(page, 'Download · Garden atlas 1').waitFor();
  await button(page, 'Next').click();
  await button(page, 'Download · Garden atlas 2').click();
  const download = page.getByRole('dialog', { name:'Download book' });
  assert.equal(selected, false, 'Preparing a catalog item should wait for download confirmation');
  await pick('Save to folder', 'Reference');
  await button(download, 'Download and read').click();
  await page.waitForURL(url => url.pathname === '/reader' && url.searchParams.get('id') === document.id);
  assert.ok(tested && downloaded);
  assert.deepEqual(searchPages, [1, 2]);
  assert.deepEqual(errors, []);
  console.log('Z-Library browser mirror changes, proxy settings, search and selected folder verified');
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    server.kill();
    await once(server, 'exit');
  }
  await rm(directory, { recursive:true, force:true });
}
