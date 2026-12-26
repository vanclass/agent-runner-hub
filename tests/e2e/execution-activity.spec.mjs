import { test, expect, transport, configure, create, activePty, useRunnerTestSettings } from './runner-test-setup.mjs';
import { chooseAppPreference } from './application-menu.mjs';

useRunnerTestSettings();

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await transport(page, undefined, { auto: true, work: true });
  await configure(page);
  await page.evaluate(async () => {
    const { RunnerSession } = await import('/src/hub/RunnerSession.ts');
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const attach = RunnerSession.prototype.attach;
    RunnerSession.prototype.attach = function (...args) {
      window.visibleSession = this;
      return attach.apply(this, args);
    };
    window.counts = { publish: 0, save: 0, ticks: 0 };
    for (const key of ['publish', 'save']) {
      const original = RunnerSessions.prototype[key];
      RunnerSessions.prototype[key] = function (...args) {
        window.counts[key]++;
        return original.apply(this, args);
      };
    }
    const start = window.setInterval, clear = window.clearInterval;
    window.clocks = new Set();
    window.setInterval = (fn, delay, ...args) => {
      if (delay !== 1000) return start(fn, delay, ...args);
      const id = start(() => { window.counts.ticks++; fn(...args); }, delay);
      window.clocks.add(id);
      return id;
    };
    window.clearInterval = id => { window.clocks.delete(id); clear(id); };
    window.showActivity = (mode, stream = 'first') => {
      const store = window.visibleSession.presentation.pages.activity;
      if (mode === 'none') return store.publish();
      const records = new Map();
      function add(activity_id, parent_id, kind, name, detail, status = 'running', seconds = 12) {
        records.set(activity_id, { activity_id, parent_id, kind, name, detail, status,
          parentage: parent_id ? 'known' : 'root', received: performance.now(), order: records.size,
          associations: kind === 'task' ? { task_number: '862' } : kind === 'issue' ? { run_id: 'IR-31' } : {},
          elapsed: seconds === null ? null : { active_seconds: seconds, running: status === 'running' } });
      }
      if (mode.startsWith('wait')) add('issue', null, 'issue', 'Planner', 'Review the proposed scope', 'waiting_for_input', 82);
      else add('task', null, 'task', 'Main', 'Implement execution activity', 'running', 132);
      if (mode === 'wait-peer') add('op', null, 'operation', 'Build', 'Web application');
      if (mode === 'wait-child') add('child', 'issue', 'specialist', 'Researcher', '');
      if (mode === 'wait-many') {
        add('pending', 'issue', 'specialist', 'Reviewer', '', 'interrupt_pending');
        for (let i = 0; i < 6; i++) add('group-' + i, 'issue', 'work_group', 'Group ' + i, '', 'paused');
        records.get('group-1').settlement = 'unsettled';
        add('export', null, 'operation', 'Export', 'Work');
        add('build', null, 'operation', 'Build', 'Desktop');
      }
      if (mode === 'tree' || mode === 'partial') {
        add('a', 'task', 'work_group', 'Work Group 1', 'Presentation');
        add('b', 'task', 'work_group', 'Work Group 2', 'Verification');
        add('worker', 'a', 'specialist', 'Worker', 'Project execution hierarchy');
        add('deep', 'worker', 'specialist', 'Researcher', 'Review role labels');
        add('other', 'b', 'specialist', 'Worker', 'Workspace geometry');
        add('review', 'other', 'specialist', 'Reviewer', 'Layout', 'completed');
        add('peer', null, 'operation', 'Export', 'Work history');
        add('orphan', 'missing', 'specialist', 'Interpreter', 'Unresolved', 'paused', null);
        if (mode === 'partial') add('long', 'deep', 'specialist', 'Long name '.repeat(40), 'Detail '.repeat(100), 'suspended');
      }
      store.publish({ stream, coverage: mode === 'partial' ? 'incomplete' : 'complete', reasons: [], records });
    };
  });
  await create(page);
  await activePty(page);
});

const show = (page, mode, stream) => page.evaluate(args => window.showActivity(...args), [mode, stream]);
const clocks = page => page.evaluate(() => window.clocks.size);
const measure = page => page.evaluate(() => {
  const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
  const panel = rect('.execution-activity'), quick = rect('.quick-grid button'), composer = rect('.composer');
  const tree = document.querySelector('.execution-tree');
  return { top: panel && quick.top - panel.bottom, bottom: composer.top - quick.bottom,
    inset: panel && [panel.left, quick.left, composer.left], height: panel?.height,
    area: rect('.workspace-log-area').height, log: rect('.terminal-host').height,
    row: rect('.execution-tree .execution-row')?.height, scroll: tree && tree.scrollHeight > tree.clientHeight,
    overflow: document.documentElement.scrollWidth > innerWidth || (tree && tree.scrollWidth > tree.clientWidth) };
});
async function capture(page, info, name) {
  await info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

test('Workspace geometry, branch identity, focus and partial coverage', async ({ page }, info) => {
  const panel = page.locator('.execution-activity'), header = panel.locator(':scope > .execution-row');
  const initial = await measure(page);
  const pty = await activePty(page);
  await page.locator('textarea[data-instruction]').fill('Retain this draft');
  await show(page, 'single');
  await expect(header).toContainText('Task 862');
  await expect(header).not.toHaveAttribute('aria-expanded');
  await show(page, 'tree');
  await expect(header).toContainText('5 active');
  await expect(header).toContainText('Export');
  const collapsed = await measure(page);
  console.log('collapsed', collapsed);
  expect(collapsed).toMatchObject({ top: 6, bottom: 6, height: 40 });
  expect(new Set(collapsed.inset).size).toBe(1);
  await capture(page, info, 'collapsed');
  await header.press('Enter');
  const tree = page.locator('.execution-tree');
  await expect(tree).toContainText('Parent unknown');
  await expect(tree).toContainText('—');
  const expanded = await measure(page);
  console.log('expanded', expanded);
  expect(expanded).toMatchObject({ row: 36, scroll: true, overflow: false });
  expect(expanded.height / expanded.area).toBeCloseTo(.3, 2);
  await capture(page, info, 'expanded');
  await expect(page.locator('.work-pages')).toBeInViewport();
  const group = tree.getByRole('button', { name: /Work Group 1/ });
  await group.press('Space');
  await expect(tree.getByText('Worker', { exact: true })).toHaveCount(1);
  await show(page, 'partial');
  await expect(header).toContainText('Partial');
  await expect(group).toBeFocused();
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await group.click();
  await page.setViewportSize({ width: 626, height: 450 });
  await expect(tree.getByText('Suspended')).toBeVisible();
  const narrow = await measure(page);
  console.log('narrow', narrow);
  expect(narrow).toMatchObject({ scroll: true, overflow: false, top: 6, bottom: 6 });
  expect(narrow.log).toBeGreaterThan(80);
  await tree.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(header).toBeInViewport();
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('Retain this draft');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.xterm-rows')).toContainText(pty);
  await show(page, 'tree', 'replacement');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await show(page, 'none');
  await expect(panel).toHaveCount(0);
  expect(await measure(page)).toEqual(initial);
});

test('Input wait freezes while independent work stays visible and collapsed clocks stop', async ({ page }, info) => {
  const panel = page.locator('.execution-activity');
  const baseline = await clocks(page);
  await show(page, 'wait-peer');
  await expect(panel).toContainText('Waiting for input');
  await expect(panel).toContainText('Build · Running');
  await capture(page, info, 'waiting');
  await show(page, 'wait-child');
  await expect.poll(() => clocks(page)).toBe(baseline);
  await panel.getByRole('button').click();
  await expect.poll(() => clocks(page)).toBe(baseline + 1);
  await expect(panel.locator('.execution-time').last()).not.toHaveText('00:12');
  await expect(panel.locator('.execution-time').first()).toHaveText('01:22');
  await panel.locator(':scope > button').click();
  await expect.poll(() => clocks(page)).toBe(baseline);
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await show(page, 'wait-peer');
  await expect(panel).toContainText('입력 대기 중');
  await expect(panel).toContainText('실행 중');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  await page.keyboard.press('Escape');
  await capture(page, info, 'waiting-ko');
});

test('Independent roots stay separate and clipped durations sleep', async ({ page }) => {
  const baseline = await clocks(page);
  await show(page, 'wait-many');
  const header = page.locator('.execution-activity > button');
  await expect(header).toContainText('Waiting for input');
  await expect(header).toContainText('2 running separately');
  await expect(header).toContainText('7 active');
  await header.click();
  const tree = page.locator('.execution-tree');
  await expect(tree.locator(':scope > li')).toHaveCount(3);
  await expect(tree).toContainText('Interrupt pending');
  await expect(tree).toContainText('Paused · Unsettled');
  await expect(tree.getByText('Export')).not.toBeInViewport();
  await expect.poll(() => clocks(page)).toBe(baseline);
  await tree.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect.poll(() => clocks(page)).toBe(baseline + 1);
  await tree.evaluate(el => { el.scrollTop = 0; });
  await expect.poll(() => clocks(page)).toBe(baseline);
  await show(page, 'single');
  await show(page, 'tree');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
});

test('Activity resizing retains terminal history, selection and page navigation', async ({ page }) => {
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture;
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let target, count = 0;
    native.invoke = async (command, args) => {
      if (command !== 'runner_terminal_geometry' || args.id !== id) return invoke(command, args);
      const op = args.request.operation.split('.')[1];
      const accepted = (transition_phase, fields) => ({ status: 'accepted', transition_phase, ...fields });
      if (op === 'prepare') {
        target = args.request;
        const transition = (++count).toString(16).padStart(32, '0');
        fixture.emit(id, '\x1b]6973;' + transition + '\x1b\\');
        return accepted('preparing', { transition });
      }
      if (op === 'apply') return accepted('applying', { native_resize: 'submitted', remaining_ms: 4000 });
      if (op === 'status') return accepted('applying', {
        native_columns: target.columns, native_rows: target.rows, native_resize_settled: true });
      if (op === 'finish') return accepted('finished');
      throw new Error(op);
    };
    Object.assign(fixture.sessions.get(id).control, { terminalGeometrySupported: true, presentationGeneration: 1 });
    await fixture.publish(id);
  }, await activePty(page));
  await expect.poll(() => page.evaluate(() => {
    const p = window.visibleSession.presentation;
    return p.terminal.rows === p.measuredGeometry().rows;
  })).toBe(true);
  await page.evaluate(id => window.__nativeFixture.emit(id, '\r\n' + Array.from({ length: 120 },
    (_, i) => 'line-' + i + '\r\n').join('')), await activePty(page));
  const rows = page.locator('.xterm-rows');
  await expect(rows).toContainText('line-119');
  await page.locator('.terminal-host textarea').press('Control+Home');
  await expect(rows).toContainText('line-0');
  await page.evaluate(() => {
    const { terminal } = window.visibleSession.presentation;
    const buffer = terminal.buffer.active;
    const row = Array.from({ length: buffer.length }, (_, i) => i)
      .find(i => buffer.getLine(i).translateToString(true) === 'line-5');
    if (row === undefined) throw new Error('Missing fixture line');
    terminal.select(0, row, 6);
  });
  const state = () => page.evaluate(() => {
    const { terminal, pages } = window.visibleSession.presentation;
    return [terminal.buffer.active.viewportY, terminal.getSelection(), pages.index, terminal.rows];
  });
  const initial = await state();
  expect(initial[1]).toBe('line-5');
  await show(page, 'tree');
  await page.locator('.execution-activity > button').click();
  await expect.poll(async () => (await state())[3]).toBeLessThan(initial[3] - 3);
  await expect(rows).toContainText('line-0');
  expect((await state()).slice(0, 3)).toEqual(initial.slice(0, 3));
  await show(page, 'none');
  await expect.poll(state).toEqual(initial);
});

test('One active clock, isolated ticks and independent Runner disclosures', async ({ page }) => {
  const baseline = await clocks(page);
  await show(page, 'tree');
  const header = page.locator('.execution-activity > button');
  await header.click();
  const group = page.getByRole('button', { name: /Work Group 1/ });
  await group.click();
  await expect.poll(() => clocks(page)).toBe(baseline + 1);
  const read = () => page.evaluate(() => ({ ...window.counts, log: document.querySelector('.xterm-rows').innerHTML }));
  const before = await read();
  await expect.poll(async () => (await read()).ticks).toBeGreaterThan(before.ticks);
  expect(await read()).toMatchObject({ ...before, ticks: expect.any(Number) });
  await create(page);
  await expect(header).toHaveCount(0);
  await show(page, 'wait-child');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => clocks(page)).toBe(baseline);
  await page.waitForFunction(() => performance.now() - window.visibleSession.presentation.pages.activity
    .getSnapshot().records.get('issue').received > 1100);
  await page.locator('.runner-row .nav-row').first().click();
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(header.locator('.execution-time')).not.toHaveText('02:12');
  const delta = await header.locator('.execution-time').evaluate(el => {
    const [minutes, seconds] = el.textContent.split(':').map(Number);
    const sample = window.visibleSession.presentation.pages.activity.getSnapshot().records.get('task');
    return sample.elapsed.active_seconds + (performance.now() - sample.received) / 1000 - minutes * 60 - seconds;
  });
  expect(delta).toBeLessThan(1.5);
  await expect.poll(() => clocks(page)).toBe(baseline + 1);
});
