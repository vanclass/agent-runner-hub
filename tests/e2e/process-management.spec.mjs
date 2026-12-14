import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { appTrigger, openAppEntry } from './application-menu.mjs';

test('on-demand process tree keeps partial values, promotion and exit distinct', async ({ page }) => {
  await page.goto('/tests/fixtures/hub.html');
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
        native: leaf(10, 0),
        webview: n === 2 ? { complete: true, processes: [leaf(14, 2)] } : { complete: false, processes: [] },
        runners: n > 2 ? [] : [
          { session: 'one', tab: 'first', complete: true, processes: [leaf(11, 5), leaf(12, null)] },
          { session: 'two', tab: n === 1 ? null : 'second', complete: true, processes: [leaf(13, 3)] },
        ],
      };
    };
  });
  await openAppEntry(page, 'tools', 'process-management');
  const row = id => page.locator(`[data-process="${id}"]`);
  await expect(row('hub')).toContainText('8.0%');
  await expect(row('hub')).toContainText('4.0 MiB');
  await expect(row('session-one')).toContainText('Plan the desktop shell');
  await expect(row('session-one')).toContainText(/Partial|일부/);
  await expect(row('webview')).toContainText(/Unavailable|확인 불가/);
  await expect(row('pool')).toContainText('3.0%');
  await row('session-one').locator('button').click();
  await expect(row(12)).toContainText(/Unavailable|확인 불가/);
  await row('native').locator('button').click();
  await expect(row(10)).toContainText('0.0%');
  await row('hub').locator('button').click();
  await expect(row('native')).toHaveCount(0);
  await row('hub').locator('button').click();
  expect(await page.evaluate(() => window.samples)).toBe(1);
  await page.locator('.process-actions button').click();
  await expect(row('session-two')).toContainText('A very long Runner name');
  await expect(row('pool')).toContainText('0.0 MiB');
  await expect(page.locator('.process-management p')).toContainText(/WebView2.*Crashpad/);
  for (const [key, memory] of [['webview', '1'], ['hub', '5']]) {
    await expect(row(key).locator('small')).toHaveCount(2);
    await expect(row(key)).toContainText(memory + '.0 MiB');
  }
  await expect(row('webview')).toContainText('2.0%');
  await expect(row('hub')).toContainText('10.0%');
  await page.locator('.process-actions button').click();
  await expect(row('session-two')).toHaveCount(0);
  await expect(row('hub')).toContainText('1.0 MiB');
  await page.keyboard.press('Escape');
  await expect(page.locator('.process-management')).toHaveCount(0);
  expect(await page.evaluate(() => window.samples)).toBe(3);
});
