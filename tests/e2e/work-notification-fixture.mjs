import { externalWorkFixture } from '../fixtures/external-work.mjs';

export async function mountNotificationStack(page, expect) {
  await page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource').map(entry => entry.name);
    const { default: React } = await import(resources.find(url => /\/react\.js\?/.test(url)));
    const { default: { createRoot } } = await import(resources.find(url => /\/react-dom_client\.js\?/.test(url)));
    const { DesktopNotificationStack } = await import('/src/hub/DesktopNotificationStack.tsx');
    const host = document.body.appendChild(document.createElement('div'));
    host.style.cssText = 'position:fixed;inset:0 0 auto auto;width:320px;height:320px;z-index:99999';
    window.exportFixture.renderStack = true;
    createRoot(host).render(React.createElement(DesktopNotificationStack));
  });
  await expect.poll(() => page.evaluate(() => window.exportFixture.stackReady)).toBe(true);
}

export async function exportTransport(page, transport) {
  await transport(page, undefined, { work: true, auto: true, captureHubLog: true, recoveryContexts: true });
  await page.addInitScript({ content: `(${(makeTransport => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' });
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const fixture = window.exportFixture = { actions: [], cards: [], requests: [], windowCalls: [] };
    fixture.beforeAssignment = method => {
      if (method === 'export.start' && fixture.holdQueue) return new Promise(resolve => { fixture.releaseQueue = resolve; });
    };
    window.exportEvent = (event, payload) => invoke('plugin:event|emit_to', {
      target: { kind: 'WebviewWindow', label: 'main' }, event, payload,
    });
    const transport = makeTransport(fixture, [], async (method, params) => {
        if (method === 'inventory') return { outcome: 'success', result: { rows: fixture.inventory, complete: fixture.complete } };
        const plan = { base_archive: fixture.baseArchive ?? 'C:\\exports\\base.zip',
          collision: true, strategies: ['overwrite', 'numbered'] };
        if (method === 'export.start') {
          if (fixture.holdStart) await new Promise(resolve => { fixture.releaseStart = resolve; });
          if (fixture.collision && !params.strategy) return { outcome: 'decision_required', result: plan };
          if (fixture.rejectStart) return { outcome: 'rejected', diagnostic: { failure_code: 'WORKLOAD_EXPORT_BUSY' } };
          const operationId = fixture.uniqueOperations ? 'operation-' + ++fixture.uniqueOperations : 'exact-operation';
          return { outcome: 'accepted', result: { operation_id: operationId } };
        }
        if (method === 'export.cancel') return fixture.cancelError
          ? { outcome: 'rejected', diagnostic: { failure_code: 'CANCEL_REJECTED', actual_result: fixture.cancelError } }
          : { outcome: 'success', result: { cancellation_requested: true } };
        if (method === 'operations.get') {
          if (fixture.observationLost === params.operation_id) throw new Error('Original export connection lost');
          const result = fixture.operationResults?.[params.operation_id] ?? fixture.settlement
            ?? (fixture.archive && { status: 'success', archive: fixture.archive });
          return { outcome: 'success', result: {
            operation_id: params.operation_id, kind: 'export', state: result ? 'settled' : fixture.state ?? 'running',
            ...fixture.progress, can_cancel: fixture.canCancel, result,
          } };
        }
    });
    native.invoke = async (command, args) => {
      if (command === 'workload_management_open') { fixture.windowCalls.push(args); return; }
      if (command === 'workload_management_submit') return transport.submit(args);
      if (command === 'workload_management_cancel') return transport.cancel(args);
      if (command === 'desktop_notification_displays') return [{ number: 2, primary: false, name: 'DISPLAY6' }];
      if (command === 'desktop_notifications_settings') { fixture.settings = args.settings; return; }
      if (fixture.renderStack) {
        if (command === 'desktop_notifications_ready') { fixture.stackReady = true; return; }
        if (command === 'desktop_notifications_region') return;
        if (command === 'desktop_notifications_dismissing') return window.exportEvent(
          'desktop-notification-observation', { kind: 'dismiss', ...args });
        if (command === 'desktop_notifications_click') return window.exportEvent('desktop-notification-clicked', args);
      }
      if (command === 'desktop_notifications_open') return window.exportEvent('desktop-notifications-ready');
      if (command === 'plugin:clipboard-manager|read_text') {
        fixture.clipboardReads = (fixture.clipboardReads ?? 0) + 1;
        if (fixture.clipboardRejected) throw new Error('fixture clipboard failure');
        return fixture.clipboardText;
      }
      if (command === 'plugin:event|emit_to') {
        if (args.event === 'desktop-notifications-state') {
          fixture.cards = args.payload.cards;
          fixture.action = args.payload.action;
          if (fixture.renderStack) return invoke(command, args);
          return;
        }
        if (args.event === 'workload-management-result') fixture.result = args.payload;
      }
      if (['workload_management_select_archive', 'activate_hub', 'plugin:clipboard-manager|write_text',
        'work_completion_url', 'project_management_open'].includes(command)) {
        fixture.actions.push([command, args]);
        if (fixture.holdAction === command) {
          await new Promise((resolve, reject) => { fixture.finishAction = failure => failure ? reject(failure) : resolve(); });
        }
        if (command === 'plugin:clipboard-manager|write_text' && fixture.clipboardRejected) throw new Error('fixture clipboard failure');
        if (command === 'activate_hub') {
          if (fixture.activationRejected) throw fixture.activationRejected;
          return;
        }
        if (command === 'work_completion_url') {
          if (fixture.browserFailure) throw fixture.browserFailure;
          return fixture.browserOutcome ?? (args.revision ? { outcome: 'message_registered',
            diagnostic: { stage: 'registration', condition: 'observed', route: 'reused', timeout: false },
          } : { outcome: 'completed' });
        }
        return;
      }
      return invoke(command, args);
    };
  }).toString()})(${externalWorkFixture.toString()});` });
}
