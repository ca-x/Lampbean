import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import {verifyBrowserHandoff} from './reader-handoff.mjs';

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
  const reader=await browser.newContext({locale:'en-US'});
  const owner=await reader.request.post(origin+'/api/v1/auth/register',{data:{name:'Reader',password:'a-fixture-password'}});
  assert(owner.ok(), await owner.text());
  const page=await sender.newPage(),approval=await reader.newPage();
  await page.goto(origin+'/transfer?lang=en');
  await page.getByRole('button',{name:'Copy link'}).click();
  const link=new URL(await page.evaluate(()=>navigator.clipboard.readText()));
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
