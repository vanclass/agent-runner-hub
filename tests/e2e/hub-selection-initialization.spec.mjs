import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

for (const outcome of ['supported', 'unsupported', 'failure']) {
  test(`capability discovery stays neutral before authenticated ${outcome} evidence`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async outcome => {
      const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
      const { HubSelections } = await import('/src/hub/HubSelections.ts');
      const { hubActivityKey } = await import('/src/hub/HubActivity.tsx');
      const { service, fixture } = createConfigHarness();
      let source = service;
      const choices = new HubSelections(() => source, () => {}, { runMode: 'issue-run' });
      const pending = [];
      for (const state of ['connecting', 'ready']) {
        service.observe(fixture.session, state);
        choices.initialize();
        pending.push(hubActivityKey(choices) ?? null);
      }
      service.observe(fixture.session, 'ready', { generation: 0, sessionConfig: null, results: [] });
      choices.initialize();
      pending.push(hubActivityKey(choices) ?? null);
      const before = fixture.requests.length;
      fixture.hold = true;
      if (outcome === 'failure') fixture.fault = 'missing';
      const snapshot = structuredClone(fixture.features);
      if (outcome === 'unsupported') snapshot.sessionConfig = null;
      service.observe(fixture.session, 'ready', snapshot, fixture.current.account.agent_id);
      choices.initialize();
      const active = hubActivityKey(choices);
      if (outcome !== 'unsupported') { fixture.hold = false; fixture.complete(); }
      while (choices.loadingOptions) await new Promise(resolve => setTimeout(resolve, 5));
      const completed = hubActivityKey(choices) ?? null, count = fixture.requests.length;
      for (let i = 0; i < 5; i++) choices.initialize();
      const repeated = fixture.requests.length;
      source = undefined; choices.initialize();
      const unavailable = hubActivityKey(choices) ?? null;
      return { pending, before, active, completed, unavailable, count, repeated };
    }, outcome);
    expect(result.pending).toEqual([null, null, null]);
    expect(result.before).toBe(0);
    expect(result.active).toBe(outcome === 'unsupported' ? 'activity.unsupported' : 'activity.options');
    expect(result.completed).toBe(outcome === 'supported' ? null :
      outcome === 'unsupported' ? 'activity.unsupported' : 'activity.inspectionFailed');
    expect(result.unavailable).toBe(outcome === 'failure' ? 'activity.inspectionFailed' : null);
    expect(result.repeated).toBe(result.count);
    if (outcome === 'unsupported') expect(result.count).toBe(0);
  });
}

test('obsolete unsupported guidance clears when support arrives before inspection is available', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { HubSelections } = await import('/src/hub/HubSelections.ts');
    const { hubActivityKey } = await import('/src/hub/HubActivity.tsx');
    const { service, fixture } = createConfigHarness();
    let editable = true;
    const choices = new HubSelections(() => service, () => {}, {}, () => {}, () => editable);
    service.observe(fixture.session, 'ready', { ...fixture.features, sessionConfig: null });
    choices.initialize();
    const unsupported = hubActivityKey(choices);
    editable = false; fixture.changed(); choices.initialize();
    return { unsupported, supported: hubActivityKey(choices) ?? null, requests: fixture.requests.length };
  });
  expect(result).toEqual({ unsupported: 'activity.unsupported', supported: null, requests: 0 });
});

for (const recovery of ['replacement', 'readiness']) {
  test(`failed automatic inspection recovers on ${recovery} only`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async recovery => {
      const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
      const { HubSelections } = await import('/src/hub/HubSelections.ts');
      const { hubActivityKey } = await import('/src/hub/HubActivity.tsx');
      const first = createConfigHarness(), next = createConfigHarness();
      let source = first.service;
      const choices = new HubSelections(() => source, () => {}, { runMode: 'issue-run' }, () => {}, () => true,
        service => ({ selection: { agent_id: service.observedAgentId,
          account: (service === first.service ? first : next).fixture.current.account.profile_name } }));
      const settle = async () => { while (choices.loadingOptions) await new Promise(r => setTimeout(r, 5)); };
      first.fixture.fault = 'missing'; choices.initialize(); await settle();
      const failed = first.fixture.requests.length;
      for (let i = 0; i < 5; i++) choices.initialize();
      const unchanged = first.fixture.requests.length;
      if (recovery === 'readiness') {
        first.service.observe(first.fixture.session, 'connecting');
        source = undefined; choices.initialize();
        first.fixture.changed();
      }
      source = recovery === 'replacement' ? next.service : first.service;
      first.fixture.fault = ''; choices.initialize(); await settle();
      return { failed, unchanged, catalog: !!choices.catalog, defaults: choices.defaults, activity: hubActivityKey(choices) };
    }, recovery);
    expect(result.failed).toBeGreaterThan(0); expect(result.unchanged).toBe(result.failed);
    expect(result.catalog).toBe(true); expect(result.defaults).toEqual({ runMode: 'issue-run' });
    expect(result.activity).toBeUndefined();
  });
}

for (const field of ['root', 'target', 'accountIdentity', 'runMode', 'model']) {
  test(`pending first-run inspection preserves explicit ${field} edits and clears`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async field => {
      const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
      const { HubSelections } = await import('/src/hub/HubSelections.ts');
      const { HubPreferences } = await import('/src/hub/preferences.ts');
      const { service, fixture } = createConfigHarness();
      const preferences = new HubPreferences(), commits = [];
      const id = '12345678-1234-1234-1234-123456789abc';
      const tab = { runMode: 'task-run', initialized: true };
      preferences.saveRunner(id, tab);
      const selections = new HubSelections(() => service, () => {}, {}, value => {
        commits.push(value); preferences.update({ singleEntry: value });
      }, () => true, () => ({ selection: { agent_id: 'codex', account: fixture.current.account.profile_name } }));
      fixture.hold = true;
      const pending = selections.inspectOptions();
      if (field === 'root') selections.setDefault('root', 'C:\\explicit-root');
      else selections.setDefault(field, undefined);
      selections.setDefault('allocationPolicy', 'reuse-idle');
      preferences.update({ language: 'ko', theme: 'black' });
      fixture.hold = false; fixture.complete(); await pending;
      const defaults = selections.defaults;
      const restored = new HubPreferences().value;
      const restart = new HubSelections(() => undefined, () => {}, restored.singleEntry);
      restart.initialize();
      return { defaults, restored, restart: restart.defaults, commits, tab, id, requests: fixture.requests };
    }, field);
    expect(result.defaults.initialized).toBe(true);
    expect(result.defaults.allocationPolicy).toBe('reuse-idle');
    if (field === 'root') expect(result.defaults.root).toBe('C:\\explicit-root');
    else expect(result.defaults).not.toHaveProperty(field);
    if (field !== 'target') expect(result.defaults.target.owner).toBe('Workspace');
    if (field !== 'runMode') expect(result.defaults.runMode).toBe('task-run');
    if (!['model', 'accountIdentity'].includes(field)) expect(result.defaults.model.model).toBe('m0');
    if (field === 'accountIdentity') expect(result.defaults).not.toHaveProperty('model');
    expect(result.restored.singleEntry).toEqual(result.defaults);
    expect(result.restart).toEqual(result.defaults);
    expect(result.restored.runnerSelections[result.id]).toEqual(result.tab);
    expect(result.restored.language).toBe('ko'); expect(result.restored.theme).toBe('black');
    expect(result.commits.at(-1)).toEqual(result.defaults);
    expect(result.requests.every(r => r.operation === 'session_config.inspect')).toBe(true);
  });
}

test('Single Entry accepts a catalog-backed Run Mode edit during an options source gap', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { SingleEntry } = await import('/src/hub/singleEntry.ts');
    const { HubPreferences } = await import('/src/hub/preferences.ts');
    const { service, fixture } = createConfigHarness();
    const preferences = new HubPreferences();
    let source = { control: { config: service } };
    const entry = new SingleEntry(() => [], () => { throw new Error('Unexpected Runner allocation'); },
      () => {}, { runMode: 'task-run' }, value => preferences.update({ singleEntry: value }), () => source);
    await entry.selections.inspectOptions();
    source = undefined;
    entry.setDefault('runMode', 'issue-run');
    return { catalogModes: entry.catalog?.options.run_modes, mode: entry.defaults.runMode,
      savedMode: new HubPreferences().value.singleEntry.runMode,
      inspectionsOnly: fixture.requests.every(request => request.operation === 'session_config.inspect') };
  });
  expect(result.catalogModes).toContain('issue-run');
  expect(result).toMatchObject({ mode: 'issue-run', savedMode: 'issue-run', inspectionsOnly: true });
});

test('allocation-only preferences survive stale completion and automatically inspect the replacement', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { HubSelections } = await import('/src/hub/HubSelections.ts');
    const first = createConfigHarness(), next = createConfigHarness();
    let source = first.service;
    const commits = [];
    const selections = new HubSelections(() => source, () => {}, { allocationPolicy: 'reuse-idle' }, v => commits.push(v), () => true, () => ({ selection: { agent_id: 'codex', account: (source === first.service ? first : next).fixture.current.account.profile_name } }));
    first.fixture.hold = true;
    next.fixture.hold = true;
    selections.initialize();
    source = next.service;
    first.fixture.hold = false; first.fixture.complete();
    while (!next.fixture.requests.length) await new Promise(resolve => setTimeout(resolve, 5));
    const stale = { defaults: selections.defaults, catalog: selections.catalog, commits: commits.length,
      requests: next.fixture.requests.length };
    next.fixture.hold = false; next.fixture.complete();
    while (selections.loadingOptions) await new Promise(resolve => setTimeout(resolve, 5));
    return { stale, defaults: selections.defaults, commits };
  });
  expect(result.stale.defaults).toEqual({ allocationPolicy: 'reuse-idle' });
  expect(result.stale.catalog).toBeUndefined();
  expect(result.stale.commits).toBe(0); expect(result.stale.requests).toBeGreaterThan(0);
  expect(result.defaults.model.model).toBe('m0'); expect(result.defaults.allocationPolicy).toBe('reuse-idle');
  expect(result.commits).toHaveLength(1);
});

for (const unbound of [false, true]) test(`verified same-session readiness recovers retained catalog, unbound=${unbound}`, async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async unbound => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { HubSelections } = await import('/src/hub/HubSelections.ts');
    const { service, fixture } = createConfigHarness();
    const resources = performance.getEntriesByType('resource').map(entry => entry.name);
    const { default: React } = await import(resources.find(url => /\/react\.js\?/.test(url)));
    const { default: { createRoot } } = await import(resources.find(url => /\/react-dom_client\.js\?/.test(url)));
    const { SingleEntryQuickSettings } = await import('/src/hub/RunnerQuickSettings.tsx');
    const host = document.createElement('div'); host.id = 'recovered-settings'; document.body.append(host);
    Object.assign(host.style, { position: 'fixed', bottom: '16px', left: '16px', width: '560px', zIndex: '100' });
    const root = createRoot(host);
    const render = () => root.render(React.createElement(SingleEntryQuickSettings, { selections }));
    let observation, editable = true;
    if (unbound) { fixture.current.target = ''; fixture.changed(); fixture.hold = true; }
    const selections = new HubSelections(() => service, render, {}, () => {}, () => editable, () => observation);
    selections.initialize();
    if (unbound) { editable = false; fixture.hold = false; fixture.complete(); }
    while (selections.loadingOptions) await new Promise(r => setTimeout(r, 5));
    const initial = { defaults: selections.defaults, catalog: !!selections.catalog, verified: !!service.currentCatalog, detail: selections.detail };
    const requests = fixture.requests.length;
    editable = true;
    observation = { selection: { agent_id: 'codex', account: 'unrelated' } }; selections.initialize();
    const unrelated = { ...selections.defaults };
    observation = { selection: { agent_id: 'codex', account: fixture.current.account.profile_name }, target: { binding_state: 'unset', owner: '', project: '' } }; selections.initialize();
    return { initial, unrelated, defaults: selections.defaults, catalog: !!selections.catalog, requests, after: fixture.requests.length };
  }, unbound);
  expect(result.initial).toMatchObject({ defaults: {}, catalog: false, verified: true, detail: { key: 'config.incomplete' } });
  expect(result.unrelated).toEqual({});
  expect(result.catalog).toBe(true);
  if (unbound) expect(result.defaults).toEqual({});
  else expect(result.defaults.model.model).toBe('m0');
  expect(result.after).toBe(result.requests);
  const settings = page.locator('#recovered-settings');
  const account = settings.getByRole('button', { name: /^Account · / });
  await expect(account).toBeEnabled();
  await account.dispatchEvent('click');
  await settings.getByRole('dialog').getByRole('button', { name: 'first', exact: true }).dispatchEvent('click');
  await expect(account).toHaveText('first');
});

for (const available of [true, false]) {
  test('current account and non-first model initialize only with fresh observation: ' + available, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async available => {
      const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
      const { HubSelections } = await import('/src/hub/HubSelections.ts');
      const { service, fixture } = createConfigHarness(), commits = [];
      fixture.current = { ...fixture.current, account: fixture.accounts[1], target: 'project:Exact',
        model: { id: 's2', reasoning_effort: 'high' }, service_tier: 'fast', run_mode: 'issue-run' };
      fixture.changed();
      const selection = new HubSelections(() => service, () => {}, {}, value => commits.push(value), () => true,
        () => available ? { selection: { agent_id: 'codex', account: fixture.current.account.profile_name } } : undefined);
      await selection.inspectOptions();
      return { defaults: selection.defaults, commits, detail: selection.detail, requests: fixture.requests };
    }, available);
    expect(result.requests.every(r => r.operation === 'session_config.inspect')).toBe(true);
    if (available) {
      expect(result.defaults).toEqual({ initialized: true, providerPreferences: {}, target: { binding_state: 'bound', owner: 'Project', project: 'Exact' },
        accountIdentity: { agent_id: 'codex', profile_name: 'second' }, runMode: 'task-run',
        model: { model: 's2', reasoning_effort: 'high', service_tier: 'fast', agent_id: 'codex' } });
      expect(result.commits).toHaveLength(1);
    } else {
      expect(result.defaults).toEqual({}); expect(result.commits).toEqual([]); expect(result.detail).toBeTruthy();
    }
  });
}
