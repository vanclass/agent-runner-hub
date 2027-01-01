import { chooseAppPreference } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, createWork as create } from './runner-test-setup.mjs';

useRunnerTestSettings();

for (const [agent, mode] of [['codex', 'task-run'], ['claude', 'task-run'], ['claude', 'direct-run'],
  ['codex', 'pure-direct-run'], ['claude', 'subagent-run']]) {
  test(`running marker across Turn and Yield boundaries for ${agent} ${mode}`, async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, startupConfig: { 'pty-1': { provider: agent } } });
    await configure(page); await create(page);
    const marker = page.locator('.runner-row .status-dot');
    const publish = (stage, alive, activity = 'running') => page.evaluate(async ({ mode, stage, alive, activity }) => {
      const fixture = window.__nativeFixture;
      const { control, feature } = fixture.sessions.get('pty-1');
      feature.config.current.run_mode = mode;
      control.activity = activity;
      Object.assign(control.observation.execution, {
        owned_execution_alive: alive, fresh_work_eligible: false, work_blocker: stage,
        ...(mode === 'task-run' && { lifecycle_state: activity === 'suspended' ? 'TASK_SUSPENDED' : 'TASK_RUNNING',
          task_authority_retained: true,
          task_phase_active: alive, recovery_supervision_active: false }),
      });
      await fixture.publish('pty-1');
    }, { mode, stage, alive, activity });
    await publish('Turn', true);
    await expect(marker).toHaveAccessibleName('Running');
    const watch = await marker.evaluateHandle(node => {
      const changes = [];
      const observer = new MutationObserver(records => changes.push(...records.map(record => record.oldValue)));
      observer.observe(node, { attributes: true, attributeOldValue: true, attributeFilter: ['class', 'aria-label'] });
      return () => {
        observer.disconnect();
        return { connected: node.isConnected, changes };
      };
    });
    for (const stage of ['Turn complete', 'Successor selection', 'Yield entry', 'Waiting', 'Successor']) {
      await publish(stage, stage === 'Successor');
      await expect(marker).toHaveAttribute('aria-description', stage);
      await expect(marker).toHaveClass('status-dot running');
      await expect(marker).toHaveAccessibleName('Running');
      await expect(marker.locator('.starting-dots')).toHaveCount(0);
    }
    expect(await watch.evaluate(finish => finish())).toEqual({ connected: true, changes: [] });
    await publish('Stopped', false, 'suspended');
    await expect(marker).toHaveAccessibleName('Suspended');
    await publish('Resumed', true);
    await expect(marker).toHaveAccessibleName('Running');
  });
}

test('runner sidebar follows reported activity through preparation, execution, suspension and settlement', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page); await create(page);
  const marker = page.locator('.runner-row .status-dot');
  const set = (activity, { partial = false, groups, failure = false, incomplete = false } = {}) => page.evaluate(async ({
    activity, partial, groups, failure, incomplete,
  }) => {
    const fixture = window.__nativeFixture;
    const session = fixture.sessions.get('pty-1');
    const { control, feature } = session;
    control.activity = activity;
    control.observationFailure = failure ? { requestId: 901, status: 'failure', phase: 'completed', code: 'DISPATCH_FAILED' } : null;
    session.incomplete = incomplete;
    session.subscription = incomplete ? null : undefined;
    const full = control.observation ?? window.__savedStatusObservation;
    if (groups === undefined) delete full.issue_run_activity_groups;
    else full.issue_run_activity_groups = groups;
    feature.config.current.run_mode = 'issue-run';
    full.issue_run_user_action = { schema_version: 'issue-run-user-action-v1', status: 'required',
      issue_run_id: 'ir-status', state_revision: 4,
      requirements: [{ kind: 'approval', request_key: 'action', request_version: 'digest',
      work_group_id: '', waiting_since: '' }] };
    window.__savedStatusObservation = full;
    control.observation = partial ? null : full;
    await fixture.publish('pty-1');
  }, { activity, partial, groups, failure, incomplete });
  await expect(marker).toHaveAccessibleName('Verified idle');
  await set('running'); // Preparation, before Work or an Interpreter starts.
  await expect(marker).toHaveAccessibleName('Running');
  await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const fixture = window.__nativeFixture, s = fixture.sessions.get('pty-1');
    const work = terminalWork(1, 2, { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-status' },
      started_event_id: 1, owner_revision: 7, state: 'suspended' });
    s.feature.observations.set(work.observation_id, work);
    fixture.notify('pty-1', 'work.changed', { work, change: 'created' });
    await fixture.publish('pty-1');
  });
  await expect(marker).toHaveAccessibleName('Running');
  // A newer Work revision and a committed action do not classify the marker.
  await set('attention');
  await expect(marker).toHaveAccessibleName('IssueRun needs your response or approval');
  await set('attention', { partial: true });
  await expect(marker).toHaveAccessibleName('Needs attention');
  await set('attention', { partial: true, failure: true });
  await expect(marker).toHaveAccessibleName('Needs attention');
  await set('unknown', { partial: true, failure: true, incomplete: true });
  await expect(marker).toHaveAccessibleName('Synchronizing status');
  await set('running', { partial: true, incomplete: true });
  await expect(marker).toHaveAccessibleName('Synchronizing status');
  await set('running', { partial: true });
  await expect(marker).toHaveAccessibleName('Running');
  await set('unknown');
  await expect(marker).toHaveAccessibleName('Status unknown');
  await set('suspended');
  await expect(marker).toHaveAccessibleName('Suspended');
  await set('running');
  await expect(marker).toHaveAccessibleName('Running');
  await set('mixed', { groups: { active: 2, suspended: 1 } });
  await expect(marker).toHaveClass('status-dot mixed');
  await expect(marker).toHaveAccessibleName('Mixed · Running 2 · Suspended 1');
  await expect(marker).toHaveAttribute('title', 'Mixed · Running 2 · Suspended 1');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await expect(marker).toHaveAccessibleName('혼합 상태 · 실행 중 2 · 일시 중단 1');
  await expect(marker).toHaveAttribute('title', '혼합 상태 · 실행 중 2 · 일시 중단 1');
  await chooseAppPreference(page, 'settings', 'language', 'en');
  await page.keyboard.press('Escape');
  await set('mixed', { partial: true, groups: { active: 2, suspended: 1 } });
  await expect(marker).toHaveAccessibleName('Status unknown');
  await set('mixed', { groups: { active: 1, suspended: 2 } });
  await expect(marker).toHaveAccessibleName('Mixed · Running 1 · Suspended 2');
  await set('unknown', { groups: { active: 1, suspended: 2 }, incomplete: true });
  await expect(marker).toHaveAccessibleName('Synchronizing status');
  await set('suspended');
  await expect(marker).toHaveAccessibleName('Suspended');
  await set('idle', { groups: { active: 2, suspended: 1 } });
  await expect(marker).toHaveClass('status-dot idle');
  await expect(marker).not.toHaveAttribute('title', /Mixed/);
  for (const groups of [undefined, null, { active: 0, suspended: 1 }, { active: 1, suspended: -1 },
    { active: '2', suspended: 1 }, { active: 1, suspended: 1.5 }, { active: 2 ** 53, suspended: 1 }]) {
    await set('mixed', { groups });
    await expect(marker).toHaveClass('status-dot unknown');
    await expect(marker).toHaveAccessibleName('Status unknown');
  }
  await set('idle');
  await expect(marker).toHaveAccessibleName('Verified idle');
  for (const value of ['future', { status: 'running' }, undefined]) {
    await set(value);
    await expect(marker).toHaveAccessibleName('Status unknown');
  }
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 1));
  await expect(marker).toHaveAccessibleName('Failed');
});

test('IssueRun keeps mixed counts with the accepted activity when an older revision arrives', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page); await create(page);
  const marker = page.locator('.runner-row .status-dot');
  const publish = (revision, activity, groups) => page.evaluate(async ({ revision, activity, groups }) => {
    const fixture = window.__nativeFixture;
    const { control, feature } = fixture.sessions.get('pty-1');
    feature.config.current.run_mode = 'issue-run';
    control.activity = activity;
    control.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1',
      status: 'not_required', issue_run_id: 'ir-mixed', state_revision: revision, requirements: [] };
    control.observation.issue_run_activity_groups = groups;
    Object.assign(control.observation.execution, { fresh_work_eligible: false, work_blocker: 'sample ' + revision });
    await fixture.publish('pty-1');
  }, { revision, activity, groups });
  await publish(12, 'mixed', { active: 2, suspended: 1 });
  await expect(marker).toHaveAccessibleName('Mixed · Running 2 · Suspended 1');
  await publish(11, 'running');
  await expect(marker).not.toHaveAttribute('aria-description', 'sample 11');
  await expect(marker).toHaveAccessibleName('Mixed · Running 2 · Suspended 1');
  await publish(10, 'mixed', { active: 1, suspended: 3 });
  await expect(marker).not.toHaveAttribute('aria-description', 'sample 10');
  await expect(marker).toHaveAccessibleName('Mixed · Running 2 · Suspended 1');
  await publish(13, 'running');
  await expect(marker).toHaveAccessibleName('Running');
  // A root pause can clear before the scheduler advances. No terminal Work or Run receipt arrived.
  await publish(60, 'suspended');
  await expect(marker).toHaveAccessibleName('Suspended');
  await page.evaluate(() => {
    const { control } = window.__nativeFixture.sessions.get('pty-1');
    control.results.push({ id: 950, command: '/status', state: 'accepted', phase: 'completed' });
    control.observation.execution.lifecycle_state = 'INTERACTIVE_READY';
  });
  await publish(59, 'idle');
  await expect(marker).not.toHaveAttribute('aria-description', 'sample 59');
  await expect(marker).toHaveAccessibleName('Suspended');
  await publish(61, 'idle');
  await expect(marker).toHaveAccessibleName('Verified idle');
  await expect(page.locator('.unread-completion')).toHaveCount(0);
  await publish(62, 'running');
  await expect(marker).toHaveAccessibleName('Running');
});

test('command-ready idle cannot mask a current IssueRun interruption', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page); await create(page);
  const marker = page.locator('.runner-row .status-dot');
  const publish = (activity, revision, issue = 'current') => page.evaluate(async ({ activity, revision, issue }) => {
    const f = window.__nativeFixture, { control, feature } = f.sessions.get('pty-1');
    feature.config.current.run_mode = 'issue-run';
    control.activity = activity;
    control.observation.execution.lifecycle_state = 'INTERACTIVE_READY';
    control.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1',
      issue_run_id: issue, status: 'not_required', state_revision: revision, requirements: [] };
    if (activity === 'mixed') control.observation.issue_run_activity_groups = { active: 1, suspended: 1 };
    await f.publish('pty-1');
  }, { activity, revision, issue });
  const work = (event, interrupted) => page.evaluate(async ({ event, interrupted }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const f = window.__nativeFixture;
    f.notify('pty-1', 'work.changed', { change: event === 1 ? 'created' : 'updated',
      work: terminalWork(1, event, { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'current' },
        started_event_id: 1, owner_revision: 7, state: interrupted ? 'suspended' : 'active',
        outcome: interrupted ? 'interrupted' : 'pending', interruption_event_id: interrupted ? event : 0 }) });
  }, { event, interrupted });
  await publish('idle', 6);
  await work(1, false);
  await work(2, true);
  await expect(marker).toHaveAccessibleName('Suspended');
  await publish('idle', 7);
  await expect(marker).toHaveAttribute('title', 'Suspended');
  await publish('mixed', 7);
  await expect(marker).toHaveAccessibleName('Mixed · Running 1 · Suspended 1');
  await publish('idle', 7, 'another');
  await expect(marker).toHaveAccessibleName('Verified idle');
  await publish('suspended', 7);
  await work(3, false);
  await work(2, true);
  await publish('idle', 8);
  await expect(marker).toHaveAccessibleName('Verified idle');
});

test('conflicting Issue evidence and disconnection cannot display verified idle or running', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page); await create(page);
  const marker = page.locator('.runner-row .status-dot');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, { control, feature } = f.sessions.get('pty-1');
    feature.config.current.run_mode = 'issue-run';
    control.activity = 'running';
    control.observation.issue_run_execution_ownership = { schema_version: 'issue-run-execution-ownership-v1',
      issue_run_id: 'other', status: 'present', state_revision: 5 };
    control.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1',
      issue_run_id: 'current', status: 'not_required', state_revision: 5, requirements: [] };
    await f.publish('pty-1');
  });
  await expect(marker).toHaveAccessibleName('Status unknown');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, { control } = f.sessions.get('pty-1');
    delete control.observation.issue_run_execution_ownership;
    control.activity = 'idle';
    await f.publish('pty-1');
  });
  await expect(marker).toHaveAccessibleName('Verified idle');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.state = 'disconnected';
    await f.publish('pty-1');
  });
  await expect(marker).toHaveAccessibleName('Status unknown');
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
      requirements: [{ kind: 'dialogue', request_key: 'opaque', request_version: 'v1',
      work_group_id: 'wg-1', waiting_since: '2026-12-16T08:00:00Z' }] };
    const classify = changes => issueUserAction({ work: terminalWork(1, 1, {
      run_mode: 'issue-run', work_id: { kind: 'issue', id: 'current' }, owner_revision: 6, ...changes }) }, observation);
    return [issueUserAction(undefined, observation), classify({ work_id: null }), classify({}),
      classify({ owner_revision: 7 }), classify({ owner_revision: 8 }),
      classify({ work_id: { kind: 'issue', id: 'replaced' } }),
      classify({ work_id: { kind: 'task', id: 'current' } }), classify({ run_mode: 'task-run' })];
  });
  expect(results).toEqual(['required', 'required', 'required', 'required', 'unknown', 'unknown', 'unknown', 'unknown']);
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
  const colors = { idle: 'rgb(34, 197, 94)', running: 'rgb(59, 130, 246)', attention: 'rgb(255, 214, 0)',
    suspended: 'rgb(245, 158, 11)', mixed: 'rgb(168, 85, 247)', unknown: 'rgb(156, 163, 175)',
    starting: 'rgb(59, 130, 246)', synchronizing: 'rgb(245, 158, 11)', failed: 'rgb(239, 68, 68)' };
  const paths = { running: 'm10 8 6 4-6 4Z', attention: 'M12 7v6m0 4h.01', suspended: 'M10 8v8m4-8v8',
    mixed: 'm7 9 5 3-5 3Z M14.5 9v6m2.5-6v6', failed: 'm9 9 6 6m0-6-6 6',
    unknown: 'M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 4h.01' };
  for (const state of ['starting', 'idle', 'running', 'attention', 'suspended', 'mixed', 'unknown', 'synchronizing', 'failed']) {
    await page.evaluate(async state => {
      const fixture = window.__nativeFixture;
      if (state === 'failed') return fixture.exit('pty-1', 1);
      const session = fixture.sessions.get('pty-1'), c = session.control;
      if (state === 'starting') {
        const snapshot = await window.__TAURI_INTERNALS__.invoke('runner_observe', { id: 'pty-1' });
        snapshot.state = 'connecting';
        return session.channel.onmessage({ type: 'control', id: 'pty-1', update: { kind: 'snapshot', snapshot } });
      }
      session.incomplete = state === 'synchronizing';
      c.activity = session.incomplete ? 'unknown' : state;
      c.observation.issue_run_activity_groups = state === 'mixed' ? { active: 1, suspended: 1 } : undefined;
      return fixture.publish('pty-1');
    }, state);
    const marker = rows.first().locator('.status-dot');
    await expect(marker).toHaveClass(`status-dot ${state}`);
    expect(await coordinates()).toEqual(baseline);
    await expect(marker).toHaveAttribute('aria-label', /.+/);
    if (state === 'mixed') await expect(marker).toHaveAttribute('title', 'Mixed · Running 1 · Suspended 1');
    else if (state === 'synchronizing') await expect(marker).toHaveAttribute('title', 'Synchronizing status');
    else if (state === 'suspended') await expect(marker).toHaveAttribute('title', 'Suspended');
    else await expect(marker).not.toHaveAttribute('title', /.+/);
    const svg = marker.locator('svg');
    await expect(svg).toHaveAttribute('stroke-width', '2');
    await expect(svg).toHaveAttribute('fill', 'none');
    await expect(marker).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    expect(await marker.boundingBox()).toMatchObject({ width: 18, height: 18 });
    const outline = svg.locator('circle').first();
    for (const [attr, value] of Object.entries({ cx: '12', cy: '12', r: '9' }))
      await expect(outline).toHaveAttribute(attr, value);
    if (state === 'idle') await expect(svg.locator('circle[r="2"]')).toHaveAttribute('fill', 'currentColor');
    if (paths[state]) await expect(svg.locator('path')).toHaveAttribute('d', paths[state]);
    await expect(marker).toHaveCSS('color', colors[state]);
    if (state === 'starting') {
      const dots = svg.locator('.starting-dots circle');
      await expect(dots).toHaveCount(3);
      await expect(svg).toHaveCSS('animation-name', 'none');
      for (const [i, delay] of ['0s', '0.2s', '0.4s'].entries()) {
        await expect(dots.nth(i)).toHaveCSS('animation-name', 'runner-starting-dot');
        await expect(dots.nth(i)).toHaveCSS('animation-delay', delay);
      }
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const dot of await dots.all()) await expect(dot).toHaveCSS('animation-name', 'none');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
    await info.attach(`${theme}-${state}`, { body: await page.screenshot(), contentType: 'image/png' });
    if (state === 'synchronizing') {
      await chooseAppPreference(page, 'settings', 'language', 'ko');
      await page.keyboard.press('Escape');
      await expect(marker).toHaveAccessibleName('상태 동기화 중');
      expect(await coordinates()).toEqual(baseline);
      await info.attach(`${theme}-synchronizing-ko`, { body: await page.screenshot(), contentType: 'image/png' });
      await chooseAppPreference(page, 'settings', 'language', 'en');
      await page.keyboard.press('Escape');
    }
  }
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, { control } = fixture.sessions.get('pty-2');
    control.activity = 'mixed';
    control.observation.issue_run_activity_groups = { active: 1, suspended: 1 };
    await fixture.publish('pty-2');
  });
  await rows.nth(1).hover(); await rows.nth(1).locator('.nav-row').focus();
  expect(await coordinates()).toEqual(baseline);
  await rows.nth(1).locator('.nav-row').press('F2');
  await expect(rows.nth(1).locator('.rename-row .status-dot'))
    .toHaveAccessibleName('Mixed · Running 1 · Suspended 1');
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

for (const [code, state] of [[0, 'unknown'], [null, 'failed']]) test(`runner circular status exit ${code} displays ${state}`, async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page); await create(page);
  await page.evaluate(code => window.__nativeFixture.exit('pty-1', code), code);
  await expect(page.locator(`.runner-row .status-dot.${state}`)).toBeVisible();
});
