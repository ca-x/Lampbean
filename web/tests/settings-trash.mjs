import assert from 'node:assert/strict';

const button = (scope, name) => scope.getByRole('button', { name, exact: true });

// Use the signed-in test server and private TXT imports to exercise the real API.
export async function settingsTrash(page, origin) {
  const api = origin + '/api/v1';
  const trash = async () => (await page.request.get(api + '/trash')).json();
  assert.deepEqual(await trash(), [], 'start this scenario with an empty test trash');
  const [single, first, second, later] = await Promise.all(
    ['Single', 'First', 'Second', 'Later'].map(async title => {
      const response = await page.request.post(api + '/docs?name=Trash-' + title + '.txt', {
        data: 'Personal trash regression reading sample ' + title,
        headers: { 'content-type': 'text/plain' },
      });
      assert.ok(response.ok());
      return response.json();
    })
  );
  const move = async docs => assert.equal((await page.request.delete(api + '/docs', {
    data: { doc_ids: docs.map(book => book.id) },
  })).status(), 204);
  const returnTo = page.url();
  const quote = book => 'Offline quotation from ' + book.title;
  for (const book of [single, later]) {
    const locator = {v:1, kind:'reflow', doc_hash:book.hash, section:0, para:0, offset:0};
    assert.ok((await page.request.post(api + '/docs/' + book.id + '/annotations', {
      data:{id:'trash-test-' + book.id, type:'highlight', quote:quote(book), locator_start:locator},
    })).ok());
  }
  const category = await (await page.request.post(api + '/collections', {data:{name:'Offline trash'}})).json();
  const members = '/api/v1/collections/' + category.id + '/docs';
  assert.ok((await page.request.post(origin + members, {data:{doc_ids:[single.id,later.id]}})).ok());
  await page.goto(origin + '/notes?lang=en');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await button(page, 'List').click();
  await page.getByText(quote(single), {exact:true}).waitFor();
  await page.getByText(quote(later), {exact:true}).waitFor();
  const resources = ['/api/v1/annotations', '/api/v1/docs?sort=title', members];
  const old = await page.evaluate(async resources => {
    const {shelfSession} = await import('/assets/offline.js');
    const scope = await shelfSession();
    return {scope, bodies:await Promise.all(resources.map(async url => (await fetch(url)).text()))};
  }, resources);
  await page.waitForFunction(async ({scope, resources, id}) => {
    const {cached} = await import('/assets/offline.js');
    for (const url of resources) {
      const blob = await cached(scope.owner + '/http/' + url);
      if (!blob || !(await blob.text()).includes(id)) return false;
    }
    return true;
  }, {scope:old.scope, resources, id:single.id});
  await move([single, first, second]);
  await page.goto(origin + '/settings?lang=en#library');
  const owner = (await (await page.request.get(api + '/me')).json()).id;
  await page.evaluate(async ([owner, single, other]) => {
    const { remember, enqueue } = await import('/assets/offline.js');
    for (const book of [single, other]) {
      await remember(owner + '/' + book + '/file', new Blob(['offline copy']));
      await enqueue({op_id:'queued-' + book, owner, doc_id:book, entity:'annotation', id:'my-note',
        op:'upsert', data:{note:'Offline draft'}, created:Date.now()});
    }
  }, [owner, single.id, second.id]);
  const row = book => page.getByRole('listitem').filter({ has: page.getByText(book.title, { exact: true }) });
  const remove = book => button(row(book), 'Delete permanently · ' + book.title);
  const dialog = page.getByRole('dialog');
  const empty = button(page, 'Empty trash');
  await remove(single).click();
  await dialog.getByText('Permanently delete “' + single.title + '”, including its notes and reading progress?').waitFor();
  await button(dialog, 'Cancel').evaluate(el => {
    if (el !== document.activeElement) throw new Error('Cancel must have initial focus');
  });
  await page.keyboard.press('Enter');
  await dialog.waitFor({state:'hidden'});
  assert.equal((await trash()).length, 3);

  await empty.click();
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine && document.querySelector('[role=dialog] button:last-child:disabled'));
  assert.equal(await button(dialog, 'Empty trash').isDisabled(), true);
  await button(dialog, 'Cancel').click();
  assert.equal(await remove(single).isDisabled(), true);
  assert.equal(await button(row(single), 'Restore').isDisabled(), true);
  assert.equal(await empty.isDisabled(), true);
  await page.context().setOffline(false);

  await remove(single).click();
  await button(dialog, 'Delete permanently').click();
  await row(single).waitFor({state:'hidden'});
  await page.waitForFunction(async ([owner, removed, other]) => {
    const { cached, changes } = await import('/assets/offline.js');
    const queue = await changes(owner);
    return await cached(owner + '/' + removed + '/file') === undefined &&
      (await cached(owner + '/' + other + '/file'))?.size > 0 &&
      !queue.some(op => op.doc_id === removed) && queue.some(op => op.doc_id === other);
  }, [owner, single.id, second.id]);
  assert.equal((await page.request.post(api + '/trash/' + single.id + '/restore')).status(), 404);
  // Replay writes that started before the purge, then open the actual app offline.
  const lateReader = await page.evaluate(async ({old, resources, removed}) => {
    const {cached, saveShelf, shelfSession, readerEntry} = await import('/assets/offline.js');
    for (const [i, url] of resources.entries()) {
      await saveShelf(old.scope, url, new Blob([old.bodies[i]], {type:'application/json'}));
    }
    const key = old.scope.owner + '/' + removed + '/file';
    let attempted = false;
    const result = await readerEntry(old.scope, 'readwrite', store => {
      attempted = true;
      return store.put('stale', key);
    }, removed).then(() => 'saved', error => error.name);
    return {
      result, attempted, file:await cached(key), marker:await cached(old.scope.owner + '/@purged/' + removed),
      before:old.scope, after:await shelfSession(), readerParameters:readerEntry.length,
    };
  }, {old, resources, removed:single.id});
  assert.equal(lateReader.result, 'AbortError', JSON.stringify(lateReader));
  assert.equal(lateReader.attempted, false, 'a purged book must never enter its write callback');
  assert.equal(lateReader.file, undefined);
  await page.context().setOffline(true);
  try {
    await page.goto(origin + '/notes?lang=en');
    await button(page, 'List').click();
    await page.getByText(quote(later), {exact:true}).waitFor();
    assert.equal(await page.getByText(quote(single), {exact:true}).count(), 0);
    const lists = await page.evaluate(async resources => Promise.all(resources.map(async url => {
      const response = await fetch(url);
      return [response.headers.get('X-Lampbean-Offline'), (await response.json()).map(row => row.doc_id || row.id)];
    })), resources);
    for (const [offline, ids] of lists) {
      assert.equal(offline, '1');
      assert.ok(ids.includes(later.id) && !ids.includes(single.id));
    }
  } finally { await page.context().setOffline(false); }
  await page.goto(origin + '/settings?lang=en#library');
  await empty.click();
  await dialog.getByText('Permanently delete 2 books, including notes and reading progress?').waitFor();
  // Another tab restores a book while this confirmation is open.
  assert.ok((await page.request.post(api + '/trash/' + first.id + '/restore')).ok());
  await button(dialog, 'Empty trash').click();
  await dialog.getByRole('alert').filter({hasText:'The trash has changed'}).waitFor();
  await button(dialog, 'Cancel').click();
  await row(first).waitFor({state:'hidden'});
  assert.deepEqual((await trash()).map(book => book.id), [second.id]);
  await move([first]);
  await page.reload();
  await row(first).waitFor();
  await empty.click();
  await dialog.getByText('Permanently delete 2 books, including notes and reading progress?').waitFor();
  await move([later]);
  await button(dialog, 'Empty trash').click();
  await row(later).waitFor();
  assert.deepEqual((await trash()).map(book => book.id), [later.id]);
  await button(row(later), 'Restore').click();
  await page.getByText('Trash is empty.', {exact:true}).waitFor();
  assert.ok((await page.request.get(api + '/docs/' + later.id)).ok());
  // Leave the shelf fixture and the caller's location as they were.
  await move([later]);
  assert.equal((await page.request.delete(api + '/trash', {data:{doc_ids:[later.id]}})).status(), 204);
  assert.ok((await page.request.delete(api + '/collections/' + category.id)).ok());
  await page.goto(returnTo);
}
