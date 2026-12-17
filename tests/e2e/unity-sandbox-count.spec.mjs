import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { installRunnerTransport } from '../fixtures/runner-transport.mjs';
import { appItem, openAppEntry, openAppMenu } from './application-menu.mjs';

async function setup(page, language) {
  await page.addInitScript(installRunnerTransport, {});
  await page.addInitScript(language => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' });
    sessionStorage.setItem('fixture.runner-installation-root', '/fixture/install');
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language, theme: 'light', singleEntry: {}, confirmRunnerRemoval: true,
    }));
  }, language);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.externalWorkConfigurations?.length)).toBe(1);
}

test('Unity Sandbox Count reads on open, dismisses drafts and saves independently', async ({ page }) => {
  await setup(page, 'en');
  const item = appItem(page, 'unity-sandboxes');
  const field = page.getByRole('spinbutton', { name: 'Unity Sandbox Count' });
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  await openAppMenu(page, 'settings');
  await expect(item).toContainText('1');
  await appItem(page, 'external-runners').focus();
  await page.keyboard.press('ArrowDown');
  await expect(item).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('1');
  await expect(page.getByRole('dialog')).toContainText('memory and disk space');
  await field.press('ArrowUp');
  await expect(field).toHaveValue('2');
  await field.press('Shift+Tab');
  await expect(apply).toBeFocused();
  await apply.press('Tab');
  await expect(field).toBeFocused();
  await field.press('Escape');
  await expect(item).toBeFocused();
  await item.click();
  await field.fill('3');
  await cancel.click();
  await expect(item).toBeFocused();
  await item.click();
  await field.fill('4');
  await page.locator('.application-menu-shield').click({ position: { x: 5, y: 500 } });
  await expect(field).toHaveCount(0);
  expect(await page.evaluate(() => window.poolWrites ?? [])).toEqual([]);
  await openAppEntry(page, 'settings', 'unity-sandboxes');
  await expect(field).toHaveValue('1');
  for (const invalid of ['', '0', '-1', '1.5', 'NaN', '1e2']) {
    await field.fill(invalid);
    await apply.click();
    await expect(field).toHaveAttribute('aria-invalid', 'true');
  }
  await field.fill('2');
  await page.evaluate(() => { window.poolWriteFailure = 'permission'; });
  await apply.click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('access');
  await expect(field).toHaveValue('2');
  await page.evaluate(() => { window.poolWriteFailure = null; });
  await field.press('Enter');
  await expect(item).toBeFocused();
  await expect(item).toContainText('2');
  expect(await page.evaluate(() => window.poolWrites)).toEqual(['2', '2']);
  expect(await page.evaluate(() => window.externalWorkConfigurations.map(x => x.count))).toEqual([2]);
  await page.reload();
  await openAppEntry(page, 'settings', 'unity-sandboxes');
  await expect(field).toHaveValue('2');
  await cancel.click();
  await page.evaluate(() => sessionStorage.setItem('fixture.pool', '9007199254740993'));
  await item.click();
  await expect(field).toHaveValue('9007199254740993');
});

test('Apply waits for confirmation and prevents duplicate writes', async ({ page }) => {
  await setup(page, 'en');
  await openAppEntry(page, 'settings', 'unity-sandboxes');
  const field = page.getByRole('spinbutton', { name: 'Unity Sandbox Count' });
  await field.fill('4');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'save_unity_sandbox_count') {
        await new Promise(resolve => { window.confirmWrite = resolve; });
      }
      return invoke(command, args);
    };
  });
  await field.press('Enter');
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('Saving');
  await field.press('Escape');
  await field.press('Enter');
  await expect(field).not.toBeEditable();
  await page.evaluate(() => window.confirmWrite());
  await expect(appItem(page, 'unity-sandboxes')).toContainText('4');
  expect(await page.evaluate(() => window.poolWrites)).toEqual(['4']);
});

test('Unity 샌드박스 수 shows read errors and retries without overwriting', async ({ page }) => {
  await setup(page, 'ko');
  await page.evaluate(() => { window.poolReadFailure = 'invalid'; });
  await openAppEntry(page, 'settings', 'unity-sandboxes');
  const dialog = page.getByRole('dialog', { name: 'Unity 샌드박스 수' });
  await expect(dialog.getByRole('alert')).toContainText('sandbox_count');
  await expect(dialog).toContainText('메모리와 디스크 사용량이 증가합니다.');
  await page.evaluate(() => { window.poolReadFailure = 'storage'; });
  await dialog.getByText('다시 시도', { exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('저장소');
  await page.evaluate(() => { window.poolReadFailure = null; });
  await dialog.getByText('다시 시도', { exact: true }).click();
  await expect(dialog.getByRole('spinbutton')).toHaveValue('1');
  await expect(dialog.getByRole('spinbutton')).toBeFocused();
  expect(await page.evaluate(() => window.poolWrites ?? [])).toEqual([]);
});
