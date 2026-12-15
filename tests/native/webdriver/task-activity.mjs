import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { observeConnection } from './runner-observations.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { interruptTask } from './task-interrupt-resume.mjs';

const goal = 'Target\n- Owner: Workspace\n- Project: agent-workspace\n\nGoal\n- Exercise the controlled Task.';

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

export function taskActivity(source) {
  let root, producer, host;
  const signal = name => fs.writeFile(path.join(root, 'signals', name), '');
  return defineNativeCase({
    id: 'task-activity', presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      root = path.join(profile, 'activity');
      producer = await stageProducer(source, root, true, './task-recovery-bootstrap.py');
      await signal('availability');
      await signal('activity');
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
        await submit(goal);
        await capture('running');
        for (let attempt = 0; attempt < 2; attempt++) {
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
        await hub.wait(() => hub.dom.state(detach), 'Detach unavailable');
        await hub.dom.click(detach);
        const confirm = '.tab-close-dialog[open] .tab-close-confirm';
        await hub.wait(() => hub.dom.state(confirm), 'Detach confirmation absent');
        await hub.dom.click(confirm);
        await capture('idle');
        await submit(goal);
        await capture('running');
        assert.notEqual(samples.at(-1).published.workload, samples[0].published.workload);
        const concurrent = await backgroundTask(hub, connection, root, host, directory);
        return { directory, samples, concurrent };
      } catch (error) {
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
