import { tabAction } from './runner-tab-actions.mjs';
import { openAppEntry, appItem } from './application-menu.mjs';
import { fixtureWav } from '../fixtures/notification-audio.mjs';

export function registerWorkNotifications({ test, expect, transport, configure, create }) {
  test('Project attention uses the desktop popup and exact operation destination', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true, captureHubLog: true });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' });
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      window.projectEvent = (event, payload) => invoke('plugin:event|emit_to', {
        target: { kind: 'WebviewWindow', label: 'main' }, event, payload,
      });
      native.invoke = async (command, args) => {
        if (command === 'project_management_open') { window.openedProject = args.destination; return; }
        if (command === 'desktop_work_toasts_settings') return;
        if (command === 'desktop_work_toasts_open') return window.projectEvent('desktop-work-toasts-ready');
        if (command === 'plugin:event|emit_to' && args.event === 'desktop-work-toasts-state') {
          window.projectCards = args.payload.cards;
          return;
        }
        return invoke(command, args);
      };
    });
    await configure(page);
    await openAppEntry(page, 'settings', 'notification-sounds');
    await appItem(page, 'work-popup').click();
    await page.keyboard.press('Tab');
    const draft = page.locator('.composer textarea');
    await draft.fill('Keep typing');
    await draft.focus();
    const result = { operationId: 'exact-project-attempt', effect: 'settings', project: 'Game', outcome: 'partial' };
    const update = (results, requestFailures = []) => page.evaluate(({ results, requestFailures }) =>
      window.projectEvent('project-management-update',
        { active: 2, results, requests: [], requestFailures, drained: false }), { results, requestFailures });
    await update([result, result]);
    await expect(draft).toBeFocused();
    const badge = page.locator('[data-menu-trigger="project"] .project-status-badge');
    await expect(badge.locator('.project-status-error')).toHaveText('1');
    await expect(badge.locator('.project-status-active')).toHaveText('2');
    await expect(badge).toHaveAttribute('data-project-active', '2');
    const cards = () => page.evaluate(() => window.projectCards);
    await expect.poll(cards).toMatchObject([{ detail: result }]);
    expect((await cards())[0].tabId).toBeUndefined();
    const rejected = { requestNoticeId: 'request:1', effect: 'create', project: 'Fresh', outcome: 'rejected' };
    const uncertain = { ...rejected, requestNoticeId: 'request:2', effect: 'settings', outcome: 'unverified' };
    await update([result], [rejected, uncertain]);
    await expect(badge).toHaveAttribute('data-project-errors', '3');
    for (const failure of [rejected, uncertain]) {
      await expect.poll(cards).toEqual(expect.arrayContaining([expect.objectContaining({ detail: expect.objectContaining(failure) })]));
      await page.evaluate(id => window.projectEvent('desktop-work-toast-clicked', { projectNotice: id }),
        failure.requestNoticeId);
      await expect.poll(() => page.evaluate(() => window.openedProject))
        .toEqual({ page: 'diagnostic', requestNoticeId: failure.requestNoticeId });
    }
    await expect(badge).toHaveAttribute('data-project-errors', '1');
    await update([{ ...result, outcome: 'success' }, result]);
    const entries = () => page.evaluate(() => window.__nativeFixture.logRecords.filter(record =>
      record.component === 'project' && record.expected === 'confirmed-outcome'));
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.filter(record =>
      record.component === 'project' && record.expected === 'request-admission').map(record => record.actual)))
      .toEqual(['rejected', 'unverified']);
    await expect.poll(async () => (await entries()).map(entry => entry.actual)).toEqual(['partial', 'success']);
    await page.evaluate(() => window.projectEvent('desktop-work-toast-clicked',
      { projectNotice: window.projectCards[0].projectNotice }));
    await expect.poll(() => page.evaluate(() => window.openedProject))
      .toEqual({ page: 'operations', operationId: result.operationId });
    await expect(badge.locator('.project-status-error')).toHaveCount(0);
    await expect(draft).toHaveValue('Keep typing');
    await update([result, { ...result, operationId: 'cancelled-operation', outcome: 'cancelled' },
      { ...result, operationId: 'unchanged-operation', outcome: 'unchanged' }]);
    await expect.poll(async () => (await entries()).map(entry => entry.actual))
      .toEqual(['partial', 'success', 'cancelled', 'unchanged']);
    await expect(badge).toHaveAttribute('data-project-errors', '0');
  });

  test('work notifications follow live authoritative events across inactive tabs and reconnects', async ({ page }) => {
    const historical = { observation_id: 'terminal:1', origin: 'terminal', submission_request_id: null,
      run_mode: 'task-run', state: 'succeeded', admission: 'admitted', work_id: { kind: 'task', id: 'old' },
      execution_id: 'old', event_id: 2, started_event_id: 1, terminal: true, outcome: 'succeeded', code: '',
      owner: 'task_completion', owner_revision: 0, result: { published_revision: 'historical' } };
    await transport(page, undefined, { work: true, auto: true, workHistory: [historical], captureHubLog: true });
    await page.addInitScript(audio => {
      const native = window.__TAURI_INTERNALS__;
      const invoke = native.invoke;
      window.soundReads = [];
      window.soundStarts = 0;
      window.toastOpens = 0;
      window.toastCards = [];
      window.displayOptions = [{ number: 1, primary: false, name: 'DISPLAY6' }, { number: 2, primary: true, name: 'DISPLAY1' }];
      Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' });
      window.toastEvent = (event, payload) => invoke('plugin:event|emit_to', {
        target: { kind: 'WebviewWindow', label: 'main' }, event, payload,
      });
      native.invoke = async (command, args) => {
        if (command === 'desktop_work_displays') return window.displayOptions;
        if (command === 'desktop_work_toasts_settings') { window.toastSettings = args.settings; return; }
        if (command === 'desktop_work_toasts_open') {
          window.toastOpens++;
          await window.toastEvent('desktop-work-toasts-ready');
          return new Promise(resolve => { window.finishToastOpen = resolve; });
        }
        if (command === 'plugin:event|emit_to' && args.event === 'desktop-work-toasts-state') {
          if (window.failToastSend) {
            window.failedToastSends = (window.failedToastSends ?? 0) + 1;
            throw new Error('private fixture payload');
          }
          window.toastState = args.payload;
          window.toastCards = args.payload.cards;
          window.deliveredToastStates = (window.deliveredToastStates ?? 0) + 1;
          return;
        }
        if (command === 'list_notification_sounds') return ['request-test.wav', 'success-test.wav', 'interrupt-test.wav',
          ...(window.removedSound ? [] : ['removed-test.wav'])];
        if (command !== 'read_notification_sound') return invoke(command, args);
        window.soundReads.push(args.name);
        if (args.name === 'removed-test.wav' && window.removedSound) throw new Error('Sound unavailable');
        if (window.holdEventSound && args.name === 'interrupt-test.wav') {
          await new Promise(resolve => { window.releaseEventSound = resolve; });
        }
        return Uint8Array.from(audio).buffer;
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        const mute = this.context.createGain();
        mute.gain.value = 0;
        this.disconnect();
        this.connect(mute).connect(this.context.destination);
        start.apply(this, args);
        window.soundStarts++;
      };
    }, [...fixtureWav()]);

    await configure(page);
    await openAppEntry(page, 'settings', 'notification-sounds');
    await expect(appItem(page, 'work-popup')).toContainText('Do not show');
    await appItem(page, 'work-popup').click();
    await page.keyboard.press('Tab');
    const activePty = async () => {
      const rows = page.locator('.terminal-host .xterm-rows');
      await expect(rows).toContainText(/pty-\d+:/);
      return (await rows.textContent()).match(/pty-\d+/)[0];
    };
    await create(page);
    const first = await activePty();
    await create(page);
    const second = await activePty();
    expect(second).not.toBe(first);
    const reads = () => page.evaluate(() => window.soundReads);
    const started = () => page.evaluate(() => window.soundStarts);
    const toastCards = () => page.evaluate(() => window.toastCards);
    const firstRow = page.locator('.runner-row').nth(0);
    const secondRow = page.locator('.runner-row').nth(1);
    const firstUnread = firstRow.locator('.unread-completion');
    const secondUnread = secondRow.locator('.unread-completion');
    const home = page.getByRole('button', { name: 'Single Entry', exact: true });

    await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
      .some(request => request.operation === 'work.list'), first)).toBe(true);
    expect(await reads()).toEqual([]);
    expect(await page.evaluate(() => window.toastOpens)).toBe(0);
    await expect(firstUnread).toHaveCount(0);
    const work = (id, number, event, changes) => page.evaluate(async ({ id, number, event, changes }) => {
      const { terminalWork } = await import('/tests/fixtures/work.ts');
      const f = window.__nativeFixture;
      const inventory = f.sessions.get(id).feature.observations;
      const previous = inventory.get('terminal:' + number);
      const next = { ...(previous ?? terminalWork(number, event, { run_mode: 'task-run',
        work_id: { kind: 'task', id: 'task-' + number } })), event_id: event, ...changes };
      inventory.set(next.observation_id, next);
      f.notify(id, 'work.changed', { change: previous ? 'updated' : 'created', work: next });
    }, { id, number, event, changes });
    const observation = (id, mode, changes) => page.evaluate(async ({ id, mode, changes }) => {
      const f = window.__nativeFixture, session = f.sessions.get(id);
      session.feature.config.current.run_mode = mode;
      Object.assign(session.control.observation, changes);
      await f.publish(id);
    }, { id, mode, changes });
    const signal = (status, state_revision, key = 'A') => ({ issue_run_user_action: {
      schema_version: 'issue-run-user-action-v1', issue_run_id: 'issue-1', status, state_revision,
      requirements: status === 'required' ? [{ kind: 'human_request', request_key: key, request_version: '1' }] : [],
    } });

    const save = async (category, sound) => {
      const beforePreview = await started();
      if (!await appItem(page, category).isVisible()) await openAppEntry(page, 'settings', 'notification-sounds');
      await appItem(page, category).click();
      const dialog = page.locator('.notification-sound-selector[open]');
      await dialog.getByRole('option', { name: sound, exact: true }).click();
      if (sound !== 'Silent') await expect.poll(started).toBe(beforePreview + 1);
      await dialog.getByRole('button', { name: 'Select', exact: true }).click();
    };
    await observation(first, 'issue-run', signal('required', 0, 'silent'));
    await observation(first, 'issue-run', signal('not_required', 0));
    const revision = ' ABC123 ';
    const publication = { revision: 'unpublished-candidate', published_revision: revision };
    await work(first, 20, 3, { started_event_id: 0, result: publication });
    await expect.poll(() => page.evaluate(() => typeof window.finishToastOpen)).toBe('function');
    expect(await toastCards()).toEqual([]);
    await expect(firstUnread).toBeVisible();
    await expect(firstRow.locator('.status-dot.completed')).toHaveCount(0);
    await page.evaluate(() => window.finishToastOpen());
    await expect.poll(toastCards).toMatchObject([{ workId: '["task","task-20",""]', runMode: 'task-run', revision }]);
    await work(first, 20, 5, { state: 'succeeded', outcome: 'succeeded', terminal: true, result: publication });
    await firstRow.locator('.nav-row').click();
    await expect(firstUnread).toHaveCount(0);
    await secondRow.locator('.nav-row').click();
    const outcomes = [
      ['pure-direct-run', 'direct_turn'], ['direct-run', 'direct_turn'], ['issue-run', 'issue'], ['subagent-run', 'subagent_turn'],
    ];
    for (const [index, [run_mode, kind]] of outcomes.entries()) {
      await work(first, 30 + index, 6 + index, { run_mode, started_event_id: 0,
        work_id: { kind, id: 'result-' + index }, state: 'succeeded', outcome: 'succeeded', terminal: true,
        result: { revision } });
    }
    await expect.poll(async () => (await toastCards()).slice(1).map(card => card.runMode))
      .toEqual(outcomes.map(([mode]) => mode));
    await expect(firstUnread).toBeVisible();
    for (const card of (await toastCards()).slice(1)) {
      expect(card).not.toHaveProperty('revision');
      await page.evaluate(card => window.toastEvent('desktop-work-toast-clicked', { ...card, activateHub: false }), card);
    }
    await expect.poll(async () => (await toastCards()).length).toBe(1);
    expect(await reads()).toEqual([]);
    expect(await started()).toBe(0);
    for (const [category, sound] of [['userRequest', 'request-test.wav'], ['workCompleted', 'success-test.wav'],
      ['workInterrupted', 'interrupt-test.wav']]) {
      await save(category, sound);
      await page.evaluate(() => { window.soundReads = []; window.soundStarts = 0; });
    }
    await page.keyboard.press('Tab');
    await expect(page.locator('.application-menu-shield')).toHaveCount(0);

    await observation(first, 'issue-run', signal('required', 1));
    await expect.poll(reads).toEqual(['request-test.wav']);
    await observation(first, 'issue-run', signal('unknown', 2));
    await observation(first, 'issue-run', signal('required', 3));
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    await expect.poll(started).toBe(1);
    expect(await reads()).toEqual(['request-test.wav']);
    await observation(first, 'issue-run', signal('not_required', 4));
    await observation(first, 'issue-run', signal('required', 5));
    await observation(first, 'issue-run', signal('required', 6, 'B'));
    await expect.poll(started).toBe(3);

    await work(second, 2, 3, {});
    const attention = await page.evaluate(id => window.__nativeFixture.sessions.get(id).control.observation.attention, second);
    const waiting = { lifecycle_state: 'AWAITING_USER_COMMAND', owned_execution_alive: false, workflow_kind: 'task' };
    await observation(second, 'task-run', { execution: waiting,
      attention: { ...attention, foreground_interaction_active: true, awaiting_user_command_reason: 'unknown' } });
    expect(await reads()).toEqual(Array(3).fill('request-test.wav'));
    await observation(second, 'task-run', { execution: waiting,
      attention: { ...attention, awaiting_user_command_reason: 'authentication_recovery' } });
    await expect.poll(started).toBe(4);
    await observation(second, 'task-run', { attention });
    await work(second, 2, 4, { state: 'succeeded', outcome: 'succeeded' });
    await work(second, 2, 5, { state: 'suspended', outcome: 'incomplete' });
    await work(second, 2, 6, { state: 'incomplete', outcome: 'incomplete', terminal: true });
    await work(second, 3, 7, { state: 'failed', outcome: 'failed', started_event_id: 0, terminal: true });
    await work(second, 4, 8, { state: 'unknown', outcome: 'unknown', terminal: true });
    expect(await reads()).toEqual(Array(4).fill('request-test.wav'));

    await work(second, 5, 9, {});
    await page.evaluate(async id => {
      const f = window.__nativeFixture, session = f.sessions.get(id);
      Object.assign(session, { subscription: null, incomplete: true });
      await f.publish(id);
      const previous = session.feature.observations.get('terminal:5');
      session.feature.observations.set(previous.observation_id,
        { ...previous, event_id: 10, result: { published_revision: 'reconciled-publication' } });
      Object.assign(session, { subscription: 2, incomplete: false });
      await f.publish(id);
    }, second);
    await expect.poll(async () => (await toastCards()).at(-1)?.revision).toBe('reconciled-publication');
    await expect(secondUnread).toBeVisible();
    await secondRow.locator('.nav-row').click();
    await expect(secondUnread).toHaveCount(0);
    await home.click();
    expect(await started()).toBe(4);
    await work(second, 5, 10, {});
    await work(second, 5, 11, { state: 'succeeded', outcome: 'succeeded', terminal: true });
    await expect.poll(started).toBe(5);
    await expect(secondUnread).toHaveCount(0);
    await work(second, 6, 12, { state: 'failed', outcome: 'failed', terminal: true });
    await expect.poll(started).toBe(6);
    await expect(secondUnread).toBeVisible();
    await secondRow.locator('.nav-row').click();
    await expect(secondUnread).toHaveCount(0);
    await home.click();

    await save('workCompleted', 'removed-test.wav');
    await page.evaluate(() => { window.removedSound = true; });
    const stored = () => page.evaluate(() => localStorage.getItem('agent-runner-hub.preferences.v1'));
    const saved = await stored();
    await work(second, 7, 13, { state: 'succeeded', outcome: 'succeeded', terminal: true,
      result: { revision: 'candidate-only' } });
    await work(second, 7, 13, {});
    await expect.poll(reads).toEqual([...Array(4).fill('request-test.wav'), 'success-test.wav',
      'interrupt-test.wav', 'removed-test.wav', 'removed-test.wav']);
    expect(await started()).toBe(7);
    await expect(secondUnread).toHaveCount(0);
    expect(await stored()).toBe(saved);
    await save('workCompleted', 'Silent');
    await work(second, 8, 14, { state: 'succeeded', outcome: 'succeeded', terminal: true,
      result: { published_revision: 'terminal-publication' } });
    await expect.poll(async () => (await toastCards()).map(card => JSON.parse(card.workId)[1]))
      .toEqual(['task-20', 'task-5', 'task-8']);
    expect(await page.evaluate(() => window.toastOpens)).toBe(1);
    const [firstCard, ...secondCards] = await toastCards();
    expect(secondCards.every(card => card.tabId === secondCards[0].tabId && card.tabId !== firstCard.tabId)).toBe(true);
    expect(secondCards[0].revision).toBe('reconciled-publication');
    await page.evaluate(card => window.toastEvent('desktop-work-toast-clicked', { ...card, activateHub: true }), secondCards[0]);
    await expect(page.locator('.runner-row.active')).toContainText(secondCards[0].tabName);
    await expect.poll(async () => (await toastCards()).map(card => card.workId))
      .toEqual([firstCard.workId, ...secondCards.slice(1).map(card => card.workId)]);

    await appItem(page, 'workInterrupted').click();
    const preview = page.locator('.notification-sound-selector[open]');
    await preview.getByRole('option', { name: 'success-test.wav', exact: true }).click();
    await expect.poll(started).toBe(8);
    await page.evaluate(() => { window.holdEventSound = true; });
    await work(second, 9, 15, { state: 'interrupted', outcome: 'interrupted', terminal: true });
    await preview.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(() => { window.holdEventSound = false; window.releaseEventSound(); });
    await expect.poll(started).toBe(9);

    await save('workCompleted', 'success-test.wav');
    const popup = appItem(page, 'work-popup');
    const display = appItem(page, 'work-display-1');
    const copyRevision = appItem(page, 'work-copy-revision');
    const activateHub = appItem(page, 'work-activate-hub');
    await expect(copyRevision).toHaveAccessibleName('Copy Task Run revision');
    await expect(activateHub).toHaveAccessibleName('Activate Hub and select originating Runner tab');
    await expect(copyRevision).toHaveAttribute('aria-checked', 'false');
    await expect(activateHub).toHaveAttribute('aria-checked', 'true');
    await copyRevision.click();
    await expect(activateHub).toHaveAttribute('aria-checked', 'true');
    await activateHub.click();
    await expect(copyRevision).toHaveAttribute('aria-checked', 'true');
    await expect(activateHub).toHaveAttribute('aria-checked', 'false');
    const clickSettings = { copyRevision: true, activateHub: false };
    await expect.poll(() => page.evaluate(() => window.toastState)).toMatchObject(clickSettings);
    expect(JSON.parse(await stored())).toMatchObject({ desktopWorkCopyRevision: true, desktopWorkActivateHub: false });
    await page.evaluate(card => window.toastEvent('desktop-work-toast-clicked', { ...card, activateHub: false }), firstCard);
    await expect(page.locator('.runner-row.active')).toContainText(secondCards[0].tabName);
    await expect.poll(async () => (await toastCards()).map(card => card.workId))
      .toEqual(secondCards.slice(1).map(card => card.workId));
    await expect(popup).toContainText('Show');
    await expect(appItem(page, 'work-display-2')).toContainText('Primary');
    await expect(appItem(page, 'work-display-primary')).toHaveAttribute('aria-checked', 'true');
    await display.click();
    await expect.poll(() => page.evaluate(() => window.toastSettings.display)).toBe(1);
    expect(JSON.parse(await stored()).desktopWorkDisplayName).toBe('DISPLAY6');
    await page.evaluate(() => {
      window.displayOptions = [{ number: 1, primary: true, name: 'DISPLAY1' }, { number: 2, primary: false, name: 'DISPLAY6' }];
      return window.toastEvent('desktop-work-displays-changed');
    });
    await expect(display).toHaveAttribute('aria-checked', 'false');
    await expect(appItem(page, 'work-display-2')).toHaveAttribute('aria-checked', 'true');
    await page.evaluate(() => {
      window.displayOptions = [{ number: 1, primary: true, name: 'DISPLAY1' }];
      return window.toastEvent('desktop-work-displays-changed');
    });
    await expect(page.getByRole('status').filter({ hasText: 'DISPLAY6 is unavailable' })).toBeVisible();
    expect(JSON.parse(await stored()).desktopWorkDisplay).toBe(1);
    await popup.click();
    await expect(popup).toContainText('Do not show');
    await expect(appItem(page, 'work-display-primary')).toBeDisabled();
    await expect.poll(toastCards).toEqual([]);
    const soundCount = await started();
    await page.keyboard.press('Tab');
    await home.click();
    await work(second, 12, 16, { state: 'succeeded', outcome: 'succeeded', terminal: true,
      result: { published_revision: 'disabled-publication' } });
    await expect.poll(started).toBe(soundCount + 1);
    await expect(secondUnread).toBeVisible();
    expect(await toastCards()).toEqual([]);
    await secondRow.locator('.nav-row').click();
    await expect(secondUnread).toHaveCount(0);
    await firstRow.locator('.nav-row').click();
    await expect(firstUnread).toHaveCount(0);
    await home.click();
    await openAppEntry(page, 'settings', 'notification-sounds');
    await page.evaluate(() => {
      window.displayOptions = [{ number: 1, primary: false, name: 'DISPLAY6' }, { number: 2, primary: true, name: 'DISPLAY1' }];
      return window.toastEvent('desktop-work-displays-changed');
    });
    await expect(display).toBeDisabled();
    await expect(display).toHaveAttribute('aria-checked', 'true');
    await popup.click();
    await expect(display).toBeEnabled();
    // Another observation for the same Work still represents the publication suppressed while disabled.
    await work(second, 17, 17, { work_id: { kind: 'task', id: 'task-12' },
      state: 'succeeded', outcome: 'succeeded', terminal: true, result: { published_revision: 'disabled-publication' } });
    await page.evaluate(() => { window.failToastSend = true; });
    await work(first, 13, 16, { state: 'succeeded', outcome: 'succeeded', terminal: true,
      result: { published_revision: 'enabled-publication' } });
    await expect.poll(() => page.evaluate(() => window.failedToastSends)).toBe(1);
    await expect(firstUnread).toBeVisible();
    await expect(secondUnread).toHaveCount(0);
    expect(await toastCards()).toEqual([]);
    await copyRevision.click();
    await expect.poll(() => page.evaluate(() => window.failedToastSends)).toBe(2);
    await page.evaluate(() => { window.failToastSend = false; });
    await copyRevision.click();
    await expect.poll(async () => (await toastCards()).map(card => JSON.parse(card.workId)[1])).toEqual(['task-13']);
    expect(await page.evaluate(() => window.toastOpens)).toBe(1);
    await expect.poll(started).toBe(soundCount + 2);
    const survivingCard = (await toastCards())[0];
    const popupFailures = () => page.evaluate(() => window.__nativeFixture.logRecords
      .filter(record => record.operation === 'desktop-work-popup/send-cards'));
    await expect.poll(popupFailures).toMatchObject([{
      code: 'WORK_POPUP_SEND_FAILED', actual: 'Toast state event rejected', runner: survivingCard.tabId, target: 'Display/1/DISPLAY6',
    }]);
    await page.evaluate(() => { window.failToastSend = false; });
    const sentBeforeRecovery = await page.evaluate(() => window.deliveredToastStates);
    await copyRevision.click();
    await expect.poll(() => page.evaluate(() => window.deliveredToastStates)).toBeGreaterThan(sentBeforeRecovery);
    await page.evaluate(() => { window.failToastSend = true; });
    for (const attempt of [3, 4]) {
      await copyRevision.click();
      await expect.poll(() => page.evaluate(() => window.failedToastSends)).toBe(attempt);
    }
    await expect.poll(async () => (await popupFailures()).map(record => record.code))
      .toEqual(['WORK_POPUP_SEND_FAILED', 'WORK_POPUP_SEND_FAILED']);
    await page.evaluate(() => { window.failToastSend = false; });

    await work(first, 10, 17, {});
    await page.evaluate(id => window.__nativeFixture.exit(id, 0), first);
    await work(second, 11, 18, {});
    await page.evaluate(id => window.__nativeFixture.exit(id, 1), second);
    await expect.poll(started).toBe(soundCount + 3);
    expect(await reads()).toEqual([...Array(4).fill('request-test.wav'), 'success-test.wav',
      'interrupt-test.wav', 'removed-test.wav', 'removed-test.wav', 'success-test.wav', 'interrupt-test.wav',
      'success-test.wav', 'success-test.wav', 'success-test.wav', 'interrupt-test.wav']);
    await page.keyboard.press('Tab');
    await expect(page.locator('.application-menu-shield')).toHaveCount(0);
    await secondRow.locator('.nav-row').click();
    const active = page.locator('.runner-row.active');
    await active.hover();
    await tabAction(active, 'close');
    await page.locator('.tab-close-dialog .tab-close-actions button').last().click();
    await expect.poll(toastCards).toEqual([survivingCard]);
    await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    const log = page.locator('.hub-log-records');
    await expect(log).toContainText('Work completion popup · send-cards · Toast state event rejected · WORK_POPUP_SEND_FAILED');
    await expect(log).not.toContainText('private fixture payload');
  });
}
