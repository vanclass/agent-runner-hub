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
  return hub.browser.execute(() => Array.from(document.querySelectorAll('.process-table tbody tr'), row => {
    const [name, pid, cpu, memory] = Array.from(row.cells, c => c.textContent);
    return { key: row.dataset.process, name, pid: Number(pid), cpu: parseFloat(cpu.replace('<', '')),
      memory: parseFloat(memory.replace('<', '')) };
  }));
}

function verify(rows) {
  const leaves = rows.filter(r => r.pid);
  assert.equal(new Set(leaves.map(p => p.pid)).size, leaves.length);
  for (const key of ['native', 'webview', 'pool']) assert.ok(rows.some(r => r.key === key && r.memory > 0));
  for (const p of leaves) assert.ok(p.name && p.cpu >= 0 && p.memory > 0);
  for (const key of ['memory', 'cpu']) {
    const sum = leaves.reduce((s, p) => s + p[key], 0);
    assert.ok(Math.abs(sum - rows[0][key]) <= 0.1 * (leaves.length + 1));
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
        const promoted = opened.findIndex(r => r.key === spare.key);
        assert.ok(promoted > 0 && promoted < opened.findIndex(r => r.key === 'pool'));
        assert.equal(opened[promoted + 1].pid, sparePid);
        assert.equal(names.length, 2);
        for (const name of names) assert.ok(opened.some(r => r.name.endsWith(name)));
        const refreshed = await inspect(hub, true);
        verify(refreshed);
        await close();
        await hub.wait(async () => (await hub.observations.snapshot(second)).results
          .some(r => r.command === '/help' && r.phase === 'completed'), 'Runner help did not complete');
        await hub.wait(async () => await mountedRunner(browser, 'removal-risk') === 'settled', 'Runner busy');
        await hub.tabs.requestRemoval(second.tab);
        await hub.tabs.confirmRemoval();
        await hub.wait(() => hub.observations.exited(second.session), 'Runner did not exit');
        const after = await inspect(hub);
        assert.ok(!after.some(r => r.key === spare.key || r.pid === sparePid));
        assert.ok(after.some(r => r.key === 'session-' + first.session));
        await close();
        return { sparePid, opened, refreshed, after };
      } finally {
        await stopWatching(browser);
      }
    },
  });
}
