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

test('configuration receipts retain refusal across inspection and respect promotion baseline', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { createConfigHarness } = await import('/tests/fixtures/sessionConfig.ts');
    const { hubActivityKey } = await import('/src/hub/HubActivity.tsx');
    const { service, fixture } = createConfigHarness();
    await service.inspect(); service.setDraft({ run_mode: 'issue-run' });
    fixture.planStatus = 'invalid'; await service.createPlan(); await service.inspect();
    const retained = hubActivityKey(undefined, service), receipts = service.presentedRequests.length;
    service.beginPresentation();
    return { retained, receipts, next: hubActivityKey(undefined, service), internal: !!service.getReceipt(fixture.features.results.find(r => r.operation === 'session_config.plan').id) };
  });
  expect(result.retained).toBe('activity.rejected'); expect(result.receipts).toBeGreaterThan(0);
  expect(result.next).toBeUndefined(); expect(result.internal).toBe(true);
});
test('Hub Activity keeps one line and leaves unchanged announcements untouched', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource').map(entry => entry.name);
    const { default: React } = await import(resources.find(url => /\/react\.js\?/.test(url)));
    const { default: { createRoot } } = await import(resources.find(url => /\/react-dom_client\.js\?/.test(url)));
    const { HubActivity } = await import('/src/hub/HubActivity.tsx');
    const host = document.createElement('div'); host.className = 'workspace'; host.style.width = '220px'; document.body.append(host);
    const root = createRoot(host), props = { selections: { loadingOptions: true } };
    const render = async p => { root.render(React.createElement(HubActivity, p)); await new Promise(r => setTimeout(r, 30)); };
    await render(props);
    const line = host.firstElementChild, height = line.getBoundingClientRect().height;
    const observer = new MutationObserver(() => {}); observer.observe(line, { subtree: true, childList: true, characterData: true });
    await render(props); const unchanged = observer.takeRecords().length;
    await render({ selections: { detail: 'RAW_DIAGNOSTIC_CODE' } });
    const failure = line.textContent, stableHeight = line.getBoundingClientRect().height === height;
    await render({ changeActive: true, communication: 'Runner communication failed.' });
    const communication = line.textContent;
    await render({ entryStatus: 'Brief staged.' });
    const entryStatus = line.textContent;
    const wrap = getComputedStyle(line).whiteSpace;
    await render({}); const idle = line.textContent, idleHeight = line.getBoundingClientRect().height;
    observer.disconnect(); root.unmount(); host.remove();
    return { unchanged, failure, communication, entryStatus, stableHeight, wrap, idle, height, idleHeight };
  });
  expect(result).toEqual({ unchanged: 0, failure: 'Hub Could not inspect Runner settings.', stableHeight: true,
    communication: 'Hub Runner communication failed.', entryStatus: 'Hub Brief staged.',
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
          await render({ config: { presentedApplications: [{
            receipt: {}, plan: { desired: {}, steps: [] }, result: { apply_status: 'applied', results: [] },
            verification: 'verified',
          }] } });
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
      text: row.language === 'ko' ? 'Hub 설정 적용을 확인했습니다.' : 'Hub Settings application verified.', aligned: true, readable: true, height: 22 });
  }
});

test('Hub Activity projects every category without diagnostics or admission success', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { hubActivityKey: key } = await import('/src/hub/HubActivity.tsx');
    const base = { busy: false, activity: 'idle', presentedApplications: [], presentedError: '' };
    const active = Object.fromEntries(['inspecting', 'catalog', 'planning', 'applying', 'verifying'].map(activity =>
      [activity, key(undefined, { ...base, busy: true, activity }) ?? null]));
    const requests = ['sending', 'queued', 'pending-interaction'].map(state =>
      key(undefined, { ...base, busy: true, activity: 'applying', presentedProgress: { state } }, true));
    const application = (receipt, result, verification = 'verified') => key({ detail: 'RAW_DIAGNOSTIC' },
      { ...base, presentedApplications: [{ receipt, plan: { desired: {}, steps: [] }, result, verification }] });
    return { active, requests, idle: key(), options: key({ loadingOptions: true }),
      outcomes: ['not-sent', 'rejected', 'failure'].map(state => application({ state })),
      unknown: application({}, undefined, 'unknown'), partial: application({}, { apply_status: 'partial' }, 'unavailable'),
      unavailable: application({}, { apply_status: 'applied' }, 'unavailable'),
      reservation: application({}, { apply_status: 'applied', results: [{ reservation_outcome: 'registered' }] }),
      success: application({}, { apply_status: 'applied' }), accepted: application({ state: 'accepted' }),
      errors: ['chooseTarget', 'incomplete', 'unsupported', 'requestFailed'].map(k => key({ detail: { key: 'config.' + k } })) };
  });
  expect(result.active).toEqual({ inspecting: 'activity.options', catalog: 'activity.options',
    planning: null, applying: null, verifying: null });
  expect(result.requests).toEqual(['activity.changing', 'activity.changing', 'activity.changing']);
  expect(result).toMatchObject({ options: 'activity.options', outcomes: ['activity.notSent', 'activity.rejected', 'activity.failure'],
    unknown: 'activity.unknown', partial: 'activity.partial', unavailable: 'activity.finalUnavailable',
    success: 'activity.success', reservation: 'activity.reserved', accepted: 'activity.finalUnavailable' });
  expect(result.idle).toBeUndefined();
  expect(result.errors).toEqual(['chooseTarget', 'incomplete', 'unsupported', 'inspectionFailed'].map(k => 'activity.' + k));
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
