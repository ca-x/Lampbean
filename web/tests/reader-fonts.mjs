import {chooseReaderOption} from './choose-reader-option.mjs';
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
  async function paintedFaces(selector) {
    await page.locator(selector).first().evaluate(async node=>{node.getBoundingClientRect();await document.fonts.ready;});
    const {root}=await cdp.send('DOM.getDocument');
    const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector});
    const {fonts}=await cdp.send('CSS.getPlatformFontsForNode',{nodeId});
    return fonts.filter(font=>font.glyphCount>0).map(font=>font.postScriptName).sort();
  }
  await context.setOffline(true);
  try {
    const prose=page.locator('#article p').first();
    const sample=await page.locator('#article pre').first().evaluate(node=>{
      const style=getComputedStyle(node);
      return {family:getComputedStyle(node.firstElementChild).fontFamily, text:node.textContent,
        whitespace:style.whiteSpace, width:node.clientWidth, contentWidth:node.scrollWidth};
    });
    assert.match(sample.family,/monospace/);
    assert.match(sample.text,/\n    let code /);
    assert.equal(sample.whitespace,'pre-wrap');
    assert.ok(sample.contentWidth<=sample.width+1,'A long identifier wraps within the reading column.');
    const callout=page.getByRole('link',{name:'1',exact:true});
    assert.equal(await callout.textContent(),'1');
    assert.equal(await callout.locator('img').count(),0);
    const ligatures=()=>prose.evaluate(node=>getComputedStyle(node).fontVariantLigatures);
    assert.match(await ligatures(),/common-ligatures/);
    const faces=await paintedFaces('#article p');
    assert.equal(faces.length,2);
    assert.ok(faces.every(name=>name.startsWith('SourceSerif4')), 'The reading face applies to regular text and inline emphasis.');
    await page.locator('#settings').click();
    await page.getByRole('combobox',{name:'Typeface',exact:true}).click();
    await page.getByRole('option',{name:/WenKai/}).click();
    const chinese='#article p[lang="zh-CN"]';
    assert.deepEqual(await paintedFaces(chinese),['LXGWWenKai-Regular']);
    assert.equal(await page.locator(chinese).evaluate(node=>getComputedStyle(node).lineBreak),'strict');
    await page.getByText('Detailed settings',{exact:true}).click();
    const tracking=page.getByRole('slider',{name:/Letter spacing/});
    await tracking.focus();
    await page.keyboard.press('ArrowRight');
    assert.notEqual(await prose.evaluate(node=>getComputedStyle(node).letterSpacing),'normal');
    await page.keyboard.press('Home');
    assert.match(await ligatures(),/common-ligatures/);
    await chooseReaderOption(page,'Use book fonts','On');
    await page.locator('#dismiss').click();
    await page.reload();
    await page.locator('body.ready').waitFor();
    if(await page.locator('body').evaluate(node=>node.classList.contains('immersive')))await page.keyboard.press('Escape');
    await page.locator('#next').click();
    await page.getByRole('heading',{name:'Shore'}).waitFor();
    assert.deepEqual(await paintedFaces('#article p'),['HelixMono-Italic','HelixMono-Regular']);
    const paintedColors = async selector => page.locator(selector).evaluateAll(nodes =>
      nodes.map(node => getComputedStyle(node).color));
    assert.equal(new Set(await paintedColors('#article pre .kd, #article pre .nf')).size, 2);
    const plainListing = page.locator('#rd-plain-listing');
    assert.equal(await plainListing.textContent(), 'let level = 42; // reading level');
    const codeColors = await paintedColors('#rd-plain-listing :is(.rd-code-keyword,.rd-code-number,.rd-code-comment)');
    assert.equal(new Set(codeColors).size, 3);
  } finally {
    await context.setOffline(false);
    await cdp.detach();
  }
}
