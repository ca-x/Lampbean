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
    await page.locator('dialog').waitFor({state: 'hidden'});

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

    const tablet = await pad.newPage();
    await tablet.goto(origin + '/reader?id=' + book.id + '&lang=en');
    await tablet.locator('.reader.ready.immersive').waitFor();
    assert.ok(await tablet.locator('#notice[data-tap-hint]').isHidden());
  } finally {
    await phone.close();
    await pad.close();
  }
}
