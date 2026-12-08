import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { executionReleased } from './runner-observations.mjs';
import { interruptTask, reportOnly } from './task-interrupt-resume.mjs';
import { workloadFixture } from './workload-management.mjs';

const exec = promisify(execFile);
const menu = '.hub-context-menu';
const exportItem = menu + ' [data-context-item="export"]';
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

async function verifyZipOperation(browser, runnerRoot, receipt) {
  assert.equal(receipt.outcome, 'success', JSON.stringify(receipt));
  const operation = await browser.execute(async (root, operationId) => {
    const native = window.__TAURI_INTERNALS__;
    const [connectionId] = await native.invoke('workload_management_connect', { root });
    const response = await native.invoke('workload_management_request', {
      connectionId, method: 'operations.get', params: { operation_id: operationId },
    });
    return response.result;
  }, runnerRoot, receipt.operationId);
  assert.equal(operation?.state, 'settled');
  assert.equal(path.normalize(operation.result.archive), path.normalize(receipt.archive));
  return { operationId: receipt.operationId, archive: receipt.archive, workload: operation.workload };
}

export async function verifyRecoveredDirectZip(hub, runnerRoot, tab, identity, archives) {
  const { browser, dom, tabs } = hub;
  await traceZipResult(browser);
  const receipts = [];
  for (const [index, archive] of archives.entries()) {
    await tabs.openMenu(tab);
    const label = (await dom.state(exportItem))?.text;
    assert.ok(label?.endsWith(identity), label);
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
    const operation = await verifyZipOperation(browser, runnerRoot, notice);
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
          const label = (await hub.dom.state(exportItem))?.text;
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
            assert.equal((await hub.dom.state(dialog + ' .workload-decision-label')).text, label.split(' · ').at(-1));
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
          const operation = await verifyZipOperation(browser, runnerRoot, notice);
          assert.deepEqual(operation.workload, { kind: 'task-run', target_folder: second.project,
            identity: reference.task_number, role_id: '', run_id: '' });
          return { label, collisionText, operation };
        };
        const initial = await exportZip(false);
        const collision = await exportZip(true);

        const python = path.join(runnerRoot, 'local/runtime/python-env/Scripts/python.exe');
        const verify = [
          'import json, sys, zipfile',
          'with zipfile.ZipFile(sys.argv[1]) as archive:',
          '    manifest = json.loads(archive.read("export_manifest.json"))',
          '    headers = [json.loads(archive.read(name)) for name in archive.namelist() if name == "runs/task.json"]',
          '    print(json.dumps({"identity": manifest["logical_identity"], "headers": headers, "corrupt": archive.testzip()}))',
        ].join('\n');
        const verified = [];
        for (const archive of archives) {
          const { identity, headers, corrupt } = JSON.parse((await exec(python, ['-I', '-B', '-c', verify, archive],
            { windowsHide: true, timeout: startupMs })).stdout);
          assert.equal(corrupt, null);
          assert.deepEqual(identity, { target_folder: second.project, task_number: reference.task_number });
          assert.equal(headers.length, 1);
          const [header] = headers;
          assert.deepEqual(header.target, second.target);
          assert.equal(String(header.task_number), reference.task_number);
          assert.ok(header.workloads.some(workload => workload.task_workload_id === reference.task_workload_id));
          assert.ok(!header.workloads.some(workload => workload.task_workload_id === prior.work_id.id));
          verified.push({ archive, identity, target: header.target, workloadId: reference.task_workload_id });
        }
        return { session: connection.session, tab: connection.tab, previousLabel, previousWorkloadId: prior.work_id.id,
          reference, initial, collision, verified };
      } finally {
        await stopWatching(browser);
      }
    },
  });
}
