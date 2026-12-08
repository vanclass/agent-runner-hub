import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { BlockedPrerequisite, UnverifiedObservation, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { sameInstallation } from './config-contract.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { directPreference } from './provider-switch.mjs';
import { inspection, ownedConnection, planRequest, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased, workObservations, workSubmissions } from './runner-observations.mjs';

const directModes = ['pure-direct-run', 'direct-run'];
const instruction = 'Reply HUB_SINGLE_ENTRY_ACCEPTANCE. Do not use tools or change files or settings.';
const identity = ({ session, generation }) => ({ session, generation });
const prepared = record => record.operation === 'spare-prepared';
const promoted = record => record.operation === 'spare-promoted';

async function standby(hub, runnerRoot, excluded, after = 0) {
  let id, sequence;
  await hub.wait(async () => {
    const ids = await hub.browser.execute(() => Object.keys(window.__wg3Observation.snapshots));
    const hidden = ids.filter(id => !excluded.includes(id));
    sequence = (await hub.logs.history()).records.find(record => prepared(record) && record.sequence > after)?.sequence;
    if (hidden.length !== 1 || !sequence) return false;
    [id] = hidden;
    return true;
  }, 'Exactly one ready standby was not observed');
  const connection = await ownedConnection(hub.browser, runnerRoot, id);
  assert.ok(executionReleased(connection.snapshot));
  return { ...connection, sequence };
}

// Sample the real dispatcher immediately before it can submit work. Forward the call unchanged.
async function watchDispatch(browser) {
  await browser.execute(() => {
    const input = document.querySelector('textarea[data-instruction]');
    let fiber = input && input[Object.keys(input).find(key => key.startsWith('__reactFiber$'))];
    for (; fiber && !fiber.memoizedProps?.entry; fiber = fiber.return) {}
    const entry = fiber?.memoizedProps.entry;
    if (!entry) throw new Error('Single Entry submission owner unavailable');
    const dispatch = entry.dispatch;
    window.__entrySettingsTrace = { calls: [], restore: () => { entry.dispatch = dispatch; } };
    entry.dispatch = function (submission, session) {
      const { snapshot, sessionId, observationFresh } = session.control;
      window.__entrySettingsTrace.calls.push({
        text: submission.text, defaults: structuredClone(submission.defaults), tab: session.view.id,
        session: sessionId, generation: snapshot.features?.generation, observationFresh,
        settings: structuredClone(session.control.config.settings),
        apply: snapshot.features?.results.filter(result => result.operation === 'session_config.apply'
          && result.phase === 'completed').map(result => ({
          id: result.id, state: result.state, status: result.reply?.apply_status,
          models: result.reply?.results.map(step => step.committed?.model).filter(Boolean)
        })),
        submissions: snapshot.features?.results.filter(result => result.operation === 'work.submit').map(result => result.id)
      });
      return dispatch.call(this, submission, session);
    };
  });
}

function configChanges(snapshot) {
  return snapshot.features.results.filter(result => ['session_config.apply', 'session_config.select_provider']
    .includes(result.operation)).map(result => result.id);
}

async function verifyUntouched(hub, connection, before) {
  const snapshot = await hub.observations.snapshot(connection);
  assert.deepEqual(configChanges(snapshot), [], 'Unassigned Runner received a configuration mutation');
  assert.deepEqual(workSubmissions(snapshot), [], 'Unassigned Runner received work');
  assert.deepEqual((await inspection(hub.browser, connection)).result.reply.current, before, 'Unassigned settings changed');
  assert.ok(executionReleased(snapshot));
  return identity(connection);
}

export function singleEntrySettingsCase(runnerRoot, allocation) {
  const promotion = allocation === 'promotion';
  return defineNativeCase({
    id: 'single-entry-settings-' + allocation, presentation: 'background', configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      let preference;
      let submissionAttempted = false;
      try {
        const original = await standby(hub, runnerRoot, []);
        const originalMode = original.snapshot.observation.run_mode;
        if (promotion && !directModes.includes(originalMode)) {
          throw new BlockedPrerequisite('Read-only standby work requires a Direct-family startup mode. '
            + 'Authenticated standby mode is ' + originalMode + '; the explicit mode is also the pool eligibility filter.');
        }
        preference = await directPreference(runnerRoot);
        const directory = await stat(preference.root).catch(error => {
          throw new BlockedPrerequisite('Saved Direct Root unavailable (' + error.code + '): ' + preference.root);
        });
        if (!directory.isDirectory()) throw new BlockedPrerequisite('Saved Direct Root is not a directory: ' + preference.root);
        const mode = promotion ? originalMode : directModes.find(candidate => candidate !== originalMode);
        await hub.addRunner();
        const unrelated = await visibleConnection(browser, runnerRoot);
        assert.deepEqual(identity(unrelated), identity(original));
        const unrelatedBefore = (await inspection(browser, unrelated)).result.reply.current;
        const spare = await standby(hub, runnerRoot, [unrelated.session], original.sequence);
        assert.equal(spare.snapshot.observation.run_mode, originalMode);
        const { current, options } = (await inspection(browser, spare)).result.reply;
        const { account, model } = current;
        const reasoning = options.models.find(choice => choice.id === model?.id)?.reasoning_efforts
          .find(effort => effort !== model.reasoning_effort);
        if (!account || !reasoning) throw new BlockedPrerequisite('Startup model must advertise a different reasoning effort');
        const { result } = await planRequest(browser, spare, {
          run_mode: mode, root: preference.root, model: { id: model.id, reasoning_effort: reasoning }
        });
        if (result.state !== 'accepted' || result.reply?.plan_status !== 'ready') {
          throw new BlockedPrerequisite('Read-only work settings cannot be applied without interaction: '
            + JSON.stringify({ code: result.code, status: result.reply?.plan_status, errors: result.reply?.errors }));
        }
        await hub.settings.edit('allocationPolicy', 'always-new');
        await hub.selectSingleEntry();
        await hub.selectEntrySetting('provider', account.agent_id);
        await hub.selectEntrySetting('account', account.profile_name);
        await hub.selectEntrySetting('model', model.id);
        await hub.selectEntrySetting('reasoning', reasoning);
        await hub.selectEntrySetting('mode', mode);
        await hub.edit('directRoot', preference.root);
        await hub.draft('single-entry', instruction);
        await watchDispatch(browser);
        if (!preference.bytes.equals(await readFile(preference.file))) {
          throw new BlockedPrerequisite('The saved Direct Root changed during probe preparation');
        }
        submissionAttempted = true;
        await hub.submit('single-entry');

        const assigned = await visibleConnection(browser, runnerRoot);
        assert.notEqual(assigned.tab, unrelated.tab);
        if (promotion) assert.deepEqual(identity(assigned), identity(spare));
        else assert.ok(![spare.session, unrelated.session].includes(assigned.session));
        const admissionDeadline = performance.now() + startupMs;
        let admitted, completed, release;
        await hub.wait(async () => {
          const snapshot = await hub.observations.snapshot(assigned);
          const submissions = workSubmissions(snapshot);
          assert.ok(submissions.length <= 1, 'Single Entry submitted more than one work request');
          [admitted] = submissions;
          if (!admitted) return performance.now() >= admissionDeadline;
          if (admitted.state === 'rejected') throw new BlockedPrerequisite('Read-only work rejected: ' + admitted.code);
          if (admitted.state === 'outcome-unknown') throw new UnverifiedObservation('Work effect unknown; do not replay');
          completed ??= workObservations(snapshot).find(work => work.submission_request_id === admitted.id && work.terminal);
          if (!completed) {
            const mounted = await mountedRunner(browser, 'state');
            if (mounted?.identity.session === assigned.session
              && mounted.work?.submission_request_id === admitted.id && mounted.work.terminal) completed = mounted.work;
          }
          if (!completed || !executionReleased(snapshot)) return false;
          release = snapshot.observation.execution;
          return true;
        }, 'Original work completion or execution release was unverified; do not replay', subagentCompletionMs);
        if (!admitted) throw new UnverifiedObservation('Work admission was not observed; do not replay');
        assert.equal(admitted.state, 'accepted');
        assert.ok(completed.started_event_id > 0);
        assert.equal(completed.work_id?.kind, 'direct_turn');
        assert.ok(completed.execution_id);
        assert.equal(completed.run_mode, mode);
        assert.equal(completed.outcome, 'succeeded');
        const trace = await browser.execute(() => window.__entrySettingsTrace.calls);
        assert.equal(trace.length, 1);
        const [beforeWork] = trace;
        assert.equal(beforeWork.text, instruction);
        assert.deepEqual(identity(beforeWork), identity(assigned));
        assert.equal(beforeWork.tab, assigned.tab);
        assert.ok(beforeWork.observationFresh);
        assert.deepEqual(beforeWork.submissions, []);
        const captured = { account, model: model.id, reasoning, root: preference.root };
        assert.deepEqual(beforeWork.defaults.execution, captured);
        assert.equal(beforeWork.defaults.provider, account.agent_id);
        assert.equal(beforeWork.defaults.runMode, mode);
        assert.deepEqual(beforeWork.settings.account, account);
        assert.equal(beforeWork.settings.model.id, model.id);
        assert.equal(beforeWork.settings.model.reasoning_effort, reasoning);
        assert.equal(beforeWork.settings.run_mode, mode);
        assert.ok(sameInstallation(beforeWork.settings.root, preference.root));
        const apply = beforeWork.apply.find(result => result.state === 'accepted' && result.status === 'applied'
          && result.models?.some(model => model.reasoning_effort === reasoning));
        assert.ok(apply && apply.id < admitted.id, 'Expected the changed reasoning effort in a completed apply before admission');
        const assignment = (await hub.logs.history()).records.filter(record =>
          promoted(record) && record.sequence > spare.sequence);
        assert.equal(assignment.length, promotion ? 1 : 0);
        const untouchedSpare = promotion
          ? await standby(hub, runnerRoot, [unrelated.session, assigned.session], assignment[0].sequence) : spare;
        const preserved = await verifyUntouched(hub, untouchedSpare, current);
        const preservedUnrelated = await verifyUntouched(hub, unrelated, unrelatedBefore);
        await hub.selectSingleEntry();
        assert.equal((await hub.instructionState('single-entry')).value, '');
        return { allocation, assigned: { tab: assigned.tab, ...identity(assigned) }, originalStandby: identity(spare),
          initialSettings: { mode: originalMode, reasoning: model.reasoning_effort }, captured, mode,
          apply, requestId: admitted.id, workId: completed.work_id, startEventId: completed.started_event_id,
          executionId: completed.execution_id, outcome: completed.outcome, release: {
            lifecycle: release.lifecycle_state, ownedExecutionAlive: release.owned_execution_alive,
            workflow: release.workflow_kind
          }, preserved, preservedUnrelated };
      } finally {
        await browser.execute(() => { window.__entrySettingsTrace?.restore(); delete window.__entrySettingsTrace; });
        await stopWatching(browser);
        if (submissionAttempted) {
          assert.ok(preference.bytes.equals(await readFile(preference.file)), 'Saved Direct Root preference changed');
        }
      }
    }
  });
}
