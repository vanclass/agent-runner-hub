import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { BlockedPrerequisite, defineNativeCase, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased, workObservations, workSubmissions } from './runner-observations.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { acceptedInputs } from './single-entry-issue.mjs';

async function discussionWait(hub, observe, issue, afterRevision = -1) {
  let wait;
  await hub.wait(async () => {
    const { observation } = await observe();
    const action = observation.issue_run_user_action;
    const execution = observation.issue_run_execution;
    if (action?.issue_run_id !== issue || action.state_revision <= afterRevision
      || action.status !== 'required' || execution?.status !== 'idle'
      || execution.issue_run_id !== issue || execution.state_revision !== action.state_revision
      || action.requirements?.map(item => item.kind).join(',') !== 'discussion') return false;
    wait = action;
    return true;
  }, 'Committed Discussion wait was not observed', subagentCompletionMs);
  return wait;
}

async function followupReceipt(hub, readOrigin, previous) {
  let work, dispatchWork;
  await hub.wait(async () => {
    const origin = await readOrigin();
    const attempts = origin?.work.filter(item => !previous.has(item.requestId)) ?? [];
    assert.ok(attempts.length <= 1, 'Follow-up must be sent once');
    const attempt = attempts[0];
    work = attempt?.evidence;
    dispatchWork = attempt?.dispatchWork;
    if (!origin?.submitting && (attempt?.uncertain || attempt?.notSent || work?.state === 'rejected'))
      throw new Error('Follow-up did not settle: ' + JSON.stringify({ attempt, detail: origin?.detail }));
    return work?.state === 'delivered' && origin?.detail?.key === 'work.inputDelivered'
      && origin.draft === '' && !origin.submitting && !origin.attachmentLocked;
  }, 'Delivered follow-up receipt and composer settlement were not observed', subagentCompletionMs);
  assert.equal(work.observation_id, 'api:' + work.submission_request_id);
  assert.equal(work.started_event_id, 0);
  assert.equal(dispatchWork?.state, 'pending', 'Matching pending dispatch receipt');
  for (const field of ['observation_id', 'submission_request_id', 'work_id', 'owner_revision'])
    assert.deepEqual(work[field], dispatchWork[field], 'Input identity at dispatch and settlement: ' + field);
  return work;
}

function verifyDiscussion(runnerRoot, issue, waits) {
  const inputs = acceptedInputs(runnerRoot, issue, false, '', true).sort((a, b) => a.response.sequence - b.response.sequence);
  assert.deepEqual(inputs.map(input => input.referenceIds.length), [0, 1, 0]);
  const responses = inputs.map(input => input.response);
  assert.ok(responses[0].thread_id && responses.every(turn => turn.thread_id === responses[0].thread_id && turn.text.trim()));
  assert.equal(new Set(responses.map(turn => turn.turn_id).filter(Boolean)).size, 3);
  assert.match(responses[1].text, /\bblue\b/i);
  return responses.map((response, i) => ({ ...response, waitRevision: waits[i].state_revision, referenceIds: inputs[i].referenceIds }));
}

async function chooseQuick(browser, hub, field, label) {
  const button = `.quick-grid > button:nth-child(${field})`;
  await hub.wait(() => browser.execute(button =>
    document.querySelector(button)?.getAttribute('aria-disabled') === 'false', button),
  'Runner Quick Settings field unavailable: ' + field).catch(async error => {
    error.message += ' ' + JSON.stringify(await mountedRunner(browser, 'quick-state'));
    throw error;
  });
  await hub.dom.click(button);
  await hub.wait(() => browser.execute(label => {
    const choice = [...document.querySelectorAll('.quick-popover .quick-option')]
      .find(option => option.getAttribute('aria-disabled') === 'false'
        && option.querySelector('.quick-option-label').textContent === label);
    if (!choice) return false;
    choice.click();
    return true;
  }, label), 'Runner Quick Settings choice unavailable: ' + label);
}

export function taskTargetRelease(runnerRoot, first, second) {
  return defineNativeCase({
    id: 'runner-task-target-release',
    presentation: 'background',
    configuredRunnerProfile: true,
    async ready(browser) {
      if (!runnerRoot || !first || !second || first === second)
        throw new BlockedPrerequisite('Select the installed Runner and two distinct Task Run Targets (workspace or an eligible Project key).');
      const settings = JSON.parse(await fs.readFile(path.join(runnerRoot, 'local/config/runner-settings.json'), 'utf8'));
      if (settings.task_run?.reuse_codex_session !== 'off')
        throw new BlockedPrerequisite('The installed Runner must have Task Run session reuse disabled.');
      await readyInstalledHub(browser, runnerRoot);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const observe = () => hub.observations.snapshot(connection);
        if (connection.snapshot.observation.run_mode !== 'task-run') await chooseQuick(browser, hub, 6, 'Task Run');
        await hub.wait(async () => (await observe()).observation?.run_mode === 'task-run', 'Task Run was not confirmed');
        const before = await observe();
        if (before.observation.target.binding_state !== 'unset')
          throw new BlockedPrerequisite('The owned Runner must start Task Run with Target unset.');
        const configOperations = new Set(['session_config.apply', 'session_config.select_provider']);
        const existing = new Set(before.features.results.map(result => result.id));
        const steps = [];
        let refreshedAfterRejection = false;
        while (steps.length < 2) {
          const selector = steps.length === 0 ? first : second;
          const owner = selector === 'workspace' ? 'Workspace' : 'Project';
          const project = owner === 'Workspace' ? 'agent-workspace' : selector;
          const instruction = `Target\nOwner: ${owner}\nProject: ${project}\n\nGoal\n`
            + 'Complete the required Runner task report for this native Target admission check. '
            + 'Record this as a report-only Task Run and leave all other files and settings unchanged.';
          await hub.draft('runner', instruction);
          await hub.submit('runner');
          let receipt, work, failure, releasedTarget, lastObservation;
          await hub.wait(async () => {
            const snapshot = await observe();
            const next = snapshot.features.results.filter(result => !existing.has(result.id));
            assert.ok(!next.some(result => configOperations.has(result.operation)), 'Unexpected Hub configuration write');
            assert.ok(!snapshot.results.some(result => /^\/(target|clear)(\s|$)/.test(result.command ?? '')));
            receipt = workSubmissions(snapshot).find(result => !existing.has(result.id)) ?? receipt;
            const origin = await mountedRunner(browser, 'submission-state', { session: connection.session, instruction });
            const attempt = origin?.work?.find(item => item.requestId === receipt?.id);
            work = attempt?.evidence ?? workObservations(snapshot).find(item => item.submission_request_id === receipt?.id);
            const quickTarget = await browser.execute(() => document.querySelector('.quick-grid > button:nth-child(7)')?.textContent);
            const { target } = snapshot.observation;
            lastObservation = { requestId: receipt?.id, workId: work?.work_id, outcome: work?.outcome,
              execution: snapshot.observation.execution, activity: snapshot.activity, current: snapshot.observationCurrent,
              target, quickTarget, matchesInstruction: attempt?.matchesInstruction };
            if (receipt?.state === 'rejected' || attempt?.notSent || work?.admission === 'rejected'
              || work?.terminal && work.outcome !== 'succeeded') {
              failure = work?.code || receipt?.code || attempt?.receiptCode || work?.outcome || 'not sent';
              return true;
            }
            if (!receipt) return false;
            if (work?.outcome !== 'succeeded' || !executionReleased(snapshot) || !snapshot.observationCurrent
              || target.binding_state !== 'cleared' || target.owner !== '' || target.project !== '') return false;
            if (quickTarget !== '—') return false;
            // Runner can clear the Target while post-run actions still block fresh work.
            if (snapshot.activity !== 'idle') return false;
            assert.equal(attempt?.matchesInstruction, true);
            assert.equal((await hub.tabs.inventory()).active, connection.tab);
            releasedTarget = target.binding_state;
            for (const result of next) existing.add(result.id);
            return true;
          }, `TaskRun ${project} did not settle with Target released in Hub`, subagentCompletionMs).catch(error => {
            throw new Error(error.message + ': ' + JSON.stringify(lastObservation));
          });
          if (steps.length && !refreshedAfterRejection && failure === 'RUNNER_NOT_IDLE'
            && receipt && work?.admission === 'rejected' && work.terminal && work.work_id === null) {
            // Runner rejected this before accepting any work. Refresh the same session before one retry.
            refreshedAfterRejection = true;
            existing.add(receipt.id);
            const { observationSerial } = await observe();
            await browser.execute(id => window.__TAURI_INTERNALS__.invoke('runner_refresh_observation', { epoch: window.__HUB_EPOCH__, id }), connection.session);
            await hub.wait(async () => {
              const snapshot = await observe();
              return snapshot.observationCurrent && snapshot.observationSerial > observationSerial
                && snapshot.activity === 'idle' && snapshot.observation.target.binding_state === 'cleared';
            }, 'Runner did not refresh the released Target after rejecting fresh work');
            continue;
          }
          if (failure === 'PROJECT_DETACHED') throw new BlockedPrerequisite(`Project ${project} is detached in Runner.`);
          assert.equal(failure, undefined, `TaskRun ${project} failed: ${failure}`);
          steps.push({ owner, project, requestId: receipt.id, workId: work.work_id, outcome: work.outcome,
            releasedTarget, quickTarget: lastObservation.quickTarget, activity: lastObservation.activity });
          console.log('Task Run settled:', JSON.stringify(steps.at(-1)));
        }
        return { tab: connection.tab, session: connection.session, generation: connection.generation,
          sessionReuse: 'off', automaticConfigWrites: 0, refreshedAfterRejection, steps };
      } finally {
        await stopWatching(browser);
      }
    },
  });
}

async function verifyActiveIssueExport(browser, hub, connection, observe) {
  const menu = '.hub-context-menu';
  const action = menu + ' [data-context-item="export"]';
  assert.ok(!(await browser.getWindowHandles()).includes('workload-management'));
  let issue;
  await hub.wait(async () => {
    const live = (await observe()).observation.issue_run_execution;
    if (live?.status !== 'running' || !live.issue_run_id) return false;
    await hub.tabs.openMenu(connection.tab);
    if (await hub.dom.state(action)) { issue = live.issue_run_id; return true; }
    await hub.dom.key(menu, 'Escape');
    return false;
  }, 'Active Issue Run did not expose Recent Workload export', subagentCompletionMs);
  const panel = '.hub-operation-panel';
  const row = '[data-operation-id^="workload-export:runner-tab:"]';
  const geometry = () => browser.execute(() => ['.shell-body', '.workspace', '.terminal-host', '.xterm-screen']
    .map(selector => document.querySelector(selector).getBoundingClientRect().toJSON()));
  const baseline = await geometry();
  await hub.dom.click(action);
  await hub.wait(() => hub.dom.state(panel + '[data-expanded="false"]'), 'Runner-tab export did not register collapsed');
  await hub.dom.click(panel + ' .operation-toggle');
  await hub.dom.click(row + ' .operation-row');
  assert.match((await hub.dom.state(row + ' .operation-full-target')).text, new RegExp('\\b' + issue + '\\b'));
  assert.deepEqual(await geometry(), baseline);
  let result;
  await hub.wait(async () => {
    result = await browser.execute(() => window.recentExportResult);
    return !!result;
  }, 'No authoritative export result was presented');
  assert.equal(result.outcome, 'success', JSON.stringify(result));
  await hub.wait(async () => !await hub.dom.state(row), 'Successful export remained in the operation panel');
  assert.deepEqual(await geometry(), baseline);
  assert.equal(path.basename(result.archive), 'issue_runs-' + issue + '.zip');
  const zip = await fs.open(result.archive, 'r');
  try {
    const prefix = Buffer.alloc(2);
    await zip.read(prefix);
    assert.equal(prefix.toString(), 'PK');
  } finally { await zip.close(); }
  assert.ok(!(await browser.getWindowHandles()).includes('workload-management'));
  const snapshot = await observe();
  assert.equal(snapshot.observation.issue_run_execution?.issue_run_id, issue);
  assert.equal(snapshot.features.generation, connection.generation);
  return { issue, archive: result.archive, activeAtSelection: true, managementWindowAbsent: true,
    originalRunnerObservedAfterExport: true, operationPanel: 'registered, opened, and settled', workspaceAndTerminal: baseline };
}

export function runnerIssueSubmission(runnerRoot, brief, unbound = false, project, recentExport = false) {
  let attachment;
  const task = unbound === 'task-run';
  const references = unbound === 'references';
  return defineNativeCase({
    id: recentExport ? 'runner-issue-recent-export' : task ? 'runner-task-unbound' : references ? 'runner-issue-unbound-references'
      : unbound ? 'runner-issue-unbound' : brief ? 'runner-issue-brief' : 'runner-issue-discussion',
    presentation: 'background',
    configuredRunnerProfile: recentExport,
    async ready(browser, { profile }) {
      await readyInstalledHub(browser, runnerRoot);
      if (recentExport || brief || unbound && !references) return;
      attachment = path.join(profile, 'discussion-blue.png');
      const bytes = PNG.sync.write({ width: 32, height: 32,
        data: Buffer.alloc(32 * 32 * 4, Buffer.from([0, 0, 255, 255])) });
      await fs.writeFile(attachment, bytes, { flag: 'wx' });
    },
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const observe = () => hub.observations.snapshot(connection);
        const waitFor = (predicate, detail, timeout) => hub.wait(async () => predicate(await observe()), detail, timeout);
        const startup = connection.snapshot.observation;
        const selection = startup.selection;
        const startupEvidence = { mode: startup.run_mode, target: startup.target, agent: selection.agent_id,
          hasAccount: !!selection.account, hasModel: !!selection.model,
          inspectionAdvertised: connection.snapshot.features.sessionConfig?.operations.includes('session_config.inspect') };
        console.log('Authenticated startup:', JSON.stringify(startupEvidence));
        if (startup.run_mode !== 'task-run') {
          await chooseQuick(browser, hub, 6, 'Task Run');
          await waitFor(s => s.observation?.run_mode === 'task-run', 'TaskRun was not confirmed');
        }
        let initialTarget = (await observe()).observation.target;
        const expectedProject = !brief && !unbound ? project ?? 'AgentRunnerHub' : project;
        if (!unbound && (initialTarget.binding_state !== 'bound'
          || !brief && (initialTarget.owner !== 'Project' || initialTarget.project !== expectedProject))) {
          await chooseQuick(browser, hub, 7, expectedProject ?? 'agent-workspace');
          const expectedTarget = expectedProject ? ['Project', expectedProject] : ['Workspace', 'agent-workspace'];
          await waitFor(s => {
            const target = s.observation?.target;
            return target?.binding_state === 'bound'
              && target.owner === expectedTarget[0] && target.project === expectedTarget[1];
          }, 'Explicit probe Target was not bound');
          initialTarget = (await observe()).observation.target;
          assert.deepEqual([initialTarget.owner, initialTarget.project], expectedTarget);
        }
        if (unbound && initialTarget.binding_state !== 'unset')
          throw new BlockedPrerequisite('The isolated Runner did not start with an unbound Target');
        const modeLine = /Task Run\s*→\s*Issue Run/;
        let modeResult;
        if (!task) {
          await chooseQuick(browser, hub, 6, 'Issue Run');
          await waitFor(s => s.observation?.run_mode === 'issue-run', 'IssueRun was not confirmed');
          await hub.wait(async () => modeLine.test((await hub.terminal.buffer()).full),
            'No Runner-generated Task Run → Issue Run result in the terminal');
          modeResult = (await hub.terminal.buffer()).full.match(modeLine)[0];
        }
        const draft = task
          ? 'Read-only verification. Report that this Task Run instruction has no Target. Do not modify files or settings or publish anything.'
          : brief
          ? 'Prepare a read-only brief on how to identify a solid color. Ask for clarification before any implementation. Do not modify files or settings or publish anything.'
          : 'For Discussion only, explain in one sentence how to identify the dominant color in a solid-color image. Complete any required context reads with read-only tools. Do not modify files or settings, start implementation, or publish anything.';
        await hub.draft('runner', draft);

        const before = await observe();
        const exactTarget = ({ binding_state, owner, project }) => ({ binding_state, owner, project });
        assert.deepEqual(exactTarget(before.observation.target), exactTarget(initialTarget));
        const commandAvailability = before.observation.commands.filter(c => ['/target', '/files', '/run'].includes(c.text))
          .map(({ text, enabled, disabled_reason }) => ({ text, enabled, disabled_reason }));
        const previous = new Set((before.features.results ?? []).map(r => r.id));
        const operation = brief ? 'run.invoke' : 'work.submit';
        const readOrigin = () => mountedRunner(browser, 'submission-state', { session: connection.session, instruction: draft });
        const beforeSubmit = await readOrigin();
        assert.equal(beforeSubmit?.draft, draft);
        let reviewedReference;
        let reviewHold;
        if (references) {
          const admission = await browser.execute((id, path) => window.__TAURI_INTERNALS__.invoke('runner_reference', { epoch: window.__HUB_EPOCH__,
            id, request: { operation: 'references.register', path },
          }), connection.session, attachment);
          if (admission.state !== 'admitted') throw new BlockedPrerequisite('Owned reference registration was unavailable');
          await waitFor(snapshot => {
            reviewedReference = snapshot.references?.results.find(result => result.id === admission.id
              && result.operation === 'references.register' && result.state === 'registered')?.reference;
            return !!reviewedReference;
          }, 'Registered reference was not observed on the owned Runner');
          await hub.submit('runner');
          await hub.wait(async () => (await hub.dom.state('.runner-output-diagnostic'))?.text
            ?.includes('Review other pending references below'), 'Unreviewed reference hold was not visible');
          reviewHold = (await hub.dom.state('.runner-output-diagnostic')).text;
          assert.equal((await observe()).features.results.filter(r => !previous.has(r.id) && r.operation === operation).length, 0);
          const include = await browser.execute(() => {
            const button = [...document.querySelectorAll('.runner-composer button')]
              .find(item => item.textContent === 'Include other pending references' && !item.disabled);
            if (!button) return false;
            button.click();
            return true;
          });
          assert.equal(include, true);
          await hub.draft('runner', draft);
        }
        if (recentExport) await browser.execute(async () => {
          const native = window.__TAURI_INTERNALS__;
          await native.invoke('plugin:event|listen', {
            event: 'workload-management-result', target: { kind: 'WebviewWindow', label: 'main' },
            handler: native.transformCallback(({ payload }) => { window.recentExportResult = payload; }),
          });
        });
        let evidence;
        assert.equal(await hub.submit('runner', { brief }), false, 'Hub must consume the submission key');
        if (recentExport) return await verifyActiveIssueExport(browser, hub, connection, observe);
        await waitFor(async snapshot => {
          const receipts = snapshot.features.results.filter(r => !previous.has(r.id));
          const matching = receipts.filter(r => r.operation === operation);
          assert.ok(new Set(matching.map(r => r.id)).size <= 1, 'Submission must be attempted at most once');
          const result = matching.at(-1);
          const stage = receipts.find(r => r.operation === 'brief.stage');
          const origin = await readOrigin();
          const run = origin?.run;
          const attempt = result && origin?.work?.find(w => w.requestId === result.id);
          const work = attempt?.evidence ?? (result && workObservations(snapshot).find(w => w.submission_request_id === result.id));
          const live = snapshot.observation.issue_run_execution;
          const draftRetired = origin?.draft === '';
          const attachmentRetired = !brief && !unbound
            && (await hub.attachments.inventory('runner'))?.items.length === 0;
          evidence = { commands: commandAvailability, target: exactTarget(snapshot.observation.target), modeResult,
            requestId: result?.id, state: result?.state, code: result?.code,
            stage: stage?.state, run, work,
            draftRetired, attachmentRetired,
            uncertain: attempt?.uncertain, diagnostic: origin?.detail,
            attention: before.observation.attention, execution: before.observation.execution,
            requests: receipts.map(({ operation, state, code }) => ({ operation, state, code })),
            requestedMode: origin?.requestedMode, requestedAccount: origin?.requestedAccount,
            requestedTarget: origin?.requestedTarget, activity: live };
          if (result?.state === 'outcome-unknown') throw new UnverifiedObservation('Original request outcome unknown');
          if (unbound && (result?.state === 'rejected' || work?.admission === 'rejected')) {
            const code = work?.code || result.code;
            if (!code || !attempt || origin.submitting) return false;
            const disposition = work?.presentation_disposition ?? result?.presentation_disposition;
            const diagnostic = await hub.dom.state('.runner-output-diagnostic');
            const hubShowsCode = diagnostic?.text?.includes(code) ?? false;
            if (disposition === 'runner_published') {
              if (await hub.terminal.find(code) < 0) return false;
              assert.equal(hubShowsCode, false);
              evidence.visibleRejection = code;
            } else if (disposition === 'silent') {
              assert.equal(hubShowsCode, false);
            } else {
              if (!hubShowsCode) return false;
              evidence.visibleRejection = diagnostic.text;
            }
            assert.equal(attempt?.matchesInstruction, true);
            assert.equal(attempt?.identity.session, connection.session);
            assert.equal(attempt?.identity.generation, connection.generation);
            assert.equal(attempt?.uncertain, false);
            assert.equal(draftRetired, true);
            return true;
          }
          if (unbound && result?.state === 'accepted' && work?.started_event_id > 0) {
            assert.equal(attempt?.matchesInstruction, true);
            assert.equal(attempt?.identity.session, connection.session);
            assert.equal(attempt?.identity.generation, connection.generation);
            const active = await hub.observations.active();
            return draftRetired && active.identity.tab === connection.tab
              && active.work?.started_event_id === work.started_event_id;
          }
          if (result?.state === 'rejected') throw new Error('Original submission rejected');
          if (!result && origin?.detail && !origin.submitting
            && JSON.stringify(origin.detail) !== JSON.stringify(beforeSubmit.detail))
            throw new Error('Hub stopped the submission before sending it');
          return brief ? stage?.state === 'accepted' && !!result
            && run?.initiation_status === 'started' && run.invocation_request_id === result.id
            : result?.state === 'accepted' && work?.work_id?.kind === 'issue'
              && work.started_event_id > 0 && draftRetired && attachmentRetired;
        }, 'Original IssueRun initiation or Target guidance was not observed',
        brief || unbound ? undefined : subagentCompletionMs).catch(async error => {
          const detail = await browser.execute(() => [...document.querySelectorAll('[role="status"]')]
            .map(element => element.textContent).filter(Boolean));
          error.message += ' ' + JSON.stringify({ evidence, detail });
          throw error;
        });
        assert.deepEqual(evidence.target, exactTarget(initialTarget));
        if (reviewedReference) {
          const snapshot = await observe();
          const inventory = snapshot.references.results.findLast(result => result.operation === 'references.list'
            && result.state === 'accepted' && result.id < evidence.requestId);
          const expected = [reviewedReference.reference_id];
          assert.deepEqual(inventory?.inventory?.references.map(reference => reference.reference_id), expected);
          evidence.referenceReview = { hold: reviewHold, requestId: inventory.id, referenceIds: expected };
        }
        if (reviewedReference && evidence.work?.work_id?.kind === 'issue') {
          const id = evidence.work.work_id.id;
          await discussionWait(hub, observe, id);
          const inputs = acceptedInputs(runnerRoot, id, false, '', true);
          assert.deepEqual(inputs[0].bodies, [draft]);
          assert.deepEqual(inputs[0].referenceIds, [reviewedReference.reference_id]);
        }
        if (!brief && !unbound) {
          const issue = evidence.work.work_id.id;
          const turns = [await discussionWait(hub, observe, issue)];
          console.log('Initial Discussion settled:', JSON.stringify({ issue, waitRevision: turns[0].state_revision }));
          for (const attached of [true, false]) {
            const text = attached
              ? 'Continue our Discussion. Identify the dominant color of the newly attached image in one sentence.'
              : 'Continue our Discussion. In one sentence, recap the color you just identified.';
            await hub.draft('runner', text);
            if (attached) {
              await hub.attachments.dropPaths('runner', [attachment]);
              await hub.wait(async () => (await hub.attachments.inventory('runner'))?.items[0]?.path === attachment,
                'Follow-up image did not stage');
            }
            const requestIds = new Set((await readOrigin()).work.map(attempt => attempt.requestId));
            assert.equal(await hub.submit('runner'), false);
            const input = await followupReceipt(hub, readOrigin, requestIds);
            assert.deepEqual(input.work_id, { kind: 'issue_input', id: issue });
            assert.ok(input.owner_revision >= turns.at(-1).state_revision, 'Admitted revision predates the displayed wait');
            turns.push(await discussionWait(hub, observe, issue, input.owner_revision));
            const active = await hub.observations.active();
            assert.deepEqual(active.identity, { tab: connection.tab, session: connection.session });
            assert.equal(active.activity, 'attention');
            assert.equal(active.work.observation_id, evidence.work.observation_id, 'Parent Work observation');
            assert.equal(active.work.started_event_id, evidence.work.started_event_id, 'Parent Work start event');
            assert.deepEqual(active.work.work_id, evidence.work.work_id);
            evidence.followups ??= [];
            evidence.followups.push(input);
            console.log('Follow-up settled:', JSON.stringify({ issue, attached, observation: input.observation_id,
              admittedRevision: input.owner_revision, waitRevision: turns.at(-1).state_revision }));
          }
          evidence.turns = verifyDiscussion(runnerRoot, issue, turns);
        } else if (brief) {
          console.log('Brief/Run started:', JSON.stringify({ issue: evidence.run.issue_run_id, request: evidence.requestId }));
          const inputs = acceptedInputs(runnerRoot, evidence.run.issue_run_id, true, evidence.run.authority_digest);
          assert.deepEqual(inputs[0].bodies, [draft]);
          assert.equal(inputs[0].referenceIds.length, 0);
          assert.ok(evidence.requests.every(receipt => receipt.operation !== 'work.submit'));
          let marker;
          await hub.wait(async () => {
            const tabs = await hub.tabs.inventory();
            marker = tabs.domains.flatMap(domain => domain.tabs).find(tab => tab.id === connection.tab);
            return tabs.active === connection.tab && ['running', 'attention'].includes(marker?.marker);
          }, 'Run initiation did not produce a visible activity marker');
          evidence.briefInput = inputs[0];
          evidence.activityMarker = marker;
        }
        return { tab: connection.tab, session: connection.session, generation: connection.generation, ...evidence };
      } finally {
        await stopWatching(browser);
      }
    }
  });
}
