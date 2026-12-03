import { quickField, chooseQuick, expectQuickChoice, setQuickRoot } from './quick-settings-actions.mjs';
import { appItem, openAppMenu, chooseAppPreference } from './application-menu.mjs';
import { registerInstructionPresentation } from './instruction-presentation.mjs';
import { drop } from './composer-attachments.mjs';

export function registerSingleEntryWork({ test, expect, transport, configure, create }) {
  test('work Single Entry stale cleanup cannot release a newer reservation', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
      const { SingleEntry } = await import('/src/hub/singleEntry.ts');
      let finish, successor, releases = 0, creates = 0;
      const pending = new Promise(resolve => { finish = resolve; });
      let entry;
      const session = index => ({ view: { id: `owned-${index}`, name: 'Owned', status: 'failed' },
        control: { assignmentLocked: true }, release() {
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
        paths: entry.attachments.paths, reserved: sessions[1].control.assignmentLocked };
      finish(); await successor;
      return evidence;
    });
    expect(result).toEqual({ creates: 2, releases: 1, draft: '', locked: false,
      paths: [], reserved: true });
  });
  registerInstructionPresentation({ test, expect, transport, configure, create });
  const home = page => page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const assign = page => page.locator('textarea[data-instruction]').press('Enter');
  async function ready(page, options = {}) {
    await transport(page, undefined, { auto: true, work: true, ...options });
    await configure(page);
    await expect(page.locator('.spare-status')).toHaveCount(0);
    await expectQuickChoice(page, 'Model', 'm0');
  }
  test('Single Entry promotes its Provider-refreshed hidden spare and submits with that account', async ({ page }) => {
    await ready(page, { quick: true });
    await chooseQuick(page, 'Provider', 'Claude');
    await chooseQuick(page, 'Account', 'first');
    await expectQuickChoice(page, 'Model', 'm1');
    const editor = page.locator('textarea[data-instruction]');
    await editor.fill('Check the promoted Claude Runner');
    await assign(page);
    await expect.poll(() => page.evaluate(() => {
      const { sessions } = window.__nativeFixture;
      return [...sessions.entries()].flatMap(([id, session]) => session.feature.requests
        .filter(r => r.operation === 'work.submit').map(() => [id, session.feature.config.current.account.agent_id]));
    })).toEqual([['pty-1', 'claude']]);
  });
  test('work Single Entry settles matching Discussion before the Work start marker', async ({ page }) => {
    await ready(page, { workMode: 'dispatch' });
    await chooseQuick(page, 'Run Mode', 'Issue Run');
    await drop(page, ['/fixture/discussion.png']);
    const origin = page.getByRole('textbox', { name: 'Brief', exact: true });
    await origin.fill('Discuss this exact image');
    await origin.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
    await home(page);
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
    await chooseQuick(page, 'Run Mode', 'Issue Run');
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
    expect(receipt.inventoryReads).toBe(4);
    expect(receipt.deliveries).toEqual([{ id: 'pty-1', instruction: 'one instruction\n안녕 🌍', ids: receipt.references }]);
    expect(receipt.requests.filter(r => r.operation === 'work.observe').every(r => r.observation_id === `api:${receipt.original}`)).toBeTruthy();
    expect(receipt.writes).toEqual([]);
    expect(receipt.count).toBe(2); expect(receipt.tabs).toHaveLength(1);
    await info.attach('single-entry-work-start-summary', { body: await page.screenshot(), contentType: 'image/png' });
  });
  for (const reject of [false, true]) {
    test(`Single Entry Task Run stays in its requested domain during assignment (reject=${reject})`, async ({ page }) => {
      await ready(page, { workMode: 'dispatch' });
      await chooseQuick(page, 'Run Mode', 'Task Run');
      await chooseAppPreference(page, 'view', 'domain', 'run-mode');
      await page.keyboard.press('Escape');
      await page.evaluate(async reject => {
        const fixture = window.__nativeFixture, config = fixture.sessions.get('pty-1').feature.config;
        config.current.run_mode = 'issue-run';
        await fixture.publish('pty-1');
        config.holdOperation = 'session_config.apply';
        if (reject) config.applyOutcome = 'failed';
        const seen = window.__entryDomains = [];
        new MutationObserver(() => {
          const row = document.querySelector('.runner-row');
          if (row) seen.push(row.closest('[data-domain]').dataset.domain);
        }).observe(document.querySelector('.runner-domains'), { childList: true, subtree: true });
        const invoke = window.__TAURI_INTERNALS__.invoke;
        const preparing = new Promise(resolve => { window.__releaseEntryPreparation = resolve; });
        window.__TAURI_INTERNALS__.invoke = async (command, args) => {
          if (command === 'runner_reference' && args.id === 'pty-1' && args.request.operation === 'references.list') {
            window.__entryPreparing = true;
            await preparing;
          }
          return invoke(command, args);
        };
      }, reject);
      const editor = page.locator('textarea[data-instruction]');
      const instruction = 'Target\nOwner: Workspace\nProject: agent-workspace\nGoal\nPreserve this assignment.';
      const row = page.locator('.runner-row');
      const taskRow = page.locator('[data-domain="task-run"] .runner-row');
      const history = () => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.executedModes);
      await editor.fill(instruction);
      await assign(page);
      await expect(taskRow).toHaveCount(1);
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.requests
        .filter(r => r.operation === 'session_config.apply').length)).toBe(1);
      const id = await row.getAttribute('data-runner-id');
      const saved = await page.evaluate(id => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.affinities[id], id);
      expect(saved).toBe('issue-run');
      expect(await history()).toEqual([]);
      await page.evaluate(() => {
        const { config } = window.__nativeFixture.sessions.get('pty-1').feature;
        config.holdOperation = '';
        config.complete();
      });
      if (reject) {
        await expect(page.locator('[data-domain="issue-run"] .runner-row')).toHaveAttribute('data-runner-id', id);
        expect(await history()).toEqual([]);
        expect(await page.evaluate(() => window.__entryDomains[0])).toBe('task-run');
        await home(page);
        await expect(editor).toHaveValue('');
        await editor.press('Control+z');
        await expect(editor).toHaveValue(instruction);
      } else {
        await expect.poll(() => page.evaluate(() => window.__entryPreparing)).toBe(true);
        await expect(taskRow).toHaveAttribute('data-runner-id', id);
        expect(await history()).toEqual([]);
        await page.evaluate(() => window.__releaseEntryPreparation());
        await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.work?.started_event_id)).toBe(0);
        expect(await history()).toEqual([]);
        await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.mode = 'started'; });
        await expect.poll(history).toEqual(['task-run']);
        await expect(taskRow).toHaveAttribute('data-runner-id', id);
        expect([...new Set(await page.evaluate(() => window.__entryDomains))]).toEqual(['task-run']);
      }
      const requests = await page.evaluate(() => {
        const feature = window.__nativeFixture.sessions.get('pty-1').feature;
        return { applies: feature.config.requests.filter(r => r.operation === 'session_config.apply').length,
          submits: feature.requests.filter(r => r.operation === 'work.submit').map(r => r.instruction) };
      });
      expect(requests).toEqual({ applies: 1, submits: reject ? [] : [instruction] });
    });
  }

  test('work Single Entry explicit reuse preserves the selected visible process while always-new ignores it', async ({ page }) => {
    await ready(page); await create(page);
    await expect(quickField(page, 'Account')).toBeEnabled();
    await home(page);

    await chooseAppPreference(page, 'runner', 'allocation', 'reuse-idle');
    await page.keyboard.press('Escape');
    await page.locator('textarea[data-instruction]').fill('reuse once');
    await assign(page);
    await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Runner 1');
    await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
    await home(page);
    await chooseAppPreference(page, 'runner', 'allocation', 'always-new');
    await page.keyboard.press('Escape');
    await page.locator('textarea[data-instruction]').fill('always new');
    await assign(page);
    await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Runner 2');
    const instruction = 'Target\nOwner: Workspace\nProject: agent-workspace\n\nalways new';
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
  test('work Single Entry falls back to supported fresh launch when no spare is ready', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, inputBeforeReady: true }); await page.goto('/');
    const result = await page.evaluate(async () => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const owner = new RunnerSessions({ accountIdentity: { agent_id: 'codex', profile_name: 'first' }, runMode: 'task-run',
        target: { binding_state: 'bound', owner: 'Workspace', project: '' } });
      owner.entry.setDraft('fresh launch once');
      await owner.entry.submit('/fixture/install');
      const session = owner.get(owner.entry.runnerId);
      const result = { count: window.__nativeFixture.count(),
        id: session.control.sessionId, starts: session.control.work.current.work.started_event_id };
      await owner.dispose(); return result;
    });
    expect(result).toEqual({ count: 1, id: 'pty-1', starts: 3 });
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
    await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
    await expect(page.locator('textarea[data-instruction]')).toBeEditable();
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
  });
  for (const language of ['en', 'ko']) {
    test('work Single Entry keeps pending configuration interaction gated in ' + language, async ({ page }) => {
      await ready(page);
      await chooseQuick(page, 'Run Mode', 'Issue Run');
      await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.config.holdOperation = 'session_config.apply'; });
      await page.locator('textarea[data-instruction]').fill('unsent during terminal interaction'); await assign(page);
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.features.results
        .some(r => r.operation === 'session_config.apply' && r.state === 'queued'))).toBe(true);
      await page.evaluate(() => {
        const fixture = window.__nativeFixture.sessions.get('pty-1').feature;
        Object.assign(fixture.features.results.find(r => r.operation === 'session_config.apply'),
          { state: 'pending-interaction', phase: 'awaiting_interaction' });
        fixture.changed();
      });
      await page.waitForFunction(() => JSON.parse(window.__nativeFixture.observed.get('pty-1')).features.results
        .some(r => r.operation === 'session_config.apply' && r.state === 'pending-interaction'));
      await openAppMenu(page, 'runner');
      const allocation = appItem(page, 'allocation');
      await expect(allocation).toHaveAttribute('aria-disabled', 'false');
      await chooseAppPreference(page, 'settings', 'language', language);
      await page.keyboard.press('Escape');
      await page.locator('.xterm-helper-textarea').press('Escape');
      expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation !== 'work.list'))).toEqual([]);
      await page.evaluate(() => { const fixture = window.__nativeFixture.sessions.get('pty-1').feature;
        fixture.config.holdOperation = ''; fixture.config.applyOutcome = 'cancelled'; fixture.config.complete(); });
      await home(page);
      await expect(page.getByRole('button', { name: language === 'en' ? 'Release unsent assignment' : '미전송 배정 해제' })).toHaveCount(0);
      await expect(page.locator('.composer textarea')).toHaveValue('');
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation !== 'work.list'))).toEqual([]);
    });
    test('work Single Entry catalogs configure exact account model Direct Root in ' + language, async ({ page }, info) => {
      await ready(page, { captureHubLog: true });
      await expectQuickChoice(page, 'Model', 'm0');

      await expect(quickField(page, 'Account')).toBeEnabled();
      await chooseQuick(page, 'Account', 'second');
      await expect(quickField(page, 'Model')).toBeEnabled();
      await chooseQuick(page, 'Model', 's2');
      await chooseQuick(page, 'Reasoning effort', 'high');
      await page.getByRole('button', { name: 'Fast off', exact: true }).click();
      await chooseQuick(page, 'Project / Target', 'Exact');
      await chooseQuick(page, 'Run Mode', 'Direct Run');
      await setQuickRoot(page, 'C:/explicit-root');
      await page.locator('textarea[data-instruction]').fill('configured once');
      await assign(page);
      await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
      const result = await page.evaluate(() => ({ current: window.__nativeFixture.sessions.get('pty-1').feature.config.current,
        requests: window.__nativeFixture.sessions.get('pty-1').feature.config.requests,
        safe: JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).singleEntry }));
      expect(result.current).toEqual({ target: 'project:Exact', account: { agent_id: 'codex', profile_name: 'second' },
        model: { id: 's2', reasoning_effort: 'high' }, service_tier: 'fast', run_mode: 'direct-run', root: 'C:/explicit-root' });
      expect(result.safe.accountIdentity).toEqual(result.current.account); expect(result.safe).not.toHaveProperty('account');
      const apply = result.requests.find(r => r.operation === 'session_config.apply');
      expect(apply.desired.account).toEqual(result.current.account);
      await chooseAppPreference(page, 'settings', 'language', language);
      await page.keyboard.press('Escape');
      await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
      await home(page);
      await expect(page.locator('.hub-log-records')).toContainText(language === 'ko' ? '작업 시작' : 'Task started');
      await info.attach('single-entry-work-' + language, { body: await page.screenshot(), contentType: 'image/png' });
    });
  }
  for (const mode of ['pure-direct-run', 'direct-run', 'task-run', 'issue-run']) {
    test('work Single Entry applies Base Run Mode ' + mode, async ({ page }) => {
      await ready(page);
      await page.evaluate(mode => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({ version: 1, language: 'en', theme: 'light',
        singleEntry: { accountIdentity: { agent_id: 'codex', profile_name: 'first' }, runMode: mode,
          ...(['pure-direct-run', 'direct-run'].includes(mode) ? { root: 'C:/explicit-root' } : {}) } })), mode);
      await page.reload();
      await expect(page.locator('.spare-status')).toHaveCount(0);
      await page.locator('textarea[data-instruction]').fill(mode === 'task-run'
        ? 'Target\nOwner: Workspace\nProject: agent-workspace\nGoal\nmode once' : 'mode once'); await assign(page);
      await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.config.current.run_mode)).toBe(mode);
    });
  }
  for (const fault of ['confirmation', 'partial', 'legacy-account', 'inventory']) {
    test('work Single Entry keeps its exact session and supports Undo on ' + fault, async ({ page }) => {
      await ready(page);
      await page.evaluate(fault => {
        const s = window.__nativeFixture.sessions.get('pty-1');
        if (fault === 'confirmation') s.feature.config.planStatus = 'confirmation_required';
        if (fault === 'partial') s.feature.config.applyOutcome = 'partial';
        if (fault === 'inventory') s.items.push({ reference_id: 'a'.repeat(32), display_index: 1, display_name: 'pending', kind: 'file' });
      }, fault);
      if (fault === 'partial' || fault === 'confirmation') {
        await expectQuickChoice(page, 'Model', 'm0');
        await chooseQuick(page, 'Run Mode', 'Issue Run');
        await chooseQuick(page, 'Project / Target', 'Exact');
      }
      if (fault === 'legacy-account') {
        await page.evaluate(() => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: { account: 'first' } })));
        await page.reload(); await expect(page.locator('.spare-status')).toHaveCount(0);
      }
      await page.locator('textarea[data-instruction]').fill('retain this draft'); await assign(page);
      await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Runner 1');
      await home(page); await expect(page.getByRole('button', { name: 'Release unsent assignment' })).toHaveCount(0);
      const input = page.locator('textarea[data-instruction]');
      await expect(input).toHaveValue('');
      await input.press('Control+z');
      await expect(input).toHaveValue('retain this draft');
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation !== 'work.list'))).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
    });
  }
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
    await page.keyboard.press('Control+Shift+End');
    await expect(input).toHaveValue('independent tab draft');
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
    const restore = page.getByRole('button', { name: 'Restore failed draft', exact: true });
    await expect(restore).toBeEnabled();
    await peer.click();
    await expect(input).toHaveValue('Peer draft');
    await expect(page.locator('.attachment-chip')).toContainText('peer.png');
    await page.locator('.runner-row .nav-row').nth(1).click();
    await expect(selected).toContainText('Registered');
    await home(page);
    await restore.click();
    await expect(input).toHaveValue('Keep the rejected origin');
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
  });
}
