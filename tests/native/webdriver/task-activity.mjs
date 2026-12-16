import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { settlementMs } from '../../../tools/native-probe/limits.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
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

export function taskActivity(source, id = 'task-activity') {
  const supervised = id === 'task-supervision';
  let root, producer, host;
  const signal = name => fs.writeFile(path.join(root, 'signals', name), '');
  return defineNativeCase({
    id, presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      root = path.join(profile, 'activity');
      producer = await stageProducer(source, root, true, './task-recovery-bootstrap.py');
      await signal('availability');
      await signal('activity');
      if (supervised) await signal('supervised');
      if (id === 'task-detach-recover') await signal('adoption');
      await readyInstalledHub(browser, root);
    },
    async run(browser, view) {
      host = view;
      return { revision: producer.revision, archive: producer.archiveSha256 };
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      const directory = await fs.mkdtemp(path.resolve('temp/native-probe/activity-'));
      console.log('Activity captures', directory);
      const samples = [];
      const submit = async text => {
        await hub.draft('runner', text);
        await hub.submit('runner');
      };
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, root);
        const read = () => observeConnection(browser, connection);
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
            serial: current.serial, activity: native.activity, icon, execution: native.observation.execution,
            work: current.work?.observation_id, tray: await host.tray() });
          console.log('Activity', expected, current.serial, icon);
          await browser.saveScreenshot(path.join(directory, samples.length + '-' + expected + '.png'));
        };
        if (supervised) return await verifySupervision(hub, connection, read, directory);
        await submit(goal);
        await capture('running');
        for (let attempt = 0; id === 'task-activity' && attempt < 2; attempt++) {
          await interruptTask(hub, read);
          await capture('suspended');
          await submit('/resume');
          await capture('running');
          await browser.execute(() => {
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
          // Observation window for delayed regressions, after verified execution.
          await new Promise(resolve => setTimeout(resolve, 10000));
          const changes = await browser.execute(() => window.__wg3Observation.finishActivityWatch());
          assert.ok(changes.every(state => state === 'status-dot running'), JSON.stringify(changes));
          assert.equal((await mountedRunner(browser, 'state')).sidebar, 'running');
          assert.equal((await read()).activity, 'running');
        }
        await interruptTask(hub, read);
        await capture('suspended');
        await hub.tabs.openMenu(connection.tab);
        const detach = '.hub-context-menu [data-context-item="detach"]';
        await hub.wait(async () => (await hub.dom.state(detach))?.disabled === false, 'Detach unavailable');
        await browser.saveScreenshot(path.join(directory, 'detach.png'));
        await hub.dom.click(detach);
        const confirm = '.tab-close-dialog[open] .tab-close-confirm';
        await hub.wait(() => hub.dom.state(confirm), 'Detach confirmation absent');
        await browser.saveScreenshot(path.join(directory, 'confirm.png'));
        await hub.dom.click(confirm);
        await capture('idle');
        await submit(goal);
        await capture('running');
        assert.notEqual(samples.at(-1).published.workload, samples[0].published.workload);
        if (id === 'task-activity') {
          const concurrent = await backgroundTask(hub, connection, root, host, directory);
          return { directory, samples, concurrent };
        }
        await signal('release');
        await hub.wait(async () => (await read()).activity === 'idle',
          'Independent Task did not finish settlement', settlementMs);
        await capture('idle');
        await hub.tabs.openMenu(connection.tab);
        const recover = '.hub-context-menu [data-context-item="recoverLast"]';
        await hub.wait(async () => (await hub.dom.state(recover))?.disabled === false,
          'Original workload unavailable after independent work');
        await browser.saveScreenshot(path.join(directory, 'original-recovery.png'));
        await hub.dom.click(recover);
        await hub.wait(() => hub.dom.state('.quick-interaction'), 'Recovery confirmation unavailable');
        await browser.saveScreenshot(path.join(directory, 'recovery-confirm.png'));
        const yes = await browser.execute(() => Array.from(document.querySelectorAll('.quick-interaction button'))
          .findIndex(button => /^(Yes|예)$/i.test(button.firstChild.textContent.trim())));
        assert.ok(yes >= 0, 'Missing affirmative choice');
        await hub.dom.click('.quick-interaction button:nth-of-type(' + (yes + 1) + ')');
        await hub.wait(async () => {
          const current = await mountedRunner(browser, 'state');
          return current.identity.session === connection.session && current.sidebar === 'suspended'
            && current.connectedLifecycle?.reference.task_workload_id === samples[0].published.workload;
        }, 'Original workload was not recovered in the same tab');
        await browser.saveScreenshot(path.join(directory, 'original-recovered.png'));
        return { directory, samples, recovered: true };
      } catch (error) {
        await browser.saveScreenshot(path.join(directory, 'failure.png')).catch(() => {});
        const state = await mountedRunner(browser, 'state');
        const failure = await fs.readFile(path.join(root, 'signals/error'), 'utf8').catch(() => '');
        throw Error([error.message, state?.activity, state?.work?.code,
          JSON.stringify(state?.observation?.execution), failure.slice(-900)].join(' '));
      } finally {
        await signal('release');
        await stopWatching(browser);
      }
    },
  });
}
