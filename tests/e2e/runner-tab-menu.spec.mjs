import { activeFixtureSession, openTabMenu, tabAction } from './runner-tab-actions.mjs';
import { drop } from './composer-drop.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';

useRunnerTestSettings();

test('Runner dispositions keep independent Hub decoding evidence', async ({ page }) => {
  await page.goto('/');
  const entries = await page.evaluate(async () => {
    const { presentSubmission } = await import('/src/hub/runnerSubmission.ts');
    const { RunnerStatusNotifications } = await import('/src/hub/RunnerStatusNotifications.ts');
    const notices = new RunnerStatusNotifications();
    const control = { work: { delivery: () => 'rejected' } };
    for (const disposition of ['silent', 'runner_published']) {
      const receipt = { notSent: false, submission: { code: 'OWNER_REASON', presentation_disposition: disposition } };
      presentSubmission(notices, control, receipt, 'test');
      receipt.status = { decodeError: 'Hub status decoding failed ' + disposition };
      presentSubmission(notices, control, receipt, 'test');
      presentSubmission(notices, control, receipt, 'test');
    }
    notices.reconcilePresentation();
    return notices.entries.map(e => [e.tone, e.text]);
  });
  expect(entries).toEqual([['error', 'Hub status decoding failed silent'],
    ['error', 'Hub status decoding failed runner_published']]);
});

test('Run initiation uncertainty follows its invocation through settlement and dismissal', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerTypedRun } = await import('/src/hub/RunnerTypedRun.ts');
    const { RunnerStatusNotifications } = await import('/src/hub/RunnerStatusNotifications.ts');
    const notices = new RunnerStatusNotifications();
    notices.bindDismissal(() => true);
    const runs = new RunnerTypedRun(() => ({ snapshot: { features: { generation: 1 } } }));
    const project = (id, initiation_status, outcome_unknown) => {
      runs.observations.set(id, { invocation_request_id: id, initiation_status, outcome_unknown, code: 'START_FAILED' });
      runs.presentInitiations(notices);
    };
    for (const id of [1, 2, 3]) {
      runs.attempts.add({ identity: { generation: 1 }, admission: { id }, settlement: { state: 'accepted' } });
      project(id, 'not_started', true);
    }
    const before = notices.entries;
    notices.dismiss(before[2].id);
    project(3, 'not_started', true);
    project(1, 'started', false);
    project(2, 'not_started', false);
    return [before.map(e => e.tone), notices.entries.map(e => [e.id === before[1].id, e.tone, e.status])];
  });
  expect(result).toEqual([['warning', 'warning', 'warning'], [[true, 'error', 'START_FAILED']]]);
});

test('Idle unknown Work cannot schedule restart and exact not_started restores Restart', async ({ page }) => {
  const id = await setup(page, 1, { workMode: 'dispatch' });
  await draft(page).fill('First instruction');
  await draft(page).press('Enter');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.work?.state, id)).toBe('dispatching');
  const publish = changes => page.evaluate(({ id, changes }) => {
    const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
    const work = { ...feature.work, ...changes, event_id: feature.work.event_id + 1 };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'updated', work });
  }, { id, changes });
  await publish({ admission: 'admitted', state: 'unknown', outcome: 'unknown' });
  const menu = await openTabMenu(row(page));
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Restart', exact: true }).click();
  const warning = page.getByRole('dialog', { name: 'Runner restart' });
  await expect(warning).toContainText('Restarting may interrupt');
  await warning.getByRole('button', { name: 'Cancel' }).click();
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await openTabMenu(row(page));
  await publish({ terminal: true, state: 'failed', outcome: 'failed', result: { execution_outcome: 'not_started' } });
  await expect(menu.locator('[data-context-item="ready"]')).toBeVisible();
});

const row = (page, index = 0) => page.locator('.runner-row').nth(index);

const commandLog = page => page.evaluate(() => window.__nativeFixture.commands);

const draft = page => page.locator('textarea[data-instruction]');

async function setup(page, count = 1, options = {}) {
  await transport(page, undefined, { auto: true, work: true, ...options });
  await configure(page);
  for (let i = 0; i < count; i++) await create(page);
  await row(page).locator('.nav-row').click();
  const targetId = await activeFixtureSession(page);
  await page.evaluate(async targetId => {
    window.__tabMenuTarget = targetId;
    const f = window.__nativeFixture;
    const c = f.sessions.get(targetId).control;
    for (const [id, text] of [['interrupt', '/interrupt'], ['auto_resume', '/auto-resume']]) {
      c.observation.commands.push({ id, text, visible: true, enabled: true, children: [], aliases: [] });
    }
    c.features.interaction = { version: 1, operations: ['interaction.observe', 'interaction.respond'] };
    await f.publish(targetId);
  }, targetId);
  return targetId;
}

async function advertiseRun(page, options = {}) {
  await page.evaluate(async ({ mode = 'issue-run', enabled = true, visible = true, capability = true }) => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget;
    const { control, feature } = f.sessions.get(id);
    feature.config.current.run_mode = mode;
    control.observation.commands = control.observation.commands.filter(c => c.text !== '/run');
    control.observation.commands.push({ id: 'run', text: '/run', enabled, visible, aliases: [], children: [] });
    control.features.run = { version: 1, operations: capability ? ['run.invoke'] : ['run.status'] };
    await f.publish(id);
  }, options);
}

test('Runner tab menu follows visible enabled Run with a typed transport except in Subagent Run', async ({ page }) => {
  await setup(page, 1, { brief: 'unsupported' });
  for (const options of [{ mode: 'task-run' }, { mode: 'direct-run' }, { mode: 'subagent-run' },
    { enabled: false }, { visible: false }, { capability: false }, {}]) {
    await advertiseRun(page, options);
    const menu = await openTabMenu(row(page));
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Run', exact: true })).toHaveCount(options.mode === 'subagent-run' || options.visible === false || options.enabled === false || options.capability === false ? 0 : 1);
    await row(page).locator('.nav-row').click();
  }
});

for (const [fault, detail] of [
  ['held', 'Runner accepted the Run request.'],
  ['rejected', 'Runner rejected or failed the request: /run'],
  ['outcome-unknown', 'Delivery outcome unknown: RUN_UNAVAILABLE'],
]) test(`Runner tab menu Run preserves the composer after ${fault} delivery`, async ({ page }) => {
  const background = fault === 'held';
  await setup(page, background ? 2 : 1, { brief: 'accepted', runResult: background ? 'pending' : fault });
  await advertiseRun(page);
  if (background) await holdRunReceipt(page);
  await draft(page).fill('Keep this draft');
  await drop(page, ['/fixture/keep.txt']);
  await expect(page.locator('.pending-attachments')).toContainText('keep.txt');
  if (background) await row(page, 1).locator('.nav-row').click();
  await tabAction(row(page), 'run');
  await expect(row(page, Number(background))).toHaveClass(/active/);
  if (background) {
    await expect((await openTabMenu(row(page))).locator('[data-context-item="run"]')).toHaveCount(0);
    await row(page).locator('.nav-row').click();
    await expect(page.locator('.quick-feedback')).toHaveCount(0);
    await expect((await openTabMenu(row(page))).locator('[data-context-item="run"]')).toHaveCount(0);
    await row(page).locator('.nav-row').click();
    await releaseRunReceipt(page);
  }
  if (background) await expect(page.locator('.runner-output-diagnostic')).toHaveCount(0);
  else await expect(page.locator('.runner-output-diagnostic').filter({ hasText: detail })).toBeVisible();
  await expect(draft(page)).toHaveValue('Keep this draft');
  await expect(page.locator('.pending-attachments')).toContainText('keep.txt');
  expect(await runTrace(page)).toEqual({ run: [{ operation: 'run.invoke', api_version: 1 }],
    otherRun: [], brief: [], commands: [], writes: [] });
});

test('Typed Run retains acceptance while late publication retires its initiation notice', async ({ page }) => {
  await setup(page, 1, { brief: 'accepted', runResult: 'pending' });
  await advertiseRun(page);
  await tabAction(row(page), 'run');
  await expect.poll(() => runTrace(page)).toMatchObject({ run: [{ operation: 'run.invoke', api_version: 1 }] });
  const rejectStart = disposition => page.evaluate(disposition => {
    const { run } = window.__nativeFixture.sessions.get(window.__tabMenuTarget);
    run.run.presentation_disposition = disposition;
    run.mode = 'not-started';
  }, disposition);
  await rejectStart('client_required');
  const card = page.locator('.runner-output-diagnostic').filter({ hasText: 'Run did not start' });
  await expect(card).toBeVisible();
  await rejectStart('runner_published');
  await expect(card).toHaveCount(0);
  expect((await runTrace(page)).run).toHaveLength(1);
});

async function holdRunReceipt(page) {
  await page.evaluate(() => {
    const f = window.__nativeFixture, { run, control } = f.sessions.get(window.__tabMenuTarget);
    const submit = run.submit.bind(run);
    run.submit = async request => {
      const admission = await submit(request);
      const result = control.features.results.find(r => r.id === admission.id);
      f.tabRunReceipt = structuredClone(result);
      Object.assign(result, { state: 'queued', phase: 'queued', reply: undefined });
      return admission;
    };
  });
}

async function releaseRunReceipt(page) {
  await page.evaluate(async () => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget, receipt = f.tabRunReceipt;
    Object.assign(f.sessions.get(id).control.features.results.find(r => r.id === receipt.id), receipt);
    await f.publish(id);
  });
}

const runTrace = page => page.evaluate(() => {
  const f = window.__nativeFixture, id = window.__tabMenuTarget, sessions = [...f.sessions];
  return { run: f.sessions.get(id).run.requests,
    otherRun: sessions.filter(([key]) => key !== id).flatMap(([, s]) => s.run.requests),
    brief: sessions.flatMap(([, s]) => s.briefRequests ?? []), commands: f.commands, writes: f.writes };
});

async function state(page, values) {
  await page.evaluate(async values => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
    const o = c.observation;
    if ('interrupt' in values) o.commands.find(x => x.text === '/interrupt').enabled = values.interrupt;
    if ('resume' in values) o.commands.find(x => x.text === '/resume').enabled = values.resume;
    if ('autoCommand' in values) o.commands.find(x => x.id === 'auto_resume').enabled = values.autoCommand;
    if ('exhausted' in values) o.account_exhaustion = values.exhausted;
    if ('auto' in values) o.auto_resume = values.auto;
    if ('active' in values) {
      o.execution.owned_execution_alive = values.active;
      c.activity = values.active ? 'running' : 'idle';
    }
    if ('foreground' in values) o.attention.foreground_interaction_active = values.foreground;
    if ('connection' in values) c.state = values.connection;
    if ('receipt' in values) Object.assign(c.results.find(r => !values.command || r.command === values.command),
      { state: 'accepted', phase: 'completed', ownerStatus: values.receipt }, values.result);
    await f.publish(id);
  }, values);
}

test('one timeout per observation and command while the original receipts remain open', async ({ page }) => {
  const id = await setup(page);
  await state(page, { resume: true });
  await tabAction(row(page), 'resume');
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
  const warning = page.locator('.runner-output-diagnostic').filter({ hasText: 'CONTROL_COMPLETION_TIMEOUT' });
  await state(page, { command: '/resume', receipt: null,
    result: { state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' } });
  await expect(warning).toHaveCount(1);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control, original = c.observation;
    c.observationFailure = { requestId: 823, status: 'timeout', code: 'CONTROL_COMPLETION_TIMEOUT' };
    c.observation = null;
    await f.publish(id);
    c.observation = original;
    await f.publish(id);
  }, id);
  await expect(warning).toHaveCount(2);
  await state(page, { command: '/resume', receipt: 'SUCCESS', result: { code: null } });
  await expect(warning).toHaveCount(1);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    f.sessions.get(id).control.observationFailure = null;
    await f.publish(id);
  }, id);
  await expect(warning).toHaveCount(0);
});

test('Suspended Task with recovery attention and Resume completion timeout restarts once', async ({ page }) => {
  const id = await setup(page, 2);
  await draft(page).fill('Keep this draft');
  await state(page, { resume: true });
  await tabAction(row(page), 'resume');
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
  await page.evaluate(id => {
    const { control, feature } = window.__nativeFixture.sessions.get(id);
    feature.config.current.run_mode = 'task-run';
    control.observation.execution.lifecycle_state = 'TASK_SUSPENDED';
    control.observation.attention.suspension_status = 'suspended';
    control.activity = 'attention';
  }, id);
  await state(page, { command: '/resume', receipt: null, resume: false,
    result: { state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' } });
  await tabAction(row(page), 'ready');
  await expect.poll(() => activeFixtureSession(page)).not.toBe(id);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual([id]);
  await expect(draft(page)).toHaveValue('Keep this draft');
  expect(await commandLog(page)).toEqual([{ id, command: '/resume' }]);
});

for (const status of ['disconnected', 'exited']) test(`Restart replaces a ${status} Runner`, async ({ page }) => {
  const id = await setup(page);
  if (status === 'exited') await page.evaluate(id => window.__nativeFixture.exit(id, 0), id);
  else await state(page, { connection: 'disconnected' });
  await tabAction(row(page), 'ready');
  if (status === 'disconnected') {
    const dialog = page.getByRole('dialog', { name: 'Runner restart' });
    await expect(dialog).toContainText('Restarting may interrupt');
    await dialog.getByRole('button', { name: 'Restart' }).click();
  }
  await expect.poll(() => activeFixtureSession(page)).not.toBe(id);
  await expect(row(page)).toHaveCount(1);
});

async function installDetach(page, mode, available = true, connected = true, namespace = 'project-exact') {
  return page.evaluate(async ({ mode, available, connected, namespace }) => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
    f.sessions.get(id).feature.config.current.run_mode = mode;
    c.observation.run_mode = mode;
    c.presentationGeneration = 123;
    c.runnerSessionId = 'runner-detach';
    c.features.workloadDetach = { version: 1, operations: ['workload.detach.inspect', 'workload.detach'],
      run_modes: ['task-run', 'issue-run'] };
    const selection = { run_mode: mode, workload_id: mode === 'task-run' ? 'workload-1' : 'ir-7', claim_id: 'opaque/+ claim' };
    const reference = mode === 'task-run'
      ? { version: 1, family: mode, repository_namespace: namespace, task_number: '7', task_workload_id: selection.workload_id }
      : { version: 1, family: mode, issue_run_id: selection.workload_id, created_by_runner_session_id: 'origin',
        creation_provenance_digest: 'a'.repeat(64) };
    c.features.recovery = { version: 1, operations: ['recovery.current', 'recovery.observe', 'recovery.recover'],
      connected_version: 1, eligibility_version: 1, lifecycle_version: 1,
      connected_run_modes: ['task-run', 'issue-run'], families: ['task-run', 'issue-run'] };
    const fixture = window.__detach = { calls: [], recovery: [], available, selection, reference, connected };
    const lifecycle = { reference, run_mode: mode, lifecycle_version: 1, authoritative: true,
      ownership: 'available', disposition: 'suspended', terminal: false, eligibility: 'eligible' };
    fixture.connectedResult = () => ({ connected_version: 1, run_mode: mode,
      reference_status: fixture.connected ? 'present' : 'absent', reference: fixture.connected ? reference : null,
      lifecycle: fixture.connected ? lifecycle : null });
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (operation, args) => {
      if (operation === 'runner_feature' && args.id === id && args.request.feature === 'recovery') {
        const request = args.request.request;
        fixture.recovery.push(request);
        const uncertain = request.operation === 'recovery.recover' && fixture.uncertainRecovery;
        const reply = request.operation === 'recovery.current' ? fixture.connectedResult()
          : request.operation === 'recovery.observe' ? { ...lifecycle, ...fixture.eligibility }
          : fixture.occupied ? { reference, recovery_status: 'blocked', outcome_unknown: false, code: 'RECOVERY_IN_USE',
            actual_result: 'Claim held by another Runner' }
          : { reference, run_mode: mode, recovery_status: uncertain ? 'partial' : 'recovered', outcome_unknown: !!uncertain,
            ...(uncertain && { code: 'RECOVERY_DISCOVERY_INCOMPLETE', actual_result: 'Target lookup interrupted' }) };
        if (request.operation === 'recovery.recover' && !uncertain && !fixture.delayed && !fixture.occupied) {
          fixture.connected = true;
          c.activity = 'suspended';
          fixture.publishWork?.(mode === 'task-run' ? 'task_suspension' : 'issue', 4);
          c.observation.commands.find(command => command.text === '/resume').enabled = true;
          f.notify(id, 'recovery.changed', fixture.connectedResult());
        }
        const response = { id: 5000 + fixture.recovery.length, feature: 'recovery', operation: request.operation,
          admission: 'queued', state: uncertain ? 'outcome-unknown' : fixture.occupied ? 'rejected' : 'accepted', phase: 'completed', reply };
        if (request.operation === 'recovery.recover' && fixture.delayed)
          Object.assign(response, { phase: 'queued', state: 'outcome-unknown', reply: undefined });
        c.features.results.push(response);
        await f.publish(id);
        return { state: 'submitted', id: response.id, generation: c.features.generation };
      }
      if (operation !== 'runner_feature' || args.request.feature !== 'workload_detach') return invoke(operation, args);
      const request = args.request.request;
      fixture.calls.push({ id: args.id, request });
      const response = { id: 4000 + fixture.calls.length, feature: 'workload_detach', admission: 'queued',
        operation: request.operation, state: 'queued', phase: 'queued' };
      if (request.operation === 'workload.detach.inspect') Object.assign(response, { state: 'accepted',
        phase: 'completed', reply: { available: fixture.available, outcome_unknown: false,
          ...(fixture.available ? { selection } : {}) } }, fixture.inspection);
      c.features.results.push(response);
      await f.publish(id);
      return { state: 'submitted', id: response.id, generation: c.features.generation };
    };
    await f.publish(id);
    return selection;
  }, { mode, available, connected, namespace });
}

test('Stopped supervised Task uses recovery marker while Runner processing and suspension stay distinct', async ({ page }) => {
  const id = await setup(page);
  await installDetach(page, 'task-run');
  const publish = (activity, supervised, active = false) => page.evaluate(async ({ id, activity, supervised, active }) => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.activity = activity;
    Object.assign(c.observation.execution, { lifecycle_state: 'VALIDATING', owned_execution_alive: false,
      task_phase_active: active, task_authority_retained: true, recovery_supervision_active: supervised });
    await f.publish(id);
  }, { id, activity, supervised, active });
  const marker = row(page).locator('.status-dot');
  await publish('running', false, true);
  await expect(marker).toHaveClass(/running/);
  await publish('suspended', true);
  await expect(marker).toHaveAccessibleName('Recovery required');
  expect(await marker.evaluate(node => node.getAnimations({ subtree: true }).length)).toBe(0);
  await publish('attention', true);
  await expect(marker).toHaveClass(/attention/);
  await publish('running', true);
  await expect(marker).toHaveClass(/running/);
  await publish('suspended', false);
  await expect(marker).toHaveAccessibleName('Suspended');
});

test('Authenticated unavailable detach decisions hide the action and diagnostic payload', async ({ page }) => {
  const id = await setup(page);
  await installDetach(page, 'task-run');
  for (const [index, code] of ['TASK_STARTING', 'DETACH_OPERATION_ACTIVE'].entries()) {
    await page.evaluate(async ({ id, code }) => {
      const f = window.__nativeFixture;
      window.__detach.inspection = { code, reply: { available: false, outcome_unknown: false,
        actual_result: 'blocked by ' + code, recommended_next_action: 'action for ' + code } };
      f.sessions.get(id).control.presentationGeneration++;
      await f.publish(id);
    }, { id, code });
    const menu = await openTabMenu(row(page));
    await expect.poll(() => page.evaluate(() => window.__detach.calls.length)).toBe(index + 1);
    await expect(menu.locator('[data-context-item="detach"]')).toHaveCount(0);
    await expect(menu).not.toContainText(code);
    await expect(menu.locator('[data-context-item="retryDetach"]')).toHaveCount(0);
    await menu.press('Escape');
  }
});

test('Pending inspection hides detach and dismissal cannot reopen a menu', async ({ page }) => {
  const id = await setup(page);
  await installDetach(page, 'task-run');
  await page.evaluate(() => { window.__detach.inspection = { state: 'queued', phase: 'queued' }; });
  const menu = await openTabMenu(row(page));
  const action = menu.locator('[data-context-item="detach"]');
  await expect.poll(() => page.evaluate(() => window.__detach.calls.length)).toBe(1);
  await expect(action).toHaveCount(0);
  await menu.press('Escape');
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    Object.assign(c.features.results.find(r => r.operation === 'workload.detach.inspect'),
      { phase: 'completed', state: 'accepted' });
    await f.publish(id);
  }, id);
  await expect(menu).toHaveCount(0);
  await openTabMenu(row(page));
  await expect(action).toHaveText('Detach Workload');
  await expect(action.locator('.hub-context-menu-detail')).toHaveCount(0);
  await expect(action).toHaveCSS('white-space', 'nowrap');
  await action.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Detach Workload' })).toBeVisible();
  await dialog.getByRole('button', { name: 'No', exact: true }).click();
  expect(await page.evaluate(() => window.__detach.calls.length)).toBe(1);
});

test('Failed inspection retries explicitly and uncertain Task requires confirmation with the original claim', async ({ page }) => {
  await setup(page);
  const selection = await installDetach(page, 'task-run');
  await page.evaluate(() => { window.__detach.inspection = { state: 'failure', code: 'DETACH_INSPECTION_FAILED',
    reply: { actual_result: 'store offline', recommended_next_action: 'restore access' } }; });
  const menu = await openTabMenu(row(page));
  const action = menu.locator('[data-context-item="detach"]');
  await expect(menu.getByText('Retry detach inspection')).toBeVisible();
  await expect(action).toHaveCount(0);
  await expect(menu).not.toContainText(/store offline|restore access|DETACH_INSPECTION_FAILED/);
  await page.evaluate(() => { window.__detach.inspection = { reply: {
    available: true, outcome_unknown: true, selection: window.__detach.selection } }; });
  await menu.getByText('Retry detach inspection').click();
  await expect(action).toHaveText('Reconcile previous detach');
  await action.click();
  const calls = () => page.evaluate(() => window.__detach.calls.map(x => x.request));
  expect((await calls()).every(x => x.operation === 'workload.detach.inspect')).toBe(true);
  await page.getByRole('dialog').getByRole('button', { name: 'Reconcile previous detach' }).click();
  await expect.poll(async () => (await calls()).at(-1)).toMatchObject({ operation: 'workload.detach', selection });
});

test('Connection replacement during inspection discards the late decision', async ({ page }) => {
  const id = await setup(page);
  await installDetach(page, 'task-run');
  await page.evaluate(() => { window.__detach.inspection = { state: 'queued', phase: 'queued' }; });
  const menu = await openTabMenu(row(page));
  const item = menu.locator('[data-context-item="detach"]');
  await expect.poll(() => page.evaluate(() => window.__detach.calls.length)).toBe(1);
  await expect(item).toHaveCount(0);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    window.__detach.inspection = { code: 'DETACH_OPERATION_ACTIVE', reply: { available: false, outcome_unknown: false } };
    c.presentationGeneration++;
    await f.publish(id);
  }, id);
  await expect.poll(() => page.evaluate(() => window.__detach.calls.length)).toBe(2);
  await expect(item).toHaveCount(0);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    Object.assign(c.features.results.find(r => r.operation === 'workload.detach.inspect'),
      { state: 'accepted', phase: 'completed' });
    await f.publish(id);
  }, id);
  await expect(item).toHaveCount(0);
  await expect(menu).not.toContainText('DETACH_OPERATION_ACTIVE');
  expect(await page.evaluate(() => window.__detach.calls.length)).toBe(2);
});

test('Claim replacement during confirmation prevents detach', async ({ page }) => {
  await setup(page);
  await installDetach(page, 'task-run');
  await tabAction(row(page), 'detach');
  await page.evaluate(() => { window.__detach.selection.claim_id = 'replacement'; });
  await page.getByRole('dialog').getByRole('button', { name: 'Detach Workload' }).click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Reopen the tab menu');
  expect(await page.evaluate(() => window.__detach.calls.map(x => x.request.operation)))
    .toEqual(['workload.detach.inspect', 'workload.detach.inspect']);
});

async function advertiseTaskActions(page, suspended) {
  await page.evaluate(async suspended => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.activity = suspended ? 'suspended' : 'idle';
    c.observation.commands.push(...['finalize', 'settle'].map((id, i) =>
      ({ id, text: '/' + id, visible: true, enabled: suspended !== Boolean(i), children: [], aliases: [] })));
    await f.publish(id);
  }, suspended);
}

async function approveFixture(page, override = {}) {
  await page.evaluate(async override => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget, c = f.sessions.get(id).control;
    const operations = ['workload.finalize.inspect', 'workload.finalize'];
    c.features.workloadActions = { version: 1, operations };
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const calls = window.finalizeCalls = [];
    bridge.invoke = async (op, args) => {
      if (op !== 'runner_feature' || args.id !== id || args.request.feature !== 'workload_actions') return invoke(op, args);
      const request = args.request.request;
      calls.push(request);
      const selection = { session_id: c.runnerSessionId, task_number: '7', task_workload_id: 'workload-1',
        evidence: 'one-time', ...override };
      if (calls.length === 1 && window.replaceDuringInspection) {
        c.presentationGeneration++;
        c.runnerSessionId = 'replacement';
      }
      const result = { id: 8000 + calls.length, feature: 'workload_actions', operation: request.operation,
        ...(request.operation === operations[0] ? { phase: 'completed', state: 'accepted', reply: { selection } }
          : { phase: 'queued', state: 'queued' }) };
      c.features.results.push(result);
      await f.publish(id);
      return { state: 'submitted', id: result.id, generation: c.features.generation };
    };
    await f.publish(id);
  }, override);
}

async function confirmFinalize(page) {
  await page.getByRole('dialog', { name: 'End and publish this Task?' })
    .getByRole('button', { name: 'Finalize', exact: true }).click();
}

test('Korean Finalize shows the connected Task and cancels without inspection', async ({ page }) => {
  const id = await setup(page, 2);
  await page.evaluate(id => {
    const config = window.__nativeFixture.sessions.get(id).feature.config;
    config.targets.push({ id: 'project:MultiTest', owner: 'Project', project: 'MultiTest' });
    config.current.target = 'project:MultiTest';
  }, id);
  await installDetach(page, 'task-run', true, true, 'project-4ecd3c743d358a86e6a380e6');
  await advertiseTaskActions(page, true);
  await approveFixture(page);
  await draft(page).fill('Keep this');
  await drop(page, ['/fixture/keep.txt']);
  await row(page, 1).locator('.nav-row').click();
  await page.evaluate(async () => {
    const { i18n } = await import('/src/hub/i18n.ts');
    await i18n.changeLanguage('ko');
  });
  const menu = await openTabMenu(row(page));
  const item = menu.locator('[data-context-item="finalize"]');
  await expect(item).toHaveAccessibleName(/^게시(?:\s|$)/);
  await item.click();
  const dialog = page.getByRole('dialog', { name: '작업을 종결하고 게시하시겠습니까?', exact: true });
  await expect(dialog.locator('dt')).toHaveText(['대상 러너', '대상 작업']);
  await expect(dialog.locator('dd')).toHaveText(['Runner 1', 'MultiTest #7']);
  await expect(dialog.locator('p')).toHaveText([
    '미완료 작업과 검증되지 않은 변경 사항이 그대로 커밋·게시될 수 있습니다.',
    '작업을 종결하면 다시 재개할 수 없습니다.',
  ]);
  await expect(dialog.getByRole('button')).toHaveText(['취소', '게시']);
  const cancel = dialog.getByRole('button', { name: '취소' });
  await expect(cancel).toBeFocused();
  expect(await dialog.evaluate(el => {
    const [first, second] = [...el.querySelectorAll('p')].map(p => p.getBoundingClientRect());
    return first.height > 0 && first.bottom < second.top && second.height > 0
      && second.bottom < el.querySelector('button').getBoundingClientRect().top
      && el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight;
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await tabAction(row(page), 'finalize');
  await cancel.click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.finalizeCalls)).toEqual([]);
  await expect(draft(page)).toHaveValue('Keep this');
  await expect(page.locator('.pending-attachments')).toContainText('keep.txt');
});

for (const [namespace, label] of [
  ['workspace-agent-workspace', 'agent-workspace #7'],
  ['project-000000000000000000000000', '#7'],
]) test(`Finalize resolves ${namespace} independently of the configured project`, async ({ page }) => {
  const id = await setup(page);
  await page.evaluate(id => {
    const config = window.__nativeFixture.sessions.get(id).feature.config;
    config.current.target = config.targets.find(target => target.owner === 'Project').id;
  }, id);
  await installDetach(page, 'task-run', true, true, namespace);
  await advertiseTaskActions(page, true);
  await approveFixture(page);
  await tabAction(row(page), 'finalize');
  await expect(page.getByRole('dialog').locator('dd').last()).toHaveText(label);
  await confirmFinalize(page);
  await expect.poll(() => page.evaluate(() => window.finalizeCalls.map(call => call.operation)))
    .toEqual(['workload.finalize.inspect', 'workload.finalize']);
});

test('Finalize discards confirmation when the connected workload changes at the same Task number', async ({ page }) => {
  const id = await setup(page);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await approveFixture(page);
  await tabAction(row(page), 'finalize');
  await page.evaluate(id => {
    window.__detach.reference.task_workload_id = 'replacement';
    window.__nativeFixture.notify(id, 'recovery.changed', window.__detach.connectedResult());
  }, id);
  await confirmFinalize(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.finalizeCalls)).toEqual([]);
});

test('Runner tab menu Finalize approves once and preserves the suspended Runner draft', async ({ page }) => {
  const id = await setup(page, 2), target = row(page);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await approveFixture(page);
  await draft(page).fill('Unsent Task instruction');
  await drop(page, ['/fixture/keep.txt']);
  await row(page, 1).locator('.nav-row').click();
  await tabAction(target, 'finalize');
  await expect(target.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => window.finalizeCalls)).toEqual([]);
  await confirmFinalize(page);
  const fields = { api_version: 1, connection_generation: 123 };
  await expect.poll(() => page.evaluate(() => window.finalizeCalls)).toEqual([
    { ...fields, operation: 'workload.finalize.inspect' },
    { ...fields, operation: 'workload.finalize', approved: true, selection: { session_id: 'runner-detach',
      task_number: '7', task_workload_id: 'workload-1', evidence: 'one-time' } },
  ]);
  const menu = await openTabMenu(target);
  await expect(menu.locator('[data-context-item="finalize"]')).toHaveCount(0);
  expect(await commandLog(page)).toEqual([]);
  await expect(page.getByRole('textbox', { name: 'Send response', exact: true })).toHaveCount(0);
  await expect(page.locator('.runner-output-diagnostic')).toHaveCount(0);
  await expect(draft(page)).toHaveValue('Unsent Task instruction');
  await expect(page.locator('.pending-attachments')).toContainText('keep.txt');
});

test('7374 resume failure yields to approved Finalize and cleanup survives observation delay', async ({ page }) => {
  const id = await setup(page);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await approveFixture(page);
  await state(page, { resume: true });
  await tabAction(row(page), 'resume');
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
  const code = 'COMPLETION_ACCEPTANCE_VALIDATOR_NOT_CURRENT';
  await state(page, { command: '/resume', receipt: 'FAILURE', result: { state: 'failure', code } });
  const card = text => page.locator('.runner-output-diagnostic').filter({ hasText: text });
  await expect(card(code)).toBeVisible();
  await tabAction(row(page), 'finalize');
  await confirmFinalize(page);
  await expect.poll(() => page.evaluate(() => window.finalizeCalls.length)).toBe(2);
  await expect(card(code)).toHaveCount(0);
  const marker = row(page).locator('.status-dot');
  const transition = phase => page.evaluate(async ({ id, phase }) => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.activity = phase === 'resolver' ? 'running' : 'idle';
    c.activityCurrent = true;
    c.unverified = phase === 'timeout';
    c.observationFailure = c.unverified
      ? { requestId: 216, status: 'timeout', code: 'CONTROL_COMPLETION_TIMEOUT' } : null;
    c.observation.task_operations = [{ kind: 'finalize', operation_id: 'original', task_number: '7',
      task_workload_id: 'workload-1', outcome: phase === 'done' ? 'succeeded' : 'pending',
      ...(phase === 'publication' && { published_revision: 'abc', delegated_settlement: true }) }];
    await f.publish(id);
  }, { id, phase });
  for (const phase of ['resolver', 'timeout', 'gap', 'publication']) {
    await transition(phase);
    await expect(marker).toHaveAccessibleName('Running');
    await expect(card('CONTROL_COMPLETION_TIMEOUT')).toHaveCount(phase === 'timeout' ? 1 : 0);
  }
  const menu = await openTabMenu(row(page));
  await expect(menu.getByRole('menuitem', { name: 'Schedule Restart', exact: true })).toBeVisible();
  await transition('done');
  await expect(marker).toHaveAccessibleName('Verified idle');
  await expect(menu.getByRole('menuitem', { name: 'Restart', exact: true })).toBeVisible();
  await expect(card(code)).toHaveCount(0);
});

test('Separate Finalize failures retain each release diagnostic once', async ({ page }) => {
  const id = await setup(page, 1, { captureHubLog: true });
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await approveFixture(page);
  const code = 'TASK_TERMINATION_AUTHORITY_RELEASE_FAILED';
  const cards = page.locator('.runner-output-diagnostic').filter({ hasText: code });
  for (const n of [1, 2]) {
    await tabAction(row(page), 'finalize');
    await confirmFinalize(page);
    await expect.poll(() => page.evaluate(() => window.finalizeCalls.length)).toBe(n * 2);
    await page.evaluate(async ({ id, code, n }) => {
      const f = window.__nativeFixture, c = f.sessions.get(id).control;
      Object.assign(c.features.results.filter(r => r.operation === 'workload.finalize').at(-1),
        { phase: 'completed', state: n === 1 ? 'failure' : 'accepted', code: n === 1 ? code : null, reply: {
          task_operation: { operation_id: 'release-' + n, kind: 'finalize', outcome: 'retained', failure_code: code },
          failed_step: 'release', expected_result: 'released',
          actual_result: 'retained-' + n, recommended_next_action: 'inspect status',
          secondary_diagnostics: [{ child_code: 'BROWSER_CLEANUP_UNCONFIRMED' }] } });
      await f.publish(id);
      await f.publish(id);
    }, { id, code, n });
    await expect(cards).toHaveCount(n);
    await expect(cards.filter({ hasText: 'retained-' + n })).toContainText('BROWSER_CLEANUP_UNCONFIRMED');
    await expect.poll(() => page.evaluate(code => window.__nativeFixture.logRecords
      .filter(record => record.operation === 'workload.finalize' && record.code === code).length, code)).toBe(n);
  }
  await expect(page.getByText(/Instruction was not accepted/)).toHaveCount(0);
});

test('Finalize stale approval requires a new action and uncertain delivery only refreshes', async ({ page }) => {
  const id = await setup(page, 1);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await approveFixture(page);
  const settle = changes => page.evaluate(async ({ id, changes }) => {
    const f = window.__nativeFixture;
    const receipt = f.sessions.get(id).control.features.results.filter(r => r.operation === 'workload.finalize').at(-1);
    Object.assign(receipt, changes);
    await f.publish(id);
  }, { id, changes });
  const calls = () => page.evaluate(() => window.finalizeCalls.map(r => r.operation));
  await tabAction(row(page), 'finalize');
  await confirmFinalize(page);
  const pair = ['workload.finalize.inspect', 'workload.finalize'];
  await expect.poll(calls).toEqual(pair);
  await settle({ phase: 'completed', state: 'rejected', code: 'TASK_TERMINATION_APPROVAL_STALE' });
  const menu = await openTabMenu(row(page));
  await expect(menu.locator('[data-context-item="finalize"]')).toBeVisible();
  expect(await calls()).toEqual(pair);
  await menu.locator('[data-context-item="finalize"]').click();
  await confirmFinalize(page);
  await expect.poll(calls).toEqual([...pair, ...pair]);
  const reads = () => page.evaluate(() => window.__nativeFixture.observationReads.length);
  const before = await reads();
  await settle({ state: 'outcome-unknown', code: 'CONTROL_COMPLETION_TIMEOUT' });
  await expect.poll(reads).toBeGreaterThan(before);
  const unknown = page.getByText(/Runner receipt unavailable/);
  await expect(unknown.first()).toBeVisible();
  await settle({ phase: 'completed', state: 'accepted', reply: { task_operation: {
    kind: 'finalize', operation_id: 'late', outcome: 'succeeded', published_revision: 'late-publication',
  } } });
  await expect(unknown).toHaveCount(0);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('TASK_TERMINATION_APPROVAL_STALE');
  expect(await calls()).toEqual([...pair, ...pair]);
});

test('Finalize never executes an inspection from a replaced connection', async ({ page }) => {
  await setup(page, 1);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await approveFixture(page);
  await page.evaluate(() => { window.replaceDuringInspection = true; });
  await tabAction(row(page), 'finalize');
  await confirmFinalize(page);
  await expect.poll(() => page.evaluate(() => window.finalizeCalls.length)).toBe(1);
  await expect(await openTabMenu(row(page))).toBeVisible();
  expect(await page.evaluate(() => window.finalizeCalls.length)).toBe(1);
  expect(await commandLog(page)).toEqual([]);
});

test('Finalize requires both capabilities and rejects mismatched inspection', async ({ page }) => {
  await setup(page, 1);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  const menu = await openTabMenu(row(page));
  await expect(menu.locator('[data-context-item="finalize"]')).toHaveCount(0);
  await approveFixture(page, { task_number: '8' });
  const item = menu.locator('[data-context-item="finalize"]');
  await expect(item).toContainText('cannot be undone');
  await item.click();
  await confirmFinalize(page);
  await expect.poll(() => page.evaluate(() => window.finalizeCalls.length)).toBe(1);
  await expect((await openTabMenu(row(page))).locator('[data-context-item="finalize"]')).toBeVisible();
  expect(await page.evaluate(() => window.finalizeCalls.length)).toBe(1);
  expect(await commandLog(page)).toEqual([]);
});

async function completeTaskDetach(page) {
  await page.evaluate(async () => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
    const fixture = window.__detach;
    fixture.connected = false;
    c.activity = 'idle';
    Object.assign(c.features.results.find(r => r.operation === 'workload.detach'), {
      state: 'accepted', phase: 'completed', reply: { selection: fixture.selection, detach_status: 'detached',
        owner_status: 'SUCCESS', outcome_unknown: false },
    });
    f.notify(id, 'recovery.changed', fixture.connectedResult());
    await f.publish(id);
  });
}

const detachedTask = page => page.evaluate(() =>
  JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].detachedRecovery);

async function installSettlement(page, holdDiscovery = false) {
  await page.evaluate(async holdDiscovery => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget, c = f.sessions.get(id).control;
    const project = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].detachedRecovery.project
      ?? { owner: 'Project', project: 'Original' };
    const scope = { kind: 'task-run', project };
    const fields = { api_version: 1, selection: { candidate_id: '/fixture/origin@workload-1', evidence: 'a'.repeat(64) }, project };
    const workload = { kind: 'task-run', identity: '7', target_folder: project.project, role_id: '', run_id: '' };
    const row = { eligible: true, workload, origin: project,
      delivery: { operation: 'workload.settle', fields } };
    const decoy = structuredClone(row);
    decoy.delivery.fields.selection.candidate_id = '/fixture/decoy@other-workload-1';
    c.features.workloadActions = { version: 1, operations: ['workload.settle'] };
    window.__settle = { reads: [], requests: [], openings: [], updates: [], scope, fields, row };
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'workload_management_open') {
        window.__settle.openings.push(args);
        return;
      }
      if (command === 'plugin:event|emit_to' && args.event === 'workload-action-update')
        window.__settle.updates.push(args.payload);
      if (command === 'workload_management_submit') {
        window.__settle.reads.push({ method: args.method, params: args.params, root: args.root });
        const result = holdDiscovery ? await new Promise((resolve, reject) => {
          window.__settle.release = reason => reason === 'error' ? reject(new Error('Resolution failed'))
            : resolve({ rows: reason === 'ambiguous' ? [row, structuredClone(row)] : [decoy, row],
              complete: reason !== 'incomplete' });
        }) : { rows: [decoy, row], complete: true };
        return { response: { outcome: 'success', result } };
      }
      if (command !== 'runner_feature' || args.request.feature !== 'workload_actions') return invoke(command, args);
      const requestId = 6000 + window.__settle.requests.push(args);
      const target = f.sessions.get(args.id).control;
      const transmission = window.__settle.sending ? { state: 'sending', phase: null, admission: 'unconfirmed' }
        : { state: 'queued', phase: 'queued', admission: 'queued' };
      target.features.results.push({ id: requestId, feature: 'workload_actions', operation: 'workload.settle', ...transmission });
      await f.publish(args.id);
      return { state: 'submitted', id: requestId, generation: target.features.generation };
    };
    await f.publish(id);
  }, holdDiscovery);
}

async function detachProjectTask(page, prepare = false) {
  await setup(page, 2);
  await installDetach(page, 'task-run');
  await page.evaluate(async () => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture;
    const config = f.sessions.get(id).feature.config;
    config.current.target = config.targets.find(target => target.owner === 'Project').id;
    await f.publish(id);
    f.notify(id, 'recovery.changed', window.__detach.connectedResult());
  });
  await advertiseTaskActions(page, true);
  await tabAction(row(page), 'detach');
  await page.getByRole('dialog').getByRole('button', { name: 'Detach Workload' }).click();
  await expect.poll(() => page.evaluate(() => window.__detach.calls.length)).toBe(3);
  if (prepare) await installSettlement(page, true);
  await completeTaskDetach(page);
  await expect.poll(() => detachedTask(page)).toMatchObject({ state: 'detached' });
  await expect(page.locator('.quick-feedback')).toHaveCount(0);
}

test('dismissed manual recovery stays dismissed through observation timeout and late rejection', async ({ page }) => {
  await detachProjectTask(page);
  await page.evaluate(() => { window.__detach.delayed = true; });
  await tabAction(row(page), 'recoverLast');
  const warning = page.locator('.runner-output-diagnostic').filter({ hasText: 'Recovery outcome is unknown' });
  await warning.locator('.runner-status-toggle').click();
  await warning.locator('.runner-status-dismiss').click();
  await page.evaluate(async () => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget, c = f.sessions.get(id).control;
    c.observationFailure = { requestId: 501, status: 'timeout', code: 'CONTROL_COMPLETION_TIMEOUT' };
    await f.publish(id);
    Object.assign(c.features.results.find(r => r.operation === 'recovery.recover'), {
      phase: 'completed', state: 'rejected', reply: { reference: window.__detach.reference,
        recovery_status: 'blocked', outcome_unknown: false, code: 'RECOVERY_IN_USE' },
    });
    await f.publish(id);
  });
  await expect.poll(async () => (await detachedTask(page))?.state).toBe('detached');
  await expect(warning).toHaveCount(0);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('CONTROL_COMPLETION_TIMEOUT');
});

test('A late Task recovery receipt settles once without a second recovery or reconnect', async ({ page }) => {
  await detachProjectTask(page);
  await page.evaluate(() => { window.__detach.delayed = true; });
  await tabAction(row(page), 'recoverLast');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Recovery outcome is unknown');
  const menu = await openTabMenu(row(page));
  await expect(menu.locator('[data-context-item="recoverLast"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
    const { reference } = window.__detach;
    Object.assign(c.features.results.find(r => r.operation === 'recovery.recover'), {
      phase: 'completed', state: 'accepted',
      reply: { reference, run_mode: reference.family, recovery_status: 'recovered', outcome_unknown: false },
    });
    c.activity = 'suspended';
    await f.publish(id);
  });
  await expect.poll(() => detachedTask(page)).toBeUndefined();
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Recovery outcome is unknown' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__detach.recovery.filter(r => r.operation === 'recovery.recover'))).toHaveLength(1);
  await expect(row(page).locator('.status-dot.suspended')).toBeVisible();
});

async function requireAdoptionConfirmation(page) {
  await page.evaluate(async () => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget, c = f.sessions.get(id).control;
    c.features.recovery.operations.push('recovery.adopt');
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (op, args) => {
      if (op !== 'runner_feature' || args.id !== id) return invoke(op, args);
      const { feature, request } = args.request, { operation } = request;
      if (operation !== 'recovery.adopt') return invoke(op, args);
      const item = { id: 9500 + c.features.results.length, feature, operation, admission: 'queued',
        state: 'pending-interaction', phase: 'awaiting_interaction' };
      window.__detach.recovery.push(request);
      f.emit(id, 'Confirm exact recovery. 2 Decline adoption\r\n');
      c.features.results.push(item);
      await f.publish(id);
      return { state: 'submitted', id: item.id, generation: c.features.generation };
    };
    await f.publish(id);
  });
}

test('Manual Task adoption binds the original project and keeps the candidate on cancellation', async ({ page }) => {
  await detachProjectTask(page);
  const original = await detachedTask(page);
  await requireAdoptionConfirmation(page);
  await tabAction(row(page), 'recoverLast');
  await expect(page.locator('.xterm-rows')).toContainText('Decline adoption');
  const reply = page.getByRole('textbox', { name: 'Send response' });
  await expect(reply).toBeEditable();
  expect(await page.evaluate(() => window.__detach.recovery.filter(r => r.operation === 'recovery.adopt')))
    .toEqual([expect.objectContaining({ project: original.project, reference: original.reference, connection_generation: 123 })]);
  await reply.fill('2');
  await reply.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.map(w =>
    [w.id === window.__tabMenuTarget, new TextDecoder().decode(new Uint8Array(w.bytes))])))
    .toEqual([[true, '\x1b[0;0;50;1;0;1_']]);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget, c = f.sessions.get(id).control;
    Object.assign(c.features.results.find(r => r.operation === 'recovery.adopt'), {
      state: 'rejected', phase: 'completed', reply: { recovery_status: 'cancelled',
        reference: window.__detach.reference, outcome_unknown: false } });
    await f.publish(id);
  });
  await expect(reply).toHaveCount(0);
  await expect.poll(() => detachedTask(page)).toEqual(original);
});

const exactResolution = page => page.evaluate(() => {
  const { scope, row } = window.__settle;
  return { method: 'workload.actions.resolve', params: { scope, action: 'settle', workload: row.workload },
    root: '/fixture/install' };
});

test('Settle shares detach resolution, blocks repeated clicks and follows the originating Runner', async ({ page }) => {
  await detachProjectTask(page, true);
  const reads = () => page.evaluate(() => window.__settle.reads.length);
  await expect.poll(reads).toBe(1);
  await row(page, 1).locator('.nav-row').click();
  await tabAction(row(page), 'settle');
  const activity = page.locator('.hub-activity');
  await expect(activity).toContainText('Preparing settlement');
  await expect(row(page).locator('.status-dot.starting')).toBeVisible();
  await expect((await openTabMenu(row(page))).locator('[data-context-item="settle"]')).toHaveCount(0);
  await page.getByRole('menu').press('Escape');
  await row(page, 1).locator('.nav-row').click();
  await expect(activity).not.toContainText('Preparing settlement');
  await page.evaluate(() => { window.__settle.sending = true; window.__settle.release(); });
  await row(page).locator('.nav-row').click();
  await expect(activity).toContainText('Sending settlement request');
  expect(await page.evaluate(() => window.__settle.reads)).toEqual([await exactResolution(page)]);
  expect(await page.evaluate(() => window.__settle.requests.length)).toBe(1);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget;
    const request = f.sessions.get(id).control.features.results.find(r => r.operation === 'workload.settle');
    Object.assign(request, { state: 'queued', phase: 'queued', admission: 'queued' });
    await f.publish(id);
  });
  await expect(activity).toBeEmpty();
  await state(page, { active: true });
  await expect(row(page).locator('.status-dot.running')).toBeVisible();
  await expect(activity).toBeEmpty();
  await expect(page.locator('.runner-output-status')).toHaveCount(0);
});

test('Settle separates concurrent Tasks, Target folders and authenticated generations', async ({ page }) => {
  await detachProjectTask(page);
  await installSettlement(page);
  const reads = await page.evaluate(async () => {
    const { settlementCandidate } = await import('/src/hub/workloadManagement.ts');
    const { detachedRecovery: detached } = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0];
    const connection = { id: 'tab', generation: 1, runnerSessionId: 'session', connectionGeneration: 1 };
    const resolve = (record, auth = connection) => settlementCandidate(record, auth, '/fixture/install');
    const other = { ...detached, reference: { ...detached.reference, task_number: '8' } };
    await Promise.all([resolve(detached), resolve(detached), resolve(other)]);
    await resolve(detached);
    await resolve(detached, { ...connection, connectionGeneration: 2 });
    await resolve({ ...detached, project: { owner: 'Workspace', project: 'agent-workspace' } });
    await resolve({ ...detached, project: { owner: 'Project', project: 'Org/Nested' } });
    return window.__settle.reads.map(({ method, params: { workload } }) =>
      [method, workload.identity, workload.target_folder]);
  });
  const { project } = (await detachedTask(page)).project;
  expect(reads).toEqual([['7', project], ['8', project], ['7', project], ['7', 'workspace-agent-workspace'],
    ['7', 'project-51642c5697961f89e2715958']].map(row => ['workload.actions.resolve', ...row]));
});

test('Settle discards unavailable evidence and waits for a fresh explicit click', async ({ page }) => {
  await detachProjectTask(page, true);
  await expect.poll(() => page.evaluate(() => window.__settle.reads.length)).toBe(1);
  await page.evaluate(() => window.__settle.release());
  await tabAction(row(page), 'settle');
  await expect.poll(() => page.evaluate(() => window.__settle.requests.length)).toBe(1);
  await expect(page.locator('.hub-activity')).toBeEmpty();
  await page.evaluate(async () => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
    Object.assign(c.features.results.at(-1), { state: 'rejected', phase: 'completed',
      code: 'TASK_SETTLEMENT_SELECTION_UNAVAILABLE' });
    await f.publish(id);
  });
  await expect(page.locator('.runner-output-diagnostic')).toContainText('TASK_SETTLEMENT_SELECTION_UNAVAILABLE');
  expect(await page.evaluate(() => window.__settle.reads.length)).toBe(1);
  await tabAction(row(page), 'settle');
  await expect(page.locator('.hub-activity')).toContainText('Preparing settlement');
  expect(await page.evaluate(() => window.__settle.reads.length)).toBe(2);
  await page.evaluate(() => window.__settle.release('ambiguous'));
  await expect.poll(() => page.evaluate(() => window.__settle.openings.length)).toBe(1);
  expect(await page.evaluate(() => window.__settle.requests.length)).toBe(1);
});

test('Settle retires preparation when its connection disappears during discovery', async ({ page }) => {
  await detachProjectTask(page, true);
  await tabAction(row(page), 'settle');
  await expect(page.locator('.hub-activity')).toContainText('Preparing settlement');
  await state(page, { connection: 'disconnected' });
  await expect(page.locator('.hub-activity')).not.toContainText('Preparing settlement');
  await page.evaluate(() => window.__settle.release());
  await expect(row(page).locator('.status-dot.idle')).toBeVisible();
  expect(await page.evaluate(() => window.__settle.requests)).toEqual([]);
});

for (const reason of ['ambiguous', 'incomplete', 'error']) test('Settle stops preparation on ' + reason + ' resolution', async ({ page }) => {
  await detachProjectTask(page, true);
  await tabAction(row(page), 'settle');
  await expect(page.locator('.hub-activity')).toContainText('Preparing settlement');
  await page.evaluate(reason => window.__settle.release(reason), reason);
  await expect.poll(() => page.evaluate(() => window.__settle.openings.length)).toBe(1);
  await expect(page.locator('.hub-activity')).not.toContainText('Preparing settlement');
  expect(await page.evaluate(() => window.__settle.requests)).toEqual([]);
  expect(await detachedTask(page)).toMatchObject({ state: 'detached' });
});

test('Runner tab menu Settle retries the exact restored detached Task and retires it on success', async ({ page }) => {
  await detachProjectTask(page);
  await page.reload();
  await row(page).locator('.nav-row').click();
  const id = await activeFixtureSession(page);
  await page.evaluate(id => { window.__tabMenuTarget = id; }, id);
  await installDetach(page, 'task-run', false, false);
  await advertiseTaskActions(page, false);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    delete f.sessions.get(id).control.features.workloadActions;
    await f.publish(id);
  }, id);
  const unavailable = await openTabMenu(row(page));
  await expect(unavailable).toBeVisible();
  await expect(unavailable.locator('[data-context-item="settle"]')).toHaveCount(0);
  await unavailable.press('Escape');
  await installSettlement(page);
  await draft(page).fill('Keep the restored tab draft');
  await drop(page, ['/fixture/keep.txt']);
  const expected = await page.evaluate(id => {
    const { fields } = window.__settle;
    return { id, epoch: 1, request: { feature: 'workload_actions', request: { ...fields, operation: 'workload.settle' } } };
  }, id);
  const resolution = await exactResolution(page);
  const trace = () => page.evaluate(() => ({ requests: window.__settle.requests, reads: window.__settle.reads }));
  await expect((await openTabMenu(row(page))).locator('[data-context-item="settle"]')).toBeVisible();
  expect(await trace()).toEqual({ requests: [], reads: [] });
  await page.getByRole('menu').press('Escape');
  const timeoutNotice = page.locator('.runner-output-diagnostic').filter({ hasText: 'CONTROL_COMPLETION_TIMEOUT' });
  for (const success of [false, true]) {
    await row(page, 1).locator('.nav-row').click();
    await tabAction(row(page), 'settle');
    await expect(row(page).locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    const count = success ? 2 : 1;
    await expect.poll(trace).toEqual({ requests: Array(count).fill(expected), reads: [resolution] });
    if (success) {
      await page.evaluate(async () => {
        const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
        Object.assign(c.features.results.at(-1), { state: 'outcome-unknown', code: 'CONTROL_COMPLETION_TIMEOUT' });
        await f.publish(id);
      });
      await expect(timeoutNotice).toBeVisible();
      await expect(timeoutNotice).toContainText('Delivery outcome unknown: CONTROL_COMPLETION_TIMEOUT');
      await expect(page.locator('.hub-activity')).not.toContainText('Sending settlement request');
      await expect((await openTabMenu(row(page))).locator('[data-context-item="settle"]')).toHaveCount(0);
      await page.getByRole('menu').press('Escape');
    }
    await page.evaluate(async success => {
      const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
      const result = c.features.results.filter(r => r.operation === 'workload.settle').at(-1);
      Object.assign(result, { phase: 'completed', state: success ? 'accepted' : 'rejected', code: success ? null : 'TASK_REJECTED',
        reply: { selection: window.__settle.fields.selection, outcome: success ? 'success' : 'failure',
          outcome_unknown: false, worktree_absent: success } });
      await f.publish(id);
    }, success);
    if (!success) await expect(page.locator('.runner-output-diagnostic')).toContainText('TASK_REJECTED');
    await expect(page.locator('.hub-activity')).not.toContainText('Sending settlement request');
    await expect(draft(page)).toHaveValue('Keep the restored tab draft');
    await expect(page.locator('.pending-attachments')).toContainText('keep.txt');
  }
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].detachedRecovery)).toBeUndefined();
  await expect(timeoutNotice).toHaveCount(0);
  await expect((await openTabMenu(row(page))).locator('[data-context-item="settle"]')).toHaveCount(0);
  expect(await commandLog(page)).toEqual([]);
});

const scrollbarTest = test.extend({ launchOptions: [{ ignoreDefaultArgs: ['--hide-scrollbars'] }, { scope: 'worker' }] });
scrollbarTest('Runner tab menu Settle uses Workload Management selection and terminal cancellation preserves the detached Task', async ({ page }) => {
  const id = await setup(page);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await tabAction(row(page), 'detach');
  await page.getByRole('dialog').getByRole('button', { name: 'Detach Workload' }).click();
  await expect.poll(() => page.evaluate(() => window.__detach.calls.length)).toBe(3);
  await completeTaskDetach(page);
  await expect.poll(() => detachedTask(page)).toMatchObject({ state: 'detached' });
  await installSettlement(page);
  await draft(page).fill('Work after cancelling settlement');
  await tabAction(row(page), 'settle');
  const openings = () => page.evaluate(() => window.__settle.openings);
  await expect.poll(openings).toMatchObject([{ destination: { page: 'settle',
    settlementSource: { connection: { id }, detached: { reference: { task_workload_id: 'workload-1' } } } } }]);
  expect(await page.evaluate(() => window.__settle.reads)).toEqual([]);
  await page.evaluate(() => {
    const { openings, row } = window.__settle;
    window.__nativeFixture.nativeEvent('workload-action-start', {
      id: 'selected-detached', action: 'settle', candidate: row, settlementSource: openings[0].destination.settlementSource,
    });
  });
  await expect.poll(() => page.evaluate(() => window.__settle.requests.map(request => request.id))).toEqual([id]);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.features.results.at(-1).state = 'pending-interaction';
    await f.publish(id);
  }, id);
  const reply = page.getByRole('textbox', { name: 'Send response', exact: true });
  await expect(row(page).locator('.status-dot.attention')).toBeVisible();
  await expect(page.locator('.hub-activity')).toBeEmpty();
  await reply.fill('reply\n'.repeat(100));
  await expect.poll(() => reply.evaluate(input => {
    const send = document.querySelector('.instruction-send').getBoundingClientRect();
    return input.getBoundingClientRect().left + input.clientWidth - send.right;
  })).toBeCloseTo(6, 0);
  await reply.fill('');
  await reply.press('Escape');
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    Object.assign(c.features.results.at(-1), { state: 'rejected', phase: 'completed',
      reply: { selection: window.__settle.fields.selection, outcome: 'cancelled', outcome_unknown: false } });
    await f.publish(id);
  }, id);
  await expect(draft(page)).toHaveValue('Work after cancelling settlement');
  await expect((await openTabMenu(row(page))).locator('[data-context-item="settle"]')).toBeVisible();
  await page.getByRole('menu').press('Escape');
  expect(await commandLog(page)).toEqual([]);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    f.sessions.get(id).feature.config.current.target = 'workspace';
    await f.publish(id);
  }, id);
  await draft(page).press('Enter');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].detachedRecovery))
    .toMatchObject({ state: 'detached', reference: { task_workload_id: 'workload-1' } });
});

test('Workload Management Settle retires the exact detached Task on another tab', async ({ page }) => {
  const id = await setup(page);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await tabAction(row(page), 'detach');
  await page.getByRole('dialog').getByRole('button', { name: 'Detach Workload' }).click();
  await expect.poll(() => page.evaluate(() => window.__detach.calls.length)).toBe(3);
  await completeTaskDetach(page);
  await expect.poll(() => detachedTask(page)).toMatchObject({ state: 'detached' });
  await installSettlement(page);
  for (const match of [false, true]) {
    const count = match ? 2 : 1;
    await page.evaluate(({ match, count }) => {
      const candidate = structuredClone(window.__settle.row);
      if (!match) candidate.delivery.fields.selection.candidate_id = '/fixture/decoy@different-workload';
      window.__nativeFixture.nativeEvent('workload-action-start', { id: 'management-' + count, action: 'settle', candidate });
    }, { match, count });
    await expect.poll(() => page.evaluate(() => window.__settle.requests.length)).toBe(count);
    const terminal = await page.evaluate(async count => {
      const f = window.__nativeFixture, request = window.__settle.requests[count - 1];
      const { control } = f.sessions.get(request.id);
      Object.assign(control.features.results.find(result => result.id === 6000 + count), {
        state: 'accepted', phase: 'completed', reply: { selection: request.request.request.selection,
          worktree_absent: true, outcome: 'success', outcome_unknown: false },
      });
      await f.publish(request.id);
      return request.id;
    }, count);
    expect(terminal).not.toBe(id);
    await expect.poll(() => page.evaluate(count => window.__settle.updates.some(
      update => update.id === 'management-' + count && update.outcome === 'settled'), count)).toBe(true);
    if (!match) {
      await expect((await openTabMenu(row(page))).locator('[data-context-item="settle"]')).toBeVisible();
      await page.getByRole('menu').press('Escape');
    }
  }
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].detachedRecovery)).toBeUndefined();
  await expect((await openTabMenu(row(page))).locator('[data-context-item="settle"]')).toHaveCount(0);
});

test('late detach receipt cannot restore a Task already settled in Workload Management', async ({ page }) => {
  await setup(page);
  await installDetach(page, 'task-run');
  await advertiseTaskActions(page, true);
  await tabAction(row(page), 'detach');
  await page.getByRole('dialog').getByRole('button', { name: 'Detach Workload' }).click();
  await expect.poll(() => page.evaluate(() => window.__detach.calls.length)).toBe(3);
  const tab = () => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0]);
  await expect.poll(tab).toMatchObject({ detachedRecovery: { state: 'detaching' },
    recovery: { reference: { task_workload_id: 'workload-1' } } });
  await installSettlement(page);
  await page.evaluate(() => window.__nativeFixture.nativeEvent('workload-action-start', {
    id: 'settled-before-detach-receipt', action: 'settle', candidate: window.__settle.row,
  }));
  await expect.poll(() => page.evaluate(() => window.__settle.requests.length)).toBe(1);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, [{ id }] = window.__settle.requests;
    Object.assign(f.sessions.get(id).control.features.results.find(result => result.id === 6001), {
      state: 'accepted', phase: 'completed', reply: { selection: window.__settle.fields.selection,
        worktree_absent: true, outcome: 'success', outcome_unknown: false },
    });
    await f.publish(id);
  });
  await expect.poll(async () => (await tab()).detachedRecovery).toBeUndefined();
  expect((await tab()).recovery?.reference).toBeUndefined();
  const progress = page.locator('.hub-activity-message');
  await expect(progress).toBeVisible();
  await completeTaskDetach(page);
  await expect(progress).toHaveCount(0);
  expect((await tab()).detachedRecovery).toBeUndefined();
  expect((await tab()).recovery?.reference).toBeUndefined();
});

for (const [mode, outcome, reserved] of [['task-run', 'detached'], ['issue-run', 'detached'], ['issue-run', 'detached', true],
  ['issue-run', 'not_detached'], ['issue-run', 'unknown']])
  test(`Runner tab menu detach presents ${outcome} for ${mode} only after completion${reserved ? ' with reserved Task' : ''}`, async ({ page }) => {
    const id = await setup(page, 2), target = row(page), neighbor = row(page, 1);
    const selection = await installDetach(page, mode);
    await page.evaluate(async mode => {
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const id = window.__tabMenuTarget, f = window.__nativeFixture, fixture = window.__detach;
      const task = mode === 'task-run';
      fixture.publishWork = (owner, event) => {
        const work = terminalWork(1, event, { run_mode: mode, owner,
          work_id: { kind: task ? 'task' : 'issue', id: fixture.selection.workload_id },
          state: task ? 'suspended' : 'instruction_admitted', outcome: task ? 'interrupted' : 'pending',
          execution_id: task ? 'original' : '', started_event_id: task ? 1 : 0, owner_revision: task ? 0 : 1 });
        f.sessions.get(id).feature.observations.set(work.observation_id, work);
        f.notify(id, 'work.changed', { change: event === 2 ? 'created' : 'updated', work });
      };
      fixture.publishWork(task ? 'task_suspension' : 'issue', 2);
    }, mode);
    await neighbor.locator('.nav-row').click();
    const calls = () => page.evaluate(() => window.__detach.calls);
    await tabAction(target, 'detach');
    const dialog = page.getByRole('dialog', { name: 'Detach Workload' });
    await dialog.getByRole('button', { name: 'No', exact: true }).click();
    expect(await calls()).toHaveLength(1);
    await tabAction(target, 'detach');
    await dialog.getByRole('button', { name: 'Detach Workload' }).click();
    await expect.poll(calls).toEqual([
      { id, request: { operation: 'workload.detach.inspect', api_version: 1, connection_generation: 123 } },
      { id, request: { operation: 'workload.detach.inspect', api_version: 1, connection_generation: 123 } },
      { id, request: { operation: 'workload.detach', api_version: 1, connection_generation: 123, selection } },
    ]);
    await expect(neighbor.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    await target.locator('.nav-row').click();
    await expect(page.locator('.quick-feedback')).toHaveCount(0);
    await page.evaluate(async ({ outcome, mode, reserved }) => {
      const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
      const fixture = window.__detach;
      const release = () => {
        fixture.connected = false;
        c.activity = 'idle';
        f.notify(id, 'recovery.changed', fixture.connectedResult());
      };
      if (outcome === 'detached') fixture.publishWork('workload_detach', 3);
      if (reserved) {
        const config = f.sessions.get(id).feature.config;
        const previous = config.configuration.bind(config);
        fixture.beforeReceipt = f.observationReads.length;
        config.configuration = () => ({ ...previous(), pending_settings:
          f.observationReads.length === fixture.beforeReceipt ? { run_mode: 'task-run' } : {} });
        const invoke = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = (operation, args) => {
          if (operation === 'runner_refresh_observation' && args.id === id) config.current.run_mode = 'task-run';
          return invoke(operation, args);
        };
      }
      if (outcome === 'detached' && mode === 'task-run') release();
      const reply = { selection: window.__detach.selection, detach_status: outcome, outcome_unknown: outcome === 'unknown',
        owner_status: outcome === 'detached' ? 'SUCCESS' : 'REJECTED', recommended_next_action: 'Inspect current status.' };
      Object.assign(c.features.results.find(r => r.operation === 'workload.detach'), { phase: 'completed', reply,
        state: outcome === 'detached' ? 'accepted' : outcome === 'unknown' ? 'outcome-unknown' : 'rejected',
        code: outcome === 'not_detached' ? 'DETACH_BINDING_CHANGED' : null });
      await f.publish(id);
    }, { outcome, mode, reserved });
    const expected = { not_detached: 'DETACH_BINDING_CHANGED', unknown: 'Detach outcome is unknown.' };
    if (outcome !== 'detached') await expect(page.locator('.runner-output-diagnostic')
      .filter({ hasText: expected[outcome] })).toBeVisible();
    if (reserved) {
      await expect.poll(() => page.evaluate(() =>
        window.__nativeFixture.observationReads.slice(window.__detach.beforeReceipt))).toContain(id);
      await expect(page.locator('.quick-grid button[name="mode"]')).toHaveText('Task Run');
      await expect(page.locator('.quick-grid button[name="mode"]')).not.toHaveAttribute('aria-description');
      return;
    }
    if (outcome === 'detached' && mode === 'issue-run') await page.evaluate(async () => {
      const id = window.__tabMenuTarget, f = window.__nativeFixture, fixture = window.__detach;
      fixture.connected = false;
      f.sessions.get(id).control.activity = 'idle';
      f.notify(id, 'recovery.changed', fixture.connectedResult());
      await f.publish(id);
    });
    expect(await calls()).toHaveLength(3);
    if (outcome === 'unknown') {
      const setAvailability = available => page.evaluate(available => {
        window.__detach.available = available;
      }, available);
      const feedback = page.locator('.runner-output-diagnostic').filter({ hasText: 'Detach outcome is unknown.' });
      await expect(feedback).toContainText('Inspect current status.');
      await setAvailability(false);
      await state(page, { active: true });
      const menu = await openTabMenu(target);
      await expect.poll(calls).toHaveLength(4);
      await expect(menu.getByRole('menuitem', { name: 'Detach Workload' })).toHaveCount(0);
      await page.keyboard.press('Escape');

      await setAvailability(true);
      await state(page, { active: false });
      await tabAction(target, 'detach');
      await expect(feedback).toContainText('Detach outcome is unknown.');
      expect((await calls()).slice(3).map(call => call.request.operation))
        .toEqual(['workload.detach.inspect', 'workload.detach.inspect']);
      await dialog.getByRole('button', { name: 'Detach Workload' }).click();
      await expect.poll(async () => (await calls())[6]).toEqual({
        id, request: { operation: 'workload.detach', api_version: 1, connection_generation: 123, selection },
      });
      await expect(page.locator('.quick-feedback')).toHaveCount(0);
    }
    if (outcome === 'detached') {
      const saved = () => page.evaluate(() => {
        const workspace = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'));
        return { tab: workspace.tabs[0], reference: window.__detach.reference };
      });
      const { reference } = await saved();
      await expect.poll(async () => (await saved()).tab.detachedRecovery).toEqual({ reference, state: 'detached' });
      expect((await saved()).tab.recovery?.reference).toBeUndefined();
      const instruction = 'Unsent draft during manual recovery';
      await draft(page).fill(instruction);
      await drop(page, ['/fixture/retained.txt']);
      await expect(page.getByText('retained.txt', { exact: true })).toBeVisible();
      if (mode === 'issue-run') {
        const menu = await openTabMenu(target);
        const action = menu.locator('[data-context-item="recoverLast"]');
        await expect(action).toBeVisible();
        await page.evaluate(() => { window.__detach.occupied = true; });
        await action.click();
        const diagnostic = page.locator('.runner-output-diagnostic');
        await expect(diagnostic).toContainText('RECOVERY_IN_USE');
        await expect(diagnostic).toContainText('Claim held by another Runner');
        expect((await saved()).tab.detachedRecovery).toEqual({ reference, state: 'detached' });
        expect(await page.evaluate(() => window.__detach.recovery.filter(request =>
          request.operation === 'recovery.recover').length)).toBe(1);
        await page.evaluate(() => { window.__detach.occupied = false; });
      } else {
        await page.evaluate(() => { window.__detach.uncertainRecovery = true; });
        await tabAction(target, 'recoverLast');
        await expect(page.locator('.runner-output-diagnostic')).toContainText('Recovery outcome is unknown');
        await expect(page.locator('.runner-output-diagnostic')).toContainText('RECOVERY_DISCOVERY_INCOMPLETE');
        await expect(page.locator('.runner-output-diagnostic')).toContainText('Target lookup interrupted');
        expect((await saved()).tab.detachedRecovery).toEqual({ reference, state: 'recovering' });
        await page.evaluate(() => { window.__detach.uncertainRecovery = false; });
      }
      await neighbor.locator('.nav-row').click();
      await tabAction(target, 'recoverLast');
      await expect.poll(async () => (await saved()).tab.recovery?.reference).toEqual(reference);
      expect((await saved()).tab.detachedRecovery).toBeUndefined();
      await expect(neighbor.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
      await target.locator('.nav-row').click();
      await expect(draft(page)).toHaveValue(instruction);
      await expect(page.getByText('retained.txt', { exact: true })).toBeVisible();
      await expect(target.locator('.status-dot')).toHaveClass(/suspended/);
      await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Recovery outcome is unknown' })).toHaveCount(0);
      expect(await commandLog(page)).toEqual([]);
      await tabAction(target, 'resume');
      await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
    }
  });

for (const outcome of ['detached', 'not_detached', 'replacement']) test(
  'Timed-out Issue detach reconciles a late receipt on the original connection only ' + outcome, async ({ page }) => {
    await setup(page);
    const selection = await installDetach(page, 'issue-run');
    await tabAction(row(page), 'detach');
    await page.getByRole('dialog').getByRole('button', { name: 'Detach Workload' }).click();
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0]);
    await expect.poll(async () => (await saved()).detachedRecovery?.state).toBe('detaching');
    await page.evaluate(async () => {
      const f = window.__nativeFixture, id = window.__tabMenuTarget, c = f.sessions.get(id).control;
      const pending = c.features.results.find(r => r.operation === 'workload.detach');
      Object.assign(pending, { state: 'outcome-unknown', code: 'CONTROL_COMPLETION_TIMEOUT' });
      window.__detach.before = window.__detach.recovery.length;
      c.activity = 'idle';
      await f.publish(id);
    });
    await expect.poll(() => page.evaluate(() => window.__detach.recovery.slice(window.__detach.before)
      .map(r => r.operation))).toEqual(['recovery.current', 'recovery.observe']);
    expect((await saved()).detachedRecovery.state).toBe('detaching');
    const warning = page.locator('.runner-output-diagnostic').filter({ hasText: 'Detach outcome is unknown' });
    await expect(warning).toHaveCount(1);
    const menu = await openTabMenu(row(page));
    await expect(menu.locator('[data-context-item="recoverLast"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.evaluate(async ({ selection, outcome }) => {
      const f = window.__nativeFixture, id = window.__tabMenuTarget, c = f.sessions.get(id).control;
      if (outcome === 'replacement') c.presentationGeneration++;
      const rejected = outcome === 'not_detached';
      Object.assign(c.features.results.find(r => r.operation === 'workload.detach'), {
        phase: 'completed', state: rejected ? 'rejected' : 'accepted',
        reply: { selection, outcome_unknown: false, owner_status: rejected ? 'REJECTED' : 'SUCCESS',
          detach_status: rejected ? outcome : 'detached' },
      });
      await f.publish(id);
    }, { selection, outcome });
    if (outcome === 'detached') {
      await expect.poll(async () => (await saved()).detachedRecovery?.state).toBe('detached');
      await tabAction(row(page), 'recoverLast');
      await expect(row(page).locator('.status-dot.suspended')).toBeVisible();
    } else {
      await expect.poll(async () => (await saved()).detachedRecovery?.state)
        .toBe(outcome === 'replacement' ? 'detaching' : undefined);
    }
    await expect(warning).toHaveCount(outcome === 'replacement' ? 1 : 0);
    if (outcome === 'not_detached')
      await expect(page.locator('.runner-output-diagnostic')).toContainText(/detach/i);
    expect((await saved()).recovery.reference.issue_run_id).toBe(selection.workload_id);
    expect(await page.evaluate(() => window.__detach.calls.filter(c => c.request.operation === 'workload.detach'))).toHaveLength(1);
  });

test('Runner tab menu detach preserves existing actions when unavailable or the connection changes', async ({ page }) => {
  await setup(page);
  const target = row(page);
  const calls = () => page.evaluate(() => window.__detach.calls);
  await installDetach(page, 'task-run', false);
  await state(page, { auto: { enabled: true } });
  const menu = await openTabMenu(target);
  await expect.poll(calls).toHaveLength(1);
  await expect(menu.getByRole('menuitem', { name: 'Detach Workload' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Cancel Auto Resume' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture;
    f.sessions.get(id).feature.config.current.run_mode = 'direct-run';
    await f.publish(id);
  });
  await openTabMenu(target);
  await expect(menu.getByRole('menuitem', { name: 'Detach Workload' })).toHaveCount(0);
  expect(await calls()).toHaveLength(1);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture;
    f.sessions.get(id).feature.config.current.run_mode = 'task-run';
    window.__detach.available = true;
    await f.publish(id);
  });
  await state(page, { auto: { enabled: false }, active: true, interrupt: true });
  await openTabMenu(target);
  await expect.poll(calls).toHaveLength(2);
  await expect(menu.getByRole('menuitem', { name: 'Detach Workload' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Interrupt' })).toBeVisible();
  await page.keyboard.press('Escape');
  await state(page, { active: false });
  await page.evaluate(async () => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture, c = f.sessions.get(id).control;
    f.sessions.get(id).feature.config.current.run_mode = 'task-run';
    c.presentationGeneration++;
    await f.publish(id);
  });
  await tabAction(target, 'detach');
  await page.evaluate(async () => {
    const id = window.__tabMenuTarget, f = window.__nativeFixture;
    f.sessions.get(id).control.presentationGeneration++;
    await f.publish(id);
  });
  await page.getByRole('dialog', { name: 'Detach Workload' }).getByRole('button', { name: 'Detach Workload' }).click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Runner connection changed');
  expect((await calls()).map(call => call.request.operation)).toEqual(Array(3).fill('workload.detach.inspect'));
});

test('Runner tab menu detach keeps the connected reference when the workspace is unwritable', async ({ page }) => {
  await setup(page);
  const target = row(page);
  await installDetach(page, 'task-run');
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'agent-runner-hub.workspace.v1' && JSON.parse(value).tabs.some(tab => tab.detachedRecovery))
        throw new Error('Workspace write failed');
      return set.call(this, key, value);
    };
  });
  await tabAction(target, 'detach');
  await page.getByRole('dialog', { name: 'Detach Workload' }).getByRole('button', { name: 'Detach Workload' }).click();
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'RECOVERY_SAVE_FAILED' })).toHaveCount(1);
  expect(await page.evaluate(() => window.__detach.calls.map(({ request }) => request.operation)))
    .toEqual(['workload.detach.inspect']);
  const [tab, reference] = await page.evaluate(() => [
    JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0], window.__detach.reference,
  ]);
  expect(tab.recovery.reference).toEqual(reference);
  expect(tab.detachedRecovery).toBeUndefined();
});

test('Runner tab menu binds Interrupt and Resume to the background tab and its work context', async ({ page }) => {
  const id = await setup(page, 2);
  const target = row(page), selected = row(page, 1);
  await target.locator('.nav-row').click();
  await draft(page).fill('Unsent target draft');
  await selected.locator('.nav-row').click();
  await draft(page).fill('Unsent neighbor draft');
  const menu = await openTabMenu(target);
  await expect(menu.getByRole('menuitem')).toHaveText(['Interrupt', 'Stop Runner', 'Restart', 'Rename', 'Duplicate Runner tab', 'Close Tab']);
  await expect(menu.getByRole('separator')).toHaveCount(3);
  await expect(selected.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  await page.locator('header.toolbar').click({ position: { x: 2, y: 2 } });
  await expect(menu).toHaveCount(0);
  const prevented = await target.locator('.nav-row').evaluate(button => !button.dispatchEvent(
    new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true, clientX: innerWidth - 1, clientY: innerHeight - 1 })));
  expect(prevented).toBe(true);
  expect(await menu.evaluate(panel => {
    const rect = panel.getBoundingClientRect();
    return rect.right <= innerWidth && rect.bottom <= innerHeight;
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await tabAction(target, 'interrupt');
  const dialog = page.getByRole('dialog', { name: 'Interrupt active work?' });
  await expect(dialog).toContainText('Runner 1');
  await expect(dialog).toContainText('depends on the Runner state');
  await expect(dialog.getByRole('button', { name: 'No', exact: true })).toBeFocused();
  await dialog.getByRole('button', { name: 'No', exact: true }).click();
  expect(await commandLog(page)).toEqual([]);

  await tabAction(target, 'interrupt');
  await state(page, { interrupt: false });
  await state(page, { interrupt: true });
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  expect(await commandLog(page)).toEqual([]);

  await tabAction(target, 'interrupt');
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/interrupt' }]);
  await state(page, { receipt: 'SUCCESS', interrupt: false, resume: true });
  await tabAction(target, 'resume');
  await expect.poll(() => commandLog(page)).toEqual([
    { id, command: '/interrupt' }, { id, command: '/resume' },
  ]);
  await expect(draft(page)).toHaveValue('Unsent neighbor draft');
  await target.locator('.nav-row').click();
  await expect(draft(page)).toHaveValue('Unsent target draft');
});

for (const expired of [false, true]) test(
  `Runner tab menu interrupts active work ${expired ? 'after the Resume completion timeout' : 'while Resume is queued'}`, async ({ page }) => {
  const id = await setup(page, 2), target = row(page);
  await draft(page).fill('Unsent target draft');
  await row(page, 1).locator('.nav-row').click();
  await page.evaluate(() => {
    const f = window.__nativeFixture, c = f.sessions.get(window.__tabMenuTarget).control;
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (operation, args) => {
      if (operation !== 'runner_command' || args.id !== window.__tabMenuTarget) return invoke(operation, args);
      const previous = c.results;
      const admission = await invoke(operation, args);
      c.results.push(...previous);
      await f.publish(args.id);
      return admission;
    };
    f.pauseWrites();
  });
  await state(page, { interrupt: false, resume: true });
  await tabAction(target, 'resume');
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
  await state(page, { active: true, interrupt: true });
  const menu = await openTabMenu(target);
  const interrupt = menu.locator('[data-context-item="interrupt"]');
  await expect(interrupt).toHaveCount(0);
  await state(page, { foreground: true });
  await page.evaluate(() => window.__nativeFixture.resumeWrites());
  await expect(interrupt).toHaveCount(0);
  await state(page, { foreground: false, interrupt: false });
  await expect(interrupt).toHaveCount(0);
  await state(page, { interrupt: true });
  await expect(interrupt).toBeVisible();
  if (expired) {
    await state(page, { command: '/resume', receipt: null,
      result: { state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' } });
    await expect(interrupt).toBeVisible();
    await state(page, { foreground: true });
    await expect(interrupt).toHaveCount(0);
    await state(page, { foreground: false, interrupt: false });
    await expect(interrupt).toHaveCount(0);
    await state(page, { interrupt: true });
  }
  await expect(menu.locator('[data-context-item="resume"]')).toHaveCount(0);
  await interrupt.click();
  const dialog = page.getByRole('dialog', { name: 'Interrupt active work?' });
  await expect(dialog).toContainText('Runner 1');
  await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }, { id, command: '/interrupt' }]);
  await expect(row(page, 1).locator('.nav-row')).toHaveAttribute('aria-current', 'page');
  await target.locator('.nav-row').click();
  if (expired) await expect(page.locator('.runner-output-diagnostic')).toContainText('CONTROL_COMPLETION_TIMEOUT');
  await state(page, { command: '/interrupt', receipt: 'SUCCESS' });
  await expect(page.locator('.quick-feedback')).toHaveCount(0);
  await state(page, { interrupt: false, auto: { enabled: true, phase: 'waiting', mode: 'custom_interval' } });
  await tabAction(target, 'cancel');
  await expect.poll(() => commandLog(page)).toEqual([
    { id, command: '/resume' }, { id, command: '/interrupt' }, { id, command: '/auto-resume off' },
  ]);
  await page.evaluate(id => window.__nativeFixture.emit(id, 'Auto Resume is off.\r\n'), id);
  await state(page, { command: '/auto-resume off', receipt: 'SUCCESS', auto: { enabled: false, phase: 'off', mode: null } });
  await expect(page.locator('.xterm-rows')).toContainText('Auto Resume is off.');
  await expect(page.locator('.quick-feedback')).toHaveCount(0);
  const reopened = await openTabMenu(target);
  const resume = reopened.locator('[data-context-item="resume"]');
  await expect(resume).toHaveCount(0);
  await state(page, { command: '/resume', receipt: 'REJECTED', result: { state: 'rejected', code: 'RESUME_FIXTURE' } });
  if (!expired) await expect(page.locator('.runner-output-diagnostic')).toContainText('RESUME_FIXTURE');
  await expect(resume).toBeVisible();
  await state(page, { interrupt: true });
  await expect(reopened.locator('[data-context-item="interrupt"]')).toBeVisible();
  await state(page, { connection: 'disconnected' });
  await expect(reopened.locator('[data-context-item="interrupt"]')).toHaveCount(0);
  await expect(resume).toHaveCount(0);
  await expect(draft(page)).toHaveValue('Unsent target draft');
});

for (const lostAdmission of [false, true]) test(
  `Runner tab menu blocks work when ${lostAdmission ? 'command admission is uncertain' : 'an unacknowledged command times out'}`, async ({ page }) => {
  const id = await setup(page), target = row(page);
  await state(page, { interrupt: false, resume: true });
  await page.evaluate(lost => {
    window.__nativeFixture.pauseWrites();
    if (lost) window.__nativeFixture.failWrite();
  }, lostAdmission);
  await tabAction(target, 'resume');
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
  await state(page, { receipt: null, result: { state: 'sending', phase: null } });
  await page.evaluate(() => window.__nativeFixture.resumeWrites());
  if (!lostAdmission) await state(page, { receipt: null,
    result: { state: 'outcome-unknown', phase: null, code: 'CONTROL_COMPLETION_TIMEOUT' } });
  await expect(page.locator('.runner-output-diagnostic')).toContainText(
    lostAdmission ? 'Fixture command admission receipt lost' : 'CONTROL_COMPLETION_TIMEOUT');
  await state(page, { active: true, interrupt: true });
  const menu = await openTabMenu(target);
  await expect(menu.locator('[data-context-item="interrupt"], [data-context-item="resume"]')).toHaveCount(0);
});

test('IssueRun interim report in Korean preserves pending decisions and reconciles a late receipt', async ({ page }) => {
  const id = await setup(page);
  await advertiseRun(page);
  await page.evaluate(async () => {
    const { i18n } = await import('/src/hub/i18n.ts');
    await i18n.changeLanguage('ko');
    const c = window.__nativeFixture.sessions.get(window.__tabMenuTarget).control;
    c.observation.commands.push({ id: 'issue_run.report', text: '/report', visible: true, enabled: true, aliases: [], children: [] });
  });
  await issueControlState(page, { revision: 4, pause: 'paused', ownership: 'absent', resume: true });
  await state(page, { foreground: true });
  const menu = await openTabMenu(row(page));
  const report = menu.locator('[data-context-item="report"]');
  await expect(report).toHaveCount(0);
  await page.keyboard.press('Escape');
  await state(page, { foreground: false });
  await openTabMenu(row(page));
  await expect(report).toHaveText('중간 보고서 작성');
  await report.click();
  await expect(page.locator('.runner-status-incident')).toHaveCount(0);
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/report' }]);
  await state(page, { receipt: null, result: { state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' } });
  await openTabMenu(row(page));
  await expect(report).toHaveCount(0);
  await page.keyboard.press('Escape');
  await state(page, { receipt: 'SUCCESS', result: { issueRunId: 'ir-199', reportId: 'late', code: null } });
  await openTabMenu(row(page));
  await expect(report).toBeVisible();
  await expect(page.locator('.runner-status-incident')).toHaveCount(0);
  expect(await commandLog(page)).toEqual([{ id, command: '/report' }]);
});

test('IssueRun interim report targets the interrupted background tab once and leaves Resume intact', async ({ page }) => {
  const id = await setup(page, 2);
  await advertiseRun(page);
  await draft(page).fill('Keep my draft');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    const id = window.__tabMenuTarget, c = window.__nativeFixture.sessions.get(id).control;
    c.observation.commands.push({ id: 'issue_run.report', text: '/report', visible: true, enabled: false, aliases: [], children: [] });
    c.features.issueReports = { version: 1, operations: ['issue_reports.list'] };
    window.reportLists = [];
    bridge.invoke = async (name, args) => {
      if (name !== 'runner_feature' || args.request.feature !== 'issue_reports') return invoke(name, args);
      window.reportLists.push([args.id, args.request.request.page.issue_run_id,
        c.results.some(r => r.reportId === 'first')]);
      return { state: 'not-sent', detail: 'fixture unavailable' };
    };
  });
  const paused = { revision: 2, pause: 'paused', ownership: 'absent', resume: true, interrupt: false };
  await issueControlState(page, paused);
  const menu = await openTabMenu(row(page));
  const report = menu.locator('[data-context-item="report"]');
  await expect(report).toHaveCount(0);
  await page.keyboard.press('Escape');
  await row(page, 1).locator('.nav-row').click();
  await issueControlState(page, { ...paused, report: true });
  await openTabMenu(row(page));
  await expect(report).toHaveText('Create interim report');
  await expect(report.locator('xpath=following-sibling::*[@data-context-item]')).toHaveCount(0);
  await report.click();
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/report' }]);
  await expect(row(page, 1)).toHaveClass(/active/);
  await openTabMenu(row(page));
  await expect(report).toHaveCount(0);
  await row(page).locator('.nav-row').click();
  await state(page, { command: '/report', receipt: 'SUCCESS', result: { issueRunId: 'ir-199', reportId: 'first' } });
  await expect(draft(page)).toHaveValue('Keep my draft');
  await expect.poll(() => page.evaluate(() => window.reportLists)).toContainEqual([id, 'ir-199', true]);
  await tabAction(row(page), 'resume');
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/report' }, { id, command: '/resume' }]);
});

test('IssueRun report controls follow selection, capacity and confirmed writes', async ({ page }) => {
  const { reportControls } = await import('./report-controls.mjs');
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.preferences.v1',
    JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {},
      workCompletionUrlEnabled: !sessionStorage.getItem('withoutBookmark'),
      shortcuts: { assign: 'Enter', entry: 'F3', runner: 'Ctrl+Digit' } })));
  await setup(page, 2);
  await advertiseRun(page);
  await reportControls(page, issueControlState, index => row(page, index).locator('.nav-row'));
});

async function issueControlState(page, { revision, pause, ownership, ...availability }) {
  await page.evaluate(async ({ revision, pause, ownership, availability }) => {
    const f = window.__nativeFixture, id = window.__tabMenuTarget, c = f.sessions.get(id).control;
    for (const [name, enabled] of Object.entries(availability))
      c.observation.commands.find(command => command.text === '/' + name).enabled = enabled;
    const binding = { issue_run_id: 'ir-199', state_revision: revision };
    Object.assign(c.observation, {
      issue_run_execution: { ...binding, schema_version: 'issue-run-execution-v1', status: 'idle', interpreter: null },
      issue_run_user_action: { ...binding, schema_version: 'issue-run-user-action-v1', status: 'not_required', requirements: [] },
      issue_run_execution_ownership: { ...binding, schema_version: 'issue-run-execution-ownership-v1', status: ownership },
      issue_run_pause_status: pause,
    });
    c.observation.execution.owned_execution_alive = ownership === 'present';
    c.activity = ownership === 'present' ? 'running' : pause === 'paused' ? 'suspended' : 'idle';
    await f.publish(id);
  }, { revision, pause, ownership, availability });
}

test('IssueRun keeps a queued Resume silent while the composer delivers the Korean answer', async ({ page }) => {
  const id = await setup(page);
  await advertiseRun(page);
  await issueControlState(page, { revision: 1, pause: 'paused', ownership: 'absent', resume: true });
  await page.evaluate(async () => (await import('/src/hub/i18n.ts')).i18n.changeLanguage('ko'));
  await tabAction(row(page), 'resume');
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/resume' }]);
  await state(page, { foreground: true, receipt: null, result: { state: 'queued', phase: 'queued' } });
  const input = page.locator('.runner-composer textarea');
  await input.fill('2번으로 진행한다');
  await input.press('Enter');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.writes
    .filter(write => write.id === id).map(write => new TextDecoder().decode(Uint8Array.from(write.bytes))).join(''), id))
    .toContain('2번으로 진행한다');
  await expect(page.locator('.runner-status-incident')).toHaveCount(0);
  await state(page, { foreground: false, receipt: 'SUCCESS', result: { executionCompleted: false } });
  await issueControlState(page, { revision: 2, pause: 'inactive', ownership: 'present', resume: false });
  await expect(row(page).locator('.status-dot.running')).toBeVisible();
  await expect(page.locator('.runner-status-incident')).toHaveCount(0);
  await expect(input).toHaveValue('');
});

test('IssueRun controls reconcile a timed-out pause and an accepted Resume against Runner evidence', async ({ page }) => {
  const id = await setup(page, 2), target = row(page);
  await advertiseRun(page);
  await issueControlState(page, { revision: 1, pause: 'inactive', ownership: 'present', run: true, resume: true, interrupt: true });
  const menu = await openTabMenu(target);
  const item = name => menu.locator('[data-context-item="' + name + '"]');
  await expect(item('run')).toBeVisible();
  await expect(item('resume')).toBeVisible();
  await item('interrupt').click();
  await page.getByRole('dialog', { name: 'Interrupt active work?' }).getByRole('button', { name: 'Yes' }).click();
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/interrupt' }]);
  const notice = page.locator('.runner-status-incident');
  await expect(notice).toHaveCount(0);
  await state(page, { receipt: null, result: { state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' } });
  await expect(notice).toContainText('CONTROL_COMPLETION_TIMEOUT');
  await expect(notice).toHaveAttribute('data-tone', 'warning');
  await expect(notice.locator('.runner-status-chevron, .runner-status-detail')).toHaveCount(0);
  await expect(notice.locator('.runner-status-dismiss')).toBeVisible();
  await issueControlState(page, { revision: 2, pause: 'paused', ownership: 'absent', run: false, resume: true, interrupt: false });
  await openTabMenu(target);
  await expect(item('resume')).toHaveCount(0);
  await expect(notice).toContainText('CONTROL_COMPLETION_TIMEOUT');
  await page.keyboard.press('Escape');
  await issueControlState(page, { revision: 2, pause: 'pending', ownership: 'present', resume: false });
  await state(page, { receipt: 'WAITING_USER_COMMAND', result: { code: null, userPauseStatus: 'pending' } });
  await expect(notice).toHaveCount(0);
  await expect(target.locator('.status-dot.running')).toBeVisible();
  await issueControlState(page, { revision: 3, pause: 'paused', ownership: 'absent', resume: true });
  await expect(notice).toHaveCount(0);
  await tabAction(target, 'resume');
  await expect.poll(() => commandLog(page)).toHaveLength(2);
  // Make the next observation non-authoritative, even if its command list enables Resume.
  await issueControlState(page, { revision: 4, pause: 'inactive', ownership: 'unknown', resume: true });
  await state(page, { receipt: 'SUCCESS', result: { executionCompleted: false } });
  await expect(notice).toHaveCount(0);
  await openTabMenu(target);
  await expect(item('resume')).toHaveCount(0);
  await issueControlState(page, { revision: 5, pause: 'inactive', ownership: 'present', resume: false, interrupt: true });
  await expect(item('interrupt')).toBeVisible();
  await expect(item('resume')).toHaveCount(0);
  await expect(notice).toHaveCount(0);
  await issueControlState(page, { revision: 6, pause: 'paused', ownership: 'absent', resume: true, interrupt: false });
  await expect(item('resume')).toBeVisible();
  await item('resume').click();
  await expect.poll(() => commandLog(page)).toEqual([
    { id, command: '/interrupt' }, { id, command: '/resume' }, { id, command: '/resume' },
  ]);
});

test('IssueRun lost admission resolves only on its own ticket and keeps Runner failure output once', async ({ page }) => {
  const id = await setup(page, 2, { captureHubLog: true }), target = row(page);
  await advertiseRun(page);
  await issueControlState(page, { revision: 1, pause: 'paused', ownership: 'absent', run: false, resume: true, interrupt: false });
  await page.evaluate(() => window.__nativeFixture.failWrite());
  await tabAction(target, 'resume');
  const notice = page.locator('.runner-output-diagnostic');
  await expect(notice).toContainText('Fixture command admission receipt lost');
  const menu = await openTabMenu(target);
  const resume = menu.locator('[data-context-item="resume"]');
  await expect(resume).toHaveCount(0);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.results.push({ ...c.results[0], id: 800, ticket: crypto.randomUUID(), state: 'accepted', phase: 'completed' });
    await f.publish(id);
  }, id);
  await issueControlState(page, { revision: 2, pause: 'paused', ownership: 'absent', resume: true });
  await expect(resume).toHaveCount(0);
  await expect(notice).toContainText('Fixture command admission receipt lost');
  expect(await commandLog(page)).toEqual([{ id, command: '/resume' }]);
  await issueControlState(page, { revision: 3, pause: 'inactive', ownership: 'present', interrupt: true });
  await state(page, { receipt: null, result: { state: 'queued', phase: 'queued' } });
  await expect(notice).toHaveCount(0);
  await expect(menu.locator('[data-context-item="interrupt"]')).toBeVisible();
  await expect(resume).toHaveCount(0);
  await state(page, { receipt: null, result: { state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' } });
  await expect(notice).toContainText('CONTROL_COMPLETION_TIMEOUT');
  await page.evaluate(id => window.__nativeFixture.emit(id, 'ISSUE_RESUME_FAILED: Work Group could not resume.\r\n'), id);
  await state(page, { receipt: 'FAILED', result: { state: 'failure', code: 'ISSUE_RESUME_FAILED',
    presentation_disposition: 'runner_published' } });
  await expect(resume).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.locator('.xterm-rows').getByText('ISSUE_RESUME_FAILED: Work Group could not resume.', { exact: true })).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords
    .filter(row => row.operation === 'command' && ['CONTROL_COMPLETION_TIMEOUT', 'ISSUE_RESUME_FAILED'].includes(row.code))
    .map(row => row.code))).toEqual(['CONTROL_COMPLETION_TIMEOUT', 'ISSUE_RESUME_FAILED']);
  await resume.click();
  await expect.poll(() => commandLog(page)).toHaveLength(2);
  await state(page, { receipt: null, result: { state: 'outcome-unknown', phase: null, code: 'CONTROL_COMPLETION_TIMEOUT' } });
  await expect(notice).toContainText('CONTROL_COMPLETION_TIMEOUT');
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.runnerSessionId = 'recovered-issue-session';
    c.presentationGeneration++;
    c.results = [];
    await f.publish(id);
  }, id);
  await expect(notice).toHaveCount(0);
  await openTabMenu(target);
  await expect(resume).toBeVisible();
  expect(await commandLog(page)).toHaveLength(2);
});

test('IssueRun retained native timeout fences its tab while a neighbor remains actionable', async ({ page }) => {
  const id = await setup(page, 2), target = row(page), neighbor = row(page, 1);
  await advertiseRun(page);
  await issueControlState(page, { revision: 1, pause: 'paused', ownership: 'absent', run: true, resume: true, interrupt: false });
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    const [other] = [...f.sessions.keys()].filter(key => key !== id);
    f.sessions.get(other).control.observation.commands.find(command => command.text === '/resume').enabled = true;
    c.results.push({ id: 800, command: '/resume', ticket: crypto.randomUUID(),
      state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' });
    await f.publish(other);
    await f.publish(id);
  }, id);
  const menu = await openTabMenu(target);
  await expect(menu.locator('[data-context-item="run"], [data-context-item="resume"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  const otherMenu = await openTabMenu(neighbor);
  await expect(otherMenu.locator('[data-context-item="resume"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await state(page, { receipt: 'REJECTED', result: { state: 'rejected', code: 'ISSUE_RESUME_REJECTED' } });
  await openTabMenu(target);
  await expect(menu.locator('[data-context-item="run"], [data-context-item="resume"]')).toHaveCount(2);
  expect(await commandLog(page)).toEqual([]);
});

test('Runner tab groups follow available commands and skip headings during keyboard navigation', async ({ page }) => {
  const id = await setup(page, 1, { tray: true });
  await advertiseRun(page);
  await state(page, { resume: true, exhausted: true, auto: { enabled: false, phase: 'off', mode: null } });
  const identity = 'direct-' + 'long-workload-identity-'.repeat(4);
  await page.evaluate(async ({ id, identity }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const work = terminalWork(1, 1, { state: 'failed', terminal: true, outcome: 'failed',
      work_id: { kind: 'direct_turn', id: 'exact-work', original_session_id: identity } });
    window.__nativeFixture.notify(id, 'work.changed', { change: 'updated', work });
  }, { id, identity });
  const menu = await openTabMenu(row(page));
  const item = id => menu.locator(`[data-context-item="${id}"]`);
  await expect(item('export')).toHaveAttribute('title', identity);
  await expect(menu.locator('.hub-context-menu-heading')).toHaveText([
    'Work Control', 'Workload', 'Runner Management', 'Tab Management',
  ]);
  await expect(menu.getByRole('separator')).toHaveCount(4);
  await expect.poll(() => menu.locator(':scope > div').evaluateAll(groups => groups.map(group =>
    [...group.children].map(node => node.dataset.contextItem ?? node.getAttribute('role') ?? 'heading'))))
    .toEqual([
      ['heading', 'run', 'resume', 'configure', 'interrupt'],
      ['separator', 'heading', 'export'],
      ['separator', 'heading', 'stop', 'ready'],
      ['separator', 'heading', 'rename', 'duplicate'],
      ['separator', 'close'],
    ]);
  const detail = item('export').locator('.hub-context-menu-detail');
  await expect(detail).toHaveText(identity);
  await expect(item('export')).toHaveAccessibleName('Export Recent Workload ' + identity);
  if (process.env.HUB_MENU_SCREENSHOTS)
    await menu.screenshot({ path: process.env.HUB_MENU_SCREENSHOTS + '/five-groups-chromium.png' });
  expect(await detail.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await expect(item('run')).toBeFocused();
  for (const [key, id] of [['End', 'close'], ['ArrowDown', 'run'], ['ArrowUp', 'close'], ['Home', 'run'],
    ['ArrowDown', 'resume'], ['ArrowDown', 'configure'], ['ArrowDown', 'interrupt'], ['ArrowDown', 'export'],
    ['ArrowDown', 'stop'], ['ArrowDown', 'ready'], ['ArrowDown', 'rename'], ['ArrowDown', 'duplicate']]) {
    await page.keyboard.press(key);
    await expect(item(id)).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(row(page).locator('.nav-row')).toBeFocused();
});

test('Runner tab menu requires observed Auto Resume state and the completed Off receipt', async ({ page }) => {
  const id = await setup(page);
  await state(page, { interrupt: false, exhausted: true, auto: { enabled: null, phase: null, mode: null } });
  const tab = row(page);
  const menu = await openTabMenu(tab);
  await expect(menu.getByRole('menuitem')).toHaveText(['Stop Runner', 'Restart', 'Rename', 'Duplicate Runner tab', 'Close Tab']);
  await expect(menu.locator('.hub-context-menu-heading')).toHaveText(['Runner Management', 'Tab Management']);
  await expect(menu.getByRole('separator')).toHaveCount(2);

  await state(page, { exhausted: null, auto: { enabled: false, phase: 'off', mode: null } });
  await expect(menu.getByRole('menuitem', { name: 'Auto Resume', exact: true })).toHaveCount(0);
  await state(page, { exhausted: true });
  await expect(menu.getByRole('menuitem', { name: 'Auto Resume', exact: true })).toBeVisible();
  await state(page, { auto: { enabled: true, phase: 'waiting', mode: 'custom_interval' }, autoCommand: false });
  await expect(menu.getByRole('menuitem', { name: 'Cancel Auto Resume' })).toHaveCount(0);
  await state(page, { autoCommand: true });
  await expect(menu.getByRole('group', { name: 'Work Control' }).getByRole('menuitem')).toHaveText(['Cancel Auto Resume']);
  await menu.getByRole('menuitem', { name: 'Cancel Auto Resume' }).click();
  await expect.poll(() => commandLog(page)).toEqual([{ id, command: '/auto-resume off' }]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await state(page, { auto: { enabled: false, phase: 'off', mode: null }, receipt: 'CANCELLED',
    result: { presentation_disposition: 'silent' } });
  await expect(page.getByText('Auto Resume cancelled.', { exact: true })).toHaveCount(0);
  await state(page, { auto: { enabled: true, phase: 'waiting', mode: 'custom_interval' } });
  await tabAction(tab, 'cancel');
  await expect.poll(() => commandLog(page)).toEqual([
    { id, command: '/auto-resume off' }, { id, command: '/auto-resume off' },
  ]);
  await state(page, { receipt: 'SUCCESS' });
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Runner has not confirmed that Auto Resume is off.' })).toBeVisible();
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'CANCELLED' })).toHaveCount(0);
});

test('Restarting stays disabled and keyboard navigation skips it', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const gate = new Promise(resolve => { window.releaseClose = resolve; });
    native.invoke = async (command, args) => {
      if (command === 'pty_close') await gate;
      return invoke(command, args);
    };
  });
  await tabAction(row(page), 'ready');
  const menu = await openTabMenu(row(page));
  try {
    const runner = menu.getByRole('group', { name: 'Runner Management' });
    await expect(runner.getByRole('menuitem')).toHaveText(['Stop Runner', 'Restarting']);
    await expect(runner.locator('[data-context-item="stop"]')).toBeDisabled();
    await expect(runner.locator('[data-context-item="running"]')).toBeDisabled();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowUp');
    await expect(menu.locator('[data-context-item="duplicate"]')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(menu.locator('[data-context-item="rename"]')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(menu.locator('[data-context-item="running"]')).not.toBeFocused();
  } finally {
    await page.evaluate(() => window.releaseClose());
  }
});

for (const [activity, status, interrupted] of [
  ['suspended', 'absent', false], ['attention', 'absent', true], ['attention', 'absent', false],
  ['attention', 'present', false], ['attention', 'present', true], ['attention', 'unknown', false],
]) {
test(`Issue Run with fourteen waiting groups (${activity}, ${status}, ${interrupted ? 'interrupted' : 'active'})`, async ({ page }) => {
  const id = await setup(page, 2);
  await draft(page).fill('Keep this Issue draft');
  await page.evaluate(async ({ id, activity, status, interrupted }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const f = window.__nativeFixture, { control, feature } = f.sessions.get(id);
    feature.config.current.run_mode = 'issue-run';
    control.activity = activity;
    const binding = { issue_run_id: 'stopped', state_revision: 23 };
    const o = control.observation;
    o.issue_run_execution = { ...binding, schema_version: 'issue-run-execution-v1', status: 'idle', interpreter: null };
    o.issue_run_user_action = { ...binding, schema_version: 'issue-run-user-action-v1', status: 'not_required', requirements: [] };
    o.issue_run_execution_ownership = { ...binding, schema_version: 'issue-run-execution-ownership-v1', status };
    // A current request masks group counts, even with no executing groups.
    delete o.issue_run_activity_groups;
    Object.assign(o.execution, { fresh_work_eligible: false, work_disposition: 'continuation', work_blocker: 'workload' });
    o.commands.find(c => c.text === '/resume').enabled = true;
    const work = terminalWork(1, 18, { run_mode: 'issue-run', owner: 'issue_lifecycle', owner_revision: 23,
      work_id: { kind: 'issue', id: binding.issue_run_id }, started_event_id: 2 });
    if (interrupted) Object.assign(work, { owner: 'issue_stage_control', state: 'suspended',
      outcome: 'interrupted', interruption_event_id: 18 });
    if (activity === 'attention') Object.assign(o.issue_run_user_action, { status: 'required',
      requirements: Array.from({ length: 14 }, (_, i) => ({ kind: 'human_request',
        request_key: `decision-${i}`, request_version: 'v1', waiting_since: '2026-12-01T00:00:00Z',
        work_group_id: `waiting-${i}` })) });
    feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'created', work });
    await f.publish(id);
  }, { id, activity, status, interrupted });
  await expect(row(page).locator('.status-dot.' + activity)).toBeVisible();
  const menu = await openTabMenu(row(page));
  await expect(menu.getByRole('menuitem', { name: 'Resume Work', exact: true })).toBeVisible();
  const runner = menu.getByRole('group', { name: 'Runner Management' });
  await expect(runner.locator('[data-context-item="stop"]')).toBeDisabled();
  if (status !== 'absent') {
    await expect(runner.getByRole('menuitem')).toHaveText(['Stop Runner', 'Schedule Restart']);
    await runner.locator('[data-context-item="deferred"]').click();
    await openTabMenu(row(page));
    await expect(runner.getByRole('menuitem')).toHaveText(['Stop Runner', 'Cancel Scheduled Restart']);
    await runner.locator('[data-context-item="pending"]').click();
    expect(await activeFixtureSession(page)).toBe(id);
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    await expect(draft(page)).toHaveValue('Keep this Issue draft');
    expect(await commandLog(page)).toEqual([]);
    return;
  }
  await expect(runner.getByRole('menuitem')).toHaveText(['Stop Runner', 'Restart']);
  await runner.getByRole('menuitem', { name: 'Restart', exact: true }).click();
  await expect.poll(() => activeFixtureSession(page)).not.toBe(id);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([id]);
  await expect(draft(page)).toHaveValue('Keep this Issue draft');
  await expect((await openTabMenu(row(page))).locator('[data-context-item="ready"]')).toBeVisible();
  expect(await commandLog(page)).toEqual([]);
});
}

test('A mixed IssueRun keeps its reservation across missing coverage until settlement', async ({ page }) => {
  const id = await setup(page);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, { feature, control } = f.sessions.get(id);
    feature.config.current.run_mode = 'issue-run';
    control.activity = 'mixed';
    control.observation.issue_run_activity_groups = { active: 1, suspended: 1 };
    await f.publish(id);
  }, id);
  await tabAction(row(page), 'deferred');
  await page.evaluate(async id => {
    const f = window.__nativeFixture, { control } = f.sessions.get(id);
    control.activity = 'idle';
    control.unverified = true;
    await f.publish(id);
  }, id);
  await expect((await openTabMenu(row(page))).locator('[data-context-item="pending"]')).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    f.sessions.get(id).control.unverified = false;
    await f.publish(id);
  }, id);
  await expect.poll(() => activeFixtureSession(page)).not.toBe(id);
});

test('Runner tab menu schedules and cancels a deferred restart without confirmation', async ({ page }) => {
  const id = await setup(page);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    f.sessions.get(id).control.observation.execution.owned_execution_alive = true;
    await f.publish(id);
  }, id);
  const tab = row(page);
  const menu = await openTabMenu(tab);
  await expect(menu.getByRole('menuitem', { name: 'Schedule Restart', exact: true })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Schedule Restart', exact: true }).click();
  const progress = page.getByRole('button', { name: 'Expand operations. Operations (1)' });
  await expect(progress).toBeVisible();
  await openTabMenu(tab);
  const runner = menu.getByRole('group', { name: 'Runner Management' });
  await expect(runner.getByRole('menuitem')).toHaveText(['Stop Runner', 'Cancel Scheduled Restart']);
  await expect(runner.locator('[data-context-item="stop"]')).toBeDisabled();
  await runner.locator('[data-context-item="pending"]').click();
  await expect(progress).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
});

test('Runner tab menu opens the terminal Reset time, Custom interval and Off choices', async ({ page }) => {
  await setup(page);
  await state(page, { interrupt: false, exhausted: true, auto: { enabled: false, phase: 'off', mode: null } });
  await page.evaluate(() => {
    const f = window.__nativeFixture, c = f.sessions.get(window.__tabMenuTarget).control;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    let stage = 'choice';
    window.__autoResumeResponses = [];
    bridge.invoke = async (operation, args) => {
      if (operation === 'runner_command' && args.command === '/auto-resume') {
        const result = await invoke(operation, args);
        c.results[0].state = 'pending-interaction';
        c.observation.attention.foreground_interaction_active = true;
        stage = 'choice';
        await f.publish(args.id);
        return result;
      }
      if (operation !== 'pty_write' || !c.observation.attention.foreground_interaction_active)
        return invoke(operation, args);
      const result = await invoke(operation, args);
      const bytes = new TextDecoder().decode(new Uint8Array(args.bytes));
      const key = bytes.replace(/^\x1b\[\d+;0;(\d+);1;0;1_$/, (_, code) => String.fromCharCode(Number(code)));
      window.__autoResumeResponses.push(key);
      if (key === '2') stage = 'interval';
      else if (stage === 'choice' || key === '\r') {
        const mode = stage === 'interval' ? 'custom_interval' : key === '1' ? 'reset_time' : 'off';
        c.observation.auto_resume = mode === 'off' ? { enabled: false, phase: 'off', mode: null }
          : { enabled: true, phase: 'waiting', mode };
        c.observation.attention.foreground_interaction_active = false;
        Object.assign(c.results[0], { state: 'accepted', phase: 'completed', ownerStatus: 'SUCCESS' });
      }
      await f.publish(args.id);
      return result;
    };
  });
  const tab = row(page);
  await draft(page).fill('Unsent configuration draft');
  for (const choice of ['Reset time', 'Custom interval', 'Off']) {
    await state(page, { auto: { enabled: false, phase: 'off', mode: null } });
    await tabAction(tab, 'configure');
    const input = page.locator('textarea[data-instruction]');
    await expect(input).toHaveAttribute('aria-label', 'Send response');
    await expect(page.locator('.quick-interaction, .quick-feedback')).toHaveCount(0);
    await input.fill(choice === 'Reset time' ? '1' : choice === 'Custom interval' ? '2' : '3');
    await input.press('Enter');
    if (choice === 'Custom interval') {
      await input.fill('17');
      await input.press('Enter');
      await input.press('Enter');
    }
    await expect(input).toHaveValue('Unsent configuration draft');
  }
  expect(await page.evaluate(() => window.__autoResumeResponses))
    .toEqual(['1', '2', '\x1b[200~17\x1b[201~', '\r', '3']);
  await expect(draft(page)).toHaveValue('Unsent configuration draft');
});
