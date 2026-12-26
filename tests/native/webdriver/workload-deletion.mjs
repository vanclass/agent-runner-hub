import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyHub } from './probe.mjs';
import { disposableInstallation } from './project-management.mjs';
import { additional, openManager, press, capture } from './workload-management.mjs';

const seed = `
from pathlib import Path
from tests.test_task_workload_presentation import TaskPresentationTests
from runner.storage import RunnerStoragePaths
from runner.workload_management.cleanup import WorkloadCleanup
case = TaskPresentationTests()
case.repo = Path.cwd()
case.storage = RunnerStoragePaths(case.repo)
case.owner = WorkloadCleanup(case.storage)
_, root, _ = case.unit("agent-workspace", "Workspace", "100")
blocked = root / "private"
blocked.mkdir()
(blocked / "content.txt").touch()
with (root / "occupied.txt").open("wb"):
    print(str(blocked.relative_to(case.repo)), flush=True)
    input()
`;

export function workloadDeletionCase(installed, manual = false) {
  let installation, directory;
  return defineNativeCase({
    id: manual ? 'workload-deletion-restart' : 'workload-deletion', presentation: 'background', configuredRunnerProfile: true,
    async ready(browser, { profile }) {
      if (installation) {
        await browser.waitUntil(() => browser.execute(() => !!document.querySelector('[data-menu-trigger="project"]')),
          { timeoutMsg: 'Hub did not restore the verified installation' });
        return;
      }
      await readyHub(browser);
      const stage = await fs.mkdtemp(path.join(path.dirname(profile), 'del-'));
      installation = await disposableInstallation(installed, stage, { configureProject: false, deletion: true });
      const hub = new HubActions(browser);
      await hub.installationPath(installation.root);
      assert.equal((await hub.verifyInstallation()).rejection || '', '');
    },
    async run(browser) {
      const hub = new HubActions(browser);
      const { python, root } = installation;
      const child = spawn(python, ['-B', '-I', '-X', 'utf8', '-c', seed], { cwd: root, windowsHide: true });
      const exit = once(child, 'close');
      let error = '';
      child.stderr.on('data', data => { error += data; });
      const lines = createInterface({ input: child.stdout });
      const [relative] = await Promise.race([once(lines, 'line'), exit.then(() => [])]);
      const blocked = path.resolve(root, relative || '.');
      const acl = (...args) => promisify(execFile)('icacls.exe', [blocked, ...args], { windowsHide: true });
      const row = '[data-workload-id="100"]';
      const remove = async action => {
        await hub.dom.click(row);
        if (action === 'Retry deletion') {
          await hub.wait(async () => {
            await browser.switchToWindow('main');
            const ready = await browser.execute(() => Array.from(document.querySelectorAll('.operation-detail button'))
              .some(node => node.textContent === 'Retry deletion'));
            await browser.switchToWindow('workload-management');
            return ready;
          }, 'Inventory did not enable retry');
        }
        await additional(browser, action);
        await hub.wait(() => hub.dom.state('.workload-dialog[open]'), 'No confirmation');
        await press(browser, '.workload-dialog[open]', action);
      };
      const remaining = count => hub.wait(async () => (await hub.dom.state(row))?.text.includes(count + ' remaining'),
        'Missing residual count ' + count);
      let denied = false;
      try {
        assert.equal(relative, path.join('runs', 'workloads', 'task-run', 'workspace-agent-workspace', '100', 'private'),
          error || 'Unexpected fixture location ' + relative);
        await acl('/deny', '*S-1-1-0:(RD)');
        denied = true;
        await openManager(hub);
        await press(browser, '.workload-scopes', 'Task Run');
        await hub.wait(() => hub.dom.state(row), 'Task 100 unavailable');
        await remove('Delete Workload');
        await remaining(2);
        assert.match((await hub.dom.state(row)).text, /Verified title/);
        await browser.switchToWindow('main');
        await hub.dom.click('.operation-toggle');
        await hub.dom.click('[data-operation-id^="workload-management:"] .operation-row');
        const detail = '.operation-detail pre';
        await hub.wait(() => hub.dom.state(detail), 'No diagnostics');
        const text = (await hub.dom.state(detail)).text;
        for (const expected of ['occupied.txt', 'private', 'File in use', 'Access denied']) assert.ok(text.includes(expected), 'Missing ' + expected + ' in panel: ' + text);
        await browser.switchToWindow('workload-management');
        const snapshot = await capture(browser, 'task-100');
        child.stdin.end('\n');
        assert.equal((await exit)[0], 0);
        if (manual) {
          directory = blocked;
          return { snapshot, counts: [2], diagnostics: text };
        }
        await remove('Retry deletion');
        await remaining(1);
        await acl('/remove:d', '*S-1-1-0');
        denied = false;
        await remove('Retry deletion');
        await hub.wait(async () => !await hub.dom.state(row), 'Task 100 remained');
        return { snapshot, counts: [2, 1, 0], diagnostics: text };
      } finally {
        if (!child.stdin.writableEnded) child.stdin.end('\n');
        await exit;
        if (denied) await acl('/remove:d', '*S-1-1-0');
      }
    },
    ...(manual && { async afterRestart(browser) {
      const hub = new HubActions(browser);
      await openManager(hub);
      await press(browser, '.workload-scopes', 'Task Run');
      const row = '[data-workload-id="100"]';
      const remaining = count => hub.wait(async () => (await hub.dom.state(row))?.text.includes(count + ' remaining'),
        'Missing residual count ' + count + ' after restart');
      await remaining(2);
      assert.match((await hub.dom.state(row)).text, /Verified title/);
      await fs.unlink(path.join(path.dirname(directory), 'occupied.txt'));
      await hub.dom.click('button[aria-label="Refresh"]');
      await remaining(1);
      await fs.unlink(path.join(directory, 'content.txt'));
      await fs.rmdir(directory);
      await hub.dom.changeValue('select[aria-label="Discovery"]', 'cleanup');
      await hub.wait(async () => (await hub.dom.state('.workload-empty'))?.text.includes('No workloads'),
        'Cleanup view did not confirm absence');
      await hub.dom.changeValue('select[aria-label="Discovery"]', 'history');
      assert.equal(await hub.dom.state(row), null);
      return { counts: [2, 1, 0] };
    } }),
  });
}
