import { test, expect, transport, configure, create, activePty, useRunnerTestSettings,
  enableGeometry as enableWindowsGeometry } from './runner-test-setup.mjs';
import { chooseAppPreference } from './application-menu.mjs';
import { tabAction } from './runner-tab-actions.mjs';
import { testBrowser } from './test-browser.mjs';
import { HubActions } from '../native/webdriver/hub-actions.mjs';

useRunnerTestSettings();

test.beforeEach(async ({ page }, info) => {
  if (info.title.startsWith('Large hierarchy')) await page.addInitScript(() => {
    window.commits = 0;
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true, inject: () => 1, onCommitFiberUnmount() {},
      onCommitFiberRoot() { window.commits++; },
    };
  });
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
test('Active Runner keeps staged attachments visible and removable', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await show(page, 'single');
  await expect(page.locator('.execution-activity')).toBeVisible();
  const hub = new HubActions(testBrowser(page, expect));
  await hub.attachments.dropPaths('runner', ['/fixture/active.txt']);
  const tile = page.locator('.runner-composer .attachment-chip');
  await expect(tile).toBeInViewport({ ratio: 1 });
  await tile.hover();
  await tile.locator('.attachment-remove').click();
  await expect(tile).toHaveCount(0);
});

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

test('Issue incomplete without incident stops root and clock, then follows resume across revisions', async ({ page }, info) => {
  const root = activity('i', 'issue', 'issue_run', { run_id: 'current' }, '', null, 'pending');
  await install(page, [root]);
  const marker = page.locator('.runner-row .status-dot');
  const state = page.locator('.execution-activity .execution-state').first();
  await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const f = window.__nativeFixture, { control, feature } = f.sessions.get('pty-1');
    feature.config.current.run_mode = 'issue-run';
    control.activity = 'idle';
    control.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1',
      issue_run_id: 'current', status: 'not_required', state_revision: 7, requirements: [] };
    Object.assign(control.observation.execution, { work_blocking_reason: 'Dependency incomplete', work_next_command: '/resume' });
    await f.publish('pty-1');
    f.notify('pty-1', 'work.changed', { change: 'created', work: terminalWork(1, 2, { run_mode: 'issue-run',
      work_id: { kind: 'issue', id: 'current' }, owner_revision: 7, state: 'suspended', outcome: 'incomplete',
      started_event_id: 1, interruption_event_id: 0 }) });
  });
  await expect(marker).toHaveAccessibleName('Suspended');
  await expect(state).toHaveText('Blocked');
  await expect(page.locator('.execution-activity')).toContainText('Dependency incomplete');
  const elapsed = page.locator('.execution-activity .execution-time').first();
  await expect(elapsed).toHaveText('00:35');
  await shot(page.locator('body'), info, 'incomplete');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, { control } = f.sessions.get('pty-1');
    control.activity = 'running';
    control.observation.issue_run_execution_ownership = { schema_version: 'issue-run-execution-ownership-v1',
      status: 'present', issue_run_id: 'current', state_revision: 8 };
    await f.publish('pty-1');
  });
  await commit(page, activity('i', 'issue', 'issue_run', { run_id: 'current' }));
  await expect(marker).toHaveAccessibleName('Running');
  await expect(state).toHaveText('Running');
  await expect(elapsed).not.toHaveText('00:35');
  await shot(page.locator('body'), info, 'resumed');
});

test('Issue handoffs preserve live siblings and distinguish verification from preparation', async ({ page }, info) => {
  const root = activity('i', 'issue', 'issue_run', { run_id: 'ir-9' });
  const group = activity('a', 'work_group', 'WG1', { work_group_id: 'WG1' }, '', 'i');
  const sibling = activity('b', 'work_group', 'WG2', { work_group_id: 'WG2' }, '', 'i');
  const role = (name, status) => activity(name, 'issue_role', name, {}, '', 'a', status);
  await install(page, [root, group, sibling, role('planner', 'running')]);
  const panel = page.locator('.execution-activity');
  const header = panel.locator(':scope > button');
  await header.click();
  const states = panel.locator('.execution-state');
  for (const [actor, status, detail, label] of [
    ['planner', 'waiting_result', 'Pending: Plan validation', 'Validating plan'],
    ['planner', 'settling', '계획 수정 대기', 'Revising plan'],
    ['worker', 'waiting_result', 'Worker result verification', 'Verifying Worker result'],
    ['worker', 'settling', 'Pending: Candidate validation', 'Validating candidate'],
    ['reviewer_revision', 'starting', '후보 검토 준비 대기', 'Preparing review'],
    ['reviewer_revision', 'waiting_result', 'Candidate review verification', 'Verifying review result'],
    ['reviewer_revision', 'settling', 'Pending: Next cycle preparation', 'Preparing next stage'],
  ]) {
    await commit(page, role(actor, 'running'));
    await expect(states.nth(2)).toHaveText('Running');
    await commit(page, { ...group, status: 'pending', detail: 'Project · ' + detail }, role(actor, status));
    await expect(states.nth(1)).toHaveText(label);
    await expect(states.nth(2)).toHaveAttribute('data-status', status);
    expect(await states.evaluateAll(nodes => nodes.map(el => el.dataset.tone)))
      .toEqual(['success', 'transition', 'transition', 'success']);
    await expect(panel).not.toContainText(detail);
    if (label === 'Validating candidate') await shot(panel, info, 'worker-cleanup');
    await commit(page, actor, group);
    await expect(states).toHaveCount(3);
  }
  await commit(page, { ...group, status: 'pending', detail: 'Custom validation failed' });
  await expect(states.nth(1)).toHaveText('Waiting');
  await expect(states.nth(1)).toHaveAttribute('data-tone', 'neutral');
  await commit(page, { ...group, status: 'unsettled', detail: 'Candidate validation' });
  await expect(states.nth(1)).toHaveAttribute('data-tone', 'exception');
  await header.click();
  await expect(states).toHaveText(['Running']);
  await header.click();
  await expect(states).toHaveText(['Running', 'Unsettled', 'Running']);
});

test('Finalization, pause, recovery and missing evidence stay distinct across shared modes', async ({ page }) => {
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  const item = activity('x', 'task', 'Main', { task_number: '42' });
  await install(page, [item], 1);
  const state = page.locator('.execution-activity .execution-state');
  for (const [kind, mode, status, text, color] of [
    ['task', 'task-run', 'paused', 'Paused', '246, 215, 75'],
    ['task', 'task-run', 'resuming', 'Resuming', '166, 202, 255'],
    ['direct', 'pure-direct-run', 'waiting_result', 'Checking result', '166, 202, 255'],
    ['direct', 'direct-run', 'interrupted', 'Interrupted', '255, 160, 92'],
    ['subagent_run', 'subagent-run', 'unverified', 'Status unverified', '255, 160, 92'],
    ['operation', 'auto_resume', 'unsettled', 'Unsettled', '255, 160, 92'],
    ['operation', 'auto_resume', 'checking', 'Checking', '166, 202, 255'],
    ['operation', 'auto_resume', 'running', 'Recovering', '166, 202, 255'],
    ['operation', 'finalize', 'settling', 'Cleaning up resources', '166, 202, 255'],
    ['operation', 'finalize', 'failed', 'Failed', '255, 133, 133'],
    ['task', 'task-run', 'completed', 'Completed', '126, 213, 160'],
  ]) {
    const associations = kind === 'operation' ? { operation_category: mode } : { run_mode: mode };
    await commit(page, activity('x', kind, mode, associations, '', null, status));
    await expect(state).toHaveText(text);
    await expect(state).toHaveCSS('color', 'rgb(' + color + ')');
  }
});

test('Ordered specialist results keep cleanup distinct from interruption', async ({ page }) => {
  const task = activity('t', 'task', 'Main', { task_number: '42' });
  const child = activity('s', 'specialist', 'research', {}, '', 't');
  await install(page, [task, child]);
  const panel = page.locator('.execution-activity');
  await panel.getByRole('button').click();
  const state = panel.locator('.execution-tree .execution-state');
  const frames = [];
  for (const [status, settlement] of [
    ['waiting_result', 'unsettled'], ['waiting_result', 'settled'],
    ['completed', 'unsettled'], ['settling', 'unsettled'], ['completed', 'settled'],
  ]) {
    await commit(page, { ...child, status, settlement, elapsed: { active_seconds: 36, running: false } });
    frames.push(await state.evaluate(el => [el.dataset.status, el.textContent, el.dataset.tone, getComputedStyle(el).color]));
    await expect(panel.locator(':scope > .execution-row .execution-state')).toHaveAttribute('data-tone', 'success');
  }
  const blue = ['transition', 'rgb(40, 95, 165)'];
  expect(frames).toEqual([
    ['waiting_result', 'Checking result', ...blue], ['waiting_result', 'Checking result', ...blue],
    ['completed', 'Completed · Cleanup pending', ...blue], ['settling', 'Cleaning up resources', ...blue],
    ['completed', 'Completed', 'success', 'rgb(35, 115, 71)'],
  ]);
  await commit(page, 's');
  await expect(state).toHaveCount(0);
});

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
  await expect(panel.getByTitle('Worker · 일시 정지')).toHaveCount(1);
  await shot(panel, info, 'ir-196-expanded-ko-v2');
  const repeat = { ...worker, invocation_ordinal: 3 };
  await commit(page, repeat);
  await expect(panel.getByTitle('Worker #3 · 일시 정지')).toHaveCount(1);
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

const classicScrollbarTest = test.extend({
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--disable-features=OverlayScrollbar'] },
});

classicScrollbarTest('Circular Activity branches align through descendants and use available row width', async ({ page }, info) => {
  const detail = 'Inspect execution details '.repeat(5).trim();
  const issue = activity('i', 'issue', 'issue_run', { run_id: 'ir-9' }, detail);
  const group = activity('d', 'work_group', 'D1', { work_group_id: 'D1' }, '', 'i');
  const worker = activity('w', 'issue_role', 'worker', {}, '', 'd');
  const research = activity('r', 'specialist', 'research', {}, '', 'w');
  const sibling = activity('b', 'work_group', 'B3', { work_group_id: 'B3' }, '', 'i');
  sibling.order = 2;
  await install(page, [issue, group, worker, research, sibling]);
  const panel = page.locator('.execution-activity');
  const primary = panel.locator(':scope > .execution-row');
  const detailText = primary.locator('.execution-detail');
  const metrics = () => detailText.evaluate(el => ({
    width: el.clientWidth, full: el.scrollWidth, row: el.parentElement.clientWidth,
  }));
  const size = await metrics();
  console.log('detail', size);
  expect(size.width).toBeGreaterThan(size.row * .45);
  expect(size.width).toBe(size.full);
  await commit(page, { ...issue, detail: detail.repeat(5) });
  expect((await metrics()).full).toBeGreaterThan((await metrics()).width);
  expect(await primary.locator('strong').evaluate(el => el.scrollWidth === el.clientWidth)).toBe(true);
  await expect(primary).toHaveAttribute('title', new RegExp(detail.repeat(5)));
  await expect(primary.locator('.execution-node path')).toHaveAttribute('d', /v6/);
  await primary.press('Enter');
  const tree = panel.locator('.execution-tree');
  const rows = tree.locator('.execution-row');
  const d1 = rows.nth(0), b3 = rows.nth(3);
  const box = (row, selector) => row.locator(selector).boundingBox();
  for (const selector of ['.execution-icon', 'strong', '.execution-node']) {
    expect((await box(d1, selector)).x).toBe((await box(b3, selector)).x);
  }
  const centers = await panel.locator('.execution-node').evaluateAll(nodes => nodes.map(node => {
    const { x, width } = node.getBoundingClientRect();
    return x + width / 2;
  }));
  const rail = await tree.locator(':scope > li').first().evaluate(li => {
    const style = getComputedStyle(li, '::after'), rect = li.getBoundingClientRect();
    return { x: rect.x + parseFloat(style.left), bottom: rect.y + parseFloat(style.height) };
  });
  console.log('node axes and continuing guide', centers, rail);
  expect(rail.x).toBe(centers[0]);
  expect(rail.bottom).toBe((await b3.boundingBox()).y);
  expect(centers[2] - centers[1]).toBe(centers[3] - centers[2]);
  await expect(b3).not.toHaveAttribute('aria-expanded');
  await expect(b3.locator('circle')).toHaveAttribute('r', '2.5');
  await d1.hover();
  expect(await d1.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await d1.press('Space');
  await expect(rows).toHaveCount(2);
  await expect(d1.locator('path').first()).toHaveAttribute('d', /v6/);
  await d1.press('Enter');
  await expect(rows).toHaveCount(4);
  await expect(d1.locator('.execution-node path')).toHaveAttribute('d', 'M4 7h6');
  // Use a classic scrollbar in headless Chromium to exercise consumed layout space.
  await page.addStyleTag({ content: '.execution-tree::-webkit-scrollbar { width: 13px; display: block }' });
  const separator = panel.getByRole('separator');
  for (const [key, overflow] of [['End', false], ['Home', true]]) {
    await separator.press(key);
    if (overflow) await separator.press('ArrowUp');
    await expect.poll(() => tree.evaluate(el => el.offsetWidth - el.clientWidth)).toBe(overflow ? 13 : 0);
    for (const selector of ['.execution-state', '.execution-time']) {
      const right = async row => { const { x, width } = await box(row, selector); return x + width; };
      expect(await right(primary)).toBeCloseTo(await right(d1), 1);
    }
  }
  await separator.press('End');
  await commit(page, { ...group, name: 'WG5', associations: { work_group_id: 'WG5' } });
  await expect(d1.locator('strong')).toHaveText('WG5');
  await rows.nth(1).press('Enter');
  await expect(rows).toHaveCount(3);
  await rows.nth(1).press('Space');
  await expect(rows.nth(2)).toContainText('Researcher');
  await shot(panel, info, 'branch-guides');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await shot(panel, info, 'branch-guides-dark');
  await page.setViewportSize({ width: 626, height: 450 });
  await expect(detailText).toBeHidden();
});

test('Issue delegation follows each elapsed basis through collection, delivery and successor execution', async ({ page }) => {
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 1200 });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  const wait = 'waiting_for_delegated_results';
  const issue = activity('i', 'issue', 'issue_run', { run_id: 'ir-9' }, 'Published 2 · Active 2 · Pending 18');
  const group = activity('g', 'work_group', 'WG3', { work_group_id: 'WG3' }, '', 'i', 'running', 22);
  const worker = activity('w', 'issue_role', 'worker', {}, '위임 결과 대기 중', 'g', wait, 12);
  const child = activity('r', 'specialist', 'research', {}, '', 'w', 'verified_live', 10);
  await install(page, [issue, group, worker, child]);
  const panel = page.locator('.execution-activity');
  await expect(panel).toContainText(issue.detail);
  await panel.getByRole('button').click();
  const rows = panel.locator('.execution-tree > li');
  const groupRow = rows.locator(':scope > .execution-row');
  const workerRow = rows.locator(':scope > ul > li > .execution-row');
  const childRow = rows.locator(':scope > ul > li > ul > li > .execution-row');
  const durations = panel.locator('.execution-tree .execution-time');
  await expect(groupRow).toHaveAttribute('title', 'WG3 · 실행 중');
  await expect(groupRow.locator('.execution-state')).toHaveCSS('color', 'rgb(35, 115, 71)');
  await expect(workerRow).toHaveAttribute('title', 'Worker · 위임 결과 대기 중');
  await expect(workerRow.locator('.execution-state')).toHaveCSS('color', 'rgb(40, 95, 165)');
  await expect(childRow).toHaveAttribute('title', 'Researcher · 실행 중');
  await expect(childRow.locator('.execution-state')).toHaveCSS('color', 'rgb(35, 115, 71)');
  await expect(durations).toHaveText(['00:22', '00:12', '00:10']);
  await page.clock.runFor(2000);
  await expect(durations).toHaveText(['00:24', '00:12', '00:12']);
  const aggregate = 'Published 2 · Active 3 · Pending 17';
  await commit(page, { ...issue, detail: aggregate }, { ...worker, detail: 'Results delivered · Waiting for Worker execution' },
    { ...child, status: 'completed', settlement: 'unsettled', elapsed: { active_seconds: 12, running: false } });
  await expect(panel).toContainText(aggregate);
  await expect(workerRow).toContainText('Results delivered · Waiting for Worker execution');
  await expect(workerRow.locator('.execution-state')).toHaveText('위임 결과 대기 중');
  await expect(childRow.locator('.execution-state')).toHaveAttribute('data-tone', 'transition');
  await expect(childRow.locator('.execution-state')).toHaveText('완료 · 정리 대기 중');
  await page.clock.runFor(2000);
  await expect(durations).toHaveText(['00:26', '00:12', '00:12']);
  await commit(page, 'r', { ...worker, status: 'running', detail: '', elapsed: { active_seconds: 12, running: true } });
  await expect(workerRow).toHaveAttribute('title', 'Worker · 실행 중');
  await page.clock.runFor(2000);
  await expect(durations).toHaveText(['00:28', '00:14']);
});

test('waiting Task and Direct roots retain independent timers and theme colors', async ({ page }) => {
  const wait = 'waiting_for_delegated_results';
  const direct = activity('a', 'direct', 'direct', {}, '', null, wait, 8);
  const task = { ...activity('t', 'task', 'Main', { task_number: '9' }, '', null, wait),
    elapsed: { active_seconds: 30, running: true } };
  await install(page, [direct, task], 1);
  const panel = page.locator('.execution-activity'), header = panel.locator(':scope > button');
  await expect(header.locator('strong')).toHaveText('Task 9');
  await expect(header.locator('.execution-peer')).toHaveText('Direct Run · Waiting for delegated results');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await expect(header.locator('.execution-peer')).toHaveCSS('color', 'rgb(166, 202, 255)');
  await header.click();
  await expect(header.locator('.execution-time')).not.toHaveText('00:30');
  await expect(panel.locator('.execution-tree .execution-time')).toHaveText('00:08');
});

test('ir-197 preparation keeps parent progress without inventing a child execution', async ({ page }) => {
  const issue = activity('i', 'issue', 'issue_run', { run_id: 'ir-197' }, 'Work Group preparation');
  await install(page, [issue]);
  const panel = page.locator('.execution-activity'), marker = page.locator('.runner-row .status-dot');
  const sample = status => page.evaluate(async status => {
    const f = window.__nativeFixture, s = window.visibleSession, id = s.control.sessionId;
    const { control, feature } = f.sessions.get(id);
    feature.config.current.run_mode = 'issue-run';
    const binding = { issue_run_id: 'ir-197', state_revision: 33 };
    control.activity = status === 'present' ? 'running' : 'idle';
    Object.assign(control.observation, {
      issue_run_user_action: { ...binding, schema_version: 'issue-run-user-action-v1', status: 'not_required', requirements: [] },
      issue_run_execution: { ...binding, schema_version: 'issue-run-execution-v1', status: 'idle', interpreter: null },
      issue_run_execution_ownership: { ...binding, schema_version: 'issue-run-execution-ownership-v1', status },
    });
    await f.publish(id);
    return s.actions.restart;
  }, status);
  expect(await sample('absent')).toBe('available');
  expect(await sample('present')).toBe('deferred');
  await expect(marker).toHaveAccessibleName('Running');
  await expect(panel.locator('.execution-row')).toHaveCount(1);
  await expect(panel).toContainText('Work Group preparation');
  await expect(panel).not.toContainText('Interpreter');
  expect(await sample('absent')).toBe('available');
  await expect(marker).toHaveAccessibleName('Verified idle');
});

async function resumeFixture(page) {
  const owner = await activePty(page);
  const panel = page.locator('.execution-activity');
  const run = { run_id: 'ir-9' };
  const group = (id, state) => activity(id, 'work_group', id,
    { ...run, work_group_id: id, candidate_generation_id: '3' }, 'Review changes', 'i', state);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, { control, feature } = f.sessions.get(id);
    feature.config.current.run_mode = control.observation.run_mode = 'issue-run';
    control.activity = 'mixed';
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    window.requests = [];
    bridge.invoke = async (op, args) => {
      if (op !== 'runner_command') return invoke(op, args);
      window.requests.push(args);
      if (window.rejectAdmission && window.requests.length === 1)
        return { state: 'not-sent', detail: 'Command not sent' };
      const receipt = { id: 900 + window.requests.length, command: args.command,
        ticket: args.ticket, state: 'queued', phase: 'queued' };
      control.results.push(receipt);
      await f.publish(id);
      return { state: 'submitted', id: receipt.id, generation: control.features.generation };
    };
    window.publishResume = async ({ groups, results, receipt }) => {
      control.observation.issue_run_group_resume = groups && {
        issue_run_id: 'ir-9', state_revision: 9, groups, group_results: results,
      };
      if (receipt) Object.assign(control.results.at(-1), { phase: 'completed' }, receipt);
      await f.publish(id);
    };
    await f.publish(id);
  }, owner);
  const push = patch => page.evaluate(patch => window.publishResume(patch), patch);
  const offer = { work_group_id: 'WG3', generation: 3, state: 'available', target: 'opaque.A-9' };
  return { owner, panel, run, group, push, offer };
}

test('Individual WG3 resume keeps WG7 live and correlates guarded outcomes', async ({ page }, info) => {
  const { owner, panel, run, group, push, offer } = await resumeFixture(page);
  const groups = [offer];
  await install(page, [activity('i', 'issue', 'issue_run', run), group('WG3', 'interrupted'),
    group('WG7', 'running'), activity('w', 'issue_role', 'worker', {}, '', 'WG3', 'paused')]);
  await panel.locator(':scope > button').click();
  const row = id => panel.locator('.execution-row').filter({ hasText: id });
  const wg = row('WG3'), play = panel.locator('.execution-resume');
  const time = id => row(id).locator('.execution-time');
  await expect(wg).toBeVisible();
  await expect(play).toHaveCount(0);
  await push({ groups: [{ ...offer, generation: 4 }] });
  await expect(play).toHaveCount(0);
  await push({ groups });
  await expect(play).toHaveAttribute('title', 'Resume WG3');
  await expect(wg.locator('.execution-resume + .execution-state')).toBeVisible();
  await expect(row('WG7').locator('.execution-resume')).toHaveCount(0);
  await shot(panel, info, 'available');
  await play.hover();
  await expect(play).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await wg.click();
  await expect(panel.locator('.execution-tree .execution-row')).toHaveCount(2);
  await wg.click();
  const before = await time('WG7').innerText();
  await play.press('Enter');
  await expect(wg).toContainText('Requesting resume');
  await expect(wg.locator('.execution-spinner')).toBeVisible();
  await expect(panel.locator('.execution-tree .execution-row')).toHaveCount(3);
  await shot(panel, info, 'requesting');
  const sent = () => page.evaluate(() => window.requests.map(({ id, command }) => ({ id, command })));
  expect(await sent()).toEqual([{ id: owner, command: '/resume --work-group-id WG3 --if-target opaque.A-9' }]);
  expect(await page.evaluate(() => {
    const [request] = window.requests;
    return request.ticket.length === 36 &&
      request.connectionGeneration === window.visibleSession.control.snapshot.presentationGeneration;
  })).toBe(true);
  await expect(time('WG7')).not.toHaveText(before);
  const accepted = { state: 'accepted', ownerStatus: 'SUCCESS', executionOutcome: 'accepted',
    executionCompleted: false, acceptedWorkGroupIds: ['WG3'] };
  await push({ groups, receipt: accepted });
  await expect(wg).toContainText('Resume accepted');
  await push({ groups: [{ ...offer, state: 'pending' }] });
  await expect(wg).toContainText('Awaiting dispatch');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await push({ groups: [{ ...offer, state: 'waiting_capacity' }] });
  await expect(wg).toContainText('재개 예약');
  await expect(wg.locator('.execution-state')).toHaveAttribute('title', /실행 가능한/);
  await expect(time('WG3')).toHaveText('00:35');
  await shot(panel, info, 'reserved');
  await push({ groups: [] });
  await expect(time('WG3')).toHaveText('00:35');
  await commit(page, group('WG3', 'running'));
  await expect(wg.locator('.execution-state')).toHaveAttribute('data-status', 'running');
  await expect(time('WG3')).not.toHaveText('00:35');
  await shot(panel, info, 'running');
  expect(await sent()).toHaveLength(1);
  const failure = { work_group_id: 'WG3', resume_target: offer.target, status: 'FAILURE',
    live_resume_outcome: 'completed', actual_result: 'Checkpoint failed' };
  await commit(page, group('WG3', 'failed'));
  await push({ groups: [], results: [failure] });
  await push({ groups: [], results: [failure] });
  await expect(page.locator('.runner-status-incident').filter({ hasText: /WG3.*Checkpoint failed/ })).toHaveAttribute('data-tone', 'error');
  await expect(play).toHaveCount(0);
  await push({ groups: [{ ...offer, target: 'opaque.B' }], results: [failure] });
  await expect(play).toHaveAttribute('title', 'WG3 재개 시도');
  await play.click();
  await expect.poll(sent).toHaveLength(2);
  const refreshes = () => page.evaluate(() => window.__nativeFixture.observationReads.length);
  const priorReads = await refreshes();
  await push({ groups: [], receipt: { state: 'rejected', code: 'ISSUE_RUN_RESUME_TARGET_CHANGED',
    diagnostics: ['Refresh required'] } });
  await expect(page.locator('.runner-status-incident').filter({ hasText: /WG3.*Refresh required/ })).toHaveAttribute('data-tone', 'warning');
  await expect.poll(refreshes).toBeGreaterThan(priorReads);
  await expect(play).toHaveCount(0);
  await push({ groups: [{ ...offer, target: 'opaque.C' }] });
  await play.click();
  await expect.poll(sent).toHaveLength(3);
  await push({ groups: [], receipt: accepted });
  await push({ groups: [], results: [{ ...failure, resume_target: 'opaque.C',
    live_resume_outcome: 'cancelled', actual_result: 'Pause requested' }] });
  await expect(page.locator('.runner-status-incident').filter({ hasText: /WG3.*Pause requested/ })).toHaveAttribute('data-tone', 'result');
  await expect(wg).not.toContainText('재개 요청');
  expect(await sent()).toHaveLength(3);
});

for (const outcome of ['failure', 'not-sent']) {
  test(`Individual WG3 retries the current offer after ${outcome}`, async ({ page }) => {
    const { panel, run, group, push, offer } = await resumeFixture(page);
    await install(page, [activity('i', 'issue', 'issue_run', run), group('WG3', 'interrupted')]);
    await panel.locator(':scope > button').click();
    const groups = [offer];
    await push({ groups });
    const play = panel.getByRole('button', { name: 'Resume WG3' });
    const failure = { work_group_id: 'WG3', resume_target: offer.target, status: 'FAILURE',
      live_resume_outcome: 'completed', actual_result: 'Checkpoint failed' };
    const results = outcome === 'failure' ? [failure] : [];
    if (outcome === 'not-sent') await page.evaluate(() => { window.rejectAdmission = true; });
    await play.click();
    if (outcome === 'failure') {
      await expect(panel).toContainText('Requesting resume');
      await push({ groups: [], receipt: { state: 'accepted', executionOutcome: 'accepted',
        executionCompleted: false, acceptedWorkGroupIds: ['WG3'] } });
      await expect(panel).toContainText('Resume accepted');
      await commit(page, group('WG3', 'running'));
      const wg = panel.locator('.execution-row').filter({ hasText: 'WG3' });
      await expect(wg.locator('.execution-state')).toHaveAttribute('data-status', 'running');
      await commit(page, group('WG3', 'failed'));
      await push({ groups, results });
    }
    const notice = page.getByRole('button', { name: outcome === 'failure'
      ? /WG3.*Checkpoint failed/ : /WG3.*Command not sent/ });
    await expect(notice).toHaveCount(1);
    expect(await play.isVisible()).toBe(true);
    await expect(play).toBeEnabled();
    expect(await page.evaluate(() => window.requests.length)).toBe(1);
    await play.click();
    await expect(panel).toContainText('Requesting resume');
    await push({ groups, results });
    await expect(panel).toContainText('Requesting resume');
    await expect(notice).toHaveCount(0);
    const requests = await page.evaluate(() => window.requests);
    const command = '/resume --work-group-id WG3 --if-target opaque.A-9';
    expect(requests.map(r => r.command)).toEqual([command, command]);
    expect(requests[1].ticket).toBeTruthy();
    expect(requests[1].ticket).not.toBe(requests[0].ticket);
  });
}

test('Individual WG3 and WG5 admissions remain independent across delayed receipts', async ({ page }) => {
  const { owner, panel, run, group, push, offer } = await resumeFixture(page);
  const other = { ...offer, work_group_id: 'WG5', target: 'other.5' };
  const groups = [offer, other];
  await install(page, [activity('i', 'issue', 'issue_run', run), group('WG3', 'failed'), group('WG5', 'failed')]);
  await panel.locator(':scope > button').click();
  await push({ groups });
  const play = id => panel.getByRole('button', { name: 'Resume ' + id });
  await expect(panel.locator('.execution-tree [aria-expanded]')).toHaveCount(0);
  await play('WG3').evaluate(button => { button.click(); button.click(); });
  await expect(panel).toContainText('Requesting resume');
  await expect(play('WG5')).toBeEnabled();
  expect(await page.evaluate(() => window.visibleSession.control.commands.blocks('/run'))).toBe(true);
  await play('WG5').press('Space');
  await expect(panel.locator('.execution-spinner')).toHaveCount(2);
  await push({ groups, receipt: { state: 'accepted', ownerStatus: 'SUCCESS', executionCompleted: true } });
  await expect(panel.locator('.execution-spinner')).toHaveCount(1);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, { control } = f.sessions.get(id);
    Object.assign(control.results[0], { state: 'accepted', phase: 'completed', ownerStatus: 'SUCCESS',
      executionCompleted: false, executionOutcome: 'accepted', acceptedWorkGroupIds: ['WG3'] });
    await f.publish(id);
  }, owner);
  await expect(panel).toContainText('Resume accepted');
  await push({ groups });
  await expect(play('WG5')).toBeEnabled();
  await expect(play('WG3')).toHaveCount(0);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, { control } = f.sessions.get(id);
    control.presentationGeneration++;
    delete control.observation.issue_run_group_resume;
    await f.publish(id);
  }, owner);
  await expect(panel).not.toContainText('Resume accepted');
  await expect(panel.locator('.execution-resume')).toHaveCount(0);
  expect(await page.evaluate(() => window.requests.map(r => r.command))).toEqual([
    '/resume --work-group-id WG3 --if-target opaque.A-9', '/resume --work-group-id WG5 --if-target other.5',
  ]);
});

test('Individual WG3 reconciles uncertain delivery without replaying retained results', async ({ page }) => {
  const { panel, run, group, push, offer } = await resumeFixture(page);
  await install(page, [activity('i', 'issue', 'issue_run', run), group('WG3', 'failed')]);
  await panel.locator(':scope > button').click();
  const prior = { issue_run_id: run.run_id, work_group_id: 'WG3', resume_target: offer.target,
    status: 'FAILURE', actual_result: 'Previous attempt' };
  const sample = { groups: [offer], results: [prior] };
  await push(sample);
  await panel.locator('.execution-resume').click();
  await expect(panel).toContainText('Requesting resume');
  await push({ ...sample, receipt: { phase: 'queued', state: 'outcome-unknown',
    code: 'CONTROL_COMPLETION_TIMEOUT' } });
  await expect(panel.locator('.execution-spinner, .execution-resume')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Previous attempt/ })).toHaveCount(0);
  await push({ ...sample, receipt: { state: 'failure', code: 'DISPATCH_FAILED', groupResults: [
    { ...prior, actual_result: 'Dispatch declined', live_resume_outcome: 'rejected' },
    { ...prior, resume_target: 'another', actual_result: 'Different target' },
  ] } });
  await expect(page.locator('.runner-status-incident').filter({ hasText: /WG3.*Dispatch declined/ })).toHaveAttribute('data-tone', 'error');
  await expect(page.getByRole('button', { name: /Different target/ })).toHaveCount(0);
  expect(await page.evaluate(() => window.requests.length)).toBe(1);
});

test('Individual WG3 offer is optional for manual named and bare IssueRun resume', async ({ page }) => {
  const { push } = await resumeFixture(page);
  const input = page.locator('.runner-composer textarea');
  const commands = ['/resume --work-group-id WG3', '/resume'];
  for (const [index, command] of commands.entries()) {
    await input.fill(command);
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.requests.map(r => r.command)))
      .toEqual(commands.slice(0, index + 1));
    await push({ receipt: { state: 'accepted', ownerStatus: 'SUCCESS', executionCompleted: true } });
  }
});

test('Issue ir-197, independent group generations and recovery wording', async ({ page }, info) => {
  const panel = page.locator('.execution-activity'), primary = panel.locator(':scope > button');
  const issue = activity('i', 'issue', 'issue_run', { run_id: 'ir-197' },
    'IssueRun ir-197 · Waiting for required user action · Approve scope', null, 'waiting_for_input');
  const group = id => activity(id, 'work_group', id, { work_group_id: id,
    candidate_generation_id: id === 'A' ? '1' : '3' }, '', 'i');
  const reviewer = { ...activity('r', 'issue_role', 'reviewer_plan', {}, '', 'A'), invocation_ordinal: 2 };
  await install(page, [issue, group('A'), group('B'), reviewer]);
  await expect(primary).toHaveAttribute('title', 'Issue ir-197 · Approve scope · Awaiting response');
  await shot(panel, info, 'ir-197-wait-en-v2');
  await primary.click();
  await expect(panel.locator('strong')).toHaveText(['Issue ir-197', 'A', 'Plan Reviewer #2', 'B #3']);
  await shot(panel, info, 'ir-197-expanded-en-v2');
  await commit(page, activity('r', 'issue_role', 'reviewer_revision', {}, '', 'A', 'waiting_result'));
  await expect(panel.getByTitle('Revision Reviewer · Checking result')).toHaveCount(1);
  const recovery = activity('o', 'operation', 'recovery', { task_number: '7391', operation_category: 'recovery' },
    'Restoring historical presentation', null, 'checking');
  await install(page, [recovery], 1);
  await expect(panel.locator('.execution-row')).toHaveAttribute('title', 'Task 7391 · Restoring history · Checking');
  await shot(panel, info, 'recovery-en-v1');
  await commit(page, { ...recovery, status: 'failed', detail: 'History unavailable · Retry with access' });
  await expect(panel).toContainText('Retry with access');
  await expect(panel).toContainText('Failed');
  await commit(page, activity('o', 'operation', 'auto_resume', { operation_category: 'auto_resume',
    run_mode: 'issue-run', run_id: 'ir-197' }, 'Weekly reset', null, 'waiting_for_retry'));
  await expect(panel.locator('.execution-row')).toHaveAttribute('title', 'Issue ir-197 · Auto-resume · Weekly reset · Waiting to retry');
  await shot(panel, info, 'auto-resume-en-v1');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await expect(panel.locator('strong')).toHaveText('이슈 ir-197');
  await commit(page, { ...recovery, associations: { operation_category: 'recovery',
    run_mode: 'issue-run', run_id: 'ir-197' }, status: 'resuming' });
  await expect(panel.locator('.execution-row')).toHaveAttribute('title', '이슈 ir-197 · 실행 기록 복원 · 복구 중');
  await commit(page, recovery);
  await expect(panel.locator('.execution-row')).toHaveAttribute('title', '작업 7391 · 실행 기록 복원 · 확인 중');
  await shot(panel, info, 'recovery-ko-v1');
  await commit(page, { ...recovery, associations: { operation_category: 'recovery' } });
  await expect(panel.locator('strong')).toHaveText('실행 기록 복원');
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
  await expect(row).toHaveAttribute('title', '직접 실행 · 결과 확인 중');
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
  await expect(panel.getByTitle('Merge Resolver · 리소스 정리 중')).toHaveCount(1);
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
  await expect(panel).toContainText('Awaiting response');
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
  await expect(panel).toContainText('응답 대기');
  await expect(panel).toContainText('실행 중');
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  await page.keyboard.press('Escape');
  await capture(page, info, 'waiting-ko');
});

test('Independent roots stay separate and clipped durations sleep', async ({ page }) => {
  const baseline = await clocks(page);
  await show(page, 'wait-many');
  const header = page.locator('.execution-activity > button');
  await expect(header).toContainText('Awaiting response');
  await expect(header).toContainText('2 independent operations');
  await expect(header.locator('.execution-count')).toHaveCount(0);
  await header.click();
  const tree = page.locator('.execution-tree');
  await expect(tree.locator(':scope > li')).toHaveCount(9);
  await expect(tree.locator(':scope > li > [data-child="false"]')).toHaveCount(2);
  await expect(tree).not.toContainText('Issue IR-31');
  await expect(tree).toContainText('Stopping');
  await expect(tree).toContainText('Paused · Cleanup pending');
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

async function enableGeometry(page) {
  await enableWindowsGeometry(page);
  await expect.poll(() => page.evaluate(() => {
    const p = window.visibleSession.presentation;
    return p.terminal.rows === p.measuredGeometry().rows;
  })).toBe(true);
}

test('Activity resizing retains terminal history, selection and page navigation', async ({ page }) => {
  await enableGeometry(page);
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
  const beforeDrag = await state();
  await dragBoundary(page, 65);
  await expect.poll(async () => (await state())[3]).toBeLessThan(beforeDrag[3]);
  expect((await state()).slice(0, 3)).toEqual(initial.slice(0, 3));
  await expect(rows).toContainText('line-0');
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
  await expect(page.locator('.execution-activity [data-spinning]')).toHaveCount(0);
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

test('Windows minimization pauses the visible document clock until restored', async ({ page }) => {
  test.skip(!await page.evaluate(() => navigator.userAgent.includes('Windows')));
  const resize = (width, height) => page.evaluate(payload =>
    window.__nativeFixture.nativeEvent('tauri://resize', payload), { width, height });
  const baseline = await clocks(page);
  await show(page, 'tree');
  const time = page.locator('.execution-activity > button .execution-time');
  await expect.poll(() => clocks(page)).toBe(baseline + 1);
  await resize(0, 0);
  await expect.poll(() => clocks(page)).toBe(baseline);
  const frozen = await time.innerText();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => clocks(page)).toBe(baseline);
  await resize(1280, 800);
  await expect.poll(() => clocks(page)).toBe(baseline + 1);
  await expect(time).not.toHaveText(frozen);
});

test('Role shapes follow structured subjects and statuses use localized text without glyphs', async ({ page }) => {
  const panel = page.locator('.execution-activity');
  const roles = ['Interpreter', 'Planner', 'Worker', 'Reviewer', 'research', 'Artist', 'Reporter', 'merge_resolver'];
  const subjects = ['task', 'issue', 'direct', 'work_group', 'operation'].map(kind =>
    activity(kind, kind, 'Worker', {}, '', null, 'paused'));
  const worker = name => activity('s', 'issue_role', name, {}, '', null, 'paused');
  const outlines = new Set();
  for (const sample of [...subjects, ...roles.map(worker)]) {
    await install(page, [sample]);
    const svg = panel.locator('.execution-icon');
    await expect(svg).toHaveCSS('animation-name', 'none');
    outlines.add(await svg.locator('path').getAttribute('d'));
  }
  expect(outlines.size).toBe(subjects.length + roles.length);
  const outline = panel.locator('.execution-icon path');
  await commit(page, worker('Interpreter'));
  const interpreter = await outline.getAttribute('d');
  await commit(page, worker('issue_interpreter'));
  await expect(panel.locator('.execution-row strong')).toHaveText('Interpreter');
  await expect(outline).toHaveAttribute('d', interpreter);
  await commit(page, worker('Reviewer'));
  const reviewer = await outline.getAttribute('d');
  for (const name of ['reviewer_revision', 'reviewer_plan', 'plan_reviewer', 'revision_reviewer']) {
    await commit(page, { ...worker(name), invocation_ordinal: 5 });
    await expect(outline).toHaveAttribute('d', reviewer);
  }

  const state = panel.locator('.execution-state');
  await commit(page, { ...worker('Reviewer'), status: 'future_status' });
  await expect(state).toHaveText('Status unverified');
  await expect(state).toHaveAttribute('data-tone', 'exception');
  await commit(page, activity('s', 'agent', 'research', { operation_category: 'usage' }));
  await expect(panel.locator('.execution-row strong')).toHaveText('Researcher');
  const time = panel.locator('.execution-time');
  const position = () => time.evaluate(el => el.getBoundingClientRect().left);
  const left = await position();
  for (const [tone, list] of Object.entries({
    success: 'running verified_live completed resumed continued',
    transition: 'starting preparing resuming settling checking waiting_result sending writing selected checkpointed',
    neutral: 'waiting pending waiting_for_retry resume_ready admitted settled retired suspended stopped ' +
      'exited requested eligible ready claimed released',
    control: 'waiting_for_input paused interrupt_pending stopping cancelled',
    exception: 'blocked unverified unsettled interrupted terminated authorization_required expired',
    failure: 'failed',
  })) {
    for (const status of list.split(' ')) {
      await commit(page, { ...worker('Reviewer'), status });
      await expect(state).toHaveAttribute('data-tone', tone);
      await expect(state).not.toBeEmpty();
      await expect(state).toHaveCSS('text-align', 'right');
      expect(await position()).toBe(left);
    }
  }
  await expect(panel.locator('svg.execution-node > circle')).toHaveCount(1);
  await expect(panel.locator('svg:not(.execution-icon, .execution-node)')).toHaveCount(0);
  await commit(page, activity('s', 'direct', 'direct', { operation_category: 'direct', execution_id: 'turn' },
    '', null, 'waiting_for_input'));
  await expect(state).toHaveText('Authorization required');
  await expect(state).toHaveAttribute('data-tone', 'exception');
  await commit(page, activity('s', 'operation', 'auto_resume', { operation_category: 'auto_resume' },
    '', null, 'stopping'));
  await expect(state).toHaveText('Stopping');
  await expect(state).toHaveAttribute('data-tone', 'neutral');
  const specialist = activity('s', 'specialist', 'Researcher', {}, '', null, 'completed');
  await commit(page, { ...specialist, settlement: 'unsettled' });
  await expect(state).toHaveText('Completed · Cleanup pending');
  await expect(state).toHaveAttribute('data-tone', 'transition');
  await commit(page, { ...specialist, status: 'terminated', settlement: 'unsettled' });
  await expect(state).toHaveText('Terminated · Cleanup pending');
  await expect(state).toHaveAttribute('data-tone', 'exception');
  await commit(page, { ...specialist, status: 'failed', settlement: 'unsettled' });
  await expect(state).toHaveText('Failed · Cleanup pending');
  await expect(state).toHaveAttribute('data-tone', 'failure');
  await commit(page, { ...specialist, status: 'interrupted', settlement: 'settled' });
  await expect(state).toHaveText('Interrupted');
  await expect(state).toHaveAttribute('data-tone', 'exception');
  await commit(page, { ...worker('Reviewer'), status: 'retained' });
  await expect(state).toHaveCount(0);
  await commit(page, activity('s', 'operation', 'recovery', { operation_category: 'recovery' },
    '', null, 'verified_live', 36000));
  await expect(state).toHaveText('Recovering');
  await expect(time).toHaveText(/^10:00:/);
  expect(await position()).toBe(left);
  await expect.poll(() => clocks(page)).toBeGreaterThan(0);
  const active = await clocks(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => clocks(page)).toBe(active - 1);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => clocks(page)).toBe(active);
});

async function dragBoundary(page, distance, release = true) {
  const grip = page.locator('.execution-resize');
  const { x, y, width, height } = await grip.boundingBox();
  const center = x + width / 2, start = y + height / 2;
  await page.mouse.move(center, start);
  await page.mouse.down();
  await page.mouse.move(center, start - distance, { steps: 16 });
  if (release) await page.mouse.up();
}

test('Drag preview commits once and respects banner and pagination geometry', async ({ page }, info) => {
  await show(page, 'tree');
  const header = page.locator('.execution-activity > button');
  await header.click();
  const grip = page.locator('.execution-resize');
  const auto = (await measure(page)).height;
  const height = async () => (await measure(page)).height;
  await dragBoundary(page, 80, false);
  expect(await height()).toBe(auto);
  await page.mouse.up();
  const requested = Math.round(auto + 80);
  expect(await height()).toBe(requested);
  await dragBoundary(page, -50);
  expect(await height()).toBe(requested - 50);
  await dragBoundary(page, 45, false);
  await grip.dispatchEvent('pointercancel', { pointerId: 1 });
  await page.mouse.up();
  expect(await height()).toBe(requested - 50);
  await header.click();
  expect(await height()).toBe(40);
  await header.click();
  expect(await height()).toBe(requested - 50);
  await grip.dblclick();
  expect(await height()).toBe(auto);
  await grip.press('Home');
  expect(await height()).toBe(40);
  await grip.press('ArrowUp');
  expect(await height()).toBe(80);
  await grip.press('ArrowDown');
  expect(await height()).toBe(40);
  await grip.press('Enter');
  expect(await height()).toBe(auto);

  const bounds = () => page.evaluate(() => {
    const rect = s => document.querySelector(s)?.getBoundingClientRect();
    const log = rect('.runner-log-viewport'), pages = rect('.work-pages');
    const banners = rect('.runner-output-diagnostics');
    const box = rect('.execution-activity');
    return { height: box.height, log: log.height, top: log.top, pages: pages.top, gap: box.top - pages.bottom,
      banner: banners?.bottom ?? 0, pageHeight: pages.height, composer: rect('.composer').bottom };
  });
  async function check(label) {
    await expect.poll(async () => (await bounds()).pages - (await bounds()).top).toBeGreaterThanOrEqual(0);
    const b = await bounds();
    console.log(label, b);
    expect(b.top).toBeGreaterThanOrEqual(b.banner);
    expect(b.gap).toBe(6);
    expect(b.composer).toBeLessThanOrEqual(page.viewportSize().height);
    expect(await measure(page)).toMatchObject({ top: 6, bottom: 6 });
    await expect(page.locator('.work-pages')).toBeInViewport({ ratio: 1 });
    await page.locator('.work-pages button:enabled').first().click({ trial: true });
    return b.height;
  }
  await grip.press('End');
  const max = await check('maximum');
  await page.locator('.terminal-host textarea').press('Control+f');
  const search = page.locator('.log-search-controls');
  await expect(search).toBeVisible();
  await expect.poll(async () => {
    const box = await search.boundingBox();
    return box.y + box.height <= (await bounds()).pages;
  }).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(height).toBe(max);
  async function notify(title) {
    await page.evaluate(title => {
      const session = window.visibleSession;
      session.presentation.notifications.publish({}, { kind: 'recovery', title, tone: 'warning',
        text: 'Review the recovery target before continuing.' }, true);
      session.changed();
    }, title);
  }
  await notify('Recovery available');
  const banners = page.locator('.runner-status-toggle');
  await expect(banners).toHaveCount(1);
  const single = await check('single');
  expect(single).toBeLessThan(max);
  await notify('Previous session ended');
  await expect(banners).toHaveCount(2);
  const stack = await check('stack');
  expect(stack).toBeLessThan(single);
  await banners.first().click();
  expect(await check('expanded')).toBeLessThan(stack);
  await page.mouse.move(0, 0);
  await capture(page, info, 'maximum-stack');
  await page.setViewportSize({ width: 850, height: 550 });
  expect(await check('short')).toBeLessThan(stack);
  await page.setViewportSize({ width: 1280, height: 800 });
  for (let i = 0; i < 2; i++) {
    if (!await page.locator('.runner-status-dismiss').count()) await banners.first().click();
    await page.locator('.runner-status-dismiss').first().click();
  }
  await expect.poll(height).toBe(max);
  for (const title of ['Recovery available', 'Previous session ended']) {
    await notify(title);
    await grip.press('Home');
    expect(await height()).toBe(40);
    await grip.press('Enter');
    expect(await height()).toBe(auto);
  }
  for (let i = 0; i < 2; i++) {
    await banners.first().click();
    await page.locator('.runner-status-dismiss').first().click();
  }
  // The current Hub always mounts pagination. Exercise its absence as a layout fixture.
  await page.locator('.work-pages').evaluate(node => node.remove());
  await expect.poll(async () => Number(await grip.getAttribute('aria-valuemax'))).toBeGreaterThan(max);
  await grip.press('End');
  const bare = await measure(page);
  console.log('without pagination', bare);
  expect(bare.log).toBeGreaterThanOrEqual(await page.locator('.xterm-rows > div').first().evaluate(row =>
    row.getBoundingClientRect().height));
  await grip.press('Enter');
  expect(await height()).toBe(auto);
});

test('Large hierarchy isolates drag and quiet rows from rendering and geometry', async ({ page }, info) => {
  await enableGeometry(page);
  const records = [activity('i', 'issue', 'issue_run', { run_id: 'ir-198' }, 'Workspace layout and validation')];
  for (let i = 1; i <= 20; i++) {
    const id = 'WG' + i;
    const ids = { work_group_id: id, candidate_generation_id: '2', task_number: String(7390 + i) };
    records.push(activity(id, 'work_group', id, ids, 'AgentRunnerHub', 'i'));
    for (const [n, role, status] of [[1, 'planner', 'completed'], [2, 'worker', 'running'],
      [3, 'reviewer_revision', 'waiting'], [4, 'reporter', 'paused']]) {
      records.push({ ...activity(id + '-' + n, 'issue_role', role, ids, '', id, status),
        invocation_ordinal: i + 1 });
    }
  }
  const baseline = await clocks(page);
  await install(page, records.map((record, order) => ({ ...record, order, elapsed: null })));
  const header = page.locator('.execution-activity > button');
  await header.click();
  const tree = page.locator('.execution-tree');
  await expect(tree.locator('.execution-row')).toHaveCount(100);
  await expect.poll(() => clocks(page)).toBe(baseline);
  await expect.poll(() => page.evaluate(() => window.commits)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => {
    const p = window.visibleSession.presentation;
    return p.terminal.rows === p.measuredGeometry().rows;
  })).toBe(true);
  await page.evaluate(() => {
    const p = window.visibleSession.presentation;
    window.stats = { layouts: 0, measures: 0, resizes: 0, writes: 0, requests: [], commits: window.commits };
    const resize = new ResizeObserver(() => window.stats.layouts++);
    resize.observe(document.querySelector('.terminal-host'));
    for (const [owner, name, key] of [[p, 'measuredGeometry', 'measures'], [p, 'resize', 'resizes'],
      [p.terminal, 'write', 'writes']]) {
      const original = owner[name];
      owner[name] = function (...args) { window.stats[key]++; return original.apply(this, args); };
    }
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (command, args) => {
      window.stats.requests.push(command);
      return invoke(command, args);
    };
  });
  const read = () => page.evaluate(() => ({ ...window.stats, commits: window.commits - window.stats.commits }));
  await expect.poll(async () => (await read()).layouts).toBe(1);
  expect(await page.locator('.execution-activity').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  console.log('idle', await read());
  expect(await read()).toMatchObject({ layouts: 1, measures: 0, resizes: 0, writes: 0, commits: 0 });
  await dragBoundary(page, 185, false);
  console.log('drag', await read());
  expect(await read()).toMatchObject({ layouts: 1, measures: 0, resizes: 0, writes: 0, commits: 0 });
  await page.mouse.up();
  await expect.poll(async () => (await read()).resizes).toBe(1);
  console.log('release', await read());
  expect((await read()).layouts).toBe(2);
  await page.mouse.move(0, 0);
  await capture(page, info, 'large-hierarchy');
  await tree.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(tree.getByText('WG20 #2')).toBeInViewport();
  await expect(tree.locator('.execution-state').first()).not.toBeInViewport();
  await header.click();
  await expect(tree).toHaveCount(0);
  await expect(page.locator('.execution-state')).toHaveCount(1);
  await page.evaluate(() => {
    const store = window.visibleSession.presentation.pages.activity;
    store.publish({ ...store.getSnapshot(), presenting: false });
  });
  await expect(page.locator('.execution-state')).toHaveCount(0);
});

test('Panel heights follow Runner tabs and are retired on close', async ({ page }) => {
  const header = page.locator('.execution-activity > button');
  const grip = page.locator('.execution-resize');
  await show(page, 'tree');
  await header.click();
  const auto = (await measure(page)).height;
  await grip.press('Home');
  await grip.press('ArrowUp');
  await create(page);
  await show(page, 'tree');
  await header.click();
  expect((await measure(page)).height).toBe(auto);
  await grip.press('End');
  const tabs = page.locator('.runner-row .nav-row');
  await tabs.first().click();
  expect((await measure(page)).height).toBe(80);
  await dragBoundary(page, 30, false);
  await tabs.last().evaluate(button => button.click());
  await page.mouse.up();
  expect((await measure(page)).height).toBeGreaterThan(auto);
  await tabAction(page.locator('.runner-row').last(), 'close');
  if (await page.locator('.tab-close-dialog').isVisible()) await page.locator('.tab-close-confirm').click();
  await expect(tabs).toHaveCount(1);
  expect((await measure(page)).height).toBe(80);
  await create(page);
  await show(page, 'tree');
  await header.click();
  expect((await measure(page)).height).toBe(auto);
});

test('Review active and inactive roles together with retained Researcher ancestry', async ({ page }, info) => {
  await page.setViewportSize({ width: 1140, height: 1080 });
  const roles = [
    ['Interpreter', 'completed'], ['Planner', 'waiting_for_input'], ['Worker', 'starting'],
    ['Reviewer', 'blocked'], ['Researcher', 'retained'], ['Artist', 'preparing'],
    ['Reporter', 'failed'], ['Merge Resolver', 'settling'], ['Plan Reviewer', 'waiting_for_retry'],
    ['Revision Reviewer', 'interrupted'], ['Worker', 'cancelled'], ['Researcher', 'unverified'],
    ['Reporter', 'paused'], ['Merge Resolver', 'interrupt_pending'],
  ];
  const issue = activity('i', 'issue', 'issue_run', { run_id: 'ir-199' }, 'Review project changes');
  const group = activity('g', 'work_group', 'WG4', { work_group_id: 'WG4' }, 'AgentRunnerHub', 'i');
  const interrupted = activity('g2', 'work_group', 'WG5', { work_group_id: 'WG5' }, '', 'i', 'interrupted');
  const revoked = activity('child', 'specialist', 'Researcher', {}, '', 'g2', 'cancelled');
  await install(page, [issue, { ...group, order: 1 }, { ...interrupted, order: 30 }, revoked,
    ...roles.map(([name, status], index) => ({
      ...activity(String(index), 'issue_role', name, {}, status === 'failed' ? 'Report destination unavailable' : '',
        name === 'Artist' ? '4' : 'g', status),
      order: index + 2, invocation_ordinal: index > 7 ? 2 : 1,
    }))]);
  await page.locator('.execution-activity > button').click();
  await page.locator('.execution-resize').press('End');
  const tree = page.locator('.execution-tree');
  await expect(tree.getByTitle('Researcher', { exact: true }).locator('.execution-state')).toHaveCount(0);
  await expect(tree.getByText('Report destination unavailable')).toBeVisible();
  await expect(tree.locator('.execution-row').last()).toBeInViewport({ ratio: 1 });
  await page.locator('.terminal-host textarea').focus();
  await page.mouse.move(0, 0);
  const panel = page.locator('.execution-activity');
  const colors = async () => {
    const values = await panel.locator('.execution-state').evaluateAll(states =>
      states.map(el => getComputedStyle(el).color));
    expect(new Set(values).size).toBe(6);
    await expect(panel.locator('[data-status="interrupted"]').first()).toHaveAttribute('data-tone', 'exception');
    await expect(panel.locator('[data-status="interrupted"]').last()).toHaveAttribute('data-tone', 'exception');
    await expect(panel.locator('[data-status="cancelled"]').last()).toHaveAttribute('data-tone', 'neutral');
    await expect(panel.locator('[data-status="failed"]')).toHaveAttribute('data-tone', 'failure');
    await expect(panel.locator(':scope > button .execution-state')).toHaveAttribute('data-tone', 'success');
    await expect(panel.locator('.execution-state svg')).toHaveCount(0);
  };
  await colors();
  await shot(panel, info, 'role-states');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await page.mouse.move(0, 0);
  await colors();
  await expect(panel).toContainText('응답 대기');
  await expect(panel).toContainText('일시 정지');
  await expect(panel).toContainText('작업 중단');
  await expect(panel).toContainText('중단 중');
  await shot(panel, info, 'role-states-ko');
});
