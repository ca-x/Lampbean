import assert from 'node:assert/strict';

export async function checkPdfToolbar(browser, session, origin) {
  const source = await session.newPage();
  let pdf;
  try {
    await source.setContent('<style>main + main { break-before: page }</style><main>First leaf</main><main>Second leaf</main>');
    pdf = await source.pdf({width: '390px', height: '650px'});
  } finally {
    await source.close();
  }
  const uploaded = await session.request.post(origin + '/api/v1/docs?name=Two%20leaves.pdf', {
    headers: {'Content-Type': 'application/octet-stream'}, data: pdf,
  });
  assert.ok(uploaded.ok());
  const {id} = await uploaded.json();
  const device = await browser.newContext({
    storageState: await session.storageState(), viewport: {width: 320, height: 690},
    isMobile: true, hasTouch: true, locale: 'en', reducedMotion: 'reduce',
  });
  try {
    const page = await device.newPage();
    await page.goto(origin + '/reader?lang=en&id=' + id);
    await page.locator('body.ready.pdf-workspace').waitFor();
    if (await page.locator('body').evaluate(node => node.classList.contains('immersive'))) {
      await page.touchscreen.tap(160, 390);
    }
    const tools = page.getByRole('group', {name: 'PDF page controls'});
    await tools.waitFor();
    const input = tools.getByRole('spinbutton');
    const hand = tools.getByRole('button', {name: 'Hand tool'});
    for (const [width, height] of [[320, 690], [844, 390], [820, 1180], [1180, 820]]) {
      await page.setViewportSize({width, height});
      await page.waitForFunction(() => Math.abs(document.querySelector('.top').getBoundingClientRect().bottom
        - document.getElementById('viewport').getBoundingClientRect().top) < 1);
      const geometry = await tools.evaluate(row => {
        const box = row.getBoundingClientRect();
        row.scrollLeft = 0;
        const first = row.firstElementChild.getBoundingClientRect();
        row.scrollLeft = row.scrollWidth;
        const last = row.lastElementChild.getBoundingClientRect();
        return {
          overflow: row.scrollWidth - row.clientWidth,
          firstVisible: first.left >= box.left - 1 && first.right <= box.right + 1,
          lastVisible: last.left >= box.left - 1 && last.right <= box.right + 1,
          fitsScreen: document.documentElement.scrollWidth === document.documentElement.clientWidth,
          usableTargets: [...row.querySelectorAll('button, select, input')].every(node => node.offsetWidth >= 44 && node.offsetHeight >= 44),
        };
      });
      if (width === 320) assert.ok(geometry.overflow > 0);
      assert.ok(geometry.firstVisible && geometry.lastVisible && geometry.fitsScreen && geometry.usableTargets, JSON.stringify(geometry));
    }
    await page.setViewportSize({width: 320, height: 690});
    await hand.tap();
    assert.equal(await hand.getAttribute('aria-pressed'), 'true');
    await hand.focus();
    await page.keyboard.press('Space');
    assert.equal(await hand.getAttribute('aria-pressed'), 'false');
    await input.focus();
    assert.ok(await input.evaluate(node => node.getBoundingClientRect().left >= node.parentElement.getBoundingClientRect().left));
    await input.dispatchEvent('keydown',{key:'Enter',isComposing:true});
    assert.ok(await input.evaluate(node=>document.activeElement===node),'Enter confirms IME composition without committing the page field.');
    await input.press('Enter');
    assert.ok(await input.evaluate(node=>document.activeElement!==node),'Enter outside composition commits the page field.');

    // Safe-area and text-size changes can alter the chrome without resizing the window.
    await page.locator('.top').evaluate(header => { header.style.paddingTop = '46px'; });
    await page.waitForFunction(() => Math.abs(document.querySelector('.top').getBoundingClientRect().bottom
      - document.getElementById('viewport').getBoundingClientRect().top) < 1);
    await page.locator('#viewport').focus();
    await page.keyboard.press('c');
    await page.waitForFunction(() => document.body.classList.contains('immersive') &&
      document.getElementById('viewport').getBoundingClientRect().top === 0);
  } finally {
    await device.close();
  }
}
