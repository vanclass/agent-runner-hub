import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { exportTransport } from './work-notification-fixture.mjs';
import { appItem, openAppEntry } from './application-menu.mjs';
import { display } from './runner-navigation-fixture.mjs';

useRunnerTestSettings();

const defaults = ['Control+Tab', 'Control+Shift+Tab', 'Control+d', 'Control+Shift+m', 'Control+b', 'Control+Shift+b'];
const custom = ['Alt+k', 'Alt+j', 'Alt+d', 'Alt+m', 'Alt+b', 'Alt+Shift+b'];

async function setup(page) {
  await exportTransport(page, transport);
  await configure(page);
}

async function saveKeys(page, keys) {
  await openAppEntry(page, 'settings', 'shortcuts');
  for (const [index, key] of keys.entries()) {
    await page.locator('.shortcut-row button').nth(index + 3).click();
    await page.keyboard.press(key);
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.shortcut-settings')).toHaveCount(0);
}

async function hold(page, chord) {
  await page.keyboard.down(chord.split('+')[0]);
  const parts = chord.split('+');
  if (parts.length === 3) await page.keyboard.down('Shift');
  await page.keyboard.down(parts.at(-1));
  await page.keyboard.down(parts.at(-1));
  for (const key of parts.reverse()) await page.keyboard.up(key);
}

for (const keys of [defaults, custom]) {
  test('Hub commands execute once with ' + keys[2], async ({ page }, info) => {
    await setup(page);
    const [next, previous, duplicate, menu, settings, open] = keys;
    const input = page.locator('.composer textarea');
    const url = page.locator('.work-url-dialog input');
    const rows = page.locator('.runner-row .nav-row');
    const selected = index => expect(rows.nth(index)).toHaveAttribute('aria-current', 'page');
    const calls = () => page.evaluate(() => window.exportFixture.actions.filter(([op]) => op === 'work_completion_url'));
    const launch = url => ['work_completion_url', { url, action: 'open_new_tab' }];
    const entry = 'https://example.org/entry', first = 'https://example.org/first';
    if (keys === custom) await saveKeys(page, keys);
    await input.fill('entry draft');
    for (const key of keys) await input.press(key);
    await expect(rows).toHaveCount(0);
    await expect(page.locator('dialog[open], [role=menu]')).toHaveCount(0);
    await expect(input).toHaveValue('entry draft');
    await openAppEntry(page, 'settings', 'desktop-notification-settings');
    await appItem(page, 'work-completion-url').click();
    await page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });
    await input.press(open);
    await expect(url).toBeFocused();
    await url.fill(entry);
    await url.press('Enter');
    await input.press('Tab');
    await expect(page.locator('.instruction-paste')).toBeFocused();
    await page.keyboard.press(settings);
    await expect(url).toHaveValue(entry);
    await expect(url).toBeFocused();
    await url.fill('https://example.org/discard');
    await url.press('Escape');
    await input.focus();
    await hold(page, open);
    await expect.poll(calls).toEqual([launch(entry)]);
    await create(page);
    await input.fill('source');
    await input.press(next);
    await selected(0);
    await input.press(settings);
    await expect(url).toHaveValue('');
    await url.fill(first);
    await url.press('Enter');
    await input.press(open);
    await expect.poll(calls).toEqual([launch(entry), launch(first)]);
    const bookmark = page.locator('.work-url-bookmark');
    const prefix = keys === defaults ? 'Ctrl' : 'Alt';
    await expect(bookmark).toHaveAttribute('title',
      first + '\nNone\nBookmark settings (' + prefix + '+B)\nOpen saved URL (' + prefix + '+Shift+B)');
    if (keys === custom) {
      for (const key of defaults) await input.press(key);
      await expect(page.locator('dialog[open], [role=menu]')).toHaveCount(0);
      expect(await calls()).toHaveLength(2);
    }
    await input.focus();
    await hold(page, duplicate);
    await expect(rows).toHaveCount(2);
    await selected(1);
    await expect(input).toHaveValue('');
    await input.press(settings);
    await expect(url).toHaveValue(first);
    await url.fill('https://example.org/copy');
    await url.press('Enter');
    await input.press(previous);
    await selected(0);
    await expect(input).toHaveValue('source');
    await expect(bookmark).toHaveAttribute('title', /^https:\/\/example.org\/first/);
    await input.press(menu);
    const panel = page.locator('.hub-context-menu');
    const enabled = panel.locator('button:enabled');
    await expect(enabled.first()).toBeFocused();
    await expect(enabled.first()).toHaveCSS('background-color', await enabled.first().evaluate(el => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--hover)';
      el.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }));
    const bounds = await panel.boundingBox(), anchor = await rows.first().boundingBox();
    expect(Math.abs(bounds.x - anchor.x)).toBeLessThan(2);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(page.viewportSize().height);
    await expect(panel.locator('[data-context-item="duplicate"] kbd')).toHaveAttribute('data-shortcut', prefix + '+D');
    await expect(panel.locator('[data-context-item="rename"] kbd')).toHaveAttribute('data-shortcut', 'F2');
    await info.attach('selected menu', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(input).toBeFocused();
    for (const key of defaults.slice(0, 2)) {
      await input.press(menu);
      await page.keyboard.press(key);
      await expect(panel).toHaveCount(0);
      await selected(0);
    }
    await input.press('Control+0');
    await expect(input).toHaveValue('entry draft');
    await input.press(previous);
    await selected(1);
    await input.press(next);
    await selected(0);
    await input.press(previous);
    await selected(1);
    await page.evaluate(() => { window.exportFixture.browserFailure = { code: 'fixture' }; });
    await input.press(open);
    await expect(page.getByText('Could not open the URL in Chrome.')).toBeVisible();
    expect(await calls()).toEqual([launch(entry), launch(first), launch('https://example.org/copy')]);
  });
}

test('Hub commands execute the first enabled menu item on one Enter', async ({ page }) => {
  await page.addInitScript(() => { window.hubFixtureEvents = true; });
  await page.setViewportSize({ width: 840, height: 480 });
  await page.goto('/tests/fixtures/hub.html');
  const tabs = page.locator('.runner-row .nav-row');
  await tabs.nth(1).click();
  await page.keyboard.press('Control+Shift+m');
  const first = page.locator('.hub-context-menu button:enabled').first();
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute('data-context-item', 'rename');
  await expect(first).toHaveCSS('background-color', 'rgb(229, 232, 236)');
  await page.screenshot({ path: test.info().outputPath('first-action.png') });
  await page.keyboard.press('Enter');
  await expect(page.locator('.runner-row.active .rename-row input')).toBeFocused();
  await expect(page.locator('.runner-row')).toHaveCount(23);
  await expect(page.locator('[role=menu], dialog[open]')).toHaveCount(0);
});

test('held duplicate stays out of hints and old cycling keys retire immediately', async ({ page }) => {
  await setup(page);
  await create(page);
  await create(page);
  await openAppEntry(page, 'settings', 'shortcuts');
  const buttons = page.locator('.shortcut-row button');
  await buttons.nth(3).click();
  await page.keyboard.press('Alt+k');
  await buttons.nth(4).click();
  await page.keyboard.press('Alt+j');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const input = page.locator('.composer textarea');
  for (const old of defaults.slice(0, 2)) {
    await input.press(old);
    await expect(page.locator('.runner-row .nav-row').nth(1)).toHaveAttribute('aria-current', 'page');
  }
  await page.evaluate(() => {
    const key = 'agent-runner-hub.preferences.v1';
    const prefs = JSON.parse(localStorage.getItem(key));
    prefs.shortcuts = { assign: 'Enter', entry: 'Ctrl+D', runner: 'Ctrl+Digit' };
    localStorage.setItem(key, JSON.stringify(prefs));
  });
  await page.reload();
  await page.locator('.runner-row .nav-row').first().click();
  await page.locator('.runner-row.active .nav-row').press(defaults[3]);
  await expect(page.locator('[data-context-item=duplicate]')).toBeEnabled();
  await expect(page.locator('[data-context-item=duplicate] kbd')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await openAppEntry(page, 'settings', 'shortcuts');
  await page.locator('[data-action=menu] button').click();
  await page.keyboard.press('Alt+m');
  await page.locator('.shortcut-settings [data-hub-primary]').click();
  await input.press(defaults[3]);
  await expect(page.locator('.hub-context-menu')).toHaveCount(0);
  await input.press('Alt+m');
  await expect(page.locator('.hub-context-menu button:enabled').first()).toBeFocused();
  await expect(page.locator('[data-context-item=duplicate] kbd')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await input.press('Control+d');
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.runner-row .nav-row')).toHaveCount(2);
});

test('Hub commands leave a chord begun during IME commit with the composer', async ({ page }) => {
  await setup(page);
  await create(page);
  await create(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'work-completion-url').click();
  await page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });
  const input = page.locator('.composer textarea');
  for (const single of [false, true]) {
    if (single) await page.keyboard.press('Control+0');
    await input.fill('가');
    for (const chord of defaults) {
      if (single && (chord === defaults[2] || chord === defaults[3])) continue;
      await input.dispatchEvent('compositionstart');
      await page.keyboard.down('Control');
      await input.dispatchEvent('compositionend', { data: '가' });
      await page.keyboard.press(chord.slice('Control+'.length));
      await page.keyboard.up('Control');
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('가');
      const selected = single ? page.locator('.single-entry') : page.locator('.runner-row .nav-row').last();
      await expect(selected).toHaveAttribute('aria-current', 'page');
      await expect(page.locator('.runner-row')).toHaveCount(2);
      await expect(page.locator('dialog[open], [role=menu]')).toHaveCount(0);
    }
    await input.press('Control+b');
    await expect(page.locator('.work-url-dialog input')).toBeFocused();
    await page.keyboard.press('Escape');
  }
});

test('Hub commands retain composition, search and flyout ownership', async ({ page }) => {
  await setup(page);
  await create(page);
  await create(page);
  await display(page, 'custom');
  const input = page.locator('.composer textarea');
  await input.fill('keep');
  await input.dispatchEvent('compositionstart');
  for (const key of defaults) await page.keyboard.press(key);
  await input.dispatchEvent('compositionend');
  await expect(input).toHaveValue('keep');
  await expect(page.locator('.runner-row')).toHaveCount(2);
  await expect(page.locator('.runner-row').last().locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  await input.press('Control+Shift+f');
  const search = page.locator('.runner-log-search input').first();
  await expect(search).toBeFocused();
  await search.press(defaults[3]);
  const move = page.locator('[data-context-item="move"]');
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(move).toBeFocused();
  for (const [open, close] of [['Enter', 'Escape'], ['ArrowRight', 'ArrowLeft']]) {
    await page.keyboard.press(open);
    await expect(page.locator('.hub-context-flyout button:enabled').first()).toBeFocused();
    await page.keyboard.press(close);
    await expect(move).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
});
