import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { executionReleased } from './runner-observations.mjs';
import { ownedConnection, readyInstalledHub, visibleConnection } from './runner-flow.mjs';

const ordered = inventory => inventory.domains.flatMap(domain => domain.tabs.map(tab => tab.id));
const identity = connection => ({ tab: connection.tab, session: connection.session, generation: connection.generation });

async function traceRestartRequests(browser) {
  await browser.execute(() => {
    const fetch = window.fetch;
    const ipc = window.ipc, postMessage = ipc?.postMessage;
    const commands = ['pty_close', 'pty_open', 'pty_resize', 'runner_terminal_geometry'];
    const requests = [];
    function record(command, body) {
      if (!commands.includes(command)) return;
      requests.push({ command, id: body?.id ?? null });
    }
    window.fetch = function(input, options) {
      const command = commands.find(name => input === window.__TAURI_INTERNALS__.convertFileSrc(name, 'ipc'));
      if (command) record(command, JSON.parse(options.body));
      return fetch.call(this, input, options);
    };
    if (ipc) ipc.postMessage = function(raw) {
      const message = JSON.parse(raw);
      record(message.cmd, message.payload);
      return postMessage.call(this, raw);
    };
    window.__restartRequests = { requests, restore() {
      window.fetch = fetch;
      if (ipc) ipc.postMessage = postMessage;
    } };
  });
}

export async function waitForStandby(browser, hub, runnerRoot, excluded) {
  let standby;
  await hub.wait(async () => {
    const ids = await browser.execute(() => Object.keys(window.__wg3Observation.snapshots));
    const candidates = ids.filter(id => !excluded.includes(id));
    if (candidates.length !== 1) return false;
    standby = await ownedConnection(browser, runnerRoot, candidates[0]);
    return executionReleased(standby.snapshot);
  }, 'An independent standby Runner was not ready');
  return standby;
}

async function observeRestartPanel(browser, hub, trace = false) {
  const { tabs, dom } = hub;
  const geometry = () => mountedRunner(browser, 'geometry-state');
  let baseline;
  await hub.wait(async () => {
    baseline = await geometry();
    return baseline && !baseline.fitting && !baseline.suspended &&
      baseline.fit?.rows === baseline.rows && baseline.fit?.cols === baseline.cols;
  }, 'Original terminal geometry did not settle');
  const workspace = () => browser.execute(() => document.querySelector('.workspace').getBoundingClientRect().toJSON());
  const baselineWorkspace = await workspace();
  const dimensions = ({ width, height, rows, cols }) => ({ width, height, rows, cols });
  if (trace) await traceRestartRequests(browser);
  await tabs.restartAll();
  const states = [];
  for (const expanded of [false, true, false, true]) {
    if (states.length) await dom.click('.operation-toggle');
    const state = await browser.waitUntil(async () => {
      const progress = await tabs.inspectRestartProgress();
      return progress?.expanded === expanded && progress.fits && progress;
    }, { timeoutMsg: 'The restart panel did not expose the requested visible state' });
    assert.equal(state.bounds.width, expanded ? 240 : 32);
    assert.equal(state.count, 1);
    assert.equal(state.count, state.statuses.length);
    assert.equal(state.visibleRows, expanded ? state.count : 0);
    assert.deepEqual(dimensions(await geometry()), dimensions(baseline));
    assert.deepEqual(await workspace(), baselineWorkspace);
    states.push(state);
  }
  if (trace) assert.ok(states.some(state => state.members.filter(status => status === 'running').length >= 3));
  const group = '.operation-list > li > .operation-group-row';
  await dom.click(group);
  if (process.env.HUB_RESTART_PANEL_SCREENSHOT) {
    await browser.saveScreenshot(process.env.HUB_RESTART_PANEL_SCREENSHOT);
  }
  await hub.wait(async () => {
    const state = await tabs.inspectRestartProgress();
    return state?.members.filter(status => status === 'pending').length === 1
      && state.members.every(status => status === 'pending' || status === 'success')
      && state.progress[0] === `${state.members.length - 1} / ${state.members.length}`;
  }, 'Eligible Runners did not finish while the attachment kept its Runner pending');
  const pending = '.operation-children > [data-status="pending"] > .operation-row';
  await dom.click(pending);
  const detail = await browser.execute(selector => {
    const row = document.querySelector(selector);
    const target = row.querySelector('.operation-target').textContent;
    return { target, expanded: row.getAttribute('aria-expanded'),
      fullTarget: row.parentElement.querySelector('.operation-full-target').textContent,
      status: row.parentElement.querySelector('.operation-state').textContent,
      iconLabel: row.querySelector('.operation-icon').getAttribute('aria-label') };
  }, pending);
  assert.equal(detail.expanded, 'true');
  assert.equal(detail.fullTarget, detail.target);
  assert.equal(detail.status, detail.iconLabel);
  await dom.key(pending, 'Escape');
  assert.equal(await browser.execute(() => document.querySelector('.operation-detail')), null);
  assert.deepEqual(dimensions(await geometry()), dimensions(baseline));
  assert.deepEqual(await workspace(), baselineWorkspace);
  await dom.key(pending, 'Escape');
  assert.equal(await browser.execute(() => document.activeElement.classList.contains('operation-group-row')), true);
  return { geometry: dimensions(baseline), workspace: baselineWorkspace, states, detail };
}

async function measureNestedRestart(browser, hub) {
  const { x, y, width, height } = await browser.getWindowRect();
  const group = '.operation-list > li > .operation-group-row';
  const geometry = async () => {
    let state;
    await hub.wait(async () => {
      state = await mountedRunner(browser, 'geometry-state');
      return state && !state.fitting && !state.suspended && state.fit?.cols === state.cols && state.fit?.rows === state.rows;
    }, 'Terminal geometry did not settle at the measured window size');
    const { width, height, rows, cols } = state;
    return { width, height, rows, cols };
  };
  const measure = async () => {
    const before = await geometry();
    await hub.dom.click(group);
    const state = await hub.tabs.inspectRestartProgress();
    assert.equal(state.count, 1);
    assert.equal(state.members.length, 6);
    assert.equal(state.memberTargets.filter(name => /^#\d+ → #\d+$/.test(name)).length, 2);
    assert.equal(state.membersFit, true);
    assert.equal(state.fits, true);
    assert.deepEqual(await geometry(), before);
    await hub.dom.click(group);
    return { viewport: state.viewport, theme: (await hub.settings.appearance()).theme,
      geometry: before, children: state.memberTargets };
  };
  await hub.settings.setTheme('black');
  const regular = [await measure()];
  await hub.settings.setTheme('light');
  regular.push(await measure());
  await browser.setWindowRect(x, y, 680, 495);
  await hub.wait(() => browser.execute(() => innerWidth < 700), 'Hub did not reach compact size');
  const compact = [await measure()];
  await hub.settings.setTheme('black');
  compact.push(await measure());
  await browser.setWindowRect(x, y, width, height);
  return { regular, compact };
}

async function holdRestart(hub, runnerRoot) {
  const attachment = path.join(runnerRoot, 'src/runner/__main__.py');
  await hub.wait(() => hub.attachments.stageFixturePaths('runner', [attachment]),
    'The mounted Runner did not expose an available attachment selection');
  await hub.wait(async () => (await hub.attachments.inventory('runner'))?.items.length === 1,
    'The staged attachment did not hold the observed Runner pending');
}

export function restartOperationPanel(runnerRoot) {
  return defineNativeCase({
    id: 'restart-operation-panel', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const original = [];
      for (let i = 0; i < 3; i++) {
        await hub.tabs.add('runner');
        original.push(await visibleConnection(browser, runnerRoot));
      }
      const guard = original[2];
      await holdRestart(hub, runnerRoot);
      const standby = await waitForStandby(browser, hub, runnerRoot, original.map(connection => connection.session));
      const panel = await observeRestartPanel(browser, hub);
      const nested = await measureNestedRestart(browser, hub);
      for (const { session } of [original[0], original[1], standby])
        assert.equal(await hub.observations.exited(session), true);
      assert.equal(await hub.observations.exited(guard.session), false);
      await hub.tabs.openMenu(guard.tab);
      await hub.dom.click('.hub-context-menu [data-context-item="pending"]');
      await hub.wait(async () => !await hub.dom.state('.hub-operation-panel'), 'Settled restart group did not retire');
      return { panel, nested };
    },
  });
}

export function backgroundWorkspace(runnerRoot) {
  return defineNativeCase({
    id: 'background-workspace', presentation: 'background',
    async ready(browser) {
      await browser.waitUntil(() => browser.execute(() => document.readyState === 'complete'
        && !!document.querySelector('.installation-setup[open], .shell-body')));
    },
    async run(browser) {
      const obsolete = randomUUID();
      const missing = runnerRoot && path.join(runnerRoot, `hub-missing-${obsolete}`, 'codex_workspace');
      if (missing) await browser.execute((id, installationRoot) => {
        localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1, tabs: [
          { id, name: 'Unavailable installation', installationRoot, createdOrder: 1, launchOnOpen: true },
        ] }));
        localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
          version: 1, language: 'en', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true,
          runnerSelections: { [id]: { runMode: 'task-run' } },
        }));
      }, obsolete, missing);
      if (missing) await browser.refresh();
      await readyInstalledHub(browser, runnerRoot);
      const hub = new HubActions(browser);
      const { tabs, settings, terminal, observations, logs } = hub;
      await tabs.select(obsolete);
      const diagnostic = await browser.waitUntil(async () => {
        const text = await browser.execute(() => document.querySelector('.runner-output-diagnostic')?.textContent);
        return text?.includes('missing-installation') && text.includes(missing);
      }, { timeoutMsg: 'Restored unavailable Runner did not expose its native launch diagnostic' });
      await tabs.requestRemoval(obsolete);
      await tabs.confirmRemoval();
      await hub.wait(async () => !ordered(await tabs.inventory()).includes(obsolete), 'Failed launch tab survived removal');
      assert.equal(await browser.execute(() => !!document.querySelector('.termination-failures')), false);
      await settings.edit('language', 'ko');
      await settings.setTheme('black');
      await settings.edit('confirmRemoval', false);
      assert.equal((await settings.field('confirmRemoval')).checked, false);
      await settings.edit('confirmRemoval', true);
      await settings.edit('allocationPolicy', 'reuse-idle');
      await settings.edit('retentionDays', 7);
      await settings.edit('domainDisplay', 'run-mode');
      assert.equal((await settings.field('domainDisplay')).value, 'run-mode');
      await settings.edit('domainDisplay', 'unified');
      await settings.openShortcuts();
      await settings.captureShortcut('entry', 'F9', { code: 'F9' });
      assert.equal(await settings.shortcutIssue(), null);
      await settings.saveShortcuts();
      const first = await tabs.add('runner');
      const firstConnection = await visibleConnection(browser, runnerRoot);
      const second = await tabs.add('runner');
      const secondConnection = await visibleConnection(browser, runnerRoot);
      assert.notEqual(firstConnection.session, secondConnection.session);
      await tabs.rename(first, 'Background acceptance');
      assert.equal(await tabs.active(), first);
      assert.deepEqual(identity(await visibleConnection(browser, runnerRoot)), identity(firstConnection));
      await hub.wait(async () => (await observations.active())?.activity === 'idle', 'Runner did not reach authoritative idle');
      let savedMode;
      await hub.wait(async () => {
        const mode = await hub.field('mode');
        savedMode = mode?.options?.find(option => !option.disabled && option.value !== mode.value
          && ['task-run', 'issue-run'].includes(option.value))?.value;
        return !!savedMode;
      }, 'No alternate Task or Issue Run mode available');
      await hub.edit('mode', savedMode);
      await hub.wait(async () => (await settings.savedTab(first))?.runMode === savedMode, 'Confirmed mode was not saved');
      const workspace = { binding_state: 'bound', owner: 'Workspace', project: '' };
      if ((await observations.snapshot(firstConnection)).observation.target.owner !== 'Workspace')
        await hub.edit('target', workspace);
      await hub.wait(async () => (await observations.snapshot(firstConnection)).observation.target.owner === 'Workspace',
        'First Runner did not verify the Workspace Target');
      const secondTarget = (await observations.snapshot(secondConnection)).observation.target;
      assert.deepEqual(secondTarget, { binding_state: 'unset', owner: '', project: '' });

      await hub.draft('runner', '/help');
      await hub.submit('runner');
      await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Read-only help missing from actual xterm');
      assert.deepEqual((await terminal.buffer()).identity, { tab: first, session: firstConnection.session });
      const helpOccurrences = (await terminal.buffer()).full.split('/troubleshoot').length;
      const scroll = await terminal.scroll('top');
      assert.equal(scroll.viewportY, 0);
      assert.ok(scroll.baseY > 0);
      await terminal.scroll('bottom');

      await tabs.reorder(second, 'runner', first);
      await hub.wait(async () => ordered(await tabs.inventory())[0] === second, 'Tab reorder did not commit');
      await tabs.navigate(first, 'ArrowUp');
      assert.ok((await hub.dom.state(await tabs.rowSelector(second) + ' .nav-row')).focused);
      await hub.dom.key(await tabs.rowSelector(first) + ' .nav-row', 'F9', { code: 'F9' });
      assert.ok((await tabs.inventory()).singleEntry, 'Configured shortcut must select Single Entry');
      // Keep a live terminal mounted while the other Runners replace their processes.
      const guard = await tabs.add('runner');
      const guarded = await visibleConnection(browser, runnerRoot);
      await holdRestart(hub, runnerRoot);
      const originals = [firstConnection.session, secondConnection.session];
      const standby = await waitForStandby(browser, hub, runnerRoot, [...originals, guarded.session]);
      const sequence = (await logs.history()).records.at(-1)?.sequence ?? 0;
      const panel = await observeRestartPanel(browser, hub, true);
      const requests = await browser.execute(() => {
        const trace = window.__restartRequests;
        trace.restore();
        delete window.__restartRequests;
        return trace.requests;
      });
      const firstOpen = requests.findIndex(request => request.command === 'pty_open');
      assert.ok(firstOpen >= 3, 'Three real PTY closes must start before the first replacement launch');
      assert.deepEqual(requests.slice(0, firstOpen).filter(request => request.command === 'pty_close')
        .map(request => request.id).sort(), [...originals, standby.session].sort());
      assert.deepEqual(requests.filter(request => ['pty_resize', 'runner_terminal_geometry'].includes(request.command)), [],
        'The overlay must send no PTY geometry requests while the mounted terminal remains active');
      assert.equal(await observations.exited(guarded.session), false);
      assert.equal((await hub.attachments.inventory('runner')).items[0].name, '__main__.py');
      await tabs.openMenu(guard);
      await hub.dom.click('.hub-context-menu [data-context-item="pending"]');
      assert.deepEqual((await tabs.restartStatus()).failures, []);
      assert.equal((await tabs.restartStatus()).presented, false, 'Successful results must clear the operation panel');
      await tabs.requestRemoval(guard);
      await tabs.confirmRemoval();
      await hub.wait(() => observations.exited(guarded.session), 'The attachment fixture Runner did not exit');
      await hub.wait(async () => (await logs.history()).records.some(r => r.sequence > sequence && r.operation === 'runner-restarted'),
        'Global Runner restart did not commit its lifecycle log');
      const history = await logs.history();
      assert.equal(history.issue, null);
      const replaced = [];
      for (const connection of [firstConnection, secondConnection]) {
        await tabs.select(connection.tab);
        const replacement = await visibleConnection(browser, runnerRoot);
        assert.notEqual(replacement.session, connection.session);
        assert.equal(await observations.exited(connection.session), true);
        const snapshot = await observations.snapshot(replacement);
        if (connection.tab === first) {
          assert.equal(snapshot.observation.target.owner, 'Workspace');
          assert.equal(snapshot.observation.run_mode, savedMode);
          assert.equal((await hub.field('mode')).value, savedMode);
          assert.equal((await hub.field('target')).value.owner, 'Workspace');
        } else {
          assert.deepEqual(snapshot.observation.target, secondTarget);
          assert.ok(!snapshot.features.results.some(result =>
            ['session_config.apply', 'session_config.select_provider'].includes(result.operation)));
        }
        const output = (await terminal.buffer()).full;
        assert.equal(output.split('/troubleshoot').length, connection.tab === first ? helpOccurrences : 1,
          'Global restart lost, duplicated or crossed tab history');
        replaced.push(identity(replacement));
      }
      assert.deepEqual(ordered(await tabs.inventory()), [second, first]);
      const stale = { binding_state: 'bound', owner: 'Project', project: 'AgentRunnerHub' };
      await browser.execute((first, second, stale, workspace) => {
        const key = 'agent-runner-hub.preferences.v1';
        const prefs = JSON.parse(localStorage.getItem(key));
        prefs.runnerSelections[first] = { ...prefs.runnerSelections[first], target: stale };
        prefs.runnerSelections[second] = { ...prefs.runnerSelections[second], target: workspace };
        prefs.singleEntry.target = stale;
        localStorage.setItem(key, JSON.stringify(prefs));
      }, first, second, stale, workspace);
      assert.equal(await observations.exited(standby.session), true);
      const newStandby = await waitForStandby(browser, hub, runnerRoot, [...originals, standby.session, ...replaced.map(r => r.session)]);
      return { first, second, replaced, scroll, obsolete, missing, diagnostic, savedMode, secondTarget, stale,
        panel, requests, standby: standby.session, newStandby: newStandby.session };
    },
    async afterRestart(browser, before) {
      const hub = new HubActions(browser);
      const { tabs, settings, observations } = hub;
      const { first, second, savedMode } = before;
      await hub.wait(async () => ordered(await tabs.inventory()).length === 2,
        'Hub did not publish the two restored Runner tabs');
      const restored = await tabs.inventory();
      assert.deepEqual(ordered(restored), [second, first]);
      assert.equal(restored.domains[0].tabs[1].name, 'Background acceptance');
      assert.ok(restored.singleEntry);
      const preferences = await settings.saved();
      assert.equal(await settings.savedTab(before.obsolete), null);
      assert.equal(preferences.language, 'ko');
      assert.equal(preferences.theme, 'black');
      assert.equal(preferences.confirmRunnerRemoval, true);
      assert.equal(preferences.domainDisplay, 'unified');
      assert.equal(preferences.hubLogRetentionDays, 7);
      assert.equal(preferences.singleEntry.allocationPolicy, 'reuse-idle');
      assert.deepEqual(preferences.singleEntry.target, before.stale);
      assert.equal(preferences.shortcuts.entry, 'F9');
      assert.equal((await settings.field('language')).value, 'ko');
      assert.equal((await settings.appearance()).theme, 'black');
      assert.equal((await settings.field('retentionDays')).value, '7');
      await tabs.select(first);
      const connection = await visibleConnection(browser, runnerRoot);
      assert.equal(connection.tab, first);
      await hub.openConfiguration();
      await hub.wait(async () => (await hub.field('mode'))?.value === savedMode, 'Saved tab mode was not restored');
      assert.deepEqual((await observations.snapshot(connection)).observation.target, before.secondTarget);

      await tabs.requestRemoval(second);
      assert.ok(await tabs.removalPrompt());
      await tabs.cancelRemoval();
      assert.deepEqual(ordered(await tabs.inventory()), [second, first]);
      await tabs.select(second);
      const removedConnection = await visibleConnection(browser, runnerRoot);
      assert.deepEqual((await observations.snapshot(removedConnection)).observation.target, before.secondTarget);
      assert.deepEqual((await settings.saved()).singleEntry.target, before.stale);
      await hub.draft('runner', 'Unsent draft for the tab that will close.');
      await tabs.select(first);
      await tabs.requestRemoval(second);
      await tabs.confirmRemoval();
      await hub.wait(async () => ordered(await tabs.inventory()).length === 1, 'Confirmed Runner removal did not settle');
      assert.deepEqual(ordered(await tabs.inventory()), [first]);
      assert.deepEqual(identity(await visibleConnection(browser, runnerRoot)), identity(connection));
      assert.equal(await settings.savedTab(second), null);
      await hub.wait(() => observations.exited(removedConnection.session), 'Removed Runner with an unsent draft did not exit');
      await settings.edit('domainDisplay', 'run-mode');
      await hub.wait(async () => (await tabs.inventory()).domains.some(domain => domain.id === savedMode),
        'Restored Run Mode domain was unavailable for rapid Add');
      await browser.execute(mode => {
        const add = document.querySelector(`[data-domain="${mode}"] .add-runner`);
        if (!add || add.disabled) throw new Error('Domain Add was unavailable');
        add.click();
        if (add.disabled) throw new Error('The first Add disabled its domain action');
        add.click();
      }, savedMode);
      let added;
      await hub.wait(async () => {
        const inventory = await tabs.inventory();
        added = inventory.domains.find(domain => domain.id === savedMode)?.tabs.filter(tab => tab.id !== first);
        return added?.length === 2 && inventory.active === added[1].id;
      }, 'Rapid additions did not immediately select and publish two distinct tabs in the clicked domain');
      const additions = [];
      for (const tab of added) {
        await tabs.select(tab.id);
        const native = await visibleConnection(browser, runnerRoot);
        assert.equal(native.tab, tab.id);
        assert.ok((await tabs.inventory()).domains.find(domain => domain.id === savedMode)?.tabs.some(row => row.id === tab.id));
        additions.push(identity(native));
      }
      assert.equal(new Set([connection.session, ...additions.map(item => item.session)]).size, 3);
      return { restored, removed: identity(removedConnection), surviving: identity(connection), requestedDomain: savedMode, additions };
    }
  });
}
