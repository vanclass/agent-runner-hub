import { evidence, restore, saved, preferences as storedPreferences, tabId } from './quick-settings-fixture.mjs';
import { chooseQuick, quickField } from './quick-settings-actions.mjs';
import { exportTransport, mountNotificationStack } from './work-notification-fixture.mjs';
import { appItem, chooseAppPreference, openAppEntry } from './application-menu.mjs';
import { activeFixtureSession, tabAction } from './runner-tab-actions.mjs';
import { test, expect, useRunnerTestSettings, configure, create, transport as runnerTransport } from './runner-test-setup.mjs';

useRunnerTestSettings();

const transport = page => exportTransport(page, runnerTransport);

const browserLogs = page => page.evaluate(() => window.__nativeFixture.logRecords.filter(record =>
  ['work-completion-url/open-page', 'desktop-work-popup/completion-url'].includes(record.operation)));

const ordinary = 'https://example.org/finished';

const conversation = 'https://chatgpt.com/c/12345678-1234-1234-1234-123456789abc';

const projectConversation = conversation.replace('/c/', '/g/g-p-disposable/c/');

const button = page => page.locator('.work-url-bookmark');

const hints = '\nBookmark settings (Ctrl+B)\nOpen saved URL (Ctrl+Shift+B)';
const revisionTooltip = `${projectConversation}\nSend Revision${hints}`;

const dialog = page => page.locator('.work-url-dialog[open]');

const field = page => dialog(page).locator('input');

const trigger = page => dialog(page).locator('select');

const urlActions = page => dialog(page).locator('.work-url-control button');

const home = page => page.locator('.nav-row.single-entry').click();

const row = (page, index = 0) => page.locator('.runner-row').nth(index);

const runner = (page, index) => row(page, index).locator('.nav-row').click();

const storedTabs = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs);

const dismissMenu = page => page.locator('.application-menu-shield').click({ position: { x: 1200, y: 620 } });

async function settings(page) { await openAppEntry(page, 'settings', 'desktop-notification-settings'); }

async function configureUrl(page, url, mode) {
  await button(page).click();
  await field(page).fill(url);
  await trigger(page).selectOption(mode);
  await dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
}

async function expectDialogGeometry(page, expect) {
  for (const control of [dialog(page).locator('.work-url-control'), trigger(page)]) {
    await expect(control).toHaveCSS('height', '38px');
    await expect(control).toHaveCSS('border-radius', '10px');
  }
  for (const action of await urlActions(page).all()) {
    await expect(action).toHaveCSS('width', '28px');
    await expect(action).toHaveCSS('height', '28px');
  }
  for (const action of await dialog(page).locator('.work-url-actions button').all()) {
    await expect(action).toHaveCSS('height', '36px');
    await expect(action).toHaveCSS('border-radius', '10px');
  }
}

test('retired Runner keeps read-only settings through repeated failure and delayed exit', async ({ page }) => {
  await restore(page, [saved('codex', 'second', 's2', { runMode: 'issue-run' }), saved('codex', 'first', 's1')]);
  await runner(page, 0);
  await expect(quickField(page, 'Run Mode')).toContainText('Issue Run');
  await chooseQuick(page, 'Project / Target', 'Exact');
  await expect(quickField(page, 'Project / Target')).toHaveText(/^Exact/);
  await settings(page);
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await configureUrl(page, projectConversation, 'send-revision');
  const quick = page.locator('.runner-quick-settings button[name]');
  const values = () => quick.evaluateAll(buttons => buttons.map(b => [b.name, b.textContent, b.title]));
  const original = await values();
  expect(original.length).toBeGreaterThanOrEqual(7);
  const selections = (await storedPreferences(page)).runnerSelections;
  await page.locator('textarea[data-instruction]').fill('unsent');
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.attempts = [];
    window.retainedActions = [];
    window.__nativeFixture.emit('pty-1', '\r\nPRIVATE_SCROLLBACK\r\n');
    native.invoke = (command, args) => {
      if (command === 'plugin:clipboard-manager|write_text' || command === 'work_completion_url') {
        window.retainedActions.push([command, args]);
        return Promise.resolve({ outcome: 'opened' });
      }
      if (command !== 'pty_close' || args.id !== 'pty-1') return invoke(command, args);
      window.attempts.push(args.id);
      if (window.attempts.length === 2) return new Promise((_, reject) => {
        window.rejectRetry = () => reject({ code: 'termination-failed', detail: 'denied attempt 2' });
      });
      return Promise.reject({ code: 'termination-failed', detail: 'denied attempt ' + window.attempts.length });
    };
  });
  await tabAction(row(page), 'close');
  await page.locator('.tab-close-confirm').click();
  await page.locator('.termination-failures button').click();
  await expect(page.locator('.runner-output-diagnostic').last()).toContainText('denied attempt 1');
  expect(await values()).toEqual(original);
  await expect(quick.first()).toBeDisabled();
  await expect(page.locator('.runner-quick-settings button[name]:not([aria-disabled="true"])')).toHaveCount(0);
  await expect(page.locator('textarea[data-instruction]')).toHaveCount(0);
  await button(page).click();
  await expect(field(page)).toHaveValue(projectConversation);
  await expect(field(page)).not.toBeEditable();
  await expect(trigger(page)).toHaveValue('send-revision');
  await expect(trigger(page)).toBeDisabled();
  await expect(urlActions(page).nth(1)).toBeDisabled();
  await expect(urlActions(page).last()).toBeEnabled();
  await expect(dialog(page).locator('button[type=submit]')).toBeDisabled();
  await page.keyboard.press('Escape');
  const card = page.locator('.runner-output-diagnostic').last();
  await card.locator('.runner-status-toggle').click();
  await card.locator('.runner-status-dismiss').click();
  await expect(page.getByText('denied attempt 1', { exact: false })).toHaveCount(0);
  const retained = page.locator('.termination-failures');
  await tabAction(retained, 'retryTermination');
  await expect(retained.getByRole('status')).toHaveText('Retrying termination…');
  await retained.locator('button').press('Shift+F10');
  await expect(page.locator('.hub-context-menu-heading')).toHaveText(['Runner Management', 'Tab Management']);
  await expect(page.getByRole('menuitem')).toHaveText([
    'Copy Termination Problem Information', 'Duplicate Runner tab', 'Close Tab',
  ]);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.rejectRetry());
  await expect(page.locator('.runner-output-diagnostic').last()).toContainText('denied attempt 2');
  expect(await values()).toEqual(original);
  expect((await storedPreferences(page)).runnerSelections).toEqual(selections);
  expect(await page.evaluate(() => window.attempts)).toEqual(['pty-1', 'pty-1']);
  await tabAction(retained, 'retryTermination');
  await expect(page.locator('.runner-output-diagnostic').last()).toContainText('denied attempt 3');
  expect(await values()).toEqual(original);
  await expect(retained.locator('.runner-name')).toHaveText('Saved 0');
  await expect(page.locator('.xterm-rows')).toContainText('PRIVATE_SCROLLBACK');
  await tabAction(retained, 'copyTermination');
  await expect(retained.getByRole('status')).toHaveText('Copied');
  const diagnostic = await page.evaluate(() => window.retainedActions[0][1].text);
  expect(diagnostic).toBe(['Saved 0', tabId(0), 'pty-1', 'Runner termination failed.',
    'termination-failed', 'denied attempt 3'].join('\n'));
  await expect(button(page)).toHaveAttribute('title', revisionTooltip);
  await button(page).click();
  await expect(field(page)).toHaveValue(projectConversation);
  await expect(field(page)).not.toBeEditable();
  await expect(trigger(page)).toHaveValue('send-revision');
  await expect(trigger(page)).toBeDisabled();
  await urlActions(page).first().click();
  await urlActions(page).last().click();
  await expect.poll(() => page.evaluate(() => window.retainedActions.slice(1))).toEqual([
    ['plugin:clipboard-manager|write_text', { text: projectConversation }],
    ['work_completion_url', { url: projectConversation, action: 'open_new_tab' }],
  ]);
  await page.keyboard.press('Escape');
  const source = (await evidence(page)).find(s => s.id === 'pty-1');
  await runner(page, 0);
  await tabAction(retained, 'duplicate');
  await expect(row(page)).toHaveClass(/active/);
  const copy = await row(page).getAttribute('data-runner-id');
  expect([tabId(0), tabId(1)]).not.toContain(copy);
  await expect(row(page).locator('.nav-row')).toHaveAttribute('title', 'Saved 0');
  const pty = await activeFixtureSession(page);
  expect(['pty-1', 'pty-2']).not.toContain(pty);
  const created = async () => (await evidence(page)).find(s => s.id === pty);
  await expect.poll(async () => (await created())?.settings).toMatchObject(source.settings);
  expect((await created()).recovery).toEqual([]);
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
  await button(page).click();
  await expect(field(page)).toHaveValue(projectConversation);
  await expect(trigger(page)).toHaveValue('send-revision');
  await page.keyboard.press('Escape');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await retained.locator('button').click();
  expect(await values()).toEqual(original);
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
  await expect(retained).toHaveCount(0);
  const remaining = (await storedPreferences(page)).runnerSelections;
  expect(remaining[tabId(0)]).toBeUndefined();
  expect(remaining[tabId(1)]).toEqual(selections[tabId(1)]);
  expect(remaining[copy].runMode).toBe('task-run');
});

test('completion URL settings are independent, localized and restored by stable tab identity', async ({ page }, info) => {
  await transport(page);
  await configure(page);
  await expect(button(page)).toHaveCount(0);
  const hubViewport = page.locator('.hub-log-records');
  const hubGeometry = await hubViewport.boundingBox();
  await settings(page);
  const toggle = appItem(page, 'work-completion-url');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('[data-menu-item="work-copy-revision"] + [data-menu-item="work-completion-url"]')).toBeVisible();
  await toggle.click();
  await dismissMenu(page);
  await expect(button(page)).toBeVisible();
  await expect(page.locator('.hub-log-viewport > .work-url-bookmark')).toBeVisible();
  expect(await hubViewport.boundingBox()).toEqual(hubGeometry);
  await expect(button(page)).not.toHaveClass(/configured/);
  await expect(button(page).locator('path')).toHaveAttribute('fill', 'none');
  await expect(button(page)).toHaveAttribute('title', 'Work Completion URL Integration' + hints);
  const hubBookmark = await button(page).boundingBox();
  expect(hubBookmark).toMatchObject({ width: 36, height: 36 });
  await expect(button(page)).toHaveCSS('border-radius', '9px');
  const hubContentRight = await hubViewport.evaluate(node => node.getBoundingClientRect().left + node.clientWidth);
  expect(hubContentRight - hubBookmark.x - hubBookmark.width).toBeCloseTo(12);
  expect(hubBookmark.y - hubGeometry.y).toBeCloseTo(12);
  await button(page).hover();
  await expect(button(page)).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, -1)');
  await button(page).click();
  await expect(trigger(page)).toHaveValue('none');
  await expect(dialog(page).getByRole('button').filter({ hasText: /Reset|Save/ })).toHaveText(['Reset', 'Save']);
  await expect(dialog(page).getByRole('button')).toHaveCount(6);
  await expect(urlActions(page)).toHaveCount(3);
  await expect(urlActions(page).nth(1)).toBeEnabled();
  await expect(dialog(page).locator('.settings-close')).toHaveCount(0);
  await expect(urlActions(page).first()).toBeDisabled();
  await expect(urlActions(page).last()).toBeDisabled();
  await expectDialogGeometry(page, expect);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(ordinary);
  await expect(field(page)).toHaveValue(ordinary);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();

  await create(page);
  const viewport = () => page.locator('.terminal-host').boundingBox();
  const original = await viewport();
  await expect(page.locator('.runner-log-viewport > .work-url-bookmark')).toBeVisible();
  await configureUrl(page, projectConversation, 'send-revision');
  await expect(button(page)).toHaveClass(/configured/);
  await expect(button(page)).toHaveAttribute('title', revisionTooltip);
  await expect(button(page).locator('path')).toHaveAttribute('fill', 'none');
  await page.mouse.move(0, 0);
  const runnerBookmark = await button(page).boundingBox();
  const track = await page.locator('.terminal-host .scrollbar.vertical').boundingBox();
  expect(runnerBookmark).toMatchObject({ width: 36, height: 36 });
  expect(track.x - runnerBookmark.x - runnerBookmark.width).toBeCloseTo(12);
  expect(runnerBookmark.y - original.y).toBeCloseTo(12);

  await create(page);
  await button(page).click();
  await expect(trigger(page)).toHaveValue('send-revision');
  await expect(field(page)).toHaveValue('');
  await field(page).fill(ordinary);
  const form = dialog(page).locator('form');
  await form.evaluate(element => {
    let submissions = 0;
    element.addEventListener('submit', () => { element.dataset.submissions = String(++submissions); });
  });
  await field(page).press('Enter');
  await expect(dialog(page).getByRole('alert')).toBeVisible();
  await expect(form).toHaveAttribute('data-submissions', '1');
  await trigger(page).selectOption('none');
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(button(page)).not.toHaveClass(/configured/);

  await home(page);
  await button(page).click();
  await expect(trigger(page)).toHaveValue('none');
  await expect(field(page)).toHaveValue('');
  await page.keyboard.press('Escape');
  await configureUrl(page, ordinary, 'none');
  await runner(page, 1);
  await button(page).click();
  await expect(trigger(page)).toHaveValue('send-revision');
  await expect(field(page)).toHaveValue('');
  await page.keyboard.press('Escape');

  await runner(page, 0);
  await button(page).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('replacement');
  await expect(field(page)).toHaveValue('replacement');
  await page.keyboard.press('Shift+Tab');
  await expect(dialog(page).getByRole('button', { name: 'Save' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(field(page)).toBeFocused();
  await page.mouse.click(5, 5);
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveAttribute('title', revisionTooltip);
  await settings(page);
  await toggle.click();
  await dismissMenu(page);
  await expect(button(page)).toHaveCount(0);
  await expect.poll(viewport).toEqual(original);
  await page.reload();
  await expect(button(page)).toHaveCount(0);
  await settings(page);
  await toggle.click();
  await dismissMenu(page);
  await runner(page, 0);
  await expect(button(page)).toHaveAttribute('title', revisionTooltip);
  const originalPty = await activeFixtureSession(page);
  await tabAction(row(page), 'ready');
  await expect.poll(() => activeFixtureSession(page)).not.toBe(originalPty);
  await expect(button(page)).toHaveAttribute('title', revisionTooltip);
  await home(page);
  await expect(button(page)).toHaveAttribute('title', `${ordinary}\nNone${hints}`);

  await chooseAppPreference(page, 'view', 'theme', 'black');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await dismissMenu(page);
  await expect(page.locator('.hub')).toHaveAttribute('data-theme', 'black');
  await expect(button(page)).toHaveAccessibleName('작업 완료 URL 연동');
  await expect(button(page)).toHaveAttribute('title', `${ordinary}\n없음\n북마크 설정 (Ctrl+B)\n저장된 URL 열기 (Ctrl+Shift+B)`);
  await expect(button(page)).toHaveCSS('color', 'rgb(166, 202, 255)');
  await button(page).click();
  await expect(trigger(page).locator('option')).toHaveText(['없음', '리비전 보내기']);
  await expect(urlActions(page).first()).toHaveAccessibleName('URL 복사');
  await expect(urlActions(page).nth(1)).toHaveAccessibleName('URL 붙여넣기');
  await expect(urlActions(page).last()).toHaveAccessibleName('페이지 열기');
  await expectDialogGeometry(page, expect);
  await expect(field(page)).toBeFocused();
  await page.keyboard.insertText(conversation);
  await expect(field(page)).toHaveValue(conversation);
  await trigger(page).selectOption('send-revision');
  await trigger(page).focus();
  await info.attach('single-entry-dark', { body: await dialog(page).screenshot(), contentType: 'image/png' });
  await dialog(page).getByRole('button', { name: '초기화' }).click();
  await expect(field(page)).toHaveValue('');
  await expect(trigger(page)).toHaveValue('send-revision');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(ordinary);
  await expect(field(page)).toHaveValue(ordinary);
  await dialog(page).getByRole('button', { name: '초기화' }).click();
  await dialog(page).getByRole('button', { name: '저장' }).click();
  await expect(button(page)).toBeFocused();
  await expect(button(page)).not.toHaveClass(/configured/);
  await expect(button(page)).toHaveCSS('color', 'rgb(166, 170, 178)');

  const [first, second] = await storedTabs(page);
  await tabAction(row(page), 'close');
  if (await page.locator('.tab-close-dialog').isVisible()) {
    await page.locator('.tab-close-actions button').last().click();
  }
  await expect.poll(() => storedTabs(page)).toEqual([expect.objectContaining({ id: second.id })]);
  expect(first.workCompletionUrl).toEqual({ url: projectConversation, trigger: 'send-revision' });
});

for (const surface of ['Single Entry', 'Runner']) test(surface + ' pastes only the draft URL', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  if (surface === 'Runner') await create(page);
  await configureUrl(page, ordinary, 'none');
  await button(page).click();
  await trigger(page).selectOption('send-revision');
  const paste = urlActions(page).nth(1);
  await expect(paste).toHaveAccessibleName('Paste URL');
  await page.evaluate(url => { window.exportFixture.clipboardText = url; }, conversation);
  await paste.click();
  await expect(field(page)).toHaveValue(conversation);
  await expect(trigger(page)).toHaveValue('send-revision');
  await page.evaluate(() => { window.exportFixture.clipboardRejected = true; });
  await paste.click();
  await expect(dialog(page).getByRole('alert')).toHaveText('Could not read clipboard text.');
  await expect(field(page)).toHaveValue(conversation);
  await expect(trigger(page)).toHaveValue('send-revision');
  await dialog(page).getByText('Cancel').click();
  await button(page).click();
  await expect(field(page)).toHaveValue(ordinary);
  await expect(trigger(page)).toHaveValue('none');
  await page.evaluate(() => { window.exportFixture.clipboardRejected = false; });
  await paste.click();
  await dialog(page).getByText('Save').click();
  await button(page).click();
  await expect(field(page)).toHaveValue(conversation);
  await expect(trigger(page)).toHaveValue('none');
  expect(await page.evaluate(() => window.exportFixture.actions)).toEqual([]);
});

test('completion URL draft actions preserve the full value and never save or submit it', async ({ page, context }, info) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  await configureUrl(page, projectConversation, 'send-revision');
  await button(page).click();
  await expectDialogGeometry(page, expect);
  const saved = await storedTabs(page);
  const actions = () => page.evaluate(() => window.exportFixture.actions);
  const copy = urlActions(page).first();
  const open = urlActions(page).last();
  const display = dialog(page).locator('.work-url-display');
  const longUrl = `https://example.org/${'segment/'.repeat(35)}#recognizable-end`;
  const actionBounds = await open.boundingBox();
  await expect(field(page)).toBeFocused();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(url => navigator.clipboard.writeText(url), longUrl);
  await page.keyboard.press('ControlOrMeta+v');
  await expect(field(page)).toHaveValue(longUrl);
  await expect(display).toBeHidden();
  await expect(copy).toHaveAttribute('title', 'Copy URL');
  await page.keyboard.press('Tab');
  await expect(copy).toBeFocused();
  await expect(display).toBeVisible();
  await expect(display.locator('span').first()).toHaveCSS('text-overflow', 'ellipsis');
  expect(await display.locator('span').first().evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await expect(display.locator('span').last()).toHaveText('recognizable-end');
  await expect(field(page)).toHaveAttribute('title', longUrl);
  expect(await open.boundingBox()).toEqual(actionBounds);
  await info.attach('runner-light-long-url', { body: await dialog(page).screenshot(), contentType: 'image/png' });
  await copy.press('Enter');
  await expect.poll(actions).toEqual([['plugin:clipboard-manager|write_text', { text: longUrl }]]);
  await expect(copy).toHaveAttribute('title', 'Copied');
  await expect(dialog(page).getByRole('status')).toHaveText('Copied');
  await expect(copy.locator('svg path')).toHaveAttribute('d', 'm3.5 8 3 3 6-6');
  await expect(copy).toHaveAttribute('title', 'Copy URL');
  await open.click();
  await expect.poll(actions).toEqual([
    ['plugin:clipboard-manager|write_text', { text: longUrl }],
    ['work_completion_url', { url: longUrl, action: 'open_new_tab' }],
  ]);
  await expect(trigger(page)).toHaveValue('send-revision');
  await expect(field(page)).toHaveValue(longUrl);
  expect(await storedTabs(page)).toEqual(saved);

  await page.evaluate(() => {
    window.exportFixture.browserOutcome = { outcome: 'interrupted', reason: 'departed',
      diagnostic: { stage: 'navigation', condition: 'departed', route: 'dispatched', timeout: false } };
  });
  await open.click();
  await expect(dialog(page).getByRole('status').filter({ hasText: 'Opening the page was interrupted.' })).toBeVisible();
  const request = ['work_completion_url', { url: longUrl, action: 'open_new_tab' }];
  expect((await actions()).slice(1)).toEqual([request, request]);
  await expect(dialog(page)).toBeVisible();
  await expect(field(page)).toHaveValue(longUrl);
  await expect(trigger(page)).toHaveValue('send-revision');
  expect(await storedTabs(page)).toEqual(saved);

  await page.evaluate(() => {
    window.exportFixture.clipboardRejected = true;
    window.exportFixture.browserFailure = { code: 'private-account', cause: 'private-message',
      diagnostic: { stage: 'navigation', condition: 'private-clipboard', route: 'dispatched' } };
  });
  await open.click();
  await expect(dialog(page).getByRole('alert')).toHaveText('Could not open the URL in Chrome.');
  await expect.poll(() => browserLogs(page)).toMatchObject([
    { operation: 'work-completion-url/open-page', code: 'WORK_POPUP_BROWSER_INTERRUPTED',
      actual: 'settings navigation/departed route/dispatched' },
    { operation: 'work-completion-url/open-page', code: 'WORK_POPUP_BROWSER_FAILED',
      actual: 'settings navigation/unknown route/dispatched' },
  ]);
  const diagnostics = JSON.stringify(await browserLogs(page));
  expect(diagnostics).not.toContain(longUrl);
  expect(diagnostics).not.toContain('private-');
  await field(page).fill('invalid draft');
  await expect(open).toBeDisabled();
  await expect(copy).toBeEnabled();
  await copy.click();
  await expect(dialog(page).getByRole('alert')).toHaveText('Could not copy text');
  expect((await actions()).at(-1)).toEqual(['plugin:clipboard-manager|write_text', { text: 'invalid draft' }]);
  await expect(copy).toHaveAttribute('title', 'Copy URL');
  await page.keyboard.press('Escape');
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveAttribute('title', revisionTooltip);
  expect(await storedTabs(page)).toEqual(saved);
  await configureUrl(page, longUrl, 'none');
  expect((await storedTabs(page))[0].workCompletionUrl).toEqual({ url: longUrl, trigger: 'none' });
  await button(page).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(longUrl);
  await page.setViewportSize({ width: 380, height: 680 });
  await expect(dialog(page)).toHaveCSS('width', '348px');
  await expect(open).toBeInViewport();
  await expectDialogGeometry(page, expect);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });
  await home(page);
  await expect(page.locator('.hub-log-message.warning').filter({ hasText: 'navigation/departed' }))
    .toContainText('Open Page');
  await expect(page.locator('.hub-log-message.failure').filter({ hasText: 'navigation/unknown' }))
    .toContainText('Open Page');
});

async function rejectedEntry(page) {
  await exportTransport(page, (target, id, options) =>
    runnerTransport(target, id, { ...options, workMode: 'rejected-before-work' }));
  await configure(page);
  return page.locator('textarea[data-instruction]');
}

async function toggleIntegration(page) {
  await settings(page);
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
}

async function readConfiguration(page) {
  await button(page).click();
  const value = { url: await field(page).inputValue(), trigger: await trigger(page).inputValue() };
  await page.keyboard.press('Escape');
  return value;
}

const attempts = page => page.evaluate(() => window.__nativeFixture.deliveredSets.map(item => item.instruction));
const preferences = page => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')));

test('opening an unset URL keeps both owners uninitialized until Save', async ({ page }) => {
  await transport(page);
  await configure(page);
  await toggleIntegration(page);
  const editor = page.locator('.composer textarea');
  const entry = async () => (await preferences(page)).singleEntryCompletionUrl;
  const tab = async () => (await storedTabs(page))[0].workCompletionUrl;
  for (const record of [entry, tab]) {
    if (record === tab) await create(page);
    expect(await record()).toBeUndefined();
    await editor.press('Control+Shift+b');
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('');
    expect(await record()).toBeUndefined();
    await field(page).fill(projectConversation);
    await trigger(page).selectOption('send-revision');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
    expect(await record()).toBeUndefined();
    expect(await page.evaluate(() => window.exportFixture.actions)).toEqual([]);
  }
  await editor.press('Control+Shift+b');
  await field(page).fill(ordinary);
  await field(page).press('Enter');
  await expect.poll(tab).toEqual({ url: ordinary, trigger: 'none' });
  expect(await entry()).toBeUndefined();
});

for (const [scenario, disabled, newer] of [
  ['enabled integration', false, '  Independent B\nsecond line  '],
  ['disabled integration', true, '  Independent B\nsecond line  '],
  ['disabled integration with URL only', true, ''],
]) test(`uncaptured instruction isolates the newer draft during ${scenario}`, async ({ page }) => {
  const editor = await rejectedEntry(page);
  await editor.fill('Instruction A');
  await editor.press('Enter');
  await expect.poll(() => attempts(page)).toEqual(['Instruction A']);
  await home(page);
  await toggleIntegration(page);
  await editor.fill(newer);
  await configureUrl(page, projectConversation, 'send-revision');
  if (disabled) await toggleIntegration(page);
  if (newer) await editor.press('Control+z');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('Instruction A');
  if (disabled) {
    await expect(button(page)).toHaveCount(0);
    expect((await preferences(page)).workCompletionUrlEnabled).toBe(false);
    await toggleIntegration(page);
  }
  const current = await readConfiguration(page);
  const saved = await preferences(page);
  expect(await attempts(page)).toEqual(['Instruction A']);
  await editor.press('Control+y');
  if (newer) await editor.press('Control+y');
  await expect(editor).toHaveValue(newer);
  const restored = await readConfiguration(page);
  expect(await attempts(page)).toEqual(['Instruction A']);
  expect(await page.evaluate(() => window.exportFixture.clipboardReads ?? 0)).toBe(0);
  expect(await page.evaluate(() => window.exportFixture.actions)).toEqual([]);
  expect(current).toEqual({ url: projectConversation, trigger: 'send-revision' });
  expect(restored).toEqual(current);
  expect(saved).toMatchObject({ workCompletionUrlEnabled: true, workCompletionLastTrigger: 'send-revision',
    singleEntryCompletionUrl: current });
  expect((await preferences(page)).singleEntryCompletionUrl).toEqual(current);
});


test('toggling integration keeps the Single Entry configuration', async ({ page }) => {
  await rejectedEntry(page);
  await toggleIntegration(page);
  await configureUrl(page, projectConversation, 'send-revision');
  const configured = { url: projectConversation, trigger: 'send-revision' };
  await toggleIntegration(page);
  await expect(button(page)).toHaveCount(0);
  expect((await preferences(page)).singleEntryCompletionUrl).toEqual(configured);
  await toggleIntegration(page);
  expect(await readConfiguration(page)).toEqual(configured);
  expect(await attempts(page)).toEqual([]);
  expect(await page.evaluate(() => window.exportFixture.actions)).toEqual([]);
});

test('disabled integration preserves newer settings across Undo and manual resubmission', async ({ page }) => {
  const editor = await rejectedEntry(page);
  await toggleIntegration(page);
  await configureUrl(page, ordinary, 'none');
  await editor.fill('Enabled A');
  await editor.press('Enter');
  await expect.poll(() => attempts(page)).toEqual(['Enabled A']);
  await home(page);
  await editor.fill('Saved B');
  await configureUrl(page, projectConversation, 'send-revision');
  await toggleIntegration(page);
  await editor.press('Control+z');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('Enabled A');
  await expect(button(page)).toHaveCount(0);
  expect(await preferences(page)).toMatchObject({ workCompletionUrlEnabled: false,
    workCompletionLastTrigger: 'send-revision', singleEntryCompletionUrl: { url: projectConversation, trigger: 'send-revision' } });
  await editor.press('Enter');
  await expect.poll(() => attempts(page)).toEqual(['Enabled A', 'Enabled A']);
  expect((await storedTabs(page)).map(tab => tab.workCompletionUrl)).toEqual([
    { url: ordinary, trigger: 'none' }, undefined,
  ]);
  await home(page);
  await toggleIntegration(page);
  await expect(editor).toHaveValue('');
  expect(await readConfiguration(page)).toEqual({ url: projectConversation, trigger: 'send-revision' });
  expect(await attempts(page)).toEqual(['Enabled A', 'Enabled A']);
  expect(await page.evaluate(() => window.exportFixture.actions)).toEqual([]);
});

for (const captured of [false, true]) test(`URL-only edits survive Undo with ${captured ? 'empty' : 'absent'} capture`, async ({ page }) => {
  const editor = await rejectedEntry(page);
  if (captured) {
    await toggleIntegration(page);
    await configureUrl(page, '', 'send-revision');
  }
  await editor.fill('Original');
  await editor.press('Enter');
  await expect.poll(() => attempts(page)).toEqual(['Original']);
  await home(page);
  if (!captured) await toggleIntegration(page);
  await configureUrl(page, projectConversation, 'send-revision');
  await editor.press('Control+z');
  await expect(editor).toHaveValue('Original');
  expect(await readConfiguration(page)).toEqual({ url: projectConversation, trigger: 'send-revision' });
  await editor.press('Control+y');
  await expect(editor).toHaveValue('');
  expect(await readConfiguration(page)).toEqual({ url: projectConversation, trigger: 'send-revision' });
  expect(await attempts(page)).toEqual(['Original']);
  expect(await page.evaluate(() => window.exportFixture.actions)).toEqual([]);
});


test('Single Entry completion trigger and address stay independent of text history', async ({ page }) => {
  await runnerTransport(page, undefined, { work: true, auto: true, workMode: 'rejected-before-work' });
  await configure(page);
  await settings(page);
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await configureUrl(page, projectConversation, 'send-revision');
  const editor = page.locator('textarea[data-instruction]');
  await editor.fill('Original instruction');
  await editor.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  await home(page);
  await editor.fill('Independent draft');
  await configureUrl(page, ordinary, 'none');
  for (const [key, text] of [['z', ''], ['z', 'Original instruction'], ['y', ''], ['y', 'Independent draft']]) {
    await editor.press('Control+' + key);
    await expect(editor).toHaveValue(text);
    await expect(editor).toBeFocused();
    expect(await readConfiguration(page)).toEqual({ url: ordinary, trigger: 'none' });
  }
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
});

test('completion URL Single Entry transfers configured and empty snapshots to the assigned Runner', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await configureUrl(page, projectConversation, 'send-revision');
  await page.locator('textarea[data-instruction]').fill('assign configured URL');
  await page.locator('textarea[data-instruction]').press('Enter');
  await expect.poll(() => storedTabs(page)).toEqual([expect.objectContaining({
    workCompletionUrl: { url: projectConversation, trigger: 'send-revision' },
  })]);
  const [assigned] = await storedTabs(page);
  await home(page);
  await expect(button(page)).not.toHaveClass(/configured/);
  await button(page).click();
  await expect(trigger(page)).toHaveValue('send-revision');
  await page.keyboard.press('Escape');

  await create(page);
  await configureUrl(page, ordinary, 'none');
  const [, idle] = await storedTabs(page);
  await home(page);
  await chooseAppPreference(page, 'runner', 'allocation', 'reuse-idle');
  await dismissMenu(page);
  await page.locator('textarea[data-instruction]').fill('assign empty URL');
  await page.locator('textarea[data-instruction]').press('Enter');
  await expect.poll(() => storedTabs(page)).toEqual([
    expect.objectContaining({ id: assigned.id, workCompletionUrl: { url: projectConversation, trigger: 'send-revision' } }),
    expect.objectContaining({ id: idle.id, workCompletionUrl: { url: '', trigger: 'send-revision' } }),
  ]);
  await expect(button(page)).not.toHaveClass(/configured/);
  await button(page).click();
  await expect(trigger(page)).toHaveValue('send-revision');
});

async function publish(page, first, id, published) {
  await page.evaluate(async ({ first, id, published }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const fixture = window.__nativeFixture;
    const work = terminalWork(id, id, published ? {
      run_mode: 'task-run', work_id: { kind: 'task', id: String(id) },
    } : {});
    fixture.notify(first, 'work.changed', { change: 'created', work });
    fixture.notify(first, 'work.changed', { change: 'updated', work: {
      ...work, event_id: id + 1, state: 'succeeded', terminal: true, outcome: 'succeeded',
      ...(published ? { result: { published_revision: published }, owner: 'task_completion' } : {}),
    } });
  }, { first, id, published });
}

test('a retained destination timeout starts a visible new acquisition on click', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  const id = await activeFixtureSession(page);
  await configureUrl(page, conversation, 'send-revision');
  await mountNotificationStack(page, expect);
  await publish(page, id, 10, 'controlled-revision');
  const card = page.locator('[data-card]');
  await page.evaluate(() => {
    window.exportFixture.browserFailure = { code: 'WORK_POPUP_BROWSER_TARGET', cause: 'fixture',
      diagnostic: { stage: 'destination', condition: 'incomplete', route: 'dispatched', timeout: true,
        evidence: { phase: 'pre', terminal: { check: 'empty_host', raw: 2 } } } };
  });
  await card.click();
  await expect(card).toHaveAttribute('data-outcome', 'failed');
  expect((await browserLogs(page))[0].target).toContain('phase/pre check/empty_host');
  const event = await card.getAttribute('data-event');
  await page.evaluate(() => {
    window.exportFixture.browserFailure = null;
    window.exportFixture.holdAction = 'work_completion_url';
  });
  await card.click();
  await expect(card.locator('.work-toast-spinner')).toBeVisible();
  await expect(card).not.toHaveAttribute('data-outcome');
  await expect(card).toHaveAttribute('data-event', event);
  await expect.poll(() => page.evaluate(() => window.exportFixture.actions
    .filter(([cmd]) => cmd === 'work_completion_url').map(([, args]) => args.action))).toEqual([undefined, 'retry_acquisition']);
  expect(await page.evaluate(() => window.exportFixture.cards[0].result)).toBeUndefined();
  await page.evaluate(() => window.exportFixture.finishAction());
  await expect(card).toHaveCount(0);
  expect((await browserLogs(page))[1].actual).toBe('revision registration/observed route/reused delivery/unknown');
});

test('Send Revision waits for registration and only rechecks an uncertain submission', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  const id = await activeFixtureSession(page);
  await configureUrl(page, conversation, 'send-revision');
  await mountNotificationStack(page, expect);
  await publish(page, id, 10, 'controlled-revision');
  const card = page.locator('[data-card]');
  await expect(card).toBeVisible();
  const requests = () => page.evaluate(() => window.exportFixture.actions.filter(([cmd]) => cmd === 'work_completion_url').length);
  const uncertain = [
    { outcome: 'interrupted', reason: 'check_conversation', baseline: { window: [1], tab: [2], document: [3], last_user: [987654] },
      diagnostic: { stage: 'registration', condition: 'not_observed', route: 'reused', timeout: true } },
    { outcome: 'send_invoked' },
    { outcome: 'completed' },
    { outcome: 'interrupted', reason: 'check_conversation',
      diagnostic: { stage: 'revision_entry', condition: 'empty', timeout: false, route: 'reused' } },
    { code: 'WORK_POPUP_BROWSER_SUBMIT', cause: 'Chrome did not confirm Send invocation',
      submission_uncertain: true, diagnostic: { stage: 'send', condition: 'unconfirmed', route: 'reused' } },
  ];
  for (const [i, outcome] of uncertain.entries()) {
    await page.evaluate(value => {
      if (value.code) window.exportFixture.browserFailure = value;
      else window.exportFixture.browserOutcome = value;
    }, outcome);
    await card.click();
    await expect.poll(requests).toBe(i + 1);
    await expect.poll(() => browserLogs(page)).toHaveLength(i + 1);
    await expect(card).toHaveAttribute('title', /Check the conversation.*\nLeft-click to retry/);
    await expect(card).toBeVisible();
  }
  await page.evaluate(() => {
    window.exportFixture.browserFailure = null;
    window.exportFixture.browserOutcome = { outcome: 'message_registered' };
    window.exportFixture.holdAction = 'work_completion_url';
  });
  await card.click();
  await expect.poll(requests).toBe(uncertain.length + 1);
  await expect(card).toBeVisible();
  await expect(card.locator('.work-toast-spinner')).toBeVisible();
  const calls = await page.evaluate(() => window.exportFixture.actions
    .filter(([cmd]) => cmd === 'work_completion_url').map(([, args]) => args));
  expect(calls[0].action).toBeUndefined();
  for (const call of calls.slice(1)) expect(call).toMatchObject({
    action: 'check_submission', url: conversation, baseline: { window: [1], tab: [2], document: [3], last_user: [987654] },
  });
  expect(await browserLogs(page)).toHaveLength(uncertain.length);
  await page.evaluate(() => window.exportFixture.finishAction());
  await expect(card).toHaveCount(0);
  expect(await requests()).toBe(uncertain.length + 1);
  const logs = await browserLogs(page);
  expect(logs.map(log => log.nextAction)).toEqual([...Array(uncertain.length).fill('check-conversation'), 'none']);
  expect(JSON.stringify(logs)).not.toContain('987654');
  expect(logs.map(log => log.actual)).toEqual([
    'revision registration/not_observed route/reused timeout check_conversation',
    'revision unknown/unknown route/unknown check_conversation',
    'revision unknown/unknown route/unknown check_conversation',
    'revision revision_entry/empty route/reused check_conversation',
    'revision send/unconfirmed route/reused check_conversation',
    'revision registration/observed route/unknown delivery/unknown',
  ]);
});

for (const count of [2, 3]) test(`Send Revision keeps ${count} clicked cards visible until their own settlement`, async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  const id = await activeFixtureSession(page);
  await configureUrl(page, conversation, 'send-revision');
  await mountNotificationStack(page, expect);
  await page.evaluate(() => { window.exportFixture.holdAction = 'work_completion_url'; });

  const revisions = ['A', 'B', 'C'].slice(0, count);
  const cardIds = [];
  const events = [];
  const card = index => page.locator('[data-card=' + JSON.stringify(cardIds[index]) + ']');
  const rendered = page.locator('[data-card]');
  const requests = () => page.evaluate(() => window.exportFixture.actions
    .filter(([command]) => command === 'work_completion_url').map(([, args]) => args.revision));
  for (const [index, revision] of revisions.entries()) {
    await publish(page, id, (index + 1) * 10, revision);
    await expect(rendered).toHaveCount(index + 1);
    cardIds.push(await rendered.nth(index).getAttribute('data-card'));
    events.push(await rendered.nth(index).getAttribute('data-event'));
    await expect(card(index)).toBeVisible();
  }
  // The visible popup drives the queue through the desktop click bridge.
  await card(0).click();
  await expect.poll(requests).toEqual(['A']);
  for (let index = 1; index < count; index++) await card(index).click();
  for (let active = 0; active < count; active++) {
    await expect.poll(requests).toEqual(revisions.slice(0, active + 1));
    await expect(card(active)).toBeVisible();
    await expect(card(active)).toHaveClass(/processing/);
    await expect(card(active)).toContainText('Processing');
    for (let waiting = active + 1; waiting < count; waiting++) {
      await expect(card(waiting)).toBeVisible();
      await expect(card(waiting)).toHaveClass(/waiting/);
      await expect(card(waiting)).toContainText(`Waiting #${waiting - active}`);
    }
    await page.evaluate(() => window.exportFixture.finishAction());
    await expect(card(active)).toHaveCount(0);
  }
  await expect(rendered).toHaveCount(0);
  expect(await requests()).toEqual(revisions);
  await home(page);
  const rows = page.locator('.hub-log-message.normal');
  for (const [index, event] of events.entries()) {
    const entry = code => rows.filter({ hasText: code }).filter({ hasText: 'event/' + event });
    await expect(entry('WORK_POPUP_RESERVED')).toContainText('position/' + index);
    if (index === 1) await expect(entry('WORK_POPUP_RESERVED')).toContainText(`head/${events[0]} next/${event}`);
    await expect(entry('WORK_POPUP_EXECUTING')).toContainText('attempt/1');
    await expect(entry('WORK_POPUP_SETTLED')).toContainText('completed removed/settlement head/' + (events[index + 1] ?? 'none'));
    await expect(entry('WORK_POPUP_DISMISSING')).toContainText('remaining/' + (count - index - 1));
    const codes = await page.evaluate(event => window.__nativeFixture.logRecords
      .filter(row => row.target.includes('event/' + event)).map(row => row.code), event);
    expect(codes).toEqual(['WORK_POPUP_RESERVED', 'WORK_POPUP_EXECUTING', 'WORK_POPUP_BROWSER_OBSERVED',
      'WORK_POPUP_SETTLED', 'WORK_POPUP_DISMISSING']);
  }
});

test('Send Revision uses each replaced publication and ignores the interrupted event', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  const id = await activeFixtureSession(page);
  await configureUrl(page, conversation, 'send-revision');
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  const actions = () => page.evaluate(() => window.exportFixture.actions);
  const click = id => page.evaluate(id => window.exportEvent('desktop-notification-clicked', {
    id, intent: 'execute', generation: window.exportFixture.settings.generation,
  }), id);
  const send = (event, fields) => page.evaluate(async ({ id, event, fields }) => {
    const { terminalWork } = await import('/tests/fixtures/work.ts');
    const work = terminalWork(10, event, { run_mode: 'task-run', started_event_id: 10,
      work_id: { kind: 'task', id: 'task10' }, ...fields });
    window.__nativeFixture.notify(id, 'work.changed', { change: 'updated', work });
  }, { id, event, fields });
  await send(10, {});
  await send(11, { state: 'suspended', outcome: 'interrupted', interruption_event_id: 11 });
  await expect.poll(cards).toMatchObject([{ heading: 'Work Interrupted' }]);
  const [old] = await cards();
  await send(12, { result: { published_revision: 'first' } });
  await expect.poll(cards).toMatchObject([{ heading: 'Task Published', promotedSlot: old.id }]);
  await click(old.id);
  await publish(page, id, 20, 'second');
  await expect.poll(cards).toHaveLength(2);
  expect(await actions()).toEqual([]);
  const [first, second] = await cards();
  await click(second.id);
  await expect.poll(cards).toHaveLength(1);
  await click(first.id);
  await expect.poll(cards).toHaveLength(0);
  expect((await actions()).filter(([name]) => name === 'work_completion_url').map(([, args]) => args))
    .toEqual(['second', 'first'].map(revision => ({ url: conversation, revision })));
  await expect.poll(() => browserLogs(page)).toHaveLength(2);
  const events = (await browserLogs(page)).map(log => log.target.match(/^Chrome event\/([a-z0-9-]+) attempt\/1 /i)[1]);
  expect(events[0]).not.toBe(events[1]);
});

test('Send Revision delivers each published attempt independently of the product result', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  const id = await activeFixtureSession(page);
  await configureUrl(page, conversation, 'send-revision');
  // These cases differ only outside the Work contract. Hub receives the same publication evidence.
  const revisions = ['implementation', 'partial', 'verification-failed', 'verification-unavailable', 'report-only'];
  for (const [index, revision] of revisions.entries()) {
    await publish(page, id, 10 + 2 * index, revision);
    await expect.poll(() => page.evaluate(() => window.exportFixture.cards.map(c => c.heading)))
      .toEqual(['Task Published']);
    await page.evaluate(() => window.exportEvent('desktop-notification-clicked', {
      id: window.exportFixture.cards[0].id, intent: 'execute', generation: window.exportFixture.settings.generation,
    }));
    await expect.poll(() => page.evaluate(() => window.exportFixture.actions
      .filter(([command]) => command === 'work_completion_url').map(([, args]) => args)))
      .toEqual(revisions.slice(0, index + 1).map(revision => ({ url: conversation, revision })));
  }
});

test('Send Revision isolates Task publication, Finalize and Settlement without a revision', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  const id = await activeFixtureSession(page);
  await configureUrl(page, conversation, 'send-revision');
  await publish(page, id, 21, 'earlier');
  await page.evaluate(id => {
    for (const kind of ['finalize', 'settle']) window.__nativeFixture.notify(id, 'work.operation.changed', {
      operation: { operation_id: kind, kind, outcome: kind === 'finalize' ? 'pending' : 'succeeded', revision: 'candidate',
        published_revision: kind === 'finalize' ? ' exact ' : undefined },
    });
  }, id);
  await expect.poll(() => page.evaluate(() => window.exportFixture.cards.map(c => c.heading)))
    .toEqual(['Task Published', 'Work Completed', 'Work Completed']);
  await page.evaluate(() => window.exportFixture.cards.forEach(({ id }) => window.exportEvent(
    'desktop-notification-clicked', { id, intent: 'execute', generation: window.exportFixture.settings.generation })));
  await expect.poll(() => page.evaluate(() => window.exportFixture.actions)).toEqual([
    ...['earlier', ' exact '].flatMap(revision => [['plugin:clipboard-manager|write_text', { label: undefined, text: revision }],
      ['activate_hub', {}], ['work_completion_url', { url: conversation, revision }]]),
    ['activate_hub', {}], ['work_completion_url', { url: conversation, revision: undefined }],
  ]);
});

test('popup reservations isolate revisions and serialize both directions with Open Page', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  const first = await activeFixtureSession(page);
  await configureUrl(page, conversation, 'send-revision');
  await create(page);
  const second = await activeFixtureSession(page);
  await configureUrl(page, projectConversation, 'send-revision');
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  const actions = () => page.evaluate(() => window.exportFixture.actions);
  const click = ({ id }, intent = 'execute') => page.evaluate(({ id, intent }) =>
    window.exportEvent('desktop-notification-clicked', { id, intent, generation: window.exportFixture.settings.generation }),
  { id, intent });
  const settle = (outcome, failure) => page.evaluate(({ outcome, failure }) => {
    window.exportFixture.browserOutcome = outcome;
    window.exportFixture.finishAction(failure);
  }, { outcome, failure });
  const send = (url, revision) => [
    ['plugin:clipboard-manager|write_text', { label: undefined, text: revision }],
    ['activate_hub', {}], ['work_completion_url', { url, revision }],
  ];

  await publish(page, first, 10, 'A');
  await expect.poll(cards).toHaveLength(1);
  await publish(page, first, 20, 'C');
  await expect.poll(cards).toHaveLength(2);
  await publish(page, second, 30, 'B');
  await expect.poll(cards).toHaveLength(3);
  await page.evaluate(() => { window.exportFixture.holdAction = 'work_completion_url'; });
  const [a, c, b] = await cards();
  await click(a);
  const expected = send(conversation, 'A');
  await expect.poll(actions).toEqual(expected);
  await click(b);
  await click(b);
  await click(c);
  await click(a);
  await expect.poll(cards).toEqual([a, { ...c, waiting: 2 }, { ...b, waiting: 1 }]);
  await expect(row(page, 0)).toHaveClass(/active/);
  await configureUrl(page, ordinary, 'none');
  await runner(page, 1);
  await configureUrl(page, ordinary, 'none');
  await settings(page);
  await appItem(page, 'work-activate-hub').click();
  await dismissMenu(page);
  await button(page).click();
  await urlActions(page).last().click();
  await page.keyboard.press('Escape');
  expect(await actions()).toEqual(expected);

  await settle({ outcome: 'interrupted', reason: 'check_conversation' });
  expected.push(...send(projectConversation, 'B'));
  await expect.poll(actions).toEqual(expected);
  const interrupted = { ...a, result: { outcome: 'interrupted', reason: 'checkConversation' } };
  await expect.poll(cards).toEqual([interrupted, { ...c, waiting: 1 }, b]);
  await settle(null, { code: 'WORK_POPUP_BROWSER_DRAFT', cause: 'Existing draft' });
  expected.push(...send(conversation, 'C'));
  await expect.poll(actions).toEqual(expected);
  await expect(row(page, 0)).toHaveClass(/active/);
  const failed = { ...b, result: { outcome: 'failed', reason: 'existingDraft' } };
  await expect.poll(cards).toEqual([interrupted, c, failed]);
  await settle();
  expected.push(['work_completion_url', { url: ordinary, action: 'open_new_tab' }]);
  await expect.poll(actions).toEqual(expected);
  await expect.poll(cards).toEqual([interrupted, failed]);

  // Both clipboard and activation must wait behind Open Page, including on an explicit retry.
  await settings(page);
  await appItem(page, 'work-copy-revision').click();
  await appItem(page, 'work-activate-hub').click();
  await dismissMenu(page);
  await click(b);
  await click(a);
  await expect.poll(cards).toEqual([{ ...a, waiting: 2 }, { ...b, waiting: 1 }]);
  await tabAction(row(page, 1), 'close');
  const close = page.locator('.tab-close-dialog');
  if (await close.isVisible()) await close.locator('.tab-close-actions button').last().click();
  await expect.poll(cards).toEqual([{ ...a, waiting: 1 }]);
  expect(await actions()).toEqual(expected);
  await settle(null, new Error('Open Page rejected'));
  expected.push(['plugin:clipboard-manager|write_text', { label: undefined, text: 'A' }],
    ['activate_hub', {}], ['work_completion_url', { url: ordinary, revision: undefined }]);
  await expect.poll(actions).toEqual(expected);
  await settle();
  await expect.poll(cards).toEqual([]);
  expect(await actions()).toEqual(expected);
});

test('completion URL popup uses click-time originating tab and captured publication with ordered actions', async ({ page }) => {
  await transport(page);
  await configure(page);
  await settings(page);
  await appItem(page, 'notification-popups').click();
  await appItem(page, 'work-completion-url').click();
  await dismissMenu(page);
  await create(page);
  const first = await activeFixtureSession(page);
  await create(page);
  await configureUrl(page, ordinary, 'none');
  const cards = () => page.evaluate(() => window.exportFixture.cards);
  const actions = () => page.evaluate(() => window.exportFixture.actions);
  async function completion(id, published) {
    await publish(page, first, id, published);
    await expect.poll(cards).toHaveLength(1);
    expect(await actions()).toEqual([]);
  }
  async function clickAndCheck(expected) {
    await page.evaluate(() => {
      const { cards, settings } = window.exportFixture;
      return window.exportEvent('desktop-notification-clicked', {
        id: cards[0].id, generation: settings.generation, intent: 'execute',
      });
    });
    await expect.poll(cards).toEqual([]);
    await expect.poll(actions).toEqual(expected);
    await page.evaluate(() => { window.exportFixture.actions = []; });
  }
  const activate = ['activate_hub', {}];
  const browser = (url, revision) => ['work_completion_url', { url, revision }];
  const copy = revision => ['plugin:clipboard-manager|write_text', { label: undefined, text: revision }];
  await completion(10, 'empty');
  await clickAndCheck([activate]);
  await configureUrl(page, ordinary, 'none');
  await completion(20, 'open-only');
  await runner(page, 1);
  await clickAndCheck([activate, browser(ordinary)]);
  await expect(row(page).locator('.nav-row')).toHaveAttribute('aria-current', 'page');

  await settings(page);
  await appItem(page, 'work-activate-hub').click();
  await dismissMenu(page);
  await completion(25, 'open-without-hub-activation');
  await clickAndCheck([browser(ordinary)]);
  await settings(page);
  await appItem(page, 'work-activate-hub').click();
  await dismissMenu(page);

  await configureUrl(page, conversation, 'send-revision');
  await completion(30, null);
  await clickAndCheck([activate, browser(conversation)]);
  const revision = '  exact-revision  ';
  await completion(40, revision);
  await runner(page, 1);
  await page.evaluate(() => { window.exportFixture.holdAction = 'work_completion_url'; });
  const click = (intent = 'execute') => page.evaluate(intent => {
    const { cards, settings } = window.exportFixture;
    return window.exportEvent('desktop-notification-clicked', { id: cards[0].id, generation: settings.generation, intent });
  }, intent);
  const [running] = await cards();
  const expected = [copy(revision), activate, browser(conversation, revision)];
  async function togglePopups() {
    await settings(page);
    await appItem(page, 'notification-popups').click();
    await dismissMenu(page);
  }
  await click();
  await expect.poll(actions).toEqual(expected);
  await expect.poll(() => page.evaluate(() => window.exportFixture.action)).toEqual({ cardId: running.id });
  await togglePopups();
  await click();
  await click('dismiss');
  expect(await cards()).toEqual([running]);
  expect(await actions()).toEqual(expected);
  await page.evaluate(() => {
    window.exportFixture.holdAction = null;
    window.exportFixture.browserOutcome = { outcome: 'interrupted', reason: 'check_conversation',
      baseline: { window: [1], tab: [2], document: [3], last_user: [987654] },
      diagnostic: { stage: 'focus', condition: 'lost', route: 'reused', timeout: false } };
    window.exportFixture.finishAction();
  });
  await expect.poll(cards).toEqual([{ ...running, result: { outcome: 'interrupted', reason: 'checkConversation' } }]);
  await expect.poll(() => page.evaluate(() => window.exportFixture.action)).toBeNull();
  expect(await actions()).toEqual(expected);
  await expect.poll(() => browserLogs(page)).toMatchObject([
    { operation: 'desktop-work-popup/completion-url', code: 'WORK_POPUP_BROWSER_INTERRUPTED',
      actual: 'revision focus/lost route/reused check_conversation', nextAction: 'check-conversation' },
  ]);
  await configureUrl(page, projectConversation, 'send-revision');
  await page.evaluate(() => {
    window.exportFixture.actions = [];
    window.exportFixture.browserOutcome = null;
  });
  await clickAndCheck([copy(revision), activate,
    ['work_completion_url', { url: conversation, revision, action: 'check_submission',
      baseline: { window: [1], tab: [2], document: [3], last_user: [987654] } }]]);
  await togglePopups();
  await completion(45, revision);
  const [draftCard] = await cards();
  await page.evaluate(() => {
    const fixture = window.exportFixture;
    fixture.actions = [];
    fixture.browserFailure = { code: 'WORK_POPUP_BROWSER_DRAFT', cause: 'The conversation already contains a draft' };
  });
  await click();
  await expect.poll(cards).toEqual([{ ...draftCard, result: { outcome: 'failed', reason: 'existingDraft' } }]);
  await expect.poll(actions).toEqual([copy(revision), activate, browser(projectConversation, revision)]);
  await page.evaluate(() => {
    const fixture = window.exportFixture;
    fixture.actions = [];
    fixture.browserFailure = null;
    fixture.browserOutcome = null;
    fixture.activationRejected = { cause: 'SetForegroundWindow returned 0 (a different window still foreground)' };
  });
  await clickAndCheck([copy(revision), activate, browser(projectConversation, revision)]);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.some(
    record => record.code === 'WORK_POPUP_ACTIVATE_FAILED' && record.actual.includes('SetForegroundWindow returned 0')))).toBe(true);
  await configureUrl(page, conversation, 'send-revision');
  await page.evaluate(() => {
    window.exportFixture.activationRejected = false;
    window.exportFixture.clipboardRejected = true;
  });
  await completion(50, 'clipboard-failure');
  await click();
  await expect.poll(cards).toMatchObject([{ result: { outcome: 'failed', reason: 'clipboardFailed' } }]);
  await expect.poll(actions).toEqual([copy('clipboard-failure'), activate]);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.logRecords.some(
    record => record.code === 'WORK_POPUP_CLIPBOARD_FAILED'))).toBe(true);
  await click('dismiss');
  await expect.poll(cards).toEqual([]);

  await page.evaluate(() => {
    window.exportFixture.actions = [];
    window.exportFixture.clipboardRejected = false;
    window.exportFixture.browserFailure = { code: 'WORK_POPUP_BROWSER_LAUNCH', cause: 'private-account',
      diagnostic: { stage: 'direct_launch', condition: 'rejected', route: 'none' } };
  });
  await completion(60, 'target-unavailable');
  await click();
  await expect.poll(cards).toMatchObject([{ result: { outcome: 'failed', reason: 'browserFailed' } }]);
  const failed = [copy('target-unavailable'), activate, browser(conversation, 'target-unavailable')];
  await expect.poll(actions).toEqual(failed);
  const [failedCard] = await cards();
  await click();
  await expect.poll(actions).toEqual([...failed, ...failed]);
  await expect.poll(cards).toEqual([failedCard]);
  await expect.poll(async () => (await browserLogs(page)).filter(record => record.code === 'WORK_POPUP_BROWSER_LAUNCH')
    .map(record => record.actual)).toEqual(Array(2).fill('revision direct_launch/rejected route/none'));
  await page.evaluate(() => {
    window.exportFixture.browserFailure = {
      code: 'WORK_POPUP_BROWSER_TARGET', cause: 'private-address',
      diagnostic: { stage: 'destination', condition: 'incomplete', route: 'dispatched', timeout: true },
    };
  });
  await click();
  await expect.poll(actions).toEqual([...failed, ...failed, ...failed]);
  await expect.poll(cards).toEqual([failedCard]);
  await expect.poll(async () => (await browserLogs(page)).filter(record => record.code === 'WORK_POPUP_BROWSER_TARGET')
    .map(record => record.actual)).toEqual(['revision destination/incomplete route/dispatched timeout']);
  await page.evaluate(() => {
    window.exportFixture.browserFailure = {
      code: 'WORK_POPUP_BROWSER_READY', cause: 'private-message', submission_uncertain: false,
      diagnostic: { stage: 'composer', condition: 'not_ready', route: 'dispatched', timeout: true },
    };
  });
  await click();
  await expect.poll(cards).toMatchObject([{ id: failedCard.id, result: { outcome: 'failed', reason: 'browserFailed' } }]);
  await page.evaluate(() => {
    window.exportFixture.browserFailure = null;
    window.exportFixture.browserOutcome = { outcome: 'interrupted', reason: 'departed',
      diagnostic: { stage: 'renderer', condition: 'ambiguous', route: 'dispatched' } };
  });
  await click();
  await expect.poll(cards).toMatchObject([{ id: failedCard.id, result: { outcome: 'interrupted', reason: 'browserDeparted' } }]);
  await expect.poll(() => page.evaluate(() => window.exportFixture.action)).toBeNull();
  const retry = [failed[0], activate, ['work_completion_url', { ...failed[2][1], action: 'retry_acquisition' }]];
  const expectedActions = [...Array(3).fill(failed).flat(), ...retry, ...failed];
  expect(await actions()).toEqual(expectedActions);
  await page.evaluate(() => {
    const last = { raw: 1, eligible: 1, document: true, editor: true, window: true, tab: true, page: true };
    window.exportFixture.browserOutcome = { outcome: 'interrupted', reason: 'departed',
      diagnostic: { build: 255, stage: 'renderer', condition: 'missing', route: 'reused',
        evidence: { phase: 'pre', last, terminal: { check: 'empty_host', document: true, editor: true,
          raw: 1, eligible: 0, address: 'private-address', focus: false, text: 'private-message' },
          recovery: 'same', follow: { ...last, check: 'document', retained: true } } } };
  });
  await click();
  await expect.poll(cards).toMatchObject([{ result: { outcome: 'interrupted', reason: 'browserDeparted' } }]);
  await expect.poll(() => page.evaluate(() => window.exportFixture.action)).toBeNull();
  expect(await actions()).toEqual([...expectedActions, ...failed]);
  await page.evaluate(() => { window.exportFixture.browserOutcome = { outcome: 'message_registered',
    diagnostic: { stage: 'registration', condition: 'observed', timeout: false,
      route: 'reused', evidence: { phase: 'post', terminal: { check: 'private-check' } } } }; });
  await click();
  await expect.poll(cards).toEqual([]);
  expect(await actions()).toEqual([...expectedActions, ...failed, ...retry]);
  await page.evaluate(() => {
    window.exportFixture.actions = [];
    window.exportFixture.activationRejected = true;
    window.exportFixture.browserOutcome = null;
  });
  await configureUrl(page, ordinary, 'none');
  await completion(65, 'open-with-activation-failure');
  await click();
  await expect.poll(actions).toEqual([activate, browser(ordinary)]);
  await expect.poll(cards).toMatchObject([{ result: { outcome: 'failed', reason: 'activationFailed' } }]);
  await page.evaluate(() => {
    window.exportFixture.activationRejected = { cause: 'Hub window restoration failed (target window no longer exists)' };
  });
  await click();
  await expect.poll(actions).toEqual([activate, browser(ordinary), activate, browser(ordinary)]);
  await expect.poll(cards).toMatchObject([{ result: { outcome: 'failed', reason: 'activationFailed' } }]);
  await click('dismiss');
  await expect.poll(cards).toEqual([]);
  await page.evaluate(() => {
    window.exportFixture.actions = [];
    window.exportFixture.activationRejected = false;
  });

  await page.evaluate(() => {
    window.exportFixture.browserOutcome = { outcome: 'interrupted', reason: 'departed',
      diagnostic: { stage: 'navigation', condition: 'identity_mismatch', route: 'reused' } };
  });
  await completion(68, 'url-only');
  await click();
  await expect.poll(cards).toMatchObject([{ result: { outcome: 'interrupted', reason: 'browserDeparted' } }]);
  await expect.poll(actions).toEqual([activate, browser(ordinary)]);
  await expect.poll(() => browserLogs(page)).toHaveLength(12);
  const logs = await browserLogs(page);
  const attempts = logs.map(record => record.target.match(/^Chrome event\/([a-z0-9-]+) attempt\/(\d+)/i));
  expect(attempts.map(match => Number(match[2]))).toEqual([1, 2, 1, 2, 1, 2, 3, 4, 5, 6, 7, 1]);
  expect(new Set(attempts.map(match => match[1])).size).toBe(4);
  expect(attempts.slice(4, 11).every(match => match[1] === attempts[4][1])).toBe(true);
  expect(logs[9].target).toContain('build/ff phase/pre check/empty_host');
  expect(logs[9].target).toContain('end/1:0:11uuuuuuu0 follow/same/1:1:11u1u1u11u');
  expect(logs[10]).toMatchObject({ code: 'WORK_POPUP_BROWSER_OBSERVED', nextAction: 'none' });
  expect(logs[10].target).toContain('check/unknown');
  expect(await page.evaluate(async () => {
    const { browserDiagnostic } = await import('/src/hub/workCompletionUrl.ts');
    return browserDiagnostic('revision', { diagnostic: { evidence: { terminal: { document: true },
      recovery: 'same', follow: { document: true, page: true, retained: null } } } }, true).evidence;
  })).toContain('follow/unknown/');
  expect(logs.every(record => record.target.length <= 256 && /^[a-z0-9._:/ -]+$/i.test(record.target))).toBe(true);
  expect(logs.slice(-5).map(record => record.actual)).toEqual([
    'revision composer/not_ready route/dispatched timeout',
    'revision renderer/ambiguous route/dispatched',
    'revision renderer/missing route/reused',
    'revision registration/observed route/reused delivery/unknown',
    'url navigation/identity_mismatch route/reused',
  ]);
  const lifecycle = await page.evaluate(() => window.__nativeFixture.logRecords.filter(
    row => row.operation === 'desktop-work-popup/lifecycle'));
  expect(lifecycle.length).toBeGreaterThan(0);
  for (const secret of [conversation, projectConversation, ordinary, revision, 'target-unavailable', 'private-']) {
    expect(JSON.stringify([...logs, ...lifecycle])).not.toContain(secret);
  }
  await click('dismiss');
  await expect.poll(cards).toEqual([]);
  await page.evaluate(() => { window.exportFixture.actions = []; });

  await completion(70, 'disabled');
  await settings(page);
  await appItem(page, 'work-completion-url').click();
  await appItem(page, 'work-copy-revision').click();
  await dismissMenu(page);
  await clickAndCheck([copy('disabled'), activate]);
  await home(page);
  await expect(page.locator('.hub-log-message.warning').filter({ hasText: 'revision focus/lost' }))
    .toContainText('check_conversation');
  await expect(page.locator('.hub-log-message.normal').filter({ hasText: 'revision registration/observed' }).first())
    .toContainText('delivery/unknown');
});
