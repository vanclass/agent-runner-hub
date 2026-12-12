import assert from 'node:assert/strict';
import { BlockedPrerequisite, UnverifiedObservation, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { readyInstalledHub, ownedConnection, visibleConnection, inspection, receiptEvidence, stopWatching } from './runner-flow.mjs';
import { HubActions } from './hub-actions.mjs';
import { observeConnection } from './runner-observations.mjs';

export function accountUsageReadOnly(runnerRoot) {
  const operation = 'account_usage.refresh';
  const listOperation = 'account_usage.reset_credits.list';
  return defineNativeCase({
    id: 'account-usage-read-only', presentation: 'background', configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      try {
        const connection = await ownedConnection(browser, runnerRoot);
        const before = await observeConnection(browser, connection);
        const account = before.observation.session_config?.current_account;
        const capability = before.features.accountUsage;
        if (!account?.profile_name || capability?.version !== 1 || !capability.operations.includes(operation)
          || !capability.refresh_providers.includes(account.agent_id))
          throw new BlockedPrerequisite('The installed Runner has no refresh capability for its configured account.');
        const admission = await browser.execute((id, operation, account) => window.__TAURI_INTERNALS__.invoke(
          'runner_feature', { epoch: window.__HUB_EPOCH__, id, request: { feature: 'account_usage', request: { operation, api_version: 1, account } } }),
        connection.session, operation, account);
        assert.equal(admission.state, 'submitted');
        assert.equal(admission.generation, connection.generation);
        const hub = new HubActions(browser);
        const waitForUsage = (expectedOperation, matches, detail) => hub.wait(async () => {
          const snapshot = await observeConnection(browser, connection);
          return snapshot.features.results.find(r => r.operation === expectedOperation && matches(r.id)
            && ['accepted', 'rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(r.state));
        }, detail).catch(error => { throw new UnverifiedObservation(error.message); });
        const result = await waitForUsage(operation, id => id === admission.id, 'Authenticated account usage receipt did not settle');
        if (result.state === 'failure') throw new BlockedPrerequisite('Provider usage read unavailable: ' + result.code);
        assert.equal(result.state, 'accepted');
        const usage = result.reply.observation;
        assert.equal(usage.agent_id, account.agent_id);
        assert.equal(usage.profile_name, account.profile_name);
        const rendered = await hub.wait(() => browser.execute(name => {
          const accountName = [...document.querySelectorAll('.account-usage-name')]
            .find(node => node.textContent === name && node.getClientRects().length);
          const row = accountName?.closest('.account-usage-account');
          const refresh = row?.querySelector('.account-usage-refresh');
          if (!refresh || refresh.disabled) return false;
          const remove = row.querySelector('.account-usage-remove');
          return {
            barHeights: [...row.querySelectorAll('.account-usage-meter')].map(bar => getComputedStyle(bar).height),
            creditRows: row.querySelectorAll('.account-usage-credits').length,
            refreshBeforeRemove: refresh.nextElementSibling === remove,
            observationTooltips: row.querySelectorAll('[title*="observed"]').length,
          };
        }, usage.account_label), 'Account Usage did not render the authenticated observation');
        assert.ok(rendered.barHeights.every(height => height === '3px'));
        assert.ok(rendered.creditRows <= 1);
        assert.equal(rendered.refreshBeforeRemove, true);
        assert.equal(rendered.observationTooltips, 0);
        await browser.execute(name => [...document.querySelectorAll('.account-usage-name')]
          .find(node => node.textContent === name)?.closest('li').querySelector('.account-usage-refresh').click(),
        usage.account_label);
        const manual = await waitForUsage(operation, id => id > admission.id, 'Manual refresh receipt did not settle');
        assert.equal(manual.state, 'accepted');
        assert.equal(manual.reply.observation.profile_name, account.profile_name);
        assert.equal(manual.reply.observation.agent_id, account.agent_id);
        const opened = await browser.execute(name => {
          const use = [...document.querySelectorAll('.account-usage-name')]
            .find(node => node.textContent === name)?.closest('li').querySelector('.account-usage-use');
          use?.click();
          return !!use;
        }, usage.account_label);
        let creditList;
        if (opened) {
          const listed = await waitForUsage(listOperation, id => id > manual.id, 'Read-only reset credit list did not settle');
          assert.equal(listed.state, 'accepted');
          const entries = listed.reply.reset_credits.entries.map(entry => entry.credit_id);
          await hub.wait(() => browser.execute(expected => {
            const dialog = document.querySelector('dialog.reset-credit-dialog[open]');
            if (!dialog) return false;
            const options = [...dialog.querySelectorAll('input[type=radio]')];
            return options.length === expected.length && options.every((option, index) =>
              option.value === expected[index] && option.checked === (index === 0));
          }, entries), 'Credit modal did not render the authoritative order and default');
          await browser.execute(() => document.querySelector('dialog.reset-credit-dialog[open] .reset-credit-actions button').click());
          await hub.wait(() => browser.execute(() => !document.querySelector('dialog.reset-credit-dialog[open]')),
            'Credit modal did not close on Cancel');
          creditList = { entries: entries.length, cancelled: true };
        }
        const after = await observeConnection(browser, connection);
        assert.deepEqual(before.observation.selection, after.observation.selection);
        assert.deepEqual(before.observation.session_config, after.observation.session_config);
        assert.deepEqual(before.observation.target, after.observation.target);
        assert.equal(before.observation.run_mode, after.observation.run_mode);
        assert.equal(after.features.results.some(r => r.operation === 'account_usage.reset_credits.consume'), false);
        return { provider: account.agent_id, capability, receipt: receiptEvidence({ admission, result }),
          observationFields: Object.keys(usage.observations), rendered, manualRefresh: true, creditList, selectionUnchanged: true };
      } finally { await stopWatching(browser); }
    },
  });
}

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

export function customDomainDeletion(runnerRoot) {
  return defineNativeCase({
    id: 'custom-domain-deletion', presentation: 'background', configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const { tabs, dom, settings, observations } = hub;
      try {
        await tabs.add('runner');
        const target = await visibleConnection(browser, runnerRoot);
        await settings.edit('domainDisplay', 'custom');
        const [source] = (await tabs.inventory()).domains;
        const heading = (await tabs.domainSelector(source.id)) + ' .custom-domain-label';
        const item = id => `.hub-context-menu [data-context-item="${id}"]`;
        await dom.rightClick(heading);
        await dom.click(item('add-domain'));
        await dom.key('.domain-rename input', 'Enter');
        const [, peer] = (await tabs.inventory()).domains;
        await tabs.add(peer.id);
        const retained = await visibleConnection(browser, runnerRoot);
        await tabs.select(target.tab);
        await dom.rightClick(heading);
        await dom.click(item('delete-domain'));
        await dom.click('dialog[open] .tab-close-confirm');
        await hub.wait(async () => (await tabs.inventory()).domains.every(domain => domain.id !== source.id),
          'Domain deletion did not settle', startupMs);
        assert.equal(await observations.exited(target.session), true);
        assert.equal(await tabs.active(), retained.tab);
        assert.equal((await visibleConnection(browser, runnerRoot)).session, retained.session);
        return { domainRemoved: true, ownedRunnerExited: true, unrelatedRunnerRetained: true };
      } finally { await stopWatching(browser); }
    },
  });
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
        await browser.execute(id => window.__TAURI_INTERNALS__.invoke('pty_close', { epoch: window.__HUB_EPOCH__, id }), connection.session);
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
