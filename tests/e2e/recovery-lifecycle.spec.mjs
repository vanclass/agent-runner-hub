import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('Direct successor retains the outstanding recovery receipt through startup', async ({ page }) => {
  await page.goto('/');
  const observed = await page.evaluate(async () => {
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const reference = { version: 1, family: 'direct-run', session_id: 'retained', generation_id: 'generation',
      thread_id: 'thread', resume_id: '', source_exec_run_id: 'exec' };
    const requests = [];
    const snapshot = { generation: 7, recovery: { version: 1, operations: ['recovery.recover'],
      families: ['direct-run'] }, results: [] };
    const recovery = new RunnerRecovery({ reference, runMode: 'direct-run', state: 'eligible' }, true, {
      completionMs: 1000, submit: async request => {
        requests.push(request);
        return { state: 'submitted', generation: 7, id: 12 };
      },
    }, () => true);
    recovery.observe(snapshot, true, true);
    await Promise.resolve();
    recovery.invalidate();
    const receipt = { feature: 'recovery', operation: 'recovery.recover', state: 'accepted', phase: 'completed',
      reply: { reference, recovery_status: 'recovered', outcome_unknown: false, run_mode: 'pure-direct-run',
        historical_replay: { status: 'displayed' } } };
    recovery.observe({ ...snapshot, results: [{ ...receipt, id: 11 }] }, false, false);
    const waiting = recovery.busy;
    recovery.observe({ ...snapshot, results: [{ ...receipt, id: 12 }] }, false, false);
    await new Promise(resolve => setTimeout(resolve, 0));
    return { reference, requests, waiting, outcome: recovery.outcome, saved: recovery.saved, history: recovery.history };
  });
  expect(observed.waiting).toBe(true);
  expect(observed.requests).toEqual([{ operation: 'recovery.recover', api_version: 1, reference: observed.reference }]);
  expect(observed).toMatchObject({ outcome: 'recovered', history: 'displayed',
    saved: { reference: observed.reference, runMode: 'pure-direct-run', state: 'eligible' } });
});

for (const status of ['recovered', 'blocked']) test('late startup receipt settles the original uncertainty ' + status, async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async status => {
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { RunnerStatusNotifications } = await import('/src/hub/RunnerStatusNotifications.ts');
    const notes = new RunnerStatusNotifications();
    const reference = { version: 1, family: 'task-run', repository_namespace: 'repo', task_number: '4', task_workload_id: 't4' };
    const recovery = new RunnerRecovery({ reference, runMode: 'task-run', state: 'eligible' }, true, {
      completionMs: 1000, submit: async () => ({ state: 'submitted', generation: 5, id: 12 }),
    }, () => recovery.presentNotices(notes, true));
    const receipt = { id: 12, operation: 'recovery.recover', feature: 'recovery', phase: 'queued',
      state: 'outcome-unknown', code: 'CONTROL_COMPLETION_TIMEOUT' };
    const snapshot = { generation: 5, recovery: { version: 1, operations: [receipt.operation],
      families: ['task-run'] }, results: [receipt] };
    recovery.observe(snapshot, true, true);
    await new Promise(resolve => setTimeout(resolve, 0));
    const before = notes.entries.filter(e => e.uncertainty).length;
    Object.assign(receipt, { phase: 'completed', state: status === 'blocked' ? 'rejected' : 'accepted',
      reply: { reference, run_mode: 'task-run', recovery_status: status, outcome_unknown: false, code: 'RECOVERY_IN_USE' } });
    recovery.observe(snapshot, true, true);
    await Promise.resolve();
    return { before, outcome: recovery.outcome, after: notes.entries.filter(e => e.uncertainty).length };
  }, status);
  expect(result).toEqual({ before: 1, after: 0, outcome: status });
});

test('Pure Direct distinguishes the same code on current and recover', async ({ page }) => {
  await page.goto('/');
  const results = await page.evaluate(async () => {
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const reference = { version: 1, family: 'direct-run', session_id: 's', generation_id: 'g',
      thread_id: 't', resume_id: '', source_exec_run_id: 'exec' };
    const code = 'DIRECT_CONTINUATION_UNVERIFIED', runMode = 'pure-direct-run';
    const recovery = { version: 1, connected_version: 1, eligibility_version: 1, families: ['direct-run'],
      connected_run_modes: [runMode], operations: ['recovery.current', 'recovery.recover'] };
    return Promise.all([false, true].map(async restore => {
      const owner = new RunnerRecovery({ runMode, reference, state: 'eligible' }, restore, {
        completionMs: 1000, submit: async () => ({ state: 'submitted', generation: 1, id: 1 }),
      }, () => true);
      const result = { id: 1, feature: 'recovery', phase: 'completed', ...restore
        ? { operation: 'recovery.recover', state: 'rejected',
          reply: { reference, recovery_status: 'unverified', code, outcome_unknown: false,
            historical_replay: { disposition: 'unavailable', reason: 'no_committed_output' } } }
        : { operation: 'recovery.current', state: 'accepted',
          reply: { connected_version: 1, run_mode: runMode, reference_status: 'unverified', code } } };
      owner.observe({ generation: 1, recovery, results: [result] }, true, true);
      await new Promise(resolve => setTimeout(resolve, 0));
      if (owner.history) throw Error('A failed recovery cannot confirm history');
      return [owner.saved.state, owner.failure?.code ?? null, owner.saved.reference.source_exec_run_id];
    }));
  });
  expect(results).toEqual([['eligible', null, 'exec'], ['unverified', 'DIRECT_CONTINUATION_UNVERIFIED', 'exec']]);
});

test('retiring the historical target fences a late successful recovery receipt', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { RunnerStatusNotifications } = await import('/src/hub/RunnerStatusNotifications.ts');
    const reference = { version: 1, family: 'task-run', repository_namespace: 'project-fixture',
      task_number: '1', task_workload_id: 'retired-fixture' };
    const notices = new RunnerStatusNotifications();
    const snapshot = { generation: 7, recovery: { version: 1, operations: ['recovery.recover'],
      families: ['task-run'] }, results: [] };
    const requests = [];
    const recovery = new RunnerRecovery({ reference, runMode: 'task-run', state: 'unverified',
      code: 'RECOVERY_DISCOVERY_INCOMPLETE' }, true, {
      completionMs: 1000, submit: async request => {
        requests.push(request);
        return { state: 'submitted', generation: 7, id: 12 };
      },
    }, () => true);
    recovery.presentNotices(notices, true);
    notices.bindDismissal(incident => recovery.retire(incident, () => true));
    recovery.observe(snapshot, true, true);
    await Promise.resolve();
    const attempted = recovery.saved?.state;
    notices.dismiss(notices.entries[0].id);
    const results = [{ id: 12, feature: 'recovery', operation: 'recovery.recover',
      state: 'accepted', phase: 'completed', reply: { reference, recovery_status: 'recovered',
        outcome_unknown: false, run_mode: 'task-run' } }];
    recovery.observe({ ...snapshot, results }, true, true);
    await Promise.resolve();
    recovery.presentNotices(notices, true);
    return { attempted, requests, saved: recovery.saved, busy: recovery.busy, notices: notices.entries };
  });
  expect(result.attempted).toBe('attempting');
  expect(result.requests).toHaveLength(1);
  expect(result.busy).toBe(false);
  expect(result.saved).toBeUndefined();
  expect(result.notices).toEqual([]);
});

test('connected observations retain verified state through conflict, storage failure and stale completion', async ({ page }) => {
  await page.goto('/');
  const observed = await page.evaluate(async () => {
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { RunnerWorkspace, runnerWorkspaceKey } = await import('/src/hub/RunnerWorkspace.ts');
    const reference = { version: 1, family: 'task-run', repository_namespace: 'project-exact',
      task_number: '42', task_workload_id: 'exact' };
    const saved = { runMode: 'task-run', reference, state: 'eligible' };
    const workspace = new RunnerWorkspace();
    const tab = { id: '10000000-0000-4000-8000-000000000001', name: 'Exact', createdOrder: 1,
      installationRoot: '/fixture/install', launchOnOpen: true };
    workspace.save([{ ...tab, recovery: saved }]);
    const snapshot = { generation: 1, results: [], recovery: { version: 1, connected_version: 1,
      eligibility_version: 1, connected_run_modes: ['task-run'], operations: ['recovery.current'] } };
    let id = 0;
    const recovery = new RunnerRecovery(saved, false, { completionMs: 1000,
      submit: async () => ({ state: 'submitted', id: ++id, generation: snapshot.generation }),
    }, () => workspace.save([{ ...tab, recovery: recovery.saved }]));
    const start = () => {
      recovery.invalidate();
      recovery.observe(snapshot, true, true);
    };
    const reply = async (reference_status, reference = null) => {
      const lifecycle = reference && { reference, lifecycle_version: 1, run_mode: 'task-run',
        authoritative: true, eligibility: 'eligible', disposition: 'suspended', ownership: 'available', terminal: false };
      snapshot.results.push({ id, feature: 'recovery', operation: 'recovery.current', state: 'accepted',
        phase: 'completed', reply: { connected_version: 1, run_mode: 'task-run', reference_status, reference, lifecycle } });
      recovery.observe(snapshot, true, false);
      await new Promise(r => setTimeout(r, 0));
    };
    start();
    const nonblocking = !recovery.busy;
    await reply('identity_conflict');
    const conflict = recovery.saved;
    const warning = recovery.failure;
    start();
    await reply('identity_conflict');
    const repeated = recovery.failure;
    const replacement = { ...reference, task_workload_id: 'replacement' };
    start();
    await reply('present', replacement);
    const replaced = recovery.saved;
    const reconciled = recovery.contextReconciled;
    const projection = recovery.connectedLifecycle;
    start();
    const dirty = recovery.connectedLifecycle;
    recovery.receive({ connected_version: 1, run_mode: 'task-run', reference_status: 'unverified' });
    await reply('present', replacement);
    const invalidatedByEvent = recovery.connectedLifecycle;
    start();
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error('fixture quota'); };
    try { await reply('absent'); } finally { Storage.prototype.setItem = write; }
    const failed = { live: recovery.saved, stored: JSON.parse(localStorage.getItem(runnerWorkspaceKey)).tabs[0].recovery,
      code: recovery.code, reconciled: recovery.contextReconciled };
    start();
    recovery.restore(replaced, false);
    await reply('absent');
    const stale = recovery.saved;
    start();
    await reply('absent');
    const cleared = recovery.saved;
    const lifecycle = { lifecycle_version: 1, run_mode: 'task-run', reference, eligibility: 'eligible',
      disposition: 'suspended', terminal: false, ownership: 'available', authoritative: true };
    const publish = changes => {
      recovery.receive({ connected_version: 1, run_mode: 'task-run', reference_status: 'present',
        reference, lifecycle: { ...lifecycle, ...changes } });
      return recovery.connectedLifecycle;
    };
    const mismatched = publish({ reference: replacement });
    const unknown = publish({ eligibility: 'unknown' });
    const unverified = publish({ authoritative: false });
    const contradictory = publish({ terminal: true });
    const validEvent = publish({});
    recovery.observe({ ...snapshot, generation: 2 }, true, false);
    const wrongGeneration = recovery.connectedLifecycle;
    publish({});
    recovery.close();
    const closed = recovery.connectedLifecycle;
    return { saved, replacement, nonblocking, conflict, warning, repeated, replaced, reconciled,
      projection, dirty, invalidatedByEvent, failed, stale, cleared, wrongGeneration, closed,
      mismatched, unknown, unverified, contradictory, validEvent };
  });
  expect(observed.nonblocking).toBe(true);
  expect(observed.conflict).toEqual(observed.saved);
  expect(observed.warning).toEqual({ outcome: 'identity_conflict', code: 'RECOVERY_CURRENT_UNVERIFIED' });
  expect(observed.repeated).toEqual(observed.warning);
  expect(observed.replaced.reference).toEqual(observed.replacement);
  expect(observed.reconciled).toBe(true);
  expect(observed.projection).toEqual({ reference: observed.replacement, disposition: 'suspended',
    terminal: false, eligibility: 'eligible' });
  expect(observed.dirty).toBeUndefined();
  expect(observed.invalidatedByEvent).toBeUndefined();
  expect(observed).toMatchObject({ validEvent: { disposition: 'suspended' } });
  for (const field of ['wrongGeneration', 'closed', 'mismatched', 'unknown', 'unverified', 'contradictory'])
    expect(observed[field], field).toBeUndefined();
  expect(observed.failed).toEqual({ live: observed.replaced, stored: observed.replaced,
    code: 'RECOVERY_SAVE_FAILED', reconciled: false });
  expect(observed.stale).toEqual(observed.replaced);
  expect(observed.cleared).toEqual({ runMode: 'task-run', state: 'eligible' });
});
