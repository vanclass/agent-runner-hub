import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { readyInstalledHub, visibleConnection } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { identities, processes, recoveryLog, stall } from './replacement.mjs';
import { prepareRunnerToast, verifyRunnerToast } from './desktop-work-toasts.mjs';

export function controlledReplacementCase(source) {
  let root, identity, revision, observedWork, visibleStep;
  const signal = name => writeFile(path.join(root, 'signals', name), '', { flag: 'wx' });
  const steps = async hub => [...(await hub.terminal.buffer()).full.matchAll(/Controlled step (\d+)/g)]
    .map(match => Number(match[1]));
  return defineNativeCase({
    id: 'runner-controlled-replacement', presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      root = path.join(profile, 'controlled');
      const producer = await stageProducer(source, root, true, './task-recovery-bootstrap.py');
      revision = producer.revision;
      await signal('availability');
      await signal('continuity');
      await readyInstalledHub(browser, root);
    },
    async run(browser, view) {
      const hub = new HubActions(browser);
      const state = () => mountedRunner(browser, 'state');
      const [standby] = await view.activity();
      const tab = await hub.addRunner();
      let launch;
      await hub.wait(async () => {
        const current = await state();
        const next = [current?.identity?.session, current?.process, current?.connection].join('/');
        if (next !== launch) console.log('Visible Runner', launch = next);
        if (current?.process === 'failed' || current?.connection === 'disconnected') {
          const issue = await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => '');
          throw Error('Controlled launch failed ' + issue.slice(-600));
        }
        return current?.connection === 'ready' && current.fresh;
      }, 'Visible Runner unavailable', subagentCompletionMs);
      const connection = await visibleConnection(browser, root);
      identity = { tab, session: connection.session, generation: connection.generation };
      const promoted = connection.session === standby?.id;
      console.log('Tab assigned', identity, { promoted });
      const assigned = async () => (await view.activity()).filter(row => row.tab === tab);
      const inventory = await assigned();
      assert.equal(inventory.length, 1);
      assert.equal(inventory[0].id, connection.session);
      const runners = await processes(inventory);
      console.log('Assigned process', runners);
      const active = async () => (await view.activity()).find(r => r.id === connection.session);
      await hub.draft('runner', 'Target\n- Owner: Workspace\n- Project: agent-workspace\n\nGoal\n- Exercise the controlled Task.');
      await hub.submit('runner');
      let work, status;
      const progress = async () => Number(await readFile(path.join(root, 'signals/progress'), 'ascii').catch(() => 0));
      await hub.wait(async () => {
        const current = await state();
        work = current?.work;
        const count = await progress();
        const next = [current?.process, current?.connection, work?.state, work?.code,
          current?.observation?.execution?.owned_execution_alive, !!count].join('/');
        if (status !== next) {
          status = next;
          console.log('Task', status, count, (await steps(hub)).length,
            (await mountedRunner(browser, 'submission-state', connection.session))?.detail);
        }
        if (work?.terminal || current?.connection === 'disconnected')
          throw Error('Unexpected Task state ' + status);
        return work?.state === 'active' && current.observation.execution.owned_execution_alive && count >= 2;
      }, 'Missing live Task or PTY', subagentCompletionMs);
      console.log('Started Task', identity, work.observation_id, runners);
      const epoch = (await view.tray()).epoch;
      await view.show();
      await stall(browser, 6500);
      const start = await progress();
      const first = await active();
      await delay(2500);
      const last = await active();
      console.log('Detached PTY', first.high, last.high, first.activity, last.activity);
      const end = await progress();
      assert.ok(end > start && last.high > first.high);
      assert.equal(last.runner, first.runner);
      assert.equal(last.generation, first.generation);
      const during = await view.tray();
      console.log('During stall', during);
      assert.match(during.rows.join(' '), /Running 1|실행 중 1/);
      await hub.wait(() => browser.execute(() => !!window.stallEnded), 'Short stall did not clear');
      assert.equal((await view.tray()).epoch, epoch);
      const lost = await view.loseBrowser();
      const replacement = await view.restored(epoch);
      assert.notEqual(replacement.browser, lost.lost);
      await browser.switchToWindow('main');
      await hub.wait(async () => (await hub.activeRunner()) === tab && (await state())?.work?.observation_id === work.observation_id,
        'Missing restored Task');
      const restored = await state();
      assert.equal(restored.work.state, 'active');
      assert.equal(restored.work.submission_request_id, work.submission_request_id);
      assert.equal(restored.observation.execution.owned_execution_alive, true);
      const after = await assigned();
      assert.deepEqual(identities(after), identities(inventory));
      assert.deepEqual(await processes(after), runners);
      const previous = (await steps(hub)).length;
      assert.ok(previous > 2);
      await hub.wait(async () => (await steps(hub)).length > previous + 2, 'Live output did not resume');
      const history = await steps(hub);
      assert.deepEqual(history, Array.from(history, (_, index) => index + 1));
      observedWork = work;
      visibleStep = 'Controlled step ' + String(end).padStart(4, '0');
      assert.ok(history.includes(end));
      console.log('Restored active Task', work.observation_id, { start, end, ordered: history.length });
      await stall(browser, 60000);
      const stalled = await view.restored(epoch + 1);
      await browser.switchToWindow('main');
      await hub.wait(async () => (await state())?.work?.observation_id === work.observation_id,
        'Missing active Work after persistent stall');
      assert.equal((await state()).work.state, 'active');
      assert.deepEqual(await processes(await assigned()), runners);
      const recovery = await recoveryLog(browser);
      console.log('Recovered from persistent stall', stalled.hwnd, recovery);
      assert.ok(recovery.some(e => e.code === 'HUB_VIEW_RESPONSIVE'));
      assert.ok(recovery.some(e => e.actual.startsWith('Unresponsive Reload')));
      const notification = await prepareRunnerToast(browser, hub, 'background', true);
      const tabName = (await hub.tabs.inventory()).domains.flatMap(domain => domain.tabs).find(row => row.id === tab).name;
      const absent = (await view.tray()).epoch;
      // Await the ordinary detach before navigation. A fire-and-forget
      // pagehide IPC can be lost, leaving a delivery that triggers recovery.
      await browser.execute(epoch => window.__TAURI_INTERNALS__.invoke('hub_detach', { epoch }), absent);
      await view.tray('blank');
      await hub.wait(async () => await view.tray('is-blank') === 1, 'The document remained attached');
      await signal('release');
      let published;
      await hub.wait(async () => {
        const data = await readFile(path.join(root, 'signals/completed.json'), 'utf8').catch(() => '');
        if (data) published = JSON.parse(data);
        return !!published;
      }, 'Detached Task did not publish', subagentCompletionMs);
      assert.equal(published.observation, work.observation_id);
      assert.equal(published.outcome, 'succeeded');
      const atCompletion = await view.tray();
      console.log('Published without a Hub document', published, atCompletion);
      assert.equal(atCompletion.epoch, absent);
      assert.equal(await view.tray('is-blank'), 1);
      assert.deepEqual(await processes(await assigned()), runners);
      await view.tray('recover');
      await view.restored(absent);
      await browser.switchToWindow('main');
      const toast = await verifyRunnerToast(browser, notification, { tabName });
      assert.match(toast.heading, /Task Published|작업 게시 완료/);
      console.log('Restored popup', toast);
      assert.deepEqual(identities(await assigned()), identities(inventory));
      assert.deepEqual(await processes(await assigned()), runners);
      const merge = () => browser.execute(async () => {
        const history = await window.__TAURI_INTERNALS__.invoke('hub_log', { request: { retentionDays: 30 } });
        return history.records.filter(r => r.operation === 'work-completion').map(r => r.code);
      });
      await hub.wait(async () => (await merge()).includes('WORK_SUCCESS_RECONCILED'), 'Missing completion log');
      const returned = (await view.tray()).epoch;
      await view.tray('recover');
      await view.restored(returned);
      await browser.switchToWindow('main');
      await hub.wait(async () => (await merge()).includes('WORK_SUCCESS_HISTORICAL'), 'Missing historical classification');
      assert.deepEqual(await merge(), ['WORK_SUCCESS_RECONCILED', 'WORK_SUCCESS_HISTORICAL']);
      assert.ok(!(await browser.getWindowHandles()).includes('desktop-notifications'), 'Historical popup replayed');
      return { revision, runners, promoted, sessions: identities(after), identity, request: work.submission_request_id,
        browser: [lost.lost, replacement.browser], start, end, first, last, ordered: history.length,
        during, atCompletion, published, toast, events: await recoveryLog(browser) };
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      const displayed = () => mountedRunner(browser, 'displayed-rows', identity);
      const showDetachedOutput = async () => {
        if (!(await displayed())?.some(row => row.text.includes(visibleStep)))
          await mountedRunner(browser, 'select-text', visibleStep);
        await hub.wait(async () => (await displayed())?.some(row => row.text.includes(visibleStep)),
          'No displayed output from the detached interval');
      };
      await showDetachedOutput();
      let final, status;
      await hub.wait(async () => {
        const current = await mountedRunner(browser, 'state');
        final = current?.work;
        if (status !== final?.state) console.log('After release', status = final?.state, final?.event_id);
        if (current?.connection === 'disconnected') throw Error('Runner disconnected during settlement');
        return final?.terminal;
      }, 'Task settlement after release', subagentCompletionMs);
      assert.equal(final.observation_id, observedWork.observation_id);
      assert.equal(final.submission_request_id, observedWork.submission_request_id);
      const history = await steps(hub);
      assert.deepEqual(history, Array.from(history, (_, index) => index + 1));
      await showDetachedOutput();
      return { visibleStep, total: history.length, final: final.state, outcome: final.outcome };
    },
  });
}
