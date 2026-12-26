import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { stageProducer } from './issue-sidebar-lifecycle.mjs';
import { readyInstalledHub, visibleConnection } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';

const execute = promisify(execFile);
const options = { windowsHide: true, timeout: startupMs };
export async function processes(rows) {
  const ids = rows.map(row => Number(row.pid));
  assert.ok(ids.every(pid => pid > 0));
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `Get-Process -Id ${ids.join(',')} -ErrorAction Stop | Sort-Object Id |
      ForEach-Object { [pscustomobject]@{ pid=$_.Id; created=$_.StartTime.Ticks.ToString() } } |
      ConvertTo-Json -Compress`], options);
  const result = [JSON.parse(stdout)].flat();
  assert.deepEqual(result.map(row => row.pid), ids.sort((a, b) => a - b));
  return result;
}

export const identities = rows => rows.map(({ id, pid, tab, runner, generation }) =>
  ({ id, pid, tab, runner, generation })).sort((a, b) => a.id.localeCompare(b.id));

export async function stall(browser, ms) {
  await browser.execute(duration => {
    setTimeout(() => {
      const until = performance.now() + duration;
      while (performance.now() < until) { /* block only this isolated renderer */ }
      window.stallEnded = true;
    }, 200);
  }, ms);
  await delay(800);
}

export async function recoveryLog(browser) {
  return browser.execute(async () => {
    const history = await window.__TAURI_INTERNALS__.invoke('hub_log', { request: { retentionDays: 30 } });
    return history.records.filter(r => r.operation === 'view-recovery').map(({ code, actual }) => ({ code, actual }));
  });
}

async function selection(browser, epoch, value, revision) {
  await browser.execute((epoch, value, revision) => window.__TAURI_INTERNALS__.invoke('hub_checkpoint',
    { key: 'selected', epoch, value, revision: 1000000 + revision }), epoch, value, revision);
}

export function replacementCase(source) {
  let root, tabs, expected, initial, revision;
  const draft = 'unsent across view replacement';
  return defineNativeCase({
    id: 'runner-view-replacement', presentation: 'nonactivating', replaceView: true,
    async ready(browser, { profile }) {
      root = path.join(profile, 'view');
      const producer = await stageProducer(source, root, true, './provider-reasoning-bootstrap.py');
      revision = producer.revision;
      await execute(path.join(producer.envRoot, 'Scripts/python.exe'), ['-I', '-m', 'runner', '--prepare'],
        { ...options, cwd: root });
      await readyInstalledHub(browser, root);
    },
    async run(browser, view) {
      const hub = new HubActions(browser);
      const ready = async count => {
        let rows;
        await hub.wait(async () => {
          rows = await view.activity();
          return rows.length === count && rows.every(row => row.connection === 'ready' && row.runner && row.high > 0);
        }, 'Native Runner inventory did not settle');
        return rows;
      };
      const standby = (await ready(1))[0];
      await hub.wait(async () => standby && (await view.activity())[0].serial >= 1, 'No standby observation');
      await delay(1000);
      const first = await hub.addRunner();
      await visibleConnection(browser, root);
      await hub.tabs.rename(first, 'Continuity');
      const second = await hub.addRunner();
      await visibleConnection(browser, root);
      initial = await ready(3);
      const promoted = initial.find(row => row.tab === first).id === standby.id;
      console.log('Initial native bindings', identities(initial), { promoted });
      expected = identities(initial);
      const runners = await processes(initial);
      assert.equal(new Set(expected.map(s => s.runner)).size, 3);
      tabs = [first, second];
      const ids = tabs.map(tab => initial.find(row => row.tab === tab).id);
      const epoch = () => browser.execute(() => window.__HUB_EPOCH__);
      const snapshots = () => browser.execute(ids => Promise.all(ids.map(async id => {
        const snapshot = await window.__TAURI_INTERNALS__.invoke('runner_observe', { id });
        return snapshot.results.filter(result => result.command === '/help' && result.phase === 'completed'
          && result.state === 'accepted').map(result => result.id);
      })), ids);
      const submit = () => browser.execute(ids => Promise.all(ids.map(id =>
        window.__TAURI_INTERNALS__.invoke('runner_command', { id, epoch: window.__HUB_EPOCH__, command: '/help' }))), ids);
      const completed = async admissions => hub.wait(async () => (await snapshots()).every((results, index) =>
        results.includes(admissions[index].id)), 'Concurrent requests did not complete');
      console.log('Checking interactive commands on', runners);
      await completed(await submit());
      console.log('Initial concurrent help complete');
      await hub.draft('runner', draft);
      const transitions = [];
      for (const mode of ['receipt', 'reload', 'manual', 'renderer', 'loss', 'failed']) {
        const previous = await epoch();
        const before = await view.activity();
        if (mode === 'receipt') await browser.execute(id => {
          const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
          if (Object.getOwnPropertyDescriptor(native, 'invoke')?.writable === false) {
            // Hold a single output callback before parsing on immutable bridges.
            // No receipt can leave this document until replay in a new epoch.
            const callbacks = native.callbacks;
            for (const [key, original] of callbacks) {
              callbacks.set(key, data => {
                const event = data?.message ?? data;
                if (!window.stalledReceipt && event?.type === 'output' && event.id === id) {
                  window.stalledReceipt = event.sequence;
                  return;
                }
                return original(data);
              });
            }
            return;
          }
          native.invoke = (command, args, ...rest) => {
            if (command === 'pty_ack' && args.id === id && args.sequence > 0) {
              window.stalledReceipt = args.sequence;
              native.invoke = invoke;
              return Promise.resolve();
            }
            return invoke(command, args, ...rest);
          };
        }, ids[0]);
        const admissions = await submit();
        console.log('Replacing document', mode, previous, admissions.map(item => item.id));
        if (mode === 'receipt') {
          await hub.wait(() => browser.execute(() => !!window.stalledReceipt), 'No intercepted PTY acknowledgment');
          const stalled = await browser.execute(() => window.stalledReceipt);
          let cursor;
          await hub.wait(async () => {
            cursor = (await view.activity()).find(row => row.id === ids[0])?.subscriber;
            return cursor && cursor.sent === stalled && cursor.sent > cursor.acknowledged;
          }, 'No stalled output receipt');
          console.log('Waiting for automatic recovery', ids[0], cursor);
          await view.restored(previous);
          await browser.switchToWindow('main');
          const events = await recoveryLog(browser);
          console.log('Automatic recovery', events);
          assert.ok(events.some(event => event.actual.includes(
            'delivery overdue epoch ' + previous + ' PTY ' + ids[0] + ' sequence ' + cursor.sent)));
        } else if (mode === 'reload') {
          // Let WebDriver return this command before navigation invalidates its callback.
          await browser.execute(() => { setTimeout(() => location.reload(), 200); });
          await delay(1200);
        }
        else {
          if (mode === 'failed') {
            // A malformed presentation edit blocks React after adoption, across
            // both attempts. Repair only that edit on the attached document.
            await selection(browser, previous, '{', 1);
            await view.loseBrowser();
            await hub.wait(async () => {
              const menu = await view.tray();
              return menu.stage === 'failed' && /Recovery failed|복구 실패/.test(menu.rows.join(' '));
            }, 'Retries did not stop with a failure message');
            const stopped = await view.tray();
            console.log('Exhausted', stopped);
            assert.equal(stopped.epoch, previous + 2);
            await delay(1500);
            assert.deepEqual(await view.tray(), stopped);
            assert.deepEqual(identities(await view.activity()), expected);
            await browser.switchToWindow('main');
            await selection(browser, stopped.epoch, JSON.stringify(second), 2);
            await view.tray('recover');
            await view.restored(stopped.epoch);
          } else if (mode === 'loss') {
            const lost = await view.loseBrowser();
            const detached = await view.activity();
            console.log('Browser exited', lost.lost, detached.map(({ id, high, serial, activity }) => ({ id, high, serial, activity })));
            assert.deepEqual(identities(detached), expected);
            const replacement = await view.restored(previous);
            assert.notEqual(replacement.browser, lost.lost);
          } else {
            if (mode === 'manual') {
              await stall(browser, 15000);
              const tray = await view.tray();
              console.log('While stalled', tray);
              assert.match(tray.rows.join(' '), /Visible Runners  2|탭 Runner  2/);
              assert.match(tray.rows.join(' '), /Standby  1|예비 Runner  1/);
            }
            await view.tray(mode === 'manual' ? 'recover' : 'crash');
            await view.restored(previous);
          }
          await browser.switchToWindow('main');
        }
        console.log('Waiting for new attachment', mode);
        await hub.wait(async () => await epoch() > previous && (await hub.activeRunner()) === second, 'Document did not reattach');
        assert.equal((await hub.instructionState('runner')).value, draft);
        const inventory = await hub.tabs.inventory();
        const rows = inventory.domains.flatMap(domain => domain.tabs);
        assert.deepEqual(rows.map(row => row.id), tabs);
        assert.equal(rows[0].name, 'Continuity');
        const after = await ready(3);
        assert.deepEqual(identities(after), expected);
        assert.deepEqual(await processes(after), runners);
        await completed(admissions);
        const stale = await browser.execute(async (epoch, id) => {
          try { await window.__TAURI_INTERNALS__.invoke('pty_write', { epoch, id, bytes: [] }); }
          catch (error) { return String(error); }
        }, previous, ids[0]);
        assert.match(stale, /Obsolete/);
        for (const tab of tabs) {
          await hub.selectRunner(tab);
          const identity = await mountedRunner(browser, 'identity');
          assert.equal(identity.session, expected.find(row => row.tab === tab).id);
          await hub.wait(async () => (await hub.terminal.buffer()).full.includes('/troubleshoot'), 'Missing restored terminal history');
        }
        const control = await submit();
        await completed(control);
        const progress = ids.map(id => [before.find(row => row.id === id).high, after.find(row => row.id === id).high]);
        assert.ok(progress.every(([a, b]) => b > a));
        transitions.push({ mode, progress, control: control.map(item => item.id) });
        console.log('Reattached', mode, runners, transitions.at(-1));
      }
      await hub.tabs.requestRemoval(first);
      if (await hub.tabs.removalPrompt()) await hub.tabs.confirmRemoval();
      await ready(2);
      const events = await recoveryLog(browser);
      console.log('Recovery log', events);
      assert.ok(events.some(e => e.actual.startsWith('RendererExit')));
      assert.ok(events.some(e => e.actual.startsWith('BrowserExit')));
      assert.equal(events.filter(e => e.code === 'HUB_VIEW_UNRESOLVED').length, 1);
      return { revision, runners, expected, promoted, transitions, events };
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      await hub.draft('runner', '/help');
      await hub.submit('runner');
      await hub.wait(async () => (await hub.terminal.buffer()).visible.includes('/troubleshoot'), 'Expected visible help');
      const visible = await browser.execute(() => [...document.querySelectorAll('.terminal-host .xterm-rows > div')]
        .filter(row => row.getBoundingClientRect().height > 0).map(row => row.textContent.replaceAll('\u00a0', ' ')).join('\n'));
      assert.ok(visible.includes('/troubleshoot'), 'Expected rendered help in displayed xterm');
      return { visibleHelp: true, lines: visible.split('\n').length };
    },
  });
}
