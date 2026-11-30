import { chooseQuick } from './quick-settings-actions.mjs';
export function registerComposerSubmission({ test, expect, transport, configure, create }) {
  for (const single of [false, true]) test(`queued drafts stay editable in ${single ? 'Single Entry' : 'Runner'}`, async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch' });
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
    await expect(input).toHaveValue('new unsent draft');
  });

  for (const mode of ['direct-run', 'pure-direct-run', 'task-run']) test(`active ${mode} sends exact follow-up text`, async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'dispatch', captureHubLog: true });
    await configure(page); await create(page);
    const before = await page.evaluate(async mode => {
      const f = window.__nativeFixture, session = f.sessions.get('pty-1');
      session.feature.config.current.run_mode = mode;
      session.control.observation.execution.owned_execution_alive = true;
      f.emit('pty-1', '\x1b[?9001l\x1b[?2004l');
      await f.publish('pty-1');
      return session.feature.config.requests.length;
    }, mode);
    const input = page.locator('.runner-composer textarea'), followup = '  Follow-up\n  Keep the original text.  ';
    await input.fill(followup); await input.press('Enter');
    const sent = () => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
      .filter(r => r.operation === 'work.submit').map(r => r.instruction));
    await expect.poll(sent).toEqual([followup]);
    await input.fill('next draft');
    await page.evaluate(mode => {
      const f = window.__nativeFixture, work = f.sessions.get('pty-1').feature.work;
      f.notify('pty-1', 'work.changed', { change: 'updated', work: { ...work, event_id: work.event_id + 1,
        work_id: { kind: mode === 'task-run' ? 'task_input' : 'direct_input', id: 'message-1' },
        state: 'delivered', admission: 'admitted', terminal: true, outcome: 'succeeded', owner: 'input_delivery' } });
    }, mode);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.some(record =>
      record.operation === 'work-input' && record.actual === 'delivered'))).toBe(true);
    await expect(input).toHaveValue('next draft');
    const operations = await page.evaluate(before => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
      .slice(before).map(r => r.operation), before);
    expect(operations).not.toContain('session_config.plan');
    expect(operations).not.toContain('session_config.apply');
  });

  test('Runner composer submits again after whole-IssueRun terminal evidence', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, workMode: 'started', captureHubLog: true });
    await configure(page); await create(page);
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    const input = page.locator('.runner-composer textarea');
    const evidence = () => page.evaluate(() => {
      const { feature } = window.__nativeFixture.sessions.get('pty-1');
      return [...feature.observations.values()].map(({ work_id, state, terminal }) => [work_id?.kind, state, terminal]);
    });
    await input.fill('first IssueRun draft'); await input.press('Enter');
    await expect.poll(evidence).toContainEqual(['issue', 'active', false]);
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.mode = 'succeeded'; });
    await expect.poll(evidence).toContainEqual(['issue', 'succeeded', true]);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.some(record =>
      record.operation === 'work-outcome' && record.actual === 'succeeded'))).toBe(true);
    await expect(input).toBeEditable();
    await input.fill('next IssueRun draft'); await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
      .filter(r => r.operation === 'work.submit').map(r => r.instruction)))
      .toEqual(['first IssueRun draft', 'next IssueRun draft']);
  });

  for (const single of [false, true]) for (const variant of ['complete', 'owner', 'project', 'missing', 'fields', 'unavailable', 'mismatch'])
    test(`TaskRun prepared instruction ${single ? 'Single Entry' : 'Runner'} ${variant}`, async ({ page }) => {
      await transport(page, undefined, { work: true, auto: true, workMode: variant === 'mismatch' ? 'rejected' : 'started' }); await configure(page); await create(page);
      if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
      await chooseQuick(page, 'Run Mode', 'Task Run');
      await chooseQuick(page, 'Project / Target', 'Exact');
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
        : 'Goal\n안녕 🌍\nTarget\nProject: body';
      const draft = ['complete', 'mismatch'].includes(variant) ? 'Target\nOwner: Project\nProject: Explicit\nReasoning: high\n' + body
        : variant === 'owner' ? 'Target\nOwner: Project\n' + body
        : variant === 'project' ? 'Target\nProject: Explicit\n' + body : body;
      const expected = ['complete', 'mismatch'].includes(variant) ? draft : variant === 'owner' ? draft.replace('Target\n', 'Target\nProject: Exact\n')
        : variant === 'project' ? draft.replace('Target\n', 'Target\nOwner: Project\n')
        : 'Target\nOwner: Project\nProject: Exact\n\n' + (variant === 'fields' ? 'Goal\n' : '') + body;
      const input = page.locator('textarea[data-instruction]'); await input.fill(draft); await input.press('Enter');
      if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
      if (['unavailable', 'mismatch'].includes(variant)) { await expect(input).toBeEnabled(); await expect(input).toHaveValue(draft); }
      else await expect(input).toHaveValue('', { timeout: 35000 });
      const evidence = () => page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.requests
        .filter(r => r.operation === 'work.submit').map(r => r.instruction)));
      await expect.poll(evidence).toEqual(variant === 'unavailable' ? [] : [expected]);
      expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
      expect((await planCount()).slice(priorPlans).every(r => !('target' in r.desired) && !('model' in r.desired))).toBe(true);
    });
  for (const single of [false, true]) for (const outcome of ['started', 'rejected', 'unknown', 'not-sent']) test(`compact retained composer ${single ? 'Single Entry' : 'Runner'} ${outcome}`, async ({ page }, info) => {
    await transport(page, undefined, { work: true, auto: true, workMode: outcome === 'rejected' ? 'rejected' : 'started' });
    await page.addInitScript(outcome => {
      const native = window.__TAURI_INTERNALS__, original = native.invoke;
      native.invoke = async (command, args) => {
        if (command === 'runner_feature' && args.request.request?.operation === 'work.submit') {
          window.__submitHeld = true;
          await new Promise(resolve => { window.__releaseSubmit = resolve; });
          if (outcome === 'unknown') throw Error('receipt unavailable');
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
    const rejected = outcome === 'rejected' || outcome === 'not-sent';
    await expect(input).toHaveValue(rejected ? draft : '', { timeout: 35000 });
    await expect(input).toBeEditable();
    if (rejected) await input.press('End');
    expect(await height()).toBeCloseTo(base, 0);
    if (outcome === 'rejected' || outcome === 'not-sent') {
      await input.fill(draft + ' edited'); expect(await height()).toBeGreaterThan(base);
    }
    expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  });
}
