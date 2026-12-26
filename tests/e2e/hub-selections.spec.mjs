import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

const key = 'agent-runner-hub.preferences.v1';
test('Single Entry migrates legacy implied tuning and preserves an explicitly bound Model', async ({ page }) => {
  await page.goto('/');
  const restored = await page.evaluate(async () => {
    const { projectSingleEntryDefaults } = await import('/src/hub/preferences.ts');
    const account = { agent_id: 'codex', profile_name: 'first' };
    const execution = { modelAccount: account, model: 'm0', reasoning: 'high', tier: 'fast',
      root: '/fixture/direct-root', target: 'workspace' };
    return [projectSingleEntryDefaults({ execution: { ...execution, modelImplied: true } }),
      projectSingleEntryDefaults({ execution })].map(defaults => defaults.execution);
  });
  const independent = { reasoning: 'high', tier: 'fast', root: '/fixture/direct-root', target: 'workspace' };
  expect(restored[0]).toEqual(independent);
  expect(restored[1]).toEqual({ ...independent, account: { agent_id: 'codex', profile_name: 'first' },
    model: 'm0', modelProvider: 'codex' });
});

test('future mode is read-only in Single Entry and direct drafts use Runner plan authority', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { SingleEntry } = await import('/src/hub/singleEntry.ts');
    const { service, fixture } = createConfigHarness();
    const saved = [];
    const entry = new SingleEntry(() => [], () => { throw Error('unexpected allocation'); },
      () => {}, { runMode: 'direct-run' }, value => saved.push(value));
    const desired = { run_mode: 'future-run' };
    entry.selectQuickSetting({ desired });
    fixture.current.run_mode = desired.run_mode;
    await service.inspect();
    const observed = service.settings.run_mode;
    service.setDraft(desired);
    await service.createPlan();
    await service.apply();
    const attempts = fixture.requests.filter(r => r.operation !== 'session_config.inspect');
    const errors = service.plan.errors;
    service.resetDraft();
    service.setDraft({ target: 'project:Exact' });
    await service.createPlan();
    const applied = await service.apply();
    service.resetDraft();
    service.setDraft({ run_mode: 'task-run' });
    fixture.features.sessionConfig.operations.push('session_config.confirm_reservation');
    await service.createPlan();
    const before = fixture.requests.length;
    service.plan.reservations = { run_mode: desired };
    service.plan.plan_status = 'confirmation_required';
    service.plan.continuation = { operation: 'session_config.confirm_reservation', interaction_owner: 'runner_terminal' };
    await service.apply();
    return { saved, selection: entry.defaults.runMode, observed, attempts, errors,
      returned: applied.result.current.run_mode, confirmations: fixture.requests.slice(before) };
  });
  expect(result).toEqual({
    saved: [], selection: 'direct-run', observed: 'future-run', returned: 'future-run',
    attempts: [{ operation: 'session_config.plan', api_version: 1, desired: { run_mode: 'future-run' } }],
    errors: ['CONFIG_RUN_MODE_INVALID'],
    // Injected reservation metadata cannot replace the requested setting on the wire.
    confirmations: [{ operation: 'session_config.confirm_reservation', api_version: 1,
      desired: { run_mode: 'task-run' }, revision: expect.any(String), plan_id: 'c'.repeat(64) },
      { operation: 'session_config.inspect', api_version: 1, offset: 0 }],
  });
});


test('explicit confirmed settings persist without persisting Target or observed values', async ({ page }) => {
  await page.goto('/');
  const evidence = await page.evaluate(async () => {
    const { HubSelections } = await import('/src/hub/HubSelections.ts');
    const writes = [], modes = [];
    const selections = new HubSelections({ runMode: 'task-run', target: {
      binding_state: 'bound', owner: 'Workspace', project: '',
    } }, value => writes.push(value), mode => modes.push(mode), true);
    const initial = { ...selections.defaults };
    selections.synchronizeConfirmed({ observedAgentId: 'codex' }, { run_mode: 'issue-run', target: 'project:New' });
    return { initial, writes, modes };
  });
  expect(evidence).toEqual({ initial: { runMode: 'task-run' }, writes: [{ runMode: 'issue-run' }], modes: ['issue-run'] });
});

test('Hub Activity clears while a configuration refusal remains available by request ID', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { hubActivityKey } = await import('/src/hub/HubActivity.tsx');
    const { service, fixture } = createConfigHarness();
    await service.inspect(); service.setDraft({ run_mode: 'issue-run' });
    fixture.planStatus = 'invalid'; await service.createPlan();
    const id = fixture.features.results.find(r => r.operation === 'session_config.plan').id;
    await service.inspect();
    return { activity: hubActivityKey(service), receipt: service.getReceipt(id)?.reply?.plan_status };
  });
  expect(result).toEqual({ activity: undefined, receipt: 'invalid' });
});

test('Hub Activity keeps one line and leaves unchanged announcements untouched', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource').map(entry => entry.name);
    const { default: React } = await import(resources.find(url => /\/react\.js\?/.test(url)));
    const { default: { createRoot } } = await import(resources.find(url => /\/react-dom_client\.js\?/.test(url)));
    const { HubActivity } = await import('/src/hub/HubActivity.tsx');
    const host = document.createElement('div'); host.className = 'workspace'; host.style.width = '220px'; document.body.append(host);
    const root = createRoot(host), props = { config: { loadingOptions: true } };
    const render = async p => { root.render(React.createElement(HubActivity, p)); await new Promise(r => setTimeout(r, 30)); };
    await render(props);
    const line = host.firstElementChild, height = line.getBoundingClientRect().height;
    const observer = new MutationObserver(() => {}); observer.observe(line, { subtree: true, childList: true, characterData: true });
    await render(props); const unchanged = observer.takeRecords().length;
    await render({ config: { activity: 'idle', busy: false } });
    const settled = line.textContent, stableHeight = line.getBoundingClientRect().height === height;
    await render({ changeActive: true });
    const progress = line.textContent;
    await render({ entryStatus: 'Brief staged.' });
    const entryStatus = line.textContent;
    const wrap = getComputedStyle(line).whiteSpace;
    await render({}); const idle = line.textContent, idleHeight = line.getBoundingClientRect().height;
    observer.disconnect(); root.unmount(); host.remove();
    return { unchanged, settled, progress, entryStatus, stableHeight, wrap, idle, height, idleHeight };
  });
  expect(result).toEqual({ unchanged: 0, settled: '', stableHeight: true,
    progress: 'Hub Processing the settings change…', entryStatus: 'Hub Brief staged.',
    wrap: 'nowrap', idle: '', height: 22, idleHeight: 22 });
});
test('Hub Activity sentence follows both composer insets across responsive widths and locales', async ({ page }) => {
  await page.goto('/');
  for (const width of [1280, 1101, 1100, 900, 801, 800, 640]) {
    await page.setViewportSize({ width, height: 800 });
    const result = await page.evaluate(async () => {
      const resources = performance.getEntriesByType('resource').map(entry => entry.name);
      const { default: React } = await import(resources.find(url => /\/react\.js\?/.test(url)));
      const { default: { createRoot } } = await import(resources.find(url => /\/react-dom_client\.js\?/.test(url)));
      const { HubActivity } = await import('/src/hub/HubActivity.tsx');
      const { initializeHubLanguage } = await import('/src/hub/i18n.ts');
      const results = [];
      for (const runner of [false, true]) {
        const host = document.createElement('div'); host.className = 'workspace'; document.body.append(host);
        const composer = document.createElement('section'); composer.className = 'composer-area' + (runner ? ' runner-composer' : '');
        composer.innerHTML = runner ? '<div class="runner-composer-content"><div class="composer"><textarea></textarea></div></div>' : '<div class="composer"><textarea></textarea></div>';
        host.append(composer);
        const mount = document.createElement('div'); host.append(mount); const root = createRoot(mount);
        const render = async props => { root.render(React.createElement(HubActivity, props)); await new Promise(r => setTimeout(r, 30)); };
        for (const language of ['en', 'ko']) {
          initializeHubLanguage(language);
          await render({ changeActive: true });
          const line = mount.firstElementChild, message = line.firstElementChild;
          results.push({ language, text: line.textContent, aligned: message.getBoundingClientRect().left === composer.querySelector('.composer').getBoundingClientRect().left,
            readable: message.scrollWidth <= message.clientWidth, height: line.getBoundingClientRect().height });
          await render({});
          if (line.textContent !== '' || line.getBoundingClientRect().height !== 22) throw new Error('Idle line changed');
        }
        root.unmount(); host.remove();
      }
      initializeHubLanguage('en'); return results;
    });
    for (const row of result) expect(row).toEqual({ language: row.language,
      text: row.language === 'ko' ? 'Hub 설정 변경을 처리하는 중…' : 'Hub Processing the settings change…', aligned: true, readable: true, height: 22 });
  }
});

test('Hub preference projection rejects sensitive per-tab runtime fields', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(() => import('/src/hub/preferences.ts').then(({ HubPreferences }) => {
    const store = new HubPreferences(), id = '12345678-1234-1234-1234-123456789abc';
    store.saveRunner(id, { model: { model: 'saved', reasoning_effort: 'high', service_tier: 'fast' } });
    const before = localStorage.getItem('agent-runner-hub.preferences.v1');
    for (const field of ['credentials', 'session', 'generation', 'options_revision', 'instruction', 'token'])
      store.saveRunner(id, { [field]: 'private runtime data' });
    return { before, after: localStorage.getItem('agent-runner-hub.preferences.v1') };
  }));
  expect(result.after).toBe(result.before); expect(result.after).not.toContain('private runtime data');
});
