import { chooseQuick } from './quick-settings-actions.mjs';
import { mountedRunner } from '../native/webdriver/mounted-runner.mjs';
import { testBrowser } from './test-browser.mjs';
import { HubActions } from '../native/webdriver/hub-actions.mjs';
import { PNG } from 'pngjs';
import { spawnSync } from 'node:child_process';
import { delimiter, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const noTargetGuidance = {
  ko: 'Target이 선택되지 않았습니다. /target으로 선택한 뒤 지시를 다시 제출하세요. 입력은 보존됩니다.',
  en: 'No Target selected. Use /target, then submit your instruction again. Your input is retained.',
};
const submittedCard = instruction => '\r\n' + instruction.split('\n').map(line =>
  '\x1b[38;2;255;255;255;48;2;48;48;48m' + line + '\x1b[K\x1b[0m\r\n').join('') + '\r\n';

async function isolatedRunnerTrace(expect, info, args) {
  const { RUNNER_SOURCE_ROOT, RUNNER_PYTHON } = process.env;
  const script = fileURLToPath(new URL('../native/webdriver/target-binding-rejection.py', import.meta.url));
  const result = spawnSync(RUNNER_PYTHON, ['-B', script], {
    input: JSON.stringify(args), encoding: 'utf8', timeout: 60_000, windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8',
      PYTHONPATH: [RUNNER_SOURCE_ROOT, resolve(RUNNER_SOURCE_ROOT, '..')].join(delimiter) },
  });
  expect(result.error, result.stderr).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  const trace = JSON.parse(result.stdout);
  await info.attach('runner-submission.json', { body: result.stdout, contentType: 'application/json' });
  return trace;
}

async function publishSubmissionOutcome(page, session, producerWork, fixtureCode = 'TARGET_BINDING_MISMATCH') {
  await page.waitForFunction(session => {
    const f = window.__nativeFixture.sessions.get(session)?.feature;
    return f?.work && f.work.state === 'dispatching';
  }, session);
  await page.evaluate(({ session, producerWork, fixtureCode }) => {
    const f = window.__nativeFixture;
    const feature = f.sessions.get(session).feature;
    const work = producerWork ?? { ...feature.work, event_id: feature.work.event_id + 1, state: 'rejected',
      admission: 'rejected', outcome: 'rejected', terminal: true, owner: 'input_admission',
      code: fixtureCode };
    if (producerWork && producerWork.observation_id !== feature.work.observation_id)
      throw new Error('Runner trace request does not match Hub dispatch');
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify(session, 'work.changed', { change: 'updated', work });
  }, { session, producerWork, fixtureCode });
}

export function registerComposerSubmission({ test, expect, transport, configure, create }) {
  test('unknown Runner-tab slash command uses the Runner terminal diagnostic once', async ({ page }, info) => {
    test.skip(!process.env.RUNNER_SOURCE_ROOT || !process.env.RUNNER_PYTHON, 'Requires local Runner source and Python');
    await transport(page, undefined, { work: true, auto: true });
    await configure(page); await create(page);
    const browser = testBrowser(page, expect);
    const { session } = await mountedRunner(browser, 'identity');
    const code = 'UNKNOWN_SLASH_BLOCKED_BY_STATE';
    const command = '/hub-warning-probe-unknown';
    const trace = await isolatedRunnerTrace(expect, info, ['en', 731, command, code, 80]);
    expect(trace.acknowledgement).toEqual({ status: 'rejected', error_code: code });
    const emit = () => page.evaluate(({ session, terminal }) => window.__nativeFixture.emit(session, terminal),
      { session, terminal: trace.terminal });
    const output = async () => (await mountedRunner(browser, 'buffer')).full;
    await emit();
    await expect.poll(output).toContain(code);
    await page.evaluate(({ trace }) => {
      const fixture = window.__nativeFixture, bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
      bridge.invoke = async (operation, args) => {
        if (operation !== 'runner_command') return invoke(operation, args);
        if (args.command !== trace.command) throw new Error('Runner trace command does not match Hub dispatch');
        fixture.commands.push(args);
        const control = fixture.sessions.get(args.id).control;
        control.results.push({ id: trace.request_id, command: args.command, state: trace.acknowledgement.status,
          code: trace.acknowledgement.error_code, phase: 'completed' });
        await fixture.publish(args.id);
        return { state: 'submitted', id: trace.request_id, generation: control.features.generation };
      };
    }, { trace });
    const input = page.locator('.runner-composer textarea');
    await input.fill(command); await input.press('Enter');
    const header = page.locator('.runner-output-diagnostic');
    await expect(header).toContainText(code);
    await emit();
    await expect.poll(async () => (await output()).split(code).length - 1).toBe(2);
    const compact = value => value.replace(/\s/g, '');
    for (const fact of trace.guidance)
      await expect.poll(async () => compact((await mountedRunner(browser, 'buffer')).full)).toContain(compact(fact));
    await expect(header).toHaveCount(0);
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: session, command }]);
  });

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
      await expect(page.locator(single ? '.hub-activity' : '.runner-output-diagnostic').filter({ hasText: code })).toBeVisible();
    }
  });

  for (const [code, language, columns = 180, boundTarget = false] of [
    ['TARGET_BINDING_MISMATCH', 'ko', 80], ['TARGET_REQUIRED', 'ko'],
    ['TARGET_REQUIRED', 'en', 180, true],
    ['CODEX_PROFILE_MISSING', 'en'], ['CODEX_PROFILE_MISSING', 'ko', 82],
    ['CODEX_PROFILE_ROOT_INVALID', 'en'], ['CODEX_PROFILE_NAME_CASE_COLLISION', 'en'],
    ['TARGET_BINDING_REQUIRED', 'ko'], ['TARGET_BINDING_REQUIRED', 'en'],
    ['SUBAGENT_RUN_REPORT_REQUIRED', 'ko'], ['SUBAGENT_RUN_REPORT_REQUIRED', 'en'],
    ['SUBAGENT_RUN_SELECT_ROLE_OR_NEW_SESSION', 'en'],
    ['RESEARCH_INPUT_INVALID', 'en'],
    ['ISSUE_RUN_SCM_CLIENT_UNAVAILABLE', 'en'],
  ]) test(`Candidate renders the isolated Runner ${code} trace (${language}${boundTarget ? ', bound' : ''})`, async ({ page }, info) => {
    const { RUNNER_SOURCE_ROOT, RUNNER_PYTHON } = process.env;
    test.skip(!RUNNER_SOURCE_ROOT || !RUNNER_PYTHON, 'Requires the local Runner source and Python environment');
    test.setTimeout(90_000);
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch', clipboard: true });
    await configure(page); await create(page);
    const research = code === 'RESEARCH_INPUT_INVALID';
    const issueAdmission = code === 'ISSUE_RUN_SCM_CLIENT_UNAVAILABLE';
    const profileRejection = code.startsWith('CODEX_PROFILE_');
    const subagent = research || code === 'TARGET_BINDING_REQUIRED' || code.startsWith('SUBAGENT_RUN_');
    await chooseQuick(page, 'Run Mode', issueAdmission ? 'Issue Run' : subagent ? 'Subagent Run' : 'Task Run');
    const browser = testBrowser(page, expect);
    const { session } = await mountedRunner(browser, 'identity');
    const input = page.locator('.runner-composer textarea');
    const mismatch = code === 'TARGET_BINDING_MISMATCH';
    if (mismatch) await new HubActions(browser).attachments.dropPaths('runner', ['/fixture/draft.txt']);
    if ((code === 'TARGET_REQUIRED' && !boundTarget) || code === 'TARGET_BINDING_REQUIRED') await page.evaluate(async session => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get(session).feature.config.current.target = '';
      await fixture.publish(session);
    }, session);
    const instruction = research ? '{}' : mismatch ? 'Target\nOwner: Project\nProject: Fixture\n\nGoal\nQuote a prior rejection:\n'
      + '• Input rejected\n  ├ Code: TARGET_BINDING_MISMATCH\n  ├ Operation: validate_target_binding\n'
      + '  └ Action: Use /target or /clear.'
      : code === 'TARGET_BINDING_REQUIRED' ? noTargetGuidance[language]
        : subagent ? 'Run this Subagent instruction'
          : issueAdmission ? 'Investigate the isolated source readiness failure'
            : profileRejection ? 'Target\nOwner: Workspace\nProject: agent-workspace\n\nExercise profile rejection'
              : 'resolve_prompt_target';
    await input.fill(instruction);
    await input.press('Enter');
    const pending = await page.waitForFunction(session => {
      const feature = window.__nativeFixture.sessions.get(session)?.feature;
      return feature?.work?.state === 'dispatching' && {
        work: feature.work, instruction: feature.requests.findLast(r => r.operation === 'work.submit').instruction,
      };
    }, session);
    const request = await pending.jsonValue();
    expect(request.instruction).toBe(instruction);
    const trace = await isolatedRunnerTrace(expect, info,
      [language, request.work.submission_request_id, request.instruction, code, columns, boundTarget]);
    expect(trace.receipt.work).toEqual(expect.objectContaining({
      observation_id: request.work.observation_id, state: 'dispatching', work_id: null,
    }));
    expect(trace.work).toEqual(expect.objectContaining({
      code: research ? '' : code, state: issueAdmission ? 'unknown' : 'rejected',
      terminal: !issueAdmission, started_event_id: 0, work_id: null,
    }));
    expect(trace.attachment_preserved).toBe(mismatch);
    if (subagent) expect(trace.retained_instruction).toBe(instruction);
    await publishSubmissionOutcome(page, session, { ...trace.work, event_id: request.work.event_id + 1 });
    const terminal = async () => (await mountedRunner(browser, 'buffer')).full;
    const header = page.locator('.runner-output-diagnostic');
    const emit = text => page.evaluate(({ session, text }) => window.__nativeFixture.emit(session, text), { session, text });
    const compact = text => text.replace(/\s/g, '');
    const warning = issueAdmission ? 'Instruction delivery is unconfirmed. Check the Runner before sending it again.'
      : research ? 'Instruction was not accepted. Draft retained.' : code;
    await expect(header).toContainText(warning);
    await emit(trace.terminal.slice(0, trace.card_end));
    await expect.poll(async () => compact(await terminal())).toContain(compact(instruction));
    await expect(header).toContainText(warning);
    let diagnostic = trace.terminal.slice(trace.card_end);
    if (code === 'CODEX_PROFILE_MISSING') {
      const physical = diagnostic.split('\r\n');
      const plain = physical.map(row => row.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim());
      const action = plain.findIndex(row => /^└\s*(Action|조치)/.test(row));
      expect(action).toBeGreaterThan(0);
      const stop = language === 'ko' ? action + 1 : action;
      if (stop > action) expect(compact(plain[action])).not.toContain(compact(trace.guidance.at(-1)));
      await emit(physical.slice(0, stop).join('\r\n') + '\r\n');
      await expect.poll(async () => compact(await terminal())).toContain(compact(plain[stop - 1]));
      await expect(header).toContainText(code);
      diagnostic = physical.slice(stop).join('\r\n');
    }
    if (mismatch) {
      const physical = diagnostic.split('\r\n');
      const plain = physical.map(row => row.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim());
      const title = plain.findIndex(row => row.startsWith('• '));
      const codeRow = plain.findIndex(row => row.startsWith('├ 코드:'));
      const operation = plain.findIndex(row => row.includes('validate_target_binding'));
      const action = plain.findIndex(row => row.startsWith('└ 조치:'));
      expect(title).toBeGreaterThanOrEqual(0);
      expect(codeRow).toBeGreaterThan(title + 2);
      expect(plain[codeRow - 1]).toMatch(/^[^├└].+/);
      expect(plain.slice(operation + 1, action)).toContainEqual(expect.stringMatching(/^[^├└].+/));
      expect(plain[action]).toContain('/target');
      expect(plain[action]).not.toContain('/clear');
      expect(plain[action + 1]).toContain('/clear');
      await emit(physical.slice(0, action + 1).join('\r\n') + '\r\n');
      await expect.poll(async () => compact(await terminal())).toContain(compact(plain[action]));
      await expect(header).toContainText(code);
      diagnostic = physical.slice(action + 1).join('\r\n');
    }
    await emit(diagnostic);
    for (const fact of trace.guidance)
      await expect.poll(async () => compact(await terminal())).toContain(compact(fact));
    if (research || issueAdmission) await expect(header).toContainText(warning);
    else await expect(header).toHaveCount(0);
    if (mismatch) {
      await page.getByRole('button', { name: 'Restore failed draft', exact: true }).click();
      await expect(input).toHaveValue(trace.instruction);
      await expect(page.locator('.attachment-chip')).toContainText('draft.txt');
    } else if (subagent || issueAdmission || profileRejection) {
      await input.press('Control+z');
      await expect(input).toHaveValue(instruction);
    }
    await info.attach('runner-terminal.txt', { body: await terminal(), contentType: 'text/plain' });
  });

  test('Runner shows a mismatch warning until the same submission has terminal guidance', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch', clipboard: true });
    await configure(page); await create(page);
    await chooseQuick(page, 'Run Mode', 'Task Run');
    const browser = testBrowser(page, expect);
    const { session } = await mountedRunner(browser, 'identity');
    const input = page.locator('.runner-composer textarea');
    const header = page.locator('.runner-output-diagnostic');
    const instruction = 'Target\nOwner: Project\nProject: Fixture\n\nReject this exact draft';
    const body = '\r\n• Input rejected\r\n  ├ Code: TARGET_BINDING_MISMATCH\r\n'
      + '  ├ Operation: validate_target_binding\r\n  └ Action: Use /target or /clear.\r\n';
    const showOutput = text => page.evaluate(({ session, text }) =>
      window.__nativeFixture.emit(session, text), { session, text });
    const card = submittedCard(instruction);
    await showOutput(card + body);
    await expect.poll(async () => (await mountedRunner(browser, 'buffer')).full).toContain('/clear');
    await new HubActions(browser).attachments.dropPaths('runner', ['/fixture/draft.txt']);
    await input.fill(instruction);
    await input.press('Enter');
    await publishSubmissionOutcome(page, session);
    await expect(header).toContainText('TARGET_BINDING_MISMATCH');
    await showOutput(body);
    await expect(header).toContainText('TARGET_BINDING_MISMATCH');
    await showOutput('\r\n' + instruction.replaceAll('\n', '\r\n') + '\r\n' + body);
    await expect.poll(async () => (await mountedRunner(browser, 'buffer')).full.match(/\/clear/g)?.length).toBe(3);
    await expect(header).toContainText('TARGET_BINDING_MISMATCH');
    await showOutput(card + body);
    await expect(header).toHaveCount(0);
    await page.getByRole('button', { name: 'Restore failed draft', exact: true }).click();
    await expect(input).toHaveValue(instruction);
    await expect(page.locator('.attachment-chip')).toContainText('draft.txt');
  });

  test('Repeated Task Run mismatch can use fresh output before the rejection arrives', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
    await configure(page); await create(page);
    await chooseQuick(page, 'Run Mode', 'Task Run');
    const browser = testBrowser(page, expect);
    const { session } = await mountedRunner(browser, 'identity');
    const input = page.locator('.runner-composer textarea');
    const instruction = 'Target\nOwner: Project\nProject: Fixture\n\nRepeat the same draft';
    const restore = page.getByRole('button', { name: 'Restore failed draft', exact: true });
    for (const attempt of [1, 2]) {
      await input.fill(instruction);
      await input.press('Enter');
      await page.waitForFunction(session =>
        window.__nativeFixture.sessions.get(session)?.feature.work?.state === 'dispatching', session);
      const output = submittedCard(instruction)
        + '\r\n• Input rejected\r\n  ├ Code: TARGET_BINDING_MISMATCH\r\n'
        + '  ├ Operation: validate_target_binding\r\n  └ Action: Use /target or /clear.\r\n';
      await page.evaluate(({ session, output }) => window.__nativeFixture.emit(session, output), { session, output });
      await expect.poll(async () => (await mountedRunner(browser, 'buffer')).full.match(/\/clear/g)?.length)
        .toBe(attempt);
      await publishSubmissionOutcome(page, session);
      await expect(restore).toBeVisible();
      await expect(page.locator('.runner-output-diagnostic')).toHaveCount(0);
      await restore.click();
      await expect(input).toHaveValue(instruction);
    }
  });

  test('Missing mismatch output keeps only overlapping submissions ambiguous', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
    await configure(page); await create(page);
    await chooseQuick(page, 'Run Mode', 'Task Run');
    const browser = testBrowser(page, expect);
    const { session } = await mountedRunner(browser, 'identity');
    const input = page.locator('.runner-composer textarea');
    const header = page.locator('.runner-output-diagnostic');
    const submit = async draft => {
      const instruction = 'Target\nOwner: Project\nProject: Fixture\n\n' + draft;
      await input.fill(instruction);
      await input.press('Enter');
      await publishSubmissionOutcome(page, session);
      await expect(header.last()).toContainText('TARGET_BINDING_MISMATCH');
      return instruction;
    };
    const print = async (instruction, count) => {
      const output = submittedCard(instruction)
        + '\r\n• Input rejected\r\n  ├ Code: TARGET_BINDING_MISMATCH\r\n'
        + '  ├ Operation: validate_target_binding\r\n  └ Action: Use /target or /clear.\r\n';
      await page.evaluate(({ session, output }) => window.__nativeFixture.emit(session, output), { session, output });
      await expect.poll(async () => (await mountedRunner(browser, 'buffer')).full.match(/\/clear/g)?.length).toBe(count);
    };
    await submit('Earlier draft with missing output');
    await print(await submit('Earlier draft with missing output'), 1);
    await expect(header).toHaveText([/TARGET_BINDING_MISMATCH/, /TARGET_BINDING_MISMATCH/]);
    await print(await submit('A different draft with attributable output'), 2);
    await expect(header).toHaveText([/TARGET_BINDING_MISMATCH/, /TARGET_BINDING_MISMATCH/]);
  });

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
            window.__releaseTabStartup = () => invoke(command, args).then(resolve, reject);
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
    const feedback = page.locator(single ? '.hub-activity' : '.runner-output-diagnostic');
    await expect(feedback).toContainText('INVALID_WORK_REQUEST');
    await page.evaluate(id => window.__nativeFixture.emit(id, '\r\nRunner diagnostic: INVALID_WORK_REQUEST\r\n'), session);
    await expect.poll(async () => (await mountedRunner(browser, 'buffer')).full).toContain('INVALID_WORK_REQUEST');
    await expect(feedback).toContainText('INVALID_WORK_REQUEST');
  });

  for (const single of [false, true]) test('Malformed Target keeps receipt feedback until matching output ' + (single ? '(Single Entry)' : '(Runner)'), async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
    await configure(page);
    if (!single) await create(page);
    await chooseQuick(page, 'Run Mode', 'Task Run');
    const instruction = 'Target\nOwner: Workspace\n\nKeep the original instruction';
    const input = page.locator('textarea[data-instruction]');
    await input.fill(instruction); await input.press('Enter');
    const browser = testBrowser(page, expect);
    await expect.poll(async () => (await mountedRunner(browser, 'identity'))?.session).toBeTruthy();
    const { session } = await mountedRunner(browser, 'identity');
    const code = 'TARGET_MALFORMED';
    await publishSubmissionOutcome(page, session, undefined, code);
    const feedback = page.locator(single ? '.hub-activity' : '.runner-output-diagnostic');
    await expect(feedback).toContainText(code);
    const tree = '\r\n• Input rejected\r\n  ├ Code: TARGET_MALFORMED\r\n  ├ Operation: parse_target_block\r\n';
    const emit = text => page.evaluate(({ session, text }) => window.__nativeFixture.emit(session, text), { session, text });
    const buffer = async () => (await mountedRunner(browser, 'buffer')).full;
    await emit(submittedCard('A different instruction') + tree + '  └ Action: Add the missing Target fields.\r\n');
    await expect.poll(buffer).toContain('Add the missing Target fields.');
    await expect(feedback).toContainText(code);
    await emit(submittedCard(instruction) + tree);
    await expect.poll(async () => (await buffer()).match(/parse_target_block/g)?.length).toBe(2);
    await expect(feedback).toContainText(code);
    await emit('  └ Action: Add the missing Target fields and rerun the runner.\r\n');
    await expect(feedback.filter({ hasText: code })).toHaveCount(0);
    await expect.poll(buffer).toContain('and rerun the runner.');
    if (single) {
      await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
      await expect(page.locator('.hub-activity')).toContainText(code);
    }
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

  test('Runner startup failure retains unsent text for recovery without replay', async ({ page }) => {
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
    await page.getByRole('button', { name: 'Restore failed draft', exact: true }).click();
    await expect(input).toHaveValue('/help');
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
    await transport(page, undefined, { work: true, auto: true });
    await configure(page);
    const input = await holdStartup(page);
    await input.fill('/help'); await input.press('Enter');
    await page.locator('.runner-row.active .nav-row').click({ button: 'middle' });
    await page.locator('.tab-close-confirm').click();
    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    await input.fill('new tab draft');
    await page.evaluate(() => window.__releaseTabStartup());
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toContain('pty-3');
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
    await input.fill('new unsent draft');
    expect(await trace()).toEqual([first]);
    await page.evaluate(() => window.__releaseFirstInstruction());
    await expect.poll(trace).toEqual([first, second]);
    if (single) await expect(page.getByText(/admission rejected: FIXTURE_REJECTED/).first()).toBeVisible();
    else await expect(page.locator('.runner-output-diagnostic')).toContainText('FIXTURE_REJECTED');
    await expect(input).toHaveValue('new unsent draft');
  });

  for (const mode of ['direct-run', 'pure-direct-run', 'task-run']) test(`active ${mode} sends exact follow-up text`, async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch', captureHubLog: true });
    await configure(page); await create(page);
    const { session: id } = await mountedRunner(testBrowser(page, expect), 'identity');
    const before = await page.evaluate(async ({ mode, id }) => {
      const f = window.__nativeFixture, session = f.sessions.get(id);
      session.feature.config.current.run_mode = mode;
      session.control.observation.execution.owned_execution_alive = true;
      f.emit(id, '\x1b[?9001l\x1b[?2004l');
      await f.publish(id);
      return session.feature.config.requests.length;
    }, { mode, id });
    const input = page.locator('.runner-composer textarea'), followup = '  Follow-up\n  Keep the original text.  ';
    await input.fill(followup); await input.press('Enter');
    const sent = () => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
      .filter(r => r.operation === 'work.submit').map(r => r.instruction), id);
    await expect.poll(sent).toEqual([followup]);
    await input.fill('next draft');
    await page.evaluate(({ mode, id }) => {
      const f = window.__nativeFixture, work = f.sessions.get(id).feature.work;
      f.notify(id, 'work.changed', { change: 'updated', work: { ...work, event_id: work.event_id + 1,
        work_id: { kind: mode === 'task-run' ? 'task_input' : 'direct_input', id: 'message-1' },
        state: 'delivered', admission: 'admitted', terminal: true, outcome: 'succeeded', owner: 'input_delivery' } });
    }, { mode, id });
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
        captureHubLog: variant === 'mismatch', workMode: singleRejection ? 'dispatch' : variant === 'mismatch' ? 'rejected' : 'started' });
      await configure(page); await create(page);
      await chooseQuick(page, 'Project / Target', 'Exact');
      const entry = page.getByRole('button', { name: 'Single Entry', exact: true });
      if (single) {
        await entry.click();
        await chooseQuick(page, 'Run Mode', 'Task Run');
      }
      if (unset) {
        await chooseQuick(page, 'Project / Target', '—');
        await page.getByRole('button', { name: 'Release context', exact: true }).click();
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
      expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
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
      started: /Runner verified start/,
      rejected: /FIXTURE_REJECTED/,
      unknown: /Runner work: unknown/,
      'not-sent': single ? /fixture unsent\. Instruction unsent\./ : /Instruction not sent.*fixture unsent/,
    };
    if (single || outcome === 'rejected' || outcome === 'not-sent') {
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
}
