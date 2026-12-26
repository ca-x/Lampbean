import assert from 'node:assert/strict';
import {join} from 'node:path';
import {seedBooks} from './book-fixtures.mjs';
import {withReader} from './with-reader.mjs';

const baseline=process.argv.includes('--baseline');
const capture=async(page,name)=>{
  if(!process.env.SHOTS)return;
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:join(process.env.SHOTS,name+'.png'),animations:'disabled'});
};
await withReader(async({context,browser,origin})=>{
  const api=origin+'/api/v1';
  const [field,tides]=await seedBooks(context.request,api);
  for(const [book,percent] of [[tides,28],[field,42]]){
    const saved=await context.request.put(`${api}/docs/${book.id}/progress`,{data:{device_id:'another-device',locator:{v:1,kind:'reflow',section:0},percent}});
    assert(saved.ok());
  }
  const page=await context.newPage();
  page.on('pageerror',e=>{throw e;});
  const shelf=origin+'/';
  await page.goto(shelf);
  const resume=page.locator('.lb-resume-link'),books=page.locator('.lb-book-action');
  await resume.waitFor();await books.nth(2).waitFor();
  await capture(page,'desktop');
  if(!baseline){
    const filter=page.locator('.lb-reading-filter');
    assert.match(await filter.innerText(),/Reading · 2/);
    await filter.click();assert.equal(await books.count(),2);
    assert.equal(await filter.getAttribute('aria-pressed'),'true');
    await filter.click();assert.equal(await books.count(),3);
  }
  await resume.click();await page.locator('body.reader.ready').waitFor();
  if(await page.locator('body.immersive').count())await page.keyboard.press('Escape');
  await page.locator('[data-back]').first().click();await page.waitForURL(shelf);
  await books.nth(2).waitFor();
  console.log({resumeAfterReturn:await resume.isVisible()});
  if(baseline)return;
  assert(await resume.isVisible());
  await resume.press('Escape');assert(await resume.isHidden());
  await page.reload();await books.nth(2).waitFor();assert(await resume.isHidden());
  await page.locator('.lb-reading-filter').click();assert.equal(await books.count(),2);
  await page.locator('.lb-reading-filter').click();assert.equal(await books.count(),3);
  await page.keyboard.press('/');
  const search=page.locator('#shelf-search');
  assert(await search.evaluate(el=>el===document.activeElement));
  await search.fill('epub');await search.press('Enter');assert.equal(page.url(),shelf);
  await search.fill(tides.title);await search.dispatchEvent('keydown',{key:'Enter',isComposing:true});
  assert.equal(page.url(),shelf);
  await search.press('Enter');await page.locator('body.reader.ready').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('id'),tides.id);
  await page.keyboard.press('i');await page.locator('.immersive #folio').waitFor();
  await page.keyboard.press('g');await page.locator('dialog[data-panel="skim"][open]').waitFor();
  await page.keyboard.press('Escape');await page.locator('#dialog').waitFor({state:'hidden'});
  await page.keyboard.press('i');assert(await page.locator('#folio').isHidden());
  console.log('Desktop: filter 3 → 2 → 3; explicit dismissal persisted; ambiguous and IME submissions ignored; unique title opened; I/G/Esc passed.');

  for(const [width,height,eink] of [[320,690,false],[390,844,false],[820,1180,true]]){
    const device=await browser.newContext({storageState:{cookies:await context.cookies(),origins:[]},viewport:{width,height},locale:'zh-CN',hasTouch:true,isMobile:true,serviceWorkers:'block'});
    const touch=await device.newPage();
    await touch.goto(shelf+(eink?'?lbDisplay=eink':''));
    const filter=touch.locator('.lb-reading-filter');await filter.waitFor();
    const size=await filter.boundingBox();assert(size.height>=44 && size.width>=44);
    assert(await touch.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(process.env.SHOTS){
      await touch.locator('.lb-book-action img').first().waitFor();
      await touch.locator('.lb-book-action img').evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
      await capture(touch,'shelf-'+width);
    }
    await filter.tap();await touch.locator('.lb-reading-filter[aria-pressed=true]').waitFor();
    await touch.locator('.lb-resume-link').tap();await touch.locator('.reader.ready').waitFor();
    await touch.touchscreen.tap(width/2,height/2);
    await touch.locator('#tools').tap();
    await touch.getByRole('button',{name:'阅读与同步状态'}).tap();
    await touch.getByRole('button',{name:'阅读时显示位置'}).tap();
    await touch.locator('#dismiss').tap();await touch.locator('#dialog').waitFor({state:'hidden'});
    await touch.touchscreen.tap(width/2,height/2);
    const folio=touch.locator('.immersive #folio');await folio.waitFor();
    const box=await folio.boundingBox();assert(box.height>=44 && box.width>=44 && box.width<=width);
    if(eink){
      assert(await touch.evaluate(()=>window.lampbeanDisplay.enabled));
      assert.equal(await touch.evaluate(()=>document.getAnimations().length),0);
    }
    await capture(touch,'reader-'+width);
    await folio.tap();await touch.locator('dialog[data-panel="skim"][open]').waitFor();
    console.log({width,height,eink,filterHeight:size.height,folioHeight:box.height,tap:'skim'});
    await device.close();
  }
});
