import assert from 'node:assert/strict';
import { join } from 'node:path';

export async function navigationThemes(page) {
  const nav = page.getByRole('navigation', { name: 'Library navigation' });
  const choose = async (name, option) => {
    await page.getByRole('combobox', {name, exact:true}).click();
    await page.getByRole('option', {name:option, exact:true}).click();
  };
  async function inspect(theme) {
    const icons = await nav.locator('a > svg.kubai-icon[aria-hidden="true"]').evaluateAll(nodes =>
      nodes.map(icon => getComputedStyle(icon).color));
    assert.equal(icons.length, 6);
    assert.equal(await nav.locator('a[aria-current="page"]').innerText(), 'Settings');
    if (process.env.NAV_SHOTS) await nav.screenshot({path:join(process.env.NAV_SHOTS, theme + '.png')});
    return icons;
  }

  async function checkMotion(expected) {
    // Enter via the text, not the SVG: the whole link should trigger the gear.
    const link = nav.getByRole('link', {name:'Settings'});
    await page.mouse.move(0,0);
    // Let matchMedia and React finish replacing the icon after a mode change.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const icon = link.locator('[data-n="gear"]');
    const before = await icon.getAttribute('transform');
    await link.locator('span').hover();
    const changed = await icon.evaluate(async (node, initial) => {
      for (let frame=0; frame<8; frame++) {
        await new Promise(requestAnimationFrame);
        if (node.getAttribute('transform') !== initial) return true;
      }
      return false;
    }, before);
    assert.equal(changed, expected);
    await page.mouse.move(0,0);
  }

  await page.getByRole('combobox', {name:'Appearance', exact:true}).waitFor();
  await page.emulateMedia({colorScheme:'light'});
  const light = await inspect('light');
  await checkMotion(true);
  await page.emulateMedia({reducedMotion:'reduce'});
  await checkMotion(false);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await choose('Appearance', 'Dark');
  const dark = await inspect('dark');
  assert.ok(dark.every((icon, index) => icon !== light[index]));
  await choose('E-ink mode', 'On');
  const eink = await inspect('eink');
  await checkMotion(false);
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
