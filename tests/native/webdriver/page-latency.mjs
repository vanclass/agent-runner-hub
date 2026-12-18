import assert from 'node:assert/strict';
import { mountedRunner } from './mounted-runner.mjs';

// Synthetic resolved snapshots on real completed records. Run in a dedicated
// Hub profile so fixture traffic and instrumentation never touch user tabs.
export async function measurePages(browser, hub, identity, signal) {
  await mountedRunner(browser, 'retain-terminal');
  await hub.addRunner();
  await hub.wait(async () => (await mountedRunner(browser, 'state'))?.connection === 'ready', 'Second Runner', 120000);
  await mountedRunner(browser, 'retain-terminal');
  await hub.selectRunner(identity.tab);
  await hub.wait(() => browser.execute(() => !!document.querySelector('.work-pages button')), 'No page controls');
  await browser.execute(() => {
    const [session, background] = window.historySessions;
    const { pages } = session.presentation;
    const terminal = session.terminal;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const now = () => performance.now();
    const samples = window.navSamples = [];
    const memory = () => [performance.memory?.usedJSHeapSize, document.getElementsByTagName('*').length,
      pages.history?.recent.length];
    let sample, pulses = 0;
    function time(object, key, metric, filter = () => true) {
      const original = object[key];
      object[key] = function (...args) {
        if (!sample || !filter.call(this, ...args)) return original.apply(this, args);
        const start = now();
        try { return original.apply(this, args); }
        finally { sample[metric] = (sample[metric] || 0) + now() - start; }
      };
    }
    time(pages, 'select', 'select');
    time(pages, 'refresh', 'prepare');
    time(pages, 'mixed', 'projection');
    time(pages, 'state', 'state');
    time(JSON, 'stringify', 'checkpoint', data => Array.isArray(data?.pages));
    const proto = Object.getPrototypeOf(terminal);
    time(Object.getPrototypeOf(terminal._core), 'reset', 'reset');
    time(Object.getPrototypeOf(terminal._core._inputHandler), 'parse', 'parser', function () {
      return this !== terminal._core._inputHandler && this !== background.terminal._core._inputHandler;
    });
    time(proto, 'open', 'open');
    const renderer = terminal._core._renderService._renderer.value;
    time(Object.getPrototypeOf(renderer), 'renderRows', 'paint');
    time(Object.getPrototypeOf(renderer._widthCache), '_measure', 'width');
    time(proto, 'refresh', 'refresh');
    time(proto, 'scrollToLine', 'restore');
    const write = proto.write;
    proto.write = function (data, callback) {
      if (!sample || this === terminal || this === background.terminal) return write.call(this, data, callback);
      const current = sample, start = now();
      current.started ??= start;
      current.bytes += data.length;
      current.pending = (current.pending || 0) + 1;
      return write.call(this, data, () => {
        current.pending--;
        current.parse = now() - current.started;
        callback?.();
      });
    };
    const click = index => document.querySelectorAll('.work-pages button')[index + 1].click();
    function rendered(marker) {
      const root = document.querySelector('.mixed-output') || document.querySelector('.work-page-output .xterm-rows');
      if (!root?.checkVisibility({ visibilityProperty: true })) return false;
      const rows = root.matches('.mixed-output') ? root.firstElementChild : root;
      const row = [...rows.children].slice(-terminal.rows).find(el => el.textContent.includes(marker));
      if (!row || root.matches('.mixed-output') && !root.querySelector('article h2')) return false;
      const rect = row.getBoundingClientRect(), bounds = root.getBoundingClientRect();
      return rect.height && rect.top < bounds.bottom && rect.bottom > bounds.top && rect.top < innerHeight;
    }
    async function measure(kind, target, mode) {
      await frame();
      sample = { kind, target, mode, bytes: 0 };
      if (mode === 'rapid') {
        for (const n of [4, 5, 3]) {
          click(n);
          await frame();
          if (!pages.viewer?.ready) sample.interrupted = true;
        }
      }
      const cached = pages.history.recent.find(entry => entry.page === pages.identity(target - 1));
      sample.hit = !!cached;
      if (mode === 'repeat' && !cached || ['first', 'eviction', 'sequential'].includes(mode) && cached)
        throw Error('Unexpected cache state for ' + kind + ' ' + mode);
      const start = now();
      if (mode === 'burst') {
        for (const n of [3, 2, 4, 3, 2, 4, 2]) click(n);
      }
      click(target);
      sample.dispatch = now() - start;
      await Promise.resolve();
      await Promise.resolve();
      sample.commit = now() - start;
      void document.querySelector('.runner-log-viewport').offsetHeight;
      sample.layout = now() - start - sample.commit;
      const marker = kind + target + 'END';
      let stable = false;
      for (;;) {
        await frame();
        if (now() - start > 15000) throw Error('Missing ' + marker);
        const correct = rendered(marker) && pages.index === target - 1;
        if (mode === 'rapid' && !correct && [3, 4, 5].some(n => rendered(kind + n + 'END')))
          sample.stale = true;
        if (stable && correct && !sample.pending) break;
        if (correct && !stable) sample.content = now() - start;
        if (stable && !correct) sample.stale = true;
        stable = correct;
      }
      sample.visible = now() - start;
      sample.wait = Math.max(0, (sample.parse || 0) - (sample.parser || 0));
      delete sample.started;
      if (mode === 'rapid') {
        const view = pages.viewer;
        const top = view.terminal.buffer.normal.viewportY;
        for (let i = 0; i < 6; i++) {
          await frame();
          if (!rendered(marker) || pages.viewer !== view || view.terminal.buffer.normal.viewportY !== top)
            sample.stale = true;
        }
      }
      if (pages.history.recent.length > 2) throw Error('Unbounded viewers');
      samples.push(sample);
      sample = undefined;
    }
    async function run() {
      const info = window.navInfo = { size: [terminal.cols, terminal.rows], start: memory() };
      const start = now();
      for (let i = 0; i < 20; i++) pages.capture.snapshot();
      info.snapshot = (now() - start) / 20;
      for (const [kind, count] of [['ordinary', 300], ['large', 10000], ['styled', 10000], ['mixed', 1000]]) {
        click(1);
        await frame();
        for (const n of [2, 3, 4, 5]) {
          const page = pages.identity(n - 1);
          if (!page.completed) throw Error('Missing completed record');
          const lines = Array.from({ length: count }, (_, i) => '\x1b[0m' + kind + n + '-' + i +
            (kind === 'styled' ? '\x1b[0;1;38;5;45m build\x1b[0;3;38;5;123m step\x1b[0;4m 완료 🚀'.repeat(4)
              : ' build step completed with 35 outputs in workspace'));
          lines[count - 1] = kind + n + 'END';
          if (n === 2) {
            const source = new terminal.constructor({ cols: terminal.cols, rows: terminal.rows,
              scrollback: terminal.options.scrollback });
            const capture = new pages.capture.constructor(source, 0);
            await new Promise(done => source.write(lines.join('\r\n'), done));
            info[kind + 'Seal'] = [];
            for (let trial = 0; trial < 10; trial++) {
              const before = now();
              const cells = capture.snapshot();
              info[kind + 'Seal'].push(now() - before);
              if (!cells.lines.at(cells.lines.length - 1).includes(kind + n + 'END')) throw Error('Incomplete capture');
            }
            capture.dispose();
            source.dispose();
          }
          time(lines, 'join', 'join');
          page.cells = { lines, first: 0 };
          page.top = undefined;
          if (kind === 'mixed') {
            lines[count - 4] = '## Results';
            const content = { id: 'heading' + n, kind: 'agent_message', text: '## Results' };
            page.content.receipts.set(content.id, { key: content.id, guards: [], start: count - 4, end: count - 3, content });
          }
        }
        for (let pass = 0; pass < 5; pass++) {
          click(1);
          await frame();
          pages.trimHistory();
          for (const n of [2, 3, 4, 5]) await measure(kind, n, n < 4 ? 'first' : 'sequential');
          await measure(kind, 2, 'eviction');
          await measure(kind, 3, 'sequential');
          await measure(kind, 4, 'sequential');
          await measure(kind, 2, 'eviction');
          await measure(kind, 3, 'sequential');
        }
        for (let i = 0; i < 16; i++) await measure(kind, 2 + i % 2, 'repeat');
        info[kind] = memory();
        if (kind !== 'mixed') {
          pages.viewer.terminal.scrollToTop();
          await frame();
          await frame();
          const firstRow = () => document.querySelector('.work-page-output .xterm-rows')?.firstElementChild;
          const top = firstRow()?.textContent;
          if (!top || pages.viewer.terminal.buffer.normal.viewportY) throw Error('Missing top ' + kind);
          click(4);
          await frame();
          click(5);
          await frame();
          click(3);
          const limit = now() + 5000;
          while (pages.index !== 2 || !pages.viewer?.ready || firstRow()?.textContent !== top
            || !firstRow()?.checkVisibility({ visibilityProperty: true })) {
            if (now() > limit) throw Error('Lost position ' + kind);
            await frame();
          }
          if (pages.viewer.terminal.buffer.normal.viewportY) throw Error('Wrong viewport');
          pages.viewer.logViewport.jumpToLatest();
          await frame();
          await frame();
        }
        for (let i = 0; i < 5; i++) await measure(kind, 2, 'rapid');
        if (kind !== 'styled') continue;
        info.liveLag = [];
        info.backgroundLag = [];
        const timer = setInterval(() => {
          const data = 'pulse ' + ++pulses + '\r\n';
          const sent = now();
          terminal.write(data, () => info.liveLag.push(now() - sent));
          background.terminal.write(data, () => info.backgroundLag.push(now() - sent));
        }, 20);
        try {
          for (let i = 0; i < 6; i++) {
            await measure(kind, 4, 'busyMiss');
            await measure(kind, 2, 'busy');
            await measure(kind, 3, 'burst');
          }
        } finally { clearInterval(timer); }
        info.busy = memory();
        info.pulses = pulses;
      }
      window.navLive = true;
      const deadline = now() + 10000;
      while (now() < deadline) {
        await measure('mixed', 2, 'busy');
        await measure('mixed', 3, 'burst');
        const buffer = terminal.buffer.normal;
        if (Array.from({ length: terminal.rows }, (_, i) =>
          buffer.getLine(buffer.baseY + i)?.translateToString(true)).join('').includes('visible_progress step 11')) break;
      }
      click(1);
      await frame();
      await frame();
      info.live = document.querySelector('.terminal-host .xterm-rows').innerText.includes('visible_progress step 11');
      pages.delete(1, false);
      await frame();
      info.deleted = memory();
      pages.setCapacity(1);
      await frame();
      info.evicted = memory();
      info.remaining = pages.count;
    }
    run().then(() => window.navDone = 'ok', error => window.navDone = String(error));
  });
  await hub.wait(() => browser.execute(() => !!(window.navDone || window.navLive)), 'Measurement timeout', 90000);
  await signal('visible_progress');
  await hub.wait(() => browser.execute(() => !!window.navDone), 'Live navigation timeout', 30000);
  const result = await browser.execute(() => ({ samples: window.navSamples, info: window.navInfo, done: window.navDone }));
  function distribution(values) {
    values.sort((a, b) => a - b);
    const at = p => +values[Math.ceil(values.length * p) - 1]?.toFixed(1);
    return [at(.5), at(.95)];
  }
  for (const key of Object.keys(result.info))
    if (/Lag$|Seal$/.test(key)) result.info[key] = distribution(result.info[key]);
  console.log('Navigation', JSON.stringify(result.info), result.done);
  for (const [group, rows] of Object.entries(Object.groupBy(result.samples, s => s.kind + '-' + s.mode))) {
    const fields = ['visible', 'content', 'parser', 'wait', 'open', 'paint', 'width', 'reset', 'join', 'prepare'];
    console.log(group, rows.length, rows.filter(s => s.interrupted).length,
      JSON.stringify(Object.fromEntries(fields.map(field => [field, distribution(rows.map(s => s[field] || 0))]))));
  }
  if (result.done !== 'ok') console.log(JSON.stringify(result.samples));
  assert.equal(result.done, 'ok');
  assert.equal(result.info.remaining, 1);
  assert.equal(result.info.evicted[2], 0);
  assert.ok(result.samples.some(s => s.mode === 'rapid' && s.interrupted));
  assert.ok(result.info.pulses > 0);
  assert.equal(result.info.live, true);
  assert.ok(!result.samples.some(sample => sample.stale));
  return result;
}
