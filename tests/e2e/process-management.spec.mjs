import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { appItem, appTrigger, chooseAppPreference, openAppMenu } from './application-menu.mjs';

test('on-demand process tree keeps partial values, promotion and exit distinct', async ({ page }, info) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await expect(appTrigger(page, 'tools')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const original = bridge.invoke;
    window.samples = 0;
    bridge.invoke = async (command, args) => {
      if (command !== 'hub_process_snapshot') return original(command, args);
      const n = ++window.samples;
      const leaf = (pid, cpu) => ({ pid, cpu, name: 'worker.exe', memory: 1048576 });
      return {
        memoryKind: 'privateWorkingSet',
        native: n === 4 ? { ...leaf(10, 0), memory: null } : leaf(10, 0),
        webview: n === 2 ? { complete: true, processes: [leaf(14, 2)] } : { complete: false, processes: [] },
        runners: n > 2 ? [] : [
          { session: 'one', tab: 'first', complete: true, processes: [leaf(11, 5), leaf(12, null)] },
          { session: 'two', tab: n === 1 ? null : 'second', complete: true, processes: [leaf(13, 3)] },
        ],
      };
    };
  });
  await openAppMenu(page, 'tools');
  const item = appItem(page, 'process-management');
  await expect(item.locator('svg')).toBeVisible();
  await expect(item).toBeFocused();
  await expect(page.locator('[data-menu-item="process-management"] + [data-menu-item="video-editor"]')).toBeVisible();
  await page.locator('.application-menu-panel').screenshot({ path: info.outputPath('tools.png') });
  await page.keyboard.press('Enter');
  const row = id => page.locator(`[data-process="${id}"]`);
  const dialog = page.locator('.process-management');
  const total = dialog.locator('.process-summary dd');
  await expect(total).toHaveText([/8\.0%/, /4\.0 MiB/]);
  await expect(dialog.locator('thead th').last()).toHaveText(/Private working set|전용 작업 집합/);
  await expect(total.locator('small')).toHaveCount(2);
  await expect(row('hub')).toContainText('0.0%');
  await expect(row('hub')).toContainText('1.0 MiB');
  await expect(row('session-one').locator('.memory-share span')).toHaveAttribute('style', /50%/);
  await expect(row('session-one')).toContainText('Plan the desktop shell');
  await expect(row('session-one')).toContainText(/Partial|일부/);
  await expect(row('webview')).toContainText(/Unavailable|확인 불가/);
  await expect(row('pool')).toContainText('3.0%');
  await row('session-one').locator('button').click();
  await expect(row(12)).toContainText(/Unavailable|확인 불가/);
  await row('native').locator('button').click();
  await expect(row(10)).toContainText('0.0%');
  await dialog.screenshot({ path: info.outputPath('expanded.png') });
  await row('hub').locator('button').click();
  await expect(row('native')).toHaveCount(0);
  await expect(row('session-one')).toBeVisible();
  await row('hub').locator('button').click();
  expect(await page.evaluate(() => window.samples)).toBe(1);
  await page.locator('.process-actions button').click();
  await expect(row('session-two')).toContainText('A very long Runner name');
  await expect(row('pool')).toContainText('0.0 MiB');
  await expect(page.locator('.process-management p')).toContainText(/WebView2.*Crashpad/);
  await expect(total).toHaveText([/10\.0%/, /5\.0 MiB/]);
  for (const [key, memory] of [['webview', '1'], ['hub', '2']]) {
    await expect(row(key).locator('small')).toHaveCount(2);
    await expect(row(key)).toContainText(memory + '.0 MiB');
  }
  await expect(row('webview')).toContainText('2.0%');
  await expect(row('hub')).toContainText('2.0%');
  await dialog.screenshot({ path: info.outputPath('promoted.png') });
  await page.setViewportSize({ width: 520, height: 600 });
  const table = dialog.locator('.process-table');
  await row('pool').scrollIntoViewIfNeeded();
  expect(await table.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(row('pool')).toBeInViewport();
  await expect(table.locator('thead th').first()).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath('scrolled.png') });
  await page.locator('.process-actions button').click();
  await expect(row('session-two')).toHaveCount(0);
  await expect(row('hub')).toContainText('1.0 MiB');
  await page.locator('.process-actions button').click();
  await expect(total.last()).toHaveText(/Unavailable|확인 불가/);
  await expect(total.first()).toContainText('0.0%');
  await expect(row('pool')).toContainText('0.0 MiB');
  await page.evaluate(() => window.closeProcesses());
  await expect(page.locator('.process-management')).toHaveCount(0);
  expect(await page.evaluate(() => window.samples)).toBe(4);
});

test('reopen ignores a late response addressed to the retired view', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await expect(appTrigger(page, 'tools')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.calls = [];
    bridge.invoke = async (command, args) => {
      if (command !== 'hub_process_snapshot') return invoke(command, args);
      const sequence = window.calls.push(args.generation);
      if (window.calls.length === 1) await new Promise(resolve => { window.release = resolve; });
      return {
        memoryKind: 'privateWorkingSet',
        native: { pid: 10, name: 'Hub', cpu: sequence, memory: null },
        webview: { processes: [], complete: false },
        runners: [{ session: 'one', tab: 'first', complete: true, processes: [
          { pid: 11, name: 'A', cpu: 0, memory: 1048576 },
          { pid: 12, name: 'B', cpu: 0, memory: null },
        ] }],
      };
    };
  });
  for (let opening = 0; opening < 2; opening++) {
    await openAppMenu(page, 'tools');
    await appItem(page, 'process-management').click();
    await expect.poll(() => page.evaluate(() => window.calls.length)).toBe(opening + 1);
    if (!opening) {
      await expect(page.locator('.process-busy')).toBeVisible();
      await page.evaluate(() => window.closeProcesses());
    }
  }
  await page.evaluate(() => window.release());
  await expect(page.locator('.process-summary dd')).toHaveText([/2\.0%/, /1\.0 MiB/]);
  const session = page.locator('[data-process="session-one"]');
  await expect(session.locator('small')).toHaveCount(1);
  await expect(session.locator('td').last()).toContainText(/Partial|일부/);
  expect(await page.evaluate(() => new Set(window.calls).size)).toBe(2);
});

test('compact Tools keeps refresh status and missing readings distinct', async ({ page }, info) => {
  await page.goto('/tests/fixtures/hub.html?process');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 510, height: 590 });
  await expect(appTrigger(page, 'compact')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = (command, args) => command !== 'hub_process_snapshot' ? invoke(command, args)
      : new Promise((resolve, reject) => {
        window.finish = () => resolve({
          memoryKind: 'resident',
          native: { pid: 10, name: 'hub.exe', cpu: null, memory: 0 },
          webview: { processes: [], complete: false },
          runners: null,
        });
        window.fail = () => reject(new Error('snapshot failed'));
      });
  });
  await openAppMenu(page, 'tools');
  await appItem(page, 'process-management').click();
  const dialog = page.locator('.process-management');
  const refresh = dialog.locator('.process-actions button');
  await expect(dialog.locator('.process-busy')).toBeVisible();
  await dialog.screenshot({ path: info.outputPath('loading.png') });
  await page.evaluate(() => { window.first = window.finish; window.finish(); });
  await expect(dialog.locator('dd')).toHaveText(['확인 불가', '일부 0.0 MiB']);
  await expect(dialog.locator('thead th').last()).toHaveText('상주 메모리');
  await expect(refresh).toBeDisabled();
  await expect.poll(() => page.evaluate(() => window.finish !== window.first)).toBe(true);
  await page.evaluate(() => window.finish());
  await expect(refresh).toBeEnabled();
  await expect(dialog.locator('.memory-share')).toHaveCount(0);
  await expect(dialog.locator('[data-process="pool"]')).toContainText('확인 불가');
  await dialog.screenshot({ path: info.outputPath('compact.png') });
  const before = await dialog.locator('table').boundingBox();
  await refresh.click();
  await expect(refresh).toBeDisabled();
  await expect(refresh.locator('.process-busy')).toBeVisible();
  await expect(dialog.locator('table')).toBeVisible();
  expect(await dialog.locator('table').boundingBox()).toEqual(before);
  await page.evaluate(() => window.fail());
  await expect(dialog.locator('.process-error')).toBeVisible();
  await expect(refresh).toBeEnabled();
  const pin = dialog.getByRole('button', { name: '항상 위에 표시' });
  await expect(pin).toHaveAttribute('title', '항상 위에 표시');
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  await page.evaluate(() => window.closeProcesses());
  await expect(dialog).toHaveCount(0);
});
