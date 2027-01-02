import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { readyInstalledHub, stopWatching } from './runner-flow.mjs';
import { startupMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';

const geometry = browser => browser.execute(() => {
  const node = document.querySelector('.hub-log-records');
  const row = node?.querySelector('.hub-log-row:last-child');
  if (!node || !row) return null;
  const view = node.getBoundingClientRect(), latest = row.getBoundingClientRect();
  return { scrollHeight: node.scrollHeight, clientHeight: node.clientHeight, scrollTop: node.scrollTop,
    latestSequence: Number(row.dataset.sequence), bottomDistance: node.scrollHeight - node.clientHeight - node.scrollTop,
    latestVisible: latest.top >= view.top && latest.bottom <= view.top + node.clientHeight + 2,
    singleEntry: !!document.querySelector('.single-entry.active') };
});
export function pageRetentionCase(runnerRoot) {
  return defineNativeCase({
    id: 'runner-page-retention',
    presentation: 'background',
    async ready(browser) {
      await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.installation-setup[open], .shell-body')),
        { timeout: startupMs, timeoutMsg: 'Hub shell unavailable' });
    },
    async run(browser) {
      await readyInstalledHub(browser, runnerRoot);
      const { settings } = new HubActions(browser);
      assert.equal((await settings.field('runnerPageRetentionCount')).value, '10');
      await settings.edit('runnerPageRetentionCount', 1);
      await browser.waitUntil(async () => (await settings.saved())?.runnerPageRetentionCount === 1,
        { timeoutMsg: 'Page count did not persist' });
      await stopWatching(browser);
      return { initial: 10, saved: 1 };
    },
    async afterRestart(browser) {
      const hub = new HubActions(browser);
      await hub.openConfiguration();
      const restored = await hub.settings.field('runnerPageRetentionCount');
      assert.equal(restored.value, '1');
      return { restored: restored.value };
    },
  });
}

// Project synthetic session facts through the same frontend adapters shipped by the app.
async function projectedEvents() {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true } });
  try {
    const { createHubLogCapture, captureProjectResults } = await vite.ssrLoadModule('/src/hub/HubLogCapture.ts');
    const { registrationDiagnostic } = await vite.ssrLoadModule('/src/hub/workCompletionUrl.ts');
    const rows = [], log = { start() {}, record(event) { rows.push(event); } };
    const view = { id: 'one', name: '러너', status: 'running', detail: { key: 'runner.title',
      values: { code: 'A'.repeat(128), cause: { key: 'runner.failed', values: { code: 'B'.repeat(128) } } } } };
    const session = { control: {
      config: { applications: [{ receipt: { id: 1, state: 'accepted' }, result: { apply_status: 'applied' } }] },
      snapshot: { state: 'ready', results: [{ id: 2, state: 'failure', code: 'CONTROL_FAILED' }],
        observation: { target: { binding_state: 'bound', owner: 'Project', project: '한'.repeat(256) } } },
      recovery: { failure: { outcome: 'failed', code: 'RECOVERY_FAILED' } },
      typedRun: { settlement: { state: 'accepted' } },
      work: { attempts: [{ work: { admission: 'admitted', started_event_id: 1, terminal: true,
        state: 'succeeded', outcome: 'succeeded' } }] },
    } };
    const previous = globalThis.window;
    try {
      globalThis.window = {};
      const subscribe = () => () => {};
      const stop = createHubLogCapture(log)({ subscribe, subscribeLifecycle: subscribe,
        getSnapshot: () => [view], get: () => session, failures: [] });
      stop();
    } finally {
      if (previous === undefined) delete globalThis.window;
      else globalThis.window = previous;
    }
    captureProjectResults(log)({ project: '한글', operationId: 'op', effect: 'settings', outcome: 'failed',
      guidance: 'PRIVATE!', code: 'SETTINGS_FAILED' });
    const sample = { raw: 1, eligible: 1, check: 'invoke', document: true };
    const send = registrationDiagnostic({ outcome: 'message_registered', diagnostic: { route: 'dispatched', build: 42,
      evidence: { phase: 'post', last: sample, terminal: sample }, url: 'PRIVATE!' } });
    rows.push({ ...rows[0], operation: 'desktop-work-popup/completion-url', actual: send.cause, code: send.code,
      target: 'Chrome event/00000000-0000-4000-8000-000000000000 attempt/1 at/1234567890123 ' + send.evidence, nextAction: 'none' });
    assert.ok(rows[0].code.length > 256);
    assert.ok(!JSON.stringify(rows).includes('PRIVATE'));
    return rows;
  } finally { await vite.close(); }
}
async function injectRejections(browser) {
  assert.equal(await browser.execute(() => {
    const region = document.querySelector('.hub-log');
    return region.querySelector('.hub-log-records').getBoundingClientRect().top - region.getBoundingClientRect().top;
  }), 0, 'No header before the injected rejection');
  const events = await projectedEvents();
  const result = await browser.execute(async events => {
    const node = document.querySelector('.hub-log');
    let fiber = node[Object.keys(node).find(key => key.startsWith('__reactFiber$'))];
    while (fiber && !fiber.memoizedProps?.log) fiber = fiber.return;
    const log = fiber?.memoizedProps.log;
    if (!log) throw Error('Mounted Hub Log unavailable');
    const bad = { ...events[0], code: 'INVALID!' };
    await Promise.all([log.record(events[0]), log.record(bad), log.prune(), log.record(bad),
      ...events.slice(1).map(event => log.record(event))]);
    await log.settled();
    return { issue: log.issue, pending: log.pending.includes(bad),
      rows: log.history.filter(row => row.runner === '러너' || row.target === '한글')
        .map(({ sequence, timestamp, ...event }) => event) };
  }, events);
  assert.equal(result.issue, 'HUB_LOG_INVALID_REQUEST:code');
  assert.equal(result.pending, false);
  assert.deepEqual(result.rows, events);
}

async function observeBanner(browser, capture) {
  await browser.waitUntil(async () => browser.execute(() =>
    document.querySelector('.hub-log .runner-status-detail')?.textContent.includes('HUB_LOG_INVALID_REQUEST:code')),
  { timeoutMsg: 'Rejection missing from the mounted log' });
  const sample = () => browser.execute(async displayed => {
    // Measure after the resize observer and its follow frame have run.
    if (displayed) {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
    const log = document.querySelector('.hub-log'), records = log.querySelector('.hub-log-records');
    const stack = log.querySelector('.runner-output-diagnostics');
    const toggle = log.querySelector('.runner-status-toggle');
    const detail = log.querySelector('.runner-status-detail');
    return { count: log.querySelectorAll('.runner-status-incident').length,
      expanded: toggle?.getAttribute('aria-expanded') ?? null,
      height: records.clientHeight, space: stack?.offsetHeight ?? 0,
      bottomDistance: records.scrollHeight - records.scrollTop - records.clientHeight,
      gap: records.getBoundingClientRect().top - log.getBoundingClientRect().top,
      font: toggle && getComputedStyle(toggle).font, header: toggle?.offsetHeight ?? 0,
      wraps: detail && detail.scrollWidth <= detail.clientWidth,
      dismiss: !!log.querySelector('.runner-status-dismiss') };
  }, Boolean(capture));
  const collapsed = await sample();
  await capture?.('collapsed');
  assert.equal(collapsed.count, 1);
  assert.equal(collapsed.expanded, 'false');
  assert.equal(collapsed.dismiss, false);
  assert.ok(collapsed.space > 0 && Math.abs(collapsed.gap - collapsed.space) < 1);
  await browser.execute(() => document.querySelector('.hub-log .runner-status-toggle').click());
  const expanded = await sample();
  await capture?.('expanded');
  assert.equal(expanded.expanded, 'true');
  assert.ok(expanded.dismiss && expanded.wraps && expanded.height < collapsed.height);
  await browser.execute(() => document.querySelector('.hub-log .runner-status-dismiss').click());
  const dismissed = await sample();
  await capture?.('dismissed');
  assert.equal(dismissed.count, 0);
  assert.equal(dismissed.gap, 0);
  assert.ok(Math.abs(dismissed.height - expanded.height - expanded.space) <= 1);
  return { collapsed, expanded, dismissed };
}

export function hubLogCase(runnerRoot, displayed = false) {
  return defineNativeCase({
    id: displayed ? 'hub-log-presentation' : 'hub-log',
    presentation: displayed ? 'nonactivating' : 'background',
    async ready(browser) {
      await browser.waitUntil(async () => browser.execute(() => document.readyState === 'complete'
        && !!document.querySelector('.installation-setup[open], .shell-body')), { timeout: browser.options.waitforTimeout });
    },
    async run(browser) {
      const { tabs, logs, settings } = new HubActions(browser);
      await browser.execute(() => {
        window.__hubPendingSeen = false;
        new MutationObserver(mutations => {
          for (const mutation of mutations) for (const node of mutation.addedNodes) {
            if (node.nodeType === 1 && (node.matches('.hub-log-pending') || node.querySelector('.hub-log-pending')))
              window.__hubPendingSeen = true;
          }
        }).observe(document.body, { childList: true, subtree: true });
      });
      await readyInstalledHub(browser, runnerRoot);
      // Keep each group of isolated disk writes within a WebDriver command.
      for (let start = 0; start < 450; start += 50) await browser.execute(async () => {
        for (let index = 0; index < 50; index++) {
          const result = await window.__TAURI_INTERNALS__.invoke('hub_log', { request: { retentionDays: 7,
            event: { component: 'system', operation: 'connection', runner: 'Overflow fixture', target: '',
              expected: 'confirmed-outcome', actual: 'ready', code: '', nextAction: '' } } });
          if (result.issue) throw new Error(result.issue);
        }
      });
      await tabs.add();
      assert.equal(await browser.execute(() => !!document.querySelector('.hub-log')), false);
      let disk;
      await browser.waitUntil(async () => {
        disk = await logs.history();
        return !disk.issue && disk.records.some(r => r.component === 'system' && r.operation === 'connection'
          && r.runner && r.runner !== 'Overflow fixture');
      }, { timeout: startupMs, timeoutMsg: 'No Runner connection captured in the background' });
      await tabs.selectSingleEntry();
      await browser.waitUntil(async () => browser.execute(() => document.querySelectorAll('.hub-log-row').length > 0),
        { timeout: startupMs, timeoutMsg: 'Initial history did not mount' });
      if (!displayed) await injectRejections(browser);
      disk = await logs.history();
      const latest = Math.max(...disk.records.map(r => r.sequence));
      const banner = displayed ? undefined : await observeBanner(browser);
      assert.ok(!disk.records.some(row => row.code === 'INVALID!'));
      await browser.waitUntil(async () => (await logs.rows()).at(-1)?.sequence >= latest,
        { timeout: browser.options.waitforTimeout, timeoutMsg: 'Native history did not reach the log viewport' });
      // Establish the following-reader state before observing an independent live append.
      await logs.scrollToBottom();
      let before;
      await browser.waitUntil(async () => {
        before = await geometry(browser);
        return before?.singleEntry && before.latestSequence >= latest
          && before.scrollHeight > before.clientHeight && before.bottomDistance <= 2 && before.latestVisible;
      }, { timeout: browser.options.waitforTimeout, timeoutMsg: 'Expected overflowing bottom-following log before restart' })
        .catch(error => { throw new Error(error.message + ': ' + JSON.stringify({ latest, before })); });
      assert.ok(before.scrollTop > 0);
      await tabs.restartAll();
      await browser.waitUntil(async () => {
        disk = await logs.history();
        return disk.records.some(r => r.sequence > latest && r.operation === 'runner-restarted');
      }, { timeout: startupMs, timeoutMsg: 'No confirmed restart event while Single Entry remained open' }).catch(async error => {
        throw new Error(JSON.stringify({ message: error.message, before, after: await geometry(browser),
          recentEvents: disk.records.slice(-8).map(({ sequence, operation, actual, code }) =>
            ({ sequence, operation, actual, code })) }));
      });
      const appended = disk.records.find(r => r.sequence > latest && r.operation === 'runner-restarted');
      await browser.waitUntil(async () => browser.execute(sequence =>
        !!document.querySelector(`.hub-log-row[data-sequence="${sequence}"]`), appended.sequence),
      { timeout: browser.options.waitforTimeout });
      let after;
      await browser.waitUntil(async () => {
        after = await geometry(browser);
        return after?.singleEntry && after.latestSequence >= appended.sequence && after.latestVisible
          && after.scrollHeight > before.scrollHeight && after.scrollTop > before.scrollTop + 2
          && after.bottomDistance <= 2;
      }, { timeout: browser.options.waitforTimeout,
        timeoutMsg: 'Rendered restart row did not move the overflowing viewport down to the latest row' });
      const liveAppend = { operation: 'runner-restarted', renderedSequence: appended.sequence, before, after };
      const pagination = [];
      while (await browser.execute(() => document.querySelectorAll('.hub-log-row').length) < disk.records.length) {
        const previous = await browser.execute(() => {
          const node = document.querySelector('.hub-log-records');
          const row = node.querySelector('.hub-log-row');
          node.scrollTop = 0;
          return { count: node.children.length, sequence: row.dataset.sequence,
            offset: row.getBoundingClientRect().top - node.getBoundingClientRect().top };
        });
        await browser.waitUntil(async () => browser.execute(count =>
          document.querySelectorAll('.hub-log-row').length >= count + 1, previous.count),
        { timeout: browser.options.waitforTimeout });
        const current = await browser.execute(sequence => {
          const node = document.querySelector('.hub-log-records');
          const row = node.querySelector(`[data-sequence="${sequence}"]`);
          return { count: node.children.length, offset: row.getBoundingClientRect().top - node.getBoundingClientRect().top };
        }, previous.sequence);
        assert.ok(Math.abs(current.offset - previous.offset) <= 1, 'Prepended native rows retain their offset');
        assert.equal(current.count, Math.min(previous.count + 200, disk.records.length));
        pagination.push({ previous, current });
      }
      const expandedGeometry = await browser.execute(() => {
        const region = document.querySelector('.hub-log'), node = region.querySelector('.hub-log-records');
        node.scrollTop = 0;
        return { headerAbsent: !region.querySelector('.terminal-tools, button, [role="alert"]'),
          topGap: node.getBoundingClientRect().top - region.getBoundingClientRect().top,
          sequences: [...node.children].map(row => Number(row.dataset.sequence)) };
      });
      assert.ok(expandedGeometry.headerAbsent);
      assert.equal(expandedGeometry.topGap, 0);
      assert.deepEqual(expandedGeometry.sequences, disk.records.map(row => row.sequence));
      await logs.scrollToBottom();
      await settings.edit('retentionDays', 7);
      await browser.waitUntil(async () => (await settings.saved())?.hubLogRetentionDays === 7);
      const lines = (await logs.rows()).map(row => row.text);
      assert.equal(await browser.execute(() => window.__hubPendingSeen), false, 'Startup and spare events must not insert temporary pending messages');
      assert.equal(await browser.execute(() => !!document.querySelector('.hub-log-records .hub-log-pending, .hub-log-records [role="alert"]')), false);
      disk = await logs.history(); assert.equal(disk.issue, null);
      assert.ok(lines.length > 0); assert.ok(disk.records.length >= lines.length);
      await stopWatching(browser);
      return { method: 'Candidate native Hub; actual Runner tab and app-local disk; no instruction submission',
        banner, disk, lines, liveAppend, pagination, expandedGeometry };
    },
    async afterRestart(browser, before) {
      const { tabs, logs, settings } = new HubActions(browser);
      await browser.waitUntil(async () => browser.execute(() => !document.querySelector('.installation-setup[open]')),
        { timeout: browser.options.waitforTimeout });
      await tabs.selectSingleEntry();
      await browser.waitUntil(async () => browser.execute(() => document.querySelectorAll('.hub-log-row').length > 0),
        { timeout: browser.options.waitforTimeout });
      let disk;
      await browser.waitUntil(async () => {
        disk = await logs.history();
        return disk.records.length > before.disk.records.length;
      }, { timeout: startupMs, timeoutMsg: 'Fresh startup events append after old history' });
      assert.equal(disk.issue, null);
      for (const old of before.disk.records) assert.deepEqual(disk.records.find(r => r.sequence === old.sequence), old);
      while (await browser.execute(() => document.querySelectorAll('.hub-log-row').length) < disk.records.length) {
        const count = (await logs.rows()).length;
        await logs.scroll({ top: 0 });
        await browser.waitUntil(async () => (await logs.rows()).length > count);
      }
      const lines = (await logs.rows()).map(row => row.text);
      for (const old of before.lines) assert.ok(lines.includes(old), 'Restored formatter must be byte-identical');
      assert.equal(new Set(disk.records.map(r => r.sequence)).size, disk.records.length);
      assert.ok(disk.records.length > before.disk.records.length, 'Fresh startup events append after old history');
      const days = (await settings.saved()).hubLogRetentionDays;
      assert.equal(days, 7);
      // Let the reader's return to the bottom reach React before showing the window.
      await browser.execute(async () => {
        const node = document.querySelector('.hub-log-records');
        if (node.scrollHeight - node.clientHeight - node.scrollTop <= 2) return;
        await new Promise(resolve => {
          node.addEventListener('scroll', () => resolve(), { once: true });
          node.scrollTop = node.scrollHeight;
        });
      });
      const restored = await geometry(browser);
      assert.ok(restored.bottomDistance <= 2, JSON.stringify(restored));
      return { restored, recordsBefore: before.disk.records.length, recordsAfter: disk.records.length,
        formatAndOrderRetained: true, retentionDays: days, duplicateSequences: false };
    },
    async observe(browser) {
      const directory = await mkdtemp(path.resolve('temp/native-probe/hub-log-'));
      const capture = name => browser.saveScreenshot(path.join(directory, name + '.png'));
      const initial = await geometry(browser);
      await browser.execute(async () => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      });
      await capture('normal');
      const view = await browser.execute(() => ({ lines: document.querySelectorAll('.hub-log-row').length,
        theme: document.querySelector('.hub').dataset.theme, error: document.querySelector('.hub-log [role="alert"]')?.textContent,
        style: getComputedStyle(document.querySelector('.hub-log-row')).fontFamily,
        columns: [...document.querySelector('.hub-log-row').children].map(n => n.className),
        atBottom: (() => { const n = document.querySelector('.hub-log-records'); return n.scrollHeight - n.scrollTop - n.clientHeight <= 2; })() }));
      assert.ok(view.lines); assert.ok(!view.error); assert.match(view.style, /monospace|Consolas/);
      assert.equal(view.columns.length, 3);
      assert.equal(view.columns[0], 'hub-log-time'); assert.equal(view.columns[1], 'hub-log-category');
      assert.match(view.columns[2], /^hub-log-message (normal|success|warning|failure)$/);
      await injectRejections(browser);
      const banner = await observeBanner(browser, capture);
      const final = await geometry(browser);
      assert.ok(view.atBottom && final.latestVisible && final.bottomDistance <= 2, JSON.stringify({ initial, banner, final }));
      for (const state of Object.values(banner)) assert.ok(state.bottomDistance <= 2, JSON.stringify(state));
      return { ...view, directory, banner, initial, final };
    }
  });
}
