import { chooseQuick } from './quick-settings-actions.mjs';
import { PNG } from 'pngjs';
import { chooseAppPreference, openAppEntry, appItem } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, createWork as create } from './runner-test-setup.mjs';

useRunnerTestSettings();

const ansi = [
  ...Array.from({ length: 8 }, (_, i) => [String(30 + i), `Standard${i}`]),
  ...Array.from({ length: 8 }, (_, i) => [String(90 + i), `Bright${i}`]),
  ['38;5;16', 'IndexedBlack'], ['38;5;231', 'IndexedWhite'],
  ['38;2;16;17;18', 'RgbDark'], ['38;2;250;249;248', 'RgbLight'],
];

const swatches = ansi.map(([code, label]) => `\x1b[${code}m${label}\x1b[0m`);

// Share a row for the RGB swatches so the 24-row fixture can show its startup line too.
const terminalSample = ['Ordinary', '한국어 English', ...swatches.slice(0, -2), swatches.slice(-2).join(' '),
  '\x1b[1;32mSuccess\x1b[0m \x1b[1;33mWarning\x1b[0m \x1b[1;31mError\x1b[0m'].join('\r\n');

async function exerciseCoordinatedFits(page, expect) {
  const paused = '• Task 411 · Paused (12s)';
  await page.evaluate(paused => {
    const fixture = window.__geometry;
    fixture.respond = async (op, request, accepted, emit) => {
      if (op === 'prepare') {
        if (fixture.mode === 'unavailable') return { status: 'rejected', code: 'TERMINAL_GEOMETRY_PRECONDITION' };
        fixture.target = request;
        fixture.applyCalls = 0;
        fixture.readbacks = 0;
        const transition = (++fixture.count).toString(16).padStart(32, '0');
        await new Promise(resolve => {
          fixture.markerParsed = () => {
            fixture.markerParsed = undefined;
            resolve();
          };
          emit((fixture.retirement ?? '') + '\x1b]6973;' + transition + '\x1b\\');
          fixture.retirement = '';
        });
        return accepted('preparing', { transition });
      }
      if (op === 'apply') {
        if (++fixture.applyCalls <= (fixture.mode === 'burst' ? 2 : 1)) {
          return { status: 'rejected', code: 'TERMINAL_GEOMETRY_NOT_READY' };
        }
        fixture.submittedAt = performance.now();
        const native_resize = fixture.mode === 'rejected' ? 'not_started' : 'submitted';
        return accepted('applying', { native_resize, remaining_ms: fixture.mode === 'expiry' ? 200 : 4000 });
      }
      if (op === 'status') {
        fixture.readbacks++;
        if (fixture.mode === 'expiry' || fixture.readbacks === 1
          || (fixture.mode === 'fit' && performance.now() - fixture.submittedAt < 1250)) {
          return accepted('applying', { native_columns: null, native_rows: null });
        }
        const dimensions = { native_columns: fixture.target.columns, native_rows: fixture.target.rows };
        if (fixture.mode === 'unconfirmed')
          return accepted('unconfirmed', { ...dimensions, native_resize_settled: fixture.allowRecovery });
        return accepted('applying', { ...dimensions, native_resize_settled: true });
      }
      if (op === 'finish') {
        if (fixture.mode === 'recover') {
          fixture.mode = 'unconfirmed';
          emit('Durable while suspended\r\n');
          return { status: 'rejected', code: 'TERMINAL_GEOMETRY_TRANSITION_INACTIVE' };
        }
        emit((fixture.mode === 'burst' ? 'After resize burst' : 'Queued publication') + '\r\n'
          + (fixture.mode === 'fit' ? 'Activity\r\n' + paused : ''));
        return accepted('finished');
      }
      if (op === 'recover') {
        const fitting = request.rows === fixture.target.rows && request.columns === fixture.target.columns;
        if (!fixture.allowRecovery || !fitting) return { status: 'rejected' };
        emit('Activity\r\n' + paused);
        return accepted('recovered');
      }
      if (op === 'cancel') {
        emit('Cancelled publication\r\nActivity\r\n' + paused);
        return accepted('cancelled');
      }
    };
    fixture.host.style.width = '460px';
  }, paused);
  const trace = () => page.evaluate(() => window.__geometry.trace);
  const measured = await page.evaluate(() => window.__geometry.session.presentation.measuredGeometry());
  await expect.poll(async () => (await trace()).some(entry => entry.op === 'prepare'
    && entry.request.columns === measured.cols && entry.request.rows === measured.rows)).toBe(true);
  const deferred = (await trace()).filter(entry => entry.op !== 'ack');
  expect(deferred.every(entry => entry.op === 'prepare' && entry.cols === entry.request.old_columns)).toBe(true);
  expect(await page.evaluate(() => window.__geometry.session.terminal.cols)).toBe(deferred.at(-1).cols);
  await page.evaluate(async paused => {
    const fixture = window.__geometry;
    const bridge = window.__nativeFixture;
    const parsed = new Promise(resolve => { fixture.markerParsed = resolve; });
    const history = Array.from({ length: fixture.session.terminal.rows + 2 },
      (_, row) => 'prior scrollback row ' + row + '\r\n').join('');
    // Replay the old-size retirement footprint from the Runner writer's wide-character case.
    bridge.emit('pty-1', '\r\n' + history + 'history-0\r\nhistory-1\r\nhistory-2\r\n'
      + 'Activity\r\n' + 'x'.repeat(39) + '界' + 'y'.repeat(40) + '\r\n' + paused + '\x1b[1A\r\x1b[79C');
    await parsed;
    fixture.markerParsed = undefined;
    fixture.retirement = '\x1b[?25l\x1b[1A\r\x1b[2K\r\x1b[1B\x1b[2K\r\x1b[1B\x1b[2K\x1b[2A';
    fixture.trace.length = 0;
    fixture.mode = 'fit';
    bridge.sessions.get('pty-1').control.observationSerial++;
    await bridge.publish('pty-1');
  }, paused);
  await expect.poll(async () => (await trace()).find(item => item.op === 'finish')?.op).toBe('finish');
  const ordered = await trace();
  const finish = ordered.findIndex(entry => entry.op === 'finish');
  const apply = ordered.findIndex(entry => entry.op === 'apply');
  expect(ordered.findIndex(entry => entry.op === 'ack')).toBeLessThan(apply);
  expect(ordered.slice(0, finish).every(entry => entry.cols === ordered[0].cols)).toBe(true);
  expect(ordered[finish].cols).toBe(ordered[0].request.columns);
  expect(ordered[finish].request.transition).toBe(ordered[apply].request.transition);
  expect(ordered.filter(entry => entry.op === 'prepare')).toHaveLength(1);
  expect(ordered.filter(entry => entry.op === 'apply')).toHaveLength(2);
  expect(ordered.filter(entry => entry.op === 'status').length).toBeGreaterThan(4);
  expect(ordered.filter(entry => ['cancel', 'recover'].includes(entry.op))).toHaveLength(0);
  expect(await page.evaluate(() => window.__geometry.session.geometry.suspension)).toBeUndefined();
  const rows = page.locator('.xterm-rows');
  await expect(rows).toContainText('Activity');
  await expect(rows).toContainText(paused);

  const width = (width, mode) => page.evaluate(({ width, mode }) => {
    const fixture = window.__geometry;
    fixture.trace.length = 0;
    fixture.mode = mode;
    fixture.host.style.width = width + 'px';
  }, { width, mode });
  const exactMargin = await page.evaluate(async () => {
    const fixture = window.__geometry;
    const parsed = new Promise(resolve => { fixture.markerParsed = resolve; });
    window.__nativeFixture.emit('pty-1', '\r\x1b[2K\x1b[1A\x1b[2Kmargin-history\r\nActivity\r\n' + 'x'.repeat(40)
      + '\r\nmargin footer\x1b[1A\r\x1b[40C');
    await parsed;
    fixture.markerParsed = undefined;
    fixture.retirement = '\x1b[?25l\x1b[1A\r\x1b[2K\r\x1b[1B\x1b[2K\r\x1b[1B\x1b[2K\x1b[2A';
    return Math.ceil(fixture.session.terminal._core._renderService.dimensions.css.cell.width * 40 + 15);
  });
  await width(exactMargin, 'confirmed-fit');
  await expect.poll(async () => (await trace()).find(item => item.op === 'finish')?.cols).toBe(40);
  await expect.poll(async () => (await trace()).at(-1)?.op).toBe('ack');
  await width(500, 'rejected');
  await expect.poll(async () => (await trace()).filter(item => item.op === 'cancel')).toHaveLength(1);
  expect((await trace()).some(item => item.op === 'finish')).toBe(false);
  expect((await trace()).at(-1).cols).toBe(40);
  await expect(rows).toContainText(paused);

  await page.evaluate(async () => {
    const { __geometry: fixture, __nativeFixture: bridge } = window;
    fixture.trace.length = 0;
    fixture.mode = 'recover';
    fixture.retirement = '\r\x1b[2K\x1b[1A\x1b[2K';
    fixture.host.style.width = '520px';
    bridge.sessions.get('pty-1').control.terminalGeometryRecoverySupported = true;
    await bridge.publish('pty-1');
  });
  await expect(rows).toContainText('Durable while suspended');
  await expect.poll(async () => (await trace()).filter(item => item.op === 'status').length).toBeGreaterThan(2);
  expect((await trace()).filter(item => item.op === 'recover')).toHaveLength(0);
  await expect.poll(() => page.evaluate(() => window.__geometry.session.geometry.fitting)).toBe(false);
  await page.evaluate(() => {
    const fixture = window.__geometry;
    fixture.allowRecovery = true;
    // A new observation is unnecessary. Resize the host by a fraction of
    // one cell without changing the current terminal dimensions.
    fixture.host.style.width = '520.25px';
  });
  await expect(rows).toContainText(paused);
  const recovered = await trace();
  const receipt = recovered.find(item => item.op === 'recover');
  expect(receipt.request.transition).toBe(recovered.find(item => item.op === 'apply').request.transition);
  expect(receipt.cols).toBe(receipt.request.columns);
  expect(recovered.filter(item => item.op === 'prepare')).toHaveLength(1);

  const selected = await page.evaluate(async () => {
    const fixture = window.__geometry;
    const { terminal } = fixture.session;
    const buffer = terminal.buffer.active;
    const row = Array.from({ length: buffer.length }, (_, i) => i)
      .find(i => buffer.getLine(i)?.translateToString(true).startsWith('history-0'));
    terminal.select(0, row, 'history-0'.length);
    const selection = terminal.getSelection();
    fixture.mode = 'burst';
    fixture.retirement = '\r\x1b[2K\x1b[1A\x1b[2K';
    fixture.trace.length = 0;
    for (const width of [540, 560, 580]) {
      fixture.host.style.width = width + 'px';
      fixture.host.style.height = (width - 160) + 'px';
      await new Promise(requestAnimationFrame);
    }
    return selection;
  });
  await expect.poll(async () => (await trace()).some(item => item.op === 'finish')).toBe(true);
  const burst = (await trace()).filter(item => item.op !== 'ack');
  expect(burst.filter(item => item.op === 'prepare')).toHaveLength(1);
  expect(burst.filter(item => item.op === 'apply')).toHaveLength(3);
  expect(burst.filter(item => item.op === 'status')).toHaveLength(2);
  expect(selected).not.toBe('');
  expect(await page.evaluate(() => window.__geometry.session.terminal.getSelection())).toBe(selected);
  await page.waitForTimeout(300);
  expect((await trace()).filter(item => item.op !== 'ack')).toEqual(burst);

  await page.evaluate(async () => {
    const { __geometry: fixture, __nativeFixture: bridge } = window;
    fixture.trace.length = 0;
    fixture.mode = 'expiry';
    fixture.host.style.width = '600px';
    bridge.sessions.get('pty-1').control.terminalGeometryRecoverySupported = false;
    await bridge.publish('pty-1');
  });
  const recoveredColumns = burst.find(item => item.op === 'finish').cols;
  await expect.poll(() => page.evaluate(async () => {
    const { tr } = await import('/src/hub/i18n.ts');
    return window.__geometry.session.presentation.notifications.entries.map(message => tr(message.text));
  })).toContain('Terminal resizing is paused. Some live output may be out of view.\nnative-readback');
  const uncertain = await trace();
  const readbacks = uncertain.filter(item => item.op === 'status');
  expect(readbacks.every(item => item.cols === recoveredColumns)).toBe(true);
  expect(readbacks.length).toBeGreaterThan(0);
  expect(uncertain.some(item => item.op === 'finish')).toBe(false);
  await expect(rows).not.toContainText(paused);
  await width(650, 'fit');
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', 'Output after expiry\r\n'));
  await expect.poll(async () => (await trace()).map(item => item.op)).toEqual(['ack']);
  const { lines, baseY } = await page.evaluate(() => {
    const buffer = window.__geometry.session.terminal.buffer.active;
    return { baseY: buffer.baseY,
      lines: Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).join('\n') };
  });
  expect(baseY).toBeGreaterThan(0);
  expect(lines.split('\n').filter(line => line === 'prior scrollback row 0')).toHaveLength(1);
  for (const text of ['history-0', 'history-1', 'history-2', 'margin-history', 'Cancelled publication',
    'After resize burst', 'Output after expiry'])
    expect(lines.split(text)).toHaveLength(2);
  expect(lines.split('Queued publication')).toHaveLength(3);
  expect(lines).not.toContain(paused);
  expect(lines).not.toContain('margin footer');
}

function luminance(rgb) {
  return rgb.map(value => {
    const srgb = value / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  }).reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0);
}

function contrast(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

test('Runner terminal preserves launch and queued output geometry across attachment', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' }));
  await transport(page, undefined, { work: true, auto: true });
  await page.goto('/');
  const startup = await page.evaluate(async () => {
    const { RunnerSession } = await import('/src/hub/RunnerSession.ts');
    const session = new RunnerSession({ installationRoot: '/fixture/install' }, () => {});
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed; width:800px; height:400px;';
    document.body.append(host);
    const fixture = { session, host, detach: session.attach(host), order: [] };
    window.__terminalGeometry = fixture;
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const opening = new Promise(resolve => { fixture.release = resolve; });
    native.invoke = async (command, args) => {
      if (command === 'pty_ack' || command === 'pty_resize')
        fixture.order.push({ ...args, command, parserCols: session.terminal.cols, parserRows: session.terminal.rows });
      if (command === 'pty_resize' && fixture.resizeOutput) {
        window.__nativeFixture.emit('pty-1', fixture.resizeOutput);
        fixture.resizeOutput = undefined;
        await new Promise(resolve => { fixture.releaseResize = resolve; });
      }
      if (command === 'pty_resize' && fixture.rejectResize) {
        fixture.rejectResize = false;
        throw new Error('Native resize rejected');
      }
      const result = await invoke(command, args);
      if (command === 'pty_open') { fixture.request = args.request; await opening; }
      return result;
    };
    fixture.launched = session.open('/fixture/install');
    host.style.width = '460px';
    return [session.terminal.cols, session.terminal.rows];
  });
  const snapshot = () => page.evaluate(() => {
    const { session, order, request } = window.__terminalGeometry;
    return { order, request, size: [session.terminal.cols, session.terminal.rows] };
  });
  await expect.poll(async () => (await snapshot()).order[0]?.command).toBe('pty_ack');
  expect(await snapshot()).toMatchObject({ request: { cols: startup[0], rows: startup[1] }, size: startup });
  await page.evaluate(async () => {
    const fixture = window.__terminalGeometry;
    fixture.release();
    await fixture.launched;
  });
  await expect.poll(async () => (await snapshot()).size[0]).toBeLessThan(startup[0]);
  const detachedSize = (await snapshot()).size;
  await page.evaluate(() => {
    const { host, detach } = window.__terminalGeometry;
    detach();
    host.style.width = '640px';
  });
  expect((await snapshot()).size).toEqual(detachedSize);
  await page.evaluate(() => {
    const fixture = window.__terminalGeometry;
    fixture.order.length = 0;
    window.__nativeFixture.emit('pty-1', 'old geometry\r\n');
    fixture.detach = fixture.session.attach(fixture.host);
  });
  await expect.poll(async () => (await snapshot()).order.map(({ command }) => command))
    .toEqual(['pty_ack', 'pty_resize']);
  expect((await snapshot()).order[0].parserCols).toBe(detachedSize[0]);
  const attached = await snapshot();
  expect(attached.order[1].parserCols).toBe(detachedSize[0]);
  await expect.poll(async () => (await snapshot()).size).toEqual([attached.order[1].cols, attached.order[1].rows]);

  const confirmed = (await snapshot()).size;
  await page.evaluate(() => {
    const fixture = window.__terminalGeometry;
    fixture.rejectResize = true;
    fixture.order.length = 0;
    fixture.host.style.width = '520px';
  });
  await expect.poll(() => page.evaluate(() => window.__terminalGeometry.session.view.detail))
    .toContain('Native resize rejected');
  expect(await snapshot()).toMatchObject({ size: confirmed, order: [{ command: 'pty_resize' }] });

  await page.evaluate(() => { window.__terminalGeometry.host.style.width = '560px'; });
  await expect.poll(async () => {
    const { order, size } = await snapshot();
    return order.length === 2 && size[0] === order[1].cols && size[1] === order[1].rows;
  }).toBe(true);
  const tall = await page.evaluate(async () => {
    const fixture = window.__terminalGeometry;
    const { session: { terminal }, host } = fixture;
    const text = Array.from({ length: terminal.rows + 5 }, (_, n) => `Committed ${n}\r\n`).join('');
    await new Promise(resolve => terminal.write(text, resolve));
    fixture.order.length = 0;
    fixture.resizeOutput = 'Direct VT while height request is pending\r\n';
    host.style.height = '200px';
    return terminal.rows;
  });
  await expect.poll(async () => (await snapshot()).order[1]?.command).toBe('pty_ack');
  expect((await snapshot()).order[1].parserRows).toBe(tall);
  await page.evaluate(() => window.__terminalGeometry.releaseResize());
  await expect.poll(async () => {
    const { order, size } = await snapshot();
    return size[1] === order[0].rows && size[1] < tall;
  }).toBe(true);
  const scrollback = () => page.evaluate(() => window.__terminalGeometry.session.terminal.buffer.active.baseY);
  const narrowBase = await scrollback();
  expect(narrowBase).toBeGreaterThan(0);
  await page.evaluate(() => { window.__terminalGeometry.host.style.height = '400px'; });
  await expect.poll(async () => (await snapshot()).size[1]).toBe(tall);
  expect(await scrollback()).toBeGreaterThan(0);

  await page.evaluate(() => {
    const fixture = window.__terminalGeometry;
    fixture.order.length = 0;
    fixture.resizeOutput = 'Direct VT while width request is pending\r\n';
    fixture.host.style.width = '480px';
  });
  await expect.poll(async () => (await snapshot()).order[1]?.command).toBe('pty_ack');
  const pending = await snapshot();
  expect(pending.order[1].parserCols).toBe(pending.size[0]);
  await page.evaluate(() => window.__terminalGeometry.releaseResize());
  await expect.poll(async () => {
    const { order, size } = await snapshot();
    return size[0] === order[0].cols && size[0] < pending.size[0];
  }).toBe(true);
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', 'Direct VT after width fit\r\n'));
  await expect.poll(async () => {
    const { order, size } = await snapshot();
    return order[2]?.command === 'pty_ack' && order[2].parserCols === size[0];
  }).toBe(true);
  await page.evaluate(() => window.__terminalGeometry.session.dispose());
});

test('Windows geometry waits for marker batch and settles only verified fits', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows' }));
  await transport(page, undefined, { work: true, auto: true });
  await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerSession } = await import('/src/hub/RunnerSession.ts');
    const session = new RunnerSession({ id: 'geometry-tab', name: 'Geometry', createdOrder: 1,
      installationRoot: '/fixture/install', launchOnOpen: true }, () => {});
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed; width:800px; height:400px;';
    document.body.append(host);
    session.attach(host);
    const fixture = window.__geometry = { host, session, trace: [], mode: 'unavailable', count: 0,
      respond: () => ({ status: 'rejected', code: 'TERMINAL_GEOMETRY_PRECONDITION' }) };
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const accepted = (transition_phase, fields) => ({ status: 'accepted', transition_phase, ...fields });
    const emit = text => window.__nativeFixture.emit('pty-1', text);
    native.invoke = async (command, args) => {
      const { terminal } = session;
      if (command === 'pty_ack') {
        fixture.trace.push({ op: 'ack', cols: terminal.cols });
        fixture.markerParsed?.();
      }
      if (command === 'pty_resize') throw new Error('Unexpected uncoordinated Windows resize');
      if (command !== 'runner_terminal_geometry') return invoke(command, args);
      const request = args.request;
      const op = request.operation.split('.')[1];
      fixture.trace.push({ op, cols: terminal.cols, request });
      return fixture.respond(op, request, accepted, emit);
    };
    await session.open('/fixture/install');
    const control = window.__nativeFixture.sessions.get('pty-1').control;
    Object.assign(control, { terminalGeometrySupported: true, presentationGeneration: 1, observationSerial: 1 });
    await window.__nativeFixture.publish('pty-1');
  });
  await exerciseCoordinatedFits(page, expect);
});

test('Runner terminal theme viewport', async ({ page }, info) => {
  await transport(page, undefined, { work: true, auto: true });
  await page.addInitScript(sample => {
    if (!sessionStorage.getItem('terminal-theme-legacy')) {
      localStorage.setItem('agent-runner-hub.preferences.v1',
        JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {} }));
      sessionStorage.setItem('terminal-theme-legacy', 'true');
    }
    const native = window.__TAURI_INTERNALS__, original = native.invoke;
    native.invoke = async (command, args) => {
      const result = await original(command, args);
      if (command === 'pty_open') window.__nativeFixture.emit(result, sample + '\r\n');
      return result;
    };
  }, terminalSample);
  await configure(page);
  await create(page);
  const host = page.locator('.terminal-host');
  const rows = host.locator('.xterm-rows');
  const choose = async (submenu, value) => {
    await chooseAppPreference(page, 'view', submenu, value);
    await page.keyboard.press('Escape');
  };
  await openAppEntry(page, 'view', 'terminal-theme');
  await expect(appItem(page, 'follow')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  for (const theme of ['light', 'black']) {
    await choose('theme', theme);
    await expect(rows).toContainText('한국어 English');
    const background = theme === 'light' ? [255, 255, 255] : [17, 18, 20];
    await expect(host.locator('.xterm-viewport')).toHaveCSS('background-color', `rgb(${background.join(', ')})`);
    const labels = ['Ordinary', ...ansi.map(([, label]) => label), 'Success', 'Warning', 'Error'];
    const colors = await rows.locator('span').evaluateAll((spans, labels) => Object.fromEntries(labels.map(label => {
      const span = spans.find(node => node.textContent.includes(label));
      return [label, span ? getComputedStyle(span).color.match(/\d+/g).map(Number) : null];
    })), labels);
    for (const label of labels) {
      expect(colors[label], label).not.toBeNull();
      expect(contrast(colors[label], background), label).toBeGreaterThanOrEqual(4.5);
    }
    expect(new Set(['Success', 'Warning', 'Error'].map(label => colors[label].join(','))).size).toBe(3);
    const screenshot = await host.screenshot();
    const png = PNG.sync.read(screenshot);
    const pixel = (x, y) => [...png.data.subarray(4 * (y * png.width + x), 4 * (y * png.width + x) + 3)];
    expect(pixel(8, png.height - 1)).toEqual(background);
    expect(pixel(png.width - 2, png.height - 1)).toEqual(background);
    await info.attach(`runner-terminal-${theme}`, { body: screenshot, contentType: 'image/png' });
  }
  const start = await rows.getByText('Ordinary', { exact: true }).boundingBox();
  const end = await rows.getByText('Standard1', { exact: true }).boundingBox();
  const clip = { x: start.x, y: start.y, width: 150, height: end.y + end.height - start.y };
  const unselected = await page.screenshot({ clip, scale: 'css' });
  await page.mouse.move(start.x + 1, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width, end.y + end.height / 2, { steps: 12 });
  await page.mouse.up();
  const highlight = host.locator('.xterm-selection > div').first();
  const expectReadable = async name => {
    await expect(highlight).toBeVisible();
    const selection = await highlight.evaluate(node => getComputedStyle(node).backgroundColor.match(/\d+/g).map(Number));
    const body = await page.screenshot({ clip, scale: 'css' });
    await info.attach(name, { body, contentType: 'image/png' });
    const { data, width } = PNG.sync.read(body);
    for (let row = 0; row < 4; row++) {
      // Sample inside the selected words, excluding the unselected tail of the last row.
      const top = Math.round(row * start.height);
      const rgb = (x, y) => [...data.subarray(4 * (y * width + x), 4 * (y * width + x) + 3)];
      const background = rgb(2, top + 1);
      expect(background).toEqual(selection);
      let ink = 0;
      for (let y = top + 2; y < top + start.height - 1; y++) {
        for (let x = 1; x < start.width - 1; x++) {
          if (contrast(rgb(x, y), background) > 3) ink++;
        }
      }
      expect(ink, name + ' row ' + row).toBeGreaterThan(20);
    }
  };
  await expectReadable('black-selected');
  await page.locator('textarea[data-instruction]').focus();
  await expectReadable('black-inactive');
  await choose('terminal-theme', 'light');
  await expectReadable('light-selected');
  await choose('terminal-theme', 'follow');
  await page.mouse.click(start.x + 1, start.y + start.height / 2);
  await expect(highlight).toBeHidden();
  expect((await page.screenshot({ clip, scale: 'css' })).equals(unselected)).toBe(true);

  const terminal = await host.locator('.xterm').elementHandle();
  const firstTab = page.locator('.runner-row.active .nav-row');
  const firstName = await firstTab.innerText();
  await rows.getByText('Ordinary', { exact: true }).dblclick({ force: true });
  await expect(host.locator('.xterm-selection > div').first()).toBeVisible();
  await choose('terminal-theme', 'light');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  await expect(host.locator('.xterm-viewport')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  expect(await terminal.evaluate(node => node === document.querySelector('.terminal-host .xterm'))).toBe(true);
  const copied = await host.locator('.xterm-helper-textarea').evaluate(element => {
    const clipboardData = new DataTransfer();
    element.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, clipboardData }));
    return clipboardData.getData('text/plain');
  });
  expect(copied).toBe('Ordinary');
  await choose('theme', 'light');
  await choose('terminal-theme', 'dark');
  await choose('theme', 'black');
  await choose('theme', 'light');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'light');
  await expect(host.locator('.xterm-viewport')).toHaveCSS('background-color', 'rgb(17, 18, 20)');
  await page.evaluate(() => {
    const fixture = window.__nativeFixture;
    for (const id of fixture.sessions.keys())
      fixture.emit(id, Array.from({ length: 70 }, (_, i) => `scroll line ${i}\r\n`).join(''));
  });
  await expect(rows).toContainText('scroll line 69');
  await host.hover();
  const track = host.locator('.xterm-scrollable-element > .scrollbar.vertical');
  const slider = track.locator('.slider');
  await expect(slider).toBeVisible();
  await expect(slider).toHaveCSS('background-color', 'rgb(104, 116, 135)');
  await page.mouse.wheel(0, -120);
  await expect(rows).not.toContainText('scroll line 69');
  const scrollToTop = async () => {
    await host.hover();
    const thumb = await slider.boundingBox();
    const rail = await track.boundingBox();
    const x = thumb.x + thumb.width / 2;
    await page.mouse.move(x, thumb.y + thumb.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, rail.y, { steps: 5 });
    await page.mouse.up();
  };
  await scrollToTop();
  await expect(rows).toContainText('Ordinary');
  await choose('terminal-theme', 'light');
  await expect(rows).toContainText('Ordinary');
  await expect(slider).toHaveCSS('background-color', 'rgb(137, 149, 165)');

  await create(page);
  await expect(host.locator('.xterm-viewport')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await choose('terminal-theme', 'dark');
  const tabs = page.locator('.runner-row .nav-row');
  await tabs.filter({ hasText: firstName }).click();
  await scrollToTop();
  await expect(rows).toContainText('Ordinary');
  await expect(host.locator('.xterm-viewport')).toHaveCSS('background-color', 'rgb(17, 18, 20)');
  expect(await terminal.evaluate(node => node === document.querySelector('.terminal-host .xterm'))).toBe(true);
  await page.reload();
  await expect(tabs).toHaveCount(2);
  await tabs.filter({ hasText: firstName }).click();
  await expect(rows).toContainText('Ordinary');
  await expect(host.locator('.xterm-viewport')).toHaveCSS('background-color', 'rgb(17, 18, 20)');
  await openAppEntry(page, 'view', 'terminal-theme');
  await expect(appItem(page, 'dark')).toHaveAttribute('aria-checked', 'true');
  await appItem(page, 'follow').click();
  await expect(host.locator('.xterm-viewport')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
});

for (const capability of [true, false, undefined]) test(`Original PTY output with semantic capability ${capability}`, async ({ page }, info) => {
  await transport(page, undefined, { work: true, auto: true });
  await page.addInitScript(capability => {
    const native = window.__TAURI_INTERNALS__, original = native.invoke;
    window.__presentationRequests = [];
    native.invoke = async (command, args) => {
      if (command === 'runner_presentation') { window.__presentationRequests.push(args); throw Error('obsolete subscription'); }
      const result = await original(command, args);
      if (command === 'runner_observe') result.presentationSupported = capability;
      if (command === 'pty_open') window.__nativeFixture.emit(result,
        '\r\nRunner prompt >\r\n\x1b[31mRunner error\x1b[0m\r\n\x1b[?9001$p\x1b[5n');
      return result;
    };
  }, capability);
  await configure(page); await create(page);
  await expect(page.locator('.terminal-host')).toBeVisible();
  await expect(page.locator('.xterm-rows')).toContainText('Runner prompt >');
  await expect(page.locator('.xterm-rows')).toContainText('Runner error');
  await expect(page.locator('.runner-semantic')).toHaveCount(0);
  await expect(page.locator('.presentation-limitation')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.length)).toBeGreaterThan(0);
  const before = await page.evaluate(() => window.__nativeFixture.writes);
  await page.locator('.xterm-helper-textarea').press('x');
  await page.locator('.xterm-helper-textarea').press('Enter');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual(before);
  expect(await page.evaluate(() => window.__presentationRequests)).toEqual([]);
  await info.attach('pty-visible', { body: await page.screenshot(), contentType: 'image/png' });
});

for (const single of [false, true]) for (const long of [false, true]) test(`Original PTY submitted text Runner-owned Single Entry ${single} long ${long}`, async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true });
  await page.addInitScript(() => {
    const native = window.__TAURI_INTERNALS__, original = native.invoke;
    native.invoke = async (command, args) => {
      const result = await original(command, args);
      if (command === 'runner_observe') result.presentationSupported = true;
      if (command === 'runner_feature' && args.request.request?.operation === 'work.submit')
        window.__nativeFixture.emit(args.id, '\r\n' + args.request.request.instruction.replaceAll('\n', '\r\n') + '\r\n');
      return result;
    };
  });
  await configure(page); if (!single) await create(page);
  if (!single) await chooseQuick(page, 'Run Mode', 'Task Run');
  const input = page.locator('textarea[data-instruction]');
  await expect(input).toBeEnabled();
  const draft = '원본 submitted instruction\n' + (long ? '한국어 English multiline\n'.repeat(12) : '') + 'English multiline 끝';
  await input.fill(draft); await input.press('Enter');
  await expect(page.locator('.xterm-rows')).toContainText('원본 submitted instruction');
  await expect(page.locator('.xterm-rows')).toContainText('English multiline 끝');
  await expect(input).toHaveValue('', { timeout: 35000 });
  expect((await page.locator('.xterm-rows').innerText()).match(/원본 submitted instruction/g)).toHaveLength(1);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.requests)
    .filter(r => r.operation === 'work.submit').length)).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
});
