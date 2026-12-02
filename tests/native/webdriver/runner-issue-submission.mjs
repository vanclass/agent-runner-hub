import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { BlockedPrerequisite, defineNativeCase, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { workObservations } from './runner-observations.mjs';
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
        && option.lastElementChild.firstChild.textContent === label);
    if (!choice) return false;
    choice.click();
    return true;
  }, label), 'Runner Quick Settings choice unavailable: ' + label);
}

export function runnerIssueSubmission(runnerRoot, brief, unbound = false, project) {
  let attachment;
  return defineNativeCase({
    id: unbound ? 'runner-issue-unbound' : brief ? 'runner-issue-brief' : 'runner-issue-discussion',
    presentation: 'background',
    async ready(browser, { profile }) {
      await readyInstalledHub(browser, runnerRoot);
      if (brief || unbound) return;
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
        await chooseQuick(browser, hub, 6, 'Issue Run');
        await waitFor(s => s.observation?.run_mode === 'issue-run', 'IssueRun was not confirmed');
        const modeLine = /Task Run\s*→\s*Issue Run/;
        await hub.wait(async () => modeLine.test((await hub.terminal.buffer()).full),
          'No Runner-generated Task Run → Issue Run result in the terminal');
        const modeResult = (await hub.terminal.buffer()).full.match(modeLine)[0];
        const draft = brief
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
        const readOrigin = () => mountedRunner(browser, 'submission-state', connection.session);
        const beforeSubmit = await readOrigin();
        assert.equal(beforeSubmit?.draft, draft);
        let evidence;
        assert.equal(await hub.submit('runner', { brief }), false, 'Hub must consume the submission key');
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
          if (unbound && origin?.detail?.key === 'config.chooseTarget' && !origin.submitting) {
            assert.equal(result, undefined);
            assert.equal(origin?.draft, draft);
            const guidance = await hub.dom.state('.runner-output-diagnostic');
            assert.match(guidance?.text ?? '', /no selected Target|선택된 Target이 없습니다/);
            evidence.guidance = guidance.text;
            return true;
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
