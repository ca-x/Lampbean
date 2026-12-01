import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import {verifyBrowserHandoff} from './reader-handoff.mjs';

async function copyTransferLink(page, transfer) {
  await page.bringToFront();
  const previous=await page.evaluate(()=>navigator.clipboard.readText());
  await transfer.getByRole('button',{name:'Copy link'}).click();
  // The click completes before the browser finishes writing to the clipboard.
  const link=await page.evaluate(async prior=>{
    const deadline=performance.now()+5000;
    do {
      const text=await navigator.clipboard.readText();
      if(text && text!==prior)return text;
      await new Promise(resolve=>setTimeout(resolve,50));
    } while(performance.now()<deadline);
    return "";
  },previous);
  assert.ok(URL.canParse(link),'Copy link did not put a URL on the clipboard');
  return new URL(link);
}

const dir=await mkdtemp(join(tmpdir(),'lampbean-transfer-'));
const server=spawn(resolve(process.argv[2]||'../target/debug/rd-server'),['--data-dir',dir,'--listen','127.0.0.1:0'],{stdio:['ignore','pipe','inherit']});
let browser;
try{
  let origin;
  const lines=createInterface({input:server.stdout});
  for await(const line of lines){origin=line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];if(origin)break;}
  lines.close();assert(origin);
  browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{});
  const sender=await browser.newContext({locale:'en-US',permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block'});
  const reader=await browser.newContext({locale:'en-US',permissions:['clipboard-read','clipboard-write']});
  const owner=await reader.request.post(origin+'/api/v1/auth/register',{data:{name:'Reader',password:'a-fixture-password'}});
  assert(owner.ok(), await owner.text());
  const page=await sender.newPage(),approval=await reader.newPage();
  const library=await reader.newPage();
  await library.goto(origin+'/?lang=zh-CN');
  const nav=library.getByRole('navigation',{name:'书库导航'});
  await nav.getByRole('link',{name:'传书'}).click();
  await library.waitForURL(origin+'/send-books');
  await nav.getByRole('link',{name:'传书',current:'page'}).waitFor();
  await library.getByRole('heading',{name:'传书',exact:true}).waitFor();
  const panel=library.frameLocator('.transfer-frame');
  await panel.getByRole('button',{name:'复制链接'}).waitFor();
  assert.equal(await panel.locator('body > header').isVisible(),false);
  await library.setViewportSize({width:320,height:650});
  await panel.getByText('输入传书短码',{exact:true}).click();
  await panel.getByLabel('八位短码',{exact:true}).waitFor();
  await library.waitForFunction(()=>{
    const frame=document.querySelector('.transfer-frame');
    return frame.clientHeight>=Math.floor(frame.contentDocument.body.getBoundingClientRect().height) &&
      document.documentElement.scrollWidth===document.documentElement.clientWidth;
  });
  if(process.env.TRANSFER_SHOTS) await library.screenshot({path:join(process.env.TRANSFER_SHOTS,'transfer-mobile.png'),fullPage:true});
  await nav.getByRole('link',{name:'阅读统计'}).click();
  await library.waitForURL(origin+'/stats');
  await library.locator('.transfer-frame').waitFor({state:'detached'});
  await library.goto(origin+'/send-books?lang=en');
  await library.setViewportSize({width:1280,height:760});
  await panel.getByRole('button',{name:'Copy link'}).waitFor();
  if(process.env.TRANSFER_SHOTS) await library.screenshot({path:join(process.env.TRANSFER_SHOTS,'transfer-desktop.png')});
  const embeddedLink=await copyTransferLink(library,panel);
  assert.equal(embeddedLink.pathname,'/transfer');
  assert.equal(embeddedLink.searchParams.has('view'),false);
  await approval.goto(embeddedLink.href);
  await approval.getByRole('button',{name:'Allow uploads'}).click();
  await panel.getByText('Ready to upload').waitFor();
  await panel.locator('#files').setInputFiles({name:'embedded.txt',mimeType:'text/plain',buffer:Buffer.from('A book sent from the transfer tab.')});
  await panel.getByText('Added to your library',{exact:true}).waitFor();
  await panel.getByRole('button',{name:'End transfer'}).click();
  await panel.getByRole('button',{name:'Create transfer'}).waitFor();
  await library.close();
  await page.goto(origin+'/transfer?lang=en');
  const link=await copyTransferLink(page,page);
  assert.equal(link.origin,origin);
  assert.deepEqual([...new URLSearchParams(link.hash.slice(1)).keys()],['id','code']);
  await approval.goto(link.href);
  await approval.getByRole('button',{name:'Allow uploads'}).click();
  await page.getByText('Ready to upload').waitFor();
  let chunks=0;
  await page.route('**/transfer/uploads/*/chunks/*',async route=>{
    chunks++;
    await route.fetch(); // The receiver committed the bytes before the sender lost this reply.
    await route.abort('connectionreset');
  });
  const data=Buffer.from(Array.from({length:60},(_,n)=>('Station '+n+' appeared beyond the trees. ').repeat(4)).join('\n\n'));
  await page.locator('#files').setInputFiles({name:'train.txt',mimeType:'text/plain',buffer:data});
  await page.getByText('Added to your library',{exact:true}).waitFor();
  assert.equal(chunks,1);
  const docs=await (await reader.request.get(origin+'/api/v1/docs')).json();
  const book=docs.find(d=>d.title==='train');assert(book);
  const bytes=await (await reader.request.get(origin+'/api/v1/docs/'+book.id+'/file')).body();
  assert.deepEqual(bytes,data);
  await page.getByRole('button',{name:'End transfer'}).click();
  await page.getByRole('button',{name:'Create transfer'}).waitFor();
  await verifyBrowserHandoff(approval,origin,(await owner.json()).user.id,book);
  console.log('Signed-out sender shared an approval link and recovered a lost upload reply with byte-identical content.');
}finally{
  await browser?.close();
  const closed=once(server,'close');server.kill();await closed;
  await rm(dir,{recursive:true,force:true});
}
