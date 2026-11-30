import assert from 'node:assert/strict';

const button = (scope, name) => scope.getByRole('button', {name, exact:true});

export async function desktopOrganizer(page, origin) {
  const api = origin + '/api/v1';
  const [first, second] = await (await page.request.get(api + '/docs')).json();
  await button(page, 'Organize').click();
  const shelf = page.getByRole('region', {name:'Organize shelf'});
  await shelf.waitFor();
  assert.equal(await page.getByRole('dialog').count(), 0);
  for (const [kind, name] of [['folder','Fieldwork'], ['category','Nature']]) {
    await button(shelf, 'New ' + kind).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', {name:'Name'}).fill(name);
    await button(dialog, 'Create').click();
    await dialog.waitFor({state:'hidden'});
  }
  const cover = book => button(page, 'Select · ' + book.title);
  await cover(first).click();
  await cover(second).press('Space');
  const moved = page.waitForResponse(r => r.url() === api + '/folders/books' && r.request().method() === 'PUT');
  await cover(first).dragTo(button(shelf, 'Move to · Fieldwork'));
  assert.ok((await moved).ok());
  const [folder] = await (await page.request.get(api + '/folders')).json();
  const updated = await (await page.request.get(api + '/docs')).json();
  for (const book of [first, second]) assert.equal(updated.find(row => row.id === book.id).folder_id, folder.id);

  const [category] = await (await page.request.get(api + '/collections')).json();
  const members = api + '/collections/' + category.id + '/docs';
  const tagged = page.waitForResponse(r => r.url() === members && r.request().method() === 'POST');
  await button(shelf, 'Add to category · Nature').press('Enter');
  assert.ok((await tagged).ok());
  const entries = await (await page.request.get(members)).json();
  assert.deepEqual(new Set(entries.map(b => b.id)), new Set([first.id, second.id]));
  await button(page, 'Done').click();
  await button(page, 'Nature, 2 books').waitFor();
}

export async function touchOrganizer(page) {
  const api = new URL(page.url()).origin + '/api/v1';
  assert.ok((await page.request.post(api + '/samples')).ok());
  const folder = await (await page.request.post(api + '/folders', {data:{name:'田野'}})).json();
  const [book] = await (await page.request.get(api + '/docs')).json();
  await page.reload();
  await button(page, '整理').tap();
  const cover = button(page, '选择 · ' + book.title);
  await cover.tap();
  assert.equal(await cover.getAttribute('aria-pressed'), 'true');
  const target = button(page, '移至 · 田野');
  const cdp = await page.context().newCDPSession(page);
  async function drag(endType) {
    const from = await cover.boundingBox(), to = await target.boundingBox();
    const start = {x:from.x + from.width / 2, y:from.y + from.height / 2};
    const end = {x:to.x + to.width / 2, y:to.y + to.height / 2};
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[start]});
    await page.locator('.lb-touch-preview').waitFor();
    for (let step = 1; step <= 8; step++) {
      const fraction = step / 8;
      const point = {x:start.x + (end.x - start.x) * fraction, y:start.y + (end.y - start.y) * fraction};
      await cdp.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[point]});
    }
    await page.waitForFunction(() => !!document.querySelector('.lb-index-item[data-drop-target=true]'));
    await cdp.send('Input.dispatchTouchEvent', {type:endType, touchPoints:[]});
    await page.locator('.lb-touch-preview').waitFor({state:'hidden'});
  }
  const placement = async () => (await (await page.request.get(api + '/docs')).json()).find(row => row.id === book.id).folder_id;
  await drag('touchCancel');
  assert.equal(await placement(), null);
  const moved = page.waitForResponse(r => r.url() === api + '/folders/books' && r.request().method() === 'PUT');
  await drag('touchEnd');
  assert.ok((await moved).ok());
  assert.equal(await placement(), folder.id);
  await cdp.detach();
  await button(page, '完成').tap();
}
