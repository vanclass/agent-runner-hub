
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { commandMs, pollMs, startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyHub } from './probe.mjs';
import { watchObservations } from './runner-flow.mjs';
import { additional, managementChildren, openManager, press, setExternalCount, workloadFixture, writeExportPayload } from './workload-management.mjs';
import { verifyWindowsClipboard } from './desktop-work-toasts.mjs';

const exec = promisify(execFile);
const label = 'project-management';
const fixture = fileURLToPath(new URL('./project-management-fixture.py', import.meta.url));
const organizationSettingId = 'project.metadata.organization_name';
const entry = id => '[data-entry-id=' + JSON.stringify(id) + ']';
const options = { timeout: startupMs, windowsHide: true };

export async function disposableInstallation(installed, profile, { configureProject = true, managed = false, deletion = false } = {}) {
  if (!installed) throw new BlockedPrerequisite('Pass --runner-root for the verified installed Runner.');
  const root = path.join(profile, 'project-fixture');
  await fs.mkdir(root);
  const archive = path.join(root, 'runner.tar');
  const installedEnvironment = path.join(installed, 'local/runtime/python-env');
  const envRoot = path.join(root, 'local/runtime/python-env');
  const installedPython = path.join(installedEnvironment, 'Scripts/python.exe');
  const python = path.join(envRoot, 'Scripts/python.exe');
  const git = (await exec('where.exe', ['git.exe'], options)).stdout.trim().split(/\r?\n/)[0];
  const env = { ...process.env, GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file' };
  const runGit = args => exec(git, ['-C', root, ...args], { ...options, env });
  try {
    await exec(git, ['-C', installed, 'archive', '-o', archive, 'HEAD', '--', 'src', 'tests/support',
      ...(deletion ? ['tests/test_task_workload_presentation.py'] : []),
      ...(managed ? ['tests/test_issue_run_role_app_server.py'] : []),
      'resources', 'tools', 'docs', '.agent', '.codex', '.gitignore', 'AGENTS.md',
      'config.json', 'source_topology_contract.json', '.gpt/instruction/fixed_format_rules.md'], { ...options, env });
    await exec('tar.exe', ['-xf', archive, '-C', root], options);
    await fs.unlink(archive);
    await runGit(['init', '-b', 'main', '--template=']);
    await runGit(['add', '--all']);
    await runGit(['-c', 'user.name=Hub test', '-c', 'user.email=hub-test@example.invalid', 'commit', '-qm', 'Isolated Runner source']);
    await exec(installedPython, ['-I', '-B', '-m', 'venv', '--without-pip', envRoot], options);
    const packages = path.join(envRoot, 'Lib/site-packages');
    await fs.writeFile(path.join(packages, 'hub-project-fixture.pth'),
      [root, path.join(root, 'src'), path.join(installedEnvironment, 'Lib/site-packages'), ''].join('\n'), { flag: 'wx' });
    if (configureProject) {
      await exec(python, ['-B', '-I', fixture, 'register', root, installed], { ...options, cwd: root, env });
      if (managed) await exec(python, ['-B', '-I', fixture, 'managed', root], { ...options, cwd: root, env });
    } else {
      // Inherit the file-only transport fence in every Runner Python process.
      await fs.writeFile(path.join(packages, 'hub-local-git.pth'),
        'import os; os.environ.update(GIT_CONFIG_GLOBAL="NUL", GIT_CONFIG_NOSYSTEM="1", GIT_ALLOW_PROTOCOL="file")\n',
        { flag: 'wx' });
    }
  } catch (error) {
    throw new BlockedPrerequisite('Could not stage disposable Runner: ' + (error.stderr || error.message));
  }
  return { root, python };
}

async function holdQueue({ root, python }) {
  const blocker = spawn(python, ['-B', '-I', fixture, 'hold', root], {
    cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], timeout: startupMs,
  });
  const exit = once(blocker, 'exit');
  const lines = createInterface({ input: blocker.stdout });
  const [ready] = await Promise.race([once(lines, 'line'), exit]);
  if (typeof ready !== 'string') throw new Error('Runner queue predecessor did not start');
  return async () => {
    blocker.stdin.end();
    const [code] = await exit;
    assert.equal(code, 0, 'Runner queue predecessor did not settle');
  };
}

async function watchProjectRequests(browser) {
  await browser.execute(() => {
    if (window.projectProbe) return;
    const native = window.__TAURI_INTERNALS__;
    const callbacks = native.callbacks;
    const set = callbacks.set;
    const probe = window.projectProbe = { drafts: {}, operations: {}, requests: [] };
    callbacks.set = function(id, callback) {
      const stages = [];
      return set.call(this, id, reply => {
        if (probe.watchApply && ['queued', 'assigned'].includes(reply?.message?.kind))
          stages.push({ ...reply.message, time: performance.timeOrigin + performance.now() });
        if (probe.watchApply && stages.length && reply?.message?.kind === 'accepted')
          probe.watchApply.push({ stages, response: reply.message.response });
        if (reply?.response?.domain === 'project' && Number.isInteger(reply.workerId)) {
          const view = reply.draft ?? reply.response.result;
          if (view?.draft_id) probe.drafts[view.draft_id] = { worker: reply.workerId, view };
          if (reply.operation) probe.operations[reply.operation.request_id] = reply.operation;
          probe.requests.push({ id: reply.response.id, worker: reply.workerId,
            draft: view?.draft_id, screen: view?.screen, interaction: view?.interaction_id,
            admittedDraft: reply.response.result?.draft_id, admittedInteraction: reply.response.result?.interaction_id,
            admittedOperation: reply.response.result?.operation_id,
            review: view?.review_id, operation: view?.operation_id, terminal: reply.operation?.outcome,
            busy: view?.busy, closed: view?.closed, language: view?.language,
            diagnostic: (view?.diagnostic ?? reply.response.diagnostic)?.failure_code,
            outcome: reply.response.outcome, followFailure: reply.followFailure?.kind });
        }
        return callback(reply);
      });
    };
  });
}

export function request(browser, method, params = {}) {
  return browser.execute(async ({ method, params }) => {
    const native = window.__TAURI_INTERNALS__;
    const workerId = params.draft_id ? window.projectProbe.drafts[params.draft_id]?.worker : undefined;
    const callback = native.transformCallback(({ end }) => { if (end) native.unregisterCallback(callback); });
    const reply = await native.invoke('project_management_submit',
      { method, params, workerId, jobId: crypto.randomUUID(), updates: '__CHANNEL__:' + callback })
      .catch(error => { throw new Error(method + ': ' + (error?.detail ?? String(error))); });
    return reply.response;
  }, { method, params });
}
async function visible(browser) {
  return browser.execute(() => window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible'));
}

async function waitForSettings(browser, condition, description, timeout = commandMs) {
  try {
    return await browser.waitUntil(condition, { timeout, timeoutMsg: description });
  } catch (error) {
    throw new Error(description + ' · ' + JSON.stringify(await settingsState(browser)), { cause: error });
  }
}

function settingsState(browser) {
  return browser.execute(() => {
    const workspace = document.querySelector('.management-projects [data-project-key="Workspace"] [aria-current="true"]');
    return {
      screen: document.querySelector('[data-settings-screen]')?.dataset.settingsScreen,
      draft: document.querySelector('[data-draft-id]')?.dataset.draftId,
      selected: document.querySelector('.management-projects [aria-current]')?.textContent,
      registration: [...document.querySelectorAll('[data-registration-draft]')]
        .map(node => [node.dataset.registrationScreen, node.dataset.registrationInteraction, node.getAttribute('aria-busy')]),
      language: document.documentElement.lang,
      requests: window.projectProbe?.requests.slice(-6),
      ...workspace && {
        controls: [...document.querySelectorAll('.management-content button')].filter(node => node.getClientRects().length)
          .map(node => [node.textContent, node.disabled]),
        statuses: [...document.querySelectorAll('.management-content [role="status"]')].map(node => node.textContent),
        review: document.querySelector('.management-settings > div.management-review')?.innerText,
        result: document.querySelector('.management-content .project-result')?.dataset.resultOutcome,
      },
      feedback: [...document.querySelectorAll('.project-management [role="alert"], .management-feedback [role="status"]')]
        .map(node => node.textContent),
    };
  });
}

async function operationOwner({ root, python }, id) {
  const result = await exec(python, ['-B', '-I', fixture, 'owner', root, id], { ...options, cwd: root });
  return JSON.parse(result.stdout);
}

async function projectLog(browser, count) {
  const rows = () => browser.execute(() => [...document.querySelectorAll('.hub-log-row')]
    .filter(row => ['Project', '프로젝트'].includes(row.querySelector('.hub-log-category')?.textContent))
    .map(row => row.dataset.sequence));
  await browser.waitUntil(async () => (await rows()).length === count,
    { timeout: commandMs, timeoutMsg: 'Single Entry did not retain exactly one row for each Project effect' });
  return rows();
}

export async function openRenameManagement(browser) {
  const hub = new HubActions(browser);
  await hub.settings.openMenu('project');
  await hub.dom.click('[data-menu-item="project-management"]');
  await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Project Management did not open');
  await browser.switchToWindow(label);
  await watchProjectRequests(browser);
  await waitForSettings(browser, () => hub.dom.state('.management-projects button:not(:disabled)'),
    'Fresh Project Management connection did not load Projects', startupMs);
  return hub;
}

async function recoverSettingsApply(browser, installation) {
  await browser.switchToWindow('main');
  const hub = await openRenameManagement(browser);
  const { result } = await request(browser, 'projects.list');
  const game = result.projects.find(item => item.owner === 'Project' && item.project === 'Game');
  assert.ok(game);
  const key = JSON.stringify([game.owner, game.project, game.registration_id ?? null]);
  const project = '[data-project-key=' + JSON.stringify(key) + '] button';
  const root = '.management-settings';
  const control = id => root + ' ' + entry(id) + ' button';
  const choose = async selector => {
    await hub.wait(async () => (await hub.dom.state(selector))?.disabled === false, 'Settings control ' + selector);
    await hub.dom.click(selector);
  };
  await choose(project);
  await choose(control('domain:Project Information'));
  const input = root + ' ' + entry(organizationSettingId) + ' input';
  await hub.wait(async () => {
    const field = await hub.dom.state(input);
    return field && !field.disabled;
  }, 'Project Settings Organization Name became editable');
  await hub.dom.changeValue(input, 'Recovered Company');
  await choose(control(organizationSettingId));
  await hub.wait(() => browser.execute(selector => document.activeElement.matches(selector) &&
    document.activeElement.value === 'Recovered Company', input), 'Accepted Settings value');
  if (await browser.execute(selector => [...document.querySelectorAll(selector + ' .management-buttons button')]
    .some(button => button.textContent === 'Back'), root)) await press(browser, root, 'Back');
  await choose(root + ' .settings-review-trigger');
  await fs.writeFile(path.join(installation.root, 'temp', 'exit-settings-apply'), '', { flag: 'wx' });
  await choose(control('apply'));
  await hub.wait(() => hub.dom.state('.management-feedback [role="alert"]'), 'Worker loss during Apply');
  await choose('.management-feedback button');
  const inventory = async () => (await request(browser, 'operations.list')).result.operations
    .filter(row => row.project === 'Game' && row.operation === 'settings_apply');
  const [original] = await inventory();
  assert.ok(original?.request_id);
  return finishRecoveredSettings(browser, hub, installation, project, root, original, inventory, choose);
}

async function finishRecoveredSettings(browser, hub, installation, project, root, original, inventory, choose) {
  const requestId = original.request_id;
  const inspect = async () => (await request(browser, 'operations.get', { operation_id: requestId })).result.operation;
  const interrupted = await inspect();
  assert.equal(interrupted.owner_presence, 'dead');
  assert.equal(interrupted.outcome, 'unverified');
  await choose(project);
  const draftId = await hub.wait(() => browser.execute(selector => document.querySelector(selector)?.dataset.draftId, root),
    'Reopened Settings draft');
  const draft = await browser.execute(id => window.projectProbe.drafts[id].view, draftId);
  assert.equal(draft.recovery.request_id, requestId);
  assert.ok(draft.recovery.draft_revision);
  assert.equal((await inventory()).length, 1, 'Opening Settings replayed Apply');
  await choose(root + ' .settings-review-trigger');
  await fs.writeFile(path.join(installation.root, 'temp', 'fail-settings-refresh'), '', { flag: 'wx' });
  await choose(root + ' ' + entry('apply') + ' button');
  let completed;
  await waitForSettings(browser, async () => {
    completed = await inspect();
    return completed.terminal;
  }, 'Original Settings Apply did not settle', startupMs);
  assert.equal(completed.outcome, 'success');
  assert.equal(completed.result.baseline_after, undefined);
  assert.equal(completed.result.presentation_diagnostic.failure_code, 'PROJECT_MANAGEMENT_PRESENTATION_FAILED');
  await hub.wait(() => browser.execute(id => [...document.querySelectorAll('[data-operation-id]')].some(row =>
    row.dataset.operationId === id && row.dataset.operationOutcome === 'success'), requestId),
  'Settings did not retain the authoritative success');
  const config = await fs.readFile(path.join(installation.root, 'Game/.project-config/project.json'), 'utf8');
  assert.equal(JSON.parse(config).organization_name, 'Recovered Company');
  assert.equal((await inventory()).length, 1, 'Continuing Settings created a second Apply');
  return { requestId, outcome: completed.outcome, presentationCode: completed.result.presentation_diagnostic.failure_code };
}

async function verifyDraftThroughResize(browser, pid) {
  const hub = await openRenameManagement(browser);
  const { result: draft } = await request(browser, 'settings.open', { owner: 'Workspace' });
  const worker = await browser.execute(id => window.projectProbe.drafts[id]?.worker, draft.draft_id);
  assert.ok(Number.isInteger(worker));
  await browser.closeWindow();
  await browser.switchToWindow('main');
  await hub.wait(async () => (await managementChildren(pid)).length === 2, 'Default management pool did not start');
  await setExternalCount(hub, 1);
  await hub.wait(async () => (await managementChildren(pid)).length === 1, 'The unowned Worker did not retire');
  const workload = await browser.execute(() => {
    const native = window.__TAURI_INTERNALS__;
    const callback = native.transformCallback(({ end }) => { if (end) native.unregisterCallback(callback); });
    return native.invoke('workload_management_submit', {
      jobId: crypto.randomUUID(), method: 'workload.inventory',
      params: { scope: { kind: 'direct-run' }, view: 'export' }, updates: '__CHANNEL__:' + callback,
    }).catch(error => { throw new Error(error?.detail ?? String(error)); });
  });
  assert.equal(workload.workerId, worker);
  assert.equal(workload.response.outcome, 'success');
  await setExternalCount(hub, 2);
  await hub.wait(async () => (await managementChildren(pid)).length === 2, 'The pool did not grow');
  await openRenameManagement(browser);
  assert.equal((await request(browser, 'settings.view', { draft_id: draft.draft_id })).result.draft_id, draft.draft_id);
  assert.equal((await request(browser, 'settings.discard', { draft_id: draft.draft_id })).result.closed, true);
  await browser.switchToWindow('main');
  return { worker, retainedDraft: draft.draft_id, sameWorkerWorkloadQuery: true };
}

async function verifyApplyCancellation(browser, hub, installation, chooseApply, project, cancel = 'Cancel operation') {
  const release = await holdQueue(installation);
  try {
    await chooseApply();
    let operationId;
    await hub.wait(async () => {
      operationId = await browser.execute(cancel => {
        const details = document.querySelector('.management-content details.management-operations');
        if (!details) return;
        details.open = true;
        const button = [...details.querySelectorAll('button')].find(node =>
          node.textContent === cancel && !node.disabled);
        if (!button) return;
        const id = details.querySelector('[data-operation-id]')?.dataset.operationId;
        if (id) button.click();
        return id;
      }, cancel);
      return operationId;
    }, 'Runner did not expose cancellation for the waiting Apply');
    let receipt;
    await hub.wait(async () => {
      receipt = await browser.execute(id => window.projectProbe.operations[id], operationId);
      return receipt?.terminal;
    }, 'The originating Worker did not settle cancellation');
    assert.equal(receipt.outcome, 'cancelled');
    const { result: { projects } } = await request(browser, 'projects.list');
    assert.ok(projects.some(item => project ? item.owner === 'Project' && item.project === project
      : item.owner === 'Workspace'));
    return { operation: operationId, outcome: receipt.outcome, originalProject: project };
  } finally { await release(); }
}

async function exerciseRename(browser, cancellationInstallation) {
  const hub = await openRenameManagement(browser);
  const from = 'Game', to = 'RenamedGame';
  const { result: { projects } } = await request(browser, 'projects.list');
  const original = projects.find(item => item.owner === 'Project' && item.project === from);
  assert.ok(original);
  const key = JSON.stringify([original.owner, from, original.registration_id ?? null]);
  await hub.dom.click('[data-project-key=' + JSON.stringify(key) + '] button');
  const setting = id => '.management-settings ' + entry(id) + ' button';
  async function choose(id) {
    await hub.wait(async () => (await hub.dom.state(setting(id)))?.disabled === false, 'Missing Settings entry ' + id);
    await hub.dom.click(setting(id));
  }
  await choose('domain:Project Information');
  const nameInput = '.management-settings ' + entry('project_identity') + ' input';
  await hub.wait(() => hub.dom.state(nameInput), 'Project Name input did not open');
  await hub.dom.changeValue(nameInput, to);
  await hub.dom.click(setting('project_identity'));
  await waitForSettings(browser, () => browser.execute(([selector, name]) => {
    const input = document.querySelector(selector);
    return input?.value === name && input === document.activeElement;
  }, [nameInput, to]),
    'Project Name input was not reflected');
  await browser.waitUntil(() => browser.execute(() => {
    const button = [...document.querySelectorAll('.management-buttons button')].find(item => item.textContent === 'Back');
    if (!button) return true;
    if (button.disabled) return false;
    button.click();
    return true;
  }), { timeout: commandMs, timeoutMsg: 'Could not return from Project Information' });
  await browser.waitUntil(() => browser.execute(selector => {
    const button = document.querySelector(selector) ?? [...document.querySelectorAll('.management-buttons button')]
      .find(item => item.textContent === 'Review');
    if (!button || button.disabled) return false;
    button.click();
    return true;
  }, setting('review')), { timeout: commandMs, timeoutMsg: 'Settings Review did not become available' });
  if (cancellationInstallation) {
    return verifyApplyCancellation(browser, hub, cancellationInstallation, () => choose('apply'), from);
  }
  await choose('apply');
  let summary;
  await waitForSettings(browser, async () => {
    const { result } = await request(browser, 'operations.list');
    summary = result.operations.find(item => item.project === from && item.operation === 'settings_apply');
    return summary?.terminal;
  }, 'Rename Apply did not settle under its original Project name', startupMs);
  assert.equal(summary.result, undefined);
  const { result } = await request(browser, 'operations.get', { operation_id: summary.request_id });
  assert.equal(result.operation.outcome, 'success');
  assert.equal(result.operation.result.renamed_from, from);
  assert.equal(result.operation.result.project_identity, to);
  const checkpoint = result.operation.evidence.find(item => item.boundary === 'identity_rename_completed');
  assert.equal(checkpoint.payload.identity, to);
  return { from, to, operation: summary.request_id, sequence: summary.sequence, checkpoint: checkpoint.boundary };
}

export async function submitHeldQuery(browser, command, jobId, method, params) {
  await browser.execute(args => {
    const native = window.__TAURI_INTERNALS__;
    const callback = native.transformCallback(({ end }) => { if (end) native.unregisterCallback(callback); });
    window.heldQuery = native.invoke(args.command, { jobId: args.jobId, method: args.method,
      params: args.params, updates: '__CHANNEL__:' + callback });
    void window.heldQuery.catch(() => {});
  }, { command, jobId, method, params });
}

export function externalQueryDeletionCase(installed) {
  let installation;
  return defineNativeCase({
    id: 'external-work-query-deletion', presentation: 'background', concurrent: true, configuredRunnerProfile: true,
    async ready(browser, { profile }) {
      await readyHub(browser);
      installation = await disposableInstallation(installed, profile);
      const packages = path.join(installation.root, 'local/runtime/python-env/Lib/site-packages');
      await fs.copyFile(fileURLToPath(new URL('./external-work-queries.py', import.meta.url)),
        path.join(packages, 'external_work_queries.py'));
      await fs.appendFile(path.join(packages, 'sitecustomize.py'), '\nimport external_work_queries\n', 'utf8');
      const hub = new HubActions(browser);
      await hub.installationPath(installation.root);
      assert.equal((await hub.verifyInstallation()).rejection, null);
    },
    async run(browser, { snapshot }) {
      const hub = new HubActions(browser);
      await hub.settings.openMenu('project');
      await hub.dom.click('[data-menu-item="project-management"]');
      await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Project Management did not open');
      await browser.switchToWindow(label);
      await hub.wait(() => hub.dom.state('.management-projects'), 'Project Management did not render');
      const deletions = await exerciseQueryAndDeletionPanel(hub, installation);
      const workerLoss = await observeQueryWorkerLoss(hub, installation, (await snapshot()).pid);
      return { deletions, workerLoss };
    },
  });
}

async function observeQueryWorkerLoss(hub, installation, pid) {
  const { browser } = hub;
  await browser.switchToWindow('main');
  const before = await managementChildren(pid);
  assert.equal(before.length, 2);
  const jobId = 'lost-query-' + randomUUID();
  const flag = path.join(installation.root, 'temp', 'exit-workload-query');
  await fs.writeFile(flag, '', { flag: 'wx' });
  const failure = '[data-operation-id=' + JSON.stringify('main:' + jobId) + '][data-status="problem"]';
  try {
    await submitHeldQuery(browser, 'workload_management_submit', jobId, 'workload.inventory',
      { scope: { kind: 'direct-run' }, view: 'export' });
    await hub.wait(() => hub.dom.state(failure), 'Worker loss did not retain the exact failed query');
  } finally {
    await fs.rm(flag, { force: true });
  }
  let after;
  await hub.wait(async () => {
    after = await managementChildren(pid);
    return after.length === 2 && after.filter(worker => before.includes(worker)).length === 1;
  }, 'Worker loss did not restore capacity while retaining the surviving Worker');
  return { before, after, jobId };
}

async function deleteSelection(hub, records) {
  const { browser } = hub;
  await browser.switchToWindow('workload-management');
  for (const [index, record] of records.entries()) {
    const selector = '[data-workload-id=' + JSON.stringify(path.basename(record.workload)) + ']';
    await hub.wait(() => hub.dom.state(selector), 'Exact cleanup workload did not appear');
    await browser.execute(([selector, ctrlKey]) => {
      const row = document.querySelector(selector);
      row.scrollIntoView({ block: 'nearest' });
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey }));
    }, [selector, index > 0]);
  }
  await additional(browser, 'Delete Workload');
  await press(browser, '.workload-dialog', 'Delete Workload');
  await browser.switchToWindow('main');
}

async function exerciseQueryAndDeletionPanel(hub, installation) {
  const { browser } = hub;
  const records = [];
  for (let i = 0; i < 4; i++) records.push(await workloadFixture(installation.root)());
  await openManager(hub);
  const first = '[data-workload-id=' + JSON.stringify(path.basename(records[0].workload)) + ']';
  try {
    await hub.wait(() => hub.dom.state(first), 'Disposable workload did not appear in All History');
    await hub.dom.changeValue('.workload-filters select[aria-label="Discovery"]', 'cleanup');
    await hub.wait(() => hub.dom.state(first), 'Disposable cleanup inventory did not load');
  } catch (error) {
    const state = await browser.execute(() => ({
      filter: document.querySelector('.workload-filters select')?.value,
      rows: document.querySelectorAll('.workload-row').length,
      message: document.querySelector('.workload-main')?.textContent?.slice(0, 1200),
    }));
    throw new Error(error.message + ' ' + JSON.stringify(state), { cause: error });
  }
  const markers = new Map(['project-query', 'workload-query', 'cleanup']
    .map(kind => [kind, path.join(installation.root, 'temp', 'hold-' + kind)]));
  const release = kind => fs.rm(markers.get(kind), { force: true });
  const jobs = '.operation-list > li';
  const readPanel = () => browser.execute(selector => ({
    usage: document.querySelector('.operation-usage')?.textContent ?? '',
    jobs: [...document.querySelectorAll(selector)].map(row => ({
      id: row.dataset.operationId, state: row.dataset.status,
      progress: row.querySelector('progress')?.getAttribute('value') ?? null,
      children: [...row.querySelectorAll('.operation-children > li')].map(child => child.dataset.operationId),
    })),
  }), jobs);
  const projectId = 'query-' + randomUUID();
  const workloadId = 'query-' + randomUUID();
  try {
    for (const file of markers.values()) await fs.writeFile(file, '', { flag: 'wx' });
    await browser.switchToWindow(label);
    await submitHeldQuery(browser, 'project_management_submit', projectId, 'projects.list', {});
    await browser.switchToWindow('main');
    await submitHeldQuery(browser, 'workload_management_submit', workloadId, 'workload.inventory',
      { scope: { kind: 'direct-run' }, view: 'export' });
    await hub.wait(() => hub.dom.state('.operation-toggle'), 'External work panel did not render');
    await hub.dom.click('.operation-toggle');
    return await verifyQueuedDeletions(hub, records, release, readPanel, projectId, workloadId);
  } finally {
    for (const kind of markers.keys()) await release(kind);
  }
}

async function verifyQueuedDeletions(hub, records, release, readPanel, projectId, workloadId) {
  const { browser } = hub;
  const projectQuery = label + ':' + projectId;
  const workloadQuery = 'main:' + workloadId;
  await hub.wait(async () => {
    const { jobs } = await readPanel();
    return [projectQuery, workloadQuery].every(id => jobs.some(row => row.id === id && row.state === 'running'));
  }, 'Two actual query assignments did not appear in the Hub');
  await deleteSelection(hub, [records[0]]);
  let waiting;
  await hub.wait(async () => {
    waiting = await readPanel();
    return waiting.jobs.length === 3 && waiting.usage.includes('2 / 2 assigned') && waiting.usage.includes('1 jobs waiting');
  }, 'Deletion did not appear waiting behind the two queries');
  const first = waiting.jobs.find(row => row.state === 'pending').id;
  await release('workload-query');
  let advanced;
  await hub.wait(async () => {
    advanced = await readPanel();
    return !advanced.jobs.some(row => row.id === workloadQuery) &&
      advanced.jobs.some(row => row.id === first && row.state === 'running');
  }, 'Query completion did not advance the exact waiting deletion');
  assert.equal((await browser.execute(() => window.heldQuery)).response.outcome, 'success');
  await deleteSelection(hub, [records[1]]);
  await deleteSelection(hub, records.slice(2));
  const grouped = await verifyDeletionGroup(hub, readPanel, release, projectQuery, records);
  return { waiting, advanced, grouped };
}

async function verifyDeletionGroup(hub, readPanel, release, projectQuery, records) {
  let grouped;
  await hub.wait(async () => {
    grouped = await readPanel();
    const deletes = grouped.jobs.filter(row => row.id.startsWith('workload-management:'));
    return deletes.length === 3 && deletes.filter(row => row.children.length === 2).length === 1 &&
      grouped.usage.includes('3 jobs waiting');
  }, 'Two independent deletions and a two-member group were not represented exactly once');
  const batch = grouped.jobs.find(row => row.children.length === 2);
  assert.equal(batch.progress, '0');
  const layouts = await measureExternalPanel(hub, batch.id);
  await release('project-query');
  await hub.wait(async () => {
    const { jobs, usage } = await readPanel();
    return !jobs.some(row => row.id === projectQuery) && usage.includes('2 jobs waiting');
  }, 'The next independent deletion did not acquire the released Worker ahead of the batch');
  await release('cleanup');
  await hub.browser.switchToWindow('workload-management');
  if (!await hub.dom.state('.workload-log-list')) await hub.dom.click('.workload-log-bar button');
  await hub.dom.click('.workload-history-group button[aria-expanded="false"]');
  await hub.wait(async () => (await hub.browser.execute(() => document.querySelectorAll(
    '.workload-log-row [data-status="removed"]').length)) === 4, 'Four authoritative deletion receipts were not retained');
  for (const { workload } of records) await assert.rejects(fs.stat(workload), { code: 'ENOENT' });
  const history = [];
  for (const { workload } of records.slice(2)) {
    const row = '.workload-log-row[data-child="true"]:has(button[title=' + JSON.stringify(path.basename(workload)) + '])';
    await hub.dom.click(row + ' button');
    history.push((await hub.dom.state(row + ' + tr .workload-effect-status')).text);
  }
  assert.ok(history.every(text => text.includes('Removed')));
  return { ...grouped, history, layouts };
}

async function measureExternalPanel(hub, groupId) {
  const { browser } = hub;
  const original = await browser.getWindowRect();
  const theme = (await hub.settings.appearance()).theme;
  const selector = '[data-operation-id=' + JSON.stringify(groupId) + ']';
  await hub.dom.click(selector + ' .operation-group-row');
  const measures = [];
  try {
    for (const [width, height] of [[original.width, original.height], [680, 495]]) {
      await browser.setWindowRect(original.x, original.y, width, height);
      for (const selected of ['light', 'black']) {
        await hub.settings.setTheme(selected);
        const measure = await browser.execute(selector => {
          const panel = document.querySelector('.hub-operation-panel');
          const group = document.querySelector(selector);
          const rect = panel.getBoundingClientRect();
          const shell = panel.closest('.shell-body').getBoundingClientRect();
          const bar = group.querySelector('progress');
          bar.scrollIntoView({ block: 'nearest' });
          const progress = bar.getBoundingClientRect();
          return { width: innerWidth, height: innerHeight, theme: panel.closest('.hub').dataset.theme,
            layout: { panel: rect.toJSON(), shell: shell.toJSON(), progress: progress.toJSON() },
            fits: rect.left >= shell.left && rect.right === shell.right && rect.bottom <= shell.bottom &&
              progress.left >= rect.left && progress.right <= rect.right && progress.width > 0,
            children: group.querySelectorAll('.operation-children > li').length };
        }, selector);
        assert.ok(measure.fits && measure.children === 2 && measure.theme === selected, JSON.stringify(measure));
        measures.push(measure);
      }
    }
    return measures;
  } finally {
    await browser.setWindowRect(original.x, original.y, original.width, original.height);
    await hub.settings.setTheme(theme);
  }
}

async function exerciseMixedFifo(hub, installation, context, clickApply, projectConfig) {
  const { browser } = hub;
  const { pid } = await context.snapshot();
  let workers;
  await hub.wait(async () => (workers = await managementChildren(pid)).length === 2,
    'Expected two actual external Worker processes with Review prepared');
  const records = [];
  for (const size of [192, 384, 1]) {
    const record = await workloadFixture(installation.root)();
    const identity = path.basename(record.workload);
    await writeExportPayload(record.workload, size);
    records.push({ ...record, identity });
  }
  const base = records[0].archive;
  const marker = 'existing archive preserved by numbered publication';
  await fs.mkdir(path.dirname(base), { recursive: true });
  await fs.writeFile(base, marker, { flag: 'wx' });
  records[0].archive = base.replace(/\.zip$/, '-2.zip');
  await browser.execute(() => { window.projectProbe.watchApply = []; });
  await openManager(hub);
  for (const [index, { identity }] of records.entries()) {
    const selector = '[data-workload-id=' + JSON.stringify(identity) + ']';
    await hub.wait(() => hub.dom.state(selector), 'Exact batch workload did not appear');
    await browser.execute(([selector, ctrlKey]) => {
      const row = document.querySelector(selector);
      row.scrollIntoView({ block: 'nearest' });
      row.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey }));
    }, [selector, index > 0]);
    await hub.wait(async () => (await hub.dom.state('.workload-selection-count')).text === `${index + 1} selected`,
      'Workload selection did not retain ' + identity);
  }
  await additional(browser, 'Export ZIP');
  await hub.wait(() => hub.dom.state('.workload-dialog select'), 'ZIP batch collision decision was unavailable');
  const affected = await browser.execute(() => [...document.querySelectorAll('.workload-batch-targets li .workload-path:first-of-type')]
    .map(node => node.textContent));
  assert.deepEqual(affected, records.map(item => item.identity));
  await browser.execute(() => {
    const callbacks = window.__TAURI_INTERNALS__.callbacks;
    const set = callbacks.set;
    const jobs = window.mixedExports = [];
    callbacks.set = function(id, callback) {
      let job;
      return set.call(this, id, reply => {
        if (reply?.message?.kind === 'queued') {
          job = { assigned: [], queuedAt: performance.timeOrigin + performance.now() };
          jobs.push(job);
        }
        if (job && reply?.message?.kind === 'assigned') {
          job.assigned.push(reply.message.workerId);
          job.assignedAt = performance.timeOrigin + performance.now();
        }
        if (job && reply?.message?.kind === 'progress')
          job.running ||= reply.message.response.result.state === 'running';
        return callback(reply);
      });
    };
  });
  await press(browser, '.workload-dialog', 'Export ZIP');
  let queued;
  await hub.wait(async () => {
    queued = await browser.execute(() => window.mixedExports);
    return queued.length === 3 && queued.filter(job => job.running).length === 2;
  }, 'Three registered exports and two parallel active Workers were not observed');
  assert.ok(queued.every(job => job.queuedAt), 'Three workloads must register before Apply');
  assert.equal(queued.filter(job => job.assigned.length).length, 2, 'Third workload must wait behind the two active Workers');
  await browser.switchToWindow(label);
  await clickApply();
  let apply;
  await hub.wait(async () => {
    apply = await browser.execute(() => window.projectProbe.watchApply.find(item => item.response.result?.operation_id));
    return !!apply;
  }, 'Project Settings Apply did not reach authoritative admission');
  const operationId = apply.response.result.operation_id;
  let operation;
  await hub.wait(async () => {
    operation = await browser.execute(id => window.projectProbe.operations[id], operationId);
    return operation?.terminal;
  }, 'Project Settings Apply did not settle');
  assert.equal(operation.outcome, 'success');
  assert.equal(JSON.parse(await fs.readFile(projectConfig, 'utf8')).organization_name, 'Hub Protocol Co');
  await browser.switchToWindow('workload-management');
  if (!await hub.dom.state('.workload-log-list')) await hub.dom.click('.workload-log-bar button');
  await hub.dom.click('.workload-history-group button[aria-expanded="false"]');
  let jobs;
  await hub.wait(async () => {
    jobs = await browser.execute(() => window.mixedExports);
    return browser.execute(() => ['export.prepare', 'export.start'].every(method =>
      document.querySelectorAll('.workload-log-row[data-method="' + method + '"] [data-status="success"]').length === 3));
  }, 'Workload exports did not settle');
  const applyQueued = apply.stages.find(stage => stage.kind === 'queued');
  const applyAssigned = apply.stages.find(stage => stage.kind === 'assigned');
  assert.ok(applyQueued.time <= jobs[2].assignedAt, 'Apply must register while the third workload is still waiting');
  assert.ok(jobs.every(job => job.queuedAt <= applyQueued.time && job.assignedAt <= applyAssigned.time),
    'Apply acquired a Worker ahead of a preceding workload');
  assert.ok(jobs.every((job, index) => !index || jobs[index - 1].assignedAt <= job.assignedAt),
    'Workload acquisition did not follow registration order');
  assert.equal(new Set([...jobs.flatMap(job => job.assigned), applyAssigned.workerId]).size, 2);
  assert.deepEqual((await managementChildren(pid)).toSorted(), workers.toSorted());
  for (const [i, job] of jobs.entries()) {
    assert.equal(job.assigned.length, 1);
    const log = '.workload-log-row[data-method="export.start"] button[title=' + JSON.stringify(records[i].identity) + ']';
    await hub.dom.click(log);
    await hub.wait(async () => (await hub.dom.state('.workload-effect .workload-path'))?.text === records[i].archive,
      'Missing exact archive destination for ' + records[i].identity);
    await hub.dom.click(log);
    const script = 'import json, sys, zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n'
      + '    print(json.dumps(json.loads(z.read("export_manifest.json"))["logical_identity"]))';
    const { stdout } = await exec(installation.python, ['-I', '-B', '-c', script, records[i].archive], options);
    assert.deepEqual(JSON.parse(stdout), { runner_session_id: records[i].identity });
  }
  assert.equal(await fs.readFile(base, 'utf8'), marker);
  return { workers, workloadAssignments: jobs.map((job, index) => ({
    identity: records[index].identity, worker: job.assigned[0], queuedAt: job.queuedAt, assignedAt: job.assignedAt,
  })), apply: { operationId, worker: applyAssigned.workerId, outcome: operation.outcome,
    queuedAt: applyQueued.time, assignedAt: applyAssigned.time } };
}

const workspaceLabels = {
  en: { name: 'Workspace', initialize: 'Files to initialize', saved: 'Workspace settings saved.',
    before: 'Before', after: 'After', setting: 'Setting ID', reopen: 'Reopen Settings',
    apply: 'Apply Changes', cancel: 'Cancel operation', cancelled: 'Cancelled',
    Add: 'Add', Update: 'Update', Remove: 'Remove' },
  ko: { name: '워크스페이스', initialize: '초기화할 파일', saved: '워크스페이스 설정을 저장했습니다.',
    before: '변경 전', after: '변경 후', setting: '설정 ID', reopen: '설정 다시 열기',
    apply: '변경 사항 적용', cancel: '실행 취소', cancelled: '취소됨',
    Add: '추가', Update: '업데이트', Remove: '제거' },
};

async function workspaceReview(browser, labels, settled) {
  let review;
  await waitForSettings(browser, async () => {
    review = await browser.execute(() => {
      const section = document.querySelector('.management-settings[data-settings-screen="project_settings_review"][aria-busy="false"]');
      const text = section?.querySelector(':scope > div.management-review')?.innerText;
      if (!text?.trim()) return null;
      const draft = section.dataset.draftId;
      const { worker, view } = window.projectProbe.drafts[draft];
      if (!view.review_id || !view.review || view.busy || view.closed || view.screen !== section.dataset.settingsScreen) return null;
      return { cursor: window.projectProbe.requests.length, text, draft, worker, review: view.review_id,
        operation: view.operation_id, interaction: view.interaction_id,
        language: view.language, initialize: view.review.initialize,
        changes: view.review.changes.map(change => change.setting_id),
        components: view.review.component_operations.map(row => [row.action, row.component]) };
    });
    return review && (!settled || (review.language === settled.language &&
      review.operation === settled.operation && review.interaction === settled.interaction &&
      review.draft === settled.draft && review.worker === settled.worker && review.review === settled.review));
  }, 'Missing current Workspace Review ' + JSON.stringify(settled));
  await waitForSettings(browser, () => browser.execute(({ draft, review, apply }) => {
    const section = document.querySelector('.management-settings[data-draft-id="' + draft + '"]');
    const button = section?.querySelector('[data-entry-id="apply"] button:enabled');
    return button?.innerText === apply && window.projectProbe.drafts[draft].view.review_id === review;
  }, { ...review, apply: labels.apply }), 'Missing enabled ' + labels.apply);
  return review;
}

async function workspaceReceipt(browser, prior, outcome) {
  let receipt;
  await waitForSettings(browser, async () => {
    receipt = await browser.execute(({ draft, worker, interaction, cursor }) =>
      window.projectProbe.requests.slice(cursor).find(item => item.draft === draft && item.worker === worker &&
        item.interaction && item.interaction !== interaction && (item.closed || item.terminal)),
      prior);
    return !!receipt;
  }, 'No Workspace ' + outcome + ' receipt for ' + prior.review);
  assert.equal(receipt.language, prior.language);
  assert.ok(!receipt.followFailure);
  assert.equal(receipt.admittedDraft, prior.draft);
  assert.equal(receipt.admittedInteraction, receipt.interaction);
  assert.equal(receipt.admittedOperation, receipt.operation);
  assert.equal(receipt.busy, false);
  if (!receipt.operation) {
    assert.equal(receipt.outcome, 'success');
    assert.equal(receipt.closed, true);
    assert.ok(!receipt.diagnostic);
  } else {
    assert.equal(receipt.outcome, 'accepted');
    const operation = await browser.execute(id => window.projectProbe.operations[id], receipt.operation);
    assert.equal(operation.request_id, receipt.operation);
    assert.equal(operation.owner, 'Workspace');
    assert.equal(operation.operation, 'workspace_components');
    assert.equal(operation.terminal, true);
    assert.equal(receipt.terminal, outcome);
    assert.equal(receipt.closed, outcome === 'success');
    assert.notEqual(receipt.operation, prior.operation);
    assert.notEqual(receipt.review, prior.review);
  }
  return receipt;
}

async function exerciseWorkspaceComponents(browser, hub, installation, workspace, choose, review, labels) {
  const file = (...parts) => path.join(installation.root, ...parts);
  const alpha = file('.project-config/tools/alpha/main.py');
  const beta = file('.project-config/tools/beta/main.py');
  const failure = file('temp/fail-beta');
  const check = (current, action, ...keys) => {
    assert.deepEqual(current.components, keys.map(key => [action, key]));
    assert.ok(current.text.includes(labels[action]), current.text);
    for (const key of ['alpha', 'beta']) assert.equal(current.text.includes(key), keys.includes(key), current.text);
    assert.ok(!current.initialize);
  };
  const result = async (prior, outcome) => {
    // A terminal event can render the result before the native command returns the refreshed draft.
    const firstResult = await waitForSettings(browser, () => browser.execute(outcome => {
      const result = document.querySelector('.management-content .project-result');
      if (result?.dataset.resultOutcome !== outcome || !result.checkVisibility()) return false;
      const section = document.querySelector('.management-settings');
      return { screen: section?.dataset.settingsScreen, draft: section?.dataset.draftId,
        reviewVisible: !!section?.querySelector(':scope > div.management-review')?.checkVisibility(),
        applyEnabled: !!section?.querySelector('[data-entry-id="apply"] button:enabled') };
    }, outcome), 'Expected ' + outcome + ' for Review ' + prior.review);
    const receipt = await workspaceReceipt(browser, prior, outcome);
    assert.ok(receipt.operation);
    return { ...receipt, submittedReview: prior.review, firstResult };
  };
  const toggle = async (key, checked) => {
    const input = entry('component.' + key + '.selected') + ' input:enabled';
    await waitForSettings(browser, () => hub.dom.state(input), key + ' not offered');
    await hub.dom.click(input);
    await waitForSettings(browser, () => browser.execute(([selector, value]) =>
      document.querySelector(selector)?.checked === value, [input, checked]), key + ' did not stage');
  };
  for (const key of ['alpha', 'beta']) {
    await fs.mkdir(file('resources', key));
    await fs.writeFile(file('resources', key, 'main.py'), 'initial');
  }
  await hub.dom.click(workspace);
  await toggle('alpha', true);
  assert.equal(await browser.execute(() => document.querySelectorAll('.management-currency').length), 0);
  await toggle('beta', true);
  const add = await review();
  check(add, 'Add', 'alpha', 'beta');
  const cancellation = await verifyApplyCancellation(browser, hub, installation, () => choose('apply'), undefined, labels.cancel);
  const cancelled = await result(add, 'cancelled');
  assert.equal(cancelled.operation, cancellation.operation);
  const pending = await workspaceReview(browser, labels, cancelled);
  check(pending, 'Add', 'alpha', 'beta');
  await fs.writeFile(failure, '');
  await choose('apply');
  const partial = await result(pending, 'partial');
  const remaining = await workspaceReview(browser, labels, partial);
  check(remaining, 'Add', 'beta');
  assert.deepEqual(remaining.changes, ['operation.beta']);
  assert.equal(await fs.readFile(alpha, 'utf8'), 'initial');
  const stamp = (await fs.stat(alpha)).mtimeMs;
  await fs.unlink(failure);
  await choose('apply');
  const retry = await result(remaining, 'success');
  assert.equal((await fs.stat(alpha)).mtimeMs, stamp);
  assert.equal(await fs.readFile(alpha, 'utf8'), 'initial');
  assert.equal(await fs.readFile(beta, 'utf8'), 'initial');
  await fs.writeFile(file('resources/alpha/main.py'), 'updated');
  await hub.dom.click(workspace);
  const maintenance = await review();
  check(maintenance, 'Update', 'alpha');
  assert.deepEqual(maintenance.changes, ['operation.alpha']);
  await choose('apply');
  const updated = await result(maintenance, 'success');
  assert.equal(await fs.readFile(alpha, 'utf8'), 'updated');
  await hub.dom.click(workspace);
  await toggle('alpha', false);
  const remove = await review();
  check(remove, 'Remove', 'alpha');
  await choose('apply');
  const removed = await result(remove, 'success');
  await assert.rejects(fs.stat(alpha), { code: 'ENOENT' });
  await hub.dom.click('.project-return');
  const latest = '.project-activity-list [data-operation-id="' + removed.operation + '"]' +
    '[data-operation-terminal="true"][data-operation-outcome="success"] strong';
  await waitForSettings(browser, async () => (await hub.dom.state(latest))?.text === labels.name,
    'Missing latest Workspace activity ' + removed.operation);
  return { cancelled, partial, remaining, retry, updated, removed };
}

async function exerciseWorkspaceApply(browser, installation, language) {
  const labels = workspaceLabels[language];
  const hub = await openRenameManagement(browser);
  await waitForSettings(browser, () => browser.execute(lang => document.documentElement.lang === lang, language),
    'Management language did not become ' + language);
  const size = await browser.getWindowRect();
  await browser.setWindowRect(size.x, size.y, 535, 480);
  const settings = '.management-settings';
  const field = entry('project.scm.report.title_numbering') + ' input';
  const choose = async id => {
    const selector = entry(id) + ' button:not(:disabled)';
    await waitForSettings(browser, () => hub.dom.state(selector), 'Workspace action did not load: ' + id);
    await hub.dom.click(selector);
  };
  const report = async () => {
    const expanded = await browser.execute(() => !!document.querySelector('[data-entry-id="domain:Report"]'));
    if (!expanded) await choose('scm');
    await choose('domain:Report');
    await hub.wait(() => hub.dom.state(field), 'Report preference is unavailable');
  };
  const checked = () => browser.execute(selector => document.querySelector(selector)?.checked, field);
  const workspace = '.management-projects [data-project-key="Workspace"] button';
  const review = async () => {
    await waitForSettings(browser, () => hub.dom.state('.settings-review-trigger:enabled'), 'Review unavailable');
    await hub.dom.click('.settings-review-trigger');
    const current = await workspaceReview(browser, labels);
    assert.equal(current.language, language);
    return current;
  };
  const config = ['project.json', 'components.json'].map(name => path.join(installation.root, '.project-config', name));
  for (const file of config) await assert.rejects(fs.stat(file), { code: 'ENOENT' });
  const fault = path.join(installation.root, 'temp', 'comparison-fault');
  await fs.writeFile(fault, '', { flag: 'wx' });
  await hub.dom.click(workspace);
  const save = async prior => {
    await choose('apply');
    const receipt = await workspaceReceipt(browser, prior, 'success');
    assert.ok(!receipt.operation);
    const status = await waitForSettings(browser, () => browser.execute(({ saved, reopen }) => {
      const section = document.querySelector('.management-settings:not([data-draft-id])');
      const confirmation = section?.querySelector(':scope > [role="status"]');
      const button = section?.querySelector(':scope > button:enabled');
      return confirmation?.innerText === saved && confirmation.checkVisibility() && button?.innerText === reopen &&
        button.checkVisibility() && confirmation.innerText;
    }, labels), 'Missing visible ' + labels.saved + ' and ' + labels.reopen);
    await hub.dom.click(settings + ' > button:enabled');
    await waitForSettings(browser, () => browser.execute(id => {
      const draft = document.querySelector('.management-settings')?.dataset.draftId;
      return draft && draft !== id;
    }, prior.draft), 'Reopen did not create a new draft');
    return { status, receipt, submittedReview: prior.review };
  };
  const unavailable = async () => waitForSettings(browser, () => browser.execute(() => {
    const root = document.querySelector('.management-settings');
    const cards = [...root?.querySelectorAll('.management-diagnostic') ?? []];
    return cards.length === 3 && cards.every(card => card.checkVisibility()) &&
      cards[0].innerText.includes('Component source unavailable in fixture') &&
      cards[0].innerText.includes('Correct the Component source') &&
      cards[1].innerText.includes('display failure first') && cards[2].innerText.includes('display failure second') &&
      root.scrollWidth <= root.clientWidth + 1;
  }), 'Missing ordered diagnostics or narrow Settings overflow');
  await unavailable();
  for (const file of config) assert.ok(JSON.parse(await fs.readFile(file, 'utf8')));
  const initialized = await browser.execute(() => window.projectProbe.requests.filter(item => item.draft));
  assert.equal(initialized.length, 1);
  await hub.dom.click('.project-return');
  await hub.dom.click(workspace);
  await unavailable();
  assert.equal(await browser.execute(() => document.querySelector('.management-settings').dataset.draftId),
    initialized[0].draft);
  assert.ok(!initialized[0].closed && !initialized[0].review && !initialized[0].operation);
  await hub.dom.click('.settings-review-trigger');
  await waitForSettings(browser, () => browser.execute(() => window.projectProbe.requests.at(-1)?.outcome === 'unchanged'
    && !document.querySelector('[data-entry-id="apply"]') && !document.body.innerText.includes('.project-config/')),
    'Clean Review did not stay editable');
  await unavailable();
  await report();
  const before = await checked();
  assert.equal(typeof before, 'boolean');
  await hub.dom.click(field);
  await hub.wait(async () => await checked() === !before, 'Workspace change did not stage');
  const back = settings + ' > .management-buttons button:first-child:enabled';
  await hub.wait(() => hub.dom.state(back), 'Workspace Back did not become available');
  await hub.dom.click(back);
  const edited = await review();
  assert.ok(!edited.initialize && !edited.text.includes(labels.initialize));
  await unavailable();
  await choose('return');
  await waitForSettings(browser, () => browser.execute(() => document.activeElement.matches('.settings-review-trigger')),
    'Return did not restore Review focus');
  const reopened = await review();
  assert.equal(reopened.draft, edited.draft);
  assert.equal(reopened.worker, edited.worker);
  assert.deepEqual(reopened.changes, ['project.scm.report.title_numbering']);
  const terms = await browser.execute(() => [...document.querySelectorAll('.management-settings > div.management-review dt')]
    .map(term => [term.textContent, term.nextElementSibling?.textContent]));
  for (const [key, value] of [[labels.before, String(before)], [labels.after, String(!before)],
    [labels.setting, 'project.scm.report.title_numbering']]) {
    assert.deepEqual(terms.filter(([label]) => label === key), [[key, value]]);
  }
  const layout = await browser.execute(() => ({ width: innerWidth, scroll: document.querySelector('.management-content').scrollWidth,
    content: document.querySelector('.management-content').clientWidth }));
  assert.ok(layout.width < 600 && layout.scroll <= layout.content + 1, JSON.stringify(layout));
  const reportSave = await save(reopened);
  await unavailable();
  await report();
  assert.equal(await checked(), !before);
  await hub.dom.click(field);
  const discard = settings + ' > .settings-commands [data-discard]:enabled';
  await hub.wait(async () => await checked() === before && await hub.dom.state(discard), 'Discard edit did not stage');
  await hub.dom.click(discard);
  await waitForSettings(browser, () => browser.execute(cancelled =>
    document.querySelector('.management-feedback [role="status"]')?.textContent === cancelled, labels.cancelled),
    'Discard did not settle as cancelled');
  await hub.dom.click(workspace);
  await unavailable();
  const product = 'project.metadata.product_name';
  const input = id => settings + ' ' + entry(id) + ' input:enabled';
  const setText = async (id, text) => {
    await waitForSettings(browser, () => hub.dom.state(input(id)), 'Editable ' + id);
    await hub.dom.changeValue(input(id), text);
    await choose(id);
    await waitForSettings(browser, () => browser.execute(([selector, text]) =>
      document.activeElement.matches(selector) && document.activeElement.value === text,
    [input(id), text]), 'Focus did not return to ' + id);
  };
  const information = async () => {
    if (!await hub.dom.state(input(organizationSettingId))) await choose('domain:Project Information');
  };
  const confirm = async (id, text) => waitForSettings(browser, async () =>
    (await hub.dom.state(input(id)))?.value === text, 'Did not reopen ' + id);
  await information();
  await setText(organizationSettingId, 'Workspace Studio');
  await choose('domain:Product Settings');
  await setText(product, 'Workspace Product');
  await hub.dom.click(back);
  const metadata = await review();
  assert.deepEqual(metadata.changes.sort(), [organizationSettingId, product]);
  await save(metadata);
  await unavailable();
  await information();
  await confirm(organizationSettingId, 'Workspace Studio');
  await choose('domain:Product Settings');
  await confirm(product, 'Workspace Product');
  await hub.dom.click(back);
  await waitForSettings(browser, () => hub.dom.state('.settings-review-trigger:enabled'), 'Workspace root unavailable');
  await fs.unlink(fault);
  await report();
  assert.equal(await checked(), !before);
  await hub.dom.click(discard);
  await hub.wait(() => browser.execute(() => !document.querySelector('.management-settings')), 'Clean draft remained open');
  const components = await exerciseWorkspaceComponents(browser, hub, installation, workspace, choose, review, labels);
  await fs.writeFile(fault, '', { flag: 'wx' });
  const game = (await request(browser, 'projects.list')).result.projects.find(item => item.project === 'Game');
  const key = JSON.stringify(['Project', 'Game', game.registration_id ?? null]);
  const project = '[data-project-key=' + JSON.stringify(key) + '] button';
  await hub.dom.click(project);
  await unavailable();
  await information();
  await setText(organizationSettingId, 'Project Studio');
  if (!await hub.dom.state(input(product))) await choose('composition');
  await setText(product, 'Project Product');
  const showReport = async () => {
    if (!await hub.dom.state(entry('domain:Report'))) await choose('scm');
    if (!await hub.dom.state(field)) await choose('domain:Report');
    await waitForSettings(browser, () => hub.dom.state(field), 'Project Report unavailable');
  };
  await showReport();
  const was = await checked();
  await hub.dom.click(field);
  await waitForSettings(browser, async () => await checked() === !was, 'Project Report did not change');
  await waitForSettings(browser, () => hub.dom.state('.settings-review-trigger:enabled'), 'Project edit still pending');
  await hub.dom.click('.settings-review-trigger:enabled');
  await waitForSettings(browser, () => hub.dom.state(entry('apply') + ' button:enabled'), 'Project Review unavailable');
  await unavailable();
  await choose('apply');
  await waitForSettings(browser, () => hub.dom.state('.project-result[data-result-outcome="success"]'),
    'Project Apply did not settle', startupMs);
  await waitForSettings(browser, () => browser.execute(() => {
    const id = document.querySelector('.management-settings')?.dataset.draftId;
    return id && window.projectProbe.drafts[id]?.view.closed && !document.querySelector('[data-entry-id="apply"]');
  }), 'Project Settings did not close');
  await unavailable();
  await hub.dom.click(project);
  await waitForSettings(browser, () => hub.dom.state(entry('domain:Project Information')), 'Reopen Project');
  await information();
  await confirm(organizationSettingId, 'Project Studio');
  if (!await hub.dom.state(input(product))) await choose('composition');
  await confirm(product, 'Project Product');
  await showReport();
  assert.equal(await checked(), !was);
  await unavailable();
  await fs.unlink(fault);
  await hub.dom.click(discard);
  await hub.wait(() => browser.execute(() => !document.querySelector('.management-settings')), 'Project draft remained open');
  await hub.dom.click(project);
  await waitForSettings(browser, () => hub.dom.state(entry('project_type')), 'Project controls did not recover');
  assert.equal(await browser.execute(() => document.querySelectorAll('.management-settings .management-diagnostic').length), 0);
  return { language, runner: installation.runner, initialized, reportSave, before, persisted: !before,
    saved: reportSave.status, discarded: true, layout, components: true, operations: components };
}

async function exerciseBuildWeave(browser) {
  const hub = await openRenameManagement(browser);
  const choose = async id => {
    const selector = entry(id) + ' button:not(:disabled)';
    await waitForSettings(browser, () => hub.dom.state(selector), 'BuildWeave action did not load: ' + id);
    await hub.dom.click(selector);
  };
  const cancel = '.management-content button[data-settings-cancel]';
  const launch = entry('br:open') + ' button:not(:disabled)';
  await hub.dom.click('.management-projects button[title="Game"]');
  await waitForSettings(browser, () => hub.dom.state(entry('domain:Add-ons') + ' button'), 'Add-ons did not load');
  await choose('domain:Add-ons');
  await choose('buildweave:settings');
  await hub.dom.click(entry('buildweave:settings') + ' button:not([aria-expanded]):enabled');
  await hub.wait(() => hub.dom.state(launch), 'BuildWeave launcher is unavailable');
  await hub.dom.click(launch);
  await hub.wait(() => hub.dom.state(cancel), 'Runner did not advertise BuildWeave cancellation');
  await hub.dom.click(cancel);
  await hub.wait(() => hub.dom.state(launch), 'BuildWeave cancellation did not settle');
  assert.match(await browser.execute(() => document.querySelector('.management-activity')?.textContent), /cancel/i);
  await hub.dom.click(launch);
  const diagnostic = '.management-content .management-diagnostic';
  const code = 'BUILDWEAVE_PROBE_LAUNCH_FAILED';
  await hub.wait(() => browser.execute(([selector, expected]) => document.querySelector(selector + ' strong')?.textContent === expected,
    [diagnostic, code]), 'Structured launch failure did not survive settlement');
  await hub.wait(() => hub.dom.state(launch), 'BuildWeave failure did not settle');
  await hub.dom.click(diagnostic + ' summary');
  const details = await browser.execute(selector => document.querySelector(selector)?.textContent, diagnostic);
  assert.match(details, /Fixture launcher failed/);
  assert.match(details, /Inspect fixture launcher/);
  assert.match(details, /winerror5/);
  assert.match(details, /Copy/);
  return { cancelled: true, failure: code, nestedEvidence: true, copyAvailable: true };
}

async function exerciseUpdatePopups(browser, hub, { python, root }, openPopup, context) {
  async function settle(...args) {
    const { stdout } = await exec(python, ['-B', '-I', fixture, 'settle-update', root, ...args], { ...options, cwd: root });
    return JSON.parse(stdout);
  }
  await browser.minimizeWindow();
  const minimized = () => browser.execute(() => window.__TAURI_INTERNALS__.invoke('plugin:window|is_minimized'));
  await hub.wait(minimized, 'Hub did not minimize');
  const first = await settle('partial', String(startupMs - commandMs), String(pollMs));
  const partial = await openPopup(...first);
  assert.match((await hub.dom.state(partial)).text, /CrackleMe/);
  await browser.switchToWindow('main');
  assert.equal(await minimized(), true);
  // The probe initially displays the hidden HWND outside Tauri. Synchronize visibility before Close.
  await browser.execute(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    await invoke('plugin:window|unminimize', { label: 'main' });
    await invoke('plugin:window|show', { label: 'main' });
  });
  await hub.wait(async () => {
    const state = await context.snapshot();
    return state.hwnd === context.hwnd && state.visible && !await minimized();
  }, 'Hub did not restore the original window before Close');
  await context.closeMain();
  await hub.wait(async () => !(await context.snapshot()).visible && !await visible(browser),
    'Native Close did not hide the Hub');
  const other = await openPopup(...await settle('rejected'));
  assert.match((await hub.dom.state(other)).text, /CoreLinkAction/);
  await hub.dom.rightClick(partial);
  await hub.wait(() => hub.dom.state('[role="menuitem"]'), 'Partial card menu did not open');
  await browser.switchToWindow('main');
  const latest = await settle('success', first[0]);
  assert.equal(latest[0], first[0]);
  assert.notEqual(latest[1], first[1]);
  const success = await openPopup(...latest);
  await hub.wait(() => browser.execute(([old, current, independent]) => {
    const cards = document.querySelectorAll('.work-toast-card');
    const resolved = document.querySelector(current);
    const rejection = document.querySelector(independent);
    return cards.length === 2 && !document.querySelector(old) && !document.querySelector('[role="menuitem"]') &&
      resolved && rejection && resolved.getBoundingClientRect().bottom < rejection.getBoundingClientRect().top;
  }, [partial, success, other]), 'Update did not replace and promote above the independent rejection');
  const title = (await hub.dom.state(success)).text;
  assert.match(title, /CrackleMe.*completed/i);
  assert.equal(await browser.execute(selector => document.querySelector(selector + ' time').dateTime, success),
    new Date(latest[1]).toISOString());
  assert.ok(!(await browser.getWindowHandles()).includes(label));
  await browser.switchToWindow('main');
  assert.equal((await context.snapshot()).visible, false);
  await hub.wait(() => browser.execute(() => !!document.querySelector('[data-project-errors="1"]')),
    'Resolved attention was retained');
  await browser.switchToWindow('desktop-notifications');
  await hub.dom.click(success);
  await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Update did not open Project Management');
  await browser.switchToWindow(label);
  await waitForSettings(browser, async () => (await visible(browser)) && browser.execute(id =>
    !!document.querySelector('.project-operation-screen [data-operation-outcome="success"][data-operation-id="' + id + '"]') &&
    !!document.querySelector('[data-log-operation="' + id + '"]')?.offsetWidth, latest[0]),
  'Update did not open the exact success and log', startupMs);
  return { first, latest, title, minimized: true, trayHidden: true, promoted: true, menuClosed: true, exactUpdateLog: true };
}

export function projectManagementCase(installed, isolated = true, partial = false, diagnostic = false,
  { rename = false, cancel = false, mixedFifo = false, refresh = false, workspaceApply = false, buildWeave = false,
    updates = false, notifications = updates, registration: registrationScope, language = 'en' } = {}) {
  let installation;
  const inputOnly = registrationScope === 'input';
  const flowsOnly = registrationScope === 'flows';
  const recoveryOnly = registrationScope === 'recovery';
  const settingsRecovery = registrationScope === 'settings-recovery';
  return defineNativeCase({
    id: updates ? 'project-update-notifications'
      : notifications ? 'project-management-notifications' : inputOnly ? 'project-registration-input'
      : flowsOnly ? 'project-registration-flows' : recoveryOnly ? 'project-registration-recovery'
      : registrationScope === 'godot' ? 'project-godot'
      : registrationScope === 'managed' ? 'project-management-managed'
      : registrationScope === 'multi' ? 'project-management-multi'
      : registrationScope === 'repository' ? 'project-management-repository'
      : settingsRecovery ? 'project-settings-recovery'
      : buildWeave ? 'project-management-buildweave'
      : workspaceApply ? (language === 'ko' ? 'project-management-workspace-apply-ko' : 'project-management-workspace-apply')
      : refresh ? 'project-management-registration-refresh'
      : mixedFifo ? 'external-work-mixed-fifo'
      : cancel ? 'project-management-cancel' : rename ? 'project-management-rename' :
      diagnostic ? 'project-management-diagnostic' : partial ? 'project-management-partial' :
      isolated ? 'project-management' : 'project-management-installed',
    // Selecting the notification intentionally activates its secondary window.
    presentation: diagnostic || partial || notifications ? 'focus-required' : 'background',
    configuredRunnerProfile: true,
    concurrent: mixedFifo || rename || refresh,
    ...(diagnostic || partial || notifications ? { settle: async () => ({ nativeInputIssued: false }) } : {}),
    ...(recoveryOnly ? {
      async afterRestart(browser, prior) {
        const hub = new HubActions(browser);
        for (const [kind, name, field] of [
          ['new', 'Studio/First', '__project_id__'], ['link', 'Studio/Linked', '__link_project_id__'],
        ]) {
          await browser.switchToWindow('main');
          await hub.settings.openMenu('project');
          await hub.dom.click('[data-menu-item="project-' + kind + '"]');
          await browser.waitUntil(async () => (await browser.getWindowHandles()).includes(label), { timeout: commandMs });
          await browser.switchToWindow(label);
          const selection = '.project-wizard:not([hidden]) [data-registration-screen="registration_recovery"]';
          await hub.wait(() => hub.dom.state(selection), kind + ' recovery after Hub restart');
          const inventory = await request(browser, 'registration.recovery', { kind, language: 'ko' });
          const saved = inventory.result.drafts.find(row => row.name === name);
          assert.ok(saved);
          assert.ok(inventory.result.drafts.every(row => row.kind === kind));
          const row = selection + ' ' + entry('retained:draft:' + saved.draft_id) + ' button';
          assert.equal((await hub.dom.state(row)).text, name);
          await hub.dom.click(row);
          await hub.wait(async () => (await hub.dom.state(entry(field) + ' input'))?.value === name,
            'Restored ' + kind + ' project name');
        }
        return { ...prior, restarted: true, restored: ['Studio/First', 'Studio/Linked'] };
      },
    } : rename ? {
      async afterRestart(browser, prior) {
        const hub = await openRenameManagement(browser);
        const row = '.project-activity-list [data-operation-id=' + JSON.stringify(prior.operation) + ']';
        await hub.wait(() => browser.execute(([selector, name]) => {
          const item = document.querySelector(selector);
          return item?.querySelector('strong')?.textContent === name && item.dataset.operationOutcome === 'success';
        }, [row, prior.to]), 'Fresh connection did not associate the durable rename operation');
        return { project: prior.to, operation: prior.operation, outcome: 'success' };
      },
    } : isolated && !partial && !diagnostic && !cancel && !mixedFifo && !refresh && !workspaceApply && !buildWeave &&
      !registrationScope && !notifications ? {
      async afterRestart(browser, prior) {
        const exited = await operationOwner(installation, prior.operation);
        assert.deepEqual(exited.identity, prior.managementProcess);
        assert.equal(exited.presence, 'dead', 'The original management process survived explicit Hub Exit');
        assert.deepEqual(await projectLog(browser, prior.log.length), prior.log);
        return exited;
      },
    } : {}),
    async ready(browser, { profile }) {
      if (installation) {
        await browser.waitUntil(() => browser.execute(() => !!document.querySelector('[data-menu-trigger="project"]')),
          { timeout: startupMs, timeoutMsg: 'Hub did not restore the verified installation' });
        return;
      }
      await readyHub(browser);
      const godot = registrationScope === 'godot';
      installation = isolated ? await disposableInstallation(installed, profile, {
        managed: registrationScope === 'managed', configureProject: !godot,
      }) : { root: installed };
      if (!installation.root) throw new BlockedPrerequisite('Pass --runner-root for the installed read-only case.');
      if (registrationScope === 'repository')
        await exec(installation.python, ['-B', '-I', fixture, 'repository', installation.root], { ...options, cwd: installation.root });
      if (flowsOnly) await exec(installation.python, ['-B', '-I', fixture, 'seed-new-reuse', installation.root],
        { ...options, cwd: installation.root });
      if (godot) await exec(installation.python, ['-B', '-I', fixture, 'register-godot', installation.root, installed],
        { ...options, cwd: installation.root });
      if (workspaceApply || godot) {
        const git = async (root, ...args) => (await exec('git', ['-C', root, ...args], options)).stdout.trim();
        const revision = await git(installed, 'rev-parse', 'HEAD');
        const trees = ['src/runner/commands/project', 'src/runner/project_management'];
        if (godot) trees.push('src/runner/godot');
        const source = await git(installed, 'ls-tree', revision, ...trees);
        assert.equal(source.split('\n').length, trees.length);
        assert.equal(await git(installation.root, 'ls-tree', 'HEAD', ...trees), source,
          'Disposable management source differs from installed Runner');
        installation.runner = { revision, source };
        if (workspaceApply) await fs.writeFile(path.join(installation.root, 'temp', 'workspace-probe'), '', { flag: 'wx' });
      }
      if (buildWeave) await fs.writeFile(path.join(installation.root, 'temp', 'buildweave-probe'), '', { flag: 'wx' });
      if (recoveryOnly || settingsRecovery || registrationScope === 'multi')
        await fs.writeFile(path.join(installation.root, 'temp', 'registration-recovery-probe'), '', { flag: 'wx' });
      await watchObservations(browser);
      const hub = new HubActions(browser);
      if (workspaceApply) {
        await hub.settings.edit('language', language);
        await hub.wait(async () => (await hub.settings.appearance()).language === language,
          'Installation setup did not select ' + language);
      }
      await hub.installationPath(installation.root);
      const result = await hub.verifyInstallation();
      assert.equal(result.rejection, null, JSON.stringify(result));
      installation.verifiedRoot = result.saved;
    },
    async run(browser, context) {
      if (settingsRecovery) return recoverSettingsApply(browser, installation);
      if (buildWeave) return exerciseBuildWeave(browser);
      if (workspaceApply) {
        try { return await exerciseWorkspaceApply(browser, installation, language); }
        catch (error) {
          const location = error.stack.split('\n').find(line => line.includes('project-management.mjs'));
          const state = error.cause ? undefined : await settingsState(browser);
          throw new Error(error.message + ' · ' + location + ' · ' + JSON.stringify({ runner: installation.runner, state }),
            { cause: error });
        }
      }
      if (cancel) return exerciseRename(browser, installation);
      if (rename) {
        const { pid } = await context.snapshot();
        const resize = await verifyDraftThroughResize(browser, pid);
        return { ...await exerciseRename(browser), resize };
      }
      const hub = new HubActions(browser);
      if (isolated && !partial && !diagnostic) await hub.settings.edit('closeBehavior', 'tray');
      if (partial || diagnostic || notifications) {
        await hub.settings.openMenu('settings');
        await hub.dom.click('[data-menu-item="desktop-notification-settings"]');
        await hub.dom.click('[data-menu-item="notification-popups"]');
        await hub.dom.click('.application-menu-shield');
      }
      if (updates) return exerciseUpdatePopups(browser, hub, installation, openPopup, context);
      async function openPopup(...identity) {
        const cardId = JSON.stringify(['project', JSON.stringify(identity)]);
        const selector = '.work-toast-card[data-card=' + JSON.stringify(cardId) + ']';
        await hub.wait(async () => (await browser.getWindowHandles()).includes('desktop-notifications'),
          'Project result did not open the notification stack');
        await hub.wait(() => browser.execute(() => window.__TAURI_INTERNALS__.invoke(
          'plugin:window|is_visible', { label: 'desktop-notifications' })), 'Project notification window did not become visible');
        await browser.switchToWindow('desktop-notifications');
        await hub.wait(() => hub.dom.state(selector), 'Project result card did not become visible');
        return selector;
      }
      const pages = ['management', 'godot', 'new', 'link', 'unlink'];
      const open = async (page = 'management', compact = false) => {
        await browser.switchToWindow('main');
        if (compact) {
          await hub.dom.click('[data-menu-trigger="compact"]');
          await hub.dom.click('[data-menu-item="project"]');
        } else await hub.settings.openMenu('project');
        const entries = await browser.execute(() => [...document.querySelectorAll('[data-menu-item^="project-"]')]
          .filter(node => node.offsetWidth).map(node => node.dataset.menuItem));
        assert.deepEqual(entries, pages.map(item => 'project-' + item));
        await hub.dom.click('[data-menu-item="project-' + page + '"]');
        await browser.waitUntil(async () => (await browser.getWindowHandles()).includes(label), {
          timeout: commandMs, timeoutMsg: 'Project menu did not open a secondary WebView',
        });
        await browser.switchToWindow(label);
        await watchProjectRequests(browser);
        await waitForSettings(browser, () => browser.execute(page => {
          const main = document.querySelector('[data-project-screen="' + page + '"]');
          return !!(main && (main.querySelector(page === 'godot' ? '[data-engine-refresh]:enabled' :
            page === 'management' ? '.management-projects button:not(:disabled)' :
            ':is(.project-wizard, .project-connection-screen):not([hidden]) [data-registration-draft]:not([aria-busy="true"])') ||
            main.querySelector('.management-feedback [role="alert"]')));
        }, page), 'Project destination did not render: ' + page, startupMs);
        const error = await browser.execute(() => document.querySelector('.management-feedback [role="alert"]')?.textContent);
        assert.equal(error ?? '', '');
        await hub.wait(() => visible(browser), 'Project Management did not become visible for ' + page);
      };
      const hubIdentity = () => browser.execute(() => ({
        tabs: [...document.querySelectorAll('.runner-row[data-runner-id]')].map(row => row.dataset.runnerId),
        domains: [...document.querySelectorAll('.runner-domain')].map(row => row.dataset.domain),
        singleEntry: !!document.querySelector('.sidebar .single-entry.active'),
        allocation: JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1') || '{}').singleEntry?.allocationPolicy ?? null,
        workspaceInert: Array.from(document.querySelectorAll('[inert]')).some(node => node.contains(document.querySelector('.workspace'))),
      }));

      const before = await hubIdentity();
      if (registrationScope === 'godot') {
        const { exerciseGodot } = await import('./project-godot.mjs');
        return exerciseGodot(browser, hub, installation, open, request);
      }
      await open();
      const list = (await request(browser, 'projects.list')).result.projects;
      const { result: capabilities } = await request(browser, 'registration.capabilities');
      assert.ok(list.some(item => item.owner === 'Workspace'));
      const rendered = () => browser.execute(() => [...document.querySelectorAll('[data-project-key]')].map(row => row.dataset.projectKey));
      const key = item => item.owner === 'Workspace' ? 'Workspace' :
        JSON.stringify([item.owner, item.project, item.registration_id ?? null]);
      assert.deepEqual(await rendered(), list.map(key));
      if (!isolated) {
        const layouts = [];
        const supported = pages.filter(page => page === 'management' || page === 'godot' || capabilities.kinds.includes(page));
        async function observe(page, theme) {
          await browser.waitUntil(() => browser.execute(theme =>
            document.querySelector('[data-project-screen]')?.dataset.theme === theme, theme),
          { timeout: commandMs, timeoutMsg: 'Project theme did not update: ' + theme });
          const measured = await browser.execute(() => {
            const root = document.querySelector('[data-project-screen]');
            const panels = [...root.querySelectorAll('.management-content, .project-steps')].filter(node => node.offsetWidth);
            return { theme: root.dataset.theme, title: root.querySelector('h1').textContent,
              viewport: [innerWidth, innerHeight], steps: root.querySelectorAll('.project-wizard:not([hidden]) [data-step]').length,
              fits: panels.every(node => node.scrollWidth <= node.clientWidth + 1),
              text: getComputedStyle(root).color, surface: getComputedStyle(root).backgroundColor };
          });
          assert.equal(measured.theme, theme);
          if (theme === 'black') assert.ok(measured.viewport[0] <= 560 && measured.viewport[1] <= 445,
            JSON.stringify(measured));
          assert.equal(measured.steps, ['new', 'link'].includes(page) ? 6 : 0);
          assert.ok(measured.fits && measured.text !== measured.surface, JSON.stringify(measured));
          if (process.env.HUB_PROJECT_SCREENSHOTS) await fs.writeFile(
            path.join(process.env.HUB_PROJECT_SCREENSHOTS, page + '-' + theme + '.png'),
            Buffer.from(await browser.takeScreenshot(), 'base64'));
          layouts.push({ page, ...measured });
        }
        for (const page of supported) { await open(page); await observe(page, 'light'); }
        const size = await browser.getWindowRect();
        await browser.setWindowRect(size.x, size.y, 535, 420);
        await browser.switchToWindow('main');
        await hub.settings.setTheme('black');
        const mainSize = await browser.getWindowRect();
        await browser.setWindowRect(mainSize.x, mainSize.y, 440, mainSize.height);
        await hub.wait(() => browser.execute(() => innerWidth <= 460), 'Compact menu did not become available');
        for (const page of supported) { await open(page, true); await observe(page, 'black'); }
        await hub.dom.click('.project-connection-screen .project-return');
        await hub.wait(() => browser.execute(() => !!document.querySelector('#project-activity-heading')),
          'Unlink did not return to Project Management');
        return { projects: list.length, layouts, protocol: 'runner.management.v1' };
      }

      const game = list.find(item => item.owner === 'Project' && item.project === 'Game');
      const other = list.find(item => item.owner === 'Project' && item.project === 'Other');
      assert.ok(game && other);
      const projectRow = item => '[data-project-key=' + JSON.stringify(key(item)) + ']';
      async function click(selector) {
        await hub.wait(async () => (await hub.dom.state(selector))?.disabled === false, 'Control unavailable: ' + selector);
        await hub.dom.click(selector);
      }
      const settingsEntry = id => '.management-settings ' + entry(id);
      const clickEntry = id => click(settingsEntry(id) + ' button');
      if (registrationScope === 'repository') {
        const { exerciseRepository } = await import('./project-multi.mjs');
        const drift = () => exec('git', ['remote', 'set-url', 'origin', 'https://github.com/owner/current.git'],
          { ...options, cwd: path.join(installation.root, 'shared') });
        return exerciseRepository({ browser, hub, click, drift, game: projectRow(game), other: projectRow(other), waitForSettings });
      }
      if (registrationScope === 'managed') {
        const { exerciseManaged } = await import('./project-multi.mjs');
        return exerciseManaged({ browser, hub, click, clickEntry, project: projectRow(game), waitForSettings });
      }
      if (mixedFifo) {
        await click(projectRow(game) + ' button');
        await editOrganization('Hub Protocol Co');
        await settingsAction('review', 'Review');
        await hub.wait(() => hub.dom.state(settingsEntry('apply') + ' button'), 'Runner Review did not expose Apply');
        await browser.switchToWindow('main');
        await hub.wait(() => browser.execute(() =>
          document.querySelector('.operation-toggle')?.getAttribute('aria-label')?.includes('0 / 2 assigned')),
        'A retained Settings draft did not appear as idle capacity');
        if (!await hub.dom.state('.operation-toggle[aria-expanded="true"]')) await hub.dom.click('.operation-toggle');
        await hub.wait(async () => (await hub.dom.state('.operation-usage'))?.text.includes('1 idle with retained handles'),
          'Settings draft ownership was not distinguished from free idle capacity');
        await browser.switchToWindow(label);
        return exerciseMixedFifo(hub, installation, context, () => clickEntry('apply'),
          path.join(installation.root, 'Game/.project-config/project.json'));
      }

      await hub.dom.changeValue('.management-projects input[type="search"]', 'Other');
      assert.deepEqual(await rendered(), [key(other)]);
      await hub.dom.changeValue('.management-projects input[type="search"]', '');
      assert.equal(await hub.dom.drag(projectRow(game), projectRow(other)), true, 'The Project order drag was not delivered');
      await browser.waitUntil(async () => (await rendered()).indexOf(key(game)) > (await rendered()).indexOf(key(other)),
        { timeout: commandMs, timeoutMsg: 'Complete Project order was not returned' });
      assert.deepEqual(await rendered(), (await request(browser, 'projects.list')).result.projects.map(key));
      if (diagnostic) {
        await click(projectRow(game) + ' button');
        await editOrganization('Diagnostic fixture');
        await settingsAction('review', 'Review');
        const draftId = await browser.execute(() => document.querySelector('[data-draft-id]').dataset.draftId);
        const operations = (await request(browser, 'operations.list')).result.operations;
        assert.equal((await request(browser, 'settings.back', { draft_id: draftId })).outcome, 'success');
        await browser.closeWindow();
        await browser.waitUntil(async () => !await visible(browser), { timeout: commandMs });
        await clickEntry('apply');
        await browser.switchToWindow('main');
        const badge = '[data-menu-trigger="project"] [data-project-errors="1"]';
        await hub.wait(() => hub.dom.state(badge), 'Hidden Apply rejection did not reach the Hub');
        await browser.waitUntil(async () => (await browser.getWindowHandles()).includes('desktop-notifications'),
          { timeout: commandMs, timeoutMsg: 'Rejection did not open the notification stack' });
        await browser.switchToWindow('desktop-notifications');
        await click('.work-toast-card');
        await browser.switchToWindow(label);
        const panel = '[data-request-diagnostic]';
        await waitForSettings(browser, async () => (await visible(browser)) && browser.execute(selector =>
          document.activeElement?.matches(selector) && document.activeElement.textContent.includes('PROJECT_MANAGEMENT_'),
        panel), 'Notification did not open and focus the request diagnostic');
        assert.equal(await browser.execute(() => document.querySelector('[data-draft-id]').dataset.draftId), draftId);
        assert.deepEqual((await request(browser, 'operations.list')).result.operations, operations);
        const code = await browser.execute(selector => document.querySelector(selector + ' strong').textContent, panel);
        await browser.switchToWindow('main');
        assert.equal(await hub.dom.state(badge), null);
        return { code, draftId, operations: operations.length, requestLog: await projectLog(browser, 1) };
      }
      const registration = ':is(.project-wizard, .project-connection-screen):not([hidden]) [data-registration-draft]';
      if (inputOnly) {
        await open('new');
        const product = await browser.$(registration + ' ' + entry('project.metadata.product_name') + ' input');
        const name = await browser.$(registration + ' ' + entry('__project_id__') + ' input');
        const organization = await browser.$(registration + ' ' + entry(organizationSettingId) + ' input');
        assert.equal(await browser.execute(selector =>
          document.querySelector(selector + ' form').autocomplete, registration), 'off');
        assert.equal(await organization.getValue(), '');
        assert.equal(await browser.execute(selector => [...document.querySelectorAll(selector + ' button')]
          .some(button => /^(Create Folder|Previous Menu)$/.test(button.textContent)), registration), false);
        await name.addValue('fresh-project');
        assert.equal(await product.getValue(), 'fresh-project');
        await name.addValue('-renamed');
        assert.equal(await product.getValue(), 'fresh-project-renamed');
        await product.addValue('\uE009a\uE000First Title');
        assert.equal(await product.getValue(), 'First Title');
        await name.addValue('-again');
        assert.equal(await product.getValue(), 'First Title');
        await product.addValue('\uE009a\uE000Replacement');
        assert.equal(await product.getValue(), 'Replacement');
        await product.addValue('\uE009a\uE000\uE017');
        assert.equal(await product.getValue(), '');
        await name.addValue('-final');
        assert.equal(await product.getValue(), '');
        return { product: 'Default, synchronization, replacement and explicit clearing in Windows WebView2' };
      }
      const registrationView = async () => {
        const draft = await browser.execute(selector => document.querySelector(selector).dataset.registrationDraft, registration);
        return browser.execute(id => window.projectProbe.drafts[id]?.view, draft);
      };
      const hiddenActivity = [];
      async function registrationStep(selector, hide = false, expected = 'success', duringProcessing) {
        const previous = await registrationView();
        await click(selector);
        if (duringProcessing) await duringProcessing();
        if (hide) {
          await browser.closeWindow();
          await browser.waitUntil(async () => !await visible(browser), { timeout: commandMs });
          await browser.switchToWindow('main');
          assert.deepEqual(await hubIdentity(), before);
          hiddenActivity.push(await browser.execute(() =>
            Number(document.querySelector('[data-project-active]')?.dataset.projectActive ?? 0)));
          const draft = '.composer textarea';
          const prior = (await hub.dom.state(draft)).value;
          await hub.dom.changeValue(draft, 'Project work is independent of this draft.');
          assert.equal((await hub.dom.state(draft)).value, 'Project work is independent of this draft.');
          await hub.dom.changeValue(draft, prior);
          await browser.switchToWindow(label);
        }
        await waitForSettings(browser, () => browser.execute(({ selector, id }) => {
          const node = document.querySelector(selector);
          return node?.getAttribute('aria-busy') === 'false' && node.dataset.registrationInteraction !== id;
        }, { selector: registration, id: previous.interaction_id }), selector,
        hide || (previous.review_id && ['link', 'new'].includes(previous.kind)) ? subagentCompletionMs : startupMs);
        const view = await registrationView();
        assert.equal(view.draft_id, previous.draft_id);
        assert.equal(view.interaction_id, view.operation_id);
        const operation = await browser.execute(id => window.projectProbe.operations[id], view.operation_id);
        assert.equal(operation.request_id, view.operation_id);
        assert.equal(operation.draft_id, view.draft_id);
        assert.equal(operation.terminal, true, 'Registration advanced without its terminal receipt');
        assert.equal(operation.outcome, expected, JSON.stringify({
          selector, screen: view.screen, guidance: view.guidance, diagnostic: operation.diagnostic,
        }));
        if (hide) {
          if (notifications && operation.completion?.operation === 'new') {
            assert.equal(await visible(browser), false);
            const worker = await browser.execute(id => window.projectProbe.drafts[id].worker, view.draft_id);
            const card = await openPopup(JSON.stringify([worker, view.operation_id]), 'success');
            assert.match((await hub.dom.state(card)).text, /fresh-project Project creation completed/);
          }
          await browser.switchToWindow('main');
          await browser.execute(root => window.__TAURI_INTERNALS__.invoke('project_management_open', {
            root, appearance: { language: 'en', theme: 'light' },
          }), installation.verifiedRoot);
          await browser.switchToWindow(label);
          await hub.wait(() => visible(browser), 'The existing Project Management window did not reopen');
          assert.equal((await registrationView()).operation_id, view.operation_id);
        }
        return view;
      }
      const continueInline = registration + ' form button[type="submit"]';
      const selectRegistration = (id, hide, outcome) =>
        registrationStep(registration + ' ' + entry(id) + ' :is(button, input[type="radio"], input[type="checkbox"])', hide, outcome);
      async function showOptions(id) {
        const selector = registration + ' ' + entry(id) + ' button[aria-expanded]';
        const button = await browser.$(selector);
        if (await button.getAttribute('aria-expanded') === 'false') {
          const before = await browser.execute(() => window.projectProbe.requests.length);
          await click(selector);
          assert.equal(await button.getAttribute('aria-expanded'), 'true');
          assert.equal(await browser.execute(() => window.projectProbe.requests.length), before);
        }
      }
      async function registrationInput(id, value) {
        const view = await selectRegistration(id);
        assert.equal(view.user_action.kind, 'input');
        if (view.user_action.protected) {
          assert.equal(await (await browser.$(registration + ' .management-input input')).getAttribute('type'), 'password');
          assert.equal(view.user_action.accepted_value, undefined);
        }
        await hub.dom.changeValue(registration + ' .management-input input', value);
        return registrationStep(registration + ' form button[type="submit"]');
      }
      async function openRegistration(kind) {
        await open(kind);
        await hub.wait(() => hub.dom.state(registration), 'Registration view did not open');
      }
      async function checkRegistrationLayout() {
        const original = await browser.getWindowRect();
        const measures = [];
        try {
          for (const [width, height] of [[original.width, original.height], [535, 420]]) {
            await browser.setWindowRect(original.x, original.y, width, height);
            const measure = await browser.execute(selector => {
              const view = document.querySelector(selector);
              const content = view.closest('.management-content');
              const cards = [...view.querySelectorAll('.management-review')];
              return { width: innerWidth, height: innerHeight, cards: cards.length,
                contentScroll: getComputedStyle(content).overflowY,
                scrolls: cards.map(card => getComputedStyle(card).overflowY) };
            }, registration);
            assert.ok(measure.cards > 0 && measure.scrolls.every(value => value === 'visible'), JSON.stringify(measure));
            assert.equal(measure.contentScroll, 'auto');
            measures.push(measure);
          }
        } finally {
          await browser.setWindowRect(original.x, original.y, original.width, original.height);
        }
        return measures;
      }
      async function checkCompletion(view, name, operation) {
        const terminal = await browser.execute(id => window.projectProbe.operations[id], view.operation_id);
        assert.deepEqual(terminal.completion, { operation_id: view.operation_id, operation, project_id: name,
          phase_id: operation === 'new' ? 'new_project_execution' : 'link_existing_execution' });
        const phase = await browser.$(phaseButton(terminal.completion.phase_id));
        assert.equal(await phase.getAttribute('data-completed'), 'true');
        assert.equal(await phase.isEnabled(), false);
        assert.ok((await hub.dom.state(registration + ' .project-result')).text.includes(name));
        return terminal.completion;
      }
      async function exerciseSelectorRecovery() {
        await exec(installation.python, ['-B', '-I', fixture, 'registration-recovery', installation.root], options);
        await openRegistration('new');
        const selection = await registrationView();
        assert.equal(selection.screen, 'registration_recovery');
        assert.equal(selection.recovery_inventory.discovery.new, 'incomplete');
        assert.deepEqual(new Set(selection.recovery_inventory.drafts.map(row => row.name)), new Set(['Studio/First', 'Second']));
        assert.ok(selection.entries.some(row => row.kind === 'status' && !row.enabled));
        await click('.project-wizard:not([hidden]) [data-registration-refresh]');
        await hub.wait(async () => (await registrationView()).interaction_id !== selection.interaction_id, 'Refreshed recovery interaction');
        await fs.writeFile(path.join(installation.root, 'temp', 'exit-registration-refresh'), '', { flag: 'wx' });
        await click('.project-wizard:not([hidden]) [data-registration-refresh]');
        await hub.wait(() => hub.dom.state('.management-feedback [role="alert"]'), 'Exact recovery Worker disconnected');
        await click('.management-feedback button');
        await openRegistration('new');
        const rediscovered = await registrationView();
        assert.notEqual(rediscovered.draft_id, selection.draft_id);
        assert.deepEqual(new Set(rediscovered.recovery_inventory.drafts.map(row => row.name)), new Set(['Studio/First', 'Second']));
        assert.notEqual(await browser.execute(id => window.projectProbe.drafts[id].worker, rediscovered.draft_id),
          await browser.execute(id => window.projectProbe.drafts[id].worker, selection.draft_id));
        for (const kind of ['new', 'link']) {
          if (kind === 'link') await openRegistration(kind);
          const beforeBack = await registrationView();
          assert.equal(beforeBack.screen, 'registration_recovery');
          const retained = (await request(browser, 'registration.recovery', { kind })).result;
          await click(registration + ' > button:last-child');
          await hub.wait(() => hub.dom.state('[data-project-screen="management"]'), kind + ' Back returned to management');
          assert.equal(await browser.execute(id => window.projectProbe.drafts[id]?.view.closed, beforeBack.draft_id), true);
          const afterBack = (await request(browser, 'registration.recovery', { kind })).result;
          assert.deepEqual(afterBack, retained, kind + ' Back changed the retained recovery inventory');
        }
        await openRegistration('new');
        assert.equal((await registrationView()).screen, 'registration_recovery');
        const fresh = await selectRegistration('fresh');
        assert.equal(fresh.screen, 'new_project_information');
        assert.equal(fresh.project_id ?? '', '');
        await hub.dom.changeValue(registration + ' ' + entry('__project_id__') + ' input', 'Whitespace name');
        const rejected = await registrationStep(continueInline, false, 'rejected');
        assert.equal(rejected.diagnostic.failure_code, 'PROJECT_NAME_WHITESPACE');
        assert.match(rejected.diagnostic.guidance, /Spaces/);
        await browser.switchToWindow('main');
        await hub.settings.edit('language', 'ko');
        await browser.switchToWindow(label);
        await hub.wait(async () => (await registrationView()).diagnostic?.guidance?.includes('공백'),
          'Localized Project Name guidance');
        assert.equal((await registrationView()).interaction_id, rejected.interaction_id);
        await browser.switchToWindow('main');
        await hub.settings.edit('language', 'en');
        await browser.switchToWindow(label);
        await hub.wait(async () => (await registrationView()).language === 'en', 'Restored fixture language');
        if ((await registrationView()).user_action?.kind === 'input')
          await registrationStep(registration + ' > button:last-child');
        return { selection: selection.screen, back: ['new', 'link'], retainedDrafts: selection.recovery_inventory.drafts.length,
          incompleteDiscovery: true, freshPage: fresh.screen, nameDiagnostic: rejected.diagnostic.failure_code };
      }
      const field = id => registration + ' ' + entry(id) + ' input';
      const typeSelect = registration + ' [data-entry-id^="type:"] select';
      async function selectType(id) {
        const previous = await registrationView();
        if (await (await browser.$(typeSelect)).getValue() === id) return;
        await hub.dom.changeValue(typeSelect, id);
        await waitForSettings(browser, async () => {
          const next = await registrationView();
          return next.interaction_id !== previous.interaction_id && next.entries.some(row => row.id === id && row.selected);
        }, 'Project Type selection ' + id);
      }
      const phaseButton = id => '.project-wizard:not([hidden]) [data-phase=' + JSON.stringify(id) + ']';
      async function typeField(id, value) {
        const input = await browser.$(field(id));
        await input.addValue('\uE009a\uE000\uE003');
        if (value) await input.addValue(value);
        assert.equal(await input.getValue(), value);
      }
      if (registrationScope === 'multi') {
        const { exerciseMulti } = await import('./project-multi.mjs');
        const interrupt = () => fs.writeFile(path.join(installation.root, 'temp', 'exit-structure-apply'), '', { flag: 'wx' });
        const establishHistory = async () => {
          const cwd = path.join(installation.root, 'studio');
          assert.ok((await fs.stat(path.join(cwd, '.git'))).isDirectory());
          const env = { ...process.env, GIT_CONFIG_GLOBAL: 'NUL', GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file' };
          for (const args of [['config', 'user.name', 'Hub test'], ['config', 'user.email', 'hub@example.invalid'],
            ['add', '--', 'Alpha'], ['commit', '-qm', 'Initial disposable Project']]) {
            await exec('git', args, { ...options, cwd, env });
          }
        };
        const studio = path.join(installation.root, 'studio');
        const publication = async () => {
          const registry = JSON.parse(await fs.readFile(path.join(installation.root, 'local/config/projects.json'), 'utf8'));
          const { stdout } = await exec('git', ['rev-parse', 'HEAD'], { ...options, cwd: studio });
          const entry = registry.projects.Alpha;
          return { head: stdout.trim(), root: path.relative(studio, path.resolve(installation.root, entry.project_root)),
            docs: path.relative(studio, path.resolve(installation.root, entry.project_docs_root)),
            registration: entry.registration_id, request: entry.structure_binding?.request_id };
        };
        return exerciseMulti({ browser, hub, open, interrupt, establishHistory, publication, openRegistration, registrationView, selectRegistration,
          typeField, selectType, projectRow, click, clickEntry, request, waitForSettings });
      }
      async function expectFocus(selector) {
        try {
          await hub.wait(() => browser.execute(value => document.activeElement.matches(value), selector),
            'Registration did not restore focus to ' + selector);
        } catch (error) {
          const state = await browser.execute(value => {
            const active = document.activeElement;
            const target = document.querySelector(value);
            return { tag: active?.tagName, entry: active?.closest('[data-entry-id]')?.dataset.entryId,
              screen: active?.closest('[data-registration-screen]')?.dataset.registrationScreen,
              target: !!target, enabled: target?.matches(':enabled') };
          }, selector);
          throw new Error(error.message + ' ' + JSON.stringify(state), { cause: error });
        }
      }
      async function browseExisting(checkBack = false) {
        await typeField('__link_project_id__', 'linked');
        await typeField('project.metadata.product_name', 'Fixture Display');
        await typeField(organizationSettingId, 'Fixture Co');
        const folder = await selectRegistration('continue');
        assert.equal(folder.phase, 'link_existing_project_folder');
        if (checkBack) {
          const info = await registrationStep(phaseButton('link_existing_project_information'));
          assert.equal(info.phase, 'link_existing_project_information');
          await expectFocus(field('__link_project_id__'));
          assert.equal(info.project_id, 'linked');
          assert.equal((await hub.dom.state(phaseButton('link_existing_execution'))).disabled, true,
            'The unreached Link step became available');
          await selectRegistration('continue');
        }
        assert.equal((await hub.dom.state(continueInline)).disabled, true);
        await typeField('__project_folder__', 'missing-registration-fixture');
        await registrationStep(continueInline, false, 'failed');
        await expectFocus(field('__project_folder__'));
        await typeField('__project_folder__', '');
        await registrationStep(continueInline, false, 'failed');
        await expectFocus(field('__project_folder__'));
        await typeField('__project_folder__', 'missing-registration-fixture');
        assert.equal((await hub.dom.state(field('__project_folder__'))).value, 'missing-registration-fixture');
        await typeField('__project_folder__', 'sources/Existing');
        const advanced = await registrationStep(continueInline);
        const returned = await registrationStep(phaseButton('link_existing_project_folder'));
        assert.equal(returned.phase, 'link_existing_project_folder');
        assert.equal((await hub.dom.state(field('__project_folder__'))).value, returned.project_folder);
        await expectFocus(field('__project_folder__'));
        const resumed = await registrationStep(continueInline);
        assert.equal(resumed.phase, advanced.phase);
        return resumed;
      }
      async function checkRegistrationList() {
        const list = (await request(browser, 'projects.list')).result.projects;
        await browser.waitUntil(async () => JSON.stringify(await rendered()) === JSON.stringify(list.map(key)),
          { timeout: commandMs, timeoutMsg: 'Hub did not refresh the authoritative Project list' });
        return list;
      }
      if (refresh) {
        await openRegistration('unlink');
        const prior = await registrationView();
        assert.ok(prior.entries.some(row => row.id === 'Other'));
        await exec(installation.python, ['-B', '-I', fixture, 'unlink', installation.root, 'Other'],
          { ...options, cwd: installation.root });
        await click(registration + ' ' + entry('Other') + ' button');
        await waitForSettings(browser, async () => {
          const updated = await registrationView();
          return updated.draft_id === prior.draft_id && updated.interaction_id !== prior.interaction_id &&
            !updated.entries.some(row => row.id === 'Other');
        }, 'A stale Unlink selection did not replace eligibility');
        assert.ok((await registrationView()).entries.some(row => row.id === 'Game'));
        await open();
        const peer = await context.openPeer();
        try {
          const rename = await exerciseRename(peer.browser);
          await click('.project-content-heading button');
          await waitForSettings(browser, () => browser.execute(({ operation, to }) => {
            const row = document.querySelector('.project-activity-list [data-operation-id=' + JSON.stringify(operation) + ']');
            return row?.querySelector('strong')?.textContent === to &&
              [...document.querySelectorAll('.management-projects button')].some(button => button.textContent.trim() === to);
          }, rename), 'Explicit Refresh did not associate the external rename');
          return { staleUnlink: 'Other', rename };
        } finally { await peer.close(); }
      }
      const versionEnabled = 'project.versioning.enabled';
      async function interruptRegistration(kind, action, marker = 'exit-' + kind + '-registration') {
        await fs.writeFile(path.join(installation.root, 'temp', marker), '', { flag: 'wx' });
        await click(registration + ' ' + entry(action) + ' button');
        await hub.wait(() => hub.dom.state('.management-feedback [role="alert"]'), kind + ' worker interrupted', startupMs);
        await click('.management-feedback button');
        await openRegistration(kind);
        const selector = await registrationView();
        assert.equal(selector.screen, 'registration_recovery');
        return selector.recovery_inventory.attempts.find(row => row.status === 'recoverable_attempt');
      }
      async function enterInterruptedAttempt(kind, attempt) {
        assert.ok(attempt?.attempt_id);
        assert.equal(attempt.kind, kind);
        const selected = await selectRegistration('retained:attempt:' + attempt.attempt_id);
        assert.match(selected.screen, /_pending$/);
        assert.ok((await hub.dom.state('.project-wizard:not([hidden]) .project-registration-content > p[role="status"]'))
          .text.includes(attempt.identity));
        const inventory = (await request(browser, 'registration.recovery', { kind })).result;
        assert.deepEqual(inventory.attempts.find(row => row.attempt_id === attempt.attempt_id), attempt);
      }
      async function inspectBlockedNew(attempt) {
        const guard = action => exec(installation.python,
          ['-B', '-I', fixture, action, installation.root, attempt.identity, attempt.attempt_id], options);
        const refreshSelector = async () => {
          const before = await registrationView();
          await click('.project-wizard:not([hidden]) [data-registration-refresh]');
          await hub.wait(async () => (await registrationView()).interaction_id !== before.interaction_id, 'Refreshed attempt evidence');
          return registrationView();
        };
        await guard('block-new');
        try {
          const blocked = (await refreshSelector()).recovery_inventory.attempts.find(row => row.identity === attempt.identity);
          assert.equal(blocked.status, 'blocked');
          const diagnostic = blocked.diagnostic;
          assert.equal(diagnostic.failure_code, 'REGISTRATION_RECOVERY_EVIDENCE_UNAVAILABLE');
          const node = registration + ' .registration-recovery-diagnostic';
          assert.ok((await hub.dom.state(node)).text.includes(diagnostic.recommended_next_action));
          const copied = Object.fromEntries(Object.entries(diagnostic).filter(([key, value]) => key !== 'command' && value != null));
          await verifyWindowsClipboard(JSON.stringify(copied, null, 2), () => click(node + ' button'));
        } finally { await guard('unblock-new'); }
        await refreshSelector();
      }
      async function exerciseConnectionFlows() {
        await openRegistration('link');
        let link = await browseExisting(true);
        await selectRegistration(link.entries.find(row => row.choice === 'git').id);
        const baseline = 'project.versioning.baseline';
        if (!(await hub.dom.state(field(versionEnabled))).checked) await selectRegistration(versionEnabled);
        await typeField(baseline, '1.2.3');
        await registrationStep(phaseButton('link_existing_project_information'));
        await registrationStep(phaseButton('link_existing_versioning'));
        assert.equal((await hub.dom.state(field(baseline))).value, '1.2.3');
        assert.equal((await hub.dom.state(field(versionEnabled))).checked, true);
        link = await selectRegistration('continue');
        assert.equal(link.review_id, link.interaction_id);
        assert.equal(link.review.product_name, 'Fixture Display');
        assert.equal(link.review.structure, 'single');
        assert.ok((await hub.dom.state(registration + ' .registration-review')).text.includes(link.review.structure));
        assert.equal(link.review.organization_name, 'Fixture Co');
        assert.equal(link.review.versioning.baseline, '1.2.3');
        const linkedResult = await selectRegistration('link', true);
        const linkedReceipt = await checkCompletion(linkedResult, 'linked', 'link');
        const linked = (await checkRegistrationList()).find(item => item.owner === 'Project' && item.project === 'linked');
        assert.ok(linked?.registration_id);
        const source = path.join(installation.root, 'sources/Existing');
        const preserved = ['.project-config/project.json', '.git/HEAD', 'seed.txt'];
        const snapshot = () => Promise.all(preserved.map(file => fs.readFile(path.join(source, file))));
        const beforeUnlink = await snapshot();
        await browser.switchToWindow('main');
        await open();
        await hub.dom.click(projectRow(linked) + ' button');
        await openRegistration('unlink');
        assert.equal((await registrationView()).selection_executes, true, 'Unlink did not expose its executing selection');
        const removed = await selectRegistration('linked');
        assert.deepEqual(removed.result, { project_id: 'linked', registration_removed: true });
        assert.ok(!(await checkRegistrationList()).some(item => item.project === 'linked'));
        assert.deepEqual(await snapshot(), beforeUnlink);
        await openRegistration('unlink');
        assert.ok(!(await registrationView()).entries.some(row => row.id === 'linked'));
        await openRegistration('link');
        const scm = await browseExisting();
        await selectRegistration(scm.entries.find(row => row.choice === 'git').id);
        const review = await selectRegistration('continue');
        assert.equal(review.review.operation, 'link');
        const relinkedReceipt = await checkCompletion(await selectRegistration('link'), 'linked', 'link');
        const relinked = (await checkRegistrationList()).find(item => item.owner === 'Project' && item.project === 'linked');
        assert.ok(relinked?.registration_id && relinked.registration_id !== linked.registration_id);
        return { linked: linkedReceipt, relinked: relinkedReceipt, preserved };
      }
      async function prepareInterruptedNew(name, folder) {
        await typeField('__project_id__', name);
        await typeField(organizationSettingId, 'Fixture Co');
        await typeField('__project_folder__', folder);
        await selectRegistration('continue');
        await selectType('type:General');
        await selectRegistration('continue');
        const mode = 'project.scm.git.management_mode';
        const choice = (await registrationView()).entries.find(row => row.id === mode);
        if (choice.field.value !== 'local') {
          const before = await registrationView();
          await hub.dom.changeValue(registration + ' ' + entry(mode) + ' select', mode + '::local');
          await waitForSettings(browser, async () => {
            const next = await registrationView();
            return next.interaction_id !== before.interaction_id && next.entries.find(row => row.id === mode)?.field.value === 'local';
          }, 'New Project local Git mode');
        }
        await selectRegistration('continue');
        const review = await selectRegistration('continue');
        assert.equal(review.review_id, review.interaction_id);
      }
      async function exerciseInterruptedRegistrations() {
        await typeField('__project_id__', 'Game');
        await typeField(organizationSettingId, 'Fixture Co');
        await typeField('__project_folder__', 'collision-check');
        assert.equal((await registrationStep(continueInline, false, 'rejected')).diagnostic.failure_code,
          'PROJECT_IDENTITY_COLLISION');
        await typeField('__project_id__', 'collision-check');
        await typeField('__project_folder__', 'Game');
        assert.equal((await registrationStep(continueInline, false, 'rejected')).diagnostic.failure_code,
          'PROJECT_ROOT_COLLISION');
        await prepareInterruptedNew('recovered-new', 'recovered-new-source');
        const newAttempt = await interruptRegistration('new', 'start');
        assert.ok(newAttempt);
        const pendingSettings = await request(browser, 'settings.open', { owner: 'Project', project: newAttempt.identity });
        assert.equal(pendingSettings.diagnostic.failure_code, 'PROJECT_NEW_PENDING');
        await inspectBlockedNew(newAttempt);
        await click(registration + ' > button:last-child');
        await hub.wait(() => hub.dom.state('[data-project-screen="management"]'), 'Back from interrupted New selector');
        await openRegistration('new');
        assert.deepEqual((await registrationView()).recovery_inventory.attempts
          .find(row => row.attempt_id === newAttempt.attempt_id), newAttempt);
        await enterInterruptedAttempt('new', newAttempt);
        const recovered = await selectRegistration('recover', false, 'partial');
        assert.equal(recovered.project_id, newAttempt.identity);
        const completedNew = await selectRegistration('retry');
        assert.equal(completedNew.result.project_id, newAttempt.identity);
        await openRegistration('link');
        if ((await registrationView()).screen === 'registration_recovery') await selectRegistration('fresh');
        const scm = await browseExisting();
        await selectRegistration(scm.entries.find(row => row.choice === 'git').id);
        await selectRegistration('continue');
        const linkAttempt = await interruptRegistration('link', 'link');
        await enterInterruptedAttempt('link', linkAttempt);
        assert.equal((await selectRegistration('retry')).review.recovered_pending, true);
        const completedLink = await selectRegistration('link');
        assert.equal(completedLink.result.project_id, linkAttempt.identity);
        const projects = await checkRegistrationList();
        for (const attempt of [newAttempt, linkAttempt])
          assert.equal(projects.find(row => row.project === attempt.identity)?.registration_id, attempt.attempt_id);
        return { ...await exerciseRecoveryCleanup(), newAttempt: newAttempt.attempt_id, linkAttempt: linkAttempt.attempt_id,
          newOperation: completedNew.operation_id, linkOperation: completedLink.operation_id };
      }
      async function exerciseRecoveryCleanup() {
        await openRegistration('new');
        await hub.wait(async () => (await registrationView()).screen === 'registration_recovery', 'New cleanup selector');
        await selectRegistration('fresh');
        await prepareInterruptedNew('discard-new', 'discard-new-source');
        const discarded = await interruptRegistration('new', 'start');
        await enterInterruptedAttempt('new', discarded);
        await selectRegistration('discard');
        const confirm = await selectRegistration('confirm');
        assert.equal(confirm.user_action.kind, 'confirmation');
        await selectRegistration('yes');
        assert.ok(!(await request(browser, 'registration.recovery', { kind: 'new' })).result.attempts
          .some(row => row.attempt_id === discarded.attempt_id));

        await exec(installation.python, ['-B', '-I', fixture, 'reset-link-source', installation.root], options);
        await openRegistration('link');
        if ((await registrationView()).screen === 'registration_recovery') await selectRegistration('fresh');
        await typeField('__link_project_id__', 'reset-link');
        await typeField(organizationSettingId, 'Fixture Co');
        await selectRegistration('continue');
        await typeField('__project_folder__', 'sources/Reset');
        const scm = await registrationStep(continueInline);
        await selectRegistration(scm.entries.find(row => row.choice === 'git').id);
        await selectRegistration('continue');
        const reset = await interruptRegistration('link', 'link', 'exit-link-before-scaffold');
        await enterInterruptedAttempt('link', reset);
        await fs.writeFile(path.join(installation.root, 'temp', 'fail-link-recovery-preparation'), '', { flag: 'wx' });
        const failed = await selectRegistration('retry', false, 'failed');
        assert.equal(failed.diagnostic.failure_code, 'FIXTURE_LINK_RECOVERY_BLOCKED');
        assert.equal((await selectRegistration('reset')).user_action.kind, 'confirmation');
        await selectRegistration('yes');
        assert.ok(!(await request(browser, 'registration.recovery', { kind: 'link' })).result.attempts
          .some(row => row.attempt_id === reset.attempt_id));
        return { discardedAttempt: discarded.attempt_id, resetAttempt: reset.attempt_id };
      }
      if (recoveryOnly) return { ...await exerciseSelectorRecovery(), ...await exerciseInterruptedRegistrations() };
      const connections = partial ? undefined : await exerciseConnectionFlows();
      let retiredNew;
      if (flowsOnly) {
        await browser.switchToWindow('main');
        const bounds = await browser.getWindowRect();
        await browser.setWindowRect(bounds.x, bounds.y, 440, bounds.height);
        try {
          await hub.wait(() => browser.execute(() => innerWidth <= 460), 'Compact Project menu did not become available');
          await open('management', true);
        } finally {
          await browser.switchToWindow('main');
          await browser.setWindowRect(bounds.x, bounds.y, bounds.width, bounds.height);
        }
        await open();
        retiredNew = (await checkRegistrationList()).find(item => item.project === 'fresh-project');
        assert.ok(retiredNew?.registration_id);
        await click(projectRow(retiredNew) + ' button');
        await hub.wait(async () => (await browser.$(projectRow(retiredNew) + ' button')).getAttribute('aria-current')
          .then(value => value === 'true'), 'Original registration selected');
        await openRegistration('unlink');
        const result = await selectRegistration('fresh-project');
        assert.deepEqual(result.result, { project_id: 'fresh-project', registration_removed: true });
        assert.ok(!(await checkRegistrationList()).some(item => item.project === 'fresh-project'));
        await assert.rejects(fs.stat(path.join(installation.root, 'local/config/projects/fresh-project')), { code: 'ENOENT' });
      }

      await openRegistration('new');
      const input = await registrationView();
      assert.equal((await hub.dom.state(field(organizationSettingId))).value, '');
      assert.equal(await browser.execute(selector => [...document.querySelectorAll(selector + ' button')]
        .some(button => /^(Create Folder|Previous Menu)$/.test(button.textContent)), registration), false);
      await typeField('__project_id__', 'fresh-project');
      await typeField('project.metadata.product_name', 'New Project Display');
      await typeField(organizationSettingId, 'Fixture Co');
      await typeField('__project_folder__', 'test-repository');
      await browser.closeWindow();
      await browser.waitUntil(async () => !await visible(browser), { timeout: commandMs });
      await browser.switchToWindow('main');
      await openRegistration('new');
      assert.equal((await registrationView()).interaction_id, input.interaction_id);
      assert.equal((await hub.dom.state(field('__project_id__'))).value, 'fresh-project');
      assert.equal((await hub.dom.state(field('__project_folder__'))).value, 'test-repository');
      await selectRegistration('continue');
      await selectType('type:WebApp');
      await showOptions('expand:component.WebApp.Frameworks');
      const framework = 'component.WebApp.Frameworks.React.selected';
      assert.equal(await (await browser.$(registration + ' ' + entry(framework))).getAttribute('data-depth'), '2');
      assert.equal(await (await browser.$(field(framework))).getAttribute('type'), 'checkbox');
      const help = registration + ' .project-type-help > button[aria-expanded]';
      const passiveCount = await browser.execute(() => window.projectProbe.requests.length);
      await click(help);
      await click(registration + ' .project-type-help-content');
      await click(help);
      await hub.dom.dispatch(registration + ' h2', 'pointerdown', { button: 0 }, 'PointerEvent');
      assert.equal(await (await browser.$(help)).getAttribute('aria-expanded'), 'false');
      assert.equal(await browser.execute(() => window.projectProbe.requests.length), passiveCount);
      await selectType('type:General');
      await selectRegistration('continue');
      const returned = await registrationStep(phaseButton('new_project_information'));
      assert.equal(returned.phase, 'new_project_information');
      await expectFocus(field('__project_id__'));
      assert.equal(returned.project_id, 'fresh-project');
      assert.equal((await hub.dom.state(field('project.metadata.product_name'))).value, 'New Project Display');
      const resumed = await registrationStep(phaseButton('new_project_scm'));
      assert.equal(resumed.phase, 'new_project_scm');
      await registrationStep(phaseButton('new_project_information'));
      await typeField(organizationSettingId, 'Revised Fixture Co');
      const edited = await registrationStep(phaseButton('new_project_scm'));
      assert.equal(edited.phase, 'new_project_scm');
      await registrationStep(phaseButton('new_project_information'));
      await typeField('__project_folder__', 'changed-repository');
      const invalidated = await registrationStep(phaseButton('new_project_scm'));
      assert.equal(invalidated.phase, 'new_project_information');
      assert.equal(invalidated.navigation.phases.find(stage => stage.id === 'new_project_scm').available, false);
      assert.equal((await hub.dom.state(field(organizationSettingId))).value, 'Revised Fixture Co');
      await typeField('__project_folder__', 'test-repository');
      await selectRegistration('continue');
      await selectRegistration('continue');
      assert.equal(await browser.execute(id => Object.values(window.projectProbe.operations).filter(operation =>
        operation.draft_id === id && operation.action === 'back').length, resumed.draft_id), 0);
      await showOptions('project.git.github_token');
      await registrationInput('project.git.github_token/direct', 'fixture-token');
      await showOptions('project.scm.git.visibility');
      const privateVisibility = 'project.scm.git.visibility::private';
      const publicVisibility = 'project.scm.git.visibility::public';
      assert.equal(await (await browser.$(field(privateVisibility))).getAttribute('type'), 'radio');
      const initialVisibility = (await hub.dom.state(field(privateVisibility))).checked ? privateVisibility : publicVisibility;
      await selectRegistration(initialVisibility === privateVisibility ? publicVisibility : privateVisibility);
      await showOptions('project.scm.git.visibility');
      await selectRegistration(initialVisibility);
      await showOptions('project.scm.git.transport');
      if ((await hub.dom.state(field('project.scm.git.transport::https'))).checked) {
        await selectRegistration('project.scm.git.transport::ssh');
        await showOptions('project.scm.git.transport');
      }
      await selectRegistration('project.scm.git.transport::https');
      const repository = 'project.scm.git.repository_name';
      const branch = 'project.scm.git.default_branch';
      await typeField(repository, 'test-repository');
      await typeField(branch, 'fixture-branch');
      const scroll = () => browser.execute(selector => document.querySelector(selector).parentElement.scrollTop, registration);
      const beforeBranch = await scroll();
      await registrationStep(registration + ' ' + entry(branch) + ' button:not([aria-expanded])');
      assert.equal(await scroll(), beforeBranch);
      await expectFocus(field(branch));
      await registrationStep(phaseButton('new_project_type'));
      assert.equal(await (await browser.$(typeSelect)).getValue(), 'type:General');
      await registrationStep(phaseButton('new_project_scm'));
      assert.equal((await hub.dom.state(field(branch))).value, 'fixture-branch');
      assert.equal((await hub.dom.state(field(repository))).value, 'test-repository');
      await typeField(branch, 'main');
      await selectRegistration('continue');
      await showOptions('expand:version');
      if (!(await hub.dom.state(field(versionEnabled))).checked) await selectRegistration(versionEnabled);
      await registrationStep(phaseButton('new_project_scm'));
      await registrationStep(phaseButton('new_project_components'));
      await showOptions('expand:version');
      assert.equal((await hub.dom.state(field(versionEnabled))).checked, true);
      const review = await selectRegistration('continue');
      const reviewLayout = partial ? undefined : await checkRegistrationLayout();
      assert.ok(await browser.execute(selector => document.querySelectorAll(selector + ' .registration-review section h3').length > 1,
        registration), 'New Review did not render its projected sections');
      assert.ok(JSON.stringify(review.review).includes('New Project Display'), 'New Review lost Product Display Name');
      assert.ok(review.review.sections.some(section => section.rows.some(row =>
        row.label === 'Organization Name' && row.value === 'Revised Fixture Co')),
      'New Review lost the accepted Organization Name');
      if (partial) {
        const remote = path.join(installation.root, 'temp/external-fixture/remote.git');
        const hook = path.join(remote, 'hooks/pre-receive');
        await fs.writeFile(hook, '#!/bin/sh\ntouch hub-receive-ready\ncount=0\n' +
          'while [ ! -e hub-receive-release ] && [ "$count" -lt 45 ]; do\n  sleep 1\n  count=$((count+1))\ndone\n' +
          'echo project-fixture-receive-rejected >&2\nexit 1\n', { flag: 'wx', mode: 0o755 });
        await browser.execute(selector => {
          const page = document.querySelector(selector);
          const content = page.parentElement;
          const review = page.querySelector('.management-review');
          review.scrollTop = review.scrollHeight;
          window.projectProbe.review = { page, review, content, pageScroll: content.scrollTop,
            reviewScroll: review.scrollTop, layout: content.getBoundingClientRect().toJSON() };
        }, registration);
        let heldReview;
        const failed = await registrationStep(registration + ' ' + entry('start') + ' button', true, 'partial', async () => {
          try {
            await hub.wait(() => fs.stat(path.join(remote, 'hub-receive-ready')).catch(() => false), 'Git peer did not hold the push');
            heldReview = await browser.execute(() => {
              const { page, review, content, pageScroll, reviewScroll, layout } = window.projectProbe.review;
              const stable = page.getAttribute('aria-busy') === 'true' && review.isConnected &&
                review.getBoundingClientRect().height > 0 && content.scrollTop === pageScroll &&
                review.scrollTop === reviewScroll && JSON.stringify(content.getBoundingClientRect().toJSON()) === JSON.stringify(layout) &&
                page.querySelector('[data-entry-id="start"] button').disabled;
              return { stable, pageScroll, reviewScroll };
            });
            assert.equal(heldReview.stable, true, 'The Windows Review changed while Runner waited on the Git peer');
          } finally {
            await fs.writeFile(path.join(remote, 'hub-receive-release'), '', { flag: 'wx' });
          }
        });
        const activity = await hub.dom.state('.project-registration-activity');
        assert.ok(activity.text.includes('Check result') && activity.text.includes('Open log'));
        assert.equal(await (await browser.$(phaseButton('new_project_execution'))).getAttribute('data-completed'), 'false');
        assert.equal(await (await browser.$(registration + ' .project-result')).getAttribute('data-result-outcome'), 'partial');
        await browser.switchToWindow('main');
        const badge = '[data-menu-trigger="project"] [data-project-errors="1"]';
        await hub.wait(() => hub.dom.state(badge), 'Partial Create did not expose an unacknowledged error');
        await browser.switchToWindow(label);
        const worker = await browser.execute(id => window.projectProbe.drafts[id].worker, failed.draft_id);
        const card = await openPopup(JSON.stringify([worker, failed.operation_id]), 'partial');
        assert.match((await hub.dom.state(card)).text, /fresh-project.*Partially completed/);
        assert.equal(await browser.execute(() => document.hasFocus()), false);
        await click(card);
        await browser.switchToWindow(label);
        await waitForSettings(browser, () => browser.execute(id =>
          !!document.querySelector('.project-operation-screen [data-operation-outcome="partial"][data-operation-id=' +
            JSON.stringify(id) + ']') && !!document.querySelector('[data-log-operation=' + JSON.stringify(id) + ']'),
        failed.operation_id), 'Partial Create notification did not open the exact result and log');
        await browser.switchToWindow('main');
        return { operation: failed.operation_id, heldReview, log: await projectLog(browser, 1), exactPartialLog: true,
          externalService: 'scripted GitHub and rejecting local bare Git peer' };
      }
      const created = await selectRegistration('start', true);
      const createdReceipt = await checkCompletion(created, 'fresh-project', 'new');
      const resultLayout = await checkRegistrationLayout();
      assert.equal(created.result?.project_id, 'fresh-project');
      const createdConfig = path.join(installation.root, created.result.project_folder ?? created.result.project_root,
        '.project-config/project.json');
      const createdMetadata = JSON.parse(await fs.readFile(createdConfig, 'utf8'));
      assert.equal(createdMetadata.organization_name, 'Revised Fixture Co');
      assert.equal(createdMetadata.product_name, 'New Project Display');
      assert.ok((await checkRegistrationList()).some(item => item.owner === 'Project' && item.project === 'fresh-project'));
      const attempts = await fs.readFile(path.join(installation.root, 'temp/external-fixture/temp/native-transport/create-attempts'), 'utf8');
      assert.deepEqual(attempts.split(/\r?\n/), ['owner/test-repository', '']);
      if (flowsOnly) {
        const recreated = (await checkRegistrationList()).find(item => item.project === 'fresh-project');
        assert.ok(recreated?.registration_id && recreated.registration_id !== retiredNew.registration_id);
        assert.equal(path.resolve(installation.root, created.result.project_folder ?? created.result.project_root),
          path.join(installation.root, 'test-repository'));
        assert.equal(await browser.execute(() =>
          document.querySelector('.project-registration-activity')?.hasChildNodes()), false);
        const log = '.management-log';
        await click(log + ' [aria-expanded="false"]');
        const displayedLog = await browser.execute(selector => ({
          operation: document.querySelector(selector + ' [data-log-operation]')?.dataset.logOperation,
          controls: [...document.querySelectorAll(selector + ' .management-log-tools button')].map(node => node.textContent.trim()),
          selectors: document.querySelectorAll(selector + ' select').length,
          independentScroll: getComputedStyle(document.querySelector(selector + ' .management-log-body')).overflowY,
          canResize: !!document.querySelector(selector + ' [role="separator"]'),
        }), log);
        assert.equal(displayedLog.operation, created.operation_id);
        assert.equal(displayedLog.selectors, 0);
        assert.equal(displayedLog.independentScroll, 'auto');
        assert.equal(displayedLog.canResize, true);
        assert.equal(displayedLog.controls.length, 2);
        await click(log + ' [aria-expanded="true"]');
        await open();
        assert.equal(await (await browser.$(projectRow(recreated) + ' button')).getAttribute('aria-current'), null);
        await click(projectRow(recreated) + ' button');
        await hub.wait(() => hub.dom.state('.management-settings'), 'Fresh registration Settings');
        await openRegistration('new');
        const fresh = await registrationView();
        assert.notEqual(fresh.draft_id, created.draft_id);
        assert.equal(fresh.closed, false);
        return { ...connections, created: createdReceipt, reviewLayout, resultLayout, hiddenActivity, displayedLog, freshDraft: fresh.draft_id,
          directNavigation: true, invalidatedDestination: 'new_project_scm', productDisplayName: 'New Project Display' };
      }
      await browser.switchToWindow('main');
      await open();
      async function settingsAction(id, label) {
        await browser.waitUntil(() => browser.execute(([selector, label]) => {
          const buttons = [...document.querySelectorAll('.management-settings .management-buttons button')];
          const button = document.querySelector(selector) ?? buttons.find(node => node.textContent.trim() === label);
          if (!button || button.disabled) return false;
          button.click();
          return true;
        }, [settingsEntry(id) + ' button', label]), { timeout: commandMs, timeoutMsg: 'Missing Settings action ' + id });
      }
      async function editOrganization(value) {
        await clickEntry('domain:Project Information');
        const input = settingsEntry(organizationSettingId) + ' input';
        await hub.wait(() => hub.dom.state(input), 'Runner did not provide an inline field');
        await hub.dom.changeValue(input, value);
        await clickEntry(organizationSettingId);
        await waitForSettings(browser, () => browser.execute(([selector, value]) => {
          const field = document.querySelector(selector);
          return field?.value === value && document.activeElement === field;
        }, [input, value]), 'Organization input did not retain its value and focus');
        if (await browser.execute(() => [...document.querySelectorAll('.management-buttons button')]
          .some(item => item.textContent === 'Back'))) await settingsAction('return', 'Back');
      }
      const projectConfig = path.join(installation.root, 'Game/.project-config/project.json');
      const originalMetadata = JSON.parse(await fs.readFile(projectConfig, 'utf8'));
      assert.equal(originalMetadata.organization_name, 'Example Co');
      await hub.dom.click(projectRow(game) + ' button');
      await editOrganization('Discarded Company');
      await settingsAction('discard', 'Discard draft');
      await waitForSettings(browser, () => browser.execute(() => !document.querySelector('[data-draft-id]')), 'Discard did not close its draft');
      assert.deepEqual(JSON.parse(await fs.readFile(projectConfig, 'utf8')), originalMetadata);

      await hub.dom.click(projectRow(other) + ' button');
      await clickEntry('domain:Add-ons');
      await hub.wait(() => browser.execute(() => document.querySelector('.management-path')?.textContent ===
        'Project Settings · Other · Add-ons'), 'Other Project did not reach its English Add-ons page');
      const retainedId = await browser.execute(() => document.querySelector('[data-draft-id]').dataset.draftId);
      await hub.dom.click(projectRow(game) + ' button');
      await editOrganization('Hub Protocol Co');
      await settingsAction('review', 'Review');
      await hub.wait(() => hub.dom.state(settingsEntry('apply') + ' button'), 'Runner Review did not expose Apply');

      if (notifications) {
        await browser.closeWindow();
        await waitForSettings(browser, async () => !await visible(browser), 'Project Management did not hide');
        await browser.switchToWindow('main');
        await context.closeMain();
        await hub.wait(async () => {
          const state = await context.snapshot();
          assert.equal(state.hwnd, context.hwnd);
          return !state.visible;
        }, 'Native Close did not hide the Hub to tray');
        await hub.settings.edit('language', 'ko');
        await browser.switchToWindow(label);
        await clickEntry('apply');
        const applied = () => browser.execute(() => Object.values(window.projectProbe.operations).find(item =>
          item.operation === 'settings_apply' && item.project === 'Game' && item.terminal));
        await waitForSettings(browser, applied, 'Tray-hidden Apply did not return a terminal receipt', startupMs);
        const operation = await applied();
        assert.equal(operation.outcome, 'success');
        const applyCard = await openPopup(operation.request_id, 'success');
        assert.match((await hub.dom.state(applyCard)).text, /Game.*완료/);
        await click(applyCard);
        await browser.switchToWindow(label);
        await waitForSettings(browser, async () => (await visible(browser)) && browser.execute(id =>
          !!document.querySelector('.project-operation-screen [data-operation-id=' + JSON.stringify(id) + ']') &&
          !!document.querySelector('[data-log-operation=' + JSON.stringify(id) + ']'), operation.request_id),
        'Tray-hidden Apply notification did not open the exact result and log');
        return { created: createdReceipt, operation: operation.request_id, hiddenCreate: true, trayHiddenApply: true,
          exactApplyLog: true, physicalAudioObserved: false };
      }

      const release = await holdQueue(installation);
      let operation;
      try {
        await clickEntry('apply');
        await browser.waitUntil(async () => {
          const list = await request(browser, 'operations.list');
          operation = list.result.operations.find(item => item.project === 'Game');
          return operation && !operation.terminal;
        }, { timeout: commandMs, timeoutMsg: 'Apply was not admitted while the Runner queue was held' });
        await browser.switchToWindow('main');
        assert.deepEqual(await hubIdentity(), before);
        const draft = '.composer textarea';
        const priorValue = (await hub.dom.state(draft)).value;
        await hub.dom.changeValue(draft, 'Main Hub remains editable with Project Management open.');
        assert.equal((await hub.dom.state(draft)).value, 'Main Hub remains editable with Project Management open.');
        await hub.dom.changeValue(draft, priorValue);
        await browser.switchToWindow(label);
        await browser.closeWindow();
        await waitForSettings(browser, async () => !await visible(browser), 'Close did not hide the Project Management window');
        assert.equal((await request(browser, 'operations.get', { operation_id: operation.request_id })).result.operation.terminal, false);
        await browser.switchToWindow('main');
        assert.deepEqual(await hubIdentity(), before);
        await browser.closeWindow();
        assert.equal(await visible(browser), false);
        await hub.settings.setTheme('black');
        await hub.settings.edit('language', 'ko');
      } finally { await release(); }

      await open();
      assert.equal((await browser.getWindowHandles()).filter(value => value === label).length, 1);
      await browser.waitUntil(() => browser.execute(() =>
        document.documentElement.lang === 'ko' && document.querySelector('.hub').dataset.theme === 'black'),
      { timeout: commandMs, timeoutMsg: 'Project window did not synchronize Hub language and theme' });
      assert.equal(await browser.execute(() => document.querySelector('.management-projects [aria-current="true"]')
        .textContent.trim()), 'Game');
      await click('.project-return');
      await hub.wait(() => browser.execute(() => !!document.querySelector('#project-activity-heading')),
        'Project Settings did not return to latest activity');
      await browser.waitUntil(() => browser.execute(id => {
        const row = [...document.querySelectorAll('[data-operation-id]')].find(node => node.dataset.operationId === id);
        return row?.dataset.operationTerminal === 'true' && row.dataset.operationOutcome === 'success';
      }, operation.request_id), { timeout: startupMs, timeoutMsg: 'Retained Apply did not settle successfully' });
      const settled = (await request(browser, 'operations.get', { operation_id: operation.request_id })).result.operation;
      assert.ok(settled.accepted_at && settled.started_at && settled.completed_at);
      const renderedTime = await browser.execute(id => {
        const row = [...document.querySelectorAll('.project-activity-list [data-operation-id]')]
          .find(node => node.dataset.operationId === id);
        const time = row.querySelector('time');
        const local = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' })
          .format(new Date(time.dateTime));
        return { datetime: time.dateTime, text: time.textContent, local,
          logExpanded: !!document.querySelector('.management-log-tools [aria-expanded="true"]') };
      }, operation.request_id);
      assert.equal(renderedTime.datetime, settled.completed_at);
      assert.equal(renderedTime.text, renderedTime.local);
      assert.equal(renderedTime.logExpanded, false);
      assert.deepEqual(JSON.parse(await fs.readFile(projectConfig, 'utf8')), {
        ...originalMetadata, organization_name: 'Hub Protocol Co',
      });
      assert.equal((await request(browser, 'settings.view', { draft_id: retainedId })).result.draft_id, retainedId);
      await hub.dom.click(projectRow(other) + ' button');
      await hub.wait(() => browser.execute(id => {
        const settings = document.querySelector('.management-settings');
        return settings?.dataset.draftId === id &&
          settings.querySelector('.management-path')?.textContent === '프로젝트 설정 · Other · 추가 기능';
      }, retainedId), 'The retained Settings draft did not display its Korean breadcrumb');
      await browser.switchToWindow('main');
      assert.deepEqual(await hubIdentity(), before);
      const managementProcess = await operationOwner(installation, operation.request_id);
      assert.equal(managementProcess.presence, 'alive');
      const log = await projectLog(browser, 5);
      return { operation: operation.request_id, managementProcess: managementProcess.identity, retainedDraft: retainedId,
        projects: list.length, log, externalService: 'scripted GitHub and local bare Git peer',
        registration: { acceptedFolderAfterVisit: ['link'], focus: ['sidebar navigation',
          'rejected folder', 'scalar entry', 'scalar completion'], newProductDisplayName: 'New Project Display' } };
    },
  });
}
