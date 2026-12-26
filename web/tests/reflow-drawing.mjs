import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const moduleSource=name=>readFile(new URL('../assets/'+name,import.meta.url),'utf8');
const dependency=Buffer.from(await moduleSource('reader-paragraphs.js')).toString('base64');
const code=(await moduleSource('reflow-drawing.js')).replace('./reader-paragraphs.js','data:text/javascript;base64,'+dependency);
const css=await readFile(new URL('../assets/reader.css',import.meta.url),'utf8');
const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{});
try{
  const page=await browser.newPage({viewport:{width:500,height:440}});
  await page.setContent('<main id="viewport"><article id="article" class="paged"><p>Header</p><p class="long"></p></article></main>');
  await page.addStyleTag({content:css.replace(/^@import[^;]+;/,'')});
  await page.addStyleTag({content:'html,body{margin:0;height:100%}#viewport{position:relative;width:500px;height:440px}#article.paged{box-sizing:border-box;width:500px;height:440px;padding:24px;column-gap:48px;column-count:1;column-fill:auto;font:18px/1.5 serif}#article p{margin:0}'});
  const result=await page.evaluate(async code=>{
    const {reflowSurface,reflowShapeLocator,resolveReflowShape}=await import('data:text/javascript,'+encodeURIComponent(code));
    const article=document.querySelector('#article'),block=article.querySelector('.long'),view=article.parentElement;
    block.textContent=Array.from({length:550},(_,i)=>'river'+i).join(' ');
    view.scrollLeft=500;
    const boxes=Array.from(block.getClientRects());
    const box=boxes.find(r=>r.left>=0 && r.left<500);
    const surface=reflowSurface(block,article,{clientX:box.left+30,clientY:box.top+70});
    const loc=reflowShapeLocator(surface,article,{kind:'reflow',section:0});
    const aligned=(host,box)=>{
      const h=host.getBoundingClientRect();
      return Math.abs(h.left-box.left)<1 && Math.abs(h.top-box.top)<1 && Math.abs(h.width-box.width)<1 && Math.abs(h.height-box.height)<1;
    };
    const before=aligned(surface,box);
    // Move the same text anchor into a different column, including an inline highlight.
    surface.remove();article.style.fontSize='28px';
    const node=block.firstChild,split=node.splitText(loc.offset);
    const mark=document.createElement('mark');split.replaceWith(mark);mark.append(split);
    const after=resolveReflowShape(article,loc);
    const caret=document.createRange();caret.setStart(split,0);caret.setEnd(split,1);
    const c=caret.getBoundingClientRect(),newBox=Array.from(block.getClientRects()).find(r=>c.left>=r.left-1 && c.left<r.right);
    const changed=aligned(after,newBox);
    article.style.fontSize='22px';
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const latest=caret.getBoundingClientRect(),latestBox=Array.from(block.getClientRects()).find(r=>latest.left>=r.left-1 && latest.left<r.right);
    return {before,changed,resized:aligned(after,latestBox),offset:loc.offset,para:loc.para,quote:loc.anchor.quote,columns:boxes.length};
  },code);
  assert(result.columns>2 && result.offset>0 && result.quote.length>0);
  assert.deepEqual([result.before,result.changed,result.resized,result.para],[true,true,true,1]);
  console.log('Paragraph drawings kept their text anchor through multi-column reflow, font changes and an inline highlight.');
}finally{await browser.close();}
