import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { externalWorkFixture } from '../fixtures/external-work.mjs';

const discovery = page => page.getByRole('combobox', { name: 'Discovery', exact: true });
const additional = async (page, name) => {
  const selection = page.getByRole('region', { name: 'Selected workload' });
  await selection.getByRole('button', { name: 'Additional Actions' }).click();
  await selection.getByRole('button', { name, exact: true }).click();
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
        { kind: 'issue_runs', cleanup: true }, { kind: 'subagent-run', cleanup: true }, { kind: 'runner-session', cleanup: false }],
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
            if (args.event.startsWith('workload-action-')) fixture.actions.push(args);
            if (args.event === 'workload-management-result') (fixture.results ??= []).push(args.payload);
            if (args.event === 'workload-management-operation' || args.event === 'workload-management-operation-cancel') {
              (fixture.panelEvents ??= []).push(args);
              emit(args.event, args.payload);
            }
            return;
          case 'workload_management_appearance': return { language: 'en', theme: 'light' };
          case 'workload_management_destination': {
            const destination = fixture.destination ?? null;
            fixture.destination = undefined;
            return destination;
          }
          case 'workload_management_submit': return transport.submit(args);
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
  await expect.poll(() => page.evaluate(() => window.fixture.panelListening())).toBe(true);
  return page.locator('.hub-operation-panel');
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
  await status.selectOption('classification:Inactive');
  await page.evaluate(() => window.fixture.navigate('manage'));
  await expect(status).toHaveValue('classification:Inactive');
  await page.evaluate(() => window.fixture.navigate('cleanup'));
  await expect(discovery(page)).toHaveValue('cleanup');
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
  expect(await count()).toEqual(['inventory', 'inventory', 'actions.discover']);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(count).toEqual(['inventory', 'inventory', 'actions.discover', 'actions.discover']);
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
    .map(item => item.params.scope.role_id))).toEqual(['worker', 'reviewer']);
  expect(await page.evaluate(() => window.fixture.requests.filter(item => item.params?.scope?.kind === 'task-run')
    .map(item => item.params.scope.project.project))).toEqual(['Original', 'Other']);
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
  await page.getByRole('button', { name: 'Details', exact: true }).click();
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
  const start = page.getByRole('button', { name: 'Export ZIP', exact: true });
  await start.evaluate(button => { button.click(); button.click(); });
  const dialog = page.getByRole('dialog', { name: 'Export ZIP' });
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
  const start = page.getByRole('button', { name: 'Export ZIP', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Export ZIP' });
  for (const dismissal of ['backdrop', 'Escape']) {
    await start.click();
    await expect(dialog.getByRole('button')).toHaveText(['Export ZIP']);
    await expect(dialog.getByRole('heading')).toBeFocused();
    if (dismissal === 'Escape') await page.keyboard.press('Escape');
    else {
      const { x, y } = await dialog.boundingBox();
      await page.mouse.click(x / 2, y);
    }
    await expect(dialog).toHaveCount(0);
    await expect(panel).toHaveCount(0);
    await expect(start).toBeFocused();
  }
  expect(await page.evaluate(() => window.fixture.requests.filter(item => item.method === 'export.start'))).toEqual([]);
  await start.click();
  await expect(panel).toHaveAttribute('data-expanded', 'false');
  await expect(operation).toHaveAttribute('data-status', 'decision');
  const id = await operation.getAttribute('data-operation-id');
  await page.getByRole('dialog').getByRole('button', { name: 'Export ZIP' }).click();
  await expect(operation).toHaveAttribute('data-status', 'running');
  await expect(operation).toHaveAttribute('data-operation-id', id);
  await panel.locator('.operation-toggle').click();
  await operation.locator('.operation-row').click();
  const archive = 'C:\\exports\\manual.zip';
  await page.evaluate(archive => window.fixture.settleExport({ status: 'success', archive }), archive);
  await expect.poll(() => page.evaluate(() => window.fixture.results)).toEqual([
    { method: 'export.start', outcome: 'success', archive, operationId: 'export-in-original-process',
      deliveryId: expect.any(String), code: undefined, requestId: undefined, sourceTabName: undefined },
  ]);
  await expect(panel).toHaveCount(0);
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
  await additional(page, 'Recover');
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('summary').filter({ hasText: 'Saved Direct workload' })).toHaveCount(2);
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
  const panel = await mountPanel(page);
  await additional(page, 'Recover');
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
  await expect(page.locator('.workload-heading')).toContainText(reissue ? 'Issue Run' : 'Task Run');
  if (!reissue) await expect(page.getByRole('combobox', { name: 'Project' })).toBeEnabled();
  await page.locator('.workload-selection').getByRole('button', { name: reissue ? 'Reissue' : 'Force Publish', exact: true }).click();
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
    await expect(page.locator('.workload-selection')).toHaveCount(0);
    await expect(page.locator('.workload-latest')).toContainText('강제 게시');
  }
});

test('cancels a waiting cleanup on the originating Worker using the exact workload', async ({ page }) => {
  await boot(page);
  await additional(page, 'Delete Workload');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete Workload' }).click();
  await expect(page.locator('.workload-selection [data-status="queued"]')).toBeVisible();
  await additional(page, 'Cancel Waiting Cleanup');
  await expect(page.locator('.workload-log-list button').filter({ hasText: 'Delete Workload' })).toContainText('Cancelled');
  const cancel = await page.evaluate(() => window.fixture.requests.find(request => request.method === 'cleanup.cancel'));
  expect(cancel).toMatchObject({ workerId: 1, params: { scope: { kind: 'direct-run' },
    workload: { kind: 'direct-run', identity: 'saved-direct-workload', target_folder: '', role_id: '', run_id: '' } } });
});

test('preserves unknown export outcome across explicit refresh on a replacement Worker', async ({ page }) => {
  await boot(page);
  const panel = await mountPanel(page);
  await page.getByRole('button', { name: 'Export ZIP' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Export ZIP' }).click();
  await expect(page.locator('.workload-active-controls').getByRole('button', { name: 'Cancel Export' })).toBeVisible();
  await page.evaluate(() => window.fixture.disconnect());
  await expect(page.locator('.workload-log-bar')).toContainText('Outcome unknown');
  const operation = panel.locator('[data-operation-id]');
  await expect(operation).toHaveAttribute('data-status', 'problem');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(operation).toHaveAttribute('data-status', 'problem');
  await expect(page.getByRole('button', { name: 'Saved Direct workload', exact: false })).toBeVisible();
  const requests = await page.evaluate(() => window.fixture.requests);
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
  await expect(page.locator('.workload-log-list button[title="second"] [data-status="cancelled"]')).toBeVisible();
  await page.locator('[data-workload-id="second"]').click();
  await additional(page, 'Edit Tag');
  await expect(operations.last()).toHaveAttribute('data-status', 'decision');
  await page.locator('.workload-tag-input input').fill('Confirmed tag');
  await page.getByRole('button', { name: 'Save Tag' }).click();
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
  await page.getByRole('button', { name: 'Export ZIP' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Export ZIP' }).click();
  await panel.locator('.operation-toggle').click();
  const row = panel.locator('[data-operation-id]');
  await row.locator('.operation-row').click();
  await expect(row.locator('.operation-state')).toHaveText('Waiting');
  await row.getByRole('button', { name: 'Cancel Export' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.workload-log-list button').filter({ hasText: 'Export Artifacts' })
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
    await page.getByRole('button', { name: 'Clean Scope', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Clean Scope' }).click();
    await expect.poll(() => page.evaluate(id => window.fixture.requests.some(request =>
      request.method === 'cleanup.reservations' && request.workerId === id), workerId)).toBe(true);
  }
  await toolbar.click();
  await page.getByRole('button', { name: 'Cancel Project’s Waiting Cleanup', exact: true }).click();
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
        result: { rows, complete: true, failures: [], omitted_failures: 0, bulk_cleanup: [], cancel_project_waiting: false } };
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
  await page.getByRole('button', { name: 'Extended Cleanup', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Recoverable and Unknown workloads');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Cleanup', exact: true }).click();
  await page.getByRole('button', { name: 'Clean Scope', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clean Scope' }).click();
  const operation = panel.locator('[data-operation-id]');
  await expect(operation).toHaveCount(1);
  await expect(operation).toHaveAttribute('data-status', 'running');
  await panel.locator('.operation-toggle').click();
  await operation.locator('.operation-row').click();
  await expect(operation.locator('progress')).toHaveAttribute('value', '2');
  await expect(operation.locator('progress')).toHaveAttribute('max', '5');
  await expect(operation.getByRole('button', { name: 'Cancel Waiting Cleanup' })).toHaveCount(0);
  await page.evaluate(() => { window.fixture.finishBulk = true; });
  await expect(operation).toHaveAttribute('data-status', 'problem');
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
    method === 'inventory' || method === 'actions.discover'))).toHaveLength(4);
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
