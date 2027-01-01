import { chooseQuick } from './quick-settings-actions.mjs';
import { mountedRunner } from '../native/webdriver/mounted-runner.mjs';
import { testBrowser } from './test-browser.mjs';
import { HubActions } from '../native/webdriver/hub-actions.mjs';
import { PNG } from 'pngjs';
import { test, expect, useRunnerTestSettings, transport, configure, createWork as create } from './runner-test-setup.mjs';

useRunnerTestSettings();

async function publishSubmissionOutcome(page, session, producerWork, fixtureCode = 'TARGET_BINDING_MISMATCH', disposition) {
  await page.waitForFunction(session => {
    const f = window.__nativeFixture.sessions.get(session)?.feature;
    return f?.work && f.work.state === 'dispatching';
  }, session);
  await page.evaluate(({ session, producerWork, fixtureCode, disposition }) => {
    const f = window.__nativeFixture;
    const feature = f.sessions.get(session).feature;
    const work = producerWork ?? { ...feature.work, event_id: feature.work.event_id + 1, state: 'rejected',
      admission: 'rejected', outcome: 'rejected', terminal: true, owner: 'input_admission',
      code: fixtureCode, presentation_disposition: disposition };
    if (producerWork && producerWork.observation_id !== feature.work.observation_id)
      throw new Error('Runner trace request does not match Hub dispatch');
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(session, 'work.changed', { change: 'updated', work });
  }, { session, producerWork, fixtureCode, disposition });
}

for (const single of [false, true]) test('Command rejection receipts stay visible ' + (single ? '(Single Entry)' : '(Runner)'), async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true });
  await configure(page);
  if (!single) await create(page);
  for (const [command, code] of [
    ['/files invalid-argument', 'RUNNER_COMMAND_USAGE_INVALID'],
    ['/resume', 'COMMAND_NOT_ALLOWED_IN_STATE'],
  ]) {
    if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    const input = page.locator('textarea[data-instruction]');
    await input.fill(command); await input.press('Enter');
    await page.waitForFunction(command => window.__nativeFixture.commands.at(-1)?.command === command, command);
    await page.evaluate(({ command, code }) => {
      const fixture = window.__nativeFixture, { id } = fixture.commands.at(-1);
      const result = fixture.sessions.get(id).control.results.find(item => item.command === command);
      Object.assign(result, { state: 'rejected', phase: 'completed', code });
      return fixture.publish(id);
    }, { command, code });
    const card = page.locator('.runner-output-diagnostic').filter({ hasText: code });
    await expect(card).toBeVisible();
    await expect(card).toContainText(command.split(' ')[0]);
    await expect(card).not.toContainText('Instruction was not accepted');
    await expect(page.locator('.hub-activity')).toBeEmpty();
  }
});

for (const single of [false, true]) test('Late published rejection releases only the submitted selection in '
  + (single ? 'Single Entry' : 'Runner'), async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch', clipboard: true });
  await configure(page); await create(page);
  const home = page.getByRole('button', { name: 'Single Entry', exact: true });
  if (single) { await home.click(); await chooseQuick(page, 'Run Mode', 'Task Run'); }
  const browser = testBrowser(page, expect);
  const surface = single ? 'single-entry' : 'runner';
  const { attachments } = new HubActions(browser);
  const input = page.locator('textarea[data-instruction]');
  await attachments.dropPaths(surface, ['/fixture/first.txt']);
  await input.fill('First request'); await input.press('Enter');
  await page.waitForFunction(() => window.__nativeFixture.deliveredSets.length === 1);
  const session = await page.evaluate(() => window.__nativeFixture.deliveredSets[0].id);
  const state = () => mountedRunner(browser, 'submission-state', session);
  await expect.poll(state).toMatchObject({ attachmentLocked: false });
  if (single) await home.click();
  await input.fill('Keep this edit');
  await attachments.dropPaths(surface, ['/fixture/new.txt']);
  await publishSubmissionOutcome(page, session, undefined, 'TARGET_REQUIRED', 'runner_published');
  if (single) await expect(page.locator('.hub-activity')).toContainText('TARGET_REQUIRED');
  await expect(input).toHaveValue('Keep this edit');
  await expect(page.locator('.attachment-open[title="/fixture/new.txt"]')).toBeVisible();
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  if (single) await page.locator('.runner-row .nav-row').last().click();
  await expect.poll(state).toMatchObject({ attachmentLocked: false });
  await expect(page.locator('.runner-output-status')).toHaveCount(0);
  await expect(page.locator('.runner-output-diagnostic')).toHaveCount(0);
  await expect(page.locator('.attachment-chip').filter({ hasText: 'first.txt' })).toHaveCount(single ? 1 : 0);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toHaveLength(1);
});

test('Separate Resume failures keep their own Task diagnostics after repeated snapshots', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, captureHubLog: true });
  await configure(page); await create(page);
  const input = page.locator('.runner-composer textarea');
  const cards = page.locator('.runner-output-diagnostic').filter({ hasText: '/resume' });
  for (const n of [1, 2]) {
    await input.fill('/resume'); await input.press('Enter');
    await page.waitForFunction(n => window.__nativeFixture.commands.filter(c => c.command === '/resume').length === n, n);
    await page.evaluate(async n => {
      const f = window.__nativeFixture, { id } = f.commands.at(-1);
      const result = f.sessions.get(id).control.results.filter(item => item.command === '/resume').at(-1);
      Object.assign(result, { state: 'failure', phase: 'completed', code: 'RESUME_FAILED_' + n,
        presentation_disposition: 'client_required' });
      await f.publish(id);
      await f.publish(id);
    }, n);
    await expect(cards).toHaveCount(n);
    await expect(cards.filter({ hasText: 'RESUME_FAILED_' + n })).toHaveCount(1);
  }
  await expect(page.getByText(/Instruction was not accepted/)).toHaveCount(0);
});

test('Late presentation retires only its own repeated Work rejection', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch', clipboard: true });
  await configure(page); await create(page);
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const browser = testBrowser(page, expect);
  const { session } = await mountedRunner(browser, 'identity');
  const input = page.locator('.runner-composer textarea');
  const cards = page.locator('.runner-output-diagnostic');
  const instruction = 'Target\nOwner: Project\nProject: Fixture\n\nKeep this draft';
  const code = 'TARGET_BINDING_MISMATCH';
  await new HubActions(browser).attachments.dropPaths('runner', ['/fixture/draft.txt']);
  for (const count of [1, 2]) {
    await input.fill(instruction); await input.press('Enter');
    await publishSubmissionOutcome(page, session, undefined, code, count === 2 ? 'future_value' : undefined);
    await expect(cards.filter({ hasText: code })).toHaveCount(count);
  }
  const publish = index => page.evaluate(({ session, index }) => {
    const fixture = window.__nativeFixture, feature = fixture.sessions.get(session).feature;
    const original = [...feature.observations.values()].filter(work => work.code === 'TARGET_BINDING_MISMATCH')[index];
    const work = { ...original, presentation_disposition: 'runner_published',
      event_id: Math.max(...[...feature.observations.values()].map(row => row.event_id)) + 1 };
    feature.observations.set(work.observation_id, work);
    fixture.notify(session, 'work.changed', { change: 'updated', work });
  }, { session, index });
  await page.evaluate(session => window.__nativeFixture.emit(session, '\r\nTARGET_BINDING_MISMATCH\r\n'), session);
  await expect(cards.filter({ hasText: code })).toHaveCount(2);
  await publish(0);
  await expect(cards.filter({ hasText: code })).toHaveCount(1);
  await publish(1);
  await expect(cards.filter({ hasText: code })).toHaveCount(0);
  await expect(cards.filter({ hasText: 'Instruction not sent' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.map(r => r.request.operation)))
    .toEqual(['references.list', 'references.register', 'references.list']);
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(input).toHaveValue(instruction);
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  await new HubActions(browser).attachments.remove('runner', 0);
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.at(-1).request))
    .toEqual({ operation: 'references.remove', reference_id: '1'.padStart(32, '0') });
});

test('Admitted Task validation failure keeps the work identity without restoring or resending the draft', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
  await configure(page); await create(page);
  const { session } = await mountedRunner(testBrowser(page, expect), 'identity');
  const input = page.locator('.runner-composer textarea');
  await input.fill('Validate once'); await input.press('Enter');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.work?.state, session))
    .toBe('dispatching');
  await page.evaluate(id => {
    const f = window.__nativeFixture, feature = f.sessions.get(id).feature;
    const work = { ...feature.work, run_mode: 'task-run', work_id: { kind: 'task', id: 'test-workload' },
      state: 'failed', admission: 'admitted', outcome: 'failed', terminal: true, owner: 'task_lifecycle',
      event_id: feature.work.event_id + 2, started_event_id: feature.work.event_id + 1,
      code: 'BROWSER_CLEANUP_UNCONFIRMED', result: { stage: 'validation', recommended_next_action: 'inspect status' } };
    f.notify(id, 'work.changed', { change: 'updated', work });
    f.notify(id, 'work.changed', { change: 'updated', work: { ...work, event_id: work.event_id + 1 } });
  }, session);
  const card = page.locator('.runner-output-diagnostic').filter({ hasText: 'BROWSER_CLEANUP_UNCONFIRMED' });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('test-workload');
  await expect(card).toContainText('validation');
  await expect(input).toHaveValue('');
  await expect(page.getByText(/Instruction was not accepted/)).toHaveCount(0);
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(r => r.operation === 'work.submit').length, session)).toBe(1);
});

for (const sequence of ['validation', 'already incomplete'])
test('Admitted Task recovery records one failure without rejection during ' + sequence, async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch', captureHubLog: true });
  await configure(page); await create(page);
  const browser = testBrowser(page, expect);
  const { session } = await mountedRunner(browser, 'identity');
  const input = page.locator('.runner-composer textarea');
  await input.fill('Validate once'); await input.press('Enter');
  await page.waitForFunction(id => window.__nativeFixture.sessions.get(id).feature.work?.state === 'dispatching', session);
  const publish = changes => page.evaluate(({ session, changes }) => {
    const f = window.__nativeFixture, feature = f.sessions.get(session).feature;
    const work = { ...feature.work, ...changes, event_id: feature.work.event_id + 1 };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(session, 'work.changed', { change: 'updated', work });
    return work;
  }, { session, changes });
  const footer = page.locator('.composer-area + .hub-activity');
  await expect(footer).toContainText('Waiting for Runner to confirm delivery');
  await expect(footer).toHaveCSS('height', '22px');
  await expect(page.locator('.runner-output-diagnostics')).toHaveCount(0);
  const code = 'BROWSER_CLEANUP_UNCONFIRMED';
  await publish({ admission: 'admitted', run_mode: 'task-run', state: 'instruction_admitted', owner: 'input_admission',
    result: null, presentation_disposition: null, interruption_event_id: 0, termination_action: '', operation_id: '' });
  await expect(footer).toBeEmpty();
  await publish({ work_id: { kind: 'task', id: 'cleanup-workload' }, owner: 'task' });
  const bound = await publish({ owner: 'task_lifecycle' });
  await expect.poll(async () => (await mountedRunner(browser, 'state')).work?.owner).toBe('task_lifecycle');
  await expect(footer).toBeEmpty();
  await expect(footer).toHaveCSS('height', '22px');
  await expect(page.locator('.runner-output-diagnostics')).toHaveCount(0);
  await publish({ state: 'execution_started', started_event_id: bound.event_id + 1,
    execution_id: 'exec', owner: 'execution_turn' });
  await publish({ state: 'active' });
  await publish({ owner: 'task_lifecycle' });
  const cards = page.locator('.runner-output-diagnostic');
  const outcomes = () => page.evaluate(() => window.__nativeFixture.logRecords
    .filter(record => record.operation === 'work-outcome').map(record => record.code));
  if (sequence === 'validation') {
    await publish({ state: 'unknown', outcome: 'unknown', code: 'WORK_OUTCOME_UNKNOWN', owner: 'submission_result' });
    await publish({ state: 'active', outcome: 'pending', owner: 'task_lifecycle', code: '' });
    await publish({ presentation_disposition: 'runner_published' });
  } else {
    await publish({ state: 'suspended', owner: 'task_suspension' });
    await publish({ state: 'incomplete', outcome: 'incomplete', owner: 'task_lifecycle' });
    await expect.poll(outcomes).toContain('incomplete');
  }
  await expect(cards).toHaveCount(0);
  await publish({ state: 'incomplete', outcome: 'incomplete', code, presentation_disposition: null });
  await publish({});
  await expect.poll(outcomes).toEqual([sequence === 'validation' ? 'WORK_OUTCOME_UNKNOWN' : 'incomplete', code]);
  await expect(cards).toHaveCount(0);
  await expect(input).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Restore failed draft' })).toHaveCount(0);
  expect((await mountedRunner(browser, 'state')).work).toMatchObject({
    code, terminal: false, admission: 'admitted', outcome: 'incomplete', work_id: { id: 'cleanup-workload' },
  });
  await publish({ state: 'active', outcome: 'pending', code: '' });
  await expect(cards).toHaveCount(0);
  expect((await outcomes()).filter(item => item === code)).toHaveLength(1);
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(r => r.operation === 'work.submit').length, session)).toBe(1);
});

test('Terminal not_started retires uncertainty and the same composer sends again', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
  await configure(page); await create(page);
  const browser = testBrowser(page, expect);
  const { session } = await mountedRunner(browser, 'identity');
  const input = page.locator('.runner-composer textarea');
  const cards = page.locator('.runner-output-diagnostic');
  const code = 'TASK_START_WORKTREE_LOCK_ACQUISITION_FAILED';
  await input.fill('First instruction'); await input.press('Enter');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id)?.feature.work?.state, session))
    .toBe('dispatching');
  const publish = changes => page.evaluate(({ session, changes }) => {
    const f = window.__nativeFixture, feature = f.sessions.get(session).feature;
    const work = { ...feature.work, ...changes, event_id: feature.work.event_id + 1 };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(session, 'work.changed', { change: 'updated', work });
  }, { session, changes });
  await publish({ state: 'unknown', outcome: 'unknown', admission: 'admitted' });
  await expect(cards.filter({ hasText: 'Instruction delivery is unconfirmed' })).toHaveCount(1);
  await publish({ state: 'failed', outcome: 'failed', terminal: true, code, result: { execution_outcome: 'not_started' } });
  await expect(cards.filter({ hasText: 'Instruction delivery is unconfirmed' })).toHaveCount(0);
  await expect(cards.filter({ hasText: 'Runner could not start work' })).toContainText(code);
  await input.fill('Second instruction'); await input.press('Enter');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(r => r.operation === 'work.submit').map(r => r.instruction), session))
    .toEqual(['First instruction', 'Second instruction']);
});

test('Work rejection preserves distinct Runner failure details and next action', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
  await configure(page); await create(page);
  const { session } = await mountedRunner(testBrowser(page, expect), 'identity');
  const input = page.locator('.runner-composer textarea');
  await input.fill('Review the project'); await input.press('Enter');
  await page.waitForFunction(id => window.__nativeFixture.sessions.get(id).feature.work?.state === 'dispatching', session);
  const work = await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.work, session);
  await publishSubmissionOutcome(page, session, { ...work, event_id: work.event_id + 1,
    admission: 'rejected', state: 'rejected', outcome: 'rejected', terminal: true, owner: 'input_admission',
    code: 'TARGET_REQUIRED', presentation_disposition: 'client_required', result: {
      failed_step: 'admit_instruction', actual_result: 'Target is unset', recommended_next_action: 'Choose a project',
      secondary_diagnostics: [{ failure_code: 'PROJECT_UNAVAILABLE', child_reason: 'Missing checkout' }],
    } });
  const card = page.locator('.runner-output-diagnostic');
  for (const detail of ['TARGET_REQUIRED', 'admit_instruction', 'Target is unset', 'Choose a project',
    'PROJECT_UNAVAILABLE', 'Missing checkout']) await expect(card).toContainText(detail);
});

for (const disposition of ['runner_published', 'silent', 'client_required', 'unavailable', null]) {
  test(`Work rejection honors ${disposition} receipt evidence`, async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
    await configure(page); await create(page);
    const { session } = await mountedRunner(testBrowser(page, expect), 'identity');
    const input = page.locator('.runner-composer textarea');
    const code = 'RUNNER_NOT_IDLE';
    await input.fill('Keep this exact request'); await input.press('Enter');
    await publishSubmissionOutcome(page, session, undefined, code, disposition);
    await expect.poll(async () => (await mountedRunner(testBrowser(page, expect), 'submission-state',
      { session, instruction: 'Keep this exact request' }))?.work.at(-1)?.evidence)
      .toMatchObject({ code, presentation_disposition: disposition });
    if (disposition === 'runner_published') {
      const status = page.locator('.runner-output-status[role=status]');
      await expect(status).toHaveCount(0);
      await page.evaluate(({ session, code }) => window.__nativeFixture.emit(session, '\r\n' + code + '\r\n'), { session, code });
      await expect(page.locator('.terminal-host .xterm-rows')).toContainText(code);
      await expect(input).toHaveValue('');
      await input.press('Control+z');
      await expect(input).toHaveValue('Keep this exact request');
      await input.press('Control+y');
      await expect(input).toHaveValue('');
    }
    await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
    if (disposition !== 'runner_published')
      await expect(page.locator('.runner-output-status').filter({ hasText: code })).toHaveCount(0);
    await expect(page.locator('.runner-output-diagnostic').filter({ hasText: code }))
      .toHaveCount(['runner_published', 'silent'].includes(disposition) ? 0 : 1);
    await expect(page.locator('.hub-activity')).toBeEmpty();
  });
}

for (const mode of ['Pure Direct Run', 'Direct Run', 'Issue Run', 'Subagent Run']) {
  test(`Runner tab forwards ${mode} text and shows a rejection before Work exists`, async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'rejected-before-work' });
    await configure(page); await create(page);
    await chooseQuick(page, 'Run Mode', mode);
    const browser = testBrowser(page, expect);
    const { session } = await mountedRunner(browser, 'identity');
    await page.evaluate(async session => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get(session).feature.config.current.target = '';
      await fixture.publish(session);
    }, session);
    const editor = page.locator('.runner-composer textarea');
    const instruction = '  Keep this exact text  ';
    await editor.fill(instruction);
    await editor.press('Enter');
    const diagnostic = page.locator('.runner-output-diagnostic');
    await expect(diagnostic).toContainText('FIXTURE_TARGET_REQUIRED');
    await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
    const attempt = await mountedRunner(browser, 'submission-state', { session, instruction });
    expect(attempt.work).toEqual([expect.objectContaining({ matchesInstruction: true,
      requestId: expect.any(Number), receiptState: 'rejected', notSent: false, uncertain: false })]);
    expect(attempt.work[0].evidence).toBeUndefined();
    const deliveries = await page.evaluate(() => window.__nativeFixture.deliveredSets);
    expect(deliveries).toEqual([{ id: session, instruction, ids: [] }]);
  });
}

async function holdStartup(page) {
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (command, args) => command === 'pty_open'
      ? new Promise((resolve, reject) => {
          bridge.invoke = invoke;
          window.__releaseTabStartup = () => invoke(command, args).then(id => { resolve(id); return id; }, reject);
        })
      : invoke(command, args);
  });
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await expect.poll(() => page.evaluate(() => !!window.__releaseTabStartup)).toBe(true);
  return page.locator('.runner-composer textarea');
}

for (const single of [false, true]) test(`Runner shape refusal stays distinct from unsent input (${single ? 'Single Entry' : 'Runner'})`, async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'invalid-work-request' });
  await configure(page);
  if (!single) await create(page);
  const instruction = '  안녕 🌍\n    preserve this  \n';
  const input = page.locator('textarea[data-instruction]');
  await input.fill(instruction);
  await input.press('Enter');
  const browser = testBrowser(page, expect);
  let session;
  await expect.poll(async () => {
    session = (await mountedRunner(browser, 'identity'))?.session;
    const state = session && await mountedRunner(browser, 'submission-state', { session, instruction });
    return state?.work;
  }).toEqual([expect.objectContaining({ matchesInstruction: true, requestId: expect.any(Number),
    receiptState: 'rejected', receiptCode: 'INVALID_WORK_REQUEST', notSent: false, uncertain: false })]);
  const feedback = page.locator('.runner-output-diagnostic');
  await expect(feedback).toContainText('INVALID_WORK_REQUEST');
  await page.evaluate(id => window.__nativeFixture.emit(id, '\r\nRunner diagnostic: INVALID_WORK_REQUEST\r\n'), session);
  await expect.poll(async () => (await mountedRunner(browser, 'buffer')).full).toContain('INVALID_WORK_REQUEST');
  await expect(feedback).toContainText('INVALID_WORK_REQUEST');
});

test('Runner startup queues commands and instructions with their original attachments', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, clipboard: true, workMode: 'started',
    pendingStartups: ['pty-1', 'pty-2'] });
  await configure(page);
  const input = await holdStartup(page);
  await expect(input).toBeEditable();
  const hub = new HubActions(testBrowser(page, expect));
  await input.fill('/help?'); await input.press('End'); await input.press('Backspace'); await input.press('Enter');
  await expect(input).toHaveValue('');
  await hub.attachments.dropPaths('runner', ['/fixture/image.png', '/fixture/dropped.txt']);
  const bytes = PNG.sync.write({ width: 1, height: 1, data: Buffer.from([31, 87, 201, 255]) });
  await hub.attachments.pasteImage('runner', { bytes: [...bytes], name: 'startup.png', type: 'image/png' });
  await expect(page.locator('.attachment-chip')).toHaveCount(3);
  const instruction = 'Target\nOwner: Workspace\nProject: agent-workspace\n\nQueued during startup';
  await hub.attachments.pasteText('runner', instruction);
  await expect(input).toHaveValue(instruction);
  await page.evaluate(() => window.__releaseTabStartup());
  const active = () => mountedRunner(testBrowser(page, expect), 'identity');
  await expect.poll(async () => (await active())?.session).toMatch(/^pty-[12]$/);
  const { session } = await active();
  await page.evaluate(id => window.__nativeFixture.publish(id), session);
  await input.press('Enter');
  await input.fill('next draft while startup is pending');
  const trace = () => page.evaluate(session => {
    const f = window.__nativeFixture, tab = f.sessions.get(session);
    return { commands: f.commands, work: tab?.feature.requests.filter(r => r.operation === 'work.submit')
      .map(r => r.instruction), references: f.referenceRequests.filter(r => r.request.operation === 'references.register')
      .map(r => ({ id: r.id, path: r.request.path })) };
  }, session);
  await expect.poll(trace).toEqual({ commands: [], work: [], references: [] });
  await page.evaluate(session => {
    const f = window.__nativeFixture;
    const { control } = f.sessions.get(session);
    control.state = 'ready';
    return f.publish(session);
  }, session);
  await expect.poll(trace).toEqual({ commands: [{ id: session, command: '/help' }], work: [instruction],
    references: ['/fixture/image.png', '/fixture/dropped.txt', expect.stringContaining('.png')]
      .map(path => ({ id: session, path })) });
  await expect(input).toHaveValue('next draft while startup is pending');
});

test('Runner startup failure clears submitted text and replacement does not replay it', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, pendingStartups: ['pty-1'] });
  await configure(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.has('pty-1'))).toBe(true);
  const input = await holdStartup(page);
  await input.fill('/help'); await input.press('Enter');
  await page.evaluate(() => {
    window.__nativeFixture.failNext();
    window.__releaseTabStartup();
  });
  await page.getByRole('button', { name: /^Runner launch failed/ }).click();
  await expect(page.getByText(/fixture process launch failed/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await expect(input).toBeEditable();
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(input).toHaveValue('');
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});

test('Runner startup resolves typed Run from the authenticated destination mode', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, brief: 'accepted',
    startupConfig: { 'pty-1': { current: { run_mode: 'issue-run' } } } });
  await configure(page);
  const input = await holdStartup(page);
  await input.fill('/run  preserve argument'); await input.press('Enter');
  await input.fill('later draft');
  await page.evaluate(() => window.__releaseTabStartup());
  const { session } = await mountedRunner(testBrowser(page, expect), 'identity');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id)?.run.requests, session))
    .toEqual([expect.objectContaining({ operation: 'run.invoke', text: ' preserve argument' })]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  await expect(input).toHaveValue('later draft');
});

test('closing a starting Runner cancels its queued delivery', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, pendingStartups: ['pty-1', 'pty-2'] });
  await configure(page);
  const input = await holdStartup(page);
  await input.fill('/help'); await input.press('Enter');
  await page.locator('.runner-row.active .nav-row').click({ button: 'middle' });
  await page.locator('.tab-close-confirm').click();
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await input.fill('new tab draft');
  const retired = await page.evaluate(() => window.__releaseTabStartup());
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toContain(retired);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  await expect(input).toHaveValue('new tab draft');
});

for (const single of [false, true]) test(`queued drafts stay editable in ${single ? 'Single Entry' : 'Runner'}`, async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'rejected' });
  await page.addInitScript(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.__heldInstructions = [];
    bridge.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.request.request.operation === 'work.submit') {
        window.__heldInstructions.push(args.request.request.instruction);
        if (window.__heldInstructions.length === 1)
          await new Promise(resolve => { window.__releaseFirstInstruction = resolve; });
      }
      return invoke(command, args);
    };
  });
  await configure(page); await create(page);
  if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const instruction = text => 'Target\nOwner: Workspace\nProject: agent-workspace\n\n' + text;
  const first = instruction('first queued instruction'), second = instruction('second queued instruction');
  const input = page.locator('textarea[data-instruction]');
  const trace = () => page.evaluate(() => window.__heldInstructions);
  await input.fill(first); await input.press('Enter');
  await expect.poll(trace).toEqual([first]);
  if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(input).toBeEditable();
  await input.fill(second); await input.press('Enter');
  if (single) {
    await expect(page.locator('.runner-row')).toHaveCount(3);
    await expect(page.getByRole('main', { name: 'Single Entry workspace' })).toBeVisible();
  }
  await input.fill('new unsent draft');
  expect(await trace()).toEqual([first]);
  await page.evaluate(() => window.__releaseFirstInstruction());
  await expect.poll(trace).toEqual([first, second]);
  if (single) await expect(page.getByText(/admission rejected: FIXTURE_REJECTED/).first()).toBeVisible();
  else await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'FIXTURE_REJECTED' })).toHaveCount(2);
  await expect(input).toHaveValue('new unsent draft');
});

for (const mode of ['direct-run', 'pure-direct-run', 'task-run']) test(`active ${mode} sends exact follow-up text`, async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch', captureHubLog: true, clipboard: true });
  await configure(page); await create(page);
  const { session: id } = await mountedRunner(testBrowser(page, expect), 'identity');
  const before = await page.evaluate(async ({ mode, id }) => {
    const f = window.__nativeFixture, session = f.sessions.get(id);
    session.feature.config.current.run_mode = mode;
    Object.assign(session.control.observation.execution, {
      owned_execution_alive: true, fresh_work_eligible: false,
      work_disposition: 'executing', work_blocker: 'execution',
    });
    f.emit(id, '\x1b[?9001l\x1b[?2004l');
    await f.publish(id);
    return session.feature.config.requests.length;
  }, { mode, id });
  const input = page.locator('.runner-composer textarea'), followup = '  Follow-up\n  Keep the original text.  ';
  const ids = [];
  if (mode === 'direct-run') {
    const { attachments } = new HubActions(testBrowser(page, expect));
    await attachments.dropPaths('runner', ['/fixture/direct.txt']);
    const bytes = PNG.sync.write({ width: 1, height: 1, data: Buffer.from([0, 0, 255, 255]) });
    await attachments.pasteImage('runner', { bytes, name: 'direct.png', type: 'image/png' });
    await expect(page.locator('.attachment-chip')).toHaveCount(2);
    ids.push('1'.padStart(32, '0'), '2'.padStart(32, '0'));
  }
  await input.fill(followup); await input.press('Enter');
  const sent = () => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(r => r.operation === 'work.submit').map(r => r.instruction), id);
  await expect.poll(sent).toEqual([followup]);
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .find(r => r.operation === 'work.submit').reference_ids, id)).toEqual(ids);
  await input.fill('next draft');
  const delivery = (terminal, crossed = false) => page.evaluate(async ({ mode, id, terminal, crossed, ids }) => {
    const f = window.__nativeFixture, work = f.sessions.get(id).feature.work;
    f.notify(id, 'work.changed', { change: 'updated', work: { ...work, event_id: work.event_id + (crossed ? 2 : terminal ? 3 : 1),
      result: { message_id: 'message-1', confirmed: terminal, confirmation_required: true,
        reference_ids: crossed ? ids.reverse() : ids },
      work_id: { kind: mode === 'task-run' ? 'task_input' : 'direct_input', id: 'message-1' },
      state: 'delivered', admission: 'admitted', terminal, outcome: terminal ? 'succeeded' : 'pending', owner: 'input_delivery' } });
    await f.publish(id);
    return f.logRecords.some(record => record.operation === 'work-input' && record.actual === 'delivered');
  }, { mode, id, terminal, crossed, ids });
  expect(await delivery(false)).toBe(false);
  if (ids.length) {
    expect(await delivery(true, true)).toBe(false);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.some(record =>
      record.operation === 'work-input' && record.actual === 'unknown'))).toBe(true);
  }
  await delivery(true);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.some(record =>
    record.operation === 'work-input' && record.actual === 'delivered'))).toBe(true);
  await expect(input).toHaveValue('next draft');
  const operations = await page.evaluate(({ before, id }) => window.__nativeFixture.sessions.get(id).feature.config.requests
    .slice(before).map(r => r.operation), { before, id });
  expect(operations).not.toContain('session_config.plan');
  expect(operations).not.toContain('session_config.apply');
});

test('Runner composer submits again after whole-IssueRun terminal evidence', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'started', captureHubLog: true });
  await configure(page); await create(page);
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  const { session: id } = await mountedRunner(testBrowser(page, expect), 'identity');
  const input = page.locator('.runner-composer textarea');
  const evidence = () => page.evaluate(id => {
    const { feature } = window.__nativeFixture.sessions.get(id);
    return [...feature.observations.values()].map(({ work_id, state, terminal }) => [work_id?.kind, state, terminal]);
  }, id);
  await input.fill('first IssueRun draft'); await input.press('Enter');
  await expect.poll(evidence).toContainEqual(['issue', 'active', false]);
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.mode = 'succeeded'; }, id);
  await expect.poll(evidence).toContainEqual(['issue', 'succeeded', true]);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.some(record =>
    record.operation === 'work-outcome' && record.actual === 'succeeded'))).toBe(true);
  await expect(input).toBeEditable();
  await input.fill('next IssueRun draft'); await input.press('Enter');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(r => r.operation === 'work.submit').map(r => r.instruction), id))
    .toEqual(['first IssueRun draft', 'next IssueRun draft']);
});

for (const single of [false, true]) for (const variant of [
  'complete', 'owner', 'project', 'missing', 'fields', 'mismatch', ...(single ? [] : ['complete-unset', 'unavailable']),
])
  test(`Task Run forwards the original draft from ${single ? 'Single Entry' : 'Runner'} (${variant})`, async ({ page }) => {
    const unset = variant === 'complete-unset';
    const singleRejection = single && (variant === 'missing' || variant === 'mismatch');
    await transport(page, undefined, { work: true, auto: true, quick: unset, quickConfirm: unset, quickAccept: unset,
      captureHubLog: singleRejection || variant === 'mismatch',
      workMode: singleRejection ? 'dispatch' : variant === 'mismatch' ? 'rejected' : 'started' });
    await configure(page); await create(page);
    await chooseQuick(page, 'Project / Target', 'Exact');
    const entry = page.getByRole('button', { name: 'Single Entry', exact: true });
    if (single) {
      await entry.click();
      await chooseQuick(page, 'Run Mode', 'Task Run');
    }
    if (unset) {
      await chooseQuick(page, 'Project / Target', '—');
      const reply = page.locator('textarea[data-instruction]');
      await expect(reply).toHaveAttribute('aria-label', 'Send response');
      await reply.fill('1');
      await reply.press('Enter');
      await expect(page.getByRole('button', { name: 'Project / Target · —', exact: true })).toHaveAttribute('aria-disabled', 'false');
    }
    const planCount = () => page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.config.requests)
      .filter(r => r.operation === 'session_config.plan'));
    const priorPlans = (await planCount()).length;
    if (variant === 'unavailable') await page.evaluate(async () => {
      for (const [id, session] of window.__nativeFixture.sessions) {
        if (!session.feature) continue;
        const inspect = session.feature.config.inspection.bind(session.feature.config);
        session.feature.config.inspection = (...args) => {
          const result = inspect(...args);
          result.options.targets = []; result.options_page.totals.targets = 0;
          result.options_revision = 'c'.repeat(64);
          return result;
        };
        session.feature.config.current.model.reasoning_effort = 'high';
        await window.__nativeFixture.publish(id, true);
      }
    });
    const body = variant === 'fields' ? 'Task: Fix the login error\nPriority: High\nOwner: body\nProject: body\nReasoning: HIGH\n안녕 🌍\n'
      : 'Goal\n  안녕 🌍  \nTarget\nProject: body  \n';
    const draft = variant === 'mismatch' ? 'Target\nOwner: Workspace\nProject: agent-workspace\nReasoning: high\n' + body
      : variant.startsWith('complete') ? 'Target\nOwner: Project\nProject: Explicit\nReasoning: high\n' + body
      : variant === 'owner' ? 'Target\nOwner: Project\n' + body
      : variant === 'project' ? 'Target\nProject: Explicit\n' + body : body;
    const input = page.locator('textarea[data-instruction]');
    if (variant === 'complete') {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.evaluate(text => navigator.clipboard.writeText(text), draft);
      await input.press('Control+v');
    } else await input.fill(draft);
    await expect(input).toHaveValue(draft);
    await input.press('Enter');
    const evidence = () => page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.requests
      .filter(r => r.operation === 'work.submit').map(r => r.instruction)));
    await expect.poll(evidence).toEqual([draft]);
    if (single) await entry.click();
    if (singleRejection) {
      const id = await page.evaluate(() => [...window.__nativeFixture.sessions].find(([, session]) =>
        session.feature.requests.some(r => r.operation === 'work.submit'))?.[0]);
      const code = variant === 'missing' ? 'TARGET_REQUIRED' : 'TARGET_BINDING_MISMATCH';
      await publishSubmissionOutcome(page, id, undefined, code);
      await expect(page.getByRole('status').filter({ hasText: code })).toBeVisible();
      await expect(page.locator('.runner-output-diagnostic')).toHaveCount(0);
    } else if (variant === 'mismatch') {
      await expect(page.locator('.runner-output-diagnostic')).toContainText('FIXTURE_REJECTED');
    }
    await expect(input).toHaveValue('');
    expect((await planCount()).slice(priorPlans).every(r => !('target' in r.desired) && !('model' in r.desired))).toBe(true);
    if (variant === 'mismatch') {
      if (!single) await chooseQuick(page, 'Project / Target', 'workspace');
      await expect(input).toHaveValue('');
      await input.press('Control+z');
      await expect(input).toHaveValue(draft);
      await input.press('Control+y');
      await expect(input).toHaveValue('');
      expect(await evidence()).toEqual([draft]);
      expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
      if (!single) {
        await expect(page.getByRole('button', { name: 'Project / Target · workspace', exact: true })).toBeEnabled();
        const { session: id } = await mountedRunner(testBrowser(page, expect), 'identity');
        await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.mode = 'started'; }, id);
        await input.press('Control+z');
        await expect(input).toHaveValue(draft);
        await input.press('Enter');
        await expect.poll(evidence).toEqual([draft, draft]);
        await page.waitForFunction(id => window.__nativeFixture.sessions.get(id).feature.work?.state === 'active', id);
        await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.mode = 'succeeded'; }, id);
        await page.waitForFunction(() => window.__nativeFixture.logRecords.some(record =>
          record.operation === 'work-outcome' && record.actual === 'succeeded'));
        await expect(input).toHaveValue('');
        expect(await evidence()).toEqual([draft, draft]);
      }
    }
    expect(await page.evaluate(() => window.__nativeFixture.writes.map(w =>
      new TextDecoder().decode(new Uint8Array(w.bytes))))).toEqual(unset ? ['\x1b[0;0;49;1;0;1_'] : []);
  });

for (const single of [false, true]) for (const outcome of ['started', 'rejected', 'unknown', 'not-sent']) test(`compact retained composer ${single ? 'Single Entry' : 'Runner'} ${outcome}`, async ({ page }, info) => {
  await transport(page, undefined, { work: true, auto: true, workMode: outcome === 'not-sent' ? 'started' : outcome });
  await page.addInitScript(outcome => {
    const native = window.__TAURI_INTERNALS__, original = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.request.request?.operation === 'work.submit') {
        window.__submitHeld = true;
        await new Promise(resolve => { window.__releaseSubmit = resolve; });
        if (outcome === 'not-sent') return { state: 'not-sent', detail: 'fixture unsent' };
      }
      const result = await original(command, args);
      if (command === 'runner_observe') result.presentationSupported = true;
      return result;
    };
  }, outcome);
  await configure(page); await create(page);
  await chooseQuick(page, 'Run Mode', 'Task Run');
  if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const input = page.locator('textarea[data-instruction]');
  const height = () => input.evaluate(n => n.getBoundingClientRect().height);
  await expect(input).toBeEnabled(); const base = await height();
  const draft = 'Task: Fix the login error\nPriority: High\nOwner: body\n' +
    Array.from({ length: 60 }, (_, i) => `한국어 English multiline ${i}`).join('\n');
  await input.fill(draft); expect(await height()).toBeGreaterThan(base);
  await input.press('Enter');
  await page.waitForFunction(() => window.__submitHeld);
  if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  expect(await height()).toBeCloseTo(base, 0); await expect(input).toHaveValue('');
  await expect(input).toBeEditable();
  const boxes = await page.evaluate(() => ['.output', '.composer-area'].map(s => {
    const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height };
  }));
  expect(boxes[0].height).toBeGreaterThan(100); expect(boxes[0].bottom).toBeLessThanOrEqual(boxes[1].top + 1);
  await info.attach('pending-compact-composer', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.locator('.runner-row .nav-row').first().click();
  if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  expect(await height()).toBeCloseTo(base, 0);
  await page.evaluate(() => window.__releaseSubmit());
  if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const feedback = {
    rejected: /FIXTURE_REJECTED/,
    unknown: /Runner work: unknown/,
    'not-sent': single ? /fixture unsent\. Instruction unsent\./ : /Instruction not sent.*fixture unsent/,
  };
  if (single && outcome === 'started') {
    await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .some(session => session.feature.work?.started_event_id > 0))).toBe(true);
    await expect(page.locator('.hub-activity')).toBeEmpty();
  } else if (single || outcome === 'rejected' || outcome === 'not-sent') {
    await expect(page.getByText(feedback[outcome]).first()).toBeVisible();
  } else {
    const browser = testBrowser(page, expect);
    const { session } = await mountedRunner(browser, 'identity');
    const detail = outcome === 'started' ? { key: 'work.started' }
      : { key: 'work.retained', values: { state: 'unknown' } };
    await expect.poll(() => mountedRunner(browser, 'submission-state', session)).toMatchObject({ detail, submitting: false });
  }
  await expect(input).toHaveValue('');
  await expect(input).toBeEditable();
  expect(await height()).toBeCloseTo(base, 0);
  await input.press('Control+z');
  await expect(input).toHaveValue(draft);
  expect(await height()).toBeGreaterThan(base);
  await input.press('Control+y');
  await expect(input).toHaveValue('');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
});
