import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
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
        entry.system = result?.system;
        entry.at = Date.now();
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

function stackingOrder({ pid, hwnd }, pinned, minimized = false) {
  return execFileSync('powershell.exe', ['-NoProfile', '-File',
    fileURLToPath(new URL('./process-stacking.ps1', import.meta.url)), String(pid), String(hwnd), String(Number(pinned)),
    String(Number(minimized))], { windowsHide: true, encoding: 'utf8' }).trim();
}

async function exerciseWindow(hub, owner) {
  const { pid } = owner;
  const { browser } = hub;
  const pin = '.process-management header button';
  const stacking = pinned => stackingOrder(owner, pinned);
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
  assert.equal(stackingOrder(owner, true, true), handle);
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
  // Verify the same pinned root after the OS restores it.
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
    const collapsed = document.querySelectorAll('.process-table tr:not(.process-leaf) [aria-expanded="false"]');
    if (collapsed.length) {
      for (const button of collapsed) button.click();
      return false;
    }
    const [pcCpu, cpu, pcMemory, memory] = Array.from(document.querySelectorAll('.process-summary dd'),
      cell => cell.textContent);
    const groups = Array.from(document.querySelectorAll('.process-table tbody tr:not(.process-details)'), row => {
      const [name, pid, cpu, memory] = Array.from(row.cells, c => c.textContent);
      return { key: row.dataset.process, name, pid: Number(pid), cpu, memory,
        depth: parseInt(row.cells[0].style.paddingInlineStart, 10),
        tag: row.querySelector('.process-tag')?.textContent ?? null };
    });
    return [{ key: 'pc', cpu: pcCpu, memory: pcMemory }, { key: 'total', cpu, memory }, ...groups];
  }), { timeout: 5000, timeoutMsg: 'Incomplete expanded process tree' });
  const capacity = await hub.browser.execute(() => window.measurements.at(-1)?.system?.memoryCapacity);
  assert.ok(capacity > 0, 'Missing usable physical memory');
  const [pc, ...tree] = rows.map(row => ({
    ...row, cpu: reading(row.cpu), memory: reading(row.memory, capacity),
  }));
  assert.ok(pc.cpu && !pc.cpu.partial && pc.memory && !pc.memory.partial, 'PC totals ' + JSON.stringify(pc));
  return tree;
}

const layouts = path.resolve('temp/native-probe/process-layout-' + Date.now());

// Capture the summary and table at the window's minimum, default and maximized sizes.
async function measureCadence(hub) {
  const { browser } = hub;
  const results = [];
  for (const interval of [1000, 2000, 5000, 500]) {
    await hub.dom.changeValue('header select', String(interval));
    const start = await browser.execute(() => window.measurements.length);
    await hub.wait(() => browser.execute(i => window.measurements[i + 3]?.ms !== undefined, start),
      'No four completed samples at ' + interval, 6 * interval + 5000);
    const samples = await browser.execute(i => window.measurements.slice(i, i + 4), start);
    assert.ok(samples.every(item => item.pending === 1 && !item.fresh && Number.isFinite(item.cpu)));
    const meanGap = (samples.at(-1).start - samples[0].start) / 3;
    const meanMs = samples.reduce((sum, item) => sum + item.ms, 0) / samples.length;
    assert.ok(Math.abs(meanGap - interval) < interval / 4, JSON.stringify(samples));
    const meanCpu = samples.reduce((sum, item) => sum + item.cpu, 0) / samples.length;
    results.push({ interval, meanGap, meanMs, meanCpu, hz: 1000 / meanGap });
  }
  await fs.writeFile(path.join(layouts, 'cadence.json'), JSON.stringify(results, null, 2) + '\n', 'utf8');
  return results;
}

async function captureLayouts(hub, name) {
  const { browser } = hub;
  await fs.mkdir(layouts, { recursive: true });
  const original = await browser.getWindowRect();
  const sizes = [];
  for (const [size, apply] of [
    ['minimum', () => browser.setWindowRect(original.x, original.y, 500, 400)],
    ['default', () => browser.setWindowRect(original.x, original.y, 820, 620)],
    ['maximized', () => browser.maximizeWindow()],
  ]) {
    await apply();
    await new Promise(resolve => setTimeout(resolve, 1500));
    const layout = await browser.execute(() => {
      const box = node => node.getBoundingClientRect();
      const cards = Array.from(document.querySelectorAll('.process-metric'), box);
      const rows = Array.from(document.querySelectorAll('.process-metric dl > div'), box);
      return {
        width: innerWidth, height: innerHeight,
        sideBySide: cards.length === 2 && cards[1].left >= cards[0].right && cards[1].top === cards[0].top,
        rowsAligned: rows.length === 4 && rows[0].top === rows[2].top && rows[1].top === rows[3].top,
        overflow: Array.from(document.querySelectorAll('.process-summary, .process-metric dd, .process-table td'))
          .some(node => node.scrollWidth > node.clientWidth),
        summary: Array.from(document.querySelectorAll('.process-summary dd'), cell => cell.textContent),
      };
    });
    assert.ok(layout.sideBySide && layout.rowsAligned && !layout.overflow, size + ' layout ' + JSON.stringify(layout));
    const file = path.join(layouts, name + '-' + size + '.png');
    await browser.saveScreenshot(file);
    if (name === 'active') {
      assert.equal(await browser.execute(() => !!document.querySelector('thead th[aria-sort=descending]')
        && document.querySelector('header select').value === '500'
        && !!document.querySelector('header button[aria-pressed=true]')), true);
      const cpu = '.metric-heading button';
      // A background WebView can retain activeElement without delivering focusin.
      // Record that distinction and exercise the heading's explicit help action.
      layout.focus = await browser.execute(selector => {
        const node = document.querySelector(selector);
        node.focus();
        return { active: document.activeElement === node, document: document.hasFocus(),
          tooltip: !!document.querySelector('[role=tooltip]:not([hidden])') };
      }, cpu);
      await hub.dom.click(cpu);
      await hub.wait(() => browser.execute(() =>
        !!document.querySelector('[role=tooltip]:not([hidden])')), 'No metric help after activation');
      await browser.saveScreenshot(path.join(layouts, size + '-tooltip.png'));
      await hub.dom.key(cpu, 'Escape');
      await hub.wait(() => browser.execute(() =>
        !document.querySelector('[role=tooltip]:not([hidden])')), 'Escape did not dismiss help');
      // WebDriver key actions are recorded only. They do not provide trusted Tab navigation here.
      await browser.execute(() => document.querySelector('header select').focus());
      await browser.keys(['Tab']);
      await browser.keys(['Tab']);
      layout.webdriverTab = await browser.execute(selector => ({
        reached: document.activeElement === document.querySelector(selector),
        active: document.activeElement?.tagName, document: document.hasFocus(),
      }), cpu);
      // Focus delivered inside the native WebView opens help after rendering, without activation.
      await browser.execute(selector => document.querySelector(selector).focus(), cpu);
      layout.focusHelp = await browser.waitUntil(() => browser.execute(selector => {
        const node = document.querySelector(selector);
        return document.activeElement === node && !!document.querySelector('[role=tooltip]:not([hidden])')
          && { tooltip: true, document: document.hasFocus() };
      }, cpu), { timeout: 3000 }).catch(() => browser.execute(() => ({
        tooltip: false, document: document.hasFocus(), active: document.activeElement?.tagName })));
      assert.ok(layout.focusHelp.tooltip || !layout.focusHelp.document,
        'Focused help did not open ' + JSON.stringify(layout.focusHelp));
      if (layout.focusHelp.tooltip) await browser.saveScreenshot(path.join(layouts, size + '-focus-tooltip.png'));
      await hub.dom.key(cpu, 'Escape');
      await hub.wait(() => browser.execute(() =>
        !document.querySelector('[role=tooltip]:not([hidden])')), 'Escape did not dismiss focused help');
      await browser.execute(() => document.querySelector('header select').focus());
    }
    sizes.push({ size, file, ...layout });
  }
  await browser.setWindowRect(original.x, original.y, original.width, original.height);
  return sizes;
}

function osCounters(pids) {
  const list = pids.join(',');
  const script = `$c = Get-Counter -Counter '\\Processor(_Total)\\% Processor Time',
      '\\Processor Information(_Total)\\% Processor Utility', '\\Memory\\Available Bytes',
      '\\Memory\\Modified Page List Bytes' -SampleInterval 1 -MaxSamples 5
    $ids = @(${list})
    $private = Get-CimInstance Win32_PerfRawData_PerfProc_Process |
      Where-Object { $ids -contains [int]$_.IDProcess } |
      ForEach-Object { [pscustomobject]@{ pid = [int]$_.IDProcess; bytes = [int64]$_.WorkingSetPrivate } }
    [pscustomobject]@{
      samples = @($c | ForEach-Object { [pscustomobject]@{
        at = [DateTimeOffset]::new($_.Timestamp).ToUnixTimeMilliseconds()
        values = @($_.CounterSamples | ForEach-Object { $_.CookedValue }) } })
      totalPhysical = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
      private = @($private)
    } | ConvertTo-Json -Compress -Depth 5`;
  return JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', script],
    { windowsHide: true, encoding: 'utf8' }));
}

// Compare the Hub's readings with Windows counters over the same five seconds.
async function compareWithWindows(hub, rows) {
  const { browser } = hub;
  const start = await browser.execute(() => window.measurements.length);
  const leaves = rows.filter(row => row.pid && row.memory);
  const os = osCounters(leaves.map(row => row.pid));
  const samples = await browser.execute(i => window.measurements.slice(i).filter(s => s.system), start);
  const from = os.samples[0].at - 1000, to = os.samples.at(-1).at;
  const app = samples.filter(s => s.at > from && s.at <= to + 1000 && Number.isFinite(s.system.cpu));
  const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
  const capacity = app.at(-1)?.system.memoryCapacity;
  const processMemory = leaves.map(row => {
    const counter = os.private.find(p => p.pid === row.pid)?.bytes;
    return { pid: row.pid, name: row.name, shown: row.memory.text, counterMiB: counter / 1048576 };
  });
  const comparison = {
    window: { from, to },
    cpu: {
      hubPcTotal: app.map(s => s.system.cpu),
      processorTime: os.samples.map(s => s.values[0]),
      processorUtility: os.samples.map(s => s.values[1]),
      means: { hub: mean(app.map(s => s.system.cpu)), time: mean(os.samples.map(s => s.values[0])),
        utility: mean(os.samples.map(s => s.values[1])) },
    },
    memory: {
      capacity, totalPhysical: os.totalPhysical,
      hubUsed: app.map(s => s.system.memoryUsed),
      counterUsed: os.samples.map(s => os.totalPhysical - s.values[2]),
      modified: os.samples.map(s => s.values[3]),
    },
    processMemory,
  };
  // Keep the comparison even if a later assertion fails.
  await fs.mkdir(layouts, { recursive: true });
  await fs.writeFile(path.join(layouts, 'windows.json'), JSON.stringify(comparison, null, 2) + '\n', 'utf8');
  return comparison;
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

// Express rounding bounds in hundredths. The renderer reserves <0.1 for (0, 0.05).
function bounds(number, step = 5) {
  const small = number === '<0.1';
  const value = small ? 0 : Math.round(Number(number) * 100);
  return { min: Math.max(0, value - step), max: small || value ? value + step : 0 };
}

// CPU shows a percentage. Memory shows its share of usable physical memory and the amount.
function reading(text, capacity) {
  if (['Unavailable', '확인 불가'].includes(text)) return null;
  const match = /^(Partial |일부 )?(<0\.1|\d+\.\d)%(?: \((<0\.1|\d+\.\d\d?) (MiB|GiB)\))?$/.exec(text);
  assert.ok(match && !!match[3] === !!capacity, 'Invalid measurement: ' + text);
  const share = bounds(match[2]);
  if (!capacity) return { text, partial: !!match[1], ...share };
  // Amount bounds are hundredths of MiB. Two GiB decimals round within 5.12 MiB.
  const gib = match[4] === 'GiB';
  assert.ok(gib ? /^\d+\.\d\d$/.test(match[3]) && Number(match[3]) >= 1
    : /^(<0\.1|\d+\.\d)$/.test(match[3]) && Number(match[3]) < 1024, 'Invalid amount: ' + text);
  const amount = gib ? { min: Math.round((Number(match[3]) - 0.005) * 102400), max: Math.round((Number(match[3]) + 0.005) * 102400) }
    : bounds(match[3]);
  const percent = { min: amount.min / 100 * 1048576 / capacity * 100, max: amount.max / 100 * 1048576 / capacity * 100 };
  assert.ok(percent.min <= share.max / 100 + 1e-9 && percent.max >= share.min / 100 - 1e-9,
    'Percentage disagrees with amount: ' + text);
  return { text, partial: !!match[1], ...amount };
}

// Each group's reading covers the process rows nested below it, including executable groups.
function verifyGroups(rows, metric) {
  for (const [index, group] of rows.entries()) {
    if (group.pid) continue;
    const members = [];
    for (const row of rows.slice(index + 1)) {
      if (group.key !== 'total' && row.depth <= group.depth) break;
      if (row.pid) members.push(row);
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
    assert.ok(p.name && (p.key === String(p.pid) || p.key.startsWith(p.pid + '@'))
      && !p.cpu?.partial && !p.memory?.partial, JSON.stringify(p));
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
    verifyGroups(rows, metric);
  }
}

function descendants(rows, key) {
  const start = rows.findIndex(row => row.key === key);
  if (start < 0) return [];
  const end = rows.findIndex((row, index) => index > start && row.depth <= rows[start].depth);
  return rows.slice(start + 1, end < 0 ? undefined : end);
}

// WebView roles, verified roots, Hub-owned Workers and executable groups from the live tree.
async function verifyAttribution(hub, rows) {
  const { browser } = hub;
  const webview = descendants(rows, 'webview').filter(row => row.pid);
  const roles = webview.map(row => ({ pid: row.pid, tag: row.tag }));
  assert.ok(webview.length && webview.every(row => row.tag?.includes(' · ')), 'WebView roles ' + JSON.stringify(roles));
  for (const role of [/^(Browser|브라우저) · /, /^(Renderer|렌더러) · /]) {
    assert.ok(webview.some(row => role.test(row.tag)), 'Missing ' + role + ' in ' + JSON.stringify(roles));
  }
  // At least the main view's renderer resolves to one named window.
  const named = /^(Renderer|렌더러) · (?!(Shared|공유|Unidentified view|확인되지 않은 화면|View unavailable|화면 확인 불가))\S/;
  assert.ok(webview.some(row => named.test(row.tag)), 'No renderer with a named window ' + JSON.stringify(roles));
  const workers = rows.filter(row => /^worker-\d+$/.test(row.key));
  assert.ok(rows.some(row => row.key === 'workers') && workers.length > 0, 'Missing management Workers');
  for (const worker of workers) {
    const [root] = descendants(rows, worker.key);
    assert.ok(root?.pid && /Worker root|워커 루트/.test(root.tag ?? ''), worker.key + ' root ' + JSON.stringify(root));
    assert.ok(worker.memory?.max > 0, worker.key + ' memory');
  }
  const sessions = rows.filter(row => /^session-[^/]+$/.test(row.key));
  for (const session of sessions) {
    const [root] = descendants(rows, session.key);
    assert.ok(root?.pid && /Runner root|러너 루트/.test(root.tag ?? ''), session.key + ' root ' + JSON.stringify(root));
  }
  const images = rows.filter(row => row.key.includes('/') && !row.pid);
  for (const image of images) {
    const count = Number(/\((\d+)\)/.exec(image.name)?.[1]);
    assert.equal(descendants(rows, image.key).filter(row => row.pid).length, count, image.key);
  }
  // Open details for one Runner root and confirm that refreshes do not repeat the request.
  const root = descendants(rows, sessions[0].key)[0];
  // Count at the IPC transport, as the sampler observation does.
  await browser.execute(() => {
    window.detailRequests = 0;
    if (window.countingDetails) return;
    window.countingDetails = true;
    const endpoint = window.__TAURI_INTERNALS__.convertFileSrc('hub_process_details', 'ipc');
    const fetch = window.fetch;
    window.fetch = function(input, options) {
      if (input === endpoint) window.detailRequests++;
      return fetch.call(this, input, options);
    };
    const target = window.chrome.webview, post = target.postMessage;
    target.postMessage = function(raw) {
      const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (msg.cmd === 'hub_process_details') window.detailRequests++;
      return post.call(this, raw);
    };
  });
  const started = Date.now();
  await browser.execute(key => document.querySelector(`[data-process="${key}"] button`).click(), root.key);
  const details = await browser.waitUntil(() => browser.execute(() => {
    const row = document.querySelector('.process-details');
    return row && !row.querySelector('[role=status]') && row.textContent;
  }), { timeout: 5000, timeoutMsg: 'Process details did not load' });
  const latency = Date.now() - started;
  await new Promise(resolve => setTimeout(resolve, 2500));
  const requests = await browser.execute(() => window.detailRequests);
  assert.match(details, /python -m runner run/);
  assert.equal(requests, 1, 'Details requested ' + requests + ' times');
  await browser.execute(key => document.querySelector(`[data-process="${key}"] button`).click(), root.key);
  const result = { roles, workers: workers.map(row => ({ key: row.key, name: row.name, memory: row.memory?.text })),
    roots: sessions.map(session => descendants(rows, session.key)[0]?.tag),
    images: images.map(row => row.name), details, latency, requests };
  // Keep the observation even if a later assertion fails.
  await fs.mkdir(layouts, { recursive: true });
  await fs.writeFile(path.join(layouts, 'attribution.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
  return result;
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
        let stacking;
        try {
          stacking = await exerciseWindow(hub, owner);
        } catch (error) {
          // Preserve the mandatory failure and collect independent diagnostics.
          console.error('Native stacking failed', error.message);
          if (!await browser.execute(() => document.hidden)) {
            try {
              await captureLayouts(hub, 'diagnostic');
              await measureCadence(hub);
              await compareWithWindows(hub, await inspect(hub, true));
            } catch (diagnostic) {
              throw new AggregateError([error, diagnostic], error.message + ' / ' + diagnostic.message);
            }
          }
          throw error;
        }
        // Capture after the stacking checks so resizing cannot affect their window order.
        const layoutsEn = await captureLayouts(hub, 'en-default-theme');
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
        const attribution = await verifyAttribution(hub, opened);
        const windows = await compareWithWindows(hub, opened);
        const layoutsKo = await captureLayouts(hub, 'ko-black');
        assert.ok(opened.find(row => row.key === 'native').cpu);
        const heading = await browser.execute(() =>
          document.querySelector('.process-table thead th:last-child button').firstChild.textContent);
        assert.match(heading, /^(Private working set|전용 작업 집합)$/);
        assert.equal(await browser.execute(() =>
          document.querySelector('.process-management header button').getAttribute('aria-pressed')), 'false');
        const timings = await oneSecondSamples(hub, first, second);
        // Keep the main HWND available as the ordinary peer through reopen.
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
        const cadence = await measureCadence(hub).catch(async error => {
          // Distinguish a replaced document or renderer from a slow sample.
          const handles = await browser.getWindowHandles().catch(reason => String(reason));
          const page = await browser.execute(() => ({ uptime: performance.now(), measured: !!window.measurements,
            href: location.search })).catch(reason => String(reason));
          const renderers = execFileSync('powershell.exe', ['-NoProfile', '-Command',
            `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -match '--type=renderer' } | ForEach-Object { $_.ProcessId }`],
          { windowsHide: true, encoding: 'utf8' }).trim().split(/\s+/).map(Number);
          const known = attribution.roles.filter(role => /^(Renderer|렌더러)/.test(role.tag)).map(role => role.pid);
          throw new Error(error.message + ' ' + JSON.stringify({ handles, page, known,
            survivingRenderers: known.filter(pid => renderers.includes(pid)) }));
        });
        await hub.dom.click('thead th:last-child button');
        await hub.dom.click('header button');
        await hub.wait(() => browser.execute(() =>
          !!document.querySelector('header button[aria-pressed=true]:enabled')), 'Not pinned before closing');
        const controls = await captureLayouts(hub, 'active');
        await close();
        await activate(hub);
        await hub.wait(() => browser.execute(() =>
          document.querySelector('header select')?.value === '500'
          && !!document.querySelector('thead th:last-child[aria-sort=descending]')
          && !!document.querySelector('header button[aria-pressed=false]:enabled')), 'Settings not restored');
        const reopened = stackingOrder(owner, false);
        assert.ok(reopened);
        await browser.switchToWindow('main');
        await browser.minimizeWindow();
        await browser.switchToWindow(label);
        await inspect(hub, true);
        await browser.switchToWindow('main');
        await browser.execute(() => window.__TAURI_INTERNALS__.invoke('plugin:window|unminimize', { label: 'main' }));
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
        return { stacking, reopened, controls, cadence, sparePid, heading, timings, opened, refreshed, after, windows, attribution,
          layouts: [...layoutsEn, ...layoutsKo] };
      } finally {
        await browser.switchToWindow('main');
        await stopWatching(browser);
      }
    },
  });
}
