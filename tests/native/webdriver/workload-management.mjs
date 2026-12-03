import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyHub } from './probe.mjs';
import { workSubmissions } from './runner-observations.mjs';
import { ownedConnection } from './runner-flow.mjs';

const exec = promisify(execFile);
const label = 'workload-management';
const menu = page => '[data-menu-item="workload-' + page + '"]';
const fixture = fileURLToPath(new URL('./workload-management-fixture.py', import.meta.url));

async function press(browser, parent, text) {
  return browser.execute((parent, text) => {
    const button = Array.from(document.querySelectorAll(parent + ' button')).find(node => node.textContent.trim() === text);
    if (!button || button.disabled) throw new Error('Unavailable control: ' + text);
    button.click();
  }, parent, text);
}

async function capture(browser, name) {
  const snapshot = await browser.execute(() => {
    const main = document.querySelector('.workload-management');
    const box = query => document.querySelector(query)?.getBoundingClientRect().toJSON();
    const list = document.querySelector('.workload-list');
    return { theme: main.dataset.theme, viewport: [innerWidth, innerHeight], list: box('.workload-list'),
      toolbar: box('.workload-toolbar'), selection: box('.workload-selection'), log: box('.workload-log'),
      action: box('.workload-action-status'), confirmation: box('.workload-dialog[open]'),
      horizontalOverflow: main.scrollWidth > main.clientWidth || list.scrollWidth > list.clientWidth,
      font: getComputedStyle(main).fontFamily };
  });
  if (process.env.HUB_WORKLOAD_SCREENSHOTS) {
    await fs.writeFile(path.join(process.env.HUB_WORKLOAD_SCREENSHOTS, name + '.png'), Buffer.from(await browser.takeScreenshot(), 'base64'));
  }
  assert.equal(snapshot.horizontalOverflow, false, JSON.stringify(snapshot));
  assert.ok(snapshot.list.height >= 90, JSON.stringify(snapshot));
  return snapshot;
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
  const admission = await hub.browser.execute(id => window.__TAURI_INTERNALS__.invoke('runner_feature', {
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
  const submit = request => hub.browser.execute((id, request) => window.__TAURI_INTERNALS__.invoke('runner_feature', {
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

async function selectedRecovery({ hub, root, open, python, tab, snapshots }) {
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
    await press(browser, '.workload-selection', 'Recover');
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
    await hub.tabs.requestRemoval(adoptedTab);
    if (await hub.tabs.removalPrompt()) await hub.tabs.confirmRemoval();
    await hub.wait(() => hub.observations.exited(adopted.session), 'Recovered probe Runner did not exit');
    safeToClean = true;
    return { cancelled, recovered: true, independentRunner: 'same connection, binding and active Files request', automaticExecution: false };
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    if (safeToClean) await removeOwned(root, identity, [record.session, record.workload]).catch(cleanup => {
      if (!failure) throw cleanup;
      failure.message += ' Fixture cleanup: ' + cleanup.message;
    });
  }
}

export const workloadManagementCase = root => defineNativeCase({
  id: 'workload-management', presentation: 'background', configuredRunnerProfile: true,
  async ready(browser) {
    if (!root) throw new BlockedPrerequisite('Pass --runner-root for the existing Runner.');
    await readyHub(browser);
    const hub = new HubActions(browser);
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
    const open = async page => {
      await browser.switchToWindow('main');
      await hub.settings.openMenu('workloads');
      await hub.dom.click(menu(page));
      await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Workload Management did not open');
      await browser.switchToWindow(label);
    };
    const settle = status => hub.wait(() => hub.dom.state('.workload-log-bar [data-status="' + status + '"]'),
      'Runner did not report ' + status);
    const openSelection = async () => {
      await hub.wait(() => hub.dom.state(row), 'Disposable Runner workload missing');
      await browser.execute(row => document.querySelector(row).scrollIntoView({ block: 'nearest' }), row);
      await hub.dom.click(row);
    };
    const snapshots = [];
    const numbered = record.archive.replace(/\.zip$/, '-2.zip');
    try {
      const menuOrder = await browser.execute(() => [...document.querySelectorAll('[data-menu-trigger]:not([data-menu-trigger="compact"])')]
        .map(button => button.dataset.menuTrigger));
      assert.deepEqual(menuOrder, ['runner', 'project', 'workloads', 'view', 'settings', 'help']);
      const tab = await hub.tabs.add('runner');
      const tabs = await browser.execute(() => [...document.querySelectorAll('.runner-row')].map(row => row.dataset.runnerId));
      await open('manage');
      await openSelection();
      assert.match((await hub.dom.state(row)).text, /May 1, 2026/);
      await press(browser, '.workload-selection', 'Edit Tag');
      await hub.wait(() => hub.dom.state('.workload-tag-input input'), 'Tag dialog unavailable');
      await hub.dom.changeValue('.workload-tag-input input', 'Native workload probe');
      await press(browser, '.workload-dialog', 'Save Tag');
      await hub.wait(async () => (await hub.dom.state(row))?.text.includes('Native workload probe'), 'Tag was not retained');
      await hub.dom.click('.workload-log-bar button');
      snapshots.push(await capture(browser, '406-workload-light'));
      await hub.dom.click('.workload-log-bar button');
      await press(browser, '.workload-selection', 'Recover');
      await hub.wait(() => hub.dom.state('.workload-candidate-options'), 'Resolved candidates unavailable');
      const resolution = await hub.dom.state('.workload-dialog');
      assert.match(resolution.text, /eligible|unavailable|blocked|incomplete/i);
      await press(browser, '.workload-dialog', 'Close');
      await browser.closeWindow();
      await browser.switchToWindow('main');
      assert.deepEqual(await browser.execute(() => [...document.querySelectorAll('.runner-row')].map(row => row.dataset.runnerId)), tabs);
      assert.equal(await hub.tabs.active(), tab);
      await hub.settings.setTheme('black');
      await open('export');
      await hub.wait(async () => (await hub.dom.state('.workload-pages [aria-pressed="true"]'))?.text === 'Export Artifacts',
        'Export menu did not reach the retained window');
      await openSelection();
      assert.match((await hub.dom.state(row)).text, /Native workload probe/);
      snapshots.push(await capture(browser, '406-workload-black'));
      const size = await browser.getWindowRect();
      await browser.setWindowRect(size.x, size.y, 680, 495);
      await hub.wait(() => browser.execute(() => innerWidth < 700), 'Management window did not resize');
      snapshots.push(await capture(browser, '406-workload-black-resized'));
      await browser.setWindowRect(size.x, size.y, size.width, size.height);
      await press(browser, '.workload-selection', 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Export confirmation missing');
      await press(browser, '.workload-dialog', 'Export ZIP');
      await settle('success');
      assert.ok((await fs.stat(record.archive)).size > 0);
      await press(browser, '.workload-selection', 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Collision confirmation missing');
      await press(browser, '.workload-dialog', 'Create Numbered Copy');
      await settle('success');
      assert.ok((await fs.stat(numbered)).size > 0);
      const payload = await fs.open(path.join(record.workload, 'export-cancellation.bin'), 'wx');
      try {
        const chunk = randomBytes(1024 * 1024);
        for (let i = 0; i < 112; i++) await payload.writeFile(chunk);
      } finally { await payload.close(); }
      await press(browser, '.workload-selection', 'Export ZIP');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Cancellation export confirmation missing');
      await press(browser, '.workload-dialog', 'Replace Existing ZIP');
      await hub.wait(() => hub.dom.state('.workload-active-controls button'), 'Runner did not advertise export cancellation');
      await press(browser, '.workload-active-controls', 'Cancel Export');
      await browser.closeWindow();
      await open('export');
      await hub.wait(() => hub.dom.state('.workload-log-list [data-status="cancelled"]'), 'Runner did not settle export cancellation');
      assert.ok((await fs.stat(record.archive)).size > 0);
      await open('folder');
      await hub.wait(async () => (await hub.dom.state('.workload-log-bar')).text.includes('Open Workload Folder'),
        'Open Export Folder menu did not dispatch the native opener');
      await settle('success');
      assert.match((await hub.dom.state('.workload-log-bar')).text, /Open Workload Folder/);
      await fs.rename(record.workload, record.workload + '-missing');
      try {
        await press(browser, '.workload-selection', 'Open Workload Folder');
        await settle('failure');
        assert.match((await hub.dom.state('.workload-problem')).text, /folder is unavailable/i);
      } finally { await fs.rename(record.workload + '-missing', record.workload); }
      await open('reissue');
      await hub.wait(async () => (await hub.dom.state('.workload-heading')).text.includes('Issue Run'), 'Reissue scope not selected');
      await open('settle');
      await hub.wait(() => hub.dom.state('select[aria-label="Project"]:enabled'), 'Task Project selector missing');
      await open('recover');
      await hub.wait(async () => (await hub.dom.state('.workload-pages [aria-pressed="true"]'))?.text === 'Recover', 'Recover view missing');
      await open('cleanup');
      await press(browser, '.workload-scopes', 'Direct Run');
      await openSelection();
      await press(browser, '.workload-selection', 'Delete Workload');
      await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'Cleanup confirmation missing');
      await press(browser, '.workload-dialog', 'Delete Workload');
      await settle('removed');
      await assert.rejects(fs.stat(record.workload), { code: 'ENOENT' });
      assert.ok((await fs.stat(record.archive)).size > 0);
      await browser.closeWindow();
      await browser.switchToWindow('main');
      return { menuOrder, snapshots, tag: 'persisted', export: ['original', 'numbered', 'cancelled'],
        folder: ['export folder dispatch', 'missing-folder diagnostic'], cleanup: 'removed', tabs };
    } finally {
      await removeOwned(root, identity, [record.session, record.workload, record.archive, numbered]);
    }
  },
});

export const workloadActionsCase = root => defineNativeCase({
  id: 'workload-actions', presentation: 'background', configuredRunnerProfile: true,
  ready: workloadManagementCase(root).ready,
  async run(browser) {
    const hub = new HubActions(browser);
    const tab = await hub.tabs.add('runner');
    await hub.settings.setTheme('black');
    const open = async page => {
      await browser.switchToWindow('main');
      await hub.settings.openMenu('workloads');
      await hub.dom.click(menu(page));
      await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Workload Management did not open');
      await browser.switchToWindow(label);
    };
    const snapshots = [];
    const python = path.join(root, 'local/runtime/python-env/Scripts/python.exe');
    const recovery = await selectedRecovery({ hub, root, open, python, tab, snapshots });
    return { snapshots, recovery };
  },
});
