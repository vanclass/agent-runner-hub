import { test, expect, useRunnerTestSettings } from './runner-test-setup.mjs';
import { chooseQuick, quickBar, quickField, expectQuickChoice, quickMenu } from './quick-settings-actions.mjs';
import { openAppEntry } from './application-menu.mjs';
import { tabId, project, saved, preferences, runner, restore, evidence, effects } from './quick-settings-fixture.mjs';

useRunnerTestSettings();

const updatedModels = [
  { id: 'm0', reasoning_efforts: ['medium'], service_tiers: ['default'] },
  { id: 'added', reasoning_efforts: ['high'], service_tiers: ['default', 'fast'] },
];

test('legacy Product modes remain recognizable on tabs and stay out of new mode choices', async ({ page }) => {
  await restore(page, [null], { singleEntry: { runMode: 'design-run' }, design: {}, brief: true });
  const mode = quickField(page, 'Run Mode');
  await expect(mode).not.toContainText('Design Run');
  await mode.click();
  await expect(quickMenu(page)).not.toContainText(/Design Run|Art Run/);
  await page.keyboard.press('Escape');
  await runner(page, 0).click();
  for (const [value, label] of [['design-run', 'Design Run'], ['art-run', 'Art Run']]) {
    await page.evaluate(async value => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get('pty-1').feature.config.current.run_mode = value;
      await fixture.publish('pty-1', true);
    }, value);
    await expect(mode).toHaveText(label);
    await mode.click();
    await expect(quickMenu(page)).not.toContainText(/Design Run|Art Run/);
    await page.keyboard.press('Escape');
  }
});

test('future mode survives cold restoration, external activation and reconnect until explicit recovery', async ({ page }) => {
  const future = { runMode: 'future-run' };
  await restore(page, [future], { singleEntry: future, startupConfig: { 'pty-1': {
    modes: ['issue-run', 'future-run', 'direct-run', 'task-run'],
  } } });
  await expect(quickField(page, 'Run Mode')).toContainText('future-run');
  const entry = page.getByRole('textbox', { name: 'Single Entry instructions' });
  await entry.fill('preserve unsupported request');
  await entry.press('Enter');
  await expect(entry).toHaveValue('preserve unsupported request');
  await runner(page, 0).click();
  const mode = quickField(page, 'Run Mode');
  await expect(mode).toHaveText('Task Run');
  const draft = page.locator('textarea[data-instruction]');
  await draft.fill('retain through reconnect');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').feature.config.current.run_mode = 'future-run';
    await f.publish('pty-1', true);
  });
  for (const reconnect of [false, true]) {
    if (reconnect) await page.evaluate(async () => {
      const f = window.__nativeFixture, s = f.sessions.get('pty-1');
      s.control.state = 'connecting';
      await f.publish('pty-1', true);
      s.control.state = 'ready';
      s.control.presentationGeneration++;
      await f.publish('pty-1', true);
    });
    await expect(mode).toContainText('future-run');
    await expect(mode).toHaveAccessibleDescription('This version of Hub does not support this run mode.');
    await expect(mode).toBeEnabled();
    await expect(draft).toHaveValue('retain through reconnect');
    await expect(page.locator('.xterm-rows')).toContainText('pty-1:');
    await expect(page.getByRole('button', { name: 'Recover', exact: true })).toHaveCount(0);
    await expect(page.locator('.runner-output-diagnostic').filter({ hasText: /identity|terminated/i })).toHaveCount(0);
    expect((await evidence(page)).flatMap(effects)).toEqual([]);
    expect((await preferences(page)).runnerSelections[tabId(0)]).toMatchObject(future);
  }
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await expect(mode).toHaveText('Issue Run');
  expect((await evidence(page)).flatMap(effects).map(r => r.operation)).toEqual(['session_config.plan', 'session_config.apply']);
});


test('same-account tabs keep separate inventories when one runtime reconnects', async ({ page }) => {
  const named = display_name => updatedModels.map(m => m.id === 'm0' ? { ...m, display_name } : m);
  const refreshed = 'Codex with a very long refreshed name for compact windows';
  await restore(page, [null, null], { singleEntry: { provider: 'codex' },
    startupConfig: { 'pty-2': { models: [...named('Original Codex').slice(0, 1),
      { ...updatedModels[1], id: 'm4' }] } } });
  for (const index of [0, 1]) {
    await runner(page, index).click();
    await expectQuickChoice(page, 'Model', 'm4');
  }
  await expect(quickField(page, 'Model')).toHaveText('Original Codex');
  await page.setViewportSize({ width: 800, height: 650 });
  await page.evaluate(async models => {
    const f = window.__nativeFixture, session = f.sessions.get('pty-2');
    session.control.state = 'connecting';
    await f.publish('pty-2', true);
    session.feature.config.models = () => models;
    session.control.state = 'ready';
    session.control.presentationGeneration++;
    await f.publish('pty-2', true);
  }, named(refreshed));
  const button = quickField(page, 'Model');
  await expect(button).toHaveAccessibleName('Model · ' + refreshed);
  await expect(button).toHaveAttribute('title', 'Model · ' + refreshed);
  expect(await button.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis')).toBe(true);
  await expectQuickChoice(page, 'Model', 'added');
  await page.locator('.single-entry').click();
  await expectQuickChoice(page, 'Model', 'added');
  await runner(page, 0).click();
  await quickField(page, 'Model').click();
  await expect(quickMenu(page).getByRole('button', { name: 'm4' })).toBeVisible();
  await expect(quickMenu(page).getByRole('button', { name: 'added' })).toHaveCount(0);
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
});

test('Runner restart replaces visible models on both surfaces without restarting Hub', async ({ page }) => {
  await restore(page, [null], { startupConfig: {
    'pty-3': { models: updatedModels }, 'pty-4': { models: updatedModels },
  }, singleEntry: { provider: 'codex', runMode: 'task-run',
    execution: { account: { agent_id: 'codex', profile_name: 'first' }, modelProvider: 'codex', model: 'm0' } } });
  await runner(page, 0).click();
  await expectQuickChoice(page, 'Model', 'm4');
  await page.locator('.single-entry').click();
  await expectQuickChoice(page, 'Model', 'm4');
  await openAppEntry(page, 'runner', 'restart-all');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed.includes('pty-1'))).toBe(true);
  await runner(page, 0).click();
  for (const entry of [false, true]) {
    if (entry) await page.locator('.single-entry').click();
    await quickField(page, 'Model').click();
    await expect(quickMenu(page).getByRole('button', { name: 'added' })).toBeEnabled();
    await expect(quickMenu(page).getByRole('button', { name: 'm4' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(quickField(page, 'Model')).toHaveText('m0');
    for (const [field, kept, removed] of [['Reasoning effort', 'medium', 'high'], ['Fast Mode', 'Default', 'Fast on']]) {
      await quickField(page, field).click();
      await expect(quickMenu(page).getByRole('button', { name: kept, exact: true })).toBeVisible();
      await expect(quickMenu(page).getByRole('button', { name: removed })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
  }
  expect((await evidence(page)).flatMap(effects)).toEqual([]);
  await chooseQuick(page, 'Model', 'added');
  await expect(quickField(page, 'Model')).toHaveText('added');
  await runner(page, 0).click();
  await chooseQuick(page, 'Model', 'added');
  await expect(quickField(page, 'Model')).toHaveText('added');
});

test('startup restores non-Target settings and leaves Runner Target observations in force', async ({ page }) => {
  const workspace = { binding_state: 'bound', owner: 'Workspace', project: '' };
  const unbound = { binding_state: 'unset', owner: '', project: '' };
  const singleEntry = { target: workspace, runMode: 'task-run' };
  const first = saved('codex', 'first', 'm2', { target: workspace, runMode: 'direct-run', root: '/fixture/root' });
  const second = saved('codex', 'first', 'm2', { target: project, runMode: 'issue-run' });
  const verified = target => ({ target, runMode: 'task-run', workflowKind: '' });
  await restore(page, [first, second, null, { target: project }], { singleEntry,
    startupConfig: { 'pty-2': { current: { target: '' } } } },
    [], [verified(project), verified(unbound), verified(project)]);
  await expect.poll(async () => (await evidence(page)).slice(0, 2).map(e => e.settings.run_mode))
    .toEqual(['direct-run', 'issue-run']);
  expect((await evidence(page)).slice(0, 4).map(e => e.settings.target)).toEqual(['workspace', '', 'workspace', 'workspace']);
  expect((await evidence(page)).flatMap(effects).every(r => !Object.hasOwn(r.desired ?? {}, 'target'))).toBe(true);
  const [bound, cleared] = await evidence(page);
  expect(bound.settings).toMatchObject({ account: first.accountIdentity, model: { id: 'm2' },
    run_mode: 'direct-run', root: '/fixture/root' });
  expect(cleared.settings).toMatchObject({ account: second.accountIdentity, model: { id: 'm2' }, run_mode: 'issue-run' });
  expect(effects(cleared).find(r => r.operation === 'session_config.plan')?.desired).not.toHaveProperty('target');
  expect((await preferences(page)).singleEntry).toEqual(singleEntry);
  expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(first);
});

test('restart restores requested Latest even when the concrete execution uses low', async ({ page }) => {
  const model = { agent_id: 'codex', model: 'Latest', reasoning_effort: 'max', service_tier: 'default' };
  await restore(page, [{ provider: 'codex', model }], { latest: true });
  const request = { agent_id: 'codex', id: 'Latest', reasoning_effort: 'max', restore: true };
  for (const restart of [false, true]) {
    if (restart) {
      await page.evaluate(() => sessionStorage.setItem('replacementCatalog', 'yes'));
      await page.reload();
    }
    await runner(page, 0).click();
    await expect(quickField(page, 'Model')).toHaveText(restart ? 'fixture-replacement' : 'fixture-concrete');
    await expect(quickField(page, 'Reasoning effort')).toHaveText(restart ? 'low' : 'max');
    expect((await preferences(page)).runnerSelections[tabId(0)].model).toEqual(model);
    expect(effects((await evidence(page))[0]).map(r => r.desired.model)).toEqual(
      [request, request]);
  }
});

test('Latest apply failure reports the outcome once and retains the saved request', async ({ page }) => {
  const model = { agent_id: 'codex', model: 'Latest', reasoning_effort: 'max', service_tier: 'default' };
  await restore(page, [{ model }], { latest: true, startupConfig: { 'pty-1': { applyOutcome: 'failed' } } });
  await runner(page, 0).click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('The change failed');
  const [entry] = await evidence(page);
  expect(effects(entry).map(r => r.operation)).toEqual(['session_config.plan', 'session_config.apply']);
  expect(entry.settings.model.id).toBe('m0');
  expect((await preferences(page)).runnerSelections[tabId(0)].model).toEqual(model);
});

test('matching Latest skips replay for Fast but replays with a changed Account', async ({ page }) => {
  const model = { agent_id: 'codex', model: 'Latest', reasoning_effort: 'max', service_tier: 'fast' };
  const current = { model: { id: 'Latest', reasoning_effort: 'max' } };
  const accountIdentity = { agent_id: 'codex', profile_name: 'second' };
  await restore(page, [{ model }, { model, accountIdentity }], { latest: true, lowOnly: true,
    startupConfig: { 'pty-1': { current }, 'pty-2': { current } } });
  await expect.poll(async () => (await evidence(page)).slice(0, 2).map(s => s.settings.service_tier))
    .toEqual(['fast', 'fast']);
  const [first, second] = await evidence(page);
  expect(effects(first).map(r => r.desired)).toEqual(Array(2).fill({ service_tier: 'fast' }));
  expect(effects(second).map(r => r.desired)).toEqual(Array(2).fill({
    account: accountIdentity, service_tier: 'fast',
    model: { agent_id: 'codex', id: 'Latest', reasoning_effort: 'max', restore: true },
  }));
});

for (const supported of [true, false]) test('Latest restoration reports ' + (supported ? 'catalog failure' : 'missing capability'),
  async ({ page }) => {
    const model = { agent_id: 'codex', model: 'Latest', reasoning_effort: 'max', service_tier: 'default' };
    await restore(page, [{ provider: 'codex', model }], { latest: true, latestRestore: supported,
      startupConfig: { 'pty-1': { fault: 'latest-unavailable' } } });
    await runner(page, 0).click();
    await expect(page.locator('.runner-output-diagnostic')).toContainText(supported
      ? 'Check the destination Account' : 'cannot restore saved Latest');
    expect(effects((await evidence(page))[0]).map(r => r.operation)).toEqual(supported ? ['session_config.plan'] : []);
    expect((await preferences(page)).runnerSelections[tabId(0)].model).toEqual(model);
  });

test('startup restores a model change with incomplete options and ignores saved Target', async ({ page }) => {
  const matching = { model: { agent_id: 'codex', model: 'm0', reasoning_effort: 'medium', service_tier: 'default' } };
  const changed = saved('codex', 'first', 'm2', { target: project });
  await restore(page, [matching, changed], { startupConfig: {
    'pty-1': { fault: 'missing' }, 'pty-2': { fault: 'missing' },
  } });
  for (const [index, model] of ['m0', 'm2'].entries()) {
    await runner(page, index).click();
    await expect(quickField(page, 'Model')).toHaveText(model);
    await expect(quickBar(page).getByRole('status')).toHaveCount(0);
  }
  const [first, second] = await evidence(page);
  expect(effects(first)).toEqual([]);
  expect(effects(second).map(r => r.operation)).toEqual(['session_config.plan', 'session_config.apply']);
  expect(second.settings).toMatchObject({ target: 'workspace', model: { id: 'm2', reasoning_effort: 'high' }, service_tier: 'fast' });
  expect((await preferences(page)).runnerSelections).toEqual({ [tabId(0)]: matching, [tabId(1)]: changed });
});

for (const combined of [false, true]) test(`startup restoration accepts confirmed ${combined ? 'target and model' : 'model'} absent from options`, async ({ page }) => {
  const requested = saved('codex', 'first', 'retained-model', combined ? { target: project } : {});
  await restore(page, [requested], { startupConfig: { 'pty-1': { omitTargets: combined, current: {
    model: { id: 'retained-model', reasoning_effort: 'high' }, service_tier: 'fast',
    ...(combined && { target: 'project:Exact' }),
  } } } });
  await runner(page, 0).click();
  await expect(quickField(page, 'Model')).toHaveText('retained-model');
  await expect(quickBar(page).getByRole('status')).toHaveCount(0);
  expect(effects((await evidence(page))[0])).toEqual([]);
  expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(requested);
});

test('startup restoration keeps saved settings without warnings as Runner publishes changes', async ({ page }) => {
  const requested = saved('codex', 'first', 'm2', { target: project });
  await restore(page, [requested], { startupConfig: { 'pty-1': { planStatus: 'invalid' } } });
  await runner(page, 0).click();
  await expect.poll(async () => effects((await evidence(page))[0]).length).toBe(1);
  await expect(quickBar(page).getByRole('status')).toHaveCount(0);
  expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(requested);
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').feature.config.current.model = { id: 'm2', reasoning_effort: 'high' };
    await fixture.publish('pty-1', true);
  });
  await expect(quickBar(page).getByRole('status')).toHaveCount(0);
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    Object.assign(fixture.sessions.get('pty-1').feature.config.current, { target: 'project:Exact', service_tier: 'fast' });
    await fixture.publish('pty-1', true);
  });
  await expect(quickField(page, 'Model')).toHaveText('m2');
  await expect(quickBar(page).getByRole('status')).toHaveCount(0);
  await expect(page.locator('.hub-activity')).not.toContainText('rejected');
  expect(effects((await evidence(page))[0]).map(r => r.operation)).toEqual(['session_config.plan']);
  expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(requested);
});

test('Quick Settings applies the requested model after a silent startup rejection', async ({ page }) => {
  const requested = saved('codex', 'first', 'm2', {
    model: { agent_id: 'codex', model: 'm2', reasoning_effort: 'medium', service_tier: 'default' },
  });
  await restore(page, [requested], { startupConfig: { 'pty-1': { planStatus: 'invalid' } } });
  await runner(page, 0).click();
  await expect.poll(async () => effects((await evidence(page))[0]).length).toBe(1);
  await expect(quickBar(page).getByRole('status')).toHaveCount(0);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.config.planStatus = 'ready'; });
  await chooseQuick(page, 'Model', 'm2');
  await expect(quickField(page, 'Model')).toHaveText('m2');
  await expect(quickBar(page).getByRole('status')).toHaveCount(0);
  expect(effects((await evidence(page))[0]).map(r => r.operation))
    .toEqual(['session_config.plan', 'session_config.plan', 'session_config.apply']);
  expect((await preferences(page)).runnerSelections[tabId(0)]).toMatchObject(requested);
});

test('startup restoration applies each saved Provider and configuration on its own Runner', async ({ page }) => {
  const first = saved('codex', 'first', 'm2', { runMode: 'issue-run', target: project });
  const legacy = saved('codex', 'second', 's2', { runMode: 'pure-direct-run', root: 'D:/Explicit Root' });
  delete legacy.provider;
  const third = saved('claude', 'first', 'm4', { runMode: 'task-run' });
  const matching = saved('codex', 'first', 'm0', { runMode: 'task-run',
    model: { agent_id: 'codex', model: 'm0', reasoning_effort: 'medium', service_tier: 'default' } });
  await restore(page, [first, legacy, third, null, matching], {
    startupConfig: { 'pty-1': { provider: 'claude' }, 'pty-2': { provider: 'claude' } },
  }, [], [{ runMode: 'issue-run', target: project, workflowKind: '' }]);

  const verify = async () => {
    await expect.poll(async () => (await evidence(page)).slice(0, 5).map(({ settings }) => settings)).toEqual([
      { target: 'workspace', account: first.accountIdentity, model: { id: 'm2', reasoning_effort: 'high' },
        service_tier: 'fast', run_mode: 'issue-run', root: '' },
      { target: 'workspace', account: legacy.accountIdentity, model: { id: 's2', reasoning_effort: 'high' },
        service_tier: 'fast', run_mode: 'pure-direct-run', root: 'D:/Explicit Root' },
      { target: 'workspace', account: third.accountIdentity, model: { id: 'm4', reasoning_effort: 'high' },
        service_tier: 'fast', run_mode: 'task-run', root: '' },
      { target: 'workspace', account: first.accountIdentity, model: { id: 'm0', reasoning_effort: 'medium' },
        service_tier: 'default', run_mode: 'task-run', root: '' },
      { target: 'workspace', account: first.accountIdentity, model: { id: 'm0', reasoning_effort: 'medium' },
        service_tier: 'default', run_mode: 'task-run', root: '' },
    ]);
    const entries = await evidence(page);
    for (const entry of entries)
      expect(entry.config.filter(r => r.operation === 'session_config.providers')).toHaveLength(1);
    expect(entries.slice(0, 5).map(e => effects(e).map(r => r.operation))).toEqual([
      ['session_config.select_provider', 'session_config.plan', 'session_config.apply'],
      ['session_config.select_provider', 'session_config.plan', 'session_config.apply'],
      ['session_config.select_provider', 'session_config.plan', 'session_config.apply'],
      [],
      [],
    ]);
    expect(entries[1].config.find(r => r.operation === 'session_config.plan').desired.account).toEqual(legacy.accountIdentity);
    expect(entries[2].config.find(r => r.operation === 'session_config.plan').desired.run_mode).toBeUndefined();
    expect(entries.flatMap(e => e.work).some(r => r.operation === 'work.submit')).toBe(false);
  };
  await verify();
  expect((await preferences(page)).runnerSelections[tabId(1)]).toEqual(legacy);
  await runner(page, 2).click();
  await page.evaluate(async () => {
    for (const id of window.__nativeFixture.sessions.keys()) await window.__nativeFixture.publish(id, true);
  });
  await verify();
  await page.reload();
  await verify();
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    const config = fixture.sessions.get('pty-1').feature.config.current;
    config.run_mode = 'task-run';
    config.target = 'workspace';
    await fixture.publish('pty-1', true);
  });
  expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(first);
  expect(effects((await evidence(page))[0])).toHaveLength(3);
});

test('startup restoration applies each tab’s saved configuration before submission', async ({ page }) => {
  const first = saved('codex', 'first', 'm2', { runMode: 'issue-run', target: project });
  const second = saved('codex', 'second', 's2', { runMode: 'pure-direct-run', root: 'D:/Explicit Root' });
  await restore(page, [first, second], { startupConfig: { 'pty-2': { provider: 'claude' } } }, [],
    [{ runMode: 'issue-run', target: project, workflowKind: '' }]);
  await runner(page, 0).click();
  const mode = quickField(page, 'Run Mode');
  await expect(mode).toHaveText('Issue Run');
  const input = page.locator('textarea[data-instruction]');
  await expect(input).toBeEnabled();
  await expect.poll(async () => (await evidence(page)).slice(0, 2).map(e => e.settings.run_mode))
    .toEqual(['issue-run', 'pure-direct-run']);
  expect((await preferences(page)).runnerSelections).toEqual({ [tabId(0)]: first, [tabId(1)]: second });
  await page.reload();
  await runner(page, 0).click();
  await expect(mode).toHaveText('Issue Run');
  await expect(input).toBeEnabled();
  const startupEffects = (await evidence(page)).slice(0, 2).map(effects);
  await input.fill('Use saved tab settings');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  const [submitted, peer] = await evidence(page);
  expect(submitted.settings).toMatchObject({ run_mode: 'issue-run', target: 'workspace',
    model: { id: 'm2', reasoning_effort: 'high' }, service_tier: 'fast' });
  expect(startupEffects[0].filter(r => r.operation === 'session_config.apply')).toHaveLength(1);
  expect(effects(submitted)).toEqual(startupEffects[0]);
  expect(effects(peer)).toEqual(startupEffects[1]);
  expect(submitted.work.filter(request => request.operation === 'work.submit')).toHaveLength(1);
  expect(peer.settings).toMatchObject({ run_mode: 'pure-direct-run', root: 'D:/Explicit Root',
    account: { agent_id: 'codex', profile_name: 'second' } });
  expect(peer.work.filter(request => request.operation === 'work.submit')).toEqual([]);
  expect((await preferences(page)).singleEntry).toEqual({ runMode: 'issue-run' });
});

test('startup settings stay retired after retained recovery releases and failures do not replay', async ({ page }) => {
  const reference = { version: 1, family: 'task-run', repository_namespace: 'project-exact',
    task_number: '42', task_workload_id: 'exact-work-42' };
  const selection = saved('codex', 'first', 'm2', { target: project });
  await restore(page, [selection, selection, selection, selection, selection], {
    recoveryContexts: [{ reference, runMode: 'task-run', disposition: 'suspended' }],
    startupConfig: { 'pty-2': { applyOutcome: 'partial' }, 'pty-3': { applyOutcome: 'rejected' },
      'pty-4': { applyOutcome: 'unknown' } },
  }, [{ state: 'eligible', runMode: 'task-run', reference }]);
  await expect.poll(async () => (await evidence(page))[0]?.recovery.some(r => r.operation === 'recovery.recover')).toBe(true);
  await expect.poll(async () => (await evidence(page)).slice(0, 5).map(e => effects(e).length)).toEqual([0, 2, 2, 2, 2]);
  for (const index of [1, 2, 3]) {
    await runner(page, index).click();
    await expect(quickBar(page).getByRole('status')).toHaveCount(0);
  }
  await page.evaluate(async () => {
    const f = window.__nativeFixture, session = f.sessions.get('pty-1');
    session.connectedRecovery = undefined;
    const { execution, attention, commands } = session.control.observation;
    execution.lifecycle_state = 'INTERACTIVE_READY';
    attention.suspension_status = 'inactive';
    attention.awaiting_user_command_reason = '';
    for (const command of commands) if (['/target', '/files'].includes(command.text)) command.enabled = true;
    f.notify('pty-1', 'recovery.changed', f.connectedRecovery(session));
    for (const id of f.sessions.keys()) await f.publish(id, true);
  });
  expect((await evidence(page))[0].settings.model.id).toBe('m0');
  expect((await evidence(page)).slice(0, 5).map(e => effects(e).length)).toEqual([0, 2, 2, 2, 2]);
  expect(Object.values((await preferences(page)).runnerSelections)).toEqual(Array(5).fill(selection));
});

test('saved Provider restoration leaves consent to an explicit operation', async ({ page }) => {
  const selection = saved('claude', 'first', 'm2', { runMode: 'issue-run' });
  await restore(page, [selection], { quickConfirm: true, quickAccept: true,
    startupConfig: { 'pty-1': { providerRejection: 'CONFIG_CONFIRMATION_REQUIRED' } } });
  await runner(page, 0).click();
  const bar = page.getByRole('region', { name: 'Runner quick settings' });
  const open = bar.getByRole('button', { name: /\/provider/ });
  await expect.poll(async () => effects((await evidence(page))[0]).length).toBe(1);
  await expect(open).toHaveCount(0);
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
  expect(effects((await evidence(page))[0]).map(r => r.operation)).toEqual(['session_config.select_provider']);
  expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(selection);
});

test('startup restoration displays Target adopted by exact Runner recovery', async ({ page }) => {
  const reference = { version: 1, family: 'task-run', repository_namespace: 'project-exact',
    task_number: '42', task_workload_id: 'exact-work-42' };
  const selection = saved('codex', 'first', 'm2', { target: project, runMode: 'issue-run' });
  const unresolved = { ...selection, provider: 'claude', runMode: 'future-run' };
  await restore(page, [selection, unresolved], {
    recoveryContexts: [{ reference, runMode: 'task-run', disposition: 'suspended', target: 'project:Exact' }],
    startupConfig: { 'pty-1': { current: { target: '' } } },
  }, [{ state: 'eligible', runMode: 'task-run', reference }]);
  await expect.poll(async () => (await evidence(page))[0]?.recovery.some(r => r.operation === 'recovery.recover')).toBe(true);
  await runner(page, 0).click();
  await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
  await runner(page, 1).click();
  await expect(quickField(page, 'Provider')).toHaveText('Claude');
  await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
  const [recovering, peer] = await evidence(page);
  expect(effects(recovering)).toEqual([]);
  expect(peer.settings).toMatchObject({ run_mode: 'task-run', account: { agent_id: 'claude' } });
  expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(selection);
  expect((await preferences(page)).runnerSelections[tabId(1)]).toMatchObject(unresolved);
});

test('Runner reconnect observes current state without replaying startup configuration', async ({ page }) => {
  await restore(page, [saved('codex', 'first', 'm2')]);
  await runner(page, 0).click();
  await expect(quickField(page, 'Model')).toHaveText('m2');
  const before = effects((await evidence(page))[0]);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, session = f.sessions.get('pty-1');
    session.control.state = 'connecting';
    await f.publish('pty-1', true);
    session.feature.config.current.model = { id: 'm0', reasoning_effort: 'medium' };
    session.control.state = 'ready';
    session.control.presentationGeneration++;
    await f.publish('pty-1', true);
  });
  await expect(quickField(page, 'Model')).toHaveText('m0');
  expect(effects((await evidence(page))[0])).toEqual(before);
});
