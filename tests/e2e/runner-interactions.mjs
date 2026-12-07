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

export function registerRunnerInteractions({ test, expect, transport, configure, create, activePty }) {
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
      expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').feature.requests
        .filter(r => r.operation === 'work.submit'))).toEqual([]);
      expect(await page.locator('.workspace > *').evaluateAll(nodes => nodes.map(n => n.className)))
        .toEqual(['output', 'workspace-context', 'runner-quick-settings', 'composer-area runner-composer', 'hub-activity']);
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
  test('terminal text reaches the owned PTY in negotiated Win32 mode', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
    const input = page.locator('.terminal-host textarea');
    const owner = await activePty(page);
    await expect(input).toBeEditable();
    await page.evaluate(async owner => {
      const fixture = window.__nativeFixture;
      fixture.sessions.get(owner).control.observation.attention.foreground_interaction_active = true;
      await fixture.publish(owner);
    }, owner);
    await modes(page, '\x1b[?9001h\x1b[?2004h', owner);
    const replies = [[owner, '\x1b[?9001;1$y']];
    await expect.poll(() => writes(page)).toEqual(replies);
    await input.focus();
    await page.keyboard.press('2');
    const expected = [...replies, [owner, '\x1b[0;0;50;1;0;1_']];
    await expect.poll(() => writes(page)).toEqual(expected);
    await page.keyboard.press('a');
    await page.keyboard.press('Shift+A');
    const ime = await page.context().newCDPSession(page);
    await ime.send('Input.imeSetComposition', { text: 'ㄱ', selectionStart: 1, selectionEnd: 1 });
    await ime.send('Input.imeSetComposition', { text: '글', selectionStart: 1, selectionEnd: 1 });
    const record = unit => `\x1b[0;0;${unit};1;0;1_`;
    expected.push([owner, record(97)], [owner, record(65)]);
    expect(await writes(page)).toEqual(expected);
    await ime.send('Input.insertText', { text: '글' });
    expected.push([owner, record(44544)]);
    await expect.poll(() => writes(page)).toEqual(expected);
    await ime.detach();
    await paste(input, 'x\r\n나\ty');
    expected.push([owner, '\x1b[200~x\r나\ty\x1b[201~']);
    await page.keyboard.insertText('한🌍');
    expected.push([owner, record(54620) + record(55356) + record(57101)]);
    await expect.poll(() => writes(page)).toEqual(expected);
    await page.getByRole('button', { name: 'New Runner', exact: true }).click();
    const other = await activePty(page);
    expect(other).not.toBe(owner);
    await input.press('9');
    expected.push([other, record(57)]);
    await page.keyboard.press('Control+1');
    await expect(page.locator('.xterm-rows')).toContainText(owner + ':');
    await input.press('b');
    expected.push([owner, record(98)]);
    await expect.poll(() => writes(page)).toEqual(expected);
  });

  test('terminal VT text works without composer readiness and preserves bracketed paste', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
    const input = page.locator('.terminal-host textarea');
    const owner = await activePty(page);
    await modes(page, '\x1b[?9001l\x1b[?2004l', owner);
    const expected = [[owner, '\x1b[?9001;2$y']];
    await expect.poll(() => writes(page)).toEqual(expected);
    await input.focus();
    await page.keyboard.press('2');
    await page.keyboard.insertText('한글');
    await paste(input, '/status\nplain');
    expected.push([owner, '2'], [owner, '한글'], [owner, '/status\rplain']);
    await expect.poll(() => writes(page)).toEqual(expected);

    await modes(page, '\x1b[?2004h', owner);
    expected.push([owner, '\x1b[?9001;2$y']);
    await expect.poll(() => writes(page)).toEqual(expected);
    await paste(input, '문자\ntext');
    expected.push([owner, '\x1b[200~문자\rtext\x1b[201~']);
    await expect.poll(() => writes(page)).toEqual(expected);
    await expect(input).toHaveValue('');
    expect(await page.evaluate(owner => window.__nativeFixture.sessions.get(owner).control.results, owner)).toEqual([]);
  });

  test('terminal forwards special keys and keeps pasted controls separate from protocol replies', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
    const input = page.locator('.terminal-host textarea');
    const owner = await activePty(page);
    await modes(page, '\x1b[?9001h\x1b[?2004h', owner);
    const expected = [[owner, '\x1b[?9001;1$y']];
    await expect.poll(() => writes(page)).toEqual(expected);
    await input.focus();
    for (const key of ['Enter', 'Escape', 'ArrowDown', 'Control+c']) await page.keyboard.press(key);
    expected.push([owner, '\x1b[13;0;13;1;0;1_'], [owner, '\x1b[27;0;27;1;0;1_'],
      [owner, '\x1b[B'], [owner, '\x1b[67;0;3;1;8;1_']);
    await expect.poll(() => writes(page)).toEqual(expected);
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
    expected.push([owner, '\x1b[0;0;64;1;0;1_']);
    await expect.poll(() => writes(page)).toEqual(expected);
    const prevented = await input.evaluate(el => {
      const event = new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true });
      el.dispatchEvent(event); return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
    await expect(page.getByRole('textbox', { name: 'Search log' })).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Home');
    await expect(input).toBeFocused();
    await page.keyboard.press('Control+Shift+Home');
    await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toBeVisible();
    expect(await writes(page)).toEqual(expected);
  });

  test('terminal edit keys go through xterm and IME keeps its own composition', async ({ page }) => {
    await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
    const input = page.locator('.terminal-host textarea');
    const owner = await activePty(page);
    await modes(page, '\x1b[?9001l\x1b[?2004l', owner);
    const expected = [[owner, '\x1b[?9001;2$y']];
    await expect.poll(() => writes(page)).toEqual(expected);
    await input.focus();
    await page.keyboard.insertText('seed');
    expected.push([owner, 'seed']);
    await expect(input).toHaveValue('seed');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await input.evaluate(el => el.setSelectionRange(0, 0));
    await page.keyboard.press('Delete');
    expected.push([owner, '\x7f'], [owner, '\r'], [owner, '\x1b[3~']);
    await expect.poll(() => writes(page)).toEqual(expected);
    const ime = await page.context().newCDPSession(page);
    await ime.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
    await ime.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 });
    await ime.send('Input.insertText', { text: '한' });
    await ime.detach();
    expected.push([owner, '한']);
    await page.keyboard.press('Shift+A');
    await page.keyboard.insertText('🌍');
    expected.push([owner, 'A'], [owner, '🌍']);
    await expect.poll(() => writes(page)).toEqual(expected);
  });

  test('starting Runner keeps editable drafts and drains terminal input in order', async ({ page }) => {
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
    await composer.press('Enter');
    await expect(composer).toHaveValue('Draft before Runner opens\n한글 🌍');
    await helper.focus();
    await page.keyboard.press('a');
    await page.keyboard.press('b');
    expect(await writes(page)).toEqual([]);
    await page.evaluate(() => {
      window.__nativeFixture.pauseWrites();
      window.__releaseInputOpen();
    });
    const expected = [['pty-2', '\x1b[?9001;2$y'], ['pty-2', 'a'], ['pty-2', 'b'], ['pty-2', 'c']];
    await expect.poll(() => writes(page)).toEqual(expected.slice(0, 1));
    await page.keyboard.press('c');
    await page.evaluate(() => window.__nativeFixture.resumeWrites());
    await expect.poll(() => writes(page)).toEqual(expected);
    await page.evaluate(() => window.__nativeFixture.exit('pty-2'));
    await expect(page.getByRole('status').filter({ hasText: 'Runner exited normally' })).toBeVisible();
    await composer.fill('Edited after exit');
    await composer.press('Enter');
    await expect(composer).toHaveValue('Edited after exit');
    expect(await writes(page)).toEqual(expected);
  });
}
