import { appItem, openAppMenu } from './application-menu.mjs';
import { drop } from './composer-attachments.mjs';

export function registerQuickSettingsLayout({ test, expect, transport, configure, create, generatedFixture }) {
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
