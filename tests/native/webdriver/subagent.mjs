import assert from 'node:assert/strict';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, visibleConnection, stopWatching } from './runner-flow.mjs';

async function exerciseInputs(hub, connection, choose, snapshot) {
  for (const [role, instruction] of [
    ['design_advisor', 'Suggest one accessible text label for a Back button. Answer in one sentence.'],
    ['balance_analyst', 'In one sentence suggest how to explain diminishing returns to a player. Consultation only.'],
    ['research', 'Check the W3C WCAG quick reference for the minimum AA contrast ratio for normal text. Cite the source concisely.'],
  ]) {
    if (role !== 'design_advisor') await choose(role);
    assert.notEqual((await snapshot()).observation.target.binding_state, 'bound');
    await hub.draft('runner', instruction);
    await hub.submit('runner');
    let work;
    await hub.wait(async () => {
      const state = await mountedRunner(hub.browser, 'submission-state', { session: connection.session, instruction });
      const attempt = state?.work.find(item => item.matchesInstruction);
      if (state && !state.submitting && !attempt && state.draft === instruction) {
        throw new Error('Draft retained for ' + role + ' ' + JSON.stringify(state.detail));
      }
      if (attempt?.notSent && attempt.receiptState) throw new Error(role + ' ' + attempt.receiptState);
      work = attempt?.evidence;
      return work?.terminal && !(await snapshot()).observation.subagent_run?.active;
    }, 'Unsettled input ' + role, subagentCompletionMs);
    console.log('SUBAGENT_INPUT', role, work.outcome, work.code, work.work_id?.kind);
    assert.equal(work.work_id?.role_id, role);
    assert.equal(work.outcome, 'succeeded');
  }
}

async function exerciseHandoff(hub, choose, snapshot, project) {
  await choose('research');
  const report = '.runner-composer button.role-handoff';
  const cancel = async () => {
    await hub.wait(async () => (await hub.dom.state(report))?.disabled === false, 'Formal input unavailable');
    console.log('FORMAL_ACTION', (await hub.dom.state(report)).text);
    await hub.dom.click(report);
    let unsupported;
    await hub.wait(async () => {
      const s = await snapshot();
      const view = s.features.results.findLast(r => r.operation === 'interaction.observe')?.reply?.interaction;
      if (view?.state === 'unsupported') unsupported = view.code ?? 'unsupported';
      return unsupported || !!await hub.dom.state('.quick-interaction button');
    }, 'Handoff chooser unavailable').catch(async error => {
      const s = await snapshot();
      throw new Error(error.message + JSON.stringify({ role: s.observation.subagent_run?.role_id,
        feedback: await hub.browser.execute(() => Array.from(document.querySelectorAll('.quick-feedback, .runner-quick-settings > button'),
          node => node.innerText)), quick: await mountedRunner(hub.browser, 'quick-state'),
        commands: s.results.filter(r => r.command === '/handoff').map(r => [r.state, r.code, r.ownerStatus]),
        features: s.features.results.slice(-5).map(r => [r.operation, r.state, r.code, r.reply?.interaction?.state]) }));
    });
    if (unsupported) throw new BlockedPrerequisite('Runner /handoff ' + unsupported);
    console.log('HANDOFF_CHOOSER', (await hub.dom.state('.quick-interaction strong')).text);
    await hub.dom.click('.quick-interaction button:last-child');
    await hub.wait(async () => !(await snapshot()).observation.attention.foreground_interaction_active
      && !(await hub.dom.state('.quick-interaction')), 'Handoff cancellation did not settle');
  };
  await cancel();
  await choose('versioning');
  await hub.dom.click('.quick-grid button[name="location"]');
  await hub.chooseQuickLabel(project);
  await hub.wait(async () => (await snapshot()).observation.target.project === project, 'Missing Project');
  assert.equal((await hub.instructionState('runner')).disabled, true);
  await cancel();
}

export function subagentRun(root, id = 'subagent-run', project) {
  return defineNativeCase({ id, presentation: 'nonactivating',
    ready: browser => readyInstalledHub(browser, root),
    async run(browser) {
      const hub = new HubActions(browser);
      await hub.addRunner();
      const connection = await visibleConnection(browser, root);
      const snapshot = () => hub.observations.snapshot(connection);
      const mode = '.quick-grid button[name="mode"]';
      const option = value => '.quick-option[value="' + value + '"]';
      const ready = async selector => (await hub.dom.state(selector)) != null;
      await hub.wait(async () => (await mountedRunner(browser, 'quick-state'))?.quick, 'Quick Settings unavailable');
      await hub.dom.click(mode);
      await hub.wait(() => ready(option('subagent-run')), 'Missing Subagent Run');
      await hub.dom.click(option('subagent-run'));
      await hub.wait(() => ready(option('design_advisor')), 'Missing role options');
      const descriptions = await browser.execute(() => Array.from(document.querySelectorAll('.quick-option small'), n => n.innerText));
      assert.ok(descriptions.length && descriptions.every(Boolean));
      const design = option('design_advisor');
      const label = (await hub.dom.state(design + ' .quick-option-label')).text;
      await hub.dom.click(design);
      await hub.wait(async () => {
        const live = (await snapshot()).observation?.subagent_run;
        return live?.role_id === 'design_advisor' && (await hub.dom.state(mode)).text === label;
      }, 'Role not committed', 30000).catch(async error => {
        const s = await snapshot();
        throw new Error(error.message + JSON.stringify({ mode: s.observation.run_mode,
          role: s.observation.subagent_run?.role_id, attention: s.observation.attention,
          results: s.features.results.slice(-8).map(r => [r.operation, r.state, r.code]),
          quick: await browser.execute(() => document.querySelector('.runner-quick-settings').innerText) }));
      });
      assert.equal((await snapshot()).observation.subagent_run.invocation_id, '');
      console.log('ROLE_MENU', descriptions.length, label, await browser.execute(() => [
        document.querySelector('.quick-grid button[name="mode"]').title,
        document.querySelector('.runner-composer textarea[data-instruction]').placeholder]));
      const choose = async id => {
        await hub.dom.click(mode);
        await hub.dom.click(option('subagent-run'));
        await hub.wait(() => ready(option(id) + '[aria-disabled="false"]'), 'Role unavailable ' + id);
        const label = (await hub.dom.state(option(id) + ' .quick-option-label')).text;
        await hub.dom.click(option(id));
        await hub.wait(async () => (await snapshot()).observation.subagent_run?.role_id === id
          && (await hub.dom.state(mode)).text === label, 'Unconfirmed role ' + id);
      };
      if (id === 'subagent-input') await exerciseInputs(hub, connection, choose, snapshot);
      if (id === 'subagent-handoff') await exerciseHandoff(hub, choose, snapshot, project ?? 'AgentRunnerHub');
      return { descriptions };
    },
    async observe(browser) {
      await stopWatching(browser);
      return browser.execute(() => {
        const mode = document.querySelector('.quick-grid button[name="mode"]');
        const input = document.querySelector('.runner-composer textarea[data-instruction]');
        return { label: mode.innerText, tooltip: mode.title, guidance: input.placeholder, enabled: !input.disabled };
      });
    },
  });
}
