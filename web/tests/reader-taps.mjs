import {chooseReaderOption} from './choose-reader-option.mjs';
import assert from 'node:assert/strict';

export async function checkTapZones(browser, session, origin, otherBook) {
  const upload = await session.request.post(origin + '/api/v1/docs?name=Touch.txt', {
    data: Buffer.from('灯下翻开一页。\f第二页。\f第三页。'),
    headers: {'Content-Type': 'application/octet-stream'},
  });
  assert.ok(upload.ok());
  const book = await upload.json();
  const storageState = await session.storageState();
  const device = {storageState, hasTouch: true, isMobile: true, locale: 'zh-CN', reducedMotion: 'reduce'};
  const phone = await browser.newContext({...device, viewport: {width: 390, height: 844}});
  const pad = await browser.newContext({...device, viewport: {width: 820, height: 1180}});
  try {
    const page = await phone.newPage();
    await page.goto(origin + '/reader?id=' + book.id + '&lang=zh-CN');
    await page.locator('.reader.ready.immersive').waitFor();
    const hint = page.locator('#notice[data-tap-hint]');
    await hint.waitFor();
    assert.match(await hint.innerText(), /两侧翻页/);
    await page.touchscreen.tap(195, 755);
    await page.locator('.reader:not(.immersive)').waitFor();
    assert.ok(await hint.isHidden());
    await page.touchscreen.tap(195, 755);
    await page.getByRole('button', {name: '显示阅读工具栏', exact: true}).tap();
    await page.locator('.reader:not(.immersive) #outline-toggle').waitFor();
    assert.equal(await page.locator('#position').textContent(), '1 / 3');

    async function openZones() {
      await page.locator('#settings').click();
      await page.getByText('轻点区域', {exact: true}).click();
    }
    const left = page.getByRole('slider', {name: '左侧翻页区域'});
    const right = page.getByRole('slider', {name: '右侧翻页区域'});
    await openZones();
    await left.focus();
    await page.keyboard.press('Home');
    await right.focus();
    await page.keyboard.press('End');
    assert.equal(await left.inputValue(), '15');
    assert.equal(await right.inputValue(), '40');
    await page.keyboard.press('Escape');
    await page.locator('#dialog').waitFor({state: 'hidden'});

    // Near the top of the new center, formerly in the left third.
    await page.touchscreen.tap(78, 116);
    await page.locator('.reader.immersive').waitFor();
    assert.equal(await page.locator('#position').textContent(), '1 / 3');
    // Near the bottom of the right zone, formerly in the middle third.
    await page.touchscreen.tap(249, 757);
    await page.getByText('第二页。', {exact: true}).waitFor();
    await page.touchscreen.tap(35, 115);
    await page.getByText('灯下翻开一页。', {exact: true}).waitFor();

    // A drag that returns to its starting point is still a drag.
    await page.mouse.move(300, 610);
    await page.mouse.down();
    await page.mouse.move(311, 610);
    await page.mouse.move(300, 610);
    await page.mouse.up();
    const cdp = await phone.newCDPSession(page);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints});
    const first = {id: 0, x: 310, y: 600}, second = {id: 1, x: 230, y: 610};
    await touch('touchStart', [first]);
    await touch('touchStart', [first, second]);
    await touch('touchEnd', [first]);
    await touch('touchEnd', []);
    await touch('touchStart', [first]);
    await new Promise(resolve => setTimeout(resolve, 500));
    await touch('touchEnd', []);
    await cdp.detach();
    assert.equal(await page.locator('#position').textContent(), '1 / 3');
    assert.ok(await page.locator('body').evaluate(node => node.classList.contains('immersive')));

    // Both the lesson and the zone widths belong to the device's reader.
    await page.goto(origin + '/reader?id=' + otherBook + '&lang=zh-CN');
    await page.locator('.reader.ready').waitFor();
    assert.ok(await hint.isHidden());
    if (await page.locator('body').evaluate(node => node.classList.contains('immersive'))) {
      await page.touchscreen.tap(190, 528);
    }
    await openZones();
    assert.equal(await left.inputValue(), '15');
    assert.equal(await right.inputValue(), '40');
    await page.getByRole('button', {name: '恢复三等分'}).click();
    assert.equal(await left.inputValue(), '33');
    assert.equal(await right.inputValue(), '33');

    await chooseReaderOption(page,'两侧轻点','禁用两侧轻点');
    await page.keyboard.press('Escape');
    await page.goto(origin + '/reader?id=' + book.id + '&lang=en');
    await page.locator('.reader.ready.immersive').waitFor();
    await page.touchscreen.tap(365,745);
    assert.equal(await page.locator('#position').textContent(), '1 / 3');
    await page.touchscreen.tap(195,745);
    await page.locator('#settings').click();
    await page.getByText('Tap zones', {exact:true}).click();
    await chooseReaderOption(page,'Side taps','Reverse sides');
    await page.keyboard.press('Escape');
    await page.touchscreen.tap(25,732);
    await page.getByText('第二页。', {exact:true}).waitFor();

    await page.locator('#settings').click();
    const ink = page.getByRole('button',{name:'E-ink mode'});
    await ink.click();
    assert.equal(await ink.getAttribute('aria-pressed'),'true');
    await page.locator('[data-choice=large]').click();
    await page.getByRole('button',{name:'Use for new books'}).click();
    await page.locator('[data-choice=compact]').click();
    assert.equal(await page.locator('#article').evaluate(n=>getComputedStyle(n).fontSize),'18px');
    await page.getByRole('button',{name:'Restore defaults for this book'}).click();
    assert.equal(await page.locator('#article').evaluate(n=>getComputedStyle(n).fontSize),'26px');
    const fresh = await session.request.post(origin + '/api/v1/docs?name=Fresh.txt',{
      data:Buffer.from(('A new book for this reader. '.repeat(14)+'\n\n').repeat(80)),headers:{'Content-Type':'application/octet-stream'}
    });
    assert.ok(fresh.ok());
    await page.goto(origin + '/reader?id=' + (await fresh.json()).id + '&lang=en');
    await page.locator('.reader.ready').waitFor();
    assert.equal(await page.locator('#article').evaluate(n=>getComputedStyle(n).fontSize),'26px');
    // Read the measured line height after the font preset was restored.
    await page.touchscreen.tap(195,745);
    await page.locator('#settings').click();
    await page.getByText('Detailed settings', {exact:true}).click();
    await chooseReaderOption(page,'Lines to keep when turning a screen','2 lines');
    await page.keyboard.press('Escape');
    await page.locator('#next').click();
    const difference = await page.locator('#viewport').evaluate(view => Math.abs(view.scrollTop -
      (view.clientHeight - 2*parseFloat(getComputedStyle(document.querySelector('#article')).lineHeight))));
    assert.ok(difference<=1, 'two lines overlap on a vertical page turn');
    const utility = await phone.newPage();
    await utility.goto(origin+'/import?lang=en');
    assert.equal(await utility.locator('body').evaluate(n=>getComputedStyle(n).backgroundColor),'rgb(255, 255, 255)');
    await page.goto(origin+'/settings?lang=en');
    const setting = page.getByRole('combobox',{name:'E-ink mode'});
    await setting.click();
    await page.getByRole('option',{name:'Off',exact:true}).click();
    await utility.waitForFunction(()=>!document.documentElement.hasAttribute('data-eink'));

    const tablet = await pad.newPage();
    await tablet.goto(origin + '/reader?id=' + book.id + '&lang=en');
    await tablet.locator('.reader.ready.immersive').waitFor();
    assert.ok(await tablet.locator('#notice[data-tap-hint]').isHidden());
  } finally {
    await phone.close();
    await pad.close();
  }
}
