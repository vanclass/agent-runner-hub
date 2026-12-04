import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

test('recent export memory follows confirmed starts, exact identities and stable tab lifetime', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const owner = new RecentRunnerWork();
    let tab = 'first';
    const control = {
      sessionId: 'one', observationFresh: true, recovery: {},
      snapshot: { state: 'ready', features: { generation: 1, results: [] },
        observation: { run_mode: 'task-run', target: { binding_state: 'bound', owner: 'Project', project: 'Original' } } },
    };
    const update = (value, reference) => {
      const identity = { session: value, generation: 1 };
      control.sessionId = value;
      control.recovery.connectedReference = reference;
      control.work = new RunnerWork({ identity: () => identity }, () => owner.reconcile(tab, control),
        attempt => owner.observe(tab, attempt, control));
      control.work.observe(value, 'ready', control.snapshot.features, control.snapshot.observation.run_mode);
    };
    const selector = id => owner.eligible(id)?.selection ?? null;
    const send = (id, event, changes) => control.work.receive({ change: 'updated', work: terminalWork(id, event, changes) });
    const done = { state: 'succeeded', outcome: 'succeeded', terminal: true };
    const task = { run_mode: 'task-run', work_id: { kind: 'task', id: 'exact-task' } };
    update('one');
    send(1, 1, task);
    const active = selector(tab);
    control.snapshot.observation.target.project = 'Changed';
    control.recovery.connectedReference = { family: 'task-run', task_workload_id: 'wrong-task', task_number: '31' };
    const suspended = { state: 'suspended', outcome: 'interrupted' };
    send(1, 2, { ...task, ...suspended, started_event_id: 1 });
    const mismatch = selector(tab);
    control.recovery.connectedReference = { family: 'task-run', task_workload_id: 'exact-task', task_number: '17' };
    owner.reconcile(tab, control);
    const frozen = selector(tab);
    send(2, 3, { started_event_id: 0, state: 'instruction_admitted' });
    send(3, 4, { started_event_id: 0, state: 'delivered', terminal: true, outcome: 'succeeded',
      work_id: { kind: 'direct_input', id: 'input' } });
    const ignored = selector(tab);
    send(4, 6, {});
    send(5, 7, { ...done, started_event_id: 5, work_id: { kind: 'direct_turn', id: 'stale', original_session_id: 'stale' } });
    send(1, 8, { ...task, ...done, started_event_id: 1 });
    const unresolvedLatest = selector(tab);
    control.recovery.connectedReference = { family: 'direct-run', session_id: 'verified', source_exec_run_id: 'exec-4' };
    send(4, 9, { ...done, started_event_id: 6 });
    const direct = selector(tab);
    update('replacement');
    const retained = selector(tab);
    send(1, 1, { ...done, run_mode: 'pure-direct-run', work_id: { kind: 'direct_turn', id: 'pure', original_session_id: 'pure-source' } });
    const pure = selector(tab);
    tab = 'second';
    send(2, 2, { ...done, run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-49' } });
    const isolated = [selector('first'), selector('second')];
    send(3, 3, { ...done, run_mode: 'subagent-run', work_id: { kind: 'subagent_turn', id: 'run-id',
      role_id: 'reviewer', workload_name: 'Reviewer_2' } });
    const subagent = selector(tab);
    control.recovery.connectedReference = { family: 'direct-run', session_id: 'conflict', source_exec_run_id: 'exec-4' };
    send(4, 4, { ...done, work_id: { kind: 'direct_turn', id: 'other', original_session_id: 'original' } });
    const conflict = selector(tab);
    tab = 'issue';
    update('independent-issue');
    const issue = { origin: 'api', submission_request_id: 5, observation_id: 'api:5', run_mode: 'issue-run',
      work_id: { kind: 'issue', id: 'ir-8' }, started_event_id: 0, owner_revision: 1 };
    send(1, 1, { ...done, work_id: { kind: 'direct_turn', id: 'before', original_session_id: 'before-issue' } });
    send(2, 5, { ...issue, state: 'instruction_admitted' });
    const beforeIssueStart = selector(tab);
    control.snapshot.observation = { ...control.snapshot.observation, run_mode: 'issue-run', issue_run_execution: {
      schema_version: 'issue-run-execution-v1', status: 'running', issue_run_id: 'ir-8', state_revision: 1,
      interpreter: { invocation_id: 'invocation', launch_generation: 1, thread_id: 'thread', turn_id: 'turn', instance_id: 'instance' },
    } };
    owner.reconcile(tab, control);
    const liveIssue = selector(tab);
    send(2, 6, { ...issue, ...done });
    const finishedIssue = selector(tab);
    send(3, 7, { ...issue, origin: 'terminal', submission_request_id: null, observation_id: 'terminal:3',
      state: 'delivered', terminal: true, outcome: 'succeeded', work_id: { kind: 'issue_input', id: 'followup' } });
    const ignoredFollowup = selector(tab);
    tab = 'authenticated-direct';
    control.snapshot.runnerSessionId = 'verified-runner-session';
    send(6, 8, { ...done, state: 'interrupted', outcome: 'interrupted' });
    const authenticatedDirect = selector(tab);
    send(7, 9, { work_id: null });
    const startedWithoutId = selector(tab);
    send(7, 10, { ...done, started_event_id: 9, work_id: { kind: 'direct_turn', id: 'late-identity' } });
    const completedWithId = selector(tab);
    owner.forget('first');
    return { active, mismatch, frozen, ignored, unresolvedLatest, direct, retained, pure, isolated, subagent, conflict,
      beforeIssueStart, liveIssue, finishedIssue, ignoredFollowup, authenticatedDirect, startedWithoutId, completedWithId,
      removed: selector('first'), freshHub: new RecentRunnerWork().eligible('second') ?? null };
  });
  expect(result).toMatchObject({
    active: null, mismatch: null, unresolvedLatest: null, conflict: null, removed: null, freshHub: null, liveIssue: null,
    frozen: { scope: { kind: 'task-run', project: { owner: 'Project', project: 'Original' } }, taskNumber: '17' },
    direct: { selector: { workload: { kind: 'direct-run', identity: 'verified' } } },
    pure: { selector: { workload: { kind: 'direct-run', identity: 'pure-source' } } },
    isolated: [{ selector: { workload: { identity: 'pure-source' } } }, { selector: { workload: { kind: 'issue_runs', identity: 'ir-49' } } }],
    subagent: { selector: { scope: { kind: 'subagent-run', role_id: 'reviewer' },
      workload: { identity: 'Reviewer_2', run_id: 'run-id', role_id: 'reviewer' } } },
    beforeIssueStart: { selector: { workload: { identity: 'before-issue' } } },
    finishedIssue: { selector: { workload: { kind: 'issue_runs', identity: 'ir-8' } } },
    authenticatedDirect: { selector: { workload: { identity: 'verified-runner-session' } } },
  });
  expect(result.ignored).toEqual(result.frozen);
  expect(result.retained).toEqual(result.direct);
  expect(result.ignoredFollowup).toEqual(result.finishedIssue);
  expect(result.startedWithoutId).toBeNull();
  expect(result.completedWithId).toEqual(result.authenticatedDirect);
});
