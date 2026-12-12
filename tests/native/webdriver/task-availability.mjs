import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { awaitActiveReservation, openQuickMenus } from './semantic-work.mjs';

async function settings(hub, connection) {
  await awaitActiveReservation(hub, connection);
  await openQuickMenus(hub);
  const snapshot = () => hub.observations.snapshot(connection);
  const receipts = [];
  for (const [label, outcome] of [['Issue Run', 'registered'], ['Subagent Run', 'replaced'],
    ['Cancel reservation', 'cancelled'], ['Issue Run', 'registered']]) {
    const after = Math.max(0, ...(await snapshot()).features.results.map(r => r.id));
    await hub.dom.click('.quick-grid button[name="mode"]');
    await hub.chooseQuickLabel(label);
    let step;
    await hub.wait(async () => {
      const result = (await snapshot()).features.results.findLast(r =>
        r.id > after && r.operation === 'session_config.apply' && r.state === 'accepted');
      step = result?.reply?.results?.find(s => s.setting === 'run_mode' && s.reservation_outcome === outcome);
      return !!step;
    }, 'No Run Mode receipt for ' + outcome);
    const { observation } = await snapshot();
    assert.equal(observation.run_mode, 'task-run');
    assert.ok(observation.execution.owned_execution_alive);
    receipts.push(step);
  }
  return receipts;
}

export function taskAvailability(source) {
  let installation, producer;
  return defineNativeCase({
    id: 'task-availability', presentation: 'background',
    async ready(browser, { profile }) {
      installation = path.join(profile, 'task');
      producer = await stageProducer(source, installation, true, './task-recovery-bootstrap.py');
      await fs.writeFile(path.join(installation, 'signals/availability'), '', { flag: 'wx' });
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
        const receipts = await settings(hub, original);
        const reserved = receipts.at(-1);
        await browser.execute(reserved => {
          const watch = window.__wg3Observation;
          const session = watch.workSession;
          const { control } = session;
          watch.release = [];
          void control.when(() => {
            const ob = control.snapshot.observation;
            const settled = ob?.session_config?.post_run_actions?.find(row =>
              row.run_id === reserved.run_id && row.action_id === reserved.action_id && row.settlement);
            if (settled) watch.settled = { action: settled, mode: ob.run_mode };
            const sample = JSON.stringify([session.actions.restart, session.actions.reservedRestart, control.work.restartEvidence,
              ob?.execution.lifecycle_state, ob?.execution.owned_execution_alive, ob?.execution.workflow_kind,
              ob?.execution.work_blocker, ob?.attention.awaiting_user_command_reason, control.pending,
              control.config.reservationPending, control.config.busy, control.work.busy, control.recovery.busy,
              ob?.commands.filter(c => ['/target', '/files'].includes(c.text)).map(c => c.enabled)]);
            if (sample !== watch.release.at(-1)) watch.release.push(sample);
          });
        }, reserved);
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
        const settled = await browser.execute(() => window.__wg3Observation.settled);
        assert.equal(settled?.mode, 'issue-run');
        action = settled.action;
        assert.equal(action.settlement.outcome, 'completed');
        assert.equal(action.run_phase, 'released');
        assert.equal(await hub.observations.exited(original.session), true);
        assert.equal(replacement.identity.tab, tab);
        assert.equal((await hub.dom.state('textarea[data-instruction]')).value, draft);
        return { producer, tab, rejected, fast, active: active.work, receipts, action, completion,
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
