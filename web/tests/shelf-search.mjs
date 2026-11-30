import assert from 'node:assert/strict';
import { seedBooks } from './book-fixtures.mjs';

const button = (scope, name) => scope.getByRole('button', {name, exact:true});

async function choose(page, field, value) {
  await page.getByRole('combobox', {name:field, exact:true}).click();
  await page.getByRole('option', {name:value, exact:true}).click();
}

export async function offlineShelfSearch(page) {
  const search = page.getByRole('searchbox', {name:'Search bookshelf'});
  await search.fill('On Keeping');
  await page.getByRole('link', {name:'Read · On Keeping Field Notes',exact:true}).waitFor();
  assert.equal(await page.locator('.lb-book-action').count(), 1);
  await button(page, 'Filters').click();
  assert.ok(await page.getByRole('combobox', {name:'Search in',exact:true}).isDisabled());
  await page.getByText('Offline search covers cached titles and authors.').waitFor();
  await search.fill('');
  await button(page, 'Filters').click();
}

// A real account, SQLite FTS and actual file imports also exercise the window crossing row boundaries.
export async function shelfSearchAndScale(page, origin, count = 144) {
  const api = origin + '/api/v1', request = page.request;
  async function write(path, method, data) {
    const result = await request.fetch(api + path, {method, data});
    assert.ok(result.ok(), path + ' returned ' + result.status());
    return result.status() !== 204 ? result.json() : null;
  }
  const [field, tides, moon] = await seedBooks(request, api);
  for (let start = 0; start < count; start += 6) {
    await Promise.all(Array.from({length:Math.min(6, count - start)}, async (_, slot) => {
      const serial = String(start + slot + 1).padStart(4, '0');
      const result = await request.post(api + '/docs?name=' + encodeURIComponent('Weather log ' + serial + '.txt'), {
        headers:{'Content-Type':'application/octet-stream'}, data:Buffer.from('Isobar observations near station ' + serial + '.\n'),
      });
      assert.ok(result.ok(), 'Import ' + serial + ' returned ' + result.status());
    }));
  }
  const folder = await write('/folders', 'POST', {name:'Field studies'});
  const category = await write('/collections', 'POST', {name:'Journals'});
  await write('/folders/books', 'PUT', {doc_ids:[field.id], folder_id:folder.id});
  await write('/collections/' + category.id + '/docs', 'POST', {doc_ids:[field.id]});
  const locator = {v:1,kind:'reflow',section:0};
  await write('/docs/' + moon.id + '/annotations', 'POST', {type:'note', locator_start:locator, note:'Lunar observations'});
  const progress = await write('/docs/' + field.id + '/progress', 'PUT', {device_id:'another-device', locator, percent:0});
  const me = await (await request.get(api + '/me')).json();
  await page.evaluate(({user, id, time}) => {
    localStorage.setItem('lampbean.recent.' + location.origin + '.' + user, JSON.stringify({[id]:time}));
  }, {user:me.id, id:tides.id, time:progress.updated_at - 1000});
  await page.reload();
  const books = page.locator('.lb-book-action');
  await books.first().waitFor();
  assert.equal(await books.nth(0).getAttribute('aria-label'), 'Read · ' + field.title);
  assert.equal(await books.nth(1).getAttribute('aria-label'), 'Read · ' + tides.title);
  assert.ok(await books.count() < 80);
  assert.equal(await books.first().locator('img').getAttribute('decoding'), 'async');
  assert.ok(await books.first().locator('img').evaluate(img => img.width > 0 && img.height > 0));
  await button(page, 'Shelf style').click();
  await page.getByRole('menuitemradio', {name:'Walnut'}).click();
  await page.locator('.lb-bookcase[data-finish=walnut]').waitFor();
  await button(page, 'List').click();
  assert.equal(await button(page,'List').getAttribute('aria-pressed'), 'true');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const last = page.locator('.lb-book-list > li[aria-posinset="' + (count + 3) + '"]');
  await last.waitFor();
  assert.ok(await books.count() < 50);
  await page.evaluate(() => window.scrollTo(0, 0));
  await button(page, 'Grid').click();
  await page.locator('.lb-bookcase[data-finish=walnut] .lb-grid-rows').waitFor();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForFunction(total => {
    const cols = Number(document.querySelector('.lb-bookcase').style.getPropertyValue('--shelf-columns'));
    return !!document.querySelector('.lb-grid-rows [data-index="' + (Math.ceil(total / cols) - 1) + '"]');
  }, count + 3);
  assert.ok(await books.count() < 80);
  await page.evaluate(() => window.scrollTo(0, 0));

  await button(page, 'Field studies').click();
  await button(page, 'Journals, 1 book').click();
  await page.getByRole('button', {name:/^Filters/}).click();
  await choose(page, 'Reading state', 'Unread');
  const search = page.getByRole('searchbox', {name:'Search bookshelf'});
  await search.fill('lunar');
  await page.getByText('1 matching book is outside this scope.', {exact:true}).waitFor();
  await choose(page, 'Search in', 'Titles and full text');
  const scope = page.locator('.lb-search-scope');
  await scope.getByText('1 matching book is outside this scope.').waitFor();
  assert.match(await scope.innerText(), /Folder “Field studies” · Category “Journals” · Unread/);
  await button(scope,'Search entire shelf').click();
  assert.equal(await search.inputValue(), 'lunar');
  await page.getByRole('region', {name:/Titles and authors/}).getByRole('link', {name:/A Lunar Almanac/}).waitFor();
  for (const name of ['Book text','Notes and highlights']) {
    const results = page.getByRole('region', {name,exact:true});
    await results.getByRole('heading', {name:'A Lunar Almanac'}).waitFor();
    assert.match(await results.getByRole('link').first().getAttribute('href'), /page=\d+/);
  }
  await search.fill('isobar');
  const passages = page.getByRole('region', {name:'Book text',exact:true});
  await button(page, 'Find more matches').waitFor();
  assert.equal(await passages.getByRole('link').count(), 100);
  for (let start = 100; start < count; start += 100) {
    await button(page, 'Find more matches').click();
    await page.waitForFunction(total => document.querySelectorAll('#lb-text-results ~ .lb-hit-group li').length === total, Math.min(start + 100, count));
  }
}
