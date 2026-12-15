import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { observeSession } from './runner-observations.mjs';
import { readyInstalledHub } from './runner-flow.mjs';

export function directRecovery(source, mode) {
  let root;
  const tab = '10000000-0000-4000-8000-000000000001';
  const reference = { version: 1, family: 'direct-run', session_id: 'prior', generation_id: 'generation-prior',
    source_exec_run_id: 'exec-prior', thread_id: 'thread-prior', resume_id: 'thread-prior' };
  return defineNativeCase({
    id: mode + '-recovery', presentation: 'nonactivating',
    async ready(browser, { profile }) {
      if (root) return;
      root = path.join(profile, 'direct');
      await stageProducer(source, root, true, './direct-recovery-bootstrap.py');
      await writeFile(path.join(root, 'signals/mode'), mode);
      await readyInstalledHub(browser, root);
    },
    async run(browser) {
      const saved = { id: tab, createdOrder: 1, installationRoot: root, name: mode, launchOnOpen: true,
        recovery: { reference, runMode: mode, state: 'eligible' },
        lastPage: { run_mode: mode, session_id: 'prior', direct_generation_id: 'generation-prior', direct_turn_id: 'exec-prior' } };
      await browser.execute(row => localStorage.setItem('agent-runner-hub.workspace.v1',
        JSON.stringify({ version: 1, tabs: [row] })), saved);
      return mode;
    },
    async afterRestart(browser) {
      await new HubActions(browser).tabs.select(tab);
      return tab;
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      const status = () => mountedRunner(browser, 'page-status');
      const buffer = () => hub.terminal.buffer();
      const position = mark => mountedRunner(browser, 'live-position', mark);
      const sendStatus = async session => {
        const output = await buffer();
        await hub.draft('runner', '/status');
        await hub.wait(async () => {
          const state = await hub.observations.active();
          return state?.fresh && !state.controlBusy;
        }, 'Command admission');
        await hub.submit('runner');
        await hub.wait(async () => (await observeSession(browser, session)).results.some(
          receipt => receipt.command === '/status' && receipt.phase === 'completed' && receipt.state === 'accepted'),
        'Status command');
        await hub.wait(async () => (await buffer()).full.length > output.full.length, 'Status output');
        assert.equal((await status()).count, 1);
      };
      const inspect = async replay => {
        await hub.wait(async () => {
          const state = await status();
          return state?.replay && state.state === 'ready' && (await mountedRunner(browser, 'history-status')).recovery;
        }, 'Recovery receipt ' + replay, 60000);
        const result = await status();
        const snapshot = await observeSession(browser, result.identity.session);
        const receipt = snapshot.features.results.find(r => r.operation === 'recovery.recover');
        console.log(mode, result, receipt?.reply?.historical_replay);
        assert.equal(result.recovered, 'recovered');
        assert.deepEqual(result.target, reference);
        if (receipt) {
          assert.equal(receipt.reply.recovery_status, 'recovered');
          assert.equal(receipt.reply.historical_replay.disposition, replay);
          if (replay === 'displayed') assert.equal(receipt.reply.historical_replay.scope, 'direct_generation');
        }
        if (replay === 'displayed') assert.ok(['displayed', 'uncorrelated'].includes(result.replay));
        else assert.equal(result.replay, replay);
        assert.equal(result.count, 1);
        const live = await mountedRunner(browser, 'history-status');
        assert.equal(live.identity.session, 'prior');
        assert.equal(live.index, 0);
        assert.equal(live.visible, true);
        await hub.wait(async () => (await buffer()).full.includes('exec-prior line 47'), 'Replay delivery');
        if (replay === 'displayed') await sendStatus(result.identity.session);
        for (const turn of ['earlier', 'exec-prior']) {
          const text = mode + ' turn ' + turn;
          const { full, viewportY, identity, generation } = await buffer();
          assert.equal(full.split(text).length, 2);
          await hub.terminal.scroll(full.split('\n').findIndex(row => row.includes(text)) - viewportY);
          await hub.wait(async () => (await mountedRunner(browser, 'displayed-rows', { ...identity, generation }))
            ?.some(row => row.text.includes(text)), 'Displayed ' + text);
        }
        return result;
      };
      try {
        const cold = await inspect('displayed');
        const before = await position('mark');
        assert.ok(before.top < before.bottom);
        await hub.tabs.openMenu(tab);
        await hub.dom.click('.hub-context-menu [data-context-item="ready"]');
        const confirm = 'dialog[open]:has(#restart-warning) .tab-close-confirm';
        let confirmed = false;
        await hub.wait(async () => {
          if (!confirmed && await hub.dom.state(confirm)) {
            confirmed = true;
            await hub.dom.click(confirm);
          }
          const state = await status();
          return state?.identity.session && state.identity.session !== cold.identity.session
            && state.state === 'ready' && state.replay && !(await hub.tabs.restartStatus()).pending;
        }, 'Replacement', 60000);
        const after = await position();
        assert.equal(after.row, before.row);
        const replacement = await inspect('skipped');
        assert.equal(replacement.reason, 'suppressed');
        await sendStatus(replacement.identity.session);
        return { mode, cold, replacement, before, after };
      } catch (error) {
        console.log(await hub.tabs.restartStatus(), await mountedRunner(browser, 'history-status'));
        const text = (await buffer())?.full ?? '';
        console.log(await status(), await position(), text.length, text.slice(0, 200), text.slice(-200),
          await readFile(path.join(root, 'signals/error'), 'utf8').catch(() => ''));
        throw error;
      }
    },
  });
}
