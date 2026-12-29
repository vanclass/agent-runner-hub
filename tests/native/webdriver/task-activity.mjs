import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { settlementMs } from '../../../tools/native-probe/limits.mjs';
import { interaction, readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { observeConnection } from './runner-observations.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { interruptTask } from './task-interrupt-resume.mjs';

const goal = 'Target\n- Owner: Workspace\n- Project: agent-workspace\n\nGoal\n- Exercise the controlled Task.';

async function verifySupervision(hub, connection, read, directory) {
  const { browser } = hub;
  const capture = name => browser.saveScreenshot(path.join(directory, name + '.png'));
  const action = name => '.hub-context-menu [data-context-item="' + name + '"]';
  const enabled = async name => (await hub.dom.state(action(name)))?.disabled === false;
  const marker = async expected => (await mountedRunner(browser, 'state')).sidebar === expected;
  await hub.wait(() => marker('recovery'), 'Missing recovery marker');
  const before = await read();
  assert.equal(before.activity, 'suspended');
  assert.equal(before.observation.execution.lifecycle_state, 'VALIDATING');
  assert.equal(before.observation.execution.task_phase_active, false);
  assert.equal(before.observation.execution.owned_execution_alive, false);
  await capture('supervised');
  await hub.tabs.openMenu(connection.tab);
  await hub.wait(() => enabled('detach'), 'Supervised detach unavailable');
  assert.ok(await enabled('resume'));
  assert.ok(await enabled('finalize'));
  await capture('supervised-actions');
  await interruptAndReconcile(hub, connection, read, capture, action, enabled);
  await hub.wait(() => marker('idle'), 'Missing idle after reconciliation');
  await capture('reconciled');
  await hub.tabs.openMenu(connection.tab);
  try { await hub.wait(() => enabled('recoverLast'), 'Missing recovery'); }
  catch (error) {
    await capture('missing-recovery');
    const receipts = (await read()).features.results.filter(r => r.feature === 'recovery')
      .map(({ operation, state, code, reply }) => [operation, state, code, reply?.eligibility,
        reply?.disposition, reply?.ownership, reply?.terminal]);
    throw new Error(JSON.stringify(receipts), { cause: error });
  }
  await capture('recover-menu');
  await hub.dom.click(action('recoverLast'));
  await hub.wait(() => marker('suspended'), 'Missing recovered suspension');
  await capture('recovered');
  return { directory, execution: before.observation.execution, recovered: (await read()).activity };
}
async function backgroundTask(hub, original, root, host, directory) {
  const { browser } = hub;
  await hub.addRunner();
  const peer = await visibleConnection(browser, root);
  assert.notEqual(peer.session, original.session);
  await hub.draft('runner', goal);
  await hub.submit('runner');
  const row = await hub.tabs.rowSelector(original.tab);
  const samples = [];
  for (const action of [null, 'interrupt', 'resume']) {
    if (action) {
      await hub.tabs.openMenu(original.tab);
      const item = '.hub-context-menu [data-context-item="' + action + '"]';
      await hub.wait(() => hub.dom.state(item), 'Unavailable background ' + action);
      await hub.dom.click(item);
      if (action === 'interrupt') {
        const confirm = '.tab-close-dialog[open] .tab-close-confirm';
        await hub.wait(() => hub.dom.state(confirm), 'Missing interrupt confirmation');
        await hub.dom.click(confirm);
      }
    }
    const expected = action === 'interrupt' ? 'suspended' : 'running';
    await hub.wait(async () => (await observeConnection(browser, original)).activity === expected
      && (await observeConnection(browser, peer)).activity === 'running'
      && !!await hub.dom.state(row + ' .status-dot.' + expected)
      && !!await hub.dom.state('.runner-row.active .status-dot.running'), 'Incorrect pair ' + expected);
    assert.equal(await hub.activeRunner(), peer.tab);
    samples.push({ expected, sessions: await host.activity(), tray: await host.tray() });
    await browser.saveScreenshot(path.join(directory, 'pair-' + (action ?? 'active') + '.png'));
  }
  return samples;
}

async function interruptAndReconcile(hub, connection, read, capture, action, enabled) {
  const confirm = '.tab-close-dialog[open] .tab-close-confirm';
  for (const stage of ['detach', 'reconcile']) {
    await hub.dom.click(action('detach'));
    await hub.wait(() => hub.dom.state(confirm), 'Missing confirmation');
    await capture(stage);
    if (stage === 'reconcile') assert.match((await hub.dom.state(confirm)).text, /Reconcile/);
    await hub.dom.click(confirm);
    if (stage === 'detach') {
      await hub.wait(async () => (await read()).features.results.some(r =>
        r.operation === 'workload.detach' && r.state === 'outcome-unknown'), 'Missing interrupted release');
      await hub.tabs.openMenu(connection.tab);
      try { await hub.wait(() => enabled('detach'), 'Missing reconciliation'); }
      catch (error) {
        await capture('blocked');
        const status = await hub.dom.state(action('detach'));
        const receipts = (await read()).features.results.filter(r => r.feature === 'workload_detach')
          .map(r => [r.operation, r.state, r.code, r.reply?.available, r.reply?.outcome_unknown]);
        throw new Error(JSON.stringify([status?.text, receipts]), { cause: error });
      }
      await capture('uncertain');
    }
  }
}

async function verifyLiveFrames(hub, send, visible) {
  await hub.browser.execute(() => {
    const rows = document.querySelector('.terminal-host .xterm-rows');
    const frames = window.liveFrames = [];
    const observer = new MutationObserver(() => {
      const text = rows.innerText.replaceAll('\u00a0', ' ');
      const frame = text.match(/Working (\d+)/)?.[1];
      if (frame && rows.checkVisibility({ visibilityProperty: true }) && frames.at(-1) !== frame) frames.push(frame);
      if (text.includes('animate')) observer.disconnect();
    });
    observer.observe(rows, { subtree: true, childList: true, characterData: true });
  });
  await send('animate');
  await hub.wait(() => visible('animate'), 'Missing animated output');
  const frames = await hub.browser.execute(() => window.liveFrames);
  assert.ok(frames.length > 1, JSON.stringify(frames));
  await send('next-command');
  await hub.wait(() => visible('next-command'), 'Missing subsequent command output');
}

export function taskActivity(source, id = 'task-activity') {
  const supervised = id === 'task-supervision';
  const incident = id === 'task-interrupted-recovery';
  const resubmission = id === 'task-reference-resubmission';
  const routing = resubmission || incident || id === 'task-instruction-routing';
  let root, producer, host;
  const signal = name => fs.writeFile(path.join(root, 'signals', name), '');
  return defineNativeCase({
    id, presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      root = path.join(profile, 'activity');
      producer = await stageProducer(source, root, true, './task-recovery-bootstrap.py');
      await signal('availability');
      await signal('activity');
      if (routing) {
        if (incident) await signal('incident');
        if (resubmission) await signal('resubmission');
        await signal('cold-task');
        await signal('routing');
      }
      if (supervised) await signal('supervised');
      if (id === 'task-control-fault' || id === 'task-live-output') await signal('control-fault');
      if (id === 'task-live-output') await signal('live-output');
      if (id === 'task-cleanup-failure') await signal('cleanup-failure');
      if (id === 'task-detach-recover') await signal('adoption');
      await readyInstalledHub(browser, root);
    },
    async run(browser, view) {
      host = view;
      return { revision: producer.revision, archive: producer.archiveSha256 };
    },
    async observe(browser, _snapshot, mark) {
      const hub = new HubActions(browser);
      const directory = await fs.mkdtemp(path.resolve('temp/native-probe/activity-'));
      console.log('Activity captures', directory);
      const samples = [];
      const submit = async text => {
        await hub.draft('runner', text);
        await hub.submit('runner');
      };
      try {
        if (routing) {
          await hub.draft('single-entry', 'Single Entry\nedit');
          assert.ok((await hub.instructionState('single-entry')).rect.height > 0);
          await hub.dom.key('textarea[data-instruction]', 'z', { ctrlKey: true });
          assert.equal((await hub.instructionState('single-entry')).value, '');
          await hub.dom.key('textarea[data-instruction]', 'y', { ctrlKey: true });
          assert.equal((await hub.instructionState('single-entry')).value, 'Single Entry\nedit');
          assert.ok(!await browser.execute(() => document.querySelector('.composer-area').innerText.includes('Restore failed draft')));
          await browser.saveScreenshot(path.join(directory, 'entry.png'));
          await hub.draft('single-entry', '');
        }
        await hub.addRunner();
        const connection = await visibleConnection(browser, root);
        if (id === 'task-duplicate' || id === 'task-duplicate-unreadable') {
          const unreadable = id === 'task-duplicate-unreadable';
          if (unreadable) await signal('unreadable-target');
          const { tabs, dom, observations } = hub;
          const snapshot = c => observations.snapshot(c);
          const sourceState = await snapshot(connection);
          assert.equal(sourceState.observation.target.owner, 'Workspace');
          const sourceLabel = (await hub.field('target')).text;
          assert.ok(sourceLabel);
          await signal('destination-project');
          await tabs.openMenu(connection.tab);
          await dom.click('.hub-context-menu [data-context-item="duplicate"]');
          await hub.wait(async () => !!await tabs.active() && await tabs.active() !== connection.tab, 'Missing copy');
          const created = await visibleConnection(browser, root);
          assert.notEqual(connection.session, created.session);
          await hub.wait(async () => (await mountedRunner(browser, 'state')).assignmentAvailable, 'Copy did not settle');
          const destination = await snapshot(created);
          const failures = await browser.execute(() => document.body.innerText.split('\n')
            .filter(text => /Could not copy|CONFIG_RECEIPT_UNVERIFIED|복사 실패/.test(text)));
          const receipts = await mountedRunner(browser, 'config-trace', created.session);
          console.log('Duplicate', JSON.stringify({ failures, receipts }));
          const picks = ({ observation: o }) => [o.run_mode, o.target, o.selection.agent_id,
            o.session_config?.current_account, o.selection.model_selection, o.selection.next_service_tier];
          assert.deepEqual(picks(destination), picks(sourceState));
          const targetLabel = (await hub.field('target')).text;
          console.log('Rendered targets', { sourceLabel, targetLabel });
          assert.equal(receipts.filter(r => r.operation === 'session_config.apply').length, 1);
          assert.ok(receipts.some(r => r.fromTarget === 'project:alpha' && r.target === 'workspace'));
          const apply = receipts.find(r => r.operation === 'session_config.apply');
          if (unreadable) {
            assert.equal(apply.state, 'outcome-unknown');
            assert.equal(apply.code, 'CONFIG_RECEIPT_UNVERIFIED');
            assert.match(apply.decode, /results\[0\].committed.target/);
            assert.ok(receipts.some(r => r.id > apply.id && r.operation === 'session_config.inspect'
              && r.state === 'accepted' && r.target === 'workspace'));
          } else assert.equal(apply.apply, 'applied');
          assert.ok(!destination.features.results.some(r => r.operation === 'work.submit'));
          await submit(goal);
          try {
            await hub.wait(async () => {
              const state = await mountedRunner(browser, 'state');
              return state.identity.session === created.session && state.activity === 'running'
                && state.observation.execution.owned_execution_alive;
            }, 'Duplicated Runner did not execute work');
          } finally {
            await signal('release');
          }
          await hub.wait(async () => (await mountedRunner(browser, 'state')).activity === 'idle',
            'Duplicated Runner did not settle', settlementMs);
          assert.deepEqual(picks(await snapshot(connection)), picks(sourceState));
          console.log('Work executed and settled on copy');
          assert.equal(targetLabel, sourceLabel);
          assert.deepEqual(failures, []);
          return { receipts, failures, targetLabel, settings: picks(destination), executed: true };
        }
        const read = () => observeConnection(browser, connection);
        const watchActivity = () => browser.execute(() => {
          const row = document.querySelector('.runner-row.active');
          const states = [];
          const observer = new MutationObserver(records => {
            for (const record of records) {
              if (record.target.matches('.status-dot')) states.push(record.oldValue);
            }
            states.push(row.querySelector('.status-dot')?.className);
          });
          observer.observe(row, { attributes: true, attributeFilter: ['class'], attributeOldValue: true,
            childList: true, subtree: true });
          window.__wg3Observation.finishActivityWatch = () => {
            observer.disconnect();
            return states;
          };
        });
        const capture = async expected => {
          let native, current;
          await hub.wait(async () => {
            native = await read();
            current = await mountedRunner(browser, 'state');
            return native.activity === expected && native.observationCurrent && current?.sidebar === expected
              && current.serial === native.observationSerial && current.activity === expected
              && (expected !== 'running' || native.observation.execution.owned_execution_alive);
          }, 'Missing displayed ' + expected);
          const icon = await browser.execute(() => {
            const node = document.querySelector('.runner-row.active .status-dot');
            return { label: node.getAttribute('aria-label'), color: getComputedStyle(node).color,
              displayed: node.checkVisibility({ visibilityProperty: true }) };
          });
          assert.ok(icon.displayed && icon.label);
          if (expected !== 'idle') assert.equal(icon.color, expected === 'running'
            ? 'rgb(59, 130, 246)' : 'rgb(245, 158, 11)');
          assert.equal(current.identity.session, connection.session);
          assert.equal(current.generation, native.presentationGeneration);
          const log = path.join(root, 'signals', native.runnerSessionId + '.jsonl');
          const events = (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
          const published = events.at(-1);
          const inventory = (await host.activity()).find(row => row.id === connection.session);
          assert.equal(inventory?.activity, expected);
          assert.equal(published.activity, expected);
          assert.equal(icon.label, { idle: 'Verified idle', running: 'Running', suspended: 'Suspended' }[expected]);
          samples.push({ published, inventory, ...current.identity, generation: current.generation, runner: native.runnerSessionId,
            subscription: native.subscription, serial: current.serial, activity: native.activity, icon,
            execution: native.observation.execution,
            work: current.work?.observation_id, tray: await host.tray() });
          console.log('Activity', expected, current.serial, icon);
          await browser.saveScreenshot(path.join(directory, samples.length + '-' + expected + '.png'));
        };
        if (supervised) return await verifySupervision(hub, connection, read, directory);
        if (routing) {
          const initial = await read();
          assert.ok(initial.observationCurrent && initial.observation.execution.fresh_work_eligible);
          assert.equal((await mountedRunner(browser, 'state')).sidebar, 'idle');
          const pages = () => mountedRunner(browser, 'page-status');
          const cursor = async () => {
            const { high, subscriber, generation, serial } = (await host.activity()).find(row => row.id === connection.session);
            const { selected, selectedKey, liveKey, count, viewport, batch } = await pages();
            return { high, subscriber, generation, serial, selected, selectedKey, liveKey, count, viewport, batch };
          };
          const visible = pattern => browser.execute(source => [...document.querySelectorAll('.terminal-host .xterm-rows')]
            .some(node => node.checkVisibility({ visibilityProperty: true }) && new RegExp(source, 'i').test(node.innerText)), pattern);
          await signal(initial.runnerSessionId);
          await hub.wait(async () => (await pages()).count === 2 && await visible('body 2'), 'Missing completed pages');
          await hub.wait(async () => (await pages()).records.every(row => row[1]), 'Pages did not settle');
          const before = await cursor();
          console.log('Completed pages', before);
          if (resubmission) {
            assert.equal(initial.observation.target.binding_state, 'unset');
            const image = path.join(root, 'signals', 'registration.png');
            await fs.writeFile(image, PNG.sync.write({ width: 32, height: 32,
              data: Buffer.alloc(32 * 32 * 4, Buffer.from([0, 0, 255, 255])) }), { flag: 'wx' });
            assert.ok(await hub.attachments.stageFixturePaths('runner', [image]));
          }
          await signal('hold-output');
          await submit('Context before Target\n' + goal);
          await hub.wait(async () => (await mountedRunner(browser, 'state')).work?.code === 'TARGET_REQUIRED',
            'Expected the prefixed Target rejection');
          const rejected = (await mountedRunner(browser, 'state')).work;
          const registrations = (await read()).references.results.filter(r => r.operation === 'references.register');
          if (resubmission) {
            assert.equal(registrations.length, 1);
            assert.equal(registrations[0].state, 'registered');
            assert.equal(registrations[0].reference.display_name, 'registration.png');
            assert.equal((await hub.attachments.inventory('runner')).items.length, 0);
          }
          assert.equal(rejected.started_event_id, 0);
          assert.equal(rejected.admission, 'rejected');
          assert.equal(rejected.presentation_disposition, 'runner_published');
          const atGate = name => fs.access(path.join(root, 'signals', name)).then(() => true, () => false);
          await hub.wait(() => atGate('writer-entered'), 'No delayed output');
          const delayed = await cursor();
          console.log('Writer held', delayed, rejected.presentation_disposition);
          assert.equal(delayed.high, before.high);
          assert.equal(delayed.selectedKey, before.liveKey);
          assert.ok(await browser.execute(() => {
            return !document.querySelector('.runner-output-status, .runner-output-diagnostic');
          }));
          await browser.saveScreenshot(path.join(directory, 'rejected.png'));
          assert.ok(!await browser.execute(() => document.querySelector('.runner-composer').innerText.includes('Restore failed draft')));
          assert.equal((await hub.instructionState('runner')).value, '');
          await hub.dom.key('.runner-composer textarea', 'z', { ctrlKey: true });
          assert.equal((await hub.instructionState('runner')).value, 'Context before Target\n' + goal);
          await hub.dom.key('.runner-composer textarea', 'y', { ctrlKey: true });
          assert.equal((await hub.instructionState('runner')).value, '');
          await mountedRunner(browser, 'hold-parser');
          await signal('publish-output');
          await hub.wait(() => mountedRunner(browser, 'parser-held'), 'No pending parse');
          const parsing = await cursor();
          console.log('Parser held', parsing);
          assert.ok(parsing.high > delayed.high && parsing.subscriber.sent > parsing.subscriber.acknowledged);
          await mountedRunner(browser, 'release-parser');
          await hub.wait(async () => {
            const now = await cursor();
            return now.subscriber.acknowledged === now.high && now.high >= parsing.high;
          }, 'Parser did not drain');
          await hub.wait(() => visible('TARGET_REQUIRED'), 'Rejection was not rendered after publication');
          assert.equal((await cursor()).selectedKey, before.liveKey);
          await browser.saveScreenshot(path.join(directory, 'published.png'));
          if (resubmission) {
            await hub.edit('target', { binding_state: 'bound', owner: 'Workspace', project: '' });
            await hub.wait(async () => (await read()).observation.target.owner === 'Workspace', 'Target was not applied');
            await signal('bind');
            // Runner requires a leading Target even after quick settings bind the session.
            const instruction = goal;
            await submit(instruction);
            await hub.wait(async () => {
              const { work } = await mountedRunner(browser, 'state');
              if (await atGate('error') || work?.admission === 'rejected'
                && work.submission_request_id !== rejected.submission_request_id) return true;
              return work?.started_event_id > 0 && await atGate('images.json') && await atGate('consumed.json');
            }, 'Missing provider input', settlementMs);
            const active = await read();
            assert.deepEqual(active.references.results.map(r => r.operation), ['references.register']);
            const evidence = async name => JSON.parse(await fs.readFile(path.join(root, 'signals', name), 'utf8'));
            if (await atGate('error')) throw Error((await fs.readFile(path.join(root, 'signals/error'), 'utf8')).slice(0, 1800));
            const consumed = await evidence('consumed.json');
            assert.deepEqual(consumed, { consumed: [registrations[0].reference.reference_id], remaining: [] });
            assert.deepEqual((await evidence('images.json')).images, [true]);
            const trace = await mountedRunner(browser, 'submission-state', { session: connection.session, instruction });
            assert.deepEqual(trace.work.map(w => w.matchesInstruction), [false, true]);
            assert.equal(trace.work[1].evidence.admission, 'admitted');
            assert.ok(trace.work[1].evidence.started_event_id > 0);
            console.log('Consumed image', consumed);
            return { rejection: rejected.code, consumed, start: trace.work[1].evidence.started_event_id };
          }
          if (incident) await signal('stall');
          await submit(goal);
          await hub.wait(() => atGate('binding'), 'No held admission');
          const pending = await mountedRunner(browser, 'state');
          const admission = await cursor();
          console.log('Held admission', admission, pending.work?.state, pending.work?.owner,
            pending.observation?.execution.work_blocker, pending.sidebar);
          await hub.wait(async () => {
            const state = await mountedRunner(browser, 'state');
            return state.work?.state === 'instruction_admitted' || state.observation?.execution.work_blocker === 'admission';
          }, 'No matching Work receipt or observation during admission');
          const held = await mountedRunner(browser, 'state');
          console.log('Before retries', held.work?.state, held.work?.owner, held.work?.submission_request_id,
            held.observation?.execution.work_blocker, held.sidebar);
          assert.equal(await browser.execute(() => document.querySelector('.runner-output-status') === null
            && !document.querySelector('.hub-activity')?.innerText.includes('Preparing work')), true);
          await browser.saveScreenshot(path.join(directory, 'preparing.png'));
          const unrelated = path.join(root, 'signals', 'draft.txt');
          await fs.writeFile(unrelated, 'Independent draft');
          assert.ok(await hub.attachments.stageFixturePaths('runner', [unrelated]));
          const additional = ['First additional instruction', 'Second additional instruction'];
          const attempts = instruction => mountedRunner(browser, 'submission-state', { session: connection.session, instruction });
          for (const [index, text] of additional.entries()) {
            await submit(text);
            assert.equal((await hub.instructionState('runner')).value, '');
            await hub.wait(async () => (await attempts(text)).work[index + 2]?.requestId,
              'Missing ordered dispatch ' + text).catch(async error => {
              error.message += JSON.stringify(await attempts(text));
              throw error;
            });
            assert.equal((await attempts(text)).work[index + 2].matchesInstruction, true);
            assert.equal((await hub.attachments.inventory('runner')).items.length, 1);
          }
          const dispatched = (await attempts(goal)).work;
          console.log('Held dispatch', dispatched.map(w => [w.requestId, w.evidence?.state, w.evidence?.code]));
          assert.equal(new Set(dispatched.map(w => w.requestId)).size, 4);
          await signal('bind');
          const outcomes = async () => {
            const trace = await attempts(goal);
            for (const { requestId, evidence, uncertain } of trace.work.slice(2)) {
              console.log('Additional input', requestId, evidence);
              assert.equal(uncertain, false);
              assert.equal(evidence.submission_request_id, requestId);
              assert.equal(evidence.terminal, true);
              assert.equal(evidence.started_event_id, 0);
              assert.equal(evidence.admission, 'rejected');
              assert.ok(evidence.code);
            }
            assert.equal(await browser.execute(() => [...document.querySelectorAll('.runner-status-header')]
              .some(node => node.innerText.includes('awaiting admission'))), false);
            assert.deepEqual(trace.work.map(w => w.requestId), dispatched.map(w => w.requestId));
            assert.deepEqual(trace.work.map(w => w.matchesInstruction), [false, true, false, false]);
            assert.deepEqual((await read()).references.results.map(r => r.operation), []);
            assert.equal((await hub.instructionState('runner')).value, '');
            assert.equal((await hub.attachments.inventory('runner')).items[0]?.path, unrelated);
            return trace.work.slice(2).map(w => w.evidence);
          };
          if (incident) {
            await hub.wait(async () => await atGate('prepared') || await atGate('error') || await atGate('waiting.json'),
              'No preparation gate', settlementMs);
            assert.ok(await atGate('prepared'), 'Expected a materialized Task awaiting delivery');
            await hub.wait(() => atGate('stalled'), 'Writer was not held');
            const results = await outcomes();
            console.log('Before interrupt', await cursor());
            await submit('/interrupt');
            await hub.wait(async () => await atGate('waiting.json') || await atGate('error'),
              'Missing suspended state');
            const suspended = await read();
            const interrupts = suspended.results.filter(r => r.command === '/interrupt');
            console.log('Interrupted', interrupts.map(r => [r.id, r.state, r.code]), suspended.activity);
            assert.equal(interrupts.length, 1);
            assert.ok(await atGate('cancelled'));
            await hub.wait(async () => (await read()).observation?.execution.lifecycle_state === 'TASK_SUSPENDED'
              && (await mountedRunner(browser, 'state')).sidebar === 'suspended', 'Suspension not observed');
            const paused = JSON.parse(await fs.readFile(path.join(root, 'signals/waiting.json')));
            assert.deepEqual(paused.executions, []);
            await hub.wait(async () => (await pages()).target?.task_workload_id === paused.workload,
              'Paused workload was not bound to the tab');
            console.log('Paused target', paused, (await pages()).target);
            await browser.saveScreenshot(path.join(directory, 'interrupted.png'));
            await hub.draft('runner', goal);
            await signal('restart');
            await hub.tabs.openMenu(connection.tab);
            await hub.dom.click('.hub-context-menu [data-context-item="ready"]');
            await hub.wait(() => hub.observations.exited(connection.session), 'Original process did not exit');
            await hub.wait(async () => !(await hub.tabs.restartStatus()).pending, 'Restart did not settle', settlementMs);
            const after = await visibleConnection(browser, root);
            assert.equal(after.tab, connection.tab);
            assert.notEqual(after.session, connection.session);
            await hub.wait(async () => await atGate('error') || await atGate('recovery.json'), 'Recovery receipt missing');
            const receipt = JSON.parse(await fs.readFile(path.join(root, 'signals/recovery.json')));
            console.log('Recovery decision', receipt, await pages());
            assert.equal(receipt.reference.task_workload_id, paused.workload);
            assert.equal(receipt.recovery_status, 'recovered');
            assert.equal(receipt.historical_replay.reason, 'no_committed_output');
            await hub.wait(async () => await atGate('recovered.json') || await atGate('error'),
              'Missing paused recovery');
            const recovered = JSON.parse(await fs.readFile(path.join(root, 'signals/recovered.json')));
            assert.equal(recovered.workload, paused.workload);
            assert.deepEqual(recovered.executions, []);
            await hub.wait(async () => (await observeConnection(browser, after)).observation?.execution.lifecycle_state
              === 'TASK_SUSPENDED' && (await pages()).target?.task_workload_id === paused.workload,
            'Recovered suspension not observed');
            const snapshot = await observeConnection(browser, after);
            assert.equal(snapshot.runnerSessionId, receipt.session);
            assert.equal(snapshot.observation.execution.owned_execution_alive, false);
            assert.ok(!snapshot.features.results.some(r => r.operation === 'work.submit'));
            assert.ok(!snapshot.references.results.some(r => r.operation === 'references.register'));
            assert.ok(!snapshot.results.some(r => r.command === '/resume'));
            await hub.wait(() => browser.execute(() => [...document.querySelectorAll('.runner-status-header')]
              .some(el => el.checkVisibility() && el.innerText.includes('Work recovered')
                && el.innerText.includes('No earlier terminal output'))), 'Missing recovery feedback');
            assert.equal((await hub.instructionState('runner')).value, goal);
            await hub.dom.key('.runner-composer textarea', 'z', { ctrlKey: true });
            assert.equal((await hub.instructionState('runner')).value, goal);
            const final = await pages();
            assert.equal(final.count, 3);
            assert.equal(final.occurrences.length, 2);
            assert.equal(final.occurrences[1][0], before.liveKey);
            assert.equal(final.selected, 0);
            assert.equal(final.recovered, 'recovered');
            assert.equal(final.replay, 'empty');
            assert.equal(final.target.task_workload_id, paused.workload);
            assert.equal(await browser.execute(() => [...document.querySelectorAll('.runner-status-header')]
              .some(node => node.innerText.includes('awaiting admission'))), false);
            await browser.saveScreenshot(path.join(directory, 'recovered.png'));
            assert.equal((await hub.instructionState('runner')).value, goal);
            return { directory, paused, recovered, admission, results, final };
          }
          await hub.wait(async () => {
            const current = await mountedRunner(browser, 'state');
            return current.sidebar === 'running' && current.observation?.execution.owned_execution_alive
              && current.work?.admission === 'admitted' && current.work.started_event_id > 0;
          }, 'Missing corrected Task execution', settlementMs);
          await hub.wait(async () => (await pages()).count === 3 && await visible('Task preparation'),
            'Missing preparation on fresh occurrence');
          let active = await read();
          if (!active.observationCurrent) {
            console.log('Requesting current execution observation', active.observationSerial);
            assert.ok(await mountedRunner(browser, 'refresh-control', connection.session));
          }
          await hub.wait(async () => {
            active = await read();
            return active.observationCurrent && active.observation?.execution.owned_execution_alive
              && (await mountedRunner(browser, 'state')).fresh;
          }, 'Waiting for current native and mounted execution evidence');
          const executing = await cursor();
          console.log('Executing', executing, active.references.results.map(r => [r.operation, r.state]));
          assert.equal(executing.liveKey, admission.liveKey);
          assert.equal(executing.selected, 0);
          assert.equal(executing.selectedKey, executing.liveKey);
          assert.notEqual(executing.liveKey, before.liveKey);
          assert.equal(executing.subscriber.epoch, before.subscriber.epoch);
          assert.deepEqual(active.references.results.map(r => r.operation), []);
          assert.equal(executing.viewport[0], executing.viewport[1]);
          const results = await outcomes();
          await browser.saveScreenshot(path.join(directory, 'executing.png'));
          const trace = await mountedRunner(browser, 'submission-state', { session: connection.session, instruction: goal });
          assert.equal(trace.work[1].evidence.admission, 'admitted');
          assert.ok(trace.work[1].evidence.started_event_id > 0);
          const tooltip = await browser.execute(() => document.querySelector('.runner-row.active .status-dot').title);
          assert.match(tooltip, /Executing work/);
          assert.equal(new Set(trace.work.map(w => w.requestId)).size, 4);
          return { directory, tooltip, before, delayed, parsing, admission, executing, results,
            requests: trace.work.map(w => w.requestId), rejection: rejected.code,
            references: active.references.results.map(r => [r.operation, r.state]), start: trace.work[1].evidence.started_event_id };
        }
        mark('task-submit');
        await submit(goal);
        if (id === 'task-control-fault' || id === 'task-menu-resume') {
          // Both probes need an executing Turn. Preparation can itself publish Running.
          await hub.wait(async () => {
            const { work } = await mountedRunner(browser, 'state');
            return work?.admission === 'admitted' && work.started_event_id > 0;
          }, 'Missing admitted Task execution', settlementMs);
          mark('execution-started');
        }
        await capture('running');
        mark('task-running');
        if (id === 'task-menu-resume') {
          await interruptTask(hub, read);
          await capture('suspended');
          await hub.tabs.openMenu(connection.tab);
          const resume = '.hub-context-menu [data-context-item="resume"]';
          await hub.wait(async () => (await hub.dom.state(resume))?.disabled === false, 'Resume unavailable');
          await hub.dom.click(resume);
          await capture('running');
          assert.equal(samples[2].published.workload, samples[1].published.workload);
          await interruptTask(hub, read);
          await capture('suspended');
          return { directory, samples };
        }
        if (id === 'task-live-output') {
          const marker = path.join(root, 'signals', 'output-' + samples[0].runner);
          const send = async token => {
            await fs.writeFile(marker + '.pending', token, { flag: 'wx' });
            await fs.rename(marker + '.pending', marker);
          };
          const visible = text => browser.execute(text => {
            const rows = document.querySelector('.terminal-host .xterm-rows');
            return rows?.checkVisibility({ visibilityProperty: true }) && rows.innerText.replaceAll('\u00a0', ' ').includes(text);
          }, text);
          await hub.tabs.openMenu(connection.tab);
          const interrupt = '.hub-context-menu [data-context-item="interrupt"]';
          await hub.wait(async () => (await hub.dom.state(interrupt))?.disabled === false, 'Missing active Interrupt');
          await hub.dom.key('.hub-context-menu', 'Escape');
          await verifyLiveFrames(hub, send, visible);
          await signal('release');
          await hub.wait(async () => (await read()).activity === 'idle', 'Task did not settle', settlementMs);
          await capture('idle');
          await hub.wait(() => visible('Task result succeeded'), 'Missing displayed success');
          await hub.tabs.openMenu(connection.tab);
          assert.ok(!await hub.dom.state(interrupt));
          return { directory, samples, frames: await browser.execute(() => window.liveFrames) };
        }
        if (id === 'task-control-fault') {
          const first = samples[0], pid = first.inventory.pid;
          const refresh = async () => assert.equal(await mountedRunner(browser, 'refresh-control', connection.session), true);
          const phases = [];
          const check = async (phase, state, fresh) => {
            const token = phase + '-' + Date.now();
            const marker = path.join(root, 'signals', 'output-' + first.runner);
            await fs.writeFile(marker + '.pending', token, { flag: 'wx' });
            await fs.rename(marker + '.pending', marker);
            await hub.wait(async () => (await mountedRunner(browser, 'buffer')).full.includes('Probe ' + pid + ' ' + token),
              'Missing fresh PTY output at ' + phase);
            const current = await mountedRunner(browser, 'state');
            const row = (await host.activity()).find(item => item.id === connection.session);
            assert.equal(row.pid, pid);
            assert.equal(row.runner, first.runner);
            assert.equal(row.failed, false);
            assert.equal(row.state, 'live');
            assert.equal(row.activity, 'running');
            assert.equal(current.identity.session, connection.session);
            assert.equal(current.process, 'running');
            assert.equal(current.connection, state);
            assert.equal(current.fresh, fresh);
            assert.equal(current.sidebar, fresh ? 'running' : 'unknown');
            assert.equal(current.activity, current.sidebar);
            await hub.tabs.openMenu(connection.tab);
            const item = '.hub-context-menu [data-context-item="interrupt"]';
            if (fresh) await hub.wait(async () => (await hub.dom.state(item))?.disabled === false, 'Interrupt missing');
            else assert.ok(!await hub.dom.state(item));
            await hub.dom.key('.hub-context-menu', 'Escape');
            assert.doesNotMatch(await browser.execute(() => document.body.innerText),
              /Runner execution unverified|해당 Runner가 종료되었습니다|The owning Runner has ended|Runner terminated|Recover Runner/i);
            phases.push({ phase, token, row, marker: current.sidebar });
            await browser.saveScreenshot(path.join(directory, phase + '.png'));
          };
          await check('before', 'ready', true);
          const baseline = await hub.logs.history();
          assert.equal(baseline.issue, null);
          const lastSequence = Math.max(0, ...baseline.records.map(record => record.sequence));
          await signal('malform-' + first.runner);
          await refresh();
          await hub.wait(async () => (await read()).observationFailure?.code === 'OBSERVATION_RECEIPT_UNVERIFIED',
            'Missing malformed observation incident');
          await check('isolated', 'ready', false);
          await refresh();
          await hub.wait(async () => (await read()).observationCurrent, 'Observation did not recover');
          await check('restored', 'ready', true);
          assert.equal((await read()).features.results.filter(r => r.operation === 'work.submit').length, 1);
          await signal('close-' + first.runner);
          await hub.wait(async () => (await mountedRunner(browser, 'state')).connection === 'disconnected',
            'Missing independent control loss');
          await check('pipe-closed', 'disconnected', false);
          let history;
          await hub.wait(async () => {
            history = await hub.logs.history();
            return history.records.some(record => record.component === 'control' && record.actual === 'disconnected');
          }, 'Missing persistent control incident');
          assert.equal(history.issue, null);
          const incidents = history.records.filter(record => record.sequence > lastSequence && record.component === 'control');
          const diagnostics = incidents.map(({ code, expected, actual }) => [code, expected, actual]);
          assert.deepEqual(diagnostics, [
            ['OBSERVATION_RECEIPT_UNVERIFIED', 'validation', 'failure'],
            ['CONTROL_OBSERVATION_RESTORED', 'observation', 'ready'],
            ['CONTROL_PIPE_CLOSED', 'transport', 'disconnected'],
          ]);
          assert.ok(incidents[0].runner && incidents.every(record => record.runner === incidents[0].runner));
          assert.ok(!history.records.some(record => record.operation === 'work-completion'));
          await signal('release');
          await hub.wait(async () => ['exited', 'failed'].includes((await mountedRunner(browser, 'state')).process),
            'Missing actual process exit', settlementMs);
          return { directory, phases, diagnostics, exited: true };
        }
        if (id === 'task-cleanup-failure') {
          await signal('release');
          const initial = samples[0];
          await hub.wait(async () => {
            const current = await mountedRunner(browser, 'state');
            return current?.sidebar === 'recovery' && current.observation?.execution.recovery_supervision_active;
          }, 'Missing supervised browser failure');
          const events = (await fs.readFile(path.join(root, 'signals', initial.runner + '.work'), 'utf8'))
            .trim().split('\n').map(line => JSON.parse(line));
          const current = await mountedRunner(browser, 'state');
          const receipt = await mountedRunner(browser, 'submission-state', { session: connection.session, instruction: goal });
          const code = 'BROWSER_CLEANUP_UNCONFIRMED';
          const failure = events.find(w => w.code === code);
          assert.equal(failure?.work_id.id, initial.published.workload);
          assert.equal(failure.observation_id, initial.work);
          assert.equal(failure.owner, 'task_lifecycle');
          assert.equal(failure.result, null);
          assert.equal(failure.presentation_disposition, null);
          const earlier = events.filter(w => w.observation_id === initial.work && w.event_id < failure.event_id);
          assert.ok(earlier.some(w => w.state === 'execution_started' && w.event_id === failure.started_event_id));
          assert.equal(earlier.at(-1).presentation_disposition, 'runner_published');
          assert.equal(failure.admission, 'admitted');
          assert.equal(failure.state, 'incomplete');
          assert.equal(failure.outcome, 'incomplete');
          assert.equal(failure.terminal, false);
          assert.equal(current.work.work_id.id, failure.work_id.id);
          assert.equal(receipt.work.length, 1);
          assert.equal(receipt.work[0].receiptState, 'accepted');
          assert.equal(receipt.work[0].requestId, failure.submission_request_id);
          assert.equal(receipt.work[0].uncertain, false);
          assert.equal(receipt.work[0].notSent, false);
          assert.equal(current.identity.session, connection.session);
          assert.equal(current.connectedLifecycle.reference.task_workload_id, failure.work_id.id);
          assert.ok(current.connectedLifecycle.reference.task_number);
          assert.equal(current.observation.execution.work_next_command, '/resume');
          assert.equal(receipt.draft, '');
          const buffer = (await mountedRunner(browser, 'buffer')).full;
          assert.equal(buffer.split(code).length, 2);
          assert.match(buffer, /WINDOW_RETURN_UNVERIFIED/);
          assert.match(buffer, /observe_chrome_window_return/);
          assert.match(buffer, /Inspect the retained window receipt/);
          assert.match(buffer, /\/resume/);
          assert.equal(await browser.execute(() => document.querySelectorAll('.runner-output-diagnostic').length), 0);
          assert.equal(current.activity, 'recovery');
          assert.equal((await read()).activity, 'suspended');
          assert.equal(current.observation.execution.task_phase_active, false);
          assert.equal(current.observation.execution.owned_execution_alive, false);
          assert.equal(current.observation.execution.recovery_supervision_active, true);
          await hub.wait(async () => (await mountedRunner(browser, 'history-status')).work === 'attention',
            'Supervision left running Work after execution stopped');
          await browser.saveScreenshot(path.join(directory, 'cleanup.png'));
          await hub.tabs.openMenu(connection.tab);
          for (const name of ['detach', 'resume', 'finalize']) {
            const action = '.hub-context-menu [data-context-item="' + name + '"]';
            await hub.wait(async () => (await hub.dom.state(action))?.disabled === false, 'Unavailable ' + name);
          }
          await browser.saveScreenshot(path.join(directory, 'actions.png'));
          return { directory, events, work: current.work, execution: current.observation.execution };
        }
        for (let attempt = 0; id === 'task-activity' && attempt < 2; attempt++) {
          await interruptTask(hub, read);
          await capture('suspended');
          await submit('/resume');
          await capture('running');
          await watchActivity();
          // Observation window for delayed regressions, after verified execution.
          await new Promise(resolve => setTimeout(resolve, 10000));
          const changes = await browser.execute(() => window.__wg3Observation.finishActivityWatch());
          assert.ok(changes.every(state => state === 'status-dot running'), JSON.stringify(changes));
          assert.equal((await mountedRunner(browser, 'state')).sidebar, 'running');
          assert.equal((await read()).activity, 'running');
        }
        mark('interrupt');
        await interruptTask(hub, read);
        await capture('suspended');
        mark('suspended');
        await hub.tabs.openMenu(connection.tab);
        const detach = '.hub-context-menu [data-context-item="detach"]';
        await hub.wait(async () => (await hub.dom.state(detach))?.disabled === false, 'Detach unavailable');
        await browser.saveScreenshot(path.join(directory, 'detach.png'));
        mark('detach');
        await hub.dom.click(detach);
        const confirm = '.tab-close-dialog[open] .tab-close-confirm';
        await hub.wait(() => hub.dom.state(confirm), 'Detach confirmation absent');
        await browser.saveScreenshot(path.join(directory, 'confirm.png'));
        mark('detach-confirm');
        await hub.dom.click(confirm);
        await capture('idle');
        mark('detached');
        mark('independent-submit');
        await submit(goal);
        await capture('running');
        mark('independent-running');
        assert.notEqual(samples.at(-1).published.workload, samples[0].published.workload);
        if (id === 'task-activity') {
          const concurrent = await backgroundTask(hub, connection, root, host, directory);
          return { directory, samples, concurrent };
        }
        const running = samples.at(-1);
        await watchActivity();
        mark('independent-release');
        await signal('release');
        await hub.wait(async () => (await read()).activity === 'idle',
          'Independent Task did not finish settlement', settlementMs);
        mark('independent-idle');
        await capture('idle');
        const changes = await browser.execute(() => window.__wg3Observation.finishActivityWatch());
        const idle = samples.at(-1);
        assert.equal(idle.runner, running.runner);
        assert.equal(idle.subscription, running.subscription);
        const log = path.join(root, 'signals', running.runner + '.jsonl');
        const events = (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
          .filter(event => event.sequence >= running.published.sequence && event.sequence <= idle.published.sequence);
        console.log('Turn settlement', JSON.stringify({ changes, events }));
        assert.ok(!changes.includes('status-dot suspended'), JSON.stringify(changes));
        mark('recovery-menu');
        await hub.tabs.openMenu(connection.tab);
        const recover = '.hub-context-menu [data-context-item="recoverLast"]';
        await hub.wait(async () => (await hub.dom.state(recover))?.disabled === false,
          'Original workload unavailable after independent work');
        await browser.saveScreenshot(path.join(directory, 'original-recovery.png'));
        mark('recover-last');
        await hub.dom.click(recover);
        await hub.wait(async () => (await hub.observations.snapshot(connection)).features.results
          .some(r => r.operation === 'recovery.adopt' && r.state === 'pending-interaction'), 'Recovery confirmation unavailable');
        mark('recovery-prompt');
        await browser.saveScreenshot(path.join(directory, 'recovery-confirm.png'));
        const { interaction: view } = await interaction(hub, connection, { operation: 'interaction.observe' });
        const yes = view?.choices?.find(c => c.enabled && /^(Yes|예)$/i.test(c.label));
        assert.ok(yes && view.actions.includes('confirm'), 'Missing affirmative choice');
        mark('recovery-confirm');
        await interaction(hub, connection, { operation: 'interaction.respond', interaction_id: view.interaction_id,
          action: 'confirm', choice_id: yes.choice_id });
        await hub.wait(async () => {
          const current = await mountedRunner(browser, 'state');
          return current.identity.session === connection.session && current.sidebar === 'suspended'
            && current.connectedLifecycle?.reference.task_workload_id === samples[0].published.workload;
        }, 'Original workload was not recovered in the same tab');
        mark('original-restored');
        await browser.saveScreenshot(path.join(directory, 'original-recovered.png'));
        return { directory, samples, changes, events, recovered: true };
      } catch (error) {
        await browser.saveScreenshot(path.join(directory, 'failure.png')).catch(() => {});
        const state = await mountedRunner(browser, 'state');
        const failure = await fs.readFile(path.join(root, 'signals/error'), 'utf8').catch(() => '');
        const delivery = id === 'task-control-fault'
          ? await host.activity().then(rows => rows.find(row => row.id === state?.identity.session)).catch(() => undefined)
          : undefined;
        throw Error([error.message, state?.activity, state?.work?.code,
          JSON.stringify({ fresh: state?.fresh, serial: state?.serial, delivery }),
          JSON.stringify(state?.observation?.execution), failure.slice(-900)].join(' '));
      } finally {
        if (routing) {
          await signal('publish-output');
          await signal('bind');
        }
        await signal('release');
        await stopWatching(browser);
      }
    },
  });
}
