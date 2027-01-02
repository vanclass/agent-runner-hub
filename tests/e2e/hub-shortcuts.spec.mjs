import { appTrigger, openAppEntry } from './application-menu.mjs';
import { quickField } from './quick-settings-actions.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create, createWork, activePty } from './runner-test-setup.mjs';

useRunnerTestSettings();

const home = page => page.keyboard.press('Control+0');

const rows = page => page.locator('.runner-row .nav-row');

async function ready(page, options = {}) {
  await transport(page, undefined, { auto: true, work: true, ...options });
  await configure(page);
}

async function remap(page) {
  await openAppEntry(page, 'settings', 'shortcuts');
  for (const [action, chord] of [['Assign instruction', 'Alt+Enter'], ['Go to Single Entry', 'Alt+Home'], ['Go to Runner by position', 'Alt+2']]) {
    await page.getByRole('dialog').getByRole('button', { name: action, exact: true }).click();
    await page.keyboard.press(chord);
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.keyboard.press('Escape');
}

test('shortcuts preserve entry priority over rename and Runner search after reload', async ({ page }) => {
  await ready(page);
  await create(page);
  const runner = rows(page).first();
  const input = page.locator('.composer textarea');
  for (const entry of ['F2', 'Alt+F2', 'Ctrl+F2', 'Ctrl+Shift+F', 'Ctrl+F']) {
    await page.evaluate(entry => {
      const key = 'agent-runner-hub.preferences.v1';
      const prefs = JSON.parse(localStorage.getItem(key)) ??
        { version: 1, language: 'en', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true };
      prefs.shortcuts = { assign: 'Ctrl+ArrowLeft', entry, runner: 'Ctrl+Digit' };
      localStorage.setItem(key, JSON.stringify(prefs));
    }, entry);
    await page.reload();
    await runner.click();
    await expect(runner).toHaveAttribute('aria-current', 'page');
    if (entry.endsWith('F2')) {
      await runner.press('Control+Shift+m');
      const rename = page.locator('[data-context-item="rename"]');
      await expect(rename).toBeEnabled();
      if (entry === 'F2') await expect(rename.locator('kbd')).toHaveCount(0);
      else await expect(rename.locator('kbd')).toHaveAttribute('data-shortcut', 'F2');
      await page.keyboard.press('Escape');
    }
    if (entry === 'Ctrl+F') {
      await page.locator('.xterm-helper-textarea').press('Control+f');
      const query = page.locator('.runner-log-search input').first();
      await expect(query).toBeFocused();
      await query.press('Control+f');
      await expect(runner).toHaveAttribute('aria-current', 'page');
      await query.press('Escape');
    }
    if (entry === 'Ctrl+Shift+F') {
      await input.fill('Runner editing');
      await input.press('Control+ArrowLeft');
      expect(await input.evaluate(el => el.selectionStart)).toBe(7);
    }
    const target = entry.endsWith('F2') ? runner : input;
    await target.press(entry.replace('Ctrl', 'Control').replace(/F$/, 'f'));
    await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('.runner-log-search, .runner-row input')).toHaveCount(0);
    await expect(rows(page)).toHaveCount(1);
  }
  await input.fill('legacy assignment once');
  await input.press('Control+ArrowLeft');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .flatMap(session => session.feature.requests).filter(request => request.operation === 'work.submit')
    .map(request => request.instruction))).toEqual(['legacy assignment once']);
});

test('shortcuts execute remapped Ctrl Tab after reload and leave a saved Ctrl D exclusive', async ({ page }) => {
  await ready(page); await create(page);
  const key = 'agent-runner-hub.preferences.v1';
  await page.evaluate(key => {
    const prefs = JSON.parse(localStorage.getItem(key)) ??
      { version: 1, language: 'en', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true };
    prefs.shortcuts = { assign: 'Enter', entry: 'Ctrl+D', runner: 'Ctrl+Digit' };
    localStorage.setItem(key, JSON.stringify(prefs));
  }, key);
  await page.reload();
  await rows(page).first().click();
  await page.keyboard.press('Control+d');
  await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
  await expect(rows(page)).toHaveCount(1);
  for (const [index, chord] of [[3, 'Control+Tab'], [4, 'Control+Shift+Tab']]) {
    await openAppEntry(page, 'settings', 'shortcuts');
    const buttons = page.locator('.shortcut-row button');
    await buttons.nth(index).click(); await page.keyboard.press(index === 3 ? 'Alt+k' : 'Alt+j');
    await buttons.nth(1).click(); await page.keyboard.press(chord);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.reload();
    await rows(page).first().click(); await page.keyboard.press(chord);
    await expect(page.locator('.single-entry')).toHaveAttribute('aria-current', 'page');
    await expect(rows(page)).toHaveCount(1);
  }
});

test('Single Entry Tab reaches Paste and keeps sidebar shortcuts separate', async ({ page }) => {
  await ready(page);
  const input = page.locator('.composer textarea');
  await input.press('Tab');
  const paste = page.getByRole('button', { name: 'Paste (Ctrl+V)', exact: true });
  await expect(paste).toBeFocused();
  await paste.press('Control+d');
  await paste.press('Control+Shift+m');
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(input).toBeFocused();
  await page.locator('.nav-row.single-entry').focus();
  await expect(page.locator('.nav-row.single-entry')).toBeFocused();
  await create(page);
  await page.locator('.nav-row.single-entry').click();
  await page.keyboard.press('Control+Tab');
  await expect(page.locator('.nav-row.single-entry')).toHaveAttribute('aria-current', 'page');
  await input.press('Tab');
  await expect(paste).toBeFocused();
  await paste.press('Control+Tab');
  await expect(rows(page).first()).toBeFocused();
});

test('shortcuts navigate endpoints and preserve textarea selection in both composers', async ({ page }) => {
  await ready(page);
  const entry = page.getByRole('button', { name: 'Single Entry', exact: true });
  for (const key of ['Home', 'End', 'PageUp', 'PageDown']) {
    await page.keyboard.press('Control+Shift+' + key);
    await expect(entry).toHaveAttribute('aria-current', 'page');
  }
  await create(page); await create(page); await home(page); await entry.focus();
  await page.keyboard.press('Control+Shift+PageUp'); await expect(entry).toHaveAttribute('aria-current', 'page');
  await entry.press('Control+Shift+PageDown'); await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+Shift+End'); await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+Shift+PageDown'); await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+Shift+PageUp'); await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  await rows(page).nth(0).click({ button: 'middle' });
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
  await home(page); await entry.focus(); await page.keyboard.press('Control+Shift+PageDown');
  await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  await home(page);
  const input = page.locator('.composer textarea');
  await page.keyboard.press('Control+1');
  await input.fill('runner draft');
  await page.keyboard.press('Control+Home');
  await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  expect(await input.evaluate(n => n.selectionStart)).toBe(0);
  await input.press('Control+Shift+End');
  expect(await input.evaluate(n => [n.selectionStart, n.selectionEnd])).toEqual([0, 'runner draft'.length]);
  await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  await page.locator('.xterm-helper-textarea').press('Control+Shift+Home');
  await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  await home(page);
  await input.fill('first line\nmiddle line\nlast line');
  for (const key of ['Home', 'End', 'PageUp', 'PageDown']) {
    await page.keyboard.press('Control+' + key); await expect(entry).toHaveAttribute('aria-current', 'page');
    await expect(input).toBeFocused();
    if (key === 'Home' || key === 'End') expect(await input.evaluate(n => n.selectionStart)).toBe(key === 'Home' ? 0 : 'first line\nmiddle line\nlast line'.length);
  }
  await input.press('Control+Shift+Home');
  expect(await input.evaluate(n => [n.selectionStart, n.selectionEnd])).toEqual([0, 'first line\nmiddle line\nlast line'.length]);
  for (const key of ['PageDown', 'PageUp', 'End']) {
    await input.press('Control+Shift+' + key);
    await expect(input).toBeFocused();
    await expect(entry).toHaveAttribute('aria-current', 'page');
  }
});

test('Enter sends only the selected Runner draft once while Single Entry assignment is enabled', async ({ page }) => {
  await ready(page, { workMode: 'dispatch' });
  await page.locator('.composer textarea').fill('unsent Single Entry draft');
  await create(page);
  await createWork(page);
  const selected = await activePty(page);
  const input = page.locator('.runner-composer textarea');
  await expect(input).toBeEnabled();
  await input.fill('selected Runner only');
  await input.press('Enter');
  const submissions = () => page.evaluate(() => [...window.__nativeFixture.sessions].flatMap(([id, session]) =>
    session.feature.requests.filter(r => r.operation === 'work.submit').map(r => [id, r.instruction])));
  await expect.poll(submissions).toEqual([[selected, 'selected Runner only']]);
  await home(page);
  await expect(page.locator('.composer textarea')).toHaveValue('unsent Single Entry draft');
  await expect(rows(page)).toHaveCount(2);
  expect(await submissions()).toEqual([[selected, 'selected Runner only']]);
});

test('shortcuts assign exactly once with defaults and custom restored keys through Single Entry', async ({ page }) => {
  await ready(page);
  await page.keyboard.press('Control+Enter');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
    .filter(r => r.operation !== 'work.list'))).toEqual([]);
  await page.locator('.composer textarea').fill('default shortcut once');
  await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
  await page.keyboard.down('Enter'); await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions].flatMap(([id, session]) =>
    session.feature.requests.filter(r => r.operation === 'work.submit').map(r => [id, r.instruction]))))
    .toEqual([['pty-1', 'default shortcut once']]);
  await home(page); await remap(page); await page.reload();
  await expect(page.locator('.spare-status')).toHaveCount(0);
  await expect(quickField(page, 'Run Mode')).toBeEnabled();
  await page.locator('.composer textarea').fill('custom shortcut once');
  await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.composer textarea')).toHaveValue('custom shortcut once');
  await page.keyboard.press('Alt+Enter');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  const requests = await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.requests).filter(r => r.operation === 'work.submit'));
  expect(requests.filter(r => r.instruction === 'custom shortcut once')).toHaveLength(1);
});

test('shortcuts use current order after removal rename addition and custom reload without closing sessions', async ({ page }) => {
  await ready(page); await create(page); await create(page); await create(page); await home(page);
  await page.locator('.composer textarea').fill('retained draft');
  const ids = await page.locator('.runner-row').evaluateAll(items => items.map(item => item.dataset.runnerId));
  expect(new Set(ids).size).toBe(3);
  const [firstId, middleId, thirdId] = ids;
  const editor = page.locator('.composer textarea');
  const cycle = async (key, id) => {
    await editor.press(key);
    await expect(page.locator(`[data-runner-id="${id}"] .nav-row`)).toHaveAttribute('aria-current', 'page');
    await expect(rows(page)).toHaveCount(3);
  };
  await cycle('Control+Tab', firstId);
  await editor.fill('first draft');
  await home(page);
  await expect(editor).toHaveValue('retained draft');
  await cycle('Control+Shift+Tab', thirdId);
  await editor.fill('third draft');
  await page.keyboard.press('Control+1'); await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+2'); await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'page');
  await editor.fill('middle draft');
  await cycle('Control+Shift+Tab', firstId);
  await expect(editor).toHaveValue('first draft');
  await cycle('Control+Tab', middleId);
  await expect(editor).toHaveValue('middle draft');
  await cycle('Control+Tab', thirdId);
  await expect(editor).toHaveValue('third draft');
  await cycle('Control+Shift+Tab', middleId);
  await expect(editor).toHaveValue('middle draft');
  await rows(page).nth(1).click({ button: 'middle' });
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
  await expect(rows(page)).toHaveCount(2);
  await page.keyboard.press('Control+2');
  await expect(page.locator(`[data-runner-id="${thirdId}"] .nav-row`)).toHaveAttribute('aria-current', 'page');
  await rows(page).nth(1).press('Control+Tab');
  await expect(rows(page).first()).toBeFocused();
  await page.keyboard.press('Control+Shift+Tab');
  await expect(rows(page).nth(1)).toBeFocused();
  await rows(page).nth(1).dblclick(); await page.locator('.rename-row input').fill('Renamed third');
  await page.locator('.rename-row input').press('Enter'); await create(page);
  await page.keyboard.press('Control+2'); await expect(rows(page).nth(1)).toContainText('Renamed third');
  await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'page');
  const before = await page.evaluate(() => ({ count: window.__nativeFixture.count(), closed: window.__nativeFixture.closed.length }));
  await home(page); await expect(page.locator('.composer textarea')).toHaveValue('retained draft');
  await remap(page); await page.keyboard.press('Alt+2');
  await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Alt+Home'); await expect(page.locator('.composer textarea')).toHaveValue('retained draft');
  expect(await page.evaluate(() => ({ count: window.__nativeFixture.count(), closed: window.__nativeFixture.closed.length }))).toEqual(before);
  await page.reload(); await expect(rows(page)).toHaveCount(3);
  await page.keyboard.press('Alt+2'); await expect(rows(page).nth(1)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Alt+Home'); await expect(page.locator('.composer textarea')).toBeVisible();
});

for (const chord of ['Control+ArrowUp', 'Control+ArrowDown', 'PageDown']) {
  test(`shortcuts restore ${chord} for Single Entry from the focused Runner log`, async ({ page }) => {
    await ready(page);
    await create(page);
    await openAppEntry(page, 'settings', 'shortcuts');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Go to Single Entry', exact: true }).click();
    await page.keyboard.press(chord);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await page.reload();

    const runner = rows(page).first();
    await runner.click();
    await expect(runner).toHaveAttribute('aria-current', 'page');
    const log = page.locator('.xterm-helper-textarea');
    await log.focus();
    await expect(log).toBeFocused();
    await log.press(chord);
    await expect(page.getByRole('button', { name: 'Single Entry', exact: true })).toHaveAttribute('aria-current', 'page');
  });
}

test('shortcuts arbitrate xterm keydown keyup clipboard composition repeat and modal capture', async ({ page }) => {
  await ready(page); await create(page); await create(page);
  const terminal = page.locator('.xterm-helper-textarea');
  await terminal.focus();
  await page.evaluate(() => { window.__nativeFixture.writes.length = 0; });
  await page.keyboard.press('Control+0'); await expect(page.locator('.composer textarea')).toBeFocused();
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  await page.keyboard.press('Control+1'); await expect(rows(page).nth(0)).toBeFocused(); await terminal.focus();
  const owner = await activePty(page);
  await page.evaluate(async owner => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get(owner).control.observation.attention.foreground_interaction_active = true;
    await fixture.publish(owner);
  }, owner);
  await page.evaluate(() => { window.__nativeFixture.writes.length = 0; });
  await page.keyboard.press('x');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  await terminal.evaluate(node => {
    node.dispatchEvent(new KeyboardEvent('keydown', { key: '0', code: 'Digit0', keyCode: 229,
      ctrlKey: true, bubbles: true, cancelable: true }));
    node.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    node.dispatchEvent(new KeyboardEvent('keydown', { key: '0', code: 'Digit0', ctrlKey: true, isComposing: true, bubbles: true }));
    node.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  });
  await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  await openAppEntry(page, 'settings', 'shortcuts');
  const dialog = page.getByRole('dialog');
  for (const chord of ['Control+Shift+End', 'Control+Shift+PageUp', 'Control+Shift+PageDown', 'Control+Home', 'Control+End', 'Control+PageUp', 'Control+PageDown']) {
    await dialog.getByRole('button', { name: 'Go to Single Entry', exact: true }).click();
    await page.keyboard.press(chord);
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
    await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  }
  await dialog.getByRole('button', { name: 'Go to Single Entry', exact: true }).click();
  await page.keyboard.press('Control+Enter');
  await expect(dialog.getByRole('alert')).toContainText('overlap');
  await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await expect(rows(page).nth(0)).toHaveAttribute('aria-current', 'page');
  await dialog.getByRole('button', { name: 'Restore defaults' }).click();
  await expect(dialog.getByRole('button', { name: 'Go to Single Entry', exact: true })).toHaveText('Ctrl+0');
  await dialog.getByRole('button', { name: 'Go to Single Entry', exact: true }).click();
  await page.keyboard.press('Control+v');
  await expect(dialog.getByRole('alert')).toHaveText('Reserved for Paste. Press another key.');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  await expect(appTrigger(page, 'settings')).toBeFocused();
  await page.keyboard.press('Escape');
  await terminal.focus(); await page.keyboard.press('Control+0');
  await expect(page.locator('.composer textarea')).toBeFocused();
});

test('shortcuts never replay pending assignments', async ({ page }) => {
  await ready(page, { workMode: 'admitted' });
  await page.locator('.composer textarea').fill('pending shortcut'); await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'instruction_admitted' })]));
  await home(page);
  await expect(page.locator('.composer textarea')).toHaveValue('');
  await page.locator('.composer textarea').press('Enter');
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests.filter(r => r.operation === 'work.submit').length)).toBe(1);
});

test('shortcuts retain instructions when attachment preflight rejects assignment', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').items.push({
    reference_id: 'a'.repeat(32), display_index: 1, display_name: 'unconfirmed', kind: 'file' }));
  await page.locator('.composer textarea').fill('preflight shortcut'); await page.keyboard.press('Enter');
  await home(page);
  await expect(page.getByRole('button', { name: 'Release unsent assignment' })).toHaveCount(0);
  const input = page.locator('.composer textarea');
  await expect(input).toHaveValue('');
  await input.press('Control+z');
  await expect(input).toHaveValue('preflight shortcut');
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.requests)
    .filter(r => r.operation === 'work.submit'))).toEqual([]);
});
