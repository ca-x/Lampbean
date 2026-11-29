import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';

// Run against real embedded files, an empty SQLite library and an HttpOnly browser session.
const binaries = resolve(process.argv[2] || '../target/debug');
const directory = await mkdtemp(join(tmpdir(), 'lampbean-browser-'));
const services = [];
const browser = await chromium.launch({
  ...(process.env.CHROME_BIN && { executablePath: process.env.CHROME_BIN }),
  headless: true,
});
const errors = [];
async function launch(binary, name, values = {}) {
  const env = { ...process.env };
  for (const key of ['LAMPBEAN_ADMIN_USERNAME', 'LAMPBEAN_ADMIN_PASSWORD', 'LAMPBEAN_ADMIN_PASSWORD_FILE']) delete env[key];
  const processHandle = spawn(join(binaries, binary), ['--data-dir', join(directory, name), '--listen', '127.0.0.1:0'], {
    env: { ...env, ...values }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  services.push(processHandle);
  const output = createInterface({ input: processHandle.stdout });
  try {
    for await (const line of output) {
      const url = line.match(/http:\/\/127\.0\.0\.1:\d+\S*/)?.[0];
      if (url) return url;
    }
    throw new Error('The service exited before opening its library.');
  } finally { output.close(); }
}
function observe(page) { page.on('pageerror', error => errors.push(error.message)); }
async function form(page, name, password) {
  await page.getByLabel('Username', { exact: true }).fill(name);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.locator('form button[type=submit]').click();
}

try {
  const origin = await launch('rd-server', 'server');
  const ctx = await browser.newContext({locale:'en-US', viewport:{width:1230,height:800}});
  const page = await ctx.newPage();
  observe(page);
  await page.goto(origin + '/notes');
  await page.waitForURL('**/setup?next=*');
  const password = randomUUID();
  await form(page, 'First reader', password);
  await page.waitForURL('**/notes');
  await page.getByRole('heading', {level:1}).waitFor();
  await page.getByRole('link', {name:'Bookshelf',exact:true}).click();
  await page.getByRole('button', {name:'Add sample books'}).click();
  const title = 'On Keeping Field Notes';
  await page.getByRole('link', {name:'Read · ' + title,exact:true}).waitFor();
  await page.locator('.connection-link').click();
  await page.waitForFunction(() => document.activeElement?.id === 'connection');
  assert.equal(await page.locator('.library-sidebar').innerText().then(text=>text.includes(origin)),false);
  await page.getByRole('link', {name:'Bookshelf',exact:true}).click();
  await page.getByRole('link', {name:'Read · ' + title,exact:true}).click();
  await page.locator('#article .rd-book').waitFor();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
  await page.goto(origin);
  await page.getByRole('link', {name:'Read · ' + title,exact:true}).waitFor();

  await ctx.setOffline(true);
  await page.reload();
  await page.getByRole('link', {name:'Read · ' + title,exact:true}).waitFor();
  await ctx.setOffline(false);
  await page.goto(origin + '/settings');
  await page.getByRole('button', {name:'Sign out',exact:true}).click();
  await page.waitForURL('**/login');
  await page.goto(origin + '/admin');
  await page.waitForURL('**/login?next=*');
  await form(page, 'First reader', password);
  await page.waitForURL('**/admin');
  await page.getByRole('heading', {level:1}).waitFor();

  const configured = await launch('rd-server', 'configured', {LAMPBEAN_ADMIN_USERNAME:'Other reader',LAMPBEAN_ADMIN_PASSWORD:password});
  await page.goto(configured + '/setup');
  await page.waitForURL('**/login');
  await form(page, 'Other reader', password);
  await page.getByRole('heading', {name:'Bookshelf',exact:true}).waitFor();

  const device = await launch('rd-local', 'device');
  const phone = await browser.newContext({locale:'zh-CN',viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const local = await phone.newPage();
  observe(local);
  await local.goto(device);
  await local.getByRole('heading', {name:'我的书架'}).waitFor();
  assert.equal(new URL(local.url()).search, '');
  assert.match(await local.title(), /灯豆阅读/);
  assert.equal(await local.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await local.setViewportSize({width:820,height:1180});
  await local.locator('.connection-link').waitFor();
  assert.deepEqual(errors, []);
  console.log('Browser checks passed for setup, login, return links, localhost, shelf, EPUB, offline reopen, sign-out, phone and tablet.');
} finally {
  await browser.close();
  await Promise.all(services.map(async service => {
    if (service.exitCode !== null || service.signalCode) return;
    const done = once(service, 'exit');
    service.kill();
    await done;
  }));
  await rm(directory, {recursive:true,force:true});
}
