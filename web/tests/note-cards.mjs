import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';

export async function noteCards(page, origin, capture = async () => {}) {
  const ctx = page.context(), request = ctx.request;
  const imported = await request.post(origin + '/api/v1/docs?name=' + encodeURIComponent('沿河散步.txt'), {
    headers:{'Content-Type':'application/octet-stream'}, data:Buffer.from('沿河散步\n\n雨停了，河岸的芦苇在风里一齐低下头。\n'),
  });
  assert.ok(imported.ok()); const book = await imported.json();
  const edited = await request.patch(origin + '/api/v1/docs/' + book.id,{data:{title:'沿河散步',authors:'林夏'}});
  assert.ok(edited.ok());
  const location = {v:1,kind:'reflow',doc_hash:book.hash,section:0,para:0,offset:0};
  async function add(id, quote, thought) {
    const response=await request.post(origin+'/api/v1/docs/'+book.id+'/annotations',{data:{
      id,type:'note',quote,note:thought,locator_start:location,locator_end:{...location,offset:1},
    }});
    assert.ok(response.ok(),String(response.status())); return (await response.json()).id;
  }
  const note=await add('card-print','雨停了，河岸的芦苇在风里一齐低下头。我放慢脚步，听见水面细小的回声。','再经过这段河岸，记得多停一会儿。');
  const long=await add('card-pages','Evening light on the water. '.repeat(100),'A second look.');
  const role=(role,name)=>page.getByRole(role,{name,exact:true});
  const cardPath=(id,lang)=>origin+'/notes?'+new URLSearchParams({card:id,lang});
  async function preview() {
    const image=page.locator('.nc-proof img');
    await image.evaluate(el=>el.decode()); return image;
  }
  async function pick(label,option) {
    await role('combobox',label).click(); await role('option',option).click();
  }
  async function download() {
    const image=await preview(), anchor=page.locator('a[download]');
    const before=await image.getAttribute('src');
    await page.waitForFunction(src=>document.querySelector('a[download]')?.href===src,before);
    const expected=await page.evaluate(async url=>Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())),before);
    const waiting=page.waitForEvent('download'); await anchor.click(); const file=await waiting;
    const bytes=await readFile(await file.path());
    assert.equal(createHash('sha256').update(bytes).digest('hex'),createHash('sha256').update(Buffer.from(expected)).digest('hex'));
    assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a'); assert.equal(bytes.readUInt32BE(16),1280);
    return {bytes,name:file.suggestedFilename()};
  }

  await page.goto(origin+'/settings?lang=en#note-cards');
  await page.waitForFunction(()=>document.activeElement?.id==='note-cards');
  await pick('Default picture','Moon phases');
  const photo = resolve(import.meta.dirname,'../app/art/card-tides.webp');
  await page.getByLabel('Add picture',{exact:true}).setInputFiles({name:'My print.webp',mimeType:'image/webp',buffer:await readFile(photo)});
  await role('button','Remove picture My print').waitFor();
  await pick('Default picture','My print');
  await page.reload(); await role('combobox','Default picture').getByText('My print').waitFor();
  await page.goto(cardPath(note,'zh-CN'));
  await preview(); await role('combobox','卡片配图').getByText('My print').waitFor();
  const first=await download(); await capture('card-zh.png',first.bytes,page);
  await pick('卡片配图','无配图'); await preview(); const second=await download();
  assert.notDeepEqual(first.bytes,second.bytes);
  await role('button','完成').click(); assert.equal(new URL(page.url()).searchParams.has('card'),false);
  await role('button','列表').click();
  const listQuote=page.locator('.nb-book-list blockquote').filter({hasText:'雨停了'});
  await listQuote.waitFor();
  assert.ok(await listQuote.evaluate(el=>[el,...el.children].every(n=>{
    const css=getComputedStyle(n);
    return css.backgroundImage==='none'&&css.backgroundColor==='rgba(0, 0, 0, 0)'&&css.borderInlineStartWidth==='0px';
  })));
  await page.locator('.nb-book-list .nb-chip').first().waitFor();
  await page.locator('.nb-slip').filter({hasText:'再经过这段河岸'}).getByRole('button',{name:'书摘卡片'}).click();
  await role('combobox','卡片配图').getByText('My print').waitFor();
  await page.getByLabel('从设备选图',{exact:true}).setInputFiles({name:'One use.webp',mimeType:'image/webp',buffer:await readFile(photo)});
  await role('combobox','卡片配图').getByText('One use').waitFor(); await preview();
  await page.goto(cardPath(long,'en'));
  await preview(); await role('button','Next card').click();
  await page.waitForFunction(()=>document.querySelector('a[download]')?.download.endsWith('-2.png'));
  const secondPage=await download(); assert.match(secondPage.name,/-2\.png$/);
  await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));
  await page.setViewportSize({width:390,height:844}); await ctx.setOffline(true);
  try {
    await page.goto(cardPath(note,'zh-CN')); await preview(); await role('combobox','卡片配图').getByText('My print').waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await capture('offline-phone.png',null,page);
    await pick('卡片配图','蕨叶'); await preview();
    await capture('card-fern.png',(await download()).bytes,page);
  } finally { await ctx.setOffline(false); await page.setViewportSize({width:1230,height:800}); }
  await page.goto(origin+'/settings?lang=en#note-cards');
  await role('button','Remove picture My print').click();
  await role('combobox','Default picture').getByText('No picture').waitFor();
  await request.delete(origin+'/api/v1/docs/'+book.id);
}
