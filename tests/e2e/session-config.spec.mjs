import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('structured transport and workload diagnostics retain separate causes', async ({ page }) => {
  await page.goto('/');
  const details = await page.evaluate(async () => {
    const { transportDetail, workloadDetail } = await import('/src/hub/runnerConfigContract.ts');
    return [
      transportDetail('run.status', { code: 'CHANNEL_CLOSED', messages: [
        'secret="first \\"hidden\\" part" intact', 'Authorization: Bearer hidden',
        'Cookie: a=hidden; b=hidden', 'reconnect'], password: 'hidden' }),
      workloadDetail({ code: 'REJECTED', diagnostics: ['first', 'second'],
        reply: { secondary_diagnostics: [{ failure_detail: "password='private tail' failed" }] } }),
    ];
  });
  expect(details).toEqual([
    'Hub run.status transport: CHANNEL_CLOSED\nsecret=[redacted] intact\nAuthorization: Bearer [redacted]\nCookie: [redacted]\nreconnect',
    'REJECTED\nfirst\nsecond · failure_detail = password=[redacted] failed',
  ]);
});

test('Catalog extensions preserve page identity and transport reasons survive planning', async ({ page }) => {
  await page.goto('/');
  const evidence = await page.evaluate(async () => {
    const { destinationPage } = await import('/src/hub/runnerConfigContract.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { tr } = await import('/src/hub/i18n.ts');
    const page = { api_version: 1, agent_id: 'codex', account: null, options_revision: 'a'.repeat(64),
      options: { accounts: [], metadata: true }, options_page: { offset: 0, next_offset: null,
        totals: { accounts: 0, additional_count: 4 } } };
    const { service, fixture } = createConfigHarness();
    fixture.submit = async () => {
      throw Error('native channel closed · access_token=private · peer lost\n'
        + 'password="private tail" after\nCookie: a=private; b="second part"; retry later\n'
        + "api_key='private tail' Authorization: Basic private== Bearer private sk-1234567890123456 end");
    };
    service.setDraft({ target: 'workspace' });
    await service.createPlan();
    return { valid: !!destinationPage(page, { agent_id: 'codex' }, 0, 32),
      crossed: !!destinationPage(page, { agent_id: 'claude' }, 0, 32),
      error: tr(service.error), canApply: service.canApply };
  });
  expect(evidence).toEqual({ valid: true, crossed: false, canApply: false,
    error: expect.stringContaining('Hub session_config.plan transport: Error: native channel closed · access_token=[redacted] · peer lost') });
  expect(evidence.error).not.toMatch(/private|tail|second part|123456789/);
  expect(evidence.error).toContain('password=[redacted] after\nCookie: [redacted]; retry later\n'
    + 'api_key=[redacted] Authorization: Basic [redacted] Bearer [redacted] [redacted] end');
});

test('Director joint plans reconcile success, partial and failed readback without replay', async ({ page }) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const values = (art, language) => ({ automatic_art_director: art, automatic_language_director: language });
    const rows = [];
    for (const outcome of ['', 'partial', 'unreadable', 'unknown']) {
      const { service, fixture } = createConfigHarness();
      Object.assign(fixture.current, values(true, false));
      Object.assign(fixture.availability, values(true, true));
      await service.inspect();
      fixture.postApplyFailure = outcome === 'unreadable';
      fixture.applyOutcome = fixture.postApplyFailure ? '' : outcome;
      service.setDraft(values(false, true));
      await service.createPlan();
      const { desired, revision, plan_id } = service.plan;
      const receipt = await service.apply();
      const [apply, read] = fixture.requests.slice(-2);
      const current = service.settings;
      rows.push([receipt.result.results.map(step => step.outcome),
        current.automatic_art_director, current.automatic_language_director, read.operation,
        JSON.stringify(apply) === JSON.stringify({ operation: 'session_config.apply', api_version: 1, desired, revision, plan_id }),
        fixture.requests.filter(request => request.operation === 'session_config.apply').length]);
    }
    return rows;
  });
  const check = (outcomes, art, language) => [outcomes, art, language, 'session_config.inspect', true, 1];
  expect(results).toEqual([
    check(['success', 'success'], false, true),
    check(['success', 'failed'], false, false),
    check(['success', 'success'], undefined, undefined),
    check(['unknown', 'not_attempted'], true, false),
  ]);
});

test('Director discovery after reconnect requires all projections', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const key = 'automatic_language_director';
    const { fixture, service } = createConfigHarness();
    Object.assign(fixture.current, { [key]: false, automatic_art_director: true });
    Object.assign(fixture.availability, { [key]: true, automatic_art_director: true });
    const inspect = fixture.inspection.bind(fixture), values = [];
    for (const field of ['', '', 'current', 'availability', 'setting_application', 'next_execution']) {
      fixture.inspection = (...args) => {
        const page = inspect(...args);
        if (field) delete page[field][key];
        return page;
      };
      fixture.changed();
      await service.inspect();
      values.push([service.settings[key], service.settings.automatic_art_director]);
      service.observe('fixture-a', 'connecting');
      fixture.current[key] = true;
    }
    return values;
  });
  expect(result).toEqual([[false, true], [true, true], ...Array(4).fill([undefined, true])]);
});

test('Latest catalog, plan preview and next execution retain separate identities', async ({ page }) => {
  await page.goto('/');
  const evidence = await page.evaluate(async () => {
    const { isInspection, isPlan, isApply } = await import('/src/hub/runnerConfigContract.ts');
    const { ConfigFixture } = await import('/tests/fixtures/sessionConfig.ts');
    const fixture = new ConfigFixture();
    fixture.features.sessionConfig.latest_model_selection = true;
    fixture.features.sessionConfig.latest_preference_restore = true;
    fixture.latestEfforts = ['low'];
    const inspection = fixture.inspection();
    const intent = { agent_id: 'codex', id: 'Latest', reasoning_effort: 'max' };
    const explicit = fixture.plan({ model: intent });
    const plan = fixture.plan({ model: { ...intent, restore: true } });
    const applied = { api_version: 1, atomic: false, apply_status: 'applied', outcome_unknown: false,
      results: [{ setting: 'model', owner_status: 'SUCCESS', outcome: 'success', committed: plan.resolved }],
      current: { ...fixture.current, ...plan.resolved },
      next_execution: { model: { id: 'fixture-concrete', reasoning_effort: 'low' }, service_tier: 'default' } };
    const valid = explicit.plan_status === 'invalid' && explicit.errors.includes('CONFIG_MODEL_INVALID')
      && plan.plan_status === 'ready' && plan.effective_model.reasoning_effort === 'low'
      && !('restore' in plan.resolved.model) && isInspection(inspection) && isPlan(plan) && isApply(applied, plan);
    inspection.options.models[0].agent_id = 'claude';
    return { valid, crossed: isInspection(inspection), incomplete: isPlan({ ...plan, effective_model: {} }),
      malformed: isApply({ ...applied, next_execution: { model: intent } }, plan) };
  });
  expect(evidence).toEqual({ valid: true, crossed: false, incomplete: false, malformed: false });
});

test('ordinary unsupported Latest edits cannot apply or turn into a restore', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { fixture, service } = createConfigHarness();
    fixture.latestEfforts = ['low'];
    Object.assign(fixture.features.sessionConfig, { latest_model_selection: true, latest_preference_restore: true });
    fixture.current.model = { id: 'Latest', reasoning_effort: 'low' };
    fixture.changed();
    const attempts = [];
    for (const model of [{ reasoning_effort: 'max' }, { id: 'Latest', reasoning_effort: 'max' }]) {
      service.setDraft({ model });
      await service.createPlan();
      attempts.push({ errors: service.plan.errors, canApply: service.canApply });
    }
    return { attempts, writes: fixture.requests.map(r => r.desired) };
  });
  expect(result.attempts).toEqual(Array(2).fill({ errors: ['CONFIG_MODEL_INVALID'], canApply: false }));
  expect(result.writes).toEqual([{ model: { reasoning_effort: 'max' } },
    { model: { id: 'Latest', agent_id: 'codex', reasoning_effort: 'max' } }]);
});

test('Single Entry replaces only the completed installation, Provider and exact profile', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { SingleEntryCatalogs } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const entry = new SingleEntryCatalogs();
    const collect = async (root, provider, name, id) => {
      const { fixture, service } = createConfigHarness(id, 1, entry);
      fixture.features.runnerRoot = root;
      fixture.accounts.push({ agent_id: 'codex', profile_name: 'First' });
      fixture.current.account = fixture.accounts.find(a => a.agent_id === provider && a.profile_name === name);
      fixture.models = () => [{ id, reasoning_efforts: ['high'], service_tiers: ['default'] }];
      fixture.changed();
      await service.lookupOptions();
      service.close();
    };
    await collect('D:/Runner', 'codex', 'first', 'obsolete');
    await collect('D:/Runner', 'codex', 'First', 'capitalized');
    await collect('D:/Runner', 'claude', 'first', 'other-provider');
    await collect('D:/Other', 'codex', 'first', 'other-installation');
    await collect('d:/runner/', 'codex', 'first', 'replacement');
    return ['D:/Runner', 'D:/Other'].map(root => entry.quickSettings(root).models.map(row => row.id).sort());
  });
  expect(result).toEqual([['capitalized', 'other-provider', 'replacement'], ['other-installation']]);
});

test('failed refresh retains prior choices without lending them to a new Runner', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { SingleEntryCatalogs } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const entry = new SingleEntryCatalogs();
    const a = createConfigHarness('a', 1, entry);
    await a.service.lookupOptions();
    const before = a.service.quickSettingsCatalog.models;
    a.fixture.features.sessionConfig.latest_model_selection = true;
    a.fixture.fault = 'token';
    a.fixture.changed();
    await a.service.lookupOptions();
    const b = createConfigHarness('b', 2, entry);
    b.fixture.fault = 'token';
    await b.service.lookupOptions();
    const after = a.service.quickSettingsCatalog.models;
    a.service.close();
    return { preserved: [after, entry.quickSettings('D:/Runner').models].every(rows =>
      JSON.stringify(rows) === JSON.stringify(before)), fresh: b.service.quickSettingsCatalog.models,
      offsets: a.fixture.requests.map(r => r.offset), size: before.length };
  });
  expect(result).toEqual({ preserved: true, fresh: [], offsets: [0, 2, 4, 0, 2], size: 5 });
});

test('independent reads join local demand and late results cannot replace newer Single Entry options', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { SingleEntryCatalogs } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const catalogs = new SingleEntryCatalogs();
    const a = createConfigHarness('a', 1, catalogs), b = createConfigHarness('b', 2, catalogs);
    b.fixture.current.run_mode = 'issue-run'; b.fixture.revision = 'c'.repeat(64); b.fixture.changed();
    a.fixture.models = () => [{ id: 'older', reasoning_efforts: ['high'], service_tiers: ['default'] }];
    a.fixture.hold = true;
    const late = a.service.lookupOptions();
    b.service.prepareOptions();
    const demand = b.service.inspect(undefined, true);
    const overlap = [a.fixture.requests.length, b.fixture.requests.length];
    await demand;
    a.fixture.hold = false; a.fixture.complete(); await late;
    const older = a.service.currentCatalog.options.models[0].id;
    const shared = a.service.currentCatalog.options === b.service.currentCatalog.options;
    const local = [b.service.catalog.identity.session, b.service.actual.current.run_mode, b.service.actual.revision];
    a.service.close(); b.service.close();
    return { overlap, a: a.fixture.requests.map(r => r.offset), b: b.fixture.requests.map(r => r.offset),
      local, shared, older, retained: catalogs.quickSettings('D:/Runner').models.map(row => row.id),
      closed: [a.service.quickSettingsCatalog.models, b.service.quickSettingsCatalog.models] };
  });
  expect(result).toEqual({ overlap: [1, 1], a: [0, 2], b: [0, 2, 4], shared: false, older: 'older',
    local: ['b', 'issue-run', 'c'.repeat(64)], retained: ['m0', 'm1', 'm2', 'm3', 'm4'], closed: [[], []] });
});

for (const fault of ['', 'token']) test(`destination models use a session-local guarded read (${fault || 'complete'})`, async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async fault => {
    const { SingleEntryCatalogs } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const catalogs = new SingleEntryCatalogs();
    const a = createConfigHarness('a', 1, catalogs), b = createConfigHarness('b', 2, catalogs);
    for (const client of [a, b]) {
      client.fixture.features.sessionConfig.operations.push('session_config.catalog');
      client.fixture.features.sessionConfig.destination_catalogs = ['models'];
      client.fixture.changed();
    }
    const account = a.fixture.accounts[1];
    await a.service.lookupOptions();
    await b.service.lookupOptions();
    a.fixture.requests.length = 0;
    a.fixture.fault = fault;
    a.fixture.hold = true;
    a.service.prepareOptions();
    const first = a.service.lookupOptions(account);
    const joined = first === a.service.lookupOptions(account);
    const peer = b.service.lookupOptions(account);
    a.fixture.hold = false;
    a.fixture.complete();
    await Promise.all([first, peer]);
    const models = a.service.quickSettingsCatalog.models.filter(model => model.account.profile_name === 'second');
    a.service.prepareOptions();
    a.service.close();
    const options = catalogs.quickSettings('d:\\Runner\\');
    const other = catalogs.quickSettings('D:/Other');
    return { joined, offsets: a.fixture.requests.map(r => r.offset), peerRequests: b.fixture.requests.length,
      models: models.map(model => model.id),
      retained: options.models.filter(model => model.account.profile_name === 'second').map(model => model.id),
      isolated: other.roles === undefined && [other.providers, other.accounts, other.models, other.modes, other.targets]
        .every(rows => rows.length === 0), settings: b.fixture.current.account.agent_id };
  }, fault);
  expect(result).toEqual({ joined: true, offsets: fault ? [0, 2] : [0, 2, 4], peerRequests: 6,
    models: fault ? [] : ['s0', 's1', 's2', 's3', 's4'], retained: ['s0', 's1', 's2', 's3', 's4'],
    isolated: true, settings: 'codex' });
});

test('startup warms saved accounts through the matching effective Provider and reuses them on return', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { fixture, service } = createConfigHarness();
    const [first, second, claude] = fixture.accounts;
    service.prepareSavedOptions('d:\\Runner', [second, claude]);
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

test('a complete verification page updates local and Single Entry options only', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { SingleEntryCatalogs } = await import('/src/hub/RunnerOptionCatalogs.ts');
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const catalogs = new SingleEntryCatalogs();
    const a = createConfigHarness('a', 1, catalogs), b = createConfigHarness('b', 2, catalogs);
    await a.service.lookupOptions();
    await b.service.lookupOptions();
    const inspect = b.fixture.inspection.bind(b.fixture);
    b.fixture.inspection = (...args) => {
      const page = inspect(...args);
      page.options_page.totals.models = 1;
      page.options_page.next_offset = 2;
      page.options.models = [{ id: 'updated', reasoning_efforts: ['high'], service_tiers: ['default'] }];
      return page;
    };
    await b.service.inspect(undefined, true, true);
    return { models: b.service.currentCatalog.options.models, peerStillObserved: a.service.actual.current.model.id,
      peer: a.service.quickSettingsCatalog.models.map(m => m.id), entry: catalogs.quickSettings('D:/Runner').models.map(m => m.id),
      pages: [a.fixture.requests.map(r => r.offset), b.fixture.requests.map(r => r.offset)] };
  });
  expect(result).toEqual({
    models: [{ id: 'updated', reasoning_efforts: ['high'], service_tiers: ['default'] }],
    peer: ['m0', 'm1', 'm2', 'm3', 'm4'], entry: ['updated'],
    peerStillObserved: 'm0', pages: [[0, 2, 4], [0, 2, 4, 0]],
  });
});

test('Late option inspection cannot restore an older reservation on the same connection', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { fixture, service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    fixture.accounts.length = 2;
    fixture.models = () => [{ id: 'm0', reasoning_efforts: ['medium'], service_tiers: ['default'] }];
    const inspect = fixture.inspection.bind(fixture);
    fixture.inspection = (...args) => ({ ...inspect(...args), pending_settings:
      fixture.current.run_mode === 'task-run' ? { run_mode: 'issue-run' } : {} });
    const submit = fixture.submit.bind(fixture);
    let release, sampled;
    const ready = new Promise(resolve => { sampled = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    fixture.submit = async (...args) => {
      fixture.submit = submit;
      fixture.hold = true;
      const admission = await submit(...args);
      fixture.complete();
      fixture.hold = false;
      sampled();
      await gate;
      return admission;
    };
    const late = service.lookupOptions(fixture.accounts[1]);
    await ready;
    fixture.current.run_mode = 'issue-run';
    await service.inspect();
    release();
    await late;
    return [service.settings.run_mode, service.pendingSettings, fixture.requests.length];
  });
  expect(result).toEqual(['issue-run', {}, 2]);
});

test('Explicit setting decisions take precedence over general reservation support', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { fixture, service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    fixture.features.sessionConfig.independent_quick_settings = true;
    fixture.reservationAvailable = fixture.providerReservationAvailable = true;
    const inspect = fixture.inspection.bind(fixture);
    fixture.inspection = (...args) => ({ ...inspect(...args), setting_application: {
      account: 'immediate', provider: 'unavailable', run_mode: 'reservation', model: 'next_execution',
    } });
    fixture.changed();
    await service.inspect();
    return ['account', 'provider', 'run_mode', 'model'].map(key => service.settingApplication(key));
  });
  expect(result).toEqual(['immediate', 'unavailable', 'reservation', 'next_execution']);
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
  expect(result).toEqual({ retained: true, inspections: 3, error: { key: 'config.requestFailed', values: { code: 'CONFIG_REVISION_STALE' } },
    outcome: 'rejected', uncertain: false, last: 'session_config.apply' });
});

test('unbound native startup preserves choices without choosing a Target', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { service, fixture } = createConfigHarness();
    fixture.current.target = '';
    await service.inspect();
    return { target: service.settings.target, choices: service.currentCatalog.options.targets.length,
      readsOnly: fixture.requests.every(request => request.operation === 'session_config.inspect') };
  });
  expect(result.target).toBe('');
  expect(result.choices).toBeGreaterThan(0);
  expect(result.readsOnly).toBe(true);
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
    service.setDraft({ account: fixture.accounts[1], model: { id: 'm0' } });
    await service.inspect(fixture.accounts[1], true);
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

test('Account continuation rejects mixed steps and crossed destinations before dispatch', async ({ page }) => {
  await page.goto('/');
  const requests = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const evidence = [];
    for (const fault of ['mixed', 'crossed', 'invalid']) {
      const { fixture, service } = createConfigHarness();
      const operation = 'session_config.confirm_reservation';
      fixture.features.sessionConfig.operations.push(operation);
      fixture.reservationAvailable = true;
      fixture.changed();
      const plan = fixture.plan.bind(fixture);
      fixture.plan = desired => {
        const result = plan(desired);
        if (fault === 'mixed') result.steps.push('model');
        if (fault === 'crossed') result.changes.account.to = fixture.current.account;
        if (fault === 'invalid') result.errors.push('ACCOUNT_UNKNOWN');
        return { ...result, plan_status: 'confirmation_required',
          continuation: { operation, interaction_owner: 'runner_terminal' } };
      };
      service.setDraft({ account: { agent_id: 'codex', profile_name: 'second' } });
      await service.createPlan();
      await service.apply();
      evidence.push([service.canApply, fixture.requests.map(r => r.operation)]);
    }
    return evidence;
  });
  expect(requests).toEqual(Array(3).fill([false, ['session_config.plan']]));
});

test('unreadable confirmation uses reserved settings without manufacturing a commit', async ({ page }) => {
  await page.goto('/');
  const evidence = await page.evaluate(async () => {
    const { fixture, service } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    const operation = 'session_config.confirm_reservation';
    fixture.features.sessionConfig.operations.push(operation);
    fixture.changed();
    const plan = fixture.plan.bind(fixture);
    fixture.plan = desired => ({ ...plan(desired), plan_status: 'confirmation_required',
      continuation: { operation, interaction_owner: 'runner_terminal' }, reservations: { run_mode: desired } });
    const inspect = fixture.inspection.bind(fixture);
    fixture.inspection = () => ({ ...inspect(), pending_settings: fixture.rootReservation, post_run_actions: [] });
    const notify = fixture.changed;
    fixture.changed = () => {
      const result = fixture.features.results.at(-1);
      if (result?.operation === operation && result.phase === 'completed') result.reply.results[0].reserved = false;
      notify();
    };
    service.setDraft({ run_mode: 'issue-run' });
    await service.createPlan();
    const application = await service.apply();
    return [application.verification, !!application.result, service.settings.run_mode, service.pendingSettings.run_mode,
      service.busy, service.uncertain, fixture.requests.map(request => request.operation)];
  });
  expect(evidence).toEqual(['observed', false, 'task-run', 'issue-run', false, false,
    ['session_config.plan', 'session_config.confirm_reservation', 'session_config.inspect']]);
});

test('obsolete Provider readback preserves uncertainty but releases verified settings', async ({ page }) => {
  await page.goto('/');
  const evidence = await page.evaluate(async () => {
    const { service, fixture } = (await import('/tests/fixtures/sessionConfig.ts')).createConfigHarness();
    fixture.features.sessionConfig.operations.push('session_config.select_provider');
    await service.inspect();
    const notify = fixture.changed;
    fixture.changed = () => {
      const result = fixture.features.results.at(-1);
      if (result?.operation === 'session_config.apply' && result.phase === 'completed' && result.reply) {
        fixture.postApplyFailure = true;
        Object.assign(result, { reply: null, state: 'outcome-unknown' });
      }
      notify();
    };
    service.setDraft({ run_mode: 'issue-run' });
    await service.createPlan();
    const application = await service.apply();
    const receipt = structuredClone(application.receipt);
    const blocked = () => ['run_mode', 'root', 'target', 'provider'].map(key => service.blocksSettings([key]));
    const initial = blocked();
    await service.selectProvider('claude');
    await service.inspect();
    const failed = blocked();
    fixture.postApplyFailure = false;
    await service.inspect();
    const current = blocked();
    fixture.holdOperation = 'session_config.inspect';
    const delayed = service.inspect();
    await new Promise(resolve => setTimeout(resolve, 0));
    fixture.current.account = fixture.accounts[0];
    fixture.changed();
    fixture.complete();
    await delayed;
    const returned = blocked(), stale = !!service.actual;
    fixture.holdOperation = undefined;
    await service.lookupOptions();
    const restored = blocked();
    fixture.postApplyFailure = true;
    await service.selectProvider('claude');
    await service.lookupOptions();
    const backgroundFailed = blocked();
    await service.selectProvider('codex');
    await service.selectProvider('claude');
    fixture.postApplyFailure = false;
    await service.lookupOptions();
    return { initial, failed, current, returned, stale, restored, backgroundFailed, final: blocked(), receipt, application,
      applies: fixture.requests.filter(r => r.operation.endsWith('.apply')).length };
  });
  const locked = [true, true, true, false], free = locked.map(() => false);
  expect(evidence).toMatchObject({ initial: locked, failed: locked, current: free, returned: locked, stale: false,
    restored: free, backgroundFailed: locked, final: free, applies: 1,
    application: { receipt: evidence.receipt, verification: 'unknown' } });
});


for (const outcome of ['observed', 'different', 'unknown', 'rejected']) {
  test('unreadable apply settles as ' + outcome + ' without replay', async ({ page }) => {
    await page.goto('/');
    const evidence = await page.evaluate(async outcome => {
      const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
      const { fixture, service } = createConfigHarness();
      await service.inspect();
      const before = structuredClone(fixture.current);
      const notify = fixture.changed;
      fixture.changed = () => {
        const result = fixture.features.results.at(-1);
        if (result?.operation === 'session_config.apply' && result.phase === 'completed' && result.reply) {
          if (outcome === 'different' || outcome === 'rejected') fixture.current = before;
          fixture.postApplyFailure = outcome === 'unknown';
          result.reply = null;
          result.state = outcome === 'rejected' ? 'rejected' : 'outcome-unknown';
          result.code = 'CONFIG_RECEIPT_UNVERIFIED';
        }
        notify();
      };
      service.setDraft({ model: { id: 'm2' } });
      await service.createPlan();
      const application = await service.apply();
      const requests = fixture.requests.slice(fixture.requests.findIndex(r => r.operation.endsWith('.apply')));
      const initial = { verification: application.verification, uncertain: service.uncertain, idle: !service.busy,
        receipt: application.receipt.state, result: !!application.result, model: service.settings.model.id,
        before: before.model.id, requests: requests.map(r => r.operation),
        modelBlocked: service.blocksSettings(['model']), targetBlocked: service.blocksSettings(['target']) };
      if (outcome === 'unknown') {
        fixture.postApplyFailure = false;
        await service.inspect();
      }
      return { ...initial, remainsBlocked: service.uncertain };
    }, outcome);
    expect(evidence).toMatchObject({ verification: outcome === 'rejected' ? 'unavailable' : outcome,
      uncertain: outcome === 'unknown', idle: true, result: false, modelBlocked: outcome === 'unknown',
      targetBlocked: false, remainsBlocked: false, model: outcome === 'observed' ? 'm2' : evidence.before,
      receipt: outcome === 'rejected' ? 'rejected' : 'outcome-unknown',
      requests: outcome === 'rejected' ? ['session_config.apply'] : ['session_config.apply', 'session_config.inspect'] });
  });
}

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
