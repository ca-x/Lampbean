import {checkMarkdownEditor} from './markdown-editor.mjs';
import {chooseReaderOption} from './choose-reader-option.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {chromium} from 'playwright';
import {offlineBookFonts} from './reader-fonts.mjs';
import {checkDrawingTools} from './reader-graphics.mjs';
import {checkTapZones} from './reader-taps.mjs';
import {checkPdfToolbar} from './pdf-toolbar.mjs';
import {checkEpubOutline} from './reader-outline.mjs';
import {checkPdfOutlineAndMarks} from './pdf-outline-marks.mjs';
import {checkOfflinePdf} from './pdf-offline.mjs';
import {checkReadingJourney} from './reader-journey.mjs';
import {checkAutomaticTurns} from './reader-automatic-turns.mjs';
import {checkSavedLayouts} from './reader-layout-profiles.mjs';
import {seedBooks} from './book-fixtures.mjs';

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
  const books=await seedBooks(context.request,origin+'/api/v1');
  const book=books.find(item=>item.title==='On Keeping Field Notes');
  assert(book?.pages>1);
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/reader?id='+book.id+'&lang=en');
  await page.locator('.reader.ready.immersive').waitFor();
  assert.match(await page.title(),/Lampbean$/);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'reveal');
  await page.keyboard.press('Enter');await page.locator('#outline-toggle').click();
  const active=page.locator('[aria-current=location]');
  await active.waitFor();
  assert(await active.evaluate(n=>n===document.activeElement));
  await page.keyboard.press('End');await page.keyboard.press('Enter');
  await page.waitForFunction(total=>document.querySelector('#position')?.textContent===total+' / '+total,book.pages);
  assert.ok(await page.locator('body.outline-docked .toc-row[data-current]').evaluate(row=>row===document.activeElement));
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'outline-toggle');
  const capture=async(name,screen)=>{
    if(!process.env.OUTLINE_SHOTS)return;
    await mkdir(process.env.OUTLINE_SHOTS,{recursive:true});
    await screen.screenshot({path:join(process.env.OUTLINE_SHOTS,name+'.png')});
  };
  await checkEpubOutline(page,context,origin,data,capture);
  // A collection changing pages must restore keyboard focus to the newly mounted row.
  const sections=Array.from({length:165},(_,i)=>'Coastal observations '+(i+1));
  const manySections=await context.request.post(origin+'/api/v1/docs?name=Chronicle.txt',{
    data:Buffer.from(sections.join('\f')),headers:{'Content-Type':'application/octet-stream'},
  });
  assert(manySections.ok());
  const chronicle=await manySections.json();
  await page.goto(origin+'/reader?id='+chronicle.id+'&lang=en&page=75');
  await page.locator('.reader.ready').waitFor();
  if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
  await page.locator('#outline-toggle').click();
  const focusedChapter=number=>page.waitForFunction(n=>
    document.activeElement?.matches('.toc-row') && document.activeElement.querySelector('.folio')?.textContent===String(n),number);
  await focusedChapter(76);
  await capture('outline-165',page);
  assert(await page.locator('.toc-row').count()<chronicle.pages);
  await page.keyboard.press('Home');await focusedChapter(1);
  await page.keyboard.press('End');await focusedChapter(165);
  await page.locator('.toc-filter input').fill('83');
  await page.locator('.toc-row').click();
  await page.waitForFunction(()=>document.getElementById('position').textContent==='83 / 165');
  if(process.argv.includes('--outline-only')){
    await checkPdfOutlineAndMarks(browser,context,origin,capture);
    assert.deepEqual(errors,[]);
    console.log('Chromium passed EPUB, 165-section and PDF outlines.');
  }else{
  await checkFacingPages(page,context,origin);
  await page.goto(origin+'/reader?id='+book.id+'&lang=en');
  await page.locator('.reader.ready').waitFor();
  if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
  await page.locator('#settings').click();await page.locator('[data-choice=large]').click();
  assert.equal(await page.locator('#article').evaluate(n=>getComputedStyle(n).fontSize),'26px');
  await page.locator('[data-choice=night]').click();await page.keyboard.press('Escape');
  assert.equal(await page.locator('button[data-icon]:not(:has(> svg.kubai-icon))').count(),0);
  await page.locator('#bookmark').click();
  await page.waitForFunction(()=>document.querySelector('#bookmark')?.getAttribute('aria-pressed')==='true');
  await page.waitForFunction(()=>document.querySelector('#bookmark .kubai-icon-bookmark [data-n=ribF]')?.getAttribute('opacity')==='1');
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
  await page.locator('#dialog').waitFor({state:'hidden'});
  await page.locator('mark.has-note').first().waitFor();
  // Deliver the real sync response while the hover card is waiting to dismiss.
  await page.evaluate(path=>{
    const originalFetch=window.fetch;
    window.fetch=async (...args)=>{
      const response=await originalFetch(...args);
      if(args[0]===path){
        window.fetch=originalFetch;
        await new Promise(resolve=>{ window.releaseNoteRefresh=resolve; });
      }
      return response;
    };
  },'/api/v1/docs/'+book.id+'/annotations');
  await context.setOffline(false);
  await page.waitForFunction(()=>typeof window.releaseNoteRefresh==='function');
  await page.waitForFunction(async id=>{
    const response=await fetch('/api/v1/docs/'+id+'/annotations');
    if(!response.ok)return false;
    const notes=await response.json();
    return notes.length===2&&notes.some(a=>a.type==='bookmark')&&notes.some(a=>a.note==='Return to this passage.'&&a.locator_start.anchor?.quote&&!a.conflict_of);
  },book.id);
  const mark=page.locator('mark.has-note[tabindex="0"]').first();
  const card=page.locator('#note-preview');
  await mark.scrollIntoViewIfNeeded();
  const line=await mark.evaluate(node=>{
    for(const rect of node.getClientRects()){
      const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
      if(node.contains(document.elementFromPoint(x,y)))return {x,y};
    }
  });
  assert(line,'A marked line is visible and can receive the pointer');
  await page.mouse.move(line.x,line.y);
  await card.getByText('Return to this passage.').waitFor();
  await card.hover();
  await page.mouse.move(1,1);
  await page.evaluate(()=>window.releaseNoteRefresh());
  await card.waitFor({state:'hidden'});
  await page.locator('#viewport').focus();
  await page.keyboard.press('Tab');
  assert(await mark.evaluate(node=>node===document.activeElement));
  await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Edit note');
  await page.keyboard.press('Escape');
  await card.waitFor({state:'hidden'});
  assert(await mark.evaluate(node=>node===document.activeElement));
  await page.keyboard.press('Enter');
  await card.getByRole('button',{name:'Edit note'}).click();
  await page.getByRole('textbox').fill('Look again on the next walk.');
  const readableSave=await page.locator('.mark-editor button[type=submit]').evaluate(button=>{
    const probe=document.createElement('span');
    probe.style.color='var(--on-accent)';button.append(probe);
    const actual=getComputedStyle(button).color,expected=getComputedStyle(probe).color;
    probe.remove();return actual===expected;
  });
  assert(readableSave,'The annotation submit label uses the reader theme’s on-accent color.');
  await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.locator('#dialog').waitFor({state:'hidden'});
  // Native dialog.close() hides synchronously, then dispatches the focus-restoring close event.
  await page.locator('mark.has-note[tabindex="0"]:focus').waitFor({timeout:3000});
  assert(await mark.evaluate(node=>node===document.activeElement),'Editing returns to the newly painted passage.');
  await context.grantPermissions(['clipboard-read','clipboard-write'],{origin});
  await page.locator('#viewport').focus();
  await page.keyboard.press('?');
  await page.getByRole('heading',{name:'Keyboard shortcuts'}).waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#dialog').waitFor({state:'hidden'});
  if(await page.locator('body.immersive').count())await page.keyboard.press('c');
  await page.locator('#review').click();
  await page.getByRole('button',{name:'Copy my book notes'}).click();
  await page.locator('#dialog').getByText('Copied',{exact:true}).waitFor();
  assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/Look again on the next walk/);
  await page.keyboard.press('Escape');
  await page.locator('#dialog').waitFor({state:'hidden'});
  await page.waitForFunction(async id=>(await (await fetch('/api/v1/docs/'+id+'/annotations')).json())
    .some(note=>note.note==='Look again on the next walk.' && note.author_id),book.id);
  // Switching an already loaded chapter to paged layout must finish before the next keypress.
  const paragraphs = Array.from({length: 40}, (_,i) => i + '. ' + 'Along the coast the light slowly changed. '.repeat(12));
  const upload = await context.request.post(origin+'/api/v1/docs?name=Long%20chapter.txt', {
    data: Buffer.from(paragraphs.join('\n\n')+'\fA second chapter.'),
    headers: {'Content-Type':'application/octet-stream'},
  });
  assert(upload.ok());
  const longBook = await upload.json();
  assert.equal(longBook.pages, 2);
  await page.goto(origin+'/reader?id='+longBook.id+'&lang=en');
  await page.locator('.reader.ready.immersive').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#settings').click();
  await page.getByText('Detailed settings', {exact:true}).click();
  const requests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/sections/')) requests.push(request.url());
  });
  await chooseReaderOption(page,'Page layout','Page by page');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#dialog').open);
  await page.keyboard.press('PageDown');
  await page.waitForFunction(() => Math.abs(document.querySelector('#viewport').scrollLeft) > 100);
  assert.equal(await page.locator('#position').innerText(), '1 / 2');
  assert.deepEqual(requests, [], 'Changing layout must reuse the loaded chapter.');
  await offlineBookFonts(context,page,origin,data);
  await checkTapZones(browser,context,origin,longBook.id);
  await checkDrawingTools(context,origin);
  await checkReadingJourney(context,origin,books.find(item=>item.id!==book.id && item.pages>1));
  await checkSavedLayouts(context,origin,books[0],books[1]);
  await checkAutomaticTurns(context,origin);
  await checkMarkdownEditor(context,origin);
  await checkPdfToolbar(browser,context,origin,book.id,capture);
  await checkPdfOutlineAndMarks(browser,context,origin);
  await checkOfflinePdf(browser,context,origin,data);
  assert.deepEqual(errors,[]);
  console.log('Reader passed keyboard navigation, annotations and offline sync, font rendering, mobile tap zones and PDF toolbar layout.');
  }
}finally{
  await browser?.close();
  if(host.exitCode===null&&host.signalCode===null){const exited=once(host,'exit');host.kill();await exited;}
  await rm(data,{recursive:true,force:true});
}

async function checkFacingPages(page,context,origin){
  const text=Array.from({length:65},(_,i)=>'Paragraph '+(i+1)+'. '+ 'The coast changes through the year. '.repeat(7)).join('\n\n');
  const response=await context.request.post(origin+'/api/v1/docs?name=Coast.txt',{
    data:Buffer.from(text),headers:{'Content-Type':'application/octet-stream'},
  });
  assert.ok(response.ok());
  const {id}=await response.json(), initialSize=page.viewportSize();
  await page.setViewportSize({width:1140,height:880});
  await page.goto(origin+'/reader?id='+id+'&lang=en');
  await page.locator('body.ready').waitFor();
  if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
  const viewport=page.locator('#viewport'), spread=page.locator('#rail-spread'), outline=page.locator('#outline-toggle');
  await outline.click();
  await page.waitForFunction(()=>document.querySelector('#rail-spread').disabled);
  await page.locator('#outline-close').click();
  await page.waitForFunction(()=>!document.querySelector('#rail-spread').disabled);
  await page.evaluate(()=>document.fonts.ready);
  const later=page.locator('#article p').filter({hasText:/^Paragraph 35\./});
  await later.evaluate(n=>{
    const view=document.querySelector('#viewport'), header=document.querySelector('.top');
    view.scrollTop+=n.getBoundingClientRect().top-view.getBoundingClientRect().top-header.offsetHeight-4;
  });
  await spread.click();
  await page.locator('#article.facing-pages').waitFor();
  const offset=await viewport.evaluate(n=>n.scrollLeft);
  assert.ok(offset>0,'Switching layout must keep a location beyond the first spread');
  assert.equal(offset%await viewport.evaluate(n=>n.clientWidth),0);
  await page.waitForFunction(()=>{
    const v=document.querySelector('#viewport').getBoundingClientRect();
    const para=[...document.querySelectorAll('#article p')].find(p=>p.textContent.startsWith('Paragraph 35.'));
    return [...para.getClientRects()].some(r=>r.left<v.right && r.right>v.left);
  });
  await page.mouse.move(500,380);
  await page.mouse.wheel(0,-120);
  await page.waitForFunction(before=>{
    const view=document.getElementById('viewport');
    return view.scrollLeft===before-view.clientWidth;
  },offset,{timeout:2000});
  await page.setViewportSize({width:1050,height:880});
  await page.reload();
  await page.locator('body.ready').waitFor();
  if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
  await page.locator('#article.paged:not(.facing-pages)').waitFor();
  await viewport.evaluate(n=>{n.scrollLeft=0;});
  await page.mouse.move(500,380);
  await page.mouse.wheel(0,120);
  await page.waitForFunction(()=>{
    const view=document.getElementById('viewport');
    return view.scrollLeft===view.clientWidth;
  });
  await page.setViewportSize({width:1140,height:880});
  await page.locator('#article.facing-pages').waitFor();
  await page.emulateMedia({colorScheme:'dark'});
  const night=page.locator('#rail-night');
  await page.waitForFunction(()=>document.querySelector('#rail-night').getAttribute('aria-pressed')==='true');
  await night.click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'day');
  await night.click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'system');
  await page.emulateMedia({colorScheme:null});
  await page.locator('#rail-type').click();
  const font=page.getByRole('combobox',{name:'Typeface',exact:true});
  await font.click();
  await page.getByRole('option',{name:'Helix Mono',exact:true}).click();
  assert.match(await font.innerText(),/Helix Mono/);
  assert.match(await page.locator('#article').evaluate(node=>getComputedStyle(node).fontFamily),/Helix/);
  await font.press('ArrowDown');
  await page.getByRole('listbox').waitFor();
  const waitForFontFocus=()=>page.waitForFunction(()=>!!document.activeElement?.closest('[role=listbox]'));
  await waitForFontFocus();
  await page.keyboard.press('Escape');
  await page.getByRole('listbox').waitFor({state:'hidden'});
  assert.ok(await page.locator('#dialog[open]').isVisible());
  await font.press('ArrowDown');
  await page.getByRole('listbox').waitFor();
  await waitForFontFocus();
  await page.keyboard.press('Home');
  await page.getByRole('option',{name:'Book serif',exact:true}).and(page.locator('[data-highlighted]')).waitFor();
  await page.keyboard.press('Enter');
  await page.getByRole('listbox').waitFor({state:'hidden'});
  assert.match(await font.innerText(),/serif/i);
  await page.setViewportSize({width:1720,height:920});
  await page.locator('#panel .details-settings > summary').first().click();
  await page.getByRole('button',{name:'Three columns on wide screens'}).click();
  const expectColumns=count=>page.waitForFunction(n=>getComputedStyle(document.querySelector('#article')).columnCount===n,count);
  await expectColumns('3');
  await page.setViewportSize({width:1140,height:880});
  await expectColumns('2');
  await page.locator('#dismiss').click();
  await page.locator('#dialog[open]').waitFor({state:'hidden'});
  await page.locator('#rail-scroll').click();
  const beforeScroll=await viewport.evaluate(n=>n.scrollTop);
  await page.mouse.move(500,380);
  await page.mouse.wheel(0,120);
  await page.waitForFunction(before=>document.getElementById('viewport').scrollTop>before,beforeScroll);
  await page.setViewportSize(initialSize);
}
