import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { accountScheduled } from './configuration.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { workSubmissions } from './runner-observations.mjs';
import { interaction, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';

const composer = '.runner-composer textarea[data-instruction]';
const marker = '.quick-grid button[name="account"] .quick-reserved';
const operation = 'session_config.confirm_reservation';

async function exercise(hub, connection, signals) {
  const { browser } = hub;
  const snapshot = () => hub.observations.snapshot(connection);
  const config = async () => (await snapshot()).observation.session_config;
  const log = path.join(signals, connection.snapshot.runnerSessionId + '.jsonl');
  const events = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
  const send = async text => {
    await hub.draft('runner', text);
    await hub.submit('runner');
  };
  const geometry = await mountedRunner(browser, 'geometry-state');
  assert.equal(geometry.usesConPty, true);
  const current = (await config()).current_account;
  const destination = { agent_id: 'codex', profile_name: 'bailesx2' };
  assert.deepEqual(current, { agent_id: 'codex', profile_name: 'bailesx' });
  await send('Hold this controlled Turn.');
  await hub.wait(async () => (await config()).account_reservation_available
    && (await events()).some(e => e.turn), 'Active Direct Turn and Account reservation window', 20000);
  const draft = 'Keep this draft.';
  await hub.draft('runner', draft);
  const layout = async () => {
    assert.equal(await browser.execute(() => document.querySelector('.runner-quick-settings')
      .nextElementSibling.matches('.runner-composer')), true);
    assert.equal(await hub.dom.state('.quick-interaction, .quick-feedback, .runner-quick-settings input, '
      + '.runner-quick-settings button:not(.quick-grid button)'), null);
  };

  async function confirm(approve) {
    const before = (await events()).length;
    const work = workSubmissions(await snapshot()).map(r => r.id);
    const prior = new Set((await snapshot()).features.results.map(r => r.id));
    const effect = async () => (await snapshot()).features.results.find(r => !prior.has(r.id) && r.operation === operation);
    await hub.dom.click('.quick-grid button[name="account"]');
    await hub.chooseQuickLabel(destination.profile_name);
    await hub.wait(async () => (await effect())?.state === 'pending-interaction', 'Pending Account interaction');
    const pending = await effect();
    const plan = await browser.execute(() => window.__wg3Observation.workSession.control.config.plan);
    assert.deepEqual(plan.desired, { account: destination });
    assert.equal(plan.plan_status, 'confirmation_required');
    assert.equal(plan.continuation.operation, operation);
    assert.equal(plan.continuation.interaction_owner, 'runner_terminal');
    const { interaction: view } = await interaction(hub, connection, { operation: 'interaction.observe' });
    assert.equal(view.state, 'active');
    assert.equal(view.kind, 'confirmation');
    assert.match(view.prompt, /bailesx2/);
    await layout();
    let prompt;
    await hub.wait(async () => (prompt = (await hub.terminal.buffer()).visible).includes('bailesx2'),
      'Destination missing from terminal');
    assert.match(prompt.replace(/\s+/g, ' '), /conversation will be released|대화가 해제됩니다/i);
    assert.match(prompt, /2\. Yes/);
    if (approve) await send('2');
    else await hub.dom.key(composer, 'Escape');
    await hub.wait(async () => (await effect())?.phase === 'completed', 'Original confirmation completion');
    const receipt = await effect();
    assert.equal(receipt.id, pending.id);
    assert.equal((await interaction(hub, connection, { operation: 'interaction.observe' })).interaction.state, 'none');
    await layout();
    const delivered = (await events()).slice(before);
    assert.deepEqual(delivered.filter(e => e.key), [{ key: approve ? 2 : 'Escape', foreground: 'target_scm_selection' }]);
    const calls = delivered.filter(e => e.action);
    assert.deepEqual(calls.map(c => c.action), ['plan', 'confirm_reservation']);
    for (const call of calls) assert.deepEqual(call.desired, plan.desired);
    assert.equal(calls[1].request, receipt.id);
    assert.equal(calls[1].plan, plan.plan_id);
    assert.equal(calls[1].revision, plan.revision);
    const after = await snapshot();
    assert.ok(!after.results.some(r => r.command === '/queue'));
    assert.deepEqual(workSubmissions(after).map(r => r.id), work);
    await hub.wait(async () => (await hub.instructionState('runner')).value === draft
      && !(await hub.dom.state(composer)).disabled, 'Draft restoration');
    assert.deepEqual((await config()).current_account, current);
    return { calls, prompt: prompt.trim(), interaction: view.interaction_id, id: receipt.id, reply: receipt.reply };
  }

  const cancelled = await confirm(false);
  assert.equal(cancelled.reply.code, 'CONFIG_CANCELLED');
  assert.equal((await config()).reserved_account ?? null, null);
  assert.equal(await hub.dom.state(marker), null);
  const approved = await confirm(true);
  assert.notEqual(cancelled.interaction, approved.interaction);
  assert.equal(approved.reply.apply_status, 'applied');
  const step = approved.reply.results.find(item => item.setting === 'account');
  assert.ok(step.run_id && step.action_id && step.reservation_changed);
  assert.deepEqual(step.reserved_account, destination);
  assert.equal(step.presentation_disposition, 'runner_published');
  assert.equal((await config()).post_run_actions.filter(row => row.run_id === step.run_id
    && row.action_id === step.action_id && row.phase === 'pending').length, 1);
  assert.deepEqual(approved.reply.current.account, current);
  await hub.wait(async () => (await config()).reserved_account?.profile_name === destination.profile_name
    && (await hub.dom.state(marker))?.rect.width > 0, 'Visible Account reservation', 10000);
  await hub.wait(async () => accountScheduled.test((await hub.terminal.buffer()).full)
    && !(await hub.dom.state('.hub-activity')).text.trim(), 'Runner reservation output and Activity clearance');
  const notices = await browser.execute(() => [...document.querySelectorAll('.runner-status-incident')]
    .map(row => row.querySelector('.runner-status-detail').textContent));
  // The scripted Direct peer cannot always establish a recoverable conversation.
  for (const notice of notices) {
    assert.match(notice, /^Workload recovery\n[^\n]+\nDIRECT_CONTINUATION_UNVERIFIED$/);
  }
  const description = await browser.execute(selector => document.querySelector(selector)
    .closest('button').getAttribute('aria-description'), marker);
  assert.match(description, /bailesx2/);
  const reserved = await hub.dom.state('.quick-grid button[name="account"]');
  assert.match(reserved.text, /bailesx$/);
  await layout();
  assert.equal((await events()).filter(e => e.turn).length, 1);
  await writeFile(path.join(signals, 'release'), '', { flag: 'wx' });
  let action;
  await hub.wait(async () => {
    const state = await config();
    action = state.post_run_actions?.find(a => a.run_id === step.run_id && a.action_id === step.action_id);
    return action?.settlement && state.current_account.profile_name === destination.profile_name
      && !state.reserved_account && !await hub.dom.state(marker);
  }, 'Account settlement');
  assert.deepEqual((await events()).filter(e => e.transition), [
    { transition: 'terminal_account_reservation', previous: current.profile_name, current: destination.profile_name },
  ]);
  assert.equal(action.run_phase, 'released');
  assert.equal(action.settlement.outcome, 'completed');
  await layout();
  const settled = await hub.dom.state('.quick-grid button[name="account"]');
  assert.match(settled.text, /bailesx2/);
  await hub.wait(async () => (await snapshot()).observation.execution.fresh_work_eligible, 'Fresh work after release');
  const releaseOutput = (await hub.terminal.buffer()).visible;
  await send('Follow-up controlled Turn.');
  await hub.wait(async () => (await events()).filter(e => e.turn).length === 2, 'Follow-up delivery', 15000);
  await hub.wait(async () => {
    const { execution } = (await snapshot()).observation;
    return execution.fresh_work_eligible && !execution.workflow_kind;
  }, 'Follow-up release', 15000);
  await hub.dom.click('.quick-grid button[name="reasoning"]');
  await hub.chooseQuickLabel('high');
  await hub.wait(async () => (await snapshot()).observation.selection.reasoning_effort === 'high', 'Reasoning change', 15000);
  const trace = await events();
  const turns = trace.filter(e => e.turn);
  assert.deepEqual(turns.map(e => e.profile), [current.profile_name, destination.profile_name]);
  assert.deepEqual(turns.map(e => e.text), ['Hold this controlled Turn.', 'Follow-up controlled Turn.']);
  assert.notEqual(turns[0].thread, turns[1].thread);
  assert.equal(trace.filter(e => e.transition).length, 1);
  const selection = (await snapshot()).observation.selection;
  assert.equal(selection.account, destination.profile_name);
  return { cancelled, approved, reserved, description, notices, action, settled, releaseOutput, selection, events: trace };
}

export function accountConsent(source) {
  let installation, producer;
  return defineNativeCase({
    id: 'account-consent', presentation: 'nonactivating',
    async ready(browser, { profile }) {
      installation = path.join(profile, 'account');
      producer = await stageProducer(source, installation, true, './account-consent-bootstrap.py');
      await readyInstalledHub(browser, installation);
    },
    run: browser => new HubActions(browser).tabs.add('runner'),
    async observe(browser) {
      const hub = new HubActions(browser);
      const signals = path.join(installation, 'signals');
      try {
        const connection = await visibleConnection(browser, installation);
        const tab = connection.tab;
        assert.equal(await mountedRunner(browser, 'retain-work-session',
          { tab, session: connection.session, generation: connection.generation }), true);
        return { producer, ...await exercise(hub, connection, signals) };
      } catch (error) {
        const failure = await readFile(path.join(signals, 'error'), 'utf8').catch(() => '');
        const terminal = await hub.terminal.buffer().catch(() => null);
        const entries = (await readdir(signals)).filter(f => f.endsWith('.jsonl'));
        const trace = await Promise.all(entries.map(f => readFile(path.join(signals, f), 'utf8')));
        throw new Error([error.stack, failure, terminal?.visible, ...trace].join('\n'));
      } finally { await stopWatching(browser); }
    },
  });
}
