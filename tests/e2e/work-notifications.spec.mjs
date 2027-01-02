import { activeFixtureSession, openTabMenu, tabAction } from './runner-tab-actions.mjs';
import { openAppEntry, openAppMenu, appItem, chooseAppPreference } from './application-menu.mjs';
import { fixtureWav } from '../fixtures/notification-audio.mjs';
import { subagentNotifications } from '../fixtures/subagent-notifications.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create } from './runner-test-setup.mjs';
import { exportTransport, mountNotificationStack } from './work-notification-fixture.mjs';

useRunnerTestSettings();

async function publishExportWork(page, id, event, state, fields = {}) {
  await page.evaluate(async ({ id, event, state, fields }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const work = terminalWork(1, event, { started_event_id: 1, state, terminal: state === 'failed',
      outcome: state === 'failed' ? 'failed' : 'pending',
      work_id: { kind: 'direct_turn', id: 'exact-work', original_session_id: 'original-session' }, ...fields });
    window.__nativeFixture.notify(id, 'work.changed', { change: 'updated', work });
  }, { id, event, state, fields });
}

async function checkExportNotification(page, row, notice, expect) {
  const send = payload => page.evaluate(payload => window.exportEvent('workload-management-result', payload), payload);
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await send(notice);
  expect(await cards()).toEqual([]);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-display-2').click();
  await appItem(page, 'work-copy-revision').click();
  await page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });
  for (const outcome of ['failure', 'cancelled', 'rejected', 'outcome_unknown']) await send({ ...notice, outcome });
  const later = { ...notice, operationId: notice.operationId + '-later' };
  await send({ ...later, archive: ' ' });
  await send(later);
  await expect.poll(cards).toMatchObject([{ heading: 'Workload Export Complete', title: 'exact (2).zip',
    context: 'Runner 1 · Click to show in File Explorer' }]);
  await expect.poll(() => page.evaluate(() => window.exportFixture.settings)).toMatchObject({ display: 2 });
  await tabAction(row, 'close');
  const dialog = page.locator('.tab-close-dialog');
  if (await dialog.isVisible()) await dialog.locator('.tab-close-actions button').last().click();
  await expect(row).toHaveCount(0);
  const [card] = await cards();
  await page.evaluate(id => window.exportEvent('desktop-notification-clicked', {
    id, generation: window.exportFixture.settings.generation, intent: 'execute',
  }), card.id);
  await expect.poll(() => page.evaluate(() => window.exportFixture.actions))
    .toEqual([['workload_management_select_archive', { path: notice.archive }]]);
  await expect.poll(cards).toEqual([]);
}

test('delivery preferences apply independently at admission and survive reload', async ({ page }) => {
  await exportTransport(page, transport);
  await page.addInitScript(() => {
    const key = 'agent-runner-hub.preferences.v1';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
      version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
      notificationSounds: { workloadCompleted: 'archive.wav', projectFailed: 'project.wav' },
    }));
  });
  await configure(page);
  await page.evaluate(audio => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.reads = [];
    native.invoke = async (command, args) => {
      if (command === 'desktop_notifications_open') await new Promise(resolve => { window.readyPopup = resolve; });
      if (command === 'list_notification_sounds') return ['archive.wav', 'updated.wav'];
      if (command === 'read_notification_sound') {
        window.reads.push(args.name);
        return Uint8Array.from(audio).buffer;
      }
      return invoke(command, args);
    };
  }, [...fixtureWav(24000)]);
  await page.evaluate(() => {
    const { start, stop } = AudioBufferSourceNode.prototype;
    window.playback = [];
    AudioBufferSourceNode.prototype.start = function () {
      this.disconnect();
      const mute = this.context.createGain();
      mute.gain.value = 0;
      this.connect(mute).connect(this.context.destination);
      this.addEventListener('ended', () => window.playback.push('ended'));
      start.call(this);
      window.playback.push('start');
    };
    AudioBufferSourceNode.prototype.stop = function () {
      window.playback.push('stop');
      stop.call(this);
    };
  });
  const send = id => page.evaluate(operationId => window.exportEvent('workload-management-result', {
    method: 'export.start', outcome: 'success', operationId, requestId: 'matrix', archive: operationId + '.zip',
  }), id);
  const toggle = async sound => {
    await openAppEntry(page, 'settings', sound ? 'notification-sounds' : 'desktop-notification-settings');
    await appItem(page, sound ? 'notification-sounds-enabled' : 'notification-popups').click();
    await page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });
  };
  const titles = () => page.evaluate(() => window.exportFixture.cards.map(card => card.title));
  const reads = () => page.evaluate(() => window.reads);
  const playback = () => page.evaluate(() => window.playback);
  await send('both');
  await expect.poll(playback).toEqual(['start']);
  await toggle(true);
  expect(await playback()).toEqual(['start']);
  await send('popup');
  await toggle(false);
  await send('neither');
  await page.evaluate(() => window.readyPopup());
  await expect.poll(titles).toEqual(['both.zip', 'popup.zip']);
  expect(await reads()).toEqual(['archive.wav']);
  await expect.poll(playback, { timeout: 8000 }).toEqual(['start', 'ended']);
  await openAppEntry(page, 'settings', 'notification-sounds');
  await appItem(page, 'workloadCompleted').click();
  const selector = page.locator('.notification-sound-selector[open]');
  await selector.getByRole('option', { name: 'updated.wav' }).click();
  await expect.poll(playback).toEqual(['start', 'ended', 'start']);
  await selector.getByRole('button', { name: 'Select' }).click();
  await page.keyboard.press('Tab');
  await toggle(true);
  await send('sound');
  const expectedReads = ['archive.wav', 'updated.wav', 'updated.wav'];
  await expect.poll(reads).toEqual(expectedReads);
  await toggle(false);
  for (const id of ['both', 'popup', 'neither', 'sound']) await send(id);
  await send('restored');
  await expect.poll(titles).toEqual(['both.zip', 'popup.zip', 'restored.zip']);
  expectedReads.push('updated.wav');
  await expect.poll(reads).toEqual(expectedReads);
  await toggle(true);
  await page.evaluate(() => window.exportEvent('project-management-update', {
    active: 0, requests: [], requestFailures: [], jobs: [],
    results: [{ operationId: 'quiet-project', effect: 'settings', project: 'Game', outcome: 'partial' }],
  }));
  await expect.poll(titles).toHaveLength(4);
  expect(await reads()).toEqual(expectedReads);
  await toggle(false);
  await page.reload();
  await openAppEntry(page, 'settings', 'notification-sounds');
  await expect(appItem(page, 'notification-sounds-enabled')).toHaveAttribute('aria-checked', 'false');
  await expect(appItem(page, 'workloadCompleted')).toContainText('updated.wav');
  await page.keyboard.press('Tab');
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await expect(appItem(page, 'notification-popups')).toHaveAttribute('aria-checked', 'false');
  expect(await titles()).toEqual([]);
});

test('desktop popup actions serialize sources and release ownership after failure', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });
  await create(page);
  const session = await activeFixtureSession(page);
  const emit = (event, payload) => page.evaluate(({ event, payload }) => window.exportEvent(event, payload), { event, payload });
  const snapshot = () => page.evaluate(() => {
    const { action, cards, actions } = window.exportFixture;
    return { action, ids: cards.map(card => card.id), commands: actions.map(([command]) => command) };
  });
  const hold = command => page.evaluate(command => { window.exportFixture.holdAction = command; }, command);
  const finish = failure => page.evaluate(failure => window.exportFixture.finishAction(failure), failure);
  const project = JSON.stringify(['project', JSON.stringify(['popup-project', 'partial'])]);
  const archive = JSON.stringify(['workload-export', 'popup-export', 'popup-request']);
  await emit('project-management-update', { active: 0, requests: [], requestFailures: [], jobs: [],
    results: [{ operationId: 'popup-project', effect: 'settings', project: 'Game', outcome: 'partial',
      code: 'PROJECT_SETTINGS_RECOVERY_CONFLICT', guidance: 'Inspect the changed Settings before continuing.' }] });
  await expect.poll(async () => (await snapshot()).ids).toEqual([project]);
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards[0]?.context))
    .toBe('Inspect the changed Settings before continuing.');
  const clicks = (...ids) => page.evaluate(ids => {
    const generation = window.exportFixture.settings.generation;
    return Promise.all(ids.map(id => window.exportEvent('desktop-notification-clicked', { id, generation, intent: 'execute' })));
  }, ids);
  const dismiss = id => page.evaluate(id => window.exportEvent('desktop-notification-clicked', {
    id, generation: window.exportFixture.settings.generation, intent: 'dismiss',
  }), id);
  await hold('project_management_open');
  await clicks(project, project, project);
  await expect.poll(snapshot).toEqual({ action: { cardId: project }, ids: [project], commands: ['project_management_open'] });
  await emit('workload-management-result', { method: 'export.start', outcome: 'success',
    operationId: 'popup-export', requestId: 'popup-request', archive: 'C:\\exports\\exact.zip' });
  await page.evaluate(async session => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const work = terminalWork(20, 20, { run_mode: 'task-run', work_id: { kind: 'task', id: '20' } });
    window.__nativeFixture.notify(session, 'work.changed', { change: 'created', work });
    window.__nativeFixture.notify(session, 'work.changed', { change: 'updated', work: {
      ...work, event_id: 21, state: 'succeeded', terminal: true, outcome: 'succeeded',
      result: { published_revision: 'popup-revision' }, owner: 'task_completion',
    } });
  }, session);
  await expect.poll(async () => (await snapshot()).ids).toHaveLength(3);
  const { ids } = await snapshot();
  const runner = ids.find(id => id !== project && id !== archive);
  const canceled = JSON.stringify(['workload-export', 'cancel', 'popup-request']);
  await emit('workload-management-result', { method: 'export.start', outcome: 'success',
    operationId: 'cancel', requestId: 'popup-request', archive: 'C:\\exports\\cancel.zip' });
  await expect.poll(async () => (await snapshot()).ids).toContain(canceled);
  await clicks(canceled, project, canceled);
  const waiting = id => page.evaluate(id => window.exportFixture.cards.find(card => card.id === id)?.waiting, id);
  await expect.poll(() => waiting(canceled)).toBe(1);
  await dismiss(project);
  await dismiss(canceled);
  await expect.poll(snapshot).toEqual({ action: { cardId: project }, ids, commands: ['project_management_open'] });
  await finish('navigation rejected');
  await expect.poll(snapshot).toEqual({ action: null, ids,
    commands: ['project_management_open'] });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.some(
    record => record.code === 'WORK_POPUP_PROJECT_NAVIGATION_FAILED'))).toBe(true);
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards[0].result)).toEqual({
    outcome: 'failed', reason: 'projectFailed',
  });
  await clicks(project);
  await expect.poll(async () => (await snapshot()).action).toEqual({ cardId: project });
  await finish(null);
  await expect.poll(async () => (await snapshot()).ids).toEqual([archive, runner]);
  const request = { identity: 'pending-popup', operationId: 'pending-operation', effect: 'settings',
    project: 'Game', outcome: 'required' };
  const requestCard = JSON.stringify(['project', request.identity]);
  await emit('project-management-update', { active: 0, requests: [request], requestFailures: [], results: [], jobs: [] });
  await expect.poll(async () => (await snapshot()).ids).toEqual([archive, runner, requestCard]);
  await clicks(requestCard);
  await expect.poll(async () => (await snapshot()).action).toEqual({ cardId: requestCard });
  await emit('project-management-update', { active: 0, requests: [], requestFailures: [], results: [], jobs: [] });
  expect((await snapshot()).ids).toEqual([archive, runner, requestCard]);
  await finish('navigation rejected after resolution');
  await expect.poll(async () => (await snapshot()).ids).toEqual([archive, runner]);
  const projectCalls = Array(3).fill('project_management_open');

  await hold('workload_management_select_archive');
  await clicks(archive, archive);
  await expect.poll(snapshot).toEqual({ action: { cardId: archive }, ids: ids.filter(id => id !== project),
    commands: [...projectCalls, 'workload_management_select_archive'] });
  await finish('Explorer failed');
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards[0].result)).toEqual({
    outcome: 'failed', reason: 'archiveFailed',
  });
  await clicks(archive);
  await expect.poll(async () => (await snapshot()).action).toEqual({ cardId: archive });
  await finish(null);
  await expect.poll(async () => (await snapshot()).ids).toEqual([runner]);
  expect(await page.evaluate(() => window.exportFixture.actions.slice(3).map(([, args]) => args.path)))
    .toEqual(['C:\\exports\\exact.zip', 'C:\\exports\\exact.zip']);
  await hold('activate_hub');
  await clicks(runner);
  await expect.poll(async () => (await snapshot()).action).toEqual({ cardId: runner });
  const row = page.locator('.runner-row').first();
  await tabAction(row, 'close');
  const dialog = page.locator('.tab-close-dialog');
  if (await dialog.isVisible()) await dialog.locator('.tab-close-actions button').last().click();
  await expect(row).toHaveCount(0);
  expect((await snapshot()).ids).toEqual([runner]);
  await finish('activation rejected after tab removal');
  await expect.poll(async () => (await snapshot()).ids).toEqual([]);
  const activeArchive = JSON.stringify(['workload-export', 'active', 'popup-request']);
  await emit('workload-management-result', { method: 'export.start', outcome: 'success',
    operationId: 'active', requestId: 'popup-request', archive: 'C:\\exports\\active.zip' });
  await expect.poll(async () => (await snapshot()).ids).toEqual([activeArchive]);
  await hold('workload_management_select_archive');
  await clicks(activeArchive);
  await expect.poll(async () => (await snapshot()).action).toEqual({ cardId: activeArchive });
  await emit('workload-management-result', { method: 'export.start', outcome: 'success',
    operationId: 'pending', requestId: 'popup-request', archive: 'C:\\exports\\pending.zip' });
  const pending = JSON.stringify(['workload-export', 'pending', 'popup-request']);
  await expect.poll(async () => (await snapshot()).ids).toContain(pending);
  await clicks(pending);
  await expect.poll(() => waiting(pending)).toBe(1);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  const commands = [...projectCalls, 'workload_management_select_archive', 'workload_management_select_archive',
    'activate_hub', 'workload_management_select_archive'];
  const retained = { action: { cardId: activeArchive }, ids: [activeArchive, pending], commands };
  await expect.poll(snapshot).toEqual(retained);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'notification-popups').click();
  await emit('workload-management-result', { method: 'export.start', outcome: 'success',
    operationId: 'suppressed', requestId: 'popup-request', archive: 'C:\\exports\\suppressed.zip' });
  expect(await snapshot()).toEqual(retained);
  expect(await waiting(pending)).toBe(1);
  await finish(null);
  commands.push('workload_management_select_archive');
  await expect.poll(snapshot).toEqual({ action: { cardId: pending }, ids: [pending], commands });
  await finish(null);
  await expect.poll(snapshot).toEqual({ action: null, ids: [], commands });
});

test('retained menu exports the invoking workload with localized actions and restores focus', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await create(page);
  const id = await activeFixtureSession(page);
  await publishExportWork(page, id, 1, 'failed', {
    run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-889' },
  });
  await page.locator('textarea[data-instruction]').fill('draft');
  await page.evaluate(id => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => command === 'pty_close' && args.id === id
      ? Promise.reject({ code: 'termination-failed', detail: 'fixture refused close' }) : invoke(command, args);
    window.addEventListener('contextmenu', event => { window.prevented = event.defaultPrevented; });
  }, id);
  await tabAction(page.locator('.runner-row'), 'close');
  await page.locator('.tab-close-confirm').click();
  await create(page);
  const other = await activeFixtureSession(page);
  expect(other).not.toBe(id);
  await publishExportWork(page, other, 1, 'failed');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  const retained = page.locator('.termination-failures');
  await expect(retained).toHaveAccessibleName('종료 문제');
  const menu = await openTabMenu(retained);
  expect(await page.evaluate(() => window.prevented)).toBe(true);
  await expect(menu.locator('.hub-context-menu-heading')).toHaveText(['워크로드', '러너 관리', '탭 관리']);
  await expect(menu.getByRole('menuitem')).toHaveText([
    /최근 워크로드 내보내기/, '종료 문제 정보 복사', '러너 종료 다시 시도', '러너탭 복사', '탭 닫기',
  ]);
  await expect(menu.locator('.hub-context-menu-detail')).toHaveText('ir-889');
  await expect(menu.locator('.hub-context-menu-icon svg')).toHaveCount(5);
  await expect(menu.getByRole('separator')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(retained.locator('.nav-row')).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.locator('[data-context-item="copyTermination"]')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.locator('[data-context-item="retryTermination"]')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(menu.locator('[data-context-item="export"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.exportFixture.requests.filter(r => r.method === 'export.start')))
    .toMatchObject([{ params: { scope: { kind: 'issue_runs' }, workload: { identity: 'ir-889' } } }]);
  expect(await activeFixtureSession(page)).toBe(other);
});

for (const dismissed of [false, true]) test(dismissed
  ? 'dismissed removal reattaches only for late settlement without another close'
  : 'retained menu restores its checkpoint without a live recent-work record and follows draining', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await create(page);
  const tab = await page.locator('.runner-row').getAttribute('data-runner-id');
  const id = await activeFixtureSession(page);
  await publishExportWork(page, id, 1, 'failed');
  await page.locator('textarea[data-instruction]').fill('draft');
  await page.evaluate(id => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => command === 'pty_close' && args.id === id
      ? Promise.reject({ code: 'termination-failed', detail: 'fixture refusal' }) : invoke(command, args);
  }, id);
  await tabAction(page.locator('.runner-row'), 'close');
  await page.locator('.tab-close-confirm').click();
  const row = page.locator('.termination-failures');
  await expect(row).toBeVisible();
  if (dismissed) {
    await tabAction(row, 'close');
    await page.getByRole('dialog', { name: 'Close Tab' }).getByRole('button', { name: 'Close Tab' }).click();
    await expect(row).toHaveCount(0);
  }
  const checkpoint = await page.evaluate(async tab => {
    const { retained } = await import('/src/hub/hubAttachment.ts');
    return retained('tab:' + tab);
  }, tab);
  await page.addInitScript(({ tab, checkpoint }) => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const id = 'retained-pty';
    window.reattachedCloses = 0;
    native.invoke = async (command, args) => {
      if (command === 'hub_attach') return { epoch: 2, sessions: [
        { id, binding: { root: '/fixture/install', tab }, state: 'live', high: 0 },
      ], edits: { ['tab:' + tab]: [1, JSON.stringify(checkpoint)] } };
      if (command === 'pty_attach' && args.id === id) {
        window.retainedEvent = event => args.onEvent.onmessage({ id, ...event });
        window.retainedEvent({ type: 'caughtUp', cols: 90, rows: 28 });
        return;
      }
      if (command === 'pty_close' && args.id === id) {
        window.reattachedCloses++;
        throw { code: 'termination-failed', detail: 'fixture refusal' };
      }
      return invoke(command, args);
    };
  }, { tab, checkpoint });
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(0);
  if (dismissed) {
    await expect(page.getByRole('button', { name: 'New Runner', exact: true })).toBeEnabled();
    const pending = () => page.evaluate(async tab => {
      const { retained } = await import('/src/hub/hubAttachment.ts');
      return retained('tab:' + tab)?.dismissed;
    }, tab);
    expect(await pending()).toBe(true);
    await expect(row).toHaveCount(0);
    expect(await page.evaluate(() => window.reattachedCloses)).toBe(0);
    await page.evaluate(() => window.retainedEvent({ type: 'exit', settled: true, code: 0 }));
    await expect.poll(pending).toBeUndefined();
    expect(await page.evaluate(() => window.reattachedCloses)).toBe(0);
    await expect(page.locator('.runner-row, .termination-failures')).toHaveCount(0);
    return;
  }
  const menu = await openTabMenu(row);
  await expect(menu.locator('.hub-context-menu-detail')).toHaveText('original-session');
  await expect(menu.locator('[data-context-item="retryTermination"]')).toBeVisible();
  await expect(menu.locator('.hub-context-menu-heading')).toHaveText(['Workload', 'Runner Management', 'Tab Management']);
  await menu.locator('[data-context-item="export"]').click();
  await expect.poll(() => page.evaluate(() => window.exportFixture.requests.filter(r => r.method === 'export.start')))
    .toMatchObject([{ params: { workload: { identity: 'original-session' } } }]);
  await page.evaluate(() => window.retainedEvent({ type: 'draining' }));
  await expect(row).toHaveCount(0);
  await page.evaluate(() => window.retainedEvent({ type: 'exit', settled: true, code: 0 }));
  await expect(row).toHaveCount(0);
});

test('active Issue Run can export without management and the ZIP notification survives tab removal', async ({ page }) => {
  await exportTransport(page, transport);
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'en', theme: 'light', singleEntry: {}, notificationSounds: {
        workCompleted: 'runner.wav', workloadCompleted: 'export.wav', workloadFailed: 'export-failed.wav',
      },
    }));
  });
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'work-completion-url').click();
  await page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });
  await page.evaluate(async () => {
    const { NotificationSoundPlayer } = await import('/src/hub/notificationSoundPlayback.ts');
    window.exportFixture.sounds = [];
    NotificationSoundPlayer.prototype.notify = async function (sound) {
      window.exportFixture.sounds.push(sound);
      return true;
    };
  });
  await create(page);
  const id = await activeFixtureSession(page);
  const row = page.locator('.runner-row').first();
  const menu = await openTabMenu(row);
  const exportItem = menu.getByRole('menuitem', { name: /Export Recent Workload/ });
  await expect(exportItem).toHaveCount(0);
  await page.keyboard.press('Escape');
  await publishExportWork(page, id, 1, 'active', {
    run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-17' },
  });
  await openTabMenu(row);
  await expect(exportItem).toBeVisible();
  const geometry = () => page.evaluate(() => ['.workspace', '.terminal-host', '.xterm-screen'].map(selector =>
    document.querySelector(selector).getBoundingClientRect().toJSON()));
  const baseline = await geometry();
  await page.evaluate(() => Object.assign(window.exportFixture, { holdQueue: true, holdStart: true, state: 'queued' }));
  await exportItem.click();
  const panel = page.locator('.hub-operation-panel');
  const operation = panel.locator('[data-operation-id]');
  await expect(panel).toHaveAttribute('data-expanded', 'false');
  const operationId = await operation.getAttribute('data-operation-id');
  expect(operationId).toMatch(/^workload-export:runner-tab:/);
  await panel.locator('.operation-toggle').click();
  await operation.locator('.operation-row').click();
  await page.locator('.terminal-host textarea').press('Control+f');
  const bookmark = page.locator('.runner-log-viewport > .work-url-bookmark');
  const search = page.locator('.runner-log-search');
  await expect(search).toBeVisible();
  const [mark, ops, controls] = await Promise.all([bookmark.boundingBox(), panel.boundingBox(), search.boundingBox()]);
  expect(mark.x + mark.width).toBeLessThan(ops.x);
  expect(controls.x + controls.width).toBeLessThan(mark.x);
  await bookmark.click({ trial: true });
  await search.getByRole('textbox').press('Escape');
  await expect(operation.locator('.operation-state')).toHaveText('Waiting');
  await expect(operation.locator('.operation-name')).toHaveText('Export ZIP');
  await expect(operation.locator('.operation-target')).toHaveText('Runner 1');
  await expect(page.locator('.workload-export-status')).toHaveCount(0);
  await expect.poll(geometry).toEqual(baseline);
  await page.evaluate(() => window.exportFixture.releaseQueue());
  await expect.poll(() => page.evaluate(() => !!window.exportFixture.releaseStart)).toBe(true);
  await page.evaluate(() => window.exportFixture.releaseStart());
  await expect(operation.locator('.operation-state')).toHaveText('Waiting');
  await expect(operation.getByRole('progressbar')).toHaveCount(0);
  await page.evaluate(() => Object.assign(window.exportFixture, { state: 'running', progress: { completed: 2, total: 5 } }));
  await expect(operation.getByRole('progressbar')).toHaveAttribute('value', '2');
  await expect(operation).toHaveAttribute('data-operation-id', operationId);
  await expect(operation.locator('.operation-detail')).toContainText('ir-17');
  await expect.poll(geometry).toEqual(baseline);
  await page.locator('.nav-row.single-entry').click();
  const entryBookmark = page.locator('.hub-log-viewport > .work-url-bookmark');
  await entryBookmark.click({ trial: true });
  const [entryMark, entryPanel] = await Promise.all([entryBookmark.boundingBox(), panel.boundingBox()]);
  expect(entryMark.x + entryMark.width).toBeLessThan(entryPanel.x);
  const archive = 'C:\\exports\\exact (2).zip';
  await page.evaluate(path => {
    window.exportFixture.archive = path;
  }, archive);
  const result = () => page.evaluate(() => window.exportFixture.result);
  await expect.poll(result).toMatchObject({ archive, outcome: 'success', operationId: 'exact-operation',
    requestId: expect.any(String), sourceTabName: 'Runner 1' });
  await expect(panel).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.exportFixture.sounds)).toEqual(['export.wav']);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.filter(record =>
    record.component === 'workload' && record.operation === 'export.start').map(record => record.actual))).toEqual(['success']);
  expect(await page.evaluate(() => window.exportFixture.requests.filter(item => item.method.startsWith('export.'))))
    .toMatchObject([{ method: 'export.start', params: {
      scope: { kind: 'issue_runs' }, workload: { kind: 'issue_runs', identity: 'ir-17' },
    } }]);
  expect(await page.evaluate(() => window.exportFixture.windowCalls)).toEqual([]);
  await checkExportNotification(page, row, await result(), expect);
});

test('Runner tab export selects the new Task as soon as its exact number arrives', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await create(page);
  const id = await activeFixtureSession(page);
  const scope = { kind: 'task-run', project: { owner: 'Project', project: 'AgentRunnerHub' } };
  const prior = { owner: 'Project', project: 'CoreLinkAction' };
  const workload = { kind: 'task-run', identity: '572', target_folder: 'AgentRunnerHub', role_id: '', run_id: '' };
  await page.evaluate(async ({ id, prior, scope, workload }) => {
    const fixture = window.__nativeFixture, runner = fixture.sessions.get(id);
    window.exportFixture.inventory = [
      { workload: { ...workload, target_folder: prior.project }, origin: prior },
      { workload, origin: scope.project },
    ];
    for (const project of [prior, scope.project]) {
      runner.feature.config.targets.push({ id: 'project:' + project.project, ...project });
    }
    runner.feature.config.current.run_mode = 'task-run';
    runner.feature.config.current.target = 'project:CoreLinkAction';
    runner.connectedRecovery = { runMode: 'task-run', disposition: 'completed', ineligible: true,
      reference: { version: 1, family: 'task-run', repository_namespace: 'project-f60cea7023778d66b16f0f10',
        task_number: '72', task_workload_id: 'task-a' } };
    await fixture.publish(id);
    const reply = fixture.connectedRecovery(runner);
    fixture.notify(id, 'recovery.changed', { ...reply,
      lifecycle: { ...reply.lifecycle, terminal: true } });
  }, { id, prior, scope, workload });
  const taskA = { run_mode: 'task-run', terminal: true, outcome: 'succeeded', work_id: { kind: 'task', id: 'task-a' } };
  const taskB = { run_mode: 'task-run', observation_id: 'terminal:2', work_id: { kind: 'task', id: 'task-b' } };
  await publishExportWork(page, id, 2, 'succeeded', taskA);
  const row = page.locator('.runner-row').first();
  const menu = await openTabMenu(row);
  const exportItem = menu.getByRole('menuitem', { name: /Export Recent Workload/ });
  await expect(exportItem).toContainText('CoreLinkAction #72');
  await publishExportWork(page, id, 3, 'instruction_admitted', { ...taskB, work_id: null, started_event_id: 0 });
  await expect(exportItem).toContainText('CoreLinkAction #72');
  await publishExportWork(page, id, 4, 'instruction_admitted', { ...taskB, started_event_id: 0 });
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture, runner = fixture.sessions.get(id);
    runner.feature.config.current.target = 'project:AgentRunnerHub';
    await fixture.publish(id);
  }, id);
  await expect(exportItem).toHaveCount(0);
  await publishExportWork(page, id, 1, 'active', { ...taskA, terminal: false, outcome: 'pending' });
  await expect(exportItem).toHaveCount(0);
  await publishExportWork(page, id, 5, 'suspended', { ...taskB, started_event_id: 0, outcome: 'interrupted' });
  await page.evaluate(id => {
    const fixture = window.__nativeFixture, runner = fixture.sessions.get(id);
    runner.connectedRecovery = { ...runner.connectedRecovery, disposition: 'in_use', ineligible: false,
      reference: { ...runner.connectedRecovery.reference, repository_namespace: 'project-d095b183621fc82fa74029d3',
        task_number: '572', task_workload_id: 'task-b' } };
    const reply = fixture.connectedRecovery(runner);
    fixture.notify(id, 'recovery.changed', { ...reply,
      lifecycle: { ...reply.lifecycle, ownership: 'in_use', terminal: false } });
  }, id);
  await expect(exportItem).toContainText('AgentRunnerHub #572');
  await exportItem.click();
  const panel = page.locator('.hub-operation-panel');
  const active = panel.locator('[data-status="running"]');
  await panel.locator('.operation-toggle').click();
  await expect(active).toBeVisible();
  const operationId = await active.getAttribute('data-operation-id');
  await publishExportWork(page, id, 6, 'succeeded', { ...taskB, started_event_id: 0, terminal: true, outcome: 'succeeded' });
  await publishExportWork(page, id, 2, 'succeeded', taskA);
  await page.evaluate(() => { window.exportFixture.rejectStart = true; });
  await tabAction(row, 'export');
  const problem = panel.locator('[data-status="problem"]');
  await problem.locator('.operation-row').click();
  await expect(problem).toContainText('WORKLOAD_EXPORT_BUSY');
  await expect(panel.locator('.operation-target')).toHaveText(['Runner 1', 'Runner 1']);
  await expect(panel.locator('[data-operation-id]').first()).toHaveAttribute('data-operation-id', operationId);
  await expect(active).toBeVisible();
  await problem.getByRole('button', { name: 'Remove from list' }).click();
  await expect(active).toHaveAttribute('data-operation-id', operationId);
  const requests = () => page.evaluate(() => window.exportFixture.requests.filter(({ method }) => method !== 'operations.get'));
  await expect.poll(requests).toMatchObject([{ method: 'inventory', params: { scope, view: 'export' } },
    ...Array.from({ length: 2 }, () => ({ method: 'export.start', params: { scope, workload } }))]);
  const baseArchive = 'C:\\exports\\task-run-AgentRunnerHub-572.zip';
  await page.evaluate(baseArchive => Object.assign(window.exportFixture, {
    archive: baseArchive, baseArchive, rejectStart: false, collision: true, uniqueOperations: 1,
  }), baseArchive);
  await expect(active).toHaveCount(0);
  await page.evaluate(() => { window.exportFixture.workerId = 2; });
  await tabAction(row, 'export');
  const dialog = page.getByRole('dialog', { name: 'Export ZIP' });
  await expect(dialog).toContainText('AgentRunnerHub #572');
  await expect(dialog).toContainText(baseArchive);
  const captured = await panel.locator('[data-operation-id]').getAttribute('data-operation-id');
  await publishExportWork(page, id, 7, 'instruction_admitted', { ...taskB, observation_id: 'terminal:3',
    started_event_id: 0, work_id: { kind: 'task', id: 'task-c' } });
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture, runner = fixture.sessions.get(id);
    runner.feature.config.current.target = 'project:CoreLinkAction';
    runner.connectedRecovery.reference = { ...runner.connectedRecovery.reference,
      repository_namespace: 'project-f60cea7023778d66b16f0f10', task_workload_id: 'task-c' };
    window.exportFixture.archive = undefined;
    await fixture.publish(id);
    const reply = fixture.connectedRecovery(runner);
    fixture.notify(id, 'recovery.changed', { ...reply,
      lifecycle: { ...reply.lifecycle, ownership: 'in_use', terminal: false } });
  }, id);
  await dialog.getByRole('button', { name: 'Create Numbered Copy' }).click();
  await expect(panel.locator('[data-operation-id]')).toHaveAttribute('data-operation-id', captured);
  const archive = 'C:\\exports\\task-run-AgentRunnerHub-572-2.zip';
  await page.evaluate(archive => { window.exportFixture.archive = archive; }, archive);
  await expect.poll(() => page.evaluate(() => window.exportFixture.result)).toMatchObject({
    archive, requestId: captured.split(':').at(-1), sourceTabName: 'Runner 1', outcome: 'success',
  });
  const submitted = await requests();
  expect(submitted.filter(({ method }) => method === 'inventory').map(({ workerId }) => workerId)).toEqual([1]);
  expect(submitted.at(-1)).toMatchObject({ workerId: 2, method: 'export.start', params: { scope, workload, strategy: 'numbered' } });
  await openTabMenu(row);
  await expect(exportItem).toContainText('CoreLinkAction #572');
});

test('Runner tab export keeps the active row through cancellation failure and acknowledgement', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await create(page);
  await publishExportWork(page, await activeFixtureSession(page), 1, 'active');
  await tabAction(page.locator('.runner-row').first(), 'export');
  const panel = page.locator('.hub-operation-panel');
  const operation = panel.locator('[data-operation-id]');
  await panel.locator('.operation-toggle').click();
  await operation.locator('.operation-row').click();
  const id = await operation.getAttribute('data-operation-id');
  const cancel = operation.getByRole('button', { name: 'Cancel Export', exact: true });
  await expect(operation).toHaveAttribute('data-status', 'running');
  await expect(cancel).toHaveCount(0);
  await page.evaluate(() => Object.assign(window.exportFixture, { canCancel: true, cancelError: 'Exact rejection' }));
  await cancel.click();
  await expect(operation).toContainText('CANCEL_REJECTED');
  await expect(operation).toContainText('Exact rejection');
  await expect(operation).toHaveAttribute('data-status', 'running');
  await page.evaluate(() => { window.exportFixture.cancelError = undefined; });
  await cancel.click();
  await expect.poll(() => page.evaluate(() => window.exportFixture.result)).toMatchObject({ method: 'export.cancel', outcome: 'success' });
  await expect(operation).toHaveAttribute('data-operation-id', id);
  expect(await page.evaluate(() => window.exportFixture.requests.filter(({ method }) => method === 'export.cancel')))
    .toEqual(Array.from({ length: 2 }, () => ({ workerId: 1, method: 'export.cancel', params: { operation_id: 'exact-operation' } })));
  await page.evaluate(() => { window.exportFixture.settlement = { status: 'cancelled' }; });
  await expect(panel).toHaveCount(0);
});

test('independent exports and a restart group retain registration order through partial and unknown outcomes', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await page.evaluate(async () => {
    window.exportFixture.uniqueOperations = 1;
    const { RunnerRestarts } = await import('/src/hub/RunnerRestarts.ts');
    const request = RunnerRestarts.prototype.request;
    RunnerRestarts.prototype.request = function (_targets, global) {
      return request.call(this, [{ id: 'held', name: 'Runner 1', ready: () => true,
        restart: () => new Promise(resolve => { window.finishExportTestRestart = resolve; }) }], global);
    };
  });
  await create(page);
  await publishExportWork(page, await activeFixtureSession(page), 1, 'active');
  const row = page.locator('.runner-row').first();
  await tabAction(row, 'export');
  await openAppEntry(page, 'runner', 'restart-all');
  await tabAction(row, 'export');
  const panel = page.locator('.hub-operation-panel');
  const operations = panel.locator('.operation-list > li');
  await panel.locator('.operation-toggle').click();
  await expect(operations.locator(':scope > button :is(.operation-name, .operation-group-name)'))
    .toHaveText(['Export ZIP', 'Restart all Runners', 'Export ZIP']);
  const ids = () => operations.evaluateAll(rows => rows.map(row => row.dataset.operationId));
  const original = await ids();
  expect(new Set(original).size).toBe(3);
  await expect(operations.locator(':scope > button .operation-target')).toHaveText(['Runner 1', '0 / 1', 'Runner 1']);
  await expect(operations.nth(1).locator('.operation-children .operation-target')).toHaveText('Runner 1');
  await expect(operations.last()).toHaveAttribute('data-status', 'running');
  await page.evaluate(() => {
    window.exportFixture.operationResults = { 'operation-2': { status: 'partial', failure_code: 'EXPORT_PARTIAL',
      recommended_action: 'Inspect the original archive', diagnostic: { reason: 'Source disappeared' } } };
    window.exportFixture.observationLost = 'operation-3';
  });
  await expect(panel.locator('.operation-problems')).toHaveText('!2');
  expect(await ids()).toEqual(original);
  await operations.first().locator('.operation-row').click();
  await expect(operations.first()).toContainText('EXPORT_PARTIAL');
  await expect(operations.first()).toContainText('Source disappeared');
  await operations.last().locator('.operation-row').click();
  await expect(operations.last()).toContainText('Outcome unknown');
  await expect(operations.last()).toContainText('Original export connection lost');
  await operations.last().getByRole('button', { name: 'Remove from list' }).click();
  expect(await ids()).toEqual(original.slice(0, 2));
  await page.evaluate(() => window.finishExportTestRestart('restarted'));
  await expect(operations).toHaveCount(1);
  expect(await ids()).toEqual(original.slice(0, 1));
});

for (const choice of ['numbered', 'overwrite', 'backdrop', 'Escape']) {
  test(`Hub export keeps its captured selector through the ${choice} decision`, async ({ page }) => {
    await exportTransport(page, transport);
    await configure(page);
    await create(page);
    const id = await activeFixtureSession(page);
    const row = page.locator('.runner-row').first();
    await openAppEntry(page, 'tools', 'workloads');
    await page.evaluate(() => { window.exportFixture.collision = true; });
    await publishExportWork(page, id, 1, 'active');
    await tabAction(row, 'export');
    const dialog = page.getByRole('dialog', { name: 'Export ZIP' });
    await expect(dialog).toBeVisible();
    const panel = page.locator('.hub-operation-panel');
    const operation = panel.locator('[data-operation-id]');
    const operationId = await operation.getAttribute('data-operation-id');
    await publishExportWork(page, id, 2, 'active', { observation_id: 'terminal:2', started_event_id: 2,
      work_id: { kind: 'direct_turn', id: 'new-work', original_session_id: 'new-session' } });
    const label = { numbered: 'Create Numbered Copy', overwrite: 'Replace Existing ZIP' };
    await expect(dialog.getByRole('button')).toHaveText([label.overwrite, label.numbered]);
    await expect(dialog.getByRole('heading')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    if (label[choice]) await dialog.getByRole('button', { name: label[choice], exact: true }).click();
    else if (choice === 'Escape') await page.keyboard.press('Escape');
    else {
      const { x, y } = await dialog.boundingBox();
      await page.mouse.move(x + 3, y + 3);
      await page.mouse.down();
      await page.mouse.move(x / 2, y);
      await page.mouse.up();
      await expect(dialog).toBeVisible();
      await page.mouse.click(x / 2, y);
    }
    const starts = () => page.evaluate(() => window.exportFixture.requests.filter(item => item.method === 'export.start')
      .map(({ params }) => ({ identity: params.workload.identity, strategy: params.strategy ?? null })));
    const expected = [{ identity: 'original-session', strategy: null }];
    if (label[choice]) expected.push({ identity: 'original-session', strategy: choice });
    await expect.poll(starts).toEqual(expected);
    if (!label[choice]) {
      await expect(dialog).toHaveCount(0);
      await expect(panel).toHaveCount(0);
      await tabAction(row, 'export');
      await expect(dialog).toBeVisible();
      await expect.poll(starts).toEqual([...expected, { identity: 'new-session', strategy: null }]);
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
    } else {
      await expect(operation).toHaveAttribute('data-operation-id', operationId);
      await expect(operation).toHaveAttribute('data-status', 'running');
    }
    expect(await page.evaluate(() => window.exportFixture.windowCalls)).toMatchObject([{ root: expect.any(String) }]);
  });
}

test('the normal and compact Project menus have the same destinations in order', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' });
  });
  await configure(page);
  const entries = page.locator('[data-menu-item^="project-"]:visible');
  const labels = ['Project Management', 'Godot Engine Management', 'New Project', 'Link Existing Project', 'Unlink Project'];
  await openAppMenu(page, 'project');
  await expect(entries).toHaveText(labels);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 440, height: 650 });
  await openAppMenu(page, 'project');
  await expect(entries).toHaveText(labels);
});

async function setupProjectNotifications(page) {
  await transport(page, undefined, { work: true, auto: true, captureHubLog: true });
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'en', theme: 'light', singleEntry: {},
      notificationSounds: { userRequest: 'runner-request.wav', workInterrupted: 'runner-interrupted.wav',
        projectRequest: 'project-request.wav', projectCompleted: 'project-completed.wav', projectFailed: 'project-failed.wav' },
    }));
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' });
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.projectWorkActions = [];
    window.projectEvent = (event, payload) => invoke('plugin:event|emit_to', {
      target: { kind: 'WebviewWindow', label: 'main' }, event, payload,
    });
    native.invoke = async (command, args) => {
      if (command === 'activate_hub' || command === 'plugin:clipboard-manager|write_text') {
        window.projectWorkActions.push(command);
        return;
      }
      if (command === 'project_management_open') {
        window.openedProject = args.destination;
        return window.projectNavigation;
      }
      if (command === 'external_work_observe') {
        window.projectQueue = jobs => args.updates.onmessage({ jobs, terminal: [], capacity: 1, assigned: 0,
          waiting: jobs.length, starting: 0, idle: 0, idleWithLeases: 0, retiring: 0, unavailable: 0 });
        return;
      }
      if (command === 'plugin:event|emit_to' && args.event === 'project-management-operation-cancel') {
        window.projectCancelled = { target: args.target, ...args.payload };
        return;
      }
      if (command === 'desktop_notifications_settings') return;
      if (command === 'desktop_notifications_open') return window.projectEvent('desktop-notifications-ready');
      if (command === 'plugin:event|emit_to' && args.event === 'desktop-notifications-state') {
        window.projectAction = args.payload.action;
        window.projectCards = args.payload.cards;
        window.projectCardGeneration = args.payload.generation;
        return;
      }
      return invoke(command, args);
    };
  });
  await configure(page);
  await page.evaluate(async () => {
    const { NotificationSoundPlayer } = await import('/src/hub/notificationSoundPlayback.ts');
    window.projectSounds = [];
    NotificationSoundPlayer.prototype.notify = async function (sound) {
      window.projectSounds.push(sound);
      return true;
    };
  });
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
}

const updateCards = page => page.evaluate(() => window.projectCards ?? []);
const updateClick = (page, id, intent = 'execute') => page.evaluate(({ id, intent }) =>
  window.projectEvent('desktop-notification-clicked', { id, intent, generation: window.projectCardGeneration }),
{ id, intent });
const settleUpdate = (page, project, operation_id, outcome, completed_at) =>
  page.evaluate(record => window.projectEvent('project-management-event', { kind: 'event', workerId: 1, record }), {
    protocol: 'runner.management.v1', domain: 'project', type: 'event', event: 'project_update_settled',
    operation: 'project_update', operation_id, project, outcome, completed_at,
    state: ({ partial: 'failed', success: 'completed', rejected: 'blocked' })[outcome] ?? outcome,
    diagnostic: outcome === 'success' ? {} : { failure_reason: project + ' ' + outcome },
  });

test('Project Update retries replace only their unresolved result', async ({ page }) => {
  await setupProjectNotifications(page);
  const badge = page.locator('[data-menu-trigger="project"] .project-status-badge');
  const at = n => '2026-12-11T00:00:01.00000' + n + '+00:00';
  const retry = (outcome, n) => settleUpdate(page, 'CrackleMe', 'a'.repeat(32), outcome, at(n));
  await retry('partial', 1);
  await settleUpdate(page, 'CoreLinkAction', 'b'.repeat(32), 'rejected', at(2));
  await expect(badge).toHaveAttribute('data-project-errors', '2');
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 400, height: 550 });
  await expect(page.locator('[data-menu-trigger="compact"] .project-status-badge'))
    .toHaveAttribute('data-project-errors', '2');
  await page.locator('[data-menu-trigger="compact"]').click();
  await appItem(page, 'project').click();
  const panel = page.locator('#application-menu-panel');
  await expect(panel.getByRole('separator')).toHaveCount(2);
  await expect(panel.locator('[data-menu-item="project-unlink"] + hr ~ button')).toHaveCount(2);
  await page.keyboard.press('Tab');
  await page.setViewportSize(viewport);
  await expect.poll(() => updateCards(page)).toMatchObject([{ marker: 'attention' }, { marker: 'failed' }]);
  const [first, other] = await updateCards(page);
  await retry('partial', 3);
  await retry('unverified', 4);
  await expect.poll(() => updateCards(page)).toMatchObject([other, { marker: 'unknown', context: 'CrackleMe unverified' }]);
  await retry('success', 6);
  await retry('success', 6);
  await retry('failed', 5);
  await expect(badge).toHaveAttribute('data-project-errors', '1');
  await expect.poll(() => updateCards(page)).toMatchObject([other, {
    marker: 'idle', promotedSlot: first.id, title: expect.stringContaining('CrackleMe'),
  }]);
  const latest = (await updateCards(page))[1];
  expect(latest.context).toBeFalsy();
  expect(await page.evaluate(() => window.openedProject)).toBeUndefined();
  expect(await page.evaluate(() => window.projectSounds)).toEqual([
    ...Array(4).fill('project-failed.wav'), 'project-completed.wav',
  ]);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords
    .filter(record => record.operation === 'project_update').map(record => record.actual)))
    .toEqual(['partial', 'rejected', 'partial', 'unverified', 'success', 'failed']);
  await updateClick(page, latest.id);
  await expect.poll(() => page.evaluate(() => window.openedProject))
    .toEqual({ page: 'operations', operationId: 'a'.repeat(32), completedAt: at(6) });
  await expect.poll(() => updateCards(page)).toEqual([other]);
});

test('Project Update keeps concurrent requests and dismissed retries independent', async ({ page }) => {
  await setupProjectNotifications(page);
  const at = n => '2026-12-11T00:00:0' + n + '+00:00';
  const settle = (id, outcome, n) => settleUpdate(page, 'CrackleMe', id.repeat(32), outcome, at(n));
  await settle('a', 'partial', 1);
  await settle('b', 'success', 2);
  await settle('c', 'rejected', 1);
  await expect.poll(() => updateCards(page)).toMatchObject([
    { marker: 'attention' }, { marker: 'idle' }, { marker: 'failed' },
  ]);
  const [partial, independent, rejected] = await updateCards(page);
  await updateClick(page, partial.id, 'dismiss');
  await expect.poll(() => updateCards(page)).toEqual([independent, rejected]);
  await settle('a', 'partial', 1);
  await settle('a', 'success', 3);
  await settle('c', 'success', 4);
  await expect.poll(() => updateCards(page)).toMatchObject([independent, { marker: 'idle' },
    { marker: 'idle', promotedSlot: rejected.id }]);
  expect(await page.evaluate(() => window.openedProject)).toBeUndefined();
  const cards = await updateCards(page);
  for (const [index, id, n] of [[1, 'a', 3], [0, 'b', 2], [2, 'c', 4]]) {
    await updateClick(page, cards[index].id);
    await expect.poll(() => page.evaluate(() => window.openedProject))
      .toEqual({ page: 'operations', operationId: id.repeat(32), completedAt: at(n) });
  }
  await expect.poll(() => updateCards(page)).toEqual([]);
});

test('Project Update replacement retires reserved and executing clicks without opening successors', async ({ page }) => {
  await setupProjectNotifications(page);
  const first = '2026-12-11T00:00:01+00:00';
  const last = '2026-12-11T00:00:02+00:00';
  const update = (id, outcome, at) => settleUpdate(page, 'Game', id, outcome, at);
  await update('active', 'partial', first);
  await update('pending', 'partial', first);
  await expect.poll(() => updateCards(page)).toHaveLength(2);
  await page.evaluate(() => {
    window.projectNavigation = new Promise(resolve => { window.releaseProject = resolve; });
  });
  const [active, pending] = await updateCards(page);
  await updateClick(page, active.id);
  await updateClick(page, pending.id);
  await expect.poll(() => updateCards(page)).toMatchObject([{}, { waiting: 1 }]);
  await update('pending', 'success', last);
  await update('active', 'failed', last);
  await expect.poll(() => updateCards(page)).toMatchObject([
    { marker: 'idle', promotedSlot: pending.id }, { marker: 'failed', promotedSlot: active.id },
  ]);
  await updateClick(page, pending.id);
  await page.evaluate(() => window.releaseProject());
  await expect.poll(() => page.evaluate(() => window.projectAction)).toBeNull();
  expect(await page.evaluate(() => window.openedProject))
    .toEqual({ page: 'operations', operationId: 'active', completedAt: first });
  await expect(page.locator('[data-menu-trigger="project"] .project-status-badge'))
    .toHaveAttribute('data-project-errors', '1');
  expect(await updateCards(page)).toHaveLength(2);
  await updateClick(page, (await updateCards(page))[1].id);
  await expect.poll(() => page.evaluate(() => window.openedProject))
    .toEqual({ page: 'operations', operationId: 'active', completedAt: last });
});

test('Project attention uses the desktop popup and exact operation destination', async ({ page }) => {
  await setupProjectNotifications(page);
  const draft = page.locator('.composer textarea');
  await draft.fill('Keep typing');
  await draft.focus();
  const result = { operationId: 'exact-project-attempt', effect: 'publication_retry', project: 'Game',
    outcome: 'unverified', cause: 'Inspect the operation before retrying.' };
  const update = (results, requestFailures = [], requests = [], jobs = []) => page.evaluate(({ results, requestFailures, requests, jobs }) =>
    window.projectEvent('project-management-update',
      { active: 2, results, requests, requestFailures, drained: false, jobs }), { results, requestFailures, requests, jobs });
  const job = { jobId: 'queued-game', effect: 'settings', project: 'Game', status: 'pending', cancellable: true };
  await update([], [], [], [job]);
  await page.locator('.hub-operation-panel .operation-toggle').click();
  const row = page.locator('[data-operation-id="project-management:queued-game"]');
  await expect(row).toHaveAttribute('data-status', 'pending');
  await row.locator('.operation-row').click();
  const cancel = row.getByRole('button', { name: 'Cancel operation' });
  await expect(cancel).toHaveCount(0);
  async function cancelProjectOperation() {
    await page.evaluate(() => { window.projectCancelled = undefined; });
    await cancel.click();
    await expect.poll(() => page.evaluate(() => window.projectCancelled)).toEqual({
      target: { kind: 'WebviewWindow', label: 'project-management' }, jobId: job.jobId,
    });
  }
  await page.evaluate(id => window.projectQueue([
    { key: { owner: 'project-management', id }, method: 'project.settings.apply', state: 'queued' },
  ]), job.jobId);
  await cancelProjectOperation();
  await page.evaluate(() => window.projectQueue([]));
  await update([], [], [], [{ ...job, status: 'running' }]);
  await expect(row).toHaveAttribute('data-status', 'running');
  await cancelProjectOperation();
  await update([], [], [], [{ ...job, status: 'running', cancellable: false }]);
  await expect(row).toHaveAttribute('data-status', 'running');
  await expect(row.getByRole('button', { name: 'Cancel operation' })).toHaveCount(0);
  await update([]);
  await expect(row).toHaveCount(0);
  await draft.focus();
  await update([result, result]);
  await expect(draft).toBeFocused();
  const badge = page.locator('[data-menu-trigger="project"] .project-status-badge');
  await expect(badge.locator('.project-status-error')).toHaveText('1');
  await expect(badge.locator('.project-status-active')).toHaveText('2');
  await expect(badge).toHaveAttribute('data-project-active', '2');
  const cards = () => page.evaluate(() => window.projectCards);
  await expect.poll(cards).toMatchObject([{ heading: 'Project Management', marker: 'unknown', context: result.cause,
    id: JSON.stringify(['project', JSON.stringify([result.operationId, result.outcome])]) }]);
  expect((await cards())[0].title).toContain('Game');
  const rejected = { requestNoticeId: 'request:1', effect: 'create', project: 'Fresh', outcome: 'rejected' };
  const uncertain = { ...rejected, requestNoticeId: 'request:2', effect: 'settings', outcome: 'unverified' };
  await update([result], [rejected, uncertain]);
  await expect(badge).toHaveAttribute('data-project-errors', '3');
  for (const failure of [rejected, uncertain]) {
    await expect.poll(cards).toEqual(expect.arrayContaining([expect.objectContaining({
      id: JSON.stringify(['project', failure.requestNoticeId]),
      marker: failure.outcome === 'unverified' ? 'unknown' : 'failed',
    })]));
    await page.evaluate(id => window.projectEvent('desktop-notification-clicked',
      { id: JSON.stringify(['project', id]), generation: 0, intent: 'execute' }),
      failure.requestNoticeId);
    await expect.poll(() => page.evaluate(() => window.openedProject))
      .toEqual({ page: 'diagnostic', requestNoticeId: failure.requestNoticeId });
  }
  await expect(badge).toHaveAttribute('data-project-errors', '1');
  const { cause, ...attempt } = result;
  const success = { ...attempt, outcome: 'success', presentationCode: 'READBACK_FAILED' };
  await update([success, success, result]);
  const completionCard = JSON.stringify(['project', JSON.stringify([success.operationId, 'success'])]);
  await expect.poll(cards).toEqual(expect.arrayContaining([expect.objectContaining({
    id: completionCard, marker: 'idle', title: 'Game Publication retry completed.', context: 'READBACK_FAILED',
  })]));
  await expect(badge).toHaveAttribute('data-project-errors', '1');
  for (const id of [completionCard, JSON.stringify(['project', JSON.stringify([result.operationId, result.outcome])])]) {
    await page.evaluate(id => {
      window.openedProject = undefined;
      return window.projectEvent('desktop-notification-clicked', { id, generation: 0, intent: 'execute' });
    }, id);
    await expect.poll(() => page.evaluate(() => window.openedProject))
      .toEqual({ page: 'operations', operationId: result.operationId });
    await expect.poll(async () => (await cards()).some(card => card.id === id)).toBe(false);
  }
  const entries = () => page.evaluate(() => window.__nativeFixture.logRecords.filter(record =>
    record.component === 'project' && record.expected === 'confirmed-outcome'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.filter(record =>
    record.component === 'project' && record.expected === 'request-admission').map(record => record.actual)))
    .toEqual(['rejected', 'unverified']);
  await expect.poll(async () => (await entries()).map(entry => entry.actual)).toEqual(['unverified', 'success']);
  await expect(badge.locator('.project-status-error')).toHaveCount(0);
  await expect(draft).toHaveValue('Keep typing');
  await update([result, { ...result, operationId: 'cancelled-operation', outcome: 'cancelled' },
    { ...result, operationId: 'unchanged-operation', outcome: 'unchanged' }]);
  await expect.poll(async () => (await entries()).map(entry => entry.actual))
    .toEqual(['unverified', 'success', 'cancelled', 'unchanged']);
  await expect(badge).toHaveAttribute('data-project-errors', '0');
  await expect.poll(cards).toEqual([]);
  expect(await page.evaluate(() => window.projectWorkActions)).toEqual([]);
  await update([], [], [{ ...result, identity: 'required-action', outcome: 'required' }]);
  await expect.poll(cards).toMatchObject([{ id: JSON.stringify(['project', 'required-action']), marker: 'attention' }]);
  await update([]);
  await expect.poll(cards).toEqual([]);
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await expect(appItem(page, 'notification-popups')).toHaveAccessibleName('알림 팝업');
  await appItem(page, 'notification-popups').click();
  const whileDisabled = { ...success, operationId: 'disabled-success' };
  await update([{ ...result, operationId: 'disabled-project', outcome: 'failed' }, whileDisabled]);
  await expect(badge).toHaveAttribute('data-project-errors', '1');
  await expect.poll(cards).toEqual([]);
  await appItem(page, 'notification-popups').click();
  await update([{ ...result, operationId: 'disabled-project', outcome: 'failed' }, whileDisabled]);
  await expect.poll(cards).toEqual([]);
  expect(await page.evaluate(() => window.projectSounds)).toEqual([
    'project-failed.wav', 'project-failed.wav', 'project-failed.wav', 'project-completed.wav',
    'project-request.wav', 'project-failed.wav', 'project-completed.wav',
  ]);
  const settle = (completed_at, outcome) => page.evaluate(({ completed_at, outcome }) =>
    window.projectEvent('project-management-event', { kind: 'event', workerId: 1, record: {
      protocol: 'runner.management.v1', domain: 'project', type: 'event', event: 'project_update_settled',
      operation_id: 'external-update', operation: 'project_update', project: 'Game',
      state: outcome === 'failed' ? 'failed' : 'completed', outcome, completed_at,
    } }), { completed_at, outcome });
  const completedAt = '2026-12-11T00:00:03+00:00';
  await settle('2026-12-11T00:00:01+00:00', 'failed');
  await settle('2026-12-11T00:00:02+00:00', 'success');
  await settle(completedAt, 'success');
  await settle(completedAt, 'success');
  await settle('2026-12-11T00:00:04+00:00', 'unchanged');
  await settle('2026-12-11T00:00:05+00:00', 'cancelled');
  await expect.poll(async () => (await cards()).map(card => card.marker)).toEqual(['idle', 'idle']);
  await expect(badge).toHaveAttribute('data-project-errors', '1');
  const [recovered] = await cards();
  await updateClick(page, recovered.id);
  await expect.poll(() => page.evaluate(() => window.openedProject))
    .toEqual({ page: 'operations', operationId: 'external-update', completedAt: '2026-12-11T00:00:02+00:00' });
  expect(await page.evaluate(() => window.projectSounds.slice(7))).toEqual([
    'project-failed.wav', 'project-completed.wav', 'project-completed.wav',
  ]);
  await page.evaluate(completedAt => window.projectEvent('desktop-notification-clicked', {
    id: JSON.stringify(['project', JSON.stringify(['external-update', completedAt, 'success'])]),
    generation: window.projectCardGeneration, intent: 'execute',
  }), completedAt);
  await expect.poll(() => page.evaluate(() => window.openedProject))
    .toEqual({ page: 'operations', operationId: 'external-update', completedAt });
  await page.evaluate(() => window.projectEvent('project-management-event', {
    kind: 'update_watch_failure', workerId: 1, detail: 'Runner closed (exit 5)',
  }));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords
    .find(record => record.operation === 'watch-project-updates'))).toMatchObject({
    actual: 'Runner closed  exit 5', code: 'PROJECT_MANAGEMENT_UPDATE_WATCH_FAILED',
  });
});

async function setupTaskNotifications(page, desktopWorkPopups = true, userRequest = 'request.wav', workCompleted = 'done.wav') {
  await exportTransport(page, transport);
  await page.addInitScript(({ desktopWorkPopups, userRequest, workCompleted }) => {
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups,
      desktopWorkCopyRevision: true, workCompletionUrlEnabled: true,
      notificationSounds: { userRequest, workInterrupted: 'interrupt.wav', workCompleted },
    }));
  }, { desktopWorkPopups, userRequest, workCompleted });
  await configure(page);
  await page.evaluate(async () => {
    const { NotificationSoundPlayer } = await import('/src/hub/notificationSoundPlayback.ts');
    window.exportFixture.sounds = [];
    NotificationSoundPlayer.prototype.notify = async sound => !!window.exportFixture.sounds.push(sound);
  });
  await create(page);
  return activeFixtureSession(page);
}

const requestEvents = page => page.evaluate(() => ({
  cards: window.exportFixture.cards.map(({ heading, context }) => [heading, context]),
  sounds: window.exportFixture.sounds,
}));

async function browserWait(page, id, request_id, state = 'waiting', options = {}) {
  await page.evaluate(async ({ id, request_id, state, options }) => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    s.feature.config.current.run_mode = options.mode ?? 'direct-run';
    s.feature.mode = 'rejected-before-work';
    s.control.activity = state === 'waiting' ? 'attention' : 'running';
    s.control.observation.attention.foreground_interaction_active = !!options.foreground;
    s.control.observation.direct_user_action = { kind: 'browser_authentication', request_id, state,
      waiting_since: '2026-12-16T08:00:00Z', elapsed: options.elapsed, response: 'excluded' };
    s.incomplete = !!options.incomplete;
    await f.publish(id);
  }, { id, request_id, state, options });
}

test('DirectRun browser authentication follows the originating composer through rejection and resume', async ({ page }) => {
  const first = await setupTaskNotifications(page);
  await create(page);
  const second = await activeFixtureSession(page);
  await browserWait(page, first, 'A', 'waiting', { foreground: true });
  await browserWait(page, first, 'A', 'waiting', { incomplete: true });
  await browserWait(page, first, 'A', 'waiting', { elapsed: 300 });
  const marker = page.locator('.runner-row .status-dot.attention');
  await expect(marker).toHaveAccessibleName('Complete browser sign-in, then reply in Runner');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await expect(marker).toHaveAttribute('title', /브라우저에서 로그인 후 Runner에 응답하세요/);
  await chooseAppPreference(page, 'settings', 'language', 'en');
  await page.keyboard.press('Escape');
  const card = ['User Request', 'Complete browser sign-in, then reply in Runner · Direct Run'];
  await expect.poll(() => requestEvents(page)).toEqual({ cards: [card], sounds: ['request.wav'] });
  await browserWait(page, second, 'A');
  await expect.poll(() => requestEvents(page)).toEqual({ cards: [card, card], sounds: Array(2).fill('request.wav') });
  await page.evaluate(() => {
    const f = window.exportFixture;
    return window.exportEvent('desktop-notification-clicked', {
      id: f.cards[0].id, generation: f.settings.generation, intent: 'execute',
    });
  });
  await expect.poll(() => activeFixtureSession(page)).toBe(first);
  const input = page.locator('textarea[data-instruction]');
  await expect(input).toBeEnabled();
  const message = '  Check again\nsecond line  ';
  await input.fill(message);
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.at(-1)))
    .toMatchObject({ id: first, instruction: message });
  for (const command of ['/resume', '/resume Not now\nplease stop']) {
    await input.fill(command);
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.at(-1))).toEqual({ id: first, command });
  }
  await browserWait(page, first, 'A');
  await expect(marker).toHaveCount(2);
  await browserWait(page, first, 'A', 'responded');
  await browserWait(page, second, 'A', 'cancelled');
  await expect(marker).toHaveCount(0);
  await expect.poll(() => requestEvents(page)).toEqual({ cards: [], sounds: Array(2).fill('request.wav') });
  await browserWait(page, first, 'B');
  await expect.poll(() => requestEvents(page)).toEqual({ cards: [card], sounds: Array(3).fill('request.wav') });
});


test('IssueRun requests retain independent groups and versions across partial resolution', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const observe = (state_revision, ...requirements) => page.evaluate(async ({ id, state_revision, requirements }) => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    s.feature.config.current.run_mode = 'issue-run';
    s.control.activity = requirements.length ? 'attention' : 'running';
    s.control.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1',
      issue_run_id: 'ir', state_revision, status: requirements.length ? 'required' : 'not_required', requirements };
    await f.publish(id);
  }, { id, state_revision, requirements });
  const clarification = { kind: 'clarification', request_key: 'turn', request_version: 'digest',
    work_group_id: '', waiting_since: '2026-12-16T08:00:00Z' };
  const a = { ...clarification, kind: 'human_request', request_key: 'one', work_group_id: 'wg-a' };
  const b = { ...a, kind: 'dialogue', request_key: 'two', work_group_id: 'wg-b' };
  const updated = { ...a, request_version: 'changed' };
  const check = (sounds, ...labels) => expect.poll(async () => {
    const events = await requestEvents(page);
    return [events.sounds, events.cards.map(([, context]) => context.split(' · ')[0])];
  }).toEqual([Array(sounds).fill('request.wav'), labels]);
  await observe(0, { ...clarification, kind: 'discussion' });
  await check(1, 'Discussion reply needed');
  await observe(1, clarification);
  await check(2, 'Clarification needed');
  await observe(2, a);
  await observe(3, a, b);
  await check(4, 'User input needed', 'Dialogue reply needed');
  await observe(4, b, updated);
  await check(5, 'Dialogue reply needed', 'User input needed');
  await observe(5, updated);
  await observe(4, b, updated);
  await check(5, 'User input needed');
  await observe(6);
  await observe(5, updated);
  await check(5);
  await expect(page.locator('.runner-row .status-dot')).toHaveAccessibleName('Running');
});


test('Issue completion takes the request slot before stale control cleanup', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const work = { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir' } };
  await publishExportWork(page, id, 1, 'active', work);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    s.feature.config.current.run_mode = 'issue-run';
    s.control.activity = 'attention';
    s.control.observation.issue_run_user_action = { schema_version: 'issue-run-user-action-v1',
      issue_run_id: 'ir', state_revision: 1, status: 'required', requirements: [
        { kind: 'clarification', request_key: 'turn', request_version: 'v', work_group_id: '', waiting_since: 'now' },
      ] };
    await f.publish(id);
  }, id);
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await expect.poll(cards).toMatchObject([{ heading: 'User Request' }]);
  const [old] = await cards();
  await publishExportWork(page, id, 2, 'succeeded', { ...work, terminal: true, outcome: 'succeeded', owner_revision: 2 });
  await expect.poll(cards).toMatchObject([{ heading: 'Work Completed', promotedSlot: old.id }]);
});

test('Browser request preferences and stale clicks remain scoped to the authenticated session', async ({ page }) => {
  const first = await setupTaskNotifications(page, true, null);
  await create(page);
  const second = await activeFixtureSession(page);
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  const click = () => page.evaluate(() => {
    const f = window.exportFixture;
    return window.exportEvent('desktop-notification-clicked', {
      id: f.cards[0].id, generation: f.settings.generation, intent: 'execute',
    });
  });
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'work-activate-hub').click();
  await page.keyboard.press('Tab');
  await browserWait(page, first, 'one');
  await expect.poll(cards).toHaveLength(1);
  await click();
  await expect.poll(cards).toHaveLength(0);
  expect(await activeFixtureSession(page)).toBe(second);
  expect(await page.evaluate(() => window.exportFixture.actions)).toEqual([]);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'work-activate-hub').click();
  await page.keyboard.press('Tab');
  await browserWait(page, first, 'two');
  await expect.poll(cards).toHaveLength(1);
  await page.evaluate(() => { window.exportFixture.holdAction = 'activate_hub'; });
  await click();
  await expect.poll(() => page.evaluate(() => typeof window.exportFixture.finishAction)).toBe('function');
  await page.evaluate(async id => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    const old = await window.__TAURI_INTERNALS__.invoke('runner_observe', { id });
    s.control.presentationGeneration++;
    s.control.runnerSessionId = 'successor';
    s.control.activity = 'idle';
    delete s.control.observation.direct_user_action;
    await f.publish(id);
    s.channel.onmessage({ type: 'control', id, update: { kind: 'snapshot', snapshot: old } });
    window.exportFixture.finishAction();
  }, first);
  await expect.poll(() => requestEvents(page)).toEqual({ cards: [], sounds: [] });
  expect(await activeFixtureSession(page)).toBe(second);
  await expect(page.locator('.status-dot.attention')).toHaveCount(0);
});

test('Pure Direct authentication with popups off survives notification owner reattachment', async ({ page }) => {
  const id = await setupTaskNotifications(page, false);
  await browserWait(page, id, 'wait', 'waiting', { mode: 'pure-direct-run' });
  await expect.poll(() => requestEvents(page)).toEqual({ cards: [], sounds: ['request.wav'] });
  const events = await page.evaluate(async id => {
    const { HubWorkNotifications } = await import('/src/hub/HubWorkNotifications.ts');
    const { checkpoint, retained } = await import('/src/hub/hubAttachment.ts');
    const snapshot = await window.__TAURI_INTERNALS__.invoke('runner_observe', { id });
    const view = { id: 'restored-auth', status: 'running' }, key = 'notices:' + view.id;
    const control = { snapshot, observationFresh: true, work: {},
      operations: { takeOutcomes: () => [] }, typedRun: { observedRuns: [] } };
    const events = [], session = { view, control };
    const mount = async () => {
      const stop = new HubWorkNotifications(item => events.push(item.sound), () => ({ id: 'card' }), () => {})
        .subscribe({ subscribe: () => () => {}, subscribeWork: () => () => {},
          getSnapshot: () => [view], get: () => session });
      await checkpoint(key, retained(key));
      stop();
    };
    await mount();
    await mount();
    snapshot.observation.direct_user_action.state = 'cancelled';
    await mount();
    await mount();
    return [events, retained(key).cards];
  }, id);
  expect(events).toEqual([['userRequest'], []]);
});


async function taskActivity(page, id, activity) {
  await page.evaluate(async ({ id, activity }) => {
    const f = window.__nativeFixture, session = f.sessions.get(id);
    const { observation } = session.control;
    session.feature.config.current.run_mode = 'task-run';
    session.control.activity = activity;
    observation.execution.lifecycle_state = activity === 'running' ? 'EXECUTING' : 'TASK_SUSPENDED';
    observation.attention.suspension_status = activity === 'running' ? 'inactive' : 'active';
    await f.publish(id);
  }, { id, activity });
}

test('a held notice checkpoint keeps event order through failure, recovery and publication', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  await taskActivity(page, id, 'running');
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args, ...rest) => {
      if (command === 'hub_checkpoint' && args.key.startsWith('notices:') && !window.releaseNotice)
        await new Promise(resolve => { window.releaseNotice = resolve; });
      return invoke(command, args, ...rest);
    };
  });
  const task = { run_mode: 'task-run', work_id: { kind: 'task', id: 'held' }, owner: 'task_lifecycle' };
  await publishExportWork(page, id, 1, 'active', task);
  await publishExportWork(page, id, 2, 'failed', { ...task, terminal: false });
  await page.waitForFunction(() => !!window.releaseNotice);
  await publishExportWork(page, id, 3, 'active', task);
  await publishExportWork(page, id, 4, 'active', { ...task, result: { published_revision: 'final' } });
  await publishExportWork(page, id, 5, 'suspended', { ...task, interruption_event_id: 2, outcome: 'interrupted' });
  await page.evaluate(() => window.releaseNotice());
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards)).toMatchObject([{ heading: 'Task Published' }]);
  expect(await page.evaluate(() => window.exportFixture.sounds)).toEqual(['interrupt.wav', 'done.wav']);
});

test('Task interruptions arrive before session updates and stay independent across tabs', async ({ page }) => {
  const first = await setupTaskNotifications(page);
  await create(page);
  const second = await activeFixtureSession(page);
  const work = { run_mode: 'task-run', work_id: { kind: 'task', id: 'job-42' }, execution_id: 'one' };
  const incident = { ...work, owner: 'task_suspension', outcome: 'interrupted', interruption_event_id: 2 };
  const notices = () => page.evaluate(() => [window.exportFixture.cards.map(c => c.heading), window.exportFixture.sounds]);
  for (const id of [first, second]) {
    await taskActivity(page, id, 'running');
    await publishExportWork(page, id, 1, 'active', work);
    for (const event of [2, 2, 3]) await publishExportWork(page, id, event, 'suspended', incident);
  }
  await expect.poll(notices).toEqual([Array(2).fill('Work Interrupted'), Array(2).fill('interrupt.wav')]);
  await taskActivity(page, first, 'suspended');
  await expect(page.locator('.runner-row .status-dot.suspended')).toHaveCount(1);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, session = f.sessions.get(id);
    Object.assign(session, { subscription: null, incomplete: true });
    await f.publish(id);
    Object.assign(session, { subscription: 2, incomplete: false });
    await f.publish(id);
  }, first);
  await publishExportWork(page, first, 4, 'suspended', incident);
  await publishExportWork(page, first, 5, 'active', work);
  await taskActivity(page, first, 'running');
  await expect(page.locator('.runner-row .status-dot.suspended')).toHaveCount(0);
  await publishExportWork(page, first, 3, 'suspended', { ...incident, interruption_event_id: 3 });
  await publishExportWork(page, first, 6, 'suspended', { ...incident, interruption_event_id: 6 });
  await expect.poll(notices).toEqual([Array(2).fill('Work Interrupted'), Array(3).fill('interrupt.wav')]);
  await publishExportWork(page, first, 7, 'active', work);
  const published = { ...work, terminal: true, outcome: 'succeeded', result: { published_revision: 'published' } };
  for (const event of [8, 9]) await publishExportWork(page, first, event, 'succeeded', published);
  await expect.poll(notices).toEqual([['Work Interrupted', 'Task Published'],
    [...Array(3).fill('interrupt.wav'), 'done.wav']]);
});

test('Execution and publication failures without a published revision only interrupt', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  for (const [index, code] of ['EXECUTION_FAILED', 'PUBLICATION_FAILED'].entries()) {
    const start = 1 + 2 * index;
    const work = { run_mode: 'task-run', work_id: { kind: 'task', id: code },
      observation_id: 'terminal:' + start, started_event_id: start };
    await publishExportWork(page, id, start, 'active', work);
    await publishExportWork(page, id, start + 1, 'failed', { ...work, code, owner: 'task_lifecycle',
      result: { revision: 'candidate' } });
  }
  await expect.poll(() => page.evaluate(() => [window.exportFixture.cards.map(c => c.heading), window.exportFixture.sounds]))
    .toEqual([Array(2).fill('Work Interrupted'), Array(2).fill('interrupt.wav')]);
  await expect(page.locator('.unread-completion')).toHaveCount(0);
});

for (const popup of [true, false]) test(`Authentication recovery respects popup=${popup} and silent=${popup}`, async ({ page }) => {
  const id = await setupTaskNotifications(page, popup, popup ? null : 'request.wav');
  await page.evaluate(async id => {
    const f = window.__nativeFixture, session = f.sessions.get(id);
    session.feature.config.current.run_mode = 'task-run';
    session.control.activity = 'attention';
    session.control.observation.execution.lifecycle_state = 'AWAITING_USER_COMMAND';
    session.control.observation.attention.awaiting_user_command_reason = 'authentication_recovery';
    await f.publish(id);
    await f.publish(id);
  }, id);
  await expect(page.locator('.runner-row .status-dot.attention')).toBeVisible();
  await expect.poll(() => page.evaluate(() => [window.exportFixture.cards.map(c => c.heading), window.exportFixture.sounds]))
    .toEqual(popup ? [['User Request'], []] : [[], ['request.wav']]);
});

test('Restored Task interruptions deduplicate without a session refresh', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  await taskActivity(page, id, 'suspended');
  const result = await page.evaluate(async id => {
    const { HubWorkNotifications } = await import('/src/hub/HubWorkNotifications.ts');
    const { checkpoint, retained } = await import('/src/hub/hubAttachment.ts');
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const snapshot = await window.__TAURI_INTERNALS__.invoke('runner_observe', { id });
    const view = { id: 'restore-suspension', status: 'running' };
    const key = 'notices:' + view.id;
    const control = { snapshot, observationFresh: true,
      work: { hasConfirmedStart: () => true }, operations: { takeOutcomes: () => [] }, typedRun: { observedRuns: [] } };
    const session = { view, control }, deliveries = [], orders = [];
    let update, notify;
    const mount = () => new HubWorkNotifications(item => deliveries.push(item.sound), notice => {
      orders.push(notice.replacement);
      return { id: 'new' };
    }, () => {})
      .subscribe({ subscribe(fn) { update = fn; return () => {}; }, subscribeWork(fn) { notify = fn; return () => {}; },
        getSnapshot: () => [view], get: () => session });
    const stop = mount();
    const work = terminalWork(1, 2, { run_mode: 'task-run', work_id: { kind: 'task', id: 'job-42' },
      started_event_id: 1, state: 'suspended', owner: 'task_suspension', outcome: 'interrupted', interruption_event_id: 2 });
    notify(session, { work });
    await checkpoint(key, retained(key));
    const before = deliveries.slice();
    stop();
    const restore = mount();
    notify(session, { work });
    snapshot.observationSerial++;
    update();
    notify(session, { work: { ...work, event_id: 3 } });
    await checkpoint(key, retained(key));
    const claims = retained(key).interruptions.length;
    const success = { workId: JSON.stringify(['task', 'job-42', '']), revision: 'recovered' };
    notify(session, { work: { ...work, event_id: 4, state: 'succeeded', terminal: true, outcome: 'succeeded' } }, success);
    await checkpoint(key, retained(key));
    restore();
    const again = mount();
    notify(session, { work: { ...work, event_id: 3, interruption_event_id: 3 } });
    notify(session, { work: { ...work, event_id: 5, interruption_event_id: 5 } });
    await checkpoint(key, retained(key));
    again();
    return { before, deliveries, claims, orders };
  }, id);
  expect(result).toMatchObject({ before: ['workInterrupted'], deliveries: ['workInterrupted', 'workCompleted'], claims: 1 });
  expect(result.orders).toHaveLength(2);
  expect(result.orders[1].key).toBe(result.orders[0].key);
  expect(result.orders[1].revision).toBeGreaterThan(result.orders[0].revision);
});

test('Task Run requests require independent attention during merge and repair', async ({ page }) => {
  await exportTransport(page, transport);
  await page.addInitScript(audio => {
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
      notificationSounds: { userRequest: 'request.wav' },
    }));
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.requestSounds = [];
    native.invoke = (command, args) => {
      if (command === 'list_notification_sounds') return Promise.resolve(['request.wav']);
      if (command !== 'read_notification_sound') return invoke(command, args);
      window.requestSounds.push(args.name);
      return Promise.resolve(Uint8Array.from(audio).buffer);
    };
  }, [...fixtureWav()]);
  await configure(page);
  await create(page);
  const id = await activeFixtureSession(page);
  const observe = (lifecycle_state, attention, mode = 'task-run', request) => page.evaluate(async ({
    id, lifecycle_state, attention, mode, request,
  }) => {
    const f = window.__nativeFixture, session = f.sessions.get(id);
    const observation = session.control.observation;
    session.feature.config.current.run_mode = mode;
    observation.execution = { ...observation.execution, lifecycle_state, workflow_kind: 'task' };
    observation.attention = { ...observation.attention, ...attention };
    observation.issue_run_user_action = request;
    await f.publish(id);
  }, { id, lifecycle_state, attention, mode, request });
  const cards = () => page.evaluate(() => window.exportFixture.cards.map(card => card.heading));
  const sounds = () => page.evaluate(() => window.requestSounds);
  const expectRequests = (count, active = 1) => expect.poll(async () => [await cards(), await sounds()])
    .toEqual([Array(active).fill('User Request'), Array(count).fill('request.wav')]);
  await observe('PUBLICATION_CONVERGING');
  await observe('MERGE_REQUIRED', { foreground_interaction_active: true });
  await observe('MERGE_REQUIRED', { foreground_interaction_active: false });
  await observe('MERGE_REQUIRED', { restart_confirmation_required: true });
  await expectRequests(1);
  await observe('MERGE_REQUIRED');
  await page.evaluate(async id => {
    const f = window.__nativeFixture, session = f.sessions.get(id);
    Object.assign(session, { subscription: null, incomplete: true });
    await f.publish(id);
    Object.assign(session, { subscription: 2, incomplete: false });
    await f.publish(id);
  }, id);
  await observe('MERGE_REQUIRED');
  await expectRequests(1);

  await observe('REVALIDATION_REQUIRED', { restart_confirmation_required: false });
  await observe('VALIDATING');
  await observe('REPAIRING_WITH_CHILD');
  await observe('REVALIDATING_AFTER_REPAIR');
  await observe('REPAIR_EXHAUSTED');
  await observe('TASK_SUSPENDED', { suspension_status: 'active', awaiting_user_command_reason: 'task_suspended' });
  await observe('AWAITING_USER_COMMAND', { suspension_status: 'inactive', awaiting_user_command_reason: '' });
  await observe('AWAITING_USER_COMMAND', { awaiting_user_command_reason: 'authentication_recovery' });
  await expectRequests(2);
  await observe('INTERACTIVE_READY', { awaiting_user_command_reason: '', account_setup_required: true });
  await expectRequests(3);
  const issueRequest = { schema_version: 'issue-run-user-action-v1', issue_run_id: 'issue-attention',
    state_revision: 1, status: 'required', requirements: [{ kind: 'approval', request_key: 'action', request_version: 'digest',
      work_group_id: '', waiting_since: '' }] };
  await observe('INTERACTIVE_READY', { account_setup_required: false }, 'issue-run', issueRequest);
  await expectRequests(4);
  await observe('INTERACTIVE_READY', { account_setup_required: true }, 'issue-run', issueRequest);
  await expectRequests(5, 2);
  await observe('INTERACTIVE_READY', { account_setup_required: false }, 'issue-run', issueRequest);
  await expectRequests(5);
  await observe('AWAITING_RESTART_CONFIRMATION', {}, 'issue-run', issueRequest);
  await expectRequests(6, 2);
  await observe('AWAITING_RESTART_CONFIRMATION', { restart_confirmation_required: true }, 'issue-run', issueRequest);
  await expectRequests(6, 2);
  await observe('INTERACTIVE_READY', { restart_confirmation_required: false });
  await observe('INTERACTIVE_READY', { termination_confirmation_active: true });
  await expectRequests(7);
  await observe('INTERACTIVE_READY', { termination_confirmation_active: false });
  let count = 7;
  for (const mode of ['direct-run', 'pure-direct-run', 'subagent-run']) {
    await observe('AWAITING_USER_COMMAND', { awaiting_user_command_reason: 'authentication_recovery' }, mode);
    await expectRequests(++count);
    await observe('INTERACTIVE_READY', { awaiting_user_command_reason: '' }, mode);
  }
});

test('Auto Resume without restart keeps the Task through waiting and publishes once', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const cards = () => page.evaluate(() => window.exportFixture.cards.map(card => card.heading));
  const update = (event, state, fields = {}) => publishExportWork(page, id, event, state, {
    run_mode: 'task-run', work_id: { kind: 'task', id: 'same-task' }, ...fields,
  });
  await update(1, 'active');
  await update(2, 'suspended', { owner: 'task_suspension' });
  await update(3, 'active', { execution_id: 'resume', result: { revision: 'candidate' } });
  expect(await cards()).toEqual([]);
  await expect(page.locator('.unread-completion')).toHaveCount(0);
  const publication = { execution_id: 'resume', result: { published_revision: 'published' } };
  await update(4, 'active', publication);
  await expect.poll(cards).toEqual(['Task Published']);
  await expect(page.locator('.unread-completion')).toBeVisible();
  await page.locator('.runner-row .nav-row').click();
  await update(5, 'succeeded', { ...publication, terminal: true, outcome: 'succeeded' });
  expect(await cards()).toEqual(['Task Published']);
  await expect(page.locator('.unread-completion')).toHaveCount(0);
});

test('Single Entry preparation failure uses the assigned tab and never opens its completion URL', async ({ page }) => {
  await exportTransport(page, (p, root, options) => transport(p, root, { ...options, workMode: 'dispatch' }));
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
      workCompletionUrlEnabled: true, singleEntryCompletionUrl: { url: 'https://example.org/', trigger: 'none' },
    }));
  });
  await configure(page);
  const input = page.locator('textarea[data-instruction]');
  await input.fill('Fail preparation');
  await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.sessions.get('pty-1')?.feature.work?.state))
    .toBe('dispatching');
  await page.evaluate(() => {
    const f = window.__nativeFixture, feature = f.sessions.get('pty-1').feature;
    const work = { ...feature.work, admission: 'admitted', state: 'failed', terminal: true, outcome: 'failed',
      event_id: feature.work.event_id + 1, result: { execution_outcome: 'not_started' }, code: 'PRE_ALLOCATION' };
    feature.work = work;
    feature.observations.set(work.observation_id, work);
    f.notify('pty-1', 'work.changed', { change: 'updated', work });
  });
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards)).toMatchObject([
    { heading: 'Task Preparation Failed', title: 'Runner 1', context: 'Work ended · PRE_ALLOCATION' },
  ]);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.evaluate(() => window.exportEvent('desktop-notification-clicked', {
    id: window.exportFixture.cards[0].id, generation: window.exportFixture.settings.generation, intent: 'execute',
  }));
  await expect(page.locator('.runner-row.active')).toContainText('Runner 1');
  await expect(page.locator('.work-url-bookmark')).toHaveClass(/configured/);
  expect(await page.evaluate(() => window.exportFixture.actions.map(([command]) => command))).toEqual(['activate_hub']);
});

test('preparation sound remains independent of disabled popups and deduplicates by observation', async ({ page }) => {
  await exportTransport(page, transport);
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: false,
      notificationSounds: { workInterrupted: 'interrupt.wav' },
    }));
  });
  await configure(page);
  await page.evaluate(async () => {
    const { NotificationSoundPlayer } = await import('/src/hub/notificationSoundPlayback.ts');
    window.exportFixture.sounds = [];
    NotificationSoundPlayer.prototype.notify = async sound => { window.exportFixture.sounds.push(sound); return true; };
  });
  await create(page);
  const id = await activeFixtureSession(page);
  for (const event of [1, 2]) await publishExportWork(page, id, event, 'suspended', {
    run_mode: 'task-run', work_id: { kind: 'task', id: 'retained' }, started_event_id: 0, execution_id: '',
    outcome: 'failed', result: { execution_outcome: 'not_started' },
  });
  await expect.poll(() => page.evaluate(() => window.exportFixture.sounds)).toEqual(['interrupt.wav']);
  expect(await page.evaluate(() => window.exportFixture.cards)).toEqual([]);
});

test('preparation survives allocation and replaces with Task publication', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  await taskActivity(page, id, 'running');
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await publishExportWork(page, id, 1, 'suspended', { run_mode: 'task-run', work_id: null,
    started_event_id: 0, execution_id: '', outcome: 'failed', result: { execution_outcome: 'not_started' } });
  await expect.poll(cards).toMatchObject([{ heading: 'Task Preparation Failed' }]);
  const [old] = await cards();
  const allocated = { run_mode: 'task-run', work_id: { kind: 'task', id: 'allocated' }, started_event_id: 2 };
  await publishExportWork(page, id, 2, 'active', allocated);
  await publishExportWork(page, id, 3, 'active', { ...allocated, result: { published_revision: 'real' } });
  await expect.poll(cards).toMatchObject([{ heading: 'Task Published', promotedSlot: old.id }]);
  expect((await cards())[0].completedAt).toBeGreaterThan(old.completedAt);
});

test('Task preparation failures notify once per confirmed attempt before execution', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  const send = (event, state, fields = {}) => publishExportWork(page, id, event, state, {
    run_mode: 'task-run', work_id: null, started_event_id: 0, execution_id: '', ...fields,
  });
  const failure = { outcome: 'failed', result: { execution_outcome: 'not_started' }, code: 'NEW_REASON' };
  await send(1, 'failed', { ...failure, observation_id: 'terminal:2', admission: 'rejected' });
  await send(2, 'interrupted', { ...failure, observation_id: 'terminal:3', outcome: 'interrupted', terminal: true });
  await send(3, 'failed', { ...failure, observation_id: 'terminal:4', run_mode: 'direct-run' });
  await send(4, 'active', { observation_id: 'terminal:5', started_event_id: 4, execution_id: 'started' });
  await send(5, 'instruction_admitted');
  await send(6, 'suspended', { owner: 'task_suspension' });
  await send(7, 'suspended', { outcome: 'failed' });
  await send(8, 'unknown', { outcome: 'unknown', result: failure.result });
  await send(9, 'suspended', failure);
  await send(9, 'suspended', failure);
  await send(10, 'suspended', { ...failure, presentation_disposition: 'runner_published' });
  await send(11, 'unknown', { outcome: 'unknown' });
  await send(12, 'suspended', failure);
  await expect.poll(cards).toMatchObject([{ heading: 'Task Preparation Failed', context: 'Resume required · NEW_REASON' }]);
  await send(13, 'instruction_admitted', { result: null });
  await send(12, 'suspended', failure);
  const [first] = await cards();
  await send(14, 'suspended', failure);
  await expect.poll(async () => (await cards())[0].id).not.toBe(first.id);
  expect(await cards()).toHaveLength(1);
  await send(15, 'instruction_admitted');
  await send(16, 'failed', failure);
  await expect.poll(async () => (await cards()).map(c => c.context).sort()).toEqual([
    'Work ended · NEW_REASON',
  ]);
});

test('Finalize shows a silent popup when publication follows the terminal response', async ({ page }) => {
  const id = await setupTaskNotifications(page, true, 'request.wav', null);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.features.work.pending_publication_revision = true;
    const op = { operation_id: 'response-first', kind: 'finalize', outcome: 'succeeded' };
    c.features.results.push({ id: 78, operation: 'workload.finalize', feature: 'workload_actions',
      state: 'accepted', phase: 'completed', reply: { task_operation: op } });
    await f.publish(id);
    f.notify(id, 'work.operation.changed', { operation: { ...op, outcome: 'pending', published_revision: 'exact' } });
  }, id);
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards.length)).toBe(1);
  expect(await page.evaluate(() => window.exportFixture.sounds)).toEqual([]);
  await page.evaluate(() => window.exportEvent('desktop-notification-clicked', {
    id: window.exportFixture.cards[0].id, generation: window.exportFixture.settings.generation, intent: 'execute',
  }));
  await expect.poll(() => page.evaluate(() => window.exportFixture.actions[0]?.[1].text)).toBe('exact');
});

test('Finalize publication survives reconnect and isolates equal operation IDs across Runners', async ({ page }) => {
  const first = await setupTaskNotifications(page);
  await create(page);
  const second = await activeFixtureSession(page);
  expect(second).not.toBe(first);
  await page.evaluate(async ([first, second]) => {
    const f = window.__nativeFixture;
    const pending = { operation_id: 'same', kind: 'finalize', outcome: 'pending' };
    f.notify(first, 'work.operation.changed', { operation: pending });
    const session = f.sessions.get(first);
    session.subscription = 2;
    const publication = { ...pending, published_revision: 'published' };
    session.control.observation.task_operations = [publication, { ...publication, operation_id: 'historical' }];
    await f.publish(first);
    f.notify(second, 'work.operation.changed', { operation: publication });
    f.notify(first, 'work.operation.changed', { operation: { ...pending, outcome: 'succeeded' } });
    f.notify(second, 'work.operation.changed', { operation: { ...publication, outcome: 'succeeded' } });
  }, [first, second]);
  await expect.poll(() => page.evaluate(() => window.exportFixture.sounds)).toEqual(['done.wav', 'done.wav']);
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards.length)).toBe(2);
  await expect(page.locator('.unread-completion')).toHaveCount(1);
});

test('Finalize pending publication plays sound with popups off and survives late response failure', async ({ page }) => {
  const id = await setupTaskNotifications(page, false);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    const op = { operation_id: 'resumed', kind: 'finalize', outcome: 'pending', published_revision: 'published' };
    c.features.results.push({ id: 77, operation: 'workload.finalize', feature: 'workload_actions',
      state: 'outcome-unknown', phase: 'queued' });
    await f.publish(id);
    f.notify(id, 'work.operation.changed', { operation: op });
    Object.assign(c.features.results.find(r => r.id === 77), { state: 'failure', phase: 'completed',
      reply: { task_operation: { ...op, outcome: 'failed', published_revision: undefined } } });
    await f.publish(id);
  }, id);
  await expect.poll(() => page.evaluate(() => window.exportFixture.sounds)).toEqual(['done.wav', 'interrupt.wav']);
  expect(await page.evaluate(() => window.exportFixture.cards)).toEqual([]);
});

test('Finalize and independent Settlement use returned operations once across transports', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-copy-revision').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  const cards = () => page.evaluate(() => window.exportFixture.cards.map(card => card.heading));
  const operation = (operation_id, kind, outcome, extra = {}) => ({ operation_id, kind, outcome, ...extra });
  const push = operation => page.evaluate(({ id, operation }) =>
    window.__nativeFixture.notify(id, 'work.operation.changed', { operation }), { id, operation });
  const pending = operation('a', 'finalize', 'pending');
  await push(pending);
  const task = { run_mode: 'task-run', work_id: { kind: 'task', id: 'task' } };
  await publishExportWork(page, id, 1, 'active', task);
  await publishExportWork(page, id, 2, 'interrupted', { ...task, outcome: 'interrupted', terminal: true,
    termination_action: 'finalize', operation_id: 'a', interruption_event_id: 0, owner: 'task_termination' });
  const publication = { ...pending, published_revision: 'exact', delegated_settlement: true };
  await push(publication);
  await push(publication);
  await expect.poll(cards).toEqual(['Work Completed']);
  const done = operation('a', 'finalize', 'succeeded', { delegated_settlement: true, published_revision: 'exact' });
  await page.evaluate(async ({ id, pending, done }) => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.observation.task_operations = [pending];
    c.observation.attention.restart_confirmation_required = true;
    c.activity = 'running';
    await f.publish(id);
    c.observation.attention.restart_confirmation_required = false;
    c.results = [{ id: 501, command: '/finalize', phase: 'completed', state: 'accepted', task_operation: done }];
    await f.publish(id);
    c.observation.task_operations = [done];
    await f.publish(id);
  }, { id, pending, done });
  await push(done);
  await push(pending);
  await expect.poll(cards).toEqual(['Work Completed']);
  await page.evaluate(() => window.exportEvent('desktop-notification-clicked', {
    id: window.exportFixture.cards[0].id, generation: window.exportFixture.settings.generation, intent: 'execute',
  }));
  await expect.poll(cards).toEqual([]);
  expect(await page.evaluate(() => window.exportFixture.actions[0][1].text)).toBe('exact');
  await page.evaluate(async id => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    const result = { id: 502, operation: 'workload.settle', feature: 'workload_actions',
      state: 'outcome-unknown', phase: 'queued', code: 'CONTROL_COMPLETION_TIMEOUT' };
    s.control.features.results.push(result);
    await f.publish(id);
    Object.assign(result, { state: 'accepted', phase: 'completed', reply: {
      task_operation: { kind: 'settle', operation_id: 'late', outcome: 'succeeded' } } });
    await f.publish(id);
    s.subscription = 2;
    s.control.observation.task_operations = [{ kind: 'settle', operation_id: 'old', outcome: 'succeeded' }];
    await f.publish(id);
  }, id);
  for (const outcome of ['cancelled', 'unknown', 'retained', 'failed', 'rejected'])
    await push(operation(outcome, 'settle', outcome));
  await push(operation('late', 'settle', 'succeeded'));
  await expect.poll(cards).toEqual(['Work Completed', ...Array(3).fill('Work Needs Attention')]);
  await push(operation('cleanup', 'settle', 'pending'));
  await push(operation('cleanup', 'settle', 'pending', { published_revision: 'second' }));
  await expect.poll(cards).toHaveLength(5);
  await push(operation('cleanup', 'settle', 'failed'));
  await push(operation('cleanup', 'settle', 'pending', { published_revision: 'second' }));
  await expect.poll(async () => (await cards()).slice(4)).toEqual(['Work Completed', 'Work Needs Attention']);
});

test('operation selectors require a response and ordinary cancellations stay silent', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  const cards = () => page.evaluate(() => window.exportFixture.cards.map(c => c.heading));
  const cancelled = { run_mode: 'task-run', work_id: { kind: 'task', id: 'abort' },
    owner: 'task_termination', terminal: true, outcome: 'interrupted', interruption_event_id: 0, termination_action: 'abort' };
  await publishExportWork(page, id, 1, 'interrupted', { ...cancelled, started_event_id: 0 });
  await publishExportWork(page, id, 3, 'interrupted', { ...cancelled, observation_id: 'terminal:2', started_event_id: 2 });
  const observe = activity => page.evaluate(async ({ id, activity }) => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    c.observation.attention.foreground_interaction_active = true;
    c.activity = activity;
    c.observation.task_operations = [{ kind: 'settle', operation_id: 'selection', outcome: 'pending' }];
    await f.publish(id);
  }, { id, activity });
  await observe('idle');
  await observe('attention');
  await expect.poll(cards).toEqual(['User Request']);
  await observe('running');
  await expect.poll(cards).toEqual([]);
});

test('resolution cancels a reserved Runner request and preserves the other incident', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  const observe = attention => page.evaluate(async ({ id, attention }) => {
    const f = window.__nativeFixture, c = f.sessions.get(id).control;
    Object.assign(c.observation.attention, attention);
    await f.publish(id);
  }, { id, attention });
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await observe({ account_setup_required: true });
  await expect.poll(cards).toHaveLength(1);
  await observe({ restart_confirmation_required: true });
  await expect.poll(cards).toHaveLength(2);
  const [first] = await cards();
  await page.evaluate(() => {
    const fixture = window.exportFixture;
    fixture.holdAction = 'activate_hub';
    for (const card of fixture.cards) window.exportEvent('desktop-notification-clicked', {
      id: card.id, generation: fixture.settings.generation, intent: 'execute',
    });
  });
  await expect.poll(async () => (await cards())[1]?.waiting).toBe(1);
  const reserved = (await cards())[1].eventId;
  await observe({ restart_confirmation_required: false });
  await expect.poll(cards).toMatchObject([{ id: first.id }]);
  await expect.poll(() => page.evaluate(event => window.__nativeFixture.logRecords.find(row =>
    row.code === 'WORK_POPUP_REMOVED' && row.target === 'event/' + event)?.actual, reserved))
    .toMatch(/^feature-invalidated /);
  await page.evaluate(() => window.exportFixture.finishAction());
  await expect.poll(cards).toEqual([]);
  expect(await page.evaluate(() => window.exportFixture.actions)).toHaveLength(1);
});

test('a new execution keeps its predecessor and publication cancels only its own reservation', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const work = { run_mode: 'task-run', work_id: { kind: 'task', id: 'retry' } };
  const send = (event, execution_id, state, extra = {}) => publishExportWork(page, id, event, state,
    { ...work, execution_id, ...extra });
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await send(1, 'original', 'active');
  await send(2, 'original', 'suspended', { outcome: 'interrupted', interruption_event_id: 2 });
  await send(3, 'retry', 'active');
  await send(4, 'retry', 'suspended', { outcome: 'interrupted', interruption_event_id: 4 });
  await expect.poll(cards).toHaveLength(2);
  const [original, retry] = await cards();
  await page.evaluate(() => {
    const f = window.exportFixture;
    f.holdAction = 'activate_hub';
    for (const card of f.cards) window.exportEvent('desktop-notification-clicked', {
      id: card.id, generation: f.settings.generation, intent: 'execute',
    });
  });
  await expect.poll(async () => (await cards())[1]?.waiting).toBe(1);
  await send(5, 'retry', 'active', { result: { published_revision: 'new' } });
  await expect.poll(cards).toMatchObject([{ id: original.id }, { heading: 'Task Published', promotedSlot: retry.id }]);
  await page.evaluate(() => window.exportFixture.finishAction());
  await expect.poll(cards).toMatchObject([{ heading: 'Task Published' }]);
  expect(await page.evaluate(() => window.exportFixture.actions.map(([name]) => name))).toEqual(['activate_hub']);
});

test('IssueRun interruption honors both switches without replay and opens the originating tab', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const toggle = async sound => {
    await openAppEntry(page, 'settings', sound ? 'notification-sounds' : 'desktop-notification-settings');
    await appItem(page, sound ? 'notification-sounds-enabled' : 'notification-popups').click();
    await page.keyboard.press('Tab');
  };
  const issue = { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'retry' } };
  const stop = event => publishExportWork(page, id, event, 'suspended', { ...issue,
    owner: 'issue_stage_control', outcome: 'interrupted', interruption_event_id: event,
    result: { interruptions: [{ work_group_id: '', action_id: 'same', interruption_event_id: event }] } });
  const next = async event => {
    await publishExportWork(page, id, event - 1, 'active', { ...issue, interruption_event_id: 0 });
    await stop(event);
  };
  const notices = () => page.evaluate(() => [window.exportFixture.cards.map(c => JSON.parse(c.id)[2]),
    window.exportFixture.sounds]);
  await next(2);
  await expect.poll(notices).toEqual([[1], ['interrupt.wav']]);
  await toggle(true);
  await next(4);
  await expect.poll(notices).toEqual([[2], ['interrupt.wav']]);
  await toggle(false);
  await next(6);
  await toggle(true);
  await stop(6);
  await next(8);
  await expect.poll(notices).toEqual([[2], ['interrupt.wav', 'interrupt.wav']]);
  await toggle(false);
  await stop(8);
  await create(page);
  await next(10);
  await expect.poll(notices).toEqual([[5], Array(3).fill('interrupt.wav')]);
  await page.evaluate(() => window.exportEvent('desktop-notification-clicked', {
    id: window.exportFixture.cards[0].id, generation: window.exportFixture.settings.generation, intent: 'execute',
  }));
  await expect.poll(() => activeFixtureSession(page)).toBe(id);
});

test('IssueRun manual pause stays silent before an abnormal stop on the same Work', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const issue = { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'paused' }, execution_id: 'initial' };
  const active = { ...issue, owner: 'issue_lifecycle', interruption_event_id: 0 };
  const pause = { ...issue, outcome: 'interrupted', owner: 'issue_user_pause', interruption_event_id: 2 };
  await publishExportWork(page, id, 1, 'execution_started', active);
  await publishExportWork(page, id, 2, 'suspended', pause);
  await publishExportWork(page, id, 3, 'suspended', pause);
  await publishExportWork(page, id, 4, 'active', active);
  await publishExportWork(page, id, 5, 'suspended', { ...issue, outcome: 'interrupted',
    owner: 'issue_stage_control', interruption_event_id: 5,
    result: { interruptions: [{ work_group_id: '', interruption_event_id: 5 }] } });
  await expect.poll(() => page.evaluate(() => [window.exportFixture.cards.map(c => c.heading),
    window.exportFixture.sounds])).toEqual([['Work Interrupted'], ['interrupt.wav']]);
});

test('IssueRun admits every current scope once across partial resume and recurrence', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const send = (event, ...ids) => publishExportWork(page, id, event, ids.length ? 'suspended' : 'active', {
    run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-parallel' }, execution_id: 'execution',
    owner: 'issue_lifecycle', owner_revision: event, outcome: ids.length ? 'interrupted' : 'pending',
    interruption_event_id: Math.max(0, ...ids),
    result: { interruptions: ids.map(n => ({ work_group_id: n === 2 || n === 8 ? 'B3-D' : '',
      action_id: 'validation', candidate_generation: 9, interruption_event_id: n })) },
  });
  const counts = () => page.evaluate(() => [window.exportFixture.cards.length, window.exportFixture.sounds.length]);
  await send(1);
  await send(4, 3, 2);
  await expect.poll(counts).toEqual([2, 2]);
  await send(4, 3, 2);
  await send(5, 2);
  await send(6);
  await send(4, 3, 2);
  await send(7, 2);
  await send(8, 8);
  await expect.poll(counts).toEqual([2, 3]);
  await page.evaluate(async id => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    Object.assign(session, { subscription: null, incomplete: true });
    await fixture.publish(id);
  }, id);
  await expect(page.locator('.runner-row .status-dot')).toHaveAccessibleName('Synchronizing status');
  const observation = await page.evaluate(async () => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    return terminalWork(1, 11, { started_event_id: 1, state: 'suspended', outcome: 'interrupted',
      run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-parallel' }, execution_id: 'execution',
      owner: 'issue_lifecycle', owner_revision: 11, interruption_event_id: 10,
      result: { interruptions: [['B3-D', 8], ['A', 9], ['B', 10], ['restored', 0]]
        .map(([work_group_id, interruption_event_id]) => ({ work_group_id, interruption_event_id })) } });
  });
  await page.evaluate(async ({ id, work }) => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    session.feature.observations.set(work.observation_id, work);
    Object.assign(session, { subscription: 2, incomplete: false });
    await fixture.publish(id);
  }, { id, work: observation });
  await expect.poll(counts).toEqual([4, 5]);
  await publishExportWork(page, id, 12, 'succeeded', { run_mode: 'issue-run',
    work_id: { kind: 'issue', id: 'ir-parallel' }, execution_id: 'execution', owner_revision: 12,
    terminal: true, outcome: 'succeeded', interruption_event_id: 0 });
  await expect.poll(counts).toEqual([1, 6]);
});

test('inventory interruption stays historical on progress updates until another stop', async ({ page }) => {
  const work = { observation_id: 'terminal:1', origin: 'terminal', submission_request_id: null,
    run_mode: 'issue-run', state: 'suspended', admission: 'admitted', work_id: { kind: 'issue', id: 'ir-1' },
    execution_id: 'execution', event_id: 3, started_event_id: 1, terminal: false, outcome: 'interrupted',
    owner: 'issue_lifecycle', owner_revision: 3, code: '', interruption_event_id: 2 };
  await exportTransport(page, (page, id, options) => transport(page, id, { ...options, workHistory: [work] }));
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
    version: 1, language: 'en', theme: 'light', singleEntry: {}, notificationSounds: { workInterrupted: 'stop.wav' },
  })));
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .some(request => request.operation === 'work.list'), id)).toBe(true);
  await page.evaluate(async ({ id, work }) => {
    const { NotificationSoundPlayer } = await import('/src/hub/notificationSoundPlayback.ts');
    window.exportFixture.sounds = [];
    NotificationSoundPlayer.prototype.notify = async sound => { window.exportFixture.sounds.push(sound); return true; };
    const send = fields => window.__nativeFixture.notify(id, 'work.changed', { change: 'updated', work: { ...work, ...fields } });
    send({ event_id: 4, owner_revision: 4 });
    send({ event_id: 5, owner_revision: 5, state: 'active', outcome: 'pending', interruption_event_id: 0 });
    send({ event_id: 6, owner_revision: 6, interruption_event_id: 6 });
  }, { id, work });
  await expect.poll(() => page.evaluate(() => window.exportFixture.sounds)).toEqual(['stop.wav']);
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards.map(card => JSON.parse(card.id)[2])))
    .toEqual([1]);
});

test('Work v1 interruption identities survive duplicate updates and Resume in every mode', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  const modes = ['task-run', 'issue-run', 'subagent-run', 'direct-run', 'pure-direct-run',
    'design-run', 'art-run', 'language-run'];
  for (const [index, run_mode] of modes.entries()) {
    const start = 10 * index + 1;
    const work_id = index < 5 ? { kind: ['task', 'issue', 'subagent_turn'][index] ?? 'direct_turn', id: run_mode }
      : { kind: 'subagent_turn', id: run_mode, original_session_id: 'origin',
        role_id: run_mode === 'language-run' ? 'language_advisor' : 'design_advisor' };
    const send = (offset, state, outcome, incident = 0) => publishExportWork(page, id, start + offset, state, {
      observation_id: 'terminal:' + (index + 1), started_event_id: start, run_mode, work_id, outcome,
      interruption_event_id: incident, termination_action: '', operation_id: '',
    });
    await send(0, 'active', 'pending');
    await send(1, 'suspended', 'pending');
    await send(2, 'suspended', 'interrupted', start + 2);
    await send(3, 'suspended', 'interrupted', start + 2);
    await send(4, 'active', 'pending');
    await send(5, 'interrupted', 'interrupted', start + 5);
    await expect.poll(() => page.evaluate(() => window.exportFixture.cards.map(c => c.heading)))
      .toEqual([...(index ? ['Task Published', ...Array(index - 1).fill('Work Completed')] : []), 'Work Interrupted']);
    await send(6, 'suspended', 'interrupted', start + 2);
    await send(7, 'active', 'pending');
    await publishExportWork(page, id, start + 8, 'succeeded', {
      observation_id: 'terminal:' + (index + 1), started_event_id: start, run_mode, work_id,
      outcome: 'succeeded', terminal: true, ...(index === 0 ? { result: { published_revision: 'abc' } } : {}),
    });
    if (run_mode === 'language-run') {
      await expect.poll(() => page.evaluate(() => window.exportFixture.cards.at(-1).heading))
        .toBe('Work Interrupted');
      continue;
    }
    await expect.poll(() => page.evaluate(() => window.exportFixture.cards.at(-1).heading))
      .toBe(index === 0 ? 'Task Published' : 'Work Completed');
  }
});

test('Subagent binding delivers each invocation once and replaces its interruption', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const send = work => publishExportWork(page, id, work.event_id, work.state, work);
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  const first = subagentNotifications('one');
  for (const work of [first.admitted, first.bound, first.started, first.completed, first.completed]) await send(work);
  await expect.poll(cards).toMatchObject([{ heading: 'Work Completed' }]);
  const [done] = await cards();
  expect(JSON.parse(done.id)[2]).toBe(JSON.stringify(['subagent_turn', 'role-run', 'one']));

  const next = subagentNotifications('two', 6);
  for (const work of [next.admitted, { ...next.bound, execution_id: '' }, next.started, next.interrupted]) await send(work);
  await expect.poll(cards).toMatchObject([{ id: done.id }, { heading: 'Work Interrupted' }]);
  const [, incident] = await cards();
  await send(next.completed);
  await send({ ...next.completed, event_id: 11 });
  await expect.poll(cards).toMatchObject([{ id: done.id }, { heading: 'Work Completed', promotedSlot: incident.id }]);
  expect(JSON.parse((await cards())[1].id)[2]).toBe(JSON.stringify(['subagent_turn', 'role-run', 'two']));
  expect((await requestEvents(page)).sounds).toEqual(['done.wav', 'interrupt.wav', 'done.wav']);
});

test('Subagent binding rejects conflicting and stale evidence before resolving a matching correction', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const send = work => publishExportWork(page, id, work.event_id, work.state, work);
  const { admitted, bound, started, completed } = subagentNotifications('match');
  await send(admitted);
  await send({ ...completed, execution_id: 'wrong' });
  await send({ ...completed, work_id: { ...bound.work_id, original_session_id: '' } });
  await send(bound);
  await send(started);
  await send({ ...completed, event_id: 2 });
  await send({ ...completed, owner_revision: 1 });
  await send({ ...completed, started_event_id: 4 });
  await send({ ...completed, work_id: { ...bound.work_id, id: 'different-run' } });
  await send({ ...started, event_id: 4 });
  await page.evaluate(async id => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    s.feature.config.current.run_mode = 'subagent-run';
    s.control.observation.subagent_run = { session_state: 'output_correction_required',
      invocation_id: 'match', subagent_run_id: 'role-run' };
    await f.publish(id);
  }, id);
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await expect.poll(cards).toMatchObject([{ heading: 'User Request' }]);
  const [request] = await cards();
  await send(completed);
  await expect.poll(cards).toMatchObject([{ heading: 'Work Completed', promotedSlot: request.id }]);
  expect((await requestEvents(page)).sounds).toEqual(['request.wav', 'done.wav']);
});

test('Subagent binding cannot reuse an interruption slot from another generation or invocation', async ({ page }) => {
  await page.goto('/');
  const orders = await page.evaluate(async ({ admitted, bound, started, interrupted, completed }) => {
    const { HubWorkNotifications } = await import('/src/hub/HubWorkNotifications.ts');
    const view = { id: 'generation', status: 'running' };
    const control = { snapshot: {}, work: { hasConfirmedStart: () => true },
      operations: { takeOutcomes: () => [] }, typedRun: { observedRuns: [] } };
    const session = { view, control }, orders = [];
    let notify;
    const stop = new HubWorkNotifications(() => {}, notice => {
      orders.push(notice.replacement?.key ?? null);
      return { id: String(orders.length) };
    }, () => {}).subscribe({ subscribe: () => () => {}, subscribeWork(fn) { notify = fn; return () => {}; },
      getSnapshot: () => [view], get: () => session });
    const send = (generation, work, success) => notify(session, { identity: { session: 'pty', generation }, work }, success);
    for (const work of [admitted, bound, started, interrupted]) send(1, work);
    send(2, completed, { workId: JSON.stringify(['subagent_turn', 'role-run', 'match']) });
    send(1, { ...completed, execution_id: 'other' }, { workId: JSON.stringify(['subagent_turn', 'role-run', 'other']) });
    stop();
    return orders;
  }, subagentNotifications('match'));
  expect(orders).toEqual([expect.any(String), null, null]);
});

test('Subagent correction resolves only on the matching invocation and dismissal permits fresh delivery', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const work = { run_mode: 'subagent-run', work_id: { kind: 'subagent_turn', id: 'role', role_id: 'worker' },
    execution_id: 'invocation' };
  await publishExportWork(page, id, 1, 'active', work);
  await page.evaluate(async id => {
    const f = window.__nativeFixture, s = f.sessions.get(id);
    s.feature.config.current.run_mode = 'subagent-run';
    s.control.observation.subagent_run = { session_state: 'output_correction_required',
      invocation_id: 'invocation', subagent_run_id: 'role' };
    await f.publish(id);
  }, id);
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await expect.poll(cards).toMatchObject([{ heading: 'User Request' }]);
  const [request] = await cards();
  await publishExportWork(page, id, 2, 'succeeded', { ...work, terminal: true, outcome: 'succeeded' });
  await expect.poll(cards).toMatchObject([{ heading: 'Work Completed', promotedSlot: request.id }]);
  const next = { ...work, observation_id: 'terminal:2', execution_id: 'next', started_event_id: 3 };
  await publishExportWork(page, id, 3, 'active', next);
  await publishExportWork(page, id, 4, 'suspended', { ...next, outcome: 'interrupted', interruption_event_id: 4 });
  await expect.poll(cards).toHaveLength(2);
  const [first, interruption] = await cards();
  await page.evaluate(id => window.exportEvent('desktop-notification-clicked', {
    id, intent: 'dismiss', generation: window.exportFixture.settings.generation,
  }), interruption.id);
  await expect.poll(cards).toHaveLength(1);
  await publishExportWork(page, id, 5, 'succeeded', { ...next, terminal: true, outcome: 'succeeded' });
  await expect.poll(cards).toMatchObject([{ id: first.id }, { heading: 'Work Completed' }]);
  expect((await cards())[1].promotedSlot).toBeUndefined();
});

test('TaskRun interruption notification follows each suspension and keeps its own click action', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-copy-revision').click();
  await appItem(page, 'work-completion-url').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const work = (event, state, outcome, owner) => publishExportWork(page, id, event, state, {
    run_mode: 'task-run', work_id: { kind: 'task', id: 'interruption-case' },
    outcome, owner, result: { revision: 'candidate' },
  });
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await work(1, 'active', 'pending', 'execution_turn');
  await work(2, 'suspended', 'pending', 'task_suspension');
  await work(3, 'suspended', 'interrupted', 'task_suspension');
  await work(4, 'suspended', 'interrupted', 'task_suspension');
  await work(5, 'suspended', 'interrupted', 'workload_detach');
  await work(6, 'suspended', 'interrupted', 'task_suspension');
  await expect.poll(async () => (await cards()).map(card => card.heading)).toEqual(['Work Interrupted']);
  const [first] = await cards();
  await page.evaluate(id => window.exportEvent('desktop-notification-clicked', {
    id, generation: window.exportFixture.settings.generation, intent: 'execute',
  }), first.id);
  await expect.poll(() => page.evaluate(() => window.exportFixture.actions.map(([command]) => command))).toEqual(['activate_hub']);
  await expect(page.locator('.runner-row.active')).toContainText('Runner 1');
  await work(7, 'active', 'pending', 'execution_turn');
  await work(8, 'suspended', 'interrupted', 'task_suspension');
  await expect.poll(async () => (await cards()).map(card => card.heading)).toEqual(['Work Interrupted']);
  expect((await cards())[0].id).not.toBe(first.id);
});

const partialIssue = { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ir-204' },
  owner: 'issue_lifecycle', owner_revision: 6, admission: 'admitted', terminal: true, outcome: 'incomplete' };

async function partialReceipt(page, id, fields = {}) {
  await page.evaluate(({ id, fields }) => {
    window.__nativeFixture.notify(id, 'run.changed', { run: {
      revision: 6, state_revision: 6, invocation_request_id: 204, request_status: 'accepted',
      initiation_status: 'started', dispatch_status: 'returned', issue_run_id: 'ir-204',
      authority_digest: 'a'.repeat(64), lifecycle_status: 'finalized', lifecycle_terminal: true,
      terminal_reason: 'issue_run_partial', outcome: '', owner_status: '', outcome_unknown: false, ...fields,
    } });
  }, { id, fields });
}

for (const typedFirst of [true, false]) {
  test('ir-204 partial completion once, first via ' + (typedFirst ? '/run' : 'Work'), async ({ page }) => {
    const id = await setupTaskNotifications(page);
    const work = () => publishExportWork(page, id, 6, 'incomplete', partialIssue);
    await publishExportWork(page, id, 2, 'incomplete', { ...partialIssue, terminal: false, owner_revision: 2 });
    await partialReceipt(page, id, { revision: 3, lifecycle_terminal: false, lifecycle_status: 'suspended' });
    await partialReceipt(page, id, { revision: 4, outcome_unknown: true });
    await partialReceipt(page, id, { revision: 5, authority_digest: '' });
    expect(await requestEvents(page)).toEqual({ cards: [], sounds: [] });
    if (typedFirst) await partialReceipt(page, id);
    else await work();
    const expected = { cards: [['Work Partially Completed', 'Issue Run']], sounds: ['done.wav'] };
    await expect.poll(() => requestEvents(page)).toEqual(expected);
    await work();
    await partialReceipt(page, id, { revision: 7 });
    await work();
    expect(await requestEvents(page)).toEqual(expected);
  });
}

for (const popup of [true, false]) for (const sound of ['done.wav', null]) {
  test(`IssueRun partial after group interruption popup=${popup} sound=${sound}`, async ({ page }) => {
    const id = await setupTaskNotifications(page, popup, null, sound);
    await publishExportWork(page, id, 3, 'suspended', { ...partialIssue, owner_revision: 3,
      terminal: false, outcome: 'interrupted', interruption_event_id: 3,
      result: { interruptions: [{ work_group_id: 'B3-D', interruption_event_id: 3 }] } });
    await expect.poll(() => requestEvents(page)).toEqual({
      cards: popup ? [['Work Interrupted', 'Issue Run']] : [], sounds: ['interrupt.wav'],
    });
    await publishExportWork(page, id, 6, 'incomplete', partialIssue);
    await expect.poll(() => requestEvents(page)).toEqual({
      cards: popup ? [['Work Partially Completed', 'Issue Run']] : [],
      sounds: sound ? ['interrupt.wav', sound] : ['interrupt.wav'],
    });
  });
}

test('ir-204 renders Korean partial completion even when playback is unavailable', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  await page.evaluate(async () => {
    const { NotificationSoundPlayer } = await import('/src/hub/notificationSoundPlayback.ts');
    NotificationSoundPlayer.prototype.notify = async sound => {
      window.exportFixture.sounds.push(sound);
      return false;
    };
  });
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await mountNotificationStack(page, expect);
  await partialReceipt(page, id);
  await expect(page.locator('.work-toast-heading')).toContainText('작업 부분 완료');
  await expect(page.locator('.work-toast-card')).toBeVisible();
  expect((await requestEvents(page)).sounds).toEqual(['done.wav']);
});

test('ir-204 reconciles partial Work once across lost coverage in a background tab', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  await publishExportWork(page, id, 1, 'active', { ...partialIssue, owner_revision: 1, terminal: false, outcome: 'pending' });
  await create(page);
  expect(await activeFixtureSession(page)).not.toBe(id);
  await page.evaluate(async ({ id, partialIssue }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const f = window.__nativeFixture, session = f.sessions.get(id);
    Object.assign(session, { subscription: null, incomplete: true });
    await f.publish(id);
    session.feature.observations.set('terminal:1', terminalWork(1, 6, {
      ...partialIssue, state: 'incomplete', started_event_id: 1,
    }));
    Object.assign(session, { subscription: 2, incomplete: false });
    await f.publish(id);
  }, { id, partialIssue });
  await expect.poll(() => requestEvents(page)).toEqual({
    cards: [['Work Partially Completed', 'Issue Run']], sounds: ['done.wav'],
  });
  const first = page.locator('.runner-row').first();
  await expect(first.locator('.unread-completion')).toBeVisible();
  await first.locator('.nav-row').click();
  await expect(first.locator('.unread-completion')).toHaveCount(0);
  await page.locator('.runner-row').nth(1).locator('.nav-row').click();
  await partialReceipt(page, id);
  await expect(first.locator('.unread-completion')).toHaveCount(0);
  expect((await requestEvents(page)).sounds).toEqual(['done.wav']);
});

test('ir-204 historical partial inventory stays silent on a delayed receipt', async ({ page }) => {
  const work = { ...partialIssue, observation_id: 'terminal:1', origin: 'terminal', submission_request_id: null,
    execution_id: 'exec-1', state: 'incomplete', event_id: 6, started_event_id: 1, code: '' };
  await exportTransport(page, (page, id, options) => transport(page, id, { ...options, workHistory: [work] }));
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
    version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
  })));
  await configure(page);
  await create(page);
  const id = await activeFixtureSession(page);
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .some(request => request.operation === 'work.list'), id)).toBe(true);
  await partialReceipt(page, id);
  await publishExportWork(page, id, 7, 'incomplete', { ...partialIssue, owner_revision: 7 });
  await partialReceipt(page, id, { issue_run_id: 'live', invocation_request_id: 205 });
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards.map(card => card.id)))
    .toEqual([expect.stringContaining('live')]);
});

test('IssueRun partial needs admitted lifecycle ownership and verified initiation', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  for (const [index, fields] of [{ admission: 'rejected' }, { admission: 'unknown' },
    { owner: 'issue_stage_control' }, { terminal: false }].entries()) {
    await publishExportWork(page, id, index + 1, 'incomplete', { ...partialIssue, ...fields,
      observation_id: 'terminal:' + (index + 1), started_event_id: 0,
      work_id: { kind: 'issue', id: 'other-' + index } });
  }
  await partialReceipt(page, id, { request_status: 'rejected' });
  await partialReceipt(page, id, { initiation_status: 'not_started' });
  await partialReceipt(page, id, { revision: 7, issue_run_id: 'verified' });
  await expect.poll(() => requestEvents(page)).toEqual({
    cards: [['Work Partially Completed', 'Issue Run']], sounds: ['done.wav'],
  });
  expect(await page.evaluate(() => window.exportFixture.cards[0].id)).toContain('verified');
});

test('IssueRun notification uses committed typed Run receipts and deduplicates matching Work', async ({ page }) => {
  await exportTransport(page, transport);
  await configure(page);
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
  await create(page);
  const id = await activeFixtureSession(page);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const run = (revision, fields) => page.evaluate(({ id, revision, fields }) => {
    window.__nativeFixture.notify(id, 'run.changed', { run: {
      revision, state_revision: revision, invocation_request_id: 1, request_status: 'accepted',
      initiation_status: 'started', dispatch_status: 'dispatching', issue_run_id: 'typed-issue',
      authority_digest: 'a'.repeat(64), lifecycle_status: 'running', lifecycle_terminal: false,
      terminal_reason: '', outcome: '', owner_status: '', outcome_unknown: false, ...fields,
    } });
  }, { id, revision, fields });
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  await run(1, { outcome: 'completed', owner_status: 'SUCCESS' });
  await run(2, { invocation_request_id: 2, issue_run_id: 'partial-issue', lifecycle_status: 'finalized',
    lifecycle_terminal: true, terminal_reason: 'issue_run_partial' });
  await expect.poll(cards).toMatchObject([{ heading: 'Work Partially Completed', context: 'Issue Run' }]);
  const terminal = { lifecycle_status: 'finalized', lifecycle_terminal: true, terminal_reason: 'issue_run_finalized' };
  await run(3, terminal);
  await expect.poll(cards).toMatchObject([{ heading: 'Work Partially Completed' }, { heading: 'Work Completed', context: 'Issue Run' }]);
  await expect(page.locator('.runner-row .unread-completion')).toBeVisible();
  await run(4, { ...terminal, dispatch_status: 'returned' });
  await publishExportWork(page, id, 1, 'succeeded', { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'typed-issue' },
    terminal: true, outcome: 'succeeded' });
  await expect.poll(cards).toHaveLength(2);
  await run(5, { invocation_request_id: 3, issue_run_id: 'reconciled-issue' });
  await page.evaluate(async ({ id, terminal }) => {
    const { RunFixture } = await import('/tests/fixtures/run.ts');
    const fixture = window.__nativeFixture, session = fixture.sessions.get(id);
    const owner = new RunFixture(session.feature.features, 'preserve-receipt');
    session.run = owner;
    owner.run = { ...terminal,
      invocation_request_id: 3, state_revision: 6, request_status: 'accepted', initiation_status: 'started',
      dispatch_status: 'returned', issue_run_id: 'reconciled-issue', authority_digest: 'a'.repeat(64),
      outcome: '', owner_status: '', outcome_unknown: false };
    // The status reply carries the next producer revision after the gap.
    const status = owner.submit.bind(owner);
    owner.submit = async request => {
      const result = await status(request);
      session.feature.features.results.at(-1).reply.run.revision = 6;
      await fixture.publish(id);
      return result;
    };
    Object.assign(session, { subscription: null, incomplete: true });
    await fixture.publish(id);
    Object.assign(session, { subscription: 2, incomplete: false });
    await fixture.publish(id);
    await fixture.publish(id);
  }, { id, terminal });
  await expect.poll(cards).toHaveLength(3);
  expect(await page.evaluate(id => window.__nativeFixture.sessions.get(id).run.requests, id)).toEqual([
    { operation: 'run.status', api_version: 1, invocation_request_id: 3 },
  ]);
  await run(7, { invocation_request_id: 4, issue_run_id: 'aborted-issue', lifecycle_status: 'aborted',
    lifecycle_terminal: true, terminal_reason: 'issue_run_aborted' });
  await expect.poll(async () => (await cards()).map(card => card.heading))
    .toEqual(['Work Partially Completed', 'Work Completed', 'Work Completed', 'Work Interrupted']);
  const abortedWork = { observation_id: 'terminal:2', run_mode: 'issue-run',
    work_id: { kind: 'issue', id: 'aborted-issue' }, started_event_id: 2 };
  await publishExportWork(page, id, 2, 'active', abortedWork);
  await publishExportWork(page, id, 3, 'interrupted', { ...abortedWork, terminal: true, outcome: 'interrupted' });
  await expect.poll(cards).toHaveLength(4);
});

test('SubagentRun notifications follow settled invocations and scoped attention', async ({ page }) => {
  await exportTransport(page, transport);
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
      version: 1, language: 'en', theme: 'light', singleEntry: {}, desktopWorkPopups: true,
      notificationSounds: { workInterrupted: 'interrupt.wav', userRequest: 'request.wav' },
    }));
  });
  await configure(page);
  await page.evaluate(async () => {
    const { NotificationSoundPlayer } = await import('/src/hub/notificationSoundPlayback.ts');
    window.exportFixture.sounds = [];
    NotificationSoundPlayer.prototype.notify = async function (sound) {
      window.exportFixture.sounds.push(sound);
      return true;
    };
  });
  await create(page);
  const id = await activeFixtureSession(page);
  const bound = { kind: 'subagent_turn', id: 'role-run', role_id: 'worker', original_session_id: 'original' };
  const update = (number, started, event, fields = {}) => publishExportWork(page, id, event, 'active', {
    run_mode: 'subagent-run', work_id: bound, observation_id: 'terminal:' + number, execution_id: 'invocation-' + number,
    started_event_id: started, owner: 'subagent_native_turn', ...fields,
  });
  const settle = { state: 'interrupted', outcome: 'interrupted', terminal: true, owner: 'subagent_settlement' };
  const cards = () => page.evaluate(() => window.exportFixture.cards.map(card => card.heading));
  const sounds = () => page.evaluate(() => window.exportFixture.sounds);
  await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
    .some(request => request.operation === 'work.list'), id)).toBe(true);
  const attention = (phase, invocation_id, sessionId = id) => page.evaluate(async ({ id, phase, invocation_id }) => {
    const f = window.__nativeFixture, session = f.sessions.get(id);
    session.feature.config.current.run_mode = 'subagent-run';
    session.control.observation.subagent_run = { session_state: phase, invocation_id, subagent_run_id: 'role-run' };
    await f.publish(id);
  }, { id: sessionId, phase, invocation_id });
  await attention('interrupted_ready', 'invocation-1');
  await update(1, 1, 1);
  await attention('interrupted_ready', 'invocation-1');
  await update(1, 1, 2, { ...settle, state: 'incomplete', outcome: 'incomplete' });
  await update(2, 3, 3);
  await update(2, 3, 4, { ...settle, state: 'unknown', outcome: 'unknown', terminal: false });
  await attention('interrupted_ready', 'invocation-2');
  expect(await cards()).toEqual([]);
  expect(await sounds()).toEqual([]);

  await update(3, 5, 5);
  await attention('output_correction_required', 'invocation-2');
  await attention('output_correction_required', 'invocation-3');
  await attention('output_correction_required', 'invocation-3');
  await expect.poll(cards).toEqual(['User Request']);
  await expect.poll(sounds).toEqual(['request.wav']);
  await attention('interrupted_ready', 'invocation-3');
  await update(3, 5, 6, settle);
  await update(3, 5, 6, settle);
  await expect.poll(cards).toEqual(['Work Interrupted']);
  await expect.poll(sounds).toEqual(['request.wav', 'interrupt.wav']);

  await update(4, 7, 7);
  await attention('interrupted_ready', 'invocation-4');
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    Object.assign(f.sessions.get(id), { subscription: null, incomplete: true });
    await f.publish(id);
  }, id);
  await page.evaluate(async ({ id, bound, settle }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const f = window.__nativeFixture, session = f.sessions.get(id);
    for (const [number, started, event] of [[3, 5, 6], [4, 7, 8]]) {
      const work = terminalWork(number, event, {
        ...settle, run_mode: 'subagent-run', work_id: bound, execution_id: 'invocation-' + number, started_event_id: started,
      });
      session.feature.observations.set(work.observation_id, work);
    }
  }, { id, bound, settle });
  await page.evaluate(async id => {
    const f = window.__nativeFixture;
    Object.assign(f.sessions.get(id), { subscription: 2, incomplete: false });
    await f.publish(id);
  }, id);
  await expect.poll(cards).toEqual(['Work Interrupted', 'Work Interrupted']);
  await expect.poll(sounds).toEqual(['request.wav', 'interrupt.wav', 'interrupt.wav']);
  await update(4, 7, 8, settle);

  await update(5, 9, 10, { ...settle, state: 'failed', outcome: 'failed' });
  await expect.poll(sounds).toEqual(['request.wav', 'interrupt.wav', 'interrupt.wav', 'interrupt.wav']);
  expect(await cards()).toEqual(Array(3).fill('Work Interrupted'));

  await update(6, 11, 11);
  await attention('interrupted_ready', 'invocation-6');
  expect(await cards()).toEqual(Array(3).fill('Work Interrupted'));
  const exit = () => page.evaluate(id => window.__nativeFixture.exit(id, 7), id);
  await exit();
  const expectedSounds = ['request.wav', ...Array(4).fill('interrupt.wav')];
  await expect.poll(sounds).toEqual(expectedSounds);
  await expect.poll(cards).toEqual(Array(4).fill('Work Interrupted'));
  await exit();
  expect(await sounds()).toEqual(expectedSounds);
  expect(await cards()).toEqual(Array(4).fill('Work Interrupted'));

  for (const end of ['normal', 'settled', 'close']) {
    await create(page);
    const other = await activeFixtureSession(page);
    await expect.poll(() => page.evaluate(id => window.__nativeFixture.sessions.get(id).feature.requests
      .some(request => request.operation === 'work.list'), other)).toBe(true);
    const fields = { run_mode: 'subagent-run', work_id: bound, execution_id: 'suppression-' + end,
      owner: 'subagent_native_turn' };
    await attention('interrupted_ready', fields.execution_id, other);
    await publishExportWork(page, other, 1, 'active', fields);
    if (end === 'settled') {
      await publishExportWork(page, other, 2, 'incomplete', {
        ...fields, terminal: true, outcome: 'incomplete', owner: 'subagent_settlement',
      });
    }
    if (end === 'close') {
      await tabAction(page.locator('.runner-row.active'), 'close');
      await page.locator('.tab-close-dialog .tab-close-actions button').last().click();
    } else {
      await page.evaluate(({ id, code }) => window.__nativeFixture.exit(id, code),
        { id: other, code: end === 'normal' ? 0 : 7 });
    }
    expect(await sounds()).toEqual(expectedSounds);
    expect(await cards()).toEqual(Array(4).fill('Work Interrupted'));
  }
});

test('work notifications follow live authoritative events across inactive tabs and reconnects', async ({ page }) => {
  const historical = { observation_id: 'terminal:1', origin: 'terminal', submission_request_id: null,
    run_mode: 'task-run', state: 'succeeded', admission: 'admitted', work_id: { kind: 'task', id: 'old' },
    execution_id: 'old', event_id: 2, started_event_id: 1, terminal: true, outcome: 'succeeded', code: '',
    owner: 'task_completion', owner_revision: 0, result: { published_revision: 'historical' } };
  const oldFailure = { ...historical, observation_id: 'terminal:2', state: 'failed', outcome: 'failed',
    work_id: null, execution_id: '', event_id: 3, started_event_id: 0, result: { execution_outcome: 'not_started' } };
  await transport(page, undefined, { work: true, auto: true, workHistory: [historical, oldFailure], captureHubLog: true });
  await page.addInitScript(audio => {
    const native = window.__TAURI_INTERNALS__;
    const invoke = native.invoke;
    window.soundReads = [];
    window.soundStarts = 0;
    window.toastOpens = 0;
    window.clickActions = [];
    window.toastCards = [];
    window.displayOptions = [{ number: 1, primary: false, name: 'DISPLAY6' }, { number: 2, primary: true, name: 'DISPLAY1' }];
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows desktop fixture' });
    window.toastEvent = (event, payload) => invoke('plugin:event|emit_to', {
      target: { kind: 'WebviewWindow', label: 'main' }, event, payload,
    });
    native.invoke = async (command, args) => {
      if (command === 'activate_hub') { window.clickActions.push('activate'); return; }
      if (command === 'plugin:clipboard-manager|write_text') {
        window.clickActions.push(args.text);
        if (window.holdCopy) await new Promise(resolve => { window.finishCopy = resolve; });
        return;
      }
      if (command === 'desktop_notification_displays') return window.displayOptions;
      if (command === 'desktop_notifications_settings') { window.toastSettings = args.settings; return; }
      if (command === 'desktop_notifications_open') {
        window.toastOpens++;
        await window.toastEvent('desktop-notifications-ready');
        return new Promise(resolve => { window.finishToastOpen = resolve; });
      }
      if (command === 'plugin:event|emit_to' && args.event === 'desktop-notifications-state') {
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
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await expect(appItem(page, 'back')).toHaveCount(0);
  await expect(appItem(page, 'notification-popups')).toHaveAccessibleName('Notification Popups');
  await expect(appItem(page, 'notification-popups')).toContainText('Do not show');
  await appItem(page, 'notification-popups').click();
  await page.keyboard.press('Tab');
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 400, height: 550 });
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await expect(appItem(page, 'back')).toHaveCount(0);
  await expect(appItem(page, 'notification-popups')).toBeFocused();
  await expect(appItem(page, 'notification-popups')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(appItem(page, 'desktop-notification-settings')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(appItem(page, 'settings')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.setViewportSize(viewport);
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
  const toastCards = () => page.evaluate(() => window.toastCards.filter(card => card.marker === 'idle'));
  const firstRow = page.locator('.runner-row').nth(0);
  const secondRow = page.locator('.runner-row').nth(1);
  const firstUnread = firstRow.locator('.unread-completion');
  const secondUnread = secondRow.locator('.unread-completion');
  const home = page.getByRole('button', { name: 'Single Entry', exact: true });
  const clickActions = () => page.evaluate(() => window.clickActions);
  const click = (card, generation) => page.evaluate(({ id, generation }) =>
    window.toastEvent('desktop-notification-clicked', { id, generation: generation ?? window.toastState.generation, intent: 'execute' }),
  { id: card.id, generation });
  const workId = card => JSON.parse(card.id)[2];
  const tabId = card => JSON.parse(card.id)[1];
  const taskIds = async () => (await toastCards()).map(card => JSON.parse(workId(card))[1]);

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
    requirements: status === 'required' ? [{ kind: 'human_request', request_key: key, request_version: '1',
      work_group_id: 'wg-1', waiting_since: '2026-12-16T08:00:00Z' }] : [],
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
  await expect.poll(taskIds).toEqual(['task-20']);
  expect((await toastCards())[0]).toMatchObject({ heading: 'Task Published', context: expect.stringMatching(/^Task Run/) });
  expect((await toastCards())[0]).not.toHaveProperty('revision');
  await work(first, 20, 5, { state: 'succeeded', outcome: 'succeeded', terminal: true, result: publication });
  await firstRow.locator('.nav-row').click();
  await expect(firstUnread).toHaveCount(0);
  await secondRow.locator('.nav-row').click();
  await save('workCompleted', 'success-test.wav');
  await page.evaluate(() => { window.soundReads = []; window.soundStarts = 0; });
  await page.keyboard.press('Tab');
  const outcomes = [
    ['pure-direct-run', 'direct_turn'], ['direct-run', 'direct_turn'], ['issue-run', 'issue'], ['subagent-run', 'subagent_turn'],
  ];
  for (const [index, [run_mode, kind]] of outcomes.entries()) {
    await work(first, 30 + index, 6 + index, { run_mode, started_event_id: 0,
      work_id: { kind, id: 'result-' + index }, state: 'succeeded', outcome: 'succeeded', terminal: true,
      result: { revision } });
  }
  await expect.poll(async () => (await toastCards()).slice(1).map(card => card.context.split(' · ')[0]))
    .toEqual(['Pure Direct Run', 'Direct Run', 'Issue Run', 'Subagent Run']);
  await expect(firstUnread).toBeVisible();
  for (const card of (await toastCards()).slice(1)) {
    expect(card).not.toHaveProperty('revision');
    expect(card.heading).toBe('Work Completed');
    await click(card);
  }
  await expect.poll(async () => (await toastCards()).length).toBe(1);
  await expect.poll(started).toBe(4);
  expect(await reads()).toEqual(Array(4).fill('success-test.wav'));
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
  await expect.poll(taskIds).toEqual(['task-20', 'task-5']);
  await expect(secondUnread).toBeVisible();
  await secondRow.locator('.nav-row').click();
  await expect(secondUnread).toHaveCount(0);
  await home.click();
  await expect.poll(started).toBe(5);
  await work(second, 5, 10, {});
  await work(second, 5, 11, { state: 'succeeded', outcome: 'succeeded', terminal: true });
  expect(await reads()).toEqual([...Array(4).fill('request-test.wav'), 'success-test.wav']);
  expect(await taskIds()).toEqual(['task-20', 'task-5']);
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
  expect(await reads()).toEqual([...Array(4).fill('request-test.wav'), 'success-test.wav',
    'interrupt-test.wav', 'removed-test.wav']);
  expect(await taskIds()).toEqual(['task-20', 'task-5']);
  expect(await started()).toBe(7);
  await expect(secondUnread).toHaveCount(0);
  expect(await stored()).toBe(saved);
  await save('workCompleted', 'Silent');
  await work(second, 8, 14, { state: 'succeeded', outcome: 'succeeded', terminal: true,
    result: { published_revision: 'terminal-publication' } });
  await expect.poll(taskIds)
    .toEqual(['task-20', 'task-5', 'task-8']);
  expect(await page.evaluate(() => window.toastOpens)).toBe(1);
  const [firstCard, ...secondCards] = await toastCards();
  expect(secondCards.every(card => tabId(card) === tabId(secondCards[0]) && tabId(card) !== tabId(firstCard))).toBe(true);
  await expect.poll(clickActions).toEqual(Array(4).fill('activate'));
  await click(secondCards[0]);
  await expect.poll(clickActions).toEqual(Array(5).fill('activate'));
  await expect(page.locator('.runner-row.active')).toContainText(secondCards[0].title);
  await expect.poll(async () => (await toastCards()).map(card => card.id))
    .toEqual([firstCard.id, ...secondCards.slice(1).map(card => card.id)]);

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
  await page.keyboard.press('Tab');
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  const popup = appItem(page, 'notification-popups');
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
  expect(JSON.parse(await stored())).toMatchObject({ desktopWorkCopyRevision: true, desktopWorkActivateHub: false });
  await page.evaluate(() => { window.holdCopy = true; });
  await click(firstCard);
  await expect.poll(clickActions).toEqual([...Array(5).fill('activate'), revision]);
  expect(await toastCards()).toContainEqual(firstCard);
  await click(firstCard);
  expect(await clickActions()).toEqual([...Array(5).fill('activate'), revision]);
  await page.evaluate(() => { window.holdCopy = false; window.finishCopy(); });
  await expect(page.locator('.runner-row.active')).toContainText(secondCards[0].title);
  await expect.poll(async () => (await toastCards()).map(card => card.id))
    .toEqual(secondCards.slice(1).map(card => card.id));
  await expect(popup).toContainText('Show');
  await expect(appItem(page, 'work-display-2')).toContainText('Primary');
  await expect(appItem(page, 'work-display-primary')).toHaveAttribute('aria-checked', 'true');
  await display.click();
  await expect.poll(() => page.evaluate(() => window.toastSettings.display)).toBe(1);
  expect(JSON.parse(await stored()).desktopWorkDisplayName).toBe('DISPLAY6');
  await page.evaluate(() => {
    window.displayOptions = [{ number: 1, primary: true, name: 'DISPLAY1' }, { number: 2, primary: false, name: 'DISPLAY6' }];
    return window.toastEvent('desktop-notification-displays-changed');
  });
  await expect(display).toHaveAttribute('aria-checked', 'false');
  await expect(appItem(page, 'work-display-2')).toHaveAttribute('aria-checked', 'true');
  await page.evaluate(() => {
    window.displayOptions = [{ number: 1, primary: true, name: 'DISPLAY1' }];
    return window.toastEvent('desktop-notification-displays-changed');
  });
  await expect(page.getByRole('status').filter({ hasText: 'DISPLAY6 is unavailable' })).toBeVisible();
  expect(JSON.parse(await stored()).desktopWorkDisplay).toBe(1);
  await popup.click();
  await expect(popup).toContainText('Do not show');
  await expect(appItem(page, 'work-display-primary')).toBeDisabled();
  const retained = await page.evaluate(() => window.toastCards.map(card => card.id));
  expect(retained.length).toBeGreaterThan(1);
  expect((await toastCards()).map(card => card.id)).toEqual(secondCards.slice(1).map(card => card.id));
  await page.evaluate(ids => Promise.all(ids.map(id => window.toastEvent('desktop-notification-clicked',
    { id, generation: window.toastState.generation, intent: 'dismiss' }))), retained);
  await expect.poll(() => page.evaluate(() => window.toastCards)).toEqual([]);
  const soundCount = await started();
  await page.keyboard.press('Tab');
  await home.click();
  await work(second, 12, 16, { result: { published_revision: 'disabled-publication' } });
  await expect.poll(started).toBe(soundCount + 1);
  await expect(secondUnread).toBeVisible();
  expect(await toastCards()).toEqual([]);
  await secondRow.locator('.nav-row').click();
  await expect(secondUnread).toHaveCount(0);
  await firstRow.locator('.nav-row').click();
  await expect(firstUnread).toHaveCount(0);
  await home.click();
  await openAppEntry(page, 'settings', 'desktop-notification-settings');
  await page.evaluate(() => {
    window.displayOptions = [{ number: 1, primary: false, name: 'DISPLAY6' }, { number: 2, primary: true, name: 'DISPLAY1' }];
    return window.toastEvent('desktop-notification-displays-changed');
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
  await display.click();
  await expect.poll(() => page.evaluate(() => window.failedToastSends)).toBe(2);
  const popupFailures = () => page.evaluate(() => window.__nativeFixture.logRecords
    .filter(record => record.operation === 'desktop-work-popup/send-cards'));
  await expect.poll(popupFailures).toMatchObject([{
    code: 'WORK_POPUP_SEND_FAILED', actual: 'Toast state event rejected', runner: tabId(firstCard), target: 'Display/1/DISPLAY6',
  }]);
  await page.evaluate(() => { window.failToastSend = false; });
  const sentBeforeRecovery = await page.evaluate(() => window.deliveredToastStates);
  await display.click();
  await expect.poll(() => page.evaluate(() => window.deliveredToastStates)).toBeGreaterThan(sentBeforeRecovery);
  await expect.poll(taskIds).toEqual(['task-13']);
  expect(await page.evaluate(() => window.toastOpens)).toBe(1);
  await expect.poll(started).toBe(soundCount + 2);
  const survivingCard = (await toastCards())[0];
  await click(survivingCard, 999);
  expect(await toastCards()).toEqual([survivingCard]);
  expect(await clickActions()).toEqual([...Array(5).fill('activate'), revision]);
  await page.evaluate(() => { window.failToastSend = true; });
  for (const attempt of [3, 4]) {
    await display.click();
    await expect.poll(() => page.evaluate(() => window.failedToastSends)).toBe(attempt);
  }
  await expect.poll(async () => (await popupFailures()).map(record => record.code))
    .toEqual(['WORK_POPUP_SEND_FAILED', 'WORK_POPUP_SEND_FAILED']);
  await page.evaluate(() => { window.failToastSend = false; });

  for (const [index, mode] of ['direct-run', 'pure-direct-run'].entries()) {
    const event = 18 + index * 2;
    await work(second, 40 + index, event, {
      run_mode: mode, work_id: { kind: 'direct_turn', id: mode + '-interruption' },
    });
    await work(second, 40 + index, event + 1, { state: 'interrupted', terminal: true, outcome: 'interrupted',
      owner: 'direct_settlement' });
  }
  await expect.poll(() => page.evaluate(() => window.toastCards.filter(card => card.marker === 'attention')
    .map(card => [card.heading, card.context])))
    .toEqual([['Work Interrupted', 'Direct Run'], ['Work Interrupted', 'Pure Direct Run']]);
  await work(first, 10, 17, {});
  await page.evaluate(id => window.__nativeFixture.exit(id, 0), first);
  await work(second, 11, 22, {});
  await page.evaluate(id => window.__nativeFixture.exit(id, 1), second);
  await expect.poll(started).toBe(soundCount + 5);
  expect(await reads()).toEqual([...Array(4).fill('request-test.wav'), 'success-test.wav',
    'interrupt-test.wav', 'removed-test.wav', 'success-test.wav', 'interrupt-test.wav',
    'success-test.wav', 'success-test.wav', 'success-test.wav', ...Array(3).fill('interrupt-test.wav')]);
  await page.keyboard.press('Tab');
  await expect(page.locator('.application-menu-shield')).toHaveCount(0);
  await secondRow.locator('.nav-row').click();
  const active = page.locator('.runner-row.active');
  await active.hover();
  await tabAction(active, 'close');
  await page.locator('.tab-close-dialog .tab-close-actions button').last().click();
  await expect.poll(() => page.evaluate(() => window.toastCards)).toEqual([survivingCard]);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const log = page.locator('.hub-log-records');
  await expect(log).toContainText('Work completion popup · send-cards · Toast state event rejected · WORK_POPUP_SEND_FAILED');
  await expect(log).not.toContainText('private fixture payload');
});

test('IssueRun Activity before or after Work never consumes or repeats the incident', async ({ page }) => {
  const id = await setupTaskNotifications(page);
  const marker = page.locator('.runner-row .status-dot');
  const activity = value => page.evaluate(async ({ id, value }) => {
    const f = window.__nativeFixture, session = f.sessions.get(id);
    session.feature.config.current.run_mode = 'issue-run';
    session.control.activity = value;
    await f.publish(id);
  }, { id, value });
  const issue = { run_mode: 'issue-run', work_id: { kind: 'issue', id: 'ordered' } };
  const work = (event, stopped) => publishExportWork(page, id, event, stopped ? 'suspended' : 'active',
    { ...issue, owner: 'issue_stage_control', owner_revision: event, outcome: stopped ? 'interrupted' : 'pending',
      interruption_event_id: stopped ? event : 0 });
  const counts = () => page.evaluate(() => [window.exportFixture.cards.length, window.exportFixture.sounds.length]);
  await work(1, false);
  await activity('suspended');
  await expect(marker).toHaveAccessibleName('Suspended');
  expect(await counts()).toEqual([0, 0]);
  await work(2, true);
  await expect.poll(counts).toEqual([1, 1]);
  await work(3, false);
  await activity('running');
  await expect(marker).toHaveAccessibleName('Running');
  await work(4, true);
  await expect.poll(counts).toEqual([1, 2]);
  await activity('suspended');
  await work(4, true);
  await expect(marker).toHaveAccessibleName('Suspended');
  expect(await counts()).toEqual([1, 2]);
});
