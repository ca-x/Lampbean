import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export async function checkDesktopReaderChrome(page, passage) {
  const originalSize = page.viewportSize();
  await page.setViewportSize({width: 1670, height: 900});
  const viewport = page.locator('#viewport');
  const reveal = page.getByRole('button', {name: 'Show reading controls', exact: true});
  const outline = page.locator('#outline-toggle');
  const enterImmersive = async () => {
    await viewport.focus();
    await page.keyboard.press('c');
    await page.locator('body.immersive').waitFor();
  };
  const expectTools = async () => {
    await outline.waitFor({timeout: 2500});
    await page.locator('.bottom:not([inert]) #settings').waitFor();
    await page.locator('#rail-type').waitFor();
  };
  try {
    await enterImmersive();
    await passage.evaluate(p => p.scrollIntoView({block:'center'}));
    const {x,y} = await passage.evaluate(p => {
      const rect = p.getBoundingClientRect();
      return {x: innerWidth / 2, y: Math.ceil(rect.top + 12)};
    });
    assert.ok(await page.evaluate(({x,y}) => !!document.elementFromPoint(x,y)?.closest('p'), {x,y}));
    await page.mouse.click(x,y);
    // A trackpad can deliver another scroll tick after a stationary click.
    await page.mouse.wheel(0,30);
    await expectTools();

    await enterImmersive();
    await passage.evaluate(p => p.scrollIntoView({block:'center'}));
    await page.mouse.dblclick(x,y);
    await page.waitForFunction(() => !!getSelection().toString().trim());
    assert.ok(await page.locator('body.immersive').count(), 'Double-click still selects a word.');
    const top = await viewport.evaluate(el => el.scrollTop);
    await page.mouse.move(x + 25,y);
    await page.mouse.down();
    await page.mouse.wheel(0,20);
    await page.waitForFunction(previous => document.querySelector('#viewport').scrollTop !== previous, top);
    await page.mouse.up();
    await expectTools();

    await outline.click();
    await enterImmersive();
    const handle = await reveal.boundingBox();
    assert.ok(handle && handle.width >= 44 && handle.height >= 44, 'Immersive controls have a pointer target.');
    await reveal.click();
    await page.locator('#reader-outline[open]').waitFor();
    await page.locator('#outline-close').click();
    await expectTools();
    await page.locator('#rail-type').click();
    await page.locator('#dismiss').click();
  } finally {
    await page.setViewportSize(originalSize);
  }
}

export async function checkEpubOutline(page, context, origin, temp, capture) {
  const path=join(temp,'coast.epub');
  execFileSync(process.platform==='win32'?'python':'python3',[fileURLToPath(new URL('./outline-epub.py',import.meta.url)),path]);
  const response=await context.request.post(origin+'/api/v1/docs?name=coast.epub',{
    data:await readFile(path),headers:{'Content-Type':'application/octet-stream'},
  });
  assert.ok(response.ok());
  const {id}=await response.json();
  await page.goto(origin+'/reader?id='+id+'&lang=en');
  await page.locator('body.ready').waitFor();
  if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
  const handle=page.locator('#outline-toggle'), panel=page.locator('#reader-outline');
  const close=panel.locator('#outline-close');
  assert.equal(await handle.getAttribute('aria-label'),'Contents');
  await handle.locator('svg').waitFor();
  const button=await handle.boundingBox();
  await page.mouse.move(4,130);
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#outline-toggle')).opacity==='1');
  await handle.press('Enter');
  const dock=await panel.boundingBox(), header=await page.locator('.top').boundingBox();
  assert.ok(Math.abs(dock.y-header.y-header.height)<1,'The outline starts at the bottom edge of the header');
  await close.locator('svg').waitFor();
  await page.mouse.move(900,180);
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#outline-close')).opacity==='0');
  const parent=panel.getByRole('row',{name:/The headland/});
  const child=panel.getByRole('row',{name:/The harbour/});
  await parent.press('ArrowLeft');
  await child.waitFor({state:'hidden'});
  await parent.press('ArrowRight');
  await child.press('Enter');
  await page.waitForFunction(()=>{
    const y=document.getElementById('rd-harbour').getBoundingClientRect().top;
    return y>=document.querySelector('.top').offsetHeight && y<innerHeight/2;
  });
  assert.equal(await child.getAttribute('aria-current'),'location');
  const width=(await panel.boundingBox()).width;
  await panel.getByRole('separator').press('ArrowRight');
  assert.equal((await panel.boundingBox()).width,width+16);
  assert.equal((await page.locator('#viewport').boundingBox()).x,width+16);
  const floating=await close.boundingBox(), edge=await panel.boundingBox();
  assert.ok(Math.abs(floating.y+floating.height/2-edge.y-edge.height/2)<1);
  assert.equal(floating.y,button.y);
  assert.ok(Math.abs(floating.x-edge.width)<=1,'The button tracks the divider without covering the scrollbar.');
  await page.mouse.move(edge.width-15,210);
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#outline-close')).opacity==='1');
  await capture('epub-outline-desktop',page);
  await page.setViewportSize({width:390,height:844});
  await page.locator('.top #outline-toggle').waitFor({state:'attached'});
  assert.equal(await handle.evaluate(el=>getComputedStyle(el).opacity),'1');
  await handle.click();
  assert.ok(await panel.evaluate(el=>el.matches(':modal')));
  assert.equal((await page.locator('#viewport').boundingBox()).x,0);
  await capture('epub-outline-mobile',page);
  await parent.click();
  await panel.waitFor({state:'hidden'});
  assert.ok(await handle.evaluate(el=>el===document.activeElement));
  await page.setViewportSize({width:1000,height:780});
  await panel.waitFor();
  await panel.locator('#outline-close').click();
  await checkDesktopReaderChrome(page, page.locator('#article p').nth(12));
}
