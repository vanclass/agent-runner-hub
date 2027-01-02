import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BlockedPrerequisite, defineNativeCase, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { settlementMs, startupMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyHub } from './probe.mjs';
import { workSubmissions } from './runner-observations.mjs';
import { ownedConnection, visibleConnection } from './runner-flow.mjs';
import { detachedHubReadiness, recoverExactInTab, recoverLastAfterRestart, recoverLastInTab, verifyTabDetach } from './runner-tab-menu.mjs';

const exec = promisify(execFile);
const label = 'workload-management';
const fixture = fileURLToPath(new URL('./workload-management-fixture.py', import.meta.url));
const discovery = '.workload-filters select[aria-label="Discovery"]';
const warning = 'details.workload-incomplete';

export function workloadFixture(root, { timeout = startupMs } = {}) {
  const identity = 'hub-probe-' + randomUUID().replaceAll('-', '') + '-long-workload-identity';
  const python = root && path.join(root, 'local/runtime/python-env/Scripts/python.exe');
  return async (operation, ...args) => JSON.parse((await exec(
    python, ['-I', '-B', fixture, root, identity, ...(operation ? [operation, ...args] : [])],
    { timeout, windowsHide: true })).stdout);
}

export async function writeExportPayload(directory, megabytes) {
  const file = await fs.open(path.join(directory, 'pool-export.bin'), 'wx');
  try {
    const block = randomBytes(1024 * 1024);
    for (let i = 0; i < megabytes; i++) await file.writeFile(block);
  } finally { await file.close(); }
}

export async function managementChildren(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  // Read only. The test never opens or terminates a process from this inventory.
  const command = '$children = Get-CimInstance Win32_Process -Filter "ParentProcessId = ' + pid + '"'
    + ' | Where-Object { $_.CommandLine -like \'* "manage" "--repo-root" *\' };'
    + ' ConvertTo-Json -Compress -InputObject @($children | Select-Object -ExpandProperty ProcessId)';
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
    { windowsHide: true, timeout: startupMs });
  return JSON.parse(stdout);
}

export async function setExternalCount(hub, count) {
  await hub.settings.edit('externalRunnerCount', count);
  assert.equal((await hub.settings.saved()).externalRunnerCount, count);
}

export async function additional(browser, text) {
  await browser.execute(() => {
    const row = document.querySelector('.workload-row[aria-pressed="true"]') ?? document.querySelector('.workload-row');
    if (!row) throw new Error('Workload row unavailable');
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true, cancelable: true }));
  });
  await press(browser, '.hub-context-menu', text);
}

export async function openManager(hub, compact = false) {
  const { browser } = hub;
  await browser.switchToWindow('main');
  if (compact) await hub.dom.click('[data-menu-trigger="compact"]');
  await hub.dom.click(compact ? '[data-menu-item="tools"]' : '[data-menu-trigger="tools"]');
  await hub.dom.click('[data-menu-item="workloads"]');
  assert.equal(await browser.execute(() => document.querySelector('#application-menu-panel') === null), true);
  await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Workload Management did not open');
  await browser.switchToWindow(label);
  await hub.wait(() => hub.dom.state(discovery), 'Workload Management controls did not render');
}

export async function press(browser, parent, text) {
  return browser.execute((parent, text) => {
    const button = Array.from(document.querySelectorAll(parent + ' button'))
      .find(node => node.textContent.trim() === text || node.getAttribute('aria-label') === text);
    if (!button || button.disabled) {
      const buttons = Array.from(document.querySelectorAll(parent + ' button'), node => node.textContent.trim());
      throw new Error('Unavailable control ' + text + ' in ' + parent + ' with buttons ' + JSON.stringify(buttons));
    }
    button.click();
  }, parent, text);
}

export async function capture(browser, name) {
  const snapshot = await browser.execute(() => {
    const main = document.querySelector('.workload-management');
    const box = query => document.querySelector(query)?.getBoundingClientRect().toJSON();
    const list = document.querySelector('.workload-list');
    const action = document.querySelector('.workload-action-status');
    return { theme: main.dataset.theme, viewport: [innerWidth, innerHeight], list: box('.workload-list'),
      internalHeading: !!main.querySelector('.workload-header, h1'),
      toolbar: box('.workload-toolbar'), selection: box('.workload-selection-count'), log: box('.workload-log'),
      action: box('.workload-action-status'), confirmation: box('.workload-dialog[open]'),
      horizontalOverflow: [main, list, action, document.querySelector('.workload-log-detail')]
        .some(node => node && node.scrollWidth > node.clientWidth),
      font: getComputedStyle(main).fontFamily };
  });
  if (process.env.HUB_WORKLOAD_SCREENSHOTS) {
    await fs.writeFile(path.join(process.env.HUB_WORKLOAD_SCREENSHOTS, name + '.png'), Buffer.from(await browser.takeScreenshot(), 'base64'));
  }
  assert.equal(snapshot.horizontalOverflow, false, JSON.stringify(snapshot));
  assert.ok(snapshot.list.height >= 90, JSON.stringify(snapshot));
  return snapshot;
}

async function observeListMenu(browser, selector) {
  return browser.execute(selector => {
    const row = document.querySelector(selector);
    row.scrollIntoView({ block: 'nearest' });
    row.focus();
    row.dispatchEvent(new MouseEvent('contextmenu', { clientX: innerWidth - 1, clientY: innerHeight - 1,
      button: 2, bubbles: true, cancelable: true }));
    return new Promise(resolve => requestAnimationFrame(() => {
      const menu = document.querySelector('.hub-context-menu');
      const box = menu?.getBoundingClientRect();
      const line = row.closest('.workload-line');
      const selected = getComputedStyle(line);
      const accent = selected.borderInlineStartColor;
      const placed = box && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
      const focused = menu?.contains(document.activeElement);
      menu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      resolve({ theme: document.querySelector('.workload-management').dataset.theme, placed, focused, accent,
        selection: row.getAttribute('aria-pressed'), viewport: [innerWidth, innerHeight] });
    }));
  }, selector).then(result => {
    assert.ok(result.placed && result.focused && result.selection === 'true', JSON.stringify(result));
    assert.ok(result.accent !== 'rgba(0, 0, 0, 0)', JSON.stringify(result));
    return result;
  });
}

async function removeOwned(root, identity, paths) {
  const boundary = await fs.realpath(root);
  for (const owned of paths) {
    const relative = path.relative(boundary, owned);
    assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative) && relative.includes(identity));
    const observed = await fs.lstat(owned).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!observed) continue;
    assert.equal(await fs.realpath(owned), owned);
    await fs.rm(owned, { recursive: observed.isDirectory(), maxRetries: 3 });
  }
}

async function managementDecision(hub, name) {
  const { browser } = hub;
  const panel = '.hub-operation-panel';
  const decision = panel + ' [data-operation-id^="workload-management:"][data-status="decision"]';
  await browser.switchToWindow('main');
  await hub.wait(() => hub.dom.state(panel), name + ' did not register in the main Hub');
  if (await hub.dom.state(panel + '[data-expanded="false"]')) await hub.dom.click(panel + ' .operation-toggle');
  await hub.wait(() => hub.dom.state(decision), name + ' decision did not appear in the main Hub');
  assert.equal((await hub.dom.state(decision + ' .operation-name')).text, name);
  const id = await browser.execute(selector => document.querySelector(selector).dataset.operationId, decision);
  await browser.switchToWindow(label);
  return id;
}

async function managementRetirement(hub, id) {
  await hub.browser.switchToWindow('main');
  await hub.wait(async () => !await hub.dom.state('[data-operation-id="' + id + '"]'),
    'Settled operation remained in the main Hub: ' + id);
  await hub.browser.switchToWindow(label);
}

async function prepareRecoveryConfirmation(hub, root, independentTab) {
  const destination = await hub.tabs.add('runner');
  await hub.edit('mode', 'issue-run');
  let connection;
  await hub.wait(async () => {
    connection = await hub.observations.active();
    return connection?.fresh && connection.observation.run_mode === 'issue-run';
  }, 'Disposable confirmation destination did not enter Issue Run mode');
  const bound = await ownedConnection(hub.browser, root, connection.identity.session);
  if (connection.observation.target.binding_state === 'unset') {
    await hub.edit('target', { binding_state: 'bound', owner: 'Workspace', project: '' });
    await hub.wait(async () => (await hub.observations.snapshot(bound)).observation.target.binding_state === 'bound',
      'Disposable destination Target did not bind');
  }
  const admission = await hub.browser.execute(id => window.__TAURI_INTERNALS__.invoke('runner_feature', { epoch: window.__HUB_EPOCH__,
    id, request: { feature: 'brief', request: { operation: 'brief.stage', api_version: 1, body: 'Disposable confirmation probe' } },
  }), connection.identity.session);
  assert.equal(admission.state, 'submitted');
  await hub.wait(async () => (await hub.observations.snapshot(bound)).features.results
    .some(result => result.id === admission.id && result.reply?.staging_status === 'staged'),
  'Runner did not stage the disposable Brief');
  await hub.tabs.requestRemoval(destination);
  if (await hub.tabs.removalPrompt()) await hub.tabs.confirmRemoval();
  await hub.tabs.select(independentTab);
}

async function cancelFiles(hub, connection, commandId) {
  const submit = request => hub.browser.execute((id, request) => window.__TAURI_INTERNALS__.invoke('runner_feature', { epoch: window.__HUB_EPOCH__,
    id, request: { feature: 'interaction', request: { api_version: 1, ...request } },
  }), connection.session, request);
  const read = await submit({ operation: 'interaction.observe' });
  assert.equal(read.state, 'submitted');
  assert.equal(read.generation, connection.generation);
  let view;
  await hub.wait(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    view = snapshot.features.results.find(result => result.id === read.id)?.reply?.interaction;
    return view?.state === 'active';
  }, 'Independent Runner lost its Files prompt');
  const cancel = await submit({ operation: 'interaction.respond', interaction_id: view.interaction_id, action: 'cancel' });
  assert.equal(cancel.state, 'submitted');
  assert.equal(cancel.generation, connection.generation);
  await hub.wait(async () => (await hub.observations.snapshot(connection)).results
    .some(result => result.id === commandId && result.phase === 'completed'),
  'Independent Files request did not settle');
}

async function selectedRecovery({ hub, root, open, python, tab, snapshots, exportProbe }) {
  const { browser } = hub;
  await hub.tabs.select(tab);
  let existing;
  await hub.wait(async () => (existing = await hub.observations.active())?.fresh, 'Independent Runner was not ready');
  const independentConnection = await ownedConnection(browser, root, existing.identity.session);
  const account = existing.observation.session_config?.current_account;
  if (account?.agent_id !== 'codex' || !account.profile_name)
    throw new BlockedPrerequisite('The disposable Direct recovery fixture requires an installed Codex profile.');
  const identity = 'hub-probe-' + randomUUID().replaceAll('-', '') + '-long-workload-identity';
  const record = JSON.parse((await exec(python, ['-I', '-B', fixture, root, identity, account.profile_name],
    { timeout: startupMs, windowsHide: true })).stdout);
  const archives = exportProbe ? [record.archive, record.archive.replace(/\.zip$/, '-2.zip')] : [];
  for (const archive of archives) await assert.rejects(fs.stat(archive), { code: 'ENOENT' });
  let safeToClean = true;
  let failure;
  let cancelled = false;
  const run = async () => {
    await open('recover');
    await hub.wait(() => browser.execute(() => Array.from(document.querySelectorAll('.workload-scopes button'))
      .some(button => button.textContent.trim() === 'Direct Run' && !button.disabled)),
    'Direct recovery scope did not become ready');
    await press(browser, '.workload-scopes', 'Direct Run');
    const row = '[data-workload-id="' + identity + '"]';
    await hub.wait(() => hub.dom.state(row + ' [data-status="eligible"]'), 'Disposable recovery candidate was unavailable');
    await browser.execute(row => document.querySelector(row).scrollIntoView({ block: 'nearest' }), row);
    await hub.dom.click(row);
    snapshots.push(await capture(browser, '407-recovery-candidate'));
    safeToClean = false;
    await additional(browser, 'Recover');
    try {
      await hub.wait(async () => await hub.dom.state('.workload-confirmation')
        || await hub.dom.state('.workload-action-status [data-status="recovered"]'), 'Runner did not settle or expose confirmation');
    } catch (error) {
      error.message += ' ' + ((await hub.dom.state('.workload-action-status'))?.text ?? '');
      throw error;
    }
  };
  try {
    await prepareRecoveryConfirmation(hub, root, tab);
    await hub.draft('runner', '/files');
    await hub.submit('runner');
    let activeFiles;
    await hub.wait(async () => {
      const native = await hub.observations.snapshot(independentConnection);
      activeFiles = native.results.find(result => result.command === '/files' && result.state === 'pending-interaction');
      return !!activeFiles;
    }, 'Independent Runner did not enter its Files interaction');
    await run();
    const size = await browser.getWindowRect();
    await browser.setWindowRect(size.x, size.y, 680, 495);
    await hub.wait(() => browser.execute(() => innerWidth < 700), 'Recovery window did not resize');
    snapshots.push(await capture(browser, '407-recovery-black-resized'));
    await browser.setWindowRect(size.x, size.y, size.width, size.height);
    if (await hub.dom.state('.workload-confirmation')) {
      await press(browser, '.workload-confirmation', 'Cancel');
      await hub.wait(() => hub.dom.state('.workload-action-status [data-status="cancelled"]'), 'Runner cancellation did not settle');
      safeToClean = true;
      cancelled = true;
      await browser.switchToWindow('main');
      assert.equal(await hub.tabs.active(), tab);
      await hub.settings.setTheme('light');
      await run();
      if (await hub.dom.state('.workload-confirmation')) await hub.dom.click('.workload-confirm-choice:last-child');
    }
    await hub.wait(() => hub.dom.state('.workload-action-status [data-status="recovered"]'), 'Exact recovery did not settle');
    snapshots.push(await capture(browser, '407-recovery-result'));
    await browser.switchToWindow('main');
    let adopted;
    await hub.wait(async () => {
      const observed = await hub.observations.active();
      if (!observed?.fresh || observed.identity.session === existing.identity.session) return false;
      adopted = observed.identity;
      return true;
    }, 'Recovered Runner tab was not displayed');
    const adoptedConnection = await ownedConnection(browser, root, adopted.session);
    const snapshot = await hub.observations.snapshot(adoptedConnection);
    const receipt = snapshot.features.results.find(result => result.operation === 'recovery.adopt' && result.state === 'accepted');
    assert.equal(receipt?.reply?.reference?.session_id, identity);
    assert.equal(workSubmissions(snapshot).length, 0);
    assert.equal(snapshot.observation.execution.owned_execution_alive, false);
    const independent = await hub.observations.snapshot(independentConnection);
    assert.equal(independent.observation.run_mode, existing.observation.run_mode);
    assert.deepEqual(independent.observation.target, existing.observation.target);
    assert.equal(independent.results.find(result => result.id === activeFiles.id)?.state, 'pending-interaction');
    await cancelFiles(hub, independentConnection, activeFiles.id);
    const adoptedTab = await hub.tabs.active();
    const exportResult = exportProbe && await exportProbe(hub, root, adoptedTab, identity, archives);
    await hub.tabs.requestRemoval(adoptedTab);
    if (await hub.tabs.removalPrompt()) await hub.tabs.confirmRemoval();
    await hub.wait(() => hub.observations.exited(adopted.session), 'Recovered probe Runner did not exit');
    safeToClean = true;
    return { cancelled, recovered: true, independentRunner: 'same connection, binding and active Files request',
      automaticExecution: false, exportResult };
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (safeToClean) await removeOwned(root, identity, [record.session, record.workload, ...archives]).catch(cleanup => {
      if (!failure) throw cleanup;
      failure.message += ' Fixture cleanup: ' + cleanup.message;
    });
  }
}

async function verifyManagementCleanup(hub, { row, record, openSelection, settle, exports }) {
  const { browser } = hub;
  await hub.dom.changeValue(discovery, 'cleanup');
  await openSelection();
  await additional(browser, 'Delete Workload');
  const dialog = '.workload-dialog[open]';
  await hub.wait(() => hub.dom.state(dialog), 'Cleanup confirmation missing');
  assert.ok((await hub.dom.state(dialog)).text.includes(record.workload));
  const id = await managementDecision(hub, 'Delete Workload');
  await press(browser, dialog, 'Delete Workload');
  await settle('removed');
  if (!await hub.dom.state('.workload-log-list')) await hub.dom.click('.workload-log-bar button');
  await hub.dom.click('.workload-log-row[data-method="cleanup.start"] button');
  await hub.wait(() => hub.dom.state('.workload-effect-status [data-status="removed"]'),
    'Runner did not report primary workload removal');
  await assert.rejects(fs.stat(record.workload), { code: 'ENOENT' });
  await hub.wait(async () => !await hub.dom.state(row), 'Removed workload remained in the current inventory');
  await managementRetirement(hub, id);
  await hub.dom.changeValue(discovery, 'history');
  assert.ok(await hub.dom.state('.workload-list'), 'Cached export inventory was not available on return');
  assert.equal(await hub.dom.state(row), null, 'Removed workload remained in cached export inventory');
  const history = await browser.execute(() => Array.from(document.querySelectorAll('.workload-log-row[data-method]'),
    entry => [entry.dataset.method, entry.querySelector('[data-status]').dataset.status]));
  const exportReceipts = exports.reduce((count, item) => count + 2 + item.dismissed.length, 0);
  assert.deepEqual(history, [['cleanup.start', 'removed'], ...exports.toReversed().flatMap(item => [
    ['export.start', 'success'], ...Array.from({ length: 1 + item.dismissed.length }, () => ['export.prepare', 'success']),
  ])]);
  assert.equal(history.length, exportReceipts + 1);
  for (const { archive } of exports) assert.ok((await fs.stat(archive)).size > 0);
  await browser.closeWindow();
  await browser.switchToWindow('main');
  return { exports, cleanup: { id, primaryRemoved: true, cachedInventoriesUpdated: true }, history };
}

async function verifyManagementSettlement(hub, { row, record, numbered, openSelection, settle, reportManagementLog }) {
  const { browser } = hub;
  const dialog = '.workload-dialog[open]';
  const exports = [];
  for (const [choice, archive] of [['Export ZIP', record.archive], ['Create Numbered Copy', numbered]]) {
    await additional(browser, 'Export ZIP');
    await hub.wait(() => hub.dom.state(dialog), 'Export decision missing: ' + choice)
      .catch(reportManagementLog);
    assert.ok((await hub.dom.state(dialog)).text.includes(record.archive));
    assert.equal((await hub.dom.state(dialog + ' h2')).focused, true);
    const archiveBefore = choice === 'Export ZIP' ? undefined : await fs.readFile(record.archive);
    const dismissed = [];
    for (const dismissal of ['backdrop', 'cancel']) {
      const id = await managementDecision(hub, 'Export ZIP');
      await hub.dom.dialogGesture(dialog, false, true);
      assert.ok(await hub.dom.state(dialog));
      if (dismissal === 'backdrop') await hub.dom.dialogGesture(dialog, true);
      else assert.equal(await hub.dom.dispatch(dialog, 'cancel'), false);
      await hub.wait(async () => !await hub.dom.state(dialog), 'Dismissed ZIP decision stayed open');
      await managementRetirement(hub, id);
      dismissed.push({ dismissal, id });
      if (archiveBefore) assert.deepEqual(await fs.readFile(record.archive), archiveBefore);
      else await assert.rejects(fs.stat(record.archive), { code: 'ENOENT' });
      await assert.rejects(fs.stat(numbered), { code: 'ENOENT' });
      await additional(browser, 'Export ZIP');
      await hub.wait(() => hub.dom.state(dialog), 'ZIP decision could not be opened again');
    }
    const id = await managementDecision(hub, 'Export ZIP');
    await press(browser, dialog, 'Export ZIP');
    await settle('success');
    if (!await hub.dom.state('.workload-log-list')) await hub.dom.click('.workload-log-bar button');
    const receipt = '.workload-log-row[data-method="export.start"] button';
    await hub.dom.click(receipt);
    await hub.wait(async () => (await hub.dom.state('.workload-effect .workload-path'))?.text === archive,
      'Runner did not report the expected published archive: ' + archive);
    await hub.dom.click(receipt);
    const zip = await fs.open(archive);
    try {
      const header = Buffer.alloc(4);
      await zip.read(header);
      assert.equal(header.toString('hex'), '504b0304');
    } finally { await zip.close(); }
    await managementRetirement(hub, id);
    exports.push({ choice, archive, id, dismissed });
  }
  return await verifyManagementCleanup(hub, { row, record, openSelection, settle, exports });
}

export function observePoolExports(browser) {
  return browser.execute(() => {
    const native = window.__TAURI_INTERNALS__;
    window.externalPoolProbe = [];
    window.submitPoolProbe = identity => new Promise((registered, rejected) => {
      const job = { identity, assigned: [], accepted: [], running: false };
      const callback = native.transformCallback(({ message, end }) => {
        if (end) native.unregisterCallback(callback);
        if (message?.kind === 'queued') {
          job.queuedAt = performance.timeOrigin + performance.now();
          registered();
        }
        if (message?.kind === 'assigned') {
          job.assigned.push(message.workerId);
          job.assignedAt = performance.timeOrigin + performance.now();
        }
        if (message?.kind === 'accepted') job.accepted.push(message.response.result.operation_id);
        if (message?.kind === 'progress') job.running = message.response.result.state === 'running';
      });
      const workload = { kind: 'direct-run', identity, target_folder: '', role_id: '', run_id: '' };
      void native.invoke('workload_management_submit', {
        jobId: crypto.randomUUID(), method: 'workload.export.start', updates: '__CHANNEL__:' + callback,
        params: { scope: { kind: 'direct-run' }, workload },
      }).then(result => { job.result = result; registered(); }, error => {
        job.error = String(error?.detail ?? error);
        rejected(job.error);
      });
      window.externalPoolProbe.push(job);
    });
  });
}

async function exerciseExternalPool(hub, pid, original, records) {
  const { browser } = hub;
  const jobs = () => browser.execute(() => window.externalPoolProbe);
  await browser.execute(() => {
    const updates = window.poolUsage = new Set();
    const observe = () => {
      const control = document.querySelector('.operation-toggle');
      if (control) updates.add(control.getAttribute('aria-label'));
    };
    new MutationObserver(observe).observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label'],
    });
    observe();
  });
  await observePoolExports(browser);
  await browser.execute(async records => {
    for (const { identity } of records) await window.submitPoolProbe(identity);
  }, records.slice(0, 2));
  const twoActive = async () => {
    const current = await jobs();
    assert.ok(current.every(job => !job.error), JSON.stringify(current));
    return current.filter(job => job.running && !job.result).length === 2;
  };
  await hub.wait(twoActive, 'Two actual exports did not occupy separate Workers');
  await browser.execute(identity => window.submitPoolProbe(identity), records[2].identity);
  await setExternalCount(hub, 1);
  let reduced;
  await hub.wait(async () => (reduced = await managementChildren(pid)).length === 1,
    'Surplus Worker did not retire when its export settled');
  const waiting = await jobs();
  const usage = await browser.execute(() => [...window.poolUsage]);
  assert.ok(usage.some(label => label.includes('2 / 1 assigned')), JSON.stringify(usage));
  assert.equal(waiting.length, 3);
  assert.equal(waiting[2].assigned.length, 0, 'Waiting export acquired a retiring Worker');
  assert.equal(waiting.filter(job => job.result).length, 1, 'Expected the other original export to remain active');
  await setExternalCount(hub, 2);
  await hub.wait(async () => {
    const current = await jobs();
    return current[2].assigned.length === 1 && current.slice(0, 2).some(job => !job.result);
  }, 'Increase did not dispatch the waiting export while the surviving Worker was active');
  const expanded = await managementChildren(pid);
  assert.equal(expanded.length, 2);
  assert.ok(expanded.includes(reduced[0]) && original.includes(reduced[0]));
  await hub.wait(async () => (await jobs()).every(job => job.result), 'Native ZIP results did not settle');
  const results = (await jobs()).map((job, index) => {
    assert.deepEqual(job.assigned, [job.result.workerId]);
    assert.deepEqual(job.accepted, [job.result.operation.operation_id]);
    assert.equal(job.result.response.domain, 'workload');
    assert.equal(job.result.operation.result.status, 'success');
    assert.equal(job.result.operation.workload.identity, records[index].identity);
    assert.equal(path.normalize(job.result.operation.result.archive), path.normalize(records[index].archive));
    return { worker: job.result.workerId, operation: job.result.operation.operation_id };
  });
  assert.equal(new Set(results.map(result => result.worker)).size, 3);
  assert.equal(new Set(results.map(result => result.operation)).size, 3);
  await Promise.all(records.map(async ({ archive }) => assert.ok((await fs.stat(archive)).size > 0)));
  return { original, reduced, expanded, usage, results, childrenAtSettlement: 0 };
}

export const externalWorkPoolCase = root => defineNativeCase({
  id: 'external-work-pool', presentation: 'background', configuredRunnerProfile: true, concurrent: true,
  async ready(browser) {
    await readyHub(browser);
    await browser.execute(() => {
      const startup = window.externalStartup = [];
      let opened = false;
      const watch = new MutationObserver(() => {
        const toggle = document.querySelector('.operation-toggle');
        if (!opened && toggle?.getAttribute('aria-expanded') === 'false') {
          opened = true;
          toggle.click();
        }
        const usage = document.querySelector('.operation-usage')?.textContent;
        if (usage && startup.at(-1) !== usage) startup.push(usage);
        if (usage?.includes('2 starting')) watch.disconnect();
      });
      watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await workloadManagementCase(root).ready(browser);
  },
  async run(browser, { snapshot }) {
    const hub = new HubActions(browser);
    const { pid } = await snapshot();
    let original;
    await hub.wait(async () => (original = await managementChildren(pid)).length === 2,
      'Default external Runner count was unavailable');
    const startup = await browser.execute(() => window.externalStartup);
    assert.ok(startup.some(text => text.includes('0 / 2 assigned') && text.includes('2 starting')), JSON.stringify(startup));
    const python = path.join(root, 'local/runtime/python-env/Scripts/python.exe');
    const records = [];
    try {
      for (const size of [192, 768, 1]) {
        const identity = 'hub-probe-' + randomUUID().replaceAll('-', '') + '-long-workload-identity';
        const { stdout } = await exec(python, ['-I', '-B', fixture, root, identity], { timeout: startupMs, windowsHide: true });
        const record = { ...JSON.parse(stdout), identity };
        records.push(record);
        await writeExportPayload(record.workload, size);
      }
      return { startup, ...await exerciseExternalPool(hub, pid, original, records) };
    } finally {
      await browser.execute(() => window.__TAURI_INTERNALS__.invoke('external_work_settle'));
      await hub.wait(async () => (await managementChildren(pid)).length === 0, 'Hub did not settle every management child');
      for (const { identity, session, workload, archive } of records)
        await removeOwned(root, identity, [session, workload, archive]);
    }
  },
});

export const workloadManagementCase = (root, id = 'workload-management') => defineNativeCase({
  id, presentation: 'background', configuredRunnerProfile: true,
  async ready(browser) {
    if (!root) throw new BlockedPrerequisite('Pass --runner-root for the existing Runner.');
    await readyHub(browser);
    const hub = new HubActions(browser);
    await hub.settings.edit('language', 'en');
    await hub.wait(async () => (await hub.settings.appearance()).language === 'en',
      'English labels did not settle in the isolated Hub profile');
    await hub.installationPath(root);
    const result = await hub.verifyInstallation();
    assert.equal(result.rejection, null, JSON.stringify(result));
  },
  async run(browser) {
    const hub = new HubActions(browser);
    const suffix = randomUUID().replaceAll('-', '');
    const identity = 'hub-probe-' + suffix + '-long-workload-identity';
    const python = path.join(root, 'local/runtime/python-env/Scripts/python.exe');
    const record = JSON.parse((await exec(python, ['-I', '-B', fixture, root, identity],
      { timeout: startupMs, windowsHide: true })).stdout);
    const row = '[data-workload-id="' + identity + '"]';
    let confirmedHiddenCancellation = false;
    const reportManagementLog = async error => {
      const detail = await browser.execute(() => ({
        log: document.querySelector('.workload-log-bar')?.textContent,
        diagnostic: document.querySelector('.workload-log-detail')?.textContent,
      }));
      throw new Error(`${error.message} (${JSON.stringify({ ...detail, confirmedHiddenCancellation })})`, { cause: error });
    };
    const settle = status => hub.wait(() => hub.dom.state('.workload-log-bar [data-status="' + status + '"]'),
      'Runner did not report ' + status).catch(reportManagementLog);
    const openSelection = async () => {
      try {
        await hub.wait(() => hub.dom.state(row), 'Disposable Runner workload missing');
      } catch (error) {
        const observation = await browser.execute(() => ({
          filter: document.querySelector('.workload-filters select')?.value,
          scope: document.querySelector('.workload-scopes [aria-current="true"]')?.textContent,
          empty: document.querySelector('.workload-empty')?.textContent,
          rows: document.querySelectorAll('.workload-list .workload-row').length,
        }));
        throw new Error(`${error.message} (${JSON.stringify(observation)})`, { cause: error });
      }
      await browser.execute(row => document.querySelector(row).scrollIntoView({ block: 'nearest' }), row);
      await hub.dom.click(row);
    };
    const snapshots = [];
    const numbered = record.archive.replace(/\.zip$/, '-2.zip');
    try {
      if (id === 'workload-management-settlement') {
        await openManager(hub);
        await openSelection();
        return await verifyManagementSettlement(hub, { row, record, numbered, openSelection, settle, reportManagementLog });
      }
      const menuOrder = await browser.execute(() => [...document.querySelectorAll('[data-menu-trigger]:not([data-menu-trigger="compact"])')]
        .map(button => button.dataset.menuTrigger));
      assert.deepEqual(menuOrder, ['runner', 'project', 'view', 'tools', 'settings', 'help']);
      const tab = await hub.tabs.add('runner');
      const tabs = await browser.execute(() => [...document.querySelectorAll('.runner-row')].map(row => row.dataset.runnerId));
      await openManager(hub);
      assert.equal(await browser.execute(selector => document.querySelector(selector).value, discovery), 'history');
      await openSelection();
      const regularSelection = await observeListMenu(browser, row);
      assert.equal(regularSelection.theme, 'light');
      const displayedLastUsed = await browser.execute(selector => document.querySelector(selector + ' time')?.dateTime, row);
      assert.equal(Date.parse(displayedLastUsed), Date.parse(record.lastUsed));
      await additional(browser, 'Edit Tag');
      await hub.wait(() => hub.dom.state('.workload-tag-input input'), 'Tag dialog unavailable');
      const panel = '.hub-operation-panel';
      const operation = panel + ' [data-operation-id^="workload-management:"]';
      await browser.switchToWindow('main');
      await hub.wait(() => hub.dom.state(panel + '[data-expanded="false"]'), 'Tag decision did not register in the main Hub');
      await hub.dom.click(panel + ' .operation-toggle');
      assert.equal((await hub.dom.state(operation + '[data-status="decision"] .operation-name')).text, 'Save Tag');
      await browser.switchToWindow(label);
      await hub.dom.changeValue('.workload-tag-input input', 'Native workload probe');
      await press(browser, '.workload-dialog', 'Save Tag');
      await hub.wait(async () => (await hub.dom.state(row))?.text.includes('Native workload probe'), 'Tag was not retained');
      await browser.switchToWindow('main');
      await hub.wait(async () => !await hub.dom.state(panel), 'Saved tag did not settle in the main Hub panel');
      await browser.switchToWindow(label);
      await browser.closeWindow();
      await browser.switchToWindow('main');
      assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('.runner-row')].map(row => row.dataset.runnerId)), tabs);
      assert.equal(await hub.tabs.active(), tab);
      await hub.settings.setTheme('black');
      const mainSize = await browser.getWindowRect();
      await browser.setWindowRect(mainSize.x, mainSize.y, 440, mainSize.height);
      await hub.wait(() => browser.execute(() => innerWidth <= 460), 'Compact menu did not become available');
      await openManager(hub, true);
      assert.equal(await browser.execute(selector => document.querySelector(selector).value, discovery), 'history');
      assert.equal((await hub.dom.state('.workload-selection-count')).text, '1 selected');
      const managementSize = await browser.getWindowRect();
      await browser.setWindowRect(managementSize.x, managementSize.y, 680, 495);
      await hub.wait(() => browser.execute(() => innerWidth < 700 &&
        document.querySelector('.workload-management').dataset.theme === 'black'), 'Compact black list unavailable');
      const compactSelection = await observeListMenu(browser, row);
      await browser.switchToWindow('main');
      await browser.setWindowRect(mainSize.x, mainSize.y, mainSize.width, mainSize.height);
      await browser.switchToWindow(label);
      const payloadPath = path.join(record.workload, 'export-cancellation.bin');
      const payload = await fs.open(payloadPath, 'wx');
      try {
        const chunk = randomBytes(1024 * 1024);
        for (let i = 0; i < 112; i++) await payload.writeFile(chunk);
      } finally { await payload.close(); }
      await additional(browser, 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'),
        'Cancellation export confirmation missing after verified cross-window tag settlement').catch(reportManagementLog);
      await browser.switchToWindow('main');
      await hub.wait(() => hub.dom.state(panel + '[data-expanded="false"]'), 'Management export never registered in the main Hub');
      await hub.dom.click(panel + ' .operation-toggle');
      await hub.dom.click(operation + ' .operation-row');
      const request = await browser.execute(selector => document.querySelector(selector).dataset.operationId, operation);
      assert.equal((await hub.dom.state(operation + ' .operation-state')).text, 'Choose how to continue');
      await browser.switchToWindow(label);
      await press(browser, '.workload-dialog', 'Export ZIP');
      await browser.closeWindow();
      await browser.switchToWindow('main');
      const running = '[data-operation-id="' + request + '"][data-status="running"]';
      await hub.wait(() => hub.dom.state(running + ' .operation-detail-actions button'),
        'Hidden management export did not advertise cancellation').catch(async error => {
        await openManager(hub);
        await reportManagementLog(error);
      });
      await press(browser, running + ' .operation-detail-actions', 'Cancel Export');
      await hub.wait(async () => !await hub.dom.state(running), 'Management export did not leave running state after cancellation');
      await hub.wait(async () => !await hub.dom.state('[data-operation-id="' + request + '"]'), 'Cancelled export remained in the panel');
      await openManager(hub);
      if (!await hub.dom.state('.workload-log-list')) await hub.dom.click('.workload-log-bar button');
      await hub.wait(() => hub.dom.state('.workload-log-list [data-status="cancelled"]'),
        'Runner did not settle export cancellation').catch(reportManagementLog);
      await assert.rejects(fs.stat(record.archive), { code: 'ENOENT' });
      confirmedHiddenCancellation = true;
      await removeOwned(root, identity, [payloadPath]);
      await additional(browser, 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Export confirmation missing').catch(reportManagementLog);
      await press(browser, '.workload-dialog', 'Export ZIP');
      await settle('success');
      assert.ok((await fs.stat(record.archive)).size > 0);
      await additional(browser, 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Collision confirmation missing').catch(reportManagementLog);
      await press(browser, '.workload-dialog', 'Export ZIP');
      await settle('success');
      assert.ok((await fs.stat(numbered)).size > 0);
      await additional(browser, 'Recover');
      await hub.wait(() => hub.dom.state('.workload-candidate-options'), 'Resolved candidates unavailable');
      const resolution = await hub.dom.state('.workload-dialog');
      assert.match(resolution.text, /eligible|unavailable|blocked|incomplete/i);
      const decision = await browser.execute(() => {
        const dialog = document.querySelector('.workload-dialog[open]');
        const body = dialog.querySelector('.workload-candidate-options');
        const footer = dialog.querySelector('footer').getBoundingClientRect();
        return { text: body.innerText, expanded: !!body.querySelector('details[open]'),
          width: dialog.offsetWidth, overflow: body.scrollWidth - body.clientWidth,
          visible: footer.bottom <= innerHeight && footer.top >= body.getBoundingClientRect().bottom - 1,
          actionable: !!dialog.querySelector('.workload-primary') };
      });
      assert.ok(decision.text.includes(identity) && !decision.expanded && decision.visible &&
        decision.overflow === 0 && decision.width <= 620, JSON.stringify(decision));
      await press(browser, '.workload-dialog', decision.actionable ? 'Cancel' : 'Close');
      await fs.rename(record.workload, record.workload + '-missing');
      try {
        await additional(browser, 'Open Workload Folder');
        await settle('failure');
        assert.match((await hub.dom.state('.workload-problem')).text, /folder is unavailable/i);
      } finally { await fs.rename(record.workload + '-missing', record.workload); }
      await press(browser, '.workload-toolbar', 'Open Export Folder');
      await additional(browser, 'Open Workload Folder');
      await hub.dom.changeValue(discovery, 'cleanup');
      await openSelection();
      await additional(browser, 'Delete Workload');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Cleanup confirmation missing');
      await press(browser, '.workload-dialog', 'Delete Workload');
      await settle('removed');
      await hub.dom.click('.workload-log-row[data-method="cleanup.start"] button');
      assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('.workload-log-row')]
        .filter(button => button.textContent.includes('Open Workload Folder'))
        .map(button => button.querySelector('[data-status]').dataset.status)), ['failure']);
      await hub.wait(() => hub.dom.state('.workload-effect-status [data-status="removed"]'), 'Primary removal result missing');
      assert.match((await hub.dom.state('.workload-effect')).text, /Primary workload/);
      snapshots.push(await capture(browser, '409-workload-cleanup'));
      await assert.rejects(fs.stat(record.workload), { code: 'ENOENT' });
      assert.ok((await fs.stat(record.archive)).size > 0);
      await browser.closeWindow();
      await browser.switchToWindow('main');
      return { menuOrder, snapshots, regularSelection, compactSelection, tag: 'persisted',
        export: ['original', 'numbered', 'cancelled from the main panel while management was hidden'],
        folder: ['export folder dispatch', 'missing-folder diagnostic'], cleanup: 'removed', tabs };
    } finally {
      await removeOwned(root, identity, [record.session, record.workload, record.archive, numbered]);
    }
  },
});

async function selectActionCandidate(hub, open, record, action, identity, destination) {
  await open(action);
  if (action === 'recover') await press(hub.browser, '.workload-scopes', 'Issue Run');
  if (action === 'settle') {
    const selector = 'select[aria-label="Project"]';
    let project;
    await hub.wait(async () => {
      project = (await hub.dom.state(selector))?.options?.find(option => option.label === record.project);
      return !!project;
    }, 'Disposable Settlement Project was unavailable');
    await hub.dom.changeValue(selector, project.value);
  }
  const row = '[data-workload-id="' + identity + '"]';
  await hub.wait(() => hub.dom.state(row + ' [data-status="eligible"]'), 'Exact ' + action + ' candidate was unavailable');
  await hub.browser.execute(row => document.querySelector(row).scrollIntoView({ block: 'nearest' }), row);
  await hub.dom.click(row);
  if (destination) {
    await additional(hub.browser, 'Choose Runner…');
    await press(hub.browser, '.recovery-switch', 'Existing Runner');
    const selector = '.recovery-tabs [data-runner-id="' + destination + '"]';
    try {
      await hub.wait(() => hub.dom.state(selector + ' input:enabled'), 'Expected idle tab was not available');
    } catch (error) {
      error.message += ' ' + (await hub.dom.state('.recovery-picker'))?.text;
      throw error;
    }
    await hub.dom.click(selector);
    await hub.dom.click('.workload-dialog .workload-primary');
  } else await additional(hub.browser, { recover: 'Recover', reissue: 'Reissue', settle: 'Force Publish' }[action]);
  return row;
}

export async function waitForAction(hub, status) {
  const choices = '.workload-confirmation[aria-busy="false"] .workload-confirm-choice:enabled';
  const prompts = [];
  await hub.wait(async () => {
    if (await hub.dom.state(status + ' [data-status]')) return true;
    if (!await hub.dom.state(choices)) return false;
    const prompt = (await hub.dom.state('.workload-confirmation')).text;
    if (prompts.includes(prompt)) return false;
    const count = await hub.browser.execute(selector => document.querySelectorAll(selector).length, choices);
    assert.equal(count, 1, 'Expected an unambiguous Runner confirmation');
    await hub.dom.click(choices);
    prompts.push(prompt);
    return false;
  }, 'Hub action did not reach a final result');
  const banner = (await hub.dom.state(status)).text;
  await hub.dom.click(status + ' button');
  const diagnostics = (await hub.dom.state('.workload-log')).text;
  return { banner, diagnostics, prompts };
}

export async function runCandidateBatch(hub, root, open, action, identities) {
  const { browser } = hub;
  await browser.switchToWindow('main');
  const before = await hub.tabs.inventory();
  const priorIds = new Set(before.domains.flatMap(domain => domain.tabs.map(tab => tab.id)));
  await open(action);
  if (action === 'recover') await press(browser, '.workload-scopes', 'Direct Run');
  for (const [index, identity] of identities.entries()) {
    const row = '[data-workload-id=' + JSON.stringify(identity) + ']';
    await hub.wait(() => hub.dom.state(row + ' [data-status="eligible"]'), 'Exact batch candidate unavailable: ' + identity);
    await browser.execute(([selector, ctrlKey]) => {
      const node = document.querySelector(selector);
      node.scrollIntoView({ block: 'nearest' });
      node.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey }));
    }, [row, index > 0]);
    await hub.wait(async () => (await hub.dom.state('.workload-selection-count')).text === `${index + 1} selected`,
      'Batch candidate was not selected: ' + identity);
  }
  const recovery = action === 'recover';
  const settlement = action === 'settle';
  await additional(browser, recovery ? 'Recover' : settlement ? 'Force Publish' : 'Reissue');
  if (!await hub.dom.state('.workload-log-list')) await hub.dom.click('.workload-log-bar button');
  const prompts = [];
  const outcome = recovery ? 'recovered' : settlement ? 'settled' : 'allocated';
  // Settlement can outlive Hub's local completion deadline. Record when each target first
  // shows a status so a late Runner receipt remains distinguishable from a lost result.
  const started = Date.now();
  const timeline = Object.fromEntries(identities.map(identity => [identity, {}]));
  await hub.wait(async () => {
    const choice = '.workload-confirmation[aria-busy="false"] .workload-confirm-choice:enabled';
    if (await hub.dom.state(choice)) {
      const prompt = (await hub.dom.state('.workload-dialog[open]')).text;
      assert.ok(identities.some(identity => prompt.includes(identity)), 'Confirmation must show an exact batch identity');
      assert.equal(await browser.execute(selector => document.querySelectorAll(selector).length, choice), 1);
      await hub.dom.click(choice);
      prompts.push(prompt);
    }
    const collapsed = '.workload-history-group button[aria-expanded="false"]';
    if (await hub.dom.state(collapsed)) await hub.dom.click(collapsed);
    const statuses = await browser.execute(ids => ids.map(id => Array.from(document.querySelectorAll('.workload-log-row button'))
      .find(button => button.title === id)?.closest('tr').querySelector('[data-status]')?.dataset.status), identities);
    for (const [index, status] of statuses.entries())
      if (status) timeline[identities[index]][status] ??= Date.now() - started;
    return statuses.every(status => settlement
      ? status && !['pending', 'accepted', 'running', 'decision_required', 'outcome_unknown'].includes(status)
      : status === outcome);
  }, 'Batch ' + action + ' did not settle all candidates', settlement ? settlementMs : startupMs).catch(async error => {
    if (!settlement) throw error;
    const log = await hub.dom.state('.workload-log-list');
    const confirmation = await hub.dom.state('.workload-confirmation');
    throw new UnverifiedObservation(error.message + ' ' + JSON.stringify({ log: log?.text, confirmation: confirmation?.text,
      prompts, timeline }));
  });
  let rendering;
  if (settlement) {
    rendering = [];
    for (const identity of identities) {
      await hub.dom.click('.workload-log-list button[title=' + JSON.stringify(identity) + ']');
      rendering.push({ identity, detail: (await hub.dom.state('.workload-log-detail'))?.text });
      await hub.dom.click('.workload-log-row button[title=' + JSON.stringify(identity) + ']');
    }
  }
  await browser.switchToWindow('main');
  const after = await hub.tabs.inventory();
  assert.equal(after.active, before.active, 'Batch recovery transferred selection in the main Hub');
  const added = after.domains.flatMap(domain => domain.tabs).filter(tab => !priorIds.has(tab.id));
  assert.equal(added.length, identities.length, 'Each batch candidate needs its own Runner tab');
  const receipts = [];
  for (const tab of added) {
    await hub.tabs.select(tab.id);
    const connection = await visibleConnection(browser, root);
    const native = await hub.observations.snapshot(connection);
    const observed = native.features.results.filter(result =>
      result.operation === (recovery ? 'recovery.adopt' : 'workload.' + action));
    const matching = observed.filter(result => result.phase === 'completed' && result.reply);
    // Runner's own settlement stage output distinguishes slow settlement from contention.
    const terminal = settlement ? (await mountedRunner(browser, 'buffer'))?.full.split('\n')
      .filter(line => line.trim()).slice(-40) : undefined;
    assert.equal(matching.length, 1, 'Destination Runner must report one final action receipt ' +
      JSON.stringify({ tab: tab.id, mode: native.observation.run_mode, state: native.state, observed, rendering,
        timeline, terminal }));
    const [receipt] = matching;
    const identity = recovery ? receipt.reply.reference.session_id
      : settlement ? receipt.reply.task_number : receipt.reply.original_issue_run_id;
    assert.equal(workSubmissions(native).length, 0);
    receipts.push({ identity, tab: tab.id, receipt: receipt.reply, ...(settlement && { terminal }) });
  }
  assert.deepEqual(receipts.map(item => item.identity).sort(), [...identities].sort());
  return { receipts, prompts, ...(settlement && { timeline }) };
}

async function selectedAction({ hub, root, open, record, action, identity, startupTab, onReceipt }) {
  const { browser } = hub;
  await browser.switchToWindow('main');
  const reissue = action === 'reissue';
  let before;
  if (!reissue) {
    await hub.tabs.select(startupTab);
    before = (await visibleConnection(browser, root)).snapshot.observation;
    if (before.run_mode !== 'task-run' || before.target.owner !== 'Workspace' || before.target.binding_state !== 'bound')
      throw new BlockedPrerequisite('Settle requires the installed Runner to start in Task Run bound to Workspace.');
  }
  const priorTabs = (await hub.tabs.inventory()).domains.flatMap(domain => domain.tabs).map(item => item.id);
  if (reissue) await hub.settings.edit('domainDisplay', 'run-mode');
  const row = await selectActionCandidate(hub, open, record, action, identity);
  const status = '.workload-action-status[aria-label="' + (reissue ? 'Reissue' : 'Force Publish') + '"]';
  const rendering = await waitForAction(hub, status);
  const shown = await hub.dom.state(status + ' [data-status="' + (reissue ? 'allocated' : 'settled') + '"]');
  if (shown && !reissue) await hub.wait(async () => await hub.dom.state('.workload-list')
    && !await hub.dom.state(row + ' [data-status="eligible"]'), 'Settled Task remained eligible after the inventory refresh');
  const screenshot = await capture(browser, '408-' + action + '-result');
  await browser.switchToWindow('main');
  const { domains } = await hub.tabs.inventory();
  const added = domains.flatMap(domain => domain.tabs).filter(tab => !priorTabs.includes(tab.id));
  assert.equal(added.length, 1, 'Expected one new destination Runner tab');
  await hub.tabs.select(added[0].id);
  const connection = await visibleConnection(browser, root);
  const native = await hub.observations.snapshot(connection);
  const receipts = native.features.results.filter(result =>
    result.operation === 'workload.' + action && result.phase === 'completed');
  assert.equal(receipts.length, 1, 'Expected a single final receipt on the allocated Runner\n' + rendering.diagnostics);
  const { reply } = receipts[0];
  onReceipt?.(reply);
  assert.ok(shown, JSON.stringify({ ...rendering, receipt: receipts[0] }));
  if (reissue) {
    verifyReissueResult(record, reply, native.observation, rendering.banner);
    const placed = (await hub.tabs.inventory()).domains.find(domain => domain.id === 'issue-run')
      ?.tabs.filter(tab => !priorTabs.includes(tab.id)) ?? [];
    assert.equal(placed.length, 1, 'Reissue did not appear under Issue Run');
    assert.equal(placed[0].id, connection.tab);
    await hub.settings.edit('domainDisplay', 'unified');
  }
  else {
    assert.equal(reply.task_number, record.task);
    assert.ok(rendering.banner.includes('Task ' + record.task), rendering.banner);
    assert.equal(reply.owner_status, 'SUCCESS');
    assert.equal(reply.worktree_absent, true);
    assert.equal(native.observation.run_mode, 'task-run');
    assert.deepEqual(native.observation.target, before.target);
    await assert.rejects(fs.stat(record.worktree), { code: 'ENOENT' });
  }
  const { model, reasoning_effort } = native.observation.selection;
  return { connection: { session: connection.session, generation: connection.generation },
    ...(before && { startup: { target: before.target, mode: before.run_mode } }),
    after: { target: native.observation.target, mode: native.observation.run_mode, model, reasoning_effort },
    receipt: receipts[0], rendering, screenshot };
}

async function selectedIssueRecovery({ hub, root, open, record, destination }) {
  const { browser } = hub;
  await browser.switchToWindow('main');
  await hub.settings.edit('domainDisplay', destination ? 'unified' : 'run-mode');
  const before = await hub.tabs.inventory();
  let prior;
  if (destination) {
    await hub.wait(async () => (prior = await hub.observations.active())?.fresh, 'Destination not ready');
    await mountedRunner(browser, 'trace-cold-output');
  }
  await selectActionCandidate(hub, open, record, 'recover', record.original, destination);
  const status = '.workload-action-status[aria-label="Recover"]';
  const rendering = await waitForAction(hub, status);
  assert.ok(await hub.dom.state(status + ' [data-status="recovered"]'), JSON.stringify(rendering));
  await browser.switchToWindow('main');
  let active, placed;
  await hub.wait(async () => {
    active = await hub.observations.active();
    const { active: id, domains } = await hub.tabs.inventory();
    placed = domains.filter(domain => destination || domain.id === 'issue-run')
      .flatMap(domain => domain.tabs).find(tab => tab.id === id);
    return !!placed && active?.fresh && active.observation.run_mode === 'issue-run';
  }, 'The active recovered tab did not appear under Issue Run');
  if (destination) {
    const ids = inventory => inventory.domains.flatMap(domain => domain.tabs.map(tab => tab.id));
    assert.equal(placed.id, destination);
    assert.equal(active.identity.session, prior.identity.session);
    assert.deepEqual(ids(await hub.tabs.inventory()), ids(before));
  }
  const connection = await ownedConnection(browser, root, active.identity.session);
  const native = await hub.observations.snapshot(connection);
  const receipt = native.features.results.find(result => result.operation === 'recovery.adopt'
    && result.state === 'accepted' && result.reply?.reference?.issue_run_id === record.original);
  assert.equal(receipt?.reply?.recovery_status, 'recovered');
  assert.equal(workSubmissions(native).length, 0);
  assert.equal(native.observation.execution.owned_execution_alive, false);
  let terminal;
  await hub.wait(async () => {
    terminal = await mountedRunner(browser, 'buffer');
    return terminal?.full.includes(record.original) && /사용자 조치 필요|user action required/i.test(terminal.full);
  }, 'Issue recovery completion and pending action were not rendered');
  const { full, baseY, rows } = terminal;
  const diagnostics = full.match(/Earlier diagnostic \d{3}/g) ?? [];
  assert.deepEqual(diagnostics, Array.from({ length: 100 }, (_, i) => 'Earlier diagnostic ' + String(i).padStart(3, '0')),
    JSON.stringify({ replay: receipt.reply.historical_replay, count: diagnostics.length, tail: full.slice(-350),
      trace: destination && await mountedRunner(browser, 'cold-output') }));
  assert.ok(baseY > 0 && full.lastIndexOf(record.original) > full.indexOf('Earlier diagnostic 099'));
  const displayed = async phrase => {
    const buffer = await hub.terminal.buffer();
    const line = buffer.full.split('\n').findIndex(row => row.includes(phrase));
    if (line < 0) return false;
    if (!buffer.visible.includes(phrase)) await hub.terminal.scroll(line - buffer.viewportY);
    const rows = await mountedRunner(browser, 'displayed-rows',
      { ...buffer.identity, generation: buffer.generation });
    return rows?.some(row => row.text.includes(phrase));
  };
  for (const phrase of ['Earlier diagnostic 000', 'Earlier diagnostic 099', record.original])
    await hub.wait(() => displayed(phrase), 'Recovered row not visible: ' + phrase);
  return { tab: placed.id, mode: native.observation.run_mode, receipt, rendering,
    history: { baseY, rows, count: diagnostics.length, tail: full.slice(-350) } };
}

async function verifyIssueDetachAndRecover(hub, root, tab, record, secondFixture, incomplete) {
  const captures = await fs.mkdtemp(path.resolve('temp/native-probe/issue-recovery-'));
  const capture = name => hub.browser.saveScreenshot(path.join(captures, name + '.png'));
  console.log('Recovery captures', captures);
  const exact = candidate => {
    const readiness = candidate.recovery_readiness;
    const expected = incomplete && candidate === record ? 'incomplete' : 'suspended';
    if (!readiness?.reference || readiness.disposition !== expected || readiness.ownership !== 'available')
      throw new BlockedPrerequisite('The installed Runner did not expose an eligible Issue recovery reference. '
        + JSON.stringify(readiness));
    return readiness.reference;
  };
  const next = await secondFixture('selected-actions', 'issue-tab-neighbor');
  const neighbor = await hub.tabs.add('runner');
  await recoverExactInTab(hub, root, exact(next));
  await verifyTabDetach(hub, root, next.original);
  assert.notEqual(tab, neighbor);
  await hub.tabs.select(tab);
  await recoverExactInTab(hub, root, exact(record));
  const before = await visibleConnection(hub.browser, root);
  assert.equal(before.snapshot.observation.issue_run_execution_ownership?.status, 'absent');
  assert.equal(before.snapshot.activity, 'suspended');
  await hub.tabs.openMenu(tab);
  const ready = '.hub-context-menu [data-context-item="ready"]';
  await hub.wait(() => hub.dom.state(ready), 'Retry checkpoint did not offer immediate restart');
  assert.equal((await hub.dom.state(ready)).text, 'Restart');
  await hub.dom.key('.hub-context-menu', 'Escape');
  await capture('connected');
  const detached = await verifyTabDetach(hub, root, record.original);
  await capture('detached');
  const exportLabel = async () => {
    await hub.tabs.openMenu(tab);
    const label = (await hub.dom.state('.hub-context-menu [data-context-item="export"] .hub-context-menu-detail'))?.text;
    await hub.dom.key('.hub-context-menu', 'Escape');
    return label;
  };
  assert.equal(await exportLabel(), record.original);
  await hub.edit('mode', 'task-run');
  await hub.wait(async () => (await hub.field('mode')).value === 'task-run', 'Detached tab did not switch to Task Run');
  await capture('task-mode');
  await recoverLastInTab(hub, root, exact(record));
  await hub.wait(async () => (await hub.field('mode')).value === 'issue-run', 'Recovery did not restore Issue Run');
  const stopped = await visibleConnection(hub.browser, root);
  assert.equal(stopped.snapshot.observation.issue_run_execution_ownership?.status, 'absent');
  assert.equal(stopped.session, before.session);
  assert.equal(stopped.snapshot.presentationGeneration, before.snapshot.presentationGeneration);
  assert.equal(stopped.snapshot.observationFailure ?? null, null);
  console.log('Retry recovery', { tab, session: stopped.session, generation: stopped.snapshot.presentationGeneration,
    workload: record.original, activity: stopped.snapshot.activity, serial: stopped.snapshot.observationSerial });
  await hub.wait(async () => (await hub.observations.active())?.sidebar === 'suspended',
    'Recovered Issue was not shown as suspended');
  await capture('recovered');
  await hub.tabs.openMenu(tab);
  await hub.wait(() => hub.dom.state('.hub-context-menu [data-context-item="resume"]'),
    'Suspended Issue lost its continuation action');
  const restart = '.hub-context-menu [data-context-item="ready"]';
  await hub.wait(() => hub.dom.state(restart), 'Stopped Issue did not offer immediate restart').catch(async error => {
    await capture('restart-menu');
    throw new Error(error.message + ' ' + JSON.stringify(await mountedRunner(hub.browser, 'restart-evidence')), { cause: error });
  });
  assert.equal((await hub.dom.state(restart)).text, 'Restart');
  await hub.dom.click(restart);
  await hub.wait(() => hub.observations.exited(stopped.session), 'Stopped Issue restart did not exit');
  await hub.wait(async () => !(await hub.tabs.restartStatus()).pending, 'Stopped Issue restart did not settle');
  assert.deepEqual((await hub.tabs.restartStatus()).failures, []);
  const restored = await visibleConnection(hub.browser, root);
  assert.notEqual(restored.session, stopped.session);
  await hub.wait(async () => (await hub.observations.snapshot(restored))
    .observation?.issue_run_execution?.issue_run_id === record.original, 'Restart did not restore the Issue');
  await hub.wait(async () => (await hub.observations.active())?.sidebar === 'suspended',
    'Restored Issue lost its suspension marker');
  await capture('restarted');
  await verifyTabDetach(hub, root, record.original);
  await recoverExactInTab(hub, root, exact(next));
  assert.equal(await exportLabel(), next.original);
  const restartDetach = await verifyTabDetach(hub, root, next.original);
  return { detached: restartDetach, originalDetach: detached, restartReference: exact(next),
    recovered: record.original, newer: next.original };
}

function verifyReissueResult(record, reply, observation, banner) {
  assert.equal(reply.original_issue_run_id, record.original);
  assert.match(reply.new_issue_run_id, /^ir-[1-9][0-9]*$/);
  assert.notEqual(reply.new_issue_run_id, record.original);
  assert.equal(observation.run_mode, 'issue-run');
  assert.equal(observation.target.owner, record.target.owner);
  assert.equal(observation.target.project, record.target.project);
  assert.equal(observation.selection.model, record.configuration.model);
  assert.equal(observation.selection.reasoning_effort, record.configuration.reasoning_effort);
  assert.ok(banner.includes(reply.new_issue_run_id));
  assert.equal(reply.execution_outcome, 'not_started');
  assert.match(banner, /Execution has not started/);
}

async function warningGeometry(hub) {
  const measure = () => hub.browser.execute(selector => {
    const panel = document.querySelector(selector);
    const summary = panel.querySelector('summary').getBoundingClientRect();
    const body = panel.querySelector('.workload-diagnostic-body');
    const list = document.querySelector('.workload-list').getBoundingClientRect();
    const box = body.getBoundingClientRect();
    body.scrollTop = body.scrollHeight;
    return { viewport: [innerWidth, innerHeight], open: panel.open,
      summaryVisible: summary.top >= 0 && summary.left >= 0 && summary.right <= innerWidth && summary.bottom <= innerHeight,
      bodyVisible: box.top >= 0 && box.left >= 0 && box.right <= innerWidth &&
        box.bottom <= innerHeight && box.bottom <= list.top,
      summaryBox: summary.toJSON(), bodyBox: box.toJSON(), listBox: list.toJSON(),
      bodyWidth: body.clientWidth, scrollWidth: body.scrollWidth,
      bodyHeight: body.clientHeight, scrollHeight: body.scrollHeight, scrollTop: body.scrollTop,
      listHeight: Math.min(list.bottom, innerHeight) - list.top };
  }, warning);
  const collapsed = await measure();
  assert.ok(!collapsed.open && collapsed.summaryVisible && collapsed.listHeight > 0, JSON.stringify(collapsed));
  await hub.dom.click(warning + ' summary');
  const expanded = await measure();
  assert.ok(expanded.open && expanded.summaryVisible && expanded.bodyVisible &&
    expanded.bodyHeight > 0 && expanded.listHeight > 0, JSON.stringify(expanded));
  assert.equal(expanded.scrollWidth, expanded.bodyWidth, JSON.stringify(expanded));
  assert.ok(Math.abs(expanded.scrollHeight - expanded.bodyHeight - expanded.scrollTop) <= 1, JSON.stringify(expanded));
  return expanded;
}

export const workloadWarningsCase = root => {
  const fixtureOperation = workloadFixture(root);
  let seedStarted = false;
  return defineNativeCase({
  id: 'workload-warnings', presentation: 'background', configuredRunnerProfile: true,
  ready: workloadManagementCase(root).ready,
  async afterOwnedExit() {
    if (seedStarted) return fixtureOperation('cleanup-actions');
  },
  async run(browser) {
    seedStarted = true;
    const record = await fixtureOperation('seed-recover-warning');
    const hub = new HubActions(browser);
    await openManager(hub);
    await hub.wait(async () => (await hub.dom.state(discovery))?.options?.some(option => option.value === 'recover'),
      'Installed Runner workload discovery did not become ready');
    await press(browser, '.workload-scopes', 'Issue Run');
    const observe = async action => {
      await hub.dom.changeValue(discovery, action);
      await hub.wait(async () => await hub.dom.state(warning) || await hub.dom.state('.workload-row') ||
        (await hub.dom.state('.workload-empty'))?.text === 'No workloads in this scope.', action + ' discovery did not settle');
      return browser.execute(selector => {
        const panel = document.querySelector(selector);
        return panel && { summary: panel.querySelector('summary').textContent,
          body: panel.querySelector('.workload-diagnostic-body').textContent, open: panel.open };
      }, warning);
    };
    const reissue = await observe('reissue');
    assert.equal(reissue?.open ?? false, false, 'Reissue warning was expanded before switching');
    const recovery = await observe('recover');
    const diagnostic = record.recover.diagnostics.find(item => item.startsWith('JSONDecodeError ') &&
      item.includes('Expecting property name enclosed in double quotes'));
    if (!diagnostic) {
      throw new UnverifiedObservation('Installed Runner Recover discovery did not report the expected index JSON error for ' +
        record.original + ': ' + JSON.stringify({ runner: record.recover, recovery }));
    }
    assert.equal(record.recover.complete, false);
    assert.equal(record.recover.candidate, false);
    assert.equal(recovery?.summary, 'Incomplete inventory');
    assert.ok(recovery.body.includes(diagnostic), 'Recover did not render the installed Runner diagnostic: ' + diagnostic);
    const regular = await warningGeometry(hub);
    await hub.dom.click(warning + ' summary');
    const size = await browser.getWindowRect();
    await browser.setWindowRect(size.x, size.y, 680, 495);
    await hub.wait(() => browser.execute(() => innerWidth < 700), 'Warning window did not resize');
    const compact = await warningGeometry(hub);
    const after = await observe('reissue');
    assert.equal(after?.body.includes(diagnostic) ?? false, false, 'Recover diagnostic leaked into Reissue');
    assert.deepEqual(after, reissue, 'Reissue diagnostic content or expansion changed after switching from Recover');
    if (!reissue) throw new UnverifiedObservation('Reissue had no diagnostic content at either observation. ' +
      JSON.stringify({ original: record.original, diagnostic, regular, compact }));
    return { original: record.original, diagnostic, reissue, regular, compact, after };
  },
  });
};

export const workloadActionsCase = (root, id = 'workload-actions', exportProbe) => {
  let fixtureOperation = workloadFixture(root);
  let existingRecord;
  let seedStarted = false;
  const incomplete = id === 'issue-tab-incomplete';
  const isolatedIssue = id === 'issue-tab-detach' || incomplete;
  let secondFixture;
  let fresh;
  async function verifySettlementIsolation() {
    if ((await fixtureOperation('check-settlement-notifications')).configured)
      throw new BlockedPrerequisite('Settle could send through the installed Runner Telegram integration.');
  }
  const ready = async (browser, context) => {
    if (id === 'workload-existing-recovery' || isolatedIssue) {
      const { disposableInstallation } = await import('./project-management.mjs');
      const directory = await fs.mkdtemp(path.join(path.dirname(context.profile), 'r-'));
      const staged = await disposableInstallation(root, directory, { configureProject: false });
      root = staged.root;
      fixtureOperation = workloadFixture(root, { timeout: settlementMs });
      seedStarted = true;
      if (isolatedIssue) secondFixture = workloadFixture(root, { timeout: settlementMs });
      existingRecord = await fixtureOperation('selected-actions', incomplete ? 'isolated-incomplete' : isolatedIssue ? 'isolated-issue-tab' : id);
    }
    await workloadManagementCase(root).ready(browser);
    if (id === 'workload-actions') await verifySettlementIsolation();
  };
  return defineNativeCase({
  id,
  presentation: 'background', configuredRunnerProfile: true,
  ...(isolatedIssue && { afterRestart: (browser, before) => recoverLastAfterRestart(browser, root, before) }),
  ready: isolatedIssue ? detachedHubReadiness(ready) : ready,
  async afterOwnedExit() {
    if (secondFixture) await secondFixture('cleanup-actions');
    if (seedStarted) return fixtureOperation('cleanup-actions', ...(fresh ? [fresh] : []));
  },
  async run(browser) {
    const hub = new HubActions(browser);
    const tab = await hub.tabs.add('runner');
    await hub.settings.setTheme('black');
    const open = async page => {
      await openManager(hub);
      if (page === 'reissue' || page === 'settle') {
        const kind = page === 'reissue' ? 'Issue Run' : 'Task Run';
        await hub.wait(() => hub.dom.state('.workload-scopes button[aria-label="' + kind + '"]'),
          'Workload kind unavailable: ' + kind);
        await press(browser, '.workload-scopes', kind);
      }
      await hub.wait(async () => (await hub.dom.state(discovery))?.options?.some(option => option.value === page),
        'Workload discovery option unavailable: ' + page);
      await hub.dom.changeValue(discovery, page);
    };
    const snapshots = [];
    const python = path.join(root, 'local/runtime/python-env/Scripts/python.exe');
    if (id === 'workload-recovery' || exportProbe) {
      const recovery = await selectedRecovery({ hub, root, open, python, tab, snapshots, exportProbe });
      return { snapshots, recovery };
    }
    seedStarted = true;
    if (isolatedIssue) return verifyIssueDetachAndRecover(hub, root, tab, existingRecord, secondFixture, incomplete);
    if (existingRecord) return selectedIssueRecovery({ hub, root, open, record: existingRecord, destination: tab });
    const record = await fixtureOperation('selected-actions', id);
    if (id === 'workload-issue-recovery') return selectedIssueRecovery({ hub, root, open, record });
    const observations = {};
    const failures = {};
    try {
      observations.reissue = await selectedAction({ hub, root, open, record, action: 'reissue', identity: record.original,
        onReceipt: reply => { fresh = reply.new_issue_run_id; } });
      observations.provenance = await fixtureOperation('verify-reissue', fresh);
    } catch (error) { failures.reissue = error.message; }
    if (id === 'workload-actions') try {
      await verifySettlementIsolation();
      observations.settle = await selectedAction({ hub, root, open, record, action: 'settle', identity: record.task,
        startupTab: tab });
    } catch (error) {
      if (error instanceof BlockedPrerequisite && !failures.reissue) throw error;
      failures.settle = error.message;
    }
    assert.deepEqual(failures, {}, JSON.stringify({ project: record.project, original: record.original,
      task: record.task, fresh, failures, observations }));
    return observations;
  },
  });
};

export function workloadRunnerBatchesCase(root) {
  const issues = [workloadFixture(root), workloadFixture(root)];
  const recovered = [];
  const allocations = new Map();
  return defineNativeCase({
    id: 'workload-runner-batches', presentation: 'background', configuredRunnerProfile: true,
    ready: workloadManagementCase(root).ready,
    async run(browser) {
      const hub = new HubActions(browser);
      await hub.tabs.add('runner');
      const startup = await visibleConnection(browser, root);
      const account = startup.snapshot.observation.session_config?.current_account;
      if (account?.agent_id !== 'codex' || !account.profile_name)
        throw new BlockedPrerequisite('Batch recovery requires a configured Codex profile.');
      const open = async action => {
        await openManager(hub);
        await press(browser, '.workload-scopes', action === 'reissue' ? 'Issue Run' : 'Direct Run');
        await hub.wait(async () => (await hub.dom.state(discovery))?.options?.some(option => option.value === action),
          'Batch discovery is unavailable: ' + action);
        await hub.dom.changeValue(discovery, action);
      };
      const records = [];
      for (const fixture of issues) records.push(await fixture('selected-actions', 'workload-reissue'));
      const reissue = await runCandidateBatch(hub, root, open, 'reissue', records.map(record => record.original));
      for (const [index, record] of records.entries()) {
        const fresh = reissue.receipts.find(item => item.identity === record.original).receipt.new_issue_run_id;
        allocations.set(issues[index], fresh);
        await issues[index]('verify-reissue', fresh);
      }
      for (let index = 0; index < 2; index++) recovered.push(await workloadFixture(root)(account.profile_name));
      const recover = await runCandidateBatch(hub, root, open, 'recover', recovered.map(record => path.basename(record.workload)));
      return { reissue, recover };
    },
    async afterOwnedExit() {
      for (const fixture of issues) {
        const fresh = allocations.get(fixture);
        await fixture('cleanup-actions', ...(fresh ? [fresh] : []));
      }
      for (const { workload, session } of recovered) await removeOwned(root, path.basename(workload), [workload, session]);
    },
  });
}
