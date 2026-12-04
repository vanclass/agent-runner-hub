import assert from 'node:assert/strict';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { installedFixtureRequest, waitTerminalFixture } from './runner-terminal-fixture.mjs';

const fixture = fileURLToPath(new URL('./claude-resumption-fixture.py', import.meta.url));

export function claudeResumptionCase(runnerRoot) {
  let signals, request;
  return defineNativeCase({
    id: 'claude-quota-resumption', presentation: 'nonactivating',
    async ready(browser, { profile }) {
      await readyInstalledHub(browser, runnerRoot);
      signals = path.join(profile, 'claude-resumption');
    },
    async run(browser) {
      const hub = new HubActions(browser);
      await hub.addRunner();
      const connection = await visibleConnection(browser, runnerRoot);
      const root = connection.snapshot.features.runnerRoot;
      await mkdir(signals, { recursive: true });
      request = await installedFixtureRequest(root, fixture);
      request.args.push(signals, String(startupMs / 1000 + 5));
      assert.equal(await mountedRunner(browser, 'retire-runner-for-fixture'), true);
      return { tab: connection.tab, installedWorkspace: root, providerEffects: 'controlled quota, clock, SDK and completion' };
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      try {
        const launch = await mountedRunner(browser, 'open-terminal-fixture', { request });
        assert.ok(launch?.id, 'Owned fixture did not start: ' + JSON.stringify(launch));
        const displayed = async () => {
          const buffer = await hub.terminal.buffer();
          return (await mountedRunner(browser, 'displayed-rows',
            { ...buffer.identity, generation: buffer.generation }))?.map(row => row.text) ?? [];
        };
        const checkpoints = {};
        for (const [phase, expected] of [
          ['paused', /Paused.*Auto Resume/],
          ['working', /Working|Agent:\s*Main/],
        ]) {
          await hub.wait(async () => {
            if (!await access(path.join(signals, phase + '.ready')).then(() => true, () => false)) return false;
            const state = await mountedRunner(browser, 'terminal-fixture-state');
            if (state.error || state.event?.kind === 'exit') throw new Error(JSON.stringify(state));
            checkpoints[phase] = (await displayed()).find(row => expected.test(row));
            return !!checkpoints[phase];
          }, 'Displayed terminal did not reach ' + phase);
          console.log('Displayed Claude ' + phase, checkpoints[phase]);
          await writeFile(path.join(signals, phase + '.release'), '', { flag: 'wx' });
        }
        await waitTerminalFixture(hub);
        const buffer = await hub.terminal.buffer();
        assert.equal(buffer.cols, launch.cols);
        assert.equal(buffer.rows, launch.rows);
        const ordered = ['fixture committed before exhaustion', 'echo resumed-command-proof',
          'Resumed assistant answer.', 'Turn · Completed', 'fixture completion progress', 'fixture Task completed'];
        let offset = -1;
        for (const text of ordered) {
          assert.equal(buffer.full.split(text).length, 2, 'Exact mounted occurrence of ' + text);
          const index = buffer.full.indexOf(text);
          assert.ok(index > offset, 'Mounted output order for ' + text);
          offset = index;
        }
        const answerRow = buffer.full.split('\n').findIndex(row => row.includes('Resumed assistant answer.'));
        if (!(await displayed()).some(row => row.includes('Resumed assistant answer.')))
          await hub.terminal.scroll(answerRow - buffer.viewportY);
        await hub.wait(async () => (await displayed()).some(row => row.includes('Resumed assistant answer.')),
          'Resumed Claude output was absent from the displayed log');
        checkpoints.answer = (await displayed()).find(row => row.includes('Resumed assistant answer.'));
        await hub.terminal.scroll('bottom');
        await hub.wait(async () => (await displayed()).some(row => row.includes('fixture Task completed')),
          'Completion output was absent from the displayed log');
        checkpoints.completion = (await displayed()).find(row => row.includes('fixture Task completed'));
        return { checkpoints, ordered, geometry: { cols: buffer.cols, rows: buffer.rows }, settled: true };
      } finally {
        const closed = await mountedRunner(browser, 'close-terminal-fixture');
        await stopWatching(browser);
        assert.notEqual(closed, false, 'Owned Claude fixture PTY did not settle');
      }
    },
  });
}
