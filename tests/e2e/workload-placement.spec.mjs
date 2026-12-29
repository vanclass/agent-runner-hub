import { test, expect, useRunnerTestSettings, transport, configure, createPrepared as create } from './runner-test-setup.mjs';
import { domain, presentation, display } from './runner-navigation-fixture.mjs';
import { hoverDrop } from './runner-drag-fixture.mjs';

useRunnerTestSettings();

async function workloadPlacementFixture(page, promoted, action) {
  await page.evaluate(async ({ promoted, action }) => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke, fixture = window.__nativeFixture;
    const state = window.__workloadPlacement = { updates: [], standby: 'pty-' + fixture.count() };
    const enable = id => {
      const { control: { features }, feature } = fixture.sessions.get(id);
      if (action === 'reissue') feature.config.current.target = '';
      features.recovery = { version: 1, operations: ['recovery.adopt'], families: ['issue-run', 'design-run', 'art-run'] };
      features.workloadActions = { version: 1, operations: ['workload.reissue', 'workload.settle'] };
    };
    if (promoted) {
      enable(state.standby);
      await fixture.publish(state.standby);
    }
    native.invoke = async (command, args) => {
      if (command === 'plugin:event|emit_to' && args.event === 'workload-recovery-list')
        state.tabs = args.payload.tabs;
      if (command === 'plugin:event|emit_to' && args.event === 'workload-action-update')
        state.updates.push(args.payload);
      if (command === 'runner_feature' && ['recovery.adopt', 'workload.reissue', 'workload.settle'].includes(args.request.request.operation)) {
        state.dispatches = (state.dispatches ?? 0) + 1;
        state.dispatched = structuredClone(args);
        return { state: 'submitted', id: 7900, generation: fixture.sessions.get(args.id).control.features.generation };
      }
      const result = await invoke(command, args);
      if (command === 'pty_open') enable(result);
      return result;
    };
  }, { promoted, action });
}

test('existing recovery rechecks the exact visible session and excludes the spare', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, tray: true });
  await configure(page);
  await create(page);
  await create(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await workloadPlacementFixture(page, true, 'recover');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    for (const id of ['pty-1', 'pty-2']) {
      f.sessions.get(id).control.features.recovery = f.sessions.get('pty-3').control.features.recovery;
      await f.publish(id);
    }
    const reference = { version: 1, family: 'issue-run', issue_run_id: 'ir-41',
      created_by_runner_session_id: 'origin', creation_provenance_digest: 'a'.repeat(64) };
    const delivery = { operation: 'recovery.adopt', fields: { api_version: 1, reference } };
    const candidate = window.__workloadPlacement.candidate = { eligible: true, delivery };
    f.nativeEvent('workload-recovery-watch', { id: 'watch', candidate });
  });
  const sidebar = () => page.locator('.runner-row').evaluateAll(rows => rows.map(r => r.dataset.runnerId));
  const tabs = () => page.evaluate(() => window.__workloadPlacement.tabs);
  const check = async () => {
    const expected = await sidebar();
    await expect.poll(async () => (await tabs())?.map(row => row.tab)).toEqual(expected);
  };
  await check();
  const [first] = await tabs();
  expect(first.reason).toBeUndefined();
  const rows = page.locator('.runner-row');
  const original = await sidebar();
  await hoverDrop(page, rows.first(), rows.last(), true);
  await page.mouse.up();
  await expect.poll(sidebar).toEqual([...original].reverse());
  await check();
  await display(page, 'run-mode');
  await check();
  await display(page, 'custom');
  await check();
  await rows.first().click({ button: 'right' });
  await page.locator('[data-context-item="move"]').press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Move to New Domain' }).click();
  await page.getByRole('textbox', { name: 'Domain name' }).fill('Destination');
  await page.keyboard.press('Enter');
  await check();
  const before = await sidebar();
  await page.locator('.custom-domain-label').first().press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Move', exact: true }).press('ArrowRight');
  await page.getByRole('menuitem', { name: 'Bottom', exact: true }).click();
  await expect.poll(sidebar).toEqual([...before].reverse());
  await check();
  await display(page, 'unified');
  await check();
  const proof = await page.evaluate(first => {
    const { candidate } = window.__workloadPlacement;
    const send = (id, connection) => window.__nativeFixture.nativeEvent('workload-action-start', {
      id, action: 'recover', candidate, destination: { tab: first.tab, connection },
    });
    send('stale', { ...first.connection, generation: -1 });
    send('selected', first.connection);
    send('competing', first.connection);
    return { reference: candidate.delivery.fields.reference };
  }, first);
  const state = () => page.evaluate(() => window.__workloadPlacement);
  await expect.poll(async () => (await state()).updates.filter(u => u.destinationUnavailable).map(u => u.id))
    .toEqual(['stale', 'competing']);
  expect((await state()).dispatched.id).toBe(first.connection.id);
  await finishWorkloadPlacement(page, 'existing', 'recover', proof, false);
  await expect(page.locator('.runner-row.active')).toHaveAttribute('data-runner-id', first.tab);
  expect((await state()).dispatches).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
});

for (const ending of ['late', 'lost', 'cancelled', 'rejected', 'closed', 'direct-run', 'task-run',
  'subagent-run', 'design-run', 'art-run'])
test('explicit recovery settlement ' + ending, async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, tray: true });
  await configure(page);
  await create(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  await workloadPlacementFixture(page, true, 'recover');
  const family = ending.endsWith('-run') ? ending : 'issue-run';
  await page.evaluate(async family => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.features.recovery = {
      ...f.sessions.get('pty-2').control.features.recovery, families: [family],
    };
    await f.publish('pty-1');
    const fields = family === 'issue-run' ? { issue_run_id: 'ir-7',
      created_by_runner_session_id: 'origin', creation_provenance_digest: 'b'.repeat(64) }
      : family === 'task-run' ? { repository_namespace: 'repo', task_number: '7', task_workload_id: 'task' }
      : family === 'direct-run' ? { session_id: 'successor', generation_id: 'gen', thread_id: 't',
        resume_id: '', source_exec_run_id: 'prior' } : { run_id: '1'.repeat(32), digest: 'a'.repeat(64) };
    const reference = { version: 1, family, ...fields };
    const delivery = { operation: 'recovery.adopt', fields: { api_version: 1, reference } };
    const candidate = window.__workloadPlacement.candidate = { eligible: true, delivery };
    f.nativeEvent('workload-recovery-watch', { id: 'pick', candidate });
  }, family);
  const state = () => page.evaluate(() => window.__workloadPlacement);
  await expect.poll(async () => (await state()).tabs?.[0]?.connection?.id).toBe('pty-1');
  const [{ tab, connection }] = (await state()).tabs;
  const submit = id => page.evaluate(({ tab, connection, id }) => {
    window.__nativeFixture.nativeEvent('workload-action-start', {
      action: 'recover', id, candidate: window.__workloadPlacement.candidate, destination: { tab, connection },
    });
  }, { tab, connection, id });
  if (ending === 'closed') {
    await page.locator('.runner-row .nav-row').click({ button: 'right' });
    await page.locator('[data-context-item="close"]').click();
    await page.getByRole('dialog').locator('.tab-close-confirm').click();
    await expect(page.locator('.runner-row')).toHaveCount(0);
    await submit('closed');
    await expect.poll(async () => (await state()).updates.at(-1)?.destinationUnavailable).toBe(true);
    expect((await state()).dispatches).toBeUndefined();
    return;
  }
  await submit('existing');
  await expect.poll(async () => (await state()).dispatched?.id).toBe('pty-1');
  const receipt = stage => page.evaluate(async stage => {
    const f = window.__nativeFixture, { control } = f.sessions.get('pty-1');
    const { reference } = window.__workloadPlacement.candidate.delivery.fields;
    const identity = { id: 7900, operation: 'recovery.adopt', feature: 'recovery', admission: 'queued' };
    if (stage === 'direct-run') {
      control.runnerSessionId = reference.session_id;
      control.presentationGeneration++;
    }
    if (stage === 'lost') {
      control.presentationGeneration++;
      control.runnerSessionId = 'replacement';
    }
    else control.features.results = [...control.features.results.filter(r => r.id !== 7900),
      stage === 'timeout' ? { ...identity, state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' }
        : { ...identity, state: stage === 'rejected' ? 'rejected' : 'accepted', phase: 'completed',
          reply: { outcome_unknown: false, reference, run_mode: reference.family,
            ...(stage !== 'rejected' && { recovery_status: stage === 'cancelled' ? stage : 'recovered' }) } }];
    await f.publish('pty-1');
  }, stage);
  const finished = async () => (await state()).updates.filter(u => u.id === 'existing' && u.stage === 'finished');
  if (ending === 'late' || ending === 'lost') {
    await receipt('timeout');
    await expect.poll(async () => (await finished())[0]?.awaitingReceipt).toBe(true);
    await submit('competing');
    await expect.poll(async () => (await state()).updates.at(-1)?.destinationUnavailable).toBe(true);
  }
  await receipt(ending);
  const outcome = ending === 'late' || family !== 'issue-run' ? 'recovered' : ending === 'lost' ? 'outcome_unknown' : ending;
  await expect.poll(async () => (await finished()).at(-1)).toMatchObject({ outcome });
  await expect.poll(async () => (await finished()).at(-1)?.awaitingReceipt).toBeUndefined();
  expect((await state()).dispatches).toBe(1);
  if (ending === 'cancelled' || ending === 'rejected')
    await expect.poll(async () => (await state()).tabs[0].reason).toBeUndefined();
});

async function startWorkloadPlacement(page, action, family = 'issue-run') {
  const reference = family !== 'issue-run' ? { version: 1, family, run_id: '1'.repeat(32), digest: 'a'.repeat(64) }
    : { version: 1, family, issue_run_id: 'ir-41',
    created_by_runner_session_id: 'origin', creation_provenance_digest: 'a'.repeat(64) };
  const selection = action === 'settle' ? { candidate_id: 'task-fixture', evidence: 'b'.repeat(64) }
    : { issue_run_id: 'ir-41', evidence: 'b'.repeat(64) };
  const operation = { recover: 'recovery.adopt', reissue: 'workload.reissue', settle: 'workload.settle' }[action];
  const fields = { api_version: 1, ...(action === 'recover' ? { reference } : { selection }) };
  await page.evaluate(({ action, operation, fields }) => {
    window.__nativeFixture.nativeEvent('workload-action-start', {
      id: 'workload-placement', action, candidate: { eligible: true, origin: { owner: 'Project', project: 'Exact' }, delivery: { operation, fields } },
    });
  }, { action, operation, fields });
  await expect.poll(() => page.evaluate(() => window.__workloadPlacement.dispatched))
    .toMatchObject({ request: { request: { ...fields, operation } } });
  return { reference, selection };
}

async function finishWorkloadPlacement(page, scenario, action, proof, promoted) {
  await page.evaluate(async ({ scenario, action, proof, promoted }) => {
    const { dispatched, standby } = window.__workloadPlacement, fixture = window.__nativeFixture;
    if ((dispatched.id === standby) !== promoted) throw new Error('Unexpected standby ownership');
    const { operation } = dispatched.request.request;
    const result = { id: 7900, feature: dispatched.request.feature, operation, phase: 'completed',
      state: scenario === 'failed' ? 'failure' : scenario === 'unverified' ? 'outcome-unknown' : 'accepted',
      admission: 'queued', reply: { outcome_unknown: scenario === 'unverified' } };
    if (action === 'recover') Object.assign(result.reply, { reference: proof.reference, run_mode: proof.reference.family,
      recovery_status: { cancelled: 'cancelled', failed: 'blocked', unverified: 'unverified' }[scenario] ?? 'recovered' });
    if (action === 'reissue') Object.assign(result.reply, { selection: proof.selection, original_issue_run_id: 'ir-41',
      new_issue_run_id: 'ir-42', execution_outcome: 'not_started', run_mode: 'issue-run' });
    if (action === 'settle') Object.assign(result.reply, { selection: proof.selection, outcome: 'success', worktree_absent: true });
    fixture.sessions.get('pty-1').control.features.results.push(result);
    await fixture.publish('pty-1');
    const { control } = fixture.sessions.get(dispatched.id);
    if (scenario === 'superseded') {
      control.presentationGeneration++;
      control.runnerSessionId = 'competing-runner';
    }
    control.features.results.push(result);
    await fixture.publish(dispatched.id);
  }, { scenario, action, proof, promoted });
}

for (const scenario of ['fresh', 'promoted', 'cancelled', 'failed', 'unverified', 'superseded', 'reissue', 'settle']) {
  test(`navigation places the exact Workload Management destination (${scenario})`, async ({ page }, info) => {
    const action = scenario === 'reissue' || scenario === 'settle' ? scenario : 'recover';
    await transport(page, undefined, { auto: true, work: true, tray: true });
    await configure(page);
    await create(page);
    const peer = await page.locator('.runner-row.active').getAttribute('data-runner-id');
    const checkCustom = ['fresh', 'promoted', 'reissue'].includes(scenario);
    if (checkCustom) await display(page, 'custom');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.some(a => a.id === 'pty-2'))).toBe(true);
    await display(page, 'run-mode');
    const promoted = scenario !== 'fresh';
    await workloadPlacementFixture(page, promoted, action);
    const proof = await startWorkloadPlacement(page, action);
    const destination = await page.locator('.runner-row').evaluateAll(
      (rows, peer) => rows.find(r => r.dataset.runnerId !== peer)?.dataset.runnerId, peer);
    expect(destination).toBeTruthy();
    const tab = page.locator(`.runner-row[data-runner-id="${destination}"]`);
    await expect(domain(page, action === 'settle' ? 'task-run' : 'issue-run').locator(tab)).toBeVisible();
    await expect.poll(async () => (await presentation(page)).affinities[destination]).toBe('task-run');
    const before = await presentation(page);
    expect(before.executedModes).toEqual([]);
    if (checkCustom) expect(before.customDomains[0].tabs).toEqual([peer, destination]);

    await finishWorkloadPlacement(page, scenario, action, proof, promoted);
    const expected = { fresh: 'recovered', promoted: 'recovered', failed: 'blocked',
      cancelled: 'cancelled', unverified: 'unverified', superseded: 'outcome_unknown', reissue: 'allocated', settle: 'settled' }[scenario];
    const finished = () => page.evaluate(() => window.__workloadPlacement.updates.find(r => r.stage === 'finished'));
    await expect.poll(finished).toMatchObject({ id: 'workload-placement', outcome: expected });
    const confirmed = ['recovered', 'allocated'].includes(expected);
    await expect(domain(page, confirmed ? 'issue-run' : 'task-run').locator(tab)).toBeVisible();
    await expect.poll(async () => (await presentation(page)).affinities[destination]).toBe(confirmed ? 'issue-run' : 'task-run');
    const after = await presentation(page);
    expect(after.affinities[peer]).toBe('task-run');
    expect(after.executedModes).toEqual([]);
    await expect(page.locator('.runner-row.active')).toHaveAttribute('data-runner-id', expected === 'recovered' ? destination : peer);
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(session => session.feature.requests).filter(request => request.operation === 'work.submit'))).toEqual([]);
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
      session.feature.config.requests.filter(r => /\.(plan|apply|select_provider)$/.test(r.operation))))).toEqual([]);
    if (scenario === 'reissue') expect((await finished()).result).toMatchObject({
      original_issue_run_id: 'ir-41', new_issue_run_id: 'ir-42', execution_outcome: 'not_started',
    });
    await info.attach('destination-affinity', { contentType: 'application/json', body: JSON.stringify({
      scenario, destination, promoted, before: before.affinities[destination], after: after.affinities[destination],
      outcome: expected,
    }) });
  });
}

for (const family of ['design-run', 'art-run']) {
  test(family + ' adopts only the selected checkpoint without replay', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, tray: true });
    await configure(page);
    await create(page);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.some(a => a.id === 'pty-2'))).toBe(true);
    await display(page, 'run-mode');
    await workloadPlacementFixture(page, true, 'recover');
    const proof = await startWorkloadPlacement(page, 'recover', family);
    expect(await page.evaluate(() => window.__workloadPlacement.dispatched.request.request))
      .toEqual({ operation: 'recovery.adopt', api_version: 1, reference: proof.reference });
    await expect(domain(page, family).locator('.runner-row')).toHaveCount(1);
    await finishWorkloadPlacement(page, 'promoted', 'recover', proof, true);
    await expect.poll(() => page.evaluate(() => window.__workloadPlacement.updates.find(r => r.stage === 'finished')))
      .toMatchObject({ outcome: 'recovered' });
    await expect(domain(page, family).locator('.runner-row.active')).toBeVisible();
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  });
}

for (const ending of ['late receipt', 'lost connection']) {
  test(`Force Publish keeps its original receipt after the local deadline (${ending})`, async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, tray: true });
    await configure(page);
    await create(page);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.some(a => a.id === 'pty-2'))).toBe(true);
    await workloadPlacementFixture(page, true, 'settle');
    const { selection } = await startWorkloadPlacement(page, 'settle');
    const finished = () => page.evaluate(() => window.__workloadPlacement.updates.filter(r => r.stage === 'finished'));
    // Each step replaces the native receipt for request 7900 on the dispatched tab only.
    const receipt = (change, extra = {}) => page.evaluate(async ({ change, extra }) => {
      const { dispatched } = window.__workloadPlacement, fixture = window.__nativeFixture;
      const { control } = fixture.sessions.get(dispatched.id);
      const results = control.features.results.filter(result => result.id !== 7900);
      control.features.results = [...results, { id: 7900, feature: 'workload_actions', operation: 'workload.settle',
        admission: 'queued', ...change }, ...(extra.other ? [extra.other] : [])];
      if (extra.runnerSessionId) {
        control.presentationGeneration++;
        control.runnerSessionId = extra.runnerSessionId;
      }
      await fixture.publish(dispatched.id);
    }, { change, extra });
    await receipt({ state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT', reply: null });
    await expect.poll(finished).toEqual([expect.objectContaining({ id: 'workload-placement', outcome: 'outcome_unknown',
      awaitingReceipt: true, diagnostic: expect.objectContaining({ failure_code: 'CONTROL_COMPLETION_TIMEOUT' }) })]);
    const reply = { selection, outcome: 'success', outcome_unknown: false, owner_status: 'SUCCESS',
      task_number: '7', worktree_absent: true };
    // A completed receipt for another request on the same tab cannot settle the original.
    await receipt({ state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT', reply: null }, {
      other: { id: 7901, feature: 'workload_actions', operation: 'workload.settle', admission: 'queued',
        state: 'accepted', phase: 'completed', reply },
      ...(ending === 'lost connection' && { runnerSessionId: 'competing-runner' }),
    });
    if (ending === 'late receipt') {
      await page.waitForTimeout(200);
      expect(await finished()).toHaveLength(1);
      await receipt({ state: 'accepted', phase: 'completed', code: null, reply });
      await expect.poll(finished).toHaveLength(2);
      expect((await finished())[1]).toMatchObject({ id: 'workload-placement', outcome: 'settled',
        result: { task_number: '7', worktree_absent: true } });
      expect((await finished())[1].awaitingReceipt).toBeUndefined();
    } else {
      await expect.poll(finished).toHaveLength(2);
      expect((await finished())[1]).toMatchObject({ outcome: 'outcome_unknown',
        diagnostic: { failure_code: 'CONTROL_COMPLETION_TIMEOUT' } });
      expect((await finished())[1].awaitingReceipt).toBeUndefined();
      await receipt({ state: 'accepted', phase: 'completed', code: null, reply });
      await page.waitForTimeout(200);
      expect(await finished()).toHaveLength(2);
    }
  });
}

test('opens Workload Management from Tools by click and keyboard in both menu layouts', async ({ page }) => {
  await transport(page);
  await configure(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.workloadOpens = [];
    native.invoke = (command, args) => {
      if (command !== 'workload_management_open') return invoke(command, args);
      window.workloadOpens.push(args);
      return window.workloadOpens.length === 3 ? Promise.reject('Management window unavailable') : Promise.resolve();
    };
  });
  const tools = page.getByRole('button', { name: 'Tools', exact: true });
  const panel = page.locator('#application-menu-panel');
  const management = panel.getByRole('menuitem', { name: 'Workload Management' });
  await page.locator('[data-menu-trigger="runner"]').click();
  await tools.hover();
  const entries = panel.getByRole('menuitem');
  await expect(management).toBeEnabled();
  await expect(entries.first()).toHaveAccessibleName('Workload Management');
  expect(await page.evaluate(() => window.workloadOpens)).toEqual([]);
  await management.click();
  await expect(panel).toHaveCount(0);
  await expect(tools).toBeFocused();
  await tools.press('ArrowDown');
  await page.keyboard.press('Home');
  await expect(management).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tools).toBeFocused();
  await page.setViewportSize({ width: 440, height: 740 });
  const compact = page.locator('[data-menu-trigger="compact"]');
  await compact.click();
  await panel.getByRole('menuitem', { name: 'Tools', exact: true }).press('ArrowRight');
  await management.press('Space');
  await expect(compact).toBeFocused();
  await expect(page.locator('.application-menu [role="alert"]')).toHaveText('Management window unavailable');
  expect(await page.evaluate(() => window.workloadOpens.map(args => ({ keys: Object.keys(args).sort(), destination: args.destination }))))
    .toEqual(Array.from({ length: 3 }, () => ({ keys: ['appearance', 'destination', 'root'], destination: {} })));
});
