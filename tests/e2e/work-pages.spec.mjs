import { test, expect, transport, configure, create, activePty, useRunnerTestSettings } from './runner-test-setup.mjs';

useRunnerTestSettings();

async function setup(page, mounted = false) {
  const workHistory = mounted ? Array.from({ length: 6 }, (_, i) => ({
    observation_id: 'terminal:' + (i + 1), origin: 'terminal', submission_request_id: null, run_mode: 'task-run',
    work_id: { kind: 'task', id: String(i + 1) }, execution_id: String(i + 1), event_id: i + 1, started_event_id: i + 1,
    admission: 'admitted', terminal: true, state: 'succeeded', outcome: 'succeeded', owner: 'task', owner_revision: 1, code: '',
  })) : [];
  await transport(page, undefined, { auto: true, work: true, workHistory });
  if (mounted) { await configure(page); await create(page); }
  else await page.goto('/');
  await page.evaluate(async pty => {
    const { RunnerTerminalPresentation } = await import('/src/hub/RunnerTerminalPresentation.ts');
    const presentation = new RunnerTerminalPresentation();
    const { pages, terminal } = presentation;
    terminal.resize(60, 10);
    const stream = { streamId: '1'.repeat(32), workspace: '/verified' };
    const events = [], requests = [], attempts = [];
    const control = { sessionId: 'fixture', snapshot: { state: 'ready', presentationSupported: true,
      presentationGeneration: 1 }, work: { presentedAttempts: attempts } };
    const native = window.__TAURI_INTERNALS__, original = native.invoke;
    native.invoke = async (command, args) => {
      if (command !== 'runner_presentation' || args.id !== (pty ?? 'fixture')) return original(command, args);
      requests.push(args.request);
      const cursor = args.request.after_sequence;
      return { subscription_id: 'sub', stream_id: 'stream', events: events.slice(cursor), coverage: 'complete',
        next_sequence: events.length, caught_up: true };
    };
    if (pty) {
      window.__nativeFixture.sessions.get(pty).control.presentationSupported = true;
      await window.__nativeFixture.publish(pty);
    } else pages.observe(control);
    let first = true, batch = 0;
    const send = async (data, split = false) => {
      if (pty) {
        window.__nativeFixture.emit(pty, data, first ? stream : undefined);
        first = false;
        return;
      }
      const bytes = new TextEncoder().encode(data);
      for (let i = 0; i < bytes.length; i += split ? 7 : bytes.length) {
        presentation.write(bytes.slice(i, split ? i + 7 : bytes.length), () => {}, first ? stream : undefined);
        first = false;
      }
      await presentation.drained();
      while (pages.connection.reading) await new Promise(resolve => setTimeout(resolve, 1));
      if (pages.projection) await new Promise(r => pages.projection.terminal.write('', r));
    };
    const frame = (event, fields) => '\x1b]6975;' + JSON.stringify({ v: 1, stream_id: stream.streamId,
      writer_id: 'writer', event, ...fields }) + '\x1b\\';
    const bind = (id, boundary, page = { run_mode: 'task-run', repository_namespace: 'repo',
      task_number: String(id), task_workload_id: String(id) }) => {
      events.push({ type: 'work', sequence: events.length + 1, after_sequence: events.length, boundary_id: boundary, page });
      return frame('work_ready', { presentation_stream_id: 'stream', sequence: events.length });
    };
    const packet = (boundary, body, { start = true, end = true, bad = false } = {}) => {
      batch++;
      const fields = { boundary_id: boundary, index: 0, batch };
      if (end) events.push({ type: 'log', boundary: 'work_completion', presentation_id: boundary,
        sequence: events.length + 1, start_offset: 0, end_offset: 4, final_fragment: true });
      return (start ? frame('work_start', fields) : '') +
        frame('range', { index: 0, batch, placed: false, source: null, origin: 'live' }) + body + '\r\n' +
        (end ? frame('work_end', { ...fields, presentation_id: boundary }) : '') +
        frame('commit', { batch, count: 1, work_count: bad ? 0 : Number(start) + Number(end) });
    };
    const settle = (id, outcome = 'succeeded', fields = {}) => {
      attempts.push({ work: { admission: 'admitted', terminal: true, state: outcome, outcome, event_id: attempts.length + 1,
        run_mode: 'task-run', work_id: { kind: 'task', id: String(id) }, ...fields } });
      pages.observe(control);
    };
    const lines = async (term = pages.projection?.terminal ?? terminal) => {
      await new Promise(r => term.write('', r));
      const buffer = term.buffer.normal;
      return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).filter(Boolean);
    };
    window.pagesTest = { pages, terminal, requests, presentation, packet, send, bind, settle, lines, control };
  }, mounted ? await activePty(page) : undefined);
}

test('direct xterm keeps live parser state while an open interval waits for binding', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const { terminal, packet, send } = window.pagesTest;
    const host = document.body.appendChild(document.createElement('div'));
    host.id = 'direct';
    terminal.open(host);
    await send(packet('a', '\x1b[31mfirst', { end: false }));
  });
  const rows = page.locator('#direct .xterm-rows');
  await expect(rows).toContainText('first');
  const result = await page.evaluate(async () => {
    const { pages, terminal, packet, send, bind, lines } = window.pagesTest;
    const direct = !pages.displayTerminal && !pages.count;
    await send(bind(1, 'a') + packet('a', 'end', { start: false }) + 'outside\r\n'
      + bind(2, 'b') + packet('b', 'second', { end: false }));
    pages.select(1);
    const viewer = pages.projection.terminal;
    await send('\x1b[3');
    await send('2mgreen');
    const history = await lines();
    const color = term => term.buffer.normal.getLine(0).getCell(0).getFgColor();
    const red = color(viewer);
    pages.select(1);
    return { direct, history, red, continuous: pages.isContinuous, live: await lines(terminal),
      colors: [3, 4].map(y => terminal.buffer.normal.getLine(y).getCell(0).getFgColor()) };
  });
  expect(result).toEqual({ direct: true, history: ['first', 'end'], red: 1, continuous: true,
    live: ['first', 'end', 'outside', 'second', 'green'], colors: [1, 2] });
  await expect(rows).toContainText('green');
});

test('sealed cells survive eviction with no viewer until history is requested', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { terminal, pages, send, lines } = window.pagesTest;
    const { PageCells } = await import('/src/hub/runnerPageCells.ts');
    const { RunnerPageProjection } = await import('/src/hub/RunnerPageProjection.ts');
    terminal.options.scrollback = 3;
    await send('outside:');
    const cells = new PageCells(terminal, terminal.buffer.normal.cursorX);
    await send('\x1b[31mfirst\r\n' + 'row\r\n'.repeat(20) + 'end');
    cells.finish();
    const text = cells.read().text;
    cells.dispose();
    await send('\r\n' + 'next\r\n'.repeat(20));
    const direct = !pages.displayTerminal && !(await lines(terminal)).includes('first');
    const viewer = new RunnerPageProjection(terminal);
    viewer.render({}, text);
    await send('live');
    const history = await lines(viewer.terminal);
    const color = viewer.terminal.buffer.normal.getLine(0).getCell(0).getFgColor();
    viewer.terminal.dispose();
    return { direct, history, color, latest: (await lines(terminal)).at(-1) };
  });
  expect(result).toEqual({ direct: true, history: ['first', ...Array(20).fill('row'), 'end'], color: 1, latest: 'live' });
});

test('in-band erase separates styled output only at a known parser boundary', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { terminal, send, lines } = window.pagesTest;
    const erase = '\x1b[2J\x1b[3J\x1b[H';
    await send('\x1b[?2004h\x1b[31m' + 'old\r\n'.repeat(15) + 'prefix' + erase + 'new\x1b[3');
    await send('2mnext');
    const row = terminal.buffer.normal.getLine(0);
    return { output: await lines(terminal), paste: terminal.modes.bracketedPasteMode,
      colors: [row.getCell(0).getFgColor(), row.getCell(3).getFgColor()] };
  });
  expect(result).toEqual({ output: ['newnext'], paste: true, colors: [1, 2] });
});

test('writing an erase from work_start runs after the rest of the PTY write', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { terminal, pages, lines, send, packet, bind } = window.pagesTest;
    let atStart;
    const handler = terminal.parser.registerOscHandler(6975, body => {
      if (JSON.parse(body).event === 'work_start') {
        atStart = pages.count;
        terminal.write('\x1b[2J\x1b[3J\x1b[H');
      }
      return false;
    });
    await send('prior' + bind(1, 'a') + packet('a', '\x1b[31mnew', { end: false }));
    handler.dispose();
    const erased = await lines(terminal);
    await send('later');
    return { atStart, count: pages.count, erased, after: await lines(terminal),
      color: terminal.buffer.normal.getLine(0).getCell(0).getFgColor() };
  });
  expect(result).toEqual({ atStart: 0, count: 1, erased: [], after: ['later'], color: 1 });
});

test('delayed admission cannot infer a rewritten prefix from the committed xterm position', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { terminal, pages, send, packet, bind } = window.pagesTest;
    const samples = [];
    for (const [id, body] of [['a', 'new'], ['b', '\r\x1b[2Kprevnew']]) {
      await send('prev' + packet(id, body, { end: false }).slice(0, -1));
      const beforeSlash = pages.count;
      await send('\\');
      const beforeBinding = pages.count;
      await send(bind(id, id));
      const cut = pages.open.start;
      const row = terminal.buffer.normal.getLine(cut.marker.line);
      samples.push({ beforeSlash, beforeBinding, column: cut.column,
        row: row.translateToString(true), suffix: row.translateToString(true, cut.column) });
    }
    const isolated = [];
    for (const body of ['new', '\r\x1b[2Kprevnew']) {
      await send('prev\x1b[2J\x1b[3J\x1b[H' + body + '\r\n');
      isolated.push(terminal.buffer.normal.getLine(0).translateToString(true));
    }
    return { samples, isolated };
  });
  expect(result.isolated).toEqual(['new', 'prevnew']);
  expect(result.samples).toEqual([0, 1].map(count => ({ beforeSlash: count, beforeBinding: count,
    column: 4, row: 'prevnew', suffix: 'new' })));
});

test('xterm clear retains a partial row and loses continuous history and markers', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { terminal, send, lines } = window.pagesTest;
    await send('prior\r\n\x1b[31mprefix');
    const marker = terminal.registerMarker();
    terminal.clear();
    await send('next');
    return { content: await lines(), disposed: marker.isDisposed,
      color: terminal.buffer.normal.getLine(0).getCell(6).getFgColor() };
  });
  expect(result).toEqual({ content: ['prefixnext'], disposed: true, color: 1 });
});

test('resuming A after B needs disjoint intervals in one page and intact continuous output', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, lines, terminal } = window.pagesTest;
    await send(bind(1, 'a') + packet('a', 'first') + bind(2, 'b') + packet('b', 'other'));
    const viewer = pages.displayTerminal;
    await send('outside\r\n' + bind(1, 'resume') + packet('resume', 'again', { end: false }));
    const resumed = await lines();
    pages.select(0);
    await send('later\r\n');
    const other = await lines();
    pages.follow();
    return { resumed, other, followed: await lines(), count: pages.count, index: pages.index,
      reused: pages.displayTerminal === viewer, continuous: await lines(terminal) };
  });
  expect(result).toEqual({ resumed: ['first', 'again'], other: ['other'], followed: ['first', 'again', 'later'],
    count: 2, index: 1, reused: true, continuous: ['first', 'other', 'outside', 'again', 'later'] });
});

test('queued appends and mutable rows use the applied projection coordinates', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    const { terminal, lines } = window.pagesTest;
    const { RunnerPageProjection } = await import('/src/hub/RunnerPageProjection.ts');
    const { PageCells } = await import('/src/hub/runnerPageCells.ts');
    const display = new RunnerPageProjection(terminal);
    const spans = [{ start: { cells: new PageCells(terminal, 0) } }];
    const output = display.terminal;
    output.open(document.body.appendChild(document.createElement('div')));
    const rows = Array.from({ length: 50 }, (_, i) => 'row ' + i);
    await new Promise(done => terminal.write(rows.join('\r\n'), done));
    display.project(spans, spans);
    await lines(output);
    output.scrollLines(-12);
    output.select(0, 30, 3);
    const before = output.buffer.normal.viewportY;
    const base = output.buffer.normal.baseY;
    const burst = ['\r\nfirst', '\r\n' + 'x'.repeat(75), '\r\x1b[Kshort', '\r\npending', '\r\x1b[Kfinal'];
    const queued = await Promise.all(burst.map(data => new Promise(done => terminal.write(data, () => {
      done(display.project(spans, spans) && output.buffer.normal.baseY === base);
    }))));
    window.burst = { output, before, queued, wrapped: terminal.buffer.normal.getLine(52).isWrapped };
  });
  await expect.poll(() => page.evaluate(() => {
    const { output, before, queued } = window.burst;
    const buffer = output.buffer.normal;
    const lines = Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true));
    return { queued: queued.every(Boolean), shift: buffer.viewportY - before,
      selection: output.getSelection(), matchesWrap: buffer.getLine(52)?.isWrapped === window.burst.wrapped, lines };
  })).toEqual({ queued: true, shift: 0, selection: 'row', matchesWrap: true,
    lines: [...Array.from({ length: 50 }, (_, i) => 'row ' + i), 'first', 'x'.repeat(60), 'short', 'final'] });
});

test('mutable output preserves a scrolled projection and selection', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, lines } = window.pagesTest;
    await send(bind(1, 'live') + packet('live', Array.from({ length: 50 }, (_, i) => 'row ' + i).join('\r\n'), { end: false }));
    const { terminal, logViewport } = pages.projection;
    terminal.open(document.body.appendChild(document.createElement('div')));
    const frame = () => new Promise(requestAnimationFrame);
    const update = async text => { await send(text); await frame(); await lines(terminal); await frame(); };
    await update('progress 100');
    terminal.scrollLines(-12);
    await frame();
    terminal.select(0, 30, 3);
    const before = terminal.buffer.active.viewportY;
    const positions = [];
    terminal.onScroll(y => positions.push(y));
    await update('\r\x1b[Kshort');
    const after = terminal.buffer.active.viewportY;
    const selection = terminal.getSelection();
    await update('\r\nappended');
    const appended = terminal.buffer.active.viewportY;
    logViewport.jumpToLatest();
    await update('\r\nlatest');
    return { before, after, selection, appended, positions, away: logViewport.awayFromLatest(),
      tail: (await lines()).slice(-3) };
  });
  expect(result).toMatchObject({ after: result.before, appended: result.before, selection: 'row',
    away: false, tail: ['short', 'appended', 'latest'] });
});

test('wheel history in a live page stays put until composer submission', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { bind, packet, send } = window.pagesTest;
    await send(bind(7, 'wheel') + packet('wheel',
      Array.from({ length: 150 }, (_, i) => 'entry ' + i).join('\r\n'), { end: false }));
  });
  const output = page.locator('.work-page-output');
  const rows = output.locator('.xterm-rows');
  const latest = page.locator('.runner-log-latest');
  await expect(rows).toContainText('entry 149');
  await output.locator('.xterm-screen').hover();
  await page.mouse.wheel(0, -1600);
  await expect(latest).toBeVisible();
  const first = rows.locator(':scope > div').first();
  const top = await first.textContent();
  await page.evaluate(async () => {
    const { send } = window.pagesTest;
    await send('initial progress');
    await new Promise(requestAnimationFrame);
    await send('\r\x1b[Kupdated\r\nsubmitted tail\r\n');
  });
  await expect(rows).toContainText(top);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('continue the work');
  await expect(first).toHaveText(top);
  await expect(latest).toBeVisible();
  await input.press('Enter');
  await expect(latest).toHaveCount(0);
  await expect(rows).toContainText('submitted tail');
  await page.evaluate(() => window.pagesTest.send('after submit\r\n'));
  await expect(rows).toContainText('after submit');
});

test('ordered follow-ups and page transitions keep a single projection mounted', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, bind, packet, send, lines } = window.pagesTest;
    await send(bind(1, 'a') + packet('a', 'first', { end: false }));
    const display = pages.projection;
    const lost = [];
    pages.subscribe(() => { if (display !== pages.projection) lost.push(pages.index); });
    await send(bind(1, 'b') + packet('b', 'second'));
    const combined = await lines();
    await send(bind(2, 'c') + packet('c', 'third'));
    return { combined, next: await lines(), lost };
  });
  expect(result).toEqual({ combined: ['first', 'second'], next: ['third'], lost: [] });
});

test('mounted page groups, search and log navigation stay local', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { bind, packet, send } = window.pagesTest;
    for (let i = 1; i <= 7; i++) await send(bind(i, String(i)) + packet(String(i),
      ('row ' + i + '\r\n').repeat(80) + 'bottom ' + i));
  });
  const nav = page.locator('.work-pages'), output = page.locator('.work-page-output');
  await expect(nav).toHaveText('«‹12345›»');
  await expect(nav.locator('[aria-current]')).toHaveText('1');
  await nav.locator('button').last().click();
  await expect(nav).toHaveText('«‹67›»');
  await expect(output.locator('.xterm-rows')).toContainText('bottom 2');
  const row = await output.locator('.xterm-rows > div').filter({ hasText: 'row 2' }).first().boundingBox();
  await page.mouse.move(row.x + 1, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 90, row.y + row.height / 2, { steps: 8 });
  await page.mouse.up();
  const selection = await output.locator('.xterm-selection > div').first().boundingBox();
  await page.evaluate(() => document.addEventListener('dragstart', event => {
    window.pageDrag = [event.dataTransfer.getData('text/plain'), event.dataTransfer.effectAllowed];
  }, { once: true }));
  await page.mouse.move(selection.x + 10, selection.y + selection.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, 25, { steps: 18 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.pageDrag)).toEqual(['row 2', 'copy']);
  const input = output.locator('textarea');
  await input.press('Control+f');
  await page.locator('.runner-log-search input').fill('bottom 2');
  await expect(page.locator('.runner-log-search output')).toContainText('1');
  await page.locator('.runner-log-search input').press('Escape');
  await input.press('PageUp');
  await page.locator('.runner-log-latest').click();
  await expect(output.locator('.xterm-rows')).toContainText('bottom 2');
  await expect(nav.locator('[aria-current]')).toHaveText('6');
  await nav.getByText('6').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Page', exact: true }).click();
  await expect(output.locator('.xterm-rows')).toContainText('bottom 3');
  await nav.getByText('3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete All Earlier Pages' }).click();
  await expect(nav).toHaveText('«‹123›»');
  await nav.getByText('1').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Delete Page', exact: true })).toBeDisabled();
});

test('late work, split OSC, repeated selectors, ordinary output and broken commit', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, terminal, packet, send, bind, lines, presentation } = window.pagesTest;
    await send('outside\r\n' + packet('a', '\x1b[31mfirst\x1b[0m', { end: false }), true);
    const before = pages.count;
    await send(bind(1, 'a'));
    const active = await lines();
    const color = pages.projection?.terminal.buffer.normal.getLine(0).getCell(0).getFgColor();
    presentation.resize(45, 8);
    await send(bind(1, 'b') + packet('b', 'followup'));
    const combined = await lines();
    await send('ordinary\r\n' + bind(2, 'c') + packet('c', 'invalid', { bad: true }));
    return { before, active, color, combined, count: pages.count, all: await lines(terminal), continuous: pages.isContinuous };
  });
  expect(result).toEqual({ before: 0, active: ['first'], color: 1, combined: ['first', 'followup'], count: 1,
    all: ['outside', 'first', 'followup', 'ordinary', 'invalid'], continuous: true });
});

test('a split commit survives resize and independent work recovers after a prefix gap', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, presentation, send, packet, bind, lines } = window.pagesTest;
    const bytes = bind(1, 'split') + packet('split', 'styled');
    await send(bytes.slice(0, -1));
    const before = pages.count;
    presentation.resize(40, 11);
    await send(bytes.slice(-1));
    const projected = await lines();
    pages.missingPrefix();
    presentation.terminal.reset();
    await send(bind(2, 'later') + packet('later', 'independent'));
    const after = await lines();
    pages.select(1);
    const missing = await lines();
    window.pagesTest.settle(1);
    pages.delete(1, false);
    return { before, projected, count: pages.count, after, missing };
  });
  expect(result).toMatchObject({ before: 0, projected: ['styled'], count: 1, after: ['independent'] });
  expect(result.missing.join('')).not.toMatch(/styled|independent/);
});

test('independent work follows the restored page and capacity retires the old selector', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, bind, packet, send, lines } = window.pagesTest;
    const control = { sessionId: 'fixture', observationFresh: true,
      snapshot: { state: 'ready', observation: { execution: {}, attention: { suspension_status: 'inactive' } } },
      recovery: { contextReconciled: true },
      work: { presentedAttempts: [], historyReady: true, restartEvidence: 'settled',
        supports: () => true, history: async () => ({ text: 'retained', incomplete: true }) } };
    pages.bind(control, { run_mode: 'issue-run', issue_run_id: 'old' }, true, () => {});
    pages.observe(control);
    await Promise.resolve();
    const restored = await lines();
    await send(bind(2, 'new') + packet('new', 'second', { end: false }));
    const selected = [pages.count, pages.index, await lines()];
    pages.setCapacity(1);
    return { restored, selected, latest: !!pages.latest, count: pages.count };
  });
  expect(result.restored[0]).toBe('retained');
  expect(result.restored.length).toBeGreaterThan(1);
  expect(result.selected).toEqual([2, 0, ['second']]);
  expect(result.latest).toBe(false);
  expect(result.count).toBe(1);
});

test('workspace persists only the latest surviving selector and clears the last deletion', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { RunnerWorkspace } = await import('/src/hub/RunnerWorkspace.ts');
    const { pages, send, bind, packet, settle } = window.pagesTest;
    const workspace = new RunnerWorkspace();
    workspace.load();
    const tab = { id: crypto.randomUUID(), name: 'Runner', createdOrder: 1, installationRoot: '/runner', launchOnOpen: true };
    const saved = [];
    pages.bind({}, undefined, false, () => {
      if (!workspace.save([{ ...tab, lastPage: pages.latest }])) throw Error('save failed');
      saved.push(new RunnerWorkspace().load()[0].lastPage?.task_number ?? null);
    });
    for (const id of [1, 2]) {
      await send(bind(id, String(id)) + packet(String(id), 'private page ' + id));
      settle(id);
    }
    pages.delete(0, false);
    pages.delete(0, false);
    return saved;
  });
  expect(result).toEqual(['1', '2', '1', null]);
});

test('selected work survives renumbering and completed marker eviction', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, terminal, packet, send, bind, settle, lines } = window.pagesTest;
    terminal.options.scrollback = 3;
    for (const id of ['A', 'B', 'C']) {
      await send(bind(id, id) + packet(id, '\x1b[31m' + id + '\x1b[0m\r\n' + 'line\r\n'.repeat(25) + id + ' end'));
      settle(id);
    }
    const order = [0, 1, 2].map(i => pages.selector(i).task_number);
    pages.select(2);
    await send(bind('D', 'D') + packet('D', 'fourth'));
    const index = pages.index;
    pages.select(1);
    await lines();
    pages.select(index);
    const content = await lines();
    return { order, index, content, color: pages.projection.terminal.buffer.normal.getLine(0).getCell(0).getFgColor() };
  });
  expect(result).toEqual({ order: ['C', 'B', 'A'], index: 3, content: ['A', ...Array(25).fill('line'), 'A end'], color: 1 });
});

test('open and closed content survives source scrollback eviction', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, terminal, packet, send, bind, lines } = window.pagesTest;
    terminal.options.scrollback = 3;
    await send(bind(1, 'long') + packet('long', 'begin', { end: false }));
    const marker = pages.open.start.marker;
    await send('scroll\r\n'.repeat(30));
    await new Promise(requestAnimationFrame);
    const live = [marker.isDisposed, pages.isContinuous, pages.liveCoverageLimited];
    await send('still visible\r\n');
    await new Promise(requestAnimationFrame);
    const tail = (await lines()).at(-1);
    await send(packet('long', 'closed', { start: false }));
    await send(bind(2, 'next') + packet('next', 'independent'));
    const next = [pages.index, pages.liveCoverageLimited, await lines()];
    pages.select(1);
    return { live, tail, next, history: await lines() };
  });
  expect(result.live).toEqual([true, false, false]);
  expect(result.tail).toBe('still visible');
  expect(result.next).toEqual([0, false, ['independent']]);
  expect(result.history).toEqual(['begin', ...Array(30).fill('scroll'), 'still visible', 'closed']);
});

test('finalized partial Issue survives incomplete coverage and replaces only eligible references', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, settle } = window.pagesTest;
    await send(bind(1, 'done') + packet('done', 'success'));
    settle(1);
    const issue = { run_mode: 'issue-run', issue_run_id: 'partial' };
    await send(bind(2, 'partial', issue) + packet('partial', 'report', { end: false }));
    pages.gap();
    const fields = { run_mode: issue.run_mode, owner: 'issue_lifecycle', work_id: { kind: 'issue', id: 'partial' } };
    settle(2, 'incomplete', { ...fields, terminal: false });
    const before = [pages.removable(0), pages.latest.task_number];
    settle(2, 'incomplete', fields);
    const after = [pages.removable(0), pages.latest];
    await send(bind(3, 'active') + packet('active', 'running', { end: false }));
    pages.setCapacity(2);
    const retained = pages.latest;
    pages.delete(1, false);
    return [before, after, retained, pages.count, !!pages.latest];
  });
  const issue = { run_mode: 'issue-run', issue_run_id: 'partial' };
  expect(result).toEqual([[false, '1'], [true, issue], issue, 1, false]);
});

test('only exact non-resumable work can be deleted alongside suspended or uncertain work', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, settle, control } = window.pagesTest;
    pages.bind(control, undefined, false, () => {});
    for (let i = 1; i <= 4; i++) await send(bind(i, String(i)) + packet(String(i), 'body'));
    settle(1, 'failed', { owner: 'task_suspension', state: 'suspended', terminal: false });
    const reference = { family: 'task-run', ...pages.selector(2) };
    control.recovery = { connectedLifecycle: { reference, terminal: false, disposition: 'suspended' } };
    settle(2, 'interrupted', { owner: 'task_termination' });
    settle(3, 'interrupted', { owner: 'task_termination' });
    settle(4, 'unknown', { owner: 'task_termination', terminal: false });
    const before = [0, 1, 2, 3].map(i => pages.removable(i));
    pages.delete(0, true);
    const remaining = pages.state().pages.map(p => p.selector.task_number);
    control.recovery.connectedLifecycle = { reference, terminal: true, disposition: 'discarded' };
    pages.observe(control);
    return [before, remaining, pages.latest?.task_number];
  });
  expect(result).toEqual([[false, true, false, false], ['1', '2', '4'], '2']);
});

test('terminal Subagent invocation needs exact settlement without a correction boundary', async ({ page }) => {
  await setup(page);
  const states = await page.evaluate(async () => {
    const { pages, packet, send, bind, settle, control } = window.pagesTest;
    const role = { role_id: 'research', workload_name: 'research-1', original_session_id: 'session' };
    const selector = { run_mode: 'subagent-run', ...role, subagent_run_id: 'run', invocation_id: 'turn' };
    await send(bind(1, 'sub', selector) + packet('sub', 'result'));
    control.observationFresh = true;
    control.snapshot.runnerSessionId = 'runner';
    settle(1, 'failed', { run_mode: selector.run_mode, owner: 'subagent_settlement',
      work_id: { kind: 'subagent_turn', id: 'run', ...role }, execution_id: 'turn' });
    const results = [pages.removable(0)];
    for (const session_state of ['result_rejected', 'output_correction_required', 'interrupted_ready', 'execution_failed']) {
      control.snapshot.observation = { run_mode: selector.run_mode,
        subagent_run: { ...selector, runner_session_id: 'runner', session_state } };
      pages.observe(control);
      results.push(pages.removable(0));
    }
    return results;
  });
  expect(states).toEqual([false, false, false, false, true]);
});

test('Direct recovery protects its turn while an independent settled turn remains removable', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, settle, control } = window.pagesTest;
    pages.bind(control, undefined, false, () => {});
    const mode = 'direct-run';
    const reference = { family: mode, generation_id: 'g', session_id: 's', source_exec_run_id: 'second' };
    control.recovery = { contextReconciled: true, connectedLifecycle: { reference, terminal: false } };
    for (const id of ['first', 'second']) {
      await send(bind(id, id, { run_mode: mode, session_id: 's', direct_generation_id: 'g', direct_turn_id: id })
        + packet(id, 'failed'));
      settle(id, 'failed', { owner: 'direct_settlement', run_mode: mode, work_id: { kind: 'direct_turn', id } });
    }
    const before = [pages.removable(0), pages.removable(1), pages.latest.direct_turn_id];
    pages.setCapacity(1);
    const kept = pages.selector(0).direct_turn_id;
    control.recovery.connectedLifecycle = { reference, terminal: true, disposition: 'discarded' };
    pages.observe(control);
    return [before, kept, pages.latest?.direct_turn_id];
  });
  expect(result).toEqual([[false, true, 'first'], 'second', 'second']);
});

test('a saved selector is cleared when that exact page is live again', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, bind, packet, settle, control } = window.pagesTest;
    const selector = { run_mode: 'task-run', repository_namespace: 'repo', task_number: '2', task_workload_id: '2' };
    const saved = [];
    pages.bind(control, selector, false, () => saved.push(pages.latest?.task_number ?? null));
    await send(bind(1, 'other') + packet('other', 'unresolved'));
    const prior = pages.latest?.task_number;
    await send(bind(2, 'same') + packet('same', 'continued', { end: false }));
    settle(2, 'failed', { state: 'suspended', terminal: false, owner: 'task_suspension' });
    settle(2);
    return [prior, saved];
  });
  expect(result).toEqual(['2', [null, '2']]);
});

test('incomplete intervals are evicted only after settlement', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, send, bind, packet, settle } = window.pagesTest;
    pages.setCapacity(1);
    await send(bind(1, 'gap') + packet('gap', 'incomplete', { end: false }));
    pages.gap();
    settle(1, 'interrupted');
    await send(bind(2, 'live') + packet('live', 'running', { end: false }));
    const protectedCount = pages.count;
    settle(1);
    return [protectedCount, pages.count, pages.selector(0).task_number, pages.removable(0)];
  });
  expect(result).toEqual([2, 1, '2', false]);
});

test('bounded page inventory, protected work and browsing while output advances', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(async () => {
    const { pages, packet, send, bind, lines, settle, terminal } = window.pagesTest;
    pages.setCapacity(10);
    for (let i = 1; i <= 11; i++) {
      await send(bind(i, String(i)) + packet(String(i), 'work ' + i));
      settle(i, i === 3 ? 'interrupted' : 'succeeded');
    }
    const first = pages.state().pages[0].selector.task_number;
    pages.select(8);
    await send(bind(12, 'active') + packet('active', 'running', { end: false }));
    const historical = await lines();
    pages.delete(9, false);
    pages.setCapacity(1);
    const protectedCount = pages.count;
    settle(3);
    return { first, historical, protectedCount, remaining: pages.state().pages.map(p => p.selector.task_number),
      latest: (await lines(terminal)).at(-1) };
  });
  expect(result).toEqual({ first: '2', historical: ['work 3'], protectedCount: 2, remaining: ['12'], latest: 'running' });
});
