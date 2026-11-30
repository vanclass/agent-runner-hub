import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('shared option collection joins overlapping sessions without borrowing settings evidence', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerOptionCatalogs } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const catalogs = new RunnerOptionCatalogs();
    const a = createConfigHarness('a', 1, catalogs), b = createConfigHarness('b', 2, catalogs);
    b.fixture.current.run_mode = 'issue-run'; b.fixture.revision = 'c'.repeat(64); b.fixture.changed();
    a.fixture.hold = true; a.service.prepareOptions(); b.service.prepareOptions();
    const demand = b.service.inspect(undefined, true);
    const overlap = [a.fixture.requests.length, b.fixture.requests.length];
    a.fixture.hold = false; a.fixture.complete(); await demand;
    return { overlap, a: a.fixture.requests.map(r => r.offset), b: b.fixture.requests.map(r => r.offset),
      shared: a.service.currentCatalog.options === b.service.currentCatalog.options,
      local: [b.service.catalog.identity.session, b.service.actual.current.run_mode, b.service.actual.revision],
      model: b.service.currentCatalog.options.models[0] };
  });
  expect(result).toMatchObject({ overlap: [1, 0], a: [0, 2, 4], b: [0], shared: true,
    local: ['b', 'issue-run', 'c'.repeat(64)],
    model: { id: 'm0', reasoning_efforts: ['medium', 'high'], service_tiers: ['default', 'fast'] } });
});

test('startup warms saved accounts through the matching effective Provider and reuses them on return', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerOptionCatalogs } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const catalogs = new RunnerOptionCatalogs();
    const { fixture, service } = createConfigHarness('a', 1, catalogs);
    const [first, second, claude] = fixture.accounts;
    catalogs.prepare('d:\\Runner', [second, claude]);
    const collect = async () => { service.prepareOptions(); await service.lookupOptions(); };
    await collect();
    service.prepareOptions(); await service.lookupOptions(second);
    const startup = fixture.requests.map(r => [r.account?.profile_name ?? 'current', r.offset]);
    const wrongProvider = service.optionsFor(claude) ?? await service.lookupOptions(claude);
    fixture.current.account = claude; fixture.changed(); await collect();
    const claudeOptions = service.currentCatalog.options;
    fixture.current.account = second; fixture.changed(); await collect();
    const secondModel = service.currentCatalog.options.models[0].id;
    fixture.current.account = first; fixture.changed(); await collect();
    return { startup, wrongProvider, claudeAccounts: claudeOptions.accounts,
      common: service.currentCatalog.options.targets === claudeOptions.targets,
      secondModel, firstModel: service.currentCatalog.options.models[0].id,
      requests: fixture.requests.length, onlyReads: fixture.requests.every(r => r.operation === 'session_config.inspect') };
  });
  expect(result).toEqual({ startup: [['current', 0], ['current', 2], ['current', 4], ['second', 0], ['second', 2], ['second', 4]],
    wrongProvider: undefined, claudeAccounts: [{ agent_id: 'claude', profile_name: 'first' }],
    common: true, secondModel: 's0', firstModel: 'm0', requests: 9, onlyReads: true });
});

test('a session verification page updates complete options for peers without enumerating again', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerOptionCatalogs } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const catalogs = new RunnerOptionCatalogs();
    const a = createConfigHarness('a', 1, catalogs), b = createConfigHarness('b', 2, catalogs);
    await a.service.lookupOptions();
    const inspect = b.fixture.inspection.bind(b.fixture);
    b.fixture.inspection = (...args) => {
      const page = inspect(...args);
      page.options_page.totals.models = 1;
      page.options_page.next_offset = 2;
      page.options.models = [{ id: 'updated', reasoning_efforts: ['high'], service_tiers: ['default'] }];
      return page;
    };
    await b.service.inspect(undefined, true, true);
    return { models: a.service.currentCatalog.options.models, peerStillObserved: a.service.actual.current.model.id,
      pages: [a.fixture.requests.map(r => r.offset), b.fixture.requests.map(r => r.offset)] };
  });
  expect(result).toEqual({
    models: [{ id: 'updated', reasoning_efforts: ['high'], service_tiers: ['default'] }],
    peerStillObserved: 'm0', pages: [[0, 2, 4], [0]],
  });
});

test('late inspection and plan replies cannot cross a Provider change and return', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { fixture, service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    const switchAwayAndBack = () => {
      service.observe(fixture.session, 'ready', fixture.features, 'claude');
      service.observe(fixture.session, 'ready', fixture.features, 'codex');
    };
    const complete = async operation => {
      switchAwayAndBack();
      await new Promise(resolve => setTimeout(resolve, 0));
      fixture.complete();
      await operation;
    };
    fixture.holdOperation = 'session_config.inspect';
    await complete(service.inspect());
    const staleRead = [!!service.actual, !!service.catalog];
    fixture.holdOperation = '';
    await service.inspect();
    service.setDraft({ model: { id: 'm2', reasoning_effort: 'high' }, run_mode: 'issue-run' });
    fixture.holdOperation = 'session_config.plan';
    await complete(service.createPlan());
    await service.apply();
    return { staleRead, plan: !!service.plan, draft: service.draft, canApply: service.canApply,
      attempts: fixture.requests.filter(r => r.operation === 'session_config.apply').length };
  });
  expect(result).toEqual({ staleRead: [false, false], plan: false, canApply: false, draft: { run_mode: 'issue-run' }, attempts: 0 });
});

test('a Provider change during attachment admission leaves the work unsent', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { fixture, service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    const { submitConfiguredWork } = await import('/src/hub/runnerSubmission.ts');
    let submitted = 0, admitted = false;
    const work = { supports: () => true, blocked: false, busy: false, submit: () => { submitted++; } };
    const defaults = { accountIdentity: fixture.current.account, runMode: 'task-run' };
    try {
      await submitConfiguredWork(service, work, defaults, 'Target\nOwner: Project\nProject: Explicit\nGoal\nExample', async () => {
        admitted = true;
        service.observe(fixture.session, 'ready', fixture.features, 'claude');
      });
    } catch (error) {
      return { submitted, admitted, key: error.text?.key };
    }
    return { submitted, admitted };
  });
  expect(result).toEqual({ submitted: 0, admitted: true, key: 'config.stalePlan' });
});

test('unavailable startup model choices wait for observed account setup completion', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    const { HubSelections } = await import('/src/hub/HubSelections.ts');
    fixture.current.target = '';
    let setupRequired = true;
    fixture.changed = () => service.observe(fixture.session, 'ready', structuredClone(fixture.features),
      fixture.current.account.agent_id, fixture.current.account.profile_name, undefined, setupRequired);
    fixture.changed();
    const inspect = fixture.inspection.bind(fixture);
    fixture.inspection = (...args) => {
      const reply = inspect(...args);
      if (!setupRequired) return reply;
      reply.model_catalog_status = 'unavailable'; reply.options.models = []; reply.options_page.totals.models = 0;
      reply.options_page.next_offset = reply.options_page.totals.accounts > reply.options_page.offset + 2
        ? reply.options_page.offset + 2 : null;
      return reply;
    };
    const saved = { initialized: true, target: { binding_state: 'bound', owner: 'Project', project: 'Exact' } };
    const choices = new HubSelections(() => service, () => {}, saved);
    await choices.inspectOptions();
    const requests = fixture.requests.length;
    for (let i = 0; i < 5; i++) choices.initialize();
    const pending = { catalog: !!choices.catalog, detail: choices.detail,
      actual: service.currentCatalog.inspection.model_catalog_status, requests, after: fixture.requests.length };
    setupRequired = false;
    fixture.changed();
    await choices.inspectOptions();
    return { ...pending, defaults: choices.defaults, models: service.currentCatalog.options.models.map(model => model.id) };
  });
  expect(result.defaults).toEqual({ initialized: true, target: { binding_state: 'bound', owner: 'Project', project: 'Exact' } });
  expect(result).toMatchObject({ catalog: true, detail: '', actual: 'unavailable' });
  expect(result.after).toBe(result.requests);
  expect(result.models).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
});

test('missing Provider evidence keeps only independent configuration choices', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    fixture.changed = () => service.observe(fixture.session, 'ready', structuredClone(fixture.features));
    fixture.changed();
    await service.inspect();
    return { options: service.catalog.options, effective: service.actual.effective.agent_id, requests: fixture.requests };
  });
  expect(result.effective).toBe('codex');
  expect(result.options.accounts).toEqual([]);
  expect(result.options.models).toEqual([]);
  expect(result.options.targets).toHaveLength(2);
  expect(result.options.run_modes).toContain('task-run');
  expect(result.requests.every(r => r.operation === 'session_config.inspect')).toBe(true);
});

test('configured no-op submission uses the first settings page even when later options fail', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { submitConfiguredWork } = await import('/src/hub/runnerSubmission.ts');
    const { fixture, service } = createConfigHarness();
    fixture.fault = 'missing';
    const submissions = [];
    const work = { supports: () => true, blocked: false, busy: false,
      submit: async text => { submissions.push(text); return {}; } };
    await submitConfiguredWork(service, work, { accountIdentity: fixture.current.account, runMode: 'task-run',
      model: { model: 'm0', reasoning_effort: 'medium', service_tier: 'default' } }, 'Target\nOwner: Project\nProject: Explicit\nGoal\none', async () => undefined);
    return { requests: fixture.requests.map(r => r.operation), submissions };
  });
  expect(result.requests).toEqual(['session_config.inspect']);
  expect(result.submissions).toEqual(['Target\nOwner: Project\nProject: Explicit\nGoal\none']);
});

test('Provider discovery drops the obsolete wait for a retired catalog receipt', async ({ page }) => {
  await page.goto('/');
  expect(await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { fixture, service } = createConfigHarness();
    const submit = fixture.submit.bind(fixture);
    fixture.submit = (id, request) => request.operation === 'session_config.inspect'
      ? Promise.resolve({ state: 'submitted', id: 999, generation: 1 }) : submit(id, request);
    const retired = service.lookupOptions();
    fixture.current.account = { agent_id: 'none', profile_name: '' };
    fixture.features.sessionConfig.operations.push('session_config.providers');
    fixture.changed();
    await Promise.race([retired, new Promise(resolve => setTimeout(resolve, 100))]);
    service.prepareOptions();
    while (service.providersRefreshing) await new Promise(resolve => setTimeout(resolve, 5));
    return { stillWaiting: service.optionsRefreshing, agent: service.providers?.current_agent_id };
  })).toEqual({ stillWaiting: false, agent: 'none' });
});

test('Provider None discovers Providers and defers every inspection until activation', async ({ page }, info) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { fixture, service } = createConfigHarness();
    fixture.features.sessionConfig.operations.push('session_config.providers', 'session_config.select_provider');
    fixture.current.account = { agent_id: 'none', profile_name: '' };
    fixture.changed();
    service.prepareOptions();
    while (service.providersRefreshing) await new Promise(resolve => setTimeout(resolve, 5));
    await service.lookupOptions();
    await service.inspect();
    await service.selectTestAccount('codex');
    const inactive = fixture.requests.map(r => r.operation);
    const switched = await service.selectProvider('codex');
    service.prepareOptions();
    await service.inspect();
    return { inactive, switched, active: service.currentCatalog?.inspection.effective.agent_id };
  });
  await info.attach('provider-requests', { body: JSON.stringify(result), contentType: 'application/json' });
  expect(result).toEqual({ inactive: ['session_config.providers'], switched: { confirmed: true, changed: true }, active: 'codex' });
});

test('configured submission with matching observed settings proceeds during an unfinished catalog read', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { submitConfiguredWork } = await import('/src/hub/runnerSubmission.ts');
    const { fixture, service } = createConfigHarness();
    const submitted = [];
    const work = { supports: () => true, blocked: false, busy: false,
      submit: async text => { submitted.push(text); } };
    fixture.hold = true;
    service.prepareOptions();
    const observation = { selection: fixture.inspection().effective, run_mode: 'task-run',
      target: { binding_state: 'bound', owner: 'Workspace', project: '' }, attention: { account_setup_required: false } };
    await submitConfiguredWork(service, work, { accountIdentity: fixture.current.account, runMode: 'task-run' },
      'Target\nOwner: Workspace\nProject: agent-workspace\nGoal\none', async () => undefined, undefined, observation);
    const held = { requested: fixture.requests.length, loading: service.optionsRefreshing, foreground: service.busy };
    fixture.hold = false;
    fixture.complete();
    return { held, submitted };
  });
  expect(result.held).toEqual({ requested: 1, loading: true, foreground: false });
  expect(result.submitted).toEqual(['Target\nOwner: Workspace\nProject: agent-workspace\nGoal\none']);
});

test('warm configured submission reuses matching authenticated settings without another request', async ({ page }, info) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { submitConfiguredWork } = await import('/src/hub/runnerSubmission.ts');
    const { fixture, service } = createConfigHarness();
    await service.inspect();
    const submit = fixture.submit.bind(fixture);
    fixture.submit = async (id, request) => {
      if (request.operation === 'session_config.inspect') await new Promise(resolve => setTimeout(resolve, 100));
      return submit(id, request);
    };
    const before = fixture.requests.length, started = performance.now();
    let delivered = false;
    await submitConfiguredWork(service, { supports: () => true, blocked: false, busy: false,
      submit: async () => { delivered = true; } }, { accountIdentity: fixture.current.account, runMode: 'task-run' },
    'Target\nOwner: Workspace\nProject: agent-workspace\nGoal\none', async () => undefined);
    return { delivered, requests: fixture.requests.slice(before).map(r => r.operation), elapsedMs: performance.now() - started };
  });
  await info.attach('submission-requests', { body: JSON.stringify(result), contentType: 'application/json' });
  expect(result.delivered).toBe(true);
  expect(result.requests).toEqual([]);
});

test('a settings observation retains choices and leaves a reviewed plan for authoritative stale rejection', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { fixture, service } = createConfigHarness();
    await service.inspect();
    service.setDraft({ model: { id: 'm2', reasoning_effort: 'high' } });
    await service.createPlan();
    const { plan, draft, progress } = service;
    fixture.current.target = 'project:Exact';
    fixture.revision = 'd'.repeat(64);
    fixture.changed();
    service.prepareOptions();
    const retained = plan === service.plan && draft === service.draft && progress === service.progress;
    const inspections = fixture.requests.filter(r => r.operation === 'session_config.inspect').length;
    await service.apply();
    return { retained, inspections, error: service.error, outcome: service.latestApplication?.result?.apply_status,
      uncertain: service.uncertain, last: fixture.requests.at(-1)?.operation };
  });
  expect(result).toEqual({ retained: true, inspections: 3, error: { key: 'config.stalePlan' },
    outcome: 'rejected', uncertain: false, last: 'session_config.apply' });
});

test('unbound native startup preserves verified choices without choosing a target', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    const { HubSelections } = await import('/src/hub/HubSelections.ts');
    const { configToEntryDefaults } = await import('/src/hub/runnerConfigDefaults.ts');
    fixture.current.target = '';
    fixture.changed();
    const observation = () => ({ target: { binding_state: 'unset', owner: '', project: '' },
      selection: service.actual?.effective });
    const selections = new HubSelections(() => service, () => {}, {}, () => {}, () => true, observation);
    await selections.inspectOptions();
    const before = structuredClone(selections.defaults), available = !!selections.catalog;
    const catalog = service.currentCatalog, current = service.actual.current;
    const uncertain = configToEntryDefaults(current, catalog, { ...observation(), target: { binding_state: 'bound', owner: 'Project', project: 'Exact' } });
    const unknown = configToEntryDefaults({ ...current, target: 'project:missing' }, catalog, observation());
    selections.setDefault('target', { binding_state: 'bound', owner: 'Project', project: 'Exact' });
    return { available, before, selected: selections.defaults.target, uncertain: !!uncertain, unknown: !!unknown,
      readOnly: fixture.requests.every(r => r.operation === 'session_config.inspect') };
  });
  expect(result.available).toBe(true);
  expect(result.before).not.toHaveProperty('target');
  expect(result.before).toEqual({});
  expect(result.selected).toEqual({ binding_state: 'bound', owner: 'Project', project: 'Exact' });
  expect(result.uncertain).toBe(false); expect(result.unknown).toBe(false);
  expect(result.readOnly).toBe(true);
});

test('session config binds identity only after an authenticated ready snapshot', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerConfigService } = await import('/src/hub/RunnerConfigService.ts');
    const { ConfigFixture } = await import('/tests/fixtures/sessionConfig.ts');
    const fixture = new ConfigFixture('startup', 7), identity = { session: 'startup', generation: 7 };
    const service = new RunnerConfigService({ identity: () => identity, available: () => true,
      submit: (id, request) => fixture.submit(id, request) }, () => {});
    service.observe('startup', 'connecting', { generation: 0, sessionConfig: null, results: [] });
    fixture.changed = () => service.observe('startup', 'ready', structuredClone(fixture.features), fixture.current.account.agent_id);
    fixture.changed(); await service.inspect();
    return { activity: service.activity, identity: service.catalog.identity };
  });
  expect(result).toEqual({ activity: 'idle', identity: { session: 'startup', generation: 7 } });
});

test('session config verifies destination pages and preserves exact plan/apply evidence', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { service, fixture } = createConfigHarness();
    await service.inspect();
    const first = service.catalog.options.models.map(m => m.id);
    await service.selectAccount(fixture.accounts[1]);
    const destination = service.catalog.options.models.map(m => m.id);
    const unchanged = fixture.current.account.profile_name;
    await service.createPlan();
    const invalid = service.plan?.plan_status === 'invalid' && service.plan.errors.includes('CONFIG_MODEL_INVALID');
    service.setDraft({ model: { id: 's0', reasoning_effort: 'high' }, service_tier: 'fast',
      run_mode: 'direct-run', root: 'C:/explicit-root', target: 'project:Exact' });
    await service.createPlan();
    const plan = structuredClone(service.plan);
    await service.apply();
    return { first, destination, unchanged, invalid, plan,
      requests: fixture.requests, result: service.latestApplication, actual: service.latestApplication.result.current };
  });
  expect(result.first).toEqual(['m0', 'm1', 'm2', 'm3', 'm4']);
  expect(result.destination).toEqual(['s0', 's1', 's2', 's3', 's4']);
  expect(result.unchanged).toBe('first'); expect(result.invalid).toBe(true);
  const request = result.requests.find(r => r.operation === 'session_config.apply');
  expect(request.desired).toEqual(result.plan.desired); expect(request.revision).toBe(result.plan.revision);
  expect(request.plan_id).toBe(result.plan.plan_id); expect(request).not.toHaveProperty('options_revision');
  const pages = result.requests.filter(r => r.operation === 'session_config.inspect' && r.account);
  expect(pages.map(r => r.offset)).toEqual([0, 2, 4]);
  expect(pages.slice(1).every(p => p.options_revision === 'b'.repeat(64))).toBe(true);
  expect(result.result.result.results.every(r => r.outcome === 'success')).toBe(true);
  expect(result.result.verification).toBe('verified'); expect(result.actual.account.profile_name).toBe('second');
});

for (const fault of ['token', 'revision', 'totals', 'account', 'offset', 'next', 'duplicate', 'unavailable', 'short', 'missing']) {
  test(`session config discards the entire list on ${fault} page evidence`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async fault => {
      const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
      const { service, fixture } = createConfigHarness(); fixture.fault = fault;
      await service.inspect(); const discarded = service.catalog === undefined;
      fixture.fault = ''; await service.inspect();
      return { discarded, complete: service.catalog?.options.models.length,
        offsets: fixture.requests.filter(r => r.operation === 'session_config.inspect').map(r => r.offset) };
    }, fault);
    expect(result.discarded).toBe(true); expect(result.complete).toBe(5);
    expect(result.offsets).toEqual([0, 2, 0, 2, 4]);
  });
}

test('unguarded config capabilities cannot establish even a complete single page', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { service, fixture } = createConfigHarness();
    fixture.features.sessionConfig.options_revision = false; fixture.changed();
    await service.inspect(); const incomplete = !service.catalog, requests = fixture.requests.length;
    const original = fixture.inspection.bind(fixture);
    fixture.inspection = (...args) => {
      const page = original(...args); page.options.models = page.options.models.slice(0, 1); page.options.accounts = page.options.accounts.slice(0, 2);
      page.options_page = { offset: 0, totals: { targets: 2, accounts: 2, models: 1 }, next_offset: null };
      return page;
    };
    await service.inspect(); return { incomplete, requests, complete: !!service.catalog };
  });
  expect(result).toEqual({ incomplete: true, requests: 0, complete: false });
});

for (const evidence of [undefined, null, '', 'bad', 'A'.repeat(64)]) {
  test(`config rejects invalid options_revision ${String(evidence)}`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async evidence => {
      const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
      const inspect = fixture.inspection.bind(fixture);
      fixture.inspection = (...args) => ({ ...inspect(...args), options_revision: evidence });
      await service.inspect();
      return { catalog: !!service.catalog, actual: !!service.actual, count: fixture.requests.length };
    }, evidence);
    expect(result).toEqual({ catalog: false, actual: false, count: 1 });
  });
}

for (const status of ['invalid', 'confirmation_required']) {
  test(`session config disables apply for ${status} plans`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async status => {
      const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
      await service.inspect(); service.setDraft({ run_mode: 'issue-run' }); fixture.planStatus = status;
      await service.createPlan(); await service.apply();
      return { status: service.plan.plan_status, canApply: service.canApply, applyCount: fixture.requests.filter(r => r.operation.endsWith('.apply')).length };
    }, status);
    expect(result).toEqual({ status, canApply: false, applyCount: 0 });
  });
}

test('draft edits and fresh Runner state invalidate plans without silently replanning', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    await service.inspect(); service.setDraft({ run_mode: 'issue-run' }); await service.createPlan();
    service.setDraft({ run_mode: 'direct-run', root: 'C:/root' }); const edited = !service.canApply && !service.plan;
    await service.createPlan(); fixture.revision = 'f'.repeat(64); await service.apply();
    return { edited, stale: !service.plan, applyCount: fixture.requests.filter(r => r.operation.endsWith('.apply')).length };
  });
  expect(result).toEqual({ edited: true, stale: true, applyCount: 1 });
});

for (const outcome of ['partial', 'cancelled', 'failed', 'unknown']) {
  test(`session config preserves ${outcome} owner results and prior receipts`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async outcome => {
      const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
      await service.inspect(); service.setDraft({ model: { id: 'm2', reasoning_effort: 'high' }, service_tier: 'fast', run_mode: 'issue-run' });
      await service.createPlan(); fixture.applyOutcome = outcome; await service.apply();
      fixture.current.run_mode = 'issue-run'; await service.inspect();
      await service.apply();
      return { application: service.latestApplication, uncertain: service.uncertain,
        count: fixture.requests.filter(r => r.operation.endsWith('.apply')).length };
    }, outcome);
    expect(result.application.result.apply_status).toBe(outcome);
    expect(result.application.result.results.map(r => r.outcome)).toEqual(outcome === 'partial'
      ? ['success', 'failed', 'not_attempted'] : [outcome, 'not_attempted', 'not_attempted']);
    expect(result.uncertain).toBe(outcome === 'unknown'); expect(result.count).toBe(1);
  });
}

test('confirmed commits use Runner receipts without pre-apply or final inspection', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    await service.inspect(); service.setDraft({ run_mode: 'issue-run' }); await service.createPlan();
    const requestCount = fixture.requests.length;
    await service.apply();
    return { application: service.latestApplication, requests: fixture.requests.slice(requestCount) };
  });
  expect(result.application.result.results[0].outcome).toBe('success');
  expect(result.application.verification).toBe('verified');
  expect(result.requests.map(request => request.operation)).toEqual(['session_config.apply']);
});

test('queued and terminal interactions are not commits; close fences late receipts to the owning session', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const a = createConfigHarness('first', 1), b = createConfigHarness('second', 2);
    a.fixture.hold = true; const pending = a.service.inspect(); await new Promise(r => setTimeout(r, 0));
    const queued = { state: a.service.progress.state, actual: a.service.actual };
    const receipt = a.fixture.features.results.at(-1); receipt.state = 'pending-interaction'; receipt.phase = 'awaiting_interaction'; a.fixture.changed();
    const interacting = a.service.progress.state;
    a.service.close(); await pending; a.fixture.complete(); await b.service.inspect();
    return { queued, interacting, closed: a.service.activity, late: a.service.actual, other: b.service.catalog.identity.session };
  });
  expect(result.queued).toEqual({ state: 'queued', actual: undefined }); expect(result.interacting).toBe('pending-interaction');
  expect(result.closed).toBe('closed'); expect(result.late).toBeUndefined(); expect(result.other).toBe('second');
});

test('saved defaults map exact candidate IDs and refuse to infer account identity from profile labels', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness(); await service.inspect();
    const { entryDefaultsToDesired, configToEntryDefaults } = await import('/src/hub/runnerConfigDefaults.ts');
    const defaults = { target: { binding_state: 'bound', owner: 'Project', project: 'Exact' }, account: 'second',
      model: { model: 'm0', reasoning_effort: 'high', service_tier: 'fast', agent_id: 'codex' }, runMode: 'direct-run' };
    const unproven = entryDefaultsToDesired(defaults, service.observedAgentId, 'task-run');
    const observation = { selection: service.actual.effective };
    const matchingLabel = entryDefaultsToDesired({ ...defaults, account: 'first' }, service.observedAgentId, 'task-run');
    const explicitIds = entryDefaultsToDesired({ model: defaults.model, target: defaults.target, runMode: defaults.runMode },
      service.observedAgentId, 'task-run');
    const saved = configToEntryDefaults(service.actual.current, service.catalog, observation);
    return { unproven, matchingLabel, explicitIds, saved };
  });
  expect(result.unproven).toEqual(result.explicitIds);
  expect(result.matchingLabel).toEqual(result.explicitIds);
  expect(result.matchingLabel.desired).not.toHaveProperty('account');
  expect(result.explicitIds.unresolved).toEqual(['root']);
  expect(result.explicitIds.desired.model).toEqual({ id: 'm0', reasoning_effort: 'high' });
  expect(result.explicitIds.desired.service_tier).toBe('fast');
  expect(result.saved).toEqual({ target: { binding_state: 'bound', owner: 'Workspace', project: '' }, accountIdentity: { agent_id: 'codex', profile_name: 'first' }, runMode: 'task-run',
    model: { model: 'm0', reasoning_effort: 'medium', service_tier: 'default', agent_id: 'codex' } });
});
