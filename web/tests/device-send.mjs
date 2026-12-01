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

const data = await mkdtemp(join(tmpdir(), 'lampbean-device-send-'));
const executable = resolve(process.argv[2] || 'target/debug/rd-server');
const sameOriginAssets = process.env.DEVICE_SEND_ASSETS;
const host = spawn(executable, ['--data-dir', data, '--listen', '127.0.0.1:0'], {stdio:['ignore','pipe','inherit']});
let browser;

try {
  let origin;
  const lines = createInterface({input:host.stdout});
  for await (const line of lines) {
    origin = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (origin) break;
  }
  lines.close();
  assert(origin, 'rd-server did not provide an address');

  browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {});
  const context = await browser.newContext({locale:'en-US', viewport:{width:1180,height:920}, serviceWorkers:'block'});
  const register = await context.request.post(origin + '/api/v1/auth/register', {data:{name:'Reader for delivery', password:randomUUID()}});
  assert.ok(register.ok(), await register.text());
  const me = await (await context.request.get(origin + '/api/v1/me')).json();
  const [book] = await seedBooks(context.request, origin + '/api/v1');
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  // Serve rebuilt assets when testing UI changes against an existing local binary.
  if (sameOriginAssets) await context.route(origin + '/assets/app/**', route => {
    const asset = new URL(route.request().url()).pathname.slice('/assets/app/'.length);
    return route.fulfill({path:join(sameOriginAssets, asset)});
  });

  const settings = {
    kindle:{available:true, enabled:false, revision:0, config:null},
    boox:{available:true, enabled:false, revision:0, config:null},
  };
  const sends = [];
  let badPassword = true, conflict = true;
  await context.route('**/api/v1/plugins/device-send**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    assert.equal(request.headers()['x-lampbean-owner'], me.id);
    if (request.method() === 'GET') return route.fulfill({json:settings});
    const [,kind,operation] = path.match(/\/device-send\/(kindle|boox)\/(enabled|settings|discover)$/);
    const plugin = settings[kind], {revision, ...draft} = request.postDataJSON();
    assert.equal(revision, plugin.revision);
    if (operation === 'discover') {
      assert.equal(plugin.config.network, '192.168.18.0/24');
      return route.fulfill({json:[{model:'Boox Test Reader',address:'192.168.18.42'}]});
    }
    if (operation === 'enabled') plugin.enabled = draft.enabled;
    if (operation === 'settings') {
      assert(plugin.enabled);
      if (kind === 'kindle') {
        const {password, ...publicFields} = draft;
        assert.equal(password, plugin.config ? undefined : 'local-fixture-secret');
        const host = draft.host.replace(/\.+$/, '').toLowerCase();
        assert.equal(host, 'smtp.gmail.com');
        assert.equal(draft.port, 587);
        if (badPassword) {
          badPassword = false;
          return route.fulfill({status:400, json:{message:'Authentication failed'}});
        }
        plugin.config = {...publicFields, host, has_password:true};
      } else plugin.config = draft;
    }
    plugin.revision++;
    return route.fulfill({json:settings});
  });
  await context.route('**/api/v1/docs/*/send/*', route => {
    const request = route.request(), kind = new URL(request.url()).pathname.split('/').at(-1);
    assert.equal(request.headers()['x-lampbean-owner'], me.id);
    assert.equal(request.method(), 'POST');
    assert.equal(request.postDataJSON().revision, settings[kind].revision);
    sends.push(kind);
    if (kind === 'kindle' && conflict) {
      conflict = false;
      settings.kindle.revision++;
      settings.kindle.config.recipient = 'new-device@kindle.com';
      return route.fulfill({status:409, json:{message:'Settings changed'}});
    }
    return route.fulfill({status:204});
  });

  await page.goto(origin + '/settings?lang=en#send-to-e-readers');
  const enable = name => page.getByRole('switch', {name, exact:true});
  const kindleLink = page.getByRole('link', {name:'Configure Kindle'});
  await enable('Enable Send to Kindle').waitFor();
  assert.equal(await kindleLink.count(), 0);
  await enable('Enable Send to Kindle').click();
  await kindleLink.click();
  await page.waitForURL('**#send-to-kindle');
  const kindle = page.getByRole('form', {name:'Kindle delivery settings'});
  await kindle.getByLabel('Kindle email address').fill('sample@kindle.com');
  await kindle.getByLabel('Sender email address').fill('reader@example.test');
  await kindle.getByRole('button', {name:'Use Gmail'}).click();
  await kindle.getByRole('radio', {name:'STARTTLS · 587'}).check();
  await kindle.getByLabel('SMTP password or app password').fill('local-fixture-secret');
  await kindle.getByRole('button', {name:'Test and save'}).click();
  await page.getByRole('alert').filter({hasText:'Could not verify the SMTP connection.'}).waitFor();
  assert.equal(await kindle.getByLabel('Kindle email address').inputValue(), 'sample@kindle.com');
  await kindle.getByRole('button', {name:'Test and save'}).click();
  await page.getByRole('status').filter({hasText:'SMTP connection verified. Settings saved.'}).waitFor();
  assert.equal(await kindle.getByLabel('SMTP password or app password').inputValue(), '');
  await kindle.getByLabel('SMTP server', {exact:true}).fill('SMTP.GMAIL.COM.');
  await kindle.getByLabel('Sender email address').fill('READER@example.test');
  assert.equal(await kindle.getByLabel('SMTP password or app password').getAttribute('required'), null);
  const updating = page.waitForResponse(response => response.url().endsWith('/kindle/settings') && response.ok());
  await kindle.getByRole('button', {name:'Test and save'}).click();
  await updating;
  if (process.env.DEVICE_SEND_SCREENSHOTS) await page.screenshot({path:join(process.env.DEVICE_SEND_SCREENSHOTS,'kindle-desktop.png'),fullPage:true});
  await page.getByRole('link', {name:'Back to plugins'}).click();
  await enable('Enable Send to Boox').click();
  await page.getByRole('link', {name:'Configure Boox'}).click();
  const boox = page.getByRole('form', {name:'Boox delivery settings'});
  await boox.getByLabel('Local subnet').fill('192.168.18.0/24');
  assert(await boox.getByRole('button', {name:'Find devices'}).isDisabled());
  await boox.getByRole('button', {name:'Save settings'}).click();
  await boox.getByRole('button', {name:'Find devices'}).click();
  await boox.getByRole('button', {name:'Boox Test Reader · 192.168.18.42'}).click();
  assert.equal(await boox.getByLabel('Device IP address').inputValue(), '192.168.18.42');
  await boox.getByRole('button', {name:'Save settings'}).click();
  await page.getByRole('status').filter({hasText:'Boox settings saved.'}).waitFor();

  await page.goto(origin + '/');
  await page.getByRole('button', {name:'Book details · ' + book.title}).click();
  const details = page.getByRole('dialog', {name:'Book details'});
  const kindleSend = details.getByRole('button', {name:'Send to Kindle'});
  const confirmation = details.getByRole('form', {name:/^Send to (Kindle|Boox)$/});
  const confirm = confirmation.getByRole('button', {name:'Send book'});
  await kindleSend.click();
  assert.equal(await confirmation.getByRole('button', {name:'Cancel'}).evaluate(node => document.activeElement === node), true);
  await confirmation.getByRole('button', {name:'Cancel'}).click();
  assert.equal(await kindleSend.evaluate(node => document.activeElement === node), true);
  await kindleSend.click();
  await page.keyboard.press('Escape');
  await confirmation.waitFor({state:'hidden'});
  assert.equal(await kindleSend.evaluate(node => document.activeElement === node), true);
  assert.deepEqual(sends, []);
  await kindleSend.click();
  await confirmation.getByText('sample@kindle.com').waitFor();
  await confirm.click();
  await details.getByRole('alert').filter({hasText:'Settings changed.'}).waitFor();
  await kindleSend.click();
  await confirmation.getByText('new-device@kindle.com').waitFor();
  await confirm.click();
  await details.getByRole('status').filter({hasText:'Submitted to your mail service.'}).waitFor();
  await details.getByRole('button', {name:'Send to Boox'}).click();
  await confirmation.getByText('192.168.18.42').waitFor();
  await confirm.click();
  await details.getByRole('status').filter({hasText:'The Boox reader received the file.'}).waitFor();
  assert.deepEqual(sends, ['kindle', 'kindle', 'boox']);
  await context.setOffline(true);
  await details.getByText('Connect to send books.').waitFor();
  assert.equal(await kindleSend.isDisabled(), true);
  assert.equal(await details.getByRole('button', {name:'Send to Boox'}).isDisabled(), true);
  await context.setOffline(false);

  await page.setViewportSize({width:320,height:740});
  await page.goto(origin + '/settings?book=' + encodeURIComponent(book.id) + '&lang=zh-CN#send-to-boox');
  const nativeBook = page.getByRole('region', {name:'发送书籍'});
  await nativeBook.getByRole('heading', {name:book.title}).waitFor();
  assert.deepEqual(sends, ['kindle', 'kindle', 'boox']);
  await nativeBook.getByRole('button', {name:'发送到文石'}).click();
  await nativeBook.getByText('192.168.18.42').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  if (process.env.DEVICE_SEND_SCREENSHOTS) await page.screenshot({path:join(process.env.DEVICE_SEND_SCREENSHOTS,'boox-mobile.png'),fullPage:true});
  assert.deepEqual(sends, ['kindle', 'kindle', 'boox']);

  settings.boox.available = false;
  await page.goto(origin + '/settings?lang=en#send-to-e-readers');
  await enable('Enable Send to Kindle').waitFor();
  assert.equal(await enable('Enable Send to Boox').count(), 0);
  await enable('Enable Send to Kindle').click();
  await page.getByRole('link', {name:'Configure Kindle'}).waitFor({state:'hidden'});
  await page.goto(origin + '/');
  const detailsApi = page.waitForResponse(response => response.url().endsWith('/plugins/device-send'));
  await page.getByRole('button', {name:'Book details · ' + book.title}).click();
  await detailsApi;
  assert.equal(await details.getByRole('button', {name:'Send to Kindle'}).count(), 0);
  assert.equal(await details.getByRole('button', {name:'Send to Boox'}).count(), 0);
  assert.deepEqual(errors, []);
  console.log('Send to Kindle and Boox passed English desktop and Chinese 320px browser flows with controlled transport responses.');
} finally {
  await browser?.close();
  if (host.exitCode === null) {
    const closed = once(host,'close'); host.kill(); await closed;
  }
  await rm(data,{recursive:true,force:true});
}
