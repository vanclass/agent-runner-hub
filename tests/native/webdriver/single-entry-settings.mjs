import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { BlockedPrerequisite, UnverifiedObservation, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { sameInstallation } from './config-contract.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { directPreference } from './provider-switch.mjs';
import { ownedConnection, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased, workObservations, workSubmissions } from './runner-observations.mjs';
import { reportOnly } from './task-interrupt-resume.mjs';
import { workloadFixture } from './workload-management.mjs';

const directModes = ['pure-direct-run', 'direct-run'];
const directInstruction = 'Reply HUB_SINGLE_ENTRY_ACCEPTANCE. Do not use tools or change files or settings.';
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

// Observe the real configuration and dispatch boundaries. A blocked Task must never reach Runner.
async function watchDispatch(browser, blocked) {
  await browser.execute(blocked => {
    const input = document.querySelector('textarea[data-instruction]');
    let fiber = input && input[Object.keys(input).find(key => key.startsWith('__reactFiber$'))];
    for (; fiber && !fiber.memoizedProps?.entry; fiber = fiber.return) {}
    const entry = fiber?.memoizedProps.entry;
    if (!entry) throw new Error('Single Entry submission owner unavailable');
    const dispatch = entry.dispatch;
    const configure = entry.configureAssignment;
    let initialModel, initialMode;
    entry.configureAssignment = function (submission, session) {
      initialMode = session.control.config.settings?.run_mode;
      initialModel = structuredClone(session.control.config.settings?.model);
      return configure.call(this, submission, session);
    };
    window.__entrySettingsTrace = { calls: [], restore: () => {
      entry.configureAssignment = configure;
      entry.dispatch = dispatch;
    } };
    entry.dispatch = function (submission, session) {
      const { snapshot, sessionId, observationFresh } = session.control;
      window.__entrySettingsTrace.calls.push({
        text: submission.text, defaults: JSON.parse(JSON.stringify(submission.defaults)), tab: session.view.id,
        session: sessionId, generation: snapshot.features?.generation, observationFresh,
        initialModel, initialMode,
        settings: structuredClone(session.control.config.settings),
        apply: snapshot.features?.results.filter(result => result.operation === 'session_config.apply'
          && result.phase === 'completed').map(result => ({
          id: result.id, state: result.state, status: result.reply?.apply_status,
          models: result.reply?.results.map(step => step.committed?.model).filter(Boolean)
        })),
        submissions: snapshot.features?.results.filter(result => result.operation === 'work.submit').map(result => result.id)
      });
      if (blocked) throw new Error(blocked);
      return dispatch.apply(this, arguments);
    };
  }, blocked);
}

function configChanges(snapshot) {
  return snapshot.features.results.filter(result => ['session_config.apply', 'session_config.select_provider']
    .includes(result.operation)).map(result => result.id);
}

function observedConfiguration(snapshot) {
  const { selection, session_config, run_mode, target, context_location } = snapshot.observation;
  const account = session_config?.current_account ?? { agent_id: selection.agent_id, profile_name: selection.account };
  return { selection, account, run_mode, target, context_location };
}

async function verifyUntouched(hub, connection, before) {
  const snapshot = await hub.observations.snapshot(connection);
  assert.deepEqual(configChanges(snapshot), [], 'Unassigned Runner received a configuration mutation');
  assert.deepEqual(workSubmissions(snapshot), [], 'Unassigned Runner received work');
  assert.deepEqual(observedConfiguration(snapshot), before, 'Unassigned settings changed');
  assert.ok(executionReleased(snapshot));
  return identity(connection);
}

async function directEvidence(browser, assigned, root, request, work) {
  const calls = await browser.execute(() => window.__entrySettingsTrace.calls);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.deepEqual(identity(call), identity(assigned));
  assert.equal(call.text, directInstruction);
  assert.ok(call.observationFresh);
  assert.deepEqual(call.submissions, []);
  assert.equal(call.initialMode, 'task-run');
  assert.equal(call.settings.run_mode, 'pure-direct-run');
  assert.ok(sameInstallation(call.settings.root, root));
  assert.deepEqual(call.settings.account, call.defaults.execution.account);
  assert.equal(call.settings.account.agent_id, 'codex');
  assert.deepEqual(call.settings.model, { id: 'Latest', reasoning_effort: 'medium' });
  assert.equal(call.settings.service_tier, 'fast');
  assert.equal(request.state, 'accepted');
  assert.ok(call.apply.some(a => a.state === 'accepted' && a.status === 'applied' && a.id < request.id));
  assert.equal(work.admission, 'admitted');
  assert.equal(work.run_mode, call.settings.run_mode);
  assert.ok(work.started_event_id > 0 && work.execution_id);
  assert.equal(work.outcome, 'succeeded');
  return { ...identity(assigned), initialMode: call.initialMode, mode: work.run_mode, apply: call.apply,
    rootMatched: true, accountMatched: true, provider: call.settings.account.agent_id,
    model: call.settings.model, tier: call.settings.service_tier, request: request.id,
    admission: work.admission, start: work.started_event_id, outcome: work.outcome };
}

async function checkDirectEntry(hub, runnerRoot, spare, fresh, root) {
  const { browser } = hub;
  if (fresh) {
    await hub.addRunner();
    await hub.selectSingleEntry();
  }
  await hub.submit('single-entry');
  const assigned = await visibleConnection(browser, runnerRoot);
  assert.equal(assigned.session === spare.session, !fresh);
  let request, work;
  await hub.wait(async () => {
    const snapshot = await hub.observations.snapshot(assigned);
    const submissions = workSubmissions(snapshot);
    assert.ok(submissions.length <= 1);
    [request] = submissions;
    if (!request) return false;
    if (request.state === 'rejected' || request.state === 'outcome-unknown')
      throw new Error(request.state + ' ' + request.code);
    const mounted = await mountedRunner(browser, 'state');
    work = mounted?.identity.session === assigned.session && mounted.work?.submission_request_id === request.id
      ? mounted.work : workObservations(snapshot).findLast(item => item.submission_request_id === request.id);
    return work?.terminal;
  }, 'Direct work did not settle', subagentCompletionMs);
  const evidence = await directEvidence(browser, assigned, root, request, work);
  const promotions = (await hub.logs.history()).records.filter(record =>
    promoted(record) && record.sequence > spare.sequence);
  // For fresh launch Add used the sole prepared standby before Single Entry.
  assert.equal(promotions.length, 1);
  if (fresh) await verifyUntouched(hub, spare, observedConfiguration(spare.snapshot));
  return { ...evidence, standby: identity(spare), allocation: fresh ? 'fresh' : 'promotion' };
}

export function directEntryCase(runnerRoot, fresh) {
  return defineNativeCase({
    id: 'entry-pure-' + (fresh ? 'fresh' : 'promotion'), presentation: 'background', configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const spare = await standby(hub, runnerRoot, []);
      const before = observedConfiguration(spare.snapshot);
      if (before.run_mode !== 'task-run' || before.account.agent_id !== 'codex')
        throw new BlockedPrerequisite('Requires a Task Run startup with a configured Codex account');
      await hub.selectSingleEntry();
      await hub.selectEntrySetting('provider', 'codex');
      await hub.selectEntrySetting('account', before.account.profile_name);
      await hub.selectEntrySetting('model', 'Latest');
      await hub.selectEntrySetting('reasoning', 'medium');
      await hub.selectEntrySetting('fast', 'fast');
      await hub.selectEntrySetting('mode', 'pure-direct-run');
      const { root } = await directPreference(runnerRoot);
      if (!(await stat(root)).isDirectory()) throw new BlockedPrerequisite('Saved Direct Root is unavailable');
      await hub.edit('directRoot', root);
      await hub.draft('single-entry', directInstruction);
      await watchDispatch(browser);
      return checkDirectEntry(hub, runnerRoot, spare, fresh, root);
    }
  });
}

export function singleEntrySettingsCase(runnerRoot, allocation, { disposablePreferences = false } = {}) {
  const targetMismatch = allocation === 'target-mismatch';
  const fixture = workloadFixture(runnerRoot);
  const otherFixture = targetMismatch ? workloadFixture(runnerRoot) : undefined;
  let project, instructionProject;
  return defineNativeCase({
    id: 'single-entry-settings-' + allocation, presentation: 'background', configuredRunnerProfile: true,
    async ready(browser) {
      ({ project } = await fixture('notification-project'));
      instructionProject = otherFixture ? (await otherFixture('notification-project')).project : project;
      await readyInstalledHub(browser, runnerRoot);
    },
    async afterOwnedExit() {
      const cleanup = await fixture('cleanup-actions');
      return otherFixture ? { cleanup, other: await otherFixture('cleanup-actions') } : cleanup;
    },
    async run(browser) {
      const hub = new HubActions(browser);
      const files = ['runner-settings.json', 'direct-policy.json']
        .map(name => path.join(runnerRoot, 'local/config', name));
      const readPreference = file => readFile(file).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      const preferences = await Promise.all(files.map(readPreference));
      let phase = 'standby preparation', failure;
      try {
        const original = await standby(hub, runnerRoot, []);
        const originalMode = original.snapshot.observation.run_mode;
        const promotion = allocation === 'promotion' || targetMismatch && originalMode === 'task-run';
        await hub.addRunner();
        const unrelated = await visibleConnection(browser, runnerRoot);
        assert.deepEqual(identity(unrelated), identity(original));
        phase = 'original Runner catalog';
        let catalog;
        await hub.wait(async () => {
          catalog = await mountedRunner(browser, 'quick-state', unrelated.session);
          return catalog?.model_catalog_status === 'available';
        }, 'No authenticated model catalog in the original Runner');
        const unrelatedBefore = observedConfiguration(await hub.observations.snapshot(unrelated));
        const spare = await standby(hub, runnerRoot, [unrelated.session], original.sequence);
        assert.equal(spare.snapshot.observation.run_mode, originalMode);
        const spareBefore = observedConfiguration(spare.snapshot);
        const { current, options } = catalog;
        assert.deepEqual(spareBefore.account, current.account, 'Spare must match the catalog account');
        if (targetMismatch && !options.run_modes.includes('task-run'))
          throw new BlockedPrerequisite('The Runner did not advertise Task Run for mismatch validation');
        const mode = !promotion && options.run_modes.includes('task-run') ? 'task-run' : originalMode;
        const task = mode === 'task-run';
        const target = task ? 'project:' + project : undefined;
        if (!task && !directModes.includes(mode)) {
          throw new BlockedPrerequisite('No contained report-only or read-only work for standby mode ' + mode);
        }
        let root;
        if (!task) {
          ({ root } = await directPreference(runnerRoot));
          if (!await stat(root).then(info => info.isDirectory(), error => {
            throw new BlockedPrerequisite('Direct standby work root unavailable: ' + error.code);
          })) throw new BlockedPrerequisite('Saved Direct Root is not a directory');
        }
        const { account, model: startupModel } = current;
        const advertised = options.models.find(choice => choice.id === startupModel?.id);
        const alternateEffort = advertised?.reasoning_efforts.find(effort => effort !== startupModel.reasoning_effort);
        const alternateModel = options.models.find(choice => choice.id !== startupModel?.id
          && choice.reasoning_efforts.length && choice.service_tiers.includes(current.service_tier));
        const model = alternateEffort ? advertised : alternateModel;
        const reasoning = alternateEffort ?? model?.reasoning_efforts[0];
        if (!account || !model || !reasoning) throw new BlockedPrerequisite('Runner advertises no alternate model or effort at the current tier');
        phase = 'Single Entry settings';
        let instruction = directInstruction;
        let blocked;
        if (task) {
          instruction = 'Target\nOwner: Project\nProject: ' + instructionProject + '\n\nGoal\n'
            + 'Single Entry settings acceptance. ' + reportOnly;
        }
        await hub.settings.edit('allocationPolicy', 'always-new');
        await hub.selectSingleEntry();
        if (model.id !== startupModel?.id) {
          const providerLabel = account.agent_id === 'codex' ? 'Codex' : 'Claude';
          await hub.selectEntrySetting('model', model.id, providerLabel);
        }
        await hub.selectEntrySetting('reasoning', reasoning);
        if (!promotion) await hub.selectEntrySetting('mode', mode);
        if (target) await hub.selectEntrySetting('location', target);
        await hub.draft('single-entry', instruction);
        if (task && (await fixture('check-settlement-notifications')).configured) {
          blocked = 'Installed Runner has Telegram settlement delivery configured. '
            + 'Work admission, canonical start, completion and execution release require contained notification delivery.';
        }
        await watchDispatch(browser, blocked);
        phase = 'assigned Runner settings and work delivery';
        if (!promotion) {
          await hub.addRunner();
          await hub.selectSingleEntry();
        }
        await hub.submit('single-entry');

        const assigned = await visibleConnection(browser, runnerRoot);
        assert.notEqual(assigned.tab, unrelated.tab);
        if (promotion) assert.deepEqual(identity(assigned), identity(spare));
        else assert.ok(![spare.session, unrelated.session].includes(assigned.session));
        let trace;
        await hub.wait(async () => {
          trace = await browser.execute(() => window.__entrySettingsTrace.calls);
          return trace.length > 0;
        }, 'Assigned configuration did not reach the work dispatch boundary').catch(async error => {
          const snapshot = await hub.observations.snapshot(assigned);
          const results = snapshot.features.results.filter(result => result.feature === 'session_config')
            .map(({ operation, state, code, reply }) => ({ operation, state, code,
              errors: reply?.errors, apply: reply?.apply_status }));
          throw new UnverifiedObservation(error.message + ': ' + JSON.stringify(results));
        });
        assert.equal(trace.length, 1);
        const [beforeWork] = trace;
        assert.equal(beforeWork.text, instruction);
        assert.deepEqual(identity(beforeWork), identity(assigned));
        assert.equal(beforeWork.tab, assigned.tab);
        assert.ok(beforeWork.observationFresh);
        assert.deepEqual(beforeWork.submissions, []);
        const { root: capturedRoot, target: capturedTarget, tier, ...captured } = beforeWork.defaults.execution;
        assert.deepEqual(captured, model.id === startupModel?.id ? { reasoning }
          : { model: model.id, modelProvider: account.agent_id, reasoning });
        assert.equal(capturedRoot ?? undefined, undefined);
        assert.equal(capturedTarget, target);
        assert.equal(tier ?? undefined, undefined);
        assert.equal(beforeWork.defaults.provider, undefined);
        assert.equal(beforeWork.defaults.runMode, promotion ? undefined : mode);
        assert.deepEqual(beforeWork.settings.account, account);
        assert.equal(beforeWork.settings.model.id, model.id);
        assert.equal(beforeWork.settings.model.reasoning_effort, reasoning);
        assert.equal(beforeWork.settings.run_mode, mode);
        if (target) assert.equal(beforeWork.settings.target, target);
        if (root) assert.ok(sameInstallation(beforeWork.settings.root, root));
        assert.ok(beforeWork.initialModel && (beforeWork.initialModel.id !== model.id
          || beforeWork.initialModel.reasoning_effort !== reasoning), 'No change from the assigned Runner initial model settings');
        const apply = beforeWork.apply.find(result => result.state === 'accepted' && result.status === 'applied'
          && result.models?.some(committed => committed.id === model.id && committed.reasoning_effort === reasoning));
        assert.ok(apply, 'Expected changed model settings in a completed apply');
        const assignment = (await hub.logs.history()).records.filter(record =>
          promoted(record) && record.sequence > spare.sequence);
        assert.equal(assignment.length, 1);
        const untouchedSpare = promotion
          ? await standby(hub, runnerRoot, [unrelated.session, assigned.session], assignment[0].sequence) : spare;
        const preservation = async () => ({
          preserved: await verifyUntouched(hub, untouchedSpare, spareBefore),
          preservedUnrelated: await verifyUntouched(hub, unrelated, unrelatedBefore),
        });
        const evidence = { allocation, assigned: { tab: assigned.tab, ...identity(assigned) },
          originalStandby: identity(spare), standbyMode: spareBefore.run_mode, mode,
          target, initialModel: beforeWork.initialModel, model: model.id, reasoning, apply: apply.id };
        if (blocked) {
          assert.deepEqual(workSubmissions(await hub.observations.snapshot(assigned)), []);
          throw new BlockedPrerequisite(blocked + ' Verified before admission '
            + JSON.stringify({ ...evidence, ...await preservation() }));
        }
        const admissionDeadline = performance.now() + startupMs;
        if (targetMismatch) {
          const code = 'TARGET_BINDING_MISMATCH';
          let rejection;
          await hub.wait(async () => {
            const snapshot = await hub.observations.snapshot(assigned);
            const submissions = workSubmissions(snapshot);
            assert.ok(submissions.length <= 1);
            const request = submissions[0];
            let work = request && workObservations(snapshot).find(item =>
              item.submission_request_id === request.id && item.terminal);
            if (!work) {
              const mounted = await mountedRunner(browser, 'state');
              if (mounted?.identity.session === assigned.session
                && mounted.work?.origin === 'api'
                && (!request || mounted.work.submission_request_id === request.id)) work = mounted.work;
            }
            assert.ok(!work?.started_event_id, 'Mismatched Target started work');
            if (work?.terminal && work.code === code) {
              assert.equal(work.admission, 'rejected');
              assert.equal(work.work_id, null);
              rejection = { requestId: work.submission_request_id, eventId: work.event_id };
            } else if (request?.code === code && request.state === 'rejected') {
              rejection = { requestId: request.id };
            }
            return !!rejection;
          }, 'Runner did not report its canonical Target binding mismatch');
          assert.ok(apply.id < rejection.requestId, 'Expected configuration application before mismatch rejection');
          return { ...evidence, ...await preservation(), mismatch: code, rejection };
        }
        if (allocation === 'fresh') {
          let submitted, work;
          await hub.wait(async () => {
            const snapshot = await hub.observations.snapshot(assigned);
            const submissions = workSubmissions(snapshot);
            assert.ok(submissions.length <= 1, 'Single Entry submitted more than one work request');
            [submitted] = submissions;
            if (submitted?.state === 'rejected') throw new Error('Work rejected: ' + submitted.code);
            if (submitted?.state === 'outcome-unknown')
              throw new UnverifiedObservation('Work effect unknown; do not replay');
            if (submitted?.state !== 'accepted') return false;
            const mounted = await mountedRunner(browser, 'state');
            work = mounted?.identity.session === assigned.session
              && mounted.work?.submission_request_id === submitted.id ? mounted.work
              : workObservations(snapshot).findLast(item => item.submission_request_id === submitted.id);
            if (work?.admission === 'rejected') throw new Error('Work rejected: ' + work.code);
            return work?.admission === 'admitted';
          }, 'Runner did not confirm work admission', startupMs);
          assert.ok(apply.id < submitted.id, 'Expected configuration application before work admission');
          assert.equal(work.run_mode, mode);
          if (work.work_id) assert.equal(work.work_id.kind, task ? 'task' : 'direct_turn');
          const result = { ...evidence, ...await preservation(), requestId: submitted.id, admission: work.admission,
            workId: work.work_id, startEventId: work.started_event_id };
          console.log('Single Entry fresh admission ' + JSON.stringify(result));
          return result;
        }
        let admitted, completed, release;
        await hub.wait(async () => {
          const snapshot = await hub.observations.snapshot(assigned);
          const submissions = workSubmissions(snapshot);
          assert.ok(submissions.length <= 1, 'Single Entry submitted more than one work request');
          [admitted] = submissions;
          if (!admitted) return performance.now() >= admissionDeadline;
          if (admitted.state === 'rejected') throw new Error('Work rejected: ' + admitted.code);
          if (admitted.state === 'outcome-unknown') throw new UnverifiedObservation('Work effect unknown; do not replay');
          completed ??= workObservations(snapshot).find(work => work.submission_request_id === admitted.id && work.terminal);
          if (!completed) {
            const mounted = await mountedRunner(browser, 'state');
            if (mounted?.identity.session === assigned.session
              && mounted.work?.submission_request_id === admitted.id && mounted.work.terminal) completed = mounted.work;
          }
          if (!completed) return false;
          assert.equal(completed.outcome, 'succeeded', 'Work ended before successful settlement');
          if (!executionReleased(snapshot) || !snapshot.observationCurrent || snapshot.activity !== 'idle') return false;
          release = snapshot.observation.execution;
          return true;
        }, 'Original work completion or execution release was unverified; do not replay', subagentCompletionMs);
        if (!admitted) throw new UnverifiedObservation('Work admission was not observed; do not replay');
        assert.equal(admitted.state, 'accepted');
        assert.ok(completed.started_event_id > 0);
        assert.equal(completed.work_id?.kind, task ? 'task' : 'direct_turn');
        assert.ok(completed.execution_id);
        assert.equal(completed.run_mode, mode);
        assert.equal(completed.outcome, 'succeeded');
        assert.ok(apply.id < admitted.id, 'Expected configuration application before work admission');
        await hub.selectSingleEntry();
        assert.equal((await hub.instructionState('single-entry')).value, '');
        const observed = { ...evidence, ...await preservation(), requestId: admitted.id, workId: completed.work_id,
          startEventId: completed.started_event_id,
          executionId: completed.execution_id, outcome: completed.outcome, release: {
            lifecycle: release.lifecycle_state, ownedExecutionAlive: release.owned_execution_alive,
            workflow: release.workflow_kind
          } };
        console.log('Single Entry Runner receipts ' + JSON.stringify({
          apply: observed.apply, request: observed.requestId, start: observed.startEventId,
          outcome: observed.outcome, release: observed.release,
        }));
        return observed;
      } catch (error) {
        failure = error instanceof UnverifiedObservation ? new UnverifiedObservation(phase + ': ' + error.message) : error;
        throw failure;
      } finally {
        await browser.execute(() => { window.__entrySettingsTrace?.restore(); delete window.__entrySettingsTrace; });
        await stopWatching(browser);
        const after = await Promise.all(files.map(readPreference));
        for (const [index, before] of preferences.entries()) {
          const current = after[index];
          if (before === null ? current === null : current !== null && before.equals(current)) continue;
          const oldValues = JSON.parse(before ?? '{}'), newValues = JSON.parse(current ?? '{}');
          const keys = new Set([...Object.keys(oldValues), ...Object.keys(newValues)]);
          const changed = [...keys].filter(key => JSON.stringify(oldValues[key]) !== JSON.stringify(newValues[key]));
          const detail = path.basename(files[index]) + ' changed during probe (' + (changed.join(', ') || 'serialization') + ')';
          if (disposablePreferences) {
            console.log('Disposable ' + detail);
            continue;
          }
          if (failure) failure.message += '. ' + detail;
          else assert.fail(detail);
        }
      }
    }
  });
}
