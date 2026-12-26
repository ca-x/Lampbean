import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {withReader} from './with-reader.mjs';

const baseline=process.argv.includes('--baseline');
await withReader(async({context,origin,dir})=>{
  const file=join(dir,'book.epub');
  execFileSync('python3',[fileURLToPath(new URL('./scale-epub.py',import.meta.url)),file]);
  async function upload(name,data){
    const r=await context.request.post(origin+'/api/v1/docs?name='+name,{data,headers:{'Content-Type':'application/octet-stream'}});
    assert(r.ok(),await r.text());
    return r.json();
  }
  const book=await upload('Coast.epub',await readFile(file));
  const page=await context.newPage();
  page.on('pageerror',e=>{throw e;});
  await page.addInitScript(()=>{
    window.revoked=[];
    const release=URL.revokeObjectURL;
    URL.revokeObjectURL=url=>{window.revoked.push(url);release.call(URL,url);};
    window.rectReads=0;
    for(const method of ['getClientRects','getBoundingClientRect']){
      const read=Element.prototype[method];
      Element.prototype[method]=function(...args){
        if(this.tagName==='P' && this.closest('#article'))window.rectReads++;
        return read.apply(this,args);
      };
    }
  });
  let images=0;
  page.on('request',r=>{if(r.url().includes('/resources/'))images++;});
  const reader=origin+'/reader?lang=en&id='+book.id;
  await page.goto(reader);
  await page.locator('.reader.ready').waitFor();

  await page.waitForFunction(()=>[...document.querySelectorAll('#article img')].filter(i=>i.naturalWidth).length===24);
  const urls=await page.locator('#article img').evaluateAll(list=>new Set(list.map(i=>i.src)).size);
  const requests=images;
  const count=await page.locator('#article p').count();assert.equal(count,8000);
  const firstVisible=()=>page.evaluate(()=>{
    const top=document.querySelector('#viewport').getBoundingClientRect().top+
      (document.body.classList.contains('immersive')?8:document.querySelector('.top').offsetHeight+4);
    return Array.from(document.querySelectorAll('#article p')).findIndex(p=>p.getBoundingClientRect().bottom>top);
  });
  const before=await page.evaluate(()=>{
    const v=document.querySelector('#viewport');
    window.rectReads=0;
    v.scrollTop=v.scrollHeight*.9;
    return v.scrollTop;
  });
  await page.waitForFunction(()=>window.rectReads>0);
  const rectReads=await page.evaluate(()=>window.rectReads);
  const para=await firstVisible();
  console.log({count,before,para,rectReads,requests,urls});
  if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
  await page.locator('#tools').click();
  await page.getByRole('button',{name:'Save for offline reading'}).click();
  await page.getByText('Available offline',{exact:true}).first().waitFor();
  const savedImages=images-requests;
  await page.locator('[data-back]').first().click();await page.waitForURL(origin+'/');
  await page.goto(reader);await page.locator('.reader.ready').waitFor();
  const restored=await page.locator('#viewport').evaluate(v=>v.scrollTop);
  const restoredPara=await firstVisible();
  console.log({savedImages,restored,restoredPara});
  assert(para>7000 && Math.abs(restoredPara-para)<=1);
  if(!baseline){
    assert(rectReads<40);assert.equal(urls,1);assert.equal(requests,1);assert.equal(savedImages,1);
    if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
    await page.locator('#settings').click();
    await page.getByRole('button',{name:'Paragraph guide'}).click();
    await page.keyboard.press('Escape');await page.locator('#dialog').waitFor({state:'hidden'});
    const guide=page.locator('#article [data-guided]');
    assert.match(await guide.innerText(),/^7\d{3}\./);
    await page.locator('#viewport').evaluate(v=>v.scrollTop=0);
    await page.waitForFunction(()=>document.querySelector('#article [data-guided]')?.textContent.startsWith('0.'));
    assert.equal(await guide.count(),1);
    await page.waitForFunction(()=>document.querySelector('#article img').naturalWidth>0);
    const url=await page.locator('#article img').first().getAttribute('src');
    await page.keyboard.press('g');
    await page.locator('#dialog').getByRole('spinbutton').fill('2');
    await page.getByRole('button',{name:'Go to that position'}).click();
    await page.locator('#article blockquote p').waitFor();
    assert.match(await guide.innerText(),/A sheltered bay/);
    await page.waitForFunction(()=>document.querySelector('#article img').naturalWidth>0);
    assert.equal(await page.evaluate(url=>window.revoked.filter(u=>u===url).length,url),1);
    assert.equal(images,requests+savedImages,'A saved picture should not require another request');
    await verifyLayouts(page);
  }
  const source=await context.newPage();
  await source.setContent('<style>main+main{break-before:page}</style>'+Array.from({length:1020},(_,i)=>`<main>Coastal observations ${i+1}</main>`).join(''));
  const pdf=await source.pdf({width:'600px',height:'800px'});await source.close();
  const large=await upload('Observations.pdf',pdf);
  await page.goto(origin+'/reader?lang=en&id='+large.id);
  await page.locator('body.ready.pdf-workspace .page[data-page="0"] canvas').first().waitFor();
  const pdfStats=await page.evaluate(()=>{
    const reads=performance.getEntriesByType('resource').filter(e=>e.name.endsWith('/file'));
    return {bytes:reads.reduce((n,e)=>n+e.encodedBodySize,0),requests:reads.length,canvases:document.querySelectorAll('.page canvas').length};
  });
  console.log({pages:large.pages,total:pdf.length,...pdfStats});
  assert.equal(large.pages,1020);assert(pdfStats.canvases<=8);
  assert(pdfStats.bytes>0 && pdfStats.bytes<pdf.length);
});

// Compare against a full fragment scan, including cases where the first match
// is a parent block or an out-of-flow block above its siblings in DOM order.
async function verifyLayouts(page){
  const mismatches=await page.evaluate(async()=>{
    const {firstVisibleBlock,paragraphSelector,replaceSection}=await import('/assets/reader-paragraphs.js');
    const article=document.createElement('article');
    document.body.append(article);
    article.style.cssText='position:fixed;inset:0;overflow:auto;width:500px;height:400px';
    const box=article.getBoundingClientRect(),errors=[];
    const text=Array.from({length:200},(_,n)=>'<p>'+('Shore '+n+' ').repeat(n%15+1)+'</p>').join('');
    for(const html of [text,'<blockquote>'+text+'</blockquote>', '<p style="position:sticky;top:0">Pinned</p>'+text]){
      const template=document.createElement('template');template.innerHTML=html;
      replaceSection(article,template.content);
      const blocks=[...article.querySelectorAll(paragraphSelector)];
      for(const percent of [0,1,25,50,90,100]){
        article.scrollTop=article.scrollHeight*percent/100;
        const top=box.top+8;
        const expected=blocks.findIndex(p=>[...p.getClientRects()].some(r=>r.bottom>top && r.top<box.bottom && r.left<box.right-3 && r.right>box.left+3));
        const actual=firstVisibleBlock(article,box,top,0);
        if(actual!==expected)errors.push({percent,expected,actual});
      }
    }
    article.remove();return errors;
  });
  assert.deepEqual(mismatches,[]);
  console.log('18 reference scans matched; one URL released on chapter change; offline image reused.');
}
