import { chooseAppPreference } from './application-menu.mjs';
import { expect } from './runner-test-setup.mjs';

export async function assignedEntry(page) {
  await expect(page.getByRole('main', { name: 'Runner workspace', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
}

export async function entry(page, text = '/status') {
  await page.evaluate(() => { for (const { control } of window.__nativeFixture.sessions.values()) {
    const s = control.observation?.selection;
    if (!s) continue;
    s.next_model = s.model; s.next_reasoning_effort = s.reasoning_effort; s.next_service_tier = s.service_tier;
  } });
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await chooseAppPreference(page, 'runner', 'allocation', 'reuse-idle');
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).fill(text);
}
