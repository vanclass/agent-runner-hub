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
    ['session_config.select_provider', 'session_config.plan', 'session_config.apply'].includes(r.operation));

  test('Single Entry accepts a saved Target absent from its options and delivers the exact TaskRun identity', async ({ page }) => {
    const singleEntry = { provider: 'codex', accountIdentity: { agent_id: 'codex', profile_name: 'first' },
      target: project, runMode: 'task-run' };
    await restore(page, [null], { singleEntry, startupConfig: {
      'pty-1': { omitTargets: true }, 'pty-2': { omitTargets: true }, 'pty-3': { omitTargets: true },
    } });
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await expectQuickChoice(page, 'Account', 'first');
    await expect(quickField(page, 'Project / Target')).toHaveText('Exact');
    await expect(quickBar(page).getByRole('status')).toHaveCount(0);
    await quickField(page, 'Project / Target').click();
    await expect(quickMenu(page).getByRole('button').first()).toHaveText('—');
    await expect(quickMenu(page).getByRole('button', { name: '—', exact: true })).toHaveAttribute('aria-current', 'false');
    await page.keyboard.press('Escape');
    const input = page.locator('textarea[data-instruction]');
    await input.fill('Goal\nConfirm saved Target');
    await input.press('Enter');
    await expect.poll(async () => (await evidence(page)).flatMap(e => e.work
      .filter(r => r.operation === 'work.submit').map(r => r.instruction)))
      .toEqual(['Target\nOwner: Project\nProject: Exact\n\nGoal\nConfirm saved Target']);
    expect((await evidence(page)).flatMap(effects)).toEqual([]);
    expect((await preferences(page)).singleEntry).toEqual(singleEntry);
  });

  test('startup restoration prefers verified bound and unbound Targets while keeping independent selections', async ({ page }) => {
    const workspace = { binding_state: 'bound', owner: 'Workspace', project: '' };
    const unbound = { binding_state: 'unset', owner: '', project: '' };
    const singleEntry = { target: workspace, runMode: 'task-run' };
    const first = saved('codex', 'first', 'm2', { target: workspace, runMode: 'direct-run', root: '/fixture/root' });
    const second = saved('codex', 'first', 'm2', { target: project, runMode: 'issue-run' });
    const verified = target => ({ target, runMode: 'task-run', workflowKind: '' });
    await restore(page, [first, second, null, { target: project }], { singleEntry,
      startupConfig: { 'pty-2': { current: { target: '' } } } },
      [], [verified(project), verified(unbound), verified(project)]);
    await expect.poll(async () => (await evidence(page)).slice(0, 4).map(e => e.settings.target))
      .toEqual(['project:Exact', '', 'project:Exact', 'project:Exact']);
    const [bound, cleared] = await evidence(page);
    expect(bound.settings).toMatchObject({ account: first.accountIdentity, model: { id: 'm2' },
      run_mode: 'direct-run', root: '/fixture/root' });
    expect(cleared.settings).toMatchObject({ account: second.accountIdentity, model: { id: 'm2' }, run_mode: 'issue-run' });
    expect(effects(cleared).find(r => r.operation === 'session_config.plan')?.desired).not.toHaveProperty('target');
    expect((await preferences(page)).singleEntry).toEqual(singleEntry);
    expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(first);
  });

  test('startup restoration accepts a matching model and applies a target/model change with incomplete options', async ({ page }) => {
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
    expect(second.settings).toMatchObject({ target: 'project:Exact', model: { id: 'm2', reasoning_effort: 'high' }, service_tier: 'fast' });
    expect((await preferences(page)).runnerSelections).toEqual({ [tabId(0)]: { ...matching, provider: 'codex' }, [tabId(1)]: changed });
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

  test('a restored Runner with only allocation policy initializes from authenticated current settings', async ({ page }) => {
    const allocationPolicy = 'reuse-idle';
    await restore(page, [{ allocationPolicy }]);
    await runner(page, 0).click();
    await expect.poll(async () => (await preferences(page)).runnerSelections[tabId(0)]).toMatchObject({
      initialized: true,
      allocationPolicy,
      target: { binding_state: 'bound', owner: 'Workspace' },
      accountIdentity: { agent_id: 'codex', profile_name: 'first' },
      model: { agent_id: 'codex', model: 'm0', reasoning_effort: 'medium', service_tier: 'default' },
      runMode: 'task-run',
    });
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
    const [restored] = await evidence(page);
    expect(effects(restored)).toEqual([]);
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
        { target: 'project:Exact', account: first.accountIdentity, model: { id: 'm2', reasoning_effort: 'high' },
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
    await expect.poll(async () => (await preferences(page)).runnerSelections[tabId(1)].provider).toBe('codex');
    await runner(page, 3).click();
    await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
    await expect.poll(async () => (await preferences(page)).runnerSelections[tabId(3)]).toMatchObject({
      initialized: true, runMode: 'task-run', accountIdentity: first.accountIdentity,
      model: matching.model,
    });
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
    await expect.poll(async () => (await preferences(page)).runnerSelections[tabId(0)]).toEqual({
      ...first, runMode: 'task-run', target: { binding_state: 'bound', owner: 'Workspace', project: '' },
    });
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
    expect(submitted.settings).toMatchObject({ run_mode: 'issue-run', target: 'project:Exact',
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

  test('startup restoration waits for recovery release and keeps background failures quiet without replay', async ({ page }) => {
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
    await expect.poll(async () => (await evidence(page))[0].settings.model.id).toBe('m2');
    expect((await evidence(page)).slice(0, 5).map(e => effects(e).length)).toEqual([2, 2, 2, 2, 2]);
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

  test('startup restoration retains conflicting legacy and unsupported requests', async ({ page }) => {
    const conflict = saved('codex', 'first', 'm2', { target: project });
    delete conflict.provider;
    conflict.model.agent_id = 'claude';
    const cleared = { provider: 'codex', target: project, providerPreferences: {
      codex: { accountIdentity: null, model: null }, claude: { accountIdentity: { agent_id: 'claude', profile_name: 'first' } },
    } };
    const unavailable = saved('claude', 'first', 'm2');
    await restore(page, [conflict, cleared, unavailable], { startupConfig: {
      'pty-3': { providerRejection: 'CONFIG_PROVIDER_UNAVAILABLE' },
    } });
    await expect.poll(async () => (await evidence(page)).slice(0, 3).map(e => effects(e).map(r => r.operation))).toEqual([
      ['session_config.plan', 'session_config.apply'],
      ['session_config.plan', 'session_config.apply'],
      ['session_config.select_provider'],
    ]);
    await runner(page, 0).click();
    const bar = page.getByRole('region', { name: 'Runner quick settings' });
    await expect(bar.getByRole('status')).toHaveCount(0);
    await runner(page, 2).click();
    await expect(bar.getByRole('status')).toHaveCount(0);
    expect(Object.values((await preferences(page)).runnerSelections)).toEqual([conflict, cleared, unavailable]);
  });

  test('startup restoration keeps saved requests while exact work recovery proceeds', async ({ page }) => {
    const reference = { version: 1, family: 'task-run', repository_namespace: 'project-exact',
      task_number: '42', task_workload_id: 'exact-work-42' };
    const selection = saved('codex', 'first', 'm2', { target: project, runMode: 'issue-run' });
    const unresolved = { ...selection, provider: 'claude', runMode: 'future-run' };
    await restore(page, [selection, unresolved], {
      recoveryContexts: [{ reference, runMode: 'task-run', disposition: 'suspended' }],
    }, [{ state: 'eligible', runMode: 'task-run', reference }]);
    await expect.poll(async () => (await evidence(page))[0]?.recovery.some(r => r.operation === 'recovery.recover')).toBe(true);
    await runner(page, 1).click();
    await expect(quickField(page, 'Provider')).toHaveText('Claude');
    await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
    const [recovering, peer] = await evidence(page);
    expect(effects(recovering)).toEqual([]);
    expect(peer.settings).toMatchObject({ run_mode: 'task-run', account: { agent_id: 'claude' } });
    expect((await preferences(page)).runnerSelections[tabId(0)]).toEqual(selection);
    expect((await preferences(page)).runnerSelections[tabId(1)]).toMatchObject(unresolved);
  });

  test('shared Hub catalogs serve Single Entry, a new Runner tab, and repeated quick menus', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, quick: true });
    await configure(page);
    await expectQuickChoice(page, 'Model', 'm4');
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    await create(page);
    await create(page);
    const bar = page.getByRole('region', { name: 'Runner quick settings' });
    await expectQuickChoice(page, 'Model', 'm4');
    const counts = () => page.evaluate(() => {
      const requests = [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.config.requests);
      return {
        pages: requests.filter(r => r.operation === 'session_config.inspect' && r.offset > 0).map(r => r.offset),
        providers: requests.filter(r => r.operation === 'session_config.providers').length,
      };
    });
    for (const label of ['Runner 1', 'Runner 2']) {
      await page.locator('.runner-row').filter({ hasText: label }).click();
      await bar.getByRole('button', { name: 'Model · m0', exact: true }).click();
      await expect(bar.getByRole('dialog').getByRole('button', { name: 'm4', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
    }
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await expect(quickField(page, 'Run Mode')).toHaveText('Issue Run');
    expect(await counts()).toEqual({ pages: [2, 4], providers: 1 });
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

  test('Quick Settings retain catalog choices without account clear or fallback actions in both tabs', async ({ page }) => {
    await setup(page);
    for (const tab of ['Runner', 'Single Entry']) {
      if (tab === 'Single Entry') await page.getByRole('button', { name: tab, exact: true }).click();
      await chooseQuick(page, 'Account', 'first');
      await chooseQuick(page, 'Model', 'm2');
      await chooseQuick(page, 'Project / Target', 'Exact');
      for (const [field, choice] of [['Account', 'first'], ['Model', 'm2'], ['Project / Target', 'Exact']]) {
        await quickField(page, field).click();
        const menu = quickMenu(page);
        await expect(menu.getByRole('button', { name: choice, exact: true })).toHaveAttribute('aria-current', 'true');
        await expect(menu.getByRole('button', { name: /clear account|use runner.*verified setting/i })).toHaveCount(0);
        await page.keyboard.press('Escape');
      }
    }
  });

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
    expect(Object.values((await preferences(page)).runnerSelections)[0].target).toEqual(project);
    await (confirm ? page.getByRole('button', { name: 'Release context', exact: true }) : keep).click();
    await expect(field).toHaveAttribute('aria-disabled', 'false');
    await expect(field).toHaveText(confirm ? '—' : /Exact/);
    await field.click();
    await expect(unset).toHaveAttribute('aria-current', String(confirm));
    if (confirm) await unset.click();
    await expect(input).toHaveValue('Retain this draft');
    expect(Object.values((await preferences(page)).runnerSelections)[0].target).toEqual(confirm ? undefined : project);
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id, command: '/clear' }]);
    expect(effects((await evidence(page)).find(entry => entry.id === id))).toEqual(before);
  });

  test('Single Entry Quick Settings persist a cleared Target across reload without releasing Runner context', async ({ page }) => {
    const singleEntry = saved('codex', 'first', 'm0', { target: project, runMode: 'task-run' });
    await restore(page, [null], { singleEntry });
    const home = () => page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await home();
    await expectQuickChoice(page, 'Account', 'first');
    const before = (await evidence(page)).map(entry => entry.settings.target);
    await chooseQuick(page, 'Project / Target', '—');
    await expect(quickField(page, 'Project / Target')).toHaveText('—');
    const { target, ...remaining } = singleEntry;
    expect((await preferences(page)).singleEntry).toEqual({ ...remaining, initialized: true });
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
    expect((await evidence(page)).map(entry => entry.settings.target)).toEqual(before);

    await page.reload();
    await home();
    await expectQuickChoice(page, 'Account', 'first');
    await quickField(page, 'Project / Target').click();
    await expect(quickMenu(page).getByRole('button').first()).toHaveAttribute('aria-current', 'true');
    expect((await preferences(page)).singleEntry).toEqual({ ...remaining, initialized: true });
    expect((await evidence(page)).flatMap(effects)).toEqual([]);
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  });

  test('Single Entry Quick Settings load a cold Provider and reuse its exact account catalog', async ({ page }) => {
    await setup(page, false, { inputBeforeReady: true });
    await page.evaluate(() => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      const addAccount = session => session.feature.config.accounts.push({ agent_id: 'claude', profile_name: 'second' });
      for (const session of window.__nativeFixture.sessions.values()) addAccount(session);
      native.invoke = async (command, args) => {
        const result = await invoke(command, args);
        if (command === 'pty_open') addAccount(window.__nativeFixture.sessions.get(result));
        return result;
      };
    });
    const home = () => page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await home();
    await expectQuickChoice(page, 'Model', 'm0');
    await chooseQuick(page, 'Provider', 'Claude');
    await chooseQuick(page, 'Account', 'second');
    await chooseQuick(page, 'Model', 's2');
    await quickMenu(page).locator('select').nth(0).selectOption('high');
    await quickMenu(page).locator('select').nth(1).selectOption('default');
    await quickMenu(page).getByRole('button', { name: 'Apply', exact: true }).click();
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    const before = await evidence(page);
    const visibleId = await page.evaluate(() => window.__quickSession);
    const visible = before.find(session => session.id === visibleId);
    const spare = before.find(session => session.id !== visibleId && session.settings.account.agent_id === 'claude');
    expect(visible.settings.account.agent_id).toBe('codex');
    expect(effects(visible)).toEqual([]);
    expect(effects(spare).map(request => request.operation)).toEqual(['session_config.select_provider']);
    expect(spare.config).toContainEqual(expect.objectContaining({ operation: 'session_config.inspect',
      account: { agent_id: 'claude', profile_name: 'second' } }));
    await chooseQuick(page, 'Provider', 'Codex');
    await expect(quickField(page, 'Model')).toHaveText('m0');
    await chooseQuick(page, 'Provider', 'Claude');
    await expect(quickField(page, 'Model')).toHaveText('s2');
    await expectQuickChoice(page, 'Model', 's4');
    expect((await evidence(page)).map(s => s.config)).toEqual(before.map(s => s.config));

    await page.evaluate(async id => {
      const fixture = window.__nativeFixture;
      const config = fixture.sessions.get(id).feature.config;
      config.current.account = config.accounts.find(choice => choice.agent_id === 'codex');
      await fixture.publish(id, true);
    }, spare.id);
    await page.locator('textarea[data-instruction]').fill('Use the requested Claude settings.');
    await page.locator('textarea[data-instruction]').press('Enter');
    const submitted = async () => (await evidence(page)).filter(s => s.work.some(r => r.operation === 'work.submit'));
    await expect.poll(submitted).toHaveLength(1);
    const [destination] = await submitted();
    expect([visibleId, spare.id]).not.toContain(destination.id);
    const after = await evidence(page);
    expect(effects(after.find(s => s.id === visibleId))).toEqual([]);
    expect(effects(after.find(s => s.id === spare.id))).toEqual(effects(spare));
    expect(effects(destination).map(request => request.operation))
      .toEqual(['session_config.select_provider', 'session_config.plan', 'session_config.apply']);
    expect(destination.settings).toMatchObject({ account: { agent_id: 'claude', profile_name: 'second' },
      model: { id: 's2', reasoning_effort: 'high' }, run_mode: 'issue-run' });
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
        providers: [...sessions.values()].flatMap(s => s.feature.config.requests)
          .filter(r => r.operation === 'session_config.providers').length,
        work: requests.filter(r => r.operation === 'work.list').length };
    });
    await expect.poll(counts).toMatchObject({ inspect: 1, providers: 1 });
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
    for (const width of [1440, 1101, 900, 640, 520]) {
      await page.setViewportSize({ width, height: 800 });
      const layout = await bar.locator('.quick-grid').evaluate(grid => {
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
      [11, 14, 23, 9, 0, 17, 26].forEach((weight, i) => {
        if (weight) expect(Math.abs(layout.widths[i] - variable * weight / 100)).toBeLessThan(1);
      });
      if (width === 520) { expect(layout.scrolls).toBe(true); expect(layout.clipped).toBe(true); }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const model = bar.getByRole('button', { name: 'Model · m0', exact: true });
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
    }
  });

  test('Single Entry and Runner Quick Settings share the composer alignment in both themes', async ({ page }) => {
    await setup(page);
    for (const theme of ['light', 'black']) {
      if (theme === 'black') {
        await chooseAppPreference(page, 'view', 'theme', 'black');
        await page.keyboard.press('Escape');
      }
      for (const width of [1440, 608]) {
        await page.setViewportSize({ width, height: 700 });
        for (const view of ['Single Entry', 'Runner 1']) {
          if (view === 'Single Entry') await page.getByRole('button', { name: view, exact: true }).click();
          else await runner(page, 0).click({ position: { x: 9, y: 12 } });
          await expect(page.locator('.task-panel, .task-panel-toggle, .task-panel-body')).toHaveCount(0);
          const row = await quickBar(page).boundingBox(), composer = await page.locator('.composer').boundingBox();
          expect(row.x).toBe(composer.x);
          expect(row.width).toBe(composer.width);
          expect(row.y + row.height).toBeLessThanOrEqual(composer.y);
          const names = await quickBar(page).locator('.quick-grid button').evaluateAll(nodes =>
            nodes.map(node => node.getAttribute('aria-label').split(' · ')[0]));
          expect(names).toEqual(['Provider', 'Account', 'Model', 'Reasoning effort', 'Fast off', 'Run Mode', 'Project / Target']);
          await expectQuickChoice(page, 'Model', 'm0');
        }
      }
    }
  });

  for (const view of ['Single Entry', 'Runner']) {
    test(`${view} Quick Settings popovers follow the row across the viewport midpoint`, async ({ page }) => {
      const extraTargetProjects = Array.from({ length: 24 }, (_, i) => 'Fixture project ' + (i + 1));
      await setup(page, false, { extraTargetProjects });
      if (view === 'Single Entry') await page.getByRole('button', { name: view, exact: true }).click();
      await page.setViewportSize({ width: 680, height: 580 });
      const composer = page.locator('textarea[data-instruction]');
      const target = quickField(page, 'Project / Target');
      const model = quickField(page, 'Model');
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

      const last = popup.getByRole('button', { name: 'Fixture project 24', exact: true });
      await expect(last).toBeAttached();
      await expect(last).not.toBeInViewport();
      await popup.hover();
      await page.mouse.wheel(0, 2400);
      await expect(last).toBeInViewport();
      await popup.focus();
      await page.keyboard.press('Escape');
      await expect(target).toBeFocused();
      await expect(popup).toHaveCount(0);

      await model.click();
      await expectPlacement(model, 'below');
      await expect(popup).toBeFocused();
      await page.locator('.hub-activity').click({ position: { x: 2, y: 2 } });
      await expect(popup).toHaveCount(0);
      await model.click();
      await popup.getByRole('button', { name: 'm2', exact: true }).click();
      await expect(model).toHaveText('m2');
      await expect(model).toBeFocused();
    });
  }

  test('Runner quick settings reuse startup options across elapsed time, tab changes and menu openings', async ({ page }) => {
    await page.clock.install();
    const bar = await setup(page);
    const trigger = bar.getByRole('button', { name: 'Model · m0' });
    const popup = bar.getByRole('dialog', { name: 'Model' });
    const requests = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests);
    await expect.poll(async () => (await requests()).map(r => [r.operation, r.offset]))
      .toEqual([['session_config.inspect', 0]]);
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
    await expectQuickChoice(page, 'Model', 'm1');
    await expect(bar).toHaveAttribute('aria-busy', 'false');
    await expect.poll(requests).toEqual(['inspect']);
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
      .toEqual([0, 0, 2, 4]);
    expect(sharedStartup.filter(([op]) => op === 'session_config.providers')).toHaveLength(1);
    expect(menus).toEqual([]);
    expect(change).toEqual(['plan', 'apply']);
  });

  test('Runner Quick Settings Activity stays stable through a second Fast change', async ({ page }) => {
    const bar = await setup(page);
    const activity = page.locator('.hub-activity');
    const progress = 'Hub Processing the settings change…';
    const success = 'Hub Settings application verified.';
    await bar.getByRole('button', { name: 'Fast off' }).click();
    await expect(bar.getByRole('button', { name: 'Fast on' })).toBeEnabled();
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

    await bar.getByRole('button', { name: 'Fast on' }).click();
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
    await expect(bar.getByRole('button', { name: 'Fast off' })).toHaveAttribute('aria-pressed', 'false');
    expect(await latestReceipt()).toMatchObject({ operation: 'session_config.apply', phase: 'completed',
      reply: { apply_status: 'applied' } });
    expect(await page.evaluate(() => window.__activityMessages)).toEqual([progress, success]);
    await quickField(page, 'Provider').click();
    await quickMenu(page).getByRole('button', { name: 'Codex', exact: true }).click();
    await expect(activity).toBeEmpty();
    expect(await latestReceipt()).toMatchObject({ operation: 'session_config.apply', phase: 'completed',
      reply: { apply_status: 'applied' } });
  });

  test('Runner Quick Settings Activity reports a failed destination catalog inspection', async ({ page }) => {
    const bar = await setup(page);
    await quickField(page, 'Account').click();
    const second = quickMenu(page).getByRole('button', { name: 'second', exact: true });
    await expect(second).toBeVisible();
    await page.evaluate(() => {
      window.__nativeFixture.sessions.get(window.__quickSession).feature.config.fault = 'missing';
    });
    await second.click();
    await expect(page.locator('.hub-activity')).toHaveText('Hub Settings processing failed.');
    await expect(bar.getByText(/CONFIG_STATE_CHANGED/)).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Account · first' })).toBeVisible();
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
    await bar.getByRole('button', { name: 'Fast off' }).click();
    await expect(bar.getByRole('button', { name: 'Fast on' })).toHaveAttribute('aria-pressed', 'true');
    await bar.getByRole('button', { name: 'Fast on' }).click();
    const accountReads = () => page.evaluate(() => window.__nativeFixture.sessions.get(window.__quickSession).feature.config.requests
      .filter(r => r.operation === 'session_config.inspect' && r.account?.profile_name === 'second').map(r => r.offset));
    expect(await accountReads()).toEqual([]);
    await choose('Account · first', 'second');
    const destinationModel = bar.getByRole('dialog').getByRole('button', { name: 's0', exact: true });
    await expect(destinationModel).toBeVisible();
    await expect(page.locator('.hub-activity')).toBeEmpty();
    await destinationModel.click();
    await expect.poll(() => page.evaluate(() => {
      const { current, requests } = window.__nativeFixture.sessions.get(window.__quickSession).feature.config;
      return { account: current.account.profile_name, last: requests.filter(r => !r.operation.endsWith('.inspect')).slice(-2) };
    })).toMatchObject({ account: 'second' });
    await expect(bar.getByRole('button', { name: 'Account · second' })).toBeVisible();
    await choose('Model · s0', 's1');
    await expect(bar.getByRole('button', { name: 'Fast unavailable for this model' })).toHaveAttribute('aria-disabled', 'true');
    expect(await accountReads()).toEqual([0, 2, 4]);
    await choose('Run Mode · Task Run', 'Direct Run');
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
    await expect(bar.getByRole('dialog').getByRole('button', { name: 'second', exact: true })).toHaveCount(0);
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
