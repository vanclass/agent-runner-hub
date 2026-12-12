import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('newer Work presentation does not clear historical admission restrictions', async ({ page }) => {
  const { transport } = await import('./runner-test-setup.mjs');
  await transport(page, undefined, { auto: true, work: true });
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const owner = new RunnerSessions();
    const { session, launched } = owner.create('/fixture/install');
    await launched;
    await session.control.fresh();
    const { work, sessionId } = session.control;
    const fixture = window.__nativeFixture.sessions.get(sessionId).feature;
    await work.refreshInventory();
    if (!session.assignmentAvailable) throw new Error('Expected an assignable Runner before discovery');
    work.coverageChanged(false);
    fixture.observations.set('terminal:1', terminalWork(1, 1, { state: 'unknown', terminal: true, outcome: 'unknown' }));
    await work.refreshInventory();
    fixture.observations.set('terminal:2', terminalWork(2, 2)); await work.refreshInventory();
    fixture.observations.set('terminal:2', terminalWork(2, 3, { started_event_id: 2, state: 'succeeded', terminal: true, outcome: 'succeeded' }));
    await work.refreshInventory();
    // The session owns allocation. The raw submit transport also carries active follow-ups.
    const refused = !session.reserve(Symbol('must remain blocked'));
    const result = { refused, blocked: work.blocked, activity: work.activity,
      count: work.attempts.length, unread: work.unread, submissions: fixture.requests.filter(r => r.operation === 'work.submit').length };
    await owner.dispose(); return result;
  });
  expect(result).toEqual({ refused: true,
    blocked: true, activity: 'unknown', count: 2, unread: true, submissions: 0 });
});

async function setup(page, changes = {}) {
  await page.goto('/');
  await page.clock.install();
  await page.evaluate(async changes => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { WorkFixture, terminalWork } = await import('/tests/fixtures/work.ts');
    const fixture = new WorkFixture('owned');
    const identity = { session: 'owned', generation: 1 };
    let available = true;
    const work = new RunnerWork({ identity: () => identity, available: () => available,
      submit: (session, request) => {
        if (session !== identity.session) throw new Error('crossed session');
        return fixture.submit(request);
      } }, () => window.__discovery?.render?.(), (_, success) => {
        if (success) window.__discovery.capture?.(success);
      });
    Object.assign(fixture.features.work, changes);
    fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features));
    window.__discovery = { fixture, work, identity, terminalWork, available: value => { available = value; } };
  }, changes);
}

for (const gap of [false, true]) test(`initial inventory admits tracked recovery publication once (gap=${gap})`, async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async gap => {
    const { work, fixture, terminalWork } = window.__discovery;
    const received = [];
    window.__discovery.capture = success => received.push(success);
    fixture.changed();
    work.coverageChanged(true);
    const pending = terminalWork(1, 1, { run_mode: 'task-run', work_id: { kind: 'task', id: 'restored' },
      state: 'suspended', owner: 'task_suspension', result: { revision: 'candidate' } });
    const published = { ...pending, state: 'active', event_id: 6, execution_id: 'resume',
      result: { published_revision: ' exact ' } };
    fixture.observations.set('terminal:1', published);
    const inventory = work.refreshInventory();
    work.receive({ change: 'created', work: pending });
    if (gap) work.coverageChanged(false);
    await inventory.catch(error => { if (!gap) throw error; });
    const atPage = work.unread;
    work.setViewed(true);
    work.setViewed(false);
    work.coverageChanged(true);
    await work.refreshInventory();
    work.receive({ change: 'updated', work: published });
    work.receive({ change: 'updated', work: { ...published, event_id: 7, state: 'succeeded', outcome: 'succeeded', terminal: true } });
    return { atPage, received, unread: work.unread };
  }, gap);
  expect(result).toEqual({ atPage: true, received: [{ workId: '["task","restored",""]', revision: ' exact ' }], unread: false });
});

test('reattachment reconciles only a matching pending Work once', async ({ page }) => {
  const { transport } = await import('./runner-test-setup.mjs');
  await transport(page);
  await setup(page);
  const result = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { work, identity, fixture, terminalWork } = window.__discovery;
    const successes = [];
    fixture.changed();
    const active = terminalWork(1, 1);
    work.receive({ change: 'created', work: active });
    const terminal = { state: 'succeeded', terminal: true, outcome: 'succeeded' };
    const end = { ...active, ...terminal, event_id: 3 };
    fixture.observations.set('terminal:2', terminalWork(2, 2, terminal));
    fixture.observations.set('terminal:1', end);
    for (let i = 0; i < 2; i++) {
      const next = new RunnerWork({ identity: () => identity, available: () => true,
        submit: (_, request) => fixture.submit(request) }, () => {}, (_, success) => {
        if (success) successes.push(success);
      });
      fixture.changed = () => next.observe('owned', 'ready', structuredClone(fixture.features));
      fixture.changed();
      await next.refreshInventory();
      next.receive({ change: 'updated', work: end });
    }
    return successes;
  });
  expect(result).toEqual([{ workId: '["direct_turn","turn-1",""]' }]);
});

test('historical Task publication stays silent across settlement and another observation', async ({ page }) => {
  await setup(page);
  const actual = await page.evaluate(async () => {
    const { work, fixture, terminalWork } = window.__discovery;
    const successes = [];
    window.__discovery.capture = value => successes.push(value);
    fixture.changed();
    const past = terminalWork(1, 2, { run_mode: 'task-run', work_id: { kind: 'task', id: 'prior' },
      started_event_id: 1, result: { published_revision: 'past' } });
    fixture.observations.set(past.observation_id, past);
    await work.refreshInventory();
    const history = work.current.completion;
    const settled = { ...past, event_id: 3, state: 'succeeded', terminal: true, outcome: 'succeeded' };
    work.receive({ change: 'updated', work: settled });
    work.receive({ change: 'created', work: { ...settled, event_id: 4, observation_id: 'terminal:2' } });
    return { history, latest: work.current.completion, unread: work.unread, successes };
  });
  expect(actual).toEqual({ history: 'WORK_SUCCESS_HISTORICAL', latest: 'WORK_SUCCESS_DUPLICATE',
    unread: false, successes: [] });
});

test('work discovery waits for authenticated readiness and pages sequential short work without duplicate notifications', async ({ page }) => {
  await setup(page);
  await page.clock.runFor(5000);
  expect(await page.evaluate(() => window.__discovery.fixture.requests)).toEqual([]);
  await page.evaluate(async () => {
    const { work, fixture, terminalWork } = window.__discovery;
    for (let n = 1; n <= 3; n++) fixture.observations.set(`terminal:${n}`, terminalWork(n, n * 2,
      { started_event_id: n * 2 - 1, state: 'succeeded', terminal: true, outcome: 'succeeded' }));
    fixture.changed();
    await work.refreshInventory();
  });
  expect(await page.evaluate(() => {
    const { work, fixture } = window.__discovery;
    return { count: work.attempts.length, activity: work.activity, unread: work.unread,
      cursors: fixture.requests.map(r => r.after_event_id), submissions: work.attempts.map(a => a.work.submission_request_id) };
  })).toEqual({ count: 3, activity: 'completed', unread: false, cursors: [0, 4], submissions: [null, null, null] });
  await page.evaluate(async () => {
    const { work, fixture } = window.__discovery;
    work.setViewed(true); work.setViewed(false);
    const previous = fixture.observations.get('terminal:1');
    fixture.observations.set('terminal:1', { ...previous, event_id: 7, owner_revision: 1 });
    await work.refreshInventory();
  });
  expect(await page.evaluate(() => ({ count: window.__discovery.work.attempts.length, unread: window.__discovery.work.unread })))
    .toEqual({ count: 3, unread: false });
  await page.evaluate(async () => {
    const { work, fixture, terminalWork } = window.__discovery;
    fixture.observations.set('terminal:4', terminalWork(4, 8, { state: 'succeeded', terminal: true, outcome: 'succeeded' }));
    await work.refreshInventory();
  });
  expect(await page.evaluate(() => ({ count: window.__discovery.work.attempts.length, unread: window.__discovery.work.unread })))
    .toEqual({ count: 4, unread: true });
  expect(await page.evaluate(() => window.__discovery.fixture.requests.at(-1).after_event_id)).toBe(6);
});

test('work discovery retains unread across new work and rejects repeated page evidence', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const { fixture, terminalWork, work } = window.__discovery;
    fixture.changed();
    await work.refreshInventory();
    fixture.observations.set('terminal:1', terminalWork(1, 1, { state: 'succeeded', terminal: true, outcome: 'succeeded' }));
    fixture.observations.set('terminal:2', terminalWork(2, 2));
    await work.refreshInventory();
  });
  expect(await page.evaluate(() => ({ activity: window.__discovery.work.activity, unread: window.__discovery.work.unread })))
    .toEqual({ activity: 'running', unread: true });
  await page.evaluate(async () => {
    const { fixture, work } = window.__discovery, send = fixture.submit.bind(fixture);
    work.setViewed(true); work.setViewed(false);
    fixture.submit = async request => {
      const admission = await send(request);
      fixture.features.results.at(-1).reply = { works: [...fixture.observations.values()], has_more: false, latest_event_id: 2, next_after_event_id: 2 };
      fixture.changed(); return admission;
    };
    await work.refreshInventory();
  });
  expect(await page.evaluate(() => ({ count: window.__discovery.work.attempts.length, unread: window.__discovery.work.unread })))
    .toEqual({ count: 2, unread: false });
});
for (const fault of ['origin', 'observation_id', 'conflict']) {
test(`work discovery rejects ${fault} identity evidence and preserves established work`, async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async fault => {
    const { fixture, work, terminalWork } = window.__discovery;
    fixture.observations.set('terminal:1', terminalWork(1, 1)); fixture.changed(); await work.refreshInventory();
    const before = structuredClone(work.current.work), malformed = terminalWork(1, 2,
      { state: 'succeeded', terminal: true, outcome: 'succeeded' });
    if (fault === 'conflict') malformed.origin = 'api'; else delete malformed[fault];
    fixture.observations.set('terminal:1', malformed);
    let rejected = false; try { await work.refreshInventory(); } catch { rejected = true; }
    return { rejected, before, after: work.current.work, count: work.attempts.length, unread: work.unread,
      submits: fixture.requests.filter(r => r.operation === 'work.submit').length };
  }, fault);
  expect(result.rejected).toBe(true); expect(result.after).toEqual(result.before);
  expect(result.count).toBe(1); expect(result.unread).toBe(false); expect(result.submits).toBe(0);
});
}

test('work discovery merges API receipts and list observations into the original attempt', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const { fixture, work } = window.__discovery;
    fixture.changed(); window.__originalAttempt = await work.submit('one instruction');
    await work.refreshStatus();
    await work.refreshInventory();
    fixture.mode = 'succeeded'; await work.refreshStatus();
    work.setViewed(true); work.setViewed(false);
  });
  await page.clock.runFor(3200);
  const result = await page.evaluate(() => {
    const { fixture, work } = window.__discovery, attempt = window.__originalAttempt;
    return { count: work.attempts.length, sameAttempt: work.current === attempt, key: attempt.observationId,
      receipt: attempt.submission.reply.receipt, unread: work.unread, activity: work.activity,
      submits: fixture.requests.filter(r => r.operation === 'work.submit').length,
      observes: fixture.requests.filter(r => r.operation === 'work.observe').map(r => r.observation_id) };
  });
  expect(result).toEqual({ count: 1, sameAttempt: true, key: 'api:1001', receipt: 'dispatch_received',
    unread: false, activity: 'completed', submits: 1, observes: ['api:1001', 'api:1001'] });
});

for (const [state, terminal, outcome, activity, unread] of [
  ['succeeded', false, 'succeeded', 'running', false],
  ['suspended', false, 'interrupted', 'attention', false],
  ['incomplete', true, 'incomplete', 'attention', true],
  ['failed', true, 'failed', 'failed', true],
  ['interrupted', true, 'interrupted', 'interrupted', true],
  ['unknown', true, 'unknown', 'unknown', false],
]) {
  test(`work discovery preserves ${state}/${terminal}/${outcome} without inferred success`, async ({ page }) => {
    await setup(page);
    await page.evaluate(({ state, terminal, outcome }) => {
      const { fixture, terminalWork } = window.__discovery;
      fixture.observations.set('terminal:1', terminalWork(1, 2, { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'aggregate' },
        started_event_id: 1, state, terminal, outcome }));
      fixture.changed();
    }, { state, terminal, outcome });
    await page.evaluate(() => window.__discovery.work.refreshInventory());
    expect(await page.evaluate(() => ({ activity: window.__discovery.work.activity, unread: window.__discovery.work.unread })))
      .toEqual({ activity, unread });
  });
}

test('work discovery keeps unfinished older observations active and rereads terminal identities with work.observe', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const { fixture, terminalWork } = window.__discovery;
    fixture.observations.set('terminal:1', terminalWork(1, 1));
    fixture.observations.set('terminal:2', terminalWork(2, 2, { state: 'succeeded', terminal: true, outcome: 'succeeded' }));
    fixture.changed();
  });
  await page.evaluate(() => window.__discovery.work.refreshInventory());
  expect(await page.evaluate(() => ({ activity: window.__discovery.work.activity, blocked: window.__discovery.work.blocked })))
    .toEqual({ activity: 'running', blocked: true });
  await page.evaluate(async () => {
    const { fixture, work } = window.__discovery;
    fixture.observations.set('terminal:3', window.__discovery.terminalWork(3, 3)); fixture.changed();
  });
  await page.evaluate(() => window.__discovery.work.refreshInventory());
  await page.evaluate(async () => { await window.__discovery.work.refreshStatus(); });
  expect(await page.evaluate(() => window.__discovery.fixture.requests.at(-1)))
    .toEqual({ operation: 'work.observe', api_version: 1, observation_id: 'terminal:3' });
});

test('work discovery restarts at zero after malformed pages and stops on a stale cursor', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const { fixture, terminalWork } = window.__discovery;
    fixture.observations.set('terminal:1', terminalWork(1, 2, { state: 'succeeded', terminal: true, outcome: 'succeeded' }));
    fixture.changed();
  });
  await page.evaluate(() => window.__discovery.work.refreshInventory());
  await page.evaluate(() => {
    const { fixture } = window.__discovery, send = fixture.submit.bind(fixture);
    fixture.submit = async request => {
      const admission = await send(request);
      const result = fixture.features.results.at(-1);
      if (request.operation === 'work.list') result.reply = { works: [], has_more: false, latest_event_id: 999 };
      fixture.changed();
      return admission;
    };
  });
  const refresh = () => page.evaluate(() => window.__discovery.work.refreshInventory());
  await expect(refresh()).rejects.toThrow();
  await expect(refresh()).rejects.toThrow();
  expect(await page.evaluate(() => window.__discovery.fixture.requests.map(r => r.after_event_id))).toEqual([0, 0, 0]);
  await page.evaluate(() => {
    const { fixture } = window.__discovery, send = fixture.submit.bind(fixture);
    fixture.submit = async request => {
      const admission = await send(request);
      Object.assign(fixture.features.results.at(-1), { state: 'outcome-unknown', code: 'WORK_CURSOR_AHEAD', reply: { outcome_unknown: true } });
      fixture.changed();
      return admission;
    };
  });
  await expect(refresh()).rejects.toThrow();
  expect(await page.evaluate(() => window.__discovery.work.discoverySupported)).toBe(false);
  const before = await page.evaluate(() => window.__discovery.fixture.requests.length);
  await page.clock.runFor(10000);
  expect(await page.evaluate(() => window.__discovery.fixture.requests.length)).toBe(before);
  expect(await page.evaluate(() => window.__discovery.work.attempts.length)).toBe(1);
});

test('work discovery does not overlap reads and fences late results after owning generation changes', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const { fixture, terminalWork } = window.__discovery, send = fixture.submit.bind(fixture);
    fixture.observations.set('terminal:1', terminalWork(1, 2, { state: 'succeeded', terminal: true, outcome: 'succeeded' }));
    const gate = new Promise(resolve => { window.__releaseList = resolve; });
    fixture.submit = async request => { await gate; return send(request); };
    fixture.changed();
    window.__discovery.work.syncInventory();
    window.__discovery.work.syncInventory();
  });
  await page.clock.runFor(5000);
  expect(await page.evaluate(() => ({ busy: window.__discovery.work.busy, writing: window.__discovery.work.writing,
    requests: window.__discovery.fixture.requests.length }))).toEqual({ busy: true, writing: false, requests: 0 });
  await page.evaluate(() => {
    const { fixture, identity } = window.__discovery;
    identity.generation = 2; fixture.features.generation = 2; fixture.changed(); window.__releaseList();
  });
  await page.clock.runFor(10000);
  expect(await page.evaluate(() => ({ count: window.__discovery.work.attempts.length, unread: window.__discovery.work.unread })))
    .toEqual({ count: 0, unread: false });
});

test('work discovery unsupported operations preserve API tracking and exact-session disconnect stops reads', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const { fixture, work } = window.__discovery;
    fixture.changed(); await work.submit('one API instruction');
    const send = fixture.submit.bind(fixture);
    fixture.submit = async request => {
      const admission = await send(request);
      if (request.operation === 'work.list') {
        Object.assign(fixture.features.results.at(-1), { state: 'rejected', code: 'UNSUPPORTED_FEATURE', reply: {} });
        fixture.changed();
      }
      return admission;
    };
  });
  await expect(page.evaluate(() => window.__discovery.work.refreshInventory())).rejects.toThrow();
  await page.evaluate(() => window.__discovery.work.refreshStatus());
  expect(await page.evaluate(() => window.__discovery.fixture.requests.filter(r => r.operation === 'work.submit'))).toHaveLength(1);
  expect(await page.evaluate(() => window.__discovery.fixture.requests.some(r => r.operation === 'work.observe'))).toBe(true);
  await page.evaluate(() => {
    const { fixture, work } = window.__discovery; work.observe('owned', 'disconnected', structuredClone(fixture.features));
  });
  const before = await page.evaluate(() => window.__discovery.fixture.requests.length);
  await page.clock.runFor(10000);
  expect(await page.evaluate(() => window.__discovery.fixture.requests.length)).toBe(before);
  expect(await page.evaluate(() => ({ activity: window.__discovery.work.activity, unread: window.__discovery.work.unread })))
    .toEqual({ activity: 'unknown', unread: false });
});
test('internal reconciliation observes retained work after list rejection without status support', async ({ page }) => {
  await setup(page, { operations: ['work.list', 'work.observe'] });
  await page.evaluate(async () => {
    const { fixture, work, terminalWork } = window.__discovery;
    fixture.observations.set('terminal:1', terminalWork(1, 1)); fixture.changed(); await work.refreshInventory();
    const send = fixture.submit.bind(fixture);
    fixture.submit = async request => {
      const admission = await send(request);
      if (request.operation === 'work.list') {
        Object.assign(fixture.features.results.at(-1), { state: 'rejected', code: 'UNSUPPORTED_OPERATION', reply: {} });
        fixture.changed();
      }
      return admission;
    };
    try { await work.refreshInventory(); } catch { /* Expected list rejection preserves retained work. */ }
  });
  expect(await page.evaluate(() => window.__discovery.work.discoverySupported)).toBe(false);
  await page.evaluate(() => {
    const { fixture, terminalWork } = window.__discovery;
    fixture.observations.set('terminal:1', terminalWork(1, 3,
      { started_event_id: 1, state: 'succeeded', terminal: true, outcome: 'succeeded' }));
  });
  await page.evaluate(() => window.__discovery.work.refreshStatus());
  expect(await page.evaluate(() => window.__discovery.work.current.work.state)).toBe('succeeded');
  expect(await page.evaluate(() => window.__discovery.fixture.requests.map(r => r.operation)))
    .toEqual(['work.list', 'work.list', 'work.observe']);
  expect(await page.evaluate(() => window.__discovery.fixture.requests.at(-1)))
    .toEqual({ operation: 'work.observe', api_version: 1, observation_id: 'terminal:1' });
  await page.clock.runFor(10000);
  expect(await page.evaluate(() => window.__discovery.fixture.requests.length)).toBe(3);
});

for (const rejectList of [false, true]) {
test(`API observation completes without status and ${rejectList ? 'rejected' : 'missing'} list support`, async ({ page }) => {
  await setup(page, { operations: ['work.submit', 'work.observe', ...(rejectList ? ['work.list'] : [])] });
  await page.evaluate(async rejectList => {
    const { fixture, work } = window.__discovery;
    const send = fixture.submit.bind(fixture);
    fixture.submit = async request => {
      const admission = await send(request);
      if (request.operation === 'work.list') {
        Object.assign(fixture.features.results.at(-1), { state: 'rejected', code: 'UNSUPPORTED_OPERATION', reply: {} });
        fixture.changed();
      }
      return admission;
    };
    fixture.changed(); await work.submit('one retained API instruction');
    if (rejectList) try { await work.refreshInventory(); } catch { /* Expected rejection. */ }
    // Uncovered submissions reconcile once. Elapsed time alone never requests another read.
    await work.syncSubmission();
    fixture.mode = 'succeeded';
    await work.refreshStatus();
  }, rejectList);
  await page.clock.runFor(6000);
  expect(await page.evaluate(() => {
    const { fixture, work } = window.__discovery;
    return { state: work.current.work.state, terminal: work.current.work.terminal, activity: work.activity,
      count: work.attempts.length, uncertain: work.current.uncertain,
      submits: fixture.requests.filter(r => r.operation === 'work.submit'),
      reads: fixture.requests.filter(r => r.operation !== 'work.submit' && r.operation !== 'work.list') };
  })).toMatchObject({ state: 'succeeded', terminal: true, activity: 'completed', count: 1, uncertain: false,
    submits: [{ operation: 'work.submit', api_version: 1, instruction: 'one retained API instruction' }],
    reads: [{ operation: 'work.observe', api_version: 1, observation_id: 'api:1001' },
      { operation: 'work.observe', api_version: 1, observation_id: 'api:1001' }] });
  const count = await page.evaluate(() => window.__discovery.fixture.requests.length);
  await page.clock.runFor(10000);
  expect(await page.evaluate(() => window.__discovery.fixture.requests.length)).toBe(count);
});
}

for (const operation of ['work.submit', 'work.status', 'work.list', 'work.observe']) {
test(`missing ${operation} disables only that work action`, async ({ page }) => {
  const operations = ['work.submit', 'work.status', 'work.list', 'work.observe'].filter(op => op !== operation);
  await setup(page, { operations });
  const result = await page.evaluate(() => {
    const { fixture, work } = window.__discovery; fixture.changed();
    const support = Object.fromEntries(['work.submit', 'work.status', 'work.list', 'work.observe'].map(op => [op, work.supports(op)]));
    work.close(); return support;
  });
  expect(result).toEqual(Object.fromEntries(['work.submit', 'work.status', 'work.list', 'work.observe'].map(op => [op, op !== operation])));
});
}
for (const changes of [{ origins: undefined }, { origins: ['api', 'api'] },
  { origins: ['terminal'] }, { max_page_size: undefined }, { max_page_size: 0 }, { max_page_size: 101 }, { max_page_size: 1.5 }]) {
test(`incomplete Work capability stays unavailable: ${JSON.stringify(changes, (_, v) => v === undefined ? 'missing' : v)}`, async ({ page }) => {
  await setup(page, changes);
  await page.evaluate(async () => {
    const { fixture, work } = window.__discovery; fixture.changed();
    if (work.supported) throw new Error('unsupported capability admitted');
    try { await work.submit('unsent'); throw new Error('submission admitted'); }
    catch (error) { if (error.message === 'submission admitted') throw error; }
  });
  await page.clock.runFor(1600);
  expect(await page.evaluate(() => window.__discovery.fixture.requests)).toEqual([]);
});
}
