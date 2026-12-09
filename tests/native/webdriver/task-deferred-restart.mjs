import assert from 'node:assert/strict';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { bindFixture, reportOnly } from './task-interrupt-resume.mjs';
import { workloadFixture } from './workload-management.mjs';

export function taskDeferredRestart(runnerRoot) {
  const fixture = workloadFixture(runnerRoot);
  let project;
  return defineNativeCase({
    id: 'task-deferred-global-restart',
    presentation: 'background',
    configuredRunnerProfile: true,
    async ready(browser) {
      if (!runnerRoot) throw new BlockedPrerequisite('Select the installed Runner with --runner-root.');
      if ((await fixture('check-settlement-notifications')).configured)
        throw new BlockedPrerequisite('Installed Runner has external Task settlement notifications configured.');
      await readyInstalledHub(browser, runnerRoot);
      project = (await fixture('notification-project')).project;
    },
    async afterOwnedExit() { if (project) return fixture('cleanup-actions'); },
    async run(browser) {
      const hub = new HubActions(browser);
      const { tabs, terminal, observations } = hub;
      try {
        const tab = await tabs.add('runner');
        const original = await visibleConnection(browser, runnerRoot);
        await tabs.rename(tab, 'Deferred Task restart');
        await hub.draft('runner', '/help');
        await hub.submit('runner');
        await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Original Runner output was unavailable');
        const history = (await terminal.buffer()).full.split('/troubleshoot').length;
        await bindFixture(browser, original, project);
        const state = () => mountedRunner(browser, 'state');
        await hub.wait(async () => {
          const current = await state();
          return current?.fresh && current.observation.run_mode === 'task-run'
            && current.observation.target.project === project && current.activity === 'idle';
        }, 'Task Run fixture Target did not become ready');
        await hub.draft('runner', reportOnly + ' After authoring the plan, run Start-Sleep -Seconds 30 once so the tester can request restart during the Task Run.');
        await hub.submit('runner');
        let active;
        await hub.wait(async () => {
          active = await state();
          if (active?.work?.terminal) throw new Error('Task settled before capture: ' + active.work.outcome);
          return active?.fresh && active.work?.state === 'active' && active.observation.execution.owned_execution_alive;
        }, 'No active Task Run to capture', subagentCompletionMs);
        const work = { tab, session: original.session, generation: original.generation,
          requestId: active.work.submission_request_id };
        assert.equal(await mountedRunner(browser, 'retain-work-session', work), true);
        const draft = 'Unsent Task Run draft';
        await hub.draft('runner', draft);
        await tabs.restartAll();
        assert.ok((await tabs.inspectRestartProgress())?.members.includes('pending'), 'The active Runner was not reserved');
        assert.equal(await observations.exited(original.session), false);
        let completion, replacement;
        await hub.wait(async () => {
          completion = await mountedRunner(browser, 'retained-work', work);
          if (completion?.terminal) assert.equal(completion.outcome, 'succeeded');
          replacement = await state();
          return completion?.terminal && replacement?.identity.session !== original.session
            && replacement?.fresh && !(await tabs.restartStatus()).presented;
        }, 'Task Run did not complete, replace its Runner and retire the pending restart', subagentCompletionMs);
        assert.equal(await observations.exited(original.session), true);
        assert.equal(replacement.identity.tab, tab);
        assert.equal(await tabs.active(), tab);
        assert.equal((await tabs.inventory()).domains.flatMap(domain => domain.tabs).find(item => item.id === tab)?.name,
          'Deferred Task restart');
        assert.equal((await hub.dom.state('textarea[data-instruction]')).value, draft);
        assert.equal((await terminal.buffer()).full.split('/troubleshoot').length, history);
        return { task: completion.work_id, original: original.session, replacement: replacement.identity.session,
          tab, pendingRetired: true, draftPreserved: true, outputPreserved: true };
      } finally { await stopWatching(browser); }
    },
  });
}
