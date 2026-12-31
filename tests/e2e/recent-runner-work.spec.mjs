import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

for (const mode of ['task-run', 'issue-run', 'direct-run', 'pure-direct-run']) {
  test(`ordinary ${mode} recovery replaces detached nonterminal Work without a receipt`, async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async mode => {
      const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
      const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
      const { RunnerWork } = await import('/src/hub/runnerWork.ts');
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const recent = new RecentRunnerWork(), identity = { session: 'runner', generation: 1 };
      const task = mode === 'task-run', issue = mode === 'issue-run';
      const snapshot = { features: { generation: 1, results: [] }, runnerSessionId: 'original-1',
        observation: { run_mode: mode, target: { binding_state: 'bound', owner: 'Project', project: 'First' } } };
      const reconcile = () => recent.reconcile('tab', control, 'root');
      const work = new RunnerWork({ identity: () => identity }, reconcile);
      const recovery = new RunnerRecovery(undefined, false, {}, reconcile);
      const control = { sessionId: identity.session, observationFresh: true, snapshot, work, recovery };
      work.observe(identity.session, 'ready', snapshot.features, mode);
      const ref = n => ({ version: 1, family: task || issue ? mode : 'direct-run',
        ...(task ? { repository_namespace: 'project-historical', task_workload_id: 'task-' + n, task_number: String(n) }
          : issue ? { issue_run_id: 'ir-' + n, created_by_runner_session_id: 'creator', creation_provenance_digest: 'digest' }
            : { session_id: 'original-' + n, source_exec_run_id: 'exec-' + n,
              generation_id: 'generation-' + n, thread_id: 'thread-' + n, resume_id: '' }) });
      const send = event => work.receive({ change: 'updated', work: terminalWork(1, event, {
        run_mode: mode, started_event_id: 1, terminal: false, state: 'suspended', outcome: 'interrupted',
        work_id: task ? { kind: 'task', id: 'task-1' } : issue ? { kind: 'issue', id: 'ir-1' }
          : { kind: 'direct_turn', id: 'exec-1', original_session_id: 'original-1' },
      }) });
      const receive = reference => recovery.receive({ connected_version: 1, run_mode: mode,
        reference_status: reference ? 'present' : 'absent', reference,
        lifecycle: reference ? { lifecycle_version: 1, run_mode: mode, reference, authoritative: true,
          disposition: 'in_use', terminal: false, eligibility: 'eligible', ownership: 'in_use' } : null });
      const read = () => {
        reconcile();
        const selection = recent.eligible('tab')?.selection;
        return selection?.taskNumber ?? selection?.selector?.workload.identity.split('-').at(-1) ?? null;
      };
      send(1);
      receive(ref(1));
      const suspended = read();
      receive(null);
      const detached = read();
      if (task) snapshot.observation.target.project = 'Second';
      receive(ref(2));
      const recovered = read();
      send(9);
      const delayed = read();
      // Submission can start with a follow-up hint from retained Work before Runner allocates a new Issue.
      if (issue) {
        const allocated = terminalWork(2, 10, { run_mode: mode, started_event_id: 0, terminal: false,
          state: 'instruction_admitted', outcome: 'pending', work_id: { kind: 'issue', id: 'ir-3' } });
        recent.observe('tab', { identity, issueFollowup: true, work: allocated }, control, 'root');
      }
      return { suspended, detached, recovered, delayed, newer: read(), outcome: recovery.outcome };
    }, mode);
    expect(result).toEqual({ suspended: '1', detached: '1', recovered: '2', delayed: '2',
      newer: mode === 'issue-run' ? '3' : '2', outcome: undefined });
  });
}

test('a late update from older Work cannot withhold the new running Task recovery reference', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const recent = new RecentRunnerWork(), identity = { session: 'runner', generation: 1 };
    const snapshot = { features: { generation: 1, results: [] },
      observation: { run_mode: 'task-run', target: { binding_state: 'bound', owner: 'Project', project: 'Exact' } } };
    const read = () => recent.eligible('tab')?.selection?.taskNumber ?? null;
    const reconcile = () => recent.reconcile('tab', control, 'root');
    const work = new RunnerWork({ identity: () => identity }, reconcile);
    const recovery = new RunnerRecovery(undefined, false, {
      matchesAdmittedWork: (mode, reference) => work.matchesAdmittedWork(mode, reference),
    }, reconcile);
    const control = { sessionId: identity.session, observationFresh: true, snapshot, work, recovery };
    work.observe(identity.session, 'ready', snapshot.features, 'task-run');
    const ref = number => ({ version: 1, family: 'task-run', repository_namespace: 'project-exact',
      task_workload_id: 'task-' + number, task_number: number });
    const receive = (reference, disposition) => recovery.receive({ connected_version: 1, run_mode: 'task-run',
      reference_status: 'present', reference, lifecycle: { lifecycle_version: 1, run_mode: 'task-run',
        reference, disposition, terminal: disposition === 'completed', authoritative: true,
        eligibility: disposition === 'completed' ? 'ineligible' : 'eligible',
        ownership: disposition === 'in_use' ? 'in_use' : 'available' } });
    const send = (id, event, started_event_id, fields) => work.receive({ change: 'updated',
      work: terminalWork(id, event, { run_mode: 'task-run', started_event_id, ...fields }) });
    const task = id => ({ work_id: { kind: 'task', id: 'task-' + id } });
    const done = { state: 'succeeded', outcome: 'succeeded', terminal: true };
    send(1, 1, 1, { ...task('16'), state: 'active' });
    receive(ref('16'), 'in_use');
    const resolvedA = read();
    recovery.restore({ reference: ref('16'), state: 'partial' }, false);
    send(2, 2, 0, { work_id: null, state: 'instruction_admitted' });
    const beforeAllocation = read();
    send(2, 3, 0, { ...task('17'), state: 'instruction_admitted' });
    const beforeNumber = read();
    send(1, 4, 1, { ...task('16'), ...done });
    send(2, 5, 0, { ...task('17'), state: 'suspended', outcome: 'interrupted' });
    receive(ref('17'), 'in_use');
    const suspendedB = read();
    send(2, 6, 6, { ...task('17'), state: 'active' });
    const runningB = read();
    send(2, 7, 6, { ...task('17'), ...done });
    const completedB = read();
    send(1, 8, 1, { ...task('16'), ...done });
    return { resolvedA, beforeAllocation, beforeNumber, suspendedB, runningB, completedB, afterOlderUpdate: read() };
  });
  expect(result).toEqual({ resolvedA: '16', beforeAllocation: '16', beforeNumber: null, suspendedB: '17',
    runningB: '17', completedB: '17', afterOlderUpdate: '17' });
});

test('Task namespace resolution wakes only the tabs waiting for the shared digest', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('Shared'));
    const hash = Array.from(new Uint8Array(bytes, 0, 12), byte => byte.toString(16).padStart(2, '0')).join('');
    const controls = new Map();
    const owner = new RecentRunnerWork(tabs => {
      for (const id of tabs) owner.reconcile(id, controls.get(id), '/runner');
      resolved([...tabs]);
    });
    let resolved;
    const pending = new Promise(resolve => { resolved = resolve; });
    for (const [id, target, namespace] of [
      ['first', { owner: 'Project', project: 'Shared' }, 'project-' + hash],
      ['second', { owner: 'Project', project: 'Shared' }, 'project-' + hash],
      ['other', { owner: 'Workspace', project: 'agent-workspace' }, 'workspace-agent-workspace'],
    ]) {
      const control = { sessionId: id, observationFresh: true, work: { presentedAttempts: [] },
        snapshot: { features: { generation: 1 }, observation: { run_mode: 'task-run', target: { ...target, binding_state: 'bound' } } },
        recovery: { connectedRunMode: 'task-run', connectedLifecycle: { terminal: false },
          connectedReference: { family: 'task-run', repository_namespace: namespace, task_number: '17', task_workload_id: id } } };
      controls.set(id, control);
      owner.reconcile(id, control, '/runner');
    }
    const selected = () => [...controls.keys()].map(id => owner.eligible(id)?.selection.workloadId ?? null);
    return { before: selected(), notified: await pending, after: selected() };
  });
  expect(result).toEqual({ before: [null, null, 'other'], notified: ['first', 'second'], after: ['first', 'second', 'other'] });
});

test('replacement lifecycle reconciles the exact Task and its frozen Target', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const owner = new RecentRunnerWork();
    const reference = { version: 1, family: 'task-run', repository_namespace: 'project-original',
      task_workload_id: 'workload', task_number: '17' };
    const control = { sessionId: 'runner', observationFresh: true,
      snapshot: { state: 'ready', features: { generation: 1 },
        observation: { run_mode: 'task-run', target: { binding_state: 'bound', owner: 'Project', project: 'Original' },
          execution: { lifecycle_state: 'TASK_SUSPENDED', owned_execution_alive: false } } },
      work: { attempts: [], presentedAttempts: [], hasConfirmedStart: () => true },
      recovery: new RunnerRecovery(undefined, false, {}, () => {}) };
    const eligible = () => {
      owner.reconcile('tab', control, 'runner-root');
      return owner.eligible('tab')?.selection ?? null;
    };
    const receive = (disposition, exact = reference) => {
      control.recovery.receive({ connected_version: 1, run_mode: 'task-run',
        reference_status: disposition ? 'present' : 'absent', reference: disposition ? exact : null,
        lifecycle: disposition ? { lifecycle_version: 1, run_mode: 'task-run', reference: exact,
          disposition, terminal: disposition === 'completed', authoritative: true,
          eligibility: disposition === 'completed' ? 'ineligible' : 'eligible',
          ownership: disposition === 'in_use' ? 'in_use' : 'available' } : null });
      return eligible();
    };
    const suspended = { run_mode: 'task-run', state: 'suspended', outcome: 'interrupted',
      work_id: { kind: 'task', id: reference.task_workload_id } };
    const send = (id, event, work, generation = control.snapshot.features.generation) =>
      owner.observe('tab', { identity: { session: control.sessionId, generation }, work: terminalWork(id, event, work) }, control, 'runner-root');
    const withoutWork = receive('suspended');
    send(1, 1, suspended);
    const original = eligible();
    control.snapshot.features.generation++;
    control.recovery.restore(undefined, false);
    const pending = eligible();
    const incomplete = receive('incomplete');
    const availableSuspension = receive('suspended');
    const restored = receive('in_use');
    const execution = control.snapshot.observation.execution;
    execution.lifecycle_state = 'TASK_RUNNING';
    execution.owned_execution_alive = true;
    const resumed = eligible();
    const conflictingDisposition = receive('suspended');
    receive('in_use');
    execution.lifecycle_state = 'TASK_SUSPENDED';
    const conflictingExecution = eligible();
    execution.owned_execution_alive = false;
    const suspendedAgain = eligible();
    control.observationFresh = false;
    const stale = eligible();
    control.observationFresh = true;
    delete control.snapshot.observation.execution;
    const unresolved = eligible();
    control.snapshot.observation.execution = execution;
    const wrongNamespace = receive('in_use', { ...reference, repository_namespace: 'project-other' });
    const wrongNumber = receive('in_use', { ...reference, task_number: '18' });
    const wrongWorkload = receive('in_use', { ...reference, task_workload_id: 'other' });
    control.snapshot.observation.target.project = 'Other';
    const wrongTarget = receive('in_use');
    control.snapshot.observation.target.project = 'Original';
    const terminal = receive('completed');
    const absent = receive(null);
    control.recovery.invalidate();
    const dirty = eligible();
    send(2, 5, { ...suspended, state: 'active', work_id: { kind: 'task', id: 'new-work' } });
    receive('suspended');
    send(1, 6, { ...suspended, started_event_id: 3 });
    send(1, 7, suspended, 1);
    return { withoutWork, original, pending, resumed, incomplete, availableSuspension, restored, conflictingDisposition,
      conflictingExecution, suspendedAgain, stale, unresolved, absent, wrongNamespace, wrongNumber,
      wrongWorkload, wrongTarget, terminal, dirty, newWork: eligible() };
  });
  const selector = { taskNumber: '17', workloadId: 'workload', repositoryNamespace: 'project-original',
    scope: { kind: 'task-run', project: { owner: 'Project', project: 'Original' } } };
  const { newWork, ...retained } = result;
  for (const selection of Object.values(retained)) expect(selection).toEqual(selector);
  expect(newWork).toBeNull();
});

for (const mode of ['design-run', 'art-run']) {
  test(mode + ' resolves only the Product execution and its matching Advisor page', async ({ page }) => {
    await page.goto('/');
    const id = 'a'.repeat(32);
    const evidence = await page.evaluate(async ({ id, mode }) => {
      const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
      const { latestPageAttempt } = await import('/src/hub/runnerPageHistory.ts');
      const { agentDisplayName } = await import('/src/hub/runnerConfigContract.ts');
      const work_id = { kind: 'subagent_turn', id: 'sub', role_id: 'design_advisor',
        workload_name: 'consultation', original_session_id: 'owner' };
      const page = { ...work_id, subagent_run_id: 'sub', invocation_id: 'turn',
        run_mode: mode === 'art-run' ? mode : 'subagent-run' };
      const work = { work_id, execution_id: 'turn', admission: 'admitted', run_mode: mode };
      const owner = new RecentRunnerWork();
      const control = { sessionId: 'runner', observationFresh: true, recovery: {}, work: { presentedAttempts: [] },
        snapshot: { features: { generation: 1 }, observation: { run_mode: mode } },
        typedRun: { designRun: { invocation_request_id: 9, initiation_status: 'started',
          repository_execution: { requested: true, execution_id: id },
          ...(mode === 'art-run' ? { art: { workload_id: id } } : { design: {} }) } } };
      owner.reconcile('tab', control, 'root');
      return [owner.eligible('tab')?.selection, !!latestPageAttempt(page, [{ work }]),
        !!latestPageAttempt({ ...page, invocation_id: 'another' }, [{ work }]), agentDisplayName('art_surveyor', '번역')];
    }, { id, mode });
    expect(evidence).toEqual([{ scope: { kind: mode }, executionId: id }, true, false, 'Art Surveyor']);
  });
}

test('a typed Issue Run initiation retains its exact workload ahead of older Work', async ({ page }) => {
  await page.goto('/');
  const selections = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { RunnerTypedRun } = await import('/src/hub/RunnerTypedRun.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const work = { attempts: [], presentedAttempts: [], hasConfirmedStart: () => true };
    const typedRun = new RunnerTypedRun();
    const control = { work, typedRun, sessionId: 'runner', observationFresh: true, recovery: {},
      snapshot: { features: { generation: 1 }, observation: { run_mode: 'issue-run', issue_run_execution: {
        schema_version: 'issue-run-execution-v1', status: 'idle', issue_run_id: 'ir-73', state_revision: 8,
      } } } };
    const owner = new RecentRunnerWork();
    const identity = { session: control.sessionId, generation: 1 };
    const send = (id, event, fields) => owner.observe('tab', { identity, work: terminalWork(id, event, fields) }, control, 'root');
    const read = () => {
      owner.reconcile('tab', control, 'root');
      return owner.eligible('tab')?.selection?.selector.workload.identity ?? null;
    };
    const direct = { work_id: { kind: 'direct_turn', id: 'old', original_session_id: 'old-session' } };
    send(1, 3, direct);
    const beforeRun = read();
    typedRun.receive({ revision: 1, invocation_request_id: 5, request_status: 'accepted', initiation_status: 'started',
      dispatch_status: 'dispatching', issue_run_id: 'ir-73', authority_digest: 'a'.repeat(64), state_revision: 7,
      lifecycle_status: 'active', lifecycle_terminal: false, terminal_reason: '', outcome: '', owner_status: '', outcome_unknown: false });
    const afterRun = read();
    send(1, 4, { ...direct, started_event_id: 3 });
    const afterOlderWork = read();
    send(2, 5, { work_id: null });
    const unresolved = read();
    send(2, 6, { started_event_id: 5, work_id: { kind: 'direct_turn', id: 'new', original_session_id: 'new-session' } });
    return [beforeRun, afterRun, afterOlderWork, unresolved, read()];
  });
  expect(selections).toEqual(['old-session', 'ir-73', 'ir-73', null, 'new-session']);
});

test('a recovered Subagent workload supplies its exact selector without a Work event', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const owner = new RecentRunnerWork();
    const observation = { run_mode: 'subagent-run' };
    const snapshot = { features: { generation: 1 }, runnerSessionId: 'successor', observation };
    const control = { sessionId: 'connection', observationFresh: true, snapshot,
      work: { presentedAttempts: [] }, recovery: {} };
    const read = () => {
      owner.reconcile('tab', control, 'root');
      return owner.eligible('tab')?.selection ?? null;
    };
    const live = { session_state: 'interrupted_ready', subagent_run_id: 'run', invocation_id: 'turn',
      role_id: 'reviewer', workload_name: 'Reviewer_3', runner_session_id: 'successor' };
    observation.subagent_run = { ...live, workload_name: '' };
    const draft = read();
    observation.subagent_run = { ...live, runner_session_id: 'retired' };
    const retired = read();
    observation.subagent_run = { ...live, subagent_run_id: 'previous', workload_name: 'Reviewer_2' };
    owner.observe('tab', { identity: { session: control.sessionId, generation: 1 },
      work: terminalWork(1, 1, { run_mode: 'subagent-run', state: 'suspended', outcome: 'interrupted',
        execution_id: live.invocation_id, work_id: { kind: 'subagent_turn', id: 'previous',
          role_id: 'reviewer', workload_name: 'Reviewer_2' } }) }, control, 'root');
    const previous = read();
    delete observation.subagent_run;
    const idle = read();
    observation.subagent_run = live;
    const recovered = read();
    delete observation.subagent_run;
    return { draft, retired, previous, idle, recovered, detached: read() };
  });
  expect(result.draft).toBeNull();
  expect(result.retired).toBeNull();
  expect(result.previous).toMatchObject({ selector: { workload: { identity: 'Reviewer_2', run_id: 'previous' } } });
  expect(result.idle).toEqual(result.previous);
  expect(result.recovered).toMatchObject({ selector: { scope: { role_id: 'reviewer' },
    workload: { identity: 'Reviewer_3', run_id: 'run' } } });
  expect(result.detached).toEqual(result.recovered);
});

test('recent export memory follows allocations, exact identities and stable tab lifetime', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { terminalWork, WorkFixture } = await import('/tests/fixtures/work.ts');
    const owner = new RecentRunnerWork();
    let tab = 'first';
    const control = {
      sessionId: 'one', observationFresh: true, recovery: {},
      snapshot: { state: 'ready', features: { generation: 1, results: [] },
        observation: { run_mode: 'task-run', target: { binding_state: 'bound', owner: 'Project', project: 'Original' } } },
    };
    const update = (value, reference, fixture) => {
      const identity = { session: value, generation: 1 };
      control.sessionId = value;
      control.recovery.connectedReference = reference;
      control.work = new RunnerWork({ identity: () => identity,
        ...(fixture && { available: () => true, submit: (_session, request) => fixture.submit(request) }) },
        () => owner.reconcile(tab, control, 'runner-root'),
        attempt => owner.observe(tab, attempt, control, 'runner-root'));
      const sync = () => {
        if (fixture) control.snapshot.features = structuredClone(fixture.features);
        control.work.observe(value, 'ready', control.snapshot.features, control.snapshot.observation.run_mode);
      };
      if (fixture) fixture.changed = sync;
      sync();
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
    control.recovery.connectedReference = { family: 'task-run', task_workload_id: 'exact-task', task_number: '17',
      repository_namespace: 'project-original' };
    owner.reconcile(tab, control, 'runner-root');
    const frozen = selector(tab);
    send(2, 3, { started_event_id: 0, state: 'instruction_admitted', work_id: null });
    send(3, 4, { started_event_id: 0, state: 'delivered', terminal: true, outcome: 'succeeded',
      work_id: { kind: 'direct_input', id: 'input' } });
    const ignored = selector(tab);
    send(4, 6, { started_event_id: 0, state: 'instruction_admitted' });
    send(5, 7, { ...done, started_event_id: 5, work_id: { kind: 'direct_turn', id: 'stale', original_session_id: 'stale' } });
    send(1, 8, { ...task, ...done, started_event_id: 1 });
    const unresolvedLatest = selector(tab);
    control.recovery.connectedReference = { family: 'direct-run', session_id: 'verified', source_exec_run_id: 'exec-4' };
    owner.reconcile(tab, control, 'runner-root');
    const allocatedDirect = selector(tab);
    send(4, 9, { ...done, started_event_id: 6 });
    const direct = selector(tab);
    update('replacement');
    const retained = selector(tab);
    send(1, 1, { started_event_id: 0, state: 'instruction_admitted', run_mode: 'pure-direct-run',
      work_id: { kind: 'direct_turn', id: 'pure', original_session_id: 'pure-source' } });
    const pure = selector(tab);
    tab = 'second';
    send(2, 2, { ...done, run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-49' } });
    const isolated = [selector('first'), selector('second')];
    send(3, 3, { started_event_id: 0, state: 'instruction_admitted', run_mode: 'subagent-run',
      work_id: { kind: 'subagent_turn', id: 'run-id',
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
    owner.reconcile(tab, control, 'runner-root');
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
    tab = 'direct-continuation';
    update('direct-original');
    control.snapshot.runnerSessionId = 'original-runner-session';
    const directWait = { state: 'suspended', outcome: 'incomplete', owner: 'direct_settlement' };
    const continuation = { execution_id: 'exec-8',
      work_id: { kind: 'direct_turn', id: 'continued-turn', original_session_id: 'original-runner-session' } };
    send(8, 1, continuation);
    send(8, 2, { ...directWait, ...continuation, started_event_id: 1 });
    const waitingDirect = selector(tab);
    send(8, 3, { ...continuation, started_event_id: 1 });
    const activeDirect = selector(tab);
    send(8, 4, { ...directWait, ...continuation, started_event_id: 1 });
    const suspendedAgain = selector(tab);
    const replacement = new WorkFixture('continued-runner');
    update('continued-runner', undefined, replacement);
    control.snapshot.runnerSessionId = 'replacement-runner-session';
    owner.reconcile(tab, control, 'runner-root');
    const beforeReplacementEvidence = selector(tab);
    send(9, 1, { ...continuation, started_event_id: 0, state: 'instruction_admitted' });
    const beforeReplacementStart = selector(tab);
    replacement.observations.set('terminal:9', terminalWork(9, 2, continuation));
    await control.work.refreshInventory();
    const activeOnReplacement = selector(tab);
    send(9, 3, { ...continuation, state: 'incomplete', outcome: 'incomplete', started_event_id: 2 });
    const incompleteDirect = selector(tab);
    send(9, 4, { ...continuation, ...done, started_event_id: 2 });
    const completedOnReplacement = selector(tab);
    tab = 'subagent-continuation';
    update('subagent-original');
    const subagentWork = { run_mode: 'subagent-run', execution_id: 'subagent-exec', ...suspended,
      work_id: { kind: 'subagent_turn', id: 'subagent-run', role_id: 'reviewer', workload_name: 'Reviewer_3' } };
    send(10, 1, subagentWork);
    const suspendedSubagent = selector(tab);
    update('subagent-replacement');
    owner.reconcile(tab, control, 'runner-root');
    const unresolvedSubagent = selector(tab);
    send(10, 1, subagentWork);
    const continuedSubagent = selector(tab);
    owner.forget('first');
    return { active, mismatch, frozen, ignored, unresolvedLatest, allocatedDirect, direct, retained, pure, isolated, subagent, conflict,
      beforeIssueStart, liveIssue, finishedIssue, ignoredFollowup, authenticatedDirect, startedWithoutId, completedWithId,
      waitingDirect, activeDirect, suspendedAgain, beforeReplacementEvidence, beforeReplacementStart,
      activeOnReplacement, incompleteDirect, completedOnReplacement, suspendedSubagent, unresolvedSubagent,
      continuedSubagent,
      removed: selector('first'), freshHub: new RecentRunnerWork().eligible('second') ?? null };
  });
  expect(result).toMatchObject({
    active: null, mismatch: null, unresolvedLatest: null, conflict: null, removed: null, freshHub: null,
    frozen: { scope: { kind: 'task-run', project: { owner: 'Project', project: 'Original' } }, taskNumber: '17' },
    direct: { selector: { workload: { kind: 'direct-run', identity: 'verified' } } },
    pure: { selector: { workload: { kind: 'direct-run', identity: 'pure-source' } } },
    isolated: [{ selector: { workload: { identity: 'pure-source' } } }, { selector: { workload: { kind: 'issue_runs', identity: 'ir-49' } } }],
    subagent: { selector: { scope: { kind: 'subagent-run', role_id: 'reviewer' },
      workload: { identity: 'Reviewer_2', run_id: 'run-id', role_id: 'reviewer' } } },
    beforeIssueStart: { selector: { workload: { identity: 'ir-8' } } },
    finishedIssue: { selector: { workload: { kind: 'issue_runs', identity: 'ir-8' } } },
    authenticatedDirect: { selector: { workload: { identity: 'verified-runner-session' } } },
  });
  expect(result.ignored).toEqual(result.frozen);
  expect(result.allocatedDirect).toEqual(result.direct);
  expect(result.retained).toEqual(result.direct);
  expect(result.ignoredFollowup).toEqual(result.finishedIssue);
  expect(result.startedWithoutId).toBeNull();
  expect(result.completedWithId).toEqual(result.authenticatedDirect);
  expect(result.waitingDirect).toMatchObject({ selector: { workload: { identity: 'original-runner-session' } } });
  expect(result.activeDirect).toEqual(result.waitingDirect);
  expect(result.suspendedAgain).toEqual(result.waitingDirect);
  expect(result.beforeReplacementEvidence).toEqual(result.waitingDirect);
  expect(result.beforeReplacementStart).toEqual(result.waitingDirect);
  expect(result.activeOnReplacement).toEqual(result.waitingDirect);
  expect(result.incompleteDirect).toEqual(result.waitingDirect);
  expect(result.liveIssue).toEqual(result.finishedIssue);
  expect(result.completedOnReplacement).toEqual(result.waitingDirect);
  expect(result.suspendedSubagent).toMatchObject({ selector: { workload: { identity: 'Reviewer_3' } } });
  expect(result.unresolvedSubagent).toEqual(result.suspendedSubagent);
  expect(result.continuedSubagent).toEqual(result.suspendedSubagent);
});

for (const mode of ['design-run', 'art-run']) test(mode + ' keeps its confirmed Product workload until a newer one is confirmed', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async mode => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const id = letter => letter.repeat(32), key = mode.replace('-', '_'), art = mode === 'art-run';
    const recent = new RecentRunnerWork();
    const target = { project: 'P', generation: 'g', product: 'A', product_id: 'a' };
    const connect = session => {
      const subject = { target, domain: 'shop', operation: art ? 'inspect' : 'new', discussion_run_id: null,
        ...(art ? { concepts: ['main'] } : { concept_id: 'main' }) };
      const snapshot = { activity: 'idle', runnerSessionId: session, presentationGeneration: 1,
        observation: { run_mode: mode, [key]: subject, target: { owner: 'Project', binding_state: 'bound', project: 'P' } },
        features: { generation: 1, results: [], work: { discussion_run_id: true } } };
      const attempts = [];
      return { subject, snapshot, attempts, control: { sessionId: session, observationFresh: true, snapshot, recovery: {},
        work: { presentedAttempts: attempts, hasConfirmedStart: () => true } } };
    };
    const read = ({ control }) => {
      recent.reconcile('tab', control, 'root');
      const selection = recent.eligible('tab')?.selection;
      return (selection?.discussionId ?? selection?.executionId)?.[0] ?? null;
    };
    const turn = (side, number) => side.attempts.push({ identity: { session: side.control.sessionId, generation: 1 },
      work: terminalWork(number, number, { run_mode: mode, origin: 'api', observation_id: 'api:' + number,
        discussion: { state: 'pending' }, work_id: { kind: 'subagent_turn', id: 'advisor-' + number,
          role_id: 'design_advisor', workload_name: 'design_advisor_1' } }) });
    const seen = {};
    let side = connect('one');
    side.subject.discussion_run_id = id('a');
    seen.confirmed = read(side);
    // The next turn hides the checkpoint while the same discussion continues.
    Object.assign(side.snapshot, { activity: 'running' });
    side.subject.discussion_run_id = null;
    seen.hidden = read(side);
    turn(side, 1);
    seen.turn = read(side);
    side.control.observationFresh = false;
    seen.lost = read(side);
    // A replacement without a restored conversation has nothing newer.
    const old = side;
    side = connect('two');
    seen.restarted = read(side);
    turn(side, 1);
    side.snapshot.activity = 'running';
    seen.unresolved = read(side);
    side.subject.discussion_run_id = id('b');
    seen.newer = read(side);
    // Leaving the discussion is a draft. Only its first turn allocates another workload.
    side.snapshot.activity = 'idle';
    side.subject.discussion_run_id = null;
    seen.draft = read(side);
    turn(side, 2);
    seen.allocated = read(side);
    side.subject.discussion_run_id = id('c');
    seen.settled = read(side);
    // Adoption identifies the workload before observation and without a turn.
    side = connect('three');
    side.control.observationFresh = false;
    side.snapshot.features.results.push({ feature: 'recovery', operation: 'recovery.adopt', id: 4, state: 'accepted',
      phase: 'completed', reply: { run_mode: mode, recovery_status: 'recovered', outcome_unknown: false,
        reference: { family: mode, run_id: id('c') } } });
    seen.recovered = read(side);
    seen.kind = Object.keys(recent.eligible('tab').selection).at(-1);
    // A receipt that arrives with control loss still names the newer execution.
    side.control.typedRun = { designRun: { invocation_request_id: 5, initiation_status: 'started',
      [mode.split('-')[0]]: {}, repository_execution: { requested: true, execution_id: null } } };
    seen.starting = read(side);
    side.control.typedRun.designRun.repository_execution.execution_id = id('e');
    seen.execution = read(side);
    // An Advisor allocation inside that execution is not a Product workload.
    side.snapshot.activity = 'running';
    side.control.observationFresh = true;
    turn(side, 6);
    seen.advisor = read(side);
    return { seen, retired: old.control.sessionId };
  }, mode);
  expect(result.seen).toEqual({ confirmed: 'a', hidden: 'a', turn: 'a', lost: 'a', restarted: 'a', unresolved: null,
    newer: 'b', draft: 'b', allocated: null, settled: 'c', recovered: 'c', kind: 'discussionId', starting: null,
    execution: 'e', advisor: 'e' });
});

test('a Design registration started in the terminal replaces its discussion through connected evidence', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const id = letter => letter.repeat(32), mode = 'design-run';
    const open = session => {
      const recent = new RecentRunnerWork();
      const subject = { target: { project: 'P', generation: 'g', product: 'A', product_id: 'a' }, domain: 'shop',
        operation: 'modify', concept_id: 'main', discussion_run_id: null };
      const snapshot = { activity: 'idle', runnerSessionId: session, presentationGeneration: 1,
        observation: { run_mode: mode, design_run: subject, target: { owner: 'Project', binding_state: 'bound', project: 'P' } },
        features: { generation: 1, results: [], work: { discussion_run_id: true } } };
      const attempts = [];
      const control = { sessionId: session, observationFresh: true, snapshot,
        work: { presentedAttempts: attempts, hasConfirmedStart: () => true },
        recovery: new RunnerRecovery(undefined, false, {}, () => {}) };
      const read = () => {
        recent.reconcile('tab', control, 'root');
        const selection = recent.eligible('tab')?.selection;
        return selection ? Object.keys(selection).at(-1)[0] + ':' + (selection.discussionId ?? selection.executionId)[0] : null;
      };
      const observe = (letter, activity = 'idle') => {
        subject.discussion_run_id = letter && id(letter);
        snapshot.activity = activity;
        return read();
      };
      const connected = (letter, completed = false) => {
        const reference = letter && { version: 1, family: mode, run_id: id(letter), digest: 'f'.repeat(64) };
        control.recovery.receive({ connected_version: 1, run_mode: mode, reference_status: letter ? 'present' : 'absent', reference,
          lifecycle: letter ? { lifecycle_version: 1, run_mode: mode, reference, authoritative: true, terminal: completed,
            disposition: completed ? 'completed' : 'in_use', ownership: completed ? 'available' : 'in_use',
            eligibility: completed ? 'ineligible' : 'eligible' } : null });
        return read();
      };
      const work = (number, event, fields) => {
        attempts.push({ identity: { session, generation: 1 }, work: terminalWork(number, event, { run_mode: mode,
          work_id: { kind: 'subagent_turn', id: 'advisor-' + number, role_id: 'design_advisor', workload_name: 'design_advisor_1' },
          ...fields }) });
        return read();
      };
      return { recent, control, snapshot, read, observe, connected, work };
    };
    const seen = {};
    let side = open('running');
    seen.discussion = side.observe('a');
    seen.sameReference = side.connected('a');
    seen.turn = side.observe(null, 'running');
    seen.advisor = side.work(1, 1);
    seen.registration = side.connected('b');
    // The connection can end at any point after the registration is known.
    seen.completed = side.connected('b', true);
    seen.idle = side.observe(null);
    seen.delayedWork = side.work(1, 9, { started_event_id: 1 });
    side.control.recovery.close();
    side.control.observationFresh = false;
    side.snapshot.state = 'disconnected';
    seen.lost = side.read();
    // A replacement without restored work has nothing newer.
    side.control.sessionId = side.snapshot.runnerSessionId = 'replacement';
    side.control.observationFresh = true;
    side.control.recovery = new RunnerRecovery(undefined, false, {}, () => {});
    seen.replaced = side.connected(null);

    // The identity can overtake the observation that retires the earlier checkpoint.
    side = open('overtaken');
    side.observe('a');
    seen.overtaking = side.connected('b');
    seen.staleDiscussion = side.read();
    side.observe(null, 'running');
    // A registration that returned a question continues its discussion. Its earlier evidence is spent.
    seen.question = side.observe('a');
    seen.spent = side.read();

    // Without a prior checkpoint a running turn does not say whether it consults or registers.
    side = open('unknown');
    side.observe('a');
    side.connected('b', true);
    side.observe(null);
    side.observe(null, 'running');
    seen.unresolved = side.connected('c');
    seen.newDiscussion = side.observe('c');
    side = open('restored');
    side.observe(null, 'running');
    seen.unselected = side.connected('b');
    seen.interrupted = side.observe(null);

    // A Hub Run knows a registration started before its receipt can name it.
    side = open('typed');
    side.observe('a');
    side.control.typedRun = { designRun: { invocation_request_id: 5, initiation_status: 'started', design: {},
      repository_execution: { requested: true, execution_id: null } } };
    seen.starting = side.observe(null, 'running');
    seen.stillDiscussion = side.connected('a');
    seen.early = side.connected('b');
    side.control.typedRun.designRun.repository_execution.execution_id = id('b');
    seen.receipt = side.observe(null);
    // The receipt stays after its Run. A later terminal registration is still newer.
    side.observe('c');
    side.observe(null, 'running');
    seen.afterRun = side.connected('d');
    seen.afterRunIdle = side.observe(null);
    return seen;
  });
  expect(result).toEqual({ discussion: 'd:a', sameReference: 'd:a', turn: 'd:a', advisor: 'd:a', registration: 'e:b',
    completed: 'e:b', idle: 'e:b', delayedWork: 'e:b', lost: 'e:b', replaced: 'e:b', overtaking: 'e:b', staleDiscussion: 'e:b',
    question: 'd:a', spent: 'd:a', unresolved: null, newDiscussion: 'd:c', unselected: null, interrupted: 'e:b',
    starting: null, stillDiscussion: null, early: 'e:b', receipt: 'e:b',
    afterRun: 'e:d', afterRunIdle: 'e:d' });
});

test('Language and Subagent keep their exact allocation from Work and verified connections', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const read = [];
    for (const [mode, role] of [['language-run', 'language_advisor'], ['subagent-run', 'worker']]) {
      const recent = new RecentRunnerWork();
      const connect = (session, saved, attempts = []) => ({ sessionId: session, observationFresh: true,
        snapshot: { activity: 'idle', runnerSessionId: session, features: { generation: 1, results: [] },
          observation: { run_mode: mode, language_run: { discussion_run_id: 'plan' } } },
        recovery: { contextReconciled: !!saved, saved }, work: { presentedAttempts: attempts, hasConfirmedStart: () => true } });
      const observe = control => {
        recent.reconcile('tab', control, 'root');
        const workload = recent.eligible('tab')?.selection.selector.workload;
        read.push(workload ? [workload.role_id, workload.identity, workload.run_id].join('/') : null);
      };
      const work = (session, number, name) => ({ identity: { session, generation: 1 },
        work: terminalWork(number, number, { run_mode: mode, work_id: name
          ? { kind: 'subagent_turn', id: 'run-' + name, role_id: role, workload_name: name } : null }) });
      const saved = name => ({ runMode: mode, state: 'eligible', reference: { version: 1, family: 'subagent-run',
        role_id: role, workload_name: name, subagent_run_id: 'run-' + name, original_session_id: 'origin' } });
      const attempts = [work('one', 1, 'first')], original = connect('one', undefined, attempts);
      observe(original);
      attempts.push(work('one', 2));
      observe(original);
      attempts[1] = work('one', 2, 'second');
      observe(original);
      // The older connected reference cannot displace newer Work.
      Object.assign(original.recovery, { contextReconciled: true, saved: saved('first') });
      observe(original);
      original.observationFresh = false;
      observe(original);
      const replacement = connect('two');
      observe(replacement);
      Object.assign(replacement.recovery, { contextReconciled: true, saved: saved('third') });
      observe(replacement);
    }
    return read;
  });
  const expected = role => [role + '/first/run-first', null, ...Array(4).fill(role + '/second/run-second'), role + '/third/run-third'];
  expect(result).toEqual([...expected('language_advisor'), ...expected('worker')]);
});

test('confirmed removal withdraws only its own selection until the workload runs again', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RecentRunnerWork } = await import('/src/hub/RecentRunnerWork.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const recent = new RecentRunnerWork(), attempts = [];
    const control = { sessionId: 'one', observationFresh: true, recovery: {},
      snapshot: { features: { generation: 1, results: [] }, observation: { run_mode: 'direct-run' } },
      work: { presentedAttempts: attempts, hasConfirmedStart: () => true } };
    const read = () => {
      recent.reconcile('tab', control, 'root');
      return recent.eligible('tab')?.selection.selector.workload.identity ?? null;
    };
    const run = number => attempts.push({ identity: { session: 'one', generation: 1 }, work: terminalWork(number, number,
      { work_id: { kind: 'direct_turn', id: 't' + number, original_session_id: 'session' } }) });
    const workload = identity => ({ role_id: '', run_id: '', target_folder: '', kind: 'direct-run', identity });
    run(1);
    const seen = [read()];
    for (const [root, identity] of [['root', 'other'], ['elsewhere', 'session'], ['root', 'session']]) {
      await recent.retireRemoved(root, [workload(identity)]);
      seen.push(read());
    }
    run(2);
    return [...seen, read()];
  });
  expect(result).toEqual(['session', 'session', 'session', null, 'session']);
});
