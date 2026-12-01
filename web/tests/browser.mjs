import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { navigationThemes } from './navigation-themes.mjs';
import { readingPlan } from './reading-plan.mjs';
import { profileTokens } from './profile-tokens.mjs';
import { adminMetrics } from './admin-metrics.mjs';
import { noteCards } from './note-cards.mjs';
import { settingsTrash } from './settings-trash.mjs';
import { desktopOrganizer, touchOrganizer } from './shelf-organizer.mjs';
import { offlineShelfSearch, shelfSearchAndScale } from './shelf-search.mjs';
import { seedBooks } from './book-fixtures.mjs';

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
  let password = randomUUID();
  await form(page, 'First reader', password);
  await page.waitForURL('**/notes');
  await page.getByRole('heading', {level:1}).waitFor();
  await page.getByRole('link', {name:'Bookshelf',exact:true}).click();
  await page.getByText('Your bookshelf is empty', {exact:true}).waitFor();
  await profileTokens(browser, ctx, origin);
  await readingPlan(browser, ctx, origin);
  await settingsTrash(page, origin);
  await seedBooks(ctx.request, origin + '/api/v1');
  await page.reload();
  const title = 'On Keeping Field Notes';
  await page.getByRole('link', {name:'Read · ' + title,exact:true}).waitFor();
  await desktopOrganizer(page, origin);
  assert.equal(await page.locator('.connection-link').count(), 0);
  assert.equal(await page.locator('.library-sidebar').innerText().then(text => text.includes(origin)), false);
  await page.getByRole('link', {name:'Settings',exact:true}).click();
  await navigationThemes(page);
  await page.getByRole('tab', {name:'About',exact:true}).click();
  await page.getByRole('heading', {name:'Phones and tablets'}).waitFor();
  const version = (await page.locator('.st-about-product small').innerText()).match(/Version ([\d.]+) · Build \d+/)?.[1];
  assert.ok(version);
  assert.equal(await page.getByRole('link', {name:'Download Android · APK'}).getAttribute('href'),
    'https://github.com/ca-x/Lampbean/releases/download/v'+version+'/Lampbean-'+version+'-android-arm64-v8a-x86_64.apk');
  await page.getByText('Device build for self-signing').waitFor();
  const connections = page.getByRole('tab', {name:'Connections',exact:true});
  await connections.click();
  await page.getByRole('tab', {name:'Connections',exact:true,selected:true}).waitFor();
  assert.equal(await connections.evaluate(el => el === document.activeElement), true);
  // Loopback addresses are device-specific. Supply the address the user wants to encode.
  const address = 'http://192.0.2.18:8080';
  await page.getByRole('textbox', {name:'Address for other devices',exact:true}).fill(address);
  const qrRequest = page.waitForResponse(r => r.url() === origin + '/api/v1/transfer/qr' && r.request().method() === 'POST');
  await page.getByRole('button', {name:'Generate QR code',exact:true}).click();
  const qr = await qrRequest;
  assert.ok(qr.ok());
  assert.deepEqual(qr.request().postDataJSON(), {url:address});
  await page.getByRole('img', {name:'QR code for this library’s address',exact:true}).evaluate(img => img.decode());
  await page.goto(origin + '/settings#account');
  const profile = page.getByRole('dialog', {name:'Profile', exact:true});
  await profile.getByLabel('Nickname', {exact:true}).fill('Field reader');
  await profile.getByRole('button', {name:'Save nickname'}).click();
  await profile.getByText('Nickname saved.').waitFor();
  const avatar = profile.locator('input[type=file]');
  await avatar.setInputFiles(resolve(import.meta.dirname, '../../client/web/assets/mark.png'));
  await profile.getByText('Profile photo updated.').waitFor();
  await page.waitForFunction(() => document.querySelector('.profile-trigger img')?.naturalWidth > 0);
  await profile.getByRole('button', {name:'Remove photo'}).click();
  await profile.getByText('Profile photo removed.').waitFor();
  await profile.getByText('Change password', {exact:true}).click();
  const changed = randomUUID();
  await profile.getByLabel('Current password', {exact:true}).fill('incorrect-password');
  await profile.getByLabel('New password', {exact:true}).fill(changed);
  await profile.getByRole('button', {name:'Update password'}).click();
  await profile.getByRole('alert').filter({hasText:'Check your current password.'}).waitFor();
  await profile.getByLabel('Current password', {exact:true}).fill(password);
  await profile.getByRole('button', {name:'Update password'}).click();
  await profile.getByText('Password updated.').waitFor();
  password = changed;
  await page.keyboard.press('Escape');
  await page.waitForURL('**/settings');
  await page.getByRole('button', {name:'Profile · Field reader'}).waitFor();
  await page.getByRole('link', {name:'Bookshelf',exact:true}).click();
  await page.getByRole('link', {name:'Read · ' + title,exact:true}).click();
  await page.locator('#article .rd-book').waitFor();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
  await page.goto(origin);
  await page.getByRole('link', {name:'Read · ' + title,exact:true}).waitFor();

  await ctx.setOffline(true);
  await page.reload();
  await page.getByRole('link', {name:'Read · ' + title,exact:true}).waitFor();
  await offlineShelfSearch(page);
  await page.getByRole('button', {name:'Profile · Field reader'}).click();
  assert.equal(await profile.getByLabel('Nickname', {exact:true}).isDisabled(), true);
  await page.keyboard.press('Escape');
  await ctx.setOffline(false);
  await page.goto(origin + '/settings');
  await page.getByRole('button', {name:'Sign out',exact:true}).click();
  await page.waitForURL('**/login');
  await page.goto(origin + '/admin');
  await page.waitForURL('**/login?next=*');
  await form(page, 'First reader', password);
  await page.waitForURL('**/admin');
  await page.getByRole('tab', {name:'Invitations',exact:true}).click();
  await page.waitForURL('**/admin#invitations');
  await page.getByRole('button', {name:'Create invitation'}).waitFor();
  await page.getByRole('tab', {name:'Registration',exact:true}).click();
  await page.getByRole('switch', {name:'Allow public registration'}).waitFor();

  await adminMetrics(page, origin);
  await noteCards(page, origin);

  const configured = await launch('rd-server', 'configured', {LAMPBEAN_ADMIN_USERNAME:'Other reader',LAMPBEAN_ADMIN_PASSWORD:password});
  await page.goto(configured + '/setup');
  await page.waitForURL('**/login');
  await form(page, 'Other reader', password);
  await page.getByRole('heading', {name:'Bookshelf',exact:true}).waitFor();
  await shelfSearchAndScale(page, configured);

  const device = await launch('rd-local', 'device');
  const phone = await browser.newContext({locale:'zh-CN',viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const local = await phone.newPage();
  observe(local);
  await local.goto(device);
  await local.getByRole('heading', {name:'我的书架'}).waitFor();
  assert.equal(new URL(local.url()).search, '');
  assert.match(await local.title(), /灯豆阅读/);
  assert.equal(await local.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await local.getByRole('button', {name:/个人资料/}).click();
  assert.equal(await local.getByRole('dialog').getByText('修改密码').count(), 0);
  await local.keyboard.press('Escape');
  await local.goto(new URL('/settings?lang=zh-CN#about',device).href);
  await local.getByRole('tab',{name:'关于',selected:true}).waitFor();
  await local.getByRole('tabpanel',{name:'关于'}).getByText('本机书库',{exact:true}).waitFor();
  await local.getByRole('heading',{name:'桌面客户端'}).waitFor();
  await local.goto(new URL('/',device).href);
  await touchOrganizer(local);
  await local.setViewportSize({width:820,height:1180});
  await local.locator('.connection-link').click();
  await local.waitForFunction(() => document.activeElement?.id === 'connection');
  assert.deepEqual(errors, []);
  console.log('Browser checks passed for setup, login, profile writes, offline identity, admin tabs, return links, library connections, shelf drag and drop, EPUB, phone and tablet.');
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
