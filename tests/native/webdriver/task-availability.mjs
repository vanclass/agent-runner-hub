import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { interaction, readConfigRequest, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { awaitActiveReservation, openQuickMenus } from './semantic-work.mjs';

async function targetChanges(hub, snapshot) {
  const changes = [];
  const trigger = '.quick-grid button[name="location"]';
  for (const [target, outcome] of [['project:alpha', 'registered'], ['project:beta', 'replaced'],
    ['workspace', 'cancelled'], ['project:alpha', 'registered']]) {
    await hub.dom.click(trigger);
    const option = '.quick-popover .quick-option[value="' + target + '"]';
    assert.ok(await hub.dom.state(option), target);
    assert.ok(!await hub.dom.state('.quick-popover form, .quick-popover [value="direct-root"]'));
    if (outcome === 'cancelled') {
      assert.equal(await hub.browser.execute(s => document.querySelector(s).getAttribute('aria-current'), option), 'true');
      assert.equal((await hub.dom.state('.quick-popover button[value="project:beta"] > .quick-reserved')).text, 'Reserved');
    }
    const after = Math.max(0, ...(await snapshot()).features.results.map(r => r.id));
    await hub.dom.click(option);
    let result;
    await hub.wait(async () => {
      const current = await snapshot();
      result = current.features.results.findLast(r => r.id > after && r.feature === 'session_config');
      if (result?.operation === 'session_config.confirm_reservation' || result?.state === 'rejected')
        throw new Error('Unexpected Target response ' + JSON.stringify(result));
      return result?.operation === 'session_config.apply' && result.phase === 'completed';
    }, 'No Target Apply for ' + target);
    const plan = await hub.browser.execute(() => window.__wg3Observation.workSession.control.config.latestApplication.plan);
    assert.deepEqual(plan.desired, { target });
    assert.equal(plan.plan_status, 'ready');
    assert.equal(result.reply.apply_status, 'applied');
    assert.equal(result.reply.current.target, 'workspace');
    const [step] = result.reply.results;
    assert.equal(step.setting, 'target');
    assert.equal(step.reservation_outcome, outcome);
    const pending = outcome === 'cancelled' ? undefined : target;
    await hub.wait(async () => {
      const { observation } = await snapshot();
      return observation.session_config.pending_settings.target === pending
        && observation.target.owner === 'Workspace' && observation.execution.owned_execution_alive
        && !!await hub.dom.state(trigger + ' .quick-reserved') === !!pending;
    }, 'Target projection did not follow ' + outcome);
    assert.ok(!await hub.dom.state('.quick-interaction, .quick-feedback'));
    changes.push({ id: result.id, desired: plan.desired, step });
  }
  return changes;
}

async function settings(hub, connection) {
  await awaitActiveReservation(hub, connection);
  await openQuickMenus(hub);
  const snapshot = () => hub.observations.snapshot(connection);
  const reasoning = '.quick-grid button[name="reasoning"]';
  assert.equal((await snapshot()).observation.selection.reasoning_effort, 'high');
  await hub.dom.click(reasoning);
  await hub.chooseQuickLabel('xhigh');
  await hub.wait(async () => (await hub.dom.state(reasoning)).text === 'xhigh', 'Missing applied effort');
  const { selection, execution } = (await snapshot()).observation;
  assert.equal(selection.reasoning_effort, 'high');
  assert.equal(selection.next_reasoning_effort, 'xhigh');
  assert.ok(execution.owned_execution_alive);
  const targets = await targetChanges(hub, snapshot);
  const invalid = 'hub-missing-direct-root';
  // Task Run has no Root editor. Exercise Runner's validation separately without Apply.
  const { result: rootPlan } = await readConfigRequest(hub.browser, connection, {
    operation: 'session_config.plan', api_version: 1, desired: { root: invalid },
  });
  assert.equal(rootPlan.state, 'rejected');
  assert.deepEqual(rootPlan.reply.desired, { root: invalid });
  assert.deepEqual(rootPlan.reply.errors, ['DIRECT_WORKING_PATH_INVALID']);
  assert.equal((await snapshot()).observation.session_config.pending_settings.target, 'project:alpha');
  const receipts = [];
  for (const [label, outcome] of [['Issue Run', 'registered'], ['Subagent Run', 'replaced'],
    ['Task Run', 'cancelled'], ['Issue Run', 'registered']]) {
    const after = Math.max(0, ...(await snapshot()).features.results.map(r => r.id));
    const trigger = '.quick-grid button[name="mode"]';
    await hub.dom.click(trigger);
    const mode = await hub.chooseRunModeReservation(label);
    const pending = outcome === 'cancelled' ? undefined : mode;
    let step;
    await hub.wait(async () => {
      const { features, observation } = await snapshot();
      const result = features.results.findLast(r =>
        r.id > after && r.operation === 'session_config.apply' && r.state === 'accepted');
      step = result?.reply?.results?.find(s => s.setting === 'run_mode' && s.reservation_outcome === outcome);
      if (!step) return false;
      assert.equal(result.phase, 'completed');
      assert.equal(result.reply.apply_status, 'applied');
      assert.equal(result.reply.current.run_mode, 'task-run');
      return observation.session_config.pending_settings.run_mode === pending
        && !!await hub.dom.state(trigger + ' .quick-reserved') === !!pending;
    }, 'Missing Run Mode receipt or projection for ' + outcome);
    const { observation } = await snapshot();
    assert.equal(observation.run_mode, 'task-run');
    assert.ok(observation.execution.owned_execution_alive);
    receipts.push(step);
  }
  return { receipts, targets, selection, rootPlan: rootPlan.reply.errors };
}

async function cancelConsent(hub, connection, account = false) {
  const prior = new Set((await hub.observations.snapshot(connection)).features.results.map(r => r.id));
  const trigger = account ? '.quick-grid button[name="account"]' : '.quick-grid button[name="location"]';
  await hub.dom.click(trigger);
  await hub.chooseQuickLabel(account ? 'next' : 'Clear Direct Root');
  await hub.wait(async () => (await hub.observations.snapshot(connection)).features.results.some(r =>
    !prior.has(r.id) && r.operation === 'session_config.confirm_reservation' && r.state === 'pending-interaction'), 'Consent unavailable');
  assert.equal(await hub.dom.state('.quick-interaction, .quick-feedback'), null);
  let activity;
  await hub.wait(async () => {
    const current = await mountedRunner(hub.browser, 'state');
    activity = { marker: current.sidebar, generation: current.generation, serial: current.serial,
      native: (await hub.observations.snapshot(connection)).activity };
    return activity.marker === 'attention' && activity.native === 'attention';
  }, 'Missing attention while awaiting confirmation');
  const { interaction: view } = await interaction(hub, connection, { operation: 'interaction.observe' });
  assert.equal(view.state, 'active');
  assert.ok(view.actions.includes('cancel'));
  if (account) {
    const snapshot = await hub.observations.snapshot(connection);
    // Starting confirmation retires the native plan. Only effect receipts persist.
    const requests = snapshot.features.results.filter(r => !prior.has(r.id)
      && ['session_config.apply', 'session_config.confirm_reservation'].includes(r.operation));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].operation, 'session_config.confirm_reservation');
    const plan = await hub.browser.execute(() => window.__wg3Observation.workSession.control.config.plan);
    assert.deepEqual(plan.desired, { account: { agent_id: 'codex', profile_name: 'next' } });
    assert.equal(plan.plan_status, 'confirmation_required');
    assert.equal(plan.continuation.operation, requests[0].operation);
    assert.match(JSON.stringify(view), /next/);
    assert.ok(!snapshot.results.some(r => r.command === '/queue'));
    assert.equal((await hub.dom.state('.runner-composer textarea[data-instruction]')).disabled, false);
  }
  await interaction(hub, connection, { operation: 'interaction.respond', interaction_id: view.interaction_id, action: 'cancel' });
  let receipt;
  await hub.wait(async () => {
    receipt = (await hub.observations.snapshot(connection)).features.results.findLast(r =>
      !prior.has(r.id) && r.operation === 'session_config.confirm_reservation');
    return receipt?.phase === 'completed';
  }, 'No confirmation cancellation receipt');
  assert.equal(receipt.reply.code, 'CONFIG_CANCELLED');
  assert.equal(receipt.reply.apply_status, 'cancelled');
  assert.ok(!await hub.dom.state(trigger + ' .quick-reserved'));
  assert.equal((await hub.observations.snapshot(connection)).observation.target.owner, 'Workspace');
  return { id: receipt.id, cancelled: receipt.reply.code, activity };
}

export function taskAvailability(source, consent = false, restartOnly = false) {
  let installation, producer;
  return defineNativeCase({
    id: restartOnly ? 'task-scheduled-restart' : consent ? 'settings-consent' : 'task-availability', presentation: 'background',
    async ready(browser, { profile }) {
      installation = path.join(profile, 'task');
      producer = await stageProducer(source, installation, true, './task-recovery-bootstrap.py');
      await fs.writeFile(path.join(installation, 'signals/availability'), '', { flag: 'wx' });
      if (!consent && !restartOnly) await fs.writeFile(path.join(installation, 'signals/design-advisor'), '', { flag: 'wx' });
      if (consent) await fs.writeFile(path.join(installation, 'signals/consent'), '', { flag: 'wx' });
      await readyInstalledHub(browser, installation);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      const state = () => mountedRunner(browser, 'state');
      const submit = async text => {
        await hub.draft('runner', text);
        await hub.submit('runner');
      };
      try {
        const tab = await hub.tabs.add('runner');
        const original = await visibleConnection(browser, installation);
        if (consent) {
          assert.equal(await mountedRunner(browser, 'retain-work-session',
            { tab, session: original.session, generation: original.generation }), true);
          const account = await cancelConsent(hub, original, true);
          const result = await cancelConsent(hub, original);
          const log = path.join(installation, 'signals', original.snapshot.runnerSessionId + '.jsonl');
          const events = (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
          assert.ok(events.some(event => event.activity === 'attention'));
          return { producer, account, ...result, events };
        }
        assert.equal(original.snapshot.observation.run_mode, 'task-run');
        await submit('Target\n- Owner: Project\n- Project: missing-project\n\nGoal\n- Reject mismatched Target.');
        let rejected;
        await hub.wait(async () => {
          rejected = (await state())?.work;
          return rejected?.terminal;
        }, 'Missing failed initiation');
        assert.equal(rejected.code, 'TARGET_BINDING_MISMATCH');
        assert.equal(rejected.started_event_id, 0);
        await hub.tabs.openMenu(tab);
        assert.ok(await hub.dom.state('.hub-context-menu [data-context-item="ready"]'), 'Immediate restart unavailable');
        await hub.dom.key('.hub-context-menu', 'Escape');
        // This scripted peer has no authenticated Fast profile. Restore Default before execution.
        const fast = [];
        for (const enabled of [true, false]) {
          await hub.edit('fast', enabled);
          const tier = enabled ? 'fast' : 'default';
          await hub.wait(async () => (await state()).observation.selection.service_tier === tier,
            'Fast change unavailable');
          fast.push(tier);
        }
        await submit('Target\n- Owner: Workspace\n- Project: agent-workspace\n\nGoal\n- Exercise the controlled Task.');
        let active;
        await hub.wait(async () => {
          active = await state();
          if (active?.work?.terminal && active.work.event_id > rejected.event_id)
            throw new Error('Task settled before capture ' + JSON.stringify(active.work));
          return active?.work?.state === 'active' && active.observation.execution.owned_execution_alive;
        }, 'Missing active Task', subagentCompletionMs);
        const work = { tab, session: original.session, generation: original.generation,
          requestId: active.work.submission_request_id };
        assert.equal(await mountedRunner(browser, 'retain-work-session', work), true);
        const changes = restartOnly ? undefined : await settings(hub, original);
        if (changes) {
          const { receipts, targets } = changes;
          const reserved = receipts.at(-1);
          await browser.execute((reserved, target) => {
            const watch = window.__wg3Observation;
            const session = watch.workSession;
            const { control } = session;
            watch.release = [];
            void control.when(() => {
              const ob = control.snapshot.observation;
              const settled = ob?.session_config?.post_run_actions?.find(row =>
                row.run_id === reserved.run_id && row.action_id === reserved.action_id && row.settlement);
              if (settled) watch.settled = { action: settled, mode: ob.run_mode };
              const changed = ob?.session_config?.post_run_actions?.find(row =>
                row.run_id === target.run_id && row.action_id === target.action_id && row.settlement);
              if (changed) watch.target = { action: changed, committed: ob.target };
              const sample = JSON.stringify([session.actions.restart, session.actions.reservedRestart, control.work.restartEvidence,
                ob?.execution.lifecycle_state, ob?.execution.owned_execution_alive, ob?.execution.workflow_kind,
                ob?.execution.work_blocker, ob?.attention.awaiting_user_command_reason, control.pending,
                control.config.reservationPending, control.config.busy, control.work.busy, control.recovery.busy,
                ob?.commands.filter(c => ['/target', '/files'].includes(c.text)).map(c => c.enabled)]);
              if (sample !== watch.release.at(-1)) watch.release.push(sample);
            });
          }, reserved, targets.at(-1).step);
        }
        const draft = 'Unsent Task draft';
        await hub.draft('runner', draft);
        await hub.tabs.restartAll();
        assert.ok((await hub.tabs.inspectRestartProgress())?.members.includes('pending'));
        assert.equal(await hub.observations.exited(original.session), false);
        let action, completion, replacement;
        await hub.wait(async () => {
          completion = await mountedRunner(browser, 'retained-work', work);
          replacement = await state();
          const status = await hub.tabs.restartStatus();
          if (status.failures.length) throw new Error(status.failures.join(' '));
          return completion?.terminal && replacement?.identity.session !== original.session
            && replacement?.fresh && !status.presented;
        }, 'Task did not settle and restart', subagentCompletionMs);
        assert.equal(completion.outcome, 'succeeded');
        assert.equal(await hub.observations.exited(original.session), true);
        assert.equal(replacement.identity.tab, tab);
        assert.equal((await hub.dom.state('textarea[data-instruction]')).value, draft);
        if (!changes) return { producer, tab, rejected, active: active.work, completion, draftPreserved: true,
          original: original.session, replacement: replacement.identity.session };
        const { receipts, targets, selection, rootPlan } = changes;
        const settled = await browser.execute(() => window.__wg3Observation.settled);
        assert.equal(settled?.mode, 'issue-run');
        const target = await browser.execute(() => window.__wg3Observation.target);
        assert.equal(target?.action.settlement.outcome, 'completed', JSON.stringify(target));
        assert.equal(target.committed.project, 'alpha');
        action = settled.action;
        assert.equal(action.settlement.outcome, 'completed');
        assert.equal(action.run_phase, 'released');
        return { producer, tab, rejected, fast, active: active.work, receipts, action, completion, targets, target, selection, rootPlan,
          restartAfterFailure: 'ready', draftPreserved: true, retired: true, appliedMode: settled.mode,
          original: original.session, replacement: replacement.identity.session };
      } catch (error) {
        const detail = await fs.readFile(path.join(installation, 'signals/error'), 'utf8').catch(() => '');
        const current = await state().catch(() => null);
        const release = await browser.execute(() => window.__wg3Observation?.release);
        throw new Error([error.message, detail, release?.slice(-12).join(' '), JSON.stringify({ work: current?.work, execution: current?.observation?.execution,
          selection: current?.observation?.selection, settings: current?.observation?.session_config?.setting_application,
          status: current?.process, activity: current?.activity })].join(' '));
      } finally {
        await stopWatching(browser);
      }
    },
  });
}
