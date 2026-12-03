import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

async function openManagement(page, interactive = false, eventOnly = false, requestFailure) {
  await page.addInitScript(({ interactive, eventOnly, requestFailure }) => {
    const listeners = new Map(), callbacks = new Map(), requests = [];
    const workspace = { owner: 'Workspace' };
    const original = { owner: 'Project', project: 'Game', registration_id: 'a'.repeat(32) };
    const other = { owner: 'Project', project: 'Other', registration_id: 'b'.repeat(32) };
    const current = [{ ...original, project: 'Renamed' }, workspace, other];
    let callback = 0, connected = 0, conflict = false, settled = true;
    const row = (id, label, props = {}) => ({ id, label, kind: 'execute', enabled: true, ...props });
    let view = { draft_id: 'draft', interaction_id: 'review', review_id: 'review', kind: 'new',
      screen: 'review', phase: 'setup', busy: false, closed: false, review: { project_id: 'Fresh' },
      entries: [row('start', 'Start creation')] };
    if (interactive) view = { ...view, screen: 'input', interaction_id: 'typed', review_id: undefined,
      review: undefined, entries: [], user_action: { kind: 'input', continuation: 'registration.submit',
        setting_id: 'count', prompt: 'Count', required: true, empty_allowed: false, types: ['integer'] } };
    const operation = {
      draft_id: 'draft', operation_id: 'attempt', request_id: 'attempt', operation: 'new',
      state: 'running', terminal: false, cancellable: true, elapsed_seconds: 1.5,
    };
    function emit(record, event = 'project-management-event') {
      for (const [id, args] of listeners) {
        if (args.event === event) callbacks.get(args.handler)?.({ id, payload: record });
      }
    }
    const response = (result, outcome = 'success', diagnostic) => ({ type: 'response', result, outcome, diagnostic });
    function terminal() {
      settled = true;
      view = { ...view, operation_id: 'attempt', interaction_id: 'attempt', busy: false, closed: true,
        result: { project_id: 'Fresh' }, entries: [] };
      emit({ kind: 'event', record: { event: 'completion', operation_id: 'attempt', draft_id: 'draft',
        interaction_id: 'attempt', action: 'start', operation: { ...operation, action: 'start', terminal: true,
          state: 'completed', outcome: 'success', result: view.result } } });
    }
    window.isTauri = true;
    let destination;
    window.managementFixture = { requests, emit, terminal, updates: [], settle() { settled = true; },
      navigate(id) {
        destination = { page: 'diagnostic', requestNoticeId: id };
        emit(null, 'project-management-destination');
      } };
    window.__TAURI_INTERNALS__ = {
      transformCallback(fn) { callbacks.set(++callback, fn); return callback; },
      unregisterCallback(id) { callbacks.delete(id); },
      async invoke(command, args) {
        switch (command) {
          case 'plugin:event|listen': listeners.set(args.handler, args); return args.handler;
          case 'plugin:event|unlisten': listeners.delete(args.eventId); return;
          case 'plugin:event|emit_to': window.managementFixture.updates.push(args.payload); return;
          case 'project_management_appearance': return { language: 'en', theme: 'light' };
          case 'project_management_destination': {
            const next = destination;
            destination = undefined;
            return next;
          }
          case 'plugin:clipboard-manager|write_text': window.managementFixture.clipboard = args.text; return;
          case 'project_management_connect':
            connected++;
            return ['projects.list', 'projects.order.capture', 'projects.order.apply', 'settings.open',
              'registration.open', 'registration.view', 'registration.invoke', 'registration.submit', 'registration.back',
              'operations.list', 'operations.get', 'operations.cancel'];
          case 'project_management_request': break;
          default: throw Error(command);
        }
        const { method, params } = args;
        requests.push([method, params]);
        switch (method) {
          case 'projects.list': return response({ projects: view.result ?
            [workspace, original, other, { owner: 'Project', project: 'Fresh' }] :
            conflict ? current : [workspace, original, other] });
          case 'projects.order.capture': return response({ order_id: 'order', projects: [workspace, original, other] });
          case 'projects.order.apply':
            conflict = true;
            return response(undefined, 'failed', { failure_code: 'RUNNER_CONFIG_PROJECT_ORDER_CONFLICT' });
          case 'settings.open': return response({ draft_id: 'settings', path: [], screen: 'child', entries: [
            row('project_type', 'Project Type', { kind: 'expand',
              field: { id: 'project_type', type: 'string', value: 'General', editable: false } }),
            row('child', 'Child option', { enabled: false, kind: 'disabled', field: { id: 'child', type: 'boolean',
              value: false, editable: false, dependencies: { parent_setting: 'parent', requires: ['required'],
                conflicts: ['conflicting'], exclusive: true, creation_only: true } } }),
          ] });
          case 'operations.list': return response({ operations: [] });
          case 'registration.open':
            return response(connected === 1 ? view : { ...view, kind: 'link', draft_id: 'fresh', interaction_id: 'recovery',
              review_id: undefined, review: undefined, busy: false, screen: 'recovery', entries: [row('resume', 'Use pending review')],
              guidance: 'Pending Project found' });
          case 'registration.invoke':
          case 'registration.submit':
          case 'registration.back':
            if (interactive) {
              if (method === 'registration.submit' && params.value === 13) {
                const id = 'rejected-input';
                view = { ...view, operation_id: id, interaction_id: id };
                emit({ kind: 'event', record: { event: 'completion', operation_id: id, draft_id: 'draft',
                  interaction_id: id, operation: { ...operation, request_id: id, operation_id: id, action: 'submit',
                    terminal: true, state: 'blocked', outcome: 'rejected', result: null } } });
                return response({ draft_id: 'draft', interaction_id: id, operation_id: id }, 'accepted');
              }
              const next = {
                input: { screen: 'ssh', entries: [row('verify', 'Verify SSH'), row('extra', 'Unavailable choice')],
                  user_action: { kind: 'ssh_readiness', choices: ['verify'], continuation: 'registration.invoke',
                    evidence: { state: 'verified', matched: true }, public_key: 'fixture-public-key' } },
                ssh: { screen: 'confirmation', entries: [row('confirm', 'Confirm replacement')],
                  user_action: { kind: 'confirmation', choices: ['confirm'], action: 'Replace existing setting',
                    continuation: 'registration.invoke', target: 'Fixture Project', consequences: ['Existing value changes'] } },
                confirmation: { screen: 'finish', back_available: true, entries: [], user_action: undefined },
                finish: { screen: 'closed', closed: true, back_available: false, entries: [], user_action: undefined },
              }[view.screen];
              const id = view.screen + '-attempt';
              view = { ...view, ...next, interaction_id: id, operation_id: id };
              Object.assign(operation, { request_id: id, operation_id: id });
              return response({ draft_id: 'draft', interaction_id: id, operation_id: id }, 'accepted');
            }
            // Captured from RunnerError.to_payload and management transport redaction on Windows.
            if (requestFailure === 'rejected') return response(undefined, 'rejected', {
              status: 'FAILURE', failure_code: 'FIXTURE_REFRESH', failure_reason: 'FIXTURE_REFRESH',
              failure_detail: '', step: 'management_request', operation: 'registration.invoke',
              path: '', command: '', expected_result: '', actual_result: '',
              recommended_next_action: 'Restore read access.', retryable: false,
              exception_type: 'RunnerError',
              native_detail: 'FIXTURE_CHILD:readback:read_configuration:Readback unavailable',
              traceback: [{ path: 'C:\\Fixture\\reader.py', function: '<module>', line: 9 }],
              exception_chain: [{
                exception_type: 'PermissionError',
                native_detail: "[WinError 32] The process cannot access the file: 'C:\\\\Fixture\\\\session.lock'",
                traceback: [{ path: 'C:\\Fixture\\reader.py', function: '<module>', line: 7 },
                  { path: 'C:\\Fixture\\reader.py', function: 'read_project', line: 4 }],
                errno: 13, winerror: 32,
              }],
              child_code: 'FIXTURE_CHILD', child_operation: 'read_configuration', child_reason: 'Readback unavailable',
              child_details: { native_error: 32, token: '[REDACTED]',
                errors: [{ code: 'NATIVE_JOIN_FAILED', path: 'C:\\Fixture\\session.lock' }] },
              child_step: 'readback', child_path: 'C:\\Fixture\\project.json',
              child_actual_result: 'Readback unavailable',
            });
            if (requestFailure === 'unsent') throw { kind: 'request', unsent: true, detail: 'Writer stopped' };
            if (requestFailure === 'unverified') {
              const failure = { kind: 'process_exit', detail: 'Runner exited' };
              emit({ kind: 'failure', failure });
              throw { ...failure, request_id: 'transport-7' };
            }
            settled = false;
            for (const [stage, elapsed_seconds] of [['scaffold', 0.25], ['setup', 1]]) {
              emit({ kind: 'event', record: { event: 'progress', operation_id: 'attempt', draft_id: 'draft',
                stage, elapsed_seconds, interaction_id: 'attempt' } });
            }
            if (eventOnly === 'early') terminal();
            return response({ draft_id: 'draft', interaction_id: 'attempt', operation_id: 'attempt' }, 'accepted');
          case 'operations.get':
            if (params.operation_id !== operation.operation_id) throw Error('Incorrect operation ID');
            if (interactive) return response({ operation: { ...operation, state: 'completed', terminal: true,
              outcome: 'success', cancellable: false } });
            return response({ operation: settled ? { ...operation, terminal: true, outcome: 'partial', state: 'failed',
              elapsed_seconds: 2, cancellable: false, recovery: { completed_effect_ids: ['scaffold'] },
              diagnostic: { failure_code: 'SETUP_FAILED', actual_result: 'Setup did not finish',
                recommended_next_action: 'Use pending review',
                details: { cause: { child_failure_code: 'GIT_FIXTURE_FAILED', report_path: '/fixture/result.md' },
                  trace: 'trace must stay private' } } } : operation });
          case 'operations.cancel': return response({ operation_id: params.operation_id }, 'accepted');
          case 'registration.view':
            if (interactive || eventOnly || requestFailure) return response(view);
            view = { ...view, operation_id: 'attempt', interaction_id: 'attempt', busy: !settled,
              entries: settled ? [row('recover', 'Resume pending Project')] : [],
              recovery: settled ? { completed_effect_ids: ['scaffold'] } : undefined };
            return response(view);
          default: throw Error(method);
        }
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  }, { interactive, eventOnly, requestFailure });
  await page.goto('/?project-management');
}

for (const outcome of ['rejected', 'unsent', 'unverified']) {
  test(`execution request ${outcome} is navigable before Runner supplies an operation ID`, async ({ page }) => {
    await openManagement(page, false, false, outcome);
    await page.locator('[data-registration-kind="new"]').click();
    await page.getByRole('button', { name: 'Start creation' }).click();
    const latest = () => page.evaluate(() => window.managementFixture.updates.at(-1));
    await expect.poll(latest).toMatchObject({ results: [], requestFailures: [{ outcome }] });
    const [failure] = (await latest()).requestFailures;
    expect(failure.operationId).toBeUndefined();
    await expect(page.locator('[data-operation-id]')).toHaveCount(0);
    await page.evaluate(id => window.managementFixture.navigate(id), failure.requestNoticeId);
    const panel = page.locator('[data-request-diagnostic]');
    await expect(panel).toBeFocused();
    await expect(panel).toContainText(failure.code);
    if (outcome === 'rejected') {
      const detail = panel.locator('details');
      await detail.locator('summary').click();
      for (const text of ['FIXTURE_CHILD', 'project.json', 'NATIVE_JOIN_FAILED', 'session.lock',
        'native error', 'The process cannot access the file', 'PermissionError', 'winerror', 'reader.py', 'read_project']) {
        await expect(detail).toContainText(text);
      }
      await panel.getByRole('button', { name: 'Copy' }).click();
      const copied = await page.evaluate(() => JSON.parse(window.managementFixture.clipboard));
      expect(copied.child_details).toEqual({ native_error: 32,
        errors: [{ code: 'NATIVE_JOIN_FAILED', path: 'C:\\Fixture\\session.lock' }] });
      expect(copied.exception_chain[0]).toMatchObject({ errno: 13, winerror: 32,
        traceback: expect.arrayContaining([{ path: 'C:\\Fixture\\reader.py', function: 'read_project', line: 4 }]) });
      expect(copied.child_path).toBe('C:\\Fixture\\project.json');
    }
    if (outcome === 'unverified') {
      await page.getByRole('button', { name: 'Connect to Runner', exact: true }).click();
      await expect(page.locator('[data-registration-kind="new"]')).toBeEnabled();
      await page.evaluate(() => {
        window.managementFixture.terminal();
        window.managementFixture.terminal();
      });
      await expect.poll(latest).toMatchObject({ requestFailures: [],
        results: [{ operationId: 'attempt', outcome: 'success', effect: 'create' }] });
      const observed = await page.evaluate(() => ({
        results: window.managementFixture.updates.flatMap(update => update.results),
        executionCalls: window.managementFixture.requests.filter(([method]) => method === 'registration.invoke').length,
      }));
      expect(observed.results).toHaveLength(1);
      expect(observed.executionCalls).toBe(1);
      await expect(panel).toHaveCount(0);
    }
  });
}

test('uses Runner input, SSH readiness, confirmation choices, and Back', async ({ page }) => {
  await openManagement(page, true);
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByLabel('Count', { exact: true }).fill('42');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'SSH readiness' })).toBeVisible();
  await expect(page.getByText('fixture-public-key')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unavailable choice' })).toBeDisabled();
  await page.getByRole('button', { name: 'Verify SSH' }).click();
  await expect(page.getByText('Existing value changes')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm replacement' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('[data-registration-screen="closed"]')).toBeVisible();
  const requests = await page.evaluate(() => window.managementFixture.requests
    .filter(([method]) => ['registration.invoke', 'registration.submit', 'registration.back'].includes(method)));
  expect(requests).toEqual([
    ['registration.submit', { draft_id: 'draft', interaction_id: 'typed', value: 42 }],
    ['registration.invoke', { draft_id: 'draft', interaction_id: 'input-attempt', action_id: 'verify' }],
    ['registration.invoke', { draft_id: 'draft', interaction_id: 'ssh-attempt', action_id: 'confirm' }],
    ['registration.back', { draft_id: 'draft', interaction_id: 'confirmation-attempt' }],
  ]);
});

test('keeps Runner field metadata and reloads current order once after a baseline conflict', async ({ page }) => {
  await openManagement(page);
  const game = page.getByRole('button', { name: 'Game', exact: true });
  await game.click();
  const setting = page.locator('[data-entry-id="child"]');
  await expect(page.getByRole('button', { name: 'Project Type' })).toBeEnabled();
  await expect(setting).toContainText('Value type: boolean');
  await expect(setting).toContainText('Parent setting: parent');
  await expect(setting).toContainText('Requires: required');
  await expect(setting).toContainText('Conflicts with: conflicting');
  await expect(setting).toContainText('Only one option');
  await expect(setting).toContainText('during creation only');
  await expect(setting.getByRole('button')).toBeDisabled();
  await game.press('Alt+ArrowDown');
  await expect(page.locator('.management-projects li')).toHaveText(['Renamed', 'Workspace', 'Other']);
  await expect(page.locator('.management-projects [aria-current]')).toHaveText('Renamed');
  await expect(page.getByRole('alert')).toContainText('Check the current order');
  expect(await page.evaluate(() => window.managementFixture.requests.map(([method]) => method))).toEqual([
    'projects.list', 'operations.list', 'settings.open', 'projects.order.capture', 'projects.order.apply', 'projects.list',
  ]);
});

test('retains rejected input in the same pending field without a Project result', async ({ page }) => {
  await openManagement(page, true);
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  const input = page.getByLabel('Count', { exact: true });
  await input.fill('13');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.locator('[data-operation-id="rejected-input"]')).toHaveAttribute('data-operation-outcome', 'rejected');
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('13');
  const updates = await page.evaluate(() => window.managementFixture.updates);
  expect(updates.every(update => !update.results.length && !update.requests.length)).toBe(true);
});

test('correlates the current Review and displays ordered progress, cancellation, and partial recovery', async ({ page }) => {
  await openManagement(page);
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('button', { name: 'Start creation' }).click();
  const row = page.locator('[data-operation-id="attempt"]');
  await expect(row).toContainText('Elapsed: 1.5 sec');
  await row.getByText('Progress', { exact: true }).click();
  await expect(row.locator('ol > li')).toHaveText([/scaffold/, /setup/]);
  await row.getByRole('button', { name: 'Cancel operation' }).click();
  await page.evaluate(() => window.managementFixture.settle());
  await expect(page.getByRole('button', { name: 'Resume pending Project' })).toBeVisible();
  await expect(row).toHaveAttribute('data-operation-outcome', 'partial');
  await expect(row).toContainText('SETUP_FAILED');
  await expect(row).toContainText('Use pending review');
  await expect(row).not.toContainText('trace must stay private');
  await expect(row.getByRole('button', { name: 'Cancel operation' })).toHaveCount(0);
  await row.getByText('Diagnostic details').click();
  await expect(row.getByText('GIT_FIXTURE_FAILED')).toBeVisible();
  await expect(row.getByText('/fixture/result.md')).toBeVisible();
  await row.getByRole('button', { name: 'Open log' }).click();
  const log = page.getByRole('region', { name: 'Management log' });
  await expect(log.locator('[data-log-operation="attempt"]')).toBeVisible();
  await log.getByRole('separator').press('ArrowUp');
  await expect(log.getByRole('separator')).toHaveAttribute('aria-valuenow', '240');
  await log.getByRole('button', { name: 'Maximize' }).click();
  await expect(log).toHaveAttribute('data-maximized', 'true');
  await log.getByRole('button', { name: 'Restore size' }).click();
  await expect(log.getByRole('separator')).toHaveAttribute('aria-valuenow', '240');
  await log.locator('.management-log-tools').getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.managementFixture.clipboard)).toMatch(/scaffold[\s\S]*setup/);
  await log.getByRole('button', { name: 'Management log' }).click();
  await expect(log.locator('[data-log-operation="attempt"]')).toBeHidden();
  const requests = await page.evaluate(() => window.managementFixture.requests);
  expect(requests.find(([method]) => method === 'registration.invoke')?.[1]).toEqual({
    draft_id: 'draft', interaction_id: 'review', review_id: 'review', action_id: 'start',
  });
  expect(requests.find(([method]) => method === 'operations.cancel')?.[1]).toEqual({ operation_id: 'attempt' });
});

test('keeps an interrupted attempt unverified and opens Link recovery without mutation replay', async ({ page }) => {
  await openManagement(page);
  await page.getByRole('button', { name: 'New Project', exact: true }).click();
  await page.getByRole('button', { name: 'Start creation' }).click();
  await expect(page.getByRole('button', { name: 'Cancel operation' })).toBeVisible();
  await page.evaluate(() => window.managementFixture.emit({ kind: 'failure', failure: { kind: 'process_exit', detail: 'Exited' } }));
  await expect(page.locator('[data-operation-id="attempt"]')).toHaveAttribute('data-operation-outcome', 'unverified');
  await page.getByRole('button', { name: 'Connect to Runner' }).click();
  await page.getByRole('button', { name: 'Reconnect Project' }).click();
  await expect(page.getByText('Pending Project found')).toBeVisible();
  const requests = await page.evaluate(() => window.managementFixture.requests);
  expect(requests.filter(([method]) => method === 'registration.invoke')).toHaveLength(1);
  expect(requests.filter(([method]) => method === 'registration.open').at(-1)[1]).toEqual({ kind: 'link' });
});

for (const timing of ['early', 'late']) {
  test(`settles an exact registration from the Runner event (${timing})`, async ({ page }) => {
    await page.clock.install();
    await openManagement(page, false, timing);
    await page.getByRole('button', { name: 'New Project', exact: true }).click();
    await page.getByRole('button', { name: 'Start creation' }).click();
    const row = page.locator('[data-operation-id="attempt"]');
    if (timing === 'late') {
      await expect(row).toHaveAttribute('data-operation-terminal', 'false');
      await page.clock.fastForward(121_000);
      await page.evaluate(() => window.managementFixture.terminal());
    }
    await expect(row).toHaveAttribute('data-operation-outcome', 'success');
    await expect(page.locator('.management-projects button').getByText('Fresh', { exact: true })).toBeVisible();
    const methods = await page.evaluate(() => window.managementFixture.requests.map(([method]) => method));
    expect(methods.filter(method => method === 'operations.get')).toHaveLength(0);
    expect(methods.filter(method => method === 'registration.invoke')).toHaveLength(1);
    expect(methods.filter(method => method === 'registration.view')).toHaveLength(1);
    expect(methods.filter(method => method === 'projects.list')).toHaveLength(2);
  });
}
