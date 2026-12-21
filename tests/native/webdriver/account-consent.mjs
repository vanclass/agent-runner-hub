import assert from 'node:assert/strict';
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { composerCommandRejection } from './terminal-presentation.mjs';
import { accountScheduled } from './configuration.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { workSubmissions } from './runner-observations.mjs';
import { interaction, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';

const composer = '.runner-composer textarea[data-instruction]';
const marker = '.quick-grid button[name="account"] .quick-reserved';
const operation = 'session_config.confirm_reservation';

async function exercise(hub, connection, signals, retained) {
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
  const rejection = await composerCommandRejection(hub, browser, null, 'runner', connection, '  /hub-631-unknown  ');
  const queue = ['/hub-846-unknown', '/files __hub_invalid_argument__'];
  for (const command of queue) await send(command);
  let fifo;
  await hub.wait(async () => {
    fifo = (await snapshot()).results.filter(r => queue.includes(r.command));
    return fifo.length === 2 && fifo.every(r => ['failure', 'rejected'].includes(r.state));
  }, 'Runner FIFO rejections');
  assert.deepEqual(fifo.map(r => r.command), queue);
  assert.ok(rejection.requestId < fifo[0].id && fifo[0].id < fifo[1].id);
  await send('Hold this controlled Turn.');
  await hub.wait(async () => (await config()).account_reservation_available
    && (await events()).some(e => e.turn), 'Active Direct Turn and Account reservation window', 20000);
  if (retained) {
    await hub.wait(async () => (await snapshot()).observation.auto_resume?.phase === 'retry_waiting',
      'Retained conversation waiting for capacity', 20000);
    assert.equal((await snapshot()).observation.execution.owned_execution_alive, false);
  }
  const controls = {};
  const sample = async phase => {
    const state = await config();
    const fields = await browser.execute(() => Object.fromEntries(
      [...document.querySelectorAll('.quick-grid > button')].map(b => [b.name, {
        value: b.innerText, disabled: b.disabled || b.getAttribute('aria-disabled') === 'true',
        reserved: !!b.querySelector('.quick-reserved'),
      }])));
    controls[phase] = { fields, application: state.setting_application };
    for (const field of ['account', 'provider', 'model', 'reasoning', 'fast', 'mode', 'location'])
      assert.ok(fields[field], phase + ' missing ' + field);
  };
  await sample(retained ? 'waiting' : 'active');
  const providers = [];
  const install = path.join(signals, 'install');
  for (const [agent, outcome] of [['claude', 'registered'], ['codex', 'cancelled'], ['claude', 'install']]) {
    if (outcome === 'install') await writeFile(install, '', { flag: 'wx' });
    const before = (await events()).length;
    const after = (await snapshot()).features.results.at(-1)?.id ?? 0;
    await hub.dom.click('.quick-grid button[name="provider"]');
    assert.match((await hub.dom.state('.quick-startup-note')).text, /conversation|대화/);
    await hub.chooseQuickLabel(agent === 'codex' ? 'Codex' : 'Claude');
    await hub.wait(async () => !(await hub.dom.state('.quick-popover')), 'Provider choice committed');
    let receipt;
    await hub.wait(async () => {
      receipt = (await snapshot()).features.results.find(r => r.id > after && r.operation === 'session_config.reserve_provider');
      return receipt?.phase === 'completed';
    }, 'Provider reservation receipt');
    const trace = (await events()).slice(before);
    const sent = trace.filter(e => e.destination);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].destination, agent);
    assert.equal(sent[0].expected, 'codex');
    assert.equal(sent[0].consent, trace.findLast(e => e.candidates)?.candidates[agent]);
    assert.equal(sent[0].consent.length, agent === 'codex' ? 0 : 64);
    if (outcome === 'install') {
      assert.equal(receipt.state, 'rejected');
      assert.deepEqual(receipt.reply.required_confirmations, ['install_provider_in_runner_terminal']);
      assert.ok(!(await config()).reserved_provider);
      await unlink(install);
      continue;
    }
    assert.equal(receipt.reply?.reservation_outcome, outcome, JSON.stringify(receipt));
    assert.equal(receipt.reply.current_agent_id, 'codex');
    assert.ok(!(await hub.dom.state('.runner-output-diagnostic'))?.text.includes('/provider'));
    providers.push(receipt);
    assert.ok(receipt.reply.run_id && receipt.reply.action_id);
    assert.equal(receipt.reply.provider_immediate_available, false);
    await hub.wait(async () => ((await config()).reserved_provider ?? null) === (agent === 'codex' ? null : agent)
      && !!(await hub.dom.state('.quick-grid button[name="provider"] .quick-reserved')) === (agent !== 'codex'),
    'Provider marker');
  }
  assert.ok(!(await snapshot()).results.some(r => r.command === '/provider'));
  const draft = 'Keep this draft.';
  await hub.draft('runner', draft);
  const layout = async () => {
    assert.equal(await browser.execute(() => document.querySelector('.runner-quick-settings')
      .nextElementSibling.matches('.runner-composer')), true);
    assert.equal(await hub.dom.state('.quick-interaction, .quick-feedback, .runner-quick-settings input, '
      + '.runner-quick-settings button:not(.quick-grid button)'), null);
  };

  async function confirm() {
    const before = (await events()).length;
    const work = workSubmissions(await snapshot()).map(r => r.id);
    const prior = new Set((await snapshot()).features.results.map(r => r.id));
    const effect = async () => (await snapshot()).features.results.find(r => !prior.has(r.id) && r.operation === operation);
    await hub.dom.click('.quick-grid button[name="account"]');
    assert.match((await hub.dom.state('.quick-startup-note')).text, /conversation|대화/);
    await hub.chooseQuickLabel(destination.profile_name);
    assert.equal((await snapshot()).features.sessionConfig.reservation_consent, true);
    await hub.wait(async () => (await effect())?.phase === 'completed', 'Reservation completion');
    const plan = await browser.execute(() => window.__wg3Observation.workSession.control.config.latestApplication.plan);
    assert.equal(plan.plan_status, 'confirmation_required');
    assert.deepEqual(plan.desired, { account: destination });
    assert.equal(plan.continuation.operation, operation);
    const receipt = await effect();
    assert.doesNotMatch((await hub.terminal.buffer()).full, /2\. Yes/);
    assert.equal((await interaction(hub, connection, { operation: 'interaction.observe' })).interaction.state, 'none');
    await layout();
    const delivered = (await events()).slice(before);
    assert.deepEqual(delivered.filter(e => e.key), []);
    const calls = delivered.filter(e => e.action);
    assert.deepEqual(calls.map(c => c.action), ['plan', 'confirm_reservation']);
    for (const call of calls) assert.deepEqual(call.desired, plan.desired);
    assert.equal(calls[1].request, receipt.id);
    assert.equal(calls[1].plan, plan.plan_id);
    assert.equal(calls[1].consent, plan.plan_id);
    assert.equal(calls[1].revision, plan.revision);
    const after = await snapshot();
    assert.ok(!after.results.some(r => r.command === '/queue'));
    assert.deepEqual(workSubmissions(after).map(r => r.id), work);
    await hub.wait(async () => (await hub.instructionState('runner')).value === draft
      && !(await hub.dom.state(composer)).disabled, 'Draft restoration');
    assert.deepEqual((await config()).current_account, current);
    return { calls, id: receipt.id, reply: receipt.reply };
  }

  const approved = await confirm();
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
  assert.equal(notices.filter(n => n.includes('/provider')).length, 1);
  // The scripted Direct peer cannot always establish a recoverable conversation.
  for (const notice of notices) {
    if (notice === 'CONFIG_CONFIRMATION_REQUIRED\ninstall_provider_in_runner_terminal\nOpen /provider in Runner') continue;
    assert.match(notice, /^Workload recovery\n[^\n]+\nDIRECT_CONTINUATION_UNVERIFIED$/);
  }
  const description = await browser.execute(selector => document.querySelector(selector)
    .closest('button').getAttribute('aria-description'), marker);
  assert.match(description, /bailesx2/);
  const reserved = await hub.dom.state('.quick-grid button[name="account"]');
  assert.match(reserved.text, /bailesx$/);
  await layout();
  assert.equal((await events()).filter(e => e.turn).length, 1);
  if (retained) {
    await send('/auto-resume off');
    await hub.wait(async () => (await snapshot()).observation.auto_resume?.phase === 'off', 'Monitoring stopped');
    assert.deepEqual((await config()).reserved_account, destination);
    await sample('stopped');
    assert.ok(controls.stopped.fields.account.reserved);
    // The production interactive backend receives this response through the tab's ConPTY.
    await send('/auto-resume');
    await hub.wait(async () => (await snapshot()).observation.attention.foreground_interaction_active,
      'Monitoring choices in Runner');
    assert.equal(await hub.dom.key(composer, 'Escape'), false);
    await hub.wait(async () => !(await snapshot()).observation.attention.foreground_interaction_active
      && (await events()).some(e => e.key === 'Escape'), 'Runner did not receive foreground cancellation');
    assert.equal((await snapshot()).observation.auto_resume.phase, 'off');
    assert.deepEqual((await config()).reserved_account, destination);
    await writeFile(path.join(signals, 'recover'), '', { flag: 'wx' });
    await send('/auto-resume');
    let menu;
    await hub.wait(async () => {
      menu = (await interaction(hub, connection, { operation: 'interaction.observe' })).interaction;
      return menu.state === 'active';
    }, 'Monitoring menu');
    assert.match(menu.choices[0].label, /reset|초기화|재설정/i);
    await interaction(hub, connection, { operation: 'interaction.respond', interaction_id: menu.interaction_id,
      action: 'select', choice_id: menu.choices[0].choice_id });
    await hub.wait(async () => (await events()).filter(e => e.turn).length === 2, 'Resumed Turn', 20000);
    const [original, resumed] = (await events()).filter(e => e.turn);
    assert.equal(resumed.thread, original.thread);
    assert.equal(resumed.profile, original.profile);
    assert.deepEqual((await config()).reserved_account, destination);
    assert.ok(await hub.dom.state(marker));
    await sample('resumed');
    assert.ok(controls.resumed.fields.account.reserved);
    await writeFile(path.join(signals, '../children', connection.snapshot.runnerSessionId,
      'local/profiles/codex/accounts', current.profile_name, 'fixture-turn-release'), '', { flag: 'wx' });
  } else await writeFile(path.join(signals, 'release'), '', { flag: 'wx' });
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
  await sample('released');
  assert.equal(controls.released.fields.account.reserved, false);
  if (retained) return { rejection, fifo, controls, providers, approved, reserved, description, notices, action, settled, releaseOutput, events: await events() };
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
  return { rejection, fifo, controls, providers, approved, reserved, description, notices, action, settled, releaseOutput, selection, events: trace };
}

export function accountConsent(source, retained = false) {
  let installation, producer;
  return defineNativeCase({
    id: retained ? 'retained-consent' : 'account-consent', presentation: 'nonactivating',
    async ready(browser, { profile }) {
      installation = path.join(profile, 'account');
      producer = await stageProducer(source, installation, true, './account-consent-bootstrap.py');
      if (retained) await writeFile(path.join(installation, 'signals/capacity'), '', { flag: 'wx' });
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
        return { producer, ...await exercise(hub, connection, signals, retained) };
      } catch (error) {
        const failure = await readFile(path.join(signals, 'error'), 'utf8').catch(() => '');
        const terminal = await hub.terminal.buffer().catch(() => null);
        const entries = (await readdir(signals)).filter(f => f.endsWith('.jsonl'));
        const trace = await Promise.all(entries.map(f => readFile(path.join(signals, f), 'utf8')));
        const detail = await browser.execute(() => {
          const control = window.__wg3Observation?.workSession?.control;
          return [document.querySelector('.quick-popover')?.innerText, control?.snapshot.observation?.auto_resume,
            control?.config.providersError, control?.config.error, control?.snapshot.observation?.session_config,
            document.querySelector('.runner-output-diagnostic')?.innerText];
        });
        throw new Error([error.stack, failure, terminal?.visible, JSON.stringify(detail), ...trace].join('\n'));
      } finally { await stopWatching(browser); }
    },
  });
}
