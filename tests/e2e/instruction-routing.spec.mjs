import { test, expect, useRunnerTestSettings, transport, configure, createWork } from './runner-test-setup.mjs';
import { chooseQuick } from './quick-settings-actions.mjs';
import { mountedRunner } from '../native/webdriver/mounted-runner.mjs';
import { testBrowser } from './test-browser.mjs';
import { HubActions } from '../native/webdriver/hub-actions.mjs';

useRunnerTestSettings();

async function runner(page, hold = false) {
  await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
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
      references: f.referenceRequests.filter(r => r.id === id).map(r => r.request.operation), writes: f.writes.length };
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

test('fresh draft cannot register or change destination during inventory', async ({ page }) => {
  const { send, input, trace, cards, attachments, publish, marker } = await runner(page);
  await attachments.dropPaths('runner', ['/fixture/unsent.txt']);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'runner_reference' && args.request.operation === 'references.list')
        await new Promise(resolve => { window.releaseInventory = resolve; });
      return invoke(command, args);
    };
  });
  await send('Unsent fresh draft');
  await page.waitForFunction(() => !!window.releaseInventory);
  await input.fill('New edit');
  await publish('execution', 'another-task');
  await expect(marker).toHaveAttribute('title', /Executing work/);
  await page.evaluate(() => window.releaseInventory());
  await expect(cards.filter({ hasText: 'ownership changed' })).toHaveCount(1);
  await expect(input).toHaveValue('New edit');
  await input.fill('');
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(input).toHaveValue('');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  expect(await trace()).toEqual({ work: [], references: ['references.list'], writes: 0 });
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
  const { send, input, trace, session, cards } = await runner(page);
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
  const before = await trace();
  for (const n of [1, 2]) {
    await send('Retry');
    await expect(input).toHaveValue('');
    await expect.poll(async () => (await trace()).work).toEqual([...before.work, ...Array(n).fill('Retry')]);
  }
});

test('Target correction and two explicit attempts during admission', async ({ page }) => {
  const { send, input, trace, publish, session, cards, marker, attachments } = await runner(page);
  const goal = 'Target\n- Owner: Project\n- Project: Fixture\n\nGoal\n- Check routing.';
  const prefixed = 'Before Target\n' + goal;
  await send(prefixed);
  await expect.poll(async () => (await trace()).work).toEqual([prefixed]);
  await page.evaluate(id => {
    const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
    const work = { ...feature.work, event_id: 2, state: 'rejected', admission: 'rejected', outcome: 'rejected',
      terminal: true, owner: 'input_admission', code: 'TARGET_REQUIRED', presentation_disposition: 'client_required' };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(id, 'work.changed', { change: 'updated', work });
    feature.mode = 'admitted';
  }, session);
  await expect(cards.filter({ hasText: 'TARGET_REQUIRED' })).toHaveCount(1);
  await send(goal);
  await expect.poll(() => page.evaluate(id => [...window.__nativeFixture.sessions.get(id).feature.observations.values()]
    .map(w => w.admission), session)).toEqual(['rejected', 'admitted']);
  await publish('admission');
  await expect(marker).toHaveAttribute('title', /Preparing work/);
  await attachments.dropPaths('runner', ['/fixture/draft.txt']);
  const before = await trace();
  expect(before.work).toEqual([prefixed, goal]);
  for (const count of [1, 2]) {
    await send(goal);
    await expect(input).toHaveValue('');
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await expect.poll(async () => (await trace()).work).toEqual([...before.work, ...Array(count).fill(goal)]);
  }
  await publish('execution');
  await expect(marker).toHaveAttribute('title', /Executing work/);
  expect((await trace()).references).toEqual(before.references);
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
  if (phase === 'replacement') await expect(cards.filter({ hasText: 'ownership changed' })).toHaveCount(1);
  await expect.poll(trace).toEqual({ ...before, work: phase === 'replacement' ? ['first input'] : ['first input', 'second input'] });
  await expect(input).toHaveValue('later edit');
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  if (phase === 'replacement') {
    await input.fill('');
    await attachments.remove('runner', 0);
    await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
    await expect(input).toHaveValue('');
    expect((await trace()).work).toEqual(['first input']);
  }
});
