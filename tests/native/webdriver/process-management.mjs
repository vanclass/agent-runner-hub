import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { readyHub } from './probe.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';

const label = 'process-management';

async function activate(hub) {
  await hub.settings.openMenu('tools');
  await hub.dom.click('[data-menu-item="process-management"]');
  await hub.wait(async () => (await hub.browser.getWindowHandles()).includes(label), 'Process window missing');
  await hub.browser.switchToWindow(label);
}

async function observe(hub) {
  await hub.browser.execute(() => {
    if (window.measurements) return;
    const bridge = window.__TAURI_INTERNALS__;
    const log = window.measurements = [];
    const endpoint = bridge.convertFileSrc('hub_process_snapshot', 'ipc');
    let pending = 0;
    function record(id, fresh) {
      const callback = bridge.callbacks.get(id);
      const entry = { start: performance.now(), fresh, pending: ++pending };
      log.push(entry);
      bridge.callbacks.set(id, result => {
        entry.ms = performance.now() - entry.start;
        pending--;
        entry.cpu = result?.native.cpu;
        entry.memory = result?.native.memory;
        return callback(result);
      });
    }
    const fetch = window.fetch;
    window.fetch = function(input, options) {
      if (input === endpoint) {
        record(Number(options.headers.get('Tauri-Callback')), JSON.parse(options.body).fresh);
      }
      return fetch.call(this, input, options);
    };
    const target = window.chrome.webview, post = target.postMessage;
    target.postMessage = function(raw) {
      const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (msg.cmd === 'hub_process_snapshot') record(msg.callback, msg.payload.fresh);
      return post.call(this, raw);
    };
  });
}

function counters(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  const script = `$p = Get-Process -Id ${pid}
    [pscustomobject]@{ cpu = $p.TotalProcessorTime.TotalMilliseconds
      elapsed = [Diagnostics.Stopwatch]::GetTimestamp() * 1000.0 / [Diagnostics.Stopwatch]::Frequency
      processors = [Environment]::ProcessorCount
      workingSet = $p.WorkingSet64
    } | ConvertTo-Json -Compress`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', script],
    { windowsHide: true, encoding: 'utf8' }));
}

async function exerciseWindow(hub, { pid }) {
  const { browser } = hub;
  const pin = '.process-management header button';
  const stacking = pinned => execFileSync('powershell.exe', ['-NoProfile', '-File',
    fileURLToPath(new URL('./process-stacking.ps1', import.meta.url)), String(pid), String(Number(pinned))],
  { windowsHide: true, encoding: 'utf8' }).trim();
  const pressed = expected => hub.wait(() => browser.execute((pin, expected) =>
    document.querySelector(pin + ':enabled')?.getAttribute('aria-pressed') === String(expected), pin, expected),
  'Pin mismatch expected ' + expected, 5000).catch(async error => {
    const actual = await browser.execute(() => ({
      flag: document.querySelector('header button')?.getAttribute('aria-pressed'),
      message: document.querySelector('.process-error')?.textContent,
    }));
    throw new Error(error.message + JSON.stringify(actual));
  });
  await pressed(false);
  const size = await browser.getWindowRect();
  await browser.setWindowRect(size.x, size.y, 680, 495);
  await hub.wait(async () => (await browser.getWindowRect()).width !== size.width, 'Resize did not apply');
  await inspect(hub, true);
  await hub.dom.click(pin);
  await pressed(true);
  const handle = stacking(true);
  assert.ok(handle, 'No pinned process window');
  const count = () => browser.execute(() => window.measurements.length);
  const generation = await browser.execute(() => location.search);
  await browser.minimizeWindow();
  await new Promise(resolve => setTimeout(resolve, 250));
  const stopped = await count();
  const pausedStart = counters(pid);
  await new Promise(resolve => setTimeout(resolve, 5000));
  const pausedEnd = counters(pid);
  const paused = await browser.execute(i => ({
    hidden: document.hidden, requests: window.measurements.slice(i),
  }), stopped);
  assert.deepEqual(paused.requests, [], 'Sampling continued when minimized ' + JSON.stringify(paused));
  await browser.switchToWindow('main');
  await activate(hub);
  assert.equal(await browser.execute(() => location.search), generation);
  await hub.wait(() => browser.execute(i => window.measurements[i]?.ms !== undefined, stopped), 'No resume');
  const resumed = await browser.execute(i => window.measurements[i], stopped);
  assert.equal(resumed.fresh, true);
  assert.equal(resumed.cpu, null);
  assert.equal(stacking(true), handle);
  await hub.dom.click(pin);
  await pressed(false);
  assert.equal(stacking(false), handle);
  const liveStart = counters(pid);
  await new Promise(resolve => setTimeout(resolve, 5000));
  const liveEnd = counters(pid);
  return { handle, generation, restoredPinned: true, ordinaryStacking: true,
    pausedStart, pausedEnd, liveStart, liveEnd, resumed };
}

async function inspect(hub, existing = false) {
  if (!existing) await activate(hub);
  await observe(hub);
  const start = await hub.browser.execute(() => window.measurements.length);
  await hub.wait(() => hub.browser.execute(i =>
    window.measurements.slice(i).some(sample => Number.isFinite(sample.cpu))
      && document.querySelector('[data-process="native"] td:nth-child(3)')?.textContent.includes('%'),
  start), 'Missing automatic CPU sample', 10000).catch(async error => {
    const detail = await hub.browser.execute(() => ({
      last: window.measurements.slice(-2), hidden: document.hidden,
      cpu: document.querySelector('[data-process="native"] td:nth-child(3)')?.textContent,
    }));
    throw new Error(error.message + JSON.stringify(detail));
  });
  const rows = await hub.browser.waitUntil(() => hub.browser.execute(() => {
    const collapsed = document.querySelectorAll('.process-table [aria-expanded="false"]');
    if (collapsed.length) {
      for (const button of collapsed) button.click();
      return false;
    }
    const [cpu, memory] = Array.from(document.querySelectorAll('.process-summary dd'), cell => cell.textContent);
    const groups = Array.from(document.querySelectorAll('.process-table tbody tr'), row => {
      const [name, pid, cpu, memory] = Array.from(row.cells, c => c.textContent);
      return { key: row.dataset.process, name, pid: Number(pid), cpu, memory };
    });
    return [{ key: 'total', cpu, memory }, ...groups];
  }), { timeout: 5000, timeoutMsg: 'Incomplete expanded process tree' });
  return rows.map(row => ({
    ...row, cpu: reading(row.cpu, '%'), memory: reading(row.memory, ' MiB'),
  }));
}

async function oneSecondSamples(hub, first, second) {
  const { browser } = hub;
  await browser.switchToWindow('main');
  await browser.execute(() => {
    window.latencies = [];
    window.pulse = setInterval(async () => {
      const start = performance.now();
      await window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible');
      window.latencies.push(performance.now() - start);
    }, 100);
  });
  await browser.switchToWindow(label);
  const start = await browser.execute(() => window.measurements.length);
  await browser.switchToWindow('main');
  await hub.tabs.select(first.tab);
  await hub.tabs.select(second.tab);
  await new Promise(resolve => setTimeout(resolve, 10500));
  const responses = await browser.execute(() => {
    clearInterval(window.pulse);
    return window.latencies;
  });
  assert.ok(responses.length > 0);
  await browser.switchToWindow(label);
  const samples = await browser.execute(i => window.measurements.slice(i).filter(s => s.ms !== undefined), start);
  assert.ok(samples.length >= 10);
  assert.ok(samples.every(s => s.pending === 1 && Number.isFinite(s.cpu)));
  const intervals = samples.slice(1).map((s, i) => s.start - samples[i].start);
  return { samples, intervals, responses: responses.length, maxResponseMs: Math.max(...responses) };
}

function reading(text, unit) {
  if (['Unavailable', '확인 불가'].includes(text)) return null;
  const match = /^(Partial |일부 )?(<0\.1|\d+\.\d)(%| MiB)$/.exec(text);
  assert.ok(match && match[3] === unit, 'Invalid measurement: ' + text);
  // Express rounding bounds in hundredths. The renderer reserves <0.1 for (0, 0.05).
  const small = match[2] === '<0.1';
  const value = small ? 0 : Math.round(Number(match[2]) * 100);
  return { text, partial: !!match[1], min: Math.max(0, value - 5), max: small || value ? value + 5 : 0 };
}

function verifyGroups(rows, pool, metric) {
  for (const [index, group] of rows.entries()) {
    if (group.pid) continue;
    const members = [];
    for (const row of rows.slice(index + 1)) {
      if (row.pid) members.push(row);
      else if (group.key === 'hub') {
        if (!['native', 'webview'].includes(row.key)) break;
      } else if (group.key !== 'total' && index !== pool) break;
    }
    const readings = members.map(row => row[metric]).filter(Boolean);
    const actual = group[metric];
    const label = group.key + ' ' + metric;
    if (!readings.length) {
      assert.equal(actual, null, label);
      continue;
    }
    const min = readings.reduce((total, r) => total + r.min, 0);
    const max = readings.reduce((total, r) => total + r.max, 0);
    assert.ok(actual && (max === 0 ? actual.max === 0 : actual.min < max && actual.max > min),
      label + ' expected ' + min / 100 + ' to ' + max / 100 + ', got ' + actual?.text);
    if (group.key === 'webview' || readings.length < members.length) assert.ok(actual.partial, label);
  }
}

function verify(rows) {
  const leaves = rows.filter(r => r.pid);
  assert.equal(new Set(leaves.map(p => p.pid)).size, leaves.length);
  for (const p of leaves) {
    assert.ok(p.name && p.key === String(p.pid) && !p.cpu?.partial && !p.memory?.partial);
  }
  const pool = rows.findIndex(row => row.key === 'pool');
  assert.ok(pool > 0 && rows[pool + 1]?.key.startsWith('session-'));
  for (const key of ['native', 'webview', 'pool']) {
    assert.ok(rows.find(r => r.key === key)?.memory?.max > 0, key + ' memory');
  }
  for (const metric of ['cpu', 'memory']) {
    for (const key of ['total', 'hub']) {
      assert.ok(rows.find(row => row.key === key)?.[metric]?.partial, 'Missing ' + key + ' subtotal for ' + metric);
    }
    assert.ok(leaves.some(p => p[metric]), 'No readings for ' + metric);
    verifyGroups(rows, pool, metric);
  }
}

export function processManagementCase(runnerRoot) {
  return defineNativeCase({
    id: 'process-management', presentation: 'focus-required', configuredRunnerProfile: true,
    settle: async () => ({ nativeInputIssued: false }),
    ready: readyHub,
    async run(browser, owner) {
      const hub = new HubActions(browser);
      const close = async () => {
        await browser.closeWindow();
        await browser.switchToWindow('main');
        await hub.wait(async () => !(await browser.getWindowHandles()).includes(label), 'Process window remained');
      };
      const prepared = count => hub.wait(async () => (await hub.logs.history()).records
        .filter(r => r.operation === 'spare-prepared').length >= count, 'Standby not prepared');
      try {
        await hub.dom.click('[data-setup-processes]');
        await hub.wait(async () => (await browser.getWindowHandles()).includes(label), 'Missing setup window');
        await browser.switchToWindow(label);
        await hub.wait(() => browser.execute(() =>
          !!document.querySelector('[data-process="native"]')), 'No Hub inventory before installation');
        assert.equal(await browser.execute(() => window.__TAURI_INTERNALS__.invoke('runner_location_read')
          .then(() => false, error => String(error).includes('read-only'))), true);
        const id = await browser.execute(() => new URLSearchParams(location.search).get('process-management'));
        await browser.switchToWindow('main');
        assert.equal(await browser.execute(generation => window.__TAURI_INTERNALS__.invoke('hub_process_snapshot',
          { generation }).then(() => false, error => String(error).includes('Expected process window')), id), true);
        await browser.switchToWindow(label);
        await close();
        await readyInstalledHub(browser, runnerRoot);
        await prepared(1);
        await hub.addRunner();
        const first = await visibleConnection(browser, runnerRoot);
        await prepared(2);
        await hub.settings.edit('language', 'en');
        const before = await inspect(hub);
        const stacking = await exerciseWindow(hub, owner);
        await browser.switchToWindow('main');
        await hub.settings.edit('language', 'ko');
        await hub.settings.setTheme('black');
        await hub.tabs.rename(first.tab, 'Process test');
        await browser.switchToWindow(label);
        await hub.wait(() => browser.execute(() =>
          document.querySelector('.process-management')?.dataset.theme === 'black'
          && document.querySelector('.process-management header button')?.title === '항상 위에 표시'
          && document.querySelector('.process-table')?.textContent.includes('Process test')), 'Display did not follow Hub');
        const spare = before[before.findIndex(r => r.key === 'pool') + 1];
        const sparePid = before[before.indexOf(spare) + 1].pid;
        await browser.switchToWindow('main');
        await hub.addRunner();
        const second = await visibleConnection(browser, runnerRoot);
        assert.equal(spare.key, 'session-' + second.session);
        await prepared(3);
        await hub.draft('runner', '/help');
        await hub.submit('runner');
        const names = await browser.execute(() => Array.from(document.querySelectorAll('.runner-row .nav-row'), n => n.title));
        const opened = await inspect(hub);
        verify(opened);
        assert.ok(opened.find(row => row.key === 'native').cpu);
        const heading = await browser.execute(() =>
          document.querySelector('.process-table thead th:last-child').textContent);
        assert.match(heading, /^(Private working set|전용 작업 집합)$/);
        assert.equal(await browser.execute(() =>
          document.querySelector('.process-management header button').getAttribute('aria-pressed')), 'false');
        const timings = await oneSecondSamples(hub, first, second);
        await browser.switchToWindow('main');
        await browser.minimizeWindow();
        await browser.switchToWindow(label);
        await inspect(hub, true);
        await browser.switchToWindow('main');
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('plugin:window|unminimize', { label: 'main' }));
        await browser.switchToWindow(label);
        const promoted = opened.findIndex(r => r.key === spare.key);
        assert.ok(promoted > 0 && promoted < opened.findIndex(r => r.key === 'pool'));
        assert.equal(opened[promoted + 1].pid, sparePid);
        assert.equal(names.length, 2);
        for (const name of names) assert.ok(opened.some(r => r.key.startsWith('session-') && r.name.endsWith(name)));
        for (const session of [first.session, second.session]) {
          assert.ok(opened.some(r => r.key === 'session-' + session && r.memory?.max > 0));
        }
        const refreshed = await inspect(hub, true);
        verify(refreshed);
        await browser.switchToWindow('main');
        await hub.tabs.select(first.tab);
        await hub.tabs.select(second.tab);
        await hub.wait(async () => (await hub.observations.snapshot(second)).results
          .some(r => r.command === '/help' && r.phase === 'completed'), 'Runner help did not complete');
        await hub.wait(async () => await mountedRunner(browser, 'removal-risk') === 'settled', 'Runner busy');
        await hub.tabs.requestRemoval(second.tab);
        await hub.tabs.confirmRemoval();
        await hub.wait(() => hub.observations.exited(second.session), 'Runner did not exit');
        await browser.switchToWindow(label);
        const after = await inspect(hub, true);
        assert.ok(!after.some(r => r.key === spare.key || r.pid === sparePid));
        assert.ok(after.some(r => r.key === 'session-' + first.session));
        await browser.switchToWindow('main');
        // The probe displays an initially hidden HWND via SetWindowPos. Bring
        // Tauri's cached visibility into sync before exercising its hide path.
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('plugin:window|show', { label: 'main' }));
        await hub.settings.edit('closeBehavior', 'tray');
        assert.equal((await hub.settings.field('closeBehavior')).value, 'tray');
        await owner.closeMain();
        await hub.wait(async () => !(await owner.snapshot()).visible, 'Hub did not hide to tray');
        await browser.switchToWindow(label);
        const hidden = await inspect(hub, true);
        assert.ok(hidden.some(r => r.key === 'session-' + first.session));
        // Leave the surface open through the real shutdown path.
        return { stacking, sparePid, heading, timings, opened, refreshed, after };
      } finally {
        await browser.switchToWindow('main');
        await stopWatching(browser);
      }
    },
  });
}
