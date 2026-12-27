import { quickField, chooseQuick, setQuickRoot } from './quick-settings-actions.mjs';
import { drop } from './composer-drop.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';

useRunnerTestSettings();

async function publishIssueExecution(page, issueRunId = 'issue-fixture') {
  await page.evaluate(async issue_run_id => {
    const { control } = window.__nativeFixture.sessions.get('pty-1');
    control.observation.issue_run_execution = { schema_version: 'issue-run-execution-v1',
      status: 'running', issue_run_id, state_revision: 2,
      interpreter: { invocation_id: 'interpreter-1', launch_generation: 1,
        thread_id: 'thread-1', turn_id: 'turn-1', instance_id: 'instance-1' } };
    await window.__nativeFixture.publish('pty-1');
  }, issueRunId);
}

async function feedback(page, tab, key) {
  if (!tab) await home(page);
  await expect.poll(() => input(page).evaluate((element, tab) => {
    let fiber = element[Object.keys(element).find(key => key.startsWith('__reactFiber$'))];
    for (; fiber; fiber = fiber.return) {
      const props = fiber.memoizedProps;
      if (tab && props?.session) return [props.session.control.brief.detail?.key, props.session.view.detail?.key];
      if (!tab && props?.entry) return [props.entry.detail?.key, props.entry.detail?.values?.status?.key];
    }
    return [];
  }, tab), { timeout: 35000 }).toContain(key);
}

const input = page => page.locator('.composer-area textarea[data-instruction]');

const home = page => page.getByRole('button', { name: 'Single Entry', exact: true }).click();

async function expectKeyboardDelivery(page, body, instruction, priorApplies) {
  const actual = await page.evaluate(priorApplies => {
    const fixture = window.__nativeFixture, { feature, run, briefRequests } = fixture.sessions.get('pty-1');
    return { briefRequests, run: run.requests.filter(r => r.operation === 'run.invoke'),
      work: feature.requests.filter(r => r.operation === 'work.submit'),
      apply: feature.config.requests.filter(r => r.operation === 'session_config.apply').slice(priorApplies),
      target: feature.config.current.target, mode: feature.work.run_mode,
      commands: fixture.commands, writes: fixture.writes };
  }, priorApplies);
  expect(actual).toMatchObject({ briefRequests: [{ operation: 'brief.stage', api_version: 1, body }],
    run: [{ operation: 'run.invoke', api_version: 1 }], work: [{ instruction }],
    mode: 'issue-run', target: 'workspace', apply: [], commands: [], writes: [] });
}

async function ready(page, tab, options = {}) {
  await transport(page, undefined, { auto: true, work: true, brief: 'accepted',
    ...(!tab && { startupConfig: { 'pty-1': { current: { run_mode: 'issue-run' } } } }), ...options });
  await configure(page);
  if (!tab) {
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    return;
  }
  await create(page);
  const mode = quickField(page, 'Run Mode');
  await mode.focus();
  await expect(mode).toBeEnabled();
  await chooseQuick(page, 'Run Mode', 'Issue Run');
}

test('Runner keyboard submission follows a confirmed same-session IssueRun change', async ({ page }) => {
  await ready(page, true, { runResult: 'pending' });
  const mode = quickField(page, 'Run Mode');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const priorApplies = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(r => r.operation === 'session_config.apply').length);
  const body = '  Same session 한글\n  exact Brief  ';
  await input(page).fill(body);
  await drop(page, ['/fixture/original.png']);
  const refreshCount = await page.evaluate(async () => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    session.control.unverified = true;
    await fixture.publish('pty-1');
    session.feature.config.current.run_mode = 'issue-run';
    session.control.unverified = false;
    return fixture.observationReads.length;
  });
  await expect(mode).toHaveText('Task Run');
  await input(page).press('Control+Enter');
  await expect(input(page)).toHaveValue(body);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
  await page.evaluate(() => window.__nativeFixture.publish('pty-1'));
  await expect(mode).toHaveText('Issue Run');
  await input(page).press('Control+Enter');
  await feedback(page, true, 'brief.pending');
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'waiting for committed' })).toHaveCount(0);
  await expect(page.locator('.hub-activity')).toBeEmpty();
  await expect(input(page)).toHaveAccessibleName('Brief');
  expect(await page.evaluate(() => window.__nativeFixture.observationReads.length)).toBe(refreshCount);
  await expect(input(page)).toHaveValue('');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  const instruction = '  Exact Discussion\n  body  ';
  await input(page).fill(instruction);
  await drop(page, ['/fixture/next.txt']);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').run.mode = 'started'; });
  await feedback(page, true, 'brief.requested');
  await expect(input(page)).toHaveValue(instruction);
  await expect(page.locator('.attachment-chip .attachment-open')).toHaveAttribute('title', '/fixture/next.txt');
  await page.evaluate(() => {
    const session = window.__nativeFixture.sessions.get('pty-1');
    if (session.items.length !== 1) throw new Error('The started Runner must still own the registered attachment.');
    session.items = [];
  });
  await input(page).press('Enter');
  await expect(input(page)).toHaveValue('');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit').length)).toBe(1);
  await expectKeyboardDelivery(page, body, instruction, priorApplies);
});

test('Runner keyboard submission forwards Task Run text with an unset Target and supports Undo', async ({ page }) => {
  await ready(page, true, { workMode: 'rejected-before-work' });
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const id = (await page.locator('.xterm-rows').innerText()).match(/pty-\d+/)[0];
  const publishTarget = target => page.evaluate(async ({ target, id }) => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get(id).feature.config.current.target = target;
    await fixture.publish(id);
  }, { target, id });
  await publishTarget('project:Exact');
  await expect(quickField(page, 'Project / Target')).toHaveText('Exact');
  await publishTarget('');
  await expect(quickField(page, 'Project / Target')).toHaveText('—');
  const applyCount = () => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.config.requests
    .filter(r => r.operation === 'session_config.apply').length, id);
  const priorApplies = await applyCount();
  await input(page).fill('Requires a Target');
  await input(page).press('Enter');
  await expect(page.locator('.runner-output-diagnostic')).toContainText('FIXTURE_TARGET_REQUIRED');
  await expect(input(page)).toHaveValue('');
  await input(page).press('Control+z');
  await expect(input(page)).toHaveValue('Requires a Target');
  expect(await page.evaluate(id => {
    const { feature, briefRequests, run } = window.__nativeFixture.sessions.get(id);
    return [feature.config.current.target, feature.requests.filter(r => r.operation === 'work.submit'),
      briefRequests ?? [], run.requests];
  }, id)).toEqual(['', [{ operation: 'work.submit', api_version: 1, instruction: 'Requires a Target' }], [], []]);
  expect(await applyCount()).toBe(priorApplies);
});

test('Runner keyboard submission sends unchanged text even when a Target is bound', async ({ page }) => {
  await ready(page, true);
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const applies = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(r => r.operation === 'session_config.apply').length);
  const priorApplies = await applies();
  const instruction = '  Use the existing Target\n    안녕 🌍 !@#$%^&*()\t \n';
  await input(page).fill(instruction);
  await input(page).press('Enter');
  await expect(input(page)).toHaveValue('');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation === 'work.submit'))).toMatchObject([
    { instruction },
  ]);
  expect(await applies()).toBe(priorApplies);
});

for (const state of ['accepted', 'rejected']) test('Brief Run Single Entry settles a late stage ' + state, async ({ page }) => {
  await ready(page, false, { brief: 'unknown' });
  await input(page).fill('Delayed staging');
  await input(page).press('Control+Enter');
  await feedback(page, false, 'brief.stageUnknown');
  await expect(page.locator('.entry-recovery')).toHaveCount(0);
  await input(page).fill('Later draft');
  await page.evaluate(async state => {
    const f = window.__nativeFixture;
    const stage = f.sessions.get('pty-1').feature.features.results.find(r => r.operation === 'brief.stage');
    stage.state = state;
    stage.reply.outcome_unknown = false;
    stage.reply.staging_status = state === 'accepted' ? 'staged' : 'not_staged';
    await f.publish('pty-1');
  }, state);
  await feedback(page, false, state === 'accepted' ? 'recovery.staged' : 'brief.stageRejected');
  await expect(input(page)).toHaveValue('Later draft');
  await expect(page.locator('.recovery-row')).toHaveCount(state === 'rejected' ? 1 : 0);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests.length)).toBe(1);
});

test('Brief Run Single Entry retains staging when invocation is not sent', async ({ page }) => {
  await ready(page, false);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => {
      if (command === 'runner_feature' && args.request.request?.operation === 'run.invoke')
        return Promise.resolve({ state: 'not-sent', detail: 'fixture blocked invocation' });
      return invoke(command, args);
    };
  });
  await input(page).fill('Keep this stage');
  await input(page).press('Control+Enter');
  await feedback(page, false, 'recovery.staged');
  await expect(page.locator('.hub-activity')).toContainText('Brief staged. Run was not sent');
  await expect(page.locator('.hub-activity')).toContainText('fixture blocked invocation');
  await expect(page.locator('.entry-recovery')).toHaveCount(0);
  await expect(input(page)).toHaveValue('');
  expect(await page.evaluate(() => {
    const session = window.__nativeFixture.sessions.get('pty-1');
    return [session.briefRequests.length, session.run.requests.length];
  })).toEqual([1, 0]);
});

test('Brief Run Single Entry retires only its original attachments on late initiation', async ({ page }) => {
  await ready(page, false, { runResult: 'pending' });
  await chooseQuick(page, 'Run Mode', 'Direct Run');
  await quickField(page, 'Direct / Pure Direct Root').click();
  await setQuickRoot(page, '/fixture/folder');
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await page.clock.install();
  await drop(page, ['/fixture/original.png']);
  const body = 'Late start 한글 🌍\n  original Brief  ';
  await input(page).fill(body); await input(page).press('Control+Enter');
  await feedback(page, false, 'brief.pending');
  const activity = page.locator('.hub-activity');
  await expect(activity).toBeEmpty();
  await page.clock.fastForward(66000);
  await feedback(page, false, 'brief.runUnknown');
  await expect(activity).toContainText('Run initiation unconfirmed');
  await expect(input(page)).toBeEditable();
  await input(page).fill('Independent draft'); await drop(page, ['/fixture/new.png']);
  const readDelivery = () => page.evaluate(() => {
    const session = window.__nativeFixture.sessions.get('pty-1');
    return { requests: session.run.requests, staged: session.briefRequests,
      ids: session.items.map(item => item.reference_id) };
  });
  const original = await readDelivery();
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
    .filter(r => r.operation === 'session_config.apply').map(r => r.desired)))
    .toEqual([{ run_mode: 'issue-run', target: 'project:Exact' }]);
  expect(original.ids).toHaveLength(1);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').run.mode = 'crossed'; });
  await feedback(page, false, 'brief.runUnknown');
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').run.mode = 'started'; });
  await feedback(page, false, 'brief.requested');
  await expect(activity).toBeEmpty();
  expect(await readDelivery()).toEqual(original);
  expect(original.staged).toEqual([{ operation: 'brief.stage', api_version: 1, body }]);
  expect(original.requests).toEqual([{ operation: 'run.invoke', api_version: 1 }]);
  await expect(input(page)).toHaveValue('Independent draft');
  await expect(page.locator('.attachment-chip .attachment-open')).toHaveAttribute('title', '/fixture/new.png');
});

for (const tab of [false, true]) {
  const path = tab ? 'Runner tab' : 'Single Entry';
  test(`unified composer ${path} has one input and empty Ctrl+Enter has no effects`, async ({ page }) => {
    await ready(page, tab);
    await expect(page.locator('.composer-area textarea')).toHaveCount(1);
    await input(page).press('Control+Enter');
    expect(await page.evaluate(() => {
      const s = window.__nativeFixture.sessions.get('pty-1');
      return { staging: s.briefRequests ?? [], run: s.run.requests };
    })).toEqual({ staging: [], run: [] });
    await expect(page.locator('.output-label, .composer-note, .control-status')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Release unsent assignment' })).toHaveCount(0);
  });
  const bodies = [['Korean', '과검증 과설계에 주의해']];
  if (tab) bodies.push(['above the typed slash limit', '/run ' + '한글 '.repeat(600)]);
  for (const [label, body] of bodies) {
    test(`Brief Run ${path} stages exact unified instructions (${label})`, async ({ page }) => {
      await ready(page, tab, body ? {} : { brief: 'unsupported' });
      const text = body;
      await input(page).fill(body);
      const run = input(page);
      await run.press('Control+Enter');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
        .filter(r => r.operation === 'run.invoke')), { timeout: 35000 }).toEqual([{ operation: 'run.invoke', api_version: 1 }]);
      if (!tab) {
        await page.keyboard.press('Control+0');
        await publishIssueExecution(page);
      }
      await expect(input(page)).toHaveValue(''); await expect(run).toHaveValue('');
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests ?? []))
        .toEqual(body ? [{ operation: 'brief.stage', api_version: 1, body }] : []);
    });
  }
  for (const body of ['Brief without work submission']) {
    test(`Brief Run ${path} without work.submit ${body ? 'with Brief' : 'Run only'}`, async ({ page }) => {
      await ready(page, tab, { workOperations: ['work.list', 'work.observe', 'work.status'], runResult: 'pending',
        ...(body ? {} : { brief: 'unsupported' }) });
      const run = input(page);
      await input(page).fill(body); await run.press('Control+Enter');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
        .filter(r => r.operation === 'run.invoke').length), { timeout: 35000 }).toBe(1);
      if (!tab) await page.keyboard.press('Control+0');
      await expect(input(page)).toBeEditable(); await expect(run).toHaveValue('');
      await page.keyboard.press('Control+Enter');
      await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').run.mode = 'started'; });
      await feedback(page, tab, 'brief.requested');
      if (!tab) await publishIssueExecution(page);
      await expect(input(page)).toHaveValue(''); await expect(run).toHaveValue('');
      await expect(input(page)).toBeEnabled();
      const evidence = await page.evaluate(() => {
        const n = window.__nativeFixture, s = n.sessions.get('pty-1');
        return { runs: s.run.requests, staging: s.briefRequests ?? [], work: s.feature.requests,
          mode: s.feature.config.current.run_mode, writes: n.writes, commands: n.commands };
      });
      expect(evidence.runs.filter(r => r.operation === 'run.invoke'))
        .toEqual([{ operation: 'run.invoke', api_version: 1 }]);
      expect(evidence.runs.filter(r => r.operation === 'run.status')).toHaveLength(0);
      expect(evidence.staging).toEqual(body ? [{ operation: 'brief.stage', api_version: 1, body }] : []);
      expect(evidence.mode).toBe('issue-run');
      expect(evidence.work.filter(r => r.operation === 'work.submit')).toEqual([]);
      expect(evidence.writes).toEqual([]); expect(evidence.commands).toEqual([]);
      await expect(quickField(page, 'Run Mode')).toBeEnabled({ timeout: 35000 });
      await input(page).fill('ordinary Send remains unavailable'); await input(page).press('Enter');
      if (!tab) await page.keyboard.press('Control+0');
      if (tab) await expect(page.locator('.runner-output-diagnostic')).toContainText('Work is unavailable');
      else await feedback(page, tab, 'runtime.entry.unsent');
      await expect(input(page)).toHaveValue('');
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
        .filter(r => r.operation === 'work.submit'))).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
        .filter(r => r.operation === 'run.invoke'))).toHaveLength(1);
      expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
    });
  }
  for (const runResult of ['invoke-only', 'status-only']) for (const body of ['retained Brief']) {
    test(`Brief Run ${path} ${runResult} ${body ? 'with Brief' : 'Run only'} leaves ordinary work usable`, async ({ page }) => {
      await ready(page, tab, { runResult });
      const run = input(page);
      await input(page).fill(body); await run.press('Control+Enter');
      if (!tab) await page.keyboard.press('Control+0');
      await feedback(page, tab, 'brief.unavailable');
      await expect(input(page)).toHaveValue(''); await expect(run).toHaveValue('');
      if (!tab) {
        await page.getByRole('button', { name: 'Verified idle Runner 1', exact: true }).click();
      }
      await expect(input(page)).toBeEnabled({ timeout: 35000 });
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests ?? [])).toEqual([]);
      const mode = quickField(page, 'Run Mode');
      await expect(mode).toBeEnabled({ timeout: 35000 }); await chooseQuick(page, 'Run Mode', 'Task Run');
      await input(page).fill('ordinary work after unsupported Run'); await input(page).press('Enter');
      await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
        .filter(r => r.operation === 'work.submit'))).toMatchObject([
        { instruction: 'ordinary work after unsupported Run' },
      ]);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.current.run_mode)).toBe('task-run');
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests ?? [])).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
    });
  }
  test(`Brief Run ${path} preserves exact multiline body and waits for committed start`, async ({ page }, info) => {
    await ready(page, tab, { runResult: 'pending' });
    const body = '  한글 🌍\n    indented\t \n/run remains Brief text  \n\n';
    await input(page).fill(body); await input(page).focus();
    await page.keyboard.down('Control'); await page.keyboard.down('Enter'); await page.keyboard.down('Enter');
    await page.keyboard.up('Enter'); await page.keyboard.up('Control');
    if (!tab) await page.keyboard.press('Control+0');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
      .filter(r => r.operation === 'run.invoke').length), { timeout: 35000 }).toBe(1);
    await expect(input(page)).toBeEditable();
    await expect(input(page)).toHaveValue('');
    await feedback(page, tab, 'brief.pending');
    const original = await page.evaluate(() => {
      const n = window.__nativeFixture, s = n.sessions.get('pty-1');
      return { body: s.briefRequests, commands: n.commands, run: s.run.requests, work: s.feature.requests, writes: n.writes, mode: s.feature.config.current.run_mode };
    });
    expect(original.body).toEqual([{ operation: 'brief.stage', api_version: 1, body }]);
    expect(original.commands).toEqual([]);
    expect(original.run.filter(r => r.operation === 'run.invoke')).toEqual([{ operation: 'run.invoke', api_version: 1 }]);
    expect(original.run.filter(r => r.operation === 'run.status')).toHaveLength(0);
    expect(original.mode).toBe('issue-run');
    expect(original.work.filter(r => r.operation === 'work.submit')).toEqual([]); expect(original.writes).toEqual([]);
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').run.mode = 'started'; });
    await feedback(page, tab, 'brief.requested');
    await expect(input(page)).toHaveValue('');
    await expect(input(page)).toBeEnabled();
    await info.attach('brief-run-confirmed', { body: await page.screenshot(), contentType: 'image/png' });
    await page.clock.install();
    for (const lifecycle of ['WAITING_FOR_HUMAN', 'PAUSED', 'RUNNING', 'FAILED']) {
      await page.evaluate(lifecycle => {
        const s = window.__nativeFixture.sessions.get('pty-1');
        Object.assign(s.control.observation.execution, { lifecycle_state: lifecycle,
          owned_execution_alive: lifecycle !== 'FAILED', workflow_kind: 'issue-run' });
        Object.assign(s.control.observation.attention, { foreground_interaction_active: lifecycle === 'WAITING_FOR_HUMAN',
          suspension_status: lifecycle === 'PAUSED' ? 'paused' : 'inactive' });
      }, lifecycle);
      await page.clock.runFor(70000);
      await expect(input(page)).toHaveValue('');
      await feedback(page, tab, 'brief.requested');
    }
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests.filter(r => r.operation === 'run.invoke'))).toHaveLength(1);
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  });
  for (const brief of ['rejected', 'unknown', 'unsupported', 'malformed', 'crossed', 'disconnected']) {
    test(`Brief Run ${path} never runs after ${brief} staging`, async ({ page }) => {
      await ready(page, tab, { brief });
      await input(page).fill('  retained 한글\ntrailing  \n'); await input(page).press('Control+Enter');
      if (!tab) await page.keyboard.press('Control+0');
      const label = brief === 'rejected' ? 'brief.stageRejected' : brief === 'unsupported' ? 'brief.unavailable' : 'brief.stageUnknown';
      await feedback(page, tab, label);
      if (!tab) await page.keyboard.press('Control+0');
      await expect(input(page)).toHaveValue('');
      if (!['rejected', 'unsupported'].includes(brief)) await page.keyboard.press('Control+Enter');
      expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
      const requests = await page.evaluate(() => {
        const sessions = [...window.__nativeFixture.sessions.values()];
        return { runs: sessions.flatMap(session => session.run?.requests ?? []),
          briefs: sessions.flatMap(session => session.briefRequests ?? []) };
      });
      expect(requests.runs).toEqual([]);
      expect(requests.briefs).toHaveLength(brief === 'unsupported' ? 0 : 1);
      if (!tab) {
        const recover = page.getByRole('button', { name: 'Recover draft' });
        if (['rejected', 'unsupported'].includes(brief)) {
          await recover.click();
          await expect(input(page)).toHaveValue('  retained 한글\ntrailing  \n');
        } else await expect(recover).toHaveCount(0);
      }
      expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
    });
  }
  test(`Brief Run ${path} keeps staged Brief when Run is rejected`, async ({ page }) => {
    await ready(page, tab, { runResult: 'rejected' });
    await input(page).fill('staged draft'); await input(page).press('Control+Enter');
    if (!tab) await page.keyboard.press('Control+0');
    await feedback(page, tab, 'brief.runRejected');
    if (!tab) await page.keyboard.press('Control+0');
    await expect(input(page)).toHaveValue('');
    await page.keyboard.press('Control+Enter');
    const runs = () => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(s => s.run?.requests ?? []).filter(r => r.operation === 'run.invoke'));
    const staged = () => page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.briefRequests ?? []));
    expect(await runs()).toHaveLength(1);
    expect(await staged()).toHaveLength(1);
    await expect(page.locator('.entry-recovery')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Restore failed draft|실패한 초안 복원/ })).toHaveCount(0);
    await input(page).press('Control+z');
    await expect(input(page)).toHaveValue('staged draft');
    await input(page).press('Control+y');
    await expect(input(page)).toHaveValue('');
    if (tab) {
      await input(page).fill('/run'); await input(page).press('Enter');
      await expect.poll(runs).toEqual([
        { operation: 'run.invoke', api_version: 1 }, { operation: 'run.invoke', api_version: 1 },
      ]);
      expect(await staged()).toHaveLength(1);
    }
  });
  test(`composer Enter ${path} shares Send and preserves editing composition and mode guards`, async ({ page }) => {
    await ready(page, tab);
    if (tab) await chooseQuick(page, 'Run Mode', 'Task Run');
    else await chooseQuick(page, 'Run Mode', '—');
    await input(page).fill('first'); await input(page).press('Shift+Enter');
    await page.keyboard.type('second'); await expect(input(page)).toHaveValue('first\nsecond');
    await input(page).press('Home'); await expect(input(page)).toBeFocused();
    await input(page).press('Control+Enter'); await expect(input(page)).toHaveValue('first\nsecond');
    await input(page).evaluate(node => {
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true }));
    });
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit'))).toEqual([]);
    await input(page).press('Enter');
    await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit')))
      .toMatchObject([{ instruction: 'first\nsecond' }]);
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
    if (!tab) await page.keyboard.press('Control+0');
  });
  for (const [runResult, label] of [['human', 'brief.attention'], ['paused', 'brief.attention'],
    ['not-started', 'brief.notStarted'], ['returned', 'brief.ownerReturned'],
    ['malformed', 'brief.runUnknown'], ['crossed', 'brief.runUnknown'], ['lost-admission', 'brief.runUnknown'],
    ['unsupported', 'brief.unavailable']]) {
    test(`Brief Run ${path} retains ownership after ${runResult}`, async ({ page }) => {
      await ready(page, tab, { runResult });
      const waitsForCorrelatedStart = runResult === 'malformed' || runResult === 'crossed';
      if (waitsForCorrelatedStart) await page.clock.install();
      await input(page).fill('retained invocation'); await input(page).press('Control+Enter');
      if (!tab) await page.keyboard.press('Control+0');
      if (waitsForCorrelatedStart) {
        await feedback(page, tab, 'brief.pending');
        await page.clock.fastForward(66000);
      }
      await feedback(page, tab, label);
      await expect(input(page)).toHaveValue('');
      if (runResult === 'lost-admission' && !tab)
        await expect(page.locator('.hub-activity')).toContainText('Run admission receipt lost');
      if (runResult !== 'unsupported') await page.keyboard.press('Control+Enter');
      const requests = await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests);
      expect(requests.filter(r => r.operation === 'run.invoke').length).toBe(runResult === 'unsupported' ? 0 : 1);
      expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
    });
  }
  test(`Brief Run ${path} never replays an uncertain Run`, async ({ page }) => {
    await ready(page, tab, { runResult: 'outcome-unknown' });
    await input(page).fill('retained after Run'); await input(page).press('Control+Enter');
    if (!tab) await page.keyboard.press('Control+0');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
      .filter(r => r.operation === 'run.invoke').length), { timeout: 35000 }).toBe(1);
    await expect(input(page)).toHaveValue('');
    await page.keyboard.press('Control+Enter');
    if (tab) {
      await feedback(page, tab, 'brief.runUnknown');
      await page.clock.install();
      await page.clock.fastForward(66000);
      await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Run initiation unconfirmed' })).toHaveCount(1);
      await expect(input(page)).toHaveValue('');
    }
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests.filter(r => r.operation === 'run.invoke').length)).toBe(1);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests.length)).toBe(1);
    if (tab) {
      // The original unresolved invocation blocks a second Run until it settles.
      await input(page).fill('/run'); await input(page).press('Enter');
      const diagnostics = page.locator('.runner-output-diagnostic');
      await expect(diagnostics.filter({ hasText: 'Finish the pending interaction' })).toHaveCount(1);
      await expect(diagnostics.filter({ hasText: 'Run initiation unconfirmed' })).toHaveCount(1);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
        .filter(r => r.operation === 'run.invoke').length)).toBe(1);
      await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').run.mode = 'not-started'; });
      await feedback(page, tab, 'brief.notStarted');
      await expect(diagnostics.filter({ hasText: 'Run initiation unconfirmed' })).toHaveCount(0);
      await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').run.mode = 'outcome-unknown'; });
      // A separate explicit command owns its own receipt and never stages the original Brief again.
      await input(page).fill('/run'); await input(page).press('Enter');
      await expect(input(page)).toHaveValue('');
      await page.clock.fastForward(66000);
      await expect(diagnostics.filter({ hasText: 'Runner confirms Run did not start' })).toHaveCount(1);
      await expect(diagnostics.filter({ hasText: 'Delivery outcome unknown: RUN_UNAVAILABLE' })).toHaveCount(1);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
        .filter(r => r.operation === 'run.invoke').length)).toBe(2);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests.length)).toBe(1);
    }
  });
}

test('Brief Run never falls through to PTY when foreground ownership changes during verification', async ({ page }) => {
  await ready(page, true, { auto: false });
  await drop(page, ['/fixture/brief.txt']);
  await input(page).fill('Brief must stay out of PTY'); await input(page).press('Control+Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.referenceRequests
    .some(({ request }) => request.operation === 'references.register'))).toBe(true);
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    session.control.observation.attention.foreground_interaction_active = true;
    await fixture.publish('pty-1');
    const { id, requestId } = fixture.referenceRequests.find(({ request }) => request.operation === 'references.register');
    fixture.finishReference(id, requestId);
  });
  await expect(input(page)).toBeEditable();
  await expect(input(page)).toHaveValue('');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests ?? [])).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
});

test('navigation endpoints and adjacent keys do not wrap or affect processes and drafts', async ({ page }) => {
  await ready(page, false);
  const entry = page.getByRole('button', { name: 'Single Entry', exact: true });
  await page.keyboard.press('Control+Shift+End'); await expect(entry).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+Shift+PageDown'); await expect(entry).toHaveAttribute('aria-current', 'page');
  await input(page).fill('entry retained'); await create(page); await create(page); await create(page);
  const rows = page.locator('.runner-row .nav-row');
  await page.keyboard.press('Control+0'); await entry.focus(); await page.keyboard.press('Control+Shift+PageUp');
  await expect(input(page)).toHaveValue('entry retained');
  await entry.press('Control+Shift+PageDown'); await expect(rows.nth(0)).toHaveAttribute('aria-current', 'page');
  await input(page).fill('tab retained'); await rows.nth(0).focus(); await page.keyboard.press('Control+Shift+PageDown');
  await expect(rows.nth(1)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+Shift+End'); await page.keyboard.press('Control+Shift+PageDown');
  await expect(rows.nth(2)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+Shift+PageUp'); await page.keyboard.press('Control+Shift+PageUp');
  await expect(input(page)).toHaveValue('tab retained');
  await page.keyboard.press('Control+Shift+PageUp'); await expect(input(page)).toHaveValue('entry retained');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});
