import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { appItem, appTrigger, chooseAppPreference, openAppEntry, openAppMenu } from './application-menu.mjs';

test('Windows settings send only explicit association actions and announce results', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows Hub renderer fixture' }));
  await page.goto('/tests/fixtures/hub.html?drag');
  await expect(appTrigger(page, 'settings')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.associations = [];
    bridge.invoke = async (cmd, args) => {
      if (cmd === 'video_editor' && args.action.kind === 'status') return {
        ok: true, supported_extensions: ['mp4'], cleanup_errors: [], result: { status: 'ready' },
      };
      if (cmd !== 'video_associations') return invoke(cmd, args);
      window.associations.push(cmd);
      if (window.associations.length === 1) {
        await new Promise(resolve => { window.finishRegistration = resolve; });
      }
      return ['requested', 'partial', 'failed'][window.associations.length - 1];
    };
  });
  await chooseAppPreference(page, 'settings', 'language', 'en');
  await openAppMenu(page, 'settings');
  await expect(appItem(page, 'video-associations')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await openAppEntry(page, 'tools', 'video-editor');
  const gear = page.locator('.video-settings > button');
  await gear.click();
  const dialog = page.locator('.video-settings-panel');
  await expect(dialog.getByRole('button')).toHaveCount(2);
  await dialog.getByRole('button').last().focus();
  await expect(dialog.getByRole('tooltip')).toContainText('MP4, M4V, MOV, MKV, WebM');
  if (process.env.VIDEO_EVIDENCE) await page.screenshot({ path: process.env.VIDEO_EVIDENCE + '/gear.png' });
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('tooltip')).toHaveCount(0);
  expect(await page.evaluate(() => window.associations)).toEqual([]);
  const action = dialog.getByRole('button').first();
  await action.click();
  await expect(action).toBeDisabled();
  await page.evaluate(() => window.finishRegistration());
  await expect(action).toBeEnabled();
  await expect(dialog.getByRole('status')).toHaveCount(0);
  for (const text of ['some changes', 'permissions']) {
    await action.click();
    await expect(dialog.getByRole('status')).toContainText(text);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(gear).toBeFocused();
  expect(await page.evaluate(() => window.associations)).toEqual(Array(3).fill('video_associations'));
});

test('no association controls outside native Windows', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' }));
  await page.goto('/tests/fixtures/hub.html?drag');
  await openAppMenu(page, 'settings');
  await expect(appItem(page, 'shortcuts')).toBeVisible();
  await expect(appItem(page, 'video-associations')).toHaveCount(0);
});
