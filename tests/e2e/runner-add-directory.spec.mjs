import { quickField, chooseQuick, expectQuickChoice, setQuickRoot } from './quick-settings-actions.mjs';
import { openAppEntry, chooseAppPreference } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';

useRunnerTestSettings();

const add = page => page.locator('.add-runner');

const root = page => page.locator('.quick-popover .directory-field');

const home = page => page.getByRole('button', { name: 'Single Entry', exact: true }).click();

async function ready(page, fixtureOptions) {
  await transport(page, undefined, { auto: true, work: true, ...fixtureOptions });
  await configure(page);
  await expect(page.locator('.spare-status')).toHaveCount(0);
}

async function picker(page) {
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const state = window.__directoryPicker = { calls: 0, resolves: 0, mode: 'selected' };
    native.invoke = async (command, args) => {
      if (command === 'runner_resolve') state.resolves++;
      if (command !== 'plugin:dialog|open') return invoke(command, args);
      state.calls++;
      if (!args.options.directory || args.options.multiple) throw new Error('Expected one native directory');
      if (state.mode === 'cancel') return null;
      if (state.mode === 'error') throw new Error('fixture picker unavailable');
      if (state.mode === 'delayed') return new Promise((resolve, reject) => { state.finish = resolve; state.fail = reject; });
      return '/fixture/chosen folder';
    };
  });
}

async function delayed(page, field) {
  await page.evaluate(() => { window.__directoryPicker.mode = 'delayed'; });
  await field.locator('button').click();
  await expect(field.locator('button')).toHaveAttribute('aria-busy', 'true');
}

test('add directory: manual Add promotes the standby and shares Single Entry order', async ({ page }, info) => {
  await ready(page);
  await expect(page.locator('.toolbar .new-runner')).toHaveCount(0);
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await add(page).click();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect(page.locator('.runner-row .nav-row')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await home(page);
  await expect(page.locator('.spare-status')).toHaveCount(0);
  await create(page);
  await expect(page.locator('.xterm-rows')).toContainText('pty-2: 안녕 🌍');
  await home(page);
  await expect(page.locator('.spare-status')).toHaveCount(0);
  const instructions = page.getByLabel('Single Entry instructions', { exact: true });
  await instructions.fill('same append order');
  await instructions.press('Enter');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  await expect(page.locator('.runner-name')).toHaveText(['Runner 1', 'Runner 2', 'Runner 3']);
  await expect(page.locator('.runner-domain .add-runner')).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs);
  expect(saved.map(tab => tab.createdOrder)).toEqual([1, 2, 3]);
  expect(saved.map(tab => tab.name)).toEqual(['Runner 1', 'Runner 2', 'Runner 3']);
  await info.attach('green-add-tab', { body: await page.screenshot(), contentType: 'image/png' });
  await page.reload();
  await expect(page.locator('.runner-name')).toHaveText(['Runner 1', 'Runner 2', 'Runner 3']);
  await expect(page.locator('.runner-domain .add-runner')).toBeVisible();
});

test('add directory: overlapping clicks claim the standby once and fall back independently', async ({ page }) => {
  await ready(page);
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await add(page).evaluate(button => {
    button.click();
    button.click();
  });
  const rows = page.locator('.runner-row');
  await expect(rows.locator('.runner-name')).toHaveText(['Runner 1', 'Runner 2']);
  const ids = await rows.evaluateAll(tabs => tabs.map(tab => tab.dataset.runnerId));
  expect(new Set(ids).size).toBe(2);
  const terminal = page.locator('.xterm-rows');
  await expect(terminal).toContainText(/pty-[23]:/);
  await rows.first().locator('.nav-row').click();
  await expect(terminal).toContainText('pty-1: 안녕 🌍');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
});

test('add directory: a pending fresh launch admits another click and retains its own failure', async ({ page }) => {
  await transport(page); await configure(page);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.state = 'disconnected';
    await f.publish('pty-1');
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed.includes('pty-1'))).toBe(true);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let first = true;
    native.invoke = async (command, args) => {
      if (command !== 'pty_open' || !first) return invoke(command, args);
      first = false;
      await new Promise(resolve => { window.__releaseFailedAdd = resolve; });
      window.__nativeFixture.failNext();
      return invoke(command, args);
    };
  });
  await add(page).click();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect(add(page)).toBeEnabled();
  await add(page).click();
  await expect(page.locator('.runner-row')).toHaveCount(2);
  await expect(page.locator('.xterm-rows')).toContainText('pty-2: 안녕 🌍');
  await page.evaluate(() => window.__releaseFailedAdd());
  await page.locator('.runner-row .nav-row').first().click();
  await page.getByRole('button', { name: /^Runner launch failed/ }).click();
  await expect(page.getByText(/fixture process launch failed/).first()).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await expect(page.locator('.runner-domain .add-runner')).toBeVisible();
});

for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
  test(`add directory: row-aligned accessible plus and directory fields ${language} ${theme}`, async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true, quick: true }); await page.goto('/');
    await expect(add(page)).toBeVisible(); await expect(add(page)).toBeDisabled();
    await page.getByLabel('AgentRunner location', { exact: true }).fill('/fixture/install');
    await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
    await expect(page.locator('.spare-status')).toHaveCount(0);
    await add(page).click();
    await expectQuickChoice(page, 'Model', 'm0');
    await chooseQuick(page, 'Run Mode', 'Direct Run');
    await quickField(page, 'Direct / Pure Direct Root').click();
    const folder = language === 'ko' ? '매우긴한글작업디렉터리이름'.repeat(4) : 'original';
    const path = language === 'ko' ? 'D:\\프로젝트\\' + folder + '\\' : '/fixture/' + folder;
    await setQuickRoot(page, path);
    await picker(page);
    await chooseAppPreference(page, 'settings', 'language', language);
    await chooseAppPreference(page, 'view', 'theme', theme);
    await expect(add(page)).toHaveAccessibleName(language === 'en' ? 'New Runner' : '새 Runner');
    const shape = await add(page).evaluate(button => {
      const box = button.getBoundingClientRect();
      const style = getComputedStyle(button);
      return { height: box.height, size: parseFloat(style.fontSize), background: style.backgroundColor };
    });
    expect(shape.height).toBe(36); expect(shape.size).toBe(22);
    expect(shape.background).toBe(theme === 'light' ? 'rgb(214, 239, 223)' : 'rgb(25, 59, 41)');
    await openAppEntry(page, 'runner', 'installation');
    const fields = page.locator('dialog .directory-field');
    await expect(fields).toHaveCount(1);
    await fields.first().locator('button').click();
    await expect(fields.first().locator('input')).toHaveValue('/fixture/chosen folder');
    await page.keyboard.press('Escape');
    const rootLabel = language === 'en' ? 'Direct / Pure Direct Root' : 'Direct / Pure Direct 작업 경로';
    await quickField(page, rootLabel).click();
    const menu = page.locator('.quick-popover');
    await expect(menu.locator('label')).toHaveText(language === 'en' ? 'Working directory' : '작업 경로');
    await expect(menu.locator('.current-folder strong')).toHaveText(folder);
    await expect(menu.locator('.current-folder span')).toHaveText(path);
    await expect(menu.getByRole('button')).toHaveCount(1);
    await expect(root(page).locator('button')).toBeInViewport({ ratio: 1 });
    expect(await menu.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await menu.screenshot({ path: info.outputPath('folder.png') });
    await root(page).locator('button').click();
    await expect(quickField(page, rootLabel)).toHaveText('/fixture/chosen folder');
    expect(await page.evaluate(() => window.__directoryPicker.resolves)).toBe(0);
    await expect(add(page)).toBeEnabled();
    await expect(page.locator('.runner-row')).toHaveCount(1);
    const row = await page.locator('.runner-row').boundingBox(), plus = await add(page).boundingBox();
    expect({ x: plus.x, width: plus.width, height: plus.height }).toEqual({ x: row.x, width: row.width, height: row.height });
    await chooseQuick(page, language === 'en' ? 'Run Mode' : '실행 모드', 'Pure Direct Run');
    await quickField(page, rootLabel).click();
    await root(page).locator('button').click();
    await expect(quickField(page, language === 'en' ? 'Run Mode' : '실행 모드')).toHaveText('Pure Direct Run');
    await info.attach(`directory-fields-${language}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

test('add directory: installation typing cancellation errors and delayed unmounted picker preserve paths', async ({ page }) => {
  await ready(page); await picker(page);
  await openAppEntry(page, 'runner', 'installation');
  const field = page.locator('.runner-location .directory-field'), input = field.locator('input');
  await input.fill('/manual paste');
  await page.evaluate(() => { window.__directoryPicker.mode = 'cancel'; }); await field.locator('button').click();
  await expect(input).toHaveValue('/manual paste');
  await page.evaluate(() => { window.__directoryPicker.mode = 'error'; }); await field.locator('button').click();
  await expect(field.getByRole('alert')).toContainText('fixture picker unavailable');
  await expect(input).toHaveValue('/manual paste');
  await delayed(page, field); await input.fill('/newer draft');
  await page.evaluate(() => window.__directoryPicker.finish('/stale')); await expect(input).toHaveValue('/newer draft');
  await input.press('Enter');
  await expect(add(page)).toBeEnabled();
  await delayed(page, field); await page.keyboard.press('Escape');
  await page.evaluate(() => window.__directoryPicker.finish('/wrong tab'));
  await openAppEntry(page, 'runner', 'installation');
  await expect(page.locator('.runner-location input')).toHaveValue('/fixture/install');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('/wrong tab');
});

test('add directory: Quick Settings discard picker results after edits, tab switches and process exit', async ({ page }) => {
  await ready(page, { quick: true }); await picker(page);
  await create(page);
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  const rootField = quickField(page, 'Direct / Pure Direct Root');
  await rootField.click();
  await setQuickRoot(page, '/runner original');
  const runnerTab = page.locator('.runner-row .nav-row');
  await expect(rootField).toHaveText('/runner original');
  await rootField.click();
  await page.evaluate(() => { window.__directoryPicker.mode = 'cancel'; });
  await root(page).locator('button').click();
  await expect(root(page).locator('input')).toHaveValue('/runner original');
  await delayed(page, root(page));
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').feature.config.current.run_mode = 'task-run';
    await f.publish('pty-1', true);
  });
  await expect(quickField(page, 'Project / Target')).toBeVisible();
  await expect(page.locator('.quick-popover')).toHaveCount(0);
  await page.evaluate(() => window.__directoryPicker.finish('/stale mode'));
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  await expect(rootField).toHaveText('/runner original');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .some(r => r.desired?.root === '/stale mode'))).toBe(false);
  await rootField.click();
  await delayed(page, root(page));
  await root(page).locator('input').fill('/newer draft');
  await page.evaluate(() => window.__directoryPicker.finish('/stale typed'));
  await expect(root(page).locator('input')).toHaveValue('/newer draft');
  await page.keyboard.press('Escape');
  await rootField.click();
  await delayed(page, root(page));
  await home(page);
  await page.evaluate(() => window.__directoryPicker.fail(new Error('late wrong-tab error')));
  await expect(rootField).toHaveCount(0);
  await expect(page.getByRole('alert').filter({ hasText: 'late wrong-tab error' })).toHaveCount(0);
  await runnerTab.click();
  await expect(rootField).toHaveText('/runner original');
  await rootField.click();
  await delayed(page, root(page));
  await page.evaluate(() => {
    const fixture = window.__nativeFixture;
    fixture.exit('pty-1', 0, fixture.sessions.get('pty-1').control);
    window.__directoryPicker.finish('/ended');
  });
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.preferences.v1'))).not.toContain('/ended');
});
