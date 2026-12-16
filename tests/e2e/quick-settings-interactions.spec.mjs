import { test, expect, useRunnerTestSettings, transport, configure } from './runner-test-setup.mjs';
import { chooseQuick, quickBar, quickField, quickMenu } from './quick-settings-actions.mjs';
import { project, saved, preferences, runner, restore, evidence, effects, setup } from './quick-settings-fixture.mjs';

useRunnerTestSettings();

test('Single Entry forwards exact Task Run text without applying historical settings', async ({ page }) => {
  const singleEntry = saved('codex', 'second', 's2', { target: project, runMode: 'task-run' });
  await restore(page, [null], { singleEntry });
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const instruction = 'Goal\nKeep this instruction unchanged';
  const input = page.locator('textarea[data-instruction]');
  await input.fill(instruction);
  await input.press('Enter');
  await expect.poll(async () => (await evidence(page)).flatMap(e => e.work
    .filter(r => r.operation === 'work.submit').map(r => r.instruction))).toEqual([instruction]);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
});

test('Runner Target release is rendered and the next Project instruction goes to Runner unchanged', async ({ page }) => {
  const workspace = { binding_state: 'bound', owner: 'Workspace', project: 'agent-workspace' };
  await restore(page, [{ target: workspace }]);
  await runner(page, 0).click();
  const first = 'Target\nOwner: Workspace\nProject: agent-workspace\n\nGoal\nFirst Task Run';
  const second = 'Target\nOwner: Project\nProject: Exact\nReasoning: high\n\nGoal\nSecond Task Run';
  const input = page.locator('textarea[data-instruction]');
  const submitted = async () => (await evidence(page))[0].work.filter(r => r.operation === 'work.submit');
  await expect(quickField(page, 'Project / Target')).toHaveText('Workspace');
  await input.fill(first);
  await input.press('Enter');
  await expect.poll(async () => (await submitted()).map(r => r.instruction)).toEqual([first]);
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    const { feature } = fixture.sessions.get('pty-1');
    feature.mode = 'succeeded';
    feature.config.current.target = '';
    await fixture.publish('pty-1', true);
  });
  await expect(quickField(page, 'Project / Target')).toHaveText('—');
  await input.fill(second);
  await input.press('Enter');
  await expect.poll(async () => (await submitted()).map(r => r.instruction)).toEqual([first, second]);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});

for (const confirm of [false, true]) test(`Runner Quick Settings ${confirm ? 'confirm' : 'cancel'} Target release`, async ({ page }) => {
  await setup(page, true, { quickAccept: true });
  await chooseQuick(page, 'Project / Target', 'Exact');
  const id = await page.evaluate(() => window.__quickSession);
  const before = effects((await evidence(page)).find(entry => entry.id === id));
  const field = quickField(page, 'Project / Target');
  await page.evaluate(async ({ id, confirm }) => {
    const fixture = window.__nativeFixture;
    const { control } = fixture.sessions.get(id);
    if (!confirm) control.features.sessionConfig.operations = control.features.sessionConfig.operations
      .filter(operation => operation !== 'session_config.apply');
    const clear = control.observation.commands.find(command => command.text === '/clear');
    clear.enabled = false;
    clear.disabled_reason = 'Earlier command projection';
    await fixture.publish(id);
  }, { id, confirm });
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Retain this draft');
  await field.click();
  const unset = quickMenu(page).getByRole('button', { name: '—', exact: true });
  await expect(unset).toHaveAttribute('aria-current', 'false');
  await expect(unset).not.toHaveAttribute('aria-description');
  await expect(unset.locator('small')).toHaveCount(0);
  await expect(quickMenu(page)).not.toContainText('/clear');
  await unset.click();
  await expect(input).toHaveValue('');
  await expect(page.locator('.quick-interaction, .quick-feedback')).toHaveCount(0);
  expect(Object.values((await preferences(page))?.runnerSelections ?? {}).every(value => !value.target)).toBe(true);
  if (confirm) await input.fill('1');
  await input.press(confirm ? 'Enter' : 'Escape');
  await expect(input).toHaveValue('Retain this draft');
  await expect(field).toHaveAttribute('aria-disabled', 'false');
  await expect(field).toHaveText(confirm ? '—' : /Exact/);
  await field.click();
  await expect(unset).toHaveAttribute('aria-current', String(confirm));
  if (confirm) await unset.click();
  await expect(input).toHaveValue('Retain this draft');
  expect(Object.values((await preferences(page))?.runnerSelections ?? {}).every(value => !value.target)).toBe(true);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id, command: '/clear' }]);
  expect(effects((await evidence(page)).find(entry => entry.id === id))).toEqual(before);
  if (confirm) {
    await chooseQuick(page, 'Project / Target', 'Exact');
    await expect(field).toHaveText(/Exact/);
  }
});

test('selecting a cold Provider in Single Entry leaves pooled Runners unchanged', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true });
  await configure(page);
  const provider = quickField(page, 'Provider');
  const mode = quickField(page, 'Run Mode');
  await expect(quickBar(page).locator('.quick-grid > button')).toHaveCount(7);
  await expect(provider).toHaveText('Provider · —');
  await expect(mode).toHaveText('Run Mode · —');
  const before = (await evidence(page)).map(({ id, settings }) => ({ id, settings }));
  expect(before.length).toBeGreaterThan(0);
  await provider.click();
  const menu = quickMenu(page);
  await expect(menu.locator('.quick-option-label')).toHaveText(['—', 'Codex', 'Claude']);
  const codexIcon = menu.locator('.provider-icon[data-provider="codex"]');
  await expect(codexIcon).toHaveCSS('mask-image', /codex-knot.*\.png/);
  await expect(menu.locator('svg.provider-icon[data-provider="claude"]')).toBeVisible();
  await menu.getByRole('button', { name: 'Claude', exact: true }).click();
  await expect(provider).toHaveText('Claude');
  await expect(provider).toBeFocused();
  await quickField(page, 'Account').click();
  await expect(menu.locator('.quick-option-label')).toHaveText(['—']);
  await expect(menu.locator('.provider-icon')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await provider.click();
  await expect(menu.getByRole('button', { name: 'Claude', exact: true })).toHaveAttribute('aria-current', 'true');
  await menu.getByRole('button', { name: '—', exact: true }).click();
  await expect(provider).toHaveText('Provider · —');
  await mode.click();
  await expect(menu.locator('.quick-option-label')).toHaveText(
    ['—', 'Pure Direct Run', 'Direct Run', 'Task Run', 'Issue Run', 'Subagent Run']);
  await menu.getByRole('button', { name: 'Issue Run', exact: true }).click();
  await expect(mode).toHaveText('Issue Run');
  await expect(mode).toBeFocused();
  expect((await preferences(page)).singleEntry).toMatchObject({ runMode: 'issue-run' });
  await mode.click();
  await menu.getByRole('button', { name: '—', exact: true }).click();
  await expect(mode).toHaveText('Run Mode · —');
  const after = await evidence(page);
  expect(after.map(({ id, settings }) => ({ id, settings }))).toEqual(before);
  expect(after.flatMap(effects)).toEqual([]);
  expect(after.flatMap(entry => entry.config).filter(request => request.account?.agent_id === 'claude')).toEqual([]);
});

test('Runner submission leaves externally observed settings in force when saved settings differ', async ({ page }) => {
  await setup(page);
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await chooseQuick(page, 'Model', 'm2');
  await expect(quickField(page, 'Model')).toHaveText('m2');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, id = window.__quickSession;
    fixture.sessions.get(id).feature.config.current.model = { id: 'm0', reasoning_effort: 'medium' };
    await fixture.publish(id, true);
  });
  await expect(quickField(page, 'Model')).toHaveText('m0');
  const stored = Object.values((await preferences(page)).runnerSelections);
  expect(stored[0].model.model).toBe('m2');
  const before = effects((await evidence(page))[0]).filter(request => request.operation === 'session_config.apply');
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Use the observed settings.');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  const [owner] = await evidence(page);
  expect(owner.settings.model.id).toBe('m0');
  expect(effects(owner).filter(request => request.operation === 'session_config.apply')).toEqual(before);
  expect(owner.work.filter(request => request.operation === 'work.submit')).toHaveLength(1);
});

test('Runner Quick Settings Activity stays stable through a second Fast change', async ({ page }) => {
  const bar = await setup(page);
  const activity = page.locator('.hub-activity');
  const progress = 'Hub Processing the settings change…';
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'true');
  await expect(activity).toBeEmpty();

  await activity.evaluate(node => {
    window.__activityMessages = [];
    new MutationObserver(() => {
      const message = node.textContent.trim();
      if (message !== window.__activityMessages.at(-1)) window.__activityMessages.push(message);
    }).observe(node, { childList: true, characterData: true, subtree: true });
    window.__nativeFixture.sessions.get(window.__quickSession).feature.config.holdOperation = 'session_config.plan';
  });
  const latestReceipt = () => page.evaluate(() =>
    window.__nativeFixture.sessions.get(window.__quickSession).feature.features.results
      .filter(result => ['session_config.plan', 'session_config.apply'].includes(result.operation)).at(-1));

  await chooseQuick(page, 'Fast Mode', 'Default');
  await expect.poll(latestReceipt).toMatchObject({ operation: 'session_config.plan', phase: 'queued' });
  await expect(activity).toHaveText(progress);
  await page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
    config.holdOperation = 'session_config.apply';
    config.complete();
  });
  await expect.poll(latestReceipt).toMatchObject({ operation: 'session_config.apply', phase: 'queued' });
  await expect(activity).toHaveText(progress);
  await page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
    config.holdOperation = '';
    config.complete();
  });
  await expect(activity).toBeEmpty();
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'false');
  expect(await latestReceipt()).toMatchObject({ operation: 'session_config.apply', phase: 'completed',
    reply: { apply_status: 'applied' } });
  expect(await page.evaluate(() => window.__activityMessages)).toEqual([progress, '']);
  await quickField(page, 'Provider').click();
  await quickMenu(page).getByRole('button', { name: 'Codex', exact: true }).click();
  await expect(activity).toBeEmpty();
  expect(await latestReceipt()).toMatchObject({ operation: 'session_config.apply', phase: 'completed',
    reply: { apply_status: 'applied' } });
});
