import { appItem, openAppMenu } from './application-menu.mjs';
import { drop } from './composer-attachments.mjs';
import { chooseQuick, expectQuickChoice, quickField, quickRoot, setQuickRoot } from './quick-settings-actions.mjs';

export function registerQuickSettingsLayout({ test, expect, transport, configure, create, generatedFixture }) {
  test('Quick Settings display a restored unavailable Run Mode without substituting a choice', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page);
    await expectQuickChoice(page, 'Model', 'm0');
    await page.evaluate(() => {
      const key = 'agent-runner-hub.preferences.v1', preferences = JSON.parse(localStorage.getItem(key));
      preferences.singleEntry.runMode = 'restored-unavailable-mode';
      localStorage.setItem(key, JSON.stringify(preferences));
    });
    await page.reload();
    await expect(quickField(page, 'Run Mode')).toHaveText('restored-unavailable-mode');
    await expectQuickChoice(page, 'Run Mode', 'Task Run');
    await expect(quickField(page, 'Run Mode')).toHaveText('restored-unavailable-mode');
  });

  test('Quick Settings retain Single Entry Root through mode changes and reload', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page);
    await expectQuickChoice(page, 'Model', 'm0');
    await chooseQuick(page, 'Run Mode', 'Direct Run');
    await setQuickRoot(page, 'C:/retained-root');
    await chooseQuick(page, 'Run Mode', 'Task Run');
    await expect(quickField(page, 'Direct / Pure Direct Root')).toHaveCount(0);
    await chooseQuick(page, 'Run Mode', 'Pure Direct Run');
    await expect(quickRoot(page)).toHaveValue('C:/retained-root');
    await setQuickRoot(page, 'C:/retained-root');
    await openAppMenu(page, 'runner');
    await expect(appItem(page, 'allocation')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(quickField(page, 'Direct / Pure Direct Root')).toHaveText('C:/retained-root');
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s =>
      s.feature?.config.requests ?? []).filter(r => r.operation.endsWith('.apply')))).toEqual([]);
  });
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
}
