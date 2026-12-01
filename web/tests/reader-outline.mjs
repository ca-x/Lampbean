import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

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
  await handle.press('Enter');
  const dock=await panel.boundingBox(), header=await page.locator('.top').boundingBox();
  assert.ok(Math.abs(dock.y-header.y-header.height)<1,'The outline starts at the bottom edge of the header');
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
  await capture('epub-outline-desktop',page);
  await page.setViewportSize({width:390,height:844});
  await page.locator('.top #outline-toggle').waitFor({state:'attached'});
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
}
