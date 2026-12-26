import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { nativeSuite } from '../../tools/native-probe/suite.mjs';
import { HubActions } from './webdriver/hub-actions.mjs';
import { disposableInstallation } from './webdriver/project-management.mjs';
import { readyInstalledHub, visibleConnection } from './webdriver/runner-flow.mjs';
import { mountedRunner } from './webdriver/mounted-runner.mjs';
import { executionReleased } from './webdriver/runner-observations.mjs';
import { processes } from './webdriver/replacement.mjs';

let installation;
nativeSuite([{
  id: 'verified-settings', presentation: 'background', replaceView: true,
  async ready(browser, { profile }) {
    installation = await disposableInstallation(process.env.HUB_RUNNER_ACCEPTANCE_ROOT, profile,
      { configureProject: false });
    const { root } = installation;
    // Use the disposable project fixture's empty profile. No provider work or login.
    await mkdir(path.join(root, 'local/profiles/codex/accounts/fixture'), { recursive: true });
    await mkdir(path.join(root, 'local/config'), { recursive: true });
    await writeFile(path.join(root, 'local/config/runner-settings.json'), '{"agent":"codex"}', { flag: 'wx' });
    // Record only the CLI verb or the interpreter probe, never command arguments.
    const site = path.join(root, 'local/runtime/python-env/Lib/site-packages');
    await writeFile(path.join(site, 'hub-requests.pth'),
      'import sys; a=sys.orig_argv; i=a.index("-m")+1 if "-m" in a else 0; ' +
      'v=a[i+1] if i and a[i:i+1]==["runner"] and len(a)>i+1 else "python"; ' +
      `open(${JSON.stringify(path.join(root, 'local/runtime/requests.txt'))},"a").write(v+"\\n")\n`,
      { flag: 'wx' });

    await browser.execute(() => {
      // Keep command names only. WebView2 uses both IPC transports.
      const trace = window.settingsTrace = new Set();
      const record = url => {
        const match = /^https?:\/\/ipc\.localhost\/([^?#]+)/.exec(url);
        if (match) trace.add(decodeURIComponent(match[1]));
      };
      for (const entry of performance.getEntriesByType('resource')) record(entry.name);
      const fetch = window.fetch;
      window.fetch = function(input, ...rest) {
        record(input?.url ?? input);
        return fetch.call(this, input, ...rest);
      };
      const ipc = window.ipc;
      if (ipc) {
        const send = ipc.postMessage;
        ipc.postMessage = function(raw) {
          trace.add(JSON.parse(raw).cmd);
          return send.call(this, raw);
        };
      }
    });
    await readyInstalledHub(browser, installation.root);
  },
  async run(browser, view) {
    const hub = new HubActions(browser);
    const { settings, tabs, terminal } = hub;
    const expected = ['language', 'shortcuts', 'close-behavior', 'removal', 'desktop-notification-settings',
      'notification-sounds', 'retention', 'page-retention'];
    for (const language of ['ko', 'en']) {
      await settings.edit('language', language);
      assert.equal((await settings.appearance()).language, language);
      await settings.openMenu('settings');
      const entries = await browser.execute(() => Array.from(
        document.querySelectorAll('#application-menu-panel [data-menu-item]'), item => item.dataset.menuItem));
      assert.deepEqual(entries, expected);
      await hub.dom.click('.application-menu-shield');
    }
    for (const [name, value] of [['retentionDays', '7'], ['runnerPageRetentionCount', '5'], ['externalRunnerCount', '1']]) {
      await settings.edit(name, value);
      assert.equal((await settings.field(name)).value, value);
    }

    const requests = async () => (await readFile(path.join(installation.root, 'local/runtime/requests.txt'), 'utf8'))
      .trim().split(/\s+/);
    const commands = await browser.execute(() => [...window.settingsTrace]);
    console.log('Startup and Settings CLI', await requests());
    console.log('Settings IPC', commands);
    assert.ok(commands.includes('runner_resolve'));
    assert.ok(commands.includes('external_work_configure'));
    assert.doesNotMatch(commands.join(' '), /unity/i);

    async function help() {
      const before = (await terminal.buffer()).full.split('/troubleshoot').length;
      await hub.draft('runner', '/help');
      await hub.submit('runner');
      await hub.wait(async () => (await terminal.buffer()).full.split('/troubleshoot').length > before,
        'Missing fresh help');
      return before;
    }

    async function add(name) {
      const tab = await tabs.add('runner');
      const original = await visibleConnection(browser, installation.root);
      assert.equal(original.tab, tab);
      await tabs.rename(tab, name);
      return { tab, name, count: await help() };
    }

    const inventory = async () => (await view.activity()).map(
      ({ tab, standby, id, pid, runner, generation, activity, connection, current, incomplete }) =>
        ({ tab, standby, id, pid, runner, generation, activity, connection, current, incomplete }));

    async function restart(targets, all) {
      let initial;
      await hub.wait(async () => {
        initial = await inventory();
        return initial.length === targets.length + 1 && initial.every(row =>
          row.current && !row.incomplete && row.connection === 'ready' && row.activity === 'idle');
      }, 'Waiting for idle tabs and standby').catch(error => {
        console.log('Readiness', JSON.stringify(initial));
        throw error;
      });
      console.log('Before', JSON.stringify(initial));
      const originals = initial.filter(row => all || row.tab === targets[0].tab);
      for (const target of targets) {
        await tabs.select(target.tab);
        const state = await mountedRunner(browser, 'state');
        assert.ok(state.fresh && executionReleased(state) && !state.observation.attention.account_setup_required);
        assert.equal(originals.find(row => row.tab === target.tab).id, state.identity.session);
        await hub.draft('runner', target.name);
      }
      const processesBefore = await processes(originals);
      const sequence = (await hub.logs.history()).records.at(-1)?.sequence ?? 0;
      if (all) await tabs.restartAll();
      else {
        await tabs.openMenu(targets[0].tab);
        await hub.dom.click('.hub-context-menu [data-context-item="ready"]');
      }
      const warnings = [];
      const confirm = 'dialog[open]:has(#restart-warning) .tab-close-confirm';
      const events = async () => (await hub.logs.history()).records
        .filter(row => row.sequence > sequence && row.operation.startsWith('runner-restart'))
        .map(({ sequence, operation, runner }) => ({ sequence, operation, runner }));
      try {
        await hub.wait(async () => {
          if (await hub.dom.state(confirm)) {
            warnings.push((await hub.dom.state('#restart-warning')).text);
            console.log('Restart confirmation', warnings.at(-1));
            await hub.dom.click(confirm);
          }
          const status = await tabs.restartStatus();
          return !status.pending && (await events()).length >= targets.length;
        }, 'Restart did not settle with per-tab events');
      } finally {
        console.log('After', JSON.stringify([await inventory(), await tabs.restartStatus(), await events()]));
      }
      const after = await inventory();
      const status = await tabs.restartStatus();
      assert.deepEqual(status.failures, []);
      assert.deepEqual(warnings, []);
      assert.equal(status.presented, false);
      for (const original of originals) {
        assert.ok(await hub.observations.exited(original.id));
        assert.throws(() => process.kill(original.pid, 0), { code: 'ESRCH' });
        const next = after.find(row => row.tab === original.tab);
        assert.ok(next && next.id !== original.id && next.pid !== original.pid);
        assert.ok(next.runner && next.runner !== original.runner);
        assert.equal(next.connection, 'ready');
      }
      const results = await events();
      assert.deepEqual(results.map(row => row.operation), targets.map(() => 'runner-restarted'));
      assert.deepEqual(results.map(row => row.runner).sort(), targets.map(row => row.name).sort());
      await processes(after);
      for (const target of targets) {
        await tabs.select(target.tab);
        const next = await visibleConnection(browser, installation.root);
        assert.equal(next.session, after.find(row => row.tab === target.tab).id);
        assert.equal((await hub.dom.state('textarea[data-instruction]')).value, target.name);
        await hub.wait(async () => await terminal.find('/troubleshoot') >= 0, 'Missing retained help');
        const before = await help();
        assert.equal(before, target.count + 1);
        target.count = before;
      }
      return { originals, processesBefore, after, results, warnings };
    }

    const first = await add('WG5 A');
    const individual = await restart([first], false);
    const second = await add('WG5 B');
    const global = await restart([first, second], true);
    const cli = await requests();
    assert.ok(cli.includes('run'));
    assert.doesNotMatch(cli.join(' '), /unity/i);
    return { settings: expected, commands, cli, individual, global };
  },
}], { root: process.cwd(), target: path.resolve('local/native-probe/target') });
