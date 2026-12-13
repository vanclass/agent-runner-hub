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
    const bind = (id, boundary) => {
      const page = { run_mode: 'task-run', repository_namespace: 'repo', task_number: String(id), task_workload_id: String(id) };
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
    const settle = (id, outcome = 'succeeded') => {
      attempts.push({ work: { admission: 'admitted', terminal: true, outcome, event_id: attempts.length + 1,
        run_mode: 'task-run', work_id: { kind: 'task', id: String(id) } } });
      pages.observe(control);
    };
    const lines = async (term = pages.projection?.terminal ?? terminal) => {
      await new Promise(r => term.write('', r));
      const buffer = term.buffer.normal;
      return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).filter(Boolean);
    };
    window.pagesTest = { pages, terminal, requests, presentation, packet, send, bind, settle, lines };
  }, mounted ? await activePty(page) : undefined);
}

test('mounted page groups, search and log navigation stay local', async ({ page }) => {
  await setup(page, true);
  await page.evaluate(async () => {
    const { bind, packet, send } = window.pagesTest;
    for (let i = 1; i <= 7; i++) await send(bind(i, String(i)) + packet(String(i),
      ('row ' + i + '\r\n').repeat(80) + 'bottom ' + i));
  });
  const nav = page.locator('.work-pages'), output = page.locator('.work-page-output');
  await expect(nav).toHaveText('«‹67›»');
  await nav.locator('button').first().click();
  await expect(nav).toHaveText('«‹12345›»');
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
  await expect(nav.locator('[aria-current]')).toHaveText('2');
  await nav.getByText('2').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete Page', exact: true }).click();
  await expect(output.locator('.xterm-rows')).toContainText('bottom 3');
  await nav.getByText('4').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete All Earlier Pages' }).click();
  await expect(nav).toHaveText('«‹123›»');
  await nav.getByText('3').click({ button: 'right' });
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
    pages.select(0);
    const missing = await lines();
    window.pagesTest.settle(1);
    pages.delete(0, false);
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
  expect(result.selected).toEqual([2, 1, ['second']]);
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
    pages.delete(1, false);
    pages.delete(0, false);
    return saved;
  });
  expect(result).toEqual(['1', '2', '1', null]);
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
    pages.select(1);
    await send(bind(12, 'active') + packet('active', 'running', { end: false }));
    const historical = await lines();
    pages.delete(0, false);
    pages.setCapacity(1);
    const protectedCount = pages.count;
    settle(3);
    return { first, historical, protectedCount, remaining: pages.state().pages.map(p => p.selector.task_number),
      latest: (await lines(terminal)).at(-1) };
  });
  expect(result).toEqual({ first: '2', historical: ['work 3'], protectedCount: 2, remaining: ['12'], latest: 'running' });
});
