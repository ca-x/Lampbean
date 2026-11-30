import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import {seedBooks} from './book-fixtures.mjs';

const data = await mkdtemp(join(tmpdir(), 'lampbean-discovery-'));
const host = spawn(resolve(process.argv[2] || '../target/debug/rd-local'), ['--data-dir', data, '--listen', '127.0.0.1:0'], {stdio:['ignore','pipe','inherit']});
let browser;
try {
  let bootstrap;
  const lines = createInterface({input:host.stdout});
  for await (const line of lines) {
    bootstrap = line.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0];
    if (bootstrap) break;
  }
  lines.close();
  assert(bootstrap);
  const origin = new URL(bootstrap).origin;
  browser = await chromium.launch(process.env.CHROME_BIN ? {executablePath:process.env.CHROME_BIN} : {});
  const context = await browser.newContext({locale:'en-US', viewport:{width:390,height:844}});
  await context.request.get(bootstrap);
  const [book] = await seedBooks(context.request, origin + '/api/v1');
  const page = await context.newPage(), settings = await context.newPage();
  const errors = [];
  for (const tab of [page,settings]) tab.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/reader?id=' + book.id + '&lang=en');
  await page.locator('.reader.ready').waitFor();
  async function selectLeaf() {
    await page.locator('#article p').first().evaluate(node => {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const at = text.data.indexOf('leaf');
        if (at < 0) continue;
        const range = new Range();
        range.setStart(text, at); range.setEnd(text, at + 4);
        const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
        return;
      }
      throw Error('Missing leaf in fixture');
    });
    await page.locator('#selection').waitFor();
  }
  await selectLeaf();
  assert.equal(await page.locator('#lookup-word').isVisible(), false);
  await settings.goto(origin + '/settings?lang=en#plugins');
  const picker = settings.locator('input[type=file]').last();
  await settings.getByRole('button',{name:'Install dictionary'}).waitFor();
  const upload = (name, text) => picker.setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)});
  await upload('field.tsv', 'LEAF\tA photosynthetic organ.\n枝\tBranch.');
  const enabled = settings.getByRole('switch',{name:'Enable lookup'});
  await enabled.waitFor();
  await upload('bad.tsv', 'Leaf\tOne\nＬＥＡＦ\tTwo');
  await settings.getByRole('alert').filter({hasText:'duplicate'}).waitFor();
  await upload('large.tsv', Buffer.alloc(4*1024*1024+1));
  await settings.getByRole('alert').filter({hasText:'4 MiB'}).waitFor();
  await page.locator('#lookup-word').waitFor();
  const outbound = [];
  const track = request => {outbound.push(request.url()+' '+(request.postData()||''));};
  context.on('request',track);
  await page.locator('#lookup-word').click();
  await page.getByText('A photosynthetic organ.',{exact:true}).waitFor();
  assert(!outbound.some(url=>/leaf|photosynthetic/i.test(url)));
  context.off('request',track);
  await page.keyboard.press('Escape');
  await enabled.click();
  await page.locator('#lookup-word').waitFor({state:'hidden'});
  await enabled.click();
  await page.locator('#lookup-word').waitFor();
  const toolbar = await page.locator('#selection').boundingBox();
  assert(toolbar.x>=0 && toolbar.x+toolbar.width<=390);
  await page.locator('#find-selection').click();
  await page.locator('#dialog .passage').first().waitFor();
  assert.equal(await page.getByRole('searchbox').inputValue(),'leaf');
  await page.locator('#dismiss').click();
  await page.locator('#dialog').waitFor({state:'hidden'});
  await page.evaluate(()=>getSelection().removeAllRanges());
  if(await page.locator('body').evaluate(el=>el.classList.contains('immersive'))) {
    await page.locator('#viewport').focus(); await page.keyboard.press('c');
  }
  await page.locator('#tools').click();
  await page.getByRole('button',{name:'Save for offline reading'}).click();
  await page.getByText('Available offline',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
  await context.setOffline(true);
  await page.locator('#find').click();
  await page.getByRole('searchbox').fill('veins');
  await page.getByText(/Searched 3 of 3/).waitFor();
  await page.locator('#dialog .passage').filter({hasText:'Drawing to notice'}).click();
  await page.getByRole('heading',{name:'Drawing to notice',exact:true}).first().waitFor();
  await page.locator('#find').click();
  assert.equal(await page.getByRole('searchbox').inputValue(),'veins');
  await page.getByText(/Searched 3 of 3/).waitFor();
  await page.locator('#dismiss').click();
  await page.locator('#bookmark').click();
  await page.waitForFunction(()=>document.querySelector('#bookmark').getAttribute('aria-pressed')==='true');
  await page.locator('#review').click();
  const filter = page.getByRole('combobox',{name:'Show'});
  await filter.selectOption('thoughts');
  await page.getByText('No entries in this category.').waitFor();
  await filter.selectOption('bookmarks');
  const item = page.locator('.note-item');
  await item.locator('button').last().click();
  await page.getByRole('textbox').fill('Follow the veins.');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await item.getByText('Follow the veins.').waitFor();
  assert.equal(await filter.inputValue(),'bookmarks');
  assert(await item.locator('button').last().evaluate(el=>document.activeElement===el));
  await item.locator('button').last().click();
  await page.keyboard.press('Escape');
  await item.getByText('Follow the veins.').waitFor();
  await settings.getByRole('button',{name:'Uninstall dictionary'}).click();
  await settings.getByRole('button',{name:'Install dictionary'}).waitFor();
  const isolation = await page.evaluate(async () => {
    const {shelfSession,readerSession} = await import('/assets/offline.js');
    const {installDictionary,lookupDictionary} = await import('/assets/reader-dictionary.js');
    const old = await shelfSession();
    await installDictionary(old,new File(['枝\tBranch.'],'words.tsv'));
    const other = await readerSession(old,'test-another-reader');
    let stale;
    try {await lookupDictionary(old,'枝');} catch (e) {stale=e.name;}
    return {stale,other:await lookupDictionary(other,'枝')};
  });
  assert.deepEqual(isolation,{stale:'AbortError',other:{}});
  assert.deepEqual(errors,[]);
  console.log('Dictionary import, limits, lookup, isolation, offline search, retained results and notebook editing passed.');
} finally {
  await browser?.close();
  const closed = once(host,'close'); host.kill(); await closed;
  await rm(data,{recursive:true,force:true});
}
