import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs, pollMs, settlementMs } from '../../../tools/native-probe/limits.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { readyInstalledHub, visibleConnection } from './runner-flow.mjs';
import { verifyRunnerToast } from './desktop-work-toasts.mjs';
import { HubActions } from './hub-actions.mjs';
import { observePlayback } from './notification-sounds.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { bundledSoundNames } from '../../fixtures/notification-audio.mjs';
import { Dom } from '../../../tools/native-probe/dom.mjs';

// Stop at the clipboard IPC boundary so the desktop clipboard remains untouched.
export function captureCopy() {
  const bridge = window.chrome.webview, send = bridge.postMessage, fetch = window.fetch;
  window.copies = [];
  const capture = (cmd, payload) => {
    if (cmd !== 'plugin:clipboard-manager|write_text') return false;
    window.copies.push(payload.text);
    return true;
  };
  window.fetch = (url, init) => {
    const cmd = decodeURIComponent(new URL(url, location.href).pathname.slice(1));
    if (cmd === 'plugin:clipboard-manager|write_text' && capture(cmd, JSON.parse(init.body))) {
      return Promise.resolve(new Response('null', { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } }));
    }
    return fetch.call(window, url, init);
  };
  bridge.postMessage = raw => {
    const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!capture(msg.cmd, msg.payload)) return send.call(bridge, raw);
    queueMicrotask(() => window.__TAURI_INTERNALS__.runCallback(msg.callback, null));
  };
}

// Inject a separate Work stream at the mounted Work receiver. The failed Task above is terminal.
async function exerciseReplacement(browser, previous, tabName) {
  const { session } = await mountedRunner(browser, 'identity');
  const start = previous.event_id + 1;
  const work = { observation_id: 'terminal:' + start, origin: 'terminal', submission_request_id: null,
    run_mode: 'task-run', work_id: { kind: 'task', id: 'fixture-task' }, execution_id: 'fixture-execution',
    started_event_id: start, terminal: false, admission: 'admitted', code: '', owner_revision: 1 };
  const send = async (offset, fields) => {
    const event = { change: offset ? 'updated' : 'created', work: { ...work, event_id: start + offset, ...fields } };
    assert.equal(await mountedRunner(browser, 'fixture-work', { session, event }), true);
  };
  await browser.execute(captureCopy);
  await send(0, { state: 'active', outcome: 'pending', owner: 'execution_turn' });
  await send(1, { state: 'suspended', outcome: 'interrupted', owner: 'task_suspension', interruption_event_id: start + 1 });
  const before = await verifyRunnerToast(browser, { completionOnly: true },
    { tabName, count: 2, headings: ['Task Preparation Failed', 'Work Interrupted'] });
  const revision = 'd'.repeat(40);
  await send(2, { state: 'active', outcome: 'pending', owner: 'execution_turn' });
  await send(3, { state: 'succeeded', outcome: 'succeeded', owner: 'task_completion', terminal: true,
    result: { published_revision: revision } });
  await browser.switchToWindow('desktop-notifications');
  try {
    await browser.waitUntil(() => browser.execute(() => document.body.innerText.includes('Task Published')));
  } finally { await browser.switchToWindow('main'); }
  const after = await verifyRunnerToast(browser, { completionOnly: true },
    { tabName, count: 2, headings: ['Task Preparation Failed', 'Task Published'] });
  assert.deepEqual(await browser.execute(() => window.copies), []);
  await browser.switchToWindow('desktop-notifications');
  try { await new Dom(browser).click('.work-toast-slot:nth-of-type(2) .work-toast-card'); }
  finally { await browser.switchToWindow('main'); }
  await browser.waitUntil(() => browser.execute(() => window.copies.length > 0));
  const copies = await browser.execute(() => window.copies);
  assert.deepEqual(copies, [revision]);
  return { before, after, copies };
}

export function taskPreparationToast(source) {
  let installation, producer, sound;
  return defineNativeCase({
    id: 'task-preparation-toast', presentation: 'background',
    async ready(browser, { profile }) {
      installation = path.join(profile, 'task');
      producer = await stageProducer(source, installation, true, './task-recovery-bootstrap.py');
      for (const signal of ['availability', 'preparation-failure'])
        await fs.writeFile(path.join(installation, 'signals', signal), '', { flag: 'wx' });
      await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.installation-setup[open]')));
      [sound] = await bundledSoundNames();
      assert.ok(sound);
      await browser.execute(sound => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
        version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
        desktopWorkActivateHub: false, desktopWorkCopyRevision: true, notificationSounds: { workInterrupted: sound },
      })), sound);
      await browser.refresh();
      await readyInstalledHub(browser, installation);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      await hub.tabs.add('runner');
      const { snapshot } = await visibleConnection(browser, installation);
      assert.equal(snapshot.observation.run_mode, 'task-run');
      const tabName = await browser.execute(() => document.querySelector('.runner-row.active .runner-name').textContent);
      await browser.execute(observePlayback, false);
      await hub.draft('runner', 'Target\n- Owner: Workspace\n- Project: agent-workspace\n\nGoal\n- Exercise preparation.');
      await hub.submit('runner');
      let work;
      await hub.wait(async () => {
        work = (await mountedRunner(browser, 'state'))?.work;
        return work?.terminal;
      }, 'Missing settled preparation failure');
      assert.equal(work.admission, 'admitted');
      assert.equal(work.outcome, 'failed');
      assert.equal(work.result.execution_outcome, 'not_started');
      assert.equal(work.work_id, null);
      assert.equal(work.started_event_id, 0);
      assert.equal(work.code, 'TASK_SCM_SSH_PRIVATE_KEY_MISSING');
      const card = await verifyRunnerToast(browser, { completionOnly: true }, { tabName, heading: 'Task Preparation Failed' });
      await browser.switchToWindow('desktop-notifications');
      try {
        const detail = await browser.execute(() => document.querySelector('.work-toast-context').textContent);
        assert.equal(detail, 'Work ended · ' + work.code);
      } finally { await browser.switchToWindow('main'); }
      await browser.waitUntil(() => browser.execute(() => window.notificationProbe.playbacks.length > 0));
      const audio = await browser.execute(() => window.notificationProbe);
      assert.equal(audio.starts, 1);
      assert.ok(audio.playbacks[0].hasSignal);
      await fs.access(path.join(installation, 'signals', snapshot.runnerSessionId));
      const transition = await exerciseReplacement(browser, work, tabName);
      return { producer: producer.revision, work, card, sound, audio, transition };
    },
  });
}

async function checkHistory(browser, hub, initial) {
  const markers = ['Record 0000', 'Record 1198', 'Record 2395'];
  const check = async buffer => {
    const rows = [...buffer.full.matchAll(/Record (\d{4})/g)].map(match => Number(match[1]));
    assert.equal(rows.length, 2396);
    assert.ok(rows.every((n, i) => n === i));
    for (const marker of markers) {
      const line = buffer.full.split('\n').findIndex(row => row.includes(marker));
      const { viewportY } = await hub.terminal.buffer();
      await hub.terminal.scroll(line - viewportY);
      const cell = await mountedRunner(browser, 'cell-style',
        { ...buffer.identity, generation: buffer.generation, line, offset: 0 });
      assert.ok(cell?.bold && cell.rgb !== null, 'Missing historical style ' + marker);
      console.log('Sample', marker, line, cell);
      await hub.wait(async () => (await mountedRunner(browser, 'displayed-rows',
        { ...buffer.identity, generation: buffer.generation }))?.some(row => row.text.includes(marker)),
      'Missing displayed ' + marker);
    }
  };
  await check(initial);
  await hub.tabs.selectSingleEntry();
  await hub.tabs.select(initial.identity.tab);
  const { x, y, width, height } = await browser.getWindowRect();
  await browser.execute(() => window.__TAURI_INTERNALS__.invoke('plugin:window|show', { label: 'main' }));
  await browser.setWindowRect(x, y, width + 120, height + 60);
  await hub.wait(async () => {
    const state = await mountedRunner(browser, 'geometry-state');
    return !state.fitting && state.cols !== initial.cols && state.cols === state.fit?.cols;
  }, 'Resize').catch(async error => {
    console.log('Geometry', await mountedRunner(browser, 'geometry-state'));
    throw error;
  });
  const resized = await hub.terminal.buffer();
  await check(resized);
  await hub.terminal.scroll('bottom');
  console.log('Recovered dimensions', [initial.cols, initial.rows], [resized.cols, resized.rows]);
}

export function taskRecoveryToast(source, restartTab = false, coldTask = false) {
  const coverage = typeof coldTask === 'string' ? coldTask : undefined;
  let installation, signals, producer;
  const signal = name => fs.writeFile(path.join(signals, name), '', { flag: 'wx' });
  const read = async name => {
    try { return await fs.readFile(path.join(signals, name), 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  };
  async function wait(browser, name) {
    let result, failure;
    await browser.waitUntil(async () => {
      failure = await read('error');
      result = await read(name + '.json');
      return !!(result || failure);
    }, { timeout: settlementMs, interval: pollMs, timeoutMsg: name });
    if (failure) throw new Error(failure);
    return JSON.parse(result);
  }

  const recovery = defineNativeCase({
    id: 'task-recovery-toast', presentation: 'background',
    async ready(browser, { profile }) {
      if (installation) return;
      installation = path.join(profile, 'task');
      signals = path.join(installation, 'signals');
      producer = await stageProducer(source, installation, true, './task-recovery-bootstrap.py');
      if (restartTab) await signal('restart-pages');
      if (coverage) await signal(coverage);
      if (coldTask) await signal('cold-task');
      await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.installation-setup[open]')));
      const [sound] = await bundledSoundNames();
      assert.ok(sound);
      await browser.execute(sound => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
        version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
        desktopWorkCopyRevision: true, desktopWorkActivateHub: false, notificationSounds: { workCompleted: sound },
      })), sound);
      await browser.refresh();
      await readyInstalledHub(browser, installation);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      await hub.tabs.add();
      const { snapshot, tab } = await visibleConnection(browser, installation).catch(async error => {
        throw new Error(await read('error') || error.message);
      });
      assert.match(snapshot.runnerSessionId, /^[a-f0-9]{32}$/);
      await signal(snapshot.runnerSessionId);
      const original = await wait(browser, 'waiting');
      assert.equal(original.session, snapshot.runnerSessionId);
      let saved;
      await browser.waitUntil(async () => {
        saved = await browser.execute(id => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))
          ?.tabs.find(t => t.id === id), tab);
        return saved?.launchOnOpen && saved.recovery?.reference?.task_workload_id === original.workload;
      }, { timeout: startupMs, timeoutMsg: 'No retained Task reference' });
      let observed;
      await hub.wait(async () => {
        const current = await mountedRunner(browser, 'state');
        observed = { generation: current?.generation, serial: current?.serial,
          sidebar: current?.sidebar, work: current?.work?.state, lifecycle: current?.connectedLifecycle?.disposition };
        return current?.fresh && current.work?.work_id?.id === original.workload
          && current.work.state === 'suspended' && current.sidebar === 'suspended';
      }, 'Suspended workload has not reached the tab').catch(error => {
        throw Error(error.message + ' ' + JSON.stringify(observed));
      });
      console.log('Suspended before restart', observed);
      if (!restartTab) await browser.execute(() => {
        const key = 'test.suspendedExit';
        localStorage.setItem(key, 'watching');
        new MutationObserver(() => {
          if (document.querySelector('dialog[open] #hub-exit-targets')) localStorage.setItem(key, 'prompted');
        }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
      });
      await signal('restart');
      return { producer: producer.revision, tab, tabName: saved.name, original };
    },
    async afterRestart(browser, { tab, tabName, original }) {
      assert.equal(await browser.execute(() => localStorage.getItem('test.suspendedExit')), 'watching',
        'Suspended Task triggered Hub exit confirmation');
      const recovered = await wait(browser, 'recovered');
      assert.equal(recovered.workload, original.workload);
      assert.notEqual(recovered.session, original.session);
      assert.ok(recovered.start > 0);
      const hub = new HubActions(browser);
      assert.ok(!(await browser.getWindowHandles()).includes('desktop-notifications'));
      await hub.tabs.select(tab);
      await browser.waitUntil(() => mountedRunner(browser, 'watch-recovered-publication',
        { tab, session: recovered.session, workload: recovered.workload }));
      await hub.tabs.selectSingleEntry();
      const unread = await hub.tabs.rowSelector(tab) + ' .unread-completion';
      assert.equal(await hub.dom.state(unread), null);
      await browser.execute(observePlayback, false);
      await browser.execute(captureCopy);
      const marker = (await hub.tabs.rowSelector(tab)) + ' .status-dot';
      await browser.execute(selector => {
        const node = document.querySelector(selector);
        window.recoveryActivity = [node.className];
        const observer = new MutationObserver(() => window.recoveryActivity.push(node.className));
        observer.observe(node, { attributes: true, attributeFilter: ['class'] });
      }, marker);
      await signal('renew');
      const published = await wait(browser, 'published');
      assert.equal(published.workload, original.workload);
      assert.match(published.revision, /^[a-f0-9]{40}$/);
      const card = await verifyRunnerToast(browser, { completionOnly: true }, { tabName, heading: 'Task Published' });
      const logs = (await hub.logs.history()).records.filter(r => r.operation === 'work-completion').map(r => r.code);
      assert.equal(logs.filter(code => ['WORK_SUCCESS_LIVE', 'WORK_SUCCESS_RECONCILED'].includes(code)).length, 1);
      await browser.switchToWindow('desktop-notifications');
      try { await new Dom(browser).click('.work-toast-card:not(:disabled)'); }
      finally { await browser.switchToWindow('main'); }
      await browser.waitUntil(() => browser.execute(() => window.copies.length > 0));
      const copies = await browser.execute(() => window.copies);
      assert.deepEqual(copies, [published.revision]);
      const first = await browser.execute(() => window.recoveredPublication);
      assert.equal(first.revision, published.revision);
      assert.equal(first.observation, recovered.observation);
      assert.equal(first.start, recovered.start);
      assert.ok(!first.terminal && first.event < published.event);
      await browser.waitUntil(() => browser.execute(() => window.notificationProbe.playbacks.length > 0));
      const audio = await browser.execute(() => window.notificationProbe);
      assert.equal(audio.starts, 1);
      assert.ok(audio.playbacks[0].hasSignal && audio.playbacks[0].state === 'running');
      assert.ok(await hub.dom.state(unread));
      await hub.tabs.select(tab);
      await browser.waitUntil(async () => !await hub.dom.state(unread));
      const activity = await browser.execute(() => window.recoveryActivity);
      assert.ok(activity.includes('status-dot running'), JSON.stringify(activity));
      return { recovered, first, published, logs, tab, card, copies, audio, activity, unreadCleared: true };
    },
  });
  if (coldTask) return defineNativeCase({
    id: 'task-suspended-' + (coverage ?? 'cold'), presentation: 'nonactivating', ready: recovery.ready, run: recovery.run,
    async afterRestart(browser, { tab, original }) {
      if (coverage) {
        const hub = new HubActions(browser);
        await hub.wait(async () => (await hub.tabs.inventory()).domains.some(d => d.tabs.some(t => t.id === tab)), 'Reload');
        await hub.tabs.select(tab);
        await browser.waitUntil(() => mountedRunner(browser, 'trace-cold-output'));
        const receipt = await wait(browser, 'receipt');
        console.log('Recovery receipt', receipt);
        assert.equal(receipt.recovery_status, 'recovered');
        assert.equal(receipt.historical_replay.provenance_coverage, coverage);
      }
      const recovered = await wait(browser, 'recovered');
      assert.equal(recovered.workload, original.workload);
      assert.notEqual(recovered.session, original.session);
      await new HubActions(browser).tabs.select(tab);
      return recovered;
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      if (coverage) {
        await hub.wait(async () => (await hub.terminal.buffer()).full.includes('Auto Resume monitoring enabled'),
          'Recovered capacity supervision', settlementMs);
        const buffer = await hub.terminal.buffer();
        const status = await mountedRunner(browser, 'page-status');
        const trace = await mountedRunner(browser, 'cold-output');
        const warning = await browser.execute(() => [...document.querySelectorAll('.runner-status-incident')]
          .some(el => el.checkVisibility() && el.textContent.includes('Runner restored only part')));
        console.log('Cold replay', coverage, status.viewport, trace, warning, buffer.baseY,
          buffer.full.match(/Record \d{4}/g)?.length);
        if (coverage === 'incomplete') assert.ok(trace.opening.busy && !trace.opening.page);
        assert.ok(/Record 2395[\s\S]+Task \d+ recovery complete[\s\S]+TASK_SUSPENDED\/capacity_rate_limit[\s\S]+\/resume[\s\S]+Auto Resume monitoring enabled/.test(buffer.full),
          'History missing before recovery guidance');
        assert.deepEqual(status.work, ['suspended']);
        assert.equal(trace.negotiated, true);
        assert.equal(status.recovered, 'recovered');
        assert.equal(status.replay, coverage === 'observed' ? 'displayed' : 'incomplete');
        assert.equal(warning, coverage === 'incomplete');
        assert.equal(status.selected, 0);
        assert.equal(status.count, 1);
        assert.equal(trace.coverage, coverage);
        assert.equal(trace.markers, 2396);
        assert.ok(trace.equal && trace.ordered && trace.lastReplay);
        assert.equal(trace.ranges, 885);
        await checkHistory(browser, hub, buffer);
        return { status, trace };
      }
      await hub.wait(async () => (await hub.terminal.buffer()).full.includes('Suspended until capacity resets.'),
        'Suspension guidance');
      const { full } = await hub.terminal.buffer();
      assert.match(full, /Execution output[\s\S]+hit your usage limit[\s\S]+Suspended until capacity resets/);
      assert.equal(full.split('Execution output').length, 2);
      const status = await mountedRunner(browser, 'page-status');
      assert.equal(status.count, 1);
      assert.equal(status.replay, 'uncorrelated');
      for (const phrase of ['Execution output', 'hit your usage limit', 'Suspended until capacity resets.']) {
        await hub.wait(async () => {
          const buffer = await hub.terminal.buffer();
          const line = buffer.full.split('\n').findIndex(row => row.includes(phrase));
          if (line < 0) return false;
          if (!buffer.visible.includes(phrase)) await hub.terminal.scroll(line - buffer.viewportY);
          const rows = await mountedRunner(browser, 'displayed-rows',
            { ...buffer.identity, generation: buffer.generation });
          return rows?.some(row => row.text.includes(phrase));
        }, 'Visible recovered Task output ' + phrase);
      }
      return status;
    },
  });
  if (!restartTab) return recovery;
  return defineNativeCase({
    id: 'task-suspended-restart', presentation: 'nonactivating', ready: recovery.ready,
    async run(browser) {
      return browser.getWindowRect();
    },
    async observe(browser) {
      const { tab, original } = await recovery.run(browser);
      const buffer = () => mountedRunner(browser, 'buffer');
      const displayed = async phrase => {
        const { generation, identity } = await buffer();
        const rows = await mountedRunner(browser, 'displayed-rows', { generation, ...identity });
        return rows?.some(row => row.text.includes(phrase));
      };
      await browser.waitUntil(async () => (await buffer()).full.includes('Suspended until capacity resets.')
        && (await mountedRunner(browser, 'page-status')).records[0]?.[0] === 'task-run').catch(async error => {
        console.log('Task before replacement', await mountedRunner(browser, 'page-status'), (await buffer()).full.slice(-400));
        throw error;
      });
      assert.equal((await mountedRunner(browser, 'page-status')).count, 1);
      await browser.waitUntil(() => displayed('Suspended until capacity resets.'));
      assert.equal(await mountedRunner(browser, 'select-text', 'Execution output'), 'Execution output');
      await browser.waitUntil(() => displayed('Execution output'));
      const hub = new HubActions(browser);
      console.log('Before restart', await mountedRunner(browser, 'live-position', 'mark'));
      const before = await visibleConnection(browser, installation);
      await hub.tabs.openMenu(tab);
      await hub.dom.click('.hub-context-menu [data-context-item="ready"]');
      await hub.wait(() => hub.observations.exited(before.session), 'Suspended Runner did not exit');
      const recovered = await wait(browser, 'recovered');
      assert.equal(recovered.workload, original.workload);
      assert.notEqual(recovered.session, original.session);
      await hub.wait(async () => !(await hub.tabs.restartStatus()).pending, 'Restart did not settle');
      const after = await visibleConnection(browser, installation);
      assert.equal(after.tab, tab);
      assert.notEqual(after.session, before.session);
      assert.deepEqual((await hub.tabs.restartStatus()).failures, []);
      await browser.waitUntil(async () => (await buffer()).full.includes('Recovery active.')).catch(async error => {
        console.log('Task after replacement', await mountedRunner(browser, 'page-status'), (await buffer()).full.slice(-400));
        throw error;
      });
      const output = (await buffer()).full;
      const status = await mountedRunner(browser, 'page-status');
      console.log('Recovery page', status, await mountedRunner(browser, 'live-position'));
      assert.equal(status.count, 1);
      assert.equal(output.split('Execution output').length, 2);
      assert.match(output, /hit your usage limit[\s\S]+Suspended until capacity resets[\s\S]+Recovery active/);
      assert.equal(status.replay, 'skipped');
      assert.equal(status.reason, 'suppressed');
      await browser.waitUntil(() => displayed('Execution output'));
      assert.equal(await mountedRunner(browser, 'select-text', 'Execution output'), 'Execution output');
      assert.equal(await mountedRunner(browser, 'copy-selection'), 'Execution output');
      console.log('Copied selection, returning to live', await mountedRunner(browser, 'scroll', 'bottom'));
      await browser.waitUntil(() => displayed('Recovery active.'));
      await hub.draft('runner', '/status');
      return { tab, original, recovered };
    },
  });
}
