import { test, expect, transport, useRunnerTestSettings } from './runner-test-setup.mjs';

useRunnerTestSettings();

test.beforeEach(async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const { RunnerControl } = await import('/src/hub/runnerControl.ts');
    const { elapsedSeconds, activityOrder } = await import('/src/hub/runnerStructuredActivity.ts');
    const presentation = new RunnerTerminalPresentation();
    const { pages } = presentation;
    const count = { control: 0, pages: 0, saves: 0 };
    const control = new RunnerControl(() => { count.control++; });
    control.start('fixture');
    pages.bind(control, undefined, false, () => count.saves++);
    pages.subscribe(() => count.pages++);
    const changes = [];
    pages.activity.subscribe(() => changes.push(pages.activity.getSnapshot()));
    const calls = [], pending = [];
    const native = window.__TAURI_INTERNALS__, original = native.invoke;
    native.invoke = (command, args) => {
      if (command !== 'runner_presentation' || args.id !== 'fixture') return original(command, args);
      calls.push(args.request);
      if (args.request.operation === 'presentation.unsubscribe') return Promise.resolve({ unsubscribed: true });
      return new Promise(resolve => pending.push(resolve));
    };
    const binding = { stream_id: 'b'.repeat(32), subscription_id: 'c'.repeat(32) };
    const sync_id = 'd'.repeat(32);
    const attach = (generation, version = 1, activityPresentationSeconds, supported_versions) => {
      control.snapshot = { ...control.snapshot, state: 'ready', presentationSupported: true,
        activityPresentationSeconds,
        presentationContent: true, presentationGeneration: generation,
        structuredActivity: version && { version, supported_versions, max_nodes: 512, readiness_seconds: 15 } };
      pages.observe(control);
    };
    const wake = (sequence, generation = 1) => control.receive({ kind: 'activityChanged', generation,
      sequence, stream: binding.stream_id, subscription: binding.subscription_id });
    const reply = async fields => {
      pending.shift()({ ...binding, ...fields });
      await new Promise(resolve => setTimeout(resolve, 0));
    };
    const record = (activity_id, parent_id = null, kind = 'specialist') => ({
      activity_id, parent_id, kind, parentage: parent_id ? 'known' : 'root', name: 'Worker', detail: 'test',
      order: 2, associations: { operation_id: 'op', operation_generation: 1 }, status: 'running',
      elapsed: { active_seconds: 8, running: true },
    });
    const snapshot = (records, extra = {}) => ({ version: 1, snapshot_sequence: 5, sync_id,
      coverage: 'complete', reasons: [], records, offset: 0, next_offset: null, total_records: records.length, ...extra });
    const read = (next_sequence, events = [], extra = {}) => reply({ next_sequence, events, caught_up: true,
      coverage: 'complete', structured_activity: { sync_id, coverage: 'complete', resync_required: false, ready: false }, ...extra });
    const state = () => pages.activity.getSnapshot();
    const delta = (sequence, commit_sequence, record) => ({ type: 'structured_activity', sequence, commit_sequence,
      action: 'upsert', record });
    window.fixture = { count, calls, pending, changes, attach, reply, record, snapshot, read, state,
      delta, wake, binding, sync_id, elapsedSeconds, activityOrder, pages };
  });
});

test('pinned pages, shared replay, atomic Issue wait and quiet resume bypass ordinary publication', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, delta, wake, state, calls, changes, count,
      elapsedSeconds, activityOrder } = window.fixture;
    attach(1);
    const issue = { ...record('issue', null, 'issue'), associations: { operation_id: 'op', run_id: 'ir-1' } };
    const rest = [{ ...record('child', 'issue'), name: 'Interpreter' }, record('peer', null, 'operation'),
      record('a', 'issue', 'work_group'), record('b', 'issue', 'work_group'), record('nested', 'a'),
      record('leaf', 'nested'), { ...record('orphan'), parentage: 'unknown', elapsed: null }];
    await reply({ snapshot_sequence: 5, structured_activity: snapshot([issue], { total_records: 8, next_offset: 1 }) });
    const invisible = !state();
    await reply({ structured_activity: snapshot(rest, { total_records: 8, offset: 1 }) });
    const before = state().records;
    await read(2, [], { coverage: 'incomplete', missing_range: [1, 2], caught_up: false });
    await read(5);
    await reply({ ready: true });
    const baseline = { ...count };
    const wait = { ...issue, status: 'waiting_for_input', associations: { run_id: 'ir-1' },
      elapsed: { active_seconds: 10, running: false } };
    for (let i = 0; i < 20; i++) wake(7);
    await read(6, [delta(6, 7, wait)], { caught_up: false });
    const staged = state().records === before;
    wake(7);
    await read(8, [{ type: 'structured_activity', sequence: 7, commit_sequence: 7,
      action: 'retire', activity_id: 'child' }]);
    const waiting = state().records, root = waiting.get('issue');
    await reply({ ready: true });
    wake(7);
    wake(10);
    await read(10, [delta(10, 10, issue)]);
    await reply({ ready: true });
    const resumed = state().records.get('issue');
    return { invisible, staged, baseline, count, publishes: changes.length,
      subscribe: calls[0], offset: calls[1].offset,
      cursors: calls.filter(c => 'after_sequence' in c).map(c => c.after_sequence),
      acknowledgements: calls.filter(c => c.synchronized).map(c => c.through_sequence),
      ids: [...waiting.values()].sort(activityOrder).map(r => r.activity_id),
      parent: waiting.get('leaf').parent_id, unknown: waiting.get('orphan').parentage,
      peer: waiting.get('peer') === before.get('peer'), associations: root.associations,
      times: [elapsedSeconds(root, root.received + 5000), elapsedSeconds(resumed, resumed.received + 3000),
        elapsedSeconds(waiting.get('orphan'))], statuses: [root.status, resumed.status] };
  });
  expect(result.subscribe).toMatchObject({ types: ['log', 'work', 'content'], structured_activity_version: 1 });
  expect(result.count).toEqual(result.baseline);
  expect(result).toMatchObject({ invisible: true, staged: true, publishes: 3, offset: 1,
    cursors: [0, 2, 5, 6, 8], acknowledgements: [5, 8, 10],
    ids: ['a', 'b', 'issue', 'leaf', 'nested', 'orphan', 'peer'], parent: 'nested', unknown: 'unknown',
    peer: true, times: [10, 11, null], statuses: ['waiting_for_input', 'running'] });
  expect(result.associations).toEqual({ run_id: 'ir-1' });
});

test('coverage invalidation, partial snapshot and fresh sync preserve the v1 cursor', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, wake, state, calls, sync_id } = window.fixture;
    attach(1);
    await reply({ structured_activity: snapshot([]) });
    await read(5);
    await reply({ ready: true });
    wake(6);
    const loss = { sync_id, resync_required: true, coverage: 'incomplete', ready: false };
    await read(6, [], { structured_activity: loss });
    await reply({ ready: false });
    const partial = 'e'.repeat(32);
    await reply({ structured_activity: snapshot([record('partial')], { sync_id: partial, coverage: 'incomplete',
      reasons: ['node_limit'], snapshot_sequence: 8 }) });
    await reply({ ready: false });
    const incomplete = state().coverage;
    wake(9);
    await read(9, [{ type: 'structured_activity', action: 'coverage', coverage: 'complete',
      reasons: [], sequence: 9, commit_sequence: 9 }], { structured_activity: { ...loss, sync_id: partial } });
    await reply({ structured_activity: snapshot([record('new')], { snapshot_sequence: 12, sync_id: 'f'.repeat(32) }) });
    await reply({ ready: true });
    return { incomplete, ids: [...state().records.keys()],
      cursors: calls.filter(c => 'after_sequence' in c).map(c => c.after_sequence),
      acks: calls.filter(c => 'synchronized' in c).map(c => [c.synchronized, c.through_sequence]) };
  });
  expect(result).toEqual({ incomplete: 'incomplete', ids: ['new'], cursors: [0, 5, 6],
    acks: [[true, 5], [false, 5], [false, 8], [true, 12]] });
});

test('only mounted owners start grants, background renewal and release share the committed cursor', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, wake, delta, state, calls, pages, count } = window.fixture;
    attach(1, 1, 1);
    await reply({ structured_activity: snapshot([record('issue')]) });
    await read(5);
    await reply({ ready: true });
    const leave = pages.activity.mount();
    await reply({ ready: true, presenting: true });
    leave();
    await new Promise(resolve => setTimeout(resolve, 850));
    wake(6);
    await reply({ ready: false, presenting: true });
    const held = state().presenting;
    await read(6, [delta(6, 6, record('peer'))]);
    await reply({ ready: true, presenting: true });
    const back = pages.activity.mount();
    back();
    pages.activity.unavailable();
    await reply({ ready: true, presenting: false });
    const acks = calls.filter(c => c.synchronized).map(c => [c.through_sequence, c.presentation_ready ?? null]);
    return { acks, held, released: !state().presenting, size: state().records.size, count };
  });
  expect(result).toMatchObject({ held: true, released: true, size: 2,
    acks: [[5, null], [5, true], [5, true], [6, true], [6, false]] });
});

test('a lagging first reply cannot take over, catch-up and retirement use the same binding', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, state, calls, pages, delta, wake } = window.fixture;
    pages.activity.mount();
    attach(1, 1, 15);
    await reply({ structured_activity: snapshot([record('old')]) });
    await read(5);
    await reply({ ready: false, presenting: true });
    const premature = state().presenting;
    await read(6, [delta(6, 6, record('peer'))]);
    await reply({ ready: true, presenting: true });
    const granted = state().presenting;
    wake(8);
    await read(8, ['old', 'peer'].map((activity_id, i) => ({ type: 'structured_activity',
      sequence: i + 7, commit_sequence: 8, action: 'retire', activity_id })));
    await reply({ ready: true, presenting: false });
    return { premature, granted, size: state().records.size,
      requests: calls.filter(c => c.synchronized).map(c => [c.through_sequence, c.presentation_ready]) };
  });
  expect(result).toEqual({ premature: false, granted: true, size: 0,
    requests: [[5, true], [6, true], [8, false]] });
});

test('specialist outcome and result checks retain the grant until disposition', async ({ page }) => {
  const flags = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, calls, pages, delta, wake } = window.fixture;
    pages.activity.mount();
    attach(1, 1, 15);
    const child = { ...record('r'), status: 'failed', settlement: 'unsettled' };
    await reply({ structured_activity: snapshot([child]) });
    await read(5);
    await reply({ ready: true, presenting: true });
    wake(6);
    await read(6, [delta(6, 6, { ...child, status: 'waiting_result', settlement: 'settled' })]);
    await reply({ ready: true, presenting: true });
    wake(7);
    await read(7, [delta(7, 7, { ...child, status: 'completed', settlement: 'settled' })]);
    await reply({ ready: true, presenting: false });
    return calls.filter(call => call.synchronized).map(call => call.presentation_ready);
  });
  expect(flags).toEqual([true, true, false]);
});

test('expiry while a background renewal is stalled restores fallback without losing data', async ({ page }) => {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.evaluate(async () => {
    const { attach, record, snapshot, pages, pending, binding, sync_id } = window.fixture;
    const leave = pages.activity.mount();
    attach(1, 1, 15);
    const deliver = async fields => {
      pending.shift()({ ...binding, ...fields });
      for (let i = 0; i < 10; i++) await Promise.resolve();
    };
    await deliver({ structured_activity: snapshot([record('live')]) });
    await deliver({ next_sequence: 5, events: [], caught_up: true, coverage: 'complete',
      structured_activity: { sync_id, coverage: 'complete', resync_required: false, ready: false } });
    await deliver({ ready: true, presenting: true });
    leave();
  });
  const inspect = () => page.evaluate(() => {
    const { state, calls } = window.fixture;
    return [state().presenting, state().records.size, calls.filter(c => c.presentation_ready).length];
  });
  await page.clock.runFor(12000);
  expect(await inspect()).toEqual([true, 1, 2]);
  await page.clock.runFor(5000);
  expect(await inspect()).toEqual([false, 1, 2]);
});

test('stream replacement resets one cursor and renews only on consumer demand', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, wake, state, calls, binding, pages } = window.fixture;
    let now = performance.now();
    performance.now = () => now;
    attach(1);
    await reply({ structured_activity: snapshot([record('obsolete')]) });
    await read(5);
    await reply({ ready: true });
    pages.renewActivity();
    now += 12000;
    pages.renewActivity();
    pages.renewActivity();
    await reply({ ready: true });
    wake(6);
    binding.stream_id = 'f'.repeat(32);
    await read(6);
    const discarded = !state();
    binding.subscription_id = 'a'.repeat(32);
    await reply({ structured_activity: snapshot([record('replacement')]) });
    await read(5);
    await reply({ ready: true });
    return { discarded, ids: [...state().records.keys()], acks: calls.filter(c => c.synchronized).length,
      cursors: calls.filter(c => 'after_sequence' in c).map(c => c.after_sequence) };
  });
  expect(result).toEqual({ discarded: true, ids: ['replacement'], acks: 3, cursors: [0, 5, 0] });
});

test('a replaced subscription during quiet renewal loses its grant and replays from zero', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, pending, state, calls, binding, pages } = window.fixture;
    let now = performance.now();
    performance.now = () => now;
    pages.activity.mount();
    attach(1, 1, 15);
    await reply({ structured_activity: snapshot([record('previous')]) });
    await read(5);
    await reply({ ready: true, presenting: true });
    now += 12000;
    pages.renewActivity();
    pending.shift()(Promise.reject(Error('Presentation request rejected: PRESENTATION_SUBSCRIPTION_MISMATCH')));
    await new Promise(resolve => setTimeout(resolve, 0));
    const cleared = !state();
    binding.subscription_id = 'a'.repeat(32);
    await reply({ structured_activity: snapshot([record('current')]) });
    await read(5);
    const hidden = !state().presenting;
    await reply({ ready: true, presenting: true });
    return { cleared, hidden, granted: state().presenting, ids: [...state().records.keys()],
      cursors: calls.filter(c => 'after_sequence' in c).map(c => c.after_sequence) };
  });
  expect(result).toEqual({ cleared: true, hidden: true, granted: true, ids: ['current'], cursors: [0, 0] });
});

test('an obsolete grant cannot publish over a replacement and partial maps cannot claim', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, state, calls, pages } = window.fixture;
    pages.activity.mount();
    attach(1, 1, 15);
    await reply({ structured_activity: snapshot([record('old')]) });
    await read(5);
    attach(2, 1, 15);
    await reply({ ready: true, presenting: true });
    const discarded = !state();
    await reply({ structured_activity: snapshot([record('partial')], { coverage: 'incomplete' }) });
    await reply({ ready: false });
    await read(5);
    return { discarded, presented: state().presenting, grants: calls.filter(c => c.presentation_ready).length };
  });
  expect(result).toEqual({ discarded: true, presented: false, grants: 1 });
});

test('a late initial grant is returned if its panel is gone', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, state, calls, pages, changes } = window.fixture;
    const leave = pages.activity.mount();
    attach(1, 1, 15);
    await reply({ structured_activity: snapshot([record('live')]) });
    await read(5);
    leave();
    await reply({ ready: true, presenting: true });
    await reply({ ready: true, presenting: false });
    return { published: changes.some(value => value?.presenting), retained: state().records.size,
      flags: calls.filter(c => c.synchronized).map(c => c.presentation_ready) };
  });
  expect(result).toEqual({ published: false, retained: 1, flags: [true, false] });
});

test('a mixed snapshot watermark forces a new pin before history replay', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, wake, delta, state, calls, changes, pages } = window.fixture;
    attach(1);
    await reply({ structured_activity: snapshot([record('first')], { next_offset: 1, total_records: 2 }) });
    await reply({ structured_activity: snapshot([record('wrong')], { offset: 1, total_records: 2, snapshot_sequence: 6 }) });
    const unpublished = !state();
    const fresh = 'f'.repeat(32);
    const item = { ...record('new'), elapsed: null, status: 'paused' };
    await reply({ structured_activity: snapshot([item], { snapshot_sequence: 8, sync_id: fresh }) });
    const progress = { structured_activity: { sync_id: fresh, coverage: 'complete', resync_required: false, ready: false } };
    await read(8, [], progress);
    await reply({ ready: true });
    wake(9);
    await read(9, [delta(9, 9, item)], progress);
    await reply({ ready: true });
    const stable = changes.length === 1 && state().records.get('new').status === 'paused';
    pages.dispose();
    return { stable, unpublished, cleared: !state(), operation: calls[2].operation, cursor: calls[3].after_sequence };
  });
  expect(result).toEqual({ stable: true, unpublished: true, cleared: true, operation: 'presentation.activity_sync', cursor: 0 });
});

test('schema 2 pins pages, updates frozen ordinals and replaces records on resync', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, wake, state, calls, changes, delta, binding } = window.fixture;
    attach(1, 1, undefined, [1, 2]);
    const group = record('g', null, 'work_group');
    const role = { ...record('w', 'g', 'issue_role'), elapsed: null, status: 'paused', detail: '' };
    const ordinal = () => state().records.get('w').invocation_ordinal ?? null;
    await reply({ structured_activity: snapshot([group], { version: 2, total_records: 2, next_offset: 1 }) });
    await reply({ structured_activity: snapshot([{ ...role, invocation_ordinal: 2 }],
      { version: 2, total_records: 2, offset: 1 }) });
    await read(5);
    await reply({ ready: true });
    const values = [ordinal()];
    for (const [seq, row] of [[6, { ...role, invocation_ordinal: 3 }], [7, role], [8, role]]) {
      wake(seq);
      await read(seq, [delta(seq, seq, row)]);
      await reply({ ready: true });
      values.push(ordinal());
    }
    const updates = changes.length;
    wake(9);
    await read(9, [], { structured_activity: undefined });
    await reply({ ready: false });
    const sync_id = 'e'.repeat(32);
    await reply({ structured_activity: snapshot([group, { ...role, invocation_ordinal: 4 }],
      { version: 2, sync_id, snapshot_sequence: 9 }) });
    values.push(ordinal());
    await reply({ ready: true });
    wake(10);
    binding.stream_id = 'a'.repeat(32);
    await read(10);
    await reply({ structured_activity: snapshot([group, role], { version: 2 }) });
    await read(5);
    await reply({ ready: true });
    values.push(ordinal());
    attach(2, 1, undefined, [1, '2', true]);
    return { values, updates, versions: calls.filter(c => c.types).map(c => c.structured_activity_version),
      api: calls.every(c => c.api_version === 1), events: calls[0].types };
  });
  expect(result).toEqual({ values: [2, 3, null, null, 4, null], updates: 3,
    versions: [2, 2, 1], api: true, events: ['log', 'work', 'content'] });
});

test('mixed schema pages and schema 1 ordinals cannot acquire a visual grant', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, state, calls, pages, changes } = window.fixture;
    pages.activity.mount();
    attach(1, 1, 15, [1, 2]);
    const group = record('g', null, 'work_group');
    const role = { ...record('w', 'g', 'issue_role'), invocation_ordinal: 2 };
    await reply({ structured_activity: snapshot([group], { version: 2, total_records: 2, next_offset: 1 }) });
    await reply({ structured_activity: snapshot([role], { total_records: 2, offset: 1 }) });
    const hidden = !state() && !changes.length;
    await reply({ structured_activity: snapshot([group, role], { version: 2 }) });
    await read(5);
    await reply({ ready: true, presenting: true });
    const granted = state().presenting && state().version === 2;
    attach(2, 1, 15);
    await reply({ structured_activity: snapshot([group, role]) });
    await reply({ structured_activity: snapshot([group, role]) });
    const rejected = !state();
    pages.dispose();
    return { hidden, granted, rejected, claims: calls.filter(c => c.presentation_ready).length };
  });
  expect(result).toEqual({ hidden: true, granted: true, rejected: true, claims: 1 });
});

test('replacement rejects delayed pages, obsolete hints and legacy opt-in', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { attach, reply, record, snapshot, read, wake, state, calls, binding, pages } = window.fixture;
    attach(1);
    await reply({ structured_activity: snapshot([record('first')], { next_offset: 1, total_records: 2 }) });
    attach(2);
    await reply({ structured_activity: snapshot([record('late')], { offset: 1, total_records: 2 }) });
    binding.stream_id = 'a'.repeat(32);
    await reply({ structured_activity: snapshot([record('current')]) });
    await read(5);
    await reply({ ready: true });
    wake(6, 1);
    const current = [...state().records.keys()];
    attach(3, 2);
    pages.begin('legacy');
    await reply({});
    await read(1);
    pages.dispose();
    return { current, empty: !state(), selected: calls.filter(c => c.types).map(c => c.structured_activity_version ?? null),
      cursors: calls.filter(c => 'after_sequence' in c).map(c => c.after_sequence) };
  });
  expect(result).toEqual({ current: ['current'], empty: true, selected: [1, 1, null], cursors: [0, 0] });
});
