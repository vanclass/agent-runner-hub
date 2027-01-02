import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { BlockedPrerequisite, defineNativeCase, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { waitForStandby } from './background-workspace.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, visibleConnection, watchObservations } from './runner-flow.mjs';
import { executionReleased } from './runner-observations.mjs';

export async function captureTabMenu(browser, name) {
  if (!process.env.HUB_MENU_SCREENSHOTS) return;
  const rect = await browser.execute(() => {
    const { x, y, width, height } = document.querySelector('.hub-context-menu').getBoundingClientRect();
    return { x, y, width, height, viewport: innerWidth };
  });
  const frame = PNG.sync.read(Buffer.from(await browser.takeScreenshot(), 'base64'));
  const pixels = value => Math.round(value * frame.width / rect.viewport);
  const menu = new PNG({ width: pixels(rect.width), height: pixels(rect.height) });
  PNG.bitblt(frame, menu, pixels(rect.x), pixels(rect.y), menu.width, menu.height, 0, 0);
  await fs.writeFile(path.join(process.env.HUB_MENU_SCREENSHOTS, name + '.png'), PNG.sync.write(menu));
}

export async function verifyTabDetach(hub, runnerRoot, workloadId) {
  const { browser, dom, tabs, terminal, observations } = hub;
  const original = await visibleConnection(browser, runnerRoot);
  const priorReceipts = new Set(original.snapshot.features.results.map(result => result.id));
  if (original.snapshot.features.workloadDetach?.version !== 1)
    throw new BlockedPrerequisite('The installed Runner did not advertise workload_detach v1.');
  const initial = await terminal.buffer();
  if (!initial.full.split('\n').slice(0, initial.baseY).some(line => line.trim())) {
    await hub.draft('runner', '/help');
    await hub.submit('runner');
    await hub.wait(async () => {
      const buffer = await terminal.buffer();
      return buffer.baseY > 0 && buffer.full.includes('/troubleshoot');
    }, 'The disposable Runner had no help scrollback to verify');
  }
  const menu = '.hub-context-menu', item = menu + ' [data-context-item="detach"]';
  await tabs.openMenu(original.tab);
  await hub.wait(async () => {
    if (await dom.state(item)) return true;
    const result = (await observations.snapshot(original)).features.results.find(r =>
      r.operation === 'workload.detach.inspect' && !priorReceipts.has(r.id));
    if (result?.phase === 'completed' && result.reply?.available === false)
      throw new UnverifiedObservation('Runner reported detachment unavailable: ' + (result.code || 'no owner code'));
    return false;
  }, 'Inspect did not expose the Detach Workload menu item');
  await dom.click(item);
  const confirm = '.tab-close-dialog[open] .tab-close-confirm';
  await hub.wait(() => dom.state(confirm), 'Detach confirmation was absent');
  assert.equal((await dom.state(confirm)).text, 'Detach Workload');
  // Compare the committed buffer at confirmation, after any preceding recovery replay.
  const retained = await terminal.buffer();
  const started = performance.now();
  await dom.click(confirm);
  return settleTabDetach(hub, original, retained, workloadId, priorReceipts, started);
}

export async function recoverExactInTab(hub, runnerRoot, reference) {
  const connection = await visibleConnection(hub.browser, runnerRoot);
  const admission = await hub.browser.execute((id, reference) => window.__TAURI_INTERNALS__.invoke('runner_feature', { epoch: window.__HUB_EPOCH__,
    id, request: { feature: 'recovery', request: { operation: 'recovery.recover', api_version: 1, reference } },
  }), connection.session, reference);
  assert.equal(admission.state, 'submitted');
  assert.equal(admission.generation, connection.generation);
  await hub.wait(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    const result = snapshot.features.results.find(r => r.id === admission.id && r.operation === 'recovery.recover');
    if (!result || ['sending', 'queued'].includes(result.state)) return false;
    assert.equal(result.phase, 'completed');
    assert.equal(result.reply?.recovery_status, 'recovered', result.code);
    assert.deepEqual(result.reply.reference, reference);
    const state = await hub.observations.active();
    if (!state?.connectedLifecycle) return false;
    assert.deepEqual(state.connectedLifecycle.reference, reference);
    assert.equal(snapshot.observation.execution.owned_execution_alive, false);
    assert.equal(await hub.tabs.active(), connection.tab);
    return true;
  }, 'Exact recovery did not bind the original Runner without starting work');
}

export async function recoverLastInTab(hub, runnerRoot, reference) {
  const { browser, tabs, dom, observations } = hub;
  const connection = await visibleConnection(browser, runnerRoot);
  const before = new Set(connection.snapshot.features.results.map(result => result.id));
  await tabs.openMenu(connection.tab);
  const item = '.hub-context-menu [data-context-item="recoverLast"]';
  await hub.wait(() => dom.state(item), 'Runner did not offer Recover Last Workload for the detached suspension');
  await dom.click(item);
  let receipt, last;
  await hub.wait(async () => {
    const snapshot = await observations.snapshot(connection);
    receipt ??= snapshot.features.results.find(r => r.operation === 'recovery.recover'
      && r.phase === 'completed' && !before.has(r.id));
    const state = await observations.active();
    last = { activity: snapshot.activity, execution: snapshot.observation.execution.lifecycle_state,
      connected: state?.connectedLifecycle?.disposition, receipt: receipt?.reply?.recovery_status };
    if (!receipt || !state?.fresh || !state.connectedLifecycle) return false;
    assert.equal(receipt.reply?.recovery_status, 'recovered', receipt.code);
    assert.deepEqual(receipt.reply.reference, reference);
    assert.equal(snapshot.features.results.filter(r => r.operation === 'recovery.recover' && !before.has(r.id)).length, 1);
    assert.equal(snapshot.features.results.some(r => r.operation === 'recovery.observe' && !before.has(r.id)), false);
    // The lifecycle observation can report in_use once this Runner holds the claim.
    if (snapshot.activity !== 'suspended') return false;
    assert.deepEqual(state.connectedLifecycle.reference, reference);
    assert.equal(snapshot.observation.execution.owned_execution_alive, false);
    assert.equal(snapshot.runnerSessionId, connection.snapshot.runnerSessionId);
    assert.equal(snapshot.presentationGeneration, connection.snapshot.presentationGeneration);
    assert.equal(await tabs.active(), connection.tab);
    return true;
  }, 'The original Runner did not reconnect its exact suspended workload').catch(error => {
    throw new Error(error.message + ' ' + JSON.stringify(last), { cause: error });
  });
}

export async function recoverLastAfterRestart(browser, runnerRoot, { detached, restartReference }) {
  const hub = new HubActions(browser);
  await hub.tabs.select(detached.tab);
  const connection = await visibleConnection(browser, runnerRoot);
  assert.equal(connection.tab, detached.tab);
  assert.notEqual(connection.snapshot.runnerSessionId, detached.runnerSessionId);
  assert.ok(executionReleased(connection.snapshot));
  assert.equal(connection.snapshot.activity, 'idle');
  assert.ok(!connection.snapshot.features.results.some(result => result.operation === 'recovery.recover'));
  await recoverLastInTab(hub, runnerRoot, restartReference);
  return { tab: connection.tab, exactReference: restartReference, idleOnOpen: true, manualRecovery: true };
}

export function detachedHubReadiness(initialize) {
  let initialized = false;
  return async (browser, context) => {
    if (!initialized) {
      await initialize(browser, context);
      initialized = true;
    } else {
      await browser.waitUntil(() => browser.execute(() => document.readyState === 'complete'
        && !!document.querySelector('.shell-body')), { timeoutMsg: 'Saved Hub workspace did not reopen' });
      await watchObservations(browser);
    }
  };
}

async function settleTabDetach(hub, connection, retained, workloadId, priorReceipts, started) {
  const { tabs, terminal, observations } = hub;
  let snapshot, receipt;
  await hub.wait(async () => {
    snapshot = await observations.snapshot(connection);
    receipt = snapshot.features.results.find(r => r.operation === 'workload.detach' && !priorReceipts.has(r.id));
    if (receipt && ['failure', 'rejected', 'outcome-unknown', 'not-sent'].includes(receipt.state))
      throw new UnverifiedObservation('Runner detach did not confirm release: ' + (receipt.code || receipt.state));
    return receipt?.phase === 'completed' && receipt.reply?.detach_status === 'detached' && executionReleased(snapshot);
  }, 'No canonical release receipt and Ready observation arrived');
  console.log('Detach observed', { session: connection.session, generation: snapshot.presentationGeneration,
    subscription: snapshot.subscription, request: receipt.id, phase: receipt.phase,
    serial: [connection.snapshot.observationSerial, snapshot.observationSerial],
    confirmationToIdleMs: Math.round(performance.now() - started) });
  assert.equal(receipt.reply.selection.workload_id, workloadId);
  assert.equal(receipt.reply.owner_status, 'SUCCESS');
  assert.equal(await tabs.active(), connection.tab);
  assert.equal(snapshot.activity, 'idle');
  assert.equal(snapshot.runnerSessionId, connection.snapshot.runnerSessionId);
  assert.equal(snapshot.presentationGeneration, connection.snapshot.presentationGeneration);
  const before = connection.snapshot.observation, after = snapshot.observation;
  assert.equal(after.run_mode, before.run_mode);
  assert.deepEqual(after.target, before.target);
  for (const key of ['agent_id', 'account', 'next_model', 'next_reasoning_effort', 'next_service_tier'])
    assert.equal(after.selection[key], before.selection[key], key);
  const history = retained.full.split('\n').slice(0, retained.baseY).join('\n').trimEnd();
  assert.ok(history, 'Expected committed scrollback before detach');
  const afterBuffer = await terminal.buffer();
  assert.ok(afterBuffer.full.includes(history), 'Committed scrollback was lost');
  const helpCount = afterBuffer.full.split('/troubleshoot').length;
  await hub.draft('runner', '/help');
  await hub.submit('runner');
  await hub.wait(async () => (await terminal.buffer()).full.split('/troubleshoot').length > helpCount,
    'Same Runner did not accept ordinary input');
  return { tab: connection.tab, session: connection.session, runnerSessionId: snapshot.runnerSessionId,
    requestId: receipt.id, workloadId };
}

export const retainedTabMenu = runnerRoot => defineNativeCase({
  id: 'retained-tab-menu', presentation: 'nonactivating',
  ready: browser => readyInstalledHub(browser, runnerRoot),
  async run(browser) {
    const hub = new HubActions(browser);
    const tab = await hub.tabs.add('runner');
    const connection = await visibleConnection(browser, runnerRoot);
    // Refuse just the first close of this fixture's PTY. Retry uses the original native handle.
    await browser.execute(({ tab, id }) => {
      const host = document.querySelector('.terminal-host');
      let node = host[Object.keys(host).find(key => key.startsWith('__reactFiber$'))];
      for (; node; node = node.return) {
        const session = node.memoizedProps?.session;
        if (session?.view?.id !== tab || session.pty?.id !== id) continue;
        const handle = session.pty, close = handle.close;
        handle.close = async () => {
          handle.close = close;
          throw { code: 'termination-failed', detail: 'Fixture refused first close' };
        };
        return;
      }
      throw new Error('Fixture Runner is not mounted');
    }, { tab, id: connection.session });
    await hub.tabs.requestRemoval(tab);
    if (await hub.tabs.removalPrompt()) await hub.tabs.confirmRemoval();
    await hub.wait(async () => !!await hub.dom.state('.termination-failures .nav-row'), 'Missing retained row');
    return { tab, firstCloseInjected: true };
  },
  async observe(browser) {
    const hub = new HubActions(browser);
    const row = '.termination-failures .nav-row', panel = '.hub-context-menu';
    const copy = panel + ' [data-context-item="copyTermination"]';
    assert.equal(await hub.dom.rightClick(row), false);
    await hub.wait(async () => (await hub.dom.state(copy))?.focused, 'Copy did not receive focus');
    await hub.dom.key(copy, 'Escape');
    assert.equal((await hub.dom.state(row)).focused, true);
    await hub.dom.key(row, 'F10', { shiftKey: true });
    await hub.wait(async () => (await hub.dom.state(copy))?.focused, 'Keyboard menu did not open');
    const commands = await browser.execute(() => Array.from(document.querySelectorAll(
      '.hub-context-menu [data-context-item]'), item => item.dataset.contextItem));
    assert.deepEqual(commands, ['copyTermination', 'retryTermination', 'duplicate', 'close']);
    await hub.dom.click(panel + ' [data-context-item="retryTermination"]');
    await hub.wait(async () => !await hub.dom.state(row), 'Native retry did not settle');
    return { commands, contextEventCancelled: true, focusRestored: true, retrySettled: true };
  },
});

export const runnerTabMenu = runnerRoot => defineNativeCase({
  id: 'runner-tab-menu', presentation: 'nonactivating',
  ready: browser => readyInstalledHub(browser, runnerRoot),
  async run(browser) {
    const hub = new HubActions(browser);
    const { tabs, dom, observations, terminal } = hub;
    const tab = await tabs.add('runner');
    const original = await visibleConnection(browser, runnerRoot);
    await hub.draft('runner', '/help');
    await hub.submit('runner');
    await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Original help output was absent');
    const before = await terminal.buffer();
    await tabs.rename(tab, 'Runner tab menu acceptance');
    const visibleName = async () => (await dom.state('.runner-row.active .runner-name'))?.text;
    assert.equal(await visibleName(), 'Runner tab menu acceptance');
    const requested = original.snapshot.observation.run_mode === 'issue-run' ? 'task-run' : 'issue-run';
    await hub.edit('mode', requested);
    await hub.wait(async () => (await observations.snapshot(original)).observation.run_mode === requested,
      'Original mode was not confirmed');
    await hub.draft('runner', 'Unsent restart draft');
    await tabs.selectSingleEntry();
    const menu = '.hub-context-menu';
    const restart = menu + ' [data-context-item="ready"]';
    await hub.wait(async () => {
      assert.equal(await tabs.openMenu(tab), false, 'Runner tab contextmenu must cancel the default action');
      if (await dom.state(restart)) return true;
      await dom.key(menu, 'Escape');
      return false;
    }, 'Runner did not become eligible for individual restart');
    assert.equal(await tabs.active(), null);
    await dom.click(restart);
    assert.equal(await tabs.active(), null, 'Background restart changed the selected tab');
    await tabs.select(tab);
    await hub.wait(async () => await observations.exited(original.session), 'Original PTY did not exit');
    await hub.wait(async () => !(await tabs.restartStatus()).pending, 'Individual restart did not settle');
    assert.deepEqual((await tabs.restartStatus()).failures, []);
    const replacement = await visibleConnection(browser, runnerRoot);
    assert.notEqual(replacement.session, original.session);
    assert.equal(replacement.tab, original.tab);
    assert.equal(await visibleName(), 'Runner tab menu acceptance');
    assert.equal((await observations.snapshot(replacement)).observation.run_mode, requested);
    assert.equal((await hub.field('mode')).value, requested);
    await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Restart lost original help output');
    const retained = await terminal.buffer();
    assert.equal(retained.full.split('/troubleshoot').length, before.full.split('/troubleshoot').length);
    assert.ok(retained.baseY > 0);
    assert.equal((await dom.state('textarea[data-instruction]')).value, 'Unsent restart draft');
    await tabs.requestRemoval(tab);
    assert.equal((await dom.state('.tab-close-dialog[open] dd')).text, 'Runner tab menu acceptance');
    await tabs.cancelRemoval();
    assert.equal((await dom.state(await tabs.rowSelector(tab) + ' .nav-row')).focused, true);
    const mode = replacement.snapshot.observation.run_mode === 'issue-run' ? 'task-run' : 'issue-run';
    await hub.edit('mode', mode);
    await hub.wait(async () => (await observations.snapshot(replacement)).observation.run_mode === mode,
      'Source Run Mode change was not confirmed');
    const project = { binding_state: 'bound', owner: 'Project', project: 'AgentRunnerHub' };
    const target = await hub.field('target');
    if (target?.options?.some(option => !option.disabled && option.value?.project === project.project)) {
      await hub.edit('target', project);
      await hub.wait(async () => (await observations.snapshot(replacement)).observation.target.project === project.project,
        'Source Project selection was not confirmed');
    }
    const source = await observations.snapshot(replacement);
    await tabs.openMenu(tab);
    const duplicate = menu + ' [data-context-item="duplicate"]';
    assert.equal((await dom.state(duplicate)).text, 'Duplicate Runner tab');
    await dom.click(duplicate);
    await hub.wait(async () => !!await tabs.active() && await tabs.active() !== tab, 'Copy was not selected');
    const created = await visibleConnection(browser, runnerRoot);
    assert.notEqual(created.session, replacement.session);
    assert.notEqual(created.tab, tab);
    assert.equal(await visibleName(), 'Runner tab menu acceptance');
    assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('.runner-row')]
      .map(row => [row.dataset.runnerId, row.querySelector('.nav-row').title])),
    [[tab, 'Runner tab menu acceptance'], [created.tab, 'Runner tab menu acceptance']]);
    assert.equal((await dom.state('textarea[data-instruction]')).value, '');
    const settings = ({ observation: o }) => [o.run_mode, o.target, o.selection.agent_id,
      o.session_config?.current_account, o.selection.model_selection, o.selection.next_service_tier];
    await hub.wait(async () => JSON.stringify(settings(await observations.snapshot(created)))
      === JSON.stringify(settings(source)), 'Copy configuration differs from source');
    assert.equal((await hub.field('mode')).value, mode);
    await hub.wait(async () => (await mountedRunner(browser, 'state')).assignmentAvailable, 'Copy did not settle');
    const trace = await mountedRunner(browser, 'config-trace', created.session);
    const diagnostics = await browser.execute(() => Array.from(document.querySelectorAll('.runner-output-diagnostic'),
      node => node.innerText).filter(text => /Could not copy|CONFIG_RECEIPT_UNVERIFIED|복사 실패/.test(text)));
    console.log('Installed copy', JSON.stringify({ trace, diagnostics }));
    assert.deepEqual(diagnostics, []);
    const projectMatched = source.observation.target.project === project.project;
    if (projectMatched) assert.equal((await hub.field('target')).value.project, project.project);
    await hub.edit('mode', requested);
    await hub.wait(async () => (await observations.snapshot(created)).observation.run_mode === requested,
      'Duplicate did not confirm a distinct mode before bulk restart');
    const duplicateSettings = await observations.snapshot(created);
    await waitForStandby(browser, hub, runnerRoot, [original.session, replacement.session, created.session]);
    await hub.wait(async () => (await hub.logs.history()).records
      .filter(event => ['spare-promoted', 'spare-prepared'].includes(event.operation))
      .at(-1)?.operation === 'spare-prepared', 'Standby did not finish preparation before bulk restart');
    await tabs.restartAll();
    await hub.wait(async () => await observations.exited(replacement.session) && await observations.exited(created.session),
      'Bulk restart did not retire both original processes');
    await hub.wait(async () => !(await tabs.restartStatus()).pending, 'Bulk restart did not settle');
    const bulk = await tabs.restartStatus();
    // Both visible tabs have this name. Keep pool and external outcomes separate from tab evidence.
    const tabProblems = await browser.execute(() => Array.from(document.querySelectorAll(
      '.operation-children > [data-status="problem"] .operation-target'), node => node.textContent));
    assert.ok(!tabProblems.includes('Runner tab menu acceptance'), 'Visible tab reported a restart problem');
    const restoredModes = [];
    for (const [id, expected] of [[created.tab, duplicateSettings], [tab, source]]) {
      await tabs.select(id);
      const current = await visibleConnection(browser, runnerRoot);
      assert.equal(current.tab, id);
      assert.deepEqual(settings(await observations.snapshot(current)), settings(expected));
      const displayed = (await hub.field('mode')).value;
      assert.equal(displayed, expected.observation.run_mode);
      if (projectMatched) assert.equal((await hub.field('target')).value.project, project.project);
      restoredModes.push(displayed);
    }
    console.log('Verified bulk modes', restoredModes, 'Global diagnostics', bulk.failures);
    assert.equal((await dom.state('textarea[data-instruction]')).value, 'Unsent restart draft');
    return { tab, duplicate: created.tab, copiedMode: mode, projectMatched, restoredModes, bulk, trace, diagnostics,
      replaced: true, originalExited: true, selectionPreserved: true, draftPreserved: true,
      defaultContextEventPrevented: true, removalWarningCancelled: true, retainedHelpScrollback: retained.baseY };
  },
  async observe(browser) {
    const { tabs, dom, settings } = new HubActions(browser);
    const tab = await tabs.active();
    const variants = [];
    for (const language of ['ko', 'en']) {
      await settings.edit('language', language);
      for (const theme of ['black', 'light']) {
        await settings.setTheme(theme);
        const appearance = await settings.appearance();
        assert.equal(appearance.language, language);
        assert.equal(appearance.theme, theme);
        const edge = await browser.execute(() => ({ clientX: innerWidth - 1, clientY: innerHeight - 1 }));
        assert.equal(await dom.dispatch(await tabs.rowSelector(tab) + ' .nav-row', 'contextmenu',
          { ...edge, button: 2 }, 'MouseEvent'), false);
        const variant = await browser.execute(() => {
          const menu = document.querySelector('.hub-context-menu');
          const bounds = menu.getBoundingClientRect();
          return {
            headings: [...menu.querySelectorAll('.hub-context-menu-heading')].map(node => node.textContent),
            fits: bounds.top >= 0 && bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
          };
        });
        assert.ok(variant.fits);
        assert.deepEqual(variant.headings, language === 'ko'
          ? ['러너 관리', '탭 관리'] : ['Runner Management', 'Tab Management']);
        variants.push({ language, theme, ...variant });
        await captureTabMenu(browser, language + '-' + theme);
        await dom.key('.hub-context-menu', 'Escape');
      }
    }
    assert.equal(await tabs.openMenu(tab), false);
    const menu = await browser.execute(() => {
      const panel = document.querySelector('.hub-context-menu');
      const bounds = panel.getBoundingClientRect();
      const rows = [...panel.querySelectorAll('[role="menuitem"]')];
      const tab = document.querySelector('.runner-row.active');
      return {
        fits: bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
        labels: rows.map(row => row.textContent.trim()),
        heights: rows.map(row => row.getBoundingClientRect().height),
        separators: panel.querySelectorAll('[role="separator"]').length,
        tabButtons: tab.querySelectorAll('button:not(.runner-avatar-button)').length,
        rightPadding: getComputedStyle(tab.querySelector('.nav-row')).paddingRight,
      };
    });
    assert.ok(menu.fits);
    assert.deepEqual(menu.labels.slice(-3, -1), ['Rename', 'Duplicate Runner tab']);
    assert.equal(menu.labels.at(-1), 'Close Tab');
    assert.ok(menu.heights.every(height => height >= 30 && height <= 32));
    assert.equal(menu.separators, 2);
    assert.equal(menu.tabButtons, 1);
    assert.equal(menu.rightPadding, '10px');
    assert.ok(await dom.state('.hub-context-menu'));
    return { menu, variants, interaction: 'DOM events in the owned Windows WebView' };
  },
});
