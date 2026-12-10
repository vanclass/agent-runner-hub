import { tabAction } from './runner-tab-actions.mjs';
import { registerCustomDomains } from './custom-domains.mjs';
import { quickField, chooseQuick, setQuickRoot } from './quick-settings-actions.mjs';
import { appItem, chooseAppPreference, openAppEntry, openAppMenu } from './application-menu.mjs';
export function registerRunnerNavigation({ test, expect, transport, configure, create }) {
  registerCustomDomains({ test, expect, transport, configure, create });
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
  async function workloadPlacementFixture(page, promoted, action) {
    await page.evaluate(async ({ promoted, action }) => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke, fixture = window.__nativeFixture;
      const state = window.__workloadPlacement = { updates: [], standby: 'pty-' + fixture.count() };
      const enable = id => {
        const { control: { features }, feature } = fixture.sessions.get(id);
        if (action === 'reissue') feature.config.current.target = '';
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
    }, { promoted, action });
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
        id: 'workload-placement', action, candidate: { eligible: true, origin: { owner: 'Project', project: 'Exact' }, delivery: { operation, fields } },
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
      const checkCustom = ['fresh', 'promoted', 'reissue'].includes(scenario);
      if (checkCustom) await display(page, 'custom');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.some(a => a.id === 'pty-2'))).toBe(true);
      await display(page, 'run-mode');
      const promoted = scenario !== 'fresh';
      await workloadPlacementFixture(page, promoted, action);
      const proof = await startWorkloadPlacement(page, action);
      const destination = await page.locator('.runner-row').evaluateAll(
        (rows, peer) => rows.find(r => r.dataset.runnerId !== peer)?.dataset.runnerId, peer);
      expect(destination).toBeTruthy();
      const tab = page.locator(`.runner-row[data-runner-id="${destination}"]`);
      await expect(domain(page, action === 'settle' ? 'task-run' : 'issue-run').locator(tab)).toBeVisible();
      await expect.poll(async () => (await presentation(page)).affinities[destination]).toBe('task-run');
      const before = await presentation(page);
      expect(before.executedModes).toEqual([]);
      if (checkCustom) expect(before.customDomains[0].tabs).toEqual([peer, destination]);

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
      expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
        session.feature.config.requests.filter(r => /\.(plan|apply|select_provider)$/.test(r.operation))))).toEqual([]);
      if (scenario === 'reissue') expect((await finished()).result).toMatchObject({
        original_issue_run_id: 'ir-41', new_issue_run_id: 'ir-42', execution_outcome: 'not_started',
      });
      await info.attach('destination-affinity', { contentType: 'application/json', body: JSON.stringify({
        scenario, destination, promoted, before: before.affinities[destination], after: after.affinities[destination],
        outcome: expected,
      }) });
    });
  }
  for (const ending of ['late receipt', 'lost connection']) {
    test(`Force Publish keeps its original receipt after the local deadline (${ending})`, async ({ page }) => {
      await transport(page, undefined, { auto: true, work: true, tray: true });
      await configure(page);
      await create(page);
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.some(a => a.id === 'pty-2'))).toBe(true);
      await workloadPlacementFixture(page, true, 'settle');
      const { selection } = await startWorkloadPlacement(page, 'settle');
      const finished = () => page.evaluate(() => window.__workloadPlacement.updates.filter(r => r.stage === 'finished'));
      // Each step replaces the native receipt for request 7900 on the dispatched tab only.
      const receipt = (change, extra = {}) => page.evaluate(async ({ change, extra }) => {
        const { dispatched } = window.__workloadPlacement, fixture = window.__nativeFixture;
        const { control } = fixture.sessions.get(dispatched.id);
        const results = control.features.results.filter(result => result.id !== 7900);
        control.features.results = [...results, { id: 7900, feature: 'workload_actions', operation: 'workload.settle',
          admission: 'queued', ...change }, ...(extra.other ? [extra.other] : [])];
        if (extra.runnerSessionId) control.runnerSessionId = extra.runnerSessionId;
        await fixture.publish(dispatched.id);
      }, { change, extra });
      await receipt({ state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT', reply: null });
      await expect.poll(finished).toEqual([expect.objectContaining({ id: 'workload-placement', outcome: 'outcome_unknown',
        awaitingReceipt: true, diagnostic: expect.objectContaining({ failure_code: 'CONTROL_COMPLETION_TIMEOUT' }) })]);
      const reply = { selection, outcome: 'success', outcome_unknown: false, owner_status: 'SUCCESS',
        task_number: '7', worktree_absent: true };
      // A completed receipt for another request on the same tab cannot settle the original.
      await receipt({ state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT', reply: null }, {
        other: { id: 7901, feature: 'workload_actions', operation: 'workload.settle', admission: 'queued',
          state: 'accepted', phase: 'completed', reply },
        ...(ending === 'lost connection' && { runnerSessionId: 'competing-runner' }),
      });
      if (ending === 'late receipt') {
        await page.waitForTimeout(200);
        expect(await finished()).toHaveLength(1);
        await receipt({ state: 'accepted', phase: 'completed', code: null, reply });
        await expect.poll(finished).toHaveLength(2);
        expect((await finished())[1]).toMatchObject({ id: 'workload-placement', outcome: 'settled',
          result: { task_number: '7', worktree_absent: true } });
        expect((await finished())[1].awaitingReceipt).toBeUndefined();
      } else {
        await expect.poll(finished).toHaveLength(2);
        expect((await finished())[1]).toMatchObject({ outcome: 'outcome_unknown',
          diagnostic: { failure_code: 'CONTROL_COMPLETION_TIMEOUT' } });
        expect((await finished())[1].awaitingReceipt).toBeUndefined();
        await receipt({ state: 'accepted', phase: 'completed', code: null, reply });
        await page.waitForTimeout(200);
        expect(await finished()).toHaveLength(2);
      }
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
  test('navigation domain Add places a tab without configuring its Runner', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, quick: true });
    await configure(page);
    await create(page);
    await publish(page, await selectedPty(page), 'issue-run');
    await display(page, 'run-mode');
    const issue = domain(page, 'issue-run');
    await issue.locator('.add-runner').click();
    await expect(issue.locator('.runner-row')).toHaveCount(2);
    await expect(quickField(page, 'Run Mode')).toHaveText('Task Run');
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
      session.feature.config.requests.filter(request => /\.(plan|apply|select_provider)$/.test(request.operation))))).toEqual([]);
  });

  test('navigation unstarted tab survives display toggles and reload without false history or process counts', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true }); await configure(page); await create(page);
    const id = await page.locator('.runner-row').getAttribute('data-runner-id');
    await page.locator('.composer textarea').fill('retained draft');
    await openAppMenu(page, 'view');
    await appItem(page, 'domain').click();
    const flyout = page.locator('#application-menu-flyout');
    for (const value of ['run-mode', 'unified', 'run-mode']) {
      const option = flyout.locator(`[data-menu-item="${value}"]`);
      await option.click();
      await expect(option).toBeChecked();
      await expect(option.locator('.menu-mark')).toHaveText('✓');
      await expect(appItem(page, 'domain')).toHaveAttribute('aria-expanded', 'true');
      await expect(appItem(page, 'domain').locator('.menu-value'))
        .toHaveText(value === 'unified' ? 'Unified' : 'By execution mode');
      await expect(domain(page, 'runner')).toHaveCount(value === 'unified' ? 1 : 0);
      await expect(page.locator('.runner-row')).toHaveCount(1);
      await expect(page.locator('.runner-row.active')).toHaveAttribute('data-runner-id', id);
      await expect(page.locator('.composer textarea')).toHaveValue('retained draft');
      await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
      expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
    }
    await expect(flyout.locator('[data-menu-item="back"]')).toHaveCount(0);
    await page.keyboard.press('ArrowLeft');
    await expect(flyout).toHaveCount(0);
    await expect(appItem(page, 'domain')).toBeFocused();
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.locator('.runner-row')).toHaveAttribute('data-runner-id', id);
    await expect(domain(page, 'runner')).toHaveCount(0);
    await page.locator('.runner-row .nav-row').click();
    await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).presentation.executedModes)).toEqual([]);
  });
  async function hoverDrop(page, from, to, after) {
    const a = await from.boundingBox(), b = await to.boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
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
    const x = first.x + first.width / 2;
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
    await expect(from.locator('button.nav-row')).toHaveCount(1);
    await expect(preview.locator('.provider-icon')).toHaveCount(await from.locator('.provider-icon').count());
    await expect(preview.locator('.account-avatar')).toHaveCount(await from.locator('.account-avatar').count());
    await expect(preview.locator('button')).toHaveCount(0);
    await expect(page.locator('.sidebar')).toHaveAttribute('data-tab-drag', 'move');
    await expect(to.locator('.nav-row')).toHaveCSS('cursor', 'move');
    const ghost = await preview.boundingBox();
    expect(ghost).toMatchObject({ width: baseline.width, height: baseline.height });
    expect(Math.abs(ghost.x - (x - baseline.width / 2))).toBeLessThan(2);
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
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, to > from ? b.y + b.height - 2 : b.y + 2);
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
    expect(settled.runModeOrder).toEqual(reduced.expected);
    expect(settled.executedModes).toEqual(initial.executedModes);
    expect(settled.affinities).toEqual(initial.affinities);
  });
  test('navigation Custom creates peer domains, renames them and preserves the displayed seed order', async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true });
    await configure(page);
    await create(page);
    await publish(page, await selectedPty(page), 'issue-run');
    await create(page);
    const unified = await ids(page);
    await display(page, 'run-mode');
    await expect.poll(() => ids(page)).toEqual([...unified].reverse());
    await openAppEntry(page, 'view', 'domain');
    const displayOptions = page.getByRole('menu', { name: 'Domain display' }).getByRole('menuitemradio');
    for (const [i, name] of ['Unified', 'By execution mode', 'Custom'].entries()) {
      await expect(displayOptions.nth(i)).toHaveAccessibleName(name);
    }
    await appItem(page, 'custom').click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const headings = page.locator('.runner-domain > .sidebar-label');
    await expect(headings).toHaveText(['Default Domain']);
    await expect(headings).toHaveCSS('font-size', '10px');
    expect(await ids(page)).toEqual([...unified].reverse());
    const original = (await presentation(page)).customDomains[0].id;
    await headings.first().dblclick();
    const input = page.getByRole('textbox', { name: 'Domain name' });
    await expect(input).toBeFocused();
    await input.fill('Primary'); await input.press('Enter');
    await headings.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add Domain' }).click();
    await expect(input).toBeFocused();
    await input.fill('Projects'); await input.press('Enter');
    await headings.first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add Domain' }).click();
    await expect(input).toBeFocused();
    await input.press('Escape');
    await expect(headings).toHaveText(['Primary', 'New Domain', 'Projects']);
    await headings.nth(1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    await expect(input).toBeFocused();
    await input.fill('Empty'); await input.press('Enter');
    const layout = (await presentation(page)).customDomains;
    expect(layout.map(d => d.name)).toEqual(['Primary', 'Empty', 'Projects']);
    expect(layout[0].id).toBe(original);
    await expect(page.locator('[data-empty-custom-domain] .add-runner')).toHaveCount(2);
    for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
      await chooseAppPreference(page, 'settings', 'language', language);
      await chooseAppPreference(page, 'view', 'theme', theme);
      await expect(appItem(page, 'domain').locator('.menu-value')).toHaveText(language === 'en' ? 'Custom' : '사용자 지정');
      await page.keyboard.press('Escape');
      await expect(page.locator('.hub')).toHaveAttribute('data-theme', theme);
      await headings.nth(1).click({ button: 'right' });
      await expect(page.getByRole('menuitem', { name: language === 'en' ? 'Add Domain' : '도메인 추가' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: language === 'en' ? 'Rename' : '도메인 이름 변경' })).toBeVisible();
      await info.attach(`custom-${language}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
      await page.keyboard.press('Escape');
    }
    await page.reload();
    await expect(headings).toHaveText(['Primary', 'Empty', 'Projects']);
    expect((await presentation(page)).customDomains).toEqual(layout);
    expect(await ids(page)).toEqual([...unified].reverse());
  });

  test('navigation Custom moves working tabs, preserves settings and applies local and default placement', async ({ page }) => {
    await transport(page, undefined, { auto: true, work: true, quick: true });
    await configure(page);
    await create(page);
    await create(page);
    const [peer, moved] = await ids(page), pty = await selectedPty(page);
    const row = page.locator(`.runner-row[data-runner-id="${moved}"]`);
    const editor = page.locator('.composer textarea');
    await editor.fill('Custom domain draft');
    await display(page, 'custom');
    const [primary] = (await presentation(page)).customDomains;
    const from = domain(page, primary.id);
    await hoverDrop(page, row, from.locator('.runner-row').first(), false);
    await page.mouse.up();
    await expect.poll(() => ids(from)).toEqual([moved, peer]);
    await from.locator('.sidebar-label').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add Domain' }).click();
    await page.getByRole('textbox', { name: 'Domain name' }).press('Enter');
    const [, destination] = (await presentation(page)).customDomains;
    const to = domain(page, destination.id);
    const observeWork = active => page.evaluate(async ({ pty, active }) => {
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const fixture = window.__nativeFixture;
      const { control, feature } = fixture.sessions.get(pty);
      const work = terminalWork(1, active ? 1 : 2, { started_event_id: 1, state: active ? 'active' : 'succeeded',
        terminal: !active, outcome: active ? 'pending' : 'succeeded' });
      feature.observations.set(work.observation_id, work);
      feature.push(work, active ? 'created' : 'updated');
      control.activity = active ? 'running' : 'idle';
      control.observation.execution.owned_execution_alive = active;
      await fixture.publish(pty);
    }, { pty, active });
    await observeWork(true);
    await expect(row.locator('.status-dot.running')).toBeVisible();
    const ownership = () => page.evaluate(pty => {
      const fixture = window.__nativeFixture;
      const session = fixture.sessions.get(pty);
      return { native: [...fixture.sessions.keys()], closed: fixture.closed, work: [...session.feature.observations.values()],
        settings: session.feature.config.current, writes: session.feature.config.requests.filter(r => /\.(plan|apply)$/.test(r.operation)) };
    }, pty);
    const beforeMove = await ownership();
    await hoverDrop(page, row, to.locator('.add-runner'), false);
    await expect(to.locator('.runner-drop-space')).toBeVisible();
    await page.mouse.up();
    await expect(to.locator(row)).toHaveClass(/active/);
    await expect(to.locator('.status-dot.running')).toBeVisible();
    expect(await ownership()).toEqual(beforeMove);
    expect(await selectedPty(page)).toBe(pty);
    await expect(editor).toHaveValue('Custom domain draft');
    await observeWork(false);
    await expect(row.locator('.status-dot.running')).toHaveCount(0);
    await chooseQuick(page, 'Run Mode', 'Direct Run');
    await expect(quickField(page, 'Run Mode')).toHaveText('Direct Run');
    expect(await ids(to)).toEqual([moved]);
    expect(await selectedPty(page)).toBe(pty);
    await expect(editor).toHaveValue('Custom domain draft');
    await to.locator('.add-runner').click();
    const added = await to.locator('.runner-row.active').getAttribute('data-runner-id');
    expect(await ids(to)).toEqual([moved, added]);
    await display(page, 'unified');
    expect(await ids(page)).toEqual([peer, moved, added]);
    await create(page);
    const regular = await page.locator('.runner-row.active').getAttribute('data-runner-id');
    await display(page, 'run-mode');
    await expect(domain(page, 'direct-run').locator(row)).toBeVisible();
    await display(page, 'custom');
    expect(await ids(from)).toEqual([peer, regular]);
    expect(await ids(to)).toEqual([moved, added]);
    await page.keyboard.press('Control+3');
    await expect(row.locator('.nav-row')).toHaveAttribute('aria-current', 'page');
    await expect(editor).toHaveValue('Custom domain draft');
    await row.locator('.nav-row').click({ button: 'middle' });
    await page.getByRole('dialog', { name: 'Close Runner tab' }).locator('.tab-close-confirm').click();
    await expect(row).toHaveCount(0);
    await expect(to.locator('.runner-row.active')).toHaveAttribute('data-runner-id', added);
    expect((await presentation(page)).customDomains.map(d => d.tabs)).toEqual([[peer, regular], [added]]);
  });

  test('navigation arrows select Runner workspaces across domains and after reorder', async ({ page }, info) => {
    await transport(page, undefined, { auto: true, work: true, quick: true });
    await configure(page);
    await create(page);
    const taskPty = await selectedPty(page);
    await publish(page, taskPty, 'task-run');
    await create(page);
    const issuePty = await selectedPty(page);
    expect(issuePty).not.toBe(taskPty);
    await publish(page, issuePty, 'issue-run');
    await display(page, 'run-mode');
    const task = domain(page, 'task-run'), issue = domain(page, 'issue-run');
    const [dragged] = await ids(task), [peer] = await ids(issue);
    const selected = page.locator('.runner-row.active');
    const tab = id => page.locator(`[data-runner-id="${id}"] > .nav-row`);
    async function expectWorkspace(id, pty) {
      await expect(tab(id)).toBeFocused();
      await expect(selected).toHaveAttribute('data-runner-id', id);
      await expect(page.locator('.xterm-rows')).toContainText(pty + ':');
    }
    await tab(peer).focus();
    for (const [key, id, pty] of [
      ['ArrowDown', peer, issuePty],
      ['ArrowUp', dragged, taskPty],
      ['ArrowUp', dragged, taskPty],
      ['ArrowDown', peer, issuePty],
    ]) {
      await page.keyboard.press(key);
      await expectWorkspace(id, pty);
    }
    await page.keyboard.press('Shift+ArrowUp');
    await expect(selected).toHaveAttribute('data-runner-id', peer);
    await hoverDrop(page, task.locator('.runner-row'), issue.locator('.runner-row'), false);
    await expect(page.locator('.runner-drop-space')).toHaveAttribute('data-before', peer);
    await page.mouse.up();
    await expectDragCleared(page);
    await expect.poll(() => ids(issue)).toEqual([dragged, peer]);
    await expect(task).toHaveCount(0);
    await expect(selected).toHaveAttribute('data-runner-id', peer);
    await observeSameListMove(page, issue, 1, 0, 'runner-arrow-order', info);
    await tab(peer).focus();
    await page.keyboard.press('ArrowDown');
    await expectWorkspace(dragged, taskPty);
    await page.keyboard.press('ArrowUp');
    await expectWorkspace(peer, issuePty);
    const composer = page.locator('.composer textarea');
    await composer.fill('first line\nsecond line');
    await composer.press('Control+Home');
    await page.keyboard.press('ArrowDown');
    expect(await composer.evaluate(input => input.selectionStart)).toBeGreaterThan(10);
    await page.keyboard.press('ArrowUp');
    expect(await composer.evaluate(input => input.selectionStart)).toBe(0);

    await tab(peer).press('F2');
    const rename = issue.locator('.rename-row input');
    await expect(rename).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(rename).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(tab(peer)).toBeFocused();
    await page.keyboard.press('Shift+F10');
    const menu = page.locator('.hub-context-menu');
    await expect(menu.locator('[role=menuitem]:focus')).toHaveCount(1);
    const item = await menu.locator('[role=menuitem]:focus').getAttribute('data-context-item');
    await page.keyboard.press('ArrowDown');
    await expect(menu.locator('[role=menuitem]:focus')).not.toHaveAttribute('data-context-item', item);
    await page.keyboard.press('Escape');
    await expectWorkspace(peer, issuePty);
    await page.keyboard.press('Control+0');
    await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(session =>
      session.feature.config.requests.filter(request => /\.(plan|apply|select_provider)$/.test(request.operation))))).toEqual([]);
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
        gap: 12, tabOffset: unified[0].tabOffset, style: unified[0].style });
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
    const savedOrder = (await presentation(page)).runModeOrder;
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
    expect((await presentation(page)).runModeOrder).toEqual(savedOrder);
  });

}
