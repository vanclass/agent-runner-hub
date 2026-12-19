import assert from 'node:assert/strict';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { sameInstallation } from './config-contract.mjs';
import { HubActions } from './hub-actions.mjs';
import { visibleConnection } from './runner-flow.mjs';

const persistentTitle = 'AgentRunnerHub native probe';
const transientTitle = 'AgentRunnerHub — Transient Instance';
const koreanTitle = 'AgentRunnerHub — 임시 인스턴스';
const tabList = async hub => (await hub.tabs.inventory()).domains.flatMap(domain => domain.tabs);
const nativeWindow = (browser, action) => browser.execute(action =>
  window.__TAURI_INTERNALS__.invoke('plugin:window|' + action), action);
const savedHubState = browser => browser.execute(async () => ({
  installation: await window.__TAURI_INTERNALS__.invoke('runner_location_read'),
  preferences: localStorage.getItem('agent-runner-hub.preferences.v1'),
  workspace: localStorage.getItem('agent-runner-hub.workspace.v1'),
}));
const hubStorageKeys = browser => browser.execute(() =>
  Object.keys(localStorage).filter(key => key.startsWith('agent-runner-hub.')));
const appendFixtureEvent = (browser, code) => browser.execute(code => window.__TAURI_INTERNALS__.invoke('hub_log', {
  request: { retentionDays: 30, event: { component: 'system', operation: 'connection', runner: '',
    target: '', expected: 'confirmed-outcome', actual: 'ready', code, nextAction: '' } },
}), code);

const singleEntryPresented = browser => browser.execute(() =>
  !!document.querySelector('.single-entry[aria-current="page"]')
    && !document.querySelector('.installation-setup')
    && !!document.querySelector('.add-runner:enabled'));

async function migrate(hub, runnerRoot) {
  await hub.browser.execute(location => localStorage.setItem('agent-runner-hub.installation', location), runnerRoot);
  await hub.browser.refresh();
  await hub.wait(async () => {
    const rejection = await hub.browser.execute(() =>
      document.querySelector('.installation-setup [role="alert"]')?.textContent);
    if (rejection) throw new BlockedPrerequisite('Installed Runner verification: ' + rejection);
    return singleEntryPresented(hub.browser);
  }, 'Persistent Hub did not migrate its saved installation into Single Entry');
  assert.ok(!(await hubStorageKeys(hub.browser)).includes('agent-runner-hub.installation'));
}

async function assertFresh(peer) {
  const hub = new HubActions(peer.browser);
  assert.equal((await peer.snapshot()).title, transientTitle);
  assert.deepEqual(await hubStorageKeys(peer.browser), []);
  assert.equal(await singleEntryPresented(peer.browser), true);
  assert.equal((await hub.settings.appearance()).theme, 'light');
  assert.equal((await hub.settings.appearance()).language, 'en');
  assert.equal((await tabList(hub)).length, 0);
  assert.deepEqual(await hub.logs.history(), { records: [], issue: null });
  return hub;
}

export function instanceStorage(runnerRoot) {
  let survivor;
  return defineNativeCase({
    id: 'instance-storage',
    presentation: 'background',
    concurrent: true,
    configuredRunnerProfile: true,
    async ready(browser) {
      await browser.waitUntil(() => browser.execute(() => document.readyState === 'complete'
        && !!document.querySelector('.installation-setup[open], .shell-body')));
    },
    async run(browser, { openPeer, snapshot }) {
      if (!runnerRoot) throw new BlockedPrerequisite('Select --runner-root with the existing installed Runner.');
      const primary = new HubActions(browser);
      assert.equal((await snapshot()).title, persistentTitle);
      // Seed a failed, unlaunched tab to exercise durable evidence in a real
      // WebView profile without causing a failure in the installed Runner.
      const tab = await browser.execute(installationRoot => {
        const id = crypto.randomUUID();
        localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({
          version: 1, tabs: [{ id, name: 'Persistent fixture', createdOrder: 1, installationRoot, launchOnOpen: false,
            manualRecoveryRequired: true, recovery: { runMode: 'task-run', state: 'unverified',
              code: 'RECOVERY_DISCOVERY_INCOMPLETE', reference: { version: 1, family: 'task-run',
                repository_namespace: 'fixture', task_number: '1', task_workload_id: 'fixture-history' } },
            failure: { exitCode: 31, diagnostic: 'Runner exited with code 31. Fixture process failure.',
              output: 'Persistent failed terminal fixture', truncated: false } }],
        }));
        return id;
      }, runnerRoot);
      await primary.settings.setTheme('black');
      await migrate(primary, runnerRoot);
      assert.equal((await primary.settings.field('closeBehavior')).value, 'exit');
      assert.ok(sameInstallation((await primary.installationState()).saved, runnerRoot));
      await primary.wait(async () => (await tabList(primary)).some(row => row.id === tab),
        'Persistent Hub did not restore the existing workspace tab');
      await primary.tabs.select(tab);
      const termination = '.runner-status-incident[data-tone="error"]:first-child';
      await primary.dom.click(termination + ' .runner-status-toggle');
      const frame = await browser.execute(selector => {
        const card = document.querySelector(selector);
        const header = card.querySelector('.runner-status-header');
        const detail = card.querySelector('.runner-status-detail');
        return { border: getComputedStyle(card).borderTopWidth,
          headerBorder: getComputedStyle(header).borderTopWidth,
          divider: getComputedStyle(detail).borderTopWidth,
          retained: detail.querySelector('pre')?.textContent };
      }, termination);
      assert.ok(Number.parseFloat(frame.border) > 0, JSON.stringify(frame));
      assert.equal(frame.divider, frame.border);
      assert.equal(frame.headerBorder, '0px');
      assert.equal(frame.retained, 'Persistent failed terminal fixture');
      await primary.dom.click(termination + ' .runner-status-toggle');
      const recoveryNotice = '.runner-output-diagnostic:nth-child(2)';
      assert.match((await primary.dom.state(recoveryNotice)).text, /RECOVERY_DISCOVERY_INCOMPLETE/);
      await primary.dom.click(recoveryNotice + ' .runner-status-toggle');
      await primary.dom.click(recoveryNotice + ' .runner-status-dismiss');
      const retired = JSON.parse((await savedHubState(browser)).workspace).tabs.find(record => record.id === tab);
      assert.equal(retired.recovery, undefined);
      assert.equal(retired.incidents.length, 1);
      await primary.settings.edit('closeBehavior', 'tray');
      const initialHistory = await appendFixtureEvent(browser, 'PERSISTENT_INSTANCE_FIXTURE');
      assert.equal(initialHistory.issue, null);
      const originalLog = initialHistory.records.find(record => record.code === 'PERSISTENT_INSTANCE_FIXTURE');
      assert.ok(originalLog);
      const saved = await savedHubState(browser);
      assert.ok(saved.workspace?.includes(tab));

      const transient = await openPeer();
      const hub = await assertFresh(transient);
      await nativeWindow(transient.browser, 'show');
      assert.equal(await nativeWindow(transient.browser, 'is_visible'), true);
      assert.equal(await singleEntryPresented(transient.browser), true);
      await nativeWindow(transient.browser, 'hide');
      const rejectedWrite = await transient.browser.execute(async location => {
        try { await window.__TAURI_INTERNALS__.invoke('runner_location_save', { location, migrate: false }); }
        catch (reason) { return String(reason); }
        return null;
      }, runnerRoot);
      assert.match(rejectedWrite, /only the persistent hub/i);
      await hub.settings.edit('language', 'ko');
      await hub.wait(async () => (await transient.snapshot()).title === koreanTitle, 'Missing localized native window title');
      await hub.settings.edit('language', 'en');
      assert.equal((await tabList(hub)).length, 0);
      await hub.settings.edit('confirmRemoval', false);
      assert.equal((await hub.settings.field('confirmRemoval')).checked, false);
      const disposableTab = await hub.tabs.add();
      const connected = await visibleConnection(transient.browser, runnerRoot);
      assert.equal(connected.tab, disposableTab);
      await hub.settings.edit('closeBehavior', 'tray');
      const beforeClose = await transient.snapshot();
      await nativeWindow(transient.browser, 'show');
      assert.equal(await nativeWindow(transient.browser, 'is_visible'), true);
      await transient.browser.closeWindow();
      const afterClose = await transient.snapshot();
      assert.equal(afterClose.hwnd, beforeClose.hwnd);
      assert.equal(afterClose.pid, beforeClose.pid);
      assert.equal((await visibleConnection(transient.browser, runnerRoot)).session, connected.session);
      await hub.wait(async () => (await hub.logs.history()).records.some(record =>
        record.operation === 'connection' && record.actual === 'ready'), 'Transient connection log was not captured');
      const transientHistory = await appendFixtureEvent(transient.browser, 'TRANSIENT_INSTANCE_FIXTURE');
      assert.equal(transientHistory.issue, null);
      assert.ok(transientHistory.records.some(record => record.code === 'TRANSIENT_INSTANCE_FIXTURE'));
      const transientObservedUsage = await transient.browser.execute(() => !!document.querySelector('.account-usage-account'));
      await hub.tabs.requestRemoval(disposableTab);
      await hub.wait(async () => !!(await hub.tabs.removalPrompt()) || !(await tabList(hub)).length,
        'Transient Runner removal did not begin');
      if (await hub.tabs.removalPrompt()) await hub.tabs.confirmRemoval();
      await hub.wait(async () => !(await tabList(hub)).length, 'Transient Runner tab removal did not settle');
      assert.deepEqual(await hubStorageKeys(transient.browser), []);
      assert.ok(JSON.stringify(await savedHubState(browser)) === JSON.stringify(saved),
        'Persistent installation, preferences, or workspace changed during transient use');
      const persistentLog = (await primary.logs.history()).records;
      assert.deepEqual(persistentLog.find(row => row.sequence === originalLog.sequence), originalLog);
      assert.ok(!persistentLog.some(row => row.code === 'TRANSIENT_INSTANCE_FIXTURE'));
      // An untouched transient peer still uses the default. Its real CloseRequested
      // must settle the process; the probe owner requires a graceful, unforced exit.
      const defaults = await openPeer();
      await assertFresh(defaults);
      await defaults.close({ throughCloseRequest: true });
      await transient.close();

      survivor = await openPeer();
      await assertFresh(survivor);
      // Seed a legacy account-usage record to verify that startup discards it.
      await browser.execute(() => {
        const key = 'agent-runner-hub.preferences.v1';
        const processView = { interval: 2000, metric: 'memory', direction: 'ascending' };
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), processView }));
        localStorage.setItem('agent-runner-hub.account-usage.v1', JSON.stringify([{
          agent_id: 'codex', profile_name: 'ownership-fixture', account_label: 'Persisted account fixture',
          observations: { five_hour_remaining_percent: { value: '72', observed_at_unix_us: Date.now() * 1000 } },
        }]));
      });
      return { tab, originalLog, savedPreference: 'black', persistentTitle, transientTitle, koreanTitle,
        legacyInstallationMigrated: true, displayedTransientSingleEntry: true, transientStoreWriteRejected: true,
        installedRunnerReachedReady: true, transientTabRemoved: true, transientRelaunchEmpty: true, transientObservedUsage,
        trayCloseRetainedWindowAndSession: true, defaultCloseSettledProcess: true };
    },
    async afterRestart(browser, before, snapshot) {
      const hub = new HubActions(browser);
      assert.equal((await snapshot()).title, persistentTitle);
      assert.equal((await survivor.snapshot()).title, transientTitle);
      await assertFresh(survivor);
      await hub.wait(async () => !(await hub.installationState()).open
        && (await tabList(hub)).some(tab => tab.id === before.tab && tab.name === 'Persistent fixture'),
      'New owner did not restore the saved installation and tab');
      await hub.tabs.select(before.tab);
      const toggle = '.runner-output-diagnostic .runner-status-toggle';
      assert.equal(await browser.execute(selector => document.querySelector(selector).getAttribute('aria-expanded'), toggle), 'false');
      assert.equal(await browser.execute(() => document.querySelectorAll('.runner-output-diagnostic').length), 1);
      const geometry = () => browser.execute(() => {
        const header = document.querySelector('.runner-status-header');
        const bounds = selector => header.querySelector(selector)?.getBoundingClientRect().toJSON() ?? null;
        return { header: header.getBoundingClientRect().toJSON(), chevron: bounds('.runner-status-chevron'),
          dismiss: bounds('.runner-status-dismiss') };
      });
      const collapsed = await geometry();
      assert.equal(collapsed.dismiss, null);
      await hub.dom.click(toggle);
      const expanded = await geometry();
      assert.deepEqual(expanded.chevron, collapsed.chevron);
      assert.equal(expanded.header.height, collapsed.header.height);
      assert.ok(expanded.header.right - expanded.chevron.right < 20);
      assert.ok(expanded.dismiss.right < expanded.chevron.left);
      assert.equal((await hub.dom.state('.runner-failure-output pre')).text, 'Persistent failed terminal fixture');
      assert.match((await hub.dom.state('.runner-output-diagnostic')).text, /31.*Fixture process failure/);
      assert.equal((await hub.settings.appearance()).theme, before.savedPreference);
      assert.equal((await hub.settings.field('closeBehavior')).value, 'tray');
      // A real preferences rewrite after restart must retain the restored process settings.
      await hub.settings.setTheme('light');
      const restored = JSON.parse((await savedHubState(browser)).preferences);
      assert.equal(restored.theme, 'light');
      assert.deepEqual(restored.processView, { interval: 2000, metric: 'memory', direction: 'ascending' });
      await hub.settings.setTheme(before.savedPreference);
      assert.ok(!(await hubStorageKeys(browser)).includes('agent-runner-hub.account-usage.v1'));
      assert.equal(await browser.execute(() =>
        [...document.querySelectorAll('.account-usage-account-heading span')]
          .some(label => label.textContent === 'Persisted account fixture')), false);
      assert.deepEqual((await hub.logs.history()).records.find(row => row.sequence === before.originalLog.sequence),
        before.originalLog);
      await hub.dom.click('.runner-output-diagnostic .runner-status-dismiss');
      await hub.dom.click('.terminal-tools button');
      const replacement = await visibleConnection(browser, runnerRoot);
      assert.equal(replacement.tab, before.tab);
      assert.equal(JSON.parse((await savedHubState(browser)).workspace).tabs
        .find(record => record.id === before.tab).incidents.length, 0);
      return { originalSettingsTabAndLogRestored: true, existingTransientRemainedTransient: true,
        savedCloseBehaviorRestored: true, legacyAccountUsageDiscarded: true,
        seededFailureEvidenceRestored: true, retiredRecoveryStayedAbsent: true,
        fixedChevron: expanded.chevron, expandedDismiss: expanded.dismiss, replacementTab: replacement.tab };
    }
  });
}
