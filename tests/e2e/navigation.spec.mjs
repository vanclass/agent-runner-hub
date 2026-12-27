import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('navigation projects restored context and provisional tabs without inventing execution history', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerNavigation } = await import('/src/hub/RunnerNavigation.ts');
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const nav = new RunnerNavigation(() => {});
    const work = new RunnerWork({ identity: () => undefined, available: () => false,
      submit: async () => ({ state: 'not-sent', detail: '' }) }, () => {});
    const tabs = ['restored', 'unknown', 'added'].map((id, createdOrder) => ({ id, createdOrder }));
    nav.restore({ executedModes: ['pure-direct-run'], order: [], affinities: { unknown: 'future-mode' } });
    const empty = nav.project([], 'run-mode');
    nav.observe('restored', work, 'direct-run'); nav.confirmMode('added', work, 'issue-run');
    const initial = nav.project(tabs, 'run-mode');
    const saved = nav.snapshot; const restored = new RunnerNavigation(() => {}); restored.restore(saved);
    work.close(); return { empty, initial, saved, reloaded: restored.project(tabs, 'run-mode'),
      unified: restored.project(tabs, 'unified') };
  });
  expect(result.empty).toEqual([]); expect(result.saved.executedModes).toEqual(['pure-direct-run']);
  expect(result.initial.map(d => [d.id, d.runners.map(r => r.id)])).toEqual([
    ['direct-run', ['restored']], ['task-run', ['unknown']], ['issue-run', ['added']]]);
  expect(result.reloaded).toEqual(result.initial);
  expect(result.unified[0].runners.map(r => r.id)).toEqual(['restored', 'unknown', 'added']);
});

test('navigation work presentation excludes settings, rejection and older starts', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerNavigation } = await import('/src/hub/RunnerNavigation.ts');
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { WorkFixture, terminalWork } = await import('/tests/fixtures/work.ts');
    const fixture = new WorkFixture('owned'), identity = { session: 'owned', generation: 1 };
    const work = new RunnerWork({ identity: () => identity, available: () => true,
      submit: (session, request) => fixture.submit(request) }, () => {});
    fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features));
    const nav = new RunnerNavigation(() => {});
    nav.observe('old', work); const empty = nav.snapshot;
    fixture.observations.set('terminal:1', terminalWork(1, 1, { run_mode: 'issue-run', started_event_id: 0,
      state: 'rejected', admission: 'rejected', terminal: true, outcome: 'rejected' }));
    fixture.changed(); await work.refreshInventory(); nav.observe('old', work); const rejected = nav.snapshot;
    fixture.observations.set('terminal:2', terminalWork(2, 2, { run_mode: 'task-run', terminal: true, state: 'unknown', outcome: 'unknown' }));
    await work.refreshInventory(); nav.observe('old', work); const started = nav.snapshot;
    fixture.observations.set('terminal:3', terminalWork(3, 4, { run_mode: 'pure-direct-run' }));
    await work.refreshInventory(); nav.observe('old', work); const next = nav.snapshot;
    fixture.observations.set('terminal:4', terminalWork(4, 5, { run_mode: 'issue-run', started_event_id: 1 }));
    await work.refreshInventory(); nav.observe('old', work); const delayed = nav.snapshot;
    nav.observe('old', work); const duplicate = nav.snapshot;
    work.close(); return { empty, rejected, started, next, delayed, duplicate };
  });
  expect(result.empty).toEqual({ executedModes: [], affinities: {}, order: [] });
  expect(result.rejected).toEqual(result.empty);
  expect(result.started).toEqual({ executedModes: ['task-run'], order: [], affinities: { old: 'task-run' } });
  expect(result.next.affinities.old).toBe('pure-direct-run');
  expect(result.delayed.affinities.old).toBe('pure-direct-run');
  expect(result.delayed.executedModes).toEqual(['task-run', 'pure-direct-run', 'issue-run']);
  expect(result.duplicate).toEqual(result.delayed);
});

test('navigation does not promote conflicting unknown-outcome start evidence', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerNavigation } = await import('/src/hub/RunnerNavigation.ts');
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { WorkFixture, terminalWork } = await import('/tests/fixtures/work.ts');
    const fixture = new WorkFixture('owned'), identity = { session: 'owned', generation: 1 };
    const work = new RunnerWork({ identity: () => identity, available: () => true,
      submit: (session, request) => fixture.submit(request) }, () => {});
    fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features));
    const nav = new RunnerNavigation(() => {});
    const original = terminalWork(1, 1, { state: 'unknown', terminal: true, outcome: 'unknown' });
    fixture.observations.set('terminal:1', original); fixture.changed(); await work.refreshInventory();
    fixture.observations.set('terminal:1', { ...original, event_id: 2, started_event_id: 2 });
    await work.refreshInventory(); nav.observe('tab', work);
    work.close(); return { snapshot: nav.snapshot, uncertain: work.current.uncertain };
  });
  expect(result).toEqual({ snapshot: { executedModes: [], order: [], affinities: {} }, uncertain: true });
});

for (const origin of ['api', 'terminal']) {
  test(`navigation preserves confirmed unknown-outcome ${origin} starts without inferring success`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async origin => {
      const { RunnerNavigation } = await import('/src/hub/RunnerNavigation.ts');
      const { RunnerWork, runModes } = await import('/src/hub/runnerWork.ts');
      const { WorkFixture, terminalWork } = await import('/tests/fixtures/work.ts');
      const { RunnerWorkspace } = await import('/src/hub/RunnerWorkspace.ts');
      const id = '12345678-1234-1234-1234-123456789abc', fixture = new WorkFixture('owned');
      const identity = { session: 'owned', generation: 1 };
      const work = new RunnerWork({ identity: () => identity, available: () => true,
        submit: (session, request) => fixture.submit(request) }, () => {});
      fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features));
      const nav = new RunnerNavigation(() => {}), checks = [];
      const tab = { id, name: 'Unknown result', createdOrder: 1, installationRoot: '/fixture/install', launchOnOpen: false };
      fixture.changed();
      for (const [index, mode] of runModes.entries()) {
        const event = index * 3 + 1, key = `${origin}:${index + 1}`;
        const observation = terminalWork(index + 1, event, { observation_id: key, origin,
          submission_request_id: origin === 'api' ? index + 1 : null, run_mode: mode,
          state: 'unknown', terminal: true, outcome: 'unknown', admission: 'unknown', started_event_id: 0 });
        fixture.observations.set(key, observation); await work.refreshInventory(); nav.observe(id, work);
        const unconfirmed = nav.snapshot;
        fixture.observations.set(key, { ...observation, event_id: event + 1, admission: 'admitted' });
        await work.refreshInventory(); nav.observe(id, work); const admissionOnly = nav.snapshot;
        fixture.observations.set(key, { ...observation, event_id: event + 2, admission: 'admitted', started_event_id: event + 1 });
        await work.refreshInventory(); nav.observe(id, work); const confirmed = nav.snapshot;
        nav.observe(id, work); const duplicate = nav.snapshot;
        const workspace = new RunnerWorkspace(); workspace.load(); const saved = workspace.save([tab], confirmed);
        const restored = new RunnerWorkspace(); restored.load();
        const reloaded = new RunnerNavigation(() => {}); reloaded.restore(restored.presentation);
        const domains = reloaded.project([tab], 'run-mode').map(d => ({ id: d.id, tabs: d.runners.map(t => t.id) }));
        checks.push({ mode, unconfirmed, admissionOnly, confirmed, duplicate, saved, restored: reloaded.snapshot,
          domains, uncertain: work.current.uncertain, activity: work.activity, blocked: work.blocked, unread: work.unread });
      }
      work.close(); return { checks };
    }, origin);
    const modes = ['pure-direct-run', 'direct-run', 'task-run', 'issue-run', 'subagent-run', 'design-run', 'art-run', 'language-run'];
    expect(result.checks.map(check => check.mode)).toEqual(modes);
    for (const [index, check] of result.checks.entries()) {
      expect(check.unconfirmed.executedModes).toEqual(modes.slice(0, index));
      expect(check.admissionOnly).toEqual(check.unconfirmed);
      expect(check.confirmed.executedModes).toEqual(modes.slice(0, index + 1));
      expect(Object.values(check.confirmed.affinities)).toEqual([check.mode]);
      expect(check.duplicate).toEqual(check.confirmed);
      expect(check.saved).toBe(true); expect(check.restored).toEqual(check.confirmed);
      expect(check.domains.find(d => d.id === check.mode).tabs).toEqual(['12345678-1234-1234-1234-123456789abc']);
      expect(check).toMatchObject({ uncertain: true, activity: 'unknown', blocked: true, unread: false });
    }
  });
}

test('navigation storage restores valid tabs when optional metadata is malformed and retains failed writes', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerWorkspace, runnerWorkspaceKey: key } = await import('/src/hub/RunnerWorkspace.ts');
    const { HubPreferences, hubPreferencesKey: pref } = await import('/src/hub/preferences.ts');
    const tab = { id: '12345678-1234-1234-1234-123456789abc', name: 'Preserved', createdOrder: 1,
      installationRoot: '/fixture/install', launchOnOpen: false };
    const old = JSON.stringify({ version: 1, tabs: [tab] }); localStorage.setItem(key, old);
    const workspace = new RunnerWorkspace(); const loaded = workspace.load();
    const initial = workspace.presentation;
    const metadata = { executedModes: ['task-run'], affinities: { [tab.id]: 'task-run' }, order: [tab.id],
      draft: 'must not store', token: 'must not store' };
    const refused = workspace.save(loaded, metadata);
    const noLeak = localStorage.getItem(key) === old;
    const invalid = JSON.stringify({ version: 1, tabs: [tab], presentation: { executedModes: [42], affinities: {}, order: [] } });
    localStorage.setItem(key, invalid); const malformed = new RunnerWorkspace();
    const salvaged = malformed.load(), warning = malformed.issue;
    const retained = localStorage.getItem(key) === invalid;
    const repaired = malformed.save(salvaged), restoredTabs = JSON.parse(localStorage.getItem(key)).tabs;
    localStorage.setItem(key, old); const failing = new RunnerWorkspace(); failing.load();
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(name, value) { if (name === key) throw new DOMException('quota fixture', 'QuotaExceededError'); return original.call(this, name, value); };
    const write = failing.save(loaded, { executedModes: ['task-run'], affinities: {}, order: [] });
    const afterFailure = localStorage.getItem(key); Storage.prototype.setItem = original;
    const retry = failing.save(loaded, { executedModes: ['task-run'], affinities: {}, order: [] });
    localStorage.setItem(pref, JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {} }));
    const preferences = new HubPreferences(), absent = preferences.value.domainDisplay;
    preferences.update({ domainDisplay: 'run-mode' }); const restored = new HubPreferences().value.domainDisplay;
    preferences.update({ domainDisplay: 'custom' }); const custom = new HubPreferences().value.domainDisplay;
    return { initial, refused, noLeak, salvaged, warning, retained, repaired, restoredTabs, write, afterFailure, old, retry, absent, restored, custom };
  });
  expect(result.initial).toEqual({ executedModes: [], order: [], affinities: {} });
  expect(result.refused).toBe(false); expect(result.noLeak).toBe(true);
  expect(result.warning).toMatchObject({ key: 'lifecycle.navigationInvalid' });
  expect(result.salvaged).toHaveLength(1); expect(result.retained).toBe(true);
  expect(result.repaired).toBe(true); expect(result.restoredTabs).toEqual(result.salvaged);
  expect(result.write).toBe(false); expect(result.afterFailure).toBe(result.old); expect(result.retry).toBe(true);
  expect(result.absent).toBeUndefined(); expect(result.restored).toBe('run-mode');
  expect(result.custom).toBe('custom');
});

test('navigation migrates the active legacy order and carries each visible sequence forward', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerWorkspace, runnerWorkspaceKey } = await import('/src/hub/RunnerWorkspace.ts');
    const { RunnerNavigation } = await import('/src/hub/RunnerNavigation.ts');
    const tabs = ['1', '2', '3'].map(n => ({
      id: '12345678-1234-1234-1234-123456789ab' + n,
      name: n, createdOrder: +n, installationRoot: '/fixture/install', launchOnOpen: false,
    }));
    const [, second, third] = tabs.map(tab => tab.id);
    localStorage.setItem(runnerWorkspaceKey, JSON.stringify({ version: 1, tabs,
      presentation: { order: [third, second], runModeOrder: [second, third], executedModes: [], affinities: {} } }));
    const byMode = new RunnerWorkspace();
    byMode.load('run-mode');
    const migrated = byMode.presentation.order;
    const workspace = new RunnerWorkspace(), retained = workspace.load(), nav = new RunnerNavigation(() => {});
    nav.restore(workspace.presentation, retained);
    const names = display => nav.project(retained, display).flatMap(domain => domain.runners.map(runner => runner.name));
    const legacy = ['unified', 'run-mode'].map(names);
    const change = display => nav.transition(display, nav.project(retained, nav.display).flatMap(d => d.runners), 'Default Domain');
    const move = (display, id, before) => {
      const [{ id: domain, runners }] = nav.project(retained, display);
      const capture = { domain, ids: runners.map(runner => runner.id) };
      nav.drop(retained, display, { id, before, source: capture, destination: capture }, true);
    };
    move('unified', third, null);
    change('run-mode');
    const grouped = names('run-mode');
    move('run-mode', third, second);
    change('custom');
    change('unified');
    const saved = workspace.save(retained, nav.snapshot), reopened = new RunnerWorkspace();
    const reloaded = reopened.load();
    nav.restore(reopened.presentation, reloaded);
    return { legacy, saved, grouped, migrated: migrated.map(id => id.at(-1)),
      names: names('unified'), memory: nav.snapshot.customDomains[0].names };
  });
  expect(result).toEqual({ legacy: [['3', '2', '1'], ['3', '2', '1']], saved: true,
    grouped: ['2', '1', '3'], migrated: ['2', '3'], names: ['3', '2', '1'], memory: ['3', '2', '1'] });
});

test('navigation rejects stale new-domain moves without publishing an empty domain', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerNavigation } = await import('/src/hub/RunnerNavigation.ts');
    const changes = [];
    const nav = new RunnerNavigation(() => changes.push(nav.snapshot.customDomains.map(d => d.tabs)));
    const tabs = ['a', 'b'].map(id => ({ id, name: id }));
    nav.transition('custom', tabs, 'Default');
    const source = { domain: nav.snapshot.customDomains[0].id, ids: ['a', 'b'] };
    const move = { id: 'a', source, newDomain: 'New' };
    nav.drop(tabs.slice(1), 'custom', move, true);
    nav.drop(tabs, 'custom', { ...move, id: 'c' }, true);
    nav.drop(tabs, 'custom', { ...move, source: { ...source, ids: ['b', 'a'] } }, true);
    nav.restoreDisplay('unified');
    nav.drop(tabs, 'custom', move, true);
    nav.restoreDisplay('custom');
    nav.drop(tabs, 'custom', move, true);
    nav.drop(tabs, 'custom', move, true);
    return changes;
  });
  expect(result).toEqual([[['a', 'b']], [['b'], ['a']]]);
});

test('navigation stale drag snapshot rejects removal, membership change and cancellation', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerNavigation } = await import('/src/hub/RunnerNavigation.ts');
    let writes = 0; const nav = new RunnerNavigation(() => writes++);
    nav.restore({ executedModes: ['task-run', 'issue-run'], order: [], affinities: { a: 'task-run', b: 'task-run', c: 'issue-run' } });
    const tabs = ['a', 'b', 'c'].map((id, i) => ({ id, createdOrder: i + 1, name: id, status: 'idle' }));
    const task = { domain: 'task-run', ids: ['a', 'b'] }, issue = { domain: 'issue-run', ids: ['c'] };
    const drop = { id: 'a', before: null, source: task, destination: task };
    nav.drop(tabs, 'run-mode', { ...drop, source: issue, destination: issue, before: 'c' }, true);
    nav.drop(tabs.slice(1), 'run-mode', drop, true);
    const move = { ...drop, destination: issue, before: 'c' };
    for (const candidate of [
      { ...move, source: { ...task, ids: ['b', 'a'] } },
      { ...move, destination: { ...issue, ids: ['c', 'd'] } },
      { ...move, destination: { domain: 'direct-run', ids: [] }, before: null },
      { ...move, before: 'b' },
    ]) nav.drop(tabs, 'run-mode', candidate, true);
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const work = new RunnerWork({ identity: () => undefined, available: () => false,
      submit: async () => ({ state: 'not-sent', detail: '' }) }, () => {});
    nav.confirmMode('b', work, 'issue-run'); work.close(); const afterIntent = writes;
    nav.drop(tabs, 'run-mode', drop, true);
    nav.drop(tabs, 'run-mode', move, true);
    return { snapshot: nav.snapshot, writes, afterIntent };
  });
  expect(result.snapshot.order).toEqual([]);
  expect(result.snapshot.runModeOrder).toBeUndefined();
  expect(result.snapshot.requestedPlacements).toBeUndefined();
  expect(result.afterIntent).toBe(0); expect(result.writes).toBe(0);
});
