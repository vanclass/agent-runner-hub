import { expect } from '@playwright/test';

export const quickBar = page => page.locator('.runner-quick-settings');
export const quickField = (page, field) => quickBar(page).locator(
  `.quick-grid button[aria-label^="${field} · "], .quick-grid button[aria-label="${field}"]`);
export const quickMenu = page => quickBar(page).getByRole('dialog');
export const quickRoot = page => quickMenu(page).getByRole('textbox');

export async function chooseQuick(page, field, choice) {
  const trigger = quickField(page, field);
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  const option = quickMenu(page).getByRole('button', { name: choice, exact: true });
  if (await option.getAttribute('aria-current') === 'true') await page.keyboard.press('Escape');
  else await option.click();
}

export async function expectQuickChoice(page, field, choice) {
  await quickField(page, field).click();
  await expect(quickMenu(page).getByRole('button', { name: choice, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
}

export async function setQuickRoot(page, root) {
  await quickRoot(page).fill(root);
  await quickMenu(page).locator('button[type=submit]').click();
}
