import { PNG } from 'pngjs';
import { chooseQuick, quickField, quickMenu } from './quick-settings-actions.mjs';
import { activeFixtureSession, tabAction } from './runner-tab-actions.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { chooseAppPreference } from './application-menu.mjs';

useRunnerTestSettings();

const preferenceKey = 'agent-runner-hub.preferences.v1';

const sidebarRows = page => page.locator('.runner-row');

const avatarButton = (row, account) => row.getByRole('button', { name: `Edit avatar for ${account}`, exact: true });

const editor = page => page.getByRole('dialog', { name: 'Account Avatar Settings' });

const avatarText = dialog => dialog.getByRole('textbox', { name: /^Avatar text/ });

const avatarCircle = '.account-avatar';

const storedPreferences = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), preferenceKey);

const configWrites = page => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
  .flatMap(session => session.feature?.config.requests ?? [])
  .filter(request => /\.(plan|apply|select_provider)$/.test(request.operation)));

test('sidebar retains confirmed Provider and account through observation loss within the same session', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page); await create(page); await create(page);
  const first = sidebarRows(page).first(), second = sidebarRows(page).nth(1);
  const publish = (change) => page.evaluate(async change => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1'), { control } = session;
    window.__accountObservation ??= control.observation;
    control.observation = change.partial ? null : window.__accountObservation;
    session.incomplete = !!change.incomplete;
    control.activity = change.partial ? 'unknown' : 'running';
    if (change.successor) control.runnerSessionId = 'successor-session';
    if (change.provider) session.feature.config.current.account = { agent_id: change.provider, profile_name: 'other' };
    if (!change.partial) control.observation.attention.account_setup_required = !!change.unavailable;
    await fixture.publish('pty-1');
  }, change);
  await expect(avatarButton(first, 'first')).toBeVisible();
  await publish({ partial: true });
  await expect(first.locator('.provider-icon[data-provider="codex"]')).toBeVisible();
  await expect(avatarButton(first, 'first')).toBeVisible();
  await publish({ provider: 'claude' });
  await expect(first.locator('.provider-icon[data-provider="claude"]')).toBeVisible();
  await expect(avatarButton(first, 'other')).toBeVisible();
  await publish({ partial: true, incomplete: true });
  await expect(first.locator('.status-dot')).toHaveAccessibleName('Synchronizing status');
  await expect(avatarButton(first, 'other')).toBeVisible();
  await expect(first.locator('.provider-icon[data-provider="claude"]')).toBeVisible();
  await publish({ unavailable: true });
  await expect(avatarButton(first, 'other')).toHaveCount(0);
  await expect(first.locator('.provider-icon[data-provider="claude"]')).toBeVisible();
  await publish({ provider: 'codex' });
  await expect(avatarButton(first, 'other')).toBeVisible();
  await publish({ partial: true, successor: true });
  await expect(first.locator('.provider-icon[data-provider]')).toHaveCount(0);
  await expect(avatarButton(first, 'other')).toHaveCount(0);
  await expect(avatarButton(second, 'first')).toBeVisible();
});

async function checkInk(circle, text, size, info) {
  await expect(circle).toHaveText(text);
  const { x, y, width: w, height: h } = await circle.boundingBox();
  expect([w, h]).toEqual([size, size]);
  const clip = { x: Math.round(x), y: Math.round(y), width: size, height: size };
  const body = await circle.page().screenshot({ clip, scale: 'css' });
  await info.attach(`${size}px ${text}`, { body, contentType: 'image/png' });
  const { width, height, data } = PNG.sync.read(body);
  expect([width, height]).toEqual([size, size]);
  const xs = [], ys = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const radius = Math.hypot(x + .5 - size / 2, y + .5 - size / 2);
      if (radius >= size / 2 - .5 || data[(y * size + x) * 4 + 2] >= 160) continue;
      xs.push(x);
      ys.push(y);
    }
  }
  const offsets = [xs, ys].map(axis => (Math.min(...axis) + Math.max(...axis) + 1 - size) / 2);
  expect(xs.length).toBeGreaterThan(0);
  expect(Math.min(...xs, ...ys)).toBeGreaterThan(0);
  expect(Math.max(...xs, ...ys)).toBeLessThan(size - 1);
  for (const delta of offsets) {
    expect(Math.abs(delta), `${size}px ${text} ink offset [${offsets}]`).toBeLessThanOrEqual(1);
  }
}

test('Account avatar ink stays centered through editing and saving', async ({ page }, info) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  const edit = avatarButton(sidebarRows(page).first(), 'first');
  await edit.click();
  const dialog = editor(page);
  await dialog.getByLabel('Custom background color').fill('#fefefe');
  for (const text of ['지', 'g', 'a', 'W', '7', '지지', '🦊A', 'Ag']) {
    await avatarText(dialog).fill(text);
    await checkInk(dialog.locator('.avatar-large'), text, 60, info);
    await checkInk(dialog.locator('.avatar-tab-preview .account-avatar'), text, 20, info);
  }
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await checkInk(edit.locator(avatarCircle), 'Ag', 20, info);
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await quickField(page, 'Account').click();
  const menuEdit = avatarButton(quickMenu(page), 'first');
  await checkInk(menuEdit.locator(avatarCircle), 'Ag', 20, info);
  await menuEdit.click();
  await checkInk(dialog.locator('.avatar-large'), 'Ag', 60, info);
  await checkInk(dialog.locator('.avatar-tab-preview .account-avatar'), 'Ag', 20, info);
});

test('Account avatar editor previews, saves and resets a shared appearance in the production Hub', async ({ page }, info) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  await create(page);
  const rows = sidebarRows(page);
  const first = rows.first(), second = rows.nth(1);
  const firstEdit = avatarButton(first, 'first');
  const secondEdit = avatarButton(second, 'first');
  await expect(secondEdit).toBeVisible();
  const codexIcon = first.locator('.provider-icon[data-provider="codex"]');
  await expect(codexIcon).toHaveCSS('mask-image', /codex-knot.*\.png/);
  await expect(codexIcon).toHaveCSS('width', '16px');
  await expect(codexIcon).toHaveCSS('height', '16px');
  await expect(codexIcon).toHaveCSS('background-color', 'rgb(35, 39, 46)');
  const layout = await first.evaluate(row => {
    const positions = ['.provider-icon', '.account-avatar', '.status-dot', '.runner-name']
      .map(selector => row.querySelector(selector).getBoundingClientRect().left);
    return { ordered: positions.every((value, index) => !index || value > positions[index - 1]),
      height: row.getBoundingClientRect().height, nested: !!row.querySelector('button button') };
  });
  expect(layout).toEqual({ ordered: true, height: 36, nested: false });
  await firstEdit.click({ button: 'middle' });
  await firstEdit.click({ button: 'right' });
  await expect(page.locator('.hub-context-menu')).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await firstEdit.click();
  await expect(second.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  const dialog = editor(page);
  const large = dialog.locator('.avatar-large');
  const tabPreview = dialog.locator('.avatar-tab-preview .account-avatar');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await expect(dialog.locator('.settings-close')).toHaveCount(0);
  await expect(dialog.getByRole('heading', { name: 'Account Avatar Settings' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.locator('.avatar-swatch').first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(save).toBeFocused();
  await expect(avatarText(dialog)).toHaveValue('f');
  await avatarText(dialog).fill('');
  await expect(save).toBeDisabled();
  await avatarText(dialog).press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Background #/ })).toHaveCount(12);
  await dialog.getByRole('button', { name: 'Background #32363F' }).click();
  await expect(large).toHaveCSS('color', 'rgb(255, 255, 255)');
  await dialog.getByLabel('Custom background color').fill('#fefefe');
  await expect(large).toHaveCSS('color', 'rgb(0, 0, 0)');
  await avatarText(dialog).fill('\u{1F98A}AB');
  await expect(avatarText(dialog)).toHaveValue('\u{1F98A}A');
  for (const modifiers of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
    await avatarText(dialog).dispatchEvent('keydown', { key: 'Enter', ...modifiers });
    await expect(dialog).toBeVisible();
  }
  await expect(tabPreview).toHaveText('\u{1F98A}A');
  await dialog.getByRole('tab', { name: 'Text' }).press('ArrowRight');
  await expect(dialog.getByRole('tabpanel').locator('svg[data-avatar-icon]')).toHaveCount(18);
  await dialog.getByRole('button', { name: 'Game controller', exact: true }).click();
  await expect(large.locator('svg')).toHaveAttribute('data-avatar-icon', 'gamepad-2');
  await expect(tabPreview.locator('svg')).toHaveAttribute('data-avatar-icon', 'gamepad-2');
  const grid = await dialog.locator('.avatar-icon-grid').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
  expect(grid).toBe(6);
  await dialog.getByRole('tab', { name: 'Text' }).press('Enter');
  await expect(avatarText(dialog)).toHaveValue('\u{1F98A}A');
  await dialog.getByRole('tab', { name: 'Icon' }).click();
  const lightCapture = info.outputPath('account-avatar-light.png');
  await dialog.screenshot({ path: lightCapture });
  await info.attach('Account avatar editor · Light', { path: lightCapture, contentType: 'image/png' });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(firstEdit).toBeFocused();
  await expect(rows.locator('.runner-avatar-button [data-avatar-icon="gamepad-2"]')).toHaveCount(2);
  await expect(quickField(page, 'Account')).toHaveText('first');
  await expect(page.locator('.quick-grid .edit-account-avatar')).toHaveCount(0);
  await quickField(page, 'Account').click();
  await expect(quickMenu(page).getByRole('button', { name: 'first', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(avatarButton(quickMenu(page), 'first').locator('[data-avatar-icon="gamepad-2"]')).toBeVisible();
  const alternate = avatarButton(quickMenu(page), 'second');
  await alternate.click();
  await editor(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(alternate).toBeFocused();
  await expect(quickField(page, 'Account')).toHaveText('first');
  await page.keyboard.press('Escape');
  expect(await configWrites(page)).toEqual([]);
  expect((await storedPreferences(page)).accountAvatars).toEqual({
    '["/fixture/install","codex","first"]': { backgroundColor: '#fefefe', content: { kind: 'icon', iconId: 'gamepad-2' } },
  });

  await chooseAppPreference(page, 'view', 'theme', 'black');
  await expect(codexIcon).toHaveCSS('background-color', 'rgb(238, 238, 239)');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 380, height: 660 });
  const sidebarCapture = info.outputPath('account-avatar-sidebar-black.png');
  await page.locator('.sidebar').screenshot({ path: sidebarCapture });
  await info.attach('Runner sidebar · Black, narrow', { path: sidebarCapture, contentType: 'image/png' });
  await secondEdit.click();
  await expect(dialog).toBeInViewport();
  const blackCapture = info.outputPath('account-avatar-black-narrow.png');
  await dialog.screenshot({ path: blackCapture });
  await info.attach('Account avatar editor · Black, narrow', { path: blackCapture, contentType: 'image/png' });
  for (const method of ['Escape', 'Cancel', 'backdrop']) {
    await dialog.getByRole('button', { name: 'Reset to Default' }).click();
    await expect(tabPreview).toHaveText('f');
    if (method === 'Escape') await page.keyboard.press('Escape');
    else if (method === 'Cancel') await dialog.getByRole('button', { name: 'Cancel' }).click();
    else await page.mouse.click(2, 2);
    await expect(dialog).toHaveCount(0);
    await expect(secondEdit).toBeFocused();
    await expect(secondEdit.locator('[data-avatar-icon="gamepad-2"]')).toBeVisible();
    if (method !== 'backdrop') await secondEdit.click();
  }

  await page.reload();
  await expect(rows.locator('.runner-avatar-button [data-avatar-icon="gamepad-2"]')).toHaveCount(2);
  await firstEdit.click();
  await dialog.getByRole('button', { name: 'Reset to Default' }).click();
  await avatarText(dialog).press('Enter');
  await expect(rows.locator(`.runner-avatar-button ${avatarCircle}`)).toHaveText(['f', 'f']);
  expect((await storedPreferences(page)).accountAvatars).toEqual({});
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.locator('.application-menu-shield').click({ position: { x: 4, y: 400 } });
  await first.getByRole('button', { name: 'first 아바타 편집', exact: true }).click();
  const korean = page.getByRole('dialog', { name: '계정 아바타 설정' });
  await expect(korean.getByRole('button', { name: '기본값으로 재설정', exact: true })).toBeVisible();
  await page.mouse.click(2, 2);
  await expect(korean).toHaveCount(0);
});

test('Account avatar identity follows confirmed current settings and a replacement Runner', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  const row = sidebarRows(page).first();
  const original = await activeFixtureSession(page);
  await expect(avatarButton(row, 'first')).toBeVisible();
  await avatarButton(row, 'first').click();
  await avatarText(editor(page)).fill('C');
  await editor(page).getByRole('button', { name: 'Save', exact: true }).click();
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture;
    const session = fixture.sessions.get(id);
    session.feature.config.reservedAccount = session.feature.config.accounts[1];
    session.control.observation.configured_startup_agent_id = 'claude';
    await fixture.publish(id);
  }, original);
  await expect(row.locator('.provider-icon')).toHaveAttribute('data-provider', 'codex');
  await expect(avatarButton(row, 'first')).toHaveText('C');
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    const config = session.feature.config;
    config.current.account = config.reservedAccount;
    config.reservedAccount = null;
    await fixture.publish(id);
  }, original);
  await expect(avatarButton(row, 'second')).toHaveText('s');
  await quickField(page, 'Provider').click();
  await expect(quickMenu(page).getByRole('button', { name: 'Claude', exact: true }).locator('.provider-icon'))
    .toHaveAttribute('data-provider', 'claude');
  await chooseQuick(page, 'Provider', 'Claude');
  await expect(row.locator('.provider-icon')).toHaveAttribute('data-provider', 'claude');
  await expect(avatarButton(row, 'first')).toHaveText('f');
  await avatarButton(row, 'first').click();
  const dialog = editor(page);
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    session.control.unverified = true;
    await fixture.publish(id);
  }, original);
  await expect(row.locator('.provider-icon')).toHaveAttribute('data-provider', 'claude');
  await expect(avatarButton(row, 'first')).toBeVisible();
  await expect(dialog.getByText('Claude · first')).toBeVisible();
  await avatarText(dialog).fill('A');
  await avatarText(dialog).press('Enter');
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    session.control.unverified = false;
    await fixture.publish(id);
  }, original);
  await expect(avatarButton(row, 'first')).toHaveText('A');
  await chooseQuick(page, 'Provider', 'Codex');
  await expect(avatarButton(row, 'first')).toHaveText('C');
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    session.feature.config.current.account = session.feature.config.accounts[1];
    await fixture.publish(id);
  }, original);
  await expect(avatarButton(row, 'second')).toHaveText('s');
  await tabAction(row, 'ready');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toContain(original);
  await expect(row.locator('.provider-icon')).toHaveAttribute('data-provider', 'codex');
  await expect(avatarButton(row, 'first')).toHaveText('C');
});

test('Account avatar save keeps the editor open when concurrent preference storage is protected', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  await create(page);
  const avatar = avatarButton(sidebarRows(page).first(), 'first');
  await avatar.click();
  const dialog = editor(page);
  await avatarText(dialog).fill('X');
  const concurrent = await page.evaluate(key => {
    const value = JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), language: 'ko' });
    localStorage.setItem(key, value);
    return value;
  }, preferenceKey);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.locator('.avatar-large')).toHaveText('X');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(avatar).toHaveText('f');
  await expect(page.locator('.preferences-error')).toBeVisible();
  expect(await page.evaluate(key => localStorage.getItem(key), preferenceKey)).toBe(concurrent);
  expect(await configWrites(page)).toEqual([]);
});
