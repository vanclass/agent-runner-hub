import { test, expect, configure, createPrepared, transport, useRunnerTestSettings } from './runner-test-setup.mjs';
import { appItem, chooseAppPreference, openAppEntry, openAppMenu } from './application-menu.mjs';

import { openTabMenu, tabAction } from './runner-tab-actions.mjs';

useRunnerTestSettings();

const worker = (workerId, revision, state, extra = {}) =>
  ({ workerId, requestId: 1, revision, state, replacementId: null, ...extra });
const publish = (page, ...restarts) => page.evaluate(restarts => window.externalWorkUpdates.onmessage({
  capacity: 2, assigned: 0, idle: 2, waiting: 0, jobs: [], terminal: [], restarts,
}), restarts);
const resolve = (page, index, targets) => page.evaluate(({ index, targets }) =>
  window.requests[index].resolve({ requestId: index + 1, targets }), { index, targets });
const command = (page, id = 'restart-standby') => openAppEntry(page, 'runner', id);
const groups = page => page.locator('.operation-list > [data-operation-id^="restart:"]');
async function setup(page, spare = true, options = {}) {
  await transport(page, undefined, { tray: true, auto: true, work: true, ...options });
  await configure(page);
  await page.evaluate(async spare => {
    if (!spare) {
      const { RunnerPool } = await import('/src/hub/RunnerPool.ts');
      RunnerPool.prototype.restartTargets = () => [];
    }
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.requests = [];
    native.invoke = (cmd, args) => {
      if (cmd === 'external_work_restart') return new Promise((resolve, reject) =>
        window.requests.push({ resolve, reject, args: Object.keys(args ?? {}) }));
      if (cmd === 'plugin:clipboard-manager|write_text') { window.copied = args.text; return Promise.resolve(); }
      return invoke(cmd, args);
    };
  }, spare);
}

for (const [language, theme] of [['ko', 'black'], ['en', 'light']]) {
  test('standby restart preserves visible work and projects original Worker identities in ' + language, async ({ page }, info) => {
    await setup(page);
    await createPrepared(page);
    const ko = language === 'ko';
    const draft = page.locator('textarea[data-instruction]:visible').first();
    await draft.fill('unsent draft');
    const before = await page.evaluate(async () => {
      const f = window.__nativeFixture;
      f.sessions.get('pty-1').control.observation.execution.owned_execution_alive = true;
      await f.publish('pty-1');
      return document.querySelector('.runner-row.active').dataset.runnerId;
    });
    await chooseAppPreference(page, 'view', 'theme', theme);
    await chooseAppPreference(page, 'settings', 'language', language);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 448, height: 400 });
    await openAppMenu(page, 'runner');
    const action = ko ? '예비·외부 러너 재시작' : 'Restart standby and external Runners';
    const item = appItem(page, 'restart-standby');
    await expect(item).toHaveAccessibleName(action);
    await expect(item).toBeInViewport();
    await info.attach('menu', { body: await page.screenshot(), contentType: 'image/png' });
    await item.press('Enter');
    await expect(item).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
    await expect(draft).toHaveValue('unsent draft');
    await expect(page.locator('.runner-row.active')).toHaveAttribute('data-runner-id', before);
    await expect(page.locator('#restart-warning')).toHaveCount(0);
    const first = worker(7, 2, 'waiting_for_work');
    const second = worker(8, 2, 'waiting_for_handles');
    await publish(page, first, second);
    await resolve(page, 0, [worker(7, 1, 'restarting'), second]);
    const group = groups(page);
    await page.locator('.operation-toggle').click();
    await expect(group.locator('.operation-group-name')).toHaveText(action);
    await expect(group.locator('.operation-group-row .operation-target')).toHaveText('1 / 3');
    await group.locator('.operation-group-row').click();
    const workers = group.locator('[data-operation-id^="restart:worker:"]');
    const outcomes = workers.locator('.operation-outcome');
    await expect(outcomes).toHaveText(ko ? ['작업 완료 대기', '핸들 해제 대기'] :
      ['Waiting for work to finish', 'Waiting for handle release']);
    await workers.last().scrollIntoViewIfNeeded();
    await info.attach('waiting', { body: await page.screenshot(), contentType: 'image/png' });
    await publish(page, worker(7, 3, 'restarting', { replacementId: 9 }), second);
    await expect(workers.first().locator('.operation-target')).toHaveText('#7 → #9');
    await expect(group.locator('progress')).toHaveAttribute('value', '1');
    const failure = worker(8, 4, 'failed', { stage: 'termination', failure: { kind: 'shutdown',
      detail: 'Broken pipe\n' + 'x'.repeat(180) }, cleanup: 'Cleanup incomplete' });
    await publish(page, worker(7, 4, 'restarted', { replacementId: 9 }), failure);
    await publish(page, first, second);
    await publish(page, failure);
    await expect(group.locator('.operation-group-row .operation-target')).toHaveText('3 / 3');
    await expect(outcomes).toHaveText(ko ? ['재시작 완료', '재시작 실패'] : ['Restart complete', 'Restart failed']);
    await workers.last().locator('.operation-row').click();
    const log = workers.locator('pre');
    await expect(log).toContainText('termination\nshutdown\nBroken pipe');
    await expect(log).toContainText('cleanup: Cleanup incomplete');
    await log.scrollIntoViewIfNeeded();
    expect(await page.locator('.operation-list').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await info.attach('failure', { body: await page.screenshot(), contentType: 'image/png' });
    await workers.locator('.operation-detail-actions button').last().click();
    expect(await page.evaluate(() => window.copied)).toBe(await log.textContent());
    await group.locator(':scope > .operation-detail button').click();
    await publish(page, failure);
    await expect(group).toHaveCount(0);
  });
}

for (const outcome of ['retry', 'late exit', 'dismissal']) test('standby termination menu and ' + outcome, async ({ page }) => {
  await setup(page);
  await chooseAppPreference(page, 'settings', 'desktop-notification-settings', 'work-completion-url');
  await page.keyboard.press('Escape');
  await expect(page.locator('.work-url-bookmark')).toBeVisible();
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.standbyAttempts = [];
    window.__nativeFixture.emit('pty-1', '\r\nPRIVATE_STANDBY_OUTPUT\r\n');
    native.invoke = async (cmd, args) => {
      if (cmd === 'pty_close' && args.id === 'pty-1') {
        window.standbyAttempts.push(args.id);
        if (window.standbyAttempts.length === 1) throw { code: 'termination-failed', detail: 'standby close denied' };
      }
      return invoke(cmd, args);
    };
  });
  await command(page);
  await resolve(page, 0, []);
  const row = page.locator('.termination-failures'), button = row.locator('.nav-row');
  await expect(button).toHaveText(/^Standby Runner · [a-f0-9-]{36}$/);
  await button.click();
  await expect(page.locator('.xterm-rows')).toContainText('PRIVATE_STANDBY_OUTPUT');
  await expect(page.locator('.runner-output-diagnostic').last()).toContainText('standby close denied');
  await expect(page.locator('.work-url-bookmark, .runner-terminal .tab-close-actions')).toHaveCount(0);
  const menu = await openTabMenu(row);
  await expect(menu.locator('.hub-context-menu-heading')).toHaveText(['Runner Management']);
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Copy Termination Problem Information', 'Retry Runner Termination', 'Close Tab',
  ]);
  await expect(menu.getByRole('separator')).toHaveCount(1);
  await expect(menu.locator('.hub-context-menu-icon svg')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await button.press('ContextMenu');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.copied)).toBe(
    (await button.textContent()) + '\npty-1\nRunner termination failed.\ntermination-failed\nstandby close denied');
  await button.press('Shift+F10');
  if (outcome === 'retry') await menu.locator('[data-context-item="retryTermination"]').click();
  else {
    await menu.getByRole('menuitem', { name: 'Close Tab' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Close Tab' });
    await expect(confirmation).toContainText('Standby Runner');
    const standby = (await button.textContent()).split(' · ')[1];
    const checkpoint = () => page.evaluate(async id => {
      const { retained } = await import('/src/hub/hubAttachment.ts');
      return retained('tab:' + id)?.dismissed;
    }, standby);
    if (outcome === 'dismissal') {
      await confirmation.getByRole('button', { name: 'Close Tab' }).click();
      await expect(row).toHaveCount(0);
      expect(await checkpoint()).toBe(true);
      expect(await page.evaluate(() => window.standbyAttempts)).toEqual(['pty-1']);
    }
    await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
    await expect.poll(checkpoint).toBeUndefined();
  }
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.standbyAttempts)).toEqual(outcome === 'retry' ? ['pty-1', 'pty-1'] : ['pty-1']);
  await expect(page.locator('.hub-log-viewport .work-url-bookmark')).toBeVisible();
});

test('two Workers succeed while standby lacks authenticated observation and replenishes independently', async ({ page }, info) => {
  await setup(page, true, { pendingStartups: ['pty-2'] });
  await page.clock.install();
  await page.evaluate(async () => {
    const { RunnerPool } = await import('/src/hub/RunnerPool.ts');
    const capture = RunnerPool.prototype.restartTargets;
    RunnerPool.prototype.restartTargets = function () {
      window.testPool = this;
      return capture.call(this);
    };
    window.__nativeFixture.emit('pty-1', 'original standby log\r\n');
  });
  await command(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.observed.has('pty-2'))).toBe(true);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.emit('pty-2', 'Runner ready (terminal only)\r\n');
    Object.assign(f.sessions.get('pty-2').control, { state: 'ready', unverified: true });
    await f.publish('pty-2');
  });
  await resolve(page, 0, [worker(7, 1, 'restarting'), worker(8, 1, 'restarting')]);
  await publish(page, worker(7, 2, 'restarted', { replacementId: 9 }), worker(8, 2, 'restarted', { replacementId: 10 }));
  await page.locator('.operation-toggle').click();
  const group = groups(page), progress = group.locator('.operation-group-row .operation-target');
  await expect(progress).toHaveText('2 / 3');
  await page.clock.fastForward(41000);
  await expect(progress).toHaveText('3 / 3');
  await group.locator('.operation-group-row').click();
  await expect(group.locator('.operation-counts')).toContainText('2 succeeded');
  await expect(group.locator('.operation-counts')).toContainText('1 uncertain');
  const workers = group.locator('[data-operation-id^="restart:worker:"]');
  await expect(workers.locator('.operation-target')).toHaveText(['#7 → #9', '#8 → #10']);
  await expect(workers.locator('.operation-outcome')).toHaveText(['Restart complete', 'Restart complete']);
  const standby = group.locator('.operation-children > [data-status="problem"]');
  await expect(standby.locator('.operation-name')).toHaveText('Standby Runner');
  await expect(standby.locator('.operation-target')).toHaveText(/^[a-f0-9-]{36}$/);
  await expect(standby.locator('.operation-outcome')).toHaveText('Restart unconfirmed');
  await standby.locator('.operation-row').click();
  const detail = standby.locator('pre');
  await expect(detail).toContainText('Fresh authenticated observation unavailable');
  await expect(detail).toContainText('original standby log');
  await expect(detail).toContainText('Runner ready (terminal only)');
  await expect(page.locator('.termination-failures')).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1', 'pty-2']);
  await page.clock.fastForward(5100);
  await expect.poll(() => page.evaluate(() => window.testPool.snapshot.state)).toBe('ready');
  await expect(detail).toContainText('original standby log');
  await expect(page.locator('.termination-failures')).toHaveCount(0);
  await info.attach('replenished', { body: await page.screenshot(), contentType: 'image/png' });
  await group.locator(':scope > .operation-detail button').click();
  await expect(group).toHaveCount(0);
});

test('empty and overlapping menu commands join outstanding work and capture ready replacements once', async ({ page }) => {
  await setup(page, false);
  for (const id of ['restart-all', 'restart-standby']) {
    await command(page, id);
    await resolve(page, id === 'restart-all' ? 0 : 1, []);
    await expect(groups(page)).toHaveCount(0);
  }
  const target = worker(1, 1, 'waiting_for_work', { requestId: 3 });
  await command(page);
  await command(page);
  await command(page, 'restart-all');
  await command(page, 'restart-all');
  await resolve(page, 4, [target]);
  await resolve(page, 2, [target]);
  await resolve(page, 3, [target]);
  await expect(groups(page)).toHaveCount(1);
  await publish(page, { ...target, revision: 2, state: 'restarted', replacementId: 2 });
  await resolve(page, 5, [target]);
  await expect(groups(page)).toHaveCount(0);
  await command(page, 'restart-all');
  await resolve(page, 6, [worker(2, 1, 'restarting', { requestId: 7 })]);
  await publish(page, target);
  await expect(groups(page).locator('.operation-group-row .operation-target')).toHaveText('0 / 1');
  await publish(page, worker(2, 3, 'unconfirmed', { requestId: 7, stage: 'capacity', detail: 'Superseded' }));
  await expect(groups(page)).toHaveAttribute('data-status', 'problem');
  expect(await page.evaluate(() => window.requests.map(r => r.args))).toEqual(Array(7).fill([]));
});

test('dedicated restart preserves tab order, selection, connections, drafts and settings', async ({ page }) => {
  await setup(page);
  await createPrepared(page);
  const draft = page.locator('textarea[data-instruction]:visible').first();
  await draft.fill('first draft');
  await createPrepared(page);
  await draft.fill('second draft');
  const inventory = () => page.evaluate(() => ({
    tabs: [...document.querySelectorAll('.runner-row')].map(row => row.dataset.runnerId),
    selected: document.querySelector('.runner-row.active').dataset.runnerId,
    settings: ['pty-1', 'pty-2'].map(id => window.__nativeFixture.sessions.get(id).feature.config.current),
    closed: window.__nativeFixture.closed,
  }));
  const before = await inventory();
  expect(before.tabs).toHaveLength(2);
  await command(page);
  await resolve(page, 0, []);
  await expect.poll(inventory).toEqual({ ...before, closed: ['pty-3'] });
  await expect(groups(page)).toHaveCount(0);
  await expect(draft).toHaveValue('second draft');
  await page.locator('.runner-row .nav-row').first().click();
  await expect(draft).toHaveValue('first draft');
  await expect(page.locator('#restart-warning')).toHaveCount(0);
});

test('hosts without native management still replace standby with no tabs', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' }));
  await setup(page, true, { tray: false });
  for (const [index, id] of ['restart-standby', 'restart-all'].entries()) {
    await command(page, id);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed.length)).toBe(index + 1);
    await expect(groups(page)).toHaveCount(0);
  }
  expect(await page.evaluate(() => window.requests.length)).toBe(0);
  await expect(page.locator('.runner-row')).toHaveCount(0);
});

test('global capture schedules visible work alongside independent ready and busy Workers', async ({ page }) => {
  await setup(page);
  await createPrepared(page);
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.observation.execution.owned_execution_alive = true;
    await f.publish('pty-1');
  });
  await command(page, 'restart-all');
  const busy = worker(5, 1, 'waiting_for_work');
  await publish(page, busy, worker(6, 3, 'restarted', { replacementId: 7 }));
  await resolve(page, 0, [busy, worker(6, 0, 'restarting')]);
  await expect(groups(page).locator('.operation-group-row .operation-target')).toHaveText('2 / 4');
  await expect(groups(page).locator('.operation-children [data-status="pending"]')).toHaveCount(2);
  await tabAction(page.locator('.runner-row'), 'pending');
  await expect(groups(page).locator('.operation-group-row .operation-target')).toHaveText('3 / 4');
  await publish(page, worker(5, 2, 'restarted', { replacementId: 8 }));
  await expect(groups(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
});

test('unavailable channel leaves no stranded targets and preserves the native error', async ({ page }) => {
  await setup(page, true, { observationFailure: 'Channel closed' });
  await command(page);
  await resolve(page, 0, [worker(9, 0, 'restarting')]);
  await page.locator('.operation-toggle').click();
  await groups(page).locator('.operation-group-row').click();
  await expect(groups(page).locator('.operation-group-row .operation-target')).toHaveText('2 / 2');
  const row = groups(page).locator('[data-operation-id="restart:worker:1:9"]');
  await row.locator('button').click();
  await expect(row.locator('pre')).toContainText('Channel closed');
  await expect(row.locator('.operation-outcome')).toHaveText('Restart outcome unconfirmed');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
});

test('the diagnostic log preserves native stages and supersession for each original Worker', async ({ page }) => {
  await setup(page, false);
  await command(page, 'restart-all');
  const targets = ['original', 'termination', 'startup', 'readiness'].map((stage, index) =>
    worker(index + 1, 4, 'failed', { stage, failure: { kind: 'transport', detail: 'failure at ' + stage },
      replacementId: index > 1 ? index + 10 : null }));
  targets.push(worker(5, 4, 'unconfirmed', { stage: 'installation', detail: 'Installation changed' }));
  await resolve(page, 0, targets);
  await page.locator('.operation-toggle').click();
  await groups(page).locator('.operation-group-row').click();
  await expect(groups(page).locator('.operation-group-row .operation-target')).toHaveText('5 / 5');
  for (const target of targets) {
    const row = page.locator(`[data-operation-id="restart:worker:1:${target.workerId}"]`);
    await row.locator('.operation-row').click();
    await expect(row.locator('pre')).toContainText(target.stage);
    await expect(row.locator('pre')).toContainText(target.detail ?? target.failure.detail);
    await expect(row.locator('pre')).toContainText('External Worker #' + target.workerId);
  }
});

test('subscription terminal and invocation uncertainty stay independent of local replacement', async ({ page }) => {
  await setup(page);
  const terminal = worker(5, 2, 'failed', { stage: 'readiness', failure: { kind: 'transport', detail: 'Process lost' } });
  await publish(page, terminal);
  await publish(page, terminal);
  await publish(page, worker(5, 1, 'waiting_for_handles'));
  await expect(groups(page)).toHaveCount(1);
  await command(page, 'restart-all');
  await page.evaluate(() => window.requests[0].reject({ detail: 'IPC disconnected' }));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await expect(groups(page)).toHaveCount(2);
  await page.locator('.operation-toggle').click();
  await groups(page).last().locator('.operation-row').click();
  await expect(groups(page).last().locator('pre')).toContainText('IPC disconnected');
  expect(await page.evaluate(() => window.requests.length)).toBe(1);
});
