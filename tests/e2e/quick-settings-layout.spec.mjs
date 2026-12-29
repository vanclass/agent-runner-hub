import { drop } from './composer-drop.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { generatedFixture } from './generated-image-fixture.mjs';
import { chooseQuick, expectQuickChoice, quickField, quickMenu } from './quick-settings-actions.mjs';
import { chooseAppPreference } from './application-menu.mjs';
import { runner, restore, setup } from './quick-settings-fixture.mjs';

useRunnerTestSettings();

test('Quick Settings keep a crowded Runner composer reachable at narrow native-scale dimensions', async ({ page }) => {
  await transport(page, undefined, { auto: true, clipboard: true, ...generatedFixture() });
  await configure(page); await create(page);
  await drop(page, ['C:/fixture/file.txt']);
  await expect(page.locator('.generated-images summary')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Verified generated image', exact: true })).toBeVisible();
  for (const size of [{ width: 626, height: 450 }, { width: 608, height: 416 }]) {
    await page.setViewportSize(size);
    const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
    await composer.focus(); await composer.fill('local draft only');
    await expect(composer).toBeInViewport();
    await expect(page.locator('.hub-activity')).toBeInViewport();
    await expect(page.locator('.composer-reference-content')).toHaveCSS('overflow-y', 'auto');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
});

test('Quick Settings use the same seven menus on both surfaces for equivalent selections', async ({ page }) => {
  const extraAccount = { extraAccount: 'another', current: { automatic_art_director: true } };
  await restore(page, [null], { startupConfig: { 'pty-1': extraAccount, 'pty-2': extraAccount },
    singleEntry: { provider: 'codex', runMode: 'task-run',
    execution: { account: { agent_id: 'codex', profile_name: 'first' }, model: 'm0', modelProvider: 'codex',
      reasoning: 'medium', tier: 'default', target: 'workspace' } }, destinationCatalogs: ['accounts', 'models'] });
  const menus = async () => {
    await expectQuickChoice(page, 'Model', 'm2');
    const options = {};
    for (const field of ['Provider', 'Account', 'Model', 'Reasoning effort', 'Fast Mode', 'Run Mode', 'Project / Target']) {
      const trigger = quickField(page, field);
      await trigger.click();
      const menu = quickMenu(page);
      options[field] = (await menu.locator('.quick-option').evaluateAll(rows => rows.map(row => ({
        label: row.querySelector('.quick-option-label').textContent,
        selected: row.getAttribute('aria-current'),
        provider: row.querySelector('.provider-icon')?.dataset.provider,
      })))).filter(option => option.label !== '—' && !(field === 'Provider' && option.label === 'None'));
      if (field === 'Account') {
        await expect(menu.locator('.edit-account-avatar')).not.toHaveCount(0);
        await expect(menu.locator('.provider-icon')).toHaveCount(0);
      }
      if (field === 'Model') await expect(menu.locator('.provider-icon')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
    return options;
  };
  await runner(page, 0).click();
  const live = await menus();
  const issue = live['Run Mode'].findIndex(row => row.label === 'Issue Run');
  expect(issue).toBeGreaterThanOrEqual(0);
  expect(live['Run Mode'].splice(issue + 1, 1)).toEqual([{ label: 'Art Director', selected: null, provider: undefined }]);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  expect(await menus()).toEqual(live);

  await chooseQuick(page, 'Account', 'another');
  await expectQuickChoice(page, 'Model', 'm0');
  await chooseQuick(page, 'Account', '—');
  await quickField(page, 'Model').click();
  await expect(quickMenu(page).getByRole('button', { name: 'm0', exact: true })).toHaveCount(1);
  await page.keyboard.press('Escape');
  for (const [field, label] of [['Reasoning effort', 'high'], ['Fast Mode', 'Fast on']]) {
    await quickField(page, field).click();
    await expect(quickMenu(page).getByRole('button', { name: label, exact: true })).toHaveCount(1);
    await page.keyboard.press('Escape');
  }
});

test('Runner quick settings proportional row, anchored choices and themes', async ({ page }, info) => {
  const bar = await setup(page);
  const target = bar.getByRole('button', { name: /Project \/ Target · Workspace/ });
  await target.click();
  await bar.getByRole('dialog').getByRole('button', { name: 'Exact' }).click();
  await expect(bar.getByRole('button', { name: /long registered Target label/ })).toBeVisible();
  const grid = bar.locator('.quick-grid');
  await expect(grid.locator(':scope > button')).toHaveCount(7);
  expect(await grid.locator(':scope > button').evaluateAll(buttons => buttons.map(button => button.name || button.className)))
    .toEqual(['provider', 'account', 'model', 'reasoning', 'fast', 'mode', 'location']);
  await expect(grid.locator(':scope > button:nth-child(-n+2) > *')).toHaveCount(0);
  await expect(grid.locator('.quick-fast')).toHaveText('⚡︎');
  for (const width of [1440, 1101, 900, 640, 520]) {
    await page.setViewportSize({ width, height: 800 });
    const layout = await grid.evaluate(grid => {
      const buttons = [...grid.children];
      const bounds = buttons.map(button => button.getBoundingClientRect());
      const scroll = grid.parentElement;
      return { y: bounds.map(value => value.y), heights: bounds.map(value => value.height),
        widths: bounds.map(value => value.width), total: grid.getBoundingClientRect().width,
        gap: +getComputedStyle(grid).columnGap.replace('px', ''), scrolls: scroll.scrollWidth > scroll.clientWidth,
        clipped: buttons[6].scrollWidth > buttons[6].clientWidth, title: buttons[6].title };
    });
    expect(new Set(layout.y).size).toBe(1);
    expect(layout.heights).toEqual(Array(7).fill(31));
    expect(layout.widths[4]).toBe(30);
    expect(layout.gap).toBe(5);
    expect(layout.title).toContain('long registered Target label');
    const variable = layout.total - 60;
    [12, 16, 15, 11, 0, 17, 29].forEach((weight, i) => {
      if (weight) expect(Math.abs(layout.widths[i] - variable * weight / 100)).toBeLessThan(1);
    });
    if (width === 520) {
      expect(layout.total).toBe(460);
      expect(layout.scrolls).toBe(true);
      expect(layout.clipped).toBe(true);
      await expect(grid.locator(':scope > button').last()).toHaveCSS('text-overflow', 'ellipsis');
      expect(await grid.evaluate(grid => {
        const scroll = grid.parentElement;
        scroll.scrollLeft = scroll.scrollWidth;
        return scroll.scrollLeft;
      })).toBeGreaterThan(0);
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  const model = bar.getByRole('button', { name: 'Model · m0', exact: true });
  const paint = locator => locator.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.height, style.padding, style.textAlign, style.border, style.borderRadius, style.backgroundColor, style.color];
  });
  for (const theme of ['light', 'black']) {
    if (theme === 'black') {
      await chooseAppPreference(page, 'view', 'theme', 'black');
      await page.locator('.application-menu-shield').click({ position: { x: 4, y: 100 } });
    }
    await model.click();
    const popup = bar.getByRole('dialog', { name: 'Model' });
    await expect(popup.locator('button[aria-current="true"]')).toHaveText('✓m0');
    const anchor = await model.boundingBox(), menu = await popup.boundingBox();
    expect(menu.y + menu.height).toBeLessThan(anchor.y);
    await info.attach('quick-settings-' + theme, { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(model).toBeFocused();
    await expect(popup).toHaveCount(0);
    await page.mouse.move(1, 1);
    const runnerButton = await paint(model);
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    const entryProvider = quickField(page, 'Provider'), entryMode = quickField(page, 'Run Mode');
    expect(await paint(entryMode)).toEqual(runnerButton);
    const [providerBounds, modeBounds, rowBounds] = await Promise.all(
      [entryProvider.boundingBox(), entryMode.boundingBox(), bar.boundingBox()]);
    expect(providerBounds.x).toBe(rowBounds.x);
    expect(modeBounds.y).toBe(providerBounds.y);
    const entryWidths = await grid.locator('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().width));
    expect(entryWidths).toHaveLength(7);
    expect(entryWidths[4]).toBe(30);
    expect(Math.abs(modeBounds.x - providerBounds.x - entryWidths.slice(0, 5).reduce((a, b) => a + b, 0) - 25)).toBeLessThan(1);
    await entryMode.click();
    await expect(quickMenu(page).locator('[aria-current="true"]')).toHaveText('✓—');
    await info.attach('single-entry-settings-' + theme, { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await runner(page, 0).click();
  }
});

for (const view of ['Single Entry', 'Runner']) {
  test(`${view} Quick Settings popovers follow the row across the viewport midpoint`, async ({ page }) => {
    const extraTargetProjects = Array.from({ length: 24 }, (_, i) => 'Fixture project ' + (i + 1));
    await setup(page, false, { extraTargetProjects });
    if (view === 'Single Entry') await page.getByRole('button', { name: view, exact: true }).click();
    await page.setViewportSize({ width: 680, height: 580 });
    const composer = page.locator('textarea[data-instruction]');
    const isEntry = view === 'Single Entry';
    const target = quickField(page, isEntry ? 'Run Mode' : 'Project / Target');
    const popup = quickMenu(page);
    async function expectPlacement(trigger, side) {
      await expect.poll(() => trigger.evaluate((button, side) => {
        const anchor = button.getBoundingClientRect();
        const panel = document.querySelector('.quick-popover')?.getBoundingClientRect();
        if (!panel) return false;
        const upper = (anchor.top + anchor.bottom) / 2 < innerHeight / 2;
        return (side === 'below' ? upper && panel.top > anchor.bottom : !upper && panel.bottom < anchor.top)
          && panel.left >= 8 && panel.right <= innerWidth - 8 && panel.top >= 8
          && panel.bottom <= innerHeight - 8 && panel.height > 44;
      }, side)).toBe(true);
    }

    await target.click();
    await expect(popup).toBeFocused();
    await expectPlacement(target, 'above');
    await composer.fill('Draft line\n'.repeat(19));
    await expectPlacement(target, 'below');
    await popup.focus();
    await page.setViewportSize({ width: 680, height: 1200 });
    await expectPlacement(target, 'above');
    await expect(popup).toBeFocused();
    await page.setViewportSize({ width: 680, height: 580 });
    await expectPlacement(target, 'below');
    await expect(popup).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    await expect(target).toBeFocused();
    await target.click();
    await expect(popup).toBeFocused();
    await expectPlacement(target, 'below');

    if (!isEntry) {
      const last = popup.getByRole('button', { name: 'Fixture project 24', exact: true });
      await expect(last).toBeAttached();
      await expect(last).not.toBeInViewport();
      await popup.hover();
      await page.mouse.wheel(0, 2400);
      await expect(last).toBeInViewport();
    }
    await popup.focus();
    await page.keyboard.press('Escape');
    await expect(target).toBeFocused();
    await expect(popup).toHaveCount(0);

    await target.click();
    await expectPlacement(target, 'below');
    await page.locator('.hub-activity').click({ position: { x: 12, y: 10 } });
    await expect(popup).toHaveCount(0);
    const trigger = isEntry ? target : quickField(page, 'Model');
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(popup).toBeFocused();
    const label = isEntry ? 'Issue Run' : 'm2';
    const choice = popup.getByRole('button', { name: label, exact: true });
    await expect(choice).toBeEnabled();
    await page.keyboard.press(isEntry ? 'End' : 'Home');
    if (isEntry) {
      await expect(popup.getByRole('button', { name: 'Subagent Run', exact: true })).toBeFocused();
      await page.keyboard.press('ArrowUp');
    } else {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
    }
    await expect(choice).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(trigger).toHaveText(label);
    await expect(trigger).toBeFocused();
  });
}

test('Runner Quick Settings expose localized fields', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page);
  await create(page);
  for (const [locale, field] of [['en', 'Model'], ['ko', '모델']]) {
    await chooseAppPreference(page, 'settings', 'language', locale);
    await page.keyboard.press('Escape');
    await expectQuickChoice(page, field, 'm0');
    await quickField(page, locale === 'en' ? 'Project / Target' : '프로젝트 / 대상').click();
    await expect(quickMenu(page)).not.toContainText(/\/clear|Direct/);
    await expect(quickMenu(page).getByRole('button', { name: '—', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.task-panel')).toHaveCount(0);
  }
});
