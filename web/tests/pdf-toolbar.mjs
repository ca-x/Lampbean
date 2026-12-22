import assert from 'node:assert/strict';

export async function checkPdfToolbar(browser, session, origin, epubId, capture = async () => {}) {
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
    const epub = await device.newPage();
    await epub.goto(origin + '/reader?lang=en&id=' + epubId);
    await epub.locator('body.ready.reflow-reader').waitFor();
    if (await epub.locator('body.immersive').count()) {
      await epub.locator('#viewport').focus();
      await epub.keyboard.press('c');
    }
    const pdfBack = page.locator('.top [data-back]');
    const epubBack = epub.locator('.top [data-back]');
    await epubBack.waitFor();
    await page.bringToFront();
    const tools = page.getByRole('group', {name: 'PDF page controls'});
    await tools.waitFor();
    const input = tools.getByRole('spinbutton');
    const hand = tools.getByRole('button', {name: 'Hand tool'});
    for (const [width, height] of [[320, 690], [844, 390], [820, 1180], [1180, 820], [1670, 980]]) {
      await page.setViewportSize({width, height});
      await epub.setViewportSize({width, height});
      const back = await pdfBack.boundingBox();
      assert.deepEqual(await epubBack.boundingBox(), back, `EPUB and PDF return button at ${width}px`);
      assert.ok(back.width >= 44 && back.height >= 44, 'The return button keeps its touch target.');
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
          usableTargets: [...row.querySelectorAll('button, select, input')].filter(node => node.getClientRects().length && node.type !== 'hidden').every(node => node.offsetWidth >= 44 && node.offsetHeight >= 44),
        };
      });
      if (width === 320) assert.ok(geometry.overflow > 0);
      assert.ok(geometry.firstVisible && geometry.lastVisible && geometry.fitsScreen && geometry.usableTargets, JSON.stringify(geometry));
    }
    const fit = tools.getByRole('combobox', {name: 'Fit to', exact: true});
    const layout = tools.getByRole('combobox', {name: 'Page layout', exact: true});
    const facing = tools.getByRole('button', {name:'Facing pages',exact:true});
    await facing.click();
    await page.locator('#viewport:not(.swipe-pages) .pdfViewer .spread .page + .page').waitFor();
    assert.equal(await facing.getAttribute('aria-pressed'), 'true');
    await fit.click();
    await page.getByRole('option', {name: 'Page width', exact: true}).click();
    await fit.getByText('Page width', {exact: true}).waitFor();
    await layout.click();
    await page.getByRole('option', {name: 'Page by page', exact: true}).click();
    await layout.getByText('Page by page', {exact: true}).waitFor();
    assert.ok(await page.locator('#viewport.swipe-pages').count());
    await page.locator('#viewport.swipe-pages .pdfViewer .spread .page + .page').waitFor();
    await facing.click();
    await page.locator('.pdfViewer .spread .page + .page').waitFor({state:'hidden'});
    assert.equal(await facing.getAttribute('aria-pressed'), 'false');
    await layout.press('Enter');
    await page.getByRole('listbox').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('listbox').waitFor({state: 'hidden'});
    assert.ok(await layout.evaluate(node => document.activeElement === node));
    assert.equal(new URL(page.url()).pathname, '/reader');

    const output = tools.locator('output');
    const initialZoom = await output.textContent();
    await tools.getByRole('button', {name:'Zoom in'}).click();
    await page.waitForFunction(previous => parseInt(document.querySelector('#pdf-tools output').value) > parseInt(previous), initialZoom);
    const zoomed = await output.textContent();
    await tools.getByRole('button', {name:'Zoom out'}).click();
    await page.waitForFunction(previous => parseInt(document.querySelector('#pdf-tools output').value) < parseInt(previous), zoomed);
    const paper = page.locator('.pdfViewer .page').first();
    await paper.waitFor();
    const unrotated = await paper.boundingBox();
    const landscape = unrotated.width > unrotated.height;
    await tools.getByRole('button', {name:'Rotate clockwise'}).click();
    await page.waitForFunction(wasLandscape=>{
      const box = document.querySelector('.pdfViewer .page')?.getBoundingClientRect();
      return box && (box.width > box.height) !== wasLandscape;
    },landscape);
    await fit.click();
    await page.getByRole('option', {name:'Whole page',exact:true}).click();
    await fit.getByText('Whole page',{exact:true}).waitFor();
    await page.setViewportSize({width: 320, height: 690});
    await layout.tap();
    const menu = await page.getByRole('listbox').boundingBox();
    assert.ok(menu && menu.x >= 0 && menu.x + menu.width <= 321, JSON.stringify(menu));
    await page.getByRole('option', {name: 'Scroll', exact: true}).tap();
    await layout.getByText('Scroll', {exact: true}).waitFor();
    assert.equal(await page.locator('#viewport.swipe-pages').count(), 0);
    await page.bringToFront();
    await page.setViewportSize({width: 320, height: 690});
    await hand.tap();
    assert.equal(await hand.getAttribute('aria-pressed'), 'true');
    await hand.press('Space');
    await tools.getByRole('button', {name: 'Hand tool', pressed: false}).waitFor();
    await hand.press('Enter');
    assert.equal(await hand.getAttribute('aria-pressed'), 'true');
    await page.keyboard.down('Space');
    assert.equal(await hand.getAttribute('aria-pressed'), 'true', 'Space activates on release.');
    await input.focus();
    await page.keyboard.up('Space');
    assert.equal(await hand.getAttribute('aria-pressed'), 'true', 'Moving focus before release cancels Space activation.');
    await hand.press('Enter');
    assert.equal(await hand.getAttribute('aria-pressed'), 'false');
    await input.focus();
    assert.ok(await input.evaluate(node => node.getBoundingClientRect().left >= node.parentElement.getBoundingClientRect().left));
    await input.dispatchEvent('keydown',{key:'Enter',isComposing:true});
    assert.ok(await input.evaluate(node=>document.activeElement===node),'Enter confirms IME composition without committing the page field.');
    await input.press('Enter');
    assert.ok(await input.evaluate(node=>document.activeElement!==node),'Enter outside composition commits the page field.');

    await page.setViewportSize({width: 1670, height: 980});
    for (const [format, reader] of [['pdf',page], ['epub',epub]]) {
      await reader.locator('#outline-toggle').click();
      await reader.locator('#reader-outline[open]').waitFor();
      await capture(format+'-aligned-return',reader);
    }
    await epubBack.click();
    await epub.waitForURL(origin + '/');

    await page.bringToFront();
    await page.setViewportSize({width: 320, height: 690});

    await page.locator('#tools').click();
    const dialog = page.locator('#dialog');
    for (const [label, extension] of [['Download original','.pdf'], ['Export notes','.md'], ['Export highlighted PDF','.annotated.pdf']]) {
      const downloaded = page.waitForEvent('download');
      await dialog.getByRole('link',{name:label,exact:true}).click();
      const file = await downloaded;
      assert.ok(file.suggestedFilename().endsWith(extension), file.suggestedFilename());
      assert.equal(await file.failure(), null);
    }
    // Both OCR and native text layers return separate word boxes, not lines.
    const boxes=['The','garden','is','green','.','第','一','章'].map((text,i)=>{
      const y=i<5?0.1:0.2, x=(i%5)*0.1;
      return {text,rect:[x,y+(i%2)*0.01,x+0.08,y+0.05]};
    });
    await page.route('**/pages/*/text',route=>route.fulfill({json:boxes}));
    await dialog.getByRole('button',{name:'Recognize this page',exact:true}).click();
    await dialog.locator('.ocr-source canvas').waitFor();
    const draft = dialog.getByRole('textbox',{name:'Proofreading draft'});
    await page.waitForFunction(()=>document.querySelector('.ocr-editor textarea')?.value);
    assert.equal(await draft.inputValue(),'The garden is green.\n第一章');
    await page.unroute('**/pages/*/text');
    const note = 'Page transcribed by hand';
    await draft.fill(note);
    await dialog.getByRole('button',{name:'Save as note'}).click();
    await dialog.getByText(/Saved as a page note/).waitFor();
    const saved = await session.request.get(origin+'/api/v1/docs/'+id+'/annotations');
    assert.ok((await saved.json()).some(row=>row.type==='note' && row.note===note));
    assert.ok(await dialog.evaluate(node=>node.scrollWidth<=node.clientWidth));
    await page.locator('#dismiss').click();
    await dialog.waitFor({state:'hidden'});

    // A stationary mouse click can recover the tools, including in pan mode.
    for (const pan of [false, true]) {
      if (pan) await hand.click();
      await page.locator('#viewport').focus();
      await page.keyboard.press('c');
      await page.locator('body.immersive').waitFor();
      if (pan) {
        await page.mouse.move(240,360);
        await page.mouse.down();
        await page.mouse.move(105,360,{steps:6});
        await page.mouse.up();
        assert.ok(await page.locator('body.immersive').count());
      }
      await page.mouse.click(160,340);
      await page.locator('body:not(.immersive) #pdf-tools').waitFor({timeout:2500});
      assert.equal(await hand.getAttribute('aria-pressed'), String(pan));
    }
    await hand.click();

    // Safe-area and text-size changes can alter the chrome without resizing the window.
    await page.locator('.top').evaluate(header => { header.style.paddingTop = '46px'; });
    await page.waitForFunction(() => Math.abs(document.querySelector('.top').getBoundingClientRect().bottom
      - document.getElementById('viewport').getBoundingClientRect().top) < 1);
    await page.locator('#viewport').focus();
    await page.keyboard.press('c');
    await page.waitForFunction(() => document.body.classList.contains('immersive') &&
      document.getElementById('viewport').getBoundingClientRect().top === 0);
    await page.keyboard.press('c');
    await pdfBack.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(origin + '/');
  } finally {
    await device.close();
  }
}
