import { drop } from './composer-attachments.mjs';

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

export function registerBriefSubmission({ test, expect, transport, configure, create }) {
  async function feedback(page, tab, key) {
    if (!tab) await home(page);
    await expect.poll(() => input(page).evaluate((element, tab) => {
      let fiber = element[Object.keys(element).find(key => key.startsWith('__reactFiber$'))];
      for (; fiber; fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (tab && props?.session) return [props.session.control.brief.detail?.key, props.session.view.detail?.key];
        if (!tab && props?.entry) return [props.entry.progress?.key, props.entry.detail?.key];
      }
      return [];
    }, tab), { timeout: 35000 }).toContain(key);
  }
  const input = page => page.locator('.composer-area textarea[data-instruction]');
  const home = page => page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  async function expectKeyboardDelivery(page, body, instruction) {
    const actual = await page.evaluate(() => {
      const fixture = window.__nativeFixture, { feature, run, briefRequests } = fixture.sessions.get('pty-1');
      return { briefRequests, run: run.requests.filter(r => r.operation === 'run.invoke'),
        work: feature.requests.filter(r => r.operation === 'work.submit'),
        apply: feature.config.requests.filter(r => r.operation === 'session_config.apply'),
        target: feature.config.current.target, mode: feature.work.run_mode,
        commands: fixture.commands, writes: fixture.writes };
    });
    expect(actual).toMatchObject({ briefRequests: [{ operation: 'brief.stage', api_version: 1, body }],
      run: [{ operation: 'run.invoke', api_version: 1 }], work: [{ instruction }],
      mode: 'issue-run', target: 'workspace', apply: [], commands: [], writes: [] });
  }
  async function ready(page, tab, options = {}) {
    await transport(page, undefined, { auto: true, work: true, brief: 'accepted', ...options });
    await configure(page);
    await expect(page.getByRole('combobox', { name: 'Requested Model', exact: true }).getByRole('option', { name: 'm0', exact: true })).toBeAttached();
    if (tab) await create(page);
    const mode = page.getByRole('combobox', { name: 'Requested Run Mode', exact: true });
    await mode.focus();
    await expect(mode).toBeEnabled();
    await mode.selectOption(JSON.stringify('issue-run'));
  }
  test('Runner keyboard submission follows a confirmed same-session IssueRun change', async ({ page }) => {
    await ready(page, true, { runResult: 'pending' });
    const mode = page.getByRole('combobox', { name: 'Requested Run Mode' });
    await mode.selectOption(JSON.stringify('task-run'));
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
    await expect(mode).toHaveValue(JSON.stringify('task-run'));
    await input(page).press('Control+Enter');
    await feedback(page, true, 'brief.pending');
    await expect(mode).toHaveValue(JSON.stringify('issue-run'));
    await expect(input(page)).toHaveAccessibleName('Brief');
    expect(await page.evaluate(() => window.__nativeFixture.observationReads.slice(-1))).toEqual(['pty-1']);
    expect(await page.evaluate(() => window.__nativeFixture.observationReads.length)).toBeGreaterThan(refreshCount);
    await expect(input(page)).toHaveValue(body);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').run.mode = 'started'; });
    await expect(input(page)).toHaveValue('');
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
    await page.evaluate(() => {
      const session = window.__nativeFixture.sessions.get('pty-1');
      if (session.items.length !== 1) throw new Error('The started Runner must still own the registered attachment.');
      session.items = [];
    });
    const instruction = '  Exact Discussion\n  body  ';
    await input(page).fill(instruction);
    await input(page).press('Enter');
    await expect(input(page)).toHaveValue('');
    await expectKeyboardDelivery(page, body, instruction);
  });

  test('Runner keyboard submission keeps a confirmed unset Target and retains the unsent draft', async ({ page }) => {
    await ready(page, true);
    await page.getByRole('combobox', { name: 'Requested Run Mode' }).selectOption(JSON.stringify('task-run'));
    const publishTarget = target => page.evaluate(async target => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get('pty-1').feature.config.current.target = target;
      await fixture.publish('pty-1');
    }, target);
    const savedTarget = () => page.evaluate(() => {
      const id = document.querySelector('.runner-row.active').dataset.runnerId;
      return JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).runnerSelections[id].target ?? null;
    });
    await publishTarget('project:Exact');
    const exact = { binding_state: 'bound', owner: 'Project', project: 'Exact' };
    await expect.poll(savedTarget).toEqual(exact);
    await publishTarget('unknown');
    expect(await savedTarget()).toEqual(exact);
    await publishTarget('');
    await expect.poll(savedTarget).toBeNull();
    await input(page).fill('Requires a Target');
    await input(page).press('Enter');
    await feedback(page, true, 'config.defaultsUnresolved');
    await expect(input(page)).toHaveValue('Requires a Target');
    expect(await page.evaluate(() => {
      const { feature, briefRequests, run } = window.__nativeFixture.sessions.get('pty-1');
      return [feature.config.current.target, feature.config.requests.filter(r => r.operation === 'session_config.apply'),
        feature.requests.filter(r => r.operation === 'work.submit'), briefRequests ?? [], run.requests];
    })).toEqual(['', [], [], [], []]);
  });

  test('Runner keyboard submission uses the verified bound Target when there is no explicit request', async ({ page }) => {
    await ready(page, true);
    await page.getByRole('combobox', { name: 'Requested Run Mode' }).selectOption(JSON.stringify('task-run'));
    await page.getByRole('combobox', { name: 'Requested Project / Target' }).selectOption('');
    await input(page).fill('Use the existing Target');
    await input(page).press('Enter');
    await expect(input(page)).toHaveValue('');
    expect(await page.evaluate(() => {
      const { feature } = window.__nativeFixture.sessions.get('pty-1');
      return { work: feature.requests.filter(r => r.operation === 'work.submit'),
        configure: feature.config.requests.filter(r => r.operation === 'session_config.apply') };
    })).toMatchObject({ configure: [], work: [
      { instruction: 'Target\nOwner: Workspace\nProject: agent-workspace\n\nUse the existing Target' },
    ] });
  });

  test('Brief Run Single Entry retains its image after a late grant until matching native start', async ({ page }) => {
    await ready(page, false, { runResult: 'pending' });
    await page.clock.install();
    await drop(page, ['/fixture/original.png']);
    const body = 'Late start 한글 🌍\n  original Brief  ';
    await input(page).fill(body);
    await input(page).press('Control+Enter');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
      .filter(request => request.operation === 'run.invoke').length)).toBe(1);
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await page.clock.fastForward(66000);
    await expect.poll(() => input(page).evaluate(element => {
      let fiber = element[Object.keys(element).find(key => key.startsWith('__reactFiber$'))];
      for (; fiber; fiber = fiber.return) {
        if (fiber.memoizedProps?.entry) return fiber.memoizedProps.entry.phase;
      }
    })).toBe('unknown');
    await expect(input(page)).toHaveValue(body);
    await expect(input(page)).toBeDisabled();
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    const ids = await page.evaluate(() => {
      const session = window.__nativeFixture.sessions.get('pty-1');
      session.run.mode = 'crossed';
      return session.items.map(item => item.reference_id);
    });
    expect(ids).toHaveLength(1);
    await page.clock.runFor(1500);
    await expect(input(page)).toHaveValue(body);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await page.evaluate(() => {
      const session = window.__nativeFixture.sessions.get('pty-1');
      Object.assign(session.control.observation.execution, {
        lifecycle_state: 'RUNNING', owned_execution_alive: true, workflow_kind: 'issue-run',
      });
      session.run.mode = 'started';
    });
    await page.clock.runFor(1500);
    await feedback(page, false, 'brief.requested');
    await expect(input(page)).toHaveValue(body);
    await expect(input(page)).toBeDisabled();
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await page.keyboard.press('Control+Enter');
    await publishIssueExecution(page, 'other-issue');
    await page.clock.runFor(1000);
    await expect(input(page)).toHaveValue(body);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    await publishIssueExecution(page);
    await page.clock.runFor(1000);
    await expect(input(page)).toHaveValue('');
    await expect(input(page)).toBeEnabled();
    await expect(page.locator('.attachment-chip')).toHaveCount(0);
    await input(page).press('Control+z');
    await expect(input(page)).toHaveValue('');
    await input(page).fill('Independent draft');
    await drop(page, ['/fixture/new.png']);
    const readDelivery = () => page.evaluate(() => {
      const session = window.__nativeFixture.sessions.get('pty-1');
      return { requests: session.run.requests, staged: session.briefRequests,
        ids: session.items.map(item => item.reference_id), active: session.control.observation.execution.owned_execution_alive };
    });
    const delivered = await readDelivery();
    await page.clock.runFor(1500);
    expect(await readDelivery()).toEqual(delivered);
    expect(delivered.staged).toEqual([{ operation: 'brief.stage', api_version: 1, body }]);
    expect(delivered.requests.filter(request => request.operation === 'run.invoke')).toEqual([{ operation: 'run.invoke', api_version: 1 }]);
    expect(delivered.requests.filter(request => request.operation === 'run.status')).toHaveLength(0);
    expect(delivered.ids).toEqual(ids);
    expect(delivered.active).toBe(true);
    await expect(input(page)).toHaveValue('Independent draft');
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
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
          await page.keyboard.press('Control+Shift+Home');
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
        if (!tab) await page.keyboard.press('Control+Shift+Home');
        await expect(input(page)).toBeDisabled(); await expect(input(page)).toHaveValue(body);
        await expect(run).toHaveValue(body);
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
        await expect(page.getByRole('combobox', { name: 'Requested Run Mode', exact: true })).toBeEnabled({ timeout: 35000 });
        await input(page).fill('ordinary Send remains unavailable'); await input(page).press('Enter');
        if (!tab) await page.keyboard.press('Control+Shift+Home');
        await feedback(page, tab, 'work.unavailable');
        await expect(input(page)).toHaveValue('ordinary Send remains unavailable');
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
        if (!tab) await page.keyboard.press('Control+Shift+Home');
        await feedback(page, tab, 'brief.unavailable');
        await expect(input(page)).toHaveValue(body); await expect(run).toHaveValue(body);
        if (!tab) {
          await page.getByRole('button', { name: 'Verified idle Runner 1', exact: true }).click();
        }
        await expect(input(page)).toBeEnabled({ timeout: 35000 });
        expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
        expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests ?? [])).toEqual([]);
        const mode = page.getByRole('combobox', { name: 'Requested Run Mode', exact: true });
        await expect(mode).toBeEnabled({ timeout: 35000 }); await mode.selectOption(JSON.stringify('task-run'));
        await input(page).fill('ordinary work after unsupported Run'); await input(page).press('Enter');
        await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
        expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
          .filter(r => r.operation === 'work.submit'))).toMatchObject([
          { instruction: 'Target\nOwner: Workspace\nProject: agent-workspace\n\nordinary work after unsupported Run' },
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
      if (!tab) await page.keyboard.press('Control+Shift+Home');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
        .filter(r => r.operation === 'run.invoke').length), { timeout: 35000 }).toBe(1);
      await expect(input(page)).toBeDisabled();
      await expect(input(page)).toHaveValue(body);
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
      if (!tab) {
        await expect(input(page)).toHaveValue(body);
        await expect(input(page)).toBeDisabled();
        await publishIssueExecution(page);
      }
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
        if (!tab) await page.keyboard.press('Control+Shift+Home');
        const label = brief === 'rejected' ? 'brief.stageRejected' : brief === 'unsupported' ? 'brief.unavailable' : 'brief.stageUnknown';
        await feedback(page, tab, label);
        if (!tab) await page.keyboard.press('Control+Shift+Home');
        await expect(input(page)).toHaveValue('  retained 한글\ntrailing  \n');
        if (!['rejected', 'unsupported'].includes(brief)) await page.keyboard.press('Control+Enter');
        expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
        expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests)).toEqual([]);
        expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests?.length ?? 0)).toBe(brief === 'unsupported' ? 0 : 1);
        expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
      });
    }
    test(`Brief Run ${path} keeps staged Brief when Run is rejected`, async ({ page }) => {
      await ready(page, tab, { runResult: 'rejected' });
      await input(page).fill('staged draft'); await input(page).press('Control+Enter');
      if (!tab) await page.keyboard.press('Control+Shift+Home');
      await feedback(page, tab, 'brief.runRejected');
      if (!tab) await page.keyboard.press('Control+Shift+Home');
      await expect(input(page)).toHaveValue('staged draft');
      await page.keyboard.press('Control+Enter');
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests.filter(r => r.operation === 'run.invoke').length)).toBe(1);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests.length)).toBe(1);
    });
    test(`composer Enter ${path} shares Send and preserves editing composition and mode guards`, async ({ page }) => {
      await ready(page, tab);
      await page.getByRole('combobox', { name: 'Requested Run Mode', exact: true }).selectOption(JSON.stringify('task-run'));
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
        .toMatchObject([{ instruction: 'Target\nOwner: Workspace\nProject: agent-workspace\n\nfirst\nsecond' }]);
      expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
      if (!tab) await page.keyboard.press('Control+Shift+Home');
      await page.getByRole('combobox', { name: 'Requested Run Mode', exact: true }).selectOption(JSON.stringify('issue-run'));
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
        if (!tab) await page.keyboard.press('Control+Shift+Home');
        if (waitsForCorrelatedStart) {
          await feedback(page, tab, 'brief.pending');
          await page.clock.fastForward(66000);
        }
        await feedback(page, tab, label);
        await expect(input(page)).toHaveValue('retained invocation');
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
      if (!tab) await page.keyboard.press('Control+Shift+Home');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests
        .filter(r => r.operation === 'run.invoke').length), { timeout: 35000 }).toBe(1);
      await expect(input(page)).toHaveValue('retained after Run');
      await page.keyboard.press('Control+Enter');
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').run.requests.filter(r => r.operation === 'run.invoke').length)).toBe(1);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').briefRequests.length)).toBe(1);
    });
  }
  test('Brief Run never falls through to PTY when foreground ownership changes during verification', async ({ page }) => {
    await ready(page, true);
    await page.evaluate(() => {
      window.__nativeFixture.sessions.get('pty-1').feature.config.holdOperation = 'session_config.plan';
    });
    await input(page).fill('Brief must stay out of PTY'); await input(page).press('Control+Enter');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')
      .feature.config.requests.some(request => request.operation === 'session_config.plan'))).toBe(true);
    await page.evaluate(async () => {
      const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
      session.control.observation.attention.foreground_interaction_active = true;
      await fixture.publish('pty-1');
      session.feature.config.complete();
    });
    await expect(page.locator('.runner-row.active .nav-row')).toHaveAccessibleName(/Suspended \/ needs attention/);
    await expect(input(page)).toBeDisabled();
    await expect(input(page)).toHaveValue('Brief must stay out of PTY');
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
    await page.keyboard.press('Control+Shift+Home'); await page.keyboard.press('Control+Shift+PageUp');
    await expect(input(page)).toHaveValue('entry retained');
    await page.keyboard.press('Control+Shift+PageDown'); await expect(rows.nth(0)).toHaveAttribute('aria-current', 'page');
    await input(page).fill('tab retained'); await page.keyboard.press('Control+Shift+PageDown');
    await expect(rows.nth(1)).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Control+Shift+End'); await page.keyboard.press('Control+Shift+PageDown');
    await expect(rows.nth(2)).toHaveAttribute('aria-current', 'page');
    await page.keyboard.press('Control+Shift+PageUp'); await page.keyboard.press('Control+Shift+PageUp');
    await expect(input(page)).toHaveValue('tab retained');
    await page.keyboard.press('Control+Shift+PageUp'); await expect(input(page)).toHaveValue('entry retained');
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  });
}
