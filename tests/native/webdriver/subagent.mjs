import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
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

export async function verifyReportAdmission(root, live, report) {
  assert.equal(live.role_id, 'versioning');
  assert.equal(live.session_state, 'turn_completed');
  assert.match(live.workload_name, /^versioning_\d+$/);
  assert.match(live.invocation_id, /^[a-f0-9]{32}$/);
  const invocations = path.join(root, 'runs/workloads/subagent-run/versioning', live.workload_name, 'invocations');
  assert.deepEqual(await readdir(invocations), [live.invocation_id]);
  const turn = path.join(invocations, live.invocation_id);
  const { formal_input, invocation_id } = JSON.parse(await readFile(path.join(turn, 'turn.json'), 'utf8'));
  assert.equal(invocation_id, live.invocation_id);
  assert.equal(formal_input.original_path, report.description);
  assert.equal(path.basename(formal_input.original_path), report.label);
  const retained = await readFile(path.join(turn, 'evidence', report.label));
  assert.equal(createHash('sha256').update(retained).digest('hex'), formal_input.sha256);
  const agent = path.join(turn, 'agents/versioning', invocation_id);
  assert.deepEqual(await readdir(path.join(agent, 'attempts')), ['0']);
  const accepted = JSON.parse(await readFile(path.join(agent, 'accepted.json'), 'utf8'));
  assert.equal(accepted.original_invocation_id, invocation_id);
  assert.equal(accepted.attempt, 0);
  return formal_input.sha256;
}

async function entryReport(hub, root, project) {
  const { browser } = hub;
  await hub.selectEntrySetting('mode', 'subagent-run');
  const option = '.quick-option[value="versioning"]';
  await hub.wait(async () => !!await hub.dom.state(option), 'Missing Versioning role');
  await hub.dom.click(option);
  await hub.selectEntrySetting('location', 'project:' + project);
  assert.equal((await hub.instructionState('single-entry')).disabled, true);
  await hub.dom.click('.role-handoff');
  const connection = await visibleConnection(browser, root);
  const snapshot = () => hub.observations.snapshot(connection);
  const buttons = () => browser.execute(() => {
    const panel = document.querySelector('.quick-interaction');
    return Array.from(panel?.querySelectorAll(':scope > button') ?? [],
      button => ({ label: button.firstChild.textContent, description: button.title }));
  });
  // A nested selector can be created after the previous interaction completed.
  const refresh = async () => {
    const selector = '.runner-quick-settings > button';
    const state = await hub.dom.state(selector);
    if (state?.text === 'Refresh Runner interaction' && !state.disabled) {
      await hub.dom.click(selector);
      console.log('REPORT_SELECTOR_REFRESH');
      return true;
    }
  };
  const matches = (value, label) => value === label || value === ({
    'Next page': '다음 페이지', 'Previous page': '이전 페이지',
    'Browse with Runner FileBrowser': 'Runner FileBrowser로 찾아보기',
  })[label];
  const waitFor = async label => {
    let rows;
    let nextRefresh = Date.now() + 2000;
    await hub.wait(async () => {
      rows = await buttons();
      if (!rows.length && Date.now() >= nextRefresh && await refresh()) nextRefresh = Date.now() + 2000;
      return rows.some(row => matches(row.label, label));
    },
      'Missing report control ' + label, 60000).catch(async error => {
      const s = await snapshot();
      throw new Error(error.message + JSON.stringify({ role: s.observation.subagent_run, target: s.observation.target,
        commands: s.results.map(r => [r.command, r.state]), controls: rows.slice(-5),
        features: s.features.results.slice(-6).map(r => [r.operation, r.state, r.code]) }));
    });
    return rows;
  };
  const click = async label => {
    const index = (await waitFor(label)).findIndex(row => matches(row.label, label));
    await hub.dom.click('.quick-interaction > button:nth-of-type(' + (index + 1) + ')');
  };
  const first = await waitFor('Next page');
  const before = (await snapshot()).observation;
  assert.equal(before.subagent_run.role_id, 'versioning');
  assert.equal(before.target.project, project);
  assert.equal(before.subagent_run.invocation_id, '');
  await click('Next page');
  const second = await waitFor('Previous page');
  const report = second.find(row => /^report_\d+\.md$/.test(row.label) && !first.some(r => r.label === row.label));
  assert.ok(report);
  await click('Previous page');
  await waitFor(first[0].label);
  await click('Browse with Runner FileBrowser');
  await waitFor('Back');
  assert.ok(!(await buttons()).some(r => matches(r.label, 'Browse with Runner FileBrowser')));
  console.log('REPORT_BROWSER', (await buttons()).length);
  await click('Back');
  await waitFor('Browse with Runner FileBrowser');
  console.log('REPORT_BACK', (await buttons()).length);
  await click('Cancel');
  await hub.wait(async () => !(await snapshot()).observation.attention.foreground_interaction_active
    && !(await hub.dom.state('.quick-interaction')), 'Cancellation did not settle');
  assert.equal((await snapshot()).observation.subagent_run.invocation_id, '');
  await hub.wait(async () => (await hub.dom.state('.role-handoff'))?.disabled === false, 'Picker unavailable');
  console.log('REPORT_CANCELLED');
  await hub.dom.click('.role-handoff');
  await click('Next page');
  await waitFor('Previous page');
  console.log('REPORT_PAGE_TWO', first.length, second.length, report);
  await click(report.label);
  let live;
  await hub.wait(async () => {
    live = (await snapshot()).observation.subagent_run;
    return live?.invocation_id && !live.active;
  }, 'Report admission unsettled', subagentCompletionMs);
  console.log('REPORT_EXECUTION', live);
  const digest = await verifyReportAdmission(root, live, report);
  console.log('REPORT_RETAINED', digest);
  return { report, live, digest };
}
export function subagentRun(root, id = 'subagent-run', project) {
  return defineNativeCase({ id, presentation: 'nonactivating',
    ready: browser => readyInstalledHub(browser, root),
    async run(browser) {
      const hub = new HubActions(browser);
      if (id === 'single-entry-report') return entryReport(hub, root, project ?? 'AgentRunnerHub');
      if (id === 'single-entry-role') {
        await hub.selectEntrySetting('mode', 'subagent-run');
        const design = '.quick-option[value="design_advisor"]';
        await hub.wait(async () => !!await hub.dom.state(design), 'Missing standby role catalog');
        await hub.dom.click(design);
        const instruction = 'Suggest a short accessible label for a Back button in one sentence.';
        await hub.draft('single-entry', instruction);
        await hub.submit('single-entry');
        const connection = await visibleConnection(browser, root);
        const snapshot = () => hub.observations.snapshot(connection);
        let work;
        await hub.wait(async () => {
          const live = (await snapshot()).observation?.subagent_run;
          const state = await mountedRunner(browser, 'submission-state', { session: connection.session, instruction });
          const attempts = state?.work.filter(item => item.matchesInstruction);
          if (attempts?.length) {
            assert.equal(attempts.length, 1);
            work = attempts[0].evidence;
          }
          return work?.terminal && live?.role_id === 'design_advisor' && !live.active;
        }, 'Single Entry dialogue did not settle', subagentCompletionMs);
        assert.equal(work.work_id.role_id, 'design_advisor');
        assert.equal(work.outcome, 'succeeded');
        console.log('SINGLE_ENTRY_ROLE', work.work_id, work.outcome);
        return { work: work.work_id };
      }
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
