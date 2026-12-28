import { openAppEntry } from './application-menu.mjs';
import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('rejections settle only their own queue slots and preserve confirmed order', async ({ page }) => {
  await page.goto('/');
  const state = await page.evaluate(async () => {
    const { HubLog } = await import('/src/hub/HubLog.ts');
    const log = new HubLog(30), disk = [], pending = [];
    const event = code => ({ component: 'system', operation: 'connection', runner: '', target: '',
      actual: 'ready', expected: 'confirmed-outcome', code, nextAction: '' });
    const bad = event('BAD!');
    window.__TAURI_INTERNALS__ = { invoke: async (_, { request }) => {
      if (request.event === bad) {
        pending.push(log.pending.length);
        throw pending.length === 1 ? 'HUB_LOG_INVALID_REQUEST' : 'HUB_LOG_INVALID_REQUEST:code';
      }
      if (request.event) disk.push({ ...request.event, sequence: disk.length + 1, timestamp: 1 });
      return { records: structuredClone(disk), issue: null };
    } };
    await Promise.all([log.record(event('FIRST')), log.record(bad), log.prune(), log.record(bad),
      log.retention(7), log.record(event('LAST'))]);
    return { pending: [...pending, log.pending.length], codes: log.history.map(r => r.code), issue: log.issue };
  });
  expect(state).toEqual({ pending: [3, 2, 0], codes: ['FIRST', 'LAST'], issue: 'HUB_LOG_INVALID_REQUEST:code' });
});

test('Hub log restores before queued live events, serializes writes and exposes unconfirmed saves', async ({ page }) => {
  await page.goto('/');
  const observed = await page.evaluate(async () => {
    const { HubLog, formatHubRecord } = await import('/src/hub/HubLog.ts');
    const event = code => ({ component: 'configuration', operation: 'apply', runner: 'fixture', target: 'Project/Example',
      expected: 'completed-receipt', actual: 'rejected', code, nextAction: 'inspect-receipt' });
    const old = { ...event('OLD'), timestamp: 1, sequence: 1 }, calls = []; let release;
    const other = { ...old, component: 'work', operation: 'observe', sequence: 2 };
    const blocked = new Promise(resolve => { release = resolve; }); let disk = [old, other];
    const originalBytes = JSON.stringify(disk);
    window.__TAURI_INTERNALS__ = { invoke: async (command, { request }) => {
      calls.push(request); if (calls.length === 1) await blocked;
      if (request.event) disk.push({ ...request.event, sequence: disk.length + 1, timestamp: 2 });
      return { records: structuredClone(disk), issue: null };
    } };
    const log = new HubLog(30); void log.record(event('LIVE')); void log.record(event('NEXT'));
    await Promise.resolve(); const before = calls.length; release(); await log.settled();
    const restored = log.history.map(formatHubRecord);
    const next = new HubLog(30); await next.start();
    const again = next.history.map(formatHubRecord);
    window.__TAURI_INTERNALS__.invoke = async () => { throw 'HUB_LOG_WRITE_FAILED'; };
    await next.record(event('UNSAVED'));
    return { before, calls: calls.map(c => c.event?.code ?? 'load'), restored, again,
      unchanged: JSON.stringify(disk.slice(0, 2)) === originalBytes,
      issue: next.issue, pending: next.pending.map(e => e.code), retained: next.history.length };
  });
  expect(observed.before).toBe(1); expect(observed.calls).toEqual(['load', 'LIVE', 'NEXT', 'load']);
  expect(observed.restored).toEqual(observed.again);
  expect(observed.restored[0].message).not.toBe(observed.restored[1].message);
  expect(observed.unchanged).toBe(true);
  expect(observed.pending).toEqual(['UNSAVED']); expect(observed.issue).toBe('HUB_LOG_WRITE_FAILED');
  expect(observed.retained).toBe(4);
});

test('capture survives presentation detach, deduplicates refresh and projects safe distinct outcomes', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { HubLog } = await import('/src/hub/HubLog.ts');
    const { createHubLogCapture } = await import('/src/hub/HubLogCapture.ts');
    let disk = [], refresh, lifecycle;
    window.__TAURI_INTERNALS__ = { invoke: async (_, { request }) => {
      if (request.event) disk.push({ ...request.event, sequence: disk.length + 1, timestamp: 1 });
      return { records: structuredClone(disk), issue: null };
    } };
    const log = new HubLog(30), bind = createHubLogCapture(log);
    const view = { id: 'one', name: 'Runner 1', status: 'running' };
    const control = { snapshot: { state: 'ready', results: [] }, config: { applications: [] }, recovery: {},
      work: { attempts: [] }, typedRun: { settlement: undefined } };
    const source = { subscribe: fn => { refresh = fn; return () => {}; },
      subscribeLifecycle: fn => { lifecycle = fn; return () => {}; },
      getSnapshot: () => [view], get: () => session, getFailure: () => undefined,
      failures: [], entry: { progress: { key: 'work.retained', values: { state: 'unknown', diagnostic: 'SECRET instruction' } }, phase: 'unknown' },
      poolSnapshot: { detail: '' }, workspace: { issue: '' } };
    const session = { control };
    const stop = bind(source); const detach = log.subscribe(() => {}); detach(); refresh();
    for (let n = 0; n < 4; n++) { source.poolSnapshot.detail = { key: 'spare.preparing' }; refresh(); }
    lifecycle({ operation: 'spare-prepared' });
    lifecycle({ operation: 'spare-promoted', runner: 'Runner 2' });
    lifecycle({ operation: 'spare-prepared' });
    stop();
    const stopAgain = bind(source);
    await log.settled();
    if (log.history.length !== 5) throw Error('Rebinding duplicated live session events');
    // A replacement can reuse both the tab ID and the visible lifecycle state.
    const replacement = { control };
    source.get = () => replacement;
    refresh();
    refresh();
    await log.settled();
    stopAgain();
    return log.history;
  });
  expect(result).toHaveLength(7);
  expect(result.map(e => e.component)).toEqual(Array(7).fill('system'));
  expect(result.slice(-2).map(e => e.operation)).toEqual(['runner-lifecycle', 'connection']);
  expect(result.filter(e => e.operation === 'spare-promoted')[0].runner).toBe('Runner 2');
  expect(JSON.stringify(result)).not.toContain('SECRET');
});

test('capture retains independent task and apply outcomes while ignoring inspection', async ({ page }) => {
  await page.goto('/');
  const events = await page.evaluate(async () => {
    const { createHubLogCapture } = await import('/src/hub/HubLogCapture.ts');
    const events = []; let refresh;
    const config = { applications: [], progress: { operation: 'session_config.inspect', state: 'failure' } };
    const work = { attempts: [] };
    const session = { control: { config, work, recovery: {}, typedRun: { settlement: undefined },
      snapshot: { state: 'ready', results: [] } } };
    const view = { id: 'one', name: 'Runner 1', status: 'running' };
    const source = { subscribe: fn => { refresh = fn; return () => {}; }, subscribeLifecycle: () => () => {},
      getSnapshot: () => [view], get: () => session,
      getFailure: () => undefined, failures: [] };
    const stop = createHubLogCapture({ start: async () => {}, record: async e => events.push(e), prune: async () => {} })(source);
    refresh(); config.progress = { operation: 'session_config.plan', state: 'accepted' }; refresh();
    for (const outcome of ['succeeded', 'failed', 'interrupted', 'incomplete', 'unknown', 'rejected', 'failed']) {
      work.attempts.push({ work: { observation_id: `terminal:${work.attempts.length + 1}`, admission: 'admitted',
        started_event_id: 2, terminal: true, state: outcome, outcome } });
      refresh(); refresh();
    }
    for (const outcome of ['applied', 'failed', 'unknown', 'failed']) {
      config.applications.push({ receipt: { state: 'accepted', code: 'SECRET private error' }, result: { apply_status: outcome } });
      refresh(); refresh();
    }
    for (const state of ['rejected', 'failure', 'outcome-unknown', 'not-sent']) {
      work.attempts.push({ submission: { state, code: 'SECRET private error' } }); refresh(); refresh();
    }
    const unresolved = { receipt: { state: 'accepted' } };
    config.applications.push(unresolved); refresh(); refresh();
    unresolved.result = { apply_status: 'applied' }; refresh(); refresh();
    view.status = 'failed'; refresh(); refresh();
    view.status = 'exited'; refresh(); refresh();
    session.control.snapshot.state = 'disconnected'; refresh(); refresh();
    session.control.snapshot.state = 'ready'; refresh(); refresh();
    stop(); return events;
  });
  expect(events.filter(e => e.operation === 'work-outcome').map(e => e.actual))
    .toEqual(['succeeded', 'failed', 'interrupted', 'incomplete', 'unknown', 'rejected', 'failed']);
  expect(events.filter(e => e.component === 'settings').map(e => e.actual)).toEqual(['applied', 'failed', 'unknown', 'failed', 'unknown', 'applied']);
  expect(events.filter(e => e.operation === 'work-submission').map(e => e.actual))
    .toEqual(['rejected', 'failure', 'outcome-unknown', 'not-sent']);
  expect(events.filter(e => e.operation === 'runner-lifecycle').map(e => e.actual)).toEqual(['running', 'failed', 'exited']);
  expect(events.filter(e => e.operation === 'connection').map(e => e.actual)).toEqual(['ready', 'disconnected', 'ready']);
  expect(events).toHaveLength(37); expect(JSON.stringify(events)).not.toContain('SECRET');
});

test('control incidents retain the original diagnostic once through refresh and recovery', async ({ page }) => {
  await page.goto('/');
  const events = await page.evaluate(async () => {
    const { createHubLogCapture } = await import('/src/hub/HubLogCapture.ts');
    const events = []; let refresh;
    const snapshot = { state: 'ready', results: [], features: { generation: 1, results: [] } };
    const session = { control: { snapshot, config: { applications: [] }, work: { attempts: [] }, recovery: {}, typedRun: {} } };
    const stop = createHubLogCapture({ start() {}, record: event => events.push(event) })({
      getSnapshot: () => [{ id: 'a', name: 'Runner 1', status: 'running' }], failures: [], get: () => session,
      subscribe(fn) { refresh = fn; return () => {}; }, subscribeLifecycle: () => () => {},
    });
    snapshot.features.results.push({ id: 7, operation: 'brief.stage', state: 'outcome-unknown',
      code: 'BRIEF_RECEIPT_UNVERIFIED', reply: { body: 'SECRET' } });
    refresh(); refresh();
    snapshot.observationFailure = { requestId: 8, status: 'timeout', code: 'CONTROL_COMPLETION_TIMEOUT' };
    refresh(); refresh();
    snapshot.observationFailure = null; snapshot.observationCurrent = true;
    refresh(); refresh();
    const submission = { id: 9, operation: 'work.submit', state: 'outcome-unknown', code: 'WORK_RECEIPT_UNVERIFIED' };
    const receipt = { id: 10, operation: 'session_config.apply', state: 'outcome-unknown', code: 'CONFIG_RECEIPT_UNVERIFIED' };
    snapshot.features.results.push(submission, receipt);
    refresh();
    session.control.work.attempts.push({ submission: { ...submission } });
    session.control.config.applications.push({ receipt: { ...receipt } });
    snapshot.observationFailure = { requestId: 11, status: 'failure', code: 'OBSERVATION_RECEIPT_UNVERIFIED' };
    snapshot.observationCurrent = false;
    refresh(); refresh();
    snapshot.state = 'disconnected'; snapshot.controlFailure = 'CONTROL_PIPE_CLOSED'; snapshot.detail = 'SECRET';
    refresh(); refresh(); stop();
    return events.filter(e => e.component !== 'system');
  });
  expect(events.map(e => e.code)).toEqual(['BRIEF_RECEIPT_UNVERIFIED', 'CONTROL_COMPLETION_TIMEOUT',
    'CONTROL_OBSERVATION_RESTORED', 'WORK_RECEIPT_UNVERIFIED', 'CONFIG_RECEIPT_UNVERIFIED',
    'OBSERVATION_RECEIPT_UNVERIFIED', 'CONTROL_PIPE_CLOSED']);
  expect(events[5]).toMatchObject({ operation: 'observe', expected: 'validation' });
  expect(events[0]).toMatchObject({ runner: 'Runner 1', operation: 'brief.stage', expected: 'validation',
    actual: 'outcome-unknown', nextAction: 'verify-without-replay' });
  expect(JSON.stringify(events)).not.toContain('SECRET');
});

test('retention defaults migrate without rewriting, validate days and persist independently', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { HubPreferences, hubPreferencesKey } = await import('/src/hub/preferences.ts');
    const old = JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true });
    localStorage.setItem(hubPreferencesKey, old);
    const store = new HubPreferences(); const initial = store.logRetentionDays, unchanged = localStorage.getItem(hubPreferencesKey) === old;
    store.update({ hubLogRetentionDays: 7 }); const restored = new HubPreferences();
    for (const invalid of [0, -1, 1.5, NaN, 0x100000000]) restored.update({ hubLogRetentionDays: invalid });
    return { initial, unchanged, retained: restored.logRetentionDays, disk: JSON.parse(localStorage.getItem(hubPreferencesKey)) };
  });
  expect(result.initial).toBe(30); expect(result.unchanged).toBe(true); expect(result.retained).toBe(7);
  expect(result.disk.hubLogRetentionDays).toBe(7);
});

test('Single Entry log view shows storage failure and settings retain a valid value after reload', async ({ page }) => {
  // Use the shell fixture's Tauri event bridge across remount and reload.
  await page.goto('/tests/fixtures/hub.html?drag');
  const toggle = page.locator('.hub-log .runner-status-toggle');
  await toggle.click();
  await expect(page.locator('.hub-log .runner-status-detail')).toContainText('HUB_LOG_UNAVAILABLE');
  await openAppEntry(page, 'settings', 'retention');
  const days = page.getByRole('spinbutton', { name: 'Hub log retention (days)' });
  await expect(days).toHaveValue('30'); await days.fill('7'); await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.locator('[data-runner-id="first"] .nav-row').click();
  await expect(page.locator('.hub-log')).toHaveCount(0);
  await page.locator('.single-entry').click(); await expect(page.locator('.hub-log')).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.locator('.hub-log .runner-status-dismiss').click();
  await page.locator('[data-runner-id="second"] .nav-row').click();
  await page.locator('.single-entry').click();
  await expect(page.locator('.hub-log')).toBeVisible();
  await expect(toggle).toHaveCount(0);
  await page.reload(); await openAppEntry(page, 'settings', 'retention');
  await expect(page.getByRole('spinbutton', { name: 'Hub log retention (days)' })).toHaveValue('7');
});
