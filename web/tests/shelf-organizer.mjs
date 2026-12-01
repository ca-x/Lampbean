import assert from 'node:assert/strict';
import { seedBooks } from './book-fixtures.mjs';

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
  const moved = page.waitForResponse(r => r.url() === api + '/folders/books?report_empty=true' && r.request().method() === 'PUT');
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
  await button(page, 'Fieldwork').click();
  const read = book => page.getByRole('link', {name:'Read · ' + book.title, exact:true});
  await read(first).dragTo(read(second));
  const groupDialog = page.getByRole('dialog', {name:'Group books in a folder'});
  await groupDialog.getByRole('textbox', {name:'Folder name'}).fill('Canceled folder');
  await button(groupDialog, 'Cancel').click();
  assert.equal((await (await page.request.get(api + '/folders')).json()).length, 1);
  await read(first).dragTo(read(second));
  await groupDialog.getByRole('textbox', {name:'Folder name'}).fill('Coast');
  await button(groupDialog, 'Create folder').click();
  const exit = button(page, 'Go to parent folder · Fieldwork');
  await exit.waitFor();
  const [, grouped] = (await (await page.request.get(api + '/folders')).json()).sort((a,b) => Number(!!a.parent_id)-Number(!!b.parent_id));
  assert.equal(grouped.parent_id, folder.id);
  await exit.click();
  const coast=page.getByRole('navigation',{name:'Subfolders'}).getByRole('button',{name:'Coast',exact:true});
  await coast.getByText('2 books').waitFor();
  assert.equal(await coast.locator('.lb-book-cover').count(),2);
  const caption=await coast.locator('.lb-folder-caption').boundingBox();
  const arrow=await coast.locator('.lb-folder-caption + svg').boundingBox();
  assert.ok(arrow.x >= caption.x + caption.width && arrow.y >= caption.y && arrow.y < caption.y + caption.height);
  assert.equal(await page.getByText('No books here',{exact:true}).count(),0);
  await button(page,'Shelf root').click();
  const fieldwork=page.getByRole('navigation',{name:'Subfolders'}).getByRole('button',{name:'Fieldwork',exact:true});
  await fieldwork.getByText('1 folder').waitFor();
  await fieldwork.press('Enter');
  await coast.press('Enter');
  await read(first).dragTo(exit);
  await read(first).waitFor({state:'hidden'});
  assert.equal(await page.getByRole('dialog').count(), 0);
  await read(second).dragTo(exit);
  const empty = page.getByRole('dialog', {name:'Empty folder',exact:true});
  await button(empty, 'Keep folder').click();
  assert.equal((await page.request.get(api + '/folders/' + grouped.id)).status(), 200);
  await exit.click();
  const destination = button(page.getByRole('navigation', {name:'Subfolders', exact:true}), 'Coast');
  // Start the native drag on the cover before Playwright scrolls the folder into view.
  const source = read(first);
  await source.hover();
  const box = await source.boundingBox();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2, {steps:4});
  await destination.hover();
  // A second move over the folder delivers dragover after dragenter.
  await destination.hover();
  await page.mouse.up();
  await read(first).waitFor({state:'hidden'});
  await destination.getByText('1 book',{exact:true}).waitFor();
  await destination.click();
  await read(first).dragTo(exit);
  await button(empty, 'Delete empty folder').click();
  await empty.waitFor({state:'hidden'});
  assert.equal((await page.request.get(api + '/folders/' + grouped.id)).status(), 404);
}

export async function touchOrganizer(page) {
  const api = new URL(page.url()).origin + '/api/v1';
  await seedBooks(page.request, api);
  const folder = await (await page.request.post(api + '/folders', {data:{name:'田野'}})).json();
  const [book, other] = await (await page.request.get(api + '/docs')).json();
  await page.reload();
  const toolbar = page.locator('.lb-shelf-toolbar');
  for (const width of [320, 390]) {
    await page.setViewportSize({width, height:844});
    const search = await toolbar.getByRole('searchbox').boundingBox();
    const actions = await toolbar.getByRole('button').evaluateAll(buttons => buttons.map(button => {
      const {y, width, height} = button.getBoundingClientRect();
      return {y, width, height};
    }));
    assert.equal(actions.length, 4);
    assert.ok(actions.every(action => action.width >= 44 && action.height >= 44));
    assert.ok(actions.every(action => action.y >= search.y + search.height && Math.abs(action.y - actions[0].y) <= 2));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await button(page, '整理').tap();
  const cover = button(page, '选择 · ' + book.title);
  await cover.tap();
  assert.equal(await cover.getAttribute('aria-pressed'), 'true');
  const target = button(page, '移至 · 田野');
  const cdp = await page.context().newCDPSession(page);
  async function drag(endType, destination = target, indicator = '.lb-index-item[data-drop-target=true]') {
    const from = await cover.boundingBox(), to = await destination.boundingBox();
    const start = {x:from.x + from.width / 2, y:from.y + from.height / 2};
    const end = {x:to.x + to.width / 2, y:to.y + to.height / 2};
    await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[start]});
    await page.locator('.lb-touch-preview').waitFor();
    for (let step = 1; step <= 8; step++) {
      const fraction = step / 8;
      const point = {x:start.x + (end.x - start.x) * fraction, y:start.y + (end.y - start.y) * fraction};
      await cdp.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[point]});
    }
    await page.locator(indicator).waitFor();
    await cdp.send('Input.dispatchTouchEvent', {type:endType, touchPoints:[]});
    await page.locator('.lb-touch-preview').waitFor({state:'hidden'});
  }
  const placement = async () => (await (await page.request.get(api + '/docs')).json()).find(row => row.id === book.id).folder_id;
  await drag('touchCancel');
  assert.equal(await placement(), null);
  const moved = page.waitForResponse(r => r.url() === api + '/folders/books?report_empty=true' && r.request().method() === 'PUT');
  await drag('touchEnd');
  assert.ok((await moved).ok());
  assert.equal(await placement(), folder.id);
  await drag('touchEnd', button(page, '选择 · ' + other.title), '.lb-book-action[data-group-target] .lb-folder-preview');
  const group = page.getByRole('dialog', {name:'新建书籍文件夹'});
  await button(group, '取消').tap();
  assert.equal(await placement(), folder.id);
  assert.equal((await (await page.request.get(api + '/folders')).json()).length, 1);
  await cdp.detach();
  await button(page, '完成').tap();
}
