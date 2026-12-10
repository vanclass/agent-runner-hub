import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BlockedPrerequisite, defineNativeCase, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { planRequest, readConfigRequest, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased, observeSession, workSubmissions } from './runner-observations.mjs';
import { prepareRunnerToast, verifyRunnerToast } from './desktop-work-toasts.mjs';
import { workloadFixture } from './workload-management.mjs';
import { awaitActiveReservation, openQuickMenus, reservationReceipt } from './semantic-work.mjs';

const pastCompletionDeadlineMs = 65_000;
export const reportOnly = 'Complete the required Runner task report and leave every other file and setting unchanged. '
  + 'This disposable TaskRun fixture needs no implementation or external effects.';

async function interruptResumedTask(hub, { tab, session, generation }, observe, waitFor, beforeInterrupt) {
  const { tabs, dom } = hub;
  const menu = '.hub-context-menu';
  const draft = 'Unsent draft during resumed TaskRun';
  await hub.draft('runner', draft);
  await tabs.openMenu(tab);
  await dom.click(menu + ' [data-context-item="resume"]');
  let resume;
  await waitFor(snapshot => {
    resume = snapshot.results.find(result => result.command === '/resume');
    return resume?.state === 'queued' && snapshot.observationCurrent && snapshot.activity === 'running'
      && snapshot.observation?.commands.some(command => command.text === '/interrupt' && command.visible && command.enabled);
  }, 'No active TaskRun with queued Resume and enabled Interrupt');
  await beforeInterrupt?.();
  await tabs.openMenu(tab);
  await dom.click(menu + ' [data-context-item="interrupt"]');
  const confirm = '.tab-close-dialog[open] .tab-close-confirm';
  assert.equal((await dom.state(confirm)).text, 'Yes');
  assert.equal((await observe()).results.find(result => result.id === resume.id)?.state, 'queued');
  await dom.click(confirm);
  let interrupt;
  await waitFor(snapshot => {
    interrupt = snapshot.results.find(result => result.id > resume.id && result.command === '/interrupt');
    return interrupt?.phase === 'completed' && snapshot.results.some(result => result.id === resume.id && result.phase === 'completed')
      && snapshot.observationCurrent && snapshot.observation?.execution.lifecycle_state === 'TASK_SUSPENDED';
  }, 'No independent completed Resume and Interrupt receipts with suspended work', subagentCompletionMs);
  assert.equal(interrupt.state, 'accepted');
  assert.equal((await dom.state('textarea[data-instruction]')).value, draft);
  return { tab, session, generation, resume: resume.id, interrupt: interrupt.id, draftPreserved: true };
}

export async function bindFixture(browser, connection, project) {
  const { run_mode, target } = connection.snapshot.observation;
  if (run_mode === 'task-run' && target.binding_state === 'bound'
    && target.owner === 'Project' && target.project === project) return;
  await applyFixtureSettings(browser, connection, { run_mode: 'task-run', target: 'project:' + project }, 'TaskRun');
}

// Fixture setup through the authenticated Local Control channel; never acceptance evidence by itself.
async function applyFixtureSettings(browser, connection, desired, label) {
  const { result } = await planRequest(browser, connection, desired);
  const plan = result.reply;
  if (result.state !== 'accepted' || plan?.plan_status !== 'ready' || plan.required_confirmations?.length) {
    throw new BlockedPrerequisite('Disposable ' + label + ' fixture could not be configured: '
      + JSON.stringify({ code: result.code, errors: plan?.errors, confirmations: plan?.required_confirmations }));
  }
  const { result: applied } = await readConfigRequest(browser, connection, {
    operation: 'session_config.apply', api_version: 1, desired: plan.desired,
    revision: plan.revision, plan_id: plan.plan_id,
  });
  assert.equal(applied.state, 'accepted', 'Fixture configuration failed: ' + (applied.code ?? applied.reply?.code));
}

export async function interruptTask(hub, observe) {
  const previous = (await observe()).results.at(-1)?.id ?? 0;
  await hub.draft('runner', '/interrupt');
  await hub.submit('runner');
  let interrupt;
  await hub.wait(async () => {
    const snapshot = await observe();
    interrupt = snapshot.results.find(result => result.command === '/interrupt' && result.id > previous);
    if (interrupt?.state === 'failure' || interrupt?.state === 'rejected')
      throw new Error('Runner did not suspend: ' + interrupt.code);
    return interrupt && snapshot.observationCurrent
      && snapshot.observation?.execution.lifecycle_state === 'TASK_SUSPENDED';
  }, 'No correlated /interrupt and authoritative TASK_SUSPENDED observation', subagentCompletionMs);
  return interrupt;
}

async function restartSuspendedForExport(browser, hub, original, project, runnerRoot) {
  const { tabs, dom, observations } = hub;
  const menu = '.hub-context-menu';
  const item = name => menu + ' [data-context-item="' + name + '"]';
  const selected = () => mountedRunner(browser, 'state');
  const exportVisible = async () => {
    await tabs.openMenu(original.tab);
    const visible = !!await dom.state(item('export'));
    await dom.key(menu, 'Escape');
    return visible;
  };
  let reference;
  let originalSuspension;
  await hub.wait(async () => {
    const state = await selected();
    const lifecycle = state?.connectedLifecycle;
    const execution = state?.observation?.execution;
    if (state?.identity.session !== original.session || !state.fresh
      || execution?.lifecycle_state !== 'TASK_SUSPENDED' || execution.owned_execution_alive !== false
      || lifecycle?.reference.family !== 'task-run'
      || lifecycle.reference.task_workload_id !== state.work?.work_id?.id) return false;
    reference = lifecycle.reference;
    originalSuspension = { target: state.observation.target, disposition: lifecycle.disposition, execution };
    return exportVisible();
  }, 'Original suspended Task Run did not expose Recent Workload export with its exact reference');
  await hub.wait(async () => {
    await tabs.openMenu(original.tab);
    if (await dom.state(item('ready'))) return true;
    await dom.key(menu, 'Escape');
    return false;
  }, 'The installed Runner did not allow individual restart of the suspended Task Run');
  await dom.click(item('ready'));
  await hub.wait(() => observations.exited(original.session), 'Original Runner did not exit');
  return verifyReplacementExport(browser, hub, { ...original, suspension: originalSuspension }, runnerRoot, project, reference, exportVisible);
}

async function verifyReplacementExport(browser, hub, original, runnerRoot, project, reference, exportVisible) {
  await hub.wait(async () => !(await hub.tabs.restartStatus()).pending, 'Runner replacement did not settle');
  const replacement = await visibleConnection(browser, runnerRoot);
  assert.notEqual(replacement.session, original.session);
  assert.equal(replacement.tab, original.tab);
  const stages = {};
  const exact = async () => {
    const state = await mountedRunner(browser, 'state');
    const target = state?.observation?.target;
    if (state?.identity.session !== replacement.session || !state.fresh || target?.binding_state !== 'bound'
      || target.owner !== 'Project' || target.project !== project) return null;
    const lifecycle = state.connectedLifecycle;
    if (!lifecycle) return null;
    assert.deepEqual(lifecycle.reference, reference);
    return { target, disposition: lifecycle.disposition, execution: state.observation.execution };
  };
  const record = (stage, state) => {
    // RunnerRecovery checks the ownership/disposition pair before exposing the lifecycle.
    stages[stage] = { ...state, ownership: state.disposition === 'in_use' ? 'in_use' : 'available' };
    console.log('Recent export Task Run:', JSON.stringify({ stage, ...stages[stage], reference }));
  };
  record('original', { ...original.suspension, exportVisible: true });
  const suspended = async stage => {
    await hub.wait(async () => {
      const state = await exact();
      if (state?.execution.lifecycle_state !== 'TASK_SUSPENDED' || state.execution.owned_execution_alive !== false) return false;
      record(stage, state);
      return true;
    }, 'Replacement Runner did not confirm suspended execution for the exact Task Run', subagentCompletionMs);
    await hub.wait(exportVisible, 'Replacement Runner did not expose export for the suspended Task Run');
    stages[stage].exportVisible = true;
  };
  await suspended('recovered');
  await hub.draft('runner', '/resume');
  await hub.submit('runner');
  const observe = () => observeSession(browser, replacement.session);
  await hub.wait(async () => {
    const state = await exact();
    if (state?.execution.lifecycle_state !== 'TASK_RUNNING' || !state.execution.owned_execution_alive
      || !await exportVisible()) return false;
    record('resumed', { ...state, exportVisible: true });
    return true;
  }, 'Resumed replacement Task Run did not expose Recent Workload export', subagentCompletionMs);
  await interruptTask(hub, observe);
  await suspended('resuspended');
  const exportPanel = await verifyTaskExportPanel(browser, hub, original.tab, reference.task_number);
  return { original: original.session, replacement: replacement.session, tab: original.tab, target: project, reference, stages, exportPanel };
}

async function verifyTaskExportPanel(browser, hub, tab, taskNumber) {
  const geometry = () => browser.execute(() => ['.shell-body', '.workspace', '.terminal-host', '.xterm-screen']
    .map(selector => document.querySelector(selector).getBoundingClientRect().toJSON()));
  const baseline = await geometry();
  const { tabs, dom, logs } = hub;
  const menuExport = '.hub-context-menu [data-context-item="export"]';
  const panel = '.hub-operation-panel';
  const row = '[data-operation-id^="workload-export:runner-tab:"]';
  const sequence = (await logs.history()).records.at(-1)?.sequence ?? 0;
  await tabs.openMenu(tab);
  await dom.click(menuExport);
  await hub.wait(() => dom.state(panel + ' .operation-toggle'), 'The Runner context-menu export did not register an operation');
  assert.equal(await browser.execute(selector => document.querySelector(selector).dataset.expanded, panel), 'false');
  await dom.click(panel + ' .operation-toggle');
  await dom.click(row + ' .operation-row');
  assert.match((await dom.state(row + ' .operation-full-target')).text, new RegExp('\\b' + taskNumber + '\\b'));
  assert.equal(await dom.state('.workload-export-status'), null);
  assert.deepEqual(await geometry(), baseline);
  let receipt;
  await hub.wait(async () => {
    receipt = (await logs.history()).records.find(entry => entry.sequence > sequence && entry.operation === 'export.start');
    return !!receipt;
  }, 'No export outcome arrived in Hub Log', subagentCompletionMs);
  assert.equal(receipt.actual, 'success', JSON.stringify(receipt));
  assert.equal(await dom.state(row), null);
  assert.deepEqual(await geometry(), baseline);
  return { taskNumber, outcome: receipt.actual, workspaceAndTerminal: baseline };
}

const quickButton = name => '.quick-grid > button[name="' + name + '"]';
const settingOperations = ['session_config.plan', 'session_config.apply', 'session_config.confirm_reservation'];
const receiptSummary = r => ({ id: r.id, operation: r.operation, state: r.state, phase: r.phase, code: r.code ?? r.reply?.code });

async function changeReasoning(hub, observe, waitFor) {
  const before = await observe();
  const expectedFrozen = before.observation.execution.owned_execution_alive ? before.observation.selection : undefined;
  const after = Math.max(0, ...before.features.results.map(result => result.id));
  await hub.dom.click(quickButton('reasoning'));
  let choice;
  await hub.wait(async () => {
    choice = await hub.browser.execute(() => [...document.querySelectorAll('.quick-popover .quick-option')]
      .find(row => row.getAttribute('aria-current') === 'false' && row.getAttribute('aria-disabled') === 'false'
        && !row.hasAttribute('aria-label'))?.querySelector('.quick-option-label')?.textContent);
    return !!choice;
  }, 'No alternate Reasoning value for the effective Model');
  await hub.chooseQuickLabel(choice);
  let receipt;
  await waitFor(snapshot => {
    receipt = snapshot.features.results.find(result => result.id > after && result.operation === 'session_config.apply'
      && result.state === 'accepted' && result.reply?.apply_status === 'applied');
    const { selection, execution } = snapshot.observation;
    if (expectedFrozen) {
      assert.equal(selection.reasoning_effort, expectedFrozen.reasoning_effort);
      assert.ok(execution.owned_execution_alive);
    }
    return receipt && (selection.next_reasoning_effort ?? selection.reasoning_effort) === choice;
  }, 'Runner did not apply and observe the explicit Reasoning change');
  return { choice, receipt: receiptSummary(receipt) };
}

// One real TaskRun: next-execution edits queued behind each other, Target and Run Mode reservations,
// and their authoritative settlement after release. Nothing here is synthesized.
async function activeQuickSettings(hub, connection, observe, waitFor, before, savedBefore) {
  const { browser } = hub;
  const frozen = ({ selection: s }) => ({ model: s.model, reasoning: s.reasoning_effort, tier: s.service_tier });
  const unrelated = ({ selection: s }) => ({ provider: s.agent_id, account: s.account, model: s.next_model });
  const lastId = async () => Math.max(0, ...(await observe()).features.results.map(r => r.id));
  const openMenu = async name => {
    if ((await browser.execute(s => document.querySelector(s)?.getAttribute('aria-expanded'), quickButton(name))) !== 'true')
      await hub.dom.click(quickButton(name));
  };
  const markers = name => browser.execute(selector => {
    const button = document.querySelector(selector);
    return { text: button?.textContent, description: button?.getAttribute('aria-description') ?? '',
      reserved: !!button?.querySelector('.quick-reserved') };
  }, quickButton(name));

  await awaitActiveReservation(hub, connection, subagentCompletionMs);
  const active = (await observe()).observation;
  const frozenBefore = frozen(active);
  await openQuickMenus(hub);

  const start = await lastId();
  await openMenu('reasoning');
  let effort;
  await hub.wait(async () => !!(effort = await browser.execute(() => [...document.querySelectorAll('.quick-popover .quick-option')]
    .map((node, index) => ({ index, label: node.querySelector('.quick-option-label')?.textContent,
      usable: node.getAttribute('aria-disabled') === 'false' && node.getAttribute('aria-current') !== 'true'
        && !node.hasAttribute('aria-label') })).find(option => option.usable))), 'No alternative next-execution Reasoning value');
  // Select Fast inside the same renderer task so the first request is provably still processing.
  const second = await browser.execute(async (index, fast) => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const busy = () => document.querySelector('.runner-quick-settings')?.getAttribute('aria-busy');
    const t0 = performance.now(), elapsed = () => Math.round(performance.now() - t0);
    document.querySelectorAll('.quick-popover .quick-option')[index].click();
    for (let i = 0; i < 150 && busy() !== 'true'; i++) await pause(20);
    const first = busy(), busyMs = elapsed();
    const trigger = document.querySelector(fast);
    if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
    for (let i = 0; i < 100; i++) {
      const choice = trigger.getAttribute('aria-expanded') === 'true' && [...document.querySelectorAll('.quick-popover .quick-option')].find(node =>
        node.getAttribute('aria-disabled') === 'false' && node.getAttribute('aria-current') !== 'true' && !node.hasAttribute('aria-label'));
      if (choice) {
        const label = choice.querySelector('.quick-option-label')?.textContent, during = busy();
        choice.click();
        return { label, busyAfterFirst: first, busyAtSecond: during, busyMs, secondMs: elapsed() };
      }
      await pause(20);
    }
    return { label: null, busyAfterFirst: first, busyMs, fastDisabled: trigger.getAttribute('aria-disabled'),
      expanded: trigger.getAttribute('aria-expanded') };
  }, effort.index, quickButton('fast'));
  assert.ok(second.label, 'No alternative Fast tier: ' + JSON.stringify(second));
  assert.equal(second.busyAtSecond, 'true', 'Second selection was not made while the first request was processing: '
    + JSON.stringify({ second, gate: await mountedRunner(browser, 'selection-gate'),
      feedback: await browser.execute(() => [...document.querySelectorAll('.runner-quick-settings [role="status"]')].map(n => n.textContent)),
      requests: (await observe()).features.results.filter(r => r.id > start).map(receiptSummary) }));
  let requests;
  await waitFor(s => {
    requests = s.features.results.filter(r => r.id > start && settingOperations.includes(r.operation));
    if (requests.some(r => ['rejected', 'failure', 'outcome-unknown'].includes(r.state)))
      throw new Error('Next-execution request failed: ' + JSON.stringify(requests.map(receiptSummary)));
    return requests.filter(r => r.operation === 'session_config.apply' && r.phase === 'completed').length >= 2;
  }, 'Both queued requests did not complete on the originating Runner', subagentCompletionMs);
  // Native retains apply receipts (completed plans retire), so order comes from request IDs and each
  // apply's post-commit Runner settings. A gap between the IDs is the second request's plan.
  const applies = requests.filter(r => r.operation === 'session_config.apply').slice(0, 2);
  for (const apply of applies) {
    assert.equal(apply.state, 'accepted');
    assert.equal(apply.reply.apply_status, 'applied', JSON.stringify(apply.reply));
  }
  assert.ok(applies[0].id > start + 1 && applies[1].id > applies[0].id + 1, JSON.stringify(requests.map(receiptSummary)));
  const [afterFirst, afterSecond] = applies.map(apply => apply.reply.current);
  const configuredTier = active.selection.next_service_tier;
  assert.equal(afterFirst.model.reasoning_effort, effort.label);
  assert.equal(afterFirst.service_tier, configuredTier, 'First apply changed more than Reasoning');
  const tier = afterSecond.service_tier;
  assert.notEqual(tier, configuredTier);
  assert.equal(afterSecond.model.reasoning_effort, effort.label, 'Second apply lost the first request');
  assert.deepEqual(applies.map(apply => apply.reply.results.map(step => [step.setting, step.outcome])),
    [[['model', 'success']], [['service_tier', 'success']]]);
  let next;
  await waitFor(s => {
    next = s.observation;
    return next.selection.next_reasoning_effort === effort.label && next.selection.next_service_tier === tier;
  }, 'Runner did not publish both next-execution values');
  assert.deepEqual(frozen(next), frozenBefore, 'Frozen execution settings changed');
  assert.ok(next.execution.owned_execution_alive, 'TaskRun released before next-execution evidence');
  await hub.wait(async () => (await markers('reasoning')).text.includes(effort.label), 'Hub did not present next Reasoning');
  const nextPresentation = { reasoning: await markers('reasoning'), fast: await markers('fast') };

  const chooseOtherTarget = async () => {
    await openMenu('location');
    let choice;
    await hub.wait(async () => !!(choice = await browser.execute(() => [...document.querySelectorAll('.quick-popover .quick-option')]
      .map((node, index) => ({ index, label: node.querySelector('.quick-option-label')?.textContent,
        usable: node.getAttribute('aria-disabled') === 'false' && node.getAttribute('aria-current') !== 'true'
          && !node.hasAttribute('aria-label') }))
      .find(option => option.usable && option.label !== 'Direct / Pure Direct Root'))), 'No alternative Target');
    await hub.clickQuickOption(choice.index);
    return choice.label;
  };
  const targetStep = step => step.setting === 'target';
  assert.ok(next.execution.workflow_kind === 'task' && next.target.owner === 'Project');
  const declineStart = await lastId();
  const declinedLabel = await chooseOtherTarget();
  const targetDeclined = await reservationReceipt(browser, hub, connection, targetStep,
    { after: declineStart, answer: 'no' });
  assert.equal(targetDeclined.operation, 'session_config.confirm_reservation');
  assert.equal(targetDeclined.code, 'CONFIG_CONFIRMATION_DECLINED', JSON.stringify(targetDeclined));
  const declined = (await observe()).observation;
  assert.deepEqual(declined.target, next.target);
  assert.deepEqual(declined.selection, next.selection);
  assert.deepEqual(declined.session_config.pending_settings, next.session_config.pending_settings);
  assert.equal((await markers('location')).reserved, false);

  const targetStart = await lastId();
  const targetLabel = await chooseOtherTarget();
  assert.equal(targetLabel, declinedLabel);
  const carryOverWarning = 'Any conversation retained from this TaskRun will carry over to the selected Target.';
  await hub.wait(async () => (await hub.dom.state('.quick-interaction [data-role="warning"]'))?.text.includes(carryOverWarning),
    'Runner did not present consent for a continuation this TaskRun can create');
  const targetReservation = await reservationReceipt(browser, hub, connection, targetStep, { after: targetStart });
  assert.equal(targetReservation.confirmed, true, 'Target reservation did not use Runner consent');
  async function updateMode(label, outcome) {
    const after = await lastId();
    await openMenu('mode');
    await hub.chooseQuickLabel(label);
    let receipt;
    await waitFor(snapshot => (receipt = snapshot.features.results.find(result => result.id > after
      && result.operation === 'session_config.apply' && result.state === 'accepted'
      && result.reply?.results?.some(step => step.setting === 'run_mode' && step.reservation_outcome === outcome))),
    'No Run Mode reservation receipt for ' + outcome);
    return receiptSummary(receipt);
  }
  const modeUpdates = [
    await updateMode('Issue Run', 'registered'),
    await updateMode('Subagent Run', 'replaced'),
    await updateMode('Cancel reservation', 'cancelled'),
  ];
  const modeStart = await lastId();
  await openMenu('mode');
  await hub.chooseQuickLabel('Issue Run');
  const modeReservation = await reservationReceipt(browser, hub, connection, 'issue-run', { after: modeStart });
  let pending;
  await waitFor(s => {
    pending = s.observation;
    const reserved = pending.session_config?.pending_settings ?? {};
    return reserved.run_mode === 'issue-run' && !!reserved.target;
  }, 'Registered reservations were not pending');
  assert.equal(pending.run_mode, 'task-run');
  assert.deepEqual(pending.target, active.target, 'Reservation changed the frozen Target');
  assert.deepEqual(frozen(pending), frozenBefore, 'Reservation changed frozen execution settings');
  assert.ok(pending.execution.owned_execution_alive, 'Reservations were not registered during active work');
  await hub.wait(async () => (await markers('mode')).reserved && (await markers('location')).reserved,
    'Hub did not present the pending reservation markers');
  const pendingPresentation = { mode: await markers('mode'), location: await markers('location') };

  const actions = {};
  await waitFor(s => {
    for (const [name, reservation] of [['target', targetReservation], ['mode', modeReservation]])
      actions[name] = s.observation?.session_config?.post_run_actions?.find(row =>
        row.run_id === reservation.run && row.action_id === reservation.action);
    return Object.values(actions).every(action => action?.settlement);
  }, 'No authoritative settlement for the registered reservations', subagentCompletionMs);
  for (const action of Object.values(actions)) assert.equal(action.run_phase, 'released');
  assert.equal(actions.mode.settlement.outcome, 'completed', JSON.stringify(actions.mode));
  assert.equal(actions.target.settlement.outcome, 'completed', JSON.stringify(actions.target));
  let settled;
  await waitFor(s => executionReleased(s) && (settled = s).observation.run_mode === 'issue-run'
    && s.observation.selection.reasoning_effort === effort.label, 'Settled Runner settings were not committed');
  assert.equal(settled.observation.selection.service_tier, tier);
  assert.equal(actions.target.settings.target, 'workspace');
  assert.equal(settled.observation.target.binding_state, 'bound');
  assert.equal(settled.observation.target.owner, 'Workspace');
  const committedTargetLabel = settled.observation.context_location?.label;
  assert.ok(committedTargetLabel, 'Runner did not publish the committed Target label');
  assert.deepEqual(unrelated(settled.observation), unrelated(before), 'Unrelated Runner settings changed');
  await hub.wait(async () => {
    const mode = await markers('mode'), location = await markers('location');
    return mode.text === 'Issue Run' && location.text === committedTargetLabel && !mode.reserved && !location.reserved
      && (await markers('reasoning')).text === effort.label;
  }, 'Hub did not present the settled settings');
  const settledPresentation = { mode: await markers('mode'), location: await markers('location'),
    reasoning: await markers('reasoning'), fast: await markers('fast') };
  const feedback = await browser.execute(() => [...document.querySelectorAll('.runner-quick-settings .quick-feedback')]
    .map(node => node.textContent));
  assert.deepEqual(feedback, [], 'Settled reservations should leave Quick Settings controls only');
  await hub.wait(() => browser.execute(() => !document.querySelector('.hub-activity').textContent.trim()),
    'Runner Activity did not clear after the reservation settled');
  let saved;
  await hub.wait(async () => {
    saved = await mountedRunner(browser, 'hub-selections', connection.session);
    return saved?.runMode === 'issue-run' && saved.model?.reasoning_effort === effort.label;
  }, 'Tab preference did not record the committed settings');
  assert.equal(saved.model.service_tier, tier);
  assert.equal(saved.model.model, before.selection.model);
  assert.equal(saved.provider ?? before.selection.agent_id, before.selection.agent_id);
  await openQuickMenus(hub);
  const retained = new Set((await observe()).features.results.map(r => r.id));
  for (const id of applies.map(r => r.id).concat(targetReservation.id, modeReservation.id))
    assert.ok(retained.has(id), 'Originating Runner receipt was not retained: ' + id);
  console.log('TaskRun Target reserved and committed:', JSON.stringify({
    targetDeclined, targetReservation, settlement: actions.target.settlement,
    pending: pendingPresentation.location, committed: settledPresentation.location, menusAfterCompletion: 7,
  }));
  return { frozenBefore, activeTarget: active.target, effort: effort.label, tier, second,
    requests: requests.map(receiptSummary), nextPresentation, targetLabel, targetDeclined, carryOverWarning,
    targetReservation, modeReservation,
    pendingPresentation, actions, settled: { runMode: settled.observation.run_mode, target: settled.observation.target,
      selection: settled.observation.selection }, unrelated: unrelated(settled.observation), settledPresentation,
    feedback, savedBefore, saved, modeUpdates, menusAfterCompletion: 7 };
}

// Active Pure Direct work retains a Direct session; reserving another Run Mode releases it, so Runner
// itself asks for consent. Decline, then accept, then observe the settlement after release.
const directRoots = [];

async function directReservationConsent(hub, connection, observe, waitFor, submit) {
  const { browser } = hub;
  const lastId = async () => Math.max(0, ...(await observe()).features.results.map(r => r.id));
  const reserved = async () => browser.execute(s => !!document.querySelector(s + ' .quick-reserved'), quickButton('mode'));
  const chooseIssueRun = async () => {
    if ((await browser.execute(s => document.querySelector(s)?.getAttribute('aria-expanded'), quickButton('mode'))) !== 'true')
      await hub.dom.click(quickButton('mode'));
    await hub.chooseQuickLabel('Issue Run');
  };
  // Pure Direct rejects roots inside a policy tree; the host temp root lives in the Workspace.
  const root = await fs.mkdtemp(path.join(process.env.LOCALAPPDATA, 'Temp', 'hub-direct-consent-'));
  directRoots.push(root);
  await applyFixtureSettings(browser, connection, { run_mode: 'pure-direct-run', root }, 'Pure Direct');
  await waitFor(s => executionReleased(s) && s.observation.run_mode === 'pure-direct-run'
    && s.observation.context_location?.kind === 'direct_root', 'Pure Direct fixture context was not observed');
  await submit('Run the shell command Start-Sleep -Seconds 90 once in the current directory, '
    + 'then reply with the single word DONE. Do not create or modify any file.');
  await awaitActiveReservation(hub, connection, subagentCompletionMs);
  const active = (await observe()).observation;

  const during = await changeReasoning(hub, observe, waitFor);
  const declineStart = await lastId();
  await chooseIssueRun();
  const declined = await reservationReceipt(browser, hub, connection, 'issue-run', { answer: 'no', after: declineStart });
  assert.equal(declined.operation, 'session_config.confirm_reservation', JSON.stringify(declined));
  assert.equal(declined.code, 'CONFIG_CONFIRMATION_DECLINED', JSON.stringify(declined));
  const afterDecline = (await observe()).observation;
  assert.equal(afterDecline.session_config.pending_settings.run_mode, undefined, 'Declined consent left a reservation');
  assert.equal(await reserved(), false);

  const acceptStart = await lastId();
  await chooseIssueRun();
  const accepted = await reservationReceipt(browser, hub, connection, 'issue-run', { after: acceptStart });
  assert.equal(accepted.confirmed, true, 'Run Mode reservation did not use Runner consent');
  let pending;
  await waitFor(s => (pending = s.observation).session_config?.pending_settings?.run_mode === 'issue-run',
    'Confirmed reservation was not pending');
  assert.equal(pending.run_mode, 'pure-direct-run');
  assert.deepEqual(pending.context_location, active.context_location, 'Reservation changed the frozen Direct context');
  assert.ok(pending.execution.owned_execution_alive, 'Consent was not completed during active work');
  await hub.wait(reserved, 'Hub did not present the confirmed reservation marker');

  let action;
  await waitFor(s => {
    action = s.observation?.session_config?.post_run_actions?.find(row =>
      row.run_id === accepted.run && row.action_id === accepted.action);
    return !!action?.settlement;
  }, 'No authoritative settlement for the confirmed reservation', subagentCompletionMs);
  assert.equal(action.run_phase, 'released');
  assert.equal(action.settlement.outcome, 'completed', JSON.stringify(action));
  await waitFor(s => executionReleased(s) && s.observation.run_mode === 'issue-run', 'Confirmed Run Mode was not committed');
  await hub.wait(async () => (await hub.dom.state(quickButton('mode'))).text === 'Issue Run' && !await reserved(),
    'Hub did not present the settled Run Mode');
  let saved;
  await hub.wait(async () => (saved = await mountedRunner(browser, 'hub-selections', connection.session))?.runMode === 'issue-run',
    'Tab preference did not record the confirmed Run Mode');
  await openQuickMenus(hub);
  const after = await changeReasoning(hub, observe, waitFor);
  return { activeContext: active.context_location, during, after, declined, accepted, action, savedRunMode: saved.runMode };
}

export function taskInterruptCase(runnerRoot, project, tabMenu = false) {
  const replacement = tabMenu === 'replacement';
  const notification = tabMenu === 'notification';
  const settingsReservation = tabMenu === 'settings-reservation';
  const fixture = notification || settingsReservation ? workloadFixture(runnerRoot) : undefined;
  let fixtureStarted = false;
  return defineNativeCase({
    id: settingsReservation ? 'task-settings-reservation' : notification ? 'task-interruption-toast'
      : replacement ? 'task-restart-recent-export' : tabMenu ? 'task-tab-interrupt-resume' : 'task-interrupt-resume',
    presentation: 'background',
    configuredRunnerProfile: notification || settingsReservation,
    async ready(browser) {
      if (!project && !fixture) throw new BlockedPrerequisite('Select an exact registered disposable TaskRun target using --task-target.');
      await readyInstalledHub(browser, runnerRoot);
      if (fixture && (await fixture('check-settlement-notifications')).configured) {
        throw new BlockedPrerequisite('User pause skips Telegram, but alternate suspension or settlement can send '
          + 'through the installed Runner. This probe needs those effects isolated before it submits TaskRun work.');
      }
      if (fixture && !project) {
        fixtureStarted = true;
        project = (await fixture('notification-project')).project;
      }
    },
    async afterOwnedExit() {
      // Only roots this module created by mkdtemp are removed, after the owned Runner exited.
      for (const root of directRoots.splice(0)) await fs.rm(root, { recursive: true, force: true });
      if (fixtureStarted) return fixture('cleanup-actions');
    },
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const toast = notification ? await prepareRunnerToast(browser, hub, 'background', true) : undefined;
        const tabName = toast ? await browser.execute(() => document.querySelector('.runner-row.active .runner-name')?.textContent) : undefined;
        const evidence = {};
        const observe = async () => {
          const snapshot = await observeSession(browser, connection.session);
          if (snapshot.state === 'disconnected') {
            throw new UnverifiedObservation('Original Runner disconnected: ' + snapshot.detail);
          }
          assert.equal(snapshot.features.generation, connection.generation);
          return snapshot;
        };
        const waitFor = (check, message, timeout) => hub.wait(async () => check(await observe()), message, timeout);
        const submit = async text => {
          await hub.draft('runner', text);
          await hub.submit('runner');
        };
        const record = async (stage, activity, predicate) => {
          await waitFor(async snapshot => {
            if (snapshot.state !== 'ready' || !snapshot.observationCurrent
              || !snapshot.coverage.includes('runner.observation.changed') || !await predicate(snapshot)) return false;
            const { selection, session_config: config, context_location: location, target } = snapshot.observation;
            const account = config?.current_account?.profile_name ?? selection.account;
            const targetLabel = (location?.kind === 'target' ? location.label : target.project || target.owner) || '—';
            const ui = await browser.execute(account => {
              const row = document.querySelector('.runner-row.active');
              const values = [...document.querySelectorAll('.quick-grid > button')].map(node => node.textContent.trim());
              return { tab: row?.dataset.runnerId, activity: row?.querySelector('.status-dot')?.classList[1],
                hasAccount: !!account && values[1] === account, model: values[2], effort: values[3], target: values[6] };
            }, account);
            const identity = await mountedRunner(browser, 'identity');
            assert.deepEqual(identity, { tab: connection.tab, session: connection.session });
            if (ui.tab !== connection.tab || ui.activity !== activity || snapshot.activity !== activity
              || !ui.hasAccount || ui.model !== (selection.next_model ?? selection.model)
              || ui.effort !== (selection.next_reasoning_effort ?? selection.reasoning_effort)
              || ui.target !== targetLabel) return false;
            evidence[stage] = { activity, hasAccount: ui.hasAccount, model: ui.model,
              effort: ui.effort, target: ui.target, observationSerial: snapshot.observationSerial };
            console.log('TaskRun control observation:', JSON.stringify({ stage, ...evidence[stage] }));
            return true;
          }, 'Missing authoritative observation or mounted values at ' + stage, subagentCompletionMs);
        };

        await bindFixture(browser, connection, project);
        await record('ready', 'idle', s => s.observation.run_mode === 'task-run' && s.observation.target.owner === 'Project'
          && s.observation.target.project === project && s.observation.target.binding_state === 'bound');

        if (settingsReservation) {
          if (!connection.snapshot.features.sessionConfig?.independent_quick_settings)
            throw new BlockedPrerequisite('Runner lacks independent Quick Settings capability');
          const beforeFirst = await changeReasoning(hub, observe, waitFor);
          const before = (await observe()).observation;
          const savedBefore = await mountedRunner(browser, 'hub-selections', connection.session);
          await submit('Target\nOwner: Project\nProject: ' + project + '\n\nGoal\nTaskRun settings reservation acceptance. ' + reportOnly
            + ' After writing Task Info and Work Plan, use Start-Sleep -Seconds 120 as validation, then complete the report.');
          const taskRun = await activeQuickSettings(hub, connection, observe, waitFor, before, savedBefore);
          const afterFirst = await changeReasoning(hub, observe, waitFor);
          const consent = await directReservationConsent(hub, connection, observe, waitFor, submit);
          return { ...evidence, ...taskRun, beforeFirst, afterFirst, consent };
        }

        await submit('TaskRun interruption acceptance. ' + reportOnly
          + ' After authoring Task Info and Work Plan, use a harmless PowerShell Start-Sleep -Seconds 100 as validation. '
          + 'The tester will interrupt this Turn. When the Runner resumes it, use Start-Sleep -Seconds 75 once '
          + 'before filling the remaining report fields and completing the Turn.');
        await record('active', 'running', async s => {
          const work = (await mountedRunner(browser, 'state'))?.work;
          if (work?.terminal) throw new Error('Initial TaskRun settled before interruption: ' + (work.code || work.outcome));
          return work?.state === 'active' && s.observation.execution.workflow_kind === 'task'
            && s.observation.execution.owned_execution_alive;
        });
        const first = workSubmissions(await observe()).at(-1);
        assert.ok(first?.id > 0, 'Original work request must be observable');

        const interrupt = await interruptTask(hub, observe);
        await record('suspended', 'suspended', s => s.observation.execution.lifecycle_state === 'TASK_SUSPENDED');
        console.log('TaskRun request IDs:', JSON.stringify({ work: first.id, interrupt: interrupt.id }));
        if (toast) {
          const firstCard = await verifyRunnerToast(browser, toast, { tabName, heading: 'Work Interrupted' });
          const resumed = await interruptResumedTask(hub, connection, observe, waitFor,
            () => verifyRunnerToast(browser, toast, { tabName, heading: 'Work Interrupted' }));
          const secondCard = await verifyRunnerToast(browser, toast, { tabName, heading: 'Work Interrupted', count: 2 });
          return { ...resumed, firstCard, secondCard };
        }
        if (replacement) return await restartSuspendedForExport(browser, hub, connection, project, runnerRoot);
        if (tabMenu) return await interruptResumedTask(hub, connection, observe, waitFor);
        const suspensionStart = performance.now();
        await waitFor(s => {
          assert.equal(s.observation?.execution.lifecycle_state, 'TASK_SUSPENDED');
          return performance.now() - suspensionStart >= pastCompletionDeadlineMs;
        }, 'Original Runner did not remain suspended beyond the old deadline', startupMs + pastCompletionDeadlineMs);
        await record('heldSuspended', 'suspended', s => s.observation.execution.lifecycle_state === 'TASK_SUSPENDED');

        await submit('/resume');
        let resume;
        await waitFor(s => {
          resume = s.results.find(result => result.command === '/resume');
          return !!resume && resume.id > interrupt.id;
        }, 'No correlated Resume request');
        await waitFor(s => {
          resume = s.results.find(result => result.id === resume.id);
          if (resume?.state === 'rejected' || resume?.state === 'failure') throw new Error('Resume failed: ' + resume.code);
          return resume?.state === 'outcome-unknown' && resume.code === 'CONTROL_COMPLETION_TIMEOUT'
            || resume?.state === 'accepted' && resume.phase === 'completed';
        }, 'No scoped timeout or final Resume receipt', subagentCompletionMs);
        assert.equal(resume.code, 'CONTROL_COMPLETION_TIMEOUT', 'Resume must exercise the pre-fix deadline');
        console.log('Scoped Resume timeout:', JSON.stringify({ requestId: resume.id, code: resume.code }));
        await record('resumingPastDeadline', 'running', s => s.results.some(result =>
          result.id === resume.id && result.code === 'CONTROL_COMPLETION_TIMEOUT'));
        await record('completed', 'idle', s => executionReleased(s)
          && s.results.some(result => result.id === resume.id && result.state === 'accepted' && result.phase === 'completed'));
        await waitFor(async () => {
          const mounted = await mountedRunner(browser, 'state');
          return mounted?.work?.submission_request_id === first.id && mounted.work.terminal
            && mounted.work.outcome === 'succeeded';
        }, 'Original TaskRun did not report success', subagentCompletionMs);

        await submit('Target\nOwner: Project\nProject: ' + project + '\n\nGoal\nSame-tab follow-up acceptance. ' + reportOnly);
        let followUp;
        await waitFor(s => {
          followUp = workSubmissions(s).find(result => result.id > resume.id);
          return !!followUp;
        }, 'Subsequent instruction was not submitted');
        await waitFor(async () => {
          const mounted = await mountedRunner(browser, 'state');
          return mounted?.work?.submission_request_id === followUp.id && mounted.work.terminal
            && mounted.work.outcome === 'succeeded';
        }, 'Subsequent TaskRun did not report success', subagentCompletionMs);
        await record('followUpCompleted', 'idle', executionReleased);
        return { ...evidence, generation: connection.generation, tab: connection.tab,
          session: connection.session, requests: { first: first.id, interrupt: interrupt.id, resume: resume.id, followUp: followUp.id } };
      } finally {
        await stopWatching(browser);
      }
    },
  });
}
