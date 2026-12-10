import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { generatedFixture } from './generated-image-fixture.mjs';
import { drop } from './composer-drop.mjs';
import { quickField } from './quick-settings-actions.mjs';
import { chooseAppPreference } from './application-menu.mjs';

useRunnerTestSettings();

test('live Hub language and theme preserve Runner output, ownership, settings, controls and references', async ({ page }, testInfo) => {
  await transport(page, undefined, { clipboard: true, auto: true, ...generatedFixture() });
  await configure(page); await create(page);
  const id = await page.locator('.runner-row').first().getAttribute('data-runner-id');
  const target = await quickField(page, 'Project / Target').textContent();
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('draft /status 그대로');
  await drop(page, ['/fixture/image.png']);
  await expect(page.getByRole('button', { name: 'Open attachment image.png', exact: true })).toBeVisible();
  await expect(page.locator('.generated-images summary')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Verified generated image', exact: true })).toBeVisible();
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await expect(quickField(page, '프로젝트 / 대상')).toHaveText(target);
  await expect(page.getByRole('textbox', { name: 'Runner 지시문', exact: true })).toHaveValue('draft /status 그대로');
  await expect(page.getByRole('button', { name: '첨부 파일 image.png 열기', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: '검증된 생성 이미지', exact: true })).toBeVisible();
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await expect(page.locator('.xterm-scrollable-element')).toHaveCSS('background-color', 'rgb(17, 18, 20)');
  await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  expect(await page.locator('.runner-row').first().getAttribute('data-runner-id')).toBe(id);
  await testInfo.attach('live-runner-korean-black', { body: await page.screenshot(), contentType: 'image/png' });
});
