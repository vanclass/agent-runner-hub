import { tabAction } from './runner-tab-actions.mjs';
import { quickField, chooseQuick, setQuickRoot } from './quick-settings-actions.mjs';
import { appItem, chooseAppPreference, openAppMenu } from './application-menu.mjs';
export function registerRunnerNavigation({ test, expect, transport, configure, create }) {
  const modes = ['pure-direct-run', 'direct-run', 'task-run', 'issue-run'];
  const domain = (page, mode) => page.locator(`[data-domain="${mode}"]`);
  const ids = locator => locator.locator('.runner-row').evaluateAll(rows => rows.map(r => r.dataset.runnerId));
  const presentation = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation);
  async function selectedPty(page) {
    const output = page.locator('.xterm-rows');
    await expect(output).toContainText(/pty-\d+:/);
    return (await output.innerText()).match(/pty-\d+/)[0];
  }
  async function display(page, value) {
    await chooseAppPreference(page, 'view', 'domain', value);
    await page.keyboard.press('Escape');
  }
  async function workloadPlacementFixture(page, promoted) {
    await page.evaluate(async promoted => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke, fixture = window.__nativeFixture;
      const state = window.__workloadPlacement = { updates: [], standby: 'pty-' + fixture.count() };
      const enable = id => {
        const { features } = fixture.sessions.get(id).control;
        features.recovery = { version: 1, operations: ['recovery.adopt'], families: ['issue-run'] };
        features.workloadActions = { version: 1, operations: ['workload.reissue', 'workload.settle'] };
      };
      if (promoted) {
        enable(state.standby);
        await fixture.publish(state.standby);
      }
      native.invoke = async (command, args) => {
        if (command === 'plugin:event|emit_to' && args.event === 'workload-action-update')
          state.updates.push(args.payload);
        if (command === 'runner_feature' && ['recovery.adopt', 'workload.reissue', 'workload.settle'].includes(args.request.request.operation)) {
          state.dispatched = structuredClone(args);
          return { state: 'submitted', id: 7900, generation: fixture.sessions.get(args.id).control.features.generation };
        }
        const result = await invoke(command, args);
        if (command === 'pty_open') enable(result);
        return result;
      };
    }, promoted);
  }
  async function startWorkloadPlacement(page, action) {
    const reference = { version: 1, family: 'issue-run', issue_run_id: 'ir-41',
      created_by_runner_session_id: 'origin', creation_provenance_digest: 'a'.repeat(64) };
    const selection = action === 'settle' ? { candidate_id: 'task-fixture', evidence: 'b'.repeat(64) }
      : { issue_run_id: 'ir-41', evidence: 'b'.repeat(64) };
    const operation = { recover: 'recovery.adopt', reissue: 'workload.reissue', settle: 'workload.settle' }[action];
    const fields = { api_version: 1, ...(action === 'recover' ? { reference } : { selection }) };
    await page.evaluate(({ action, operation, fields }) => {
      window.__nativeFixture.nativeEvent('workload-action-start', {
        id: 'workload-placement', action, candidate: { eligible: true, delivery: { operation, fields } },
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
      if (action === 'recover') Object.assign(result.reply, { reference: proof.reference, run_mode: 'issue-run',
        recovery_status: { cancelled: 'cancelled', failed: 'blocked', unverified: 'unverified' }[scenario] ?? 'recovered' });
      if (action === 'reissue') Object.assign(result.reply, { selection: proof.selection, original_issue_run_id: 'ir-41',
        new_issue_run_id: 'ir-42', execution_outcome: 'not_started', run_mode: 'issue-run' });
      if (action === 'settle') Object.assign(result.reply, { selection: proof.selection, outcome: 'success', worktree_absent: true });
      fixture.sessions.get('pty-1').control.features.results.push(result);
      await fixture.publish('pty-1');
      const { control } = fixture.sessions.get(dispatched.id);
      if (scenario === 'superseded') control.runnerSessionId = 'competing-runner';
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
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.some(a => a.id === 'pty-2'))).toBe(true);
      await display(page, 'run-mode');
      const promoted = scenario !== 'fresh';
      await workloadPlacementFixture(page, promoted);
      const proof = await startWorkloadPlacement(page, action);
      const destination = await page.locator('.runner-row').evaluateAll(
        (rows, peer) => rows.find(r => r.dataset.runnerId !== peer)?.dataset.runnerId, peer);
      expect(destination).toBeTruthy();
      const tab = page.locator(`.runner-row[data-runner-id="${destination}"]`);
      await expect(domain(page, action === 'settle' ? 'task-run' : 'issue-run').locator(tab)).toBeVisible();
      await expect.poll(async () => (await presentation(page)).affinities[destination]).toBe('task-run');
      const before = await presentation(page);
      expect(before.executedModes).toEqual([]);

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
      if (scenario === 'reissue') expect((await finished()).result).toMatchObject({
        original_issue_run_id: 'ir-41', new_issue_run_id: 'ir-42', execution_outcome: 'not_started',
      });
      await info.attach('destination-affinity', { contentType: 'application/json', body: JSON.stringify({
        scenario, destination, promoted, before: before.affinities[destination], after: after.affinities[destination],
        outcome: expected,
      }) });
    });
  }
  async function publish(page, pty, mode, started = true, outcome = 'succeeded') {
    await page.evaluate(async ({ pty, mode, started, outcome }) => {
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const f = window.__nativeFixture.sessions.get(pty).feature;
      const event = Math.max(0, ...[...f.observations.values()].map(w => w.event_id)) + 1;
      const work = terminalWork(event, event, { run_mode: mode,
        started_event_id: started ? event : 0, state: started || outcome === 'unknown' ? outcome : 'rejected',
        admission: started ? 'admitted' : outcome === 'unknown' ? 'unknown' : 'rejected',
        terminal: true, outcome: started || outcome === 'unknown' ? outcome : 'rejected' });
      f.observations.set(work.observation_id, work);
      f.push(work, 'created');
    }, { pty, mode, started, outcome });
  }
  test('navigation confirmed unknown outcome creates domain and current affinity retained after reload', async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
    const id = await page.locator('.runner-row').getAttribute('data-runner-id');
    await display(page, 'run-mode');
    await publish(page, 'pty-1', 'issue-run', false, 'unknown');
    await page.waitForTimeout(2100);
    await expect(page.locator('.runner-row')).toHaveAttribute('data-runner-id', id);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.executedModes)).toEqual([]);
    await publish(page, 'pty-1', 'task-run');
    await expect(domain(page, 'task-run').locator('.runner-row')).toHaveAttribute('data-runner-id', id);
    await publish(page, 'pty-1', 'issue-run', true, 'unknown');
    await expect(domain(page, 'issue-run').locator('.runner-row')).toHaveAttribute('data-runner-id', id);
    await expect(domain(page, 'task-run')).toHaveCount(0);
    await expect(domain(page, 'issue-run').locator('.status-dot.idle')).toBeVisible();
    await expect(page.locator('.runner-management')).toHaveCount(0);
    const heading = domain(page, 'issue-run').locator('.sidebar-label');
    await expect(heading).toHaveText('Issue Run');
    const entryBox = await page.locator('.single-entry').boundingBox();
    expect((await heading.boundingBox()).y - entryBox.y - entryBox.height).toBe(24);
    const presentation = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation);
    expect(presentation.executedModes).toEqual(['task-run', 'issue-run']);
    expect(presentation.affinities[id]).toBe('issue-run');
    await info.attach('unknown-outcome-domain', { body: await page.screenshot(), contentType: 'image/png' });
    await page.reload();
    await expect(domain(page, 'issue-run').locator('.runner-row')).toHaveAttribute('data-runner-id', id);
    await expect(domain(page, 'task-run')).toHaveCount(0);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation)).toEqual(presentation);
    await info.attach('unknown-outcome-restored', { body: await page.screenshot(), contentType: 'image/png' });
    await tabAction(domain(page, 'issue-run').locator('.runner-row'), 'close');
    await page.getByRole('dialog').locator('.tab-close-confirm').click();
    await expect(page.locator('.runner-domain, .add-runner')).toHaveCount(0);
    await expect(page.locator('.single-entry')).toBeVisible();
    await expect(page.locator('.runner-management')).toHaveCount(0);
    await openAppMenu(page, 'runner');
    await expect(appItem(page, 'restart-all')).toBeEnabled();
    await page.keyboard.press('Escape');
    await display(page, 'unified');
    await expect(domain(page, 'runner').locator('.add-runner')).toBeEnabled();
  });
  test('navigation Runner mode edit immediately moves the same session before submission', async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
    const id = await page.locator('.runner-row').getAttribute('data-runner-id');
    await create(page);
    const other = await page.locator('.runner-row.active').getAttribute('data-runner-id');
    const editor = page.locator('textarea[data-instruction]');
    const single = page.getByRole('button', { name: 'Single Entry', exact: true });
    const editDraft = async (tab, first, last) => {
      await tab.click();
      await expect(editor).toBeEditable();
      await editor.click();
      await page.keyboard.insertText(first);
      await page.keyboard.insertText(last);
      await expect(editor).toHaveValue(first + last);
    };
    const deliveryCounts = () => page.evaluate(() => {
      const fixture = window.__nativeFixture;
      return {
        work: [...fixture.sessions.values()].flatMap(session => session.feature.requests)
          .filter(request => request.operation === 'work.submit').length,
        apply: [...fixture.sessions.values()].flatMap(session => session.feature.config.requests)
          .filter(request => request.operation === 'session_config.apply').length,
        commands: fixture.commands.length,
        writes: fixture.writes.length,
      };
    });
    const beforeEdits = await deliveryCounts();
    await editDraft(page.locator(`[data-runner-id="${other}"] .nav-row`), 'Peer Runner', ' draft');
    await editDraft(single, 'Single Entry', ' draft');
    await page.locator(`[data-runner-id="${id}"] .nav-row`).click();
    await publish(page, 'pty-1', 'issue-run'); await display(page, 'run-mode');
    await expect(domain(page, 'issue-run').locator('.runner-row')).toHaveAttribute('data-runner-id', id);
    await expect.poll(() => ids(page)).toEqual([other, id]);
    const mode = quickField(page, 'Run Mode');
    await expect(domain(page, 'direct-run')).toHaveCount(0);
    const text = page.locator('.composer textarea');
    const moved = page.locator(`[data-runner-id="${id}"] .nav-row`);
    await editDraft(moved, 'move this', ' existing Runner');
    const before = await page.evaluate(() => ({ native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed }));
    await chooseQuick(page, 'Run Mode', 'Direct Run');
    await setQuickRoot(page, 'C:/navigation-root');
    await expect(domain(page, 'direct-run').locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
    await expect(page.locator(`[data-runner-id="${id}"]`)).toHaveCount(1);
    await expect(domain(page, 'issue-run')).toHaveCount(0);
    await expect(mode).toHaveText('Direct Run');
    await page.evaluate(async () => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get('pty-1').feature.config.current.run_mode = 'issue-run';
      await fixture.publish('pty-1');
    });
    await expect(mode).toHaveText('Issue Run');
    await expect(domain(page, 'direct-run').locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
    await expect(text).toHaveValue('move this existing Runner');
    await expect.poll(() => ids(page)).toEqual([id, other]);
    await single.click();
    await page.keyboard.press('Control+1');
    await expect(moved).toHaveAttribute('aria-current', 'page');
    await expect(moved).toBeFocused();
    await expect(editor).toHaveValue('move this existing Runner');
    await editor.press('Control+z');
    await expect(editor).toHaveValue('move this');
    await editor.press('Control+y');
    await expect(editor).toHaveValue('move this existing Runner');
    await single.click();
    await expect(editor).toHaveValue('Single Entry draft');
    await page.locator(`[data-runner-id="${other}"] .nav-row`).click();
    await expect(editor).toHaveValue('Peer Runner draft');
    expect(await deliveryCounts()).toEqual({ ...beforeEdits, apply: beforeEdits.apply + 1 });
    await moved.click();
    await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
    expect(await page.evaluate(() => ({ native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed }))).toEqual(before);
    await page.evaluate(() => {
      const f = window.__nativeFixture.sessions.get('pty-1').feature;
      const old = f.observations.get('terminal:1');
      const work = { ...old, event_id: old.event_id + 1, owner_revision: old.owner_revision + 1 };
      f.observations.set(work.observation_id, work);
      f.push(work, 'updated');
    });
    await expect(domain(page, 'direct-run').locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
    await expect(domain(page, 'issue-run')).toHaveCount(0);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
      .filter(r => r.operation === 'work.submit'))).toEqual([]);
    await page.locator(`[data-runner-id="${other}"] .nav-row`).click();
    await expect(mode).toHaveText('Task Run');
    await page.locator(`[data-runner-id="${id}"] .nav-row`).click();
    await expect(text).toHaveValue('move this existing Runner');
    await info.attach('immediate-tab-mode-move', { body: await page.screenshot(), contentType: 'image/png' });
  });
  for (const apply of [true, false, 'exit']) {
    test(`navigation Pure Direct plus waits for explicit Root (apply=${apply})`, async ({ page }) => {
      await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
      const peerPty = await selectedPty(page);
      await chooseQuick(page, 'Run Mode', 'Pure Direct Run');
      await setQuickRoot(page, 'C:/peer-root');
      await display(page, 'run-mode');
      const pure = domain(page, 'pure-direct-run');
      await pure.locator('.add-runner').click();
      const dialog = page.getByRole('dialog', { name: 'Pure Direct Run' });
      await expect(dialog).toBeVisible();
      await expect(pure.locator('.runner-row')).toHaveCount(2);
      const newPty = await selectedPty(page);
      expect(newPty).not.toBe(peerPty);
      if (apply === 'exit') {
        await page.evaluate(id => window.__nativeFixture.exit(id, 23), newPty);
        await expect(page.getByRole('alert').filter({ hasText: 'RUNNER_ASSIGNMENT_UNAVAILABLE' })).toBeVisible();
      } else if (apply) {
        await dialog.getByRole('textbox').fill('C:/created-root');
        await dialog.getByRole('button', { name: 'Apply' }).click();
        await expect(pure.locator('.runner-row.active')).toHaveCount(1);
        await expect(quickField(page, 'Run Mode')).toHaveText('Pure Direct Run');
      } else {
        await page.keyboard.press('Escape');
        await expect(pure.locator('.runner-row.active')).toHaveCount(1);
        await expect(page.getByRole('alert').filter({ hasText: 'RUNNER_ASSIGNMENT_CANCELLED' })).toBeVisible();
        await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
      }
      await expect(dialog).toHaveCount(0);
      const observed = await page.evaluate(({ peerPty, newPty }) => {
        const { sessions } = window.__nativeFixture;
        return { peer: sessions.get(peerPty).feature.config.current, created: sessions.get(newPty).feature.config.current,
          submit: [...sessions.values()].flatMap(s => s.feature.requests).filter(r => r.operation === 'work.submit') };
      }, { peerPty, newPty });
      expect(observed.peer).toMatchObject({ run_mode: 'pure-direct-run', root: 'C:/peer-root' });
      expect(observed.created).toMatchObject(apply === true
        ? { run_mode: 'pure-direct-run', root: 'C:/created-root' } : { run_mode: 'task-run', root: '' });
      expect(observed.submit).toEqual([]);
    });
  }
  test('navigation queues Direct and Pure Direct Root requests for their original Runners', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page);
    await create(page); await chooseQuick(page, 'Run Mode', 'Direct Run'); await setQuickRoot(page, 'C:/direct-peer');
    await create(page); await chooseQuick(page, 'Run Mode', 'Pure Direct Run'); await setQuickRoot(page, 'C:/pure-peer');
    await display(page, 'run-mode');
    const direct = domain(page, 'direct-run'), pure = domain(page, 'pure-direct-run');
    await page.evaluate(() => {
      document.querySelector('[data-domain="direct-run"] .add-runner').click();
      document.querySelector('[data-domain="pure-direct-run"] .add-runner').click();
    });
    await expect(direct.locator('.runner-row')).toHaveCount(2);
    await expect(pure.locator('.runner-row')).toHaveCount(2);
    const first = page.getByRole('dialog', { name: 'Direct Run', exact: true });
    const second = page.getByRole('dialog', { name: 'Pure Direct Run', exact: true });
    await expect(first).toHaveAccessibleDescription('Runner 3');
    await expect(second).toHaveCount(0);
    await first.getByRole('textbox').fill('C:/cancelled-root');
    await page.keyboard.press('Escape');
    await expect(second).toHaveAccessibleDescription('Runner 4');
    await expect(second.getByRole('textbox')).toHaveValue('');
    await second.getByRole('textbox').fill('C:/kept-root');
    await second.getByRole('button', { name: 'Apply' }).click();
    await expect(quickField(page, 'Run Mode')).toHaveText('Pure Direct Run');
    const purePty = await selectedPty(page);
    await direct.locator('.runner-row .nav-row').last().click();
    await expect(page.getByRole('alert').filter({ hasText: 'RUNNER_ASSIGNMENT_CANCELLED' })).toBeVisible();
    const directPty = await selectedPty(page);
    const settings = await page.evaluate(ids => ids.map(id => window.__nativeFixture.sessions.get(id).feature.config.current),
      [directPty, purePty]);
    expect(settings[0]).toMatchObject({ run_mode: 'task-run', root: '' });
    expect(settings[1]).toMatchObject({ run_mode: 'pure-direct-run', root: 'C:/kept-root' });
  });

  for (const [outcome, diagnostic = outcome] of [
    ['rejected'], ['mismatch'], ['failed'], ['uncertain'], ['confirmation_required'],
    ['plan-outcome-unknown', 'uncertain'], ['plan-failure', 'failed'],
  ]) {
    test(`navigation concurrent Issue and Task additions preserve unresolved Issue placement after ${outcome}`, async ({ page }) => {
      await transport(page, undefined, { auto: true, work: true, captureHubLog: true, quickConfirm: true, quickAccept: true });
      await configure(page); await create(page);
      await chooseQuick(page, 'Run Mode', 'Issue Run');
      const issuePty = await selectedPty(page);
      await create(page);
      const taskPty = await selectedPty(page);
      await display(page, 'run-mode');
      const issue = domain(page, 'issue-run'), task = domain(page, 'task-run');
      const oldIssue = await ids(issue), oldTask = await ids(task);
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.size)).toBe(3);
      await page.evaluate(async ({ outcome, issuePty, taskPty }) => {
        const fixture = window.__nativeFixture;
        for (const [id, session] of fixture.sessions) {
          if (id === issuePty || id === taskPty) continue;
          session.control.observation.attention.account_setup_required = true;
          await fixture.publish(id);
        }
        const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
        let launches = 0;
        native.invoke = async (command, args) => {
          if (command !== 'pty_open' || ++launches !== 2) return invoke(command, args);
          const id = await invoke(command, args);
          const config = window.__nativeFixture.sessions.get(id).feature.config;
          config.current.target = 'project:Exact';
          if (outcome === 'rejected') config.applyOutcome = 'rejected';
          else if (outcome === 'mismatch') config.fault = 'applied-mode-mismatch';
          else if (outcome === 'uncertain') config.applyOutcome = 'unknown';
          else if (outcome === 'plan-outcome-unknown' || outcome === 'plan-failure') {
            config.planStatus = 'confirmation_required';
            config.planReceiptState = outcome === 'plan-outcome-unknown' ? 'outcome-unknown' : 'failure';
          }
          else config.planStatus = outcome === 'failed' ? 'invalid' : outcome;
          window.__heldIssuePty = id;
          await new Promise(resolve => { window.__releaseIssueAdd = resolve; });
          return id;
        };
      }, { outcome, issuePty, taskPty });
      // Hold the second independent Issue launch while allowing the first to proceed.
      await issue.locator('.add-runner').evaluate(button => { button.click(); button.click(); });
      await expect(issue.locator('.runner-row')).toHaveCount(oldIssue.length + 2);
      const held = await issue.locator('.runner-row.active').getAttribute('data-runner-id');
      expect(await ids(task)).toEqual(oldTask);
      await expect(task.locator('.add-runner')).toBeEnabled();
      await task.locator('.add-runner').click();
      await expect(task.locator('.runner-row')).toHaveCount(oldTask.length + 1);
      const laterPty = await selectedPty(page);
      await expect.poll(() => page.evaluate(() => typeof window.__releaseIssueAdd)).toBe('function');
      const heldPty = await page.evaluate(() => window.__heldIssuePty);
      expect(laterPty).not.toBe(heldPty);
      const heldRow = issue.locator(`[data-runner-id="${held}"]`);
      await tabAction(heldRow, 'rename');
      const name = 'Requested Issue Runner';
      const rename = page.getByRole('textbox', { name: 'Runner name', exact: true });
      await rename.fill(name);
      await rename.press('Enter');
      await page.evaluate(() => window.__releaseIssueAdd());
      await heldRow.locator('.nav-row').click();
      await expect(page.getByRole('alert').filter({ hasText: `RUNNER_ASSIGNMENT_${diagnostic.toUpperCase()}` })).toBeVisible();
      expect(await selectedPty(page)).toBe(heldPty);
      await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
      const expectedEvents = {
        rejected: [['configuration-apply', 'rejected']],
        mismatch: [['configuration-apply', 'applied'], ['runner-mode-assignment', 'mismatch']],
        uncertain: [['configuration-apply', 'unknown']],
        failed: [['runner-mode-assignment', 'failed']],
        confirmation_required: [['runner-mode-assignment', 'confirmation_required']],
        'plan-outcome-unknown': [['runner-mode-assignment', 'uncertain']],
        'plan-failure': [['runner-mode-assignment', 'failed']],
      };
      await expect.poll(() => page.evaluate(name => window.__nativeFixture.logRecords.filter(event => event.runner === name
        && ['configuration-apply', 'runner-mode-assignment'].includes(event.operation))
        .map(event => [event.operation, event.actual, event.target]), name))
        .toEqual(expectedEvents[outcome].map(event => [...event, 'Project/Exact']));
      const presentation = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation);
      expect(presentation.requestedPlacements[held]).toBe('issue-run');
      expect(presentation.affinities[held]).toBe('task-run');
      expect(presentation.executedModes).toEqual([]);
      expect(await page.evaluate(() => window.__nativeFixture.closed.includes(window.__heldIssuePty))).toBe(false);
      if (outcome === 'confirmation_required') {
        await page.getByRole('button', { name: 'Release the current context and Target with /clear' }).click();
        await page.getByRole('button', { name: 'Release context', exact: true }).click();
        await expect(page.getByText('Runner finished the interaction.', { exact: false })).toBeVisible();
        const readPlacement = () => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation);
        expect((await readPlacement()).requestedPlacements[held]).toBe('issue-run');
        await chooseQuick(page, 'Run Mode', 'Issue Run');
        await expect.poll(async () => (await readPlacement()).affinities[held]).toBe('issue-run');
        expect((await readPlacement()).requestedPlacements?.[held]).toBeUndefined();
        await expect(page.getByRole('alert').filter({ hasText: 'RUNNER_ASSIGNMENT_CONFIRMATION_REQUIRED' })).toHaveCount(0);
      } else if (outcome === 'plan-outcome-unknown' || outcome === 'plan-failure') {
        await expect(page.getByRole('alert').filter({ hasText: 'RUNNER_ASSIGNMENT_CONFIRMATION_REQUIRED' })).toHaveCount(0);
        await expect(page.getByRole('status').filter({ hasText: 'Use the supported Runner interaction controls' })).toHaveCount(0);
        await expect(page.getByRole('button', {
          name: /Release the current context and Target with \/clear|Open Account reservation|Open \/.* in Runner/,
        })).toHaveCount(0);
      }
      if (outcome === 'mismatch') {
        await expect(page.locator('.quick-feedback')).toHaveText('The Runner confirmed a different mode.');
        await expect(page.locator('.hub-activity')).toHaveText('Hub The Runner confirmed a different mode.');
        await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
        await expect(page.getByRole('region', { name: 'Hub log' })).toContainText('RUNNER_ASSIGNMENT_MISMATCH');
      }
      if (outcome === 'rejected' || outcome === 'failed') {
        if (outcome === 'rejected')
          await expect(page.locator('.hub-activity')).toHaveText('Hub The settings request was rejected.');
        if (outcome === 'rejected') await page.evaluate(async id => {
          const fixture = window.__nativeFixture;
          fixture.sessions.get(id).feature.config.current.run_mode = 'issue-run';
          await fixture.publish(id);
        }, heldPty);
        else await publish(page, heldPty, 'issue-run');
        await expect(page.getByRole('alert').filter({ hasText: `RUNNER_ASSIGNMENT_${diagnostic.toUpperCase()}` })).toHaveCount(0);
        await expect(page.locator('.hub-activity')).toBeEmpty();
        await expect.poll(() => page.evaluate(id => {
          const presentation = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation;
          return [presentation.affinities[id], presentation.requestedPlacements?.[id] ?? null];
        }, held)).toEqual(['issue-run', null]);
        await expect.poll(() => page.evaluate(name => window.__nativeFixture.logRecords
          .filter(event => event.runner === name && ['configuration-apply', 'runner-mode-assignment'].includes(event.operation))
          .map(event => [event.operation, event.actual, event.target]), name))
          .toEqual(expectedEvents[outcome].map(event => [...event, 'Project/Exact']));
      }
      await page.reload();
      await expect(issue.locator(`[data-runner-id="${held}"]`)).toBeVisible();
    });
  }
  for (const initial of ['matching', 'different', 'failed']) {
    test(`navigation settles domain Add from a delayed first observation (${initial})`, async ({ page }) => {
      await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
      await page.evaluate(async initial => {
        const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
        const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
        bridge.invoke = async (command, args) => {
          const result = await invoke(command, args);
          if (command === 'pty_open') {
            const fixture = window.__nativeFixture.sessions.get(result);
            fixture.inputReady = new Promise(resolve => { fixture.releaseFirstObservation = resolve; });
          }
          return result;
        };
        const owner = new RunnerSessions();
        const mode = initial === 'matching' ? 'task-run' : 'issue-run';
        window.__delayedAdd = { owner, ...owner.add('/fixture/install', mode) };
      }, initial);
      await expect.poll(() => page.evaluate(() => window.__delayedAdd.session.control.sessionId)).toBeTruthy();
      const result = await page.evaluate(async initial => {
        const { owner, session, launched } = window.__delayedAdd;
        const id = session.control.sessionId, fixture = window.__nativeFixture.sessions.get(id);
        const pending = session.modeAssignment?.state;
        let submitted;
        if (initial === 'different') {
          session.setDraft('Wait for the assigned Issue Run mode');
          submitted = session.submit();
        }
        fixture.subscription = null;
        if (initial === 'failed') {
          fixture.control.unverified = true;
          fixture.control.observationFailure = { requestId: 2, status: 'rejected', phase: 'completed', code: 'OBSERVE_FAILED' };
        }
        fixture.releaseFirstObservation();
        await launched;
        await submitted;
        const mutations = fixture.feature.config.requests.filter(r => /\.(plan|apply)$/.test(r.operation));
        const failure = session.modeAssignment?.failure?.status;
        const workMode = submitted && fixture.feature.work?.run_mode;
        await owner.dispose();
        return { pending, operations: mutations.map(r => r.operation), failure, workMode };
      }, initial);
      expect(result).toEqual({ pending: 'pending', operations: initial === 'different' ? ['session_config.plan', 'session_config.apply'] : [],
        failure: initial === 'failed' ? 'unavailable' : undefined,
        workMode: initial === 'different' ? 'issue-run' : undefined });
    });
  }
  for (const source of ['fresh', 'retired', 'spare']) {
    test(`navigation manual Add applies authenticated Run Mode with ${source} background state`, async ({ page }) => {
      await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
      await page.evaluate(async source => {
        const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
        const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
        const location = '/fixture/install';
        const owner = window.__domainOwner = new RunnerSessions();
        window.__domainInstallation = await resolveRunnerInstallation(location);
        if (source !== 'fresh') owner.setInstallation(window.__domainInstallation);
        if (source === 'retired') {
          const { session, launched } = owner.create(location); await launched;
          await session.control.fresh();
          window.__retiredRunner = session;
        }
      }, source);
      if (source === 'retired') {
        await expect.poll(() => page.evaluate(() => window.__retiredRunner.reusableIdle)).toBe(true);
        await page.evaluate(() => window.__domainOwner.close(window.__retiredRunner.view.id));
      }
      if (source === 'spare') await expect.poll(() => page.evaluate(() => window.__domainOwner.poolSnapshot.state)).toBe('ready');
      const result = await page.evaluate(async () => {
        const owner = window.__domainOwner, installation = window.__domainInstallation;
        const { session, launched, promoted } = owner.add(installation.root, 'issue-run');
        await launched;
        const config = window.__nativeFixture.sessions.get(session.control.sessionId).feature.config;
        const result = { reused: session === window.__retiredRunner, promoted: !!promoted,
          visible: owner.navigation.project(owner.getSnapshot(), 'run-mode').map(d => d.id),
          mode: config.current.run_mode, applies: config.requests.filter(r => r.operation === 'session_config.apply').length,
          submits: [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature?.requests ?? [])
            .filter(r => r.operation === 'work.submit').length };
        await owner.dispose();
        return result;
      });
      expect(result).toEqual({ reused: source === 'retired', promoted: source === 'spare', visible: ['issue-run'],
        mode: 'issue-run', applies: 1, submits: 0 });
    });
  }

  for (const source of ['fresh', 'promoted standby']) {
    test(`navigation sidebar plus places the ${source} tab before configuration settles`, async ({ page }, info) => {
      await transport(page, undefined, { auto: true, work: true });
      await configure(page);
      await create(page);
      await chooseQuick(page, 'Run Mode', 'Issue Run');
      const peerPty = await selectedPty(page);
      await display(page, 'run-mode');
      const issue = domain(page, 'issue-run');
      const previous = await ids(issue);
      const { standby, existing } = await page.evaluate(async ({ source, peerPty }) => {
        const fixture = window.__nativeFixture;
        const existing = [...fixture.sessions.keys()];
        const standby = existing.find(id => id !== peerPty);
        if (!fixture.acknowledgements.some(ack => ack.id === standby)) throw new Error('Expected a prepared standby');
        if (source === 'fresh') {
          fixture.sessions.get(standby).control.observation.attention.account_setup_required = true;
          await fixture.publish(standby);
        }
        const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
        native.invoke = async (command, args) => {
          if (command === 'runner_feature' && args.request.request.operation === 'session_config.plan' && !window.__heldAddPty) {
            window.__heldAddPty = args.id;
            await new Promise(resolve => { window.__releaseAddPlan = resolve; });
          }
          return invoke(command, args);
        };
        return { standby, existing };
      }, { source, peerPty });
      await issue.locator('.add-runner').click();
      await expect(issue.locator('.runner-row')).toHaveCount(previous.length + 1);
      const added = issue.locator('.runner-row.active');
      await expect(added).toBeVisible();
      const tab = await added.getAttribute('data-runner-id');
      expect(tab).toBeTruthy();
      expect(previous).not.toContain(tab);
      await expect.poll(() => page.evaluate(() => window.__heldAddPty)).toBeTruthy();
      const pty = await selectedPty(page);
      expect(await page.evaluate(() => window.__heldAddPty)).toBe(pty);
      if (source === 'fresh') expect(existing).not.toContain(pty);
      else expect(pty).toBe(standby);
      await expect(added).toHaveAttribute('data-runner-id', tab);
      await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
      const before = await presentation(page);
      expect(before.requestedPlacements[tab]).toBe('issue-run');
      expect(before.executedModes).toEqual([]);

      await page.evaluate(() => window.__releaseAddPlan());
      await expect(quickField(page, 'Run Mode')).toHaveText('Issue Run');
      await expect(added).toHaveAttribute('data-runner-id', tab);
      await expect.poll(async () => (await presentation(page)).affinities[tab]).toBe('issue-run');
      const after = await presentation(page);
      expect(after.requestedPlacements?.[tab]).toBeUndefined();
      expect(after.executedModes).toEqual([]);
      expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
        .filter(request => request.operation === 'work.submit'), pty)).toEqual([]);
      await info.attach('sidebar-add-placement', { contentType: 'application/json', body: JSON.stringify({
        source, tab, pty, standby, pendingPlacement: before.requestedPlacements[tab], settledAffinity: after.affinities[tab],
      }) });
    });
  }

  test('navigation manual Add leaves a mode-incompatible standby available', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
    await page.evaluate(async () => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
      const owner = window.__incompatibleAdd = new RunnerSessions();
      owner.setInstallation(await resolveRunnerInstallation('/fixture/install'));
    });
    await expect.poll(() => page.evaluate(() => {
      const owner = window.__incompatibleAdd;
      return owner.poolSnapshot.state === 'ready'
        && owner.pool.optionsSource?.control.config.currentCatalog?.options.run_modes.includes('issue-run');
    })).toBe(true);
    const outcome = await page.evaluate(async () => {
      const owner = window.__incompatibleAdd, standby = owner.pool.optionsSource;
      const modes = standby.control.config.currentCatalog.options.run_modes;
      const index = modes.indexOf('issue-run');
      modes.splice(index, 1);
      const { session, launched } = owner.add('/fixture/install', 'issue-run');
      modes.splice(index, 0, 'issue-run');
      await launched;
      const config = window.__nativeFixture.sessions.get(session.control.sessionId).feature.config;
      const result = { reused: session === standby, retained: owner.pool.optionsSource === standby,
        mode: config.current.run_mode, pool: owner.poolSnapshot.state };
      await owner.dispose();
      return result;
    });
    expect(outcome).toEqual({ reused: false, retained: true, mode: 'issue-run', pool: 'ready' });
  });

  for (const source of ['fresh', 'retired', 'prepared']) {
    test(`navigation Single Entry publishes the requested domain for a ${source} Runner`, async ({ page }) => {
      await transport(page, undefined, { auto: true, work: true }); await page.goto('/');
      await page.evaluate(async source => {
        const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
        const location = '/fixture/install';
        const owner = window.__entryOwner = new RunnerSessions({
          runMode: 'issue-run', accountIdentity: { agent_id: 'codex', profile_name: 'first' },
        });
        if (source === 'prepared') owner.setInstallation({ root: location, python: '/fixture/python' });
        if (source === 'retired') {
          const { session, launched } = owner.create(location); await launched;
          await session.control.fresh();
          window.__entryRetired = session;
        }
      }, source);
      if (source === 'retired') {
        await expect.poll(() => page.evaluate(() => window.__entryRetired.reusableIdle)).toBe(true);
        await page.evaluate(() => window.__entryOwner.close(window.__entryRetired.view.id));
        await expect.poll(() => page.evaluate(() => window.__entryRetired.view.closing)).toBe(false);
      }
      if (source === 'prepared')
        await expect.poll(() => page.evaluate(() => window.__entryOwner.poolSnapshot.state)).toBe('ready');
      const result = await page.evaluate(async () => {
        const owner = window.__entryOwner;
        const seen = new Set();
        owner.subscribe(() => owner.navigation.project(owner.getSnapshot(), 'run-mode').forEach(domain => seen.add(domain.id)));
        owner.entry.setDraft('Start the issue.');
        await owner.entry.submit('/fixture/install');
        const session = owner.get(owner.entry.runnerId);
        const result = { domains: [...seen], reused: session === window.__entryRetired,
          affinity: owner.navigation.snapshot.affinities[session.view.id],
          mode: session.control.work.current?.work?.run_mode };
        await owner.dispose();
        return result;
      });
      expect(result).toEqual({ domains: ['issue-run'], reused: source === 'retired', affinity: 'issue-run', mode: 'issue-run' });
    });
  }

  test('navigation unstarted tab survives display toggles and reload without false history or process counts', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
    const id = await page.locator('.runner-row').getAttribute('data-runner-id');
    await page.locator('.composer textarea').fill('retained draft');
    for (const value of ['run-mode', 'unified', 'run-mode']) {
      await display(page, value);
      await expect(page.locator('.runner-row')).toHaveCount(1);
      await expect(page.locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
      await expect(page.locator('.composer textarea')).toHaveValue('retained draft');
      await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    }
    await page.reload();
    await expect(page.locator('.runner-row')).toHaveAttribute('data-runner-id', id);
    await expect(domain(page, 'runner')).toHaveCount(0);
    await page.locator('.runner-row .nav-row').click();
    await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.executedModes)).toEqual([]);
  });
  async function hoverDrop(page, from, to, after) {
    const a = await from.boundingBox(), b = await to.boundingBox();
    await page.mouse.move(a.x + 45, a.y + a.height / 2); await page.mouse.down();
    const y = after ? b.y + b.height - 2 : b.y + 2;
    await page.mouse.move(b.x + 50, y, { steps: 12 });
    return { from: a, target: b, x: b.x + 50, y };
  }
  async function expectDragCleared(page) {
    await expect(page.locator('.runner-drag-preview, .runner-drop-space, [data-drag-origin]')).toHaveCount(0);
    await expect(page.locator('.runner-row[style*="translateY"]')).toHaveCount(0);
    await expect(page.locator('.sidebar')).not.toHaveAttribute('data-tab-drag', /./);
  }
  async function observeRelease(page, list) {
    await list.evaluate(list => {
      window.__navigationRelease = new Promise(resolve => {
        window.addEventListener('pointerup', () => {
          const start = performance.now();
          const sample = () => ({
            ms: performance.now() - start,
            rows: [...list.querySelectorAll('.runner-row')].map(row => ({
              id: row.dataset.runnerId, y: row.getBoundingClientRect().top,
              layout: row.offsetTop, transform: getComputedStyle(row).transform,
            })),
          });
          const before = sample();
          const anchor = list.querySelector('.runner-drop-space')?.dataset.before;
          const frames = [];
          const tick = () => {
            frames.push(sample());
            if (frames.at(-1).ms < 350) requestAnimationFrame(tick);
            else resolve({ before, anchor, frames });
          };
          requestAnimationFrame(tick);
        }, { capture: true, once: true });
      });
    });
  }
  function expectPeerSettlement({ before, frames }, initial, expected, dragged) {
    for (const [index, id] of expected.entries()) {
      if (id === dragged) continue;
      const start = initial.find(row => row.id === id).y, destination = initial[index].y;
      const samples = [before, ...frames].map(frame => frame.rows.find(row => row.id === id).y);
      const direction = Math.sign(destination - start);
      for (const [frame, y] of samples.entries()) {
        expect(y).toBeGreaterThanOrEqual(Math.min(start, destination) - 1);
        expect(y).toBeLessThanOrEqual(Math.max(start, destination) + 1);
        if (frame && direction) expect((y - samples[frame - 1]) * direction).toBeGreaterThanOrEqual(-1);
      }
      expect(Math.abs(samples.at(-1) - destination)).toBeLessThan(1);
      if (Math.abs(samples[0] - destination) > 5) {
        expect(samples.slice(1).some(y => Math.abs(y - destination) > 1)).toBe(true);
      }
    }
  }
  async function sweepDown(page, rows, order, info) {
    const boxes = await rows.evaluateAll(items => items.map(row => row.getBoundingClientRect().toJSON()));
    const [first, second, last] = boxes;
    const grab = 5;
    const x = first.x + 45;
    const slot = page.locator('.runner-drop-space');
    await page.mouse.move(x, first.y + grab);
    await page.mouse.down();
    await page.mouse.move(x + 8, first.y + grab);
    const observed = [];
    for (const [position, before] of [[1, order[2]], [2, ''], [1, order[2]], [0, order[1]], [1, order[2]], [2, '']]) {
      const target = boxes[position];
      await page.mouse.move(x, target.y + grab - (position === 0 ? 0 : first.height / 4));
      observed.push(await slot.evaluate(element => ({
        before: element.dataset.before, y: element.getBoundingClientRect().y,
      })));
    }
    await info.attach('navigation-insertion-sweep', { body: JSON.stringify(observed), contentType: 'application/json' });
    expect(observed).toEqual([
      { before: order[2], y: second.y }, { before: '', y: last.y },
      { before: order[2], y: second.y }, { before: order[1], y: first.y },
      { before: order[2], y: second.y }, { before: '', y: last.y },
    ]);
    await page.mouse.up();
    expect((await rows.nth(2).boundingBox()).y).toBe(last.y);
    await expectDragCleared(page);
  }
  async function mouseMove(page, from, to, after, info) {
    const name = await from.locator('.runner-name').innerText();
    const id = await from.getAttribute('data-runner-id');
    const margin = await from.evaluate(row => parseFloat(getComputedStyle(row).marginBottom));
    // A previous drop can clear its drag markers before the rows finish moving.
    await expect(from).toHaveCSS('transform', 'none');
    await expect(to).toHaveCSS('transform', 'none');
    const { from: baseline, target, x, y } = await hoverDrop(page, from, to, after);
    const preview = page.locator('.runner-drag-preview');
    const slot = page.locator('.runner-drop-space');
    await expect(slot).toHaveCount(1);
    await expect(preview).toContainText(name);
    await expect(preview.locator('.status-dot')).toHaveCount(1);
    await expect(preview).toHaveCSS('pointer-events', 'none');
    await expect(slot).toHaveCSS('pointer-events', 'none');
    await expect(from).toHaveAttribute('data-drag-origin', 'true');
    await expect(from.locator('.nav-row')).toHaveCSS('opacity', '0');
    await expect(from.locator('button')).toHaveCount(1);
    await expect(page.locator('.sidebar')).toHaveAttribute('data-tab-drag', 'move');
    await expect(to.locator('.nav-row')).toHaveCSS('cursor', 'move');
    const ghost = await preview.boundingBox();
    expect(ghost).toMatchObject({ width: baseline.width, height: baseline.height });
    expect(Math.abs(ghost.x - (x - 45))).toBeLessThan(2);
    expect(Math.abs(ghost.y - (y - baseline.height / 2))).toBeLessThan(2);
    const anchor = await slot.getAttribute('data-before');
    const sameList = await slot.getAttribute('data-same-list') === 'true';
    if (!after) expect(anchor).toBe(await to.getAttribute('data-runner-id'));
    const pitch = baseline.height + margin;
    await expect.poll(async () => (await to.boundingBox()).y).toBe(target.y + (after ? -pitch : pitch));
    await page.mouse.move(x + 1, y);
    await expect(slot).toHaveAttribute('data-before', anchor);
    const slotY = target.y;
    await expect.poll(() => slot.boundingBox()).toMatchObject({ y: slotY, width: baseline.width, height: baseline.height });
    await info.attach('navigation-dragging', { body: await page.screenshot(), contentType: 'image/png' });
    await page.mouse.up();
    await expectDragCleared(page);
    if (sameList) await expect.poll(() => page.locator(`[data-runner-id="${id}"]`).boundingBox())
      .toMatchObject({ y: slotY });
  }
  async function observeSameListMove(page, list, from, to, label, info, settleBeforeRelease = false) {
    const rows = list.locator('.runner-row');
    const initial = await rows.evaluateAll(rows => rows.map(row => ({
      id: row.dataset.runnerId, y: row.getBoundingClientRect().top,
    })));
    const expected = initial.map(row => row.id);
    const [dragged] = expected.splice(from, 1);
    expected.splice(to, 0, dragged);
    const anchor = expected[to + 1] ?? '';
    await observeRelease(page, list);
    const a = await rows.nth(from).boundingBox(), b = await rows.nth(to).boundingBox();
    await page.mouse.move(a.x + 45, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 45, to > from ? b.y + b.height - 2 : b.y + 2);
    if (settleBeforeRelease) {
      await expect.poll(() => rows.nth(to).evaluate(row => row.getAnimations().length)).toBe(0);
    }
    await page.mouse.up();
    const observed = await page.evaluate(() => window.__navigationRelease);
    await info.attach(label, { body: JSON.stringify({ initial, expected, dragged, ...observed }),
      contentType: 'application/json' });
    expect(observed.anchor).toBe(anchor);
    expect(await ids(list)).toEqual(expected);
    await expectDragCleared(page);
    return { observed, initial, expected, dragged };
  }
  async function setOwnedExecution(page, pty, active) {
    await page.evaluate(async ({ pty, active }) => {
      const fixture = window.__nativeFixture;
      const session = fixture.sessions.get(pty);
      session.control.observation.execution.owned_execution_alive = active;
      session.feature.config.availability.run_mode = !active;
      await fixture.publish(pty);
    }, { pty, active });
    const field = quickField(page, 'Run Mode');
    await expect(field).toBeEnabled();
  }
  test('navigation same-list peers settle through pointer release', async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await transport(page, undefined, { auto: true, work: true });
    await configure(page);
    await create(page);
    await publish(page, await selectedPty(page), 'task-run');
    await display(page, 'run-mode');
    const task = domain(page, 'task-run'), rows = task.locator('.runner-row');
    for (let count = 2; count <= 5; count++) {
      await task.locator('.add-runner').click();
      await expect(rows).toHaveCount(count);
    }
    const original = await ids(task);
    const initial = await presentation(page);
    const long = await observeSameListMove(page, task, 0, 4, 'five-tab-downward', info, true);
    expect(long.expected).toEqual([...original.slice(1), original[0]]);
    const short = await observeSameListMove(page, task, 2, 3, 'short-task-run-downward', info);
    const upward = await observeSameListMove(page, task, 4, 0, 'upward', info);
    for (const move of [long, short, upward]) {
      expectPeerSettlement(move.observed, move.initial, move.expected, move.dragged);
    }
    const noOp = await observeSameListMove(page, task, 2, 2, 'same-list-no-op', info);
    expect(noOp.expected).toEqual(upward.expected);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reduced = await observeSameListMove(page, task, 0, 4, 'reduced-motion-downward', info);
    expectPeerSettlement(reduced.observed, reduced.initial, reduced.expected, reduced.dragged);
    expect(reduced.observed.frames.every(frame => frame.rows.every(row => row.transform === 'none'))).toBe(true);
    const settled = await presentation(page);
    expect(settled.order).toEqual(reduced.expected);
    expect(settled.executedModes).toEqual(initial.executedModes);
    expect(settled.affinities).toEqual(initial.affinities);
  });
  test('navigation eligible cross-list pointer drop still changes only the dragged tab', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, quick: true });
    await configure(page);
    await create(page);
    await publish(page, await selectedPty(page), 'task-run');
    await create(page);
    await publish(page, await selectedPty(page), 'issue-run');
    await display(page, 'run-mode');
    const task = domain(page, 'task-run'), issue = domain(page, 'issue-run');
    const [dragged] = await ids(task), [peer] = await ids(issue);
    const selected = page.locator('.runner-row.active');
    await expect(selected).toHaveAttribute('data-runner-id', peer);
    await hoverDrop(page, task.locator('.runner-row'), issue.locator('.runner-row'), false);
    await expect(page.locator('.runner-drop-space')).toHaveAttribute('data-before', peer);
    await page.mouse.up();
    await expectDragCleared(page);
    await expect.poll(() => ids(issue)).toEqual([dragged, peer]);
    await expect(task).toHaveCount(0);
    await expect(selected).toHaveAttribute('data-runner-id', peer);
  });
  test('navigation production domains observe starts, persist, add and reorder without changing ownership', async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page);
    await expect(domain(page, 'runner')).toBeVisible(); await expect(domain(page, 'runner').locator('.runner-row')).toHaveCount(0);
    await display(page, 'run-mode');
    await expect(page.locator('.runner-domain, .add-runner')).toHaveCount(0);
    await expect(page.locator('.single-entry')).toBeVisible();
    await display(page, 'unified');
    await create(page);
    const firstPty = await selectedPty(page);
    await display(page, 'run-mode');
    await expect(page.locator('.runner-row')).toHaveCount(1);
    await expect(domain(page, 'runner')).toHaveCount(0);
    await publish(page, firstPty, 'issue-run', false);
    await page.waitForTimeout(2100);
    await expect(page.locator('.runner-row')).toHaveCount(1);
    await publish(page, firstPty, modes[0]);
    await expect(domain(page, modes[0])).toBeVisible();
    for (let i = 1; i < modes.length; i++) {
      await display(page, 'unified'); await create(page); await publish(page, await selectedPty(page), modes[i]);
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.executedModes.length)).toBe(i + 1);
    }
    await display(page, 'run-mode');
    for (const mode of modes) await expect(domain(page, mode).locator('.runner-row')).toHaveCount(1);
    const headings = page.locator('.runner-domain > .sidebar-label');
    const measure = () => headings.evaluateAll(labels => labels.map(label => {
      const { x, y } = label.getBoundingClientRect();
      const tab = label.parentElement.querySelector('.runner-row .nav-row').getBoundingClientRect();
      const previous = label.parentElement.previousElementSibling?.querySelector('.add-runner')
        ?? document.querySelector('.single-entry');
      const { fontFamily, fontSize, fontWeight, color, letterSpacing, textAlign } = getComputedStyle(label);
      return { x, y, tabX: tab.x, tabY: tab.y, gap: y - previous.getBoundingClientRect().bottom,
        tabOffset: tab.y - y, style: { fontFamily, fontSize, fontWeight, color, letterSpacing, textAlign } };
    }));
    await expect(headings).toHaveText(['Pure Direct Run', 'Direct Run', 'Task Run', 'Issue Run']);
    const byModeIds = await ids(page.locator('.runner-domains'));
    const byMode = await measure();
    await info.attach('navigation-by-mode-layout', { body: await page.screenshot(), contentType: 'image/png' });
    await display(page, 'unified');
    await expect(headings).toHaveText(['Runner']);
    expect((await ids(page.locator('.runner-domains'))).sort()).toEqual(byModeIds.sort());
    const unified = await measure();
    expect(unified[0]).toEqual(byMode[0]);
    for (const layout of [...unified, ...byMode]) {
      expect(layout).toMatchObject({ x: unified[0].x, tabX: unified[0].tabX,
        gap: 24, tabOffset: unified[0].tabOffset, style: unified[0].style });
    }
    await info.attach('navigation-unified-layout', { body: await page.screenshot(), contentType: 'image/png' });
    await info.attach('navigation-domain-geometry', { body: JSON.stringify({ unified, byMode }), contentType: 'application/json' });
    await display(page, 'run-mode');
    const beforeAdd = await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature?.requests ?? []).filter(r => r.operation === 'work.submit').length);
    await domain(page, 'task-run').locator('.add-runner').click();
    await expect(domain(page, 'task-run').locator('.runner-row')).toHaveCount(2);
    const addedTaskId = await domain(page, 'task-run').locator('.runner-row.active').getAttribute('data-runner-id');
    await domain(page, 'task-run').locator('.add-runner').click();
    await expect(domain(page, 'task-run').locator('.runner-row')).toHaveCount(3);
    const task = domain(page, 'task-run'), rows = task.locator('.runner-row');
    const original = await ids(task), selected = await page.locator('.runner-row.active').getAttribute('data-runner-id');
    await page.locator('.composer textarea').fill('navigation draft');
    const ownership = await page.evaluate(() => ({ tabs: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs,
      native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed }));
    const preferences = () => page.evaluate(() => localStorage.getItem('agent-runner-hub.preferences.v1'));
    await expect(quickField(page, 'Run Mode')).toBeEnabled();
    const requestedBefore = await preferences();
    const configWrites = () => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(s => s.feature?.config.requests ?? []).filter(r => r.operation !== 'session_config.inspect').length);
    const writesBefore = await configWrites();
    const activePty = await selectedPty(page);
    await setOwnedExecution(page, activePty, true);
    await mouseMove(page, rows.nth(2), rows.nth(0), false, info);
    await expect.poll(() => ids(task)).toEqual([original[2], original[0], original[1]]);
    await setOwnedExecution(page, activePty, false);
    await sweepDown(page, rows, [original[2], original[0], original[1]], info);
    await expect.poll(() => ids(task)).toEqual(original);
    await mouseMove(page, rows.nth(0), rows.nth(1), true, info);
    await expect.poll(() => ids(task)).toEqual([original[1], original[0], original[2]]);
    expect(await preferences()).toBe(requestedBefore);
    expect(await configWrites()).toBe(writesBefore);
    await expect(page.locator('.runner-row.active')).toHaveAttribute('data-runner-id', selected);
    await expect(page.locator('.composer textarea')).toHaveValue('navigation draft');
    const after = await page.evaluate(() => ({ tabs: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs,
      native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed }));
    expect(after).toEqual(ownership);
    for (const d of await page.locator('.runner-domain').all()) {
      const add = await d.locator('.add-runner').boundingBox(), last = await d.locator('.runner-row').last().boundingBox();
      expect(add.y).toBeGreaterThanOrEqual(last.y + last.height);
      expect(add.height).toBe(36);
      expect(last.height).toBe(36);
      expect(add.x).toBe(last.x);
      expect(add.width).toBe(last.width);
      await expect(d.locator('.add-runner')).toHaveCSS('background-color', 'rgb(214, 239, 223)');
    }
    await expect(page.locator('.runner-management')).toHaveCount(0);
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await page.keyboard.press('Control+3');
    await expect(task.locator('.runner-row').first().locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    const stored = await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'));
    expect(stored).not.toMatch(/observation_id|submission_request|navigation draft|pty-|generation|unread/);
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature?.requests ?? []).filter(r => r.operation === 'work.submit').length)).toBe(beforeAdd);
    await page.reload();
    for (const mode of modes) await expect(domain(page, mode)).toBeVisible();
    await expect.poll(() => ids(task)).toEqual([original[1], original[0], original[2]]);
    await info.attach('navigation-restored', { body: await page.screenshot(), contentType: 'image/png' });
    for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
      await chooseAppPreference(page, 'settings', 'language', language);
      await chooseAppPreference(page, 'view', 'theme', theme);
      await expect(appItem(page, 'domain').locator('.menu-value')).toHaveText(language === 'ko' ? '실행 모드별' : 'By execution mode');
      await page.keyboard.press('Escape');
      await expect(page.locator('.runner-domain')).toHaveCount(4);
      await expect(page.locator('.hub')).toHaveAttribute('data-theme', theme);
      const add = page.locator('.add-runner').first();
      await expect(add).toHaveCSS('height', '36px');
      await expect(add).toHaveCSS('font-size', '22px');
      await expect(add).toHaveCSS('border-radius', '6px');
      await expect(add).toHaveCSS('color', theme === 'light' ? 'rgb(23, 101, 59)' : 'rgb(161, 237, 190)');
      await expect(add).toHaveCSS('border-color', theme === 'light' ? 'rgb(138, 197, 161)' : 'rgb(57, 121, 82)');
      await expect(add).toHaveCSS('background-color', theme === 'light' ? 'rgb(214, 239, 223)' : 'rgb(25, 59, 41)');
      await add.hover();
      await expect(add).toHaveCSS('background-color', theme === 'light' ? 'rgb(189, 228, 205)' : 'rgb(36, 83, 57)');
      await page.mouse.move(700, 20);
      await info.attach(`navigation-${language}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
    }
    const startHover = async () => {
      await hoverDrop(page, rows.last(), rows.first(), false);
      await expect(page.locator('.runner-drop-space')).toHaveCount(1);
    };
    const savedOrder = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.order);
    const settledRows = await rows.evaluateAll(items => items.map(row => row.getBoundingClientRect().y));
    await startHover();
    await expect.poll(async () => (await rows.first().boundingBox()).y).toBe(settledRows[1]);
    await info.attach('navigation-dragging-black', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape'); await page.mouse.up();
    await expectDragCleared(page);
    await startHover();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.mouse.up();
    await expectDragCleared(page);
    await page.evaluate(() => document.addEventListener('gotpointercapture', event => {
      window.releaseTabCapture = () => event.target.releasePointerCapture(event.pointerId);
    }, { once: true }));
    await startHover();
    await page.evaluate(() => window.releaseTabCapture());
    const firstRow = await rows.first().boundingBox();
    await page.mouse.move(firstRow.x + 51, firstRow.y + 2);
    await expectDragCleared(page);
    await page.mouse.up();
    await page.evaluate(() => document.addEventListener('gotpointercapture', event => {
      window.cancelTabPointer = () => event.target.dispatchEvent(new PointerEvent('pointercancel', {
        bubbles: true, pointerId: event.pointerId, pointerType: event.pointerType,
      }));
    }, { once: true }));
    await startHover();
    await page.evaluate(() => window.cancelTabPointer());
    await page.mouse.up();
    await expectDragCleared(page);
    expect(await rows.evaluateAll(items => items.map(row => row.getBoundingClientRect().y))).toEqual(settledRows);
    await expect.poll(() => ids(task)).toEqual([original[1], original[0], original[2]]);
    await task.locator(`[data-runner-id="${addedTaskId}"] .nav-row`).click();
    const restoredPty = await selectedPty(page);
    await startHover(); await publish(page, restoredPty, 'issue-run');
    await expect(domain(page, 'issue-run').locator('.runner-row')).toHaveCount(2);
    await expect(domain(page, 'issue-run').locator(`[data-runner-id="${addedTaskId}"]`)).toBeVisible();
    await expectDragCleared(page); await page.mouse.up();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.order)).toEqual(savedOrder);
  });

  test('navigation cross-domain pointer drops update only the dragged UUID and restore placement', async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true, quick: true }); await configure(page);
    const mode = quickField(page, 'Run Mode');
    const root = quickField(page, 'Direct / Pure Direct Root');
    const target = quickField(page, 'Project / Target');
    const activeId = () => page.locator('.runner-row.active').getAttribute('data-runner-id');
    const row = id => page.locator(`[data-runner-id="${id}"]`);
    const select = id => row(id).locator('.nav-row').click();
    const settings = () => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).runnerSelections);
    const presentation = () => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation);
    const ownership = pty => page.evaluate(pty => ({
      tabs: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs,
      native: [...window.__nativeFixture.sessions.keys()], closed: window.__nativeFixture.closed,
      work: [...window.__nativeFixture.sessions.get(pty).feature.observations],
      effects: [...window.__nativeFixture.sessions.values()].flatMap(session => [
        ...session.feature.requests.filter(r => r.operation === 'work.submit'),
      ]),
    }), pty);
    const marker = page.locator('.runner-drop-space');

    await create(page);
    const moved = await activeId();
    const movedPty = await selectedPty(page);
    await chooseQuick(page, 'Run Mode', 'Direct Run');
    await setQuickRoot(page, 'C:/drag-root');
    await publish(page, movedPty, 'direct-run');
    await expect.poll(async () => (await presentation()).executedModes).toContain('direct-run');
    await page.locator('.composer textarea').fill('cross-domain draft');
    await create(page);
    const taskPeer = await activeId();
    await expect(mode).toBeEnabled();
    await create(page);
    const purePeer = await activeId();
    const purePeerPty = await selectedPty(page);
    await chooseQuick(page, 'Run Mode', 'Pure Direct Run');
    await setQuickRoot(page, 'C:/peer-root');
    await display(page, 'run-mode');
    const bounds = await row(moved).locator('.nav-row').boundingBox();
    await page.mouse.move(bounds.x + 45, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 48, bounds.y + bounds.height / 2);
    await expect(marker).toHaveCount(0);
    await page.mouse.up();
    await expect.poll(activeId).toBe(moved);
    await expect(mode).toBeEnabled();
    const previous = await settings(), owners = await ownership(movedPty);

    await setOwnedExecution(page, movedPty, true);
    const beforeBlocked = await presentation();
    await hoverDrop(page, row(moved), row(taskPeer), false);
    await expect(row(taskPeer).locator('.nav-row')).toHaveCSS('cursor', 'not-allowed');
    await expect(marker).toHaveCount(0);
    await expect(page.locator('.runner-drag-preview')).toBeVisible();
    await page.mouse.up();
    await expectDragCleared(page);
    expect(await presentation()).toEqual(beforeBlocked);
    expect(await settings()).toEqual(previous);
    await setOwnedExecution(page, movedPty, false);

    await hoverDrop(page, row(moved), row(taskPeer), false);
    await expect(marker).toHaveAttribute('data-before', taskPeer);
    const beforeCancel = await presentation();
    await page.keyboard.press('Escape'); await page.mouse.up();
    await expectDragCleared(page);
    expect(await presentation()).toEqual(beforeCancel);
    expect(await settings()).toEqual(previous);

    await page.evaluate(pty => {
      window.__nativeFixture.sessions.get(pty).feature.config.holdOperation = 'session_config.apply';
    }, movedPty);
    const taskBeforeDisplacement = await row(taskPeer).boundingBox();
    await hoverDrop(page, row(moved), row(purePeer), true);
    await expect(domain(page, 'pure-direct-run').locator('.runner-drop-space')).toHaveAttribute('data-before', '');
    const displacedTask = await row(taskPeer).boundingBox();
    expect(displacedTask.y).toBeGreaterThanOrEqual(taskBeforeDisplacement.y + taskBeforeDisplacement.height);
    for (const dx of [50, 51, 50]) {
      await page.mouse.move(displacedTask.x + dx, displacedTask.y + 10);
      await expect(domain(page, 'task-run').locator('.runner-drop-space')).toHaveAttribute('data-before', taskPeer);
    }
    await info.attach('navigation-displaced-domain', { body: await page.screenshot(), contentType: 'image/png' });
    await page.mouse.up();
    await expectDragCleared(page);
    await expect.poll(() => page.evaluate(pty => window.__nativeFixture.sessions.get(pty).feature.config.features.results
      .some(r => r.operation === 'session_config.apply' && r.phase === 'queued'), movedPty)).toBe(true);
    expect(await ids(domain(page, 'direct-run'))).toEqual([moved]);
    expect(await ids(domain(page, 'task-run'))).toEqual([taskPeer]);
    await page.evaluate(pty => {
      const config = window.__nativeFixture.sessions.get(pty).feature.config;
      config.holdOperation = '';
      config.complete();
    }, movedPty);
    await expect.poll(() => ids(domain(page, 'task-run'))).toEqual([moved, taskPeer]);
    await expect(domain(page, 'direct-run')).toHaveCount(0);
    await expect(row(moved)).toHaveCount(1);
    expect(await activeId()).toBe(moved);
    await expect(mode).toHaveText('Task Run');
    await expect(page.locator('.hub-activity')).toHaveText('Hub Settings application verified.');
    await expect(target).toBeVisible();
    await expect(root).toHaveCount(0);
    expect((await settings())[moved]).toMatchObject({ runMode: 'task-run' });

    await select(taskPeer);
    const beforeRootChoice = await presentation();
    const settingsBeforeRootChoice = await settings();
    const dialog = page.getByRole('dialog', { name: 'Pure Direct Run' });
    await hoverDrop(page, row(moved), row(purePeer), true);
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(await presentation()).toEqual(beforeRootChoice);
    expect(await settings()).toEqual(settingsBeforeRootChoice);

    await hoverDrop(page, row(moved), row(purePeer), true);
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    const setModeAvailability = enabled => page.evaluate(async ({ pty, enabled }) => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get(pty).feature.config.availability.run_mode = enabled;
      await fixture.publish(pty);
    }, { pty: movedPty, enabled });
    await setModeAvailability(false);
    await dialog.getByRole('textbox').fill('C:/unavailable-root');
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await select(moved);
    await expect(page.getByRole('status').filter({ hasText: 'Runner currently blocks this setting.' })).toBeVisible();
    await expect(page.locator('.hub-activity')).toBeEmpty();
    expect(await presentation()).toEqual(beforeRootChoice);
    expect(await settings()).toEqual(settingsBeforeRootChoice);
    await setModeAvailability(true);
    await select(taskPeer);

    const pureList = domain(page, 'pure-direct-run').locator('.runner-list');
    const originalPure = await pureList.boundingBox();
    await hoverDrop(page, row(moved), row(purePeer), true);
    await expect(domain(page, 'pure-direct-run').locator('.runner-drop-space')).toHaveAttribute('data-before', '');
    const endSlot = await marker.boundingBox();
    const endY = endSlot.y + endSlot.height - 2;
    expect(endY).toBeGreaterThan(originalPure.y + originalPure.height);
    for (const dx of [50, 51, 50]) {
      await page.mouse.move(endSlot.x + dx, endY);
      await expect(pureList.locator('.runner-drop-space')).toHaveAttribute('data-before', '');
    }
    await info.attach('navigation-expanded-end-slot', { body: await page.screenshot(), contentType: 'image/png' });
    await page.mouse.up();
    await expect(marker).toHaveCount(0);
    await expect(dialog).toBeVisible();
    expect(await ids(domain(page, 'task-run'))).toEqual([moved, taskPeer]);
    await dialog.getByRole('textbox').fill('C:/drag-root');
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => ids(domain(page, 'pure-direct-run'))).toEqual([purePeer, moved]);
    expect(await ids(domain(page, 'task-run'))).toEqual([taskPeer]);
    expect(await activeId()).toBe(taskPeer);
    await expect(mode).toHaveText('Task Run');
    expect(await settings()).toEqual({ ...previous, [moved]: { ...previous[moved], runMode: 'pure-direct-run' } });
    await select(moved);
    await expect(mode).toHaveText('Pure Direct Run');
    await expect(root).toHaveText('C:/drag-root');
    await expect(target).toHaveCount(0);
    await expect(page.locator('.composer textarea')).toHaveValue('cross-domain draft');
    await expect(page.locator('.xterm-rows')).toContainText(`${movedPty}: 안녕 🌍`);
    const after = await ownership(movedPty);
    expect(after).toMatchObject({ native: owners.native, closed: owners.closed, work: owners.work, effects: [] });
    expect(after.tabs.map(tab => tab.id)).toEqual(owners.tabs.map(tab => tab.id));
    expect(await page.evaluate(pty => window.__nativeFixture.sessions.get(pty).feature.config.current, movedPty))
      .toMatchObject({ run_mode: 'pure-direct-run', root: 'C:/drag-root' });

    await hoverDrop(page, row(moved), row(taskPeer), false);
    await expect(marker).toHaveAttribute('data-before', taskPeer);
    const beforeStale = await presentation();
    await publish(page, purePeerPty, 'task-run');
    await expect.poll(() => ids(domain(page, 'task-run'))).toEqual([purePeer, taskPeer]);
    await expectDragCleared(page);
    const changedMembership = await presentation();
    await page.mouse.up();
    expect(changedMembership.order).toEqual(beforeStale.order);
    expect(await presentation()).toEqual(changedMembership);
    expect((await settings())[moved]).toEqual({ ...previous[moved], runMode: 'pure-direct-run' });

    await page.reload();
    await expect.poll(() => ids(domain(page, 'pure-direct-run'))).toEqual([moved]);
    await expect.poll(() => ids(domain(page, 'task-run'))).toEqual([purePeer, taskPeer]);
    await expect(domain(page, 'direct-run')).toHaveCount(0);
    await select(moved);
    await expect(mode).toHaveText('Pure Direct Run');
    await expect(root).toHaveText('C:/drag-root');
    expect(await presentation()).toEqual(changedMembership);
    const pty = await selectedPty(page);
    const input = page.locator('textarea[data-instruction]');
    await expect(input).toBeEnabled();
    await input.fill('Use the moved Runner');
    await input.press('Enter');
    await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.work?.run_mode, pty))
      .toBe('pure-direct-run');
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
      .flatMap(s => s.feature?.requests ?? []).filter(r => r.operation === 'work.submit'))).toHaveLength(1);
  });

  test('navigation drop preserves placement for locked, unsupported, confirmation-required and rejected changes', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true });
    await page.goto('/');
    await page.evaluate(async () => {
      const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
      const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
      const location = '/fixture/install';
      const installation = await resolveRunnerInstallation(location);
      window.__dropSaves = [];
      const owner = window.__dropOwner = new RunnerSessions({}, undefined, {},
        (id, value) => window.__dropSaves.push({ id, value }));
      owner.setInstallation(installation);
      const source = owner.create(location, undefined, 'task-run');
      const destination = owner.create(location, undefined, 'issue-run');
      window.__dropSessions = [source.session, destination.session];
      await Promise.all([source.launched, destination.launched]);
    });
    await expect.poll(() => page.evaluate(() => {
      const [session] = window.__dropSessions;
      return window.__dropOwner.canDropRunner(session.view.id, 'task-run', 'issue-run');
    })).toBe(true);
    const rejected = await page.evaluate(async () => {
      const owner = window.__dropOwner;
      const [session, peer] = window.__dropSessions;
      const id = session.view.id, peerId = peer.view.id;
      const choices = owner.getSelections(id), token = Symbol();
      const drop = { id, source: { domain: 'task-run', ids: [id] },
        destination: { domain: 'issue-run', ids: [peerId] }, before: peerId };
      const read = () => ({ navigation: owner.navigation.snapshot, settings: structuredClone(choices.defaults),
        stored: localStorage.getItem('agent-runner-hub.workspace.v1'), writes: window.__dropSaves.length });
      window.__readDrop = read;
      const attempt = window.__tryDrop = () => owner.dropRunner([], 'run-mode', drop);
      const initial = read();
      const supported = session.control.config.currentCatalog.options.run_modes;
      const index = supported.indexOf('issue-run');
      supported.splice(index, 1);
      const unsupportedEligible = owner.canDropRunner(id, 'task-run', 'issue-run');
      await attempt();
      const afterUnsupported = read();
      supported.splice(index, 0, 'issue-run');
      const locked = session.reserve(token);
      const lockedEligible = owner.canDropRunner(id, 'task-run', 'issue-run');
      await attempt();
      const afterLock = read();
      session.release(token);
      return { id, peerId, locked, lockedEligible, unsupportedEligible, initial, afterLock, afterUnsupported };
    });
    expect(rejected.locked).toBe(true);
    expect(rejected.lockedEligible).toBe(false);
    expect(rejected.unsupportedEligible).toBe(false);
    expect(rejected.afterLock).toEqual(rejected.initial);
    expect(rejected.afterUnsupported).toEqual(rejected.initial);
    await expect.poll(() => page.evaluate(id => window.__dropOwner.canDropRunner(id, 'task-run', 'issue-run'), rejected.id))
      .toBe(true);
    const result = await page.evaluate(async () => {
      const { hubActivityKey } = await import('/src/hub/HubActivity.tsx');
      const owner = window.__dropOwner;
      const read = window.__readDrop;
      const ready = read();
      const [session] = window.__dropSessions;
      const config = window.__nativeFixture.sessions.get(session.control.sessionId).feature.config;
      const countApplies = () => config.requests.filter(r => r.operation === 'session_config.apply').length;
      const applies = countApplies();
      config.planStatus = 'confirmation_required';
      await window.__tryDrop();
      const confirmation = { command: session.quick.continuationCommand, applies: countApplies() - applies, state: read() };
      config.planStatus = 'ready';
      config.applyOutcome = 'rejected';
      await window.__tryDrop();
      const refused = read();
      const refusedMode = config.current.run_mode;
      const refusedActivity = hubActivityKey(undefined, session.control.config);
      const rejectedReceipt = session.control.config.latestApplication.receipt;
      const lock = Symbol();
      if (!session.reserve(lock)) throw new Error('Fixture could not reserve the rejected Runner');
      const blocked = await session.quick.change({ run_mode: 'issue-run' });
      const blockedActivity = hubActivityKey(undefined, session.control.config);
      const historyRetained = session.control.config.latestApplication.receipt === rejectedReceipt;
      session.release(lock);
      session.control.config.error = 'Previous settings failure';
      await session.quick.selectProvider('claude');
      const providerDetail = session.quick.detail;
      const providerRequests = config.requests.filter(r => r.operation === 'session_config.select_provider');
      config.applyOutcome = '';
      const observed = [];
      const unsubscribe = owner.subscribe(() => observed.push(read()));
      await window.__tryDrop();
      const accepted = read();
      unsubscribe();
      owner.dispose();
      return { ready, confirmation, refused, refusedMode, refusedActivity, blocked, blockedActivity, historyRetained,
        providerDetail, providerRequests, observed, accepted };
    });
    expect(result.confirmation).toEqual({ command: '/clear', applies: 0, state: result.ready });
    expect(result.refused).toEqual(result.ready);
    expect(result.refusedMode).toBe('task-run');
    expect(result.refusedActivity).toBe('activity.rejected');
    expect(result.blocked).toEqual({ failure: { status: 'unavailable' } });
    expect(result.blockedActivity).toBeUndefined();
    expect(result.historyRetained).toBe(true);
    expect(result.providerDetail).toMatchObject({ key: 'config.notSent' });
    expect(result.providerRequests).toEqual([]);
    expect(result.accepted.settings).toEqual({ ...result.ready.settings, runMode: 'issue-run' });
    expect(result.accepted.writes).toBe(result.ready.writes + 1);
    expect(result.accepted.navigation.order).toEqual([rejected.id, rejected.peerId]);
    expect(result.accepted.navigation.affinities[rejected.id]).toBe('issue-run');
    expect(result.observed.length).toBeGreaterThan(0);
    for (const snapshot of result.observed.filter(s => s.navigation.affinities[rejected.id] === 'issue-run')) {
      expect(snapshot.navigation).toEqual(result.accepted.navigation);
      expect(snapshot.settings).toEqual(result.accepted.settings);
    }
  });
}
