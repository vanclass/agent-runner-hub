import { chooseQuick, expectQuickChoice, quickField, quickMenu, setQuickRoot } from './quick-settings-actions.mjs';
import { chooseAppPreference } from './application-menu.mjs';
import { generatedFixture } from './generated-image-fixture.mjs';
import { drop } from './composer-drop.mjs';
import { mountedRunner } from '../native/webdriver/mounted-runner.mjs';
import { testBrowser } from './test-browser.mjs';
import { test, expect, useRunnerTestSettings, transport, configure } from './runner-test-setup.mjs';

useRunnerTestSettings();

test('Quick Settings keeps mixed outcomes separate and retires the original unknown receipt', async ({ page }) => {
  await page.goto('/');
  const tones = await page.evaluate(async () => {
    const { RunnerStatusNotifications } = await import('/src/hub/RunnerStatusNotifications.ts');
    const { RunnerQuickConfig } = await import('/src/hub/RunnerQuickConfig.ts');
    const notices = new RunnerStatusNotifications();
    const quick = new RunnerQuickConfig({ config: { providerRevision: 1 } }, () => {}, () => true, () => {},
      undefined, undefined, notices);
    const receipt = { state: 'outcome-unknown', operation: 'session_config.apply' };
    const application = { receipt, verification: 'unknown' };
    quick.presentApplication(application);
    const id = notices.entries[0].id;
    Object.assign(application, { verification: 'verified', receipt: { ...receipt, state: 'failure' },
      result: { apply_status: 'partial', results: [
        { setting: 'automatic_art_director', outcome: 'success' },
        { setting: 'model', outcome: 'failed', code: 'MODEL_DENIED' },
        { setting: 'automatic_language_director', outcome: 'not_attempted' },
      ] } });
    quick.observeApplications();
    return [notices.entries[0].id === id, ...notices.entries.map(e => e.tone), JSON.stringify(notices.entries).includes('MODEL_DENIED')];
  });
  expect(tones).toEqual([true, 'warning', 'result', 'result', 'error', true]);
});

const composer = page => page.locator('textarea[data-instruction]');

const send = page => composer(page).press('Enter');

async function open(page, options = {}) {
  await transport(page, undefined, { auto: true, work: true, ...options }); await configure(page);
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await quickField(page, 'Run Mode').focus();
  await expect(quickField(page, 'Run Mode')).toBeEnabled();
}

test('Quick Settings renders ordered transport causes without credential fragments', async ({ page }) => {
  await open(page, { quick: true });
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.request.request.operation === 'session_config.plan')
        throw Error('FIRST "password": "one hidden" denied\nCookie: a=hidden; b=private\n'
          + "password=demo'part denied\nCookie: id=demo'part; next=sample\n"
          + 'token=demo"part expired\nCookie: id=demo"part; next=sample; retry now\nLAST check channel');
      return invoke(command, args);
    };
  });
  await chooseQuick(page, 'Model', 'm2');
  const failure = page.locator('.runner-output-diagnostic');
  await expect(failure).toContainText('FIRST "password": [redacted] denied Cookie: [redacted] '
    + 'password=[redacted] denied Cookie: [redacted] token=[redacted] expired '
    + 'Cookie: [redacted]; retry now LAST check channel');
  await expect(failure).not.toContainText(/hidden|private|demo|part|sample/);
});

test('unreadable configuration receipts leave running tab and independent controls intact', async ({ page }) => {
  await open(page, { quick: true, ...generatedFixture() });
  await composer(page).fill('retain draft');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, session = f.sessions.get('pty-1');
    session.control.activity = 'running';
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const work = terminalWork(7, 1, { run_mode: 'task-run', work_id: { kind: 'task', id: 't7' } });
    session.feature.observations.set(work.observation_id, work);
    f.notify('pty-1', 'work.changed', { work, change: 'created' });
    const c = session.feature.config, notify = c.changed;
    const failures = new Set(['session_config.plan', 'session_config.apply']);
    c.changed = () => {
      const result = c.features.results.at(-1);
      if (result?.phase === 'completed' && failures.delete(result.operation)) {
        result.reply = null;
        result.state = result.operation.endsWith('.plan') ? 'failure' : 'outcome-unknown';
        result.code = 'CONFIG_RECEIPT_UNVERIFIED';
        if (result.operation.endsWith('.plan')) {
          result.decodeError = 'Hub session_config.plan response decoding: resolved.model.id: expected string, received map';
          result.diagnostics = ['first detail', 'second detail'];
          result.presentation_disposition = 'runner_published';
        }
      }
      notify();
    };
    await f.publish('pty-1');
  });
  const retained = async () => {
    await expect(page.locator('.runner-row .status-dot').first()).toHaveAccessibleName('Running');
    await expect(page.locator('.xterm-rows')).toContainText('pty-1:');
    await expect(page.locator('.gallery-entry')).toHaveText('2');
    await expect(composer(page)).toHaveValue('retain draft');
    await expect(composer(page)).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Recover', exact: true })).toHaveCount(0);
    await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
    await expect(quickField(page, 'Account')).toBeEnabled();
    await expectQuickChoice(page, 'Account', 'second');
    expect(await page.evaluate(() => {
      const s = window.__nativeFixture.sessions.get('pty-1');
      return [s.control.state, s.feature.observations.get('terminal:7')?.state];
    })).toEqual(['ready', 'active']);
  };
  await retained();
  await chooseQuick(page, 'Model', 'm2');
  const failure = page.locator('.runner-output-diagnostic');
  await expect(failure).toContainText('CONFIG_RECEIPT_UNVERIFIED');
  await expect(failure).toContainText('Hub session_config.plan response decoding: resolved.model.id');
  await expect(failure).not.toContainText('Runner rejected');
  await expect(failure.locator('.runner-status-detail')).toContainText(/first detail\s+second detail/);
  await expect(quickField(page, 'Model')).toHaveText('m0');
  await retained();
  await chooseQuick(page, 'Model', 'm2');
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Runner inspection confirms' })).toBeVisible();
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: /identity|terminated/i })).toHaveCount(0);
  await expect(quickField(page, 'Model')).toHaveText('m2');
  await retained();
  await chooseQuick(page, 'Reasoning effort', 'high');
  await expect(quickField(page, 'Reasoning effort')).toHaveText('high');
});

test('inconclusive configuration inspection still permits an independent change', async ({ page }) => {
  await open(page, { quick: true });
  await page.evaluate(() => {
    const c = window.__nativeFixture.sessions.get('pty-1').feature.config, notify = c.changed;
    c.changed = () => {
      const result = c.features.results.at(-1);
      if (result?.phase === 'completed' && result.operation === 'session_config.apply' && !c.postApplyFailure) {
        c.postApplyFailure = true;
        c.current.run_mode = 'task-run';
        Object.assign(result, { reply: null, state: 'outcome-unknown', code: 'CONFIG_RECEIPT_UNVERIFIED' });
      }
      notify();
    };
  });
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('last known values');
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
  await chooseQuick(page, 'Account', 'second');
  await expect(quickField(page, 'Account')).toHaveText('second');
  await expect(composer(page)).toBeEnabled();
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(r => r.operation.endsWith('.apply')).map(r => r.desired))).toEqual([
      { run_mode: 'issue-run' }, { account: { agent_id: 'codex', profile_name: 'second' } }]);
});

test('independent Provider change restores Run Mode, Target and Root after unreadable Apply', async ({ page }) => {
  await open(page, { quick: true });
  await page.evaluate(() => {
    const c = window.__nativeFixture.sessions.get('pty-1').feature.config, notify = c.changed;
    let first = true;
    c.changed = () => {
      const result = c.features.results.at(-1);
      if (result?.phase === 'completed' && result.operation === 'session_config.apply' && first) {
        first = false;
        c.postApplyFailure = true;
        Object.assign(result, { reply: null, state: 'outcome-unknown', code: 'CONFIG_RECEIPT_UNVERIFIED' });
      }
      notify();
    };
  });
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('last known values');
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.config.postApplyFailure = false; });
  await chooseQuick(page, 'Provider', 'Claude');
  await expect(quickField(page, 'Provider')).toHaveText('Claude');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  await quickField(page, 'Direct / Pure Direct Root').click();
  await setQuickRoot(page, 'C:/verified');
  await expect(quickField(page, 'Direct / Pure Direct Root')).toHaveText('C:/verified');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(r => r.operation.endsWith('.apply')).map(r => r.desired))).toEqual([
    { run_mode: 'issue-run' }, { run_mode: 'task-run' }, { target: 'project:Exact' },
    { run_mode: 'direct-run' }, { root: 'C:/verified' },
  ]);
});


test('session submission uses confirmed Quick Settings on its own tab', async ({ page }) => {
  await open(page, { quick: true });
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await page.locator('.runner-row').filter({ hasText: 'Runner 1' }).locator('.nav-row').click();
  const terminal = page.locator('.xterm-rows');
  await expect(terminal).toContainText(/pty-\d+:/);
  const owner = (await terminal.innerText()).match(/pty-\d+/)[0];
  await chooseQuick(page, 'Model', 'm2');
  await chooseQuick(page, 'Reasoning effort', 'high');
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  await quickField(page, 'Direct / Pure Direct Root').click();
  await setQuickRoot(page, 'C:/explicit-root');
  const read = () => page.evaluate(owner => {
    const { sessions, writes, observationReads } = window.__nativeFixture;
    const records = [...sessions.entries()].map(([id, session]) => {
      const { config, requests } = session.feature;
      return { settings: config.current, applies: config.requests.filter(r => r.operation.endsWith('.apply')), requests };
    });
    const index = [...sessions.keys()].indexOf(owner);
    return { tabs: [records[index], ...records.filter((_, position) => position !== index)], writes, observationReads };
  }, owner);
  await expect(quickField(page, 'Direct / Pure Direct Root')).toHaveText('C:/explicit-root');
  const before = await read();
  await composer(page).fill('exact once\n안녕 🌍');
  await send(page);
  await expect(composer(page)).toHaveValue('');
  const { tabs: [submitted, peer], writes, observationReads } = await read();
  expect(observationReads).toEqual(before.observationReads);
  expect(submitted.settings).toEqual({ target: 'project:Exact', account: { agent_id: 'codex', profile_name: 'first' },
    model: { id: 'm2', reasoning_effort: 'high' }, service_tier: 'fast', run_mode: 'direct-run', root: 'C:/explicit-root' });
  expect(submitted.applies).toEqual(before.tabs[0].applies);
  expect(submitted.requests.filter(r => r.operation === 'work.submit')).toEqual([
    { operation: 'work.submit', api_version: 1, instruction: 'exact once\n안녕 🌍', reference_ids: [] },
  ]);
  expect(peer.applies).toEqual([]);
  expect(peer.requests.filter(r => r.operation === 'work.submit')).toEqual([]);
  expect(writes).toEqual([]);
});

test('session submission verifies a no-op without Apply and rejects duplicate Enter', async ({ page }) => {
  await open(page); await composer(page).fill('once');
  await composer(page).evaluate(input => { for (let i = 0; i < 2; i++) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await expect(composer(page)).toHaveValue('', { timeout: 30000 });
  const result = await page.evaluate(() => {
    const f = window.__nativeFixture.sessions.get('pty-1').feature;
    return { applies: f.config.requests.filter(r => r.operation.endsWith('.apply')), submits: f.requests.filter(r => r.operation === 'work.submit') };
  });
  expect(result.applies).toEqual([]); expect(result.submits).toHaveLength(1);
});

test('An immediate Task commit refreshes a delayed Issue observation without another edit', async ({ page }) => {
  await open(page, { quick: true });
  await expectQuickChoice(page, 'Run Mode', 'Issue Run');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
    s.feature.features.sessionConfig.independent_quick_settings = true;
    const original = c.configuration.bind(c), notify = c.changed;
    c.current.run_mode = 'issue-run';
    c.configuration = () => ({ ...original(), setting_application: { run_mode: 'immediate' } });
    await f.publish('pty-1', true);
    c.changed = () => {
      const result = c.features.results.at(-1);
      if (result?.operation !== 'session_config.apply' || result.phase !== 'completed') return notify();
      c.changed = notify;
      c.current.run_mode = 'issue-run';
      notify();
      c.current.run_mode = result.reply.current.run_mode;
    };
  });
  await composer(page).fill('next task');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
  await expect(composer(page)).toHaveValue('next task');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(request => request.operation === 'session_config.apply'))).toHaveLength(1);
});

test('A retained mode reservation stays editable when only Target is unavailable', async ({ page }) => {
  await open(page, { quick: true });
  await expectQuickChoice(page, 'Run Mode', 'Issue Run');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, session = f.sessions.get('pty-1'), c = session.feature.config;
    session.feature.features.sessionConfig.independent_quick_settings = true;
    const configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), pending_settings: { run_mode: 'issue-run' },
      setting_application: { run_mode: 'reservation', target: 'unavailable', service_tier: 'next_execution' } });
    session.control.observation.commands.push({ id: 'target', enabled: false,
      disabled_reason: 'Cancel the pending change before editing Target.', children: [] });
    await f.publish('pty-1', true);
  });
  await quickField(page, 'Project / Target').click();
  await expect(quickMenu(page)).toContainText('Cancel the pending change before editing Target.');
  await page.keyboard.press('Escape');
  await quickField(page, 'Run Mode').click();
  const choice = value => quickMenu(page).locator('.quick-option[value="' + value + '"]');
  await expect(choice('issue-run')).toContainText('Reserved');
  for (const mode of ['task-run', 'issue-run', 'direct-run', 'pure-direct-run'])
    await expect(choice(mode)).toHaveAttribute('aria-disabled', 'false');
});

test('Retained tuning follows setting_application across suspension and resume admission', async ({ page }) => {
  await open(page, { quick: true });
  for (const mode of ['unavailable', 'reservation']) {
    await page.evaluate(async mode => {
      const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
      s.feature.features.sessionConfig.independent_quick_settings = true;
      const observation = s.control.observation;
      observation.execution.owned_execution_alive = false;
      observation.execution.fresh_work_eligible = false;
      observation.attention.suspension_status = mode === 'reservation' ? 'none' : 'active';
      Object.assign(c.availability, { model: false, service_tier: false });
      const previous = c.configuration.bind(c);
      c.configuration = () => ({ ...previous(), setting_application: { model: mode, reasoning_effort: mode,
        service_tier: mode, target: 'reservation', run_mode: 'reservation' } });
      await f.publish('pty-1', true);
    }, mode);
    for (const [name, value] of [['Model', 'm2'], ['Reasoning effort', 'high'], ['Fast Mode', 'fast'],
      ['Run Mode', 'issue-run']]) {
      await quickField(page, name).click();
      await expect(quickMenu(page).locator('.quick-option[value="' + value + '"]')).toHaveAttribute(
        'aria-disabled', String(name !== 'Run Mode' && mode === 'unavailable'));
      await page.keyboard.press('Escape');
    }
  }
});

test('Quick Settings show Runner availability and next-execution values during work', async ({ page }) => {
  await open(page, { quick: true });
  const terminal = page.locator('.xterm-rows');
  await expect(terminal).toContainText(/pty-\d+:/);
  const owner = (await terminal.innerText()).match(/pty-\d+/)[0];
  await page.evaluate(async owner => {
    const f = window.__nativeFixture, s = f.sessions.get(owner);
    s.control.observation.execution.owned_execution_alive = true;
    Object.assign(s.feature.config.availability, { account: false, run_mode: false, target: false });
    s.control.observation.commands.push({ id: 'target', disabled_reason: 'Target is held by active work', children: [] });
    await f.publish(owner);
  }, owner);
  for (const name of ['Provider', 'Account', 'Model', 'Reasoning effort', 'Fast Mode', 'Run Mode', 'Project / Target']) {
    const trigger = quickField(page, name);
    await expect(trigger).toBeEnabled();
    await trigger.click();
    await expect(quickMenu(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
  await chooseQuick(page, 'Model', 'm2');
  await chooseQuick(page, 'Reasoning effort', 'high');
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  for (const [name, value] of [['Model', 'm2'], ['Reasoning effort', 'high']]) {
    await expect(quickField(page, name)).toHaveText(value);
    await expect(quickField(page, name)).not.toHaveAttribute('aria-description');
    await expect(quickField(page, name)).toHaveAttribute('title', name + ' · ' + value);
  }
  await expect(quickField(page, 'Fast Mode')).toHaveAttribute('aria-description', 'Next execution: Fast on');
  const frozen = await page.evaluate(owner => window.__nativeFixture.sessions.get(owner).control.observation.selection, owner);
  expect(frozen).toMatchObject({ model: 'm0', reasoning_effort: 'medium', service_tier: 'default' });
});

for (const aggregate of [true, false]) test('Separate aggregate and step publication · ' + aggregate, async ({ page }) => {
  await open(page, { quick: true });
  await page.evaluate(aggregate => {
    const c = window.__nativeFixture.sessions.get('pty-1').feature.config;
    c.applyOutcome = 'failed';
    const changed = c.changed;
    c.changed = () => {
      const r = c.features.results.findLast(r => r.operation === 'session_config.apply' && r.phase === 'completed');
      if (r?.reply?.results[0]) {
        const disposition = published => published ? 'runner_published' : 'client_required';
        Object.assign(r, { code: 'AGGREGATE_ERROR', diagnostics: ['aggregate detail'],
          presentation_disposition: disposition(aggregate) });
        Object.assign(r.reply.results[0], { code: 'STEP_ERROR', diagnostics: ['step detail', 'secondary error'],
          presentation_disposition: disposition(!aggregate) });
      }
      changed();
    };
  }, aggregate);
  await chooseQuick(page, 'Model', 'm2');
  const feedback = page.locator('.runner-output-diagnostic');
  await expect(feedback).toContainText(aggregate ? 'secondary error' : 'aggregate detail');
  await expect(feedback).toContainText(aggregate ? 'STEP_ERROR' : 'AGGREGATE_ERROR');
  await expect(feedback).not.toContainText(aggregate ? 'AGGREGATE_ERROR' : 'STEP_ERROR');
});

for (const published of [true, false]) test(`Quick Settings ${published ? 'leaves a published setting failure in the log' : 'shows a silent setting failure'}`, async ({ page }) => {
  await open(page, { quick: true });
  const code = published ? 'FIXTURE_MODEL_FAILED' : 'CONFIG_REVALIDATION_INCOMPLETE';
  await page.evaluate(({ published, code }) => {
    const fixture = window.__nativeFixture, config = fixture.sessions.get('pty-1').feature.config;
    config.applyOutcome = 'failed';
    const changed = config.changed;
    config.changed = () => {
      const result = config.features.results.findLast(r => r.operation === 'session_config.apply' && r.phase === 'completed');
      const step = result?.reply?.results[0];
      if (step && !step.code) {
        step.code = code;
        if (published) {
          step.presentation_disposition = 'runner_published';
          result.reply.code = code;
          fixture.emit('pty-1', 'Model change failed: ' + code + '\r\n');
        }
      }
      changed();
    };
  }, { published, code });
  await chooseQuick(page, 'Model', 'm2');
  await expect(page.locator('.hub-activity')).toBeEmpty();
  if (published) {
    await expect(page.locator('.xterm-rows')).toContainText(code);
    await expect(page.locator('.runner-quick-settings')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.runner-output-diagnostic').filter({ hasText: code })).toHaveCount(0);
  } else await expect(page.locator('.runner-output-diagnostic')).toContainText(code);
  await expect(page.locator('.quick-feedback')).toHaveCount(0);
});

test('Quick Settings remain openable during the first catalog read', async ({ page }) => {
  await open(page, { quick: true, startupConfig: { 'pty-1': { holdOperation: 'session_config.inspect' } } });
  const inspection = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.features.results
    .find(result => result.operation === 'session_config.inspect')?.state);
  await expect.poll(inspection).toBe('queued');
  for (const field of ['Provider', 'Account', 'Model', 'Reasoning effort', 'Fast Mode', 'Run Mode', 'Project / Target']) {
    const trigger = quickField(page, field);
    await trigger.click();
    await expect(quickMenu(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  }
  expect(await inspection()).toBe('queued');
  await page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get('pty-1').feature.config;
    config.holdOperation = '';
    config.complete();
  });
  await expectQuickChoice(page, 'Model', 'm2');
});

test('Quick Settings retain independent edits while an earlier apply is pending', async ({ page }) => {
  await open(page, { quick: true });
  await expectQuickChoice(page, 'Model', 'm2');
  const applies = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(request => request.operation === 'session_config.apply').map(request => request.desired));
  await page.evaluate(() => {
    window.__nativeFixture.sessions.get('pty-1').feature.config.holdOperation = 'session_config.apply';
  });
  await chooseQuick(page, 'Model', 'm2');
  await expect.poll(applies).toEqual([{ model: { id: 'm2' } }]);
  await chooseQuick(page, 'Reasoning effort', 'high');
  await chooseQuick(page, 'Fast Mode', 'Fast on');
  expect(await applies()).toEqual([{ model: { id: 'm2' } }]);
  await page.evaluate(() => {
    const config = window.__nativeFixture.sessions.get('pty-1').feature.config;
    config.holdOperation = '';
    config.complete();
  });
  await expect.poll(applies).toEqual([{ model: { id: 'm2' } },
    { model: { reasoning_effort: 'high' } }, { service_tier: 'fast' }]);
});

test('Quick Settings wait for the original reservation receipt and observe settlement', async ({ page }) => {
  await open(page, { quick: true, quickConfirm: true, quickAccept: true });
  await expectQuickChoice(page, 'Run Mode', 'Issue Run');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
    const operation = 'session_config.confirm_reservation';
    const cap = s.feature.features.sessionConfig;
    cap.independent_quick_settings = true;
    cap.reservation_consent = true;
    cap.operations.push(operation);
    s.control.observation.execution.owned_execution_alive = true;
    const configuration = c.configuration.bind(c);
    c.configuration = () => ({ ...configuration(), setting_application: { run_mode: 'reservation', target: 'reservation' },
      pending_settings: c.pendingSettings ?? {}, post_run_actions: c.actions ?? [] });
    const plan = c.plan.bind(c);
    c.plan = desired => ({ ...plan(desired), plan_status: 'confirmation_required',
      required_confirmations: ['release_direct_context_in_runner_terminal'],
      reservations: { run_mode: desired }, continuation: { operation, interaction_owner: 'runner_terminal' } });
    const submit = c.submit.bind(c);
    c.holdOperation = operation;
    c.submit = async (session, request) => {
      const admission = await submit(session, request);
      if (request.operation === operation) {
        const receipt = c.features.results.find(result => result.id === admission.id);
        Object.assign(receipt, { phase: 'awaiting_interaction', state: 'pending-interaction' });
        c.changed();
      }
      return admission;
    };
    await f.publish('pty-1', true);
  });
  const trigger = quickField(page, 'Run Mode');
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await expect(composer(page)).toHaveAttribute('aria-label', 'Send response');
  await composer(page).fill('1');
  await send(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.length)).toBe(1);
  await expect(trigger).toHaveAccessibleName('Run Mode · Task Run');
  await expect(composer(page)).toBeFocused();
  await expect(page.locator('.runner-quick-settings')).toHaveAttribute('aria-busy', 'true');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get('pty-1').feature.config;
    const pending = c.requests.find(request => request.operation === 'session_config.confirm_reservation');
    if (pending?.reservation_consent !== undefined || pending?.plan_id !== 'c'.repeat(64) || pending.revision !== 'a'.repeat(64)
      || JSON.stringify(pending.desired) !== '{"run_mode":"issue-run"}' || f.commands.length)
      throw new Error('The confirmation did not retain exact plan evidence');
    const receipt = c.features.results.find(result => result.operation === pending.operation);
    c.pendingSettings = { ...pending.desired, root: 'C:/reserved' };
    f.observationReads.length = 0;
    const reservation = { run_id: 'run', action_id: 'action', reserved: pending.desired };
    c.actions = [{ ...reservation, kind: 'run_context_change', phase: 'pending', run_phase: 'bound',
      settings: c.pendingSettings, settlement: null }];
    Object.assign(receipt, { phase: 'completed', state: 'accepted', reply: { api_version: 1, atomic: false,
      apply_status: 'applied', outcome_unknown: false, current: c.current, pending_settings: c.pendingSettings,
      post_run_actions: c.actions, reserved_provider: null, reserved_account: null,
      results: [{ ...reservation, setting: 'run_mode', outcome: 'success', status: 'SUCCESS',
        reservation_outcome: 'registered' }] } });
    await f.publish('pty-1', true);
  });
  await expect(trigger).toHaveAttribute('aria-description', 'Reserved: Issue Run');
  await expect(quickField(page, 'Project / Target')).not.toHaveAttribute('aria-description');
  await quickField(page, 'Project / Target').click();
  await expect(quickMenu(page).getByText('Cancel reservation')).toHaveCount(0);
  await expect(quickMenu(page).locator('form')).toHaveCount(0);
  await expect(quickMenu(page).locator('[value="workspace"]')).toHaveAttribute('aria-disabled', 'false');
  await page.keyboard.press('Escape');
  await expect(page.locator('.runner-quick-settings')).toHaveAttribute('aria-busy', 'false');
  expect(await page.evaluate(() => window.__nativeFixture.observationReads)).toEqual([]);
  await trigger.click();
  await expect(quickMenu(page).getByText('Cancel reservation')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.quick-feedback')).toHaveCount(0);
  await expect(page.locator('.hub-activity')).toBeEmpty();
  const savedMode = () => page.evaluate(() => Object.values(
    JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1'))?.runnerSelections ?? {},
  )[0]?.runMode);
  expect(await savedMode()).toBeUndefined();
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
    c.current.run_mode = 'issue-run';
    c.pendingSettings = {};
    Object.assign(c.actions[0], { phase: 'completed', run_phase: 'released',
      settlement: { outcome: 'completed', evidence: 'CONFIG_SETTINGS_COMMITTED' } });
    s.control.observation.execution.owned_execution_alive = false;
    await f.publish('pty-1', true);
  });
  await expect(trigger).toHaveAccessibleName('Run Mode · Issue Run');
  await expect(page.locator('.quick-feedback')).toHaveCount(0);
  await expect(page.locator('.hub-activity')).toBeEmpty();
  await expect.poll(savedMode).toBe('issue-run');
});

test('Late settlement publication retires only the matched reservation failure', async ({ page }) => {
  await open(page, { quick: true });
  const publish = late => page.evaluate(async late => {
    const f = window.__nativeFixture, c = f.sessions.get('pty-1').feature.config;
    if (!late) {
      const configuration = c.configuration.bind(c);
      c.configuration = () => ({ ...configuration(), post_run_actions: c.actions });
      c.actions = [
        { run_id: 'run', action_id: 'account', kind: 'account_change', phase: 'failed',
          run_phase: 'released', terminal: true, settlement: { outcome: 'failed', evidence: 'ACCOUNT_FAILED' } },
        { run_id: 'run', action_id: 'provider', kind: 'provider_change', phase: 'failed',
          run_phase: 'released', terminal: true, settlement: { outcome: 'uncertain', evidence: 'PROVIDER_UNCONFIRMED' },
          presentation_disposition: 'runner_published' },
      ];
    } else c.actions[0].presentation_disposition = 'runner_published';
    await f.publish('pty-1', true);
  }, late);
  const notices = page.locator('.runner-output-diagnostic');
  const account = notices.filter({ hasText: 'ACCOUNT_FAILED' });
  const provider = notices.filter({ hasText: 'PROVIDER_UNCONFIRMED' });
  await publish(false);
  await expect(account).toBeVisible();
  await expect(provider).toBeVisible();
  await publish(true);
  await expect(account).toHaveCount(0);
  await expect(provider).toBeVisible();
  await expect(page.locator('.quick-feedback')).toHaveCount(0);
  await expect(page.locator('.hub-activity')).toBeEmpty();
});

test('Account reservation retains the current account until Runner switches it', async ({ page }) => {
  await open(page, { quick: true, startupConfig: { 'pty-1': { extraAccount: 'third' } } });
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.control.observation.execution.owned_execution_alive = true;
    Object.assign(s.feature.config, { reservationAvailable: true, reservedAccount: s.feature.config.accounts[1] });
    s.feature.config.availability.account = false;
    const config = s.feature.config, changed = config.changed;
    config.changed = () => {
      const result = config.features.results.findLast(r => r.operation === 'session_config.apply' && r.phase === 'completed');
      const step = result?.reply?.results[0];
      if (step?.setting === 'account' && step.reservation_changed && !step.presentation_disposition) {
        step.presentation_disposition = 'runner_published';
        f.emit('pty-1', step.reserved_account ? 'Account reservation registered.\r\n' : 'Account reservation cancelled.\r\n');
      }
      changed();
    };
    await f.publish('pty-1');
  });
  const trigger = quickField(page, 'Account');
  const menu = page.getByRole('dialog', { name: 'Account' });
  const pick = async name => { await trigger.click(); await menu.getByRole('button', { name, exact: true }).click(); };
  await trigger.click();
  await expect(menu.locator('.quick-heading')).toHaveText('Account');
  await expect(menu.getByRole('button', { name: 'first', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(menu.getByText('Cancel reservation')).toHaveCount(0);
  await menu.getByRole('button', { name: 'second Reserved', exact: true }).click();
  await pick('third');
  await expect(page.locator('.xterm-rows')).toContainText('Account reservation registered.');
  await pick('first');
  await expect(page.locator('.xterm-rows')).toContainText('Account reservation cancelled.');
  await expect(page.locator('.quick-feedback')).toHaveCount(0);
  await expect(page.locator('.hub-activity')).toBeEmpty();
  await pick('second');
  await expect(trigger).toHaveAccessibleName('Account · first');
  const savedAccounts = await page.evaluate(() => Object.values(
    JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1'))?.runnerSelections ?? {},
  ).map(settings => settings.accountIdentity?.profile_name));
  expect(savedAccounts).not.toContain('second');
  await trigger.click();
  await expect(menu.getByRole('button', { name: 'second Reserved', exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
    c.current.account = c.reservedAccount; c.reservedAccount = undefined; c.reservationAvailable = false;
    c.availability.account = true; s.control.observation.execution.owned_execution_alive = false;
    await f.publish('pty-1');
  });
  await expect(trigger).toHaveText('second');
  await expect(page.locator('.runner-quick-settings')).toHaveAttribute('aria-busy', 'false');
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  await expect(menu.locator('.quick-heading')).toHaveText('Account');
  await expect(menu.getByRole('button', { name: 'second', exact: true })).toHaveAttribute('aria-current', 'true');
  await expect(menu.getByText('Reserved', { exact: true })).toHaveCount(0);
  const receipts = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.features.results
    .filter(r => r.operation === 'session_config.apply').map(r => r.reply.results[0]));
  expect(receipts.map(r => [r.reserved_account?.profile_name ?? null, r.reservation_changed]))
    .toEqual([['second', false], ['third', true], [null, true], ['second', true]]);
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await quickField(page, '계정').click();
  await expect(page.getByRole('dialog', { name: '계정', exact: true }).locator('.quick-heading')).toHaveText('계정');
});

test('Stale Provider consent never retries or requests a terminal confirmation', async ({ page }) => {
  await open(page, { quick: true });
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    const cap = s.feature.features.sessionConfig;
    Object.assign(cap, { provider_reservation: true, reservation_consent: true, independent_quick_settings: true });
    cap.operations.push('session_config.reserve_provider');
    Object.assign(s.feature.config, { providerReservationAvailable: true, providerRejection: 'CONFIG_CONFIRMATION_STALE' });
    s.feature.config.availability.provider = false;
    await f.publish('pty-1', true);
  });
  await chooseQuick(page, 'Provider', 'Claude');
  const notice = page.locator('.runner-output-diagnostic');
  await expect(notice).toContainText('CONFIG_CONFIRMATION_STALE');
  await expect(notice).not.toContainText('/provider');
  await expect(quickField(page, 'Provider')).toHaveAccessibleName('Provider · Codex');
  const attempts = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(r => r.operation === 'session_config.reserve_provider'));
  expect(attempts).toHaveLength(1);
  expect(attempts[0].reservation_consent).toBe('d'.repeat(64));
});

test('Quick Settings reserve a Provider and its Account while keeping the effective session', async ({ page }) => {
  const startup = { extraAccount: { agent_id: 'claude', profile_name: 'destination' } };
  await open(page, { quick: true, destinationCatalogs: ['accounts', 'models'],
    startupConfig: { 'pty-1': startup, 'pty-2': startup, 'pty-3': startup } });
  await expectQuickChoice(page, 'Model', 'm2');
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  const tab = index => page.locator('.runner-row').nth(index).locator('.nav-row');
  await tab(0).click();
  const state = (changes) => page.evaluate(async changes => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
    if (changes === 'start') {
      for (const [id, session] of f.sessions) {
        const capability = session.feature.features.sessionConfig;
        Object.assign(capability, { provider_reservation: true, dependent_account_reservation: true, reservation_consent: true });
        capability.operations.push('session_config.reserve_provider');
        if (id !== 'pty-1') await f.publish(id, true);
      }
      Object.assign(c, { providerReservationAvailable: true, reservationAvailable: true, reservedAccount: c.accounts[1] });
      Object.assign(c.availability, { provider: false, account: false });
      s.control.observation.execution.owned_execution_alive = true;
    } else if (changes === 'settle') {
      c.current.account = c.reservedAccount;
      Object.assign(c, { reservedProvider: null, reservedAccount: null, providerReservationAvailable: false });
      Object.assign(c.availability, { provider: true, account: true });
      s.control.observation.execution.owned_execution_alive = false;
    }
    if (changes) await f.publish('pty-1', true);
    return { current: c.current, frozen: s.control.observation.selection, requests: c.requests,
      catalogs: [...f.sessions.values()].flatMap(session => session.feature.config.requests)
        .filter(request => request.operation === 'session_config.catalog'),
      reservations: c.features.results.filter(r => r.operation === 'session_config.reserve_provider').map(r => r.reply),
      preferences: JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1'))?.runnerSelections ?? {} };
  }, changes);
  const before = await state('start');
  const pick = async (field, name) => {
    const trigger = quickField(page, field);
    await trigger.click();
    await quickMenu(page).getByRole('button', { name, exact: true }).click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(quickField(page, 'Provider')).toBeEnabled();
    await expect(page.locator('.runner-quick-settings')).toHaveAttribute('aria-busy', 'false');
  };
  await pick('Provider', 'Claude');
  expect((await state()).requests.find(r => r.operation === 'session_config.reserve_provider')).toMatchObject({
    expected_agent_id: 'codex', agent_id: 'claude', reservation_consent: 'd'.repeat(64),
  });
  await expect(quickField(page, 'Provider')).toHaveAccessibleName('Provider · Codex');
  await quickField(page, 'Provider').click();
  await expect(quickMenu(page).getByRole('button', { name: 'Codex', exact: true })).toHaveAttribute('aria-current', 'true');
  await quickMenu(page).getByRole('button', { name: 'Claude Reserved', exact: true }).click();
  await quickField(page, 'Account').click();
  await expect(quickMenu(page).locator('.quick-heading')).toHaveText('Account');
  await expect(quickMenu(page).getByRole('button', { name: 'second', exact: true })).toHaveCount(0);
  await quickMenu(page).getByRole('button', { name: 'destination', exact: true }).click();
  await expect(quickField(page, 'Account')).toHaveAttribute('aria-expanded', 'false');
  await tab(1).click();
  await expect(quickField(page, 'Provider')).toHaveText('Codex');
  await expectQuickChoice(page, 'Account', 'second');
  await expectQuickChoice(page, 'Model', 'm2');
  await tab(0).click();
  await pick('Provider', 'Claude Reserved');
  await pick('Account', 'Unset');
  await expect(quickField(page, 'Provider')).toHaveAttribute('aria-description', 'Reserved: Claude');
  await expect(quickField(page, 'Account')).not.toHaveAttribute('aria-description');
  await pick('Account', 'destination');
  await pick('Provider', 'None');
  await expect(quickField(page, 'Account')).toBeEnabled();
  await pick('Provider', 'Codex');
  await quickField(page, 'Account').click();
  await expect(quickMenu(page).locator('.quick-heading')).toHaveText('Account');
  await expect(quickMenu(page).getByRole('button', { name: 'second', exact: true })).toBeVisible();
  await expect(quickMenu(page).getByText('Reserved', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await pick('Provider', 'Claude');
  await pick('Account', 'destination');
  await expectQuickChoice(page, 'Model', 'm2');
  const pending = await state();
  expect(pending.current).toEqual(before.current);
  expect(pending.frozen).toEqual(before.frozen);
  expect(pending.preferences).toEqual(before.preferences);
  expect(pending.reservations.map(r => [r.reservation_outcome, r.reserved_provider, r.reserved_account?.agent_id ?? null]))
    .toEqual([['registered', 'claude', null], ['unchanged', 'claude', null], ['unchanged', 'claude', 'claude'],
      ['replaced', 'none', null], ['cancelled', null, null], ['registered', 'claude', null]]);
  expect(pending.requests.filter(r => r.desired?.account === null).map(r => r.operation))
    .toEqual(['session_config.plan', 'session_config.apply']);
  expect(pending.requests.filter(r => r.operation === 'session_config.inspect' && r.account)).toEqual([]);
  expect(pending.catalogs).toContainEqual(expect.objectContaining({
    operation: 'session_config.catalog', account: { agent_id: 'claude', profile_name: 'destination' }, offset: 0,
  }));
  await state('settle');
  await expect(quickField(page, 'Provider')).toHaveText('Claude');
  await expect(quickField(page, 'Account')).toHaveText('destination');
  await expect.poll(async () => Object.values((await state()).preferences)[0]).toMatchObject({
    provider: 'claude', accountIdentity: { agent_id: 'claude', profile_name: 'destination' },
  });
});

test('terminal menus and nested Back use the same composer without structured responses', async ({ page }) => {
  await open(page, { quick: true, quickConfirm: true });
  const commands = ['/account', '/provider', '/run-mode', '/clear', '/queue'];
  const input = composer(page);
  for (const command of commands) {
    await input.fill(command);
    await send(page);
    const state = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').control.results[0]);
    await expect.poll(state).toMatchObject({ command, state: 'pending-interaction' });
    await expect(page.locator('.runner-quick-settings + .composer-area textarea[data-instruction]')).toBeEditable();
    await expect(page.locator('.quick-interaction, .quick-feedback')).toHaveCount(0);
    if (command === '/account') {
      await input.fill('1');
      await send(page);
      await expect(page.locator('.xterm-rows')).toContainText('Account details');
      await input.press('Escape');
      await expect(page.locator('.xterm-rows')).toContainText('Back to accounts');
      await expect.poll(state).toMatchObject({ command, state: 'pending-interaction' });
    }
    await input.press('Escape');
    await expect.poll(state).toMatchObject({ command, ownerStatus: 'CANCELLED' });
    await expect(input).toBeEditable();
  }
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(c => c.command))).toEqual(commands);
  expect(await page.evaluate(() => window.__nativeFixture.writes.length)).toBe(commands.length + 2);
});

test('Retained Account consent is carried once and stale evidence needs another decision', async ({ page }) => {
  await open(page, { quick: true });
  await composer(page).fill('preserved');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
    const operation = 'session_config.confirm_reservation';
    const capability = s.feature.features.sessionConfig;
    capability.operations.push(operation);
    Object.assign(capability, { reservation_consent: true, independent_quick_settings: true });
    c.reservationAvailable = true;
    c.holdOperation = operation;
    const previous = c.plan.bind(c);
    c.plan = desired => ({ ...previous(desired), changes: {}, plan_status: 'confirmation_required',
      required_confirmations: ['release_context_in_runner_terminal'],
      continuation: { operation, interaction_owner: 'runner_terminal' } });
    await f.publish('pty-1', true);
  });
  await quickField(page, 'Account').click();
  await expect(quickMenu(page)).toContainText('releases the current conversation');
  await quickMenu(page).getByRole('button', { name: 'second', exact: true }).click();
  const requests = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(r => r.operation === 'session_config.confirm_reservation'));
  const expected = [{ operation: 'session_config.confirm_reservation', api_version: 1,
    desired: { account: { agent_id: 'codex', profile_name: 'second' } },
    revision: 'a'.repeat(64), plan_id: 'c'.repeat(64), reservation_consent: 'c'.repeat(64) }];
  await expect.poll(requests).toEqual(expected);
  await expect(quickField(page, 'Account')).not.toHaveAttribute('aria-description', /Reserved/);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get('pty-1').feature.config;
    const { result } = c.pending.shift();
    const code = 'CONFIG_CONFIRMATION_STALE';
    Object.assign(result, { phase: 'completed', state: 'rejected', code, reply: {
      api_version: 1, atomic: false, apply_status: 'rejected', results: [], outcome_unknown: false, code } });
    await f.publish('pty-1', true);
  });
  await expect(page.locator('.runner-output-diagnostic')).toContainText('CONFIG_CONFIRMATION_STALE');
  await expect(composer(page)).toHaveValue('preserved');
  expect(await requests()).toEqual(expected);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
});

test('legacy Account consent remains available via a user-entered queue command', async ({ page }) => {
  await open(page, { quick: true, quickConfirm: true });
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get('pty-1').feature.config;
    c.reservationAvailable = true;
    c.planStatus = 'confirmation_required';
    await f.publish('pty-1');
  });
  await chooseQuick(page, 'Account', 'second');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('/queue');
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  await composer(page).fill('/queue');
  await send(page);
  await expect(page.locator('.xterm-rows')).toContainText('Current context will be released.');
  await composer(page).press('Escape');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').control.results[0]?.ownerStatus))
    .toBe('CANCELLED');
  await expect(quickField(page, 'Account')).not.toHaveAttribute('aria-description', /Reserved/);
});

for (const outcome of ['registered', 'declined', 'cancelled', 'stale', 'unknown', 'not-sent']) {
  test('active Account confirmation through the composer — ' + outcome, async ({ page }) => {
    await open(page, { quick: true });
    await composer(page).fill('Keep this instruction');
    await page.evaluate(async outcome => {
      const f = window.__nativeFixture, s = f.sessions.get('pty-1'), c = s.feature.config;
      const operation = 'session_config.confirm_reservation';
      s.control.observation.execution.owned_execution_alive = true;
      s.feature.features.sessionConfig.operations.push(operation);
      c.availability.account = false;
      c.reservationAvailable = true;
      c.holdOperation = operation;
      const plan = c.plan.bind(c);
      c.plan = desired => ({ ...plan(desired), plan_status: 'confirmation_required',
        required_confirmations: ['release_context_in_runner_terminal'],
        continuation: { operation, interaction_owner: 'runner_terminal' } });
      const submit = c.submit.bind(c);
      c.submit = async (session, request) => {
        if (request.operation !== operation) return submit(session, request);
        if (outcome === 'not-sent') return { state: 'not-sent', detail: 'Unavailable' };
        const admission = await submit(session, request);
        const receipt = c.features.results.find(r => r.id === admission.id);
        Object.assign(receipt, { phase: 'awaiting_interaction', state: 'pending-interaction' });
        f.emit(session, 'Switch to second after work? Release context.\r\n');
        c.changed();
        return admission;
      };
      await f.publish('pty-1', true);
    }, outcome);
    await chooseQuick(page, 'Account', 'second');
    const bar = page.locator('.runner-quick-settings');
    await expect(page.locator('.runner-quick-settings + .composer-area textarea[data-instruction]')).toHaveCount(1);
    await expect(bar.locator('button:not(.quick-grid button), input')).toHaveCount(0);
    if (outcome === 'not-sent') {
      await expect(page.locator('.runner-output-diagnostic')).toContainText('not sent');
      return;
    }
    await expect(composer(page)).toHaveValue('');
    await expect(page.locator('.xterm-rows')).toContainText('Switch to second after work? Release context.');
    await expect(bar).toHaveAttribute('aria-busy', 'true');
    const requests = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
      .filter(r => !['session_config.inspect', 'session_config.providers'].includes(r.operation)));
    const desired = { account: { agent_id: 'codex', profile_name: 'second' } };
    const pair = [{ operation: 'session_config.plan', api_version: 1, desired },
      { operation: 'session_config.confirm_reservation', api_version: 1, desired,
        revision: 'a'.repeat(64), plan_id: 'c'.repeat(64) }];
    expect(await requests()).toEqual(pair);
    if (outcome === 'stale') await page.evaluate(async () => {
      const f = window.__nativeFixture;
      f.sessions.get('pty-1').control.observation.execution.owned_execution_alive = false;
      await f.publish('pty-1', true);
    });
    const cancel = outcome === 'cancelled';
    if (!cancel) await composer(page).fill(outcome === 'declined' ? '2' : '1');
    await composer(page).press(cancel ? 'Escape' : 'Enter');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.map(w =>
      new TextDecoder().decode(new Uint8Array(w.bytes))))).toEqual([cancel ? '\x1b[27;0;27;1;0;1_'
        : outcome === 'declined' ? '\x1b[0;0;50;1;0;1_' : '\x1b[0;0;49;1;0;1_']);
    await expect(bar).toHaveAttribute('aria-busy', 'true');
    await page.evaluate(async outcome => {
      const f = window.__nativeFixture, c = f.sessions.get('pty-1').feature.config;
      if (outcome === 'registered') c.complete();
      else {
        const { result } = c.pending.shift();
        const code = { declined: 'CONFIG_CONFIRMATION_DECLINED', cancelled: 'CONFIG_CANCELLED',
          stale: 'CONFIG_CONFIRMATION_STALE', unknown: 'CONNECTION_LOST' }[outcome];
        Object.assign(result, { phase: 'completed', state: outcome === 'unknown' ? 'outcome-unknown' : 'rejected', code,
          reply: outcome === 'unknown' ? undefined : { api_version: 1, atomic: false,
            apply_status: outcome === 'cancelled' ? 'cancelled' : 'rejected', results: [], outcome_unknown: false, code } });
      }
      await f.publish('pty-1', true);
    }, outcome);
    await expect(composer(page)).toHaveValue('Keep this instruction');
    await expect(bar).toHaveAttribute('aria-busy', 'false');
    await expect(quickField(page, 'Account')).toHaveAccessibleName('Account · first');
    if (outcome === 'registered') {
      await expect(quickField(page, 'Account')).toHaveAttribute('aria-description', /Reserved: second/);
      await page.evaluate(async () => {
        const f = window.__nativeFixture, c = f.sessions.get('pty-1').feature.config;
        c.current.account = c.reservedAccount;
        c.reservedAccount = undefined;
        await f.publish('pty-1', true);
      });
      await expect(quickField(page, 'Account')).toHaveAccessibleName('Account · second');
    } else await expect(quickField(page, 'Account')).not.toHaveAttribute('aria-description', /Reserved/);
    if (outcome === 'stale') await expect(page.locator('.runner-output-diagnostic')).toContainText('CONFIG_CONFIRMATION_STALE');
    if (outcome === 'unknown') await expect(page.locator('.runner-output-diagnostic')).toContainText(/unconfirmed|unknown|unreadable|could not verify/i);
    expect(await requests()).toEqual(pair);
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  });
}

for (const fault of ['invalid', 'confirmation_required', 'unknown-config', 'root', 'unsupported']) {
  test('Runner Quick Settings keep the draft and surface ' + fault, async ({ page }) => {
    await open(page, { quick: fault === 'root' });
    await page.evaluate(async fault => {
      const config = window.__nativeFixture.sessions.get('pty-1').feature.config;
      if (['invalid', 'confirmation_required'].includes(fault)) config.planStatus = fault;
      if (fault === 'root') {
        Object.assign(config.current, { run_mode: 'direct-run', root: '/original' });
        config.planStatus = 'invalid';
        await window.__nativeFixture.publish('pty-1', true);
      }
      if (fault === 'unknown-config') config.applyOutcome = 'unknown';
      if (fault === 'unsupported') {
        config.features.sessionConfig.operations = config.features.sessionConfig.operations.filter(op => op !== 'session_config.inspect');
        await window.__nativeFixture.publish('pty-1', true);
      }
    }, fault);
    await composer(page).fill('keep me');
    if (fault === 'root') {
      const field = quickField(page, 'Direct / Pure Direct Root');
      await field.click();
      await setQuickRoot(page, 'relative');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
        .findLast(r => r.operation.endsWith('.plan'))?.desired)).toEqual({ root: 'relative' });
      await expect(quickField(page, 'Run Mode')).toHaveText('Direct Run');
      await expect(field).toHaveText('/original');
    } else if (fault === 'unsupported') {
      await expect(quickField(page, 'Model')).toBeEnabled();
      await quickField(page, 'Model').click();
      await expect(quickMenu(page)).toBeVisible();
    } else {
      await chooseQuick(page, 'Run Mode', 'Issue Run');
    }
    await expect(composer(page)).toHaveValue('keep me');
    if (fault === 'confirmation_required')
      await expect(page.locator('.runner-output-diagnostic')).toContainText('/clear');
    if (['invalid', 'confirmation_required', 'root', 'unsupported'].includes(fault))
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
        .filter(r => r.operation.endsWith('.apply')))).toEqual([]);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
      .filter(r => r.operation !== 'work.list'))).toEqual([]);
  });
}

for (const mode of ['rejected', 'unknown']) {
  test('session submission retains ' + mode + ' without replay and reconciles late start', async ({ page }) => {
    await open(page, { workMode: mode });
    const { session: id } = await mountedRunner(testBrowser(page, expect), 'identity');
    const original = 'Task: Fix the login error\nOwner: body\nReasoning: HIGH\n';
    await composer(page).fill(original); await send(page);
    await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ state: mode === 'rejected' ? 'rejected' : 'unknown' })]));
    await expect(composer(page)).toHaveValue('');
    if (mode === 'unknown') {
      await expect(composer(page)).toBeEditable();
      await composer(page).fill('Independent draft');
      await page.evaluate(id => { const f = window.__nativeFixture.sessions.get(id).feature; f.mode = 'started'; }, id);
      // Canonical Work observation reconciles late starts without a manual refresh action.
      await expect(composer(page)).toHaveValue('Independent draft');
    }
    expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests.filter(r => r.operation === 'work.submit'), id)).toHaveLength(1);
  });
}

test('session submission waits for explicit settings to release the attachment owner', async ({ page }) => {
  await open(page, { quick: true });
  const { session } = await mountedRunner(testBrowser(page, expect), 'identity');
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.config.holdOperation = 'session_config.apply'; }, session);
  await chooseQuick(page, 'Model', 'm2');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.features.results
    .some(r => r.operation === 'session_config.apply' && r.state === 'queued'), session)).toBe(true);
  const original = '  precise instruction\n안녕 🌍  ';
  await composer(page).fill(original);
  await send(page);
  await composer(page).fill('new draft');
  const deliveries = () => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .filter(r => r.operation === 'work.submit').map(r => r.instruction), session);
  expect(await deliveries()).toEqual([]);
  await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.config.complete(), session);
  await expect.poll(deliveries).toEqual([original]);
  await expect(composer(page)).toHaveValue('new draft');
});

test('session submission fences late configuration after owning process exit', async ({ page }) => {
  await open(page);
  const { session: id } = await mountedRunner(testBrowser(page, expect), 'identity');
  await page.evaluate(id => { window.__nativeFixture.sessions.get(id).feature.config.holdOperation = 'session_config.apply'; }, id);
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.features.results
    .some(r => r.operation === 'session_config.apply' && r.state === 'queued'), id)).toBe(true);
  await composer(page).fill('never replay'); await send(page);
  await expect(composer(page)).toHaveValue('');
  await page.evaluate(id => { const n = window.__nativeFixture; n.exit(id, 0, n.sessions.get(id).control); }, id);
  await expect(composer(page)).toBeDisabled();
  await expect(page.getByText('Process exited (0)', { exact: true })).toHaveCount(0);
  await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.config.complete(), id);
  await expect(composer(page)).toHaveValue('');
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests.filter(r => r.operation !== 'work.list'), id)).toEqual([]);
});

test('session foreground ownership delivers the answer via PTY without queuing Work', async ({ page }) => {
  await open(page);
  await composer(page).fill('foreground answer');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').control.observation.attention.foreground_interaction_active = true;
    await fixture.publish('pty-1');
  });
  const before = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests.length);
  await expect(composer(page)).toBeEditable();
  await send(page);
  await expect(composer(page)).toHaveValue('');
  await composer(page).fill('New draft after the foreground answer');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests.length)).toBe(before);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation !== 'work.list'))).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests)).toEqual([]);
  const writes = () => page.evaluate(() => window.__nativeFixture.writes.map(({ id, bytes }) =>
    [id, new TextDecoder().decode(Uint8Array.from(bytes))]));
  await expect.poll(writes).toEqual([['pty-1', '\x1b[200~foreground answer\x1b[201~']]);
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').control.observation.attention.foreground_interaction_active = false;
    await fixture.publish('pty-1');
  });
  await expect(composer(page)).toHaveValue('New draft after the foreground answer');
  await send(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit').map(r => r.instruction))).toEqual(['New draft after the foreground answer']);
  expect(await writes()).toEqual([['pty-1', '\x1b[200~foreground answer\x1b[201~']]);
});

test('session fresh submission checks inventory and sends the registered reference once', async ({ page }) => {
  await open(page, { clipboard: true });
  await drop(page, ['/fixture/image.png']);
  await expect(page.locator('.attachment-chip')).toContainText('image.png');
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r => r.request.operation === 'references.register'))).toEqual([]);
  await composer(page).fill('with reference'); await send(page);
  await expect(composer(page)).toHaveValue('', { timeout: 30000 });
  const registration = await page.evaluate(() => {
    const s = window.__nativeFixture.sessions.get('pty-1');
    return { receipts: s.control.references.results.filter(r => r.state === 'registered'), inventory: s.items };
  });
  expect(registration.receipts).toHaveLength(1); expect(registration.inventory).toHaveLength(1);
  expect(registration.receipts[0].registrationStatus).toBe('registered');
  expect(registration.inventory[0].reference_id).toBe(registration.receipts[0].reference.reference_id);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit').map(r => r.reference_ids))).toEqual([[registration.inventory[0].reference_id]]);
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r => r.request.operation === 'references.list').length)).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
});
