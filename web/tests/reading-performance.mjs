// Real HTTP + SQLite + Chromium, with a reproducible network delay and no service-worker warmup.
import assert from 'node:assert/strict';
import {withReader} from './with-reader.mjs';

const baseline=process.argv.includes('--baseline');
await withReader(async({context,origin})=>{
  const latency=80, chapters=256;
  console.log({latency,chapters});
  const text=Array.from({length:chapters},(_,n)=>'Field journal '+n+'\n\nObservations on the changing tides.').join('\f');
  const upload=await context.request.post(origin+'/api/v1/docs?name=Journal.txt',{
    data:Buffer.from(text),headers:{'Content-Type':'application/octet-stream'},
  });
  const book=await upload.json();assert.equal(book.pages,chapters);
  const page=await context.newPage();
  page.on('pageerror',e=>{throw e;});
  const cdp=await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions',{offline:false,latency,downloadThroughput:1250000,uploadThroughput:1250000});
  const painted=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(Math.round(performance.now()))))));
  const shelfTimes=[],openTimes=[],turnTimes=[];
  for(let i=0;i<5;i++){
    await cdp.send('Network.clearBrowserCache');
    await page.goto(origin+'/',{waitUntil:'commit'});
    const link=page.locator('.lb-book-action').first();
    await page.waitForFunction(()=>document.querySelector(".lb-book-action"));
    const shelf=await painted();
    await link.click();
    await page.waitForFunction(()=>document.querySelector(".reader.ready #article p"));
    const open=await painted();
    assert.match(await page.locator('#article').textContent(),/Field journal 0/);
    shelfTimes.push(shelf);openTimes.push(open);
    console.log({shelf,open});
    if(!i)console.table(await page.evaluate(()=>performance.getEntriesByType('resource').filter(e=>e.name.includes('/api/v1/')).map(e=>({path:new URL(e.name).pathname.split('/').pop(),start:Math.round(e.startTime),end:Math.round(e.responseEnd)}))));
  }
  await page.keyboard.press('Escape');
  await page.locator('#tools').click();
  let requests=0;
  page.on('request',r=>{if(r.url().includes('/sections'))requests++;});
  const save=await page.getByRole('button',{name:'Save for offline reading'}).evaluate(button=>{
    const start=performance.now();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{observer.disconnect();reject(Error(document.querySelector('#notice').textContent||'Download timed out'));},60000);
      const observer=new MutationObserver(()=>{
        if(document.querySelector('#notice').textContent==='Available offline'){
          clearTimeout(timer);observer.disconnect();resolve(Math.round(performance.now()-start));
        }
      });
      observer.observe(document.querySelector('#notice'),{childList:true});button.click();
    });
  });
  const saveRequests=requests;requests=0;
  console.log({save,saveRequests});
  await page.locator('#dialog').waitFor({state:'hidden'});
  await page.locator('#viewport').focus();
  for(let n=1;n<=5;n++){
    const start=await page.evaluate(()=>performance.now());
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(n=>document.querySelector('#article')?.textContent.includes('Field journal '+n),n);
    const turn=Math.round(await painted()-start);turnTimes.push(turn);console.log({turn});
  }
  const turnRequests=requests;
  console.log({turnRequests});
  const long=await context.request.post(origin+'/api/v1/docs?name=Scroll.txt',{
    data:Buffer.from(Array.from({length:100},(_,n)=>'Paragraph '+n+' on the southern shore.').join('\n\n')),
    headers:{'Content-Type':'application/octet-stream'},
  });
  const url=origin+'/reader?id='+(await long.json()).id+'&lang=en';
  await page.goto(url);await page.locator('.reader.ready').waitFor();
  await page.keyboard.press('Escape');
  const before=await page.evaluate(()=>{
    const viewport=document.querySelector('#viewport');
    viewport.scrollTop=viewport.scrollHeight;
    const y=viewport.scrollTop;
    document.querySelector('[data-back]').click();
    return y;
  });
  await page.waitForURL(origin+'/');
  await page.goto(url);await page.locator('.reader.ready').waitFor();
  const restored=await page.locator('#viewport').evaluate(node=>node.scrollTop);
  console.log({before,restored});
  const median=values=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
  console.log(JSON.stringify({shelf:median(shelfTimes),open:median(openTimes),save,saveRequests,turn:median(turnTimes),turnRequests,before,restored}));
  if(!baseline){
    assert.equal(saveRequests,1);assert.equal(turnRequests,0);
    // The saved locator is a paragraph, not an absolute pixel coordinate.
    assert(before>1000 && Math.abs(restored-before)<60,'Last viewport was not restored');
    await verifyDownloadRecovery(page,restored);
    await verifyEscape(page,url,origin);
  }
});

// Use the one-section book after timing, without disturbing the network samples.
async function verifyDownloadRecovery(page,restored){
  const tools=page.locator('#tools'),dialog=page.locator('#dialog');
  const save=page.getByRole('button',{name:'Save for offline reading'});
  const batch=/\/sections\?start=0$/;
  let singles=0;
  page.on('request',request=>{if(/\/sections\/\d+$/.test(request.url()))singles++;});
  await page.keyboard.press('Escape');await tools.click();
  let release;
  const hold=new Promise(resolve=>{release=resolve;});
  await page.route(batch,async route=>{await hold;await route.abort();},{times:1});
  await Promise.all([page.waitForRequest(batch),save.click()]);
  await page.locator('#dismiss').click();await dialog.waitFor({state:'hidden'});await tools.click();
  await page.getByRole('button',{name:/^Cancel · /}).click();
  release();await save.waitFor();
  for(const [response,message] of [
    [{status:403,json:{message:'Access denied'}},'Access denied'],
    [{json:{hash:'wrong-revision',sections:['wrong content']}},'Couldn’t connect. Check your connection and try again.'],
  ]){
    await page.route(batch,route=>route.fulfill(response),{times:1});
    await save.click();await page.getByText(message,{exact:true}).waitFor();await save.waitFor();
    assert.equal(singles,0,'Forbidden or mismatched batch must not use single-section fallback');
  }
  await page.route(batch,route=>route.fulfill({status:404}),{times:1});
  await save.click();await dialog.waitFor({state:'hidden'});
  assert.equal(singles,1,'An older server should still work');
  await page.reload();await page.locator('.reader.ready').waitFor();
  assert.equal(singles,1,'Saved book should reopen locally');
  await page.keyboard.press('Escape');await tools.click();
  await page.getByRole('button',{name:'Manage offline copy'}).click();
  await page.getByRole('button',{name:'Remove offline book files'}).click();
  await page.getByText('Full offline copy has not been saved.').waitFor();
  await page.reload();await page.locator('.reader.ready').waitFor();
  assert.equal(singles,2,'Removed book should fetch text again');
  assert(Math.abs(await page.locator('#viewport').evaluate(node=>node.scrollTop)-restored)<60,'Removing the local copy lost progress');
  await page.keyboard.press('Escape');await tools.click();await save.click();
  await dialog.waitFor({state:'hidden'});await page.getByText('Available offline',{exact:true}).waitFor();
  console.log('Cancel, forbidden response, wrong revision, legacy fallback, local reopen, removal and re-download passed.');
}

async function verifyEscape(page,url,origin){
  // With controls already visible, Escape should commit even before the scroll event fires.
  const before=await page.evaluate(()=>{
    const viewport=document.querySelector('#viewport');
    viewport.scrollTop=viewport.scrollHeight/2;
    const y=viewport.scrollTop;
    viewport.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    return y;
  });
  await page.waitForURL(origin+'/');
  await page.goto(url);await page.locator('.reader.ready').waitFor();
  const restored=await page.locator('#viewport').evaluate(node=>node.scrollTop);
  console.log('Escape checkpoint',{before,restored});
  assert(before>0 && Math.abs(restored-before)<90,'Escape lost the current paragraph');
}
