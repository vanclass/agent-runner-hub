import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { settlementMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { disposableInstallation } from './project-management.mjs';
import { readyHub } from './probe.mjs';
import { visibleConnection, watchObservations } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { capture, openManager, press, runCandidateBatch, workloadFixture } from './workload-management.mjs';

export function workloadSettlementBatchCase(installed, { single = false } = {}) {
  let installation, fixture, record;
  return defineNativeCase({
    id: single ? 'workload-settlement-single' : 'workload-settlement-batch',
    presentation: 'background', configuredRunnerProfile: true,
    async ready(browser, { profile }) {
      await readyHub(browser);
      // Keep the fixture until after the Hub process and its profile have settled.
      installation = await disposableInstallation(installed, path.dirname(profile), { configureProject: false });
      // Seeding performs two complete Task starts against the cold disposable installation.
      fixture = workloadFixture(installation.root, { timeout: settlementMs });
      record = await fixture('seed-settlement-batch');
      await watchObservations(browser);
      const hub = new HubActions(browser);
      await hub.installationPath(installation.root);
      const { rejection } = await hub.verifyInstallation();
      if (rejection) throw new BlockedPrerequisite('Disposable Runner verification: ' + rejection);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      const identities = record.tasks.map(task => task.task);
      const selected = single ? record.tasks.slice(0, 1) : record.tasks;
      assert.equal(new Set(identities).size, 2);
      const measureCandidates = async () => {
        await openManager(hub);
        await press(browser, '.workload-scopes', 'Task Run');
        const discovery = 'select[aria-label="Discovery"]';
        await hub.wait(async () => (await hub.dom.state(discovery))?.options?.some(option => option.value === 'settle'),
          'Force Publish Candidate discovery unavailable');
        await hub.dom.changeValue(discovery, 'settle');
        const selector = 'select[aria-label="Project"]';
        let project;
        await hub.wait(async () => {
          project = (await hub.dom.state(selector))?.options?.find(option => option.label === record.project);
          return !!project;
        }, 'Disposable Task Project unavailable');
        await hub.dom.changeValue(selector, project.value);
        for (const identity of identities) {
          await hub.wait(() => hub.dom.state('[data-workload-id=' + JSON.stringify(identity) + ']'),
            'Disposable Task candidate did not render: ' + identity);
        }
        const size = await browser.getWindowRect();
        await browser.setWindowRect(size.x, size.y, 680, 495);
        await hub.wait(() => browser.execute(() => innerWidth < 700), 'Management window did not resize');
        const compact = await capture(browser, 'workload-settlement-batch-compact');
        assert.equal(compact.internalHeading, false);
        return compact;
      };
      const compact = await measureCandidates();
      await browser.switchToWindow('main');
      await hub.tabs.add('runner');
      const startup = await visibleConnection(browser, installation.root).catch(async error => {
        const text = (await mountedRunner(browser, 'buffer'))?.full ?? '';
        const codes = [...new Set(Array.from(text.matchAll(/\b[A-Z][A-Z_]{5,}\b/g), match => match[0]))];
        const exceptions = text.split('\n').filter(line => /^\s*(?:ModuleNotFoundError|ImportError|FileNotFoundError):/.test(line));
        throw new BlockedPrerequisite(error.message + ' ' + JSON.stringify({ codes, exceptions, compact }));
      });
      if (startup.snapshot.observation.run_mode !== 'task-run') {
        throw new BlockedPrerequisite('Disposable Runner did not start in Task Run.');
      }
      const batch = await runCandidateBatch(hub, installation.root, () => openManager(hub), 'settle', selected.map(task => task.task));
      for (const task of selected) {
        const { receipt, terminal } = batch.receipts.find(item => item.identity === task.task);
        assert.deepEqual(receipt.selection, task.selection);
        assert.equal(receipt.outcome, 'success', JSON.stringify({ receipt, terminal }));
        assert.equal(receipt.owner_status, 'SUCCESS');
        assert.equal(receipt.outcome_unknown, false);
        assert.equal(receipt.worktree_absent, true);
        await assert.rejects(fs.stat(task.worktree), { code: 'ENOENT' });
        if (single) assert.ok(terminal?.some(line => /settlement completed|작업 트리 \d+ 정리를 완료했습니다\./iu.test(line)),
          'Runner terminal completion was missing: ' + JSON.stringify(terminal));
      }
      if (single) assert.ok((await fs.stat(record.tasks[1].worktree)).isDirectory());
      await browser.switchToWindow('workload-management');
      await browser.closeWindow();
      await browser.switchToWindow('main');
      await hub.wait(async () => !await hub.dom.state('[data-operation-id^="workload-management:batch:"]'),
        'Successful batch did not retire from the main Hub');
      await openManager(hub);
      if (!await hub.dom.state('.workload-log-list')) await hub.dom.click('.workload-log-bar button');
      const closed = '.workload-history-group button[aria-expanded="false"]';
      if (await hub.dom.state(closed)) await hub.dom.click(closed);
      for (const { task: identity } of selected) {
        assert.ok(await hub.dom.state('.workload-log-row:has(button[title=' + JSON.stringify(identity)
          + ']) [data-status="settled"]'));
        assert.equal(await hub.dom.state('[data-workload-id=' + JSON.stringify(identity) + ']'), null);
      }
      return { project: record.project, batch, compact, remainingCandidates: identities.length - selected.length };
    },
    async afterOwnedExit() {
      if (!fixture) return;
      const worktreesBeforeCleanup = [];
      for (const task of record?.tasks ?? []) {
        const present = await fs.stat(task.worktree).then(() => true, error => {
          if (error.code !== 'ENOENT') throw error;
          return false;
        });
        worktreesBeforeCleanup.push({ task: task.task, present });
      }
      const cleanup = await fixture('cleanup-actions');
      if (record) {
        assert.equal(cleanup.projectRegistrationRemoved, record.project);
        for (const owned of cleanup.removed) await assert.rejects(fs.stat(owned), { code: 'ENOENT' });
      }
      return { ...cleanup, worktreesBeforeCleanup };
    },
  });
}
