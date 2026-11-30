import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import {seedBooks} from './book-fixtures.mjs';

const dir=await mkdtemp(join(tmpdir(),'lampbean-reflow-marks-'));
const server=spawn(resolve(process.argv[2]||'../target/debug/rd-local'),['--data-dir',dir,'--listen','127.0.0.1:0'],{stdio:['ignore','pipe','inherit']});
let browser;
try{
  let bootstrap;
  const lines=createInterface({input:server.stdout});
  for await(const line of lines){bootstrap=line.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0];if(bootstrap)break;}
  lines.close();assert(bootstrap);
  const origin=new URL(bootstrap).origin;
  browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{});
  const ctx=await browser.newContext({locale:'en-US',viewport:{width:840,height:740}});
  await ctx.request.get(bootstrap);
  const [book]=await seedBooks(ctx.request,origin+'/api/v1');
  const page=await ctx.newPage(),errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(origin+'/reader?id='+book.id+'&lang=en');
  await page.locator('body.ready').waitFor();
  async function tools(){if(await page.locator('body').evaluate(el=>el.classList.contains('immersive'))){await page.locator('#viewport').focus();await page.keyboard.press('c');}await page.locator('#tools').click();}
  await tools();
  await page.getByRole('button',{name:'Save for offline reading'}).click();
  await page.getByText('Available offline',{exact:true}).waitFor();
  await tools();
  await page.getByRole('button',{name:'Markup tools'}).click();
  await page.getByRole('button',{name:'Arrow',exact:true}).click();
  const block=page.locator('#article p').first();
  await block.scrollIntoViewIfNeeded();
  const box=await block.boundingBox(),x=box.x+25,y=box.y+8;
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+85,y+Math.min(20,box.height-11),{steps:5});await page.mouse.up();
  const editor=page.locator('#dialog');
  await editor.getByRole('textbox').fill('Follow this paragraph.');
  await editor.getByRole('button',{name:'Save',exact:true}).click();
  const graphic=page.getByRole('button',{name:'Arrow · Follow this paragraph.'});
  await graphic.waitFor();await editor.waitFor({state:"hidden"});
  const notes=origin+'/api/v1/docs/'+book.id+'/annotations';
  const [stored]=await(await ctx.request.get(notes)).json();
  assert.equal(stored.locator_start.kind,'reflow');
  assert(stored.locator_start.anchor.quote.length && stored.locator_start.points.length===4 && stored.locator_start.rect.length===4);
  await page.setViewportSize({width:585,height:640});
  await page.locator('#article').evaluate(node=>node.style.fontSize='32px');
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await graphic.focus();await page.keyboard.press('Enter');
  await editor.getByRole('textbox').fill('Edited on this device.');
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await editor.getByRole('button',{name:'Save',exact:true}).click();
  const edited=page.getByRole('button',{name:'Arrow · Edited on this device.'});
  await edited.waitFor();await editor.waitFor({state:"hidden"});
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await page.reload();
  await page.locator('body.ready').waitFor();await edited.waitFor();
  await edited.focus();await page.keyboard.press('Enter');
  await editor.getByRole('button',{name:'Delete',exact:true}).click();
  await edited.waitFor({state:'hidden'});
  await ctx.setOffline(false);
  await page.waitForFunction(async url=>{const r=await fetch(url);return r.ok && (await r.json()).length===0;},notes);
  const formats={
    txt:'First paragraph.\n\nSecond paragraph.',
    md:'# Station\n\nThe evening train crossed the bridge.',
    fb2:'<FictionBook><body><section><title><p>Station</p></title><p>The evening train crossed the bridge.</p></section></body></FictionBook>',
    html:'<html><h1>Station</h1><p>The evening train crossed the bridge.</p></html>',
  };
  for(const [ext,source] of Object.entries(formats)){
    const uploaded=await ctx.request.post(origin+'/api/v1/docs?name=station.'+ext,{data:Buffer.from(source),headers:{'Content-Type':'application/octet-stream'}});
    assert(uploaded.ok(),await uploaded.text());
    const doc=await uploaded.json();
    await page.goto(origin+'/reader?id='+doc.id+'&lang=en');
    await page.locator('body.ready').waitFor();await tools();
    await page.getByRole('button',{name:'Markup tools'}).click();
    await page.getByRole('button',{name:'Sticky note',exact:true}).click();
    await page.locator('#article p').first().click();
    await editor.getByRole('textbox').fill('Mark in '+ext);
    await editor.getByRole('button',{name:'Save',exact:true}).click();
    await page.getByRole('button',{name:'Sticky note · Mark in '+ext}).waitFor();
  }
  assert.deepEqual(errors,[]);
  console.log('EPUB arrow was drawn, opened after reflow, edited offline, restored on reload, deleted and synced; TXT, Markdown, FB2 and HTML sticky notes were saved and found.');
}finally{
  await browser?.close();
  const closed=once(server,'close');server.kill();await closed;
  await rm(dir,{recursive:true,force:true});
}
