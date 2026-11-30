import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

export async function offlineBookFonts(context, page, origin, tmp) {
  const path=join(tmp,'publisher.epub');
  const fixture=fileURLToPath(new URL('./publisher-font.py',import.meta.url));
  execFileSync(process.platform==='win32'?'python':'python3',[fixture,path]);
  const response=await context.request.post(origin+'/api/v1/docs?name=Publisher.epub',{
    headers:{'Content-Type':'application/octet-stream'},data:await readFile(path),
  });
  assert(response.ok());
  const book=await response.json();
  await page.goto(origin+'/reader?id='+book.id+'&lang=en');
  await page.locator('body.ready').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#tools').click();
  await page.getByRole('button',{name:'Save for offline reading'}).click();
  await page.getByText('Available offline',{exact:true}).waitFor();

  // The publisher's faces have not been selected yet. Also clear Chrome's
  // HTTP cache so a previous transfer cannot mask a missing offline resource.
  const cdp=await context.newCDPSession(page);
  await cdp.send('Network.clearBrowserCache');
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  await context.setOffline(true);
  try {
    await page.locator('#settings').click();
    await page.getByText('Detailed settings',{exact:true}).click();
    await page.getByLabel('Use book fonts',{exact:true}).selectOption('on');
    await page.locator('#dismiss').click();
    await page.reload();
    await page.locator('body.ready').waitFor();
    if(await page.locator('body').evaluate(node=>node.classList.contains('immersive')))await page.keyboard.press('Escape');
    await page.locator('#next').click();
    await page.getByRole('heading',{name:'Shore'}).waitFor();
    const paragraph=page.locator('#article p').first();
    await paragraph.evaluate(async node=>{node.getBoundingClientRect();await document.fonts.ready;});
    const {root}=await cdp.send('DOM.getDocument');
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#article p'});
    const {fonts}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId});
    const painted=fonts.filter(font=>font.isCustomFont&&font.glyphCount>0).map(font=>font.postScriptName).sort();
    assert.deepEqual(painted,['HelixMono-Italic','HelixMono-Regular']);
  } finally {
    await context.setOffline(false);
    await cdp.detach();
  }
}
