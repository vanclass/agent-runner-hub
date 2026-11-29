import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { BlockedPrerequisite, defineNativeCase, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { workObservations } from './runner-observations.mjs';
import { mountedRunner } from './mounted-runner.mjs';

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
  return defineNativeCase({
    id: unbound ? 'runner-issue-unbound' : brief ? 'runner-issue-brief' : 'runner-issue-discussion',
    presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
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
        const draft = brief || unbound
          ? 'Describe the attached image in one sentence. Do not use tools, modify files or settings, publish anything, or start implementation.'
          : 'For Discussion only, state the dominant color in the attached image in one sentence. Complete the required context reads using read-only tools before answering. Do not modify files or settings, start planning or implementation, or publish anything.';
        await hub.draft('runner', draft);
        const bytes = PNG.sync.write({ width: 1, height: 1, data: Buffer.from([31, 87, 201, 255]) });
        await hub.attachments.pasteImage('runner', { bytes, name: 'issue-probe.png', type: 'image/png' });
        await hub.wait(async () => (await hub.attachments.inventory('runner'))?.items.length === 1,
          'Runner image card did not stage');

        const before = await observe();
        const exactTarget = ({ binding_state, owner, project }) => ({ binding_state, owner, project });
        assert.deepEqual(exactTarget(before.observation.target), exactTarget(initialTarget));
        const commandAvailability = before.observation.commands.filter(c => ['/target', '/files', '/run'].includes(c.text))
          .map(({ text, enabled, disabled_reason }) => ({ text, enabled, disabled_reason }));
        const previous = new Set((before.features.results ?? []).map(r => r.id));
        const previousReferences = new Set(before.references.results.map(r => r.id));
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
          const registration = snapshot.references.results.find(r => !previousReferences.has(r.id)
            && r.operation === 'references.register' && r.state === 'registered');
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
            stage: stage?.state, registration: registration?.state, run, work,
            draftRetired, attachmentRetired,
            uncertain: attempt?.uncertain, diagnostic: origin?.detail,
            attention: before.observation.attention, execution: before.observation.execution,
            requests: receipts.map(({ operation, state, code }) => ({ operation, state, code })),
            requestedMode: origin?.requestedMode, requestedAccount: origin?.requestedAccount,
            requestedTarget: origin?.requestedTarget, activity: live };
          if (result?.state === 'outcome-unknown') throw new UnverifiedObservation('Original request outcome unknown');
          if (unbound && origin?.detail?.key === 'config.chooseTarget' && !origin.submitting) {
            assert.equal(result, undefined);
            assert.equal(registration, undefined);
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
          return !!registration && (brief ? stage?.state === 'accepted' && !!result
            && run?.initiation_status === 'started' && run.invocation_request_id === result.id
            : result?.state === 'accepted' && work?.work_id?.kind === 'issue'
              && work.started_event_id > 0 && draftRetired && attachmentRetired);
        }, 'Original IssueRun initiation or Target guidance was not observed',
        brief || unbound ? undefined : subagentCompletionMs).catch(async error => {
          const detail = await browser.execute(() => [...document.querySelectorAll('[role="status"]')]
            .map(element => element.textContent).filter(Boolean));
          error.message += ' ' + JSON.stringify({ evidence, detail });
          throw error;
        });
        assert.deepEqual(evidence.target, exactTarget(initialTarget));
        return { tab: connection.tab, session: connection.session, generation: connection.generation, ...evidence };
      } finally {
        await stopWatching(browser);
      }
    }
  });
}
