import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { externalWorkFixture } from '../fixtures/external-work.mjs';

const discovery = page => page.getByRole('combobox', { name: 'Discovery', exact: true });
const additional = async (page, name) => {
  const selected = page.locator('.workload-row[aria-pressed="true"]');
  const row = await selected.count() ? selected.first() : page.locator('.workload-row').first();
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name, exact: true }).click();
};

async function boot(page) {
  await page.addInitScript({ content: `(${(makeTransport => {
    const methods = ['scopes', 'projects', 'inventory', 'export.prepare', 'export.start', 'export.cancel',
      'cleanup.cancel', 'cleanup.reservations', 'cleanup.start', 'cleanup.bulk', 'tag.write',
      'operations.get', 'actions.discover', 'actions.resolve'];
    const workload = { kind: 'direct-run', identity: 'saved-direct-workload', target_folder: '', role_id: '', run_id: '' };
    const row = { workload, title: 'Saved Direct workload', classification: 'Inactive',
      folder: 'C:\\runs\\sample', actions: ['export.prepare', 'cleanup.start', 'open_folder'] };
    const listeners = new Map(), callbacks = new Map(), requests = [];
    const emit = (event, payload) => {
      for (const [id, args] of listeners) if (args.event === event) callbacks.get(args.handler)({ id, payload });
    };
    const fixture = window.fixture = { requests, cancel: false, rows: [row], updates: emit, actions: [],
      panelListening: () => [...listeners.values()].some(({ event }) => event === 'workload-management-operation'),
      navigate(page) {
        fixture.destination = { page };
        emit('workload-management-destination', null);
      } };
    let nextCallback = 0;
    const responses = {
      scopes: () => ({ kinds: [{ kind: 'direct-run', cleanup: true }, { kind: 'task-run', cleanup: true, bulk_cleanup: true },
        { kind: 'issue_runs', cleanup: true }, { kind: 'subagent-run', cleanup: true },
        { kind: 'design-run', cleanup: false }, { kind: 'art-run', cleanup: true }, { kind: 'runner-session', cleanup: false }],
        roles: [{ role_id: 'worker', name: 'Worker' }, { role_id: 'reviewer', name: 'Reviewer' }], export_folder: 'C:\\exports' }),
      projects: () => ({ projects: [{ owner: 'Project', project: 'Original' }, { owner: 'Project', project: 'Other' }] }),
      inventory: () => ({ rows: fixture.rows, complete: false, failures: [['unreadable', 'permission denied']],
        omitted_failures: 1, bulk_cleanup: [], cancel_project_waiting: false }),
      'export.prepare': () => ({ base_archive: 'C:\\exports\\saved.zip', collision: !!fixture.collision,
        strategies: fixture.collision ? ['overwrite', 'numbered'] : [] }),
      'export.start': () => ({ operation_id: 'export-in-original-process' }),
      'export.cancel': () => { fixture.cancel = true; return { cancellation_requested: true }; },
      'cleanup.start': () => ({ operation_id: 'cleanup-in-original-process' }),
      'cleanup.cancel': () => { fixture.cancel = true; return { cancelled: true }; },
      'tag.write': ({ tag }) => ({ tag }),
      'cleanup.reservations': () => ({ reservations: fixture.cancel ? [] : [{ workload, state: 'queued', position: 2, can_cancel: true }] }),
      'operations.get': ({ operation_id }) => ({
        operation_id, kind: operation_id.split('-')[0],
        state: fixture.cancel || fixture.cleanupResult || fixture.exportResult ? 'settled'
          : operation_id.startsWith('cleanup') ? 'queued' : 'running',
        can_cancel: !fixture.cancel, result: fixture.cancel ? (operation_id.startsWith('cleanup')
          ? { status: 'skipped', failure_code: 'reservation_cancelled' } : { status: 'cancelled' }) : undefined,
        ...((fixture.cleanupResult || fixture.exportResult) && { result: fixture.cleanupResult || fixture.exportResult }),
      }),
      'actions.discover': () => ({ rows: fixture.actionRows ?? [], complete: true, diagnostics: [] }),
      'actions.resolve': () => ({ rows: [
        { workload, title: 'Historical run', eligible: true, reference: { generation: 'one' },
          delivery: { operation: 'recovery.adopt', fields: { api_version: 1, reference: { generation: 'one' } } } },
        { workload, title: 'Historical run', eligible: false, reference: { generation: 'two' },
          unavailable: { status: 'unavailable', code: 'SOURCE_UNAVAILABLE', reason: 'Source is unavailable' } },
      ], complete: true, diagnostics: [] }),
    };
    const transport = makeTransport(fixture, methods, async (method, params) =>
      await fixture.reply?.(method, params) ?? {
        outcome: ['export.start', 'cleanup.start', 'cleanup.bulk'].includes(method) ? 'accepted' : 'success',
        result: responses[method](params),
      });
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      transformCallback(fn) { callbacks.set(++nextCallback, fn); return nextCallback; },
      unregisterCallback(id) { callbacks.delete(id); },
      async invoke(command, args) {
        switch (command) {
          case 'plugin:event|listen': listeners.set(args.handler, args); return args.handler;
          case 'plugin:event|unlisten': listeners.delete(args.eventId); return;
          case 'plugin:event|emit_to':
            if (args.event === 'workload-recovery-watch') fixture.watch = args.payload;
            if (args.event.startsWith('workload-action-')) fixture.actions.push(args);
            if (args.event === 'workload-management-result') (fixture.results ??= []).push(args.payload);
            if (args.event === 'workload-management-operation' || args.event === 'workload-management-operation-cancel' || args.event === 'workload-management-operation-retry') {
              (fixture.panelEvents ??= []).push(args);
              emit(args.event, args.payload);
            }
            return;
          case 'plugin:clipboard-manager|write_text': fixture.copied = args.text; return;
          case 'workload_management_appearance': return { language: 'en', theme: 'light' };
          case 'workload_management_destination': {
            const destination = fixture.destination ?? null;
            fixture.destination = undefined;
            return destination;
          }
          case 'workload_management_submit': {
            const { jobId, method, presentation } = args;
            (fixture.admissions ??= []).push({ key: { owner: 'workload-management', id: jobId }, method, presentation });
            return transport.submit(args);
          }
          case 'external_work_observe':
            fixture.externalObservation = payload => args.updates.onmessage(payload);
            return;
          case 'workload_management_cancel': return transport.cancel(args);
          case 'workload_management_open_folder':
            (fixture.folders ??= []).push(args.path);
            if (fixture.folderFailure) throw Error('The Runner folder is unavailable');
            return;
          default: throw Error(command);
        }
      },
    };
  }).toString()})(${externalWorkFixture.toString()});` });
  await page.goto('/?workload-management');
  await expect(page.getByRole('button', { name: 'Saved Direct workload', exact: false })).toBeVisible();
}

async function mountPanel(page) {
  await page.evaluate(async () => {
    const { mountPanel } = await import('/tests/e2e/workload-panel-fixture.tsx');
    mountPanel();
  });
  await expect.poll(() => page.evaluate(() => window.fixture.panelListening() && !!window.fixture.externalObservation)).toBe(true);
  return page.locator('.hub-operation-panel');
}

async function residualBatch(page, size) {
  await boot(page);
  const panel = await mountPanel(page);
  await page.evaluate(size => {
    const f = window.fixture;
    const all = Array.from({ length: size }, (_, i) => ({
      ...f.rows[0], title: 'Example ' + (100 + i), title_kr: '검증된 제목 ' + (100 + i),
      workload: { ...f.rows[0].workload, kind: 'task-run', target_folder: 'Original', identity: String(100 + i) },
    }));
    f.live = structuredClone(all);
    f.reply = (method, params) => {
      if (method === 'inventory') return { outcome: 'success', result: { rows: structuredClone(f.live),
        complete: true, failures: [], omitted_failures: 0, bulk_cleanup: [], cancel_project_waiting: false } };
      if (method === 'cleanup.start') return { outcome: 'accepted', result: { operation_id: params.workload.identity } };
      if (method !== 'operations.get') return;
      const id = params.operation_id;
      const { workload } = all.find(row => row.workload.identity === id);
      const current = f.live.find(row => row.workload.identity === id);
      const unresolved = current?.unresolved?.slice(1) ?? (Number(id) < 103 ? [
        { resource_kind: 'file', operation: 'unlink', failure_code: 'sharing', winerror: 32,
          path: 'C:\\runs\\' + 'deep-folder\\'.repeat(15) + 'occupied.txt', native_detail: 'sharing violation' },
        { resource_kind: 'directory', operation: 'enumerate', failure_code: 'permission', winerror: 5,
          path: '/private/blocked', observation_failure: { failure_code: 'observe_failed', stderr: 'line one\nline two' } },
      ] : []);
      const state = { deletion_state: 'deletion_incomplete', unresolved, remaining_count: unresolved.length,
        retry_available: true, actions: ['cleanup.start'] };
      if (unresolved.length) Object.assign(current, state);
      else f.live = f.live.filter(row => row !== current);
      return { outcome: 'success', result: { state: 'settled', operation_id: id, kind: 'cleanup', result:
        unresolved.length ? { ...state, workload, status: 'partial', outcome: 'deletion_incomplete' }
          : { workload, status: 'removed', outcome: 'removed' } } };
    };
  }, size);
  await page.locator('.workload-scopes').getByRole('button', { name: 'Task Run' }).click();
  await expect(workloadRow(page, '100')).toBeVisible();
  await workloadRow(page, '100').focus();
  await page.keyboard.press('Control+a');
  await additional(page, 'Delete Workload');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  await expect(workloadRow(page, '100')).toContainText('Deletion incomplete · 2 remaining');
  return panel;
}

test('counts six deletions and retries only the exact residual task from the narrow panel', async ({ page }, info) => {
  const panel = await residualBatch(page, 6);
  await page.evaluate(() => window.fixture.updates('workload-management-appearance', { language: 'ko', theme: 'black' }));
  await expect(workloadRow(page, '100')).toContainText('삭제 미완료 · 2개');
  await expect(workloadRow(page, '100')).toContainText('검증된 제목');
  await expect(page.locator('.workload-latest')).toContainText('6개 처리 · 성공 3 · 삭제 미완료 3');
  await expect(page.locator('.workload-log-bar button')).toHaveAttribute('aria-expanded', 'true');
  await openGroupHistory(page);
  const member = page.locator('.workload-log-row:has(button[title="100"])');
  await expect(member).toContainText('삭제 미완료 · 2개');
  await member.click();
  await expect(page.locator('.workload-residuals')).toContainText('observe_failed');
  await page.locator('.workload-effect > details > summary').click();
  await expect(page.locator('.workload-effect > details')).toContainText('partial');
  await member.click();
  await page.screenshot({ path: info.outputPath('history.png') });
  await panel.locator('.operation-toggle').click();
  const group = panel.locator('.operation-group-row');
  await group.click();
  const counts = panel.locator('.operation-counts');
  for (const label of ['성공 3개', '삭제 미완료 3개', '실패 0개']) await expect(counts).toContainText(label);
  await expect(panel.locator('.operation-children > li')).toHaveCount(6);
  await expect(panel.locator('progress')).toHaveAttribute('value', '6');
  const child = panel.locator('.operation-children > li').filter({ hasText: 'Example 100' });
  await child.locator('.operation-row').click();
  await expect(child.getByText('삭제 미완료 · 2개', { exact: true })).toHaveCount(1);
  await expect(child.locator('pre')).toContainText('occupied.txt');
  await expect(child.locator('pre')).toContainText('/private/blocked');
  expect(await panel.evaluate(node => [node.offsetWidth, node.scrollWidth <= node.clientWidth])).toEqual([240, true]);
  await panel.screenshot({ path: info.outputPath('batch.png') });
  await child.locator('.operation-detail-actions button').first().click();
  await expect(page.getByRole('dialog')).toContainText('Example 100');
  await expect(page.locator('dialog .workload-danger')).toHaveText('삭제 재시도');
  await page.screenshot({ path: info.outputPath('retry.png') });
  await page.locator('dialog .workload-danger').click();
  await expect(workloadRow(page, '100')).toContainText('삭제 미완료 · 1개');
  expect(await page.evaluate(() => window.fixture.requests.filter(r => r.method === 'cleanup.start')
    .map(r => r.params.workload.identity))).toEqual(['100', '101', '102', '103', '104', '105', '100']);
});

test('manual reconciliation and dismissal preserve original removal and observation failures', async ({ page }, info) => {
  await page.setViewportSize({ width: 680, height: 495 });
  const panel = await residualBatch(page, 1);
  await discovery(page).selectOption('cleanup');
  await page.getByRole('combobox', { name: 'Status' }).selectOption('classification:deletion_incomplete');
  const row = workloadRow(page, '100');
  await row.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Retry deletion' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Recover|Reissue|Publish|Export/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await panel.locator('.operation-toggle').click();
  await panel.locator('.operation-row').click();
  const text = await panel.locator('pre').innerText();
  for (const fact of ['File in use', 'Access denied', 'observe_failed', 'line one\nline two']) expect(text).toContain(fact);
  await panel.screenshot({ path: info.outputPath('single.png') });
  await panel.getByRole('button', { name: /Copy/ }).first().click();
  expect(await page.evaluate(() => window.fixture.copied)).toBe(text);
  await panel.getByRole('button', { name: 'Remove from list' }).click();
  await expect(panel).toHaveCount(0);
  await expect(row).toContainText('2 remaining');
  await page.evaluate(() => {
    const [record] = window.fixture.live;
    record.unresolved.shift();
    record.remaining_count = 1;
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(row).toContainText('1 remaining');
  await additional(page, 'Details');
  await expect(page.getByRole('dialog')).toContainText('Additional observation failure');
  await page.screenshot({ path: info.outputPath('details.png') });
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.fixture.live = []; window.fixture.navigate('manage'); });
  await expect(row).toHaveCount(0);
  await discovery(page).selectOption('cleanup');
  await expect(row).toHaveCount(0);
  await expect(panel).toHaveCount(0);
});

test('preserves ordered mixed selection and ignores delayed residual observations', async ({ page }) => {
  const panel = await residualBatch(page, 2);
  await page.evaluate(() => {
    const f = window.fixture;
    f.live.push({ ...f.rows[0], workload: { ...f.live[0].workload, identity: '104' }, title: 'Ordinary' });
    const reply = f.reply;
    f.reply = (method, params) => {
      if (method === 'operations.get' && params.operation_id === '104') {
        const [row] = f.live.splice(f.live.findIndex(item => item.workload.identity === '104'), 1);
        return { outcome: 'success', result: { state: 'settled', operation_id: '104',
          result: { status: 'already_absent', outcome: 'already_absent', workload: row.workload } } };
      }
      return reply(method, params);
    };
  });
  const refresh = page.getByRole('button', { name: 'Refresh' });
  await refresh.click();
  await expect(workloadRow(page, '104')).toBeVisible();
  const selectAll = async label => {
    await workloadRow(page, '100').focus();
    await page.keyboard.press('Control+a');
    await additional(page, label);
    await page.getByRole('dialog').getByRole('button', { name: label }).click();
  };
  await selectAll('Delete Workload');
  await expect(workloadRow(page, '104')).toHaveCount(0);
  await expect(page.locator('.workload-row')).toHaveText([/1 remaining/, /1 remaining/]);
  await page.evaluate(() => {
    const f = window.fixture;
    const reply = f.reply;
    f.reply = (method, params) => {
      if (method !== 'inventory' || f.resume) return reply(method, params);
      const old = reply(method, params);
      return new Promise(resolve => { f.resume = () => resolve(old); });
    };
  });
  await refresh.click();
  await expect.poll(() => page.evaluate(() => !!window.fixture.resume)).toBe(true);
  await selectAll('Retry deletion');
  await expect(page.locator('.workload-row')).toHaveCount(0);
  await page.evaluate(() => window.fixture.resume());
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.workload-row')).toHaveCount(0);
  expect(await page.evaluate(() => window.fixture.requests.filter(r => r.method === 'cleanup.start')
    .map(r => r.params.workload.identity))).toEqual(['100', '101', '100', '101', '104', '100', '101']);
});

test('reentry tracks reservations, SCM observations and absence without restoring stale retry', async ({ page }, info) => {
  const panel = await residualBatch(page, 1);
  await panel.locator('.operation-toggle').click();
  await panel.locator('.operation-row').click();
  const retry = panel.getByRole('button', { name: 'Retry deletion' });
  await expect(retry).toBeVisible();
  await page.evaluate(() => {
    const f = window.fixture;
    const record = f.live[0];
    record.reservation = 'running';
    record.actions = [];
    record.retry_available = false;
    record.remaining_count = 1;
    record.unresolved = [{ resource_kind: 'git_branch', branch: 'scm/100',
      path: '/home/worktrees/task-100', repository: '/home/repos/' + 'project/'.repeat(16),
      operation: 'delete_branch', failure_code: 'git_ref_locked',
      diagnostics: { command: ['git', 'branch', '-d', 'scm/100'], returncode: 1,
        stderr: 'cannot lock ref\npermission denied' },
      observation_failure: { failure_code: 'scm_observe_failed', diagnostics: { stderr: 'missing HEAD' } } }];
    f.navigate('manage');
  });
  await expect(retry).toHaveCount(0);
  await expect(workloadRow(page, '100')).toContainText('Running');
  const log = panel.locator('pre');
  await expect(log).toContainText('git_ref_locked');
  await expect(log).toContainText('scm_observe_failed');
  await expect(log).toContainText('missing HEAD');
  await expect(log).toContainText('scm/100');
  expect(await log.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.screenshot({ path: info.outputPath('scm.png') });
  await page.evaluate(() => {
    const f = window.fixture;
    const reply = f.reply;
    f.reply = (method, params) => {
      f.reply = reply;
      const response = reply(method, params);
      response.result.rows = [];
      response.result.complete = false;
      return response;
    };
  });
  await panel.locator('.operation-toggle').click();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('.workload-incomplete')).toBeVisible();
  await expect(workloadRow(page, '100')).toContainText('1 remaining');
  await panel.locator('.operation-toggle').click();
  await expect(log).toBeVisible();
  await expect(retry).toHaveCount(0);
  await page.evaluate(() => {
    const f = window.fixture;
    f.live = [];
    f.navigate('manage');
  });
  await expect(workloadRow(page, '100')).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.workload-log-list')).toContainText('Deletion incomplete');
});

test('queued cancellation and lost retry receipts never claim deletion or replay', async ({ page }) => {
  const panel = await residualBatch(page, 1);
  const row = workloadRow(page, '100');
  const retry = async () => {
    await additional(page, 'Retry deletion');
    await page.locator('dialog .workload-danger').click();
  };
  await page.evaluate(() => {
    window.fixture.beforeAssignment = method => method === 'cleanup.start' ? new Promise(() => {}) : undefined;
  });
  await retry();
  await expect(row.locator('[data-status="queued"]')).toBeVisible();
  await panel.locator('.operation-toggle').click();
  const pending = panel.locator('li[data-status="pending"]');
  await pending.locator('.operation-row').click();
  await pending.getByRole('button', { name: 'Cancel Waiting Cleanup' }).click();
  await expect(pending).toHaveCount(0);
  await expect(row).toContainText('2 remaining');
  await panel.locator('.operation-toggle').click();
  await page.evaluate(() => {
    const f = window.fixture;
    f.beforeAssignment = undefined;
    const reply = f.reply;
    f.reply = (method, params) => {
      if (method !== 'operations.get') return reply(method, params);
      f.disconnect();
      return { outcome: 'success', result: { operation_id: params.operation_id, state: 'running' } };
    };
  });
  await retry();
  await expect(page.locator('.workload-log-list [data-status="outcome_unknown"]')).toBeVisible();
  await expect(row).toContainText('2 remaining');
  await expect.poll(() => page.evaluate(() => window.fixture.requests.filter(r => r.method === 'inventory').at(-1).workerId))
    .toBe(2);
  expect(await page.evaluate(() => window.fixture.requests.filter(r => r.method === 'cleanup.start'))).toHaveLength(2);
});

async function openLog(page) {
  const button = page.locator('.workload-log-bar button');
  if (await button.getAttribute('aria-expanded') === 'false') await button.click();
  await expect(page.locator('.workload-log-list')).toBeVisible();
}

async function openGroupHistory(page) {
  await openLog(page);
  const closed = page.locator('.workload-history-group button[aria-expanded="false"]');
  while (await closed.count()) await closed.first().click();
}

test('uses the native observation for query rows, failures and Worker occupancy', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  const show = (released, capacity) => page.evaluate(({ released, capacity }) => {
    const inventory = { key: { owner: 'main', id: 'inventory' }, method: 'workload.inventory', workerId: 1 };
    const project = { key: { owner: 'project-management', id: 'settings' }, method: 'project.settings.view', workerId: 2 };
    const cleanup = { key: { owner: 'workload-management', id: 'clean' }, method: 'workload.cleanup.start' };
    window.fixture.externalObservation({ capacity, assigned: 2, starting: 0, idle: 0, idleWithLeases: 0,
      retiring: 0, unavailable: 0, waiting: released ? 0 : 1,
      jobs: [...(released ? [] : [{ ...inventory, state: 'assigned' }]), { ...project, state: 'assigned' },
        { ...cleanup, state: released ? 'assigned' : 'queued', ...(released && { workerId: 1 }) }],
      terminal: released ? [{ ...inventory, state: 'completed' },
        { key: { owner: 'main', id: 'failed' }, method: 'workload.inventory', state: 'failed',
          diagnostic: { code: 'INVENTORY_FAILED', reason: 'Inventory path unavailable', nextAction: 'Check the inventory path' } }] : [],
    });
  }, { released, capacity });
  await show(false, 1);
  await panel.getByRole('button', { name: /Expand operations/ }).click();
  await expect(panel.locator('.operation-usage')).toContainText('2 / 1 assigned');
  await expect(panel.locator('.operation-usage')).toContainText('1 jobs waiting');
  await expect(panel.locator('.operation-list > li')).toHaveCount(3);
  await expect(panel.locator('[data-operation-id="workload-management:clean"]')).toHaveAttribute('data-status', 'pending');
  await show(true, 2);
  await expect(panel.locator('[data-operation-id="main:inventory"]')).toHaveCount(0);
  await expect(panel.locator('[data-operation-id="workload-management:clean"]')).toHaveAttribute('data-status', 'running');
  const failure = panel.locator('[data-operation-id="main:failed"]');
  await failure.locator('.operation-row').click();
  await expect(failure).toContainText('INVENTORY_FAILED');
  await failure.getByRole('button', { name: 'Remove from list' }).click();
  await expect(failure).toHaveCount(0);
});

const workloadRow = (page, id) => page.locator(`.workload-row[data-workload-id="${id}"]`);
const selection = page => page.locator('.workload-selection-count');

test.describe('workload columns', () => {
  test.use({ timezoneId: 'Asia/Seoul' });
  test('keeps activity and scope evidence independent across views', async ({ page }) => {
    await boot(page);
    await page.evaluate(() => {
      const f = window.fixture;
      const workload = { kind: 'direct-run', identity: 'unique-session-id', run_id: 'current' };
      f.rows = [{ ...f.rows[0], workload, title: workload.identity, tag: 'urgent', last_used: '2026-12-31T17:03:20Z' }];
      f.actionRows = [
        { workload, title: workload.identity, eligible: true, last_used: '2026-12-31T16:30:00Z',
          display: { last_used: '2024-12-12T10:00:00Z' } },
        { workload, title: 'legacy', eligible: true, display: { last_used: '2026-12-31T15:05:00Z' } },
        { workload, title: 'unknown', eligible: false, last_used: null },
        { workload: { ...workload, run_id: 'archive' }, title: 'archive', eligible: false },
        { workload, title: 'history', eligible: false },
      ];
    });
    await page.getByRole('button', { name: 'Refresh' }).click();
    const row = workloadRow(page, 'unique-session-id');
    await expect(row.locator('time')).toHaveText('2027-01-01 02:03');
    await expect(row.locator('time')).toHaveAttribute('title', /02:03:20 GMT\+0900/);
    await expect(row.locator('.workload-tag')).toHaveText('urgent');
    expect((await row.innerText()).split('unique-session-id')).toHaveLength(2);
    await page.evaluate(() => {
      window.fixture.rows = [{ ...window.fixture.rows[0], last_used: '2027-01-02T06:10:00Z', tag: null }];
    });
    await discovery(page).selectOption('cleanup');
    await expect(row.locator('time')).toHaveText('2027-01-02 15:10');
    await expect(row.locator('.workload-tag')).toHaveText('urgent');
    await discovery(page).selectOption('recover');
    await expect(row.locator('.workload-time')).toHaveText([
      '2027-01-01 01:30', '2027-01-01 00:05', '—', '—', '2027-01-02 15:10',
    ]);
    const search = page.getByRole('searchbox');
    await search.fill('archive');
    await expect(row).toHaveCount(1);
    await expect(row.locator('.workload-tag')).toHaveText('—');
    await expect(page.locator('.workload-columns')).toContainText('Last used (local)');
  });
});

test('renders compact mode columns and structured Product executions', async ({ page }, info) => {
  await boot(page);
  for (const [kind, name, columns] of [
    ['issue_runs', 'Issue Run', 4], ['subagent-run', 'Subagent Run', 3], ['runner-session', 'Runner Sessions', 2],
    ['design-run', 'Design Run', 5], ['art-run', 'Art Run', 5],
  ]) {
    const id = kind + '-0123456789-1234567890';
    await page.evaluate(({ kind, id }) => {
      const base = { folder: 'sample', actions: [], workload: { kind, identity: id }, title: id,
        origin: kind === 'issue_runs' ? { owner: 'Project', project: 'Original' } : null,
        classification: kind === 'runner-session' ? null : 'Completed', last_used: 'invalid' };
      window.fixture.rows = ['design-run', 'art-run'].includes(kind) ? [
        ...['101', '102'].map(suffix => ({ ...base, workload: { kind, identity: id + suffix },
          title: 'combined title', display: { project: 'Studio', product: 'Studio', domain: 'Typography',
            concept_ids: ['Beta', 'Alpha'], operation: kind === 'art-run' ? 'inspect-with-correction' : 'modify',
            stage: 'completed', execution_id: id + suffix } })),
        { ...base, display: { project: 'Studio', product: 'Editor', domain: 'Layout',
          concept_ids: [], operation: 'custom', stage: 'discussion' } },
        { ...base, workload: { kind, identity: 'old' }, title: 'Legacy combined' },
      ] : [base];
    }, { kind, id });
    await page.locator('.workload-scopes').getByRole('button', { name, exact: true }).click();
    const row = workloadRow(page, id);
    await expect(row.locator('.workload-time')).toHaveText('—');
    await expect(page.locator('.workload-columns > span')).toHaveCount(columns);
    if (columns === 5) {
      const first = workloadRow(page, id + '101');
      await expect(first).toContainText('Beta, Alpha');
      await expect(first).not.toContainText('combined title');
      expect((await first.innerText()).split('Studio')).toHaveLength(2);
      await expect(first.locator('.workload-execution')).toHaveAttribute('title', id + '101');
      await expect(first.locator('.workload-execution')).toContainText('101');
      await expect(workloadRow(page, id + '102')).toContainText('102');
      await expect(row).toContainText('custom · Discussion');
      await expect(row.locator('.workload-row-title')).toHaveText('Layout');
      await expect(first).toContainText(kind === 'art-run' ? 'Full inspection and correction' : 'Modify existing concept');
      await expect(workloadRow(page, 'old')).toContainText('Legacy combined');
      await first.click();
    } else {
      expect((await row.innerText()).split(id)).toHaveLength(2);
      if (kind === 'issue_runs') await expect(row).toContainText('Original');
    }
    for (const [width, language] of [[1220, 'en'], [610, 'ko']]) {
      await page.setViewportSize({ width, height: 610 });
      await page.evaluate(language => window.fixture.updates('workload-management-appearance', { theme: 'black', language }), language);
      await expect(page.locator('.workload-columns')).toContainText(language === 'ko' ? '최근 사용' : 'Last used');
      expect(await page.locator('.workload-list').evaluate(list => list.scrollWidth <= list.clientWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath(kind + language + '.png') });
    }
    await page.evaluate(() => window.fixture.updates('workload-management-appearance', { theme: 'black', language: 'en' }));
  }
});

test('keeps archived Issue origins and activity separate from live history', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    const workload = { kind: 'issue_runs', identity: 'ir-77' };
    f.rows = [{ ...f.rows[0], workload, title: 'ir-77', origin: { owner: 'Project', project: 'Live' },
      last_used: '2026-01-01T00:00:00Z' }];
    f.actionRows = [
      { workload, eligible: true, title: 'ir-77', display: { archived: true },
        origin: { owner: 'Project', project: 'Former' }, last_used: '2025-09-01T00:00:00Z' },
      { workload, eligible: false, title: 'ir-77', display: { archived: true }, origin: null,
        unavailable: { reason: 'Source unavailable' } },
    ];
  });
  await page.locator('.workload-scopes').getByRole('button', { name: 'Issue Run' }).click();
  const rows = workloadRow(page, 'ir-77');
  await expect(rows).toContainText('Live');
  await discovery(page).selectOption('reissue');
  await expect(rows.first()).toContainText('Former');
  await expect(rows.first().locator('time')).toHaveAttribute('datetime', '2025-09-01T00:00:00Z');
  await expect(rows.last()).toContainText('Source unavailable');
  await expect(rows.last()).not.toContainText('Live');
  await expect(rows.last().locator('.workload-time')).toHaveText('—');
});

for (const [kind, name] of [['design-run', 'Design Run'], ['art-run', 'Art Run']]) {
  test(`preserves partial Product titles and exact recovery for ${name}`, async ({ page }) => {
    await boot(page);
    await page.evaluate(kind => {
      const f = window.fixture;
      const workload = { kind, identity: 'shared' };
      const display = { product: 'Editor', domain: 'Layout', operation: kind === 'art-run' ? 'inspect' : 'modify' };
      f.rows = [{ ...f.rows[0], workload, display, title: 'Inventory | Panel · saved' }];
      f.actionRows = ['Panel | draft · a', 'Panel | review · b'].map((title, index) => ({
        workload: index ? { ...workload, run_id: 'other' } : workload, display, title, eligible: true,
        reference: { generation: String(index) },
        delivery: { operation: 'recovery.adopt', fields: { api_version: 1, reference: { generation: String(index) } } },
      }));
      f.reply = method => method === 'actions.resolve'
        ? { outcome: 'success', result: { complete: true, diagnostics: [], rows: [
          ...f.actionRows,
          ...[[], ['Alpha', 'Beta']].map((concept_ids, i) => ({
            workload: { kind, identity: 'current-' + i }, eligible: false, title: 'Redundant combined title',
            display: { ...display, concept_ids, stage: 'completed', execution_id: 'current-' + i },
          })),
        ] } } : undefined;
    }, kind);
    await page.locator('.workload-scopes').getByRole('button', { name, exact: true }).click();
    const rows = workloadRow(page, 'shared');
    await expect(rows.locator('.workload-row-title')).toHaveText('Inventory | Panel · saved');
    await discovery(page).selectOption('recover');
    const titles = ['Panel | draft · a', 'Panel | review · b'];
    await expect(rows.locator('.workload-row-title')).toHaveText(titles);
    await expect(rows.last().locator('.workload-row-title')).toHaveAttribute('title', titles[1]);
    await discovery(page).selectOption('history');
    await expect(rows).toHaveCount(1);
    await additional(page, 'Recover');
    const dialog = page.getByRole('dialog');
    for (const title of titles) await expect(dialog.getByRole('radio', { name: title })).toBeVisible();
    const options = dialog.locator('.workload-candidate-option');
    await expect(options.nth(2).locator('.candidate-facts')).toContainText('Layout');
    await expect(options.last().locator('.candidate-facts')).toContainText('Alpha, Beta');
    expect(await dialog.innerText()).not.toContain('Redundant combined title');
    await expect(dialog.getByRole('radio')).toHaveCount(2);
    await dialog.getByRole('radio', { name: titles[1] }).check();
    await dialog.getByRole('button', { name: 'Recover', exact: true }).click();
    expect(await page.evaluate(() => window.fixture.actions[0].payload.candidate))
      .toMatchObject({ workload: { kind, identity: 'shared', run_id: 'other' }, reference: { generation: '1' },
        delivery: { operation: 'recovery.adopt', fields: { api_version: 1, reference: { generation: '1' } } } });
  });
}

test('retains exact Product selection while refreshing presentation and filtering', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    const workload = { kind: 'design-run', identity: 'registration', run_id: 'a1' };
    f.rows = [{ ...f.rows[0], workload, title: 'Legacy title', display: { project: 'Studio', product: 'Editor',
      domain: 'Layout', concept_ids: ['Panel'], operation: 'new', stage: 'registration', execution_id: 'a1' } }];
    f.actionRows = [{ workload, title: 'Combined legacy', eligible: true, reference: { run_id: 'a1' },
      display: { product: 'Editor', domain: 'Layout', operation: 'new' } },
      { workload: { ...workload, run_id: 'b2' }, title: 'Separate', eligible: false }];
  });
  await page.locator('.workload-scopes').getByRole('button', { name: 'Design Run' }).click();
  await expect(page.locator('.workload-row')).toContainText('New · Registration');
  await discovery(page).selectOption('recover');
  const rows = workloadRow(page, 'registration');
  await expect(rows.first()).toContainText('Panel');
  await expect(rows.first()).not.toContainText('Combined legacy');
  await expect(rows.last()).toContainText('Separate');
  await expect(rows.last()).not.toContainText('Panel');
  await rows.first().click();
  await page.evaluate(() => {
    window.fixture.actionRows[0].display = { ...window.fixture.rows[0].display,
      concept_ids: ['Current'], stage: 'discussion', operation: 'fresh' };
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(rows.first()).toContainText('Design from scratch · Discussion');
  await page.getByRole('searchbox').fill('current');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('aria-pressed', 'true');
  await rows.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Details' }).click();
  await expect(page.getByRole('dialog')).toContainText('Current');
});

test('aligns the inventory and retains compact controls at minimum width', async ({ page }, info) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    f.rows = Array.from({ length: 40 }, (_, i) => ({
      ...f.rows[0], workload: { kind: 'task-run', identity: i ? String(i) : 'long-workload-identity', target_folder: 'Original' },
      origin: { owner: 'Project', project: i === 1 ? 'Other' : 'Original' },
      title: i === 3 ? '' : i ? 'Task ' + i : 'Long title '.repeat(30), tag: i === 1 ? 'review' : '',
      classification: ['Completed', 'Recoverable', 'In Use', 'Inactive'][i % 4],
      last_used: '2026-12-26T14:31:00Z',
    }));
  });
  await page.locator('.workload-scopes button').filter({ hasText: 'Task Run' }).click();
  const row = workloadRow(page, 'long-workload-identity');
  await row.click();
  await expect(row.locator('.workload-row-meta')).toHaveCount(0);
  await expect(workloadRow(page, '1')).toContainText('Other');
  await expect(page.locator('.workload-footer')).toContainText('40 shown');
  await expect(row.locator('.workload-identity')).toHaveAttribute('title', 'long-workload-identity');
  await expect(row.locator('.workload-row-title')).toHaveAttribute('title', 'Long title '.repeat(30));
  const header = page.locator('.workload-columns');
  for (const [width, height, theme, language] of [[1320, 620, 'light', 'en'], [610, 410, 'black', 'ko']]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(value => window.fixture.updates('workload-management-appearance', value), { theme, language });
    await expect(header).toContainText(language === 'ko' ? '최근 사용' : 'Last used');
    await expect(workloadRow(page, '3')).toContainText(language === 'ko' ? '제목 정보 없음' : 'Title unavailable');
    const positions = node => Array.from(node.children, child => Math.round(child.getBoundingClientRect().left));
    expect(await row.evaluate(positions)).toEqual(await header.evaluate(positions));
    expect((await row.locator('.workload-identity').boundingBox()).width).toBeLessThanOrEqual(110);
    expect((await row.boundingBox()).height).toBeLessThan(50);
    expect(await page.locator('.workload-main, .workload-list, .workload-toolbar')
      .evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth))).toBe(true);
    await page.screenshot({ path: info.outputPath(theme + '.png') });
  }
  const y = (await header.boundingBox()).y;
  await workloadRow(page, '39').scrollIntoViewIfNeeded();
  expect((await header.boundingBox()).y).toEqual(y);
  await workloadRow(page, '39').click({ button: 'right' });
  await page.screenshot({ path: info.outputPath('menu.png') });
  await page.getByRole('menuitem', { name: '작업 삭제' }).click();
  await expect(page.getByRole('dialog')).toContainText('Task 39');
  await page.screenshot({ path: info.outputPath('confirm.png') });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '정리', exact: true }).click();
  await page.getByRole('menuitem', { name: '확장 정리' }).click();
  await expect(page.getByRole('dialog')).toContainText('Original');
  await expect(page.getByRole('dialog')).not.toContainText('Task 39');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

async function seedWorkloads(page) {
  await page.evaluate(() => {
    const template = window.fixture.rows[0];
    window.fixture.rows = ['alpha', 'bravo', 'charlie', 'delta'].map((identity, index) => ({
      ...template, workload: { ...template.workload, identity }, title: identity.toUpperCase(),
      folder: 'C:/runs/' + identity, classification: index % 2 ? 'Completed' : 'Inactive',
    }));
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(workloadRow(page, 'delta')).toBeVisible();
}

test('selects visible workload identities with desktop gestures and menus without querying Runner', async ({ page }) => {
  await boot(page);
  await seedWorkloads(page);
  const [a, b, c, d] = ['alpha', 'bravo', 'charlie', 'delta'].map(id => workloadRow(page, id));
  const requestCount = await page.evaluate(() => window.fixture.requests.length);
  const pressed = () => page.locator('.workload-row[aria-pressed="true"]').evaluateAll(rows => rows.map(row => row.dataset.workloadId));
  const search = page.getByRole('searchbox');
  const menu = page.getByRole('menu');
  await expect(selection(page)).toHaveText('0 selected');
  await a.click();
  await c.click({ modifiers: ['Control'] });
  expect(await pressed()).toEqual(['alpha', 'charlie']);
  await d.click({ modifiers: ['Control', 'Shift'] });
  expect(await pressed()).toEqual(['alpha', 'charlie', 'delta']);
  await c.click({ modifiers: ['Control'] });
  expect(await pressed()).toEqual(['alpha', 'delta']);
  await b.click({ modifiers: ['Shift'] });
  expect(await pressed()).toEqual(['bravo', 'charlie']);
  await c.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Details' })).toHaveCount(0);
  expect(await pressed()).toEqual(['bravo', 'charlie']);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(c).toBeFocused();
  expect(await pressed()).toEqual(['bravo', 'charlie']);
  await a.click({ button: 'right' });
  expect(await pressed()).toEqual(['alpha']);
  await expect(menu.getByRole('menuitem', { name: 'Details' })).toBeVisible();
  await page.keyboard.press('Escape');
  await a.press('Shift+F10');
  await expect(menu.getByRole('menuitem', { name: 'Details' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Open Workload Folder' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.workload-row-menu')).toHaveCount(0);
  await a.press('ContextMenu');
  await expect(menu.getByRole('group')).toHaveCount(3);
  await expect(await menu.locator('[data-context-item]').evaluateAll(items => items.map(item => item.dataset.contextItem)))
    .toEqual(['details', 'folder', 'tag', 'recover', 'export', 'delete']);
  await expect(menu.getByRole('separator')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(a).toBeFocused();
  await page.keyboard.press('Control+a');
  await expect(selection(page)).toHaveText('4 selected');
  await search.fill('bravo');
  await expect(page.locator('.workload-footer')).toContainText('1 shown');
  await expect(selection(page)).toHaveText('1 selected');
  await search.press('Control+a');
  await expect.poll(() => search.evaluate(input => input.selectionEnd - input.selectionStart)).toBe(5);
  await search.fill('');
  await expect(selection(page)).toHaveText('1 selected');
  await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('classification:Inactive');
  await expect(selection(page)).toHaveText('0 selected');
  await a.focus();
  await page.keyboard.press('Control+a');
  expect(await pressed()).toEqual(['alpha', 'charlie']);
  await page.keyboard.press('Escape');
  await expect(selection(page)).toHaveText('0 selected');
  expect(await page.evaluate(() => window.fixture.requests.length)).toBe(requestCount);
});

test('confirms exact ordered ZIP targets and applies per-archive collision choices before registration', async ({ page }) => {
  await boot(page);
  await seedWorkloads(page);
  const panel = await mountPanel(page);
  const batch = panel.locator('[data-operation-id^="workload-management:batch:"]');
  await page.evaluate(() => {
    const fixture = window.fixture;
    fixture.reply = (method, params) => {
      const identity = params.workload?.identity;
      if (method === 'export.prepare') return { outcome: 'success', result: {
        base_archive: 'C:/exports/' + identity + '.zip', collision: identity !== 'bravo',
        strategies: identity === 'bravo' ? [] : ['numbered', 'overwrite'],
      } };
      if (method === 'export.start') {
        if (identity === 'bravo' && !params.strategy) return { outcome: 'decision_required', result: {
          base_archive: 'C:/exports/bravo.zip', collision: true, strategies: ['numbered'],
        } };
        return { outcome: 'accepted', result: { operation_id: identity } };
      }
      if (method === 'operations.get') return { outcome: 'success', result: {
        operation_id: params.operation_id, state: 'settled', result: { status: 'success', archive:
          'C:/exports/' + params.operation_id + (params.operation_id === 'charlie' ? '-2' : '') + '.zip' },
      } };
    };
  });
  await workloadRow(page, 'charlie').click();
  await workloadRow(page, 'alpha').click({ modifiers: ['Control'] });
  await workloadRow(page, 'bravo').click({ modifiers: ['Control'] });
  await additional(page, 'Export ZIP');
  const dialog = page.getByRole('dialog', { name: 'Export ZIP' });
  await expect(dialog.locator('li strong')).toHaveText(['CHARLIE', 'ALPHA', 'BRAVO']);
  await expect(batch).toHaveCount(1);
  await expect(panel.locator('.operation-list > li')).toHaveCount(1);
  await expect(batch.locator('.operation-children > li')).toHaveCount(3);
  const id = await batch.getAttribute('data-operation-id');
  await dialog.getByRole('combobox', { name: 'Archive collision handling', exact: true }).selectOption('overwrite');
  await expect(dialog.getByRole('button', { name: 'Export ZIP' })).toBeEnabled();
  await dialog.getByRole('combobox', { name: 'Archive collision handling', exact: true }).selectOption('individual');
  await expect(dialog.getByRole('button', { name: 'Export ZIP' })).toBeDisabled();
  await dialog.getByRole('combobox', { name: /Archive collision handling.*charlie/ }).selectOption('numbered');
  await dialog.getByRole('combobox', { name: /Archive collision handling.*alpha/ }).selectOption('overwrite');
  await dialog.getByRole('button', { name: 'Export ZIP' }).click();
  const starts = () => page.evaluate(() => window.fixture.requests.filter(item => item.method === 'export.start')
    .map(({ params }) => [params.workload.identity, params.strategy ?? null]));
  await expect.poll(starts).toEqual([['charlie', 'numbered'], ['alpha', 'overwrite'], ['bravo', null]]);
  await expect(batch.locator(':scope > .operation-row .operation-target')).toHaveText('2 / 3');
  await expect(batch).toHaveAttribute('data-status', 'decision');
  await expect(batch).toHaveAttribute('data-operation-id', id);
  await page.getByRole('dialog').getByRole('button', { name: /numbered/i }).click();
  await expect.poll(() => page.evaluate(() => window.fixture.results?.map(item => item.archive).sort())).toEqual([
    'C:/exports/alpha.zip', 'C:/exports/bravo.zip', 'C:/exports/charlie-2.zip',
  ]);
  await expect(batch).toHaveCount(0);
  await expect(page.locator('.workload-log-bar button')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.workload-latest')).toContainText('3 succeeded');
  await openGroupHistory(page);
  await expect(page.locator('.workload-log-row:has(button[title="charlie"])').first()).toContainText('Succeeded');

  await workloadRow(page, 'bravo').click();
  await workloadRow(page, 'delta').click({ modifiers: ['Control'] });
  await additional(page, 'Export ZIP');
  await dialog.getByRole('combobox', { name: 'Archive collision handling', exact: true }).selectOption('numbered');
  await dialog.getByRole('button', { name: 'Export ZIP' }).click();
  const continuation = page.getByRole('dialog').getByRole('button', { name: /numbered/i });
  await expect(continuation).toBeVisible();
  await expect(batch.locator(':scope > .operation-row .operation-target')).toHaveText('1 / 2');
  await page.keyboard.press('Escape');
  await expect(batch).toHaveCount(0);
  await openGroupHistory(page);
  await expect(page.locator('.workload-log-row:has(button[title="bravo"])').first()).toContainText('Cancelled');
  await expect(page.locator('.workload-log-row:has(button[title="delta"])').first()).toContainText('Succeeded');
});

test('deletes the confirmed selection with independent queued, partial, failed and removed outcomes', async ({ page }) => {
  await boot(page);
  await seedWorkloads(page);
  const panel = await mountPanel(page);
  await page.evaluate(() => {
    const fixture = window.fixture;
    fixture.beforeAssignment = (method, { workload }) => method === 'cleanup.start' && workload.identity === 'charlie'
      ? new Promise(() => {}) : undefined;
    fixture.reply = (method, params) => {
      if (method === 'cleanup.start') return params.workload.identity === 'alpha'
        ? { outcome: 'rejected', diagnostic: { failure_code: 'ALPHA_FAILURE' } }
        : { outcome: 'accepted', result: { operation_id: params.workload.identity } };
      if (method === 'operations.get') {
        const status = params.operation_id === 'bravo' ? 'partial' : 'removed';
        const workload = fixture.rows.find(row => row.workload.identity === params.operation_id).workload;
        return { outcome: 'success', result: { operation_id: params.operation_id, state: 'settled',
          result: { status, workload, primary_removed: true } } };
      }
    };
  });
  await workloadRow(page, 'alpha').focus();
  await page.keyboard.press('Control+a');
  await additional(page, 'Delete Workload');
  const dialog = page.getByRole('dialog', { name: 'Delete Workload' });
  const group = panel.locator('.operation-list > li');
  await expect(group).toHaveCount(1);
  await expect(group.locator('.operation-children > li')).toHaveCount(4);
  await expect(group).toHaveAttribute('data-status', 'decision');
  await expect(dialog.locator('li strong')).toHaveText(['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA']);
  await expect(dialog).toContainText('C:/runs/bravo');
  await dialog.getByRole('button', { name: 'Delete Workload' }).click();
  await expect(workloadRow(page, 'bravo')).toHaveCount(0);
  await expect(workloadRow(page, 'delta')).toHaveCount(0);
  await expect(selection(page)).toHaveText('2 selected');
  const waiting = group.locator('.operation-children > [data-status="pending"]').filter({ hasText: 'CHARLIE' });
  await panel.locator('.operation-toggle').click();
  await group.locator('.operation-group-row').click();
  await waiting.locator('.operation-row').click();
  await waiting.getByRole('button', { name: 'Cancel Waiting Cleanup' }).click();
  const log = page.locator('.workload-log-list');
  await openGroupHistory(page);
  await expect(log.getByRole('row', { name: /charlie Delete Workload/ })).toContainText('Cancelled');
  await expect(log.getByRole('row', { name: /bravo Delete Workload/ })).toContainText('Partial');
  await expect(log.getByRole('row', { name: /alpha Delete Workload/ })).toContainText('Rejected');
  await expect(log.getByRole('row', { name: /delta Delete Workload/ })).toContainText('Removed');
  await expect(group.locator('.operation-outcome')).toHaveText(['Rejected', 'Partial', 'Cancelled', 'Removed']);
  expect(await page.evaluate(() => window.fixture.requests.filter(item => item.method === 'cleanup.start')
    .map(item => item.params.workload.identity))).toEqual(['alpha', 'bravo', 'delta']);
});

test('resizes mixed history and retains details alongside inventory', async ({ page }, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await boot(page);
  await seedWorkloads(page);
  const toggle = page.locator('.workload-log-bar button');
  const log = page.locator('.workload-log');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect((await log.boundingBox()).height).toBeLessThanOrEqual(36);
  await page.screenshot({ path: info.outputPath('collapsed.png') });
  await page.evaluate(() => {
    const f = window.fixture;
    f.reply = (method, params) => {
      if (method === 'cleanup.start') return { outcome: 'accepted', result: { operation_id: params.workload.identity } };
      if (method === 'operations.get') {
        const workload = f.rows.find(row => row.workload.identity === params.operation_id).workload;
        const failed = ['alpha', 'charlie'].includes(workload.identity);
        return { outcome: 'success', result: { operation_id: params.operation_id, state: 'settled',
          result: { workload, status: failed ? 'failure' : 'removed', primary_removed: !failed,
            failure_code: failed ? 'FILE_LOCKED' : undefined } } };
      }
    };
  });
  await workloadRow(page, 'alpha').focus();
  await page.keyboard.press('Control+a');
  await additional(page, 'Delete Workload');
  await page.locator('dialog .workload-danger').click();
  await expect(page.locator('.workload-latest')).toContainText('4 processed · Succeeded 2 · Failed 2');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await log.boundingBox()).height).toBeCloseTo(190, -1);
  const grip = await log.getByRole('separator').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y - 200);
  await page.mouse.up();
  const chosen = (await log.boundingBox()).height;
  expect(chosen).toBeGreaterThan(360);
  await toggle.click();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  expect((await log.boundingBox()).height).toBe(chosen);
  await expect(log.locator('tbody tr')).toHaveCount(1);
  await openGroupHistory(page);
  await log.locator('button[title="alpha"]').click();
  await expect(log.locator('.workload-log-detail')).toContainText('FILE_LOCKED');
  await page.screenshot({ path: info.outputPath('wide.png') });
  await page.setViewportSize({ width: 610, height: 410 });
  await page.evaluate(() => window.fixture.updates('workload-management-appearance', { language: 'ko', theme: 'black' }));
  await expect(log.getByRole('columnheader')).toHaveText(['처리 시각', '작업', '대상', '결과', '처리 내역']);
  await expect(log.locator('.workload-latest')).toContainText('4개 처리 · 성공 2 · 실패 2');
  expect((await log.boundingBox()).height).toBeLessThanOrEqual(288);
  await expect(page.locator('.workload-toolbar')).toBeInViewport();
  await expect(log.locator('.workload-log-detail')).toBeInViewport();
  await page.screenshot({ path: info.outputPath('narrow.png') });
  await log.locator('.workload-log-body').evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(log.getByRole('columnheader').first()).toBeInViewport();
  await page.setViewportSize({ width: 1240, height: 760 });
  await expect.poll(async () => (await log.boundingBox()).height).toBe(chosen);
});

test('keeps separate delete submissions independent from a two-target deletion', async ({ page }) => {
  await boot(page);
  await seedWorkloads(page);
  const panel = await mountPanel(page);
  await page.evaluate(() => {
    window.fixture.beforeAssignment = method => method === 'cleanup.start' ? new Promise(() => {}) : undefined;
  });
  const submit = async (...ids) => {
    for (const [index, id] of ids.entries())
      await workloadRow(page, id).click({ modifiers: index ? ['Control'] : [] });
    await additional(page, 'Delete Workload');
    await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  };
  const top = panel.locator('.operation-list > li');
  await submit('alpha');
  await submit('bravo');
  await expect(top).toHaveCount(2);
  await expect(top.locator(':scope > .operation-row .operation-target')).toHaveText(['ALPHA', 'BRAVO']);
  await submit('charlie', 'delta');
  await expect(top).toHaveCount(3);
  await expect(top.last().locator('.operation-children .operation-target')).toHaveText(['CHARLIE', 'DELTA']);
  await expect.poll(() => page.evaluate(() => window.fixture.admissions.filter(job => job.method === 'workload.cleanup.start').length))
    .toBe(4);
  const bindings = await page.evaluate(() => {
    const fixture = window.fixture;
    const jobs = fixture.admissions.filter(job => job.method === 'workload.cleanup.start');
    fixture.externalObservation({ capacity: 2, assigned: 2, waiting: 2, starting: 0, idle: 0, idleWithLeases: 0,
      retiring: 0, unavailable: 0, terminal: [],
      jobs: jobs.map((job, index) => ({ ...job, state: index < 2 ? 'assigned' : 'queued', workerId: index + 1 })),
    });
    return jobs.map(job => job.presentation);
  });
  expect(bindings.map(binding => binding.groupId)).toEqual([undefined, undefined, bindings[2].groupId, bindings[2].groupId]);
  expect(bindings[2].groupId).toBeTruthy();
  expect(new Set(bindings.map(binding => binding.operationId)).size).toBe(4);
  await expect(top).toHaveCount(3);
  await expect(top.last().locator('.operation-children > li')).toHaveCount(2);
});

test('typed workload delivery uses the operation receipt without a slash-command or interaction projection', async ({ page }) => {
  await boot(page);
  const evidence = await page.evaluate(async () => {
    const { RunnerWorkloadAction } = await import('/src/hub/RunnerWorkloadAction.ts');
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke, requests = [];
    const snapshot = { state: 'ready', observation: { run_mode: 'task-run', commands: [] },
      features: { generation: 3, workloadActions: { operations: ['workload.settle'] }, results: [] } };
    const control = { sessionId: 'owned-pty', snapshot, fresh: async () => snapshot, when: async read => read() };
    const fields = { api_version: 1, project: { owner: 'Project', project: 'Original' }, selection: { candidate_id: 'exact' } };
    bridge.invoke = async (command, args) => {
      if (command !== 'runner_feature') return invoke(command, args);
      requests.push(args);
      const accepted = requests.length === 1;
      snapshot.features.results = [{ id: requests.length, feature: 'workload_actions', operation: 'workload.settle',
        phase: 'completed', state: accepted ? 'accepted' : 'rejected', code: accepted ? '' : 'OWNER_REJECTED',
        reply: accepted ? { outcome: 'success', outcome_unknown: false, worktree_absent: true,
          task_operation: { kind: 'settle', operation_id: 'selected', outcome: 'succeeded' } } : {} }];
      return { state: 'submitted', id: requests.length, generation: 3 };
    };
    const action = new RunnerWorkloadAction({ action: 'settle',
      candidate: { eligible: true, delivery: { operation: 'workload.settle', fields } } }, () => {});
    const execute = () => action.execute(control, () => true, () => {
      throw new Error('Settle should not confirm navigation placement');
    });
    return { fields, requests, accepted: await execute(), rejected: await execute() };
  });
  expect(evidence.requests).toEqual(Array(2).fill({ id: 'owned-pty',
    request: { feature: 'workload_actions', request: { ...evidence.fields, operation: 'workload.settle' } } }));
  expect(evidence.accepted.outcome).toBe('settled');
  expect(evidence.accepted.result.task_operation).toEqual({ kind: 'settle', operation_id: 'selected', outcome: 'succeeded' });
  expect(evidence.rejected).toMatchObject({ outcome: 'rejected', diagnostic: { failure_code: 'OWNER_REJECTED' } });
});

test('applies a new menu destination to the existing management window', async ({ page }) => {
  await boot(page);
  const status = page.getByRole('combobox', { name: 'Status', exact: true });
  await status.selectOption('classification:Inactive');
  await page.evaluate(() => window.fixture.navigate('manage'));
  await expect(status).toHaveValue('classification:Inactive');
  await page.evaluate(() => window.fixture.navigate('cleanup'));
  await expect(discovery(page)).toHaveValue('cleanup');
  await expect(status).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Saved Direct workload', exact: false })).toBeVisible();
  const requests = await page.evaluate(() => window.fixture.requests);
  expect(requests.filter(request => request.method === 'inventory').map(request => request.params.view))
    .toEqual(['export', 'export', 'cleanup']);
});

test('reconciles inventory on reentry and reuses discovery and local filters', async ({ page }) => {
  await boot(page);
  const row = page.locator('[data-workload-id="saved-direct-workload"]');
  const count = () => page.evaluate(() => window.fixture.requests
    .filter(({ method }) => ['inventory', 'actions.discover'].includes(method)).map(({ method }) => method));
  const navigate = value => discovery(page).selectOption(value);
  const search = page.getByRole('searchbox', { name: 'Search workloads' });
  await page.getByRole('combobox', { name: 'Status' }).selectOption('classification:Inactive');
  await search.fill('saved-direct');
  await expect(row).toBeVisible();
  await search.fill('SAVED DIRECT WORKLOAD');
  await expect(row).toBeVisible();
  await search.fill('missing search term');
  await expect(row).toHaveCount(0);
  await search.clear();
  await navigate('cleanup');
  await expect(row).toBeVisible();
  await navigate('recover');
  await expect(page.getByText('No workloads in this scope.', { exact: true })).toBeVisible();
  await navigate('history');
  await expect(row).toBeVisible();
  await navigate('recover');
  await expect(page.getByText('No workloads in this scope.', { exact: true })).toBeVisible();
  expect(await count()).toEqual(['inventory', 'inventory', 'actions.discover', 'inventory']);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(count).toEqual(['inventory', 'inventory', 'actions.discover', 'inventory', 'actions.discover']);
});

test('keeps recovery warning and expansion out of Reissue', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.fixture.reply = (method, params) => method === 'actions.discover' ? {
      outcome: 'success', result: { rows: [], complete: false,
        diagnostics: [params.action === 'recover' ? 'RECOVERY_WARNING' : 'REISSUE_WARNING'] },
    } : undefined;
    window.fixture.navigate('reissue');
  });
  const warning = page.locator('details.workload-incomplete');
  await expect(warning).toContainText('REISSUE_WARNING');
  await page.evaluate(() => window.fixture.navigate('recover'));
  await expect(warning).toContainText('RECOVERY_WARNING');
  await warning.locator('summary').click();
  await expect(warning.getByText('RECOVERY_WARNING')).toBeVisible();
  await page.evaluate(() => window.fixture.navigate('reissue'));
  await expect(warning).toContainText('REISSUE_WARNING');
  await expect(page.getByText('RECOVERY_WARNING')).toHaveCount(0);
  await expect(warning).not.toHaveAttribute('open', '');
});

test('offers discovery for the selected kind and keeps each role scope in memory', async ({ page }) => {
  await boot(page);
  const scope = page.getByRole('navigation', { name: 'Workload types' });
  for (const [kind, options] of [
    ['Direct Run', ['history', 'recover', 'cleanup']],
    ['Task Run', ['history', 'recover', 'settle', 'cleanup']],
    ['Issue Run', ['history', 'recover', 'reissue', 'cleanup']],
    ['Subagent Run', ['history', 'recover', 'cleanup']],
    ['Design Run', ['history', 'recover']],
    ['Art Run', ['history', 'recover', 'cleanup']],
    ['Runner Sessions', ['history']],
  ]) {
    await scope.getByRole('button', { name: kind, exact: true }).click();
    expect(await discovery(page).locator('option').evaluateAll(options => options.map(option => option.value))).toEqual(options);
    await expect(page.locator('.workload-row')).toHaveCount(1);
    if (kind === 'Task Run') {
      const project = page.getByRole('combobox', { name: 'Project', exact: true });
      await project.selectOption({ label: 'Other' });
      await expect(page.locator('.workload-row')).toHaveCount(1);
      await project.selectOption({ label: 'Original' });
    }
    if (kind === 'Subagent Run') {
      const role = page.getByRole('combobox', { name: 'Role', exact: true });
      await role.selectOption({ label: 'Reviewer' });
      await expect(page.locator('.workload-row')).toHaveCount(1);
      await role.selectOption({ label: 'Worker' });
    }
  }
  expect(await page.evaluate(() => window.fixture.requests.filter(item => item.params?.scope?.kind === 'subagent-run')
    .map(item => item.params.scope.role_id))).toEqual(['worker', 'reviewer', 'worker']);
  expect(await page.evaluate(() => window.fixture.requests.filter(item => item.params?.scope?.kind === 'task-run')
    .map(item => item.params.scope.project.project))).toEqual(['Original', 'Other', 'Original']);
  await expect(page.getByRole('button', { name: 'Additional Actions' })).toHaveCount(0);
});

test('preserves cleanup-only records and distinguishes classification from candidate eligibility', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    const row = f.rows[0];
    const historical = { ...row, title: 'Cleanup-only workload', workload: { ...row.workload, identity: 'cleanup-only' } };
    f.reply = (method, params) => method === 'inventory' && params.view === 'cleanup' ? { outcome: 'success',
      result: { rows: [historical], complete: true, failures: [], omitted_failures: 0, bulk_cleanup: [], cancel_project_waiting: false } }
      : undefined;
    f.actionRows = [
      { workload: row.workload, title: 'Alternate title', eligible: false, unavailable: { code: 'BLOCKED', reason: 'Held' } },
      { workload: null, title: 'Unidentified record', eligible: false, unavailable: { code: 'UNBOUND', reason: 'No exact identity' } },
    ];
  });
  await discovery(page).selectOption('cleanup');
  await expect(page.locator('[data-workload-id="cleanup-only"]')).toContainText('Cleanup-only workload');
  await expect(page.getByRole('button', { name: 'Export ZIP' })).toHaveCount(0);
  await discovery(page).selectOption('recover');
  const normalized = page.locator('[data-workload-id="saved-direct-workload"]');
  await expect(normalized).toContainText('Saved Direct workload');
  await expect(normalized.locator('[data-status="Inactive"]')).toBeVisible();
  await expect(normalized.locator('[data-status="blocked"]')).toBeVisible();
  const status = page.getByRole('combobox', { name: 'Status', exact: true });
  await status.selectOption('classification:Inactive');
  await expect(page.getByRole('button', { name: /Unidentified record/ })).toHaveCount(0);
  await status.selectOption('eligibility:blocked');
  await expect(normalized).toBeVisible();
  await page.getByRole('button', { name: /Unidentified record/ }).click();
  await additional(page, 'Details');
  await expect(page.getByRole('dialog').getByText('UNBOUND')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('No exact identity')).toBeVisible();
});

test('filters all candidate eligibility states without matching inventory', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.fixture.actionRows = [
      { workload: { kind: 'issue_runs', identity: 'ir-16' }, title: 'Eligible source', eligible: true,
        delivery: { operation: 'workload.reissue', fields: { api_version: 1 } } },
      { workload: null, title: 'Blocked source', eligible: false, unavailable: { code: 'BLOCKED' } },
      { workload: null, title: 'Unavailable source', eligible: false, unavailable: { status: 'unavailable' } },
      { workload: null, title: 'Incomplete source', eligible: false, unavailable: { status: 'incomplete' } },
    ];
    window.fixture.navigate('reissue');
  });
  const status = page.getByRole('combobox', { name: 'Status', exact: true });
  await expect(status.locator('optgroup')).toHaveAttribute('label', 'Action eligibility');
  const rows = page.locator('.workload-row');
  for (const state of ['eligible', 'blocked', 'unavailable', 'incomplete']) {
    await status.selectOption('eligibility:' + state);
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveText(new RegExp(state + ' source', 'i'));
  }
  const search = page.getByRole('searchbox', { name: 'Search workloads' });
  await search.fill('eligible');
  await expect(rows).toHaveCount(0);
  await search.fill('INCOMPLETE');
  await expect(rows).toHaveCount(1);
  const requests = await page.evaluate(() => window.fixture.requests
    .filter(({ method }) => ['inventory', 'actions.discover'].includes(method))
    .map(({ method, params }) => [method, params.scope.kind]));
  expect(requests).toEqual([['inventory', 'direct-run'], ['actions.discover', 'issue_runs']]);
});

test('a backdrop gesture for one ZIP decision cannot dismiss the next request', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  const dialog = page.getByRole('dialog', { name: 'Export ZIP' });
  await page.evaluate(() => {
    const f = window.fixture;
    f.reply = async method => {
      if (method === 'export.prepare') await new Promise(resolve => { (f.prepareReleases ??= []).push(resolve); });
    };
  });
  await additional(page, 'Export ZIP');
  await additional(page, 'Export ZIP');
  await expect.poll(() => page.evaluate(() => window.fixture.prepareReleases?.length)).toBe(2);
  await page.evaluate(() => window.fixture.prepareReleases.forEach(resolve => resolve()));
  await expect(panel.locator('[data-status="decision"]')).toHaveCount(2);
  const { x, y } = await dialog.boundingBox();
  await page.mouse.move(x / 2, y);
  await page.mouse.down();
  await page.keyboard.press('Escape');
  await expect(panel.locator('[data-status="decision"]')).toHaveCount(1);
  await expect(dialog.getByRole('heading')).toBeFocused();
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await expect(panel.locator('[data-status="decision"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect(await page.evaluate(() => window.fixture.requests.filter(item => item.method === 'export.start'))).toEqual([]);
});

test('manual export publishes the same exact archive result', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  const operation = panel.locator('[data-operation-id]');
  await page.evaluate(() => {
    const fixture = window.fixture;
    const settlement = new Promise(resolve => { fixture.settleExport = resolve; });
    fixture.reply = async (method, { operation_id }) => {
      if (method !== 'operations.get') return;
      const count = fixture.requests.filter(request => request.method === method).length;
      const receipt = { operation_id, kind: 'export', state: 'running' };
      return { outcome: 'success', result: count === 1 ? receipt
        : { ...receipt, state: 'settled', result: await settlement } };
    };
  });
  const dialog = page.getByRole('dialog', { name: 'Export ZIP' });
  for (const dismissal of ['backdrop', 'Escape']) {
    await additional(page, 'Export ZIP');
    await expect(dialog.getByRole('button')).toHaveText(['Cancel', 'Export ZIP']);
    await expect(dialog.getByRole('heading')).toBeFocused();
    if (dismissal === 'Escape') await page.keyboard.press('Escape');
    else {
      const { x, y } = await dialog.boundingBox();
      await page.mouse.click(x / 2, y);
    }
    await expect(dialog).toHaveCount(0);
    await expect(panel).toHaveCount(0);
    await expect(page.locator('.workload-row[aria-pressed="true"]')).toBeFocused();
  }
  expect(await page.evaluate(() => window.fixture.requests.filter(item => item.method === 'export.start'))).toEqual([]);
  await additional(page, 'Export ZIP');
  await expect(panel).toHaveAttribute('data-expanded', 'false');
  await expect(operation).toHaveAttribute('data-status', 'decision');
  const id = await operation.getAttribute('data-operation-id');
  await page.getByRole('dialog').getByRole('button', { name: 'Export ZIP' }).click();
  await expect(operation).toHaveAttribute('data-status', 'running');
  await expect(operation).toHaveAttribute('data-operation-id', id);
  await panel.locator('.operation-toggle').click();
  await operation.locator('.operation-row').click();
  const toggle = page.locator('.workload-log-bar button');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const archive = 'C:\\published\\manual.zip';
  await page.evaluate(archive => window.fixture.settleExport({ status: 'success', archive }), archive);
  await expect.poll(() => page.evaluate(() => window.fixture.results)).toEqual([
    { method: 'export.start', outcome: 'success', archive, operationId: 'export-in-original-process',
      deliveryId: expect.any(String), code: undefined, requestId: undefined, sourceTabName: undefined },
  ]);
  await expect(panel).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await openLog(page);
  const entry = page.locator('.workload-log-row').filter({ hasText: 'manual.zip' });
  await entry.click({ button: 'right' });
  const folder = page.getByRole('menuitem', { name: 'Open Export Folder' });
  await expect(folder).toBeVisible();
  await page.keyboard.press('Escape');
  await entry.locator('button').press('Shift+F10');
  await folder.click();
  await expect.poll(() => page.evaluate(() => window.fixture.folders)).toEqual(['C:\\published\\']);
  await entry.click();
  await expect(page.locator('.workload-log-detail')).toContainText(archive);
  await page.getByText('Operation details', { exact: true }).click();
  await expect(page.locator('.workload-log-detail')).toContainText('export-in-original-process');
  expect(await page.evaluate(() => window.fixture.requests.filter(({ method }) => method === 'operations.get'))).toHaveLength(2);
  expect(await page.evaluate(() => window.fixture.requests.filter(({ method }) => method === 'inventory'))).toHaveLength(1);
});

test('keeps warning summary, expanded evidence, and list readable at compact and regular sizes', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    f.reply = method => method === 'actions.discover' ? { outcome: 'success', result: {
      complete: false, rows: [{ workload: f.rows[0].workload, title: 'Recovery candidate', eligible: false }],
      diagnostics: Array.from({ length: 24 }, (_, index) => 'Recovery evidence ' + (index + 1)),
    } } : undefined;
    f.updates('workload-management-appearance', { language: 'en', theme: 'black' });
  });
  await discovery(page).selectOption('recover');
  await expect(page.locator('.workload-management')).toHaveAttribute('data-theme', 'black');
  const warning = page.locator('details.workload-incomplete');
  const summary = warning.locator('summary');
  const row = page.locator('.workload-row').first();
  for (const size of [{ width: 750, height: 500 }, { width: 1060, height: 700 }]) {
    await page.setViewportSize(size);
    await expect(summary).toBeInViewport({ ratio: 1 });
    await expect(row).toBeInViewport({ ratio: 1 });
    await summary.click();
    await expect(summary).toBeInViewport({ ratio: 1 });
    await warning.getByText('Recovery evidence 24', { exact: true }).scrollIntoViewIfNeeded();
    await expect(warning.getByText('Recovery evidence 24', { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(row).toBeInViewport({ ratio: 1 });
    await summary.click();
  }
});

test('logs folder opening failures only', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: 'Open Export Folder' }).click();
  await additional(page, 'Open Workload Folder');
  expect(await page.evaluate(() => window.fixture.folders)).toEqual(['C:\\exports', 'C:\\runs\\sample']);
  await expect(page.locator('.workload-latest')).toHaveCount(0);
  await page.evaluate(() => { window.fixture.folderFailure = true; });
  await additional(page, 'Open Workload Folder');
  await expect(page.locator('.workload-latest')).toContainText('Failed');
  await expect(page.locator('.workload-problem')).toContainText('The Runner folder is unavailable');
});

for (const [action, kind, scope, name] of [
  ['reissue', 'issue_runs', 'Issue Run', 'Reissue'], ['settle', 'task-run', 'Task Run', 'Force Publish'],
]) test(`shares the history decision for ${action} with its original delivery`, async ({ page }) => {
  await boot(page);
  const fields = { api_version: 1, selection: action === 'settle' ? { candidate_id: 'original@7' } : { issue_run_id: 'ir-7' } };
  await page.evaluate(({ kind, action, fields }) => {
    const f = window.fixture;
    const workload = { kind, identity: kind === 'task-run' ? '7' : 'ir-7' };
    f.rows = [{ ...f.rows[0], workload, title: 'Original history' }];
    f.reply = method => method === 'actions.resolve' ? { outcome: 'success', result: {
      complete: true, diagnostics: [], rows: [{ workload, title: 'Original history', eligible: true,
        selection: fields.selection, delivery: { operation: 'workload.' + action, fields } }],
    } } : undefined;
  }, { action, kind, fields });
  await page.locator('.workload-scopes').getByRole('button', { name: scope }).click();
  await expect(page.locator('.workload-row')).toContainText('Original history');
  await additional(page, name);
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('details[open]')).toHaveCount(0);
  await dialog.getByRole('button', { name, exact: true }).click();
  expect(await page.evaluate(() => window.fixture.actions[0].payload.candidate.delivery))
    .toEqual({ operation: 'workload.' + action, fields });
});

test('keeps translated warnings and footer reachable with long nested evidence', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    const workload = { kind: 'direct-run', identity: 'long-id-'.repeat(30) };
    f.rows = [{ ...f.rows[0], workload, title: 'LongTitle'.repeat(36), classification: null }];
    f.reply = method => method === 'actions.resolve' ? { outcome: 'success', result: {
      complete: true, diagnostics: [], rows: [{ workload, title: '', eligible: true,
        origin: { owner: 'Project', project: 'Example' }, display: { warning: 'Inspect before continuing' },
        reference: { nested: { id: 'Z'.repeat(320) } },
        delivery: { operation: 'recovery.adopt', fields: { api_version: 1 } } }],
    } } : undefined;
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  const row = page.locator('.workload-row');
  await expect(row).toContainText('LongTitle');
  await row.focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Recover', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.workload-incomplete')).toHaveText('Inspect before continuing');
  await expect(dialog.locator('.workload-incomplete')).toBeVisible();
  await expect(dialog.locator('time')).toHaveCount(0);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.evaluate(() => window.fixture.updates('workload-management-appearance', { language: 'ko', theme: 'black' }));
  const body = dialog.locator('.workload-candidate-options');
  const footer = dialog.locator('footer');
  await expect(footer).toBeInViewport({ ratio: 1 });
  await dialog.getByText('기술 세부 정보').click();
  const nested = dialog.getByText('Z'.repeat(320), { exact: true });
  await nested.scrollIntoViewIfNeeded();
  await expect(nested).toBeInViewport();
  expect(await nested.evaluate(node => {
    const selection = window.getSelection();
    selection.selectAllChildren(node);
    return selection.toString();
  })).toBe('Z'.repeat(320));
  expect(await body.evaluate(node => node.scrollTop > 0 && node.scrollWidth === node.clientWidth)).toBe(true);
  await expect(footer).toBeInViewport({ ratio: 1 });
  await expect(footer.getByRole('button', { name: '복구' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
  expect(await page.evaluate(() => window.fixture.actions)).toEqual([]);
});

test('localizes an unavailable Issue Run stage and keeps original evidence', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    const workload = { kind: 'issue_runs', identity: 'ir-4' };
    f.rows = [{ ...f.rows[0], workload, title: 'Plan review', title_kr: '계획 검토' }];
    f.reply = method => method === 'actions.resolve' ? { outcome: 'success', result: {
      complete: true, diagnostics: [], rows: [{ workload, eligible: false, title: workload.identity,
        display: { lifecycle_stage: 'candidate_review_pending' },
        unavailable: { reason: 'Release the active claim', code: 'CLAIMED' } }],
    } } : undefined;
  });
  await page.locator('.workload-scopes').getByRole('button', { name: 'Issue Run' }).click();
  await expect(page.locator('.workload-row')).toContainText('Plan review');
  await additional(page, 'Recover');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('.workload-reason')).toHaveText('Release the active claim');
  await expect(dialog.getByText('Awaiting candidate review')).toBeVisible();
  await expect(dialog.locator('.workload-primary')).toHaveCount(0);
  await page.evaluate(() => window.fixture.updates('workload-management-appearance', { language: 'ko', theme: 'black' }));
  await expect(dialog.locator('h3')).toHaveText('계획 검토');
  await expect(dialog.getByText('후보 검토 대기')).toBeVisible();
  await dialog.locator('summary').click();
  await expect(dialog.getByText('candidate_review_pending')).toBeVisible();
  await dialog.getByRole('button').click();
  expect(await page.evaluate(() => window.fixture.actions)).toEqual([]);
});

test('existing destination selection keeps identity and reachable controls', async ({ page }, info) => {
  await boot(page);
  await additional(page, 'Recover');
  const dialog = page.getByRole('dialog');
  const primary = dialog.locator('.workload-primary');
  await expect(primary).toBeEnabled();
  await dialog.getByText('Existing Runner').click();
  await expect.poll(() => page.evaluate(() => window.fixture.watch?.id)).toBeTruthy();
  const update = state => page.evaluate(state => {
    const f = window.fixture;
    const tabs = Array.from({ length: 26 }, (_, i) => ({
      name: i < 2 ? 'Twin' : 'Long Runner '.repeat(15), tab: 'tab' + i, activity: 'idle', provider: 'codex',
      account: 'profile' + i, mode: 'issue-run', connection: { id: 'pty' + i },
      reason: state === 'busy' || state === 'stale' && i === 1 ? 'workloads.tabBusy' : undefined,
    }));
    f.updates('workload-recovery-list', { id: f.watch.id, tabs });
  }, state);
  await update('busy');
  await expect(dialog.getByText(/No idle Runner/)).toBeVisible();
  await expect(primary).toBeDisabled();
  await update('idle');
  const search = dialog.getByRole('searchbox');
  await search.fill('twin');
  const radios = dialog.getByRole('radio');
  await expect(radios).toHaveCount(2);
  await radios.first().press('Space');
  await radios.first().press('ArrowDown');
  await expect(radios.last()).toBeChecked();
  await update('stale');
  await expect(primary).toBeDisabled();
  await update('idle');
  await search.fill('profile1');
  await expect(radios.first()).toBeChecked();
  await search.clear();
  await page.setViewportSize({ width: 540, height: 410 });
  await page.evaluate(() => window.fixture.updates('workload-management-appearance', { language: 'ko', theme: 'black' }));
  await expect(dialog.getByText('기존 Runner')).toBeVisible();
  await radios.first().scrollIntoViewIfNeeded();
  await info.attach('destination', { body: await page.screenshot({ path: info.outputPath('destination.png') }),
    contentType: 'image/png' });
  await dialog.locator('summary').first().click();
  await expect(primary).toBeInViewport();
  await primary.click();
  expect(await page.evaluate(() => window.fixture.actions[0].payload.destination))
    .toEqual({ tab: 'tab1', connection: { id: 'pty1' } });
});

test('shows one eligible history candidate without an extra selection', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    f.reply = method => method === 'actions.resolve' ? { outcome: 'success', result: {
      complete: true, diagnostics: [], rows: [{ workload: f.rows[0].workload, eligible: true, title: f.rows[0].workload.identity,
        display: { run_mode: 'pure-direct-run', last_used: '2026-12-26T14:31:00Z' },
        reference: { generation: 'a'.repeat(96) },
        delivery: { operation: 'recovery.adopt', fields: { api_version: 1, reference: { generation: 'a'.repeat(96) } } } }],
    } } : undefined;
  });
  await additional(page, 'Recover');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('h2')).toBeFocused();
  await expect(dialog.locator('details[open],input[type=radio]')).toHaveCount(0);
  await expect(dialog.getByText('Saved Direct workload', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Pure Direct Run', { exact: true })).toBeVisible();
  await expect(dialog.locator('.workload-candidate-option').getByText('saved-direct-workload', { exact: true })).toBeHidden();
  await expect(dialog.locator('time')).toHaveAttribute('datetime', '2026-12-26T14:31:00Z');
  expect(await page.evaluate(() => window.fixture.actions)).toEqual([]);
  const box = await dialog.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(560);
  expect(box.width).toBeLessThanOrEqual(620);
  expect(box.height).toBeLessThan(400);
  await page.keyboard.press('Tab');
  await expect(dialog.locator('summary')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Automatic', pressed: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Existing Runner' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.fixture.actions[0].payload.candidate.reference.generation)).toBe('a'.repeat(96));
});

test('distinguishes incomplete discovery and preserves multiple exact action candidates', async ({ page }) => {
  await boot(page);
  await expect(page.getByText('Incomplete inventory', { exact: true })).toBeVisible();
  await additional(page, 'Recover');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('h3')).toHaveText('Saved Direct workload');
  await expect(dialog.getByText('Source is unavailable', { exact: true }).first()).toBeVisible();
  await expect(dialog.getByRole('radio')).toHaveCount(0);
  await dialog.locator('summary').last().click();
  await expect(dialog.getByText('SOURCE_UNAVAILABLE')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Recover', exact: true })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.evaluate(() => { window.fixture.rows = []; });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No rows returned. Some workload records could not be inspected.')).toBeVisible();
});

test('delivers the exact candidate and binds confirmation and result to its request', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await page.evaluate(() => {
    const f = window.fixture;
    f.reply = method => method === 'actions.resolve' ? { outcome: 'success', result: {
      complete: false, diagnostics: ['Index unavailable'], rows: ['two', 'one'].map(generation => ({
        workload: f.rows[0].workload, eligible: true, title: 'Same title', reference: { generation },
        delivery: { operation: 'recovery.adopt', fields: { api_version: 1, reference: { generation } } },
      })),
    } } : undefined;
  });
  await additional(page, 'Recover');
  const selection = page.getByRole('dialog');
  await expect(selection.getByText('Index unavailable')).toBeVisible();
  await expect(selection.getByText('Some candidates could not be inspected.')).toBeVisible();
  await expect(selection.locator('.workload-primary')).toBeDisabled();
  await selection.getByRole('radio', { name: /two/ }).check();
  await page.keyboard.press('ArrowDown');
  await expect(selection.getByRole('radio', { name: /one/ })).toBeChecked();
  await expect(selection.locator('.workload-primary')).toBeEnabled();
  const operation = panel.locator('[data-operation-id]');
  await expect(operation).toHaveAttribute('data-status', 'decision');
  const id = await operation.getAttribute('data-operation-id');
  await page.getByRole('dialog').getByRole('button', { name: 'Recover', exact: true }).click();
  const sent = await page.evaluate(() => window.fixture.actions[0]);
  expect(id).toBe('workload-management:' + sent.payload.id);
  expect(sent.payload.candidate.delivery).toEqual({ operation: 'recovery.adopt', fields: { api_version: 1, reference: { generation: 'one' } } });
  await page.evaluate(id => window.fixture.updates('workload-action-update', {
    id, stage: 'confirmation', runner: 'Runner 4', requestId: 21,
    interaction: { interaction_id: 'original-prompt', state: 'active', kind: 'confirmation',
      prompt: 'Recover workload', context: 'Saved workload', consequences: [{ role: 'destructive', text: 'Switch session', details: ['Retain history'] }],
      actions: ['confirm', 'cancel'], choices: [{ choice_id: 'exact-choice', label: 'Recover selected workload', enabled: true }] },
  }), sent.payload.id);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Retain history')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.fixture.panelEvents.at(-1).payload.row?.cancel?.token))
    .toBe('original-prompt');
  await page.evaluate(requestId => {
    window.fixture.updates('workload-management-operation-cancel', { requestId, token: 'different-prompt' });
    window.fixture.updates('workload-management-operation-cancel', { requestId, token: 'original-prompt' });
  }, sent.payload.id);
  await expect(operation).toHaveAttribute('data-status', 'decision');
  const input = await page.evaluate(() => window.fixture.actions[1].payload);
  expect(input).toEqual({ id: sent.payload.id, interactionId: 'original-prompt', input: { action: 'cancel' } });
  await page.evaluate(id => {
    window.fixture.updates('workload-action-update', { id: 'other', stage: 'finished', outcome: 'recovered' });
    window.fixture.updates('workload-action-update', { id, stage: 'finished', outcome: 'cancelled' });
  }, sent.payload.id);
  await expect(dialog).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.workload-action-status')).toContainText('Cancelled');
});

for (const action of ['reissue', 'settle']) test(`shows the authoritative ${action} result after exact delivery`, async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  const reissue = action === 'reissue';
  const fields = reissue ? { api_version: 1, selection: { issue_run_id: 'ir-4', evidence: 'a'.repeat(64) } }
    : { api_version: 1, selection: { candidate_id: 'task-7', evidence: 'b'.repeat(64) },
        project: { owner: 'Project', project: 'Original' } };
  await page.evaluate(({ reissue, action, fields }) => {
    window.fixture.actionRows = [{
      workload: { kind: reissue ? 'issue_runs' : 'task-run', identity: reissue ? 'ir-4' : '7' },
      title: 'Retained workload', eligible: true, delivery: { operation: 'workload.' + action, fields },
    }];
    window.fixture.navigate(action);
  }, { reissue, action, fields });
  await expect(page.locator('.workload-scopes [aria-current="true"]')).toContainText(reissue ? 'Issue Run' : 'Task Run');
  if (!reissue) await expect(page.getByRole('combobox', { name: 'Project' })).toBeEnabled();
  await additional(page, reissue ? 'Reissue' : 'Force Publish');
  const sent = await page.evaluate(() => window.fixture.actions[0].payload);
  expect(sent.candidate.delivery).toEqual({ operation: 'workload.' + action, fields });
  const operation = panel.locator('[data-operation-id="workload-management:' + sent.id + '"]');
  await expect(operation).toHaveAttribute('data-status', 'pending');
  await expect(operation.locator('.operation-name')).toHaveText(reissue ? 'Reissue' : 'Force Publish');
  await page.evaluate(({ id, reissue }) => {
    window.fixture.updates('workload-action-update', { id, stage: 'running', runner: 'Runner 2', requestId: 8 });
    const result = reissue ? { new_issue_run_id: 'ir-5', execution_outcome: 'not_started' }
      : { task_number: '7', worktree_name: '7', worktree_absent: true };
    window.fixture.updates('workload-action-update', {
      id, stage: 'finished', outcome: reissue ? 'allocated' : 'settled', result,
    });
  }, { id: sent.id, reissue });
  await expect(page.locator('.workload-action-status')).toContainText(reissue ? 'Execution has not started' : 'Settled');
  await expect(panel).toHaveCount(0);
  if (!reissue) {
    await expect(page.locator('.workload-action-status')).toContainText('Task 7');
    await page.evaluate(() => window.fixture.updates('workload-management-appearance', { language: 'ko', theme: 'light' }));
    await expect(page.locator('select option:checked').filter({ hasText: '강제 게시 후보' })).toHaveCount(1);
    await expect(selection(page)).toHaveText('0개 선택됨');
    await expect(page.locator('.workload-latest')).toContainText('강제 게시');
  }
});

for (const [action, kind, operation, label, outcome] of [
  ['recover', 'direct-run', 'recovery.adopt', 'Recover', 'recovered'],
  ['reissue', 'issue_runs', 'workload.reissue', 'Reissue', 'allocated'],
  ['settle', 'task-run', 'workload.settle', 'Force Publish', 'settled'],
]) test(`routes two exact ${action} candidates and their confirmations independently`, async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await page.evaluate(({ action, kind, operation }) => {
    const fixture = window.fixture;
    fixture.actionRows = ['first', 'second'].map(generation => ({
      workload: { kind, identity: action === 'recover' ? 'same-recovery-workload' : generation },
      title: generation, eligible: true,
      delivery: { operation, fields: { api_version: 1,
        ...(action === 'recover' ? { reference: { generation } } : { selection: { generation } }) } },
    }));
    fixture.navigate(action);
  }, { action, kind, operation });
  const first = page.locator('.workload-row').filter({ hasText: 'first' });
  await first.click();
  await page.locator('.workload-row').filter({ hasText: 'second' }).click({ modifiers: ['Control'] });
  await expect(selection(page)).toHaveText('2 selected');
  const requestCount = await page.evaluate(() => window.fixture.requests.length);
  await additional(page, label);
  const starts = await page.evaluate(() => window.fixture.actions.map(event => event.payload));
  expect(starts).toHaveLength(2);
  const group = panel.locator('.operation-list > li');
  await expect(group).toHaveCount(1);
  await expect(group.locator('.operation-children > li')).toHaveCount(2);
  expect(starts[0].id).not.toEqual(starts[1].id);
  for (const [index, { candidate, background }] of starts.entries()) {
    expect(background).toBe(true);
    expect(candidate.delivery.operation).toBe(operation);
    expect(candidate.delivery.fields[action === 'recover' ? 'reference' : 'selection']).toEqual({
      generation: index ? 'second' : 'first',
    });
  }
  await page.evaluate(starts => {
    for (const [index, { id }] of starts.entries()) {
      window.fixture.updates('workload-action-update', {
        id, stage: 'confirmation', runner: 'Runner ' + index,
        interaction: { interaction_id: 'prompt-' + index, prompt: 'Confirm target ' + index, actions: ['cancel'] },
      });
    }
  }, starts);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Confirm target 0');
  await expect(group.locator('.operation-outcome')).toHaveText(['Choose how to continue', 'Choose how to continue']);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toContainText('Confirm target 1');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  const inputs = await page.evaluate(() => window.fixture.actions.slice(2).map(event => event.payload));
  expect(inputs).toEqual(starts.map(({ id }, index) => ({ id, interactionId: 'prompt-' + index, input: { action: 'cancel' } })));
  await page.evaluate(({ starts, outcome }) => {
    window.fixture.updates('workload-action-update', { id: starts[1].id, stage: 'finished', outcome: 'cancelled' });
    window.fixture.updates('workload-action-update', { id: starts[0].id, stage: 'finished', outcome });
  }, { starts, outcome });
  await expect(page.locator(`.workload-action-status [data-status="${outcome}"]`)).toBeVisible();
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Management Log' }).click();
  await openGroupHistory(page);
  await expect(page.locator('.workload-log-row [data-status="cancelled"]')).toBeVisible();
  expect(await page.evaluate(() => window.fixture.requests.length)).toBe(requestCount);
});

test('retains exact members and outcomes in simultaneous batches while management is hidden', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await page.evaluate(() => {
    const fixture = window.fixture;
    fixture.actionRows = ['alpha', 'bravo', 'charlie'].map(identity => ({
      workload: { kind: 'task-run', identity }, title: identity, eligible: true,
      delivery: { operation: 'workload.settle', fields: { api_version: 1, selection: { identity } } },
    }));
    fixture.navigate('settle');
  });
  const batches = panel.locator('[data-operation-id^="workload-management:batch:"]');
  async function selectMembers(...ids) {
    for (const [index, id] of ids.entries()) {
      await workloadRow(page, id).click({ modifiers: index ? ['Control'] : [] });
    }
    await additional(page, 'Force Publish');
  }
  await selectMembers('alpha', 'bravo', 'charlie');
  await selectMembers('alpha', 'bravo');
  await selectMembers('charlie');
  const [alpha, bravo, charlie, otherAlpha, otherBravo, unrelated] =
    await page.evaluate(() => window.fixture.actions.map(event => event.payload.id));
  await expect(batches).toHaveCount(2);
  await expect(panel.locator('.operation-list > li')).toHaveCount(3);
  const first = batches.filter({ has: page.locator('.operation-group-row .operation-target', { hasText: '0 / 3' }) });
  const id = await first.getAttribute('data-operation-id');
  const batch = panel.locator('[data-operation-id="' + id + '"]');
  const update = (id, info) => page.evaluate(({ id, info }) => {
    window.fixture.updates('workload-action-update', { id, ...info });
  }, { id, info });
  await update(charlie, { stage: 'confirmation', runner: 'Runner 3',
    interaction: { interaction_id: 'third', prompt: 'Confirm charlie', actions: ['cancel'] } });
  await expect(batch).toHaveAttribute('data-status', 'decision');
  const count = batch.locator('.operation-group-row .operation-target');
  await expect(count).toHaveText('0 / 3');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await update(charlie, { stage: 'running' });
  await update(alpha, { stage: 'finished', outcome: 'settled' });
  const toggle = page.locator('.workload-log-bar button');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await update(otherAlpha, { stage: 'finished', outcome: 'partial' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  await update(charlie, { stage: 'running' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await update(otherBravo, { stage: 'finished', outcome: 'outcome_unknown' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await update(unrelated, { stage: 'finished', outcome: 'rejected' });
  await update(bravo, { stage: 'finished', outcome: 'failure', diagnostic: { failure_code: 'BRAVO_FAILED' } });
  await expect(count).toHaveText('2 / 3');
  await expect(batches.filter({ has: page.locator('.operation-group-row .operation-target', { hasText: '2 / 2' }) }))
    .toHaveAttribute('data-status', 'problem');
  const management = page.locator('main.workload-management');
  await management.evaluate(node => { node.style.display = 'none'; });
  await expect(management).toBeHidden();
  await panel.locator('.operation-toggle').click();
  await batch.locator('.operation-group-row').click();
  await expect(batch.locator('.operation-outcome')).toHaveText(['Settled', 'Failed', 'Running']);
  await update(charlie, { stage: 'finished', outcome: 'cancelled' });
  await expect(batch).toHaveAttribute('data-status', 'problem');
  await expect(batch.locator('.operation-outcome')).toHaveText(['Settled', 'Failed', 'Cancelled']);
  const failure = batch.locator('[data-operation-id="workload-management:' + bravo + '"]');
  await failure.locator('.operation-row').click();
  await expect(failure.locator('pre')).toContainText('BRAVO_FAILED');
  await management.evaluate(node => { node.style.display = ''; });
  await expect(page.locator('.workload-log-bar button')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.workload-latest')).toContainText('3 processed · Succeeded 1 · Failed 1 · Cancelled 1');
  await page.locator('.workload-log-bar button').click();
  await page.locator('.workload-action-results').getByRole('button', { name: 'Result details' }).click();
  const target = page.locator('.workload-log-row[data-open=true] button[title="charlie"]');
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await target.click();
  await page.locator('.workload-log-row:has([data-status="failure"]) button[title="bravo"]').click();
  await expect(page.locator('.workload-log-detail')).toContainText('BRAVO_FAILED');
});

async function holdHistoryResolution(page) {
  await page.evaluate(() => {
    const fixture = window.fixture;
    const held = new Promise(resolve => { fixture.releaseResolution = resolve; });
    fixture.reply = async (method, params) => {
      if (method !== 'actions.resolve') return;
      const { identity } = params.workload;
      if (identity === 'delta') await held;
      const eligible = identity !== 'charlie', reference = { generation: identity };
      const row = { workload: params.workload, title: identity.toUpperCase(), eligible, reference, ...(eligible
        ? { delivery: { operation: 'recovery.adopt', fields: { api_version: 1, reference } } }
        : { unavailable: { status: 'unavailable', code: 'SOURCE_UNAVAILABLE', reason: 'Source is unavailable' } }) };
      return { outcome: 'success', result: { rows: [row], complete: true, diagnostics: [] } };
    };
  });
}

test('keeps one history batch across candidate resolution, independent decisions and execution', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await seedWorkloads(page);
  await holdHistoryResolution(page);
  // Open the log first; the candidate decision dialog is modal.
  await page.getByRole('button', { name: 'Management Log', exact: true }).click();
  for (const [index, id] of ['alpha', 'bravo', 'charlie', 'delta'].entries())
    await workloadRow(page, id).click({ modifiers: index ? ['Control'] : [] });
  await additional(page, 'Recover');
  const batches = panel.locator('[data-operation-id^="workload-management:batch:"]');
  await expect(batches).toHaveCount(1);
  const batch = batches.first();
  // Resolved candidates await decisions; only the unavailable candidate is settled.
  const count = batch.locator('.operation-group-row .operation-target');
  const outcomes = batch.locator('.operation-outcome');
  await expect(count).toHaveText('1 / 4');
  await expect(panel.locator('.operation-list > li')).toHaveCount(1);
  await expect(batch).toHaveAttribute('data-status', 'decision');
  await expect(outcomes).toHaveText(
    ['Choose how to continue', 'Choose how to continue', 'Unavailable', 'Finding candidates']);
  const dialog = page.getByRole('dialog');
  const decide = async (expected, choose) => {
    await expect(dialog.locator('.workload-decision-label')).toHaveText(expected);
    await expect(dialog.locator('.candidate-identity')).toContainText(expected.toLowerCase());
    await dialog.getByRole('button', { name: choose, exact: true }).click();
  };
  await decide('ALPHA', 'Recover');
  await decide('BRAVO', 'Cancel');
  await decide('CHARLIE', 'Close');
  await expect(dialog).toHaveCount(0);
  await expect(count).toHaveText('2 / 4');
  await expect(outcomes).toHaveText(['Preparing', 'Cancelled', 'Unavailable', 'Finding candidates']);
  const starts = () => page.evaluate(() => window.fixture.actions
    .filter(event => event.event === 'workload-action-start').map(event => event.payload));
  const [alpha] = await starts();
  const update = (id, info) => page.evaluate(({ id, info }) => {
    window.fixture.updates('workload-action-update', { id, ...info });
  }, { id, info });
  // Rejecting the first member's Runner confirmation leaves the held resolution free to proceed.
  await update(alpha.id, { stage: 'confirmation', runner: 'Runner 1',
    interaction: { interaction_id: 'alpha-prompt', prompt: 'Recover alpha', actions: ['cancel'] } });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await update(alpha.id, { stage: 'finished', outcome: 'cancelled' });
  await page.evaluate(() => window.fixture.releaseResolution());
  await decide('DELTA', 'Recover');
  const [, delta] = await starts();
  await update(delta.id, { stage: 'running', runner: 'Runner 2', requestId: 4 });
  await expect(count).toHaveText('3 / 4');
  await expect(batch).toHaveAttribute('data-status', 'running');
  await update(delta.id, { stage: 'finished', outcome: 'recovered' });
  await expect(outcomes).toHaveText(['Cancelled', 'Cancelled', 'Unavailable', 'Recovered']);
  await expect(count).toHaveText('4 / 4');
  await expect(batch).toHaveAttribute('data-status', 'problem');
  await expect(batches).toHaveCount(1);
  const requestIds = await page.evaluate(() => [...new Set(window.fixture.panelEvents
    .map(event => event.payload.requestId).filter(Boolean))]);
  expect(requestIds).toHaveLength(4);
  expect(requestIds).toEqual(expect.arrayContaining([alpha.id, delta.id]));
  expect(alpha.candidate.delivery.fields.reference).toEqual({ generation: 'alpha' });
  expect(delta.candidate.delivery.fields.reference).toEqual({ generation: 'delta' });
  expect(await starts()).toHaveLength(2);
});

test('tab-initiated settlement uses the Workload Management candidate picker', async ({ page }) => {
  await boot(page);
  const source = { tab: 'originating-tab', connection: { id: 'pty-1', generation: 3, runnerSessionId: 'runner', connectionGeneration: 2 },
    detached: { state: 'detached', reference: { version: 1, family: 'task-run', repository_namespace: 'project-other',
      task_number: '7', task_workload_id: 'detached-task' } } };
  await page.evaluate(settlementSource => {
    const fixture = window.fixture;
    fixture.reply = (method, { scope }) => {
      if (method !== 'actions.discover') return;
      const rows = ['different-task', 'detached-task'].map(id => ({
        workload: { kind: 'task-run', identity: '7' }, title: id, eligible: true, origin: scope.project,
        delivery: { operation: 'workload.settle', fields: { api_version: 1, project: scope.project,
          selection: { candidate_id: '/fixture/task-7@' + id, evidence: 'a'.repeat(64) } } },
      }));
      return { outcome: 'success', result: { rows: scope.project.project === 'Other' ? rows : rows.slice(0, 1),
        complete: true, diagnostics: [] } };
    };
    fixture.destination = { page: 'settle', settlementSource };
    fixture.updates('workload-management-destination', null);
  }, source);
  await expect(discovery(page)).toHaveValue('settle');
  await page.getByRole('combobox', { name: 'Project', exact: true }).selectOption({ label: 'Other' });
  await expect(page.getByRole('button', { name: /detached-task/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /different-task/ })).toHaveCount(0);
  await additional(page, 'Force Publish');
  const starts = () => page.evaluate(() => window.fixture.actions.filter(event => event.event === 'workload-action-start'));
  await expect.poll(starts).toMatchObject([{ payload: { settlementSource: source, candidate: { title: 'detached-task' } } }]);
});

test('applies a late Runner receipt only to its original Force Publish request and batch member', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await page.evaluate(() => {
    window.fixture.actionRows = ['alpha', 'bravo', 'charlie'].map(identity => ({
      workload: { kind: 'task-run', identity }, title: identity, eligible: true,
      delivery: { operation: 'workload.settle', fields: { api_version: 1, selection: { identity } } },
    }));
    window.fixture.navigate('settle');
  });
  for (const [index, id] of ['alpha', 'bravo', 'charlie'].entries())
    await workloadRow(page, id).click({ modifiers: index ? ['Control'] : [] });
  await additional(page, 'Force Publish');
  const [alpha, bravo, charlie] = await page.evaluate(() => window.fixture.actions.map(event => event.payload.id));
  const update = (id, info) => page.evaluate(({ id, info }) => {
    window.fixture.updates('workload-action-update', { id, ...info });
  }, { id, info });
  const diagnostic = { failure_code: 'CONTROL_COMPLETION_TIMEOUT', operation: 'workload.settle' };
  const settled = identity => ({ stage: 'finished', outcome: 'settled', result: { task_number: identity, worktree_absent: true } });
  await update(alpha, { stage: 'running', runner: 'Runner 1', requestId: 4 });
  await update(charlie, { stage: 'running', runner: 'Runner 3', requestId: 6 });
  for (const id of [alpha, charlie])
    await update(id, { stage: 'finished', outcome: 'outcome_unknown', awaitingReceipt: true, diagnostic });
  await update(bravo, settled('bravo'));
  const batch = panel.locator('[data-operation-id^="workload-management:batch:"]');
  const count = batch.locator('.operation-group-row .operation-target');
  await expect(count).toHaveText('1 / 3');
  await expect(batch).toHaveAttribute('data-status', 'problem');
  await expect(workloadRow(page, 'bravo')).toHaveCount(0);
  await expect(page.locator('.workload-latest')).toContainText('1 / 3 processed · Succeeded 1 · Unresolved 2');
  await openGroupHistory(page);
  await page.locator('.workload-log-list button[title="alpha"]').click();
  await expect(page.locator('.workload-log-detail')).toContainText('The original request remains open');
  await expect(page.locator('.workload-log-detail')).toContainText('CONTROL_COMPLETION_TIMEOUT');
  // Progress, a different native request and a settled action cannot replace the expired result.
  await update(alpha, { stage: 'running' });
  await update(alpha, { ...settled('alpha'), requestId: 99 });
  await update(bravo, { stage: 'finished', outcome: 'failure' });
  await update(alpha, settled('alpha'));
  await expect(workloadRow(page, 'alpha')).toHaveCount(0);
  await expect(workloadRow(page, 'charlie')).toBeVisible();
  await expect(batch.locator('.operation-outcome')).toHaveText(['Settled', 'Settled', 'Outcome unknown']);
  await expect(count).toHaveText('2 / 3');
  await expect(batch).toHaveAttribute('data-status', 'problem');
  await expect(page.locator('.workload-log-row[data-open=true]:has(button[title="alpha"])')).toContainText('Settled');
  await panel.locator('.operation-toggle').click();
  await batch.locator('.operation-group-row').click();
  await batch.getByRole('button', { name: 'Remove from list' }).click();
  await expect(panel).toHaveCount(0);
  // Charlie's connection ended without a receipt after dismissal.
  await update(charlie, { stage: 'finished', outcome: 'outcome_unknown', diagnostic });
  await page.locator('.workload-log-list button[title="alpha"]').click();
  await page.locator('.workload-log-list button[title="charlie"]').click();
  await expect(page.locator('.workload-log-detail')).toContainText('stopped reporting this result');
  await expect(panel).toHaveCount(0);
  await update(charlie, settled('charlie'));
  await page.waitForTimeout(200);
  await expect(workloadRow(page, 'charlie')).toBeVisible();
  const notices = await page.evaluate(() => window.fixture.results.map(result => result.outcome).sort());
  expect(notices).toEqual(['outcome_unknown', 'outcome_unknown', 'settled', 'settled']);
});

test('cancels a waiting cleanup on the originating Worker using the exact workload', async ({ page }) => {
  await boot(page);
  await additional(page, 'Delete Workload');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  await expect(page.locator('.workload-row [data-status="queued"]')).toBeVisible();
  await additional(page, 'Cancel Waiting Cleanup');
  await openLog(page);
  await expect(page.locator('.workload-log-row').filter({ hasText: 'Delete Workload' })).toContainText('Cancelled');
  const cancel = await page.evaluate(() => window.fixture.requests.find(request => request.method === 'cleanup.cancel'));
  expect(cancel).toMatchObject({ workerId: 1, params: { scope: { kind: 'direct-run' },
    workload: { kind: 'direct-run', identity: 'saved-direct-workload', target_folder: '', role_id: '', run_id: '' } } });
});

test('groups one waiting-cleanup cancellation submission independently of its deletions', async ({ page }) => {
  await boot(page);
  await seedWorkloads(page);
  const panel = await mountPanel(page);
  await page.evaluate(() => {
    const fixture = window.fixture;
    const release = new Promise(resolve => { fixture.releaseCancellation = resolve; });
    fixture.reply = async (method, params) => {
      if (method === 'cleanup.start') return { outcome: 'accepted', result: { operation_id: params.workload.identity } };
      if (method === 'operations.get') return { outcome: 'success', result: {
        operation_id: params.operation_id, state: 'queued', can_cancel: true,
      } };
      if (method === 'cleanup.cancel') {
        await release;
        return { outcome: 'success', result: { cancelled: true } };
      }
    };
  });
  for (const [index, id] of ['alpha', 'bravo'].entries())
    await workloadRow(page, id).click({ modifiers: index ? ['Control'] : [] });
  await additional(page, 'Delete Workload');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  for (const id of ['alpha', 'bravo']) await expect(workloadRow(page, id).locator('[data-status="queued"]')).toBeVisible();
  await additional(page, 'Cancel Waiting Cleanup');
  const top = panel.locator('.operation-list > li');
  await expect(top).toHaveCount(2);
  await expect(top.last().locator('.operation-children > li')).toHaveCount(2);
  await page.evaluate(() => window.fixture.releaseCancellation());
  await expect(top).toHaveCount(1);
});

test('preserves unknown export outcome across explicit refresh on a replacement Worker', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await additional(page, 'Export ZIP');
  await page.getByRole('dialog').getByRole('button', { name: 'Export ZIP' }).click();
  await expect(page.locator('.workload-active-controls').getByRole('button', { name: 'Cancel Export' })).toBeVisible();
  await page.evaluate(() => window.fixture.disconnect());
  await expect(page.locator('.workload-log-bar')).toContainText('Outcome unknown');
  const toggle = page.locator('.workload-log-bar button');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.click();
  const operation = panel.locator('[data-operation-id]');
  await expect(operation).toHaveAttribute('data-status', 'problem');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(operation).toHaveAttribute('data-status', 'problem');
  await expect(page.getByRole('button', { name: 'Saved Direct workload', exact: false })).toBeVisible();
  const requests = await page.evaluate(() => window.fixture.requests);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(requests.filter(request => request.method === 'export.start')).toHaveLength(1);
  expect(requests.filter(request => request.method === 'operations.get').every(request => request.workerId === 1
    && request.params.operation_id === 'export-in-original-process')).toBe(true);
  expect(requests.filter(request => request.method === 'inventory').map(request => request.workerId)).toEqual([1, 2]);
  expect(requests.filter(request => request.method === 'scopes')).toHaveLength(1);
});

test('submits independent cleanups and tags while the first cleanup is still active', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  const operations = panel.locator('[data-operation-id]');
  await page.evaluate(() => {
    const f = window.fixture;
    const first = { ...f.rows[0], classification: 'In Use' };
    f.rows = [first, ...['second', 'third'].map(identity => ({ ...first, title: identity,
      workload: { ...first.workload, identity } }))];
    const operations = f.cleanupOperations = {};
    f.reply = (method, params) => {
      const identity = params.workload?.identity;
      if (method === 'cleanup.start' && operations[identity]) {
        return { outcome: 'rejected', diagnostic: { failure_code: 'WORKLOAD_CLEANUP_RESERVED' } };
      }
      if (method === 'cleanup.start') {
        const queued = identity !== first.workload.identity;
        operations[identity] = { operation_id: identity, kind: 'cleanup', workload: params.workload,
          state: queued ? 'queued' : 'running', position: queued ? 2 : undefined, can_cancel: queued };
        return { outcome: 'accepted', result: { operation_id: identity } };
      }
      if (method === 'operations.get') return { outcome: 'success', result: operations[params.operation_id] };
      if (method === 'cleanup.cancel') {
        return { outcome: 'success', result: { cancelled: true } };
      }
    };
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('[data-workload-id="second"]')).toBeVisible();
  const submit = async id => {
    await page.locator(`[data-workload-id="${id}"]`).click();
    await additional(page, 'Delete Workload');
    await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  };
  await submit('saved-direct-workload');
  await expect(page.locator('[data-workload-id="saved-direct-workload"] [data-status="running"]')).toBeVisible();
  await submit('saved-direct-workload');
  await page.locator('.workload-log-row:has([data-status="rejected"]) button').click();
  await expect(page.locator('.workload-log-detail')).toContainText('WORKLOAD_CLEANUP_RESERVED');
  await submit('second');
  await submit('third');
  await expect(page.locator('[data-workload-id="third"] [data-status="queued"]')).toBeVisible();
  await expect(operations).toHaveCount(4);
  expect(new Set(await operations.evaluateAll(rows => rows.map(row => row.dataset.operationId))).size).toBe(4);
  await expect(operations.nth(0)).toHaveAttribute('data-status', 'running');
  await expect(operations.nth(1)).toHaveAttribute('data-status', 'problem');
  const status = page.getByRole('combobox', { name: 'Status', exact: true });
  await expect(status.locator('optgroup')).toHaveCount(2);
  await expect(status.locator('optgroup[label="Cleanup reservation"] option')).toHaveCount(2);
  const rows = page.locator('.workload-row');
  await status.selectOption('reservation:queued');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('data-workload-id', 'second');
  await status.selectOption('reservation:running');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('data-workload-id', 'saved-direct-workload');
  await status.selectOption('classification:In Use');
  await expect(rows).toHaveCount(3);
  await status.selectOption('');
  await panel.locator('.operation-toggle').click();
  await expect(panel.locator('.operation-target')).toHaveText(['Saved Direct workload', 'Saved Direct workload', 'second', 'third']);
  const second = operations.nth(2);
  await second.locator('.operation-row').click();
  await expect(second.locator('.operation-detail')).toContainText('2');
  await second.getByRole('button', { name: 'Cancel Waiting Cleanup' }).click();
  expect(await page.evaluate(() => window.fixture.panelEvents.find(args => args.event.endsWith('-cancel'))?.target))
    .toEqual({ kind: 'WebviewWindow', label: 'workload-management' });
  await expect.poll(() => page.evaluate(() => window.fixture.requests.find(request => request.method === 'cleanup.cancel')))
    .toMatchObject({ workerId: 1, params: { scope: { kind: 'direct-run' }, workload: { identity: 'second' } } });
  await expect(second).toHaveAttribute('data-status', 'pending');
  await page.evaluate(() => {
    const item = window.fixture.cleanupOperations.second;
    Object.assign(item, { state: 'settled', can_cancel: false,
      result: { workload: item.workload, status: 'skipped', failure_code: 'reservation_cancelled' } });
  });
  await expect(operations).toHaveCount(3);
  await panel.locator('.operation-toggle').click();
  await expect(page.locator('.workload-log-row:has(button[title="second"]) [data-status="cancelled"]')).toBeVisible();
  await page.locator('[data-workload-id="second"]').click();
  await additional(page, 'Edit Tag');
  await expect(operations.last()).toHaveAttribute('data-status', 'decision');
  const tag = page.locator('.workload-tag-input input');
  await expect(tag).toBeFocused();
  await tag.fill('Confirmed tag');
  await tag.press('Enter');
  await expect(page.locator('[data-workload-id="second"]')).toContainText('Confirmed tag');
  await expect(operations).toHaveCount(3);
  await page.evaluate(() => {
    const ops = window.fixture.cleanupOperations;
    Object.assign(ops['saved-direct-workload'], { state: 'settled', result: { status: 'failure' } });
    Object.assign(ops.third, { state: 'running', can_cancel: false });
  });
  await expect(page.locator('[data-workload-id="third"] [data-status="running"]')).toBeVisible();
  await page.evaluate(() => {
    const third = window.fixture.cleanupOperations.third;
    Object.assign(third, { state: 'settled', result: { workload: third.workload, status: 'already_absent' } });
  });
  await expect(page.locator('[data-workload-id="third"]')).toHaveCount(0);
  await expect(page.locator('[data-workload-id="saved-direct-workload"]')).toBeVisible();
  const requests = await page.evaluate(() => window.fixture.requests.map(({ method }) => method));
  expect(requests.filter(method => method === 'inventory')).toHaveLength(2);
  expect(requests).not.toContain('actions.discover');
  expect(requests).not.toContain('cleanup.reservations');
  expect(requests).not.toContain('tag.read');
});

test('cancels an undispatched export from the Hub operation panel', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await page.evaluate(() => {
    window.fixture.beforeAssignment = method => method === 'export.start' ? new Promise(() => {}) : undefined;
  });
  await additional(page, 'Export ZIP');
  await page.getByRole('dialog').getByRole('button', { name: 'Export ZIP' }).click();
  await panel.locator('.operation-toggle').click();
  const row = panel.locator('[data-operation-id]');
  await row.locator('.operation-row').click();
  await expect(row.locator('.operation-state')).toHaveText('Waiting');
  await row.getByRole('button', { name: 'Cancel Export' }).click();
  await expect(panel).toHaveCount(0);
  await openLog(page);
  await expect(page.locator('.workload-log-row').filter({ hasText: 'Export Artifacts' })
    .locator('[data-status="cancelled"]')).toBeVisible();
  const requests = await page.evaluate(() => window.fixture.requests.map(request => request.method));
  expect(requests).not.toContain('export.start');
  expect(requests).not.toContain('export.cancel');
});

test('routes Project waiting-cleanup cancellation to each applicable Worker', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    let next = 0;
    f.reply = (method, params) => {
      if (method === 'cleanup.bulk') return { outcome: 'accepted', result: { operation_id: 'bulk-' + ++next } };
      if (method === 'operations.get') return { outcome: 'success', result: {
        operation_id: params.operation_id, kind: 'cleanup.bulk', state: 'pending', completed: 0, total: 4,
      } };
    };
  });
  await page.locator('.workload-scopes').getByRole('button', { name: 'Task Run' }).click();
  const toolbar = page.getByRole('button', { name: 'Cleanup', exact: true });
  for (const workerId of [1, 2]) {
    await page.evaluate(id => { window.fixture.workerId = id; }, workerId);
    await toolbar.click();
    await page.getByRole('menuitem', { name: 'Clean Scope', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Clean Scope' }).click();
    await expect.poll(() => page.evaluate(id => window.fixture.requests.some(request =>
      request.method === 'cleanup.reservations' && request.workerId === id), workerId)).toBe(true);
  }
  await toolbar.click();
  await page.getByRole('menuitem', { name: 'Cancel Project’s Waiting Cleanup', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.fixture.requests.filter(request => request.method === 'cleanup.cancel')))
    .toEqual([1, 2].map(workerId => ({ workerId, method: 'cleanup.cancel',
      params: { scope: { kind: 'task-run', project: { owner: 'Project', project: 'Original' } } } })));
});

test('projects bulk results into each cached view by exact workload identity', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await page.evaluate(() => {
    const f = window.fixture;
    const rows = ['1', '2', '3', '4'].map(identity => ({
      ...f.rows[0], title: 'Task ' + identity,
      workload: { kind: 'task-run', identity, target_folder: 'Original', role_id: '', run_id: '' },
    }));
    f.actionRows = rows.map(row => ({ workload: row.workload, title: row.title, eligible: false }));
    f.reply = (method, params) => {
      if (method === 'inventory' && params.scope.kind === 'task-run') return { outcome: 'success',
        result: { rows: f.finishBulk ? rows.slice(2) : rows, complete: true, failures: [], omitted_failures: 0,
          bulk_cleanup: [], cancel_project_waiting: false } };
      if (method === 'cleanup.bulk') return { outcome: 'accepted', result: { operation_id: 'bulk-original' } };
      if (method === 'operations.get' && !f.finishBulk) return { outcome: 'success', result: {
        operation_id: params.operation_id, kind: 'cleanup.bulk', state: 'running', completed: 2, total: 5,
      } };
      if (method === 'operations.get') return { outcome: 'success', result: {
        operation_id: params.operation_id, kind: 'cleanup.bulk', state: 'settled', discovery_complete: false, completed: 5, total: 5,
        results: [{ workload: rows[0].workload, status: 'partial', primary_removed: true,
          secondary_outcomes: [{ resource: 'git_source', status: 'failure', code: 'source_locked', details: [] }] },
          { workload: rows[1].workload, status: 'already_absent' },
          { workload: rows[2].workload, status: 'failure', primary_removed: false },
          { workload: rows[3].workload, status: 'removed', category: 'discussion' },
          { workload: { ...rows[3].workload, target_folder: 'Other' }, status: 'removed' }],
      } };
    };
  });
  const navigate = value => discovery(page).selectOption(value);
  const rows = page.locator('.workload-list [data-workload-id]');
  await page.locator('.workload-scopes').getByRole('button', { name: 'Task Run' }).click();
  await expect(rows).toHaveCount(4);
  await navigate('settle');
  await expect(rows).toHaveCount(4);
  await navigate('cleanup');
  await expect(rows).toHaveCount(4);
  await page.getByRole('button', { name: 'Cleanup', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Extended Cleanup', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Recoverable and Unknown workloads');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Cleanup', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Clean Scope', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clean Scope' }).click();
  const operation = panel.locator('[data-operation-id]');
  await expect(operation).toHaveCount(1);
  await expect(operation).toHaveAttribute('data-status', 'running');
  await panel.locator('.operation-toggle').click();
  await operation.locator('.operation-row').click();
  await expect(operation.locator('progress')).toHaveAttribute('value', '2');
  await expect(operation.locator('progress')).toHaveAttribute('max', '5');
  await expect(page.locator('.workload-latest')).toContainText('2 / 5 processed');
  await expect(page.locator('.workload-log-bar button')).toHaveAttribute('aria-expanded', 'false');
  await expect(operation.getByRole('button', { name: 'Cancel Waiting Cleanup' })).toHaveCount(0);
  await page.evaluate(() => { window.fixture.finishBulk = true; });
  await expect(operation).toHaveAttribute('data-status', 'problem');
  await expect(page.locator('.workload-log-row')).toHaveCount(1);
  await expect(page.locator('.workload-log-row')).toContainText('5 / 5 processed');
  await expect(page.locator('.workload-log-row')).toContainText('Partial');
  await expect(operation.locator('.operation-detail')).toContainText('Primary workload · Removed');
  await expect(operation.locator('.operation-detail')).toContainText('Git source · Failed');
  await expect(operation.locator('pre')).toContainText('source_locked');
  await operation.getByRole('button', { name: 'Remove from list' }).click();
  await expect(panel).toHaveCount(0);
  for (const view of ['cleanup', 'history', 'settle']) {
    await navigate(view);
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute('data-workload-id', '3');
    await expect(rows.last()).toHaveAttribute('data-workload-id', '4');
  }
  expect(await page.evaluate(() => window.fixture.requests.filter(({ method }) =>
    method === 'inventory' || method === 'actions.discover'))).toHaveLength(6);
});

test('keeps discovery diagnostics tied to their original scope', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.fixture.reply = method => method === 'projects' || method === 'actions.discover'
      ? { outcome: 'failure', diagnostic: { failure_code: method === 'projects' ? 'PROJECT_FAILURE' : 'CANDIDATE_FAILURE' } }
      : undefined;
  });
  await page.locator('.workload-scopes').getByRole('button', { name: 'Task Run' }).click();
  await expect(page.locator('.workload-list')).toContainText('PROJECT_FAILURE');
  await page.locator('.workload-scopes').getByRole('button', { name: 'Direct Run' }).click();
  await expect(page.locator('[data-workload-id="saved-direct-workload"]')).toBeVisible();
  const navigate = value => discovery(page).selectOption(value);
  await navigate('recover');
  await expect(page.locator('.workload-list')).toContainText('CANDIDATE_FAILURE');
  await navigate('history');
  await expect(page.locator('[data-workload-id="saved-direct-workload"]')).toBeVisible();
  await navigate('recover');
  await expect(page.locator('.workload-list')).toContainText('CANDIDATE_FAILURE');
  expect(await page.evaluate(() => window.fixture.requests.filter(({ method }) => method === 'actions.discover'))).toHaveLength(1);
  await page.evaluate(() => {
    const f = window.fixture;
    f.reply = undefined;
    f.workerId = 2;
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('.workload-list')).toContainText('No workloads in this scope.');
});
for (const [status, primary, secondary] of [
  ['removed', 'Removed', ['retained', 'not_evaluated']],
  ['partial', 'Removed', ['removed', 'failure']],
  ['removed', 'Removed', ['already_absent']],
  ['already_absent', 'Already absent', []],
  ['failure', 'Failed', []],
  ['partial', 'Partial', []],
]) test(`presents cleanup ${status} with ${secondary.join(', ') || 'no secondary outcomes'}`, async ({ page }, testInfo) => {
  await boot(page);
  await page.evaluate(({ status, primary, secondary }) => {
    window.fixture.cleanupResult = { status, primary_removed: primary === 'Removed',
      secondary_outcomes: secondary.map((state, index) => ({
        resource: index === 0 ? 'discussion' : 'git_source', status: state,
        code: 'cleanup_code', details: [['path', 'C:\\fixture\\source']],
      })), recommended_action: 'inspect references' };
  }, { status, primary, secondary });
  await additional(page, 'Delete Workload');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  await openLog(page);
  await expect(page.locator(`.workload-log-row [data-status="${status}"]`)).toBeVisible();
  await page.locator('.workload-log-row button').click();
  await expect(page.locator('[data-workload-id="saved-direct-workload"]'))
    .toHaveCount(primary === 'Removed' || primary === 'Already absent' ? 0 : 1);
  expect(await page.evaluate(() => window.fixture.requests.filter(({ method }) => method === 'inventory'))).toHaveLength(1);
  const effect = page.locator('.workload-effect');
  await expect(effect.locator(':scope > .workload-effect-status')).toHaveText('Primary workload' + primary);
  await expect(effect.locator('.workload-source-results [data-status]')).toHaveCount(secondary.length);
  for (const state of secondary) await expect(effect.locator(`li [data-status="${state}"]`)).toBeVisible();
  if (secondary.includes('retained')) await expect(effect).toContainText('because references still exist');
  if (secondary.includes('not_evaluated')) {
    await page.setViewportSize({ width: 1060, height: 700 });
    await expect(effect).toContainText('reference status could not be established');
    await expect(effect.getByText('Kept because the reference status could not be established.')).toBeInViewport({ ratio: 1 });
    await testInfo.attach('mixed-cleanup-result', {
      body: await page.screenshot(), contentType: 'image/png',
    });
  }
  await expect(effect.getByText('inspect references', { exact: true })).toBeHidden();
  await effect.getByText('Result details', { exact: true }).click();
  await expect(effect.getByText('inspect references', { exact: true })).toBeVisible();
  if (secondary.includes('failure')) {
    await expect(effect.getByText('cleanup_code', { exact: true }).last()).toBeVisible();
    await expect(effect.getByText('C:\\fixture\\source', { exact: true }).last()).toBeVisible();
  }
});
