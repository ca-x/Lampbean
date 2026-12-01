import {chooseReaderOption} from './choose-reader-option.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir, mkdtemp, rm} from 'node:fs/promises';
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
  const screenshots = process.env.READER_TEST_SCREENSHOTS;
  if (screenshots) await mkdir(screenshots, {recursive:true});
  const shot = (tab, name) => screenshots && tab.screenshot({path:join(screenshots, name + '.png'), animations:'disabled'});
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
  await settings.goto(origin + '/settings?lang=en#dictionary');
  const dictionaryTab = settings.getByRole('tab',{name:'Dictionaries',exact:true});
  const plugin = settings.getByRole('switch',{name:'Reader dictionary',exact:true});
  await settings.waitForURL('**/settings?lang=en#plugins');
  await plugin.waitFor();
  assert.equal(await plugin.isChecked(), false);
  assert.equal(await dictionaryTab.count(), 0);
  await shot(settings, 'dictionary-plugins-mobile');
  await page.evaluate(async () => {
    const {shelfSession, readerEntry} = await import('/assets/offline.js');
    const scope = await shelfSession();
    const base = scope.owner + '/@dictionary/';
    const word = 'leaf';
    const bucket = [...word].reduce((hash, ch) => hash * 31 + ch.charCodeAt(0), 0) & 255;
    await readerEntry(scope, 'readwrite', store => {
      store.put({name:'Legacy.tsv', count:1, enabled:true}, base + 'info');
      store.put(new Map([[word,'A legacy definition.']]), base + bucket);
    });
    localStorage.setItem('lampbean.dictionary-change', crypto.randomUUID());
  });
  await dictionaryTab.waitFor();
  assert.equal(await plugin.isChecked(), true);
  await settings.getByRole('link',{name:'Manage dictionaries'}).click();
  await settings.getByRole('switch',{name:'Enable lookup · Legacy.tsv',exact:true}).waitFor();
  await settings.getByRole('button',{name:'Remove · Legacy.tsv',exact:true}).click();
  await settings.getByRole('dialog',{name:'Remove dictionary'}).getByRole('button',{name:'Remove',exact:true}).click();
  await settings.getByText('No dictionaries on this device yet.').waitFor();
  const streamed = await settings.evaluate(async () => {
    const {convertedEntries} = await import('/assets/reader-dictionary.js');
    const bytes = new TextEncoder().encode('{"term":"枝","definition":"Branch"}\n{"done":true}');
    let offset = 0;
    const response = new Response(new ReadableStream({pull(controller) {
      if (offset === bytes.length) controller.close();
      else controller.enqueue(bytes.subarray(offset, ++offset));
    }}));
    return [...await convertedEntries(response)];
  });
  assert.deepEqual(streamed, [['枝','Branch']]);
  const picker = settings.locator('input[accept^=".tsv"]');
  const binaryPicker = settings.locator('input[accept^=".mdx"]');
  const conversionPath = '**/api/v1/dictionary/convert';
  const binaryRequests = [];
  const me = await context.request.get(origin + '/api/v1/me').then(r=>r.json());
  await settings.route(conversionPath, async route => {
    const request = route.request();
    const body = request.postData();
    binaryRequests.push(body);
    assert.equal(request.method(), 'POST');
    assert.equal(request.headers()['x-lampbean-owner'], me.id);
    assert.match(request.headers()['content-type'], /^multipart\/form-data; boundary=/);
    assert.match(body, /name="files"; filename="[^"]+"/);
    const records = [{term:'ＬＥＡＦ',definition:'A converted definition.\n枝'}];
    if (!body.includes('truncated.mdx')) records.push({done:true});
    await route.fulfill({contentType:'application/x-ndjson',body:records.map(record=>JSON.stringify(record)).join('\n')});
  });
  const upload = (name, text) => picker.setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)});
  await upload('field.tsv', 'LEAF\tA photosynthetic organ.\n枝\tBranch.');
  const enabled = settings.getByRole('switch',{name:'Enable lookup · field.tsv',exact:true});
  await enabled.waitFor();
  await upload('bad.tsv', 'Leaf\tOne\nＬＥＡＦ\tTwo');
  await settings.getByRole('alert').filter({hasText:'duplicate'}).waitFor();
  await upload('large.tsv', Buffer.alloc(4*1024*1024+1));
  await settings.getByRole('alert').filter({hasText:'4 MiB'}).waitFor();
  assert.equal(binaryRequests.length, 0);
  const binary = (...names) => binaryPicker.setInputFiles(names.map(name=>({name,mimeType:'application/octet-stream',buffer:Buffer.from(name)})));
  await binary('trees.ifo', 'other.idx', 'trees.dict');
  await settings.getByRole('alert').filter({hasText:'matching filenames'}).waitFor();
  assert.equal(binaryRequests.length, 0);
  await binary('broken.ifo', 'broken.idx', 'broken.dict', 'broken.dict.dz');
  await settings.getByRole('alert').filter({hasText:'matching filenames'}).waitFor();
  assert.equal(binaryRequests.length, 0);
  await binary('truncated.mdx');
  await settings.getByRole('alert').filter({hasText:'conversion did not complete'}).waitFor();
  assert.equal(await settings.getByText('truncated.mdx',{exact:true}).count(), 0);
  await binary('plants.mdx');
  await settings.getByText('plants.mdx',{exact:true}).waitFor();
  await binary('trees.ifo', 'trees.idx', 'trees.dict.dz', 'trees.syn');
  await settings.getByRole('switch',{name:'Enable lookup · trees',exact:true}).waitFor();
  assert.equal(binaryRequests.length, 3);
  assert.equal((binaryRequests[2].match(/name="files"/g)||[]).length, 4);
  for (const filename of ['trees.ifo', 'trees.idx', 'trees.dict.dz', 'trees.syn']) assert.ok(binaryRequests[2].includes(`filename="${filename}"`));
  assert.equal(await settings.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  await shot(settings, 'dictionary-catalog-mobile');
  await settings.setViewportSize({width:1280,height:900});
  await shot(settings, 'dictionary-catalog-desktop');
  await settings.setViewportSize({width:390,height:844});
  const pluginTab = await context.newPage();
  await pluginTab.goto(origin + '/settings?lang=en#plugins');
  const otherSwitch = pluginTab.getByRole('switch',{name:'Reader dictionary',exact:true});
  await otherSwitch.waitFor();
  await page.locator('#lookup-word').waitFor();
  const outbound = [];
  const track = request => {outbound.push(request.url()+' '+(request.postData()||''));};
  context.on('request',track);
  await page.locator('#lookup-word').click();
  await page.getByText('A photosynthetic organ.',{exact:true}).waitFor();
  assert(!outbound.some(url=>/leaf|photosynthetic/i.test(url)));
  context.off('request',track);
  await shot(page, 'dictionary-lookup-mobile');
  await otherSwitch.click();
  await dictionaryTab.waitFor({state:'hidden'});
  await page.locator('#dialog').waitFor({state:'hidden'});
  await page.locator('#lookup-word').waitFor({state:'hidden'});
  await settings.waitForURL('**/settings?lang=en#plugins');
  await settings.reload();
  await plugin.waitFor();
  assert.equal(await plugin.isChecked(),false);
  assert.equal(await dictionaryTab.count(),0);
  await otherSwitch.click();
  await dictionaryTab.click();
  await enabled.waitFor();
  await page.locator('#lookup-word').waitFor();
  for (const name of ['plants.mdx', 'trees']) {
    const source = settings.getByRole('switch',{name:'Enable lookup · '+name,exact:true});
    await source.click();
  }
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
  await page.waitForFunction(() => Boolean(navigator.serviceWorker?.controller));
  await context.setOffline(true);
  await settings.getByRole('button',{name:'Choose TSV file'}).waitFor();
  assert.equal(await settings.getByRole('button',{name:'Choose dictionary files'}).isDisabled(),true);
  await page.reload();
  await page.locator('.reader.ready').waitFor();
  await selectLeaf();
  await page.locator('#lookup-word').click();
  await page.getByText('A photosynthetic organ.',{exact:true}).waitFor();
  await page.keyboard.press('Escape');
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
  await chooseReaderOption(page,'Show','Notes');
  await page.getByText('No entries in this category.').waitFor();
  await chooseReaderOption(page,'Show','Bookmarks');
  const item = page.locator('.note-item');
  await item.locator('button').last().click();
  await page.getByRole('textbox').fill('Follow the veins.');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await item.getByText('Follow the veins.').waitFor();
  await page.getByRole('combobox',{name:'Show',exact:true}).getByText('Bookmarks',{exact:true}).waitFor();
  assert(await item.locator('button').last().evaluate(el=>document.activeElement===el));
  await item.locator('button').last().click();
  await page.keyboard.press('Escape');
  await item.getByText('Follow the veins.').waitFor();
  await settings.getByRole('button',{name:'Remove · field.tsv',exact:true}).click();
  await settings.getByRole('dialog',{name:'Remove dictionary'}).getByRole('button',{name:'Remove',exact:true}).click();
  await settings.getByRole('button',{name:'Remove · field.tsv',exact:true}).waitFor({state:'hidden'});
  const isolation = await page.evaluate(async () => {
    const {shelfSession,readerSession} = await import('/assets/offline.js');
    const {dictionaryState,installDictionary,lookupDictionary,setDictionaryPlugin} = await import('/assets/reader-dictionary.js');
    const old = await shelfSession();
    await installDictionary(old,new File(['枝\tBranch.'],'words.tsv'));
    const other = await readerSession(old,'test-another-reader');
    let stale, staleLookup;
    try {await setDictionaryPlugin(old, false);} catch (e) {stale=e.name;}
    try {await lookupDictionary(old,'枝');} catch (e) {staleLookup=e.name;}
    return {stale,staleLookup,other:await lookupDictionary(other,'枝'),state:await dictionaryState(other)};
  });
  assert.deepEqual(isolation,{stale:'AbortError',staleLookup:'AbortError',other:{matches:[],available:false},state:{rows:[],enabled:false}});
  assert.deepEqual(errors,[]);
  console.log('Dictionary defaults, legacy state, cross-tab gate, multipart, incomplete conversion, local TSV limits, offline reload and lookup, owner isolation, search and notebook editing passed.');
} finally {
  await browser?.close();
  if (host.exitCode === null) {const closed = once(host,'close'); host.kill(); await closed;}
  await rm(data,{recursive:true,force:true});
}
