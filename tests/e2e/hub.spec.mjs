import { appItem, appTrigger, chooseAppPreference } from './application-menu.mjs';
import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test.use({ navigationTimeout: 60_000 });
test.setTimeout(90_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.hubFixtureEvents = true; });
});

const longName = 'A very long Runner name that must remain intact when truncated in the sidebar';

async function expectApplicationToolbar(page, visibleTriggers = ['runner', 'project', 'work', 'tools', 'view', 'settings', 'help'], englishLabels = true) {
  const toolbar = page.locator('.toolbar');
  await expect(toolbar.locator('.brand, .toolbar-location')).toHaveCount(0);
  await expect(toolbar).toHaveCSS('height', '48px');
  const menu = toolbar.locator(':scope > .application-menu:first-child');
  await expect(menu).toBeVisible();
  const triggers = menu.locator('[data-menu-trigger]:visible');
  await expect(triggers).toHaveCount(visibleTriggers.length);
  expect(await triggers.evaluateAll(buttons => buttons.map(button => button.dataset.menuTrigger))).toEqual(visibleTriggers);
  if (englishLabels) {
    await expect(triggers).toHaveText(['Runner', 'Project', 'Work', 'Tools', 'View', 'Settings', 'Help']);
  }
  const boxes = await triggers.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().toJSON()));
  for (const [index, box] of boxes.entries()) {
    expect(box.height).toBe(34);
    expect(box.top).toBe(boxes[0].top);
    if (index > 0) expect(box.left - boxes[index - 1].right).toBe(2);
  }
  await expect(toolbar.locator(':scope > button')).toHaveCount(0);
  expect(await menu.evaluate(node => node.getBoundingClientRect().left - node.parentElement.getBoundingClientRect().left))
    .toBeLessThanOrEqual(14);
}

test('mandatory installation setup retains its branding at narrow widths', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  const branding = page.getByRole('dialog').locator('.installation-brand');
  await expect(branding.getByText('AgentRunnerHub', { exact: true })).toBeVisible();
  await expect(branding.locator('.brand-mark')).toBeVisible();
  await expect(branding.locator('.brand-mark')).toHaveText('A');
});

test('Korean installation retains branding without the Sidebar workspace heading', async ({ page }) => {
  await page.setViewportSize({ width: 460, height: 560 });
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'ko', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true,
    }));
  });
  await page.goto('/');
  await expect(page.locator('.sidebar .sidebar-label').getByText('작업 공간', { exact: true })).toHaveCount(0);
  const brand = page.getByRole('dialog').locator('.installation-brand');
  await expect(brand.getByText('AgentRunnerHub', { exact: true })).toBeVisible();
  await expect(brand.locator('.brand-mark')).toHaveText('A');
  await expect(brand.locator('.brand-mark')).toBeVisible();
});

test('reserved navigation reaches beyond nine tabs and stops at visible endpoints', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
  const rows = page.locator('.runner-row .nav-row');
  await expect(rows).toHaveCount(23);
  for (let position = 1; position <= 9; position++) {
    await page.keyboard.press('Control+' + position);
    await expect(rows.nth(position - 1)).toHaveAttribute('aria-current', 'page');
  }
  await page.keyboard.press('Control+Shift+PageDown'); await expect(rows.nth(9)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+Shift+End'); await expect(rows.nth(22)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+Shift+PageDown'); await expect(rows.nth(22)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+0'); await page.keyboard.press('Control+Shift+PageUp');
  await expect(page.getByRole('button', { name: 'Single Entry', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(rows).toHaveCount(23);
});

test('Runner order, truncation, selection and inline rename preserve navigation identity', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.goto('/tests/fixtures/hub.html');
  const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
  const rows = page.locator('.runner-row');
  expect(await rows.evaluateAll(items => items.slice(0, 3).map(item => item.dataset.runnerId))).toEqual(['first', 'second', 'third']);
  await expect(nav.locator('.nav-row').first()).toHaveAccessibleName('Single Entry');
  await expect(nav.locator(':scope > :first-child')).toHaveClass(/single-entry/);
  await expect(nav.locator('.runner-management')).toHaveCount(0);
  await expect(nav.locator('.runner-domain[data-domain="runner"] > .sidebar-label')).toHaveText('Runner');
  await expect(nav).not.toContainText(/\b23\b/);
  const longRow = page.locator('[data-runner-id="second"]');
  const statusMarker = longRow.locator('.status-dot');
  await expect(longRow.locator('.runner-name')).toHaveText(longName);
  await expect(longRow.locator('.nav-row')).toHaveAttribute('title', longName);
  await expect(statusMarker).toHaveAttribute('aria-label', /\S+/);
  await statusMarker.hover();
  expect(await statusMarker.evaluate(node => node.closest('[title]')?.title)).toBe(longName);
  expect(await longRow.locator('.runner-name').evaluate(node => ({
    truncated: node.scrollWidth > node.clientWidth,
    overflow: getComputedStyle(node).textOverflow,
    whiteSpace: getComputedStyle(node).whiteSpace,
    rowHeight: node.closest('li').getBoundingClientRect().height,
  }))).toEqual({ truncated: true, overflow: 'ellipsis', whiteSpace: 'nowrap', rowHeight: 36 });
  await longRow.locator('.nav-row').click();
  await expect(page.locator('.workspace-header')).toHaveCount(0);
  await expect(longRow.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  await expect(longRow.locator('button')).toHaveCount(1);
  await expect(longRow.locator('.nav-row')).toHaveCSS('padding-right', '10px');
  await expect(page.locator('.workspace .context-settings')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send instruction' })).toHaveCount(0);
  await page.keyboard.press('F2');
  const input = page.getByRole('textbox', { name: 'Runner name', exact: true });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(longName);
  await input.fill('Renamed locally');
  await input.press('Enter');
  await expect(longRow.locator('.nav-row')).toBeFocused();
  await expect(longRow.locator('.runner-name')).toHaveText('Renamed locally');
  await statusMarker.hover();
  expect(await statusMarker.evaluate(node => node.closest('[title]')?.title)).toBe('Renamed locally');
  await expect(longRow.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  expect(await rows.evaluateAll(items => items.slice(0, 3).map(item => item.dataset.runnerId))).toEqual(['first', 'second', 'third']);
  await longRow.locator('.nav-row').dblclick();
  await input.fill('Discard this');
  await input.press('Escape');
  await expect(longRow.locator('.runner-name')).toHaveText('Renamed locally');
  await expect(longRow.locator('.nav-row')).toBeFocused();
  await page.keyboard.press('F2');
  await input.fill('  ');
  await input.press('Enter');
  await expect(longRow.locator('.runner-name')).toHaveText('Renamed locally');
  await page.keyboard.press('F2');
  await input.fill('Saved on blur');
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(longRow.locator('.runner-name')).toHaveText('Saved on blur');
  await expect(page.locator('.workspace-header')).toHaveCount(0);
  await longRow.locator('.nav-row').click();
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await expect(longRow.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  await testInfo.attach('selected-black', { body: await page.screenshot(), contentType: 'image/png' });
});

test('keyboard navigation and scrolling keep Single Entry accessible', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 760, height: 560 });
  await page.goto('/tests/fixtures/hub.html');
  const entry = page.getByRole('button', { name: 'Single Entry', exact: true });
  const first = page.locator('[data-runner-id="first"] .nav-row');
  await entry.focus();
  await page.keyboard.press('ArrowDown');
  await expect(first).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(first).toHaveAttribute('aria-current', 'page');
  const entryTop = (await entry.boundingBox()).y;
  await page.keyboard.press('End');
  await expect(page.getByRole('button', { name: 'Failed Runner' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.add-runner')).toBeFocused();
  await expect(entry).toBeInViewport();
  expect((await entry.boundingBox()).y).toBe(entryTop);
  await page.keyboard.press('Control+0');
  await expect(page.locator('.composer textarea')).toBeFocused();
  await expect(entry).toHaveAttribute('aria-current', 'page');
  await testInfo.attach('resized-navigation', { body: await page.screenshot(), contentType: 'image/png' });
});

async function expectUpperSidebarLayout(page) {
  const nav = page.locator('.sidebar > nav');
  const entry = nav.getByRole('button', { name: 'Single Entry', exact: true });
  const domains = nav.locator('.runner-domains');
  for (const domain of await domains.locator('.runner-domain').all()) {
    await expect(domain).toHaveCSS('padding-top', '12px');
  }
  const sidebarBox = await page.locator('.sidebar').boundingBox();
  const toolbarBox = await page.locator('.toolbar').boundingBox();
  const entryBox = await entry.boundingBox();
  const navBox = await nav.boundingBox();
  expect(entryBox.y - sidebarBox.y).toBeCloseTo(8);
  expect(entryBox.y).toBeGreaterThanOrEqual(toolbarBox.y + toolbarBox.height);
  expect(entryBox.height).toBe(36);
  expect(navBox.y + navBox.height).toBeCloseTo(sidebarBox.y + sidebarBox.height);
  const listHeight = await domains.evaluate(node => node.clientHeight);
  const firstLabel = domains.locator('.runner-domain > .sidebar-label').first();
  const labelTop = (await firstLabel.boundingBox()).y;
  const previousSpacing = await page.addStyleTag({
    content: '.sidebar nav { margin-block-start: 0; } .runner-domain { padding-top: 24px; }',
  });
  const previousHeight = await domains.evaluate(node => node.clientHeight);
  const previousLabelTop = (await firstLabel.boundingBox()).y;
  await previousSpacing.evaluate(node => node.remove());
  expect(listHeight - previousHeight).toBe(12);
  expect(previousLabelTop - labelTop).toBeCloseTo(24);
}

for (const theme of ['Light', 'Black']) {
  test(`${theme} covers every surface and remains usable when resized`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.goto('/tests/fixtures/hub.html');
    await page.locator('[data-runner-id="third"] .nav-row').click();
    await chooseAppPreference(page, 'view', 'theme', theme.toLowerCase());
    const surfaces = ['.toolbar', '.sidebar', '.workspace', '.composer', '.application-menu-panel', '.runner-row.active'];
    const colors = await page.evaluate(selectors => selectors.map(selector =>
      getComputedStyle(document.querySelector(selector)).backgroundColor), surfaces);
    const expected = theme === 'Light'
      ? ['rgb(245, 245, 244)', 'rgb(241, 242, 243)', 'rgba(0, 0, 0, 0)', 'rgb(250, 250, 250)', 'rgb(255, 255, 255)', 'rgb(220, 233, 251)']
      : ['rgb(25, 26, 29)', 'rgb(23, 24, 27)', 'rgba(0, 0, 0, 0)', 'rgb(21, 22, 25)', 'rgb(17, 18, 20)', 'rgb(38, 60, 89)'];
    expect(colors).toEqual(expected);
    await expect(page.locator('.hub')).toHaveCSS('background-color', theme === 'Light' ? 'rgb(255, 255, 255)' : 'rgb(17, 18, 20)');
    const active = page.locator('.runner-row.active .nav-row');
    await expect(appItem(page, 'theme').locator('.menu-value')).toHaveText(theme);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Tab');
    await active.focus();
    await expect(active).toHaveCSS('outline-style', 'solid');
    await expect(active).toHaveCSS('outline-width', '2px');
    await expectApplicationToolbar(page);
    await appTrigger(page, 'runner').press('ArrowDown');
    await page.keyboard.press('End');
    const restart = page.getByRole('menuitem', { name: 'Restart all Runners', exact: true });
    await expect(restart).toBeFocused();
    await expect(restart).toHaveCSS('outline-width', '2px');
    await page.keyboard.press('Escape');
    await expectUpperSidebarLayout(page);
    await testInfo.attach(`${theme}-1000x700`, { body: await page.screenshot(), contentType: 'image/png' });
    for (const size of [{ width: 760, height: 560 }, { width: 626, height: 450 }, { width: 1400, height: 900 }]) {
      await page.setViewportSize(size);
      await expectApplicationToolbar(page);
      await expectUpperSidebarLayout(page);
      await expect(page.getByRole('button', { name: 'Send instruction' })).toHaveCount(0);
      await expect(page.getByRole('textbox', { name: 'Runner instructions' })).toBeInViewport();
      await expect(page.locator('.composer-note')).toBeInViewport();
      expect((await page.locator('.output').boundingBox()).height).toBeGreaterThan(90);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await testInfo.attach(`${theme}-${size.width}x${size.height}`, { body: await page.screenshot(), contentType: 'image/png' });
    }
    await page.setViewportSize({ width: 626, height: 340 });
    await expectUpperSidebarLayout(page);
    await testInfo.attach(`${theme}-626x340`, { body: await page.screenshot(), contentType: 'image/png' });
    await page.setViewportSize({ width: 541, height: 560 });
    await expectApplicationToolbar(page);
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    for (const width of [540, 460]) {
      await page.setViewportSize({ width, height: 560 });
      await expectApplicationToolbar(page, ['compact'], false);
    }
  });
}
