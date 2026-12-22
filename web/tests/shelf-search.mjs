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
  await write('/folders', 'POST', {name:'Coastal studies', parent_id:folder.id});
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
  await button(page, 'Book details · ' + field.title).click();
  const details = page.getByRole('dialog', {name:'Book details'});
  const chapterSearch = details.getByRole('searchbox', {name:'Search contents'});
  await chapterSearch.fill('xyz no such chapter');
  const noChapters = details.getByRole('status').filter({hasText:/^No matching chapters$/});
  await noChapters.waitFor();
  assert.ok(await chapterSearch.evaluate(input => input === document.activeElement));
  await chapterSearch.clear();
  await noChapters.waitFor({state:'hidden'});
  await details.getByRole('button', {name:'Close', exact:true}).click();
  const settings = () => page.getByRole('link',{name:'Settings',exact:true}).click();
  const bookshelf = () => page.getByRole('link',{name:'Bookshelf',exact:true}).click();
  const depth = page.getByRole('combobox',{name:'Shelves per group',exact:true});
  async function choosePreference(name, option) {
    await page.getByRole('combobox',{name,exact:true}).click();
    await page.getByRole('option',{name:option,exact:true}).click();
  }
  assert.equal(await depth.count(),0);
  await settings();
  await page.getByRole('heading',{name:'Bookshelf display',exact:true}).waitFor();
  await choosePreference('Shelf material','Light oak');
  await choosePreference('Wood backing','Dark wood');
  await bookshelf();
  const darkOak = page.locator('.lb-bookcase[data-finish=oak][data-backboard=dark]');
  assert.match(await darkOak.locator('.lb-shelf-plank').first().evaluate(el=>getComputedStyle(el).backgroundImage),/shelf-back-walnut/);
  await settings();
  await choosePreference('Shelf material','Walnut');
  await choosePreference('Wood backing','Light wood');
  await choosePreference('Shelves per group','2 shelves');
  await bookshelf();
  const woodenShelf=page.locator('.lb-bookcase[data-finish=walnut][data-backboard=light]');
  await woodenShelf.waitFor();
  assert.match(await woodenShelf.locator('.lb-shelf-plank').first().evaluate(el=>getComputedStyle(el).backgroundImage),/shelf-back-oak/);
  const next = button(page, 'Next shelf section'), previous = button(page, 'Previous shelf section');
  const tiers = page.locator('.lb-grid-rows > .lb-shelf-row');
  await next.waitFor();
  assert.equal(await tiers.count(), 2);
  assert.equal(await previous.getAttribute('aria-disabled'), 'true');
  await next.click();
  await page.getByText(/^Section 2 of /).waitFor();
  assert.notEqual(await books.first().getAttribute('aria-label'), 'Read · ' + field.title);
  await page.locator('.lb-shelf-labels button').last().focus();
  await page.keyboard.press('Tab');
  const returnToPager = button(page, 'Back to shelf sections');
  assert.ok(await returnToPager.evaluate(control => control === document.activeElement));
  await page.keyboard.press('Enter');
  assert.ok(await previous.evaluate(control => control === document.activeElement));
  await page.keyboard.press('Enter');
  assert.equal(await books.first().getAttribute('aria-label'), 'Read · ' + field.title);
  await page.reload();
  await next.waitFor();
  await woodenShelf.waitFor();
  assert.equal(await tiers.count(), 2);
  await settings();
  await choosePreference('Shelves per group','Continuous');
  await bookshelf();
  await next.waitFor({state:'hidden'});
  await button(page, 'Covers').click();
  assert.equal(await button(page, 'Covers').getAttribute('aria-pressed'), 'true');
  assert.equal(await depth.count(),0);
  assert.equal(await page.locator('.lb-bookcase[data-backboard]').count(),0);
  assert.equal(await page.locator('.lb-bookcase[data-layout=gallery] .lb-shelf-plank').first()
    .evaluate(shelf => getComputedStyle(shelf,'::after').display), 'none');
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
  const nearbyChild = button(page.getByRole('navigation', {name:'Folder path', exact:true}), 'Coastal studies');
  const childCard = button(page.getByRole('navigation', {name:'Subfolders', exact:true}), 'Coastal studies');
  await childCard.waitFor();
  const bookcase = await page.locator('.lb-bookcase').boundingBox();
  assert.ok((await nearbyChild.boundingBox()).y < bookcase.y);
  assert.ok((await childCard.boundingBox()).y > bookcase.y);
  await nearbyChild.press('Enter');
  await button(page, 'Go to parent folder · Field studies').click();
  await nearbyChild.waitFor();
  await button(page, 'Journals, 1 book').click();
  await page.getByRole('button', {name:/^Filters/}).click();
  await choose(page, 'Format', 'TXT · '+count);
  await books.first().waitFor({state:'hidden'});
  await choose(page, 'Format', 'All formats');
  await books.first().waitFor();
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
