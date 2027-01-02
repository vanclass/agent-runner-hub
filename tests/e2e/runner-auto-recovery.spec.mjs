import { chooseAppPreference, openAppEntry } from './application-menu.mjs';
import { mountedRunner } from '../native/webdriver/mounted-runner.mjs';
import { chooseQuick, quickField } from './quick-settings-actions.mjs';
import { openTabMenu, tabAction } from './runner-tab-actions.mjs';
import { test, expect, useRunnerTestSettings, transport } from './runner-test-setup.mjs';

useRunnerTestSettings();

const key = 'agent-runner-hub.workspace.v1';

const reference = n => ({ version: 1, family: 'task-run', repository_namespace: 'project-exact',
  task_number: String(n), task_workload_id: 'exact-work-' + n });

async function seed(page, states, options = {}, metadata = []) {
  await transport(page, undefined, { auto: true, work: true, ...options });
  await page.addInitScript(({ key, states, metadata }) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', 'yes');
    localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
    localStorage.setItem(key, JSON.stringify({ version: 1, tabs: states.map((recovery, i) => ({
      id: '10000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'), name: 'Exact ' + (i + 1),
      createdOrder: i + 1, installationRoot: '/fixture/install', launchOnOpen: true, recovery, ...metadata[i],
    })) }));
  }, { key, states, metadata });
  await page.goto('/');
  await expect(page.locator('.runner-row')).toHaveCount(states.length);
}

const saved = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);

const terminations = tab => tab.incidents.filter(incident => incident.kind === 'termination');

const calls = page => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
  .flatMap(s => s.recoveries ?? []).filter(r => r.operation === 'recovery.recover'));

const operations = (page, id = 'pty-1') => page.evaluate(id =>
  (window.__nativeFixture.sessions.get(id)?.recoveries ?? []).map(request => request.operation), id);

const direct = n => ({ version: 1, family: 'direct-run', session_id: 'origin-' + n, generation_id: 'generation-1',
  thread_id: 'thread-' + n, resume_id: '', source_exec_run_id: 'exec-1' });

const issue = { version: 1, family: 'issue-run', issue_run_id: 'issue-1',
  created_by_runner_session_id: 'origin', creation_provenance_digest: 'a'.repeat(64) };

const contexts = [
  { runMode: 'pure-direct-run', reference: direct(1), disposition: 'completed' },
  { runMode: 'direct-run', reference: direct(2), disposition: 'completed', history: 'incomplete' },
  { runMode: 'task-run', reference: reference(1), disposition: 'suspended' },
  { runMode: 'issue-run', reference: issue, disposition: 'incomplete' },
];

const mounted = (page, operation, argument) => mountedRunner({ execute: (fn, ...args) =>
  page.evaluate(({ source, args }) => Function('return (' + source + ')')()(...args), { source: String(fn), args }) }, operation, argument);

const terminal = (page, text) => mounted(page, 'buffer', text);

const retainedOutput = page => page.locator('.runner-failure-output pre');

const terminationToggle = (page, name = /^(Runner terminated|Previous Runner termination)/) => page.getByRole('button', { name });

const terminationHeader = page => page.locator('.runner-status-header').filter({ has: terminationToggle(page) });

const terminationDetail = page => page.locator('.runner-status-detail:visible');

const restoreRecords = contexts.map(({ runMode, reference }) => ({ runMode, reference, state: 'eligible' }));

test('Issue Run publication evidence churn leaves no recovery banners after finalization', async ({ page }) => {
  await seed(page, [undefined], { recoveryContexts: contexts });
  await page.locator('.runner-row .nav-row').click();
  await expect.poll(() => operations(page)).toContain('recovery.current');
  await page.evaluate(async ({ reference }) => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.feature.config.current.run_mode = s.control.observation.run_mode = 'issue-run';
    s.control.activity = 'running';
    s.control.observation.issue_run_execution = { status: 'running', issue_run_id: reference.issue_run_id };
    s.connectedRecovery = { reference, runMode: 'issue-run', disposition: 'in_use' };
    await f.publish('pty-1');
    const verified = (disposition, terminal) => {
      const reply = f.connectedRecovery(s);
      Object.assign(reply.lifecycle, { disposition, terminal, ownership: terminal ? 'available' : 'in_use' });
      f.notify('pty-1', 'recovery.changed', reply);
    };
    verified('in_use', false);
    for (let publication = 0; publication < 6; publication++) {
      for (let observation = 0; observation < 2; observation++) {
        s.currentStatus = 'unverified';
        s.currentCode = 'RECOVERY_EVIDENCE_CHANGED';
        const reply = f.connectedRecovery(s);
        if (observation === 1) reply.run_mode = null;
        f.notify('pty-1', 'recovery.changed', reply);
        s.currentStatus = 'present';
        verified('in_use', false);
      }
    }
    s.currentStatus = 'unverified';
    f.notify('pty-1', 'recovery.changed', { ...f.connectedRecovery(s), run_mode: null });
  }, contexts[3]);
  const cards = page.locator('.runner-status-incident');
  const counts = async () => [await cards.count(), (await saved(page)).tabs[0].incidents.length];
  const running = await counts();
  console.log('Issue Run running [rendered, retained]', running);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.currentStatus = 'present';
    s.control.observation.issue_run_execution.status = 'idle';
    s.control.activity = 'idle';
    const reply = f.connectedRecovery(s);
    Object.assign(reply.lifecycle, { disposition: 'completed', terminal: true, ownership: 'available' });
    f.notify('pty-1', 'recovery.changed', reply);
    await f.publish('pty-1');
  });
  const incidents = page.locator('.runner-status-incident').filter({ hasText: 'RECOVERY_EVIDENCE_CHANGED' });
  const retained = (await saved(page)).tabs[0].incidents.filter(entry =>
    entry.text?.values?.code === 'RECOVERY_EVIDENCE_CHANGED');
  console.log('Issue Run finalized: %d visible recovery cards, %d retained recovery incidents',
    await incidents.count(), retained.length);
  expect(running).toEqual([0, 0]);
  expect(await counts()).toEqual([0, 0]);
  await expect(incidents).toHaveCount(0);
  expect(retained).toHaveLength(0);
  expect((await saved(page)).tabs[0].recovery).toEqual(restoreRecords[3]);
  expect(await calls(page)).toEqual([]);
});

test('Issue settlement accepts a mode-less current reply and distinguishes same-code conflict', async ({ page }) => {
  await seed(page, [undefined], { recoveryContexts: contexts });
  await page.locator('.runner-row .nav-row').click();
  await expect.poll(() => operations(page)).toContain('recovery.current');
  const currentCount = async () => (await operations(page)).filter(op => op === 'recovery.current').length;
  const cards = page.locator('.runner-status-incident');
  const code = 'RECOVERY_EVIDENCE_CHANGED';
  await page.evaluate(async ({ context, code }) => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.feature.config.current.run_mode = s.control.observation.run_mode = context.runMode;
    s.connectedRecovery = context;
    s.currentStatus = 'present';
    await f.publish('pty-1');
    const verified = f.connectedRecovery(s);
    verified.lifecycle.terminal = false;
    f.notify('pty-1', 'recovery.changed', verified);
    s.currentReply = { connected_version: 1, reference_status: 'unverified', code,
      run_mode: null, reference: null, lifecycle: null };
  }, { context: contexts[3], code });
  await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(restoreRecords[3]);
  const before = await currentCount();
  const deliver = stage => page.evaluate(stage => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    const reply = { status: 'accepted', ...s.currentReply };
    if (stage === 'verified') Object.assign(reply, f.connectedRecovery(s));
    if (reply.lifecycle) reply.lifecycle.terminal = false;
    if (stage === 'qualified') reply.run_mode = 'issue-run';
    if (stage === 'conflict') reply.reference_status = 'identity_conflict';
    f.notify('pty-1', 'recovery.changed', reply);
  }, stage);
  await deliver('qualified');
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Recovery evidence unverified');
  await deliver('unknown');
  await deliver('qualified');
  await expect(cards).toHaveCount(1);
  expect((await saved(page)).tabs[0].incidents).toHaveLength(0);
  expect(await currentCount()).toBe(before + 1);
  await cards.locator('.runner-status-toggle').click();
  await expect(cards.locator('.runner-status-detail')).toContainText(code);
  await cards.locator('.runner-status-dismiss').click();
  await deliver('unknown');
  await deliver('qualified');
  await expect(cards).toHaveCount(0);
  expect(await currentCount()).toBe(before + 1);
  await deliver('verified');
  expect((await mounted(page, 'history-status')).recovery).toBe(true);
  const execution = active => page.evaluate(async active => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.control.activity = active ? 'running' : 'idle';
    s.control.observation.issue_run_execution = { status: s.control.activity,
      issue_run_id: s.connectedRecovery.reference.issue_run_id };
    await f.publish('pty-1');
  }, active);
  await execution(true);
  await deliver('unknown');
  expect((await mounted(page, 'history-status')).recovery).toBe(false);
  expect((await saved(page)).tabs[0].recovery).toEqual(restoreRecords[3]);
  await expect(cards).toHaveCount(0);
  expect(await currentCount()).toBe(before + 1);
  await execution(false);
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText('Recovery evidence unverified');
  expect((await saved(page)).tabs[0].incidents).toHaveLength(0);
  expect(await currentCount()).toBe(before + 2);
  await deliver('verified');
  await expect(cards).toHaveCount(0);
  await deliver('conflict');
  await expect(cards).toHaveCount(1);
  await cards.locator('.runner-status-toggle').click();
  await expect(cards.locator('.runner-status-detail')).toContainText(code);
  await expect.poll(async () => (await saved(page)).tabs[0].incidents).toMatchObject([
    { text: { values: { code, cause: { key: 'lifecycle.recoveryOutcome.identity_conflict' } } } },
  ]);
  expect((await saved(page)).tabs[0].recovery).toEqual(restoreRecords[3]);
});

test('Task recovery evidence rechecks at settlement and keeps dismissal scoped to the incident', async ({ page }) => {
  const code = 'RECOVERY_EVIDENCE_CHANGED';
  const obsolete = { id: 'a'.repeat(36), kind: 'recovery', text: { key: 'lifecycle.recovery',
    values: { code, cause: { key: 'lifecycle.recoveryOutcome.unverified' } } } };
  const historical = { ...obsolete, id: 'b'.repeat(36), recoveryTarget: 'task-run:project-exact:2:exact-work-2' };
  await seed(page, [undefined, undefined], { recoveryContexts: contexts }, [{ incidents: [obsolete, historical] }]);
  const rows = page.locator('.runner-row .nav-row');
  await rows.first().click();
  await expect.poll(() => operations(page)).toContain('recovery.current');
  const observe = (stage, repeats = 1) => page.evaluate(async ({ context, code, stage, repeats }) => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    const active = stage === 'running';
    s.feature.config.current.run_mode = s.control.observation.run_mode = context.runMode;
    s.control.activity = active ? 'running' : 'idle';
    s.control.observation.execution.owned_execution_alive = active;
    await f.publish('pty-1');
    if (stage === 'settled') return;
    s.currentStatus = stage === 'verified' ? 'present' : stage === 'conflict' ? 'identity_conflict' : 'unverified';
    s.currentCode = stage === 'conflict' ? 'RECOVERY_IDENTITY_CONFLICT' : code;
    s.connectedRecovery = context;
    for (let i = 0; i < repeats; i++) {
      const reply = f.connectedRecovery(s);
      if (reply.lifecycle) reply.lifecycle.terminal = false;
      f.notify('pty-1', 'recovery.changed', reply);
    }
  }, { context: contexts[2], code, stage, repeats });
  await observe('verified');
  await expect.poll(async () => (await saved(page)).tabs[0].incidents.map(entry => entry.id)).toEqual([historical.id]);
  await expect.poll(async () => (await mounted(page, 'history-status'))?.lifecycle).toBe('suspended');
  const warning = page.locator('.runner-status-incident').filter({ hasText: 'Recovery evidence unverified' });
  const currentCount = async () => (await operations(page)).filter(op => op === 'recovery.current').length;
  const before = await currentCount();
  await observe('running', 3);
  await expect(warning).toHaveCount(0);
  expect(await currentCount()).toBe(before);
  expect((await saved(page)).tabs[0].recovery).toEqual(restoreRecords[2]);
  expect((await mounted(page, 'history-status')).recovery).toBe(false);
  await observe('settled');
  await expect(warning).toHaveCount(1);
  await expect(warning).toHaveAttribute('data-tone', 'warning');
  expect(await currentCount()).toBe(before + 1);
  await warning.locator('.runner-status-toggle').click();
  await expect(warning.locator('.runner-status-detail')).toContainText(code);
  await warning.locator('.runner-status-dismiss').click();
  await observe('uncertain', 3);
  await expect(warning).toHaveCount(0);
  expect(await currentCount()).toBe(before + 1);
  await observe('verified');
  await observe('uncertain');
  await expect(warning).toHaveCount(1);
  expect(await currentCount()).toBe(before + 2);
  await rows.last().click();
  await expect(warning).toHaveCount(0);
  await rows.first().click();
  await expect(warning).toHaveCount(1);
  await observe('conflict');
  await expect(warning).toHaveCount(0);
  await expect(page.locator('.runner-status-incident').filter({ hasText: 'RECOVERY_IDENTITY_CONFLICT' })).toHaveCount(1);
  expect((await saved(page)).tabs[0].incidents.map(entry => entry.id)).toContain(historical.id);
  expect((await saved(page)).tabs[0].recovery).toEqual(restoreRecords[2]);
  expect(await calls(page)).toEqual([]);
  await page.reload();
  await rows.first().click();
  await expect.poll(() => calls(page)).toHaveLength(1);
  await expect(warning).toHaveCount(0);
  await expect.poll(async () => (await saved(page)).tabs[0].incidents.map(entry => entry.id)).toContain(historical.id);
});

test('manual recovery cleanup failure has one actionable card alongside the crash', async ({ page }) => {
  await seed(page, [undefined], { recoveryContexts: contexts });
  await page.locator('.runner-row .nav-row').click();
  await expect.poll(() => operations(page)).toContain('recovery.current');
  await page.evaluate(() => {
    const tauri = window.__TAURI_INTERNALS__, invoke = tauri.invoke;
    tauri.invoke = (command, args) => command === 'pty_close' && args.id === 'pty-1'
      ? Promise.reject({ code: 'termination-failed', detail: 'Fixture close failed' })
      : invoke(command, args);
    window.__nativeFixture.exit('pty-1', 23, undefined, { settled: false, error: 'Fixture crash' });
  });
  const recover = page.getByRole('button', { name: 'Recover', exact: true });
  await expect(recover).toBeEnabled();
  const unknown = page.locator('.runner-status-incident').filter({ hasText: 'Runner termination is unconfirmed.' });
  await expect(unknown).toHaveCount(1);
  await recover.click();
  const incidents = page.locator('.runner-status-incident');
  await expect(incidents.filter({ hasText: 'Fixture close failed' })).toHaveCount(1);
  await expect(unknown).toHaveCount(0);
  await expect(terminationToggle(page, /Runner terminated.*Exit code 23/)).toHaveCount(1);
  const retained = (await saved(page)).tabs[0].incidents;
  console.log('Manual recovery cleanup failure: %d cards, %d replacement cards',
    await incidents.count(), retained.filter(entry => entry.kind === 'replacement').length);
  expect(retained.filter(entry => entry.kind === 'replacement')).toHaveLength(0);
});

test('cold recovery owns the workload or whole Direct generation across tabs and reloads', async ({ page }) => {
  const metadata = contexts.map(({ runMode, reference: ref }) => {
    const { family, version, ...fields } = ref;
    const identity = family === 'direct-run' ? { session_id: ref.session_id, direct_generation_id: ref.generation_id,
      direct_turn_id: 'previous-semantic-turn' } : family === 'issue-run' ? { issue_run_id: ref.issue_run_id } : fields;
    return { lastPage: { run_mode: runMode, ...identity } };
  });
  await seed(page, restoreRecords, { recoveryContexts: contexts,
    workOperations: ['work.list', 'work.submit', 'work.status', 'work.observe', 'work.history'] }, metadata);
  for (const pass of [1, 2]) {
    if (pass === 2) await page.reload();
    await expect.poll(() => calls(page)).toHaveLength(4);
    for (const [index, { runMode }] of contexts.entries()) {
      await page.locator('.runner-row .nav-row').nth(index).click();
      await expect.poll(async () => (await terminal(page))?.full).toContain(runMode + ' second');
      expect((await terminal(page)).full.split(runMode + ' first')).toHaveLength(2);
      expect((await mounted(page, 'page-status')).count).toBe(1);
    }
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(session => session.feature.requests.filter(request => request.operation === 'work.history')))).toEqual([]);
    expect((await saved(page)).tabs.map(tab => tab.recovery?.reference)).toEqual(contexts.map(c => c.reference));
  }
});

for (const action of ['account', '/status', '/help']) {
  test('cold idle tab returns from history for ' + action, async ({ page }) => {
    const { version, family, ...work } = reference(1);
    await seed(page, [undefined], { quick: true, recoveryContexts: [],
      workOperations: ['work.list', 'work.submit', 'work.status', 'work.observe', 'work.history'] },
      [{ lastPage: { run_mode: family, ...work } }]);
    await page.locator('.runner-row .nav-row').click();
    const nav = page.locator('.work-pages');
    await expect(nav.getByText('2')).toBeVisible();
    await expect(nav.locator('[aria-current]')).toHaveText('1');
    const live = page.locator('.terminal-host > .xterm:not(.work-page-output)');
    await expect(live).toContainText('pty-1:');
    await nav.getByText('2').click();
    await expect(page.locator('.work-page-output')).toContainText('Previous instruction');
    await expect(live).toBeHidden();
    await page.evaluate(async () => {
      const fixture = window.__nativeFixture;
      fixture.emit('pty-1', 'background while browsing\r\n');
      await fixture.publish('pty-1', true);
    });
    await expect(nav.locator('[aria-current]')).toHaveText('2');
    if (action === 'account') {
      await chooseQuick(page, 'Account', 'second');
      await expect(quickField(page, 'Account')).toHaveAccessibleName('Account · second');
    } else {
      const input = page.locator('textarea[data-instruction]');
      await input.fill(action);
      await input.press('Enter');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands))
        .toEqual([{ id: 'pty-1', command: action }]);
    }
    await page.evaluate(() => window.__nativeFixture.emit('pty-1', 'idle reply\r\n'));
    await expect(nav.locator('[aria-current]')).toHaveText('1');
    await expect(live).toBeVisible();
    await expect(live).toContainText('idle reply');
  });
}

test('restored tabs and rapid sidebar additions connect independently after a slow startup', async ({ page }) => {
  await page.clock.install();
  await seed(page, restoreRecords.slice(0, 2), { recoveryContexts: contexts, pendingStartups: ['pty-1'] });
  await expect.poll(async () => (await calls(page)).map(call => call.reference)).toEqual([contexts[1].reference]);
  await page.locator('.add-runner').first().evaluate(button => { button.click(); button.click(); });
  await expect(page.locator('.runner-row')).toHaveCount(4);
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.keys()])).toHaveLength(5);
  await page.locator('.runner-row .nav-row').first().click();
  await page.clock.fastForward(45000);
  await expect(page.locator('.hub-activity')).toContainText('Waiting for Runner to connect…');
  await expect(page.locator('.runner-output-status')).toHaveCount(0);
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    const control = fixture.sessions.get('pty-1').control;
    control.state = 'ready';
    control.observation.execution.lifecycle_state = 'INTERACTIVE_STARTING';
    await fixture.publish('pty-1', true);
  });
  expect(await operations(page)).toEqual([]);
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').control.observation.execution.lifecycle_state = 'INTERACTIVE_READY';
    await fixture.publish('pty-1', true);
  });
  await expect.poll(async () => (await calls(page)).map(call => call.reference))
    .toEqual([contexts[0].reference, contexts[1].reference]);
  expect(await operations(page)).toEqual(['recovery.recover']);
  await expect(page.locator('.runner-output-status')).toHaveCount(0);
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

test('manual stop retains Project and Quick Settings through explicit start', async ({ page }) => {
  await seed(page, [undefined], { quick: true, startupConfig: {
    'pty-1': { current: { target: 'project:Exact', run_mode: 'issue-run' } },
    'pty-3': { current: { target: '', run_mode: 'task-run' } },
  } });
  const row = page.locator('.runner-row');
  await row.locator('.nav-row').click();
  const project = quickField(page, 'Project / Target'), mode = quickField(page, 'Run Mode');
  await expect(project).toHaveText(/^Exact/);
  await expect(mode).toContainText('Issue Run');
  const model = await quickField(page, 'Model').textContent();
  await tabAction(row, 'stop');
  await expect(row.locator('.status-dot.stopped')).toBeVisible();
  await expect(project).toHaveText(/^Exact/);
  await expect(mode).toContainText('Issue Run');
  await expect(quickField(page, 'Model')).toHaveText(model);
  await tabAction(row, 'start');
  await expect(row.locator('.status-dot.idle')).toBeVisible();
  await expect(project).toHaveText(/^Exact/);
  await expect(mode).toContainText('Issue Run');
  await expect(quickField(page, 'Model')).toHaveText(model);
});

test('manual stop keeps completion and recovery metadata until Korean Start', async ({ page }) => {
  const workCompletionUrl = { url: 'https://chatgpt.com/c/example', trigger: 'send-revision' };
  await seed(page, [restoreRecords[0]], { recoveryContexts: contexts }, [{ workCompletionUrl }]);
  const row = page.locator('.runner-row');
  await row.locator('.nav-row').click();
  await expect.poll(() => calls(page)).toHaveLength(1);
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  const menu = await openTabMenu(row);
  await menu.getByRole('menuitem', { name: '러너 종료', exact: true }).click();
  await expect(row.getByRole('img', { name: '종료됨', exact: true })).toBeVisible();
  await page.reload();
  await expect(row.getByRole('img', { name: '종료됨', exact: true })).toBeVisible();
  expect(await calls(page)).toHaveLength(0);
  expect((await saved(page)).tabs[0]).toMatchObject({ workCompletionUrl, recovery: restoreRecords[0] });
  await openTabMenu(row);
  await menu.getByRole('menuitem', { name: '러너 시작', exact: true }).click();
  await expect.poll(() => calls(page)).toHaveLength(1);
  expect((await saved(page)).tabs[0].workCompletionUrl).toEqual(workCompletionUrl);
});

test('manual stop survives tab selection and Hub reload with workspace identity', async ({ page }) => {
  await seed(page, [undefined, undefined], { quick: true });
  const rows = page.locator('.runner-row'), first = rows.first();
  await first.locator('.nav-row').click();
  await expect(first.locator('.status-dot.idle')).toBeVisible();
  const before = (await saved(page)).tabs;
  await tabAction(first, 'stop');
  await expect(first.locator('.status-dot.stopped')).toBeVisible();
  await rows.last().locator('.nav-row').click();
  await first.locator('.nav-row').click();
  await page.reload();
  await expect(first.locator('.status-dot.stopped')).toBeVisible();
  await expect(rows.last().locator('.status-dot.idle')).toBeVisible();
  await first.locator('.nav-row').click();
  const tabs = (await saved(page)).tabs;
  expect(tabs.map(({ id, name, createdOrder }) => [id, name, createdOrder]))
    .toEqual(before.map(({ id, name, createdOrder }) => [id, name, createdOrder]));
  expect(tabs[0].launchOnOpen).toBe(false);
  expect(await calls(page)).toEqual([]);
  await tabAction(first, 'start');
  await expect(first.locator('.status-dot.idle')).toBeVisible();
  await expect.poll(async () => (await saved(page)).tabs[0].launchOnOpen).toBe(true);
});

test('failed tab retains its exit and output after Hub reload before Recover', async ({ page }) => {
  await seed(page, [undefined]);
  const row = page.locator('.runner-row .nav-row');
  await row.click();
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  await page.evaluate(() => {
    const fixture = window.__nativeFixture;
    fixture.emit('pty-1', 'Workload stopped at its own failure boundary\r\n');
    fixture.exit('pty-1', 31, undefined, { error: 'Fixture process failure' });
  });
  await expect(terminationToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await terminationToggle(page).click();
  await expect(retainedOutput(page)).toContainText('Workload stopped at its own failure boundary');
  await expect.poll(async () => terminations((await saved(page)).tabs[0])[0]?.output)
    .toContain('Workload stopped at its own failure boundary');
  const before = (await saved(page)).tabs[0];
  expect(terminations(before)[0].status.values.code).toBe(31);
  await page.reload();
  await row.click();
  expect((await saved(page)).tabs[0]).toMatchObject({ id: before.id, launchOnOpen: false, incidents: before.incidents });
  await terminationToggle(page).click();
  await expect(retainedOutput(page)).toContainText('Workload stopped at its own failure boundary');
  await expect(terminationHeader(page)).toContainText('Exit code 31');
  await expect(terminationDetail(page)).toContainText('Fixture process failure');
  await expect(page.getByRole('button', { name: 'Recover', exact: true })).toBeEnabled();
});

test('restored adoption settles only the exact workload while live observation remains independent', async ({ page }) => {
  const target = 'task-run:project-exact:1:exact-work-1';
  const other = 'task-run:project-exact:2:exact-work-2';
  const incidents = [
    { id: 'a'.repeat(36), text: 'First uncertain', uncertainty: 'adoption', workloadTarget: target },
    { id: 'b'.repeat(36), text: 'Second uncertain', uncertainty: 'adoption', workloadTarget: other },
    { id: 'c'.repeat(36), text: 'Definitive failure', recoveryTarget: target, kind: 'recovery' },
    { id: 'd'.repeat(36), text: 'Pending release', uncertainty: 'detach', workloadTarget: target },
  ];
  await seed(page, [restoreRecords[2]], { recoveryContexts: contexts }, [{ incidents }]);
  await page.locator('.runner-row .nav-row').click();
  const card = hasText => page.locator('.runner-output-diagnostic').filter({ hasText });
  await expect.poll(() => calls(page)).toHaveLength(1);
  await expect(card('First uncertain')).toHaveCount(0);
  for (const { text } of incidents.slice(1)) await expect(card(text)).toHaveCount(1);
  await expect.poll(async () => (await saved(page)).tabs[0].incidents.map(i => i.id))
    .toEqual(incidents.slice(1).map(i => i.id));
  const observe = requestId => page.evaluate(async requestId => {
    const f = window.__nativeFixture, c = f.sessions.get('pty-1').control;
    c.observationFailure = requestId ? { requestId, status: 'timeout', code: 'CONTROL_COMPLETION_TIMEOUT' } : null;
    await f.publish('pty-1');
  }, requestId);
  await observe(801);
  await card('801').locator('.runner-status-toggle').click();
  await card('801').locator('.runner-status-dismiss').click();
  await observe(801);
  await expect(card('801')).toHaveCount(0);
  await observe(802);
  await expect(card('802')).toHaveCount(1);
  await observe(null);
  await expect(card('802')).toHaveCount(0);
  for (const { text } of incidents.slice(1)) await expect(card(text)).toHaveCount(1);
});

test('manual Task recovery admits publication without another instruction', async ({ page }) => {
  const task = contexts[2];
  await seed(page, [restoreRecords[2]], { recoveryContexts: [task], captureHubLog: true });
  const row = page.locator('.runner-row');
  await row.locator('.nav-row').click();
  await expect.poll(async () => (await terminal(page))?.full).toContain('task-run second');
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 23, undefined, { error: 'Fixture crash' }));
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  await expect.poll(async () => (await calls(page)).map(call => call.reference)).toEqual([task.reference, task.reference]);
  const replacement = (await terminal(page)).identity.session;
  expect(replacement).not.toBe('pty-1');
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.evaluate(async ({ replacement, workload }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const f = window.__nativeFixture;
    const work = terminalWork(1, 1, { run_mode: 'task-run', state: 'suspended',
      owner: 'task_suspension', work_id: { kind: 'task', id: workload } });
    f.notify(replacement, 'work.changed', { change: 'created', work });
    f.notify(replacement, 'work.changed', { change: 'updated',
      work: { ...work, event_id: 2, state: 'active', result: { published_revision: 'manual' } } });
  }, { replacement, workload: task.reference.task_workload_id });
  await expect(row.locator('.unread-completion')).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

test('a disconnected live tab keeps its Runner until genuine exit', async ({ page }) => {
  await seed(page, [undefined]);
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  const session = (await terminal(page)).identity.session;
  await page.evaluate(async session => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get(session).control.state = 'disconnected';
    await fixture.publish(session);
  }, session);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Runner control is unavailable');
  const recover = page.getByRole('button', { name: 'Recover', exact: true });
  await expect(recover).toHaveCount(0);
  await expect(page.locator('.runner-row .status-dot')).toHaveClass('status-dot unknown');
  expect((await terminal(page)).identity.session).toBe(session);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).not.toContain(session);
  await page.evaluate(id => window.__nativeFixture.exit(id, 31), session);
  await expect(recover).toBeEnabled();
});

test('Single Entry and two Runner tabs share controls but retain independent incidents', async ({ page }) => {
  await seed(page, [undefined, undefined], { captureHubLog: true, recoveryContexts: [] });
  const tabs = page.locator('.runner-row .nav-row');
  const single = page.locator('.single-entry');
  const warning = page.locator('.hub-log .runner-status-toggle');
  const style = toggle => toggle.evaluate(n => {
    const css = getComputedStyle(n);
    return [n.offsetHeight, css.font, css.padding, css.alignItems, css.gap,
      n.getBoundingClientRect().left - n.closest('.runner-terminal').getBoundingClientRect().left];
  });
  const crash = async () => {
    await expect(page.locator('.runner-composer textarea')).toBeEnabled();
    const id = (await terminal(page)).identity.session;
    await page.evaluate(id => window.__nativeFixture.exit(id, 31, undefined, { error: 'Tab failure' }), id);
    await expect(terminationToggle(page)).toHaveAttribute('aria-expanded', 'false');
  };
  await tabs.first().click();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = async (command, args, ...rest) => {
      if (command === 'hub_log' && args.request.event) {
        bridge.invoke = invoke;
        throw 'HUB_LOG_INVALID_REQUEST:code';
      }
      return invoke.call(bridge, command, args, ...rest);
    };
  });
  await crash();
  const runnerStyle = await style(terminationToggle(page));
  await terminationToggle(page).click();
  await single.click();
  await expect(warning).toHaveAttribute('aria-expanded', 'false');
  expect(await style(warning)).toEqual(runnerStyle);
  await warning.click();
  await tabs.last().click();
  await crash();
  await single.click();
  await expect(warning).toHaveAttribute('aria-expanded', 'true');
  await page.locator('.hub-log .runner-status-dismiss').click();
  await tabs.first().click();
  await expect(terminationToggle(page)).toHaveAttribute('aria-expanded', 'true');
  await terminationHeader(page).locator('.runner-status-dismiss').click();
  await tabs.last().click();
  await expect(terminationToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await single.click();
  await expect(page.locator('.hub-log')).toBeVisible();
  await expect(warning).toHaveCount(0);
});

test('terminal header dismissal retires saved evidence and a new identical incident appears', async ({ page }, info) => {
  await seed(page, [undefined, undefined], { captureHubLog: true, recoveryContexts: [] });
  const tabs = page.locator('.runner-row .nav-row');
  await tabs.first().click();
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  const header = terminationHeader(page);
  const toggle = terminationToggle(page, /Runner terminated.*Exit code 31/);
  const chevron = header.locator('.runner-status-chevron');
  const dismiss = header.getByRole('button', { name: 'Dismiss message: Runner terminated' });
  const connection = page.getByRole('button', { name: /^Runner control is unavailable\./ });
  const notices = page.locator('.runner-output-diagnostic');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    const control = fixture.sessions.get('pty-1').control;
    control.state = 'disconnected';
    control.detail = 'Fixture connection lost';
    await fixture.publish('pty-1');
    await fixture.publish('pty-1');
  });
  await expect(notices).toHaveCount(1);
  const capture = async name => {
    const path = info.outputPath(name + '.png');
    await page.screenshot({ path });
    await info.attach(name, { path, contentType: 'image/png' });
  };
  const recover = page.getByRole('button', { name: 'Recover', exact: true });
  const crash = id => page.evaluate(id => {
    const fixture = window.__nativeFixture;
    fixture.emit(id, 'Original output from Runner\r\n');
    fixture.exit(id, 31, undefined, { error: 'Identical native error' });
  }, id);
  await expect(header).toHaveCount(0);
  await crash('pty-1');
  await expect(header).toHaveCount(1);
  await expect(notices.locator('.runner-status-title')).toHaveText(['Runner control is unavailable.', 'Runner terminated']);
  await expect(connection).toContainText('Fixture connection lost');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(dismiss).toHaveCount(0);
  const collapsedChevron = await chevron.boundingBox();
  const collapsedHeight = (await header.boundingBox()).height;
  expect((await connection.boundingBox()).y).toBeLessThan(collapsedChevron.y);
  await capture('termination-collapsed');
  await toggle.click();
  await expect(connection).toHaveAttribute('aria-expanded', 'false');
  await expect(terminationDetail(page)).toContainText('Identical native error');
  await expect(retainedOutput(page)).toContainText('Original output from Runner');
  expect(await chevron.boundingBox()).toEqual(collapsedChevron);
  const dismissBox = await dismiss.boundingBox();
  expect(dismissBox.x + dismissBox.width).toBeLessThan(collapsedChevron.x);
  expect((await header.boundingBox()).height).toBe(collapsedHeight);
  await capture('termination-expanded');
  for (let cycle = 0; cycle < 2; cycle++) {
    await chevron.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(dismiss).toHaveCount(0);
    await expect(retainedOutput(page)).toHaveCount(0);
    await expect.poll(async () => (await terminal(page))?.full).toContain('Original output from Runner');
    expect(await chevron.boundingBox()).toEqual(collapsedChevron);
    expect((await header.boundingBox()).height).toBe(collapsedHeight);
    await toggle.locator('span').first().click();
    await expect(dismiss).toBeVisible();
    await expect(retainedOutput(page)).toContainText('Original output from Runner');
  }
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  await capture('termination-expanded-black');
  await expect(recover).toBeEnabled();
  await dismiss.click();
  await expect(header).toHaveCount(0);
  await expect(retainedOutput(page)).toHaveCount(0);
  await expect(connection).toHaveAttribute('aria-expanded', 'false');
  await connection.click();
  await expect(connection).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => (await terminal(page))?.full).toContain('Original output from Runner');
  await capture('termination-dismissed');
  await tabs.last().click();
  await expect(header).toHaveCount(0);
  await expect(connection).toHaveCount(0);
  await crash((await terminal(page)).identity.session);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await tabs.first().click();
  await expect(connection).toHaveAttribute('aria-expanded', 'true');
  await expect(header).toHaveCount(0);
  await expect(recover).toBeEnabled();
  expect(terminations((await saved(page)).tabs[0])).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.logRecords
    .some(event => event.operation === 'runner-lifecycle' && event.runner === 'Exact 1' && event.actual === 'failed'))).toBe(true);
  await recover.click();
  await expect.poll(async () => (await terminal(page))?.identity.session).toMatch(/^pty-(?!1$)\d+$/);
  expect(terminations((await saved(page)).tabs[0])).toEqual([]);
  await expect(header).toHaveCount(0);
  const replacement = (await terminal(page)).identity.session;
  await page.evaluate(id => window.__nativeFixture.emit(id, 'Live replacement output\r\n'), replacement);
  await expect(page.locator('.xterm-rows')).toContainText('Live replacement output');
  await crash(replacement);
  await expect(header).toHaveCount(1);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(connection).toHaveCount(0);
  await expect(terminationDetail(page).filter({ hasText: 'Identical native error' })).toBeVisible();
  await tabs.last().click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await tabs.first().click();
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(terminations((await saved(page)).tabs[0])).toHaveLength(1);
});

test('transient Hub displays failed output without writing the persistent workspace', async ({ page }) => {
  await transport(page);
  await page.addInitScript(() => { window.__HUB_TRANSIENT__ = true; });
  await page.goto('/');
  await page.getByLabel('AgentRunner location', { exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await page.locator('.add-runner').first().click();
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  const { session } = (await terminal(page)).identity;
  await page.evaluate(id => {
    const fixture = window.__nativeFixture;
    fixture.emit(id, 'Transient failure output\r\n');
    fixture.exit(id, 29, undefined, { error: 'Transient process failure' });
  }, session);
  await terminationToggle(page).click();
  await expect(retainedOutput(page)).toContainText('Transient failure output');
  expect(await saved(page)).toBeNull();
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await expect(retainedOutput(page)).toHaveCount(0);
});

test('legacy crash, truncation and replacement evidence retire independently', async ({ page }) => {
  const failure = { exitCode: 21, diagnostic: 'Legacy crash', output: 'Legacy output tail',
    truncated: true, replacementDiagnostic: 'Legacy replacement failure' };
  await seed(page, [undefined], {}, [{ launchOnOpen: false, manualRecoveryRequired: true, failure }]);
  const row = page.locator('.runner-row .nav-row');
  const notices = page.locator('.runner-output-diagnostics > div');
  await row.click();
  await expect(notices).toHaveCount(3);
  await expect(notices.nth(1)).toHaveAttribute('data-tone', 'warning');
  const dismiss = async position => {
    const card = notices.nth(position);
    await expect(card.locator('.runner-status-chevron, .runner-status-detail')).toHaveCount(0);
    const button = card.locator('.runner-status-dismiss');
    await button.focus();
    await expect(button).toBeFocused();
    await button.press('Enter');
  };
  await dismiss(1);
  expect((await saved(page)).tabs[0].incidents.map(incident => incident.kind)).toEqual(['termination', 'replacement']);
  await page.reload();
  await row.click();
  await expect(notices).toHaveCount(2);
  await dismiss(1);
  await notices.first().locator('.runner-status-toggle').click();
  await expect(retainedOutput(page)).toHaveText('Legacy output tail');
  await notices.first().locator('.runner-status-dismiss').click();
  await page.reload();
  await row.click();
  await expect(notices).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recover', exact: true })).toBeEnabled();
});

for (const theme of ['light', 'black']) test(`Runner incident cards share a frame and scroll above the terminal in ${theme}`, async ({ page }) => {
  const output = 'Retained output\n' + '0123456789'.repeat(400);
  await seed(page, [undefined], {}, [{ incidents: [
    { id: '20000000-0000-4000-8000-000000000001', kind: 'termination', tone: 'previous',
      title: 'Previous Runner termination', text: 'Previous failure', output },
    { id: '20000000-0000-4000-8000-000000000002', tone: 'result', text: 'Earlier diagnostic result' },
    { id: '20000000-0000-4000-8000-000000000003', tone: 'error', text: 'Current error' },
  ] }]);
  if (theme === 'black') {
    await chooseAppPreference(page, 'view', 'theme', theme);
    await page.keyboard.press('Escape');
  }
  await page.locator('.runner-row .nav-row').click();
  const stack = page.locator('.runner-output-diagnostics');
  const card = stack.locator('[data-tone="previous"]');
  const detail = card.locator('.runner-status-detail');
  await expect(detail).toBeHidden();
  await card.locator('.runner-status-toggle').click();
  await expect(detail).toHaveCSS('border-top-width', '1px');
  await expect(card).toHaveCSS('border-top-width', '1px');
  await expect(card.locator('.runner-status-header')).toHaveCSS('border-top-width', '0px');
  await expect(card.locator('pre')).toHaveJSProperty('textContent', output);
  await expect(stack.locator('[data-tone="error"] .runner-status-icon')).not.toHaveCSS('color',
    await card.locator('.runner-status-icon').evaluate(el => getComputedStyle(el).color));
  expect(await stack.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth === el.clientWidth)).toBe(true);
  await expect(page.locator('.runner-log-viewport')).toBeVisible();
  await card.locator('.runner-status-toggle').click();
  await expect(detail).toBeHidden();
  await card.locator('.runner-status-toggle').click();
  await card.locator('.runner-status-dismiss').click();
  await expect(card).toHaveCount(0);
  await expect(stack.locator('.runner-status-incident')).toHaveCount(2);
});

for (const scenario of ['adopts the exact context', 'retains failed evidence',
  'keeps crash output after launch failure', 'keeps the latest of consecutive crashes',
  'survives shutdown before replacement admission', 'survives shutdown during adoption']) {
  test(`manual crash recovery ${scenario}`, async ({ page }, info) => {
    const consecutive = scenario === 'keeps the latest of consecutive crashes';
    const fail = scenario === 'retains failed evidence' || consecutive;
    const failLaunch = scenario === 'keeps crash output after launch failure';
    const beforeAdmission = scenario === 'survives shutdown before replacement admission';
    const duringAdoption = scenario === 'survives shutdown during adoption';
    const index = beforeAdmission ? 2 : duringAdoption ? 3 : 0;
    const context = contexts[index], record = restoreRecords[index];
    const id = '10000000-0000-4000-8000-000000000001';
    await page.addInitScript(id => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'en', theme: 'light', confirmRunnerRemoval: true, singleEntry: {},
      runnerSelections: { [id]: { initialized: true,
        model: { agent_id: 'codex', model: 'm0', reasoning_effort: 'medium', service_tier: 'default' } } },
    })), id);
    await seed(page, [undefined], { recoveryContexts: contexts, workMode: 'dispatch', quick: true, captureHubLog: true,
      recoveryResults: fail ? { 'pty-2': 'partial', 'pty-3': 'partial', 'pty-4': 'partial' }
        : duringAdoption ? { 'pty-2': 'queued', 'pty-3': 'queued' } : undefined,
      startupConfig: { 'pty-2': { current: { model: { id: 'm1', reasoning_effort: 'medium' } } },
        'pty-3': { current: { model: { id: 'm1', reasoning_effort: 'medium' } } } } });
    const row = page.locator('.runner-row');
    await row.locator('.nav-row').click();
    await page.evaluate(context => {
      const f = window.__nativeFixture, session = f.sessions.get('pty-1');
      session.feature.config.current.run_mode = context.runMode;
      session.connectedRecovery = context;
      f.notify('pty-1', 'recovery.changed', f.connectedRecovery(session));
      f.emit('pty-1', Array.from({ length: 90 }, (_, n) => 'Retained crash line ' + n + '\r\n').join(''));
    }, context);
    await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(record);
    await expect.poll(async () => (await terminal(page))?.baseY).toBeGreaterThan(0);
    if (beforeAdmission) {
      await page.evaluate(() => {
        const fixture = window.__nativeFixture;
        const tauri = window.__TAURI_INTERNALS__, invoke = tauri.invoke;
        tauri.invoke = (command, args) => {
          if (command !== 'pty_close') return invoke(command, args);
          window.__recoveryClosePending = true;
          return new Promise(() => {});
        };
        fixture.exit('pty-1', 23, undefined, { settled: false, error: 'Fixture crash' });
      });
      const recover = page.getByRole('button', { name: 'Recover', exact: true });
      await expect(recover).toBeEnabled();
      expect((await saved(page)).tabs[0].launchOnOpen).toBe(false);
      await recover.click();
      await expect.poll(() => page.evaluate(() => window.__recoveryClosePending)).toBe(true);
      expect((await saved(page)).tabs[0]).toMatchObject({ id, launchOnOpen: true, manualRecoveryRequired: true, recovery: record });
      expect(await calls(page)).toEqual([]);
      await page.reload();
      await row.locator('.nav-row').click();
      await expect.poll(async () => (await terminal(page))?.full).toContain(context.runMode + ' second');
      expect((await terminal(page)).identity.tab).toBe(id);
      expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
      return;
    }
    const launches = await page.evaluate(() => window.__nativeFixture.count());
    await page.evaluate(() => window.__nativeFixture.exit('pty-1', 23, undefined, { error: 'Fixture crash' }));
    await expect(row.locator('.status-dot')).toHaveClass('status-dot failed');
    await terminationToggle(page, /Runner terminated.*Exit code 23/).click();
    await expect(terminationDetail(page)).toContainText('Fixture crash');
    await expect(page.locator('.runner-composer textarea')).toBeDisabled();
    await expect(page.locator('.runner-quick-settings .quick-grid > button').first()).toBeDisabled();
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await row.locator('.nav-row').click();
    await expect(retainedOutput(page)).toContainText('Retained crash line 0');
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(launches);
    expect(await calls(page)).toEqual([]);
    expect((await saved(page)).tabs[0]).toMatchObject({ id, launchOnOpen: false, manualRecoveryRequired: true, recovery: record });
    if (failLaunch) await page.evaluate(() => window.__nativeFixture.failNext());
    await page.getByRole('button', { name: 'Recover', exact: true }).click();
    if (duringAdoption) {
      await expect.poll(async () => (await saved(page)).tabs[0]).toMatchObject({
        id, launchOnOpen: true, manualRecoveryRequired: true, recovery: { ...record, state: 'attempting' },
      });
      await page.reload();
      await row.locator('.nav-row').click();
      await expect.poll(async () => (await calls(page)).map(call => call.reference)).toEqual([context.reference]);
      expect(await operations(page)).toEqual(['recovery.current', 'recovery.recover']);
      await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(record);
      await expect.poll(async () => (await terminal(page))?.full).toContain(context.runMode + ' second');
      expect((await terminal(page)).identity.tab).toBe(id);
      expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
      return;
    }
    if (failLaunch) {
      await expect(page.locator('.runner-output-diagnostic')).toContainText(['Fixture crash', 'fixture process launch failed']);
      await expect(page.getByRole('button', { name: 'Recover', exact: true })).toBeEnabled();
      await terminationToggle(page, /Runner terminated.*Exit code 23/).click();
      await expect(retainedOutput(page)).toContainText('Retained crash line 0');
      expect(await page.locator('.runner-output-diagnostics').evaluate(stack => stack.scrollHeight > stack.clientHeight)).toBe(true);
      await expect(page.locator('.xterm-screen')).toBeVisible();
      expect(await calls(page)).toEqual([]);
      expect((await saved(page)).tabs[0].recovery).toEqual(record);
      return;
    }
    await expect.poll(async () => (await calls(page)).map(call => call.reference)).toEqual([context.reference]);
    if (!fail) {
      await expect.poll(async () => (await saved(page)).tabs[0].launchOnOpen).toBe(true);
      await expect.poll(async () => (await terminal(page))?.full).toContain('pure-direct-run second');
      const history = (await terminal(page)).full;
      expect(history.match(/Retained crash line 0\b/g)).toHaveLength(1);
      expect(history.indexOf('pure-direct-run second')).toBeGreaterThan(history.indexOf('Retained crash line 0'));
      expect((await saved(page)).tabs[0]).not.toHaveProperty('failure');
      expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
      return;
    }
    const recoveryReceipt = page.locator('.runner-output-diagnostic').filter({ hasText: 'RECOVERY_RECEIPT_UNVERIFIED' });
    await expect(recoveryReceipt).toHaveCount(1);
    const toggle = terminationToggle(page, /^Previous Runner termination/);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    if (!consecutive) await page.screenshot({ path: info.outputPath('previous-termination-collapsed.png') });
    await toggle.click();
    await expect(retainedOutput(page)).toContainText('Retained crash line 0');
    await expect(terminationDetail(page)).toContainText('Fixture crash');
    if (consecutive) await toggle.click();
    else {
      await terminationHeader(page).getByRole('button', { name: 'Dismiss message: Previous Runner termination' }).click();
      await expect(terminationHeader(page)).toHaveCount(0);
      await expect(retainedOutput(page)).toHaveCount(0);
      await expect(recoveryReceipt).toHaveCount(1);
      expect(terminations((await saved(page)).tabs[0])).toEqual([]);
    }
    const replacement = (await terminal(page)).identity.session;
    if (consecutive) {
      await page.evaluate(id => window.__nativeFixture.emit(id, 'Latest crash output\r\n'), replacement);
      await expect.poll(async () => (await terminal(page))?.full).toContain('Latest crash output');
      await page.evaluate(id => window.__nativeFixture.exit(id, 24, undefined, { error: 'Latest fixture crash' }), replacement);
      await expect(row.locator('.status-dot')).toHaveClass('status-dot failed');
      const latest = terminationToggle(page, /Runner terminated.*Exit code 24/);
      await expect(latest).toHaveAttribute('aria-expanded', 'false');
      await page.evaluate(() => {
        const tauri = window.__TAURI_INTERNALS__, invoke = tauri.invoke;
        const gate = new Promise(resolve => { window.__releaseCrashLaunch = resolve; });
        tauri.invoke = async (command, args) => {
          if (command === 'pty_open') await gate;
          return invoke(command, args);
        };
        window.__nativeFixture.failNext();
      });
      await page.getByRole('button', { name: 'Recover', exact: true }).click();
      await expect(page.locator('.hub-activity')).toHaveText('Hub Recovering Runner…');
      await latest.click();
      await expect(retainedOutput(page)).toContainText('Latest crash output');
      await expect(terminationDetail(page)).toContainText('Latest fixture crash');
      await page.evaluate(() => window.__releaseCrashLaunch());
      await expect(page.getByRole('button', { name: 'Recover', exact: true })).toBeEnabled();
      await latest.click();
      const history = (await terminal(page)).full;
      expect(history).toContain('Latest crash output');
      expect(history).toContain('Retained crash line 0');
      const failure = terminations((await saved(page)).tabs[0]).at(-1);
      expect(failure.output).toContain('Latest crash output');
      expect(failure.output).not.toContain('Retained crash line 0');
      await expect(page.locator('.runner-output-diagnostics')).toContainText('fixture process launch failed');
      expect((await saved(page)).tabs[0]).toMatchObject({ manualRecoveryRequired: true, launchOnOpen: true });
      return;
    }
    await page.locator('.runner-composer textarea').fill('Subsequent work');
    await page.locator('.runner-composer textarea').press('Enter');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
    await expect(recoveryReceipt).toHaveCount(1);
    await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.mode = 'admitted'; }, replacement);
    await expect(recoveryReceipt).toHaveCount(1);
    expect((await saved(page)).tabs[0]).toMatchObject({
      launchOnOpen: true, manualRecoveryRequired: true,
      recovery: { ...record, state: 'partial', code: 'RECOVERY_RECEIPT_UNVERIFIED' },
    });
    await page.evaluate(id => {
      const f = window.__nativeFixture;
      f.notify(id, 'recovery.changed', f.connectedRecovery(f.sessions.get(id)));
    }, replacement);
    expect((await saved(page)).tabs[0].recovery).toEqual({ ...record, state: 'partial', code: 'RECOVERY_RECEIPT_UNVERIFIED' });
    await page.evaluate(({ replacement, context }) => {
      const f = window.__nativeFixture, session = f.sessions.get(replacement);
      session.feature.config.current.run_mode = context.runMode;
      session.connectedRecovery = context;
      const current = f.connectedRecovery(session);
      f.notify(replacement, 'recovery.changed', { ...current, lifecycle: { ...current.lifecycle, terminal: true } });
    }, { replacement, context });
    expect((await saved(page)).tabs[0]).toMatchObject({ launchOnOpen: true, recovery: record });
    expect((await saved(page)).tabs[0]).not.toHaveProperty('manualRecoveryRequired');
    await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.mode = 'succeeded'; }, replacement);
    await expect(page.locator('.runner-composer textarea')).toHaveValue('');
    await page.evaluate(async ({ replacement, context }) => {
      const f = window.__nativeFixture, session = f.sessions.get(replacement);
      session.feature.config.current.run_mode = context.runMode;
      session.connectedRecovery = { ...context, reference: { ...context.reference, thread_id: 'subsequent-thread' } };
      f.notify(replacement, 'recovery.changed', f.connectedRecovery(session));
      session.connectedRecovery = undefined;
      f.notify(replacement, 'recovery.changed', f.connectedRecovery(session));
      await f.publish(replacement, true);
    }, { replacement, context });
    const released = { runMode: context.runMode, state: 'eligible' };
    await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(released);
    expect((await saved(page)).tabs[0]).toMatchObject({ id, launchOnOpen: true });
    expect((await saved(page)).tabs[0]).not.toHaveProperty('manualRecoveryRequired');
    await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Terminal history restoration could not be confirmed' }))
      .toHaveCount(1);
    await page.getByRole('button', { name: /^Work recovered.*Terminal history restoration could not be confirmed/ }).click();
    await page.getByRole('button', { name: /Dismiss message: Work recovered/ }).click();
    await expect(recoveryReceipt).toHaveCount(0);
    await expect(page.locator('.runner-output-diagnostic')).toHaveCount(0);
    expect((await saved(page)).tabs[0].recovery).toEqual(released);
    await expect(page.locator('.hub-activity')).toHaveText('');
    expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.config.requests
      .filter(r => ['session_config.plan', 'session_config.apply', 'session_config.select_provider'].includes(r.operation)), replacement)).toEqual([]);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords
      .filter(event => event.operation === 'runner-recovery-unconfirmed' && event.actual === 'unknown'
        && event.code === 'RECOVERY_RECEIPT_UNVERIFIED').length)).toBe(1);
    await page.evaluate(async id => {
      const f = window.__nativeFixture, session = f.sessions.get(id);
      session.currentStatus = 'identity_conflict';
      f.notify(id, 'recovery.changed', f.connectedRecovery(session));
      await f.publish(id, true);
    }, replacement);
    await expect(page.locator('.runner-output-diagnostic')).toContainText('RECOVERY_CURRENT_UNVERIFIED');
    await expect(page.locator('.runner-output-diagnostic')).not.toContainText('RECOVERY_RECEIPT_UNVERIFIED');
    await page.reload();
    await row.locator('.nav-row').click();
    await expect.poll(async () => (await terminal(page))?.identity.session).toBe('pty-1');
    await expect(row.locator('.status-dot')).not.toHaveClass('status-dot failed');
    await expect(page.getByRole('button', { name: 'Recover', exact: true })).toHaveCount(0);
    expect(await calls(page)).toEqual([]);
    await expect.poll(async () => (await saved(page)).tabs[0].recovery)
      .toEqual({ runMode: 'task-run', state: 'eligible' });
  });
}

for (const [name, replay, expected] of [
  ['empty', { disposition: 'unavailable', reason: 'no_committed_output', diagnostics: ['plain_history_missing'] },
    'No earlier terminal output was saved.'],
  ['damaged', { disposition: 'unavailable', reason: 'no_committed_output', diagnostics: ['journal_unreadable'] },
    'Terminal history is unavailable'],
  ['binding', { disposition: 'unavailable', diagnostics: ['replay_binding_unavailable:ValueError'] },
    'could not match the terminal history'],
  ['failed', { status: 'incomplete', disposition: 'failed' }, 'could not replay terminal history'],
  ['uncorrelated', { disposition: 'displayed', source: 'terminal_history', scope: 'numbered_task',
    provenance_coverage: 'uncorrelated', diagnostics: [] }, 'its source could not be verified'],
  ['gap', { disposition: 'incomplete', diagnostics: ['interrupted_activation'] }, 'only part of the terminal history'],
  ['missing', null, 'restoration could not be confirmed'],
]) test('paused work recovery separates history ' + name, async ({ page }) => {
  await seed(page, [restoreRecords[2]], { recoveryContexts: [{ ...contexts[2], replay, history: replay ? undefined : null }] });
  await page.locator('.runner-row .nav-row').click();
  const header = page.locator('.runner-status-header').filter({ hasText: 'Work recovered' });
  await expect(header).toHaveCount(1);
  await expect(header).toContainText(expected);
  await expect(header).not.toContainText('ValueError');
  if (name === 'empty') {
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    const translated = page.locator('.runner-status-header').filter({ hasText: '작업 복구 완료' });
    await expect(translated).toContainText('저장된 이전 터미널 출력이 없습니다.');
    await chooseAppPreference(page, 'settings', 'language', 'en');
    await page.keyboard.press('Escape');
  }
  await expect(page.locator('.runner-status-incident')).toHaveAttribute('data-tone', name === 'empty' ? 'result' : 'warning');
  await header.locator('.runner-status-toggle').click();
  await header.locator('.runner-status-dismiss').click();
  await expect(header).toHaveCount(0);
  expect((await saved(page)).tabs[0].recovery).toEqual(restoreRecords[2]);
  expect(await calls(page)).toHaveLength(1);
});

test('late replay refines its own incident without retiring unrelated notices', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async targets => {
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const { RunnerStatusNotifications } = await import('/src/hub/RunnerStatusNotifications.ts');
    const stack = new RunnerStatusNotifications();
    const recovery = new RunnerRecovery(undefined, false, {}, () => {});
    const show = (target, value) => {
      recovery.replayReceipt(target, { replay_history: true }, value);
      recovery.presentNotices(stack, true);
      return stack.entries.map(e => e.id);
    };
    stack.publish({}, { tone: 'error', text: 'retry' });
    const [a, b] = targets;
    const initial = show(a);
    const both = show(b, { disposition: 'failed' });
    const updated = show(a, { disposition: 'unavailable', reason: 'replay_binding_unavailable' });
    const resolved = show(a, { disposition: 'displayed', source: 'journal', scope: 'numbered_task',
      diagnostics: [], provenance_coverage: 'observed' });
    return { initial, both, updated, resolved };
  }, [reference(1), reference(2)]);
  expect(result.initial).toHaveLength(2);
  expect(result.both).toHaveLength(3);
  expect(result.updated).toEqual(result.both);
  expect(result.resolved).toEqual([result.initial[0], result.both[2]]);
});

test('replay negotiation and diagnostics are independent of recovery success', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerRecovery } = await import('/src/hub/RunnerRecovery.ts');
    const recovery = new RunnerRecovery(undefined, false, {}, () => {});
    const cap = { replay_history: true, direct_turn_id: true };
    const reference = { family: 'direct-run', source_exec_run_id: 'not-the-turn' };
    const missing = recovery.replayOptions(reference, cap);
    recovery.pageReplay = () => ({ turn: 'semantic' });
    const scoped = recovery.replayOptions(reference, cap);
    const options = [missing, scoped, recovery.replayOptions(reference, { replay_history: true }),
      recovery.replayOptions(reference, {})];
    const receipt = { source: 'journal', scope: 'direct_turn', direct_turn_id: 'semantic',
      provenance_coverage: 'observed', diagnostics: [] };
    const statuses = ['displayed', 'incomplete', 'unavailable', 'failed', 'skipped'].map(disposition => {
      recovery.replayReceipt(reference, scoped, { ...receipt, disposition, reason: 'already_connected' });
      return recovery.history;
    });
    recovery.replayReceipt(reference, scoped, { ...receipt, disposition: 'displayed', scope: 'direct_generation' });
    const crossed = recovery.history;
    const skips = ['already_displayed', 'already_connected', 'suppressed'].map(reason => {
      recovery.replayReceipt(reference, { replay_history: false }, { disposition: 'skipped', reason });
      return recovery.history;
    });
    recovery.replayReceipt(reference, scoped, { disposition: 'skipped', reason: 'suppressed' });
    return { options, statuses, crossed, skips, unsolicited: recovery.history };
  });
  expect(result.options).toEqual([{ replay_history: true }, { replay_history: true, direct_turn_id: 'semantic' },
    { replay_history: false }, {}]);
  expect(result.statuses).toEqual(['displayed', 'incomplete', 'unavailable', 'failed', 'skipped']);
  expect(result.crossed).toBe('unverified');
  expect(result.skips).toEqual(['skipped', 'skipped', 'skipped']);
  expect(result.unsolicited).toBe('unverified');
});

test('exact references use Runner mode and need only the recover capability', async ({ page }) => {
  const states = restoreRecords.map(({ reference, state }, index) => (index === 0
    ? { reference, state, runMode: 'direct-run' } : { reference, state }));
  await seed(page, states, { recoveryContexts: contexts, recoverOnly: true }, [
    { lastVerified: { target: { binding_state: 'unavailable', owner: '', project: '' },
      runMode: 'task-run', workflowKind: '' } },
  ]);
  await expect.poll(async () => (await saved(page)).tabs.map(tab => tab.recovery)).toEqual(restoreRecords);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .slice(0, 4).map(session => session.recoveryAtAdmission))).toEqual(states.map(record => ({ ...record, state: 'attempting' })));
  expect((await calls(page)).map(call => call.reference)).toEqual(contexts.map(context => context.reference));
  for (const id of ['pty-1', 'pty-2', 'pty-3', 'pty-4']) expect(await operations(page, id)).toEqual(['recovery.recover']);
});

for (const [outcome, code, state = outcome] of [
  ['absent', 'RECOVERY_NOT_FOUND'], ['blocked', 'RECOVERY_IN_USE'],
  ['identity_conflict', 'RECOVERY_IDENTITY_MISMATCH'],
  ['interaction_required', 'RECOVERY_CONFIRMATION_REQUIRED'],
  ['unverified', 'RECOVERY_DISCOVERY_INCOMPLETE'],
]) test(`automatic recovery retains the receipt for ${outcome}`, async ({ page }) => {
  const record = restoreRecords[2];
  await seed(page, [record], { recoveryContexts: contexts, recoverOnly: true, recoveryResults: { 'pty-1': outcome } });
  await page.locator('.runner-row .nav-row').click();
  const detail = page.locator('.runner-output-diagnostic');
  await expect(detail).toContainText(code);
  if (outcome === 'interaction_required') await expect(detail).toContainText('/recover');
  if (outcome === 'unverified') {
    await expect(detail).toContainText('Recovery target discovery was incomplete, and the recovery result could not be verified.');
    await expect(detail).toContainText('Evidence code RECOVERY_TARGET_READ_FAILED');
    await chooseAppPreference(page, 'settings', 'language', 'ko');
    await page.keyboard.press('Escape');
    await expect(detail).toContainText('복구 대상 탐색이 완료되지 않아 복구 결과를 확인할 수 없습니다.');
    await expect(detail).toContainText('근거 코드 RECOVERY_TARGET_READ_FAILED');
  }
  expect((await saved(page)).tabs[0].recovery).toEqual({ ...record, state, code });
  expect(await operations(page)).toEqual(['recovery.recover']);
});

test('restored Subagent Run with only a mode hint skips background recovery lookup', async ({ page }) => {
  await seed(page, [undefined], { recoveryContexts: contexts,
    startupConfig: { 'pty-1': { current: { run_mode: 'subagent-run' } } } }, [{
    lastVerified: { runMode: 'subagent-run', workflowKind: '',
      target: { binding_state: 'unbound', owner: '', project: '' } },
  }]);
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-row .status-dot.idle')).toBeVisible();
  expect(await operations(page)).toEqual([]);
  await expect(page.locator('.runner-output-diagnostic')).toHaveCount(0);
});

for (const [index, context] of contexts.entries()) test(
  `dismissed ${context.runMode} discovery failure is retired across Hub startup`, async ({ page }) => {
    const historical = restoreRecords[index];
    const neighbor = restoreRecords[(index + 1) % restoreRecords.length];
    await seed(page, [historical, neighbor], { recoveryContexts: contexts, tray: true, recoverOnly: true,
      recoveryResults: { 'pty-1': 'unverified' } });
    const tabs = page.locator('.runner-row .nav-row');
    const notice = page.locator('.runner-output-diagnostic').filter({ hasText: 'RECOVERY_DISCOVERY_INCOMPLETE' });
    await tabs.first().click();
    await expect(notice).toHaveCount(1);
    await notice.locator('.runner-status-toggle').click();
    await notice.locator('.runner-status-dismiss').click();
    await expect(notice).toHaveCount(0);
    expect((await saved(page)).tabs[0].recovery).toBeUndefined();
    await page.evaluate(() => window.__nativeFixture.closeButton());
    const exit = page.getByRole('dialog', { name: 'Exit Agent Runner Hub?' });
    const destroyed = () => page.evaluate(() => window.__nativeFixture.tray.commands.includes('destroy'));
    await expect.poll(async () => await exit.isVisible() || await destroyed()).toBe(true);
    if (await exit.isVisible()) await exit.getByRole('button', { name: 'Exit Hub', exact: true }).click();
    await expect.poll(destroyed).toBe(true);
    await page.reload();
    await tabs.first().click();
    await expect(page.locator('.runner-composer textarea')).toBeEnabled();
    await expect(notice).toHaveCount(0);
    await expect.poll(async () => (await calls(page)).map(call => call.reference)).toEqual([neighbor.reference]);
    expect(await operations(page)).toEqual([]);
  });

for (const state of ['unverified', 'partial']) test(`idle Subagent Run preserves ${state} discovery evidence without re-adopting`, async ({ page }) => {
  const historical = { ...restoreRecords[2], state, code: 'RECOVERY_DISCOVERY_INCOMPLETE' };
  await seed(page, [historical], { recoveryContexts: contexts,
    startupConfig: { 'pty-1': { current: { run_mode: 'subagent-run' } } } }, [{ name: '1' }]);
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText(historical.code);
  expect(await operations(page)).toEqual([]);
  expect((await saved(page)).tabs[0].recovery).toEqual(historical);
  await tabAction(page.locator('.runner-row'), 'close');
  const consequence = page.locator('#tab-close-consequence');
  if (state === 'partial') await expect(consequence).toContainText('The current work state cannot be confirmed.');
  else await expect(consequence).toHaveText('Closing this tab stops its Runner and discards any unsaved input.');
});

test('automatic recovery requires workspace persistence before recovery admission', async ({ page }) => {
  await page.addInitScript(key => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key && JSON.parse(value).tabs.some(tab => tab.recovery?.state === 'attempting'))
        throw new Error('Workspace write failed');
      return set.call(this, name, value);
    };
  }, key);
  const legacy = { reference: contexts[0].reference, state: 'eligible' };
  await seed(page, [legacy], { recoveryContexts: contexts });
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('RECOVERY_SAVE_FAILED');
  expect((await saved(page)).tabs[0].recovery).toEqual(legacy);
  expect(await calls(page)).toEqual([]);
});

for (const state of ['detached', 'detaching', 'recovering']) test(
  `Recover Last Workload survives Hub reload from ${state} without startup adoption`, async ({ page }) => {
  const exact = { ...contexts[2], observation: { terminal: false } };
  const detachedRecovery = { reference: exact.reference, state };
  const connected = { runMode: 'task-run', state: 'eligible', ...(state === 'detaching' && { reference: exact.reference }) };
  const incidents = state === 'detached' ? [] : [{
    id: 'e'.repeat(36), text: 'Unconfirmed operation', workloadTarget: 'task-run:project-exact:1:exact-work-1',
    uncertainty: state === 'detaching' ? 'detach' : 'manual',
  }];
  await seed(page, [connected], { recoveryContexts: [exact] }, [{ detachedRecovery, incidents }]);
  const initial = (await saved(page)).tabs[0];
  const settled = { ...detachedRecovery, state: state === 'detaching' ? 'detached' : state };
  await expect.poll(async () => (await saved(page)).tabs[0]).toMatchObject({
    recovery: expect.objectContaining({ state: 'eligible' }), detachedRecovery: settled,
  });
  expect(await calls(page)).toEqual([]);
  await page.reload();
  const target = page.locator('.runner-row');
  await expect(target.locator('.status-dot')).toHaveClass(/idle/);
  expect((await saved(page)).tabs[0]).toMatchObject({ id: initial.id, installationRoot: initial.installationRoot,
    detachedRecovery: settled, incidents: state === 'recovering' ? incidents : [] });
  expect(await calls(page)).toEqual([]);
  await tabAction(target, 'recoverLast');
  await expect.poll(() => calls(page)).toEqual([{ operation: 'recovery.recover', api_version: 1,
    reference: exact.reference, connection_generation: 1 }]);
  await expect.poll(async () => (await saved(page)).tabs[0].recovery?.reference).toEqual(exact.reference);
  expect((await saved(page)).tabs[0].detachedRecovery).toBeUndefined();
  expect((await saved(page)).tabs[0].incidents.some(i => i.uncertainty)).toBe(false);
});

for (const [disposition, terminal, authoritative, ownership, eligibility] of [
  ['completed', true, true, 'available', 'ineligible'],
  ['absent', false, false, 'unavailable', 'unknown'],
  ['in_use', false, true, 'in_use', 'eligible'],
  ['unverified', false, false, 'unavailable', 'unknown'],
]) test(`Recover Last Workload lets Runner decide ${disposition} candidates`, async ({ page }) => {
  const exact = { ...contexts[2], observation: { disposition, terminal, authoritative, ownership, eligibility } };
  const detachedRecovery = { reference: exact.reference, state: 'detached' };
  await seed(page, [undefined], { recoveryContexts: [exact],
    recoveryResults: { 'pty-1': ownership === 'in_use' ? 'blocked' : 'absent' } }, [{ detachedRecovery }]);
  const target = page.locator('.runner-row');
  await expect(target.locator('.status-dot')).toHaveClass(/idle/);
  await target.locator('.nav-row').click();
  const menu = await openTabMenu(target);
  await menu.locator('[data-context-item="recoverLast"]').click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText(
    ownership === 'in_use' ? 'RECOVERY_IN_USE' : 'RECOVERY_NOT_FOUND');
  expect(await operations(page)).not.toContain('recovery.observe');
  expect((await saved(page)).tabs[0].detachedRecovery).toEqual(detachedRecovery);
  expect(await calls(page)).toEqual([{ operation: 'recovery.recover', api_version: 1,
    reference: exact.reference, connection_generation: 1 }]);
});

for (const [source, destination] of [[3, 2], [2, 3]]) test(
  'Recent recovery restores ' + contexts[source].runMode + ' across modes without eligibility probes', async ({ page }) => {
    const exact = contexts[source], other = contexts[destination];
    const detachedRecovery = { reference: exact.reference, state: 'detached' };
    await seed(page, [undefined], { recoveryContexts: [exact] }, [{ detachedRecovery }]);
    const target = page.locator('.runner-row');
    await expect(target.locator('.status-dot')).toHaveClass(/idle/);
    await page.evaluate(async mode => {
      const f = window.__nativeFixture, s = f.sessions.get('pty-1');
      s.feature.config.current.run_mode = mode;
      const cap = s.control.features.recovery;
      cap.operations = cap.operations.filter(op => op !== 'recovery.observe');
      await f.publish('pty-1');
    }, other.runMode);
    await target.locator('.nav-row').click();
    const field = page.locator('.quick-grid button[name="mode"]');
    await expect(field).toHaveText(source === 3 ? 'Task Run' : 'Issue Run');
    await tabAction(target, 'recoverLast');
    await expect.poll(async () => (await saved(page)).tabs[0].recovery?.reference).toEqual(exact.reference);
    await expect(field).toHaveText(source === 3 ? 'Issue Run' : 'Task Run');
    expect(await operations(page)).not.toContain('recovery.observe');
    expect(await calls(page)).toEqual([{ operation: 'recovery.recover', api_version: 1,
      reference: exact.reference, connection_generation: 1 }]);
  });

for (const provider of ['codex', 'claude']) test('Recovery replaces ' + provider + ' settings from Runner', async ({ page }) => {
  const effective = { account: { agent_id: 'codex', profile_name: 'second' },
    model: { id: 's2', reasoning_effort: 'high' }, target: 'project:Exact' };
  const exact = { ...contexts[3], effective };
  await seed(page, [undefined], { recoveryContexts: [exact], startupConfig: { 'pty-1': { provider } } },
    [{ detachedRecovery: { state: 'detached', reference: issue } }]);
  const target = page.locator('.runner-row');
  await target.locator('.nav-row').click();
  await expect(quickField(page, 'Account')).toHaveText('first');
  if (provider === 'claude') await page.evaluate(async () => {
    const f = window.__nativeFixture, { control } = f.sessions.get('pty-1');
    control.observation.attention.account_setup_required = true;
    control.activity = 'attention';
    await f.publish('pty-1');
  });
  await tabAction(target, 'recoverLast');
  await expect(quickField(page, 'Provider')).toHaveText(/codex/i);
  await expect(quickField(page, 'Account')).toHaveText('second');
  await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
  await expect(quickField(page, 'Model')).toHaveText('s2');
  await expect(quickField(page, 'Reasoning effort')).toHaveText(/high/i);
  await expect(target.locator('.status-dot')).toHaveAccessibleName('Suspended');
  expect(await calls(page)).toHaveLength(1);
});

test('A missing saved profile preserves the current account, settings and retry target', async ({ page }) => {
  const exact = contexts[2], detachedRecovery = { reference: exact.reference, state: 'detached' };
  await seed(page, [undefined], { recoveryContexts: [exact], recoveryResults: { 'pty-1': 'queued' } }, [{ detachedRecovery }]);
  const target = page.locator('.runner-row');
  await target.locator('.nav-row').click();
  await expect(quickField(page, 'Account')).toHaveText('first');
  const settings = () => page.locator('.quick-grid button[name]').allTextContents();
  const before = await settings();
  await tabAction(target, 'recoverLast');
  await expect.poll(() => calls(page)).toHaveLength(1);
  await page.evaluate(async reference => {
    const f = window.__nativeFixture, { control } = f.sessions.get('pty-1');
    Object.assign(control.features.results.find(r => r.operation === 'recovery.recover'), {
      phase: 'completed', state: 'rejected', reply: { reference, recovery_status: 'blocked', outcome_unknown: false,
        code: 'TASK_RECOVERY_PROFILE_UNAVAILABLE', actual_result: "Required profile 'saved' is unavailable." } });
    await f.publish('pty-1');
  }, exact.reference);
  await expect(page.locator('.runner-output-diagnostic')).toContainText("Required profile 'saved' is unavailable.");
  expect(await settings()).toEqual(before);
  expect((await saved(page)).tabs[0].detachedRecovery).toEqual(detachedRecovery);
  await expect((await openTabMenu(target)).locator('[data-context-item="recoverLast"]')).toBeVisible();
});

test('Recover Last Workload survives a draft, rejection and independent allocation', async ({ page }) => {
  const detachedRecovery = { reference: contexts[2].reference, state: 'detached' };
  await seed(page, [undefined], { recoveryContexts: contexts, workMode: 'rejected-before-work' }, [{ detachedRecovery }]);
  await page.locator('.runner-row .nav-row').click();
  const draft = page.locator('textarea[data-instruction]');
  await draft.fill('Unsent work');
  expect((await saved(page)).tabs[0].detachedRecovery).toEqual(detachedRecovery);
  await draft.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('FIXTURE_TARGET_REQUIRED');
  expect((await saved(page)).tabs[0].detachedRecovery).toEqual(detachedRecovery);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.mode = 'started'; });
  await draft.fill('New work allocation');
  await draft.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.work?.started_event_id))
    .toBeGreaterThan(0);
  expect((await saved(page)).tabs[0].detachedRecovery).toEqual(detachedRecovery);
});

test('Hub close preserves suspended, waiting and idle Direct recovery without resuming', async ({ page }) => {
  await seed(page, restoreRecords, { tray: true, recoveryContexts: contexts });
  await expect.poll(() => calls(page)).toHaveLength(4);
  await expect.poll(async () => (await saved(page)).tabs.map(tab => tab.recovery)).toEqual(restoreRecords);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    const task = f.sessions.get('pty-3').control, issue = f.sessions.get('pty-4').control;
    task.activity = 'suspended';
    issue.activity = 'attention';
    issue.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1',
      status: 'required', issue_run_id: 'issue-1', state_revision: 1,
      requirements: [{ kind: 'clarification', request_key: 'action', request_version: 'digest',
      work_group_id: '', waiting_since: '' }] };
    const direct = f.connectedRecovery(f.sessions.get('pty-2'));
    Object.assign(direct.lifecycle, { disposition: 'in_use', terminal: false, ownership: 'in_use',
      evidence: { owner: 'direct_generation', state: 'completed', phase: 'exited', sealed: false } });
    f.notify('pty-2', 'recovery.changed', direct);
    await f.publish('pty-3');
    await f.publish('pty-4');
    f.closeButton();
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.tray.commands)).toEqual(['external_work_settle', 'destroy']);
  await page.reload();
  await expect.poll(() => calls(page)).toHaveLength(4);
  await expect.poll(async () => (await saved(page)).tabs.map(tab => tab.recovery)).toEqual(restoreRecords);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

test('Pure Direct capture clears only the obsolete connected observation after restart', async ({ page }) => {
  const code = 'DIRECT_CONTINUATION_UNVERIFIED';
  const observation = { id: 'a'.repeat(36), kind: 'recovery', text: { key: 'lifecycle.recovery',
    values: { code, cause: { key: 'lifecycle.recoveryOutcome.unverified' } } } };
  const reference = contexts[0].reference;
  const history = { ...observation, id: 'b'.repeat(36), recoveryTarget: ['direct-run', reference.session_id,
    reference.generation_id, reference.thread_id, reference.resume_id, reference.source_exec_run_id].join(':') };
  const unrelated = { ...observation, id: 'c'.repeat(36), text: 'Other observation' };
  await seed(page, [restoreRecords[0]], { recoveryContexts: contexts },
    [{ incidents: [observation, history, unrelated] }]);
  await page.locator('.runner-row .nav-row').click();
  await expect.poll(async () => (await saved(page)).tabs[0].incidents.map(entry => entry.id))
    .toEqual([history.id, unrelated.id]);
  const incident = page.locator('.runner-status-incident').filter({ hasText: code });
  await expect(incident).toContainText('Recovery could not be verified.');
  await incident.locator('.runner-status-toggle').click();
  await incident.locator('.runner-status-dismiss').click();
  await expect(incident).toHaveCount(0);
  expect((await saved(page)).tabs[0].recovery.reference).toEqual(reference);
  expect(await operations(page)).toEqual(['recovery.recover']);
});

test('connected recovery preserves four exact contexts and replays only in their original tabs', async ({ page }) => {
  await seed(page, restoreRecords, { recoveryContexts: contexts });
  const initial = await saved(page);
  async function verify(launches) {
    await expect.poll(() => calls(page)).toHaveLength(launches * 4);
    await expect.poll(async () => (await saved(page)).tabs.map(tab => tab.recovery)).toEqual(restoreRecords);
    for (const [index, context] of contexts.entries()) {
      await page.locator('.runner-row').nth(index).locator('.nav-row').click();
      const first = context.runMode + ' first', second = context.runMode + ' second';
      await expect.poll(async () => (await terminal(page))?.full).toContain(second);
      const { full, identity, foreground } = await terminal(page, first);
      expect(identity.tab).toBe(initial.tabs[index].id);
      expect(foreground).toBe(2);
      expect(full.split(first)).toHaveLength(launches + 1);
      expect(full.indexOf(first)).toBeLessThan(full.indexOf(second));
      expect(full.split(second)).toHaveLength(launches + 1);
      if (context.history === 'incomplete')
        await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'only part of the terminal history' }))
          .toHaveCount(1);
    }
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  }
  await verify(1);
  await openAppEntry(page, 'runner', 'restart-all');
  const warning = page.getByRole('dialog', { name: 'Runner restart' });
  await expect(warning).toContainText('Exact 4');
  await warning.getByRole('button', { name: 'Restart', exact: true }).click();
  await verify(2);
  await page.reload();
  await verify(1);
});

test('an independent completed Task survives active Issue recovery and retired Task discovery', async ({ page }) => {
  const { version, family, ...fields } = reference(1);
  const lastPage = { run_mode: family, ...fields };
  const finished = { ...contexts[2], disposition: 'completed', ineligible: true };
  await seed(page, [restoreRecords[3], restoreRecords[2]], { recoveryContexts: [contexts[3], finished],
    workOperations: ['work.list', 'work.submit', 'work.status', 'work.observe', 'work.history'] },
    [{ lastPage }, { lastPage }]);
  for (const i of [0, 1]) {
    await page.locator('.runner-row .nav-row').nth(i).click();
    await expect.poll(async () => (await mounted(page, 'page-status'))?.count).toBe(2);
    if (!i) expect((await terminal(page)).full).toContain('issue-run second');
    await page.locator('.work-pages').getByText('2').click();
    await expect(page.locator('.work-page-output')).toContainText('Previous instruction');
  }
  expect((await saved(page)).tabs[0].recovery.reference).toEqual(issue);
});

test('Resume in a recovered IssueRun follows the live page and keeps the prior log readable', async ({ page }) => {
  const { version, family, ...fields } = reference(1);
  await seed(page, [restoreRecords[3]], { recoveryContexts: [contexts[3]],
    workOperations: ['work.list', 'work.submit', 'work.status', 'work.observe', 'work.history'] },
  [{ lastPage: { run_mode: family, ...fields } }]);
  const tab = page.locator('.runner-row').first(), nav = page.locator('.work-pages');
  await tab.locator('.nav-row').click();
  await expect.poll(() => calls(page)).toMatchObject([{ reference: issue }]);
  await expect.poll(async () => (await terminal(page)).full).toContain('issue-run second');
  await nav.getByText('2', { exact: true }).click();
  await expect(page.locator('.work-page-output')).toContainText('Previous instruction');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get('pty-1').control;
    c.observation.commands.find(command => command.text === '/resume').enabled = true;
    await f.publish('pty-1');
  });
  await tabAction(tab, 'resume');
  await expect(nav.locator('[aria-current]')).toHaveText('1');
  await expect(page.locator('.xterm-rows')).toContainText('issue-run second');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/resume' }]);
  await nav.getByText('2', { exact: true }).click();
  await expect(page.locator('.work-page-output')).toContainText('Previous instruction');
  await expect(page.locator('.work-page-output')).not.toContainText('issue-run second');
});

test('connected recovery leaves startup mode alone for retired work and mode-only records', async ({ page }) => {
  const closed = { ...contexts[1], disposition: 'discarded', ineligible: true };
  const finished = { ...contexts[2], disposition: 'completed', ineligible: true };
  await seed(page, [restoreRecords[1], restoreRecords[2], { runMode: 'pure-direct-run', state: 'eligible' }],
    { recoveryContexts: [closed, finished] });
  await expect.poll(async () => (await saved(page)).tabs.map(tab => tab.recovery)).toEqual(
    Array.from({ length: 3 }, () => ({ runMode: 'task-run', state: 'eligible' })));
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .slice(0, 3).map(session => session.feature.config.current.run_mode))).toEqual(['task-run', 'task-run', 'task-run']);
  expect((await calls(page)).map(call => call.reference)).toEqual([closed.reference, finished.reference]);
  for (const id of ['pty-1', 'pty-2']) expect(await operations(page, id)).toEqual(['recovery.recover', 'recovery.current']);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
    session.feature.config.requests.filter(request => /\.(plan|apply|select_provider)$/.test(request.operation))))).toEqual([]);
});

test('connected recovery leaves an unavailable installation and its exact reference in place', async ({ page }) => {
  await seed(page, [restoreRecords[0]], { recoveryContexts: contexts,
    failedLocations: { '/fixture/install': { code: 'missing-installation', detail: 'Fixture installation unavailable' } } });
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'missing-installation' })).toBeVisible();
  expect((await saved(page)).tabs[0]).toMatchObject({
    installationRoot: '/fixture/install', launchOnOpen: true, recovery: restoreRecords[0],
  });
  expect(await calls(page)).toEqual([]);
});

test('tray exit excludes idle history but preserves independent delivery and mixed group risks', async ({ page }) => {
  const historical = { ...restoreRecords[2], state: 'partial', code: 'RECOVERY_IN_USE' };
  const failed = { status: 'unverified', code: historical.code };
  await seed(page, [historical, historical, restoreRecords[3]], { tray: true, recoveryContexts: contexts,
    initialCurrent: { 'pty-1': failed, 'pty-2': failed } });
  await expect.poll(() => calls(page)).toHaveLength(1);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-2').control.results.push({ id: 950, command: '/run', state: 'outcome-unknown' });
    const issue = f.sessions.get('pty-3').control;
    issue.activity = 'mixed';
    issue.observation.issue_run_activity_groups = { active: 1, suspended: 1 };
    await f.publish('pty-2');
    await f.publish('pty-3');
    f.nativeEvent('hub-exit-requested');
  });
  const dialog = page.locator('#hub-exit-targets');
  await expect(dialog.locator('dt')).toHaveText(['Exact 2', 'Exact 3']);
  await expect(dialog.locator('dd')).toHaveText(['Work status unknown', 'Active or unresolved work']);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect((await saved(page)).tabs[0].recovery).toEqual(historical);
});

test('connected recovery keeps in-use work after an uncertain attempt until explicit removal', async ({ page }) => {
  const unresolved = { ...restoreRecords[2], state: 'partial', code: 'RECOVERY_IN_USE' };
  await seed(page, [unresolved], { tray: true, recoveryContexts: contexts, initialCurrent: {
    'pty-1': { status: 'unverified', code: 'RECOVERY_IN_USE' },
  } });
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('RECOVERY_IN_USE');
  await expect(page.locator('.runner-output-diagnostic')).not.toContainText('/recover');
  await expect(page.locator('.runner-row .status-dot.idle')).toBeVisible();
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  expect((await saved(page)).tabs[0].recovery).toEqual(unresolved);
  expect(await operations(page)).toEqual(['recovery.current']);
  await page.evaluate(() => window.__nativeFixture.nativeEvent('hub-exit-requested'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.tray.commands)).toEqual(['external_work_settle', 'destroy']);
  await expect(page.locator('#hub-exit-targets')).toHaveCount(0);
  expect((await saved(page)).tabs[0].recovery).toEqual(unresolved);
  expect(await operations(page)).toEqual(['recovery.current']);
  await page.reload();
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('RECOVERY_IN_USE');
  expect((await saved(page)).tabs[0].recovery).toEqual(unresolved);
  expect(await operations(page)).toEqual(['recovery.current']);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  await page.locator('.runner-row .nav-row').click({ button: 'middle' });
  await expect(page.locator('#tab-close-consequence')).toContainText('The current work state cannot be confirmed.', { timeout: 2500 });
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(0);
});

test('restored Subagent failure dismissal rolls back a failed save and retires the target on retry', async ({ page }) => {
  const historical = { ...restoreRecords[2], state: 'unverified', code: 'RECOVERY_DISCOVERY_INCOMPLETE' };
  await seed(page, [historical], { recoveryContexts: contexts,
    startupConfig: { 'pty-1': { current: { run_mode: 'subagent-run' } } } }, [{
    recoveryHint: { runMode: 'task-run', workflowKind: 'task-run',
      target: { binding_state: 'bound', owner: 'Project', project: 'fixture' } },
  }]);
  const row = page.locator('.runner-row .nav-row');
  await row.click();
  const notice = page.locator('.runner-output-diagnostic').filter({ hasText: historical.code });
  await notice.locator('.runner-status-toggle').click();
  await page.evaluate(key => {
    const setItem = Storage.prototype.setItem;
    window.restoreFixtureStorage = () => { Storage.prototype.setItem = setItem; };
    Storage.prototype.setItem = function (name, value) {
      if (name === key && !JSON.parse(value).tabs[0].recovery) throw new Error('Fixture storage failure');
      return setItem.call(this, name, value);
    };
  }, key);
  await notice.locator('.runner-status-dismiss').click();
  await expect(notice).toBeVisible();
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  expect((await saved(page)).tabs[0].recovery).toEqual(historical);
  await page.evaluate(() => window.restoreFixtureStorage());
  await notice.locator('.runner-status-dismiss').click();
  expect((await saved(page)).tabs[0]).not.toHaveProperty('recoveryHint');
  await page.reload();
  await row.click();
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  await expect(notice).toHaveCount(0);
  expect(await operations(page)).toEqual([]);
  await page.evaluate(async context => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    session.feature.config.current.run_mode = context.runMode;
    session.connectedRecovery = context;
    await fixture.publish('pty-1', true);
    fixture.notify('pty-1', 'recovery.changed', fixture.connectedRecovery(session));
  }, contexts[2]);
  await expect(page.locator('.runner-composer textarea')).toBeEnabled();
  expect((await saved(page)).tabs[0].recovery?.reference).toBeUndefined();
  expect(await calls(page)).toEqual([]);
});

test('failed recovery with verified idle work shows the settled tab-close consequence', async ({ page }, info) => {
  const record = restoreRecords[2];
  await seed(page, [record], { recoveryContexts: contexts, recoveryResults: { 'pty-1': 'blocked' } },
    [{ manualRecoveryRequired: true }]);
  const row = page.locator('.runner-row');
  await row.locator('.nav-row').click();
  const notice = page.locator('.runner-output-diagnostic').filter({ hasText: 'RECOVERY_IN_USE' });
  await notice.locator('.runner-status-toggle').click();
  await expect(notice.locator('.runner-status-detail')).toBeVisible();
  await expect(row.locator('.status-dot.idle')).toBeVisible();
  expect((await calls(page)).map(call => call.reference)).toEqual([record.reference]);
  const blocked = { ...record, state: 'blocked', code: 'RECOVERY_IN_USE' };
  expect((await saved(page)).tabs[0]).toMatchObject({ recovery: blocked, manualRecoveryRequired: true });
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await expect(notice.locator('.runner-status-detail')).toContainText('RECOVERY_IN_USE');
  await info.attach('terminal-header-ko', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: /^메시지 닫기/ }).click();
  await page.getByRole('navigation').locator('.nav-row').first().click();
  await row.locator('.nav-row').click();
  await page.evaluate(() => window.__nativeFixture.publish('pty-1', true));
  await chooseAppPreference(page, 'settings', 'language', 'en');
  await page.keyboard.press('Escape');
  await expect(page.locator('.runner-output-diagnostics')).toHaveCount(0);
  expect((await saved(page)).tabs[0].recovery?.reference).toBeUndefined();
  await tabAction(row, 'close');
  await expect(page.locator('#tab-close-consequence')).toHaveText('Closing this tab stops its Runner and discards any unsaved input.');
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
  await expect(row).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toContain('pty-1');
});

for (const action of ['exit', 'remove']) test(`idle restored Subagent Run permits ${action} after incomplete target discovery`, async ({ page }) => {
  await seed(page, [restoreRecords[2]], { tray: true, recoveryContexts: contexts,
    recoveryResults: { 'pty-1': 'unverified' } }, [{ name: '1' }]);
  const row = page.locator('.runner-row');
  await row.locator('.nav-row').click();
  await expect(row).toContainText('1');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('RECOVERY_DISCOVERY_INCOMPLETE');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').feature.config.current.run_mode = 'subagent-run';
    await fixture.publish('pty-1', true);
  });
  await expect(row.locator('.status-dot.idle')).toBeVisible();
  if (action === 'exit') {
    await page.evaluate(() => window.__nativeFixture.closeButton());
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.tray.commands.at(-1))).toBe('destroy');
    await expect(page.getByRole('dialog', { name: 'Exit Agent Runner Hub?' })).toHaveCount(0);
  } else {
    await tabAction(row, 'close');
    await expect(page.locator('#tab-close-consequence')).toHaveText('Closing this tab stops its Runner and discards any unsaved input.');
    await page.getByRole('dialog').locator('.tab-close-confirm').click();
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toContain('pty-1');
  }
  expect((await operations(page)).filter(operation => operation === 'recovery.recover')).toHaveLength(1);
});

async function publishReplacement(page, replacement, referenceField, connectedFirst, unresolved) {
  const notify = (status, id = 'fixture-work') => page.evaluate(({ replacement, status, referenceField, id }) => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    session.connectedRecovery = { ...replacement, reference: { ...replacement.reference, [referenceField]: id } };
    session.currentStatus = status;
    fixture.notify('pty-1', 'recovery.changed', fixture.connectedRecovery(session));
  }, { replacement, status, referenceField, id });
  await notify('present');
  await notify('identity_conflict');
  if (connectedFirst) await notify('present');
  expect((await saved(page)).tabs[0].recovery).toEqual(unresolved);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.mode = 'started'; });
  if (!connectedFirst) {
    await expect(page.locator('.runner-output-diagnostic')).toContainText(unresolved.code);
    expect((await saved(page)).tabs[0].recovery).toEqual(unresolved);
    await notify('present', 'unrelated-work');
    expect((await saved(page)).tabs[0].recovery).toEqual(unresolved);
    await notify('present');
  }
  const record = { runMode: replacement.runMode, reference: replacement.reference, state: 'eligible' };
  await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(record);
  await expect.poll(async () => (await saved(page)).tabs[0].manualRecoveryRequired).toBeUndefined();
  const olderNotice = page.locator('.runner-output-diagnostic').filter({ hasText: unresolved.code });
  await olderNotice.locator('.runner-status-toggle').click();
  await olderNotice.locator('.runner-status-dismiss').click();
  expect((await saved(page)).tabs[0].recovery).toEqual(record);
  await page.reload();
  await expect.poll(async () => (await calls(page)).map(call => call.reference)).toEqual([record.reference]);
  await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(record);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
}

for (const [index, referenceField, connectedFirst] of [
  [0, 'source_exec_run_id', false], [2, 'task_workload_id', true], [3, 'issue_run_id', false],
]) {
  const historical = contexts[index];
  test(`connected recovery persists subsequent ${historical.runMode} work after an uncertain attempt`, async ({ page }) => {
    const replacement = { ...historical, reference: { ...historical.reference, [referenceField]: 'fixture-work' } };
    const unresolved = { ...restoreRecords[index], state: 'partial', code: 'RECOVERY_IN_USE' };
    await seed(page, [unresolved], { recoveryContexts: [historical, replacement], initialCurrent: {
      'pty-1': { status: 'unverified', code: 'RECOVERY_IN_USE' },
    } }, [{ manualRecoveryRequired: true }]);
    await page.locator('.runner-row .nav-row').click();
    await expect(page.locator('.runner-output-diagnostic')).toContainText('RECOVERY_IN_USE');
    await page.evaluate(async runMode => {
      const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
      session.feature.config.current.run_mode = runMode;
      session.feature.mode = 'dispatch';
      await fixture.publish('pty-1', true);
    }, historical.runMode);
    expect((await saved(page)).tabs[0].recovery).toEqual(unresolved);
    // Subsequent work and connected evidence are delivered independently.
    const composer = page.locator('.runner-composer textarea');
    await composer.fill('Start subsequent work');
    await composer.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
    await publishReplacement(page, replacement, referenceField, connectedFirst, unresolved);
  });
}

for (const eligibility of ['eligible', 'ineligible']) test(
  `connected recovery reconciles an exact ${eligibility} binding without repeating adoption`, async ({ page }) => {
  const exact = contexts[2], code = 'RECOVERY_RECEIPT_UNVERIFIED';
  const unresolved = { ...restoreRecords[2], state: eligibility === 'eligible' ? 'partial' : 'attempting', code };
  await seed(page, [unresolved], { recoveryContexts: [exact], pendingStartups: ['pty-1'] });
  await page.evaluate(async ({ exact, eligibility }) => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    session.connectedRecovery = exact;
    session.feature.config.current.run_mode = exact.runMode;
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === 'runner_feature' && args.id === 'pty-1' && args.request.request.operation === 'recovery.current') {
        const current = session.feature.features.results.find(receipt => receipt.id === result.id && receipt.operation === 'recovery.current');
        Object.assign(current.reply.lifecycle, { terminal: false, eligibility });
        await fixture.publish('pty-1');
      }
      return result;
    };
    session.control.state = 'ready';
    await fixture.publish('pty-1', true);
  }, { exact, eligibility });
  if (eligibility === 'ineligible') {
    const retained = { ...unresolved, state: 'partial' };
    await page.locator('.runner-row .nav-row').click();
    await expect(page.locator('.runner-output-diagnostic')).toContainText(code);
    expect((await saved(page)).tabs[0].recovery).toEqual(retained);
    const records = await page.evaluate(key => {
      const fixture = window.__nativeFixture;
      const current = fixture.connectedRecovery(fixture.sessions.get('pty-1'));
      const lifecycle = { ...current.lifecycle, terminal: false };
      const events = [{ ...lifecycle, eligibility: 'ineligible' },
        { ...lifecycle, disposition: 'in_use', ownership: 'in_use' },
        { ...lifecycle, ownership: 'in_use' }, { ...lifecycle, terminal: true },
        { ...lifecycle, authoritative: false }, null, lifecycle];
      return events.map(evidence => {
        fixture.notify('pty-1', 'recovery.changed', { ...current, lifecycle: evidence });
        return JSON.parse(localStorage.getItem(key)).tabs[0].recovery;
      });
    }, key);
    expect(records).toEqual([...Array(6).fill(retained), restoreRecords[2]]);
    await expect(page.locator('.runner-output-diagnostic').filter({ hasText: code })).toHaveCount(0);
  }
  await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(restoreRecords[2]);
  expect(await operations(page)).toEqual(['recovery.current']);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

{
  test('connected recovery ignores a later unverified lifecycle observation after success', async ({ page }) => {
    const verified = contexts[2];
    const restored = { reference: verified.reference, runMode: verified.runMode, state: 'eligible' };
    await seed(page, [{ reference: verified.reference, state: 'eligible' }], { recoveryContexts: [verified] },
      [{ lastVerified: { runMode: 'direct-run', workflowKind: '',
        target: { binding_state: 'bound', owner: 'Project', project: 'Retained' } } }]);
    const currentRequests = () => page.evaluate(() =>
      window.__nativeFixture.sessions.get('pty-1')?.recoveries?.filter(r => r.operation === 'recovery.current').length ?? 0);
    await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(restored);
    const initial = await currentRequests();
    for (const status of ['unverified', 'identity_conflict']) {
      await page.evaluate(status => {
        const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
        session.currentStatus = status;
        fixture.notify('pty-1', 'recovery.changed', fixture.connectedRecovery(session));
      }, status);
      expect((await saved(page)).tabs[0].recovery).toEqual(restored);
      expect(await currentRequests()).toBe(initial);
    }
    expect((await calls(page)).map(call => call.reference)).toEqual([verified.reference]);
    await page.evaluate(verified => {
      const session = window.__nativeFixture.sessions.get('pty-1');
      session.currentStatus = undefined;
      session.connectedRecovery = verified;
      const fixture = window.__nativeFixture;
      fixture.notify('pty-1', 'recovery.changed', fixture.connectedRecovery(session));
    }, verified);
    await expect.poll(async () => (await saved(page)).tabs[0].recovery, { timeout: 8_000 }).toEqual(restored);
    expect(await currentRequests()).toBe(initial);
    await page.reload();
    await expect.poll(async () => (await calls(page)).map(call => call.reference)).toEqual([verified.reference]);
    await expect.poll(async () => (await saved(page)).tabs[0].recovery).toEqual(restored);
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  });
}

for (const theme of ['light', 'black']) for (const height of [650, 900]) {
  test('automatic recovery releases terminal height ' + theme + '/' + height, async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height });
    await seed(page, [{ reference: reference(1), state: 'eligible' }]);
    await page.locator('.runner-row .nav-row').click();
    if (theme === 'black') {
      await chooseAppPreference(page, 'view', 'theme', 'black');
      await page.keyboard.press('Escape');
    }
    await expect(page.locator('.runner-recovery')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Recover earlier work', exact: true })).toHaveCount(0);
    await expect(page.locator('.xterm-screen')).toBeVisible();
    const boxes = await page.locator('.workspace, .output').evaluateAll(els => els.map(e => e.getBoundingClientRect().top));
    expect(boxes[1] - boxes[0]).toBeLessThan(3);
    await info.attach('automatic-recovery-viewport', { body: await page.screenshot(), contentType: 'image/png' });
  });
}
