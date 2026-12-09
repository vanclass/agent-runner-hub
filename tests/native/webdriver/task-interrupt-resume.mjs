import assert from 'node:assert/strict';
import { BlockedPrerequisite, defineNativeCase, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { planRequest, readConfigRequest, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased, observeSession, workSubmissions } from './runner-observations.mjs';
import { prepareRunnerToast, verifyRunnerToast } from './desktop-work-toasts.mjs';
import { workloadFixture } from './workload-management.mjs';
import { reserveDuringWork } from './semantic-work.mjs';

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
  const desired = { run_mode: 'task-run', target: 'project:' + project };
  const { result } = await planRequest(browser, connection, desired);
  const plan = result.reply;
  if (result.state !== 'accepted' || plan?.plan_status !== 'ready' || plan.required_confirmations?.length) {
    throw new BlockedPrerequisite('Disposable TaskRun fixture could not be bound: '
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
    async afterOwnedExit() { if (fixtureStarted) return fixture('cleanup-actions'); },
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
          await submit('TaskRun settings reservation acceptance. ' + reportOnly
            + ' After writing Task Info and Work Plan, use Start-Sleep -Seconds 25 as validation, then complete the report.');
          const reservation = await reserveDuringWork(hub, connection, 'issue-run', 'Issue Run');
          let action;
          await waitFor(s => {
            action = s.observation?.session_config?.post_run_actions?.find(row =>
              row.run_id === reservation.run && row.action_id === reservation.action);
            return !!action?.settlement;
          }, 'No authoritative settlement for the registered Run Mode reservation', subagentCompletionMs);
          assert.equal(action.run_phase, 'released');
          assert.equal(action.settlement.outcome, 'completed', action.settlement.evidence);
          assert.equal((await observe()).observation.run_mode, 'issue-run');
          assert.equal((await hub.dom.state('.quick-grid button[name="mode"]')).text, 'Issue Run');
          return { ...evidence, reservation, action };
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
