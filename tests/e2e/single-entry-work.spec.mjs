import { chooseAppPreference } from './application-menu.mjs';
import { drop } from './composer-drop.mjs';
import { display } from './runner-navigation-fixture.mjs';
import { chooseQuick, quickField, setQuickRoot, quickMenu } from './quick-settings-actions.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { foreground, records } from './runner-terminal-fixture.mjs';
import { assignedEntry, entry } from './single-entry-fixture.mjs';

useRunnerTestSettings();

for (const persistent of [false, true]) test('Fresh Pure Direct continuation ' +
  (persistent ? 'remains uncertain' : 'becomes available'), async ({ page }) => {
  await ready(page, { quick: true, recoveryContexts: [] });
  await chooseQuick(page, 'Run Mode', 'Pure Direct Run');
  await page.locator('textarea[data-instruction]').fill('Check the new conversation');
  await assign(page);
  await expect(page.getByRole('main', { name: 'Runner workspace', exact: true })).toBeVisible();
  const id = await page.evaluate(() => [...window.__nativeFixture.sessions]
    .find(([, s]) => s.feature.work?.state === 'active' && s.feature.work.run_mode === 'pure-direct-run')?.[0]);
  expect(id).toBeTruthy();
  const code = 'DIRECT_CONTINUATION_UNVERIFIED';
  const notices = page.locator('.runner-status-incident').filter({ hasText: code });
  await page.evaluate(({ id, code }) => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    s.currentStatus = 'unverified';
    s.currentCode = code;
    f.notify(id, 'recovery.changed', f.connectedRecovery(s));
    return f.publish(id);
  }, { id, code });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(notices).toHaveCount(0);
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).recoveries
    .some(request => request.operation === 'recovery.recover'), id)).toBe(false);
  const reference = { version: 1, family: 'direct-run', session_id: 'session', generation_id: 'generation',
    thread_id: 'thread', resume_id: 'thread', source_exec_run_id: 'fixture-work' };
  await page.evaluate(({ id, reference, persistent }) => {
    const f = window.__nativeFixture, s = f.sessions.get(id), feature = s.feature;
    if (!persistent) {
      s.currentStatus = 'present';
      s.connectedRecovery = { reference, runMode: 'pure-direct-run', disposition: 'in_use' };
      const reply = f.connectedRecovery(s);
      f.notify(id, 'recovery.changed', { ...reply, lifecycle: { ...reply.lifecycle, terminal: false, ownership: 'in_use' } });
    }
    Object.assign(feature.work, { state: 'succeeded', outcome: 'succeeded', terminal: true, event_id: feature.work.event_id + 1 });
    feature.observations.set(feature.work.observation_id, feature.work);
    f.notify(id, 'work.changed', { change: 'updated', work: feature.work });
    return f.publish(id);
  }, { id, reference, persistent });
  if (persistent) {
    await expect(notices.locator('.runner-status-title')).toHaveText('Conversation continuation unverified');
    await expect(notices).toHaveAttribute('data-tone', 'warning');
    await notices.locator('.runner-status-toggle').click();
    await expect(notices.locator('.runner-status-detail')).toContainText(code);
    await page.evaluate(({ id, reference }) => {
      const f = window.__nativeFixture, session = f.sessions.get(id);
      session.currentStatus = 'present';
      session.connectedRecovery = { reference, runMode: 'pure-direct-run', disposition: 'in_use' };
      const reply = f.connectedRecovery(session);
      f.notify(id, 'recovery.changed', { ...reply, lifecycle: { ...reply.lifecycle, terminal: false, ownership: 'in_use' } });
    }, { id, reference });
    await expect(notices).toHaveCount(0);
  } else {
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))
      .tabs[0].recovery)).toEqual({ state: 'eligible', runMode: 'pure-direct-run', reference });
    await expect(notices).toHaveCount(0);
  }
});

test('A reference-free unknown assignment holds settings through idle until the exact failed start', async ({ page }) => {
  await ready(page, { quick: true, workMode: 'dispatch' });
  await page.locator('textarea[data-instruction]').fill('Await original admission');
  await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.work?.state))
    .toBe('dispatching');
  const publish = changes => page.evaluate(changes => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), feature = s.feature;
    const work = { ...feature.work, ...changes, event_id: feature.work.event_id + 1 };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify('pty-1', 'work.changed', { change: 'updated', work });
    return f.publish('pty-1');
  }, changes);
  await quickField(page, 'Fast Mode').click();
  const fast = quickMenu(page).locator('button.quick-option').filter({ hasText: 'Fast on' });
  await expect(fast).toHaveAttribute('aria-disabled', 'true');
  await publish({ admission: 'admitted', state: 'unknown', outcome: 'unknown' });
  await expect(fast).toHaveAttribute('aria-disabled', 'true');
  await publish({ terminal: true, state: 'failed', outcome: 'failed', result: { execution_outcome: 'not_started' } });
  await expect(fast).toHaveAttribute('aria-disabled', 'false');
  await fast.click();
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('textarea[data-instruction]').fill('New instruction');
  await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(2);
});

test('assigned Issue Run forwards an unbound instruction for Runner Target guidance', async ({ page }) => {
  await ready(page, { workMode: 'rejected-before-work', unboundIssue: true });
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  const text = 'Discuss this exact image';
  await drop(page, ['/fixture/discussion.png']);
  await page.locator('textarea[data-instruction]').fill(text);
  await assign(page);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('FIXTURE_TARGET_REQUIRED');
  const deliveries = await page.evaluate(() => window.__nativeFixture.deliveredSets);
  expect(deliveries).toEqual([{ id: expect.any(String), instruction: text, ids: [expect.any(String)] }]);
  const observation = await page.evaluate(id => window.__nativeFixture.sessions.get(id).control.observation, deliveries[0].id);
  expect(observation).toMatchObject({ run_mode: 'issue-run', target: { binding_state: 'unset' },
    execution: { fresh_work_eligible: false, work_blocker: 'target' } });
  await home(page);
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
});

test('Rejected admission failure releases the exact Single Entry reservation for Quick Settings', async ({ page }) => {
  await ready(page, { quick: true, workMode: 'invalid-work-request' });
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.request.request.operation === 'work.submit') {
        const fixture = window.__nativeFixture.sessions.get(args.id).feature;
        const finish = fixture.finish.bind(fixture);
        fixture.finish = (request, result, id) => finish(request, Object.assign(result, { state: 'failure' }), id);
      }
      return invoke(command, args);
    };
  });
  await page.locator('textarea[data-instruction]').fill('Cannot start');
  await drop(page, ['/fixture/selected.png']);
  await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-pressed', 'true');
});

test('work Single Entry stale cleanup cannot release a newer reservation', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { SingleEntry } = await import('/src/hub/singleEntry.ts');
    const { RunnerReferenceSelection } = await import('/src/hub/referenceSelection.ts');
    let finish, successor, releases = 0, creates = 0;
    const pending = new Promise(resolve => { finish = resolve; });
    let entry;
    const session = index => ({ view: { id: `owned-${index}`, name: 'Owned', status: 'failed' },
      references: new RunnerReferenceSelection(undefined, () => {}),
      control: { assignmentLocked: true }, showDiagnostic() {}, release() {
        releases++;
        this.control.assignmentLocked = false;
        if (index === 1) { entry.setDraft('new draft'); successor = entry.submit('/owned'); }
      } });
    const sessions = [];
    entry = new SingleEntry(() => [], () => {
      const owned = session(++creates); sessions.push(owned);
      return { session: owned, launched: creates === 1 ? Promise.resolve() : pending };
    }, () => entry.observe());
    entry.setDraft('original');
    entry.attachments.candidates.push({ key: 1, path: '/owned/file', phase: 'staged' });
    await entry.submit('/owned');
    const evidence = { creates, releases, draft: entry.draft, locked: entry.attachments.locked,
      paths: entry.attachments.candidates.map(item => item.path), reserved: sessions[1].control.assignmentLocked };
    finish(); await successor;
    return evidence;
  });
  expect(result).toEqual({ creates: 2, releases: 1, draft: '', locked: false,
    paths: [], reserved: true });
});

const home = page => page.getByRole('button', { name: 'Single Entry', exact: true }).click();

const assign = page => page.locator('textarea[data-instruction]').press('Enter');

test('Single Entry reopens qualified Latest and verifies intent before standby delivery', async ({ page }) => {
  await ready(page, { quick: true, latest: true, destinationCatalogs: ['accounts', 'models'] });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature.config.requests
    .some(r => r.operation === 'session_config.catalog' && r.account?.agent_id === 'claude' && r.offset === 4))).toBe(true);
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
  await chooseQuick(page, 'Model', 'Latest Codex');
  await chooseQuick(page, 'Reasoning effort', 'max');
  await page.evaluate(() => sessionStorage.setItem('replacementCatalog', 'yes'));
  await page.reload();
  await expect(quickField(page, 'Model')).toHaveText('Latest');
  await expect(quickField(page, 'Reasoning effort')).toHaveText('max');
  await page.locator('textarea[data-instruction]').fill('Latest standby');
  await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature.work?.started_event_id))
    .toBeGreaterThan(0);
  const assigned = await page.evaluate(() => {
    const session = window.__nativeFixture.sessions.get('pty-1');
    return { desired: session.feature.config.requests.find(r => r.operation === 'session_config.apply')?.desired,
      selection: window.__nativeFixture.deliveredSets[0].selection };
  });
  const model = { agent_id: 'codex', id: 'Latest', reasoning_effort: 'max' };
  expect(assigned).toMatchObject({ desired: { model: { ...model, restore: true } }, selection: {
    model_selection: model, model: 'fixture-replacement', reasoning_effort: 'low' } });
});

async function ready(page, options = {}) {
  await transport(page, undefined, { auto: true, work: true, ...options });
  await configure(page);
  await expect(page.locator('.spare-status')).toHaveCount(0);
}

for (const supported of [true, false]) test('Single Entry stops after Latest ' + (supported ? 'failure' : 'capability absence'),
  async ({ page }) => {
    await ready(page, { quick: true, latest: true, latestRestore: supported,
      startupConfig: { 'pty-1': { fault: 'latest-unavailable' } } });
    await chooseQuick(page, 'Model', 'Latest Codex');
    await chooseQuick(page, 'Reasoning effort', 'max');
    await page.locator('textarea[data-instruction]').fill('Keep this draft');
    await assign(page);
    await expect(page.locator('.runner-output-diagnostic')).toContainText(supported
      ? 'Check the destination Account' : 'cannot restore saved Latest');
    const state = await page.evaluate(() => {
      const { feature } = window.__nativeFixture.sessions.get('pty-1');
      return { sent: feature.requests.some(r => r.operation === 'work.submit'),
        writes: feature.config.requests.filter(r => r.desired).map(r => r.operation),
        saved: JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).singleEntry.execution };
    });
    expect(state).toMatchObject({ sent: false, writes: supported ? ['session_config.plan'] : [],
      saved: { modelProvider: 'codex', model: 'Latest', reasoning: 'max' } });
    expect(state.saved).not.toHaveProperty('restore');
  });

for (const matched of [true, false]) test('Single Entry without restore capability handles ' +
  (matched ? 'matching Latest intent' : 'an incomplete Latest choice'), async ({ page }) => {
  const current = { model: { id: 'Latest', reasoning_effort: 'max' } };
  await ready(page, { quick: true, latest: true, latestRestore: false,
    startupConfig: matched ? { 'pty-1': { current } } : {} });
  await chooseQuick(page, 'Model', 'Latest Codex');
  if (matched) await chooseQuick(page, 'Reasoning effort', 'max');
  await page.locator('textarea[data-instruction]').fill('Deliver without replay');
  await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  const requests = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .flatMap(r => r.desired?.model ? [r.desired.model] : []));
  expect(requests).toEqual(matched ? [] : Array(2).fill({ id: 'Latest', agent_id: 'codex' }));
});

test('Single Entry withholds work if Latest was replaced by its concrete pair', async ({ page }) => {
  await ready(page, { quick: true, latest: true });
  await chooseQuick(page, 'Model', 'Latest Codex');
  await chooseQuick(page, 'Reasoning effort', 'max');
  await page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get('pty-1').feature.config;
    const changed = config.changed;
    config.changed = () => {
      if (config.current.model.id === 'Latest') config.current.model = config.executionModel;
      changed();
    };
  });
  await page.locator('textarea[data-instruction]').fill('Do not send after intent mismatch');
  await assign(page);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Instruction not sent');
  const result = await page.evaluate(() => {
    const session = window.__nativeFixture.sessions.get('pty-1');
    return { intent: session.control.observation.selection.model_selection,
      submitted: session.feature.requests.some(r => r.operation === 'work.submit') };
  });
  expect(result).toMatchObject({ intent: { id: 'fixture-concrete', reasoning_effort: 'max' }, submitted: false });
});

test('Single Entry keeps a fresh instruction unsent after a Provider consent requirement', async ({ page }) => {
  const rejected = { providerRejection: 'CONFIG_CONFIRMATION_REQUIRED' };
  await ready(page, { quick: true, startupConfig: { 'pty-1': rejected, 'pty-2': rejected } });
  await chooseQuick(page, 'Provider', 'Claude');
  const editor = page.locator('textarea[data-instruction]');
  await editor.fill('Leave this instruction unsent');
  await assign(page);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Open /provider in Runner');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('CONFIG_CONFIRMATION_REQUIRED');
  await home(page);
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(editor).toHaveValue('');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('Leave this instruction unsent');
  await expect(page.locator('.runner-quick-settings + .composer-area')).toBeVisible();
  await editor.press('Control+y');
  await expect(editor).toHaveValue('');
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session => [
    ...session.feature.config.requests.filter(r => /\.apply$/.test(r.operation)),
    ...session.feature.requests.filter(r => r.operation === 'work.submit'),
  ]))).toEqual([]);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
    session.feature.config.requests.filter(r => r.operation === 'session_config.select_provider'))))
    .toEqual([{ operation: 'session_config.select_provider', api_version: 1, expected_agent_id: 'codex', agent_id: 'claude' }]);
});

test('Single Entry selects qualified options out of order and applies them before work', async ({ page }) => {
  await ready(page, { quick: true, destinationCatalogs: ['accounts', 'models'] });
  const grid = page.locator('.quick-grid');
  const dialog = page.locator('.quick-popover');
  const fast = grid.getByRole('button', { name: 'Fast Mode' });
  expect(await grid.locator('button').evaluateAll(buttons => buttons.map(button => button.name || button.className)))
    .toEqual(['provider', 'account', 'model', 'reasoning', 'fast', 'mode', 'location']);
  const openMenus = async () => {
    for (const trigger of await grid.locator('button').all()) {
      await expect(trigger).toBeEnabled();
      await trigger.click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
    }
  };
  await openMenus();
  await chooseQuick(page, 'Reasoning effort', 'high');
  await expect(quickField(page, 'Provider')).toHaveText('Provider · —');
  await expect(quickField(page, 'Account')).toHaveText('Account · —');
  await expect(quickField(page, 'Model')).toHaveText('Model · —');
  await expect(quickField(page, 'Reasoning effort')).toBeFocused();
  await chooseQuick(page, 'Model', 'm4 Claude');
  await fast.click();
  await dialog.getByRole('button', { name: 'Fast on', exact: true }).click();
  await expect(fast).toBeFocused();
  await chooseQuick(page, 'Account', 'first Claude');
  await chooseQuick(page, 'Model', '—');
  await expect(quickField(page, 'Reasoning effort')).toHaveText('high');
  await expect(fast).toHaveAttribute('title', 'Fast on');
  await chooseQuick(page, 'Model', 'm4');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await expect(quickField(page, 'Provider')).toHaveText('Provider · —');
  await expect(quickField(page, 'Run Mode')).toHaveText('Run Mode · —');
  const reads = () => page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
    session.feature.config.requests.filter(r => r.operation === 'session_config.catalog')));
  const prepared = await reads();
  expect(prepared.filter(r => (r.agent_id ?? r.account.agent_id) === 'claude')
    .map(r => [r.account?.profile_name, r.offset, !!r.options_revision]))
    .toEqual([[undefined, 0, false], ['first', 0, false], ['first', 2, true], ['first', 4, true]]);
  await fast.click();
  await page.keyboard.press('Escape');
  expect(await reads()).toEqual(prepared);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
    session.feature.config.requests.filter(r => /\.(select_provider|plan|apply)$/.test(r.operation))))).toEqual([]);
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
  await openMenus();
  await quickField(page, 'Model').click();
  await expect(dialog.getByRole('button', { name: 'm4', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await reads()).toEqual(prepared);
  await page.setViewportSize({ width: 520, height: 750 });
  await expect(grid).toHaveCSS('min-width', '460px');
  await page.reload();
  await home(page);
  await expect(quickField(page, 'Account')).toHaveText('first');
  await expect(quickField(page, 'Model')).toHaveText('m4');
  await expect(quickField(page, 'Reasoning effort')).toHaveText('high');
  await expect(fast).toHaveAttribute('title', 'Fast on');
  const instruction = 'Target\nOwner: Project\nProject: Exact\n\nGoal\nPreserve this text.';
  await page.locator('textarea[data-instruction]').fill(instruction);
  await assign(page);
  await expect.poll(() => page.evaluate(text => [...window.__nativeFixture.sessions.values()]
    .filter(s => s.feature.requests.some(r => r.operation === 'work.submit' && r.instruction === text))
    .map(s => ({ settings: s.feature.config.current,
      operations: s.feature.config.requests.filter(r => /\.(select_provider|plan|apply)$/.test(r.operation)).map(r => r.operation) })), instruction))
    .toEqual([{ settings: { target: 'project:Exact', account: { agent_id: 'claude', profile_name: 'first' },
      model: { id: 'm4', reasoning_effort: 'high' }, service_tier: 'fast', run_mode: 'task-run', root: '' },
      operations: ['session_config.select_provider', 'session_config.plan', 'session_config.apply'] }]);
  await home(page);
  await openMenus();
});

test('Single Entry keeps the captured Target while editing during assignment and delivers Runner mismatch', async ({ page }) => {
  await ready(page, { quick: true, workMode: 'target-mismatch' });
  await chooseQuick(page, 'Project / Target', 'Exact');
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.config.holdOperation = 'session_config.plan'; });
  const instruction = 'Target\nOwner: Workspace\nProject: agent-workspace\n\nGoal\nKeep the original text.';
  await page.locator('textarea[data-instruction]').fill(instruction);
  await assign(page);
  const assignedRequests = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests);
  await expect.poll(async () => (await assignedRequests()).some(r => r.operation === 'session_config.plan')).toBe(true);
  await home(page);
  for (const trigger of await page.locator('.quick-grid button').all()) {
    await expect(trigger).toBeEnabled();
    await trigger.click();
    await expect(page.locator('.quick-popover')).toBeVisible();
    await page.keyboard.press('Escape');
  }
  await chooseQuick(page, 'Project / Target', 'workspace');
  await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.complete());
  await page.locator('.runner-row .nav-row').first().click();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('TARGET_BINDING_MISMATCH');
  await home(page);
  expect((await assignedRequests()).filter(r => r.operation === 'session_config.apply').map(r => r.desired))
    .toEqual([{ target: 'project:Exact' }]);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit').map(r => r.instruction))).toEqual([instruction]);
  await expect(quickField(page, 'Project / Target')).toHaveText('workspace');
});

test('Single Entry configures the promoted standby and leaves its replacement untouched', async ({ page }) => {
  await ready(page, { quick: true, destinationCatalogs: ['models'] });
  await chooseQuick(page, 'Reasoning effort', 'high');
  await chooseQuick(page, 'Provider', 'Codex');
  await expect(quickField(page, 'Reasoning effort')).toHaveText('high');
  await chooseQuick(page, 'Account', 'second');
  await expect(quickField(page, 'Model')).toHaveText('Model · —');
  await expect(quickField(page, 'Reasoning effort')).toBeEnabled();
  await chooseQuick(page, 'Model', 's2');
  await page.locator('textarea[data-instruction]').fill('Configure the promoted standby');
  await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature.work?.started_event_id))
    .toBeGreaterThan(0);
  const settings = await page.evaluate(() => [...window.__nativeFixture.sessions].map(([id, session]) =>
    [id, session.feature.config.current.account.profile_name, session.feature.config.current.model,
      session.feature.config.requests.filter(r => r.operation === 'session_config.apply').map(r => r.desired)]));
  expect(settings).toEqual([
    ['pty-1', 'second', { id: 's2', reasoning_effort: 'high' },
      [{ account: { agent_id: 'codex', profile_name: 'second' }, model: { id: 's2', reasoning_effort: 'high' } }]],
    ['pty-2', 'first', { id: 'm0', reasoning_effort: 'medium' }, []],
  ]);
});

for (const field of ['Account', 'Fast Mode', 'Reasoning effort']) test(`Single Entry applies ${field} as the only explicit choice`, async ({ page }) => {
  await ready(page, { quick: true, startupConfig: { 'pty-1': { extraAccount: 'another' } } });
  const accountOnly = field === 'Account';
  if (accountOnly) await chooseQuick(page, field, 'another Codex');
  else await chooseQuick(page, field, field === 'Fast Mode' ? 'Fast on' : 'high');
  await expect(quickField(page, 'Provider')).toHaveText('Provider · —');
  await expect(quickField(page, 'Model')).toHaveText('Model · —');
  const text = 'Apply the independent ' + field + ' selection';
  await page.locator('textarea[data-instruction]').fill(text);
  await assign(page);
  const assigned = () => page.evaluate(() => {
    const { feature } = window.__nativeFixture.sessions.get('pty-1');
    return { work: feature.requests.find(request => request.operation === 'work.submit')?.instruction,
      applied: feature.config.requests.find(request => request.operation === 'session_config.apply')?.desired };
  });
  await expect.poll(assigned).toEqual({ work: text, applied: accountOnly
    ? { account: { agent_id: 'codex', profile_name: 'another' } }
    : field === 'Fast Mode' ? { service_tier: 'fast' } : { model: { reasoning_effort: 'high' } } });
});

test('Single Entry leaves the editor clear after partial configuration without registering references', async ({ page }) => {
  const partial = { applyOutcome: 'partial' };
  await ready(page, { quick: true, startupConfig: { 'pty-1': partial, 'pty-2': partial } });
  await page.evaluate(() => {
    const fixture = window.__nativeFixture;
    for (const [id, session] of fixture.sessions) {
      const config = session.feature.config;
      const changed = config.changed;
      config.changed = () => {
        const result = config.features.results.findLast(r => r.operation === 'session_config.apply' && r.phase === 'completed');
        const step = result?.reply?.results.find(r => r.outcome === 'failed');
        if (step && !step.presentation_disposition) {
          step.presentation_disposition = 'runner_published';
          step.code = 'FIXTURE_SETTING_FAILED';
          fixture.emit(id, 'FIXTURE_SETTING_FAILED\r\n');
        }
        changed();
      };
    }
  });
  await page.getByRole('button', { name: 'Fast Mode' }).click();
  await page.getByRole('dialog', { name: 'Fast Mode' })
    .getByRole('button', { name: 'Fast on', exact: true }).click();
  await chooseQuick(page, 'Reasoning effort', 'high');
  await drop(page, ['/fixture/not-admitted.png']);
  await page.locator('textarea[data-instruction]').fill('Unsent after a partial apply');
  await assign(page);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Some settings committed');
  await expect(page.locator('.xterm-rows')).toContainText('FIXTURE_SETTING_FAILED');
  await expect(page.locator('.runner-output-diagnostic')).not.toContainText('FIXTURE_SETTING_FAILED');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Instruction not sent');
  await expect(page.locator('.hub-activity')).toBeEmpty();
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests
    .filter(({ request }) => request.operation === 'references.register'))).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
    session.feature.requests.filter(r => r.operation === 'work.submit')))).toEqual([]);
  await home(page);
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
  await page.locator('textarea[data-instruction]').press('Control+z');
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('Unsent after a partial apply');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await drop(page, ['/fixture/not-admitted.png']);
  await expect(page.getByRole('button', { name: 'Open attachment not-admitted.png' })).toBeVisible();
});

for (const mode of ['design-run', 'art-run']) test('Single Entry transfers an unbound ' + mode + ' draft', async ({ page }) => {
  await ready(page, { quick: true, startupConfig: { 'pty-1': { current: { run_mode: mode } } } });
  const editor = page.locator('textarea[data-instruction]');
  const text = '  scope\nreview once  ';
  await editor.fill(text);
  await drop(page, ['/fixture/scope.txt']);
  await editor.press('Enter');
  await expect(page.locator('.runner-row.active')).toHaveCount(1);
  await expect(editor).toHaveValue(text);
  await expect(page.locator('.attachment-chip')).toContainText('scope.txt');
  await home(page);
  await expect(editor).toHaveValue('');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests
    .filter(r => r.request.operation === 'references.register'))).toEqual([]);
});

test('Single Entry projects only destination settings without selecting a default mode', async ({ page }) => {
  await page.goto('/');
  const selections = await page.evaluate(async () => {
    const { entrySettings } = await import('/src/hub/runnerConfigDefaults.ts');
    const execution = Object.freeze({ target: 'workspace', root: '/fixture/root' });
    const project = (mode, picks = execution) => {
      const { execution: checked, desired } = entrySettings({ execution: picks }, false, mode);
      return [desired, checked];
    };
    return {
      task: project('task-run'), issue: project('issue-run'), direct: project('direct-run'),
      pure: project('pure-direct-run'), design: project('design-run'), art: project('art-run'),
      subagent: project('subagent-run'), unbound: project('subagent-run', { ...execution, target: null }),
      cleared: project('task-run', { ...execution, target: null }), omitted: project('direct-run', {}),
      brief: entrySettings({ runMode: 'direct-run', execution }, true, 'direct-run').desired,
    };
  });
  const target = { target: 'workspace' }, root = { root: '/fixture/root' }, both = { ...target, ...root };
  expect(selections).toEqual({
    task: [target, target], issue: [target, target], direct: [root, root], pure: [root, root],
    design: [both, both], art: [target, target], subagent: [target, target], unbound: [{}, { target: null }],
    cleared: [{}, {}], omitted: [{}, {}], brief: { run_mode: 'issue-run', ...target },
  });
});

for (const initial of ['task-run', 'issue-run']) test('Single Entry assigns Issue Run from ' + initial, async ({ page }) => {
  const startup = { current: { run_mode: initial }, fault: 'invalid-root' };
  await ready(page, { quick: true, startupConfig: { 'pty-1': startup, 'pty-2': startup } });
  await display(page, 'custom');
  await chooseQuick(page, 'Project / Target', 'Direct / Pure Direct Root');
  await setQuickRoot(page, 'D:/inaccessible');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await drop(page, ['/fixture/issue.png']);
  const instruction = 'Review this issue attachment';
  await page.locator('textarea[data-instruction]').fill(instruction);
  await assign(page);
  await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Runner 1');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .flatMap(s => s.feature.config.requests.filter(r => r.operation === 'session_config.plan').map(r => r.desired))))
    .toEqual([initial === 'issue-run' ? { target: 'project:Exact' } : { run_mode: 'issue-run', target: 'project:Exact' }]);
  await expect(quickField(page, 'Run Mode')).toHaveText('Issue Run');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  const evidence = await page.evaluate(() => {
    const { sessions, deliveredSets } = window.__nativeFixture;
    const { feature, items } = sessions.get(deliveredSets[0].id);
    return { deliveries: deliveredSets, ids: items.map(item => item.reference_id), mode: feature.work?.run_mode,
      submissions: feature.requests.filter(r => r.operation === 'work.submit').map(r => r.instruction),
      applied: feature.config.requests.filter(r => r.operation === 'session_config.apply').map(r => r.desired) };
  });
  expect(evidence.mode).toBe('issue-run');
  expect(evidence.applied).toEqual([initial === 'issue-run'
    ? { target: 'project:Exact' } : { run_mode: 'issue-run', target: 'project:Exact' }]);
  expect(evidence.ids).toHaveLength(1);
  expect(evidence.deliveries).toEqual([{ id: 'pty-1', instruction, ids: evidence.ids }]);
  expect(evidence.submissions).toEqual([instruction]);
});

test('Single Entry restores both preferences and uses only Root on a Direct destination', async ({ page }) => {
  await ready(page, { quick: true, startupConfig: { 'pty-1': { current: { run_mode: 'pure-direct-run' } } } });
  await chooseQuick(page, 'Project / Target', 'Direct / Pure Direct Root');
  await setQuickRoot(page, '/fixture/folder');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await page.reload();
  await home(page);
  await expect(quickField(page, 'Project / Target')).toHaveText('Exact');
  await page.locator('textarea[data-instruction]').fill('Keep the assigned mode');
  await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  const result = await page.evaluate(() => {
    const f = window.__nativeFixture, { config, work } = f.sessions.get(f.deliveredSets[0].id).feature;
    return { mode: work.run_mode, target: config.current.target,
      requests: config.requests.filter(r => /\.(plan|apply)$/.test(r.operation)).map(r => r.desired) };
  });
  expect(result).toEqual({ mode: 'pure-direct-run', target: 'workspace',
    requests: [{ root: '/fixture/folder' }, { root: '/fixture/folder' }] });
});

test('Single Entry still rejects an applicable inaccessible Direct Root before delivery', async ({ page }) => {
  const startup = { current: { run_mode: 'direct-run' }, fault: 'invalid-root' };
  await ready(page, { quick: true, startupConfig: { 'pty-1': startup } });
  await chooseQuick(page, 'Project / Target', 'Exact');
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  await quickField(page, 'Direct / Pure Direct Root').click();
  await setQuickRoot(page, 'D:/inaccessible');
  await page.locator('textarea[data-instruction]').fill('Requires this Root');
  await assign(page);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('DIRECT_WORKING_PATH_INVALID');
  expect(await page.evaluate(() => {
    const f = window.__nativeFixture, { config, requests } = f.sessions.get('pty-1').feature;
    return { desired: config.requests.filter(r => /\.(plan|apply)$/.test(r.operation)).map(r => r.desired),
      submissions: requests.filter(r => r.operation === 'work.submit'), deliveries: f.deliveredSets };
  })).toEqual({ desired: [{ root: 'D:/inaccessible' }], submissions: [], deliveries: [] });
});

test('Single Entry preserves independently configured Direct Root and Target across mode changes', async ({ page }) => {
  await ready(page);
  const target = quickField(page, 'Project / Target');
  await expect(quickField(page, 'Run Mode')).toHaveText('Run Mode · —');
  await target.click();
  await expect(quickMenu(page).locator('[value="workspace"]')).toBeVisible();
  await expect(quickMenu(page).locator('[value="project:Exact"]')).toBeVisible();
  await chooseQuick(page, 'Project / Target', 'Direct / Pure Direct Root');
  await setQuickRoot(page, '/early');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  const root = quickField(page, 'Direct / Pure Direct Root');
  await expect(root).toHaveText('/early');
  await root.click();
  await expect(quickMenu(page).locator('[value="workspace"],[value="project:Exact"]')).toHaveCount(0);
  await setQuickRoot(page, 'D:/chosen directory');
  await expect(root).toHaveText('D:/chosen directory');
  await page.reload();
  await home(page);
  await expect(root).toHaveText('D:/chosen directory');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  await expect(root).toHaveText('D:/chosen directory');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await expect(target).toHaveText('Exact');
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await target.click();
  await expect(quickMenu(page)).not.toContainText('Direct');
  await page.keyboard.press('Escape');
  await chooseQuick(page, 'Run Mode', 'Pure Direct Run');
  await expect(root).toHaveText('D:/chosen directory');
  await root.click();
  await quickMenu(page).getByRole('textbox').fill('/unfinished');
  await page.keyboard.press('Escape');
  await expect(root).toHaveText('D:/chosen directory');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await expect(target).toHaveText('Exact');
});

test('work Single Entry settles matching Discussion before the Work start marker', async ({ page }) => {
  await ready(page, { workMode: 'dispatch', startupConfig: { 'pty-1': { current: { run_mode: 'issue-run' } } } });
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await drop(page, ['/fixture/discussion.png']);
  const origin = page.getByRole('textbox', { name: 'Brief', exact: true });
  await origin.fill('Discuss this exact image');
  await origin.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  const footer = page.locator('.hub-activity');
  await expect(page.locator('.runner-composer')).toBeVisible();
  await expect(footer).toContainText('Waiting for Runner to confirm delivery');
  await expect(page.locator('.runner-output-status')).toHaveCount(0);
  await home(page);
  await expect(footer).toContainText('Waiting for Runner to confirm delivery');
  const detail = () => origin.evaluate(element => {
    let fiber = element[Object.keys(element).find(key => key.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.entry) fiber = fiber.return;
    return fiber?.memoizedProps.entry.detail?.key;
  });
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    Object.assign(session.feature.work, { state: 'instruction_admitted', admission: 'admitted',
      work_id: { kind: 'issue', id: 'ir-fixture' }, owner: 'issue_lifecycle', owner_revision: 5, event_id: 5 });
    session.control.observation.issue_run_execution = { schema_version: 'issue-run-execution-v1',
      status: 'running', issue_run_id: 'ir-crossed', state_revision: 5,
      interpreter: { invocation_id: 'main', launch_generation: 1, thread_id: 'thread',
        turn_id: 'discussion', instance_id: 'app-server' } };
    fixture.notify('pty-1', 'work.changed', { work: session.feature.work, change: 'updated' });
    await fixture.publish('pty-1');
  });
  await expect.poll(detail).toBe('work.retained');
  await expect(footer).toBeEmpty();
  await expect(origin).toBeEditable();
  const publish = (state_revision) => page.evaluate(async state_revision => {
    const fixture = window.__nativeFixture;
    Object.assign(fixture.sessions.get('pty-1').control.observation.issue_run_execution, { issue_run_id: 'ir-fixture', state_revision });
    await fixture.publish('pty-1');
  }, state_revision);
  await publish(4);
  await expect.poll(detail).toBe('work.retained');
  await publish(5);
  await expect.poll(detail).toBe('work.liveStarted');
  await expect(footer).toBeEmpty();
  await expect(origin).toHaveValue('');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  const evidence = await page.evaluate(() => {
    const { deliveredSets, sessions } = window.__nativeFixture, session = sessions.get('pty-1');
    return { deliveredSets, marker: session.feature.work.started_event_id, refs: session.items.map(item => item.reference_id) };
  });
  expect(evidence.marker).toBe(0);
  expect(evidence.refs).toHaveLength(1);
  expect(evidence.deliveredSets).toEqual([{ id: 'pty-1', instruction: 'Discuss this exact image', ids: evidence.refs }]);
  await origin.fill('Independent replacement');
  await expect(origin).toHaveValue('Independent replacement');
});

test('work Single Entry defaults to a promoted spare focuses immediately and submits exactly once', async ({ page }, info) => {
  await ready(page);
  await drop(page, ['/fixture/ordinary.png']);
  await expect(page.getByRole('checkbox', { name: 'Reuse an eligible idle Runner' })).toHaveCount(0);
  await page.locator('textarea[data-instruction]').fill('one instruction\n안녕 🌍');
  await page.locator('textarea[data-instruction]').focus();
  await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
  await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Runner 1');
  await expect(page.getByRole('button', { name: 'Send instruction', exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
  await home(page);
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.work.started_event_id)).toBeGreaterThan(0);
  await expect(page.getByText('Assignment evidence', { exact: true })).toHaveCount(0);
  await expect(page.locator('.xterm')).toHaveCount(0);
  const receipt = await page.evaluate(() => ({ requests: window.__nativeFixture.sessions.get('pty-1').feature.requests,
    original: window.__nativeFixture.sessions.get('pty-1').feature.work.submission_request_id,
    count: window.__nativeFixture.count(), writes: window.__nativeFixture.writes,
    deliveries: window.__nativeFixture.deliveredSets,
    inventoryReads: window.__nativeFixture.referenceRequests.filter(r => r.id === 'pty-1'
      && r.request.operation === 'references.list').length,
    references: window.__nativeFixture.sessions.get('pty-1').items.map(item => item.reference_id),
    tabs: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs }));
  expect(receipt.requests.filter(r => r.operation === 'work.submit')).toHaveLength(1);
  expect(receipt.requests.find(r => r.operation === 'work.submit').instruction).toBe('one instruction\n안녕 🌍');
  expect(receipt.references).toHaveLength(1);
  expect(receipt.inventoryReads).toBe(1);
  expect(receipt.deliveries).toEqual([{ id: 'pty-1', instruction: 'one instruction\n안녕 🌍', ids: receipt.references }]);
  expect(receipt.requests.filter(r => r.operation === 'work.observe').every(r => r.observation_id === `api:${receipt.original}`)).toBeTruthy();
  expect(receipt.writes).toEqual([]);
  expect(receipt.count).toBe(2); expect(receipt.tabs).toHaveLength(1);
  await info.attach('single-entry-work-start-summary', { body: await page.screenshot(), contentType: 'image/png' });
});

test('work Single Entry explicit reuse preserves the selected visible process while always-new ignores it', async ({ page }) => {
  await ready(page, { quick: true });
  await chooseAppPreference(page, 'view', 'domain', 'custom');
  await page.keyboard.press('Escape');
  const domains = page.locator('.runner-domain');
  await domains.first().locator('.sidebar-label').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Add Domain' }).click();
  await page.getByRole('textbox', { name: 'Domain name' }).press('Enter');
  await domains.last().locator('.add-runner').click();
  await expect(quickField(page, 'Account')).toBeEnabled();
  await home(page);
  await chooseQuick(page, 'Project / Target', 'Direct / Pure Direct Root');
  await setQuickRoot(page, '/fixture/folder');
  await chooseQuick(page, 'Provider', 'Codex');
  await chooseQuick(page, 'Account', 'first');
  await chooseQuick(page, 'Model', 'm2');
  await chooseQuick(page, 'Reasoning effort', 'high');

  await chooseAppPreference(page, 'runner', 'allocation', 'reuse-idle');
  await page.keyboard.press('Escape');
  await page.locator('textarea[data-instruction]').fill('reuse once');
  await assign(page);
  await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Runner 1');
  await expect(domains.first().locator('.runner-row')).toHaveCount(0);
  await expect(domains.last().locator('.runner-row.active')).toContainText('Runner 1');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.current.root)).toBe('');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.current.model))
    .toEqual({ id: 'm2', reasoning_effort: 'high' });
  await home(page);
  await chooseAppPreference(page, 'runner', 'allocation', 'always-new');
  await page.keyboard.press('Escape');
  const instruction = 'Target\nOwner: Workspace\nProject: agent-workspace\n\nalways new';
  await page.locator('textarea[data-instruction]').fill(instruction);
  await assign(page);
  await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Runner 2');
  await expect(domains.first().locator('.runner-row.active')).toContainText('Runner 2');
  await expect(domains.last().locator('.runner-row')).toContainText('Runner 1');
  await expect.poll(() => page.evaluate(instruction => [...window.__nativeFixture.sessions.values()]
    .filter(s => s.feature.requests.some(r => r.operation === 'work.submit' && r.instruction === instruction))
    .map(s => s.feature.work).filter(Boolean), instruction), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  const newSubmission = await page.evaluate(instruction => [...window.__nativeFixture.sessions]
    .filter(([, s]) => s.feature.requests.some(r => r.operation === 'work.submit' && r.instruction === instruction))
    .map(([id, s]) => ({ id, count: s.feature.requests.filter(r => r.operation === 'work.submit').length })), instruction);
  expect(newSubmission).toHaveLength(1); expect(newSubmission[0].id).not.toBe('pty-1'); expect(newSubmission[0].count).toBe(1);
  await expect(page.locator('.xterm-rows')).toContainText(newSubmission[0].id);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).singleEntry.allocationPolicy)).toBe('always-new');
});

test('Single Entry assigns saved Latest to a fresh Runner with a different concrete pair', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, quick: true, latest: true, lowOnly: true });
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions({ execution: { modelProvider: 'codex', model: 'Latest', reasoning: 'max' } });
    owner.entry.setDraft('Latest fresh');
    await owner.entry.submit('/fixture/install');
    const session = owner.get(owner.entry.runnerId);
    const result = { count: window.__nativeFixture.count(), started: session.control.work.current?.work.started_event_id,
      selection: window.__nativeFixture.deliveredSets[0].selection };
    await owner.dispose();
    return result;
  });
  expect(result).toMatchObject({ count: 1, started: 3, selection: { model: 'fixture-replacement', reasoning_effort: 'low',
    model_selection: { agent_id: 'codex', id: 'Latest', reasoning_effort: 'max' } } });
});

test('work Single Entry falls back to supported fresh launch when no spare is ready', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, quick: true, inputBeforeReady: true }); await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions({ provider: 'codex', runMode: 'direct-run',
      execution: { account: { agent_id: 'codex', profile_name: 'second' }, model: 's2', reasoning: 'high',
        tier: 'fast', root: 'C:/explicit-root', target: 'project:Exact' } });
    owner.entry.setDraft('fresh launch once');
    await owner.entry.submit('/fixture/install');
    const session = owner.get(owner.entry.runnerId);
    const result = { count: window.__nativeFixture.count(), id: session.control.sessionId,
      starts: session.control.work.current?.work.started_event_id, settings: session.control.config.settings,
      detail: owner.entry.detail };
    await owner.dispose(); return result;
  });
  expect(result, JSON.stringify(result.detail)).toMatchObject({ count: 1, id: 'pty-1', starts: 3, settings: {
    account: { agent_id: 'codex', profile_name: 'second' }, model: { id: 's2', reasoning_effort: 'high' },
    service_tier: 'fast', run_mode: 'direct-run', root: 'C:/explicit-root', target: 'workspace' } });
});

test('work Single Entry simultaneous reuse assignments reserve distinct exact sessions', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, inputBeforeReady: true }); await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    window.__owners = new RunnerSessions();
    await window.__owners.create('/fixture/install').launched;
  });
  await expect.poll(() => page.evaluate(() => window.__owners.get(window.__owners.getSnapshot()[0].id).assignmentAvailable)).toBe(true);
  const result = await page.evaluate(async () => {
    const { SingleEntry } = await import('/src/hub/singleEntry.ts');
    const owner = window.__owners, list = () => owner.getSnapshot().map(v => owner.get(v.id));
    const entries = [1, 2].map(() => new SingleEntry(list, (root, token) => owner.create(root, token),
      () => {}, { allocationPolicy: 'reuse-idle', accountIdentity: { agent_id: 'codex', profile_name: 'first' },
        runMode: 'task-run', target: { binding_state: 'bound', owner: 'Workspace', project: '' } }));
    entries[0].setDraft('first'); entries[1].setDraft('second');
    await Promise.all(entries.map(e => e.submit('/fixture/install')));
    const result = { ids: entries.map(e => e.runnerId),
      submits: [...window.__nativeFixture.sessions.values()].map(s => s.feature.requests.filter(r => r.operation === 'work.submit').length) };
    await owner.dispose(); return result;
  });
  expect(new Set(result.ids).size).toBe(2); expect(result.submits).toEqual([1, 1]);
});

test('Single Entry uses fresh-work eligibility without changing the idle activity or command route', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  const marker = page.locator('.runner-row .status-dot');
  await expect(marker).toHaveAccessibleName('Verified idle');
  await page.evaluate(() => {
    const f = window.__nativeFixture;
    Object.assign(f.sessions.get('pty-1').control.observation.execution, {
      fresh_work_eligible: false, work_disposition: 'continuation', work_blocker: 'workload',
      work_blocking_reason: 'A retained workload needs recovery.', work_next_command: '/resume',
    });
    return f.publish('pty-1');
  });
  await expect(marker).toHaveAccessibleName('Verified idle');
  await expect(marker).toHaveAttribute('title', /A retained workload needs recovery\.\s+\/resume/);
  await home(page);
  await chooseAppPreference(page, 'runner', 'allocation', 'reuse-idle');
  await page.keyboard.press('Escape');
  await page.locator('textarea[data-instruction]').fill('/status');
  await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.at(-1)))
    .toMatchObject({ id: 'pty-1', command: '/status' });
  await home(page);
  await page.locator('textarea[data-instruction]').fill('Use an eligible Runner');
  await assign(page);
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions]
    .find(([, s]) => s.feature.requests.some(r => r.instruction === 'Use an eligible Runner'))?.[0]))
    .toMatch(/^pty-[2-9]\d*$/);
});

test('work Single Entry ignores terminal success text until canonical start arrives', async ({ page }) => {
  await ready(page, { workMode: 'admitted' });
  await page.locator('textarea[data-instruction]').fill('one waiting instruction'); await assign(page);
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'instruction_admitted' })]));
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', 'TASK COMPLETE: synthetic terminal text\r\n'));
  await home(page);
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
  await expect(page.locator('textarea[data-instruction]')).toBeEditable();
  await expect(page.getByText('TASK COMPLETE: synthetic terminal text')).toHaveCount(0);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.mode = 'started'; });
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.work.started_event_id))
    .toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
});

test('work Single Entry reports verified start while completion stays unknown', async ({ page }) => {
  await ready(page);
  await page.locator('textarea[data-instruction]').fill('start known');
  await assign(page);
  await expect.poll(() => page.evaluate(() =>
    window.__nativeFixture.sessions.get('pty-1').feature.work?.started_event_id ?? 0)).toBeGreaterThan(0);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.mode = 'unknown'; });
  await home(page);
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
  const state = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.work);
  expect(state.state).toBe('unknown');
  expect(state.started_event_id).toBeGreaterThan(0);
  expect(state.terminal).toBe(false); expect(state.outcome).toBe('unknown');
});

test('work Single Entry session exit after dispatch retains uncertainty and never replays', async ({ page }) => {
  await ready(page, { workMode: 'dispatch' });
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.holdSubmit = true; });
  await page.locator('textarea[data-instruction]').fill('uncertain once'); await assign(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length), { timeout: 35000 }).toBe(1);
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 1));
  await expect(page.locator('.runner-instruction')).toHaveCount(0);
  await home(page);
  await expect.poll(() => page.locator('textarea[data-instruction]').evaluate(element => {
    let fiber = element[Object.keys(element).find(key => key.startsWith('__reactFiber$'))];
    for (; fiber; fiber = fiber.return) {
      if (fiber.memoizedProps?.entry) return fiber.memoizedProps.entry.detail?.key;
    }
  })).toBe('work.retained');
  await expect(page.locator('.entry-recovery')).toHaveCount(0);
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
  await expect(page.locator('textarea[data-instruction]')).toBeEditable();
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
});

test('work Single Entry leaves inventory conflicts unsent and supports Undo', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').items.push({
    reference_id: 'a'.repeat(32), display_index: 1, display_name: 'pending', kind: 'file',
  }));
  await page.locator('textarea[data-instruction]').fill('retain this draft');
  await assign(page);
  await expect(page.locator('.runner-row.active')).toHaveCount(1);
  await home(page);
  const input = page.locator('textarea[data-instruction]');
  await input.press('Control+z');
  await expect(input).toHaveValue('retain this draft');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit'))).toEqual([]);
});

for (const mode of ['rejected', 'unknown']) {
  test('work Single Entry retains ' + mode + ' without replay', async ({ page }) => {
    await ready(page, { workMode: mode });
    const original = 'Task: Fix the login error\nOwner: body\nReasoning: HIGH\n';
    await page.locator('textarea[data-instruction]').fill(original); await assign(page);
    await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ state: mode === 'rejected' ? 'rejected' : 'unknown' })]));
    await home(page);
    await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
    await expect(page.locator('textarea[data-instruction]')).toBeEditable();
  });
}

test('work Single Entry confirmed-unsent rejection keeps the composer empty without release UI', async ({ page }) => {
  await ready(page, { workMode: 'rejected' });
  const input = page.locator('textarea[data-instruction]');
  await input.fill('retained original'); await input.press('Enter');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'rejected' })]));
  await expect(input).toBeEnabled(); await input.click();
  await expect(input).toBeFocused(); await input.fill('independent tab draft');
  await home(page);
  await expect(input).toHaveValue(''); await expect(input).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Release unsent assignment' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit').length)).toBe(1);
  await page.keyboard.press('Control+1');
  await expect(input).toHaveValue('independent tab draft');
});

test('Single Entry retains uncertain and unattempted files on the owning Runner', async ({ page }) => {
  await ready(page, { unknownAdmission: true });
  const editor = page.locator('textarea[data-instruction]');
  await drop(page, ['/fixture/unknown.txt', '/fixture/never-registered.txt']);
  await editor.fill('Unsent after registration');
  await assign(page);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Attachment registration did not complete');
  await expect(page.locator('.attachment-name')).toHaveText(['unknown.txt', 'never-registered.txt']);
  await home(page);
  await expect(page.locator('.runner-quick-settings + .composer-area')).toBeVisible();
  await editor.press('Control+z');
  await expect(editor).toHaveValue('Unsent after registration');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await drop(page, ['/fixture/never-registered.txt']);
  await expect(page.locator('.attachment-chip')).toContainText('never-registered.txt');
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(
    row => row.request.operation === 'references.register'))).toHaveLength(1);
});

test('Single Entry cancellation retains other attachments on the destination', async ({ page }) => {
  await ready(page, { auto: false });
  await drop(page, ['/fixture/first.txt', '/fixture/cancel.png', '/fixture/third.txt']);
  await page.locator('textarea[data-instruction]').fill('Cancelled preparation');
  await assign(page);
  const registrations = () => page.evaluate(() => window.__nativeFixture.referenceRequests
    .filter(row => row.request.operation === 'references.register'));
  await expect.poll(registrations).toHaveLength(1);
  await page.evaluate(({ id, requestId }) => window.__nativeFixture.finishReference(id, requestId), (await registrations())[0]);
  await expect.poll(registrations).toHaveLength(2);
  await page.evaluate(({ id, requestId }) => {
    const f = window.__nativeFixture, result = f.sessions.get(id).control.references.results.find(r => r.id === requestId);
    Object.assign(result, { state: 'rejected', code: 'REFERENCE_SELECTION_CANCELLED' });
    return f.publish(id);
  }, (await registrations())[1]);
  await expect(page.locator('.attachment-name')).toHaveText(['first.txt', 'third.txt']);
  await home(page);
  await expect(page.locator('.runner-quick-settings + .composer-area')).toBeVisible();
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await drop(page, ['/fixture/third.txt']);
  await expect(page.locator('.attachment-name')).toHaveText(['third.txt']);
  expect(await registrations()).toHaveLength(2);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

test('Single Entry partial preparation keeps registration with the destination and later edits at home', async ({ page }) => {
  await ready(page, { auto: false });
  const editor = page.locator('textarea[data-instruction]');
  await editor.fill('first');
  await drop(page, ['/fixture/one.txt', '/fixture/two.txt']);
  await editor.press('Enter');
  const registrations = () => page.evaluate(() => window.__nativeFixture.referenceRequests
    .filter(row => row.request.operation === 'references.register'));
  await expect.poll(registrations).toHaveLength(1);
  await home(page);
  await editor.fill('later');
  await drop(page, ['/fixture/later.txt']);
  const finish = async state => page.evaluate(({ id, requestId, state }) =>
    window.__nativeFixture.finishReference(id, requestId, state), { ...(await registrations()).at(-1), state });
  await finish('registered');
  await expect.poll(registrations).toHaveLength(2);
  await finish('rejected');
  await page.locator('.runner-row .nav-row').first().click();
  await expect(page.locator('.attachment-chip').filter({ hasText: 'one.txt' })).toHaveCount(1);
  await expect(page.locator('.attachment-name')).toHaveText(['one.txt', 'two.txt']);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  await home(page);
  await expect(editor).toHaveValue('later');
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  await expect(page.locator('.attachment-chip')).toContainText('later.txt');
  await expect(page.locator('.runner-quick-settings + .composer-area')).toBeVisible();
  await editor.press('Control+z');
  await expect(editor).toHaveValue('');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('first');
  await expect(page.locator('.attachment-chip')).toContainText('later.txt');
  await editor.press('Control+y');
  await editor.press('Control+y');
  await expect(editor).toHaveValue('later');
  expect(await registrations()).toHaveLength(2);
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).items.map(item => item.display_name),
    (await registrations())[0].id)).toEqual(['one.txt']);
});

test('confirmed-unsent Single Entry keeps the registered image on its Runner without replay', async ({ page }) => {
  await ready(page, { workMode: 'rejected' });
  await create(page);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Peer draft');
  await drop(page, ['/fixture/peer.png']);
  const peer = page.locator('.runner-row .nav-row').first();
  await home(page);
  await input.fill('Keep the rejected origin');
  await drop(page, ['/fixture/selected.png']);
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  const destination = page.locator('.runner-row .nav-row[aria-current="page"]');
  await expect(destination).toContainText('Runner 2');
  await home(page);
  await expect(input).toHaveValue('');
  const selected = page.locator('.attachment-chip').filter({ hasText: 'selected.png' });
  await expect(selected).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await peer.click();
  await expect(input).toHaveValue('Peer draft');
  await expect(page.locator('.attachment-chip')).toContainText('peer.png');
  await page.locator('.runner-row .nav-row').nth(1).click();
  await expect(selected).toHaveCount(1);
  await expect(input).toHaveValue('Keep the rejected origin');
  await home(page);
  await input.press('Control+z');
  await expect(input).toHaveValue('Keep the rejected origin');
  await expect(page.locator('.runner-quick-settings + .composer-area')).toBeVisible();
  await expect(selected).toHaveCount(0);
  const evidence = await page.evaluate(() => {
    const fixture = window.__nativeFixture;
    const [delivery] = fixture.deliveredSets;
    const destination = fixture.sessions.get(delivery.id);
    return { requestCount: destination.feature.requests.filter(r => r.operation === 'work.submit').length,
      admission: destination.feature.work.admission, selected: delivery.ids,
      inventory: destination.items.map(item => item.reference_id) };
  });
  expect(evidence.selected).toHaveLength(1);
  expect(evidence).toEqual({ requestCount: 1, admission: 'rejected', selected: evidence.inventory, inventory: evidence.inventory });

  await drop(page, ['/fixture/selected.png']);
  await expect(selected).toHaveCount(1);
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(2);
  const retry = await page.evaluate(() => {
    const { deliveredSets, referenceRequests, sessions } = window.__nativeFixture;
    const [original, next] = deliveredSets;
    return { sameRunner: original.id === next.id, next,
      registrations: referenceRequests.filter(row => row.request.operation === 'references.register').length,
      original: sessions.get(original.id).items.map(item => item.reference_id) };
  });
  expect(retry).toMatchObject({ sameRunner: false, registrations: 2, original: evidence.inventory,
    next: { instruction: 'Keep the rejected origin' } });
  expect(retry.next.ids).toHaveLength(1);
  expect(retry.next.ids).not.toEqual(evidence.inventory);
});

test('Single Entry persists allocation choices independently of instructions', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, quick: true });
  await configure(page);
  const mode = quickField(page, 'Run Mode');
  const provider = quickField(page, 'Provider');
  await provider.click();
  await expect(quickMenu(page).locator('.quick-heading')).toHaveText('Provider');
  await chooseQuick(page, 'Provider', 'Codex');
  await mode.click();
  await expect(quickMenu(page).locator('.quick-heading')).toHaveText('Run Mode');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const editor = page.locator('textarea[data-instruction]');
  await editor.fill('private instruction never saved');
  await page.reload();
  await expect(mode).toHaveText('Task Run');
  await expect(provider).toHaveText('Codex');
  await expect(editor).toHaveValue('');
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.preferences.v1'))).not.toContain('private instruction');
});

test('Single Entry creates when no eligible idle Runner exists', async ({ page }) => {
  await transport(page, undefined, { captureHubLog: true }); await configure(page); await create(page);
  await page.evaluate(async () => {
    const view = window.__nativeFixture.sessions.get('pty-1').control.observation;
    view.execution.owned_execution_alive = true;
    window.__nativeFixture.sessions.get('pty-1').control.activity = 'running';
    view.commands.find(command => command.text === '/target').enabled = false;
    await window.__nativeFixture.publish('pty-1');
  });
  await page.waitForFunction(() => {
    const f = window.__nativeFixture;
    return f.observed.get('pty-1') === JSON.stringify(f.sessions.get('pty-1').control);
  });
  await entry(page);
  await page.evaluate(() => window.__nativeFixture.readyNew());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  expect((await page.evaluate(() => window.__nativeFixture.commands)).map(w => w.id)).toEqual(['pty-2']);
});

for (const exclusion of ['suspended', 'disconnected', 'retained', 'unknown', 'foreground', 'confirmation', 'incomplete-evidence', 'unverified']) {
  test(`Single Entry excludes ${exclusion} Runner`, async ({ page }) => {
    await transport(page, undefined, { captureHubLog: true }); await configure(page); await create(page); await create(page);
    await page.evaluate(async kind => {
      const c = window.__nativeFixture.sessions.get('pty-1').control;
      if (['retained', 'confirmation', 'suspended'].includes(kind))
        c.activity = kind === 'suspended' ? 'suspended' : 'attention';
      if (kind === 'suspended') c.observation.attention.suspension_status = 'active';
      if (kind === 'disconnected') c.state = 'disconnected';
      if (kind === 'retained') c.observation.commands.find(c => c.text === '/target').enabled = false;
      if (kind === 'unknown') c.results = [{ id: 1, command: '/model', state: 'outcome-unknown' }];
      if (kind === 'foreground') c.observation.attention.foreground_interaction_active = true;
      if (kind === 'confirmation') c.observation.attention.restart_confirmation_required = true;
      if (kind === 'incomplete-evidence') c.observation = null;
      if (kind === 'unverified') c.unverified = true;
      if (['suspended', 'foreground', 'confirmation'].includes(kind))
        c.observation.commands.find(command => command.text === '/files').enabled = false;
      await window.__nativeFixture.publish('pty-1');
    }, exclusion);
    await page.waitForFunction(() => {
      const f = window.__nativeFixture;
      return f.observed.get('pty-1') === JSON.stringify(f.sessions.get('pty-1').control);
    });
    if (['disconnected', 'unknown'].includes(exclusion)) {
      await page.locator('.runner-row').first().locator('.nav-row').click();
      await expect(page.locator('.task-panel .runner-controls')).toHaveCount(0);
    }
    await entry(page);
    await page.locator('textarea[data-instruction]').press('Enter');
    await assignedEntry(page);
    await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
    expect((await page.evaluate(() => window.__nativeFixture.commands)).map(w => w.id)).toEqual(['pty-2']);
  });
}

test('Single Entry command uncertainty blocks replay or reassignment', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await entry(page); await page.evaluate(() => window.__nativeFixture.failWrite());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Delivery outcome unknown');
  const editor = page.getByRole('textbox', { name: 'Single Entry instructions', exact: true });
  await expect(editor).toHaveValue('');
  await expect(editor).toBeEditable();
  await editor.press('Enter');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toHaveLength(0);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toHaveLength(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
});

test('Single Entry startup failure preserves the instruction without delivery', async ({ page }) => {
  await ready(page);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.state = 'disconnected';
    await f.publish('pty-1');
    f.failNext();
  });
  const editor = page.locator('textarea[data-instruction]');
  await editor.fill('  preserve at startup  ');
  await assign(page);
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Instruction not sent' }))
    .toContainText('Runner launch failed');
  await home(page);
  await expect(page.locator('.runner-quick-settings + .composer-area')).toBeVisible();
  await editor.press('Control+z');
  await expect(editor).toHaveValue('  preserve at startup  ');
  await editor.press('Control+y');
  await expect(editor).toHaveValue('');
  await page.evaluate(async () => (await import('/src/hub/i18n.ts')).initializeHubLanguage('ko'));
  await expect(editor).toHaveAccessibleName('Single Entry 지시문');
  await expect(page.locator('.runner-quick-settings + .composer-area')).toBeVisible();
  await editor.press('Control+z');
  await expect(editor).toHaveValue('  preserve at startup  ');
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

test('Single Entry launch failure clears submission without retry', async ({ page }) => {
  await transport(page); await configure(page);
  await page.getByRole('textbox', { name: 'Single Entry instructions' }).fill('/status');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.state = 'disconnected';
    await f.publish('pty-1');
    f.failNext();
  });
  await page.locator('textarea[data-instruction]').press('Enter');
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Instruction not sent' })).toContainText('Runner launch failed');
  await home(page);
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions' })).toHaveValue('');
  await page.getByRole('textbox', { name: 'Single Entry instructions' }).press('Control+z');
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions' })).toHaveValue('/status');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
});

test('Single Entry process exit during readiness leaves the instruction unsent', async ({ page }) => {
  await transport(page, undefined, { pendingStartups: ['pty-2'] });
  await configure(page); await create(page);
  await home(page);
  await page.getByRole('textbox', { name: 'Single Entry instructions' }).fill('Wait for startup');
  await assign(page);
  await assignedEntry(page);
  await page.evaluate(() => window.__nativeFixture.exit('pty-2', 7));
  await expect(page.locator('.hub-activity')).toContainText(/unsent/i);
  await home(page);
  await page.locator('textarea[data-instruction]').press('Control+z');
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('Wait for startup');
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
});

test('Single Entry excludes delivered terminal input from explicit idle reuse', async ({ page }) => {
  await transport(page, undefined, { captureHubLog: true }); await configure(page); await create(page); await create(page); await entry(page);
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    const origin = fixture.sessions.get('pty-1').control;
    Object.assign(origin.results[0], { state: 'accepted', phase: 'completed' });
    origin.activity = 'running';
    await fixture.publish('pty-1');
  });
  await page.getByRole('textbox', { name: 'Single Entry instructions' }).fill('/status');
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.map(w => w.id))).toEqual(['pty-1', 'pty-2']);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
});

test('Single Entry uses authenticated command control on VT terminals', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', '\x1b[?9001l\x1b[?2004l'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.filter(item => item.id === 'pty-1').length))
    .toBeGreaterThan(1);
  await entry(page, '/status');
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands))
    .toEqual([{ id: 'pty-1', command: '/status' }]);
  const writes = await page.evaluate(() => window.__nativeFixture.writes);
  expect(writes).toHaveLength(0);
});

test('Single Entry creates its first Runner and rapid concurrent calls deliver once', async ({ page }) => {
  await transport(page, undefined, { captureHubLog: true }); await configure(page);
  await page.evaluate(() => window.__nativeFixture.readyNew());
  await page.getByRole('textbox', { name: 'Single Entry instructions' }).fill('/status');
  await page.locator('textarea[data-instruction]').focus();
  await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toHaveLength(0);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toHaveLength(1);
});

test('terminal color, cursor, device and focus replies preserve idle input ownership', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', '\x1b]10;?\x07\x1b[5n\x1b[6n\x1b[c\x1b[?1004h'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.length)).toBeGreaterThan(0);
  await entry(page);
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  const writes = await page.evaluate(() => window.__nativeFixture.writes);
  expect(records(writes, 'pty-1')).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
});

test('blocked terminal typing leaves idle assignment available without user bytes', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await foreground(page, 'pty-1', true);
  await page.locator('.xterm-helper-textarea').press('x');
  await foreground(page, 'pty-1', false);
  await entry(page); await page.evaluate(() => window.__nativeFixture.readyNew());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
  const writes = await page.evaluate(() => window.__nativeFixture.writes);
  expect(records(writes, 'pty-1').some(record => record.char === 47)).toBe(false);
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
});

test('Single Entry skips prepared references and sends an ordinary command without inventory reads', async ({ page }) => {
  await transport(page, undefined, { auto: true }); await configure(page); await create(page);
  await drop(page, ['/fixture/image.png']);
  await expect(page.getByRole('button', { name: 'Open attachment image.png' })).toBeVisible();
  await create(page); await entry(page);
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(item => item.id))).toEqual(['pty-2']);
  expect(await page.evaluate(() => window.__nativeFixture.observationReads)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(item => item.request.operation === 'references.list').map(item => item.id))).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').items.length)).toBe(0);
  await page.locator('.runner-row').filter({ hasText: 'Runner 1' }).locator('.nav-row').click();
  await expect(page.getByRole('button', { name: 'Open attachment image.png' })).toBeVisible();
});

test('Single Entry never redirects /run when its destination changes during inventory', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true, quick: true, brief: 'accepted', runResult: 'started',
    startupConfig: { 'pty-1': { current: { run_mode: 'issue-run' } } } });
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const owner = new RunnerSessions({ allocationPolicy: 'reuse-idle' });
    const { session, launched } = owner.create('/fixture/install');
    await launched;
    await session.control.fresh();
    const fixture = window.__nativeFixture, member = fixture.sessions.get(session.control.sessionId);
    const verify = session.references.verifyAssignment.bind(session.references);
    session.references.verifyAssignment = async () => {
      await verify();
      member.feature.config.current.run_mode = 'task-run';
      await session.control.fresh();
    };
    owner.entry.setDraft('/run original');
    await owner.entry.submit('/fixture/install');
    const result = { mode: session.control.snapshot.observation.run_mode, runs: member.run.requests,
      commands: fixture.commands, detail: owner.entry.detail.key, held: session.assignmentReserved };
    await owner.dispose();
    return result;
  });
  expect(result).toEqual({ mode: 'task-run', runs: [], commands: [], detail: 'runtime.entry.unsent', held: false });
});

test('Single Entry leaves an instruction unsent when a fresh inventory reveals terminal-prepared references', async ({ page }) => {
  await transport(page, undefined, { auto: true }); await configure(page); await create(page);
  await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').items.push({ reference_id: 'a'.repeat(32),
    display_index: 1, display_name: 'terminal-only.txt', kind: 'file', image_detail: null, media_kind: null }));
  await entry(page, '/resume'); await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.getByRole('status').filter({ hasText: 'Runner pending references are present or unverified' })).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toHaveValue('');
  await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).press('Control+z');
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toHaveValue('/resume');
});

test('Single Entry reserves authenticated command admission once across tabs', async ({ page }, testInfo) => {
  await transport(page); await configure(page); await create(page); await create(page);
  await entry(page, '/status');
  await page.evaluate(() => window.__nativeFixture.pauseWrites());
  await page.locator('textarea[data-instruction]').focus();
  await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.length)).toBe(1);
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEditable();
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toBeEditable();
  await page.evaluate(() => window.__nativeFixture.resumeWrites());
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toHaveValue('');
  const writes = await page.evaluate(() => window.__nativeFixture.writes);
  expect(writes).toHaveLength(0);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
  await testInfo.attach('single-entry-delivered', { body: await page.screenshot(), contentType: 'image/png' });
});
