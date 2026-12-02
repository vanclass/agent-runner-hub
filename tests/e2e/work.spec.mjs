import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('IssueRun admission rejection before the submission receipt leaves the lifecycle current', async ({ page }) => {
  await page.goto('/');
  const samples = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { terminalWork, WorkFixture } = await import('/tests/fixtures/work.ts');
    const fixture = new WorkFixture('issue'), identity = { session: 'issue', generation: 1 };
    fixture.holdSubmit = true; fixture.config.current.run_mode = 'issue-run';
    const work = new RunnerWork({ identity: () => identity, available: () => true,
      submit: (_, request) => fixture.submit(request) }, () => {});
    fixture.changed = () => work.observe('issue', 'ready', structuredClone(fixture.features), 'issue-run');
    fixture.changed();
    const parent = terminalWork(1, 4, { run_mode: 'issue-run', state: 'suspended', work_id: { kind: 'issue', id: 'ir-1' } });
    const sample = () => ({ current: work.current?.work, activity: work.activity, unread: work.unread,
      presented: work.presentedAttempts.map(attempt => attempt.observationId) });
    work.receive({ change: 'created', work: parent });
    fixture.observations.set(parent.observation_id, parent);
    const submission = work.submit('follow-up');
    await Promise.resolve();
    const queued = sample();
    Object.assign(fixture.work, { state: 'rejected', outcome: 'rejected', admission: 'rejected',
      terminal: true, owner: 'input_admission', code: 'RUNNER_NOT_IDLE' });
    work.receive({ change: 'created', work: fixture.work });
    const beforeReceipt = sample();
    fixture.releaseSubmit();
    const attempt = await submission;
    const settled = sample();
    const delivered = { ...fixture.work, observation_id: 'api:2', submission_request_id: 2, event_id: 2,
      work_id: { kind: 'issue_input', id: parent.work_id.id }, started_event_id: 0, owner_revision: 7,
      admission: 'admitted', state: 'delivered', outcome: 'succeeded' };
    fixture.observations.set(delivered.observation_id, delivered);
    const discovered = new RunnerWork({ identity: () => identity, available: () => true,
      submit: (_, request) => fixture.submit(request) }, () => {});
    fixture.changed = () => discovered.observe('issue', 'ready', structuredClone(fixture.features), 'issue-run');
    fixture.changed();
    await discovered.refreshInventory();
    return { parent, queued, beforeReceipt, settled, delivery: work.delivery(attempt),
      discovered: discovered.current?.work, discoveredUnread: discovered.unread,
      discoveredInput: discovered.attempts.find(entry => entry.observationId === 'api:2')?.work };
  });
  const parentState = { current: samples.parent, activity: 'attention', unread: false, presented: ['terminal:1'] };
  expect(samples.queued).toEqual(parentState);
  expect(samples.beforeReceipt).toEqual(parentState);
  expect(samples.settled).toEqual(parentState);
  expect(samples.delivery).toBe('rejected');
  expect(samples.discovered).toEqual(samples.parent);
  expect(samples.discoveredUnread).toBe(false);
  expect(samples.discoveredInput).toMatchObject({ state: 'delivered', owner_revision: 7, observation_id: 'api:2' });
});

test('work v1 binds only authenticated ready generations', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { WorkFixture } = await import('/tests/fixtures/work.ts');
    const fixture = new WorkFixture('ready', 9);
    const work = new RunnerWork({ identity: () => ({ session: 'ready', generation: 9 }), available: () => true,
      submit: (_, request) => fixture.submit(request) }, () => {});
    work.observe('ready', 'connecting', { generation: 0, results: [] });
    fixture.changed = () => work.observe('ready', 'ready', structuredClone(fixture.features));
    fixture.changed(); const attempt = await work.submit('once');
    await work.syncSubmission();
    return { identity: attempt.identity, started: attempt.work.started_event_id };
  });
  expect(result).toEqual({ identity: { session: 'ready', generation: 9 }, started: 3 });
});

test('work v1 keeps dispatch admission and canonical start distinct with original request correlation', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { WorkFixture } = await import('/tests/fixtures/work.ts');
    const fixture = new WorkFixture('owned', 7), identity = { session: 'owned', generation: 7 };
    fixture.holdSubmit = true;
    const work = new RunnerWork({ identity: () => identity, available: () => true,
      submit: (_, request) => fixture.submit(request) }, () => {});
    fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features));
    fixture.changed();
    const submission = work.submit('exact instruction\n안녕 🌍');
    await new Promise(r => setTimeout(r, 0));
    const queued = structuredClone(work.current);
    fixture.releaseSubmit();
    const attempt = await submission;
    const dispatched = structuredClone(attempt);
    await work.syncSubmission();
    return { queued, dispatched, final: attempt, requests: fixture.requests };
  });
  expect(result.queued.submissionId).toBe(1001);
  expect(result.queued.instruction).toBe('exact instruction\n안녕 🌍');
  expect(result.queued.work).toBeUndefined();
  expect(result.dispatched.work.started_event_id).toBe(0);
  expect(result.final.submission.reply.receipt).toBe('dispatch_received');
  expect(result.final.submission.reply.work.admission).toBe('pending');
  expect(result.final.submission.reply.work.started_event_id).toBe(0);
  expect(result.final.work.started_event_id).toBe(3);
  expect(result.final.work.terminal).toBe(false);
  expect(result.final.instruction).toBe(result.queued.instruction);
  expect(result.requests).toEqual([{ operation: 'work.submit', api_version: 1, instruction: 'exact instruction\n안녕 🌍' },
    { operation: 'work.observe', api_version: 1, observation_id: 'api:1001' }]);
});

for (const mode of ['rejected', 'suspended', 'incomplete', 'unknown', 'succeeded', 'failed', 'interrupted']) {
  test('work v1 preserves ' + mode + ' without inferring whole Task completion', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async mode => {
      const { RunnerWork } = await import('/src/hub/runnerWork.ts');
      const { WorkFixture } = await import('/tests/fixtures/work.ts');
      const fixture = new WorkFixture('owned'), identity = { session: 'owned', generation: 1 };
      fixture.mode = mode;
      const work = new RunnerWork({ identity: () => identity, available: () => true,
        submit: (_, request) => fixture.submit(request) }, () => {});
      fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features)); fixture.changed();
      const attempt = await work.submit('once');
      await work.syncSubmission();
      return { attempt, submissions: fixture.requests.filter(r => r.operation === 'work.submit').length };
    }, mode);
    expect(result.attempt.work.state).toBe(mode);
    expect(result.attempt.work.terminal).toBe(['rejected', 'succeeded', 'failed', 'interrupted'].includes(mode));
    expect(result.submissions).toBe(1);
  });
}
for (const fault of ['lost-admission', 'crossed', 'not-sent', 'missing-origin', 'missing-observation', 'missing-identity', 'conflicting-identity']) {
  test('work v1 handles ' + fault + ' without replaying uncertain submission', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async fault => {
      const { RunnerWork } = await import('/src/hub/runnerWork.ts');
      const { WorkFixture } = await import('/tests/fixtures/work.ts');
      const fixture = new WorkFixture('owned'), identity = { session: 'owned', generation: 1 };
      fixture.fault = fault;
      const work = new RunnerWork({ identity: () => identity, available: () => true,
        submit: (_, request) => fixture.submit(request) }, () => {});
      fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features)); fixture.changed();
      await work.submit('once');
      await work.syncSubmission();
      return { attempt: work.current, submissions: fixture.requests.filter(r => r.operation === 'work.submit').length };
    }, fault);
    expect(result.attempt.notSent).toBe(fault === 'not-sent');
    expect(result.attempt.uncertain).toBe(fault !== 'not-sent');
    expect(result.submissions).toBe(1);
  });
}
test('missing observation identity reconciles only through status of the original submission', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { WorkFixture } = await import('/tests/fixtures/work.ts');
    const fixture = new WorkFixture('owned'), identity = { session: 'owned', generation: 1 };
    const work = new RunnerWork({ identity: () => identity, available: () => true,
      submit: (_, request) => fixture.submit(request) }, () => {});
    fixture.fault = 'missing-origin';
    fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features)); fixture.changed();
    await work.submit('once');
    const before = { uncertain: work.current.uncertain, work: work.current.work, id: work.current.observationId };
    fixture.fault = ''; await work.refreshStatus();
    return { before, after: work.current.work.observation_id, uncertain: work.current.uncertain, requests: fixture.requests };
  });
  expect(result.before).toEqual({ uncertain: true, work: undefined, id: undefined });
  expect(result.after).toBe('api:1001'); expect(result.uncertain).toBe(false);
  expect(result.requests).toEqual([{ operation: 'work.submit', api_version: 1, instruction: 'once' },
    { operation: 'work.status', api_version: 1, submission_request_id: 1001 }]);
});

test('work v1 fences session generations EOF and regressing event evidence', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { WorkFixture } = await import('/tests/fixtures/work.ts');
    const fixture = new WorkFixture('owned'), identity = { session: 'owned', generation: 1 };
    const work = new RunnerWork({ identity: () => identity, available: () => true,
      submit: (_, request) => fixture.submit(request) }, () => {});
    fixture.changed = () => work.observe('owned', 'ready', structuredClone(fixture.features)); fixture.changed();
    await work.submit('once');
    await work.syncSubmission();
    fixture.work.event_id = 1; fixture.mode = 'dispatch';
    await work.refreshStatus();
    const regressed = work.current.uncertain;
    identity.generation = 2; fixture.features.generation = 2; fixture.changed();
    let refused = false; try { await work.submit('once'); } catch { refused = true; }
    return { regressed, refused, supported: work.supported, count: fixture.requests.filter(r => r.operation === 'work.submit').length };
  });
  expect(result).toEqual({ regressed: true, refused: true, supported: false, count: 1 });
});
