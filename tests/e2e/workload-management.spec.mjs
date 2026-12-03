import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

async function boot(page) {
  await page.addInitScript(() => {
    const methods = ['scopes', 'inventory', 'export.prepare', 'export.start', 'export.cancel',
      'cleanup.cancel', 'cleanup.reservations', 'cleanup.start', 'operations.get', 'actions.discover', 'actions.resolve'];
    const workload = { kind: 'direct-run', identity: 'saved-direct-workload', target_folder: '', role_id: '', run_id: '' };
    const row = { workload, title: 'Saved Direct workload', classification: 'Inactive',
      folder: 'C:\\runs\\sample', actions: ['export.prepare', 'cleanup.start'] };
    const listeners = new Map(), callbacks = new Map(), requests = [];
    const emit = (event, payload) => {
      for (const [id, args] of listeners) if (args.event === event) callbacks.get(args.handler)({ id, payload });
    };
    const fixture = window.fixture = { requests, connection: 1, cancel: false, rows: [row],
      navigate(page) {
        fixture.destination = { page };
        emit('workload-management-destination', null);
      },
      disconnect() {
        fixture.connection++;
        emit('workload-management-event', { kind: 'failure', failure: { detail: 'Originating process exited' } });
      } };
    let nextCallback = 0;
    const responses = {
      scopes: () => ({ kinds: [{ kind: 'direct-run', cleanup: true }], roles: [], export_folder: 'C:\\exports' }),
      inventory: () => ({ rows: fixture.rows, complete: false, failures: [['unreadable', 'permission denied']],
        omitted_failures: 1, bulk_cleanup: [], cancel_project_waiting: false }),
      'export.prepare': () => ({ base_archive: 'C:\\exports\\saved.zip', collision: false, strategies: [] }),
      'export.start': () => ({ operation_id: 'export-in-original-process' }),
      'export.cancel': () => { fixture.cancel = true; return { cancellation_requested: true }; },
      'cleanup.start': () => ({ operation_id: 'cleanup-in-original-process' }),
      'cleanup.cancel': () => { fixture.cancel = true; return { cancelled: true }; },
      'cleanup.reservations': () => ({ reservations: fixture.cancel ? [] : [{ workload, state: 'queued', position: 2, can_cancel: true }] }),
      'operations.get': ({ operation_id }) => ({
        operation_id, kind: operation_id.split('-')[0],
        state: fixture.cancel ? 'settled' : operation_id.startsWith('cleanup') ? 'queued' : 'running',
        can_cancel: !fixture.cancel, result: fixture.cancel ? { status: operation_id.startsWith('cleanup') ? 'skipped' : 'cancelled' } : undefined,
      }),
      'actions.discover': () => ({ rows: [], complete: true, diagnostics: [] }),
      'actions.resolve': () => ({ rows: [
        { workload, title: 'Historical run', eligible: true, reference: { generation: 'one' } },
        { workload, title: 'Historical run', eligible: false, reference: { generation: 'two' },
          unavailable: { code: 'SOURCE_UNAVAILABLE', reason: 'Source is unavailable' } },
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
          case 'plugin:event|emit_to': return;
          case 'workload_management_appearance': return { language: 'en', theme: 'light' };
          case 'workload_management_destination': {
            const destination = fixture.destination ?? null;
            fixture.destination = undefined;
            return destination;
          }
          case 'workload_management_connect': return [fixture.connection, methods];
          case 'workload_management_request': {
            const { method, params, connectionId } = args;
            requests.push(args);
            if (connectionId !== fixture.connection) throw { unsent: true, detail: 'Wrong connection' };
            return { outcome: ['export.start', 'cleanup.start'].includes(method) ? 'accepted' : 'success',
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

test('distinguishes incomplete discovery and preserves multiple exact action candidates', async ({ page }) => {
  await boot(page);
  await expect(page.getByText('Incomplete inventory', { exact: true })).toBeVisible();
  await page.getByRole('region', { name: 'Selected workload' }).getByRole('button', { name: 'Recover' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('summary').filter({ hasText: 'Historical run' })).toHaveCount(2);
  await dialog.locator('summary').filter({ hasText: 'Unavailable' }).click();
  await expect(dialog.getByText('SOURCE_UNAVAILABLE')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Recover' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.evaluate(() => { window.fixture.rows = []; });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No rows returned. Some workload records could not be inspected.')).toBeVisible();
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
