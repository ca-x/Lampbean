import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';

// Run from web/ after building rd-local, or pass the executable path.
const binary=resolve(process.argv[2]||'../target/debug/rd-local');
const data=await mkdtemp(join(tmpdir(),'lampbean-reading-'));
const host=spawn(binary,['--data-dir',data,'--listen','127.0.0.1:0'],{stdio:['ignore','pipe','inherit']});
let browser;
try {
  const output=createInterface({input:host.stdout});
  let bootstrap;
  for await(const line of output){bootstrap=line.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/)?.[0];if(bootstrap)break;}
  output.close();
  assert(bootstrap,'rd-local did not provide a bootstrap URL');
  const origin=new URL(bootstrap).origin;
  browser=await chromium.launch({...(process.env.CHROME_BIN&&{executablePath:process.env.CHROME_BIN})});
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1000,height:780}});
  assert.equal((await context.request.get(bootstrap,{maxRedirects:0})).status(),303);
  const books=await (await context.request.post(origin+'/api/v1/samples')).json();
  const book=books.find(item=>item.title==='On Keeping Field Notes');
  assert(book?.pages>1);
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/reader?id='+book.id+'&lang=en');
  await page.locator('.reader.ready.immersive').waitFor();
  assert.match(await page.title(),/Lampbean$/);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'reveal');
  await page.keyboard.press('Enter');await page.locator('#toc').click();
  const active=page.locator('[aria-current=location]');
  await active.waitFor();
  assert(await active.evaluate(n=>n===document.activeElement));
  await page.keyboard.press('End');await page.keyboard.press('Enter');
  await page.waitForFunction(total=>document.querySelector('#position')?.textContent===total+' / '+total,book.pages);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'toc');
  await page.locator('#settings').click();await page.locator('[data-choice=large]').click();
  assert.equal(await page.locator('#article').evaluate(n=>getComputedStyle(n).fontSize),'26px');
  await page.locator('[data-choice=night]').click();await page.keyboard.press('Escape');
  await page.locator('#bookmark').click();
  await page.waitForFunction(()=>document.querySelector('#bookmark')?.getAttribute('aria-pressed')==='true');
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await page.locator('#tools').click();await page.getByRole('button',{name:'Save for offline reading'}).click();
  await page.getByText('Available offline',{exact:true}).waitFor();
  await context.setOffline(true);await page.reload();await page.locator('.reader.ready').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'night');
  const passage=page.locator('#article p').first();
  await passage.evaluate(n=>{const r=new Range();r.selectNodeContents(n);getSelection().removeAllRanges();getSelection().addRange(r);});
  await page.locator('#highlight').click();await page.locator('mark.book-mark').first().waitFor();
  await page.getByRole('button',{name:'Add a note'}).click();
  await page.getByRole('textbox').fill('Return to this passage.');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.locator('mark.has-note').first().waitFor();
  await context.setOffline(false);
  await page.waitForFunction(async id=>{
    const response=await fetch('/api/v1/docs/'+id+'/annotations');
    if(!response.ok)return false;
    const notes=await response.json();
    return notes.length===2&&notes.some(a=>a.type==='bookmark')&&notes.some(a=>a.note==='Return to this passage.'&&a.locator_start.anchor?.quote&&!a.conflict_of);
  },book.id);
  assert.deepEqual(errors,[]);
  console.log('Reader passed immersive entry, keyboard TOC, focus return, typography, bookmark, offline highlight and note replay.');
}finally{
  await browser?.close();
  if(host.exitCode===null&&host.signalCode===null){const exited=once(host,'exit');host.kill();await exited;}
  await rm(data,{recursive:true,force:true});
}
