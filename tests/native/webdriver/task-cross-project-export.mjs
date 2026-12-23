import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { settlementMs, startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { captureCopy } from './task-recovery-toast.mjs';
import { observePlayback } from './notification-sounds.mjs';
import { bundledSoundNames } from '../../fixtures/notification-audio.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased, workSubmissions } from './runner-observations.mjs';
import { interruptTask, reportOnly } from './task-interrupt-resume.mjs';
import { additional, openManager, press, waitForAction, workloadFixture } from './workload-management.mjs';
import { captureTabMenu, detachedHubReadiness, recoverExactInTab, recoverLastAfterRestart, recoverLastInTab, verifyTabDetach } from './runner-tab-menu.mjs';

const exec = promisify(execFile);
const menu = '.hub-context-menu';
const exportItem = menu + ' [data-context-item="export"]';
const exportDetail = exportItem + ' .hub-context-menu-detail';
const dialog = '.workload-dialog[open]';

async function traceZipResult(browser) {
  await browser.execute(() => {
    const native = window.__TAURI_INTERNALS__;
    window.zipProbeResults = [];
    return native.invoke('plugin:event|listen', { event: 'workload-management-result',
      target: { kind: 'WebviewWindow', label: 'main' },
      handler: native.transformCallback(({ payload }) => {
        if (payload.method === 'export.start') window.zipProbeResults.push(payload);
      }) });
  });
}

function verifyZipOperation(receipt) {
  assert.equal(receipt.outcome, 'success', JSON.stringify(receipt));
  assert.ok(receipt.operationId && Number.isInteger(receipt.workerId) && receipt.workload, JSON.stringify(receipt));
  return { operationId: receipt.operationId, workerId: receipt.workerId, archive: receipt.archive, workload: receipt.workload };
}

async function verifyTaskArchive(root, archive, record, other) {
  const python = path.join(root, 'local/runtime/python-env/Scripts/python.exe');
  const taskRoot = path.posix.join('workloads', 'task-run', record.targetFolder, record.task);
  const script = [
    'import json, posixpath, sys, zipfile',
    'with zipfile.ZipFile(sys.argv[1]) as archive:',
    '    manifest = json.loads(archive.read("export_manifest.json"))',
    '    header = json.loads(archive.read(posixpath.join(sys.argv[2], "task.json")))',
    '    state = json.loads(archive.read(posixpath.join(sys.argv[2], "workloads", sys.argv[3], "state.json")))',
    '    print(json.dumps([manifest["logical_identity"], header, state["task_workload_id"], archive.testzip()]))',
  ].join('\n');
  const [identity, header, workloadId, corrupt] = JSON.parse((await exec(python,
    ['-I', '-B', '-c', script, archive, taskRoot, record.workload],
    { windowsHide: true, timeout: startupMs })).stdout);
  assert.equal(corrupt, null);
  assert.deepEqual(identity, { target_folder: record.targetFolder, task_number: record.task });
  assert.deepEqual(header.target, record.target);
  assert.equal(String(header.task_number), record.task);
  assert.equal(workloadId, record.workload);
  const workloadIds = header.workloads.map(workload => workload.task_workload_id);
  assert.ok(workloadIds.includes(record.workload));
  assert.ok(!workloadIds.includes(other.workload));
  return { identity, target: header.target, workloadId: record.workload };
}

export async function verifyRecoveredDirectZip(hub, runnerRoot, tab, identity, archives) {
  const { browser, dom, tabs } = hub;
  await traceZipResult(browser);
  const receipts = [];
  for (const [index, archive] of archives.entries()) {
    await tabs.openMenu(tab);
    const label = (await dom.state(exportDetail))?.text;
    assert.equal(label, identity);
    const detail = await browser.execute(selector => {
      const node = document.querySelector(selector);
      const row = node.closest('button');
      const bounds = row.getBoundingClientRect();
      return {
        clipped: node.scrollWidth > node.clientWidth,
        full: row.title,
        smaller: parseFloat(getComputedStyle(node).fontSize) < parseFloat(getComputedStyle(row).fontSize),
        fits: bounds.right <= innerWidth && bounds.bottom <= innerHeight,
      };
    }, exportDetail);
    assert.deepEqual(detail, { clipped: true, full: identity, smaller: true, fits: true });
    if (!index && process.env.HUB_MENU_SCREENSHOTS) {
      const original = await hub.settings.appearance();
      for (const language of ['ko', 'en']) {
        for (const theme of ['light', 'black']) {
          await dom.key(menu, 'Escape');
          await hub.settings.edit('language', language);
          await hub.settings.setTheme(theme);
          const appearance = await hub.settings.appearance();
          assert.equal(appearance.language, language);
          assert.equal(appearance.theme, theme);
          await tabs.openMenu(tab);
          assert.equal((await dom.state(exportDetail))?.text, identity);
          await captureTabMenu(browser, 'long-' + language + '-' + theme);
        }
      }
      assert.deepEqual(await hub.settings.appearance(), original);
    }
    await dom.click(exportItem);
    let collisionText;
    if (index > 0) {
      await hub.wait(() => dom.state(dialog + ' .workload-primary'), 'No ZIP collision decision');
      assert.equal((await dom.state(dialog + ' .workload-decision-label')).text, identity);
      assert.equal(path.normalize((await dom.state(dialog + ' .workload-path')).text), path.normalize(archives[0]));
      collisionText = (await dom.state(dialog)).text;
      await dom.click(dialog + ' .workload-primary');
    }
    let notice;
    await hub.wait(async () => !!(notice = await browser.execute(index => window.zipProbeResults[index], index)),
      'No native ZIP export result', subagentCompletionMs);
    const operation = verifyZipOperation(notice);
    assert.equal(path.normalize(operation.archive), path.normalize(archive));
    assert.deepEqual(operation.workload, { kind: 'direct-run', identity, target_folder: '', role_id: '', run_id: '' });
    const python = path.join(runnerRoot, 'local/runtime/python-env/Scripts/python.exe');
    const read = 'import json, sys, zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n'
      + '    print(json.dumps([json.loads(z.read("export_manifest.json"))["logical_identity"], z.testzip()]))';
    const [archivedIdentity, corrupt] = JSON.parse((await exec(python, ['-I', '-B', '-c', read, archive],
      { windowsHide: true, timeout: startupMs })).stdout);
    assert.deepEqual(archivedIdentity, { runner_session_id: identity });
    assert.equal(corrupt, null);
    receipts.push({ label, collisionText, operation, archivedIdentity });
  }
  return receipts;
}

async function recoverTask(hub, runnerRoot, record) {
  await openManager(hub);
  const { browser, dom } = hub;
  const project = 'select[aria-label="Project"]';
  const discovery = 'select[aria-label="Discovery"]';
  await press(browser, '.workload-scopes', 'Task Run');
  let option;
  await hub.wait(async () => !!(option = (await dom.state(project))?.options?.find(item => item.label === record.project)),
    'Disposable Project missing: ' + record.project);
  await dom.changeValue(project, option.value);
  await dom.changeValue(discovery, 'recover');
  const row = '.workload-row[data-workload-id="' + record.task + '"]';
  await hub.wait(() => dom.state(row + ' [data-status="eligible"]'), 'Task recovery candidate missing: ' + record.project);
  await dom.click(row);
  await additional(browser, 'Recover');
  const status = '.workload-action-status[aria-label="Recover"]';
  const rendering = await waitForAction(hub, status);
  assert.ok(await dom.state(status + ' [data-status="recovered"]'), JSON.stringify(rendering));
  await browser.switchToWindow('main');
  let state;
  await hub.wait(async () => {
    state = await mountedRunner(browser, 'state');
    return state?.fresh && state.connectedLifecycle?.reference.task_workload_id === record.workload;
  }, 'Recovered Task was not shown in its Runner tab');
  const connection = await visibleConnection(browser, runnerRoot);
  assert.equal(connection.snapshot.observation.target.project, record.project);
  assert.equal(connection.snapshot.observation.execution.owned_execution_alive, false);
  assert.equal(workSubmissions(connection.snapshot).length, 0);
  return connection.tab;
}

async function chooseTaskExport(hub, tab, expected, base, action) {
  const { dom, browser, tabs } = hub;
  const count = await browser.execute(() => window.zipProbeResults.length);
  await tabs.openMenu(tab);
  const label = (await dom.state(exportDetail))?.text;
  assert.equal(label, expected);
  await dom.click(exportItem);
  if (action) {
    await hub.wait(() => dom.state(dialog + ' .workload-primary'), 'Task ZIP collision decision missing');
    assert.equal((await dom.state(dialog + ' .workload-decision-label')).text, expected);
    assert.equal(path.normalize((await dom.state(dialog + ' .workload-path')).text), base);
    assert.equal(await dom.state(dialog + ' button:not(.workload-primary, .workload-danger)'), null);
    await dom.click(dialog + ' ' + action);
  }
  let receipt;
  await hub.wait(async () => !!(receipt = await browser.execute(index => window.zipProbeResults[index], count)),
    'No settled Task ZIP result', subagentCompletionMs);
  return { label, receipt };
}

export function recoveredTaskCrossProjectExport(runnerRoot, id = 'recovered-cross-project-task-zip-export') {
  const detach = id === 'task-tab-detach';
  const taskActions = id === 'task-tab-finalize-settle';
  const fixtures = [workloadFixture(runnerRoot), workloadFixture(runnerRoot)];
  if (taskActions) fixtures.push(workloadFixture(runnerRoot));
  const archives = [];
  const ready = async browser => {
    if (taskActions) {
      await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.installation-setup[open]')));
      const [sound] = await bundledSoundNames();
      await browser.execute(sound => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
        version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
        desktopWorkCopyRevision: true, desktopWorkActivateHub: false,
        notificationSounds: { workCompleted: sound, userRequest: sound },
      })), sound);
      await browser.refresh();
    }
    await readyInstalledHub(browser, runnerRoot);
  };
  return defineNativeCase({
    id,
    presentation: 'background', configuredRunnerProfile: true,
    ready: detach || taskActions ? detachedHubReadiness(ready) : ready,
    ...(detach && { afterRestart: (browser, before) => recoverLastAfterRestart(browser, runnerRoot, before) }),
    async afterOwnedExit() {
      for (const archive of archives) await fs.rm(archive, { force: true });
      for (const fixture of fixtures) await fixture('cleanup-actions');
    },
    async run(browser) {
      const hub = new HubActions(browser);
      await hub.addRunner();
      const starter = await visibleConnection(browser, runnerRoot);
      const account = starter.snapshot.observation.session_config?.current_account;
      if (account?.agent_id !== 'codex' || !account.profile_name)
        throw new BlockedPrerequisite('The disposable Task recovery fixture requires an installed Codex profile.');
      const records = [];
      for (const fixture of fixtures) records.push(await fixture('paused-task', account.profile_name,
        ...(taskActions && fixture === fixtures[0] ? ['completed-turn'] : [])));
      assert.equal(records[0].task, records[1].task, 'Both Projects should have the same Task number');
      const tabs = [];
      if (taskActions) return verifyTabTaskActions(hub, runnerRoot, records);
      if (detach) return verifyTaskDetachAndRecover(hub, runnerRoot, records, archives);
      for (const record of records) tabs.push(await recoverTask(hub, runnerRoot, record));
      assert.notEqual(tabs[0], tabs[1]);
      await traceZipResult(browser);
      const exports = [];
      for (const [index, record] of records.entries()) {
        const base = path.join(runnerRoot, 'output', 'workloads', 'task-run-' + record.project + '-' + record.task + '.zip');
        const numbered = base.replace(/\.zip$/, '-2.zip');
        for (const archive of [base, numbered]) await assert.rejects(fs.stat(archive), { code: 'ENOENT' });
        archives.push(base, numbered);
        const expected = record.project + ' #' + record.task;
        for (const [action, archive] of [[null, base], ['.workload-primary', numbered], ['.workload-danger', base]]) {
          const { label, receipt } = await chooseTaskExport(hub, tabs[index], expected, base, action);
          const operation = verifyZipOperation(receipt);
          assert.equal(path.normalize(operation.archive), archive);
          assert.deepEqual(operation.workload, { kind: 'task-run', identity: record.task,
            target_folder: record.targetFolder, role_id: '', run_id: '' });
          const contents = await verifyTaskArchive(runnerRoot, archive, record, records[1 - index]);
          exports.push({ label, action, operation, contents });
        }
      }
      return { tabs, exports, source: 'recovered fixture Tasks with no Provider execution' };
    },
  });
}

async function verifyTabTaskActions(hub, root, [record, other, manual]) {
  const { browser, dom, tabs, observations, terminal } = hub;
  await browser.execute(observePlayback, true);
  await browser.execute(captureCopy);
  for (const target of [record, other]) {
    // Hold only the disposable checkout's post-publication fast-forward.
    await fs.writeFile(path.join(target.source, '.git/hooks/post-merge'), '#!/bin/sh\nsleep 15\n',
      { flag: 'wx', mode: 0o755 });
  }
  const tab = await recoverTask(hub, root, record);
  const connection = await visibleConnection(browser, root);
  await tabs.select(tab);
  await hub.draft('runner', 'Unsent native Task draft');
  await mountedRunner(browser, 'watch-task-operation', 'finalize');
  await tabs.selectSingleEntry();
  await tabs.openMenu(tab);
  await dom.click(menu + ' [data-context-item="finalize"]');
  assert.equal(await tabs.active(), tab);
  await dom.click('.tab-close-dialog[open] .tab-close-confirm');
  const errors = [];
  const recordError = async error => {
    errors.push(error);
    console.log('Operation verification', error.message, await browser.execute(() => ({
      trace: window.operationTrace, copies: window.copies.length, sounds: window.notificationProbe.starts,
    })));
  };
  await checkPublication(hub, connection, 'finalize').catch(recordError);
  console.log('Approved evidence', JSON.stringify(await mountedRunner(browser, 'finalize-evidence')));
  assert.equal((await dom.state('textarea[data-instruction]')).value, 'Unsent native Task draft');
  const second = await recoverTask(hub, root, other);
  const settlement = await visibleConnection(browser, root);
  assert.equal(settlement.tab, second);
  const result = await settleDetachedInTab(hub, root, other, manual, settlement).catch(recordError);
  await recoverTask(hub, root, manual);
  const interactive = await visibleConnection(browser, root);
  const admission = await browser.execute(id => window.__TAURI_INTERNALS__.invoke('runner_command', {
    epoch: window.__HUB_EPOCH__, id, command: '/finalize',
  }), interactive.session);
  assert.equal(admission.state, 'submitted');
  await hub.wait(async () => {
    const evidence = await mountedRunner(browser, 'finalize-evidence');
    return evidence.rows.some(row => /아니[요오]|\bNo\b/iu.test(row.text));
  }, 'Manual confirmation choices were absent').catch(async error => {
    console.log('Manual evidence', JSON.stringify(await mountedRunner(browser, 'finalize-evidence')));
    console.log('Manual status', (await observations.snapshot(interactive)).results.map(r => [r.phase, r.state, r.code]));
    throw error;
  });
  const prompt = (await terminal.buffer()).full;
  assert.ok(/finaliz|최종/u.test(prompt.toLowerCase()), 'Runner did not render Finalize output');
  assert.ok((await observations.snapshot(interactive)).results.some(r => r.id === admission.id));
  console.log('Manual evidence', JSON.stringify(await mountedRunner(browser, 'finalize-evidence')));
  if (errors.length) throw errors[0];
  return { ...result, manualPrompt: true, approved: tab };
}

async function checkPublication({ browser, observations, terminal }, connection, kind) {
  const trace = () => browser.execute(() => window.operationTrace);
  const index = await browser.execute(() => window.copies.length);
  await browser.waitUntil(async () => {
    const last = (await trace()).at(-1);
    return last.revision || last.stage !== 'waiting' && last.stage !== 'pending' || last.prompt;
  }, { timeout: settlementMs }).catch(async error => {
    const { features } = await observations.snapshot(connection);
    console.log(kind, await trace(), features.results.filter(r => r.feature === 'workload_actions')
      .map(r => [r.operation, r.state, r.phase, r.code]));
    throw error;
  });
  console.log(kind, await trace());
  const { revision } = (await trace()).at(-1);
  if (!revision) {
    const { features } = await observations.snapshot(connection);
    console.log(features.results.filter(r => r.operation === 'workload.' + kind)
      .map(r => [r.state, r.code, r.reply?.owner_status, r.reply?.retained_reason]));
    const lines = (await terminal.buffer()).full.split('\n');
    console.log(lines.filter(line => /failed|failure|unproven|실패|actual result|오류/i.test(line)).slice(-8));
    assert.fail(kind + ' did not publish');
  }
  await browser.waitUntil(async () => (await browser.getWindowHandles()).includes('desktop-notifications'),
    { timeoutMsg: 'Missing desktop popup window' });
  await browser.switchToWindow('desktop-notifications');
  try {
    await browser.waitUntil(() => browser.execute(() => {
      const card = [...document.querySelectorAll('.work-toast-card:not(:disabled)')]
        .find(row => row.querySelector('.work-toast-heading')?.textContent.includes('Work Completed'));
      if (!card) return false;
      card.click();
      return true;
    }), { timeoutMsg: 'Missing Work Completed card' }).catch(async error => {
      console.log('Popup headings', await browser.execute(() => [...document.querySelectorAll('.work-toast-heading')]
        .map(node => node.textContent)));
      throw error;
    });
  } finally { await browser.switchToWindow('main'); }
  const baseline = (await trace())[0].sounds;
  await browser.waitUntil(() => browser.execute((i, starts) =>
    window.copies.length > i && window.notificationProbe.starts > starts, index, baseline),
    { timeoutMsg: 'Completion card did not copy or start sound' });
  await verifyTermination(browser, trace, revision, index, baseline);
}

async function verifyTermination(browser, trace, revision, index, baseline) {
  assert.equal(await browser.execute(i => window.copies[i], index), revision);
  const atCopy = (await trace()).at(-1);
  console.log('Work Completed popup clicked, exact copy and audio started', atCopy, await browser.execute(() => performance.now()));
  await browser.waitUntil(async () => (await trace()).at(-1).stage !== 'pending', { timeout: settlementMs });
  const events = await trace();
  console.log('Termination', events.at(-1));
  assert.equal(events.at(-1).stage, 'succeeded');
  assert.ok(!events.some(event => event.prompt));
  assert.equal(atCopy.stage, 'pending');
  assert.equal(await browser.execute(() => window.notificationProbe.starts), baseline + 1);
}

function traceSettlement() {
  const times = window.settlementTimes = {};
  const mark = name => { times[name] ??= performance.now(); };
  const click = event => {
    if (event.target.closest('[data-context-item="settle"]')) mark('click');
  };
  document.addEventListener('click', click, true);
  const observer = new MutationObserver(() => {
    const activity = document.querySelector('.hub-activity');
    if (times.click && activity?.getClientRects().length && /Preparing settlement|정산 준비 중/u.test(activity.textContent))
      mark('preparing');
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  const callbacks = window.__TAURI_INTERNALS__.callbacks, set = callbacks.set;
  callbacks.set = function(id, callback) {
    return set.call(this, id, value => {
      if (value?.response?.result?.action === 'settle') mark('candidates');
      return callback(value);
    });
  };
  const fetch = window.fetch, bridge = window.chrome.webview, send = bridge.postMessage;
  function request(cmd, payload) {
    if (cmd === 'workload_management_submit' && payload.method.startsWith('workload.actions.'))
      mark(payload.method);
    if (cmd === 'runner_feature' && payload.request.request?.operation === 'workload.settle') mark('submit');
  }
  window.fetch = function(url, init) {
    const cmd = decodeURIComponent(new URL(url, location.href).pathname.slice(1));
    if (cmd === 'workload_management_submit' || cmd === 'runner_feature') request(cmd, JSON.parse(init.body));
    return fetch.call(this, url, init);
  };
  bridge.postMessage = function(raw) {
    const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    request(msg.cmd, msg.payload);
    return send.call(this, raw);
  };
  window.stopSettlementTrace = () => {
    observer.disconnect();
    document.removeEventListener('click', click, true);
    callbacks.set = set;
    window.fetch = fetch;
    bridge.postMessage = send;
    return times;
  };
}

async function settleDetachedInTab(hub, root, record, other, connection) {
  const { browser, dom, tabs, observations, terminal } = hub;
  await browser.execute(traceSettlement);
  assert.equal((await mountedRunner(browser, 'trace-settlement', settlementMs)).session, connection.session);
  await verifyTabDetach(hub, root, record.workload);
  const detached = await browser.execute(id => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))
    .tabs.find(tab => tab.id === id)?.detachedRecovery, connection.tab);
  assert.equal(detached?.reference.task_workload_id, record.workload);
  assert.deepEqual(detached?.project, record.target);
  await hub.draft('runner', 'Unsent settlement draft');
  await mountedRunner(browser, 'watch-task-operation', 'settle');
  await tabs.selectSingleEntry();
  await tabs.openMenu(connection.tab);
  await dom.click(menu + ' [data-context-item="settle"]');
  assert.equal(await tabs.active(), connection.tab);
  await checkPublication(hub, connection, 'settle');
  let receipt;
  await hub.wait(async () => {
    const snapshot = await observations.snapshot(connection);
    assert.ok(!snapshot.results.some(r => r.command === '/settle'), 'Runner opened ordinary selection instead of exact delivery');
    receipt = snapshot.features.results.find(r => r.operation === 'workload.settle'
      && (r.phase === 'completed' || ['failure', 'rejected', 'not-sent', 'outcome-unknown'].includes(r.state)));
    return !!receipt;
  }, 'Originating Runner did not complete the direct Settlement request', settlementMs);
  assert.equal(receipt.reply?.outcome, 'success', JSON.stringify(receipt));
  assert.ok(receipt.reply.selection.candidate_id.endsWith('@' + record.workload));
  await assert.rejects(fs.stat(record.worktree), { code: 'ENOENT' });
  assert.ok((await fs.stat(other.worktree)).isDirectory());
  assert.equal((await dom.state('textarea[data-instruction]')).value, 'Unsent settlement draft');
  await tabs.openMenu(connection.tab);
  assert.equal(await dom.state(menu + ' [data-context-item="settle"]'), null);
  await tabs.selectSingleEntry();
  await tabs.select(connection.tab);
  const times = await browser.execute(() => window.stopSettlementTrace());
  assert.ok(Number.isFinite(times.click));
  const elapsedMs = Object.fromEntries(Object.entries(times).map(([key, time]) => [key, time - times.click]));
  console.log('Tab settlement elapsed ms', elapsedMs);
  assert.equal(times['workload.actions.discover'], undefined);
  assert.ok(Number.isFinite(times['workload.actions.resolve']));
  const output = (await terminal.buffer()).full;
  assert.ok(/Worktree cleanup complete|작업 트리 정리 완료/iu.test(output),
    'Runner did not render settlement completion');
  return { tab: connection.tab, exactSettlement: receipt.reply.selection, elapsedMs };
}

async function verifyTaskDetachAndRecover(hub, root, records, archives) {
  const [original, next] = records;
  const nextTab = await recoverTask(hub, root, next);
  const nextReference = (await hub.observations.active()).connectedLifecycle.reference;
  await verifyTabDetach(hub, root, next.workload);
  const tab = await recoverTask(hub, root, original);
  assert.notEqual(tab, nextTab);
  const reference = (await hub.observations.active()).connectedLifecycle.reference;
  const detached = await verifyTabDetach(hub, root, original.workload);
  await traceZipResult(hub.browser);
  const base = path.join(root, 'output', 'workloads', 'task-run-' + original.project + '-' + original.task + '.zip');
  await assert.rejects(fs.stat(base), { code: 'ENOENT' });
  archives.push(base);
  const { receipt } = await chooseTaskExport(hub, tab, original.project + ' #' + original.task, base);
  verifyZipOperation(receipt);
  await recoverLastInTab(hub, root, reference);
  await verifyTabDetach(hub, root, original.workload);
  await recoverExactInTab(hub, root, nextReference);
  await hub.tabs.openMenu(tab);
  assert.equal((await hub.dom.state(exportDetail))?.text, next.project + ' #' + next.task);
  await hub.dom.key(menu, 'Escape');
  const restartDetach = await verifyTabDetach(hub, root, next.workload);
  return { detached: restartDetach, originalDetach: detached, restartReference: nextReference,
    archive: base, recovered: original.workload, newer: next.workload };
}

export function taskCrossProjectExport(runnerRoot) {
  const fixtures = [workloadFixture(runnerRoot), workloadFixture(runnerRoot)];
  const archives = [];
  return defineNativeCase({
    id: 'task-cross-project-zip-export',
    presentation: 'background',
    configuredRunnerProfile: true,
    async ready(browser) {
      await readyInstalledHub(browser, runnerRoot);
      if ((await fixtures[0]('check-settlement-notifications')).configured)
        throw new BlockedPrerequisite('Installed Runner has external Task settlement notifications configured.');
      await traceZipResult(browser);
    },
    async afterOwnedExit() {
      for (const archive of archives) await fs.rm(archive, { force: true });
      return Promise.all(fixtures.map(fixture => fixture('cleanup-actions')));
    },
    async run(browser) {
      const [first, second] = await Promise.all(fixtures.map(fixture => fixture('notification-project')));
      const hub = new HubActions(browser);
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const observe = () => hub.observations.snapshot(connection);
        const state = () => mountedRunner(browser, 'state');
        if (connection.snapshot.observation.run_mode !== 'task-run')
          throw new BlockedPrerequisite('Owned Runner must start in Task Run mode.');
        const submit = async (project, goal) => {
          await hub.draft('runner', 'Target\nOwner: Project\nProject: ' + project + '\n\nGoal\n' + goal);
          await hub.submit('runner');
        };
        const menuLabel = async ({ close = true } = {}) => {
          await hub.tabs.openMenu(connection.tab);
          const label = (await hub.dom.state(exportDetail))?.text;
          if (close) await hub.dom.key(menu, 'Escape');
          return label;
        };

        await submit(first.project, reportOnly);
        let prior;
        await hub.wait(async () => {
          prior = (await state())?.work;
          if (prior?.terminal) assert.equal(prior.outcome, 'succeeded', JSON.stringify(prior));
          return prior?.terminal && executionReleased(await observe());
        }, 'Previous Task did not complete and release its execution', subagentCompletionMs);
        const previousLabel = await menuLabel();
        assert.ok(previousLabel?.includes(first.project + ' #'), previousLabel);
        console.log('Previous export target:', previousLabel, prior.work_id.id);

        await submit(second.project, reportOnly + ' After the plan, run Start-Sleep -Seconds 100 once before finishing.');
        await hub.wait(async () => {
          const current = await state();
          if (current?.work?.work_id?.id === prior.work_id.id) return false;
          if (current?.work?.terminal) throw new Error('New Task settled before suspension: ' + JSON.stringify(current.work));
          return current?.fresh && current.work?.state === 'active'
            && current.observation.target.project === second.project
            && current.observation.execution.owned_execution_alive;
        }, 'New Task did not become active', subagentCompletionMs);
        await interruptTask(hub, observe);
        let reference;
        await hub.wait(async () => {
          const current = await state();
          const lifecycle = current?.connectedLifecycle;
          if (!current?.fresh || current.observation.execution.lifecycle_state !== 'TASK_SUSPENDED'
            || lifecycle?.reference.family !== 'task-run'
            || lifecycle.reference.task_workload_id !== current.work?.work_id?.id) return false;
          assert.equal(current.identity.session, connection.session);
          assert.equal(current.observation.target.project, second.project);
          reference = lifecycle.reference;
          return true;
        }, 'No exact suspended Task reference');
        console.log('Suspended export target:', second.project, JSON.stringify(reference));
        const expected = second.project + ' #' + reference.task_number;
        const base = path.join(runnerRoot, 'output', 'workloads',
          'task-run-' + second.project + '-' + reference.task_number + '.zip');
        const numbered = base.replace(/\.zip$/, '-2.zip');
        for (const archive of [base, numbered]) await assert.rejects(fs.stat(archive), { code: 'ENOENT' });
        archives.push(base, numbered);

        const exportZip = async collision => {
          const sequence = (await hub.logs.history()).records.at(-1)?.sequence ?? 0;
          const label = await menuLabel({ close: false });
          assert.ok(label?.endsWith(expected), label);
          await hub.dom.click(exportItem);
          let collisionText;
          if (collision) {
            await hub.wait(() => hub.dom.state(dialog + ' .workload-primary'), 'No ZIP collision decision');
            assert.equal((await hub.dom.state(dialog + ' .workload-decision-label')).text, label);
            assert.equal(path.normalize((await hub.dom.state(dialog + ' .workload-path')).text), base);
            collisionText = (await hub.dom.state(dialog)).text;
            console.log('ZIP collision decision:', collisionText);
            await hub.dom.click(dialog + ' .workload-primary');
          }
          let receipt;
          await hub.wait(async () => {
            receipt = (await hub.logs.history()).records.find(entry => entry.sequence > sequence && entry.operation === 'export.start'
              && entry.actual !== 'decision_required');
            return !!receipt;
          }, 'No settled ZIP export receipt', subagentCompletionMs);
          assert.equal(receipt.actual, 'success', JSON.stringify(receipt));
          const notice = await browser.execute(() => window.zipProbeResults.at(-1));
          const operation = verifyZipOperation(notice);
          assert.deepEqual(operation.workload, { kind: 'task-run', target_folder: second.project,
            identity: reference.task_number, role_id: '', run_id: '' });
          return { label, collisionText, operation };
        };
        const initial = await exportZip(false);
        const collision = await exportZip(true);

        const record = { task: reference.task_number, workload: reference.task_workload_id,
          target: second.target, targetFolder: collision.operation.workload.target_folder };
        const verified = [];
        for (const archive of archives) {
          verified.push({ archive, ...await verifyTaskArchive(runnerRoot, archive, record, { workload: prior.work_id.id }) });
        }
        return { session: connection.session, tab: connection.tab, previousLabel, previousWorkloadId: prior.work_id.id,
          reference, initial, collision, verified };
      } finally {
        await stopWatching(browser);
      }
    },
  });
}
