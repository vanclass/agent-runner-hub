import assert from 'node:assert/strict';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { readyInstalledHub, ownedConnection, visibleConnection, inspection, receiptEvidence, stopWatching } from './runner-flow.mjs';
import { HubActions } from './hub-actions.mjs';

export function domainLocalAdd(runnerRoot) {
  return defineNativeCase({
    id: 'domain-local-add', presentation: 'background', configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const { tabs, settings } = hub;
      try {
        const seedTab = await tabs.add('runner');
        const seed = await visibleConnection(browser, runnerRoot);
        assert.equal(seed.tab, seedTab);
        let mode;
        await hub.wait(async () => {
          mode = await hub.field('mode');
          return mode?.disabled === false && mode.options.length > 0;
        }, 'Seed Runner mode catalog did not become available');
        const requested = mode.options.find(option => !option.disabled && option.value !== mode.value
          && ['task-run', 'issue-run'].includes(option.value))?.value;
        if (!requested) throw new BlockedPrerequisite('No alternate Task or Issue Run mode advertised. '
          + 'Current mode: ' + mode.value + '. Choices: ' + JSON.stringify(mode.options));
        await hub.edit('mode', requested);
        await settings.edit('domainDisplay', 'run-mode');
        return await observeDomainAdd(browser, hub, runnerRoot, seed, requested);
      } finally { await stopWatching(browser); }
    },
  });
}

async function observeDomainAdd(browser, hub, runnerRoot, seed, requested) {
  const { tabs, observations } = hub;
  const inDomain = async id => (await tabs.inventory()).domains.find(domain => domain.id === requested)
    ?.tabs.some(tab => tab.id === id);
  await hub.wait(() => inDomain(seed.tab), 'Seed Runner did not reach the requested domain');
  const tab = await tabs.add(requested);
  assert.equal(await inDomain(tab), true, 'New tab was not placed in the requested domain after Add');
  const added = await visibleConnection(browser, runnerRoot);
  assert.equal(added.tab, tab);
  assert.notEqual(added.session, seed.session);
  await hub.wait(() => browser.execute(() => document.querySelector('.runner-quick-settings')
    ?.getAttribute('aria-busy') === 'false'), 'Domain-local Add did not settle');
  const diagnostics = await browser.execute(() => [...document.querySelectorAll('[role="alert"], .quick-feedback')]
    .map(node => node.textContent.trim()));
  const settled = await observations.snapshot(added);
  assert.equal(diagnostics.some(detail => detail.includes('Unavailable in the current Runner state')), false, diagnostics.join(' | '));
  assert.equal(settled.observationCurrent, true, diagnostics.join(' | '));
  assert.equal(settled.observation.run_mode, requested, diagnostics.join(' | '));
  assert.equal(await inDomain(tab), true);
  const apply = settled.features.results.findLast(result => result.operation === 'session_config.apply');
  assert.equal(apply?.phase, 'completed');
  assert.equal(apply.reply?.apply_status, 'applied');
  return { requestedDomain: requested, tab, session: added.session, generation: added.generation,
    observedMode: settled.observation.run_mode, observationSerial: settled.observationSerial,
    apply: { id: apply.id, state: apply.state, phase: apply.phase, outcome: apply.reply.apply_status },
    diagnostics, settled: true };
}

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
          const section = document.querySelector('.sidebar [data-sidebar-group="account-usage"]');
          const heading = section?.querySelector('h2 button');
          return { visible: !!heading?.getClientRects().length,
            expanded: heading?.getAttribute('aria-expanded') ?? null,
            accountCount: section?.querySelectorAll('.account-usage-account').length ?? 0 };
        });
        assert.equal(usage.visible, usage.accountCount > 0, 'Account Usage is visible when there are tracked accounts');
        assert.equal(usage.expanded, usage.visible ? 'true' : null);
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
        const marker = await hub.wait(async () => {
          const snapshot = await hub.observations.snapshot(created);
          if (!snapshot.observationCurrent || snapshot.activity !== 'idle') return false;
          const ui = await browser.execute(tab => {
            const node = document.querySelector(`[data-runner-id="${tab}"] .status-dot`);
            return { activity: node?.classList[1], label: node?.getAttribute('aria-label'),
              width: node?.getBoundingClientRect().width, height: node?.getBoundingClientRect().height };
          }, created.tab);
          return ui.activity === snapshot.activity && { ...ui, observationSerial: snapshot.observationSerial };
        }, 'Mounted Runner tab did not display the authenticated idle observation');
        assert.deepEqual(marker, { activity: 'idle', label: 'Verified idle', width: 18, height: 18,
          observationSerial: marker.observationSerial });
        return { method: 'actual Hub / authenticated native Runner; read-only',
          identity: { session: connection.session, generation: connection.generation },
          inspection: receiptEvidence(after), uiBound: { account: !!ui.account, model: !!ui.model },
          uiAgreesWithNative: true, revisionUnchanged: true, observationSerial: observed.observationSerial, accountUsage: usage,
          freshRunner: { mode: sameMode.value, noGenericWarning: true, noModeMutation: true, marker },
          ownedShutdown: { jobEmptied: true, ptyRemoved: true },
          workAdmission: 'not exercised', workStart: 'not exercised' };
      } finally { await stopWatching(browser); }
    }
  });
}
