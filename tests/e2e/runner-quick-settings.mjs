import { chooseQuick, expectQuickChoice, quickBar, quickField, quickMenu } from './quick-settings-actions.mjs';

export function registerQuickSettings({ test, expect, transport, configure, create, chooseAppPreference }) {
  const tabId = index => '10000000-0000-4000-8000-' + String(index + 1).padStart(12, '0');
  const project = { binding_state: 'bound', owner: 'Project', project: 'Exact' };
  const saved = (provider, profile_name, model, fields = {}) => ({
    provider, accountIdentity: { agent_id: provider, profile_name },
    model: { agent_id: provider, model, reasoning_effort: 'high', service_tier: 'fast' }, ...fields,
  });
  const preferences = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')));
  const runner = (page, index) => page.locator('.runner-row').nth(index).locator('.nav-row');
  async function restore(page, choices, options = {}, recovery = [], previous = []) {
    await transport(page, undefined, { auto: true, work: true, quick: true, ...options });
    await page.addInitScript(({ tabs, selections, singleEntry }) => {
      if (sessionStorage.getItem('startup-seeded')) return;
      sessionStorage.setItem('startup-seeded', 'yes');
      localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
      localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1, tabs }));
      localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({ version: 1, language: 'en',
        theme: 'light', confirmRunnerRemoval: true, singleEntry, runnerSelections: selections }));
    }, { tabs: choices.map((_, index) => ({ id: tabId(index), name: 'Saved ' + index, createdOrder: index + 1,
      installationRoot: '/fixture/install', launchOnOpen: true, recovery: recovery[index], lastVerified: previous[index] })),
      selections: Object.fromEntries(choices.flatMap((value, index) => value ? [[tabId(index), value]] : [])),
      singleEntry: options.singleEntry ?? { runMode: 'issue-run' } });
    await page.goto('/');
    await expect(page.locator('.runner-row')).toHaveCount(choices.length);
  }
  const evidence = page => page.evaluate(() => [...window.__nativeFixture.sessions].filter(([, s]) => s.feature).map(([id, s]) => ({
    id, settings: s.feature.config.current, config: s.feature.config.requests, work: s.feature.requests,
    recovery: s.recoveries ?? [],
  })));
  const effects = entry => entry.config.filter(r =>
    ['session_config.select_provider', 'session_config.reserve_provider', 'session_config.plan', 'session_config.apply'].includes(r.operation));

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
      expect(entries.flatMap(e => e.config).filter(r => r.operation === 'session_config.providers')).toHaveLength(1);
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

  async function setup(page, quickConfirm = false, options = {}) {
    await transport(page, undefined, { work: true, auto: true, quick: true, quickConfirm, ...options });
    await configure(page);
    await expect(quickBar(page)).toHaveCount(1);
    await create(page);
    const terminal = page.locator('.xterm-rows');
    await expect(terminal).toContainText(/pty-\d+:/);
    await terminal.evaluate(node => { window.__quickSession = node.textContent.match(/pty-\d+/)[0]; });
    return page.getByRole('region', { name: 'Runner quick settings' });
  }

  for (const confirm of [false, true]) test(`Runner Quick Settings ${confirm ? 'confirm' : 'cancel'} Target release`, async ({ page }) => {
    await setup(page, true, { quickAccept: true });
    await chooseQuick(page, 'Project / Target', 'Exact');
    const id = await page.evaluate(() => window.__quickSession);
    const before = effects((await evidence(page)).find(entry => entry.id === id));
    const field = quickField(page, 'Project / Target');
    await page.evaluate(async id => {
      const fixture = window.__nativeFixture;
      const clear = fixture.sessions.get(id).control.observation.commands.find(command => command.text === '/clear');
      clear.enabled = false;
      clear.disabled_reason = 'Earlier command projection';
      await fixture.publish(id);
    }, id);
    const input = page.locator('textarea[data-instruction]');
    await input.fill('Retain this draft');
    await field.click();
    const unset = quickMenu(page).getByRole('button', { name: '—', exact: true });
    await expect(unset).toHaveAttribute('aria-current', 'false');
    await expect(unset).toHaveAccessibleDescription('Release the current context and Target with /clear');
    await unset.click();
    const keep = page.getByRole('button', { name: 'Keep context' });
    await expect(keep).toBeVisible();
    expect(Object.values((await preferences(page))?.runnerSelections ?? {}).every(value => !value.target)).toBe(true);
    await (confirm ? page.getByRole('button', { name: 'Release context', exact: true }) : keep).click();
    await expect(field).toHaveAttribute('aria-disabled', 'false');
    await expect(field).toHaveText(confirm ? '—' : /Exact/);
    await field.click();
    await expect(unset).toHaveAttribute('aria-current', String(confirm));
    if (confirm) await unset.click();
    await expect(input).toHaveValue('Retain this draft');
    expect(Object.values((await preferences(page))?.runnerSelections ?? {}).every(value => !value.target)).toBe(true);
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id, command: '/clear' }]);
    expect(effects((await evidence(page)).find(entry => entry.id === id))).toEqual(before);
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

  test('Quick Settings use the same seven menus on both surfaces for equivalent selections', async ({ page }) => {
    const extraAccount = { extraAccount: 'another' };
    await restore(page, [null], { startupConfig: { 'pty-1': extraAccount, 'pty-2': extraAccount },
      singleEntry: { provider: 'codex', runMode: 'task-run',
      execution: { account: { agent_id: 'codex', profile_name: 'first' }, model: 'm0', modelProvider: 'codex',
        reasoning: 'medium', tier: 'default', target: 'workspace' } }, destinationCatalogs: ['accounts', 'models'] });
    const menus = async () => {
      await expectQuickChoice(page, 'Model', 'm2');
      const options = {};
      for (const field of ['Provider', 'Account', 'Model', 'Reasoning effort', 'Fast Mode', 'Run Mode', 'Project / Target']) {
        const trigger = quickField(page, field);
        await trigger.click();
        const menu = quickMenu(page);
        options[field] = (await menu.locator('.quick-option').evaluateAll(rows => rows.map(row => ({
          label: row.querySelector('.quick-option-label').textContent,
          selected: row.getAttribute('aria-current'),
          provider: row.querySelector('.provider-icon')?.dataset.provider,
        })))).filter(option => option.label !== '—' && !(field === 'Provider' && option.label === 'None'));
        if (field === 'Account') {
          await expect(menu.locator('.edit-account-avatar')).not.toHaveCount(0);
          await expect(menu.locator('.provider-icon')).toHaveCount(0);
        }
        if (field === 'Model') await expect(menu.locator('.provider-icon')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(trigger).toBeFocused();
      }
      return options;
    };
    await runner(page, 0).click();
    const live = await menus();
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    expect(await menus()).toEqual(live);

    await chooseQuick(page, 'Account', 'another');
    await expectQuickChoice(page, 'Model', 'm0');
    await chooseQuick(page, 'Account', '—');
    await quickField(page, 'Model').click();
    await expect(quickMenu(page).getByRole('button', { name: 'm0', exact: true })).toHaveCount(1);
    await page.keyboard.press('Escape');
    for (const [field, label] of [['Reasoning effort', 'high'], ['Fast Mode', 'Fast on']]) {
      await quickField(page, field).click();
      await expect(quickMenu(page).getByRole('button', { name: label, exact: true })).toHaveCount(1);
      await page.keyboard.press('Escape');
    }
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
      await f.publish('pty-1', true);
    });
    await expect(quickField(page, 'Model')).toHaveText('m0');
    expect(effects((await evidence(page))[0])).toEqual(before);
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

  test('Runner quick settings discover Providers and resume Work and options after None', async ({ page }) => {
    const bar = await setup(page);
    const counts = () => page.evaluate(() => {
      const { sessions } = window.__nativeFixture;
      const { config, requests } = sessions.get(window.__quickSession).feature;
      return { inspect: config.requests.filter(r => r.operation === 'session_config.inspect').length,
        inspectStarts: config.requests.filter(r => r.operation === 'session_config.inspect' && r.offset === 0).length,
        providers: [...sessions.values()].flatMap(s => s.feature.config.requests)
          .filter(r => r.operation === 'session_config.providers').length,
        work: requests.filter(r => r.operation === 'work.list').length };
    });
    await expect.poll(counts).toMatchObject({ inspectStarts: 1, inspect: 3, providers: 1 });
    await page.clock.install();
    await page.evaluate(async () => {
      const session = window.__nativeFixture.sessions.get(window.__quickSession);
      const { config } = session.feature;
      session.subscription = 2;
      config.current.account = { agent_id: 'none', profile_name: '' };
      await window.__nativeFixture.publish(window.__quickSession, true);
    });
    await expect(bar.getByRole('button', { name: 'Provider · None' })).toBeVisible();
    const inactive = await counts();
    await page.clock.runFor(3500);
    expect(await counts()).toEqual(inactive);
    await bar.getByRole('button', { name: 'Provider · None' }).click();
    await bar.getByRole('button', { name: 'Codex', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    await expect.poll(async () => Object.values((await preferences(page)).runnerSelections ?? {})[0]?.provider).toBe('codex');
    await expectQuickChoice(page, 'Model', 'm1');
    await expect.poll(async () => (await counts()).work).toBeGreaterThan(inactive.work);
    expect((await counts()).inspect).toBe(inactive.inspect);
    expect((await counts()).providers).toBe(1);
  });

  test('Runner quick settings proportional row, anchored choices and themes', async ({ page }, info) => {
    const bar = await setup(page);
    const target = bar.getByRole('button', { name: /Project \/ Target · Workspace/ });
    await target.click();
    await bar.getByRole('dialog').getByRole('button', { name: 'Exact' }).click();
    await expect(bar.getByRole('button', { name: /long registered Target label/ })).toBeVisible();
    const grid = bar.locator('.quick-grid');
    await expect(grid.locator(':scope > button')).toHaveCount(7);
    expect(await grid.locator(':scope > button').evaluateAll(buttons => buttons.map(button => button.name || button.className)))
      .toEqual(['provider', 'account', 'model', 'reasoning', 'fast', 'mode', 'location']);
    await expect(grid.locator(':scope > button:nth-child(-n+2) > *')).toHaveCount(0);
    await expect(grid.locator('.quick-fast')).toHaveText('⚡︎');
    for (const width of [1440, 1101, 900, 640, 520]) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await grid.evaluate(grid => {
        const buttons = [...grid.children];
        const bounds = buttons.map(button => button.getBoundingClientRect());
        const scroll = grid.parentElement;
        return { y: bounds.map(value => value.y), heights: bounds.map(value => value.height),
          widths: bounds.map(value => value.width), total: grid.getBoundingClientRect().width,
          gap: +getComputedStyle(grid).columnGap.replace('px', ''), scrolls: scroll.scrollWidth > scroll.clientWidth,
          clipped: buttons[6].scrollWidth > buttons[6].clientWidth, title: buttons[6].title };
      });
      expect(new Set(layout.y).size).toBe(1);
      expect(layout.heights).toEqual(Array(7).fill(31));
      expect(layout.widths[4]).toBe(30);
      expect(layout.gap).toBe(5);
      expect(layout.title).toContain('long registered Target label');
      const variable = layout.total - 60;
      [12, 18, 15, 8, 0, 17, 30].forEach((weight, i) => {
        if (weight) expect(Math.abs(layout.widths[i] - variable * weight / 100)).toBeLessThan(1);
      });
      if (width === 520) {
        expect(layout.total).toBe(460);
        expect(layout.scrolls).toBe(true);
        expect(layout.clipped).toBe(true);
        await expect(grid.locator(':scope > button').last()).toHaveCSS('text-overflow', 'ellipsis');
        expect(await grid.evaluate(grid => {
          const scroll = grid.parentElement;
          scroll.scrollLeft = scroll.scrollWidth;
          return scroll.scrollLeft;
        })).toBeGreaterThan(0);
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const model = bar.getByRole('button', { name: 'Model · m0', exact: true });
    const paint = locator => locator.evaluate(node => {
      const style = getComputedStyle(node);
      return [style.height, style.padding, style.textAlign, style.border, style.borderRadius, style.backgroundColor, style.color];
    });
    for (const theme of ['light', 'black']) {
      if (theme === 'black') {
        await chooseAppPreference(page, 'view', 'theme', 'black');
        await page.locator('.application-menu-shield').click({ position: { x: 4, y: 100 } });
      }
      await model.click();
      const popup = bar.getByRole('dialog', { name: 'Model' });
      await expect(popup.locator('button[aria-current="true"]')).toHaveText('✓m0');
      const anchor = await model.boundingBox(), menu = await popup.boundingBox();
      expect(menu.y + menu.height).toBeLessThan(anchor.y);
      await info.attach('quick-settings-' + theme, { body: await page.screenshot(), contentType: 'image/png' });
      await page.keyboard.press('Escape');
      await expect(model).toBeFocused();
      await expect(popup).toHaveCount(0);
      await page.mouse.move(1, 1);
      const runnerButton = await paint(model);
      await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
      const entryProvider = quickField(page, 'Provider'), entryMode = quickField(page, 'Run Mode');
      expect(await paint(entryMode)).toEqual(runnerButton);
      const [providerBounds, modeBounds, rowBounds] = await Promise.all(
        [entryProvider.boundingBox(), entryMode.boundingBox(), bar.boundingBox()]);
      expect(providerBounds.x).toBe(rowBounds.x);
      expect(modeBounds.y).toBe(providerBounds.y);
      const entryWidths = await grid.locator('button').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().width));
      expect(entryWidths).toHaveLength(7);
      expect(entryWidths[4]).toBe(30);
      expect(Math.abs(modeBounds.x - providerBounds.x - entryWidths.slice(0, 5).reduce((a, b) => a + b, 0) - 25)).toBeLessThan(1);
      await entryMode.click();
      await expect(quickMenu(page).locator('[aria-current="true"]')).toHaveText('✓—');
      await info.attach('single-entry-settings-' + theme, { body: await page.screenshot(), contentType: 'image/png' });
      await page.keyboard.press('Escape');
      await runner(page, 0).click();
    }
  });

  for (const view of ['Single Entry', 'Runner']) {
    test(`${view} Quick Settings popovers follow the row across the viewport midpoint`, async ({ page }) => {
      const extraTargetProjects = Array.from({ length: 24 }, (_, i) => 'Fixture project ' + (i + 1));
      await setup(page, false, { extraTargetProjects });
      if (view === 'Single Entry') await page.getByRole('button', { name: view, exact: true }).click();
      await page.setViewportSize({ width: 680, height: 580 });
      const composer = page.locator('textarea[data-instruction]');
      const isEntry = view === 'Single Entry';
      const target = quickField(page, isEntry ? 'Run Mode' : 'Project / Target');
      const popup = quickMenu(page);
      async function expectPlacement(trigger, side) {
        await expect.poll(() => trigger.evaluate((button, side) => {
          const anchor = button.getBoundingClientRect();
          const panel = document.querySelector('.quick-popover')?.getBoundingClientRect();
          if (!panel) return false;
          const upper = (anchor.top + anchor.bottom) / 2 < innerHeight / 2;
          return (side === 'below' ? upper && panel.top > anchor.bottom : !upper && panel.bottom < anchor.top)
            && panel.left >= 8 && panel.right <= innerWidth - 8 && panel.top >= 8
            && panel.bottom <= innerHeight - 8 && panel.height > 44;
        }, side)).toBe(true);
      }

      await target.click();
      await expect(popup).toBeFocused();
      await expectPlacement(target, 'above');
      await composer.fill('Draft line\n'.repeat(19));
      await expectPlacement(target, 'below');
      await popup.focus();
      await page.setViewportSize({ width: 680, height: 1200 });
      await expectPlacement(target, 'above');
      await expect(popup).toBeFocused();
      await page.setViewportSize({ width: 680, height: 580 });
      await expectPlacement(target, 'below');
      await expect(popup).toBeFocused();

      await page.keyboard.press('Escape');
      await expect(popup).toHaveCount(0);
      await expect(target).toBeFocused();
      await target.click();
      await expect(popup).toBeFocused();
      await expectPlacement(target, 'below');

      if (!isEntry) {
        const last = popup.getByRole('button', { name: 'Fixture project 24', exact: true });
        await expect(last).toBeAttached();
        await expect(last).not.toBeInViewport();
        await popup.hover();
        await page.mouse.wheel(0, 2400);
        await expect(last).toBeInViewport();
      }
      await popup.focus();
      await page.keyboard.press('Escape');
      await expect(target).toBeFocused();
      await expect(popup).toHaveCount(0);

      await target.click();
      await expectPlacement(target, 'below');
      await page.locator('.hub-activity').click({ position: { x: 2, y: 2 } });
      await expect(popup).toHaveCount(0);
      const trigger = isEntry ? target : quickField(page, 'Model');
      await trigger.focus();
      await page.keyboard.press('Enter');
      await expect(popup).toBeFocused();
      const choice = popup.getByRole('button', { name: isEntry ? 'Subagent Run' : 'm2', exact: true });
      await expect(choice).toBeEnabled();
      await page.keyboard.press(isEntry ? 'End' : 'Home');
      if (!isEntry) {
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
      }
      await expect(choice).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(trigger).toHaveText(isEntry ? 'Subagent Run' : 'm2');
      await expect(trigger).toBeFocused();
    });
  }

  test('Runner quick settings reuse startup options across elapsed time, tab changes and menu openings', async ({ page }) => {
    await page.clock.install();
    const bar = await setup(page);
    const trigger = bar.getByRole('button', { name: 'Model · m0' });
    const popup = bar.getByRole('dialog', { name: 'Model' });
    const requests = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests);
    await expect.poll(async () => (await requests()).filter(r => r.operation === 'session_config.inspect').map(r => r.offset))
      .toEqual([0, 2, 4]);
    const initial = await requests();
    await trigger.click();
    await expect(popup.getByRole('button', { name: 'm1', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    await page.locator('.runner-row').first().click();
    await page.clock.fastForward(65_000);
    await trigger.click();
    await expect(popup.getByRole('button', { name: 'm1', exact: true })).toBeVisible();
    expect(await requests()).toEqual(initial);
  });

  test('Runner quick settings count startup, menu and reasoning requests', async ({ page }, info) => {
    const bar = await setup(page);
    const requests = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests
      .map(request => request.operation.replace('session_config.', '')));
    const trigger = bar.getByRole('button', { name: 'Reasoning effort · medium' });
    await expectQuickChoice(page, 'Model', 'm4');
    await expect(bar).toHaveAttribute('aria-busy', 'false');
    const startup = await requests();
    const sharedStartup = (await evidence(page)).flatMap(s => s.config)
      .map(request => [request.operation, request.offset ?? null]);
    for (let i = 0; i < 2; i++) {
      await trigger.click();
      await expect(bar.getByRole('dialog').getByRole('button', { name: 'high' })).toBeVisible();
      await page.keyboard.press('Escape');
    }
    const menus = (await requests()).slice(startup.length);
    await trigger.click();
    const choice = bar.getByRole('dialog').getByRole('button', { name: 'high' });
    await expect(choice).toBeVisible();
    const before = (await requests()).length;
    await choice.click();
    await expect(bar.getByRole('button', { name: 'Reasoning effort · high' })).toBeVisible();
    await expect(bar).toHaveAttribute('aria-busy', 'false');
    const change = (await requests()).slice(before);
    const counts = { startup, sharedStartup, menus, change };
    await info.attach('configuration-requests', { body: JSON.stringify(counts), contentType: 'application/json' });
    expect(sharedStartup.filter(([op]) => op === 'session_config.inspect').map(([, offset]) => offset).sort())
      .toEqual([0, 2, 4]);
    expect(sharedStartup.filter(([op]) => op === 'session_config.providers')).toHaveLength(1);
    expect(menus).toEqual([]);
    expect(change).toEqual(['plan', 'apply']);
  });

  test('Runner Quick Settings dispatches after submission and with an unrelated command still queued', async ({ page }) => {
    await setup(page);
    const input = page.locator('textarea[data-instruction]');
    await input.fill('Submit work before changing a setting.');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    await expect.poll(async () => (await evidence(page))[0].work.filter(r => r.operation === 'work.submit').length).toBe(1);
    const applies = async () => effects((await evidence(page))[0]).filter(r => r.operation === 'session_config.apply').length;
    const before = await applies();
    await chooseQuick(page, 'Fast Mode', 'Fast on');
    await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'true');
    expect(await applies()).toBe(before + 1);
    await input.fill('/status');
    await input.press('Enter');
    const queued = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').control.results
      .some(result => result.command === '/status' && result.state === 'queued'));
    await expect.poll(queued).toBe(true);
    await chooseQuick(page, 'Reasoning effort', 'high');
    await expect.poll(applies).toBe(before + 2);
    expect(await queued()).toBe(true);
  });

  test('Runner Quick Settings Activity stays stable through a second Fast change', async ({ page }) => {
    const bar = await setup(page);
    const activity = page.locator('.hub-activity');
    const progress = 'Hub Processing the settings change…';
    const success = 'Hub Settings application verified.';
    await chooseQuick(page, 'Fast Mode', 'Fast on');
    await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'true');
    await expect(activity).toHaveText(success);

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
    await expect(activity).toHaveText(success);
    await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'false');
    expect(await latestReceipt()).toMatchObject({ operation: 'session_config.apply', phase: 'completed',
      reply: { apply_status: 'applied' } });
    expect(await page.evaluate(() => window.__activityMessages)).toEqual([progress, success]);
    await quickField(page, 'Provider').click();
    await quickMenu(page).getByRole('button', { name: 'Codex', exact: true }).click();
    await expect(activity).toBeEmpty();
    expect(await latestReceipt()).toMatchObject({ operation: 'session_config.apply', phase: 'completed',
      reply: { apply_status: 'applied' } });
  });

  test('Runner Quick Settings Account selection does not require a destination model catalog', async ({ page }) => {
    const bar = await setup(page);
    await quickField(page, 'Account').click();
    const second = quickMenu(page).getByRole('button', { name: 'second', exact: true });
    await expect(second).toBeVisible();
    await page.evaluate(() => {
      window.__nativeFixture.sessions.get(window.__quickSession).feature.config.fault = 'missing';
    });
    await second.click();
    await expect(page.locator('.hub-activity')).toHaveText('Hub Settings application verified.');
    await expect(bar.getByRole('button', { name: 'Account · second' })).toBeVisible();
  });

  test('Runner quick settings use the applicable model when changing reasoning', async ({ page }) => {
    await page.clock.install();
    const bar = await setup(page);
    const popup = bar.getByRole('dialog');
    await expectQuickChoice(page, 'Model', 'm1');
    await bar.getByRole('button', { name: 'Model · m0' }).click();
    await popup.getByRole('button', { name: 'm1', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Model · m1' })).toBeVisible();
    await bar.getByRole('button', { name: 'Reasoning effort · medium' }).click();
    await popup.getByRole('button', { name: 'high', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Reasoning effort · high' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Model · m1' })).toBeVisible();
    await bar.getByRole('button', { name: 'Reasoning effort · high' }).click();
    const medium = popup.getByRole('button', { name: 'medium', exact: true });
    await expect(medium).toBeVisible();
    await page.evaluate(() => {
      window.__nativeFixture.sessions.get(window.__quickSession).feature.config.holdOperation = 'session_config.apply';
    });
    const applies = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests
      .filter(r => r.operation === 'session_config.apply').length);
    const confirmed = await applies();
    await medium.click();
    await expect.poll(applies).toBe(confirmed + 1);
    await page.evaluate(() => {
      const config = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
      config.current.model = { id: 'm2', reasoning_effort: 'medium' };
      config.revision = 'f'.repeat(64);
      config.holdOperation = '';
      config.complete();
    });
    await expect(bar.getByText(/CONFIG_REVISION_STALE/)).toBeVisible();
    expect(await page.evaluate(() => {
      const config = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
      return config.current.model;
    })).toEqual({ id: 'm2', reasoning_effort: 'medium' });
    expect(await applies()).toBe(confirmed + 1);
  });

  test('Runner quick settings continue an advertised confirmation and preserve cancellation', async ({ page }) => {
    const bar = await setup(page, true);
    await page.evaluate(() => {
      for (const session of window.__nativeFixture.sessions.values())
        session.feature.config.providerRejection = 'CONFIG_CONFIRMATION_REQUIRED';
    });
    await bar.getByRole('button', { name: 'Provider · Codex' }).click();
    await bar.getByRole('dialog').getByRole('button', { name: 'Claude', exact: true }).click();
    await bar.getByRole('button', { name: 'Open /provider in Runner' }).click();
    await expect(bar.getByText('Current context will be released.')).toBeVisible();
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(session => session.feature.features.results.filter(result => result.operation === 'interaction.respond')))).toEqual([]);
    await bar.getByRole('button', { name: 'Keep context' }).click();
    await expect(bar.getByText(/CANCELLED/)).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(session => session.feature.config.requests.filter(request => request.operation === 'session_config.select_provider')))).toHaveLength(1);
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  });

  test('Runner quick settings use scoped catalogs, confirmed receipts and originating tab defaults', async ({ page }) => {
    const bar = await setup(page);
    const choose = async (button, choice) => {
      await bar.getByRole('button', { name: button }).click();
      await bar.getByRole('dialog').getByRole('button', { name: choice, exact: true }).click();
    };
    await choose('Reasoning effort · medium', 'high');
    await expect(bar.getByRole('button', { name: 'Reasoning effort · high' })).toBeVisible();
    await chooseQuick(page, 'Fast Mode', 'Fast on');
    await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'true');
    await chooseQuick(page, 'Fast Mode', 'Default');
    const accountReads = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests
      .filter(r => r.operation === 'session_config.inspect' && r.account?.profile_name === 'second').map(r => r.offset));
    expect(await accountReads()).toEqual([]);
    await choose('Account · first', 'second');
    await expect.poll(() => page.evaluate(() => {
      const { current, requests } = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
      return { account: current.account.profile_name, last: requests.filter(r => !r.operation.endsWith('.inspect')).slice(-2) };
    })).toMatchObject({ account: 'second' });
    await expect(bar.getByRole('button', { name: 'Account · second' })).toBeVisible();
    await choose('Model · s0', 's1');
    await expect(bar).toHaveAttribute('aria-busy', 'false');
    const beforeDisabled = (await evidence(page)).flatMap(effects);
    await quickField(page, 'Fast Mode').click();
    await expect(quickMenu(page).getByRole('button', { name: 'Fast on', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    expect((await evidence(page)).flatMap(effects)).toEqual(beforeDisabled);
    expect(await accountReads()).toEqual([]);
    await choose('Run Mode · Task Run', 'Direct Run');
    await quickField(page, 'Direct / Pure Direct Root').click();
    await bar.getByRole('dialog').getByRole('button', { name: /Browse/ }).click();
    await expect(bar.getByRole('button', { name: 'Direct / Pure Direct Root · /fixture/folder' })).toBeVisible();

    await page.evaluate(() => { window.__nativeFixture.sessions.get(window.__quickSession).feature.config.providerRejection = 'CONFIG_PROVIDER_STALE'; });
    await choose('Provider · Codex', 'Claude');
    await expect(bar.getByText(/CONFIG_PROVIDER_STALE/)).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    await page.evaluate(() => { window.__nativeFixture.sessions.get(window.__quickSession).feature.config.providerRejection = ''; });
    await choose('Provider · Codex', 'Claude');
    await expect(bar.getByRole('button', { name: 'Provider · Claude' })).toBeVisible();
    await bar.getByRole('button', { name: 'Account · first' }).click();
    const accounts = bar.getByRole('dialog', { name: 'Account', exact: true });
    await expect(accounts.locator('.quick-heading')).toHaveText('Account');
    await expect(accounts.getByRole('button', { name: 'second', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await expect(bar.getByRole('button', { name: 'Provider · Codex' })).toBeVisible();
    await page.locator('.runner-row').first().click();
    await expect(bar.getByRole('button', { name: 'Provider · Claude' })).toBeVisible();

    const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
    await composer.fill('Quick settings preserve the originating tab.');
    await composer.press('Enter');
    await expect.poll(() => page.evaluate(() => {
      const { config, requests } = window.__nativeFixture.sessions.get(window.__quickSession).feature;
      return { submitted: requests.some(request => request.operation === 'work.submit'), ...config.current };
    })).toMatchObject({ submitted: true, run_mode: 'direct-run', root: '/fixture/folder',
      account: { agent_id: 'claude', profile_name: 'first' } });
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  });
}
