import { test, expect, useRunnerTestSettings, transport, configure, createWork } from './runner-test-setup.mjs';
import { PNG } from 'pngjs';
import { chooseQuick, quickField } from './quick-settings-actions.mjs';
import { mountedRunner } from '../native/webdriver/mounted-runner.mjs';
import { testBrowser } from './test-browser.mjs';
import { HubActions } from '../native/webdriver/hub-actions.mjs';

useRunnerTestSettings();

for (const mode of ['direct-run', 'pure-direct-run']) test(mode + ' routes a successor past completed recovery only', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async run_mode => {
    const { RunnerWork } = await import('/src/hub/runnerWork.ts');
    const { instructionRoute, verifyDestination } = await import('/src/hub/instructionRoute.ts');
    const { verifyConnection } = await import('/src/hub/runnerSubmission.ts');
    const work = new RunnerWork({ identity: () => ({ session: '1', generation: 2 }) }, () => {});
    work.observe('1', 'ready', { generation: 2, results: [] }, run_mode);
    const turn = (id, start, terminal) => work.receive({ change: 'updated', work: {
      run_mode, observation_id: 'api:' + start, submission_request_id: start, origin: 'api',
      work_id: { kind: 'direct_turn', id: 'turn-' + id }, execution_id: id, owner: 'execution', owner_revision: 0,
      admission: 'admitted', started_event_id: start, event_id: start + Number(terminal), terminal, code: '',
      state: terminal ? 'succeeded' : 'active', outcome: terminal ? 'succeeded' : 'pending',
    } });
    turn('previous', 3, true);
    turn('current', 8, false);
    const reference = { family: 'direct-run', source_exec_run_id: 'previous' };
    const execution = { owned_execution_alive: true };
    const control = { work, observationFresh: true, freshWork: { state: 'blocked' },
      recovery: { connectedRunMode: run_mode, connectedReference: reference, connectedLifecycle: { terminal: false } },
      snapshot: { activity: 'running', observation: { run_mode, execution, attention: {} } } };
    const reason = fn => { try { fn(); } catch (error) { return error.text.key; } };
    const captured = verifyDestination(instructionRoute(control));
    const verify = () => verifyDestination(instructionRoute(control), captured);
    reference.source_exec_run_id = 'other';
    const conflict = reason(verify);
    reference.source_exec_run_id = 'current';
    const refreshed = verify().owner;
    turn('current', 8, true);
    execution.owned_execution_alive = false;
    const settled = reason(verify);
    const connection = { id: '1', generation: 2, runnerSessionId: 'A', connectionGeneration: 2 };
    control.authenticatedConnection = connection;
    const foreground = reason(() => verifyConnection(control, connection, true));
    const session = reason(() => verifyConnection(control, { ...connection, runnerSessionId: 'B' }, false));
    return { owner: captured.owner, refreshed, conflict, settled, foreground, session };
  }, mode);
  expect(result).toEqual({ owner: 'current', refreshed: 'current', conflict: 'runtime.session.ownerConflict',
    settled: 'runtime.session.executionChanged', foreground: 'runtime.session.foregroundConflict',
    session: 'runtime.session.sessionChanged' });
});

async function runner(page, hold = false) {
  await transport(page, undefined, { work: true, auto: true, clipboard: true, workMode: 'dispatch' });
  if (hold) await page.addInitScript(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.request.request.operation === 'work.submit' && !window.releaseSubmit)
        await new Promise(resolve => { window.releaseSubmit = resolve; });
      return invoke(command, args);
    };
  });
  await configure(page);
  await createWork(page);
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const browser = testBrowser(page, expect);
  const { session } = await mountedRunner(browser, 'identity');
  const input = page.locator('.runner-composer textarea');
  const send = async text => { await input.fill(text); await input.press('Enter'); };
  const trace = () => page.evaluate(id => {
    const f = window.__nativeFixture;
    return { work: f.sessions.get(id).feature.requests.filter(r => r.operation === 'work.submit').map(r => r.instruction),
      references: f.referenceRequests.filter(r => r.id === id && r.request.operation !== 'references.list').map(r => r.request.operation), writes: f.writes.length };
  }, session);
  const publish = (phase, owner) => page.evaluate(async ({ id, phase, owner }) => {
    const f = window.__nativeFixture, { feature, control } = f.sessions.get(id);
    const admission = phase === 'admission', live = phase === 'execution', paused = phase === 'paused';
    control.activity = paused ? 'suspended' : 'running';
    Object.assign(control.observation.execution, {
      fresh_work_eligible: false, work_disposition: admission ? 'blocked' : live ? 'executing' : 'continuation',
      work_blocker: admission ? 'admission' : live ? 'execution' : 'workload', work_next_command: '/status',
      work_blocking_reason: admission ? 'Admission pending' : 'Task bound',
      lifecycle_state: admission ? 'INTERACTIVE_READY' : paused ? 'TASK_SUSPENDED' : live ? 'TASK_RUNNING' : 'TASK_STARTING',
      task_phase_active: !admission && !paused, task_authority_retained: !admission, owned_execution_alive: live,
    });
    if (owner) {
      const n = feature.observations.size + 1;
      const work = { observation_id: 'api:' + (900 + n), submission_request_id: 900 + n, origin: 'api',
        work_id: { kind: 'task', id: owner }, owner: 'task_lifecycle', owner_revision: 0, admission: 'admitted',
        run_mode: 'task-run', state: paused ? 'suspended' : 'instruction_admitted', outcome: 'pending', terminal: false,
        event_id: 100 + n, started_event_id: paused ? 99 : 0, execution_id: '', code: '' };
      feature.observations.set(work.observation_id, work);
      f.notify(id, 'work.changed', { change: 'created', work });
    }
    await f.publish(id);
  }, { id: session, phase, owner });
  return { input, send, session, trace, publish, attachments: new HubActions(browser).attachments,
    cards: page.locator('.runner-output-diagnostic'), marker: page.locator('.runner-row.active .status-dot') };
}

for (const mode of ['task-run', 'issue-run'])
test(mode + ' conflict edit isolates the caller and binds registration and Work to scoped Direct', async ({ page }) => {
  const { send, input, session, attachments } = await runner(page);
  await input.fill('caller draft');
  await attachments.dropPaths('runner', ['/caller/keep.txt']);
  const destination = { session_id: 'editor', generation_id: 'generation', exec_run_id: 'execution' };
  const scope = value => page.evaluate(async ([id, scoped_destination, run_mode]) => {
    const f = window.__nativeFixture, { observation } = f.sessions.get(id).control;
    observation.run_mode = run_mode;
    observation.scoped_direct = scoped_destination && { scoped_destination, active_text_input: true,
      active_reference_input: true, allowed_commands: ['/interrupt', '/files'] };
    await f.publish(id);
  }, [session, value, mode]);
  await scope(destination);
  await expect(input).toHaveValue('');
  await attachments.dropPaths('runner', ['/editor/한 글.txt']);
  await expect(input).toHaveAttribute('placeholder', 'Send guidance to the running task');
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  await send('edit only');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .find(r => r.operation === 'work.submit'), session)).toMatchObject({ scoped_destination: destination,
    reference_ids: ['1'.padStart(32, '0')] });
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.map(r => r.request)))
    .toEqual([{ operation: 'references.register', path: '/editor/한 글.txt', scoped_destination: destination }]);
  await scope(undefined);
  await expect(input).toHaveValue('caller draft');
  await expect(page.locator('.attachment-open > span')).toHaveText(['keep.txt']);
});

for (const submission_only of [true, false]) test('steering confirmation after ' +
  (submission_only ? 'native write' : 'acknowledgement'), async ({ page }) => {
  const { send, session, publish, trace, cards } = await runner(page);
  await publish('execution', 'active');
  await send('follow');
  await expect.poll(async () => (await trace()).work).toEqual(['follow']);
  const update = confirmed => page.evaluate(({ id, confirmed, submission_only }) => {
    const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
    const work = { ...feature.work, state: 'delivered', admission: 'admitted', outcome: confirmed ? 'succeeded' : 'pending',
      terminal: confirmed, event_id: confirmed ? 111 : 110, owner: 'input_delivery', execution_id: 'active',
      work_id: { kind: 'task_input', id: 'm' }, presentation_disposition: 'client_required',
      result: { submission_only, confirmation_required: true, confirmed, message_id: 'm' } };
    feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'updated', work });
  }, { id: session, confirmed, submission_only });
  await update(false);
  const status = cards.filter({ hasText: submission_only ? 'Input submitted' : 'Input acknowledged' });
  await expect(status).toHaveCount(0);
  await update(true);
  await expect(status).toHaveCount(0);
  expect((await trace()).work).toEqual(['follow']);
});

test('Issue edit without an active destination cannot submit to the caller or a replacement', async ({ page }) => {
  const { session, input, send, trace, attachments } = await runner(page);
  const scope = generation => page.evaluate(async ([id, generation_id]) => {
    const f = window.__nativeFixture, { observation } = f.sessions.get(id).control;
    observation.run_mode = 'issue-run';
    observation.scoped_direct = { scoped_destination: generation_id
      ? { session_id: 'editor', generation_id, exec_run_id: 'run-' + generation_id } : null };
    await f.publish(id);
  }, [session, generation]);
  await scope(null);
  await expect(page.locator('.composer-destination')).toContainText('Conflict edit changed');
  await send('no destination');
  await expect(input).toHaveValue('no destination');
  await scope('old');
  await expect(input).toHaveValue('');
  await send('/run invalid scoped arguments');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.map(c => c.command)))
    .toContain('/run invalid scoped arguments');
  await input.fill('old draft');
  await attachments.dropPaths('runner', ['/edit/one.txt']);
  await scope('new');
  await expect(input).toHaveValue('');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await scope('old');
  await expect(input).toHaveValue('old draft');
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  expect(await trace()).toMatchObject({ work: [], references: [] });
});

test('a rejected scoped registration refreshes once and retains the original action', async ({ page }) => {
  const { session, send, input, trace, attachments } = await runner(page);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, { control } = f.sessions.get(id);
    control.observation.scoped_direct = { scoped_destination: { session_id: 'editor', generation_id: 'g', exec_run_id: 'e' } };
    await f.publish(id);
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.refreshes = 0;
    bridge.invoke = async (command, args) => {
      if (command === 'runner_refresh_observation') window.refreshes++;
      const result = await invoke(command, args);
      if (command === 'runner_reference' && args.request.operation === 'references.register') {
        f.finishReference(id, result.id, 'rejected');
        Object.assign(control.references.results.find(r => r.id === result.id),
          { code: 'SCOPED_DESTINATION_CHANGED', registrationStatus: 'not_registered', reference: null });
        await f.publish(id);
      }
      return result;
    };
  }, session);
  await attachments.dropPaths('runner', ['/edit/scoped.txt']);
  await send('keep edit');
  await expect.poll(() => page.evaluate(() => window.refreshes)).toBe(1);
  await expect(input).toHaveValue('keep edit');
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  expect(await trace()).toMatchObject({ work: [], references: ['references.register'] });
});

async function verifySelections(page, session, text) {
  const submissions = () => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(r => r.operation === 'work.submit').map(r => [r.instruction, r.reference_ids]), session);
  const ids = Array.from({ length: 6 }, (_, i) => (i + 1).toString(16).padStart(32, '0'));
  await expect.poll(submissions).toEqual([[text, ids.slice(0, 3)], [text, ids.slice(3)], ['only text', []]]);
  const paths = await page.evaluate(() => window.__nativeFixture.referenceRequests.map(r => r.request.path));
  expect(paths).toEqual(['/one/same.txt', '/two/same.txt', expect.any(String),
    expect.any(String), '/two/same.txt', '/one/same.txt']);
}

test('active steering freezes mixed ordered IDs and exact text while a second draft is edited', async ({ page }) => {
  const { send, input, session, publish, attachments, marker } = await runner(page, true);
  await publish('execution', 'active');
  await expect(marker).toHaveAttribute('title', /Executing work/);
  const bytes = PNG.sync.write({ width: 1, height: 1, data: Buffer.from([255, 0, 0, 255]) });
  const paste = () => attachments.pasteImage('runner', { bytes, name: 'paste.png', type: 'image/png' });
  const files = ['/one/same.txt', '/two/same.txt'];
  const text = '  inspect\nthese files  ';
  await attachments.dropPaths('runner', files);
  await paste();
  await expect(page.locator('.attachment-chip')).toHaveCount(3);
  await send(text);
  await page.waitForFunction(() => !!window.releaseSubmit);
  await paste();
  await attachments.dropPaths('runner', files.reverse());
  await expect(page.locator('.attachment-chip')).toHaveCount(3);
  await send(text);
  await send('only text');
  await input.fill('independent');
  await page.evaluate(() => window.releaseSubmit());
  await verifySelections(page, session, text);
  await expect(input).toHaveValue('independent');
});

for (const disposition of ['runner_published', 'client_required']) test('attachment registration diagnostic ' + disposition, async ({ page }) => {
  const { send, trace, input, cards, attachments, publish, marker } = await runner(page);
  await publish('execution', 'active');
  await expect(marker).toHaveAttribute('title', /Executing work/);
  await page.evaluate(disposition => {
    const f = window.__nativeFixture, original = f.finishReference;
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === 'runner_reference' && args.request.operation === 'references.register') {
        original(args.id, result.id, 'rejected');
        Object.assign(f.sessions.get(args.id).control.references.results.find(row => row.id === result.id),
          { code: 'FILE_UNAVAILABLE', presentation_disposition: disposition, reference: null,
            diagnostics: ['access denied', 'check permissions'] });
        await f.publish(args.id);
      }
      return result;
    };
  }, disposition);
  await attachments.dropPaths('runner', ['/fixture/reject.txt']);
  await send('keep this');
  await expect(input).toHaveValue('keep this');
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  expect((await trace()).work).toEqual([]);
  if (disposition === 'runner_published') await expect(cards).toHaveCount(0);
  else await expect(cards).toContainText(['references.register · rejected · /fixture/reject.txt · FILE_UNAVAILABLE · access denied · check permissions']);
});

test('Runner rejection after input admission restores ordered steering without replay', async ({ page }) => {
  const { send, session, publish, marker, input, attachments, trace, cards } = await runner(page);
  await publish('execution', 'active');
  await expect(marker).toHaveAttribute('title', /Executing work/);
  await attachments.dropPaths('runner', ['/fixture/a.txt', '/fixture/b.txt']);
  const text = '  keep\nthis  ';
  await send(text);
  await expect.poll(async () => (await trace()).work).toEqual([text]);
  await expect(input).toHaveValue('');
  await page.evaluate(id => {
    const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
    const work = { ...feature.work, state: 'rejected', admission: 'admitted', outcome: 'rejected',
      terminal: true, event_id: 110, owner: 'input_delivery', code: 'TURN_CLOSED',
      work_id: { kind: 'task_input', id: 'input' }, presentation_disposition: 'client_required' };
    feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'updated', work });
  }, session);
  await expect(cards.filter({ hasText: 'TURN_CLOSED' })).toHaveCount(1);
  await expect(input).toHaveValue(text);
  await expect(page.locator('.attachment-chip')).toContainText(['a.txt', 'b.txt']);
  expect((await trace()).work).toEqual([text]);
});

test('an unconfirmed file parked behind a later draft cannot enter its empty selection', async ({ page }) => {
  const { send, input, attachments, cards } = await runner(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command !== 'runner_reference' || args.request.operation !== 'references.register') return invoke(command, args);
      await new Promise(resolve => { window.finishUncertain = resolve; });
      const response = await invoke(command, args);
      window.__nativeFixture.finishReference(args.id, response.id, 'outcome-unknown');
      return response;
    };
  });
  await attachments.stageFixturePaths('runner', ['/fixture/item.txt']);
  await send('earlier');
  await page.waitForFunction(() => !!window.finishUncertain);
  await input.fill('later');
  await page.evaluate(() => window.finishUncertain());
  await expect(cards).toContainText('REFERENCE_OUTCOME_UNKNOWN');
  await expect(input).toHaveValue('later');
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.map(d => [d.instruction, d.ids])))
    .toEqual([['later', []]]);
  await expect(input).toHaveValue('earlier');
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
});

test('a lost registration acknowledgement uses the unique authenticated receipt', async ({ page }) => {
  const { publish, send, attachments, trace } = await runner(page);
  await publish('execution', 'active');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      const response = await invoke(command, args);
      if (command === 'runner_reference' && args.request.operation === 'references.register') {
        await window.__nativeFixture.publish(args.id);
        throw new Error('Acknowledgement lost');
      }
      return response;
    };
  });
  await attachments.stageFixturePaths('runner', ['/fixture/item.txt']);
  await send('one submission');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.map(d => d.ids)))
    .toEqual([['1'.padStart(32, '0')]]);
  expect((await trace()).references).toEqual(['references.register']);
});

test('commands during admission stay on the command channel with the draft files intact', async ({ page }) => {
  const { publish, send, attachments, trace } = await runner(page);
  await publish('admission');
  await attachments.stageFixturePaths('runner', ['/fixture/later.txt']);
  const command = '  /bad-command   ';
  await send(command);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.map(c => c.command))).toContain(command);
  expect((await attachments.inventory('runner')).items).toHaveLength(1);
  expect((await trace()).work).toEqual([]);
});

test('an invalid command cannot overtake a held instruction', async ({ page }) => {
  const { send, session, input } = await runner(page, true);
  const command = '  /invalid-example  ';
  await send('First instruction');
  await page.waitForFunction(() => !!window.releaseSubmit);
  await send(command);
  await input.fill('Later draft');
  const commands = () => page.evaluate(() => window.__nativeFixture.commands.map(c => c.command));
  expect(await commands()).not.toContain(command);
  await page.evaluate(() => window.releaseSubmit());
  await expect.poll(commands).toContain(command);
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(r => r.operation === 'work.submit').map(r => r.instruction), session)).toEqual(['First instruction']);
  await expect(input).toHaveValue('Later draft');
});

test('fresh draft cannot change destination during registration', async ({ page }) => {
  const { send, input, trace, cards, attachments, publish, marker } = await runner(page);
  await attachments.dropPaths('runner', ['/fixture/unsent.txt']);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'runner_reference' && args.request.operation === 'references.register')
        await new Promise(resolve => { window.releaseRegistration = resolve; });
      return invoke(command, args);
    };
  });
  await send('Unsent fresh draft');
  await page.waitForFunction(() => !!window.releaseRegistration);
  await input.fill('New edit');
  await publish('execution', 'another-task');
  await expect(marker).toHaveAttribute('title', /Executing work/);
  await page.evaluate(() => window.releaseRegistration());
  await expect(cards.filter({ hasText: /execution changed.*another-task/ })).toHaveCount(1);
  await expect(input).toHaveValue('New edit');
  await input.fill('');
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(input).toHaveValue('');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  expect(await trace()).toEqual({ work: [], references: ['references.register'], writes: 0 });
});

test('inventory refusal retains operation and diagnostic without dispatch', async ({ page }) => {
  const { send, input, trace, cards } = await runner(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === 'runner_reference' && args.request.operation === 'references.list') {
        const f = window.__nativeFixture;
        const receipt = f.sessions.get(args.id).control.references.results.find(r => r.id === result.id);
        Object.assign(receipt, { state: 'rejected', code: 'COMMAND_NOT_ALLOWED_IN_STATE',
          inventory: null, diagnostic: 'Runner is binding the previous run' });
        await f.publish(args.id);
      }
      return result;
    };
  });
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    const [id, s] = [...f.sessions][0];
    s.control.references.results.push({ id: 91, operation: 'references.register', state: 'outcome-unknown' });
    await f.publish(id);
  });
  await send('Preserve unsent inventory refusal');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('references.list · rejected · COMMAND_NOT_ALLOWED_IN_STATE · Runner is binding');
  await expect(cards).not.toContainText('Pending inventory is unverified');
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(input).toHaveValue('');
  await input.press('Control+z');
  await expect(input).toHaveValue('Preserve unsent inventory refusal');
  expect((await trace()).work).toEqual([]);
});

test('admitted suspension before execution never reports Discussion start', async ({ page }) => {
  const { send, session, trace } = await runner(page);
  await send('Accepted before suspension');
  await expect.poll(async () => (await trace()).work).toEqual(['Accepted before suspension']);
  await page.evaluate(id => {
    const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
    const work = { ...feature.work, event_id: 2, state: 'suspended', admission: 'admitted',
      work_id: { kind: 'task', id: 'waiting' }, owner: 'task_suspension' };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'updated', work });
  }, session);
  await expect.poll(() => mountedRunner(testBrowser(page, expect), 'submission-state', session))
    .toMatchObject({ detail: { key: 'work.accepted', values: { state: 'suspended' } } });
  await expect(page.getByRole('button', { name: 'Restore failed draft' })).toHaveCount(0);
  expect((await trace()).work).toHaveLength(1);
});

for (const prior of ['idle', 'input'])
test('admitted Task precedes the next activity observation after ' + prior, async ({ page }) => {
  const { send, input, trace, session, cards, attachments } = await runner(page);
  await send('Fresh work');
  if (prior === 'input') await page.evaluate(async id => {
    const f = window.__nativeFixture;
    Object.assign(f.sessions.get(id).control.observation.execution, {
      fresh_work_eligible: false, work_disposition: 'waiting', work_blocker: 'input',
    });
    await f.publish(id);
  }, session);
  await page.waitForFunction(id => window.__nativeFixture.sessions.get(id).feature.work?.state === 'dispatching', session);
  await page.evaluate(id => {
    const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
    const work = { ...feature.work, admission: 'admitted', state: 'instruction_admitted', run_mode: 'task-run',
      owner: 'input_admission', work_id: null, event_id: feature.work.event_id + 1 };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'updated', work });
  }, session);
  await attachments.dropPaths('runner', ['/fixture/independent.txt']);
  const before = await trace();
  for (const n of [1, 2]) {
    await send('Retry');
    await expect(input).toHaveValue('');
    await expect.poll(async () => (await trace()).work).toEqual([...before.work, ...Array(n).fill('Retry')]);
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
    expect((await trace()).references).toEqual([...before.references, 'references.register']);
    if (n === 1) {
      await page.evaluate(id => {
        const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
        const work = { ...feature.work, state: 'rejected', admission: 'rejected', terminal: true,
          outcome: 'rejected', code: 'RUNNER_NOT_IDLE', event_id: 5, presentation_disposition: 'client_required' };
        feature.observations.set(work.observation_id, work);
        f.notify(id, 'work.changed', { change: 'updated', work });
      }, session);
      await expect(cards.filter({ hasText: 'RUNNER_NOT_IDLE' })).toHaveCount(1);
    }
  }
});

async function rejectMissingTarget(page, session, mode) {
  await page.evaluate(({ id, mode }) => {
    const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
    const work = { ...feature.work, event_id: 2, state: 'rejected', admission: 'rejected', outcome: 'rejected',
      terminal: true, owner: 'input_admission', code: 'TARGET_REQUIRED', presentation_disposition: 'client_required' };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'updated', work });
    feature.mode = mode;
  }, { id: session, mode });
}

for (const extra of [false, true]) test('Target correction after image registration, extra file ' + extra, async ({ page }) => {
  const { send, trace, session, cards, attachments } = await runner(page);
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    f.sessions.get(id).feature.config.current.target = '';
    await f.publish(id);
  }, session);
  await expect(quickField(page, 'Project / Target')).toHaveText('—');
  await attachments.dropPaths('runner', ['/fixture/image.png']);
  await send('Describe the image');
  await expect.poll(async () => (await trace()).work).toEqual(['Describe the image']);
  await rejectMissingTarget(page, session, 'started');
  await expect(cards.filter({ hasText: 'TARGET_REQUIRED' })).toHaveCount(1);
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  await chooseQuick(page, 'Project / Target', 'workspace');
  await expect(quickField(page, 'Project / Target')).toHaveText('workspace');
  if (extra) await attachments.dropPaths('runner', ['/fixture/added.txt']);
  await send('Describe the image again');
  await page.waitForFunction(id => window.__nativeFixture.sessions.get(id).feature.work?.state === 'active', session);
  const deliveries = await page.evaluate(() => window.__nativeFixture.deliveredSets);
  expect(deliveries[0].ids).toHaveLength(1);
  expect(deliveries[1].ids).toEqual([...deliveries[0].ids, ...(extra ? [expect.any(String)] : [])]);
  expect(new Set(deliveries[1].ids).size).toBe(extra ? 2 : 1);
  expect((await trace()).references).toEqual(extra ? ['references.register', 'references.register'] : ['references.register']);
});

test('Target correction and two explicit attempts during admission', async ({ page }) => {
  const { send, input, trace, publish, session, cards, marker, attachments } = await runner(page);
  const goal = 'Target\n- Owner: Project\n- Project: Fixture\n\nGoal\n- Check routing.';
  const prefixed = 'Before Target\n' + goal;
  await send(prefixed);
  await expect.poll(async () => (await trace()).work).toEqual([prefixed]);
  await rejectMissingTarget(page, session, 'admitted');
  await expect(cards.filter({ hasText: 'TARGET_REQUIRED' })).toHaveCount(1);
  await send(goal);
  await expect.poll(() => page.evaluate(id => [...window.__nativeFixture.sessions.get(id).feature.observations.values()]
    .map(w => w.admission), session)).toEqual(['rejected', 'admitted']);
  await publish('admission');
  await expect(marker).toHaveAttribute('title', /Preparing work/);
  await attachments.dropPaths('runner', ['/fixture/draft.txt']);
  const before = await trace();
  expect(before.work).toEqual([prefixed, goal]);
  const additional = ['First additional instruction', 'Second additional instruction'];
  for (const [index, text] of additional.entries()) {
    await send(text);
    await expect(input).toHaveValue('');
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
    await expect.poll(async () => (await trace()).work).toEqual([...before.work, ...additional.slice(0, index + 1)]);
  }
  const ids = await page.evaluate(id => [...window.__nativeFixture.sessions.get(id).feature.observations.values()]
    .map(work => work.submission_request_id), session);
  expect(new Set(ids).size).toBe(4);
  await expect(cards.filter({ hasText: 'awaiting admission' })).toHaveCount(0);
  await publish('execution');
  await expect(marker).toHaveAttribute('title', /Executing work/);
  expect((await trace()).references).toEqual([...before.references, 'references.register']);
});

for (const phase of ['preparing', 'paused', 'replacement']) test('queued Task input during ' + phase, async ({ page }) => {
  const { send, input, trace, publish, cards, attachments, marker } = await runner(page, true);
  await publish(phase, 'first');
  await expect(marker).toHaveClass(/running|suspended/);
  await attachments.dropPaths('runner', ['/fixture/draft.txt']);
  const before = await trace();
  await send('first input');
  await page.waitForFunction(() => !!window.releaseSubmit);
  await send('second input');
  await input.fill('later edit');
  await publish('execution', phase === 'replacement' ? 'second' : undefined);
  await expect(marker).toHaveAttribute('title', /Executing work/);
  await page.evaluate(() => window.releaseSubmit());
  if (phase === 'replacement') await expect(cards.filter({ hasText: /execution changed.*first.*second/ })).toHaveCount(1);
  await expect.poll(trace).toEqual({ ...before, references: [...before.references, 'references.register'], work: phase === 'replacement' ? ['first input'] : ['first input', 'second input'] });
  await expect(input).toHaveValue('later edit');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  if (phase === 'replacement') {
    await input.fill('');
    await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
    await expect(input).toHaveValue('');
    expect((await trace()).work).toEqual(['first input']);
  }
});
