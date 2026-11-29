import { chooseAppPreference } from './application-menu.mjs';
export function registerRunnerStatus({ test, expect, transport, configure, create }) {
  test('IssueRun live Interpreter and committed Discussion use the same sidebar row', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page);
    const marker = page.locator('.runner-row .status-dot');
    const pair = (state, rev, change = {}, workAlive = false) => page.evaluate(({ state, rev, change, workAlive }) => {
      const session = window.__nativeFixture.sessions.get('pty-1');
      const o = session.control.observation;
      session.feature.config.current.run_mode = 'issue-run';
      o.run_mode = 'issue-run';
      o.execution.owned_execution_alive = workAlive;
      const required = ['discussion', 'approval', 'human_request'].includes(state);
      const keyed = state === 'human_request';
      o.issue_run_user_action = { schema_version: 'issue-run-user-action-v1', issue_run_id: 'ir-live',
        state_revision: rev, status: required ? 'required' : 'not_required',
        requirements: required ? [{ kind: state, request_key: keyed ? 'key' : '', request_version: keyed ? 'v1' : '' }] : [] };
      o.issue_run_execution = { schema_version: 'issue-run-execution-v1', issue_run_id: 'ir-live', state_revision: rev,
        status: required ? 'idle' : state, interpreter: state === 'running'
          ? { invocation_id: `invocation-${rev}`, instance_id: 'server', launch_generation: 2,
              thread_id: 'thread', turn_id: `turn-${rev}` } : null, ...change };
      return window.__nativeFixture.publish('pty-1');
    }, { state, rev, change, workAlive });
    await pair('running', 5);
    await expect(marker).toHaveAccessibleName('Running');
    await expect(marker).toHaveCSS('color', 'rgb(59, 130, 246)');
    await expect(marker.locator('path')).toHaveAttribute('d', 'm10 8 6 4-6 4Z');
    const publishWork = (revision, changes = {}) => page.evaluate(async ({ revision, changes }) => {
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const native = window.__nativeFixture;
      const fixture = native.sessions.get('pty-1').feature;
      const work = terminalWork(1, revision, {
        run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-live' }, owner_revision: revision,
        started_event_id: 6, ...changes,
      });
      const change = fixture.observations.has(work.observation_id) ? 'updated' : 'created';
      fixture.observations.set(work.observation_id, work);
      native.notify('pty-1', 'work.changed', { work, change });
    }, { revision, changes });
    await publishWork(6);
    await expect(marker).toHaveAccessibleName('Running');
    await pair('running', 6);
    await expect(marker).toHaveAccessibleName('Running');
    await publishWork(7);
    await expect(marker).toHaveAccessibleName('Running');
    await pair('discussion', 7);
    await expect(marker).toHaveAccessibleName('IssueRun needs your response or approval');
    await expect(marker).toHaveCSS('color', 'rgb(255, 214, 0)');
    await expect(marker.locator('path')).toHaveAttribute('d', 'M12 7v6m0 4h.01');
    await publishWork(8);
    await expect(marker).toHaveAccessibleName('IssueRun needs your response or approval');
    await pair('unknown', 8);
    await expect(marker).toHaveClass('status-dot unknown');
    await pair('running', 9);
    await expect(marker).toHaveAccessibleName('Running');
    await publishWork(10);
    await pair('unknown', 9);
    await expect(marker).toHaveAccessibleName('Status unknown');
    await pair('running', 9);
    await expect(marker).toHaveAccessibleName('Status unknown');
    await pair('human_request', 10, { status: 'unknown', state_revision: null }, true);
    await expect(marker).toHaveAccessibleName('IssueRun needs your response or approval');
    await expect(marker).toHaveCSS('color', 'rgb(255, 214, 0)');
    await expect(marker.locator('path')).toHaveAttribute('d', 'M12 7v6m0 4h.01');
    await pair('unknown', 11, {}, true);
    await expect(marker).toHaveAccessibleName('Status unknown');
    await pair('running', 12);
    await expect(marker).toHaveAccessibleName('Running');
    await pair('approval', 13, { status: 'unsupported' });
    await expect(marker).toHaveAccessibleName('IssueRun needs your response or approval');
    for (const incompatible of [{ issue_run_id: 'other' }, { state_revision: 10 },
      { schema_version: 'future' }, { interpreter: { launch_generation: 0 } }]) {
      await pair('running', 13, incompatible);
      await expect(marker).toHaveClass('status-dot unknown');
    }
    await pair('unsupported', 14);
    await expect(marker).toHaveClass('status-dot unknown');
    await pair('running', 14);
    await expect(marker).toHaveAccessibleName('Running');
    await publishWork(15, { state: 'succeeded', outcome: 'succeeded', terminal: true });
    await expect(marker).toHaveAccessibleName('Running');
    await pair('idle', 15);
    await expect(marker).toHaveAccessibleName('Verified idle');
    const workFallback = await page.evaluate(async () => {
      const { issueSidebarActivity } = await import('/src/hub/runnerWork.ts');
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const o = window.__nativeFixture.sessions.get('pty-1').control.observation;
      const work = terminalWork(1, 1, { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-live' },
        owner_revision: 14 });
      const attempt = { work, uncertain: false, notSent: false };
      return [
        issueSidebarActivity(attempt, o),
        issueSidebarActivity({ ...attempt, work: { ...work, owner_revision: 15 } }, o),
        issueSidebarActivity({ ...attempt, work: { ...work, owner_revision: 15 } },
          { ...o, issue_run_execution: { ...o.issue_run_execution, status: 'unknown' } }),
      ];
    });
    expect(workFallback).toEqual(['unknown', 'running', 'unknown']);
  });
  test('IssueRun independently sampled revisions retain identity and freshness checks', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page);
    const results = await page.evaluate(async () => {
      const { issueUserAction } = await import('/src/hub/runnerWork.ts');
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const observation = window.__nativeFixture.sessions.get('pty-1').control.observation;
      observation.run_mode = 'issue-run';
      observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1', status: 'required',
        issue_run_id: 'current', state_revision: 7,
        requirements: [{ kind: 'dialogue', request_key: 'opaque', request_version: 'v1' }] };
      const classify = changes => issueUserAction({ work: terminalWork(1, 1, {
        run_mode: 'issue-run', work_id: { kind: 'issue', id: 'current' }, owner_revision: 6, ...changes }) }, observation);
      return [issueUserAction(undefined, observation), classify({ work_id: null }), classify({}),
        classify({ owner_revision: 7 }), classify({ owner_revision: 8 }),
        classify({ work_id: { kind: 'issue', id: 'replaced' } }),
        classify({ work_id: { kind: 'task', id: 'current' } }), classify({ run_mode: 'task-run' })];
    });
    expect(results).toEqual(['required', 'required', 'required', 'required', 'unknown', 'unknown', 'unknown', 'unknown']);
  });
  test('IssueRun confirmed user action yields to process failure', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page);
    await page.evaluate(() => {
      const s = window.__nativeFixture.sessions.get('pty-1');
      s.feature.config.current.run_mode = 'issue-run';
      s.control.observation.run_mode = 'issue-run';
      s.control.observation.execution.owned_execution_alive = true;
      s.control.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1',
        status: 'required', issue_run_id: 'ir-failure', state_revision: 1,
        requirements: [{ kind: 'approval', request_key: '', request_version: '' }] };
      return window.__nativeFixture.publish('pty-1');
    });
    const marker = page.locator('.runner-row').first().locator('.status-dot');
    await expect(marker).toHaveClass('status-dot attention');
    await page.evaluate(() => window.__nativeFixture.exit('pty-1', 1));
    await expect(marker).toHaveClass('status-dot failed');
    await expect(marker).toHaveAccessibleName('Failed');
    await expect(marker).toHaveCSS('color', 'rgb(239, 68, 68)');
    await expect(marker.locator('path')).toHaveAttribute('d', 'm9 9 6 6m0-6-6 6');
  });
  test('IssueRun projection preserves Work safety and terminal uncertainty', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page);
    const results = await page.evaluate(async () => {
      const { issueSidebarActivity, RunnerWork } = await import('/src/hub/runnerWork.ts');
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const observation = window.__nativeFixture.sessions.get('pty-1').control.observation;
      const service = new RunnerWork({}, () => {});
      observation.run_mode = 'issue-run';
      const attempt = { work: terminalWork(1, 1, { run_mode: 'issue-run' }), uncertain: false, notSent: false };
      service.attempts.push(attempt);
      const check = () => ({ activity: issueSidebarActivity(attempt, observation), blocked: service.blocked });
      const results = [check()];
      attempt.work.state = 'incomplete'; results.push(check());
      attempt.work.state = 'suspended'; results.push(check());
      attempt.work.terminal = true; attempt.work.outcome = 'incomplete'; results.push(check());
      attempt.work.state = 'succeeded'; attempt.work.outcome = 'succeeded'; results.push(check());
      observation.execution.owned_execution_alive = true; results.push(check());
      attempt.uncertain = true; results.push(check());
      service.close(); return results;
    });
    expect(results.map(r => r.activity)).toEqual(['running', 'unknown', 'unknown', 'unknown', 'idle', 'running', 'running']);
    expect(results.map(r => r.blocked)).toEqual([true, true, true, false, false, false, true]);
  });
  test('IssueRun sidebar distinguishes autonomous work from unverified handoffs', async ({ page }) => {
    test.setTimeout(90000);
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page);
    const marker = page.locator('.runner-row').first().locator('.status-dot');
    const baseline = await marker.boundingBox();
    await page.evaluate(() => {
      const native = window.__nativeFixture;
      const s = native.sessions.get('pty-1');
      s.control.observation.run_mode = 'issue-run';
      s.feature.config.current.run_mode = 'issue-run';
      return native.publish('pty-1');
    });
    await expect(marker).toHaveClass('status-dot idle');
    await expect(marker).toHaveCSS('color', 'rgb(34, 197, 94)');
    await expect(marker).toHaveAttribute('aria-label', 'Verified idle');
    await expect(marker.locator('svg')).toHaveCount(1);
    expect(await marker.boundingBox()).toEqual(baseline);
    let workId = 1;
    const publish = async changes => {
      changes = { id: workId, ...changes };
      await page.evaluate(async changes => {
        const { terminalWork } = await import('/tests/fixtures/work.ts');
        const native = window.__nativeFixture;
        const s = native.sessions.get('pty-1');
        s.feature.config.current.run_mode = 'issue-run';
        Object.assign(s.control.observation, { run_mode: 'issue-run' });
        Object.assign(s.control.observation.execution, { lifecycle_state: 'INTERACTIVE_READY',
          owned_execution_alive: false, workflow_kind: '', ...changes.execution });
        Object.assign(s.control.observation.attention, { foreground_interaction_active: !changes.released,
          suspension_status: 'inactive', suspension_reason: '', awaiting_user_command_reason: '',
          restart_confirmation_required: false, termination_confirmation_active: false,
          account_setup_required: false, ...changes.attention });
        const work = terminalWork(changes.id, changes.event, {
          run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-status' }, owner: 'issue_lifecycle',
          state: 'active', started_event_id: 1, owner_revision: 1, ...changes.work });
        const change = s.feature.observations.has(work.observation_id) ? 'updated' : 'created';
        s.feature.observations.set(work.observation_id, work);
        await native.publish('pty-1');
        native.notify('pty-1', 'work.changed', { work, change });
      }, changes);
    };
    // Preparation alone is unverified; started Work is independently observable.
    for (const [event, state] of [[1, 'instruction_admitted'], [2, 'active'], [3, 'active']]) {
      await publish({ event, work: { state, started_event_id: event === 1 ? 0 : 1 } });
      await expect(marker).toHaveClass(event === 1 ? 'status-dot unknown' : 'status-dot running');
    }
    await expect(marker).toHaveCSS('color', 'rgb(59, 130, 246)');
    await expect(marker).toHaveAttribute('aria-label', 'Running');
    await expect(marker.locator('svg circle')).toHaveCount(1);
    expect(await marker.boundingBox()).toEqual(baseline);
    // Work v1 cannot distinguish a pending automatic action from a question/decision.
    for (const [event, work, attention] of [
      [4, { state: 'incomplete', outcome: 'incomplete' }, {}],
      [5, { state: 'suspended', owner: 'issue_stage_control' }, { suspension_status: 'suspended' }],
      [6, { state: 'active' }, { awaiting_user_command_reason: 'authentication_recovery' }],
    ]) {
      await publish({ event, work, attention });
      await expect(marker).toHaveClass('status-dot unknown');
    }
    await publish({ event: 7, attention: { restart_confirmation_required: true } });
    await expect(marker).toHaveClass('status-dot attention');
    await expect(marker).toHaveCSS('color', 'rgb(255, 214, 0)');
    await expect(marker).toHaveAttribute('aria-label', 'Suspended / needs attention');
    expect(await marker.boundingBox()).toEqual(baseline);
    await publish({ event: 8 });
    await expect(marker).toHaveClass('status-dot running');
    await expect(page.locator('.composer-area textarea[data-instruction]')).toBeDisabled();
    await expect(page.locator('.terminal-host textarea')).toHaveAttribute('readonly', '');
    let event = 8;
    const signal = async (status, requirements = [], extra = {}) => page.evaluate(({ status, requirements, extra }) => {
      const native = window.__nativeFixture;
      const c = native.sessions.get('pty-1').control;
      c.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1', status,
        issue_run_id: 'ir-status', state_revision: 1, requirements, ...extra };
      return native.publish('pty-1');
    }, { status, requirements, extra });
    await publish({ event: ++event, execution: { owned_execution_alive: true }, work: { owner_revision: 1 } });
    for (const kind of ['clarification', 'approval', 'dialogue', 'human_request']) {
      await signal('required', [{ kind, request_key: kind === 'dialogue' || kind === 'human_request' ? 'opaque' : '',
        request_version: kind === 'dialogue' || kind === 'human_request' ? 'v1' : '' }]);
      await expect(marker).toHaveClass('status-dot attention');
      await expect(marker).toHaveAttribute('aria-label', 'IssueRun needs your response or approval');
      await expect(marker).toHaveAttribute('title', 'IssueRun needs your response or approval');
      await page.evaluate(async () => { const { i18n } = await import('/src/hub/i18n.ts'); await i18n.changeLanguage('ko'); });
      await expect(marker).toHaveAttribute('aria-label', 'IssueRun 응답 또는 승인 필요');
      await page.evaluate(async () => { const { i18n } = await import('/src/hub/i18n.ts'); await i18n.changeLanguage('en'); });
      await expect(marker).toHaveCSS('color', 'rgb(255, 214, 0)');
      await expect(marker.locator('svg path')).toHaveAttribute('d', 'M12 7v6m0 4h.01');
      expect(await marker.boundingBox()).toEqual(baseline);
      if (kind === 'clarification') {
        for (const [state, unverified, expected] of [['connecting', false, 'starting'], ['ready', true, 'attention'],
          ['ready', false, 'attention']]) {
          await page.evaluate(({ state, unverified }) => {
            const native = window.__nativeFixture;
            Object.assign(native.sessions.get('pty-1').control, { state, unverified });
            return native.publish('pty-1');
          }, { state, unverified });
          await expect(marker).toHaveClass(`status-dot ${expected}`);
        }
      }
      await signal('not_required');
      await expect(marker).toHaveClass('status-dot running');
    }
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1')
      .control.observation.execution.owned_execution_alive = false; });
    await signal('required', [{ kind: 'approval', request_key: '', request_version: '' }], { state_revision: 2 });
    await expect(marker).toHaveClass('status-dot attention');
    await expect(marker).toHaveAttribute('aria-label', 'IssueRun needs your response or approval');
    await expect(marker).toHaveCSS('color', 'rgb(255, 214, 0)');
    expect(await marker.boundingBox()).toEqual(baseline);
    await signal('not_required', [], { state_revision: 3 });
    await expect(marker).toHaveClass('status-dot running');
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1')
      .control.observation.execution.owned_execution_alive = true; });
    await signal('required', [{ kind: 'approval', request_key: '', request_version: '' }], { state_revision: 4 });
    await expect(marker).toHaveClass('status-dot attention');
    await signal('not_required', [], { state_revision: 5 });
    await expect(marker).toHaveClass('status-dot running');
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1')
      .control.observation.execution.owned_execution_alive = false; });
    // Discovery still has revision 1 after response admission at revision 5.
    await publish({ event: ++event, work: { state: 'incomplete', outcome: 'incomplete' } });
    await expect(marker).toHaveClass('status-dot unknown');
    for (const extra of [{ status: 'unknown' }, { state_revision: 0 }, { issue_run_id: 'other' },
      { schema_version: 'future' }, { requirements: [{}] }]) {
      await signal('required', [{ kind: 'approval', request_key: '', request_version: '' }], extra);
      await expect(marker).toHaveClass('status-dot unknown');
    }
    await signal('not_required');
    for (const state of ['suspended', 'incomplete']) {
      await publish({ event: ++event, work: { state, owner_revision: 1 } });
      await expect(marker).toHaveClass('status-dot unknown');
    }
    await signal('not_required', [], { state_revision: 6 });
    for (const outcome of ['succeeded', 'failed', 'interrupted', 'rejected']) {
      if (outcome === 'rejected') workId = 2;
      await publish({ event: ++event, released: true, work: { state: outcome, outcome, terminal: true, owner_revision: 1,
        started_event_id: outcome === 'rejected' ? 0 : 1,
        admission: outcome === 'rejected' ? 'rejected' : 'admitted' } });
      await expect(marker).toHaveClass('status-dot idle');
      await expect(marker).toHaveAttribute('aria-label', 'Verified idle');
      await expect(marker).toHaveCSS('color', 'rgb(34, 197, 94)');
      expect(await marker.boundingBox()).toEqual(baseline);
      await signal('not_required', [], { issue_run_id: '', state_revision: null });
      await expect(marker).toHaveClass('status-dot idle');
      await page.evaluate(() => {
        const native = window.__nativeFixture;
        native.sessions.get('pty-1').control.observation.execution.owned_execution_alive = true;
        return native.publish('pty-1');
      });
      await expect(marker).toHaveClass('status-dot running');
      await expect(marker).toHaveAttribute('aria-label', 'Running');
    }
    for (const requirement of ['restart_confirmation_required', 'termination_confirmation_active', 'account_setup_required']) {
      await page.evaluate(requirement => {
        const native = window.__nativeFixture;
        const attention = native.sessions.get('pty-1').control.observation.attention;
        Object.assign(attention, { restart_confirmation_required: false, termination_confirmation_active: false,
          account_setup_required: false, [requirement]: true });
        return native.publish('pty-1');
      }, requirement);
      await expect(marker).toHaveClass('status-dot attention');
    }
    await publish({ event: ++event, work: { state: 'unknown' } });
    await expect(marker).toHaveClass('status-dot unknown');
    const safety = await page.evaluate(() => {
      const n = window.__nativeFixture, s = n.sessions.get('pty-1');
      return { writes: n.writes, commands: n.commands,
        recoveries: (s.recoveries ?? []).filter(r => r.operation === 'recovery.recover'),
        submissions: s.feature.requests.filter(r => r.operation === 'work.submit') };
    });
    expect(safety).toEqual({ writes: [], commands: [], recoveries: [], submissions: [] });
    await page.evaluate(() => {
      const native = window.__nativeFixture;
      delete native.sessions.get('pty-1').control.observation;
      return native.publish('pty-1');
    });
    await expect.poll(() => page.evaluate(() => JSON.parse(window.__nativeFixture.observed.get('pty-1') ?? '{}')
      .observation)).toBeUndefined();
    await expect(marker).toHaveClass('status-dot unknown');
    const draft = page.locator('.composer-area textarea[data-instruction]');
    await draft.fill('Retain this draft while observation is unavailable');
    await draft.press('Enter');
    await expect(draft).toBeDisabled();
    await expect(draft).toBeEnabled();
    await expect(draft).toHaveValue('Retain this draft while observation is unavailable');
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')
      .feature.requests.filter(r => r.operation === 'work.submit'))).toEqual([]);
    await page.evaluate(() => {
      const native = window.__nativeFixture;
      native.sessions.get('pty-1').control.state = 'disconnected';
      return native.publish('pty-1');
    });
    await expect(marker).toHaveClass('status-dot unknown');
  });
  test('runner status releases completed TaskRun after historical unknown without losing unread', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page);
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    const marker = page.locator('.runner-row').first().locator('.status-dot');
    const publish = changes => page.evaluate(async changes => {
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const f = window.__nativeFixture.sessions.get('pty-1').feature;
      f.observations.set(`terminal:${changes.id}`, terminalWork(changes.id, changes.event, {
        run_mode: 'task-run', work_id: { kind: 'task', id: `task-${changes.id}` }, owner: 'task',
        started_event_id: changes.id, ...changes }));
    }, changes);
    await publish({ id: 1, event: 1, state: 'unknown', terminal: true, outcome: 'unknown' });
    await expect(marker).toHaveClass('status-dot unknown');
    await publish({ id: 2, event: 2 });
    await expect(marker).toHaveClass('status-dot running');
    await publish({ id: 2, event: 3, state: 'succeeded', terminal: true, outcome: 'succeeded' });
    await expect(marker).toHaveClass('status-dot idle');
    await expect(marker).toHaveCSS('color', 'rgb(34, 197, 94)');
    await expect(marker).toHaveAttribute('aria-label', 'Verified idle');
    await expect(page.locator('.runner-row').first().locator('.unread-completion')).toBeVisible();
    for (const state of ['running', 'attention', 'unknown', 'idle']) {
      await page.evaluate(state => {
        const c = window.__nativeFixture.sessions.get('pty-1').control;
        c.state = state === 'disconnected' ? 'disconnected' : 'ready';
        c.age = state === 'unknown' ? 999999 : 0;
        c.observation.execution.owned_execution_alive = state === 'running';
        c.observation.attention.suspension_status = state === 'attention' ? 'suspended' : 'inactive';
      }, state);
      await expect(marker).toHaveClass(`status-dot ${state === 'disconnected' ? 'unknown' : state}`);
    }
    await publish({ id: 3, event: 4 }); await expect(marker).toHaveClass('status-dot running');
    await publish({ id: 3, event: 5, state: 'succeeded', terminal: true, outcome: 'succeeded' });
    await expect(marker).toHaveClass('status-dot idle');
    await publish({ id: 4, event: 6, state: 'unknown', terminal: true, outcome: 'unknown' });
    await expect(marker).toHaveClass('status-dot unknown');
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').control.observation.execution.owned_execution_alive = true; });
    await expect(marker).toHaveClass('status-dot running');
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').control.observation.attention.restart_confirmation_required = true; });
    await expect(marker).toHaveClass('status-dot attention');
    await expect(page.locator('.runner-row').first().locator('.unread-completion')).toBeVisible();
    await page.locator('.runner-row').first().locator('.nav-row').click();
    await expect(page.locator('.runner-row').first().locator('.unread-completion')).toHaveCount(0);
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').control.state = 'disconnected'; });
    await expect(marker).toHaveClass('status-dot unknown');
  });
  for (const theme of ['light', 'black']) test(`runner circular status fixed coordinates ${theme}`, async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page); await create(page);
    await chooseAppPreference(page, 'view', 'theme', theme);
    await page.keyboard.press('Escape');
    const rows = page.locator('.runner-row');
    const coordinates = () => rows.evaluateAll(rows => rows.map(row => {
      const content = row.querySelector('.rename-row') ?? row.querySelector('.nav-row');
      const marker = content.querySelector('.status-dot').getBoundingClientRect();
      const name = content.querySelector('.runner-name, input').getBoundingClientRect();
      const input = content.querySelector('input');
      const textOffset = input ? input.clientLeft + parseFloat(getComputedStyle(input).paddingLeft) : 0;
      return { center: marker.x + marker.width / 2, name: name.x + textOffset, width: marker.width, height: marker.height };
    }));
    const baseline = await coordinates();
    expect(baseline[0]).toEqual(baseline[1]);
    for (let cycle = 0; cycle < 2; cycle++) for (const state of ['starting', 'idle', 'running', 'attention', 'unknown']) {
      await page.evaluate(state => {
        const c = window.__nativeFixture.sessions.get('pty-1').control;
        c.state = state === 'starting' ? 'connecting' : 'ready';
        c.age = state === 'unknown' ? 999999 : 0;
        c.observation.execution.owned_execution_alive = state === 'running';
        c.observation.attention.foreground_interaction_active = state === 'attention';
      }, state);
      const marker = rows.first().locator('.status-dot');
      await expect(marker).toHaveClass(`status-dot ${state}`);
      expect(await coordinates()).toEqual(baseline);
      await expect(marker).toHaveAttribute('aria-label', /.+/);
      await expect(marker).toHaveAttribute('title', await marker.getAttribute('aria-label'));
      const svg = marker.locator('svg');
      await expect(svg).toHaveAttribute('stroke-width', '2');
      await expect(svg.locator('circle')).toHaveCount(state === 'starting' ? 0 : 1);
      const colors = { idle: 'rgb(34, 197, 94)', running: 'rgb(59, 130, 246)', attention: 'rgb(255, 214, 0)', unknown: 'rgb(156, 163, 175)', starting: 'rgb(59, 130, 246)' };
      await expect(marker).toHaveCSS('color', colors[state]);
      if (state === 'starting') {
        await expect(svg).toHaveCSS('animation-name', 'runner-starting');
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await expect(svg).toHaveCSS('animation-name', 'none');
        await expect(svg.locator('path')).toHaveAttribute('d', 'M12 3a9 9 0 1 1-9 9');
        await page.emulateMedia({ reducedMotion: 'no-preference' });
      }
      if (cycle === 0) await info.attach(`${theme}-${state}`, { body: await page.screenshot(), contentType: 'image/png' });
    }
    await page.evaluate(() => window.__nativeFixture.exit('pty-1', 1));
    await expect(rows.first().locator('.status-dot.failed')).toHaveCSS('color', 'rgb(239, 68, 68)');
    expect(await coordinates()).toEqual(baseline);
    await rows.nth(1).hover(); await rows.nth(1).locator('.nav-row').focus();
    expect(await coordinates()).toEqual(baseline);
    await rows.nth(1).locator('.nav-row').press('F2');
    expect(await coordinates()).toEqual(baseline);
    await page.locator('.rename-row input').fill('Runner 2 with an exceptionally long name for truncation');
    await page.locator('.rename-row input').press('Enter');
    expect(await coordinates()).toEqual(baseline);
    await expect(rows.nth(1).locator('.runner-name')).toHaveCSS('text-overflow', 'ellipsis');
    for (let n = 0; n < 6; n++) await create(page);
    const scrollBaseline = await coordinates();
    await page.setViewportSize({ width: 950, height: 400 });
    expect(await coordinates()).toEqual(scrollBaseline);
    const list = page.locator('.runner-domains');
    expect(await list.evaluate(list => list.scrollHeight > list.clientHeight)).toBe(true);
    await list.evaluate(list => { list.scrollTop = list.scrollHeight; });
    expect(await list.evaluate(list => list.scrollTop)).toBeGreaterThan(0);
    expect(await coordinates()).toEqual(scrollBaseline);
    await info.attach(`${theme}-error-long-name`, { body: await page.screenshot(), contentType: 'image/png' });
  });
  for (const code of [0, null]) test(`runner circular status normal or unobserved exit ${code} stays unknown`, async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page); await create(page);
    await page.evaluate(code => window.__nativeFixture.exit('pty-1', code), code);
    await expect(page.locator('.runner-row .status-dot.unknown')).toBeVisible();
  });
  for (const mode of ['pure-direct-run', 'direct-run', 'task-run', 'issue-run', 'subagent-run']) {
    test(`runner sidebar lifecycle for ${mode}`, async ({ page }) => {
      await transport(page, undefined, { auto: true, work: true });
      await configure(page); await create(page);
      async function activeRunner() {
        const row = await page.locator('.runner-row.active').getAttribute('data-runner-id');
        const id = await page.locator('.terminal-host').evaluate((host, row) => {
          let fiber = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
          for (; fiber; fiber = fiber.return) {
            const session = fiber.memoizedProps?.session;
            if (session?.view.id === row && session.terminal?.element?.parentElement === host)
              return session.control.sessionId;
          }
        }, row);
        expect(id).toMatch(/^pty-\d+$/);
        return { row, id, dot: page.locator(`[data-runner-id="${row}"] .status-dot`) };
      }
      const first = await activeRunner();
      const shapes = {
        starting: 'M12 3a9 9 0 1 1-9 9',
        running: 'm10 8 6 4-6 4Z',
        attention: 'M12 7v6m0 4h.01',
        unknown: 'M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 4h.01'
      };
      async function observe(state, activity, label, { id, dot } = first) {
        await page.evaluate(({ state, mode, id }) => {
          const s = window.__nativeFixture.sessions.get(id);
          s.feature.config.current.run_mode = mode;
          s.control.state = state === 'connecting' || state === 'disconnected' ? state : 'ready';
          s.control.age = state === 'stale' ? 999999 : 0;
          Object.assign(s.control.observation, { run_mode: mode });
          s.control.observation.execution.owned_execution_alive = state === 'working';
          s.control.observation.attention.restart_confirmation_required = state === 'attention';
        }, { state, mode, id });
        await expect(dot).toBeVisible();
        await expect(dot).toHaveClass(`status-dot ${activity}`);
        await expect(dot).toHaveAccessibleName(label);
        if (activity === 'idle') await expect(dot.locator('circle')).toHaveAttribute('fill', 'currentColor');
        else await expect(dot.locator('path')).toHaveAttribute('d', shapes[activity]);
      }
      await observe('connecting', 'starting', 'Starting');
      await observe('idle', 'idle', 'Verified idle');
      await observe('working', 'running', 'Running');
      await observe('attention', 'attention', 'Suspended / needs attention');
      await observe('working', 'running', 'Running');
      await observe('stale', 'unknown', 'Status unknown');
      await observe('idle', 'idle', 'Verified idle');
      await observe('disconnected', 'unknown', 'Status unknown');
      await create(page);
      const replacement = await activeRunner();
      expect(replacement.id).not.toBe(first.id);
      await observe('connecting', 'starting', 'Starting', replacement);
      await observe('idle', 'idle', 'Verified idle', replacement);
      await observe('working', 'running', 'Running', replacement);
      await observe('idle', 'idle', 'Verified idle', replacement);
      await page.evaluate(id => window.__nativeFixture.exit(id, 1), replacement.id);
      await expect(replacement.dot).toHaveClass('status-dot failed');
      await expect(replacement.dot).toHaveAccessibleName('Failed');
      await expect(replacement.dot).toHaveCSS('color', 'rgb(239, 68, 68)');
      await expect(replacement.dot.locator('path')).toHaveAttribute('d', 'm9 9 6 6m0-6-6 6');
      await create(page);
      const afterFailure = await activeRunner();
      expect(afterFailure.id).not.toBe(replacement.id);
      await observe('idle', 'idle', 'Verified idle', afterFailure);
    });
  }
}
