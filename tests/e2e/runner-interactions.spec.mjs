import { test, expect, useRunnerTestSettings, transport, configure, createWork as create, activePty, create as createRunner } from './runner-test-setup.mjs';
import { foreground, records } from './runner-terminal-fixture.mjs';

useRunnerTestSettings();

// Foreground input and parser replies share the exact session PTY.
const writes = page => page.evaluate(() => window.__nativeFixture.writes.map(({ id, bytes }) =>
  [id, new TextDecoder().decode(new Uint8Array(bytes))]));

function paste(input, text) {
  return input.evaluate((el, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

function modes(page, sequence, owner = 'pty-1') {
  return page.evaluate(({ sequence, owner }) => window.__nativeFixture.emit(owner, sequence + '\x1b[?9001$p'),
    { sequence, owner });
}

for (const state of ['active', 'pending-command']) {
  test('Runner composer delivers independently through its PTY: ' + state, async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
    await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEnabled();
    await expect(page.locator('.runner-interaction, .runner-work-status, .runner-instructions, .terminal-tools')).toHaveCount(0);
    await page.evaluate(async state => {
      const fixture = window.__nativeFixture, s = fixture.sessions.get('pty-1');
      s.control.observation.attention.foreground_interaction_active = state === 'active';
      s.control.results = state === 'pending-command' ? [{ id: 8000, command: '/run', state: 'pending-interaction' }] : [];
      await fixture.publish('pty-1');
    }, state);
    const input = page.locator('textarea[data-instruction]');
    await expect(input).toBeEditable();
    await input.fill('1');
    await input.press('Enter');
    const owner = await activePty(page);
    await expect.poll(() => writes(page)).toEqual([[owner, '\x1b[0;0;49;1;0;1_']]);
    await expect(page.locator('.runner-status-incident')).toHaveCount(0);
    await input.press('ArrowDown');
    await input.press('Enter');
    await input.press('Escape');
    await input.press('Control+c');
    await input.fill('  foreground\n한글  ');
    await input.press('Enter');
    await expect(input).toHaveValue('');
    await input.press('Enter');
    await expect.poll(() => writes(page)).toEqual([
      [owner, '\x1b[0;0;49;1;0;1_'], [owner, '\x1b[B'], [owner, '\x1b[13;0;13;1;0;1_'],
      [owner, '\x1b[27;0;27;1;0;1_'], [owner, '\x1b[67;0;3;1;8;1_'],
      [owner, '\x1b[200~  foreground\n한글  \x1b[201~'], [owner, '\x1b[13;0;13;1;0;1_'],
    ]);
    expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
      .filter(r => r.operation === 'work.submit'))).toEqual([]);
    await expect(page.locator('.runner-status-incident')).toHaveCount(0);
    expect(await page.locator('.workspace > *').evaluateAll(nodes => nodes.map(n => n.className)))
      .toEqual(['workspace-log-area', 'runner-quick-settings', 'composer-area runner-composer', 'hub-activity']);
    expect(await page.locator('.workspace-log-area > *').evaluateAll(nodes => nodes.map(n => n.className)))
      .toEqual(['output']);
    await expect(page.locator('.runner-interaction, .runner-work-status, .runner-instructions, .terminal-tools')).toHaveCount(0);
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.requests)
      .filter(r => r.operation.startsWith('interaction.')))).toEqual([]);
  });
}

test('unavailable control delivery retains the draft and does not replay on the PTY', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
  const owner = await activePty(page);
  await page.evaluate(async owner => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get(owner).control.state = 'disconnected';
    await fixture.publish(owner);
  }, owner);
  const input = page.locator('.runner-composer textarea');
  await input.fill('/status');
  await input.press('Enter');
  await expect(input).toHaveValue('/status');
  await expect(page.locator('.runner-output-diagnostic').filter({ hasText: 'Instruction not sent' })).toBeVisible();
  expect(await writes(page)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});

test('reconnecting with a foreground owner keeps one editor and no intermediate controls', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
  const input = page.locator('.runner-quick-settings + .composer-area textarea[data-instruction]');
  const dimensions = () => page.locator('.runner-quick-settings').evaluate(row =>
    [row.offsetHeight, row.nextElementSibling.getBoundingClientRect().top - row.getBoundingClientRect().bottom]);
  const initial = await dimensions();
  await page.evaluate(async () => {
    const f = window.__nativeFixture, c = f.sessions.get('pty-1').control;
    // A successor hello rotates the presentation generation. Disconnected is terminal.
    c.presentationGeneration++;
    c.features.generation++;
    c.observation.attention.foreground_interaction_active = true;
    await f.publish('pty-1', true);
  });
  await expect(input).toBeEditable();
  await expect(page.locator('.quick-feedback, .quick-interaction')).toHaveCount(0);
  expect(await dimensions()).toEqual(initial);
  await input.press('Escape');
  await expect.poll(() => writes(page)).toEqual([['pty-1', '\x1b[27;0;27;1;0;1_']]);
});

test('Runner log discards user input while preserving terminal protocol replies', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
  const input = page.locator('.terminal-host textarea');
  const owner = await activePty(page);
  await modes(page, '\x1b[?9001h\x1b[?2004h', owner);
  const expected = [[owner, '\x1b[?9001;1$y']];
  await expect.poll(() => writes(page)).toEqual(expected);
  await input.focus();
  await expect(input).toBeFocused();
  await expect(input).not.toBeEditable();
  for (const key of ['a', 'Shift+A', 'Enter', 'Escape', 'ArrowDown', 'Control+c', 'Control+v'])
    await page.keyboard.press(key);
  const ime = await page.context().newCDPSession(page);
  await ime.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
  await ime.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
  await ime.send('Input.insertText', { text: '한' });
  await ime.detach();
  await paste(input, 'plain\n한글');
  await paste(input, '\x1b[0n');
  await paste(input, '\x1b[201~\x1b[?9001;1$y\x1b[200~');
  await paste(input, 'a\u009bb');
  await page.keyboard.insertText('\x1b[0n');
  await page.keyboard.insertText('\x1b[200~text\x1b[201~');
  expect(await writes(page)).toEqual(expected);
  await page.evaluate(owner => window.__nativeFixture.emit(owner, '\x1b[5n\x1b[?9001$p'), owner);
  expected.push([owner, '\x1b[0n'], [owner, '\x1b[?9001;1$y']);
  await expect.poll(() => writes(page)).toEqual(expected);

  // Playwright cannot press AltGraph. Model Chromium's AltGraph keypress
  // with Ctrl and Alt set as Windows reports them.
  await input.evaluate(el => {
    el.dispatchEvent(new KeyboardEvent('keypress', { key: '@', charCode: 64, keyCode: 64,
      modifierAltGraph: true, ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
  });
  expect(await writes(page)).toEqual(expected);
  const prevented = await input.evaluate(el => {
    const event = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true });
    el.dispatchEvent(event); return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await expect(page.getByRole('textbox', { name: 'Search log' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Home');
  await expect(input).toBeFocused();
  await page.keyboard.press('Control+0');
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toBeVisible();
  expect(await writes(page)).toEqual(expected);
});

test('starting Runner keeps editable drafts and sends only the queued protocol reply', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true });
  await page.goto('/');
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const gate = new Promise(resolve => { window.__releaseInputOpen = resolve; });
    native.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === 'pty_open') await gate;
      return result;
    };
  });
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await expect(page.locator('.xterm-rows')).toContainText('pty-2:');
  await page.evaluate(() => window.__nativeFixture.emit('pty-2', '\x1b[?9001l\x1b[?2004l\x1b[?9001$p'));
  const helper = page.locator('.terminal-host textarea');
  const composer = page.locator('textarea[data-instruction]');
  await composer.fill('Draft before Runner opens\n한글 🌍');
  await expect(composer).toHaveValue('Draft before Runner opens\n한글 🌍');
  await helper.focus();
  await page.keyboard.press('a');
  await page.keyboard.press('b');
  expect(await writes(page)).toEqual([]);
  await page.evaluate(() => {
    window.__nativeFixture.pauseWrites();
    window.__releaseInputOpen();
  });
  const expected = [['pty-2', '\x1b[?9001;2$y']];
  await expect.poll(() => writes(page)).toEqual(expected);
  await page.keyboard.press('c');
  await page.evaluate(() => window.__nativeFixture.resumeWrites());
  await expect.poll(() => writes(page)).toEqual(expected);
  await page.evaluate(() => window.__nativeFixture.exit('pty-2'));
  await expect(composer).toBeDisabled();
  await expect(composer).toHaveValue('Draft before Runner opens\n한글 🌍');
  expect(await writes(page)).toEqual(expected);
});

test('foreground composer keeps the draft and delivers only to its originating session', async ({ page }) => {
  await transport(page); await configure(page); await createRunner(page); await createRunner(page);
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('answer');
  await foreground(page, 'pty-1', true);
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEnabled();
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toHaveValue('answer');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  await page.locator('.runner-row').nth(1).locator('.nav-row').click();
  await page.locator('.runner-row').first().locator('.nav-row').click();
  const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
  await composer.fill('9');
  await composer.press('Enter');
  await expect.poll(async () => records(await page.evaluate(() => window.__nativeFixture.writes), 'pty-1'))
    .toEqual([{ vk: 0, char: 57, down: true, modifiers: 0 }]);
  await expect(page.locator('.task-panel .command-button, .task-panel .shortcut-bar')).toHaveCount(0);
});

test('process exit retains final output without restoring command controls', async ({ page }) => {
  await transport(page); await configure(page); await createRunner(page);
  await page.evaluate(() => {
    const n = window.__nativeFixture;
    n.emit('pty-1', '\r\nfinal output\r\n');
    n.exit('pty-1', 0, { ...n.sessions.get('pty-1').control, state: 'disconnected' });
  });
  const result = page.locator('.runner-output-result');
  await expect(result).toContainText('Runner exited normally.');
  await result.getByRole('button', { name: 'Runner exited normally.' }).click();
  await result.getByRole('button', { name: /^Dismiss message/ }).click();
  await expect(page.locator('.runner-output-diagnostics')).toHaveCount(0);
  await expect(page.locator('textarea[data-instruction]')).toBeDisabled();
  await expect(page.locator('.xterm-rows')).toContainText('final output');
  await expect(page.locator('.task-panel .command-button, .task-panel .shortcut-bar')).toHaveCount(0);
});
