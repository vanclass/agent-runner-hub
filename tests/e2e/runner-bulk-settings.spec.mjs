import { test, expect, useRunnerTestSettings, activePty } from './runner-test-setup.mjs';
import { restore, preferences, evidence, effects, tabId } from './quick-settings-fixture.mjs';
import { openAppMenu, appItem } from './application-menu.mjs';

useRunnerTestSettings();

async function open(page) {
  await openAppMenu(page, 'runner');
  const item = appItem(page, 'bulk-settings');
  await expect(item).toHaveText(/Change Runner settings in bulk…/);
  expect(await item.evaluate(node => node.previousElementSibling.matches('hr')
    && node.nextElementSibling.matches('hr')
    && node.nextElementSibling.nextElementSibling.dataset.menuItem === 'restart-standby')).toBe(true);
  await item.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('one-shot changes use per-session plans in parallel and isolate unavailable and failed targets', async ({ page }) => {
  await restore(page, [null, null, null, null], { startupConfig: {
    'pty-1': { holdOperation: 'session_config.apply' },
    'pty-2': { provider: 'claude' },
    'pty-3': { planStatus: 'invalid' },
  } });
  await expect.poll(async () => (await evidence(page)).length).toBe(5);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    for (const id of ['pty-1', 'pty-4']) {
      const s = f.sessions.get(id);
      s.feature.features.sessionConfig.independent_quick_settings = true;
      const config = s.feature.config, read = config.configuration.bind(config);
      if (id === 'pty-1') s.control.observation.execution.owned_execution_alive = true;
      config.configuration = () => ({ ...read(), setting_application: {
        model: 'next_execution', reasoning_effort: 'next_execution',
        service_tier: id === 'pty-4' ? 'unavailable' : 'next_execution',
      } });
      await f.publish(id, true);
    }
  });
  const dialog = await open(page);
  const select = dialog.locator('select');
  await select.nth(0).selectOption('codex');
  await expect(dialog.locator('summary')).toHaveText('Apply 4 · Exclude 0');
  const widths = await select.evaluateAll(nodes => nodes.map(node => node.offsetWidth));
  expect(widths[0]).toBe(widths[1]);
  const apply = dialog.locator('.bulk-apply');
  await expect(apply).toBeDisabled();
  const inspections = async () => (await evidence(page)).map(s =>
    s.config.filter(r => r.operation === 'session_config.inspect').length);
  const before = await inspections();
  await select.nth(1).selectOption('m2');
  await select.nth(2).selectOption('high');
  await select.nth(3).selectOption('fast');
  await dialog.locator('summary').click();
  await expect(dialog.locator('li')).toHaveCount(4);
  await expect(dialog.locator('ul')).toContainText('Standby Runner 1 · first');
  await expect(dialog.locator('ul')).not.toContainText('Saved 1');
  await expect(dialog.locator('summary')).toHaveText('Apply 3 · Exclude 1');
  expect(await inspections()).toEqual(before);
  await apply.click();
  await expect(dialog.locator('summary')).toContainText('Applying');
  await expect.poll(async () => (await evidence(page))[4].settings.service_tier).toBe('fast');
  const pending = await evidence(page);
  expect(pending[0].settings.service_tier).toBe('default');
  expect(pending.map(s => effects(s).length)).toEqual([2, 0, 1, 0, 2]);
  // Simulate an independent allocation while the modal still owns keyboard and pointer input.
  await page.locator('button.add-runner').evaluate(button => button.click());
  await expect.poll(async () => (await evidence(page)).length).toBe(6);
  expect(await activePty(page)).toBe('pty-5');
  await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.complete());
  await expect(dialog.locator('summary')).toHaveText('Succeeded 2 · Failed 1 · Excluded 1');
  await expect(dialog.locator('ul')).toContainText('CONFIG_MODEL_INVALID');
  const edit = { model: { id: 'm2', reasoning_effort: 'high' }, service_tier: 'fast' };
  for (const request of (await evidence(page)).flatMap(effects)) expect(request.desired).toEqual(edit);
  await expect.poll(async () => (await preferences(page)).runnerSelections[tabId(0)]?.model)
    .toMatchObject({ model: 'm2', reasoning_effort: 'high', service_tier: 'fast' });
  await dialog.getByRole('button', { name: 'Close' }).click();
  const entries = await evidence(page);
  expect(effects(entries[4])).toHaveLength(2);
  expect(entries[4].settings).toMatchObject(edit);
  expect(entries[5].settings).toMatchObject({ model: { id: 'm0', reasoning_effort: 'medium' }, service_tier: 'default' });
  expect(effects(entries[5])).toEqual([]);
});

test('model-only bulk edit leaves confirmation to Runner and keeps verified reservations', async ({ page }) => {
  await restore(page, [null], { startupConfig: { 'pty-1': { planStatus: 'confirmation_required' } } });
  const dialog = await open(page);
  await expect(dialog.locator('summary')).toHaveText('Apply 2 · Exclude 0');
  await page.evaluate(() => {
    window.__nativeFixture.sessions.get('pty-2').feature.config.modelReservation = {};
  });
  await dialog.locator('select').nth(1).selectOption('m2');
  await dialog.locator('.bulk-apply').click();
  await expect(dialog.locator('summary')).toHaveText('Succeeded 1 · Failed 1 · Excluded 0');
  await dialog.locator('summary').click();
  await expect(dialog.locator('ul')).toContainText('requires confirmation');
  const requests = (await evidence(page)).map(effects);
  expect(requests.map(list => list.length)).toEqual([1, 2]);
  for (const request of requests.flat()) expect(request.desired).toEqual({ model: { id: 'm2' } });
});

test('incompatible choices stay explicit and unknown applications are never counted as success', async ({ page }) => {
  await restore(page, [null], { startupConfig: {
    'pty-1': { applyOutcome: 'unknown' }, 'pty-2': { provider: 'claude' },
  } });
  const dialog = await open(page);
  const select = dialog.locator('select');
  await select.first().selectOption('codex');
  await select.nth(1).selectOption('m1');
  await select.nth(3).selectOption('fast');
  await expect(dialog.locator('.bulk-apply')).toBeDisabled();
  await dialog.locator('summary').click();
  await expect(dialog.locator('li')).toContainText('Unsupported selection');
  await select.nth(1).selectOption('');
  await dialog.locator('.bulk-apply').click();
  await expect(dialog.locator('summary')).toHaveText('Succeeded 0 · Failed 1 · Excluded 0');
  await expect(dialog.locator('small')).not.toBeEmpty();
  expect((await evidence(page)).flatMap(effects).map(request => request.desired))
    .toEqual([{ service_tier: 'fast' }, { service_tier: 'fast' }]);
});

test('provider filter and cancellation reset the draft, reasoning alone omits model and tier', async ({ page }) => {
  await restore(page, [null], { startupConfig: { 'pty-1': { provider: 'claude' } } });
  const dialog = await open(page);
  const select = dialog.locator('select');
  await select.first().selectOption('claude');
  await select.nth(3).selectOption('default');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
  await open(page);
  await select.first().selectOption('claude');
  expect(await select.evaluateAll(nodes => nodes.slice(1).map(node => node.value))).toEqual(['', '', '']);
  await select.nth(2).selectOption('high');
  await dialog.locator('.bulk-apply').click();
  await expect(dialog.locator('summary')).toHaveText('Succeeded 1 · Failed 0 · Excluded 0');
  const requests = (await evidence(page)).flatMap(effects);
  expect(requests.map(r => r.desired)).toEqual(Array(2).fill({ model: { reasoning_effort: 'high' } }));
});
