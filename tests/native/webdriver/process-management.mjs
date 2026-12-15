import assert from 'node:assert/strict';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';

async function inspect(hub, refresh = false) {
  if (refresh) {
    await hub.dom.click('.process-actions button');
  } else {
    await hub.settings.openMenu('tools');
    await hub.dom.click('[data-menu-item="process-management"]');
  }
  await hub.wait(() => hub.browser.execute(() =>
    !!document.querySelector('.process-table[aria-busy="false"] tbody')), 'Missing process snapshot');
  await hub.browser.execute(() => {
    for (const button of document.querySelectorAll('.process-table [aria-expanded="false"]')) button.click();
  });
  return hub.browser.execute(() => {
    const [cpu, memory] = Array.from(document.querySelectorAll('.process-summary dd'), cell => cell.textContent);
    const groups = Array.from(document.querySelectorAll('.process-table tbody tr'), row => {
      const [name, pid, cpu, memory] = Array.from(row.cells, c => c.textContent);
      return { key: row.dataset.process, name, pid: Number(pid), cpu, memory };
    });
    return [{ key: 'total', cpu, memory }, ...groups];
  }).then(rows => rows.map(row => ({
    ...row, cpu: reading(row.cpu, '%'), memory: reading(row.memory, ' MiB'),
  })));
}

// Drive the manual control from the fixture so production has no periodic timer.
async function oneSecondSamples(hub) {
  const timings = [];
  const start = performance.now();
  for (let i = 0; i < 10; i++) {
    const wait = start + i * 1000 - performance.now();
    if (i && wait <= 0) continue;
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    const elapsed = await hub.browser.executeAsync(done => {
      const button = document.querySelector('.process-actions button');
      const table = document.querySelector('.process-table');
      if (!button || button.disabled) return done(null);
      const began = performance.now();
      const observer = new MutationObserver(() => {
        if (table.getAttribute('aria-busy') !== 'false') return;
        observer.disconnect();
        done(table.querySelector('tbody') ? performance.now() - began : null);
      });
      observer.observe(table, { attributes: true, attributeFilter: ['aria-busy'] });
      button.click();
    });
    assert.ok(Number.isFinite(elapsed));
    timings.push(elapsed);
  }
  return timings;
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
    id: 'process-management', presentation: 'background', configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const close = () => hub.dom.click('.process-management .settings-close');
      const prepared = count => hub.wait(async () => (await hub.logs.history()).records
        .filter(r => r.operation === 'spare-prepared').length >= count, 'Standby not prepared');
      try {
        await prepared(1);
        await hub.addRunner();
        const first = await visibleConnection(browser, runnerRoot);
        await prepared(2);
        const before = await inspect(hub);
        const spare = before[before.findIndex(r => r.key === 'pool') + 1];
        const sparePid = before[before.indexOf(spare) + 1].pid;
        await close();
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
        const timings = await oneSecondSamples(hub);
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
        await hub.wait(async () => (await hub.observations.snapshot(second)).results
          .some(r => r.command === '/help' && r.phase === 'completed'), 'Runner help did not complete');
        await close();
        await hub.wait(async () => await mountedRunner(browser, 'removal-risk') === 'settled', 'Runner busy');
        await hub.tabs.requestRemoval(second.tab);
        await hub.tabs.confirmRemoval();
        await hub.wait(() => hub.observations.exited(second.session), 'Runner did not exit');
        const after = await inspect(hub);
        assert.ok(!after.some(r => r.key === spare.key || r.pid === sparePid));
        assert.ok(after.some(r => r.key === 'session-' + first.session));
        await close();
        return { sparePid, heading, timings, opened, refreshed, after };
      } finally {
        await stopWatching(browser);
      }
    },
  });
}
