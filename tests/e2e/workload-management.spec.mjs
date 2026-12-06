import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

async function boot(page) {
  await page.addInitScript(() => {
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
    const fixture = window.fixture = { requests, connection: 1, cancel: false, rows: [row], updates: emit, actions: [],
      navigate(page) {
        fixture.destination = { page };
        emit('workload-management-destination', null);
      },
      disconnect() {
        const connectionId = fixture.connection++;
        emit('workload-management-event', { kind: 'failure', connectionId, failure: { detail: 'Originating process exited' } });
      } };
    let nextCallback = 0;
    const responses = {
      scopes: () => ({ kinds: [{ kind: 'direct-run', cleanup: true }, { kind: 'task-run', cleanup: true, bulk_cleanup: true }],
        roles: [], export_folder: 'C:\\exports' }),
      projects: () => ({ projects: [{ owner: 'Project', project: 'Original' }] }),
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
        can_cancel: !fixture.cancel, result: fixture.cancel ? { status: operation_id.startsWith('cleanup') ? 'skipped' : 'cancelled' } : undefined,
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
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      transformCallback(fn) { callbacks.set(++nextCallback, fn); return nextCallback; },
      unregisterCallback(id) { callbacks.delete(id); },
      async invoke(command, args) {
        switch (command) {
          case 'plugin:event|listen': listeners.set(args.handler, args); return args.handler;
          case 'plugin:event|unlisten': listeners.delete(args.eventId); return;
          case 'plugin:event|emit_to':
            if (args.event.startsWith('workload-action-')) fixture.actions.push(args);
            if (args.event === 'workload-management-result') (fixture.results ??= []).push(args.payload);
            return;
          case 'workload_management_appearance': return { language: 'en', theme: 'light' };
          case 'workload_management_destination': {
            const destination = fixture.destination ?? null;
            fixture.destination = undefined;
            return destination;
          }
          case 'workload_management_connect': return [fixture.connection, methods];
          case 'workload_management_open_folder':
            (fixture.folders ??= []).push(args.path);
            if (fixture.folderFailure) throw Error('The Runner folder is unavailable');
            return;
          case 'workload_management_request': {
            const { method, params, connectionId } = args;
            requests.push(args);
            if (connectionId !== fixture.connection) throw { unsent: true, detail: 'Wrong connection' };
            const overridden = await fixture.reply?.(method, params);
            if (overridden) return overridden;
            return { outcome: ['export.start', 'cleanup.start', 'cleanup.bulk'].includes(method) ? 'accepted' : 'success',
              result: responses[method](params) };
          }
          default: throw Error(command);
        }
      },
    };
  });
  await page.goto('/?workload-management');
  await expect(page.getByRole('button', { name: 'Saved Direct workload', exact: false })).toBeVisible();
}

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
        reply: accepted ? { outcome: 'success', worktree_absent: true } : {} }];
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
  expect(evidence.rejected).toMatchObject({ outcome: 'rejected', diagnostic: { failure_code: 'OWNER_REJECTED' } });
});

test('applies a new menu destination to the existing management window', async ({ page }) => {
  await boot(page);
  const status = page.getByRole('combobox', { name: 'Status', exact: true });
  await status.selectOption('Inactive');
  await page.evaluate(() => window.fixture.navigate('manage'));
  await expect(status).toHaveValue('Inactive');
  await page.evaluate(() => window.fixture.navigate('cleanup'));
  await expect(page.getByRole('button', { name: 'Clean Workloads', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(status).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Saved Direct workload', exact: false })).toBeVisible();
  const requests = await page.evaluate(() => window.fixture.requests);
  expect(requests.filter(request => request.method === 'inventory').map(request => request.params.view))
    .toEqual(['export', 'cleanup']);
});

test('reuses inventory and discovery across view changes and filters until Refresh', async ({ page }) => {
  await boot(page);
  const row = page.locator('[data-workload-id="saved-direct-workload"]');
  const count = () => page.evaluate(() => window.fixture.requests
    .filter(({ method }) => ['inventory', 'actions.discover'].includes(method)).map(({ method }) => method));
  const navigate = name => page.locator('.workload-pages').getByRole('button', { name, exact: true }).click();
  await page.getByRole('combobox', { name: 'Status' }).selectOption('Inactive');
  await navigate('Export Artifacts');
  await expect(row).toBeVisible();
  await navigate('Clean Workloads');
  await expect(row).toBeVisible();
  await navigate('Recover');
  await expect(page.getByText('No workloads in this scope.', { exact: true })).toBeVisible();
  await navigate('Inventory');
  await expect(row).toBeVisible();
  await navigate('Recover');
  await expect(page.getByText('No workloads in this scope.', { exact: true })).toBeVisible();
  expect(await count()).toEqual(['inventory', 'inventory', 'actions.discover']);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(count).toEqual(['inventory', 'inventory', 'actions.discover', 'actions.discover']);
});

test('manual export publishes the same exact archive result', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: 'Export ZIP' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Export ZIP' }).click();
  const archive = 'C:\\exports\\manual.zip';
  await page.evaluate(archive => { window.fixture.exportResult = { status: 'success', archive }; }, archive);
  await expect.poll(() => page.evaluate(() => window.fixture.results)).toEqual([
    { method: 'export.start', outcome: 'success', archive, operationId: 'export-in-original-process' },
  ]);
  expect(await page.evaluate(() => window.fixture.requests.filter(({ method }) => method === 'inventory'))).toHaveLength(1);
});

test('logs folder opening failures only', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: 'Open Export Folder' }).click();
  const open = page.getByRole('button', { name: 'Open Workload Folder' });
  await open.click();
  expect(await page.evaluate(() => window.fixture.folders)).toEqual(['C:\\exports', 'C:\\runs\\sample']);
  await expect(page.locator('.workload-latest')).toHaveCount(0);
  await page.evaluate(() => { window.fixture.folderFailure = true; });
  await open.click();
  await expect(page.locator('.workload-latest')).toContainText('Failed');
  await expect(page.locator('.workload-problem')).toContainText('The Runner folder is unavailable');
});

test('distinguishes incomplete discovery and preserves multiple exact action candidates', async ({ page }) => {
  await boot(page);
  await expect(page.getByText('Incomplete inventory', { exact: true })).toBeVisible();
  await page.getByRole('region', { name: 'Selected workload' }).getByRole('button', { name: 'Recover' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('summary').filter({ hasText: 'Historical run' })).toHaveCount(2);
  await dialog.locator('summary').filter({ hasText: 'Unavailable' }).click();
  await expect(dialog.getByText('SOURCE_UNAVAILABLE')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Recover', exact: true })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.evaluate(() => { window.fixture.rows = []; });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No rows returned. Some workload records could not be inspected.')).toBeVisible();
});

test('delivers the exact candidate and binds confirmation and result to its request', async ({ page }) => {
  await boot(page);
  await page.getByRole('region', { name: 'Selected workload' }).getByRole('button', { name: 'Recover' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Recover', exact: true }).click();
  const sent = await page.evaluate(() => window.fixture.actions[0]);
  expect(sent.payload.candidate.delivery).toEqual({ operation: 'recovery.adopt', fields: { api_version: 1, reference: { generation: 'one' } } });
  await page.evaluate(id => window.fixture.updates('workload-action-update', {
    id, stage: 'confirmation', runner: 'Runner 4', requestId: 21,
    interaction: { interaction_id: 'original-prompt', state: 'active', kind: 'confirmation',
      prompt: 'Recover workload', context: 'Saved workload', consequences: [{ role: 'destructive', text: 'Switch session', details: ['Retain history'] }],
      actions: ['confirm', 'cancel'], choices: [{ choice_id: 'exact-choice', label: 'Recover selected workload', enabled: true }] },
  }), sent.payload.id);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Retain history')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  const input = await page.evaluate(() => window.fixture.actions[1].payload);
  expect(input).toEqual({ id: sent.payload.id, interactionId: 'original-prompt', input: { action: 'cancel' } });
  await page.evaluate(id => {
    window.fixture.updates('workload-action-update', { id: 'other', stage: 'finished', outcome: 'recovered' });
    window.fixture.updates('workload-action-update', { id, stage: 'finished', outcome: 'cancelled' });
  }, sent.payload.id);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.workload-action-status')).toContainText('Cancelled');
});

for (const action of ['reissue', 'settle']) test(`shows the authoritative ${action} result after exact delivery`, async ({ page }) => {
  await boot(page);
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
  await expect(page.locator('.workload-heading')).toContainText(reissue ? 'Issue Run' : 'Task Run');
  if (!reissue) await expect(page.getByRole('combobox', { name: 'Project' })).toBeEnabled();
  await page.locator('.workload-selection').getByRole('button', { name: reissue ? 'Reissue' : 'Settle', exact: true }).click();
  const sent = await page.evaluate(() => window.fixture.actions[0].payload);
  expect(sent.candidate.delivery).toEqual({ operation: 'workload.' + action, fields });
  await page.evaluate(({ id, reissue }) => {
    window.fixture.updates('workload-action-update', { id, stage: 'running', runner: 'Runner 2', requestId: 8 });
    const result = reissue ? { new_issue_run_id: 'ir-5', execution_outcome: 'not_started' }
      : { task_number: '7', worktree_name: '7', worktree_absent: true };
    window.fixture.updates('workload-action-update', {
      id, stage: 'finished', outcome: reissue ? 'allocated' : 'settled', result,
    });
  }, { id: sent.id, reissue });
  await expect(page.locator('.workload-action-status')).toContainText(reissue ? 'Execution has not started' : 'Settled');
  if (!reissue) {
    await expect(page.locator('.workload-action-status')).toContainText('Task 7');
    await page.evaluate(() => window.fixture.updates('workload-management-appearance', { language: 'ko', theme: 'light' }));
    await expect(page.locator('.workload-pages [aria-pressed="true"]')).toHaveText('강제 게시');
    await expect(page.locator('.workload-selection')).toHaveCount(0);
    await expect(page.locator('.workload-latest')).toContainText('강제 게시');
  }
});

test('cancels a waiting cleanup using the original connection and exact workload', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: 'Delete Workload' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  await page.locator('.workload-active-controls').getByRole('button', { name: /Cancel Waiting Cleanup/ }).click();
  await expect(page.locator('.workload-log-list button').filter({ hasText: 'Delete Workload' })).toContainText('Skipped');
  const cancel = await page.evaluate(() => window.fixture.requests.find(request => request.method === 'cleanup.cancel'));
  expect(cancel).toMatchObject({ connectionId: 1, params: { scope: { kind: 'direct-run' },
    workload: { kind: 'direct-run', identity: 'saved-direct-workload', target_folder: '', role_id: '', run_id: '' } } });
});

test('preserves unknown export outcome across explicit reconnect without replay', async ({ page }) => {
  await boot(page);
  await page.getByRole('button', { name: 'Export ZIP' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Export ZIP' }).click();
  await expect(page.locator('.workload-active-controls').getByRole('button', { name: 'Cancel Export' })).toBeVisible();
  await page.evaluate(() => window.fixture.disconnect());
  await expect(page.locator('.workload-log-bar')).toContainText('Outcome unknown');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('button', { name: 'Saved Direct workload', exact: false })).toBeVisible();
  const requests = await page.evaluate(() => window.fixture.requests);
  expect(requests.filter(request => request.method === 'export.start')).toHaveLength(1);
  expect(requests.filter(request => request.method === 'operations.get').every(request => request.connectionId === 1
    && request.params.operation_id === 'export-in-original-process')).toBe(true);
});

test('submits independent cleanups and tags while the first cleanup is still active', async ({ page }) => {
  await boot(page);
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
        const result = { workload: params.workload, status: 'skipped' };
        Object.assign(operations[identity], { state: 'settled', can_cancel: false, result });
        return { outcome: 'success', result: { cancelled: true, result } };
      }
    };
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('[data-workload-id="second"]')).toBeVisible();
  const submit = async id => {
    await page.locator(`[data-workload-id="${id}"]`).click();
    await page.locator('.workload-selection').getByRole('button', { name: 'Delete Workload' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  };
  await submit('saved-direct-workload');
  await expect(page.locator('[data-workload-id="saved-direct-workload"] [data-status="running"]')).toBeVisible();
  await submit('saved-direct-workload');
  await expect(page.locator('.workload-log-detail')).toContainText('WORKLOAD_CLEANUP_RESERVED');
  await submit('second');
  await submit('third');
  await expect(page.locator('[data-workload-id="third"] [data-status="queued"]')).toBeVisible();
  await page.locator('.workload-active-controls button[title="second"]').click();
  await expect(page.locator('.workload-log-list button[title="second"] [data-status="skipped"]')).toBeVisible();
  await page.locator('[data-workload-id="second"]').click();
  await page.getByRole('button', { name: 'Edit Tag' }).click();
  await page.locator('.workload-tag-input input').fill('Confirmed tag');
  await page.getByRole('button', { name: 'Save Tag' }).click();
  await expect(page.locator('[data-workload-id="second"]')).toContainText('Confirmed tag');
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
  expect(requests).not.toContain('cleanup.reservations');
  expect(requests).not.toContain('tag.read');
});

test('projects bulk results into each cached view by exact workload identity', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const f = window.fixture;
    const rows = ['1', '2', '3', '4'].map(identity => ({
      ...f.rows[0], title: 'Task ' + identity,
      workload: { kind: 'task-run', identity, target_folder: 'Original', role_id: '', run_id: '' },
    }));
    f.actionRows = rows.map(row => ({ workload: row.workload, title: row.title, eligible: false }));
    f.reply = (method, params) => {
      if (method === 'inventory' && params.scope.kind === 'task-run') return { outcome: 'success',
        result: { rows, complete: true, failures: [], omitted_failures: 0, bulk_cleanup: [], cancel_project_waiting: false } };
      if (method === 'cleanup.bulk') return { outcome: 'accepted', result: { operation_id: 'bulk-original' } };
      if (method === 'operations.get') return { outcome: 'success', result: {
        operation_id: params.operation_id, kind: 'cleanup.bulk', state: 'settled', discovery_complete: false,
        results: [{ workload: rows[0].workload, status: 'partial', primary_removed: true },
          { workload: rows[1].workload, status: 'already_absent' },
          { workload: rows[2].workload, status: 'failure', primary_removed: false },
          { workload: rows[3].workload, status: 'removed', category: 'discussion' },
          { workload: { ...rows[3].workload, target_folder: 'Other' }, status: 'removed' }],
      } };
    };
  });
  const navigate = name => page.locator('.workload-pages').getByRole('button', { name, exact: true }).click();
  const rows = page.locator('.workload-list [data-workload-id]');
  await page.locator('.workload-scopes').getByRole('button', { name: 'Task Run' }).click();
  await expect(rows).toHaveCount(4);
  await navigate('Settle');
  await expect(rows).toHaveCount(4);
  await navigate('Clean Workloads');
  await expect(rows).toHaveCount(4);
  await page.locator('.workload-bulk').getByRole('button', { name: 'Clean Scope', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clean Scope' }).click();
  for (const view of ['Clean Workloads', 'Inventory', 'Settle']) {
    await navigate(view);
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute('data-workload-id', '3');
    await expect(rows.last()).toHaveAttribute('data-workload-id', '4');
  }
  expect(await page.evaluate(() => window.fixture.requests.filter(({ method }) =>
    method === 'inventory' || method === 'actions.discover'))).toHaveLength(4);
});

test('keeps discovery and connection diagnostics tied to their original scope', async ({ page }) => {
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
  const navigate = name => page.locator('.workload-pages').getByRole('button', { name, exact: true }).click();
  await navigate('Recover');
  await expect(page.locator('.workload-list')).toContainText('CANDIDATE_FAILURE');
  await navigate('Inventory');
  await expect(page.locator('[data-workload-id="saved-direct-workload"]')).toBeVisible();
  await navigate('Recover');
  await expect(page.locator('.workload-list')).toContainText('CANDIDATE_FAILURE');
  expect(await page.evaluate(() => window.fixture.requests.filter(({ method }) => method === 'actions.discover'))).toHaveLength(1);
  await page.evaluate(() => {
    const f = window.fixture;
    f.reply = undefined;
    f.updates('workload-management-event', { kind: 'failure', connectionId: 0, failure: { detail: 'Stale notice' } });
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
  await page.getByRole('button', { name: 'Delete Workload' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  await expect(page.locator(`.workload-log-list [data-status="${status}"]`)).toBeVisible();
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
