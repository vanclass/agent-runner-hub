import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { readyInstalledHub, ownedConnection, visibleConnection, inspection, receiptEvidence, stopWatching } from './runner-flow.mjs';
import { HubActions } from './hub-actions.mjs';

export function runnerReadOnly(runnerRoot) {
  return defineNativeCase({
    id: 'runner-read-only', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      try {
        const connection = await ownedConnection(browser, runnerRoot);
        const hub = new HubActions(browser);
        await hub.wait(async () => {
          const mode = await hub.field('mode');
          return mode?.disabled === false && mode.options.some(option => option.value && !option.disabled);
        }, 'Hub verified configuration selections not ready');
        // The app's startup inspection can retire earlier read receipts in the native result list.
        const before = await inspection(browser, connection);
        const ui = { account: (await hub.field('account')).value, model: (await hub.field('model')).value };
        const after = await inspection(browser, connection);
        assert.equal(before.result.reply.revision, after.result.reply.revision, 'Read-only inspection cannot mutate configuration');
        if (ui.account) {
          assert.deepEqual(ui.account, after.result.reply.current.account);
          assert.equal(ui.account.agent_id, after.result.reply.effective.agent_id);
        }
        if (ui.model) {
          assert.equal(ui.model.agent_id, after.result.reply.effective.agent_id);
          assert.equal(ui.model.model, after.result.reply.current.model.id);
          assert.equal(ui.model.reasoning_effort, after.result.reply.current.model.reasoning_effort);
          assert.equal(ui.model.service_tier, after.result.reply.current.service_tier);
        }
        const observed = await hub.observations.snapshot(connection);
        assert.deepEqual(observed.observation.selection, after.result.reply.effective);
        const usage = await browser.execute(() => {
          const section = document.querySelector('.sidebar .account-usage');
          const heading = section?.querySelector('h2 button');
          return { visible: !!heading?.getClientRects().length,
            expanded: heading?.getAttribute('aria-expanded'), accountCount: section?.querySelectorAll('.account-usage-account').length };
        });
        assert.equal(usage.visible, true, 'The native Hub sidebar must show Account Usage');
        assert.equal(usage.expanded, 'true');
        await browser.execute(id => window.__TAURI_INTERNALS__.invoke('pty_close', { id }), connection.session);
        await hub.wait(() => hub.observations.exited(connection.session), 'Closed Runner PTY was not removed', startupMs);
        const tab = await hub.addRunner();
        const created = await visibleConnection(browser, runnerRoot);
        assert.equal(created.tab, tab);
        assert.notEqual(created.session, connection.session);
        await hub.wait(async () => (await hub.field('mode'))?.disabled === false, 'New Runner mode control is unavailable');
        const sameMode = await hub.field('mode');
        await hub.edit('mode', sameMode.value);
        await hub.wait(() => browser.execute(() => document.querySelector('.runner-quick-settings')
          ?.getAttribute('aria-busy') === 'false'), 'Matching mode selection did not settle');
        const diagnostics = await browser.execute(() => [...document.querySelectorAll('[role="alert"], .quick-feedback')]
          .map(node => node.textContent));
        assert.equal(diagnostics.some(detail => detail.includes('Unavailable in the current Runner state')), false);
        const createdSnapshot = await hub.observations.snapshot(created);
        assert.equal(createdSnapshot.observation.run_mode, sameMode.value);
        assert.equal(createdSnapshot.features.results.some(r => ['session_config.plan', 'session_config.apply'].includes(r.operation)), false);
        return { method: 'actual Hub / authenticated native Runner; read-only',
          identity: { session: connection.session, generation: connection.generation },
          inspection: receiptEvidence(after), uiBound: { account: !!ui.account, model: !!ui.model },
          uiAgreesWithNative: true, revisionUnchanged: true, observationSerial: observed.observationSerial, accountUsage: usage,
          freshRunner: { mode: sameMode.value, noGenericWarning: true, noModeMutation: true },
          ownedShutdown: { jobEmptied: true, ptyRemoved: true },
          workAdmission: 'not exercised', workStart: 'not exercised' };
      } finally { await stopWatching(browser); }
    }
  });
}
