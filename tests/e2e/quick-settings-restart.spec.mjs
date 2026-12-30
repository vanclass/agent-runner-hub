import { test, expect, useRunnerTestSettings } from './runner-test-setup.mjs';
import { restore, evidence, effects, saved, runner } from './quick-settings-fixture.mjs';
import { chooseQuick, quickField } from './quick-settings-actions.mjs';
import { activeFixtureSession, tabAction } from './runner-tab-actions.mjs';
import { openAppEntry } from './application-menu.mjs';

useRunnerTestSettings();

async function replacement(page, index) {
  await runner(page, index).click();
  await expect.poll(() => activeFixtureSession(page)).not.toBe('pty-' + (index + 1));
  const id = await activeFixtureSession(page);
  return async () => (await evidence(page)).find(row => row.id === id);
}

test('individual restart restores confirmed choices before returning to work', async ({ page }) => {
  await restore(page, [saved('codex', 'second', 's2', { runMode: 'issue-run' })]);
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
  const [source] = await evidence(page);
  await page.locator('.runner-row .nav-row').press('F2');
  await page.locator('.rename-row input').fill('Issue settings');
  await page.locator('.rename-row input').press('Enter');
  await page.locator('textarea[data-instruction]').fill('keep this draft');
  await tabAction(page.locator('.runner-row'), 'ready');
  const read = await replacement(page, 0);
  await expect.poll(async () => (await read()).settings).toMatchObject(source.settings);
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
  await expect(quickField(page, 'Model')).toContainText('s2');
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('keep this draft');
  await expect(page.locator('.runner-name')).toHaveText('Issue settings');
  expect((await read()).work.filter(r => r.operation !== 'work.list')).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});

test('bulk restart keeps observed Direct roots separate including explicit clear', async ({ page }) => {
  const choices = [{ run_mode: 'direct-run', root: '/fixture/selected' }, { run_mode: 'pure-direct-run', root: '' }];
  await restore(page, [null, null], { startupConfig: {
    'pty-1': { current: choices[0] }, 'pty-2': { current: choices[1] },
    'pty-4': { current: { root: '/previous' } }, 'pty-5': { current: { root: '/previous' } },
  } });
  await runner(page, 0).click();
  await expect(quickField(page, 'Direct / Pure Direct Root')).toHaveText('/fixture/selected');
  await openAppEntry(page, 'runner', 'restart-all');
  for (const [index, choice] of choices.entries()) {
    const read = await replacement(page, index);
    await expect.poll(async () => (await read()).settings).toMatchObject(choice);
    await expect(quickField(page, 'Run Mode')).toHaveText(index ? 'Pure Direct Run' : 'Direct Run');
    expect(effects(await read()).every(r => !r.desired?.target)).toBe(true);
  }
});

test('unavailable Latest reports the setting and still restores mode and Project', async ({ page }) => {
  await restore(page, [saved('codex', 'first', 'Latest', { runMode: 'issue-run' })], {
    latest: true, startupConfig: { 'pty-1': { current: { target: 'project:Exact' } },
      'pty-3': { fault: 'latest-unavailable' } },
  });
  await runner(page, 0).click();
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  await tabAction(page.locator('.runner-row'), 'ready');
  const read = await replacement(page, 0);
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Could not restore Model' })).toBeVisible();
  await expect.poll(async () => (await read()).settings).toMatchObject({ run_mode: 'issue-run', target: 'project:Exact' });
  const plans = effects(await read()).filter(r => r.desired?.model && r.operation === 'session_config.plan');
  expect(plans.map(r => r.desired.model)).toEqual([
    { id: 'Latest', agent_id: 'codex', restore: true, reasoning_effort: 'high' },
  ]);
});

test('restart gates submission during provider-dependent application', async ({ page }) => {
  await restore(page, [saved('claude', 'first', 'm4', { runMode: 'task-run' })], {
    startupConfig: { 'pty-3': { holdOperation: 'session_config.apply' } },
  });
  await runner(page, 0).click();
  await expect(quickField(page, 'Model')).toContainText('m4');
  const [source] = await evidence(page);
  const draft = page.locator('textarea[data-instruction]');
  await draft.fill('never submit while pending');
  await tabAction(page.locator('.runner-row'), 'ready');
  const read = await replacement(page, 0);
  await expect.poll(async () => effects(await read()).map(r => r.operation)).toEqual([
    'session_config.select_provider', 'session_config.plan', 'session_config.apply',
  ]);
  await expect(page.locator('.runner-row .status-dot.starting')).toBeVisible();
  await draft.press('Enter');
  await page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get('pty-3').feature.config;
    config.holdOperation = '';
    config.complete();
  });
  await expect.poll(async () => (await read()).settings).toMatchObject(source.settings);
  await expect(page.locator('.runner-row .status-dot.idle')).toBeVisible();
  await expect(draft).toHaveValue('never submit while pending');
  expect((await read()).work.filter(r => r.operation !== 'work.list')).toEqual([]);
});

test('confirmed empty preferences skip observed tuning and uncertain Target is never retried', async ({ page }) => {
  const providerPreferences = { codex: { accountIdentity: null, model: null } };
  await restore(page, [{ provider: 'codex', providerPreferences }], { startupConfig: {
    'pty-1': { current: { target: 'project:Exact', model: { id: 'm2', reasoning_effort: 'high' } } },
    'pty-3': { fault: 'copy-unavailable' },
  } });
  await runner(page, 0).click();
  await expect(quickField(page, 'Model')).toContainText('m2');
  await tabAction(page.locator('.runner-row'), 'ready');
  const read = await replacement(page, 0);
  const failure = page.locator('.runner-output-diagnostic').filter({ hasText: 'Could not restore Project / Target' });
  await expect(failure).toContainText('next action');
  expect(effects(await read()).map(r => r.desired)).toEqual([{ target: 'project:Exact' }, { target: 'project:Exact' }]);
  await expect(quickField(page, 'Model')).toContainText('m0');
});
