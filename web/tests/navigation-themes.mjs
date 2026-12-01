import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function navigationThemes(page) {
  const nav = page.getByRole('navigation', { name: 'Library navigation' });
  const choose = async (name, option) => {
    await page.getByRole('combobox', {name, exact:true}).click();
    await page.getByRole('option', {name:option, exact:true}).click();
  };
  async function inspect(theme) {
    const icons = await nav.locator('img').evaluateAll(async nodes => Promise.all(nodes.map(async image => {
      await image.decode();
      return image.currentSrc;
    })));
    assert.equal(icons.length, 6);
    assert.equal(await nav.locator('a[aria-current="page"]').innerText(), 'Settings');
    if (process.env.NAV_SHOTS) await nav.screenshot({path:join(process.env.NAV_SHOTS, theme + '.png')});
    return icons;
  }

  await page.getByRole('combobox', {name:'Appearance', exact:true}).waitFor();
  await page.emulateMedia({colorScheme:'light'});
  const light = await inspect('light');
  await choose('Appearance', 'Dark');
  const dark = await inspect('dark');
  assert.ok(dark.every((icon, index) => icon !== light[index]));
  await choose('E-ink mode', 'On');
  const eink = await inspect('eink');
  assert.ok(eink.every((icon, index) => icon !== dark[index] && icon !== light[index]));
  await choose('E-ink mode', 'Off');
  assert.deepEqual(await inspect('restored-dark'), dark);
  await choose('Appearance', 'System');
  assert.deepEqual(await inspect('system-light'), light);
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark');
  assert.deepEqual(await inspect('system-dark'), dark);
  await page.emulateMedia({colorScheme:'light'});
  await page.waitForFunction(() => document.documentElement.dataset.mode === 'light');
}
