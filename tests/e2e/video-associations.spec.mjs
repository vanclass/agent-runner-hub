import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { appItem, appTrigger, chooseAppPreference, openAppEntry, openAppMenu } from './application-menu.mjs';

test('Windows settings send only explicit association actions and announce results', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows NT 10.0; Win64; x64' }));
  await page.goto('/tests/fixtures/hub.html?drag');
  await expect(appTrigger(page, 'settings')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.associations = [];
    bridge.invoke = async (cmd, args) => {
      if (cmd !== 'video_associations') return invoke(cmd, args);
      window.associations.push(args);
      if (window.associations.length === 1) {
        await new Promise(resolve => { window.finishRegistration = resolve; });
      }
      return ['registered', 'requested', 'partial', 'removed', 'failed'][window.associations.length - 1];
    };
  });
  await chooseAppPreference(page, 'settings', 'language', 'en');
  await openAppEntry(page, 'settings', 'video-associations');
  const dialog = page.getByRole('dialog', { name: 'Video Editor file associations' });
  await expect(dialog).toContainText('MP4, M4V, MOV, MKV and WebM');
  expect(await page.evaluate(() => window.associations)).toEqual([]);
  for (const [name, text] of [['Register or refresh', 'is registered'], ['Open Windows Default Apps', 'Requested'],
    ['Unregister Video Editor', 'some changes'], ['Unregister Video Editor', 'removed'], ['Register or refresh', 'permissions']]) {
    await dialog.getByRole('button', { name, exact: true }).click();
    if (text === 'is registered') {
      await expect(dialog.getByRole('status')).toContainText('Contacting Windows');
      await expect(dialog.getByRole('button', { name })).toBeFocused();
      await page.keyboard.press('Enter');
      await page.evaluate(() => window.finishRegistration());
    }
    await expect(dialog.getByRole('status')).toContainText(text);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await openAppEntry(page, 'settings', 'video-associations');
  await expect(page.getByRole('button', { name: '등록 또는 갱신' })).toBeVisible();
  expect(await page.evaluate(() => window.associations)).toEqual(
    ['register', 'settings', 'unregister', 'unregister', 'register'].map(action => ({ action })));
});

test('no association controls outside native Windows', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' }));
  await page.goto('/tests/fixtures/hub.html?drag');
  await openAppMenu(page, 'settings');
  await expect(appItem(page, 'shortcuts')).toBeVisible();
  await expect(appItem(page, 'video-associations')).toHaveCount(0);
});
