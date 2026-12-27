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
      store.publish({ stream, version: 1, coverage: mode === 'partial' ? 'incomplete' : 'complete', reasons: [], records });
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

const activity = (id, kind, name, associations, detail = '', parent = null, status = 'running', time = 35) => ({
  activity_id: id, kind, name, associations, detail, parent_id: parent, parentage: parent ? 'known' : 'root',
  order: 0, status, elapsed: { active_seconds: time, running: ['running', 'verified_live'].includes(status) },
});

async function install(page, records, version = 2) {
  await page.evaluate(async ({ records, version }) => {
    const { ActivitySync } = await import('/src/hub/runnerStructuredActivity.ts');
    const store = window.visibleSession.presentation.pages.activity;
    const binding = { stream_id: 'a'.repeat(32), subscription_id: 'b'.repeat(32) };
    const sync_id = 'c'.repeat(32);
    const sync = new ActivitySync(store,
      { version: 1, supported_versions: [1, version], max_nodes: 512, readiness_seconds: 15 },
      binding, async () => { throw Error('Unexpected sync'); });
    await sync.attach({ ...binding, structured_activity: { version, sync_id, snapshot_sequence: 0,
      records, total_records: records.length, offset: 0, next_offset: null, coverage: 'complete', reasons: [] } });
    if (store.getSnapshot()?.version !== version) throw Error('Schema mismatch');
    let cursor = 0;
    window.commitActivity = async changes => {
      const after = cursor, commit_sequence = after + changes.length;
      const events = changes.map(change => ({
        type: 'structured_activity', sequence: ++cursor, commit_sequence,
        ...typeof change === 'string' ? { action: 'retire', activity_id: change } : { action: 'upsert', record: change },
      }));
      await sync.apply({ sync_id, coverage: 'complete', resync_required: false }, events, after, cursor, true, 0);
    };
  }, { records, version });
}
const commit = (page, ...changes) => page.evaluate(items => window.commitActivity(items), changes);
async function shot(panel, info, name) {
  const path = info.outputPath(name + '.png');
  await panel.screenshot({ path });
  await info.attach(name, { path, contentType: 'image/png' });
}

test('Task 7367 clears preparation and keeps a single provider-free row', async ({ page }, info) => {
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  const panel = page.locator('.execution-activity');
  const task = activity('t', 'task', 'CODEX', { task_number: '7367', run_mode: 'task-run' });
  await install(page, [{ ...task, name: 'RUNNER', detail: 'Thread delivery' }], 1);
  await expect(panel).toContainText('Thread delivery');
  for (const name of ['CODEX', 'CLAUDE', 'RUNNER']) {
    await commit(page, { ...task, name });
    await expect(panel.locator('.execution-row')).toHaveAttribute('title', '작업 7367 · 실행 중');
    await expect(panel).not.toContainText(/활성|Thread|RUNNER|CODEX|CLAUDE/);
  }
  await shot(panel, info, 'task-7367-ko-v1');
});

test('Issue roots, repeated roles, frozen caller and exact retirement', async ({ page }, info) => {
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 1200 });
  const panel = page.locator('.execution-activity'), primary = panel.locator(':scope > button');
  const issue = activity('i', 'issue', 'issue_run', { run_id: 'ir-196' }, '게시 2 · 실행 2 · 대기 3');
  const ids = { work_group_id: 'WG3', candidate_generation_id: '2', task_number: '7391' };
  const group = activity('g', 'work_group', 'WG3', ids, 'WG3 · AgentWorkspace', 'i');
  const worker = { ...activity('w', 'issue_role', 'worker', ids, 'Agent: Worker', 'g', 'paused'), invocation_ordinal: 1 };
  const child = activity('r', 'specialist', 'research', {}, '', 'w', 'verified_live');
  const peer = activity('p', 'operation', 'usage', { operation_category: 'usage' }, '', null, 'checking');
  await install(page, [issue, group, worker, child, peer]);
  await expect(primary).toHaveAttribute('title', '이슈 ir-196 · 게시 2 · 실행 2 · 대기 3 · 실행 중 · 사용량 조회 · 확인 중');
  await shot(panel, info, 'ir-196-collapsed-ko-v2');
  const row = await primary.elementHandle();
  await primary.click();
  expect(await row.evaluate(el => el.isConnected)).toBe(true);
  await expect(primary).toHaveAttribute('title', '이슈 ir-196 · 게시 2 · 실행 2 · 대기 3 · 실행 중');
  await expect(panel.getByText('이슈 ir-196', { exact: true })).toHaveCount(1);
  await expect(panel.locator('.execution-row')).toHaveCount(5);
  await expect(panel.getByTitle('WG3 #2 · AgentWorkspace · 작업 7391 · 실행 중')).toHaveCount(1);
  await expect(panel.getByTitle('Worker · 일시 중지')).toHaveCount(1);
  await shot(panel, info, 'ir-196-expanded-ko-v2');
  const repeat = { ...worker, invocation_ordinal: 3 };
  await commit(page, repeat);
  await expect(panel.getByTitle('Worker #3 · 일시 중지')).toHaveCount(1);
  await commit(page, { ...repeat, status: 'running', elapsed: { active_seconds: 36, running: true } });
  await expect(panel.getByTitle('Worker #3 · 실행 중')).toHaveCount(1);
  await shot(panel, info, 'repeated-ko-v2');
  await commit(page, { ...repeat, status: 'retained', detail: '', elapsed: { active_seconds: 36, running: false } });
  const retained = panel.getByTitle('Worker #3', { exact: true });
  await expect(retained.locator('.execution-state')).toHaveCount(0);
  await expect(panel.getByTitle('Researcher · 실행 중')).toHaveCount(1);
  await expect(panel).not.toContainText('상위 활동 미확인');
  await expect(panel.getByTitle('Researcher · 실행 중').locator('.execution-time')).not.toHaveText('00:35');
  await expect(retained.locator('.execution-time')).toHaveText('00:36');
  await shot(panel, info, 'retained-ko-v2');
  for (const title of await panel.locator('.execution-row').evaluateAll(rows => rows.map(r => r.title)))
    expect(title).not.toMatch(/Agent:|issue_run|활성|#3 #3|verified_live/);
  await commit(page, 'w', 'r');
  await expect(panel.locator('.execution-row')).toHaveCount(3);
  await expect(panel).toContainText('사용량 조회');
  await commit(page, { ...worker, activity_id: 'another' }, child);
  await expect(panel).toContainText('상위 활동 미확인');
  await expect(panel.locator('.execution-tree > li > .execution-row[data-child="false"]')
    .filter({ hasText: 'Researcher' })).toHaveCount(1);
  await commit(page, 'r', 'another', 'g', 'p', 'i');
  await expect(panel).toHaveCount(0);
});

test('Issue ir-197, independent group generations and recovery wording', async ({ page }, info) => {
  const panel = page.locator('.execution-activity'), primary = panel.locator(':scope > button');
  const issue = activity('i', 'issue', 'issue_run', { run_id: 'ir-197' },
    'IssueRun ir-197 · Waiting for required user action · Approve scope', null, 'waiting_for_input');
  const group = id => activity(id, 'work_group', id, { work_group_id: id,
    candidate_generation_id: id === 'A' ? '1' : '3' }, '', 'i');
  const reviewer = { ...activity('r', 'issue_role', 'reviewer_plan', {}, '', 'A'), invocation_ordinal: 2 };
  await install(page, [issue, group('A'), group('B'), reviewer]);
  await expect(primary).toHaveAttribute('title', 'Issue ir-197 · Approve scope · Waiting for input');
  await shot(panel, info, 'ir-197-wait-en-v2');
  await primary.click();
  await expect(panel.locator('strong')).toHaveText(['Issue ir-197', 'A', 'Plan Reviewer #2', 'B #3']);
  await shot(panel, info, 'ir-197-expanded-en-v2');
  await commit(page, activity('r', 'issue_role', 'reviewer_revision', {}, '', 'A', 'waiting_result'));
  await expect(panel.getByTitle('Revision Reviewer · Checking result')).toHaveCount(1);
  const recovery = activity('o', 'operation', 'recovery', { task_number: '7391', operation_category: 'recovery' },
    'Restoring historical presentation', null, 'checking');
  await install(page, [recovery], 1);
  await expect(panel.locator('.execution-row')).toHaveAttribute('title', 'Restoring history · Task 7391 · Checking');
  await shot(panel, info, 'recovery-en-v1');
  await commit(page, { ...recovery, status: 'failed', detail: 'History unavailable · Retry with access' });
  await expect(panel).toContainText('Retry with access');
  await expect(panel).toContainText('Failed');
  await commit(page, activity('o', 'operation', 'auto_resume', { operation_category: 'auto_resume',
    run_mode: 'issue-run', run_id: 'ir-197' }, 'Weekly reset', null, 'waiting_for_retry'));
  await expect(panel.locator('.execution-row')).toHaveAttribute('title', 'Auto-resume · Issue ir-197 · Weekly reset · Waiting to retry');
  await shot(panel, info, 'auto-resume-en-v1');
});
test('Action titles, actual roles and independent status do not expose transport labels', async ({ page }, info) => {
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  const panel = page.locator('.execution-activity');
  const direct = activity('d', 'direct', 'direct', { run_mode: 'pure-direct-run', operation_category: 'direct' },
    'Direct 턴 준비', null, 'preparing');
  await install(page, [direct]);
  const row = panel.locator(':scope > .execution-row');
  await expect(row).toHaveAttribute('title', '세션 준비 · 준비 중');
  await commit(page, { ...direct, detail: 'Agent: Main', status: 'running' });
  await expect(row).toHaveAttribute('title', '응답 생성 · 실행 중');
  await commit(page, { ...direct, associations: { run_mode: 'direct-run' }, status: 'waiting_result', detail: '' });
  await expect(row).toHaveAttribute('title', '결과 확인');
  for (const [kind, title] of [['workloads', '작업 목록 조회'], ['workload_export', '작업 내보내기'],
    ['project_initialization', '프로젝트 초기화'], ['new_project_initialization', '새 프로젝트 초기화'],
    ['project_settings', '프로젝트 설정'], ['project_settings_apply', '프로젝트 설정 적용'],
    ['usage', '사용량 조회'], ['settings_validation', '설정 확인']]) {
    await commit(page, activity('d', 'operation', kind, { operation_category: kind }));
    await expect(row).toHaveAttribute('title', title + ' · 실행 중');
  }
  const role = name => activity('d', 'subagent_run', name, { operation_category: 'subagent_run' });
  await commit(page, role('subagent_run'));
  await expect(row).toHaveAttribute('title', '에이전트 · 실행 중');
  for (const name of ['Artist', 'Design Advisor', 'Language Writer', 'Worker']) {
    await commit(page, { ...role(name), detail: 'Agent: ' + name + ' · 턴 실행' });
    await expect(row).toHaveAttribute('title', name + ' · 실행 중');
  }
  const group = activity('g', 'work_group', 'WG2', { work_group_id: 'WG2', candidate_generation_id: '3' });
  const resolver = activity('m', 'issue_role', 'merge_resolver', {}, 'WG2 #3 · Agent: Merge Resolver', 'g', 'settling');
  const researcher = activity('r', 'specialist', 'research', {}, '', 'm', 'unverified');
  await install(page, [group, resolver, researcher, { ...researcher, activity_id: 'r2', status: 'verified_live' }], 1);
  await row.click();
  await expect(panel.locator('strong')).toHaveText(['WG2 #3', 'Merge Resolver', 'Researcher', 'Researcher']);
  await expect(panel.getByTitle('Merge Resolver · 정리 중')).toHaveCount(1);
  await expect(panel.getByTitle('Researcher · 상태 미확인')).toHaveCount(1);
  await expect(panel.getByTitle('Researcher · 실행 중')).toHaveCount(1);
  await commit(page, { ...group, associations: { ...group.associations, candidate_generation_id: '3.5' } });
  await expect(row.locator('strong')).toHaveText('WG2');
  await page.setViewportSize({ width: 626, height: 800 });
  await expect(panel).toBeInViewport();
  expect((await measure(page)).overflow).toBe(false);
  await shot(panel, info, 'parallel-narrow-ko-v1');
});


test('Workspace geometry, branch identity, focus and partial coverage', async ({ page }, info) => {
  const panel = page.locator('.execution-activity'), header = panel.locator(':scope > .execution-row');
  const initial = await measure(page);
  const pty = await activePty(page);
  await page.locator('textarea[data-instruction]').fill('Retain this draft');
  await show(page, 'single');
  await expect(header).toContainText('Task 862');
  await expect(header).not.toHaveAttribute('aria-expanded');
  await show(page, 'tree');
  await expect(header).not.toContainText('active');
  await expect(header).not.toHaveAttribute('title', /active/);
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
  await expect(panel).toContainText('Build · Web application · Running');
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
  await expect(panel).toContainText('입력 대기');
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
  await expect(header).toContainText('2 independent operations');
  await expect(header.locator('.execution-count')).toHaveCount(0);
  await header.click();
  const tree = page.locator('.execution-tree');
  await expect(tree.locator(':scope > li')).toHaveCount(9);
  await expect(tree.locator(':scope > li > [data-child="false"]')).toHaveCount(2);
  await expect(tree).not.toContainText('Issue IR-31');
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
