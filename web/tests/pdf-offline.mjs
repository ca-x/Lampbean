import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { chromium } from 'playwright';

// Only page 10 uses GB-EUC-H (no ToUnicode map) and the unembedded Symbol font.
export async function checkOfflinePdf(browser, session, upstream, work) {
  const book = await readFile(new URL('./fixtures/books/offline-fonts.pdf', import.meta.url));
  const upload = await session.request.post(upstream + '/api/v1/docs?name=Offline%20fonts.pdf', {
    data:book, headers:{'Content-Type':'application/octet-stream'},
  });
  assert.ok(upload.ok());
  const {id} = await upload.json();
  const reader = '/reader?id=' + id + '&lang=en';
  const viewport = {width:1200, height:820};
  const reference = await browser.newContext({viewport, serviceWorkers:'block', storageState:await session.storageState()});
  async function lastPageInk(page) {
    const last = page.locator('.page[data-page="9"]');
    await last.locator('.textLayer').getByText('中文离线阅读', {exact:false}).waitFor();
    const image = await last.locator('canvas').evaluate(canvas => canvas.toDataURL());
    return createHash('sha256').update(image).digest('hex');
  }
  let expectedInk;
  try {
    const page = await reference.newPage();
    await page.goto(upstream + reader + '&page=9');
    await page.locator('body.ready').waitFor();
    expectedInk = await lastPageInk(page);
  } finally {
    await reference.close();
  }

  const install = Promise.withResolvers(), requests = [];
  const font = '/assets/pdf/standard_fonts/FoxitSymbol.pfb';
  let disconnected = false, failFont = true;
  const gateway = http.createServer(async (req, res) => {
    if (disconnected) { req.socket.destroy(); return; }
    requests.push({url:req.url, range:req.headers.range});
    if (req.url === '/offline-shell.json') await install.promise;
    if (req.url === font && failFont) { res.writeHead(503).end(); return; }
    const remote = http.request(upstream + req.url, {method:req.method, headers:req.headers}, incoming => {
      res.writeHead(incoming.statusCode, incoming.headers);
      incoming.pipe(res);
    });
    remote.on('error', () => res.destroy());
    req.pipe(remote);
  });
  gateway.listen(0,'127.0.0.1');
  await once(gateway,'listening');
  const origin = 'http://127.0.0.1:' + gateway.address().port;
  const profile = () => chromium.launchPersistentContext(join(work,'pdf-profile'), {
    viewport, executablePath:process.env.CHROME_BIN, locale:'en-US',
  });
  let ctx;
  try {
    ctx = await profile();
    await ctx.addCookies(await session.cookies());
    let page = await ctx.newPage();
    let originals = 0;
    page.on('response', r => { if (r.url().endsWith('/file') && r.status() === 200) originals++; });
    await page.goto(origin + reader);
    await page.locator('body.ready').waitFor();
    assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), false);
    // Hosts without a Helvetica substitute fetch this font to render page 1.
    const firstPageFont = '/assets/pdf/standard_fonts/LiberationSans-Regular.ttf';
    assert.ok(!requests.some(r => /\/(cmaps|standard_fonts)\//.test(r.url) && r.url !== firstPageFont));
    await page.locator('#tools').click();
    const save = page.getByRole('button', {name:'Save for offline reading'});
    await save.click();
    const cancel = page.getByRole('button', {name:/Cancel.*%/});
    await cancel.click();
    await save.click();
    install.resolve();
    await page.locator('#notice:not([hidden])').waitFor();
    assert.notEqual(await page.locator('#notice').innerText(), 'Available offline');
    assert.ok(requests.some(r => r.url === font));
    assert.equal(originals, 0);
    failFont = false;
    await save.click();
    await page.getByText('Available offline',{exact:true}).waitFor();
    assert.equal(originals, 1);
    const counts = await page.evaluate(async () => {
      const {pdfCacheName} = await import('/assets/pdf-offline.js');
      const {digests} = await import('/assets/app/version.js');
      const files = Object.keys(digests).filter(p => p.startsWith('/assets/pdf/') && !p.includes('/LICENSE'));
      const stored = new Set((await (await caches.open(pdfCacheName)).keys()).map(r => new URL(r.url).pathname));
      return {expected:files.length, missing:files.filter(p => !stored.has(p))};
    });
    assert.deepEqual(counts.missing, []);
    await (await ctx.newCDPSession(page)).send('Network.clearBrowserCache');
    await ctx.close();
    ctx = null;

    disconnected = true;
    ctx = await profile();
    await ctx.setOffline(true);
    const served = new Set();
    ctx.on('response', r => { if (r.ok() && r.fromServiceWorker()) served.add(new URL(r.url()).pathname); });
    page = await ctx.newPage();
    await page.goto(origin + reader);
    await page.locator('body.ready').waitFor();
    await page.locator('#find').click();
    await page.getByRole('searchbox').fill('中文离线阅读');
    await page.locator('#panel .passage').filter({hasText:'中文离线阅读'}).click();
    assert.equal(await lastPageInk(page), expectedInk);
    for (const asset of ['/assets/pdf/viewer.css', '/assets/pdf/cmaps/GB-EUC-H.bcmap',
      '/assets/pdf/cmaps/Adobe-GB1-UCS2.bcmap', font]) assert.ok(served.has(asset), asset);
    console.log('Cold offline PDF: page 10 text and canvas match online; CSS, both GB CMaps and Symbol served offline; ' +
      counts.expected + ' pinned assets, one full original.');
  } finally {
    install.resolve();
    await ctx?.close();
    gateway.closeAllConnections();
    gateway.close();
  }
}
