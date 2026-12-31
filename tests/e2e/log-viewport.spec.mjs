import { chooseQuick } from './quick-settings-actions.mjs';
import { chooseAppPreference } from './application-menu.mjs';
import { test, expect, useRunnerTestSettings, transport, configure, create, activePty, enableGeometry } from './runner-test-setup.mjs';

useRunnerTestSettings();

async function copyIntoDraft(page, expect, start, draft, text) {
  const caret = await draft.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const context = document.createElement('canvas').getContext('2d');
    context.font = `${style.fontSize} ${style.fontFamily}`;
    return {
      x: bounds.x + parseFloat(style.paddingLeft) + context.measureText('LEFT').width,
      y: bounds.y + parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2,
    };
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(caret.x, caret.y, { steps: 16 });
  await page.mouse.up();
  await expect(draft).toHaveValue(`LEFT${text}|RIGHT`);
  await expect(draft).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(draft).toHaveValue('LEFT|RIGHT');
  await page.keyboard.press('Control+y');
  await expect(draft).toHaveValue(`LEFT${text}|RIGHT`);
}

test('Runner log starts a plain-text copy drag only from its existing selection', async ({ page, context }) => {
  await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const owner = await activePty(page);
  const text = 'alpha 한글\nsecond line';
  const draft = page.locator('textarea[data-instruction]');
  await draft.fill('LEFT|RIGHT');
  await page.evaluate(() => navigator.clipboard.writeText('untouched clipboard'));
  await page.evaluate(({ owner, text }) => {
    window.logDrags = [];
    window.logDragEnds = [];
    document.addEventListener('dragstart', event => window.logDrags.push({
      text: event.dataTransfer.getData('text/plain'), effect: event.dataTransfer.effectAllowed,
      types: [...event.dataTransfer.types], trusted: event.isTrusted
    }));
    document.addEventListener('dragend', event => window.logDragEnds.push(event.dataTransfer.dropEffect));
    window.__nativeFixture.emit(owner, '\r\n' + text.replaceAll('\n', '\r\n'));
  }, { owner, text });
  const rows = page.locator('.xterm-rows > div');
  const start = await rows.filter({ hasText: 'alpha 한글' }).boundingBox();
  const finish = await rows.filter({ hasText: 'second line' }).evaluate(row => {
    const range = document.createRange();
    range.setStart(row.firstChild.firstChild, 0);
    range.setEnd(row.firstChild.firstChild, 11);
    return range.getBoundingClientRect().toJSON();
  });
  await page.mouse.move(start.x + 1, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(finish.right, finish.y + finish.height / 2, { steps: 12 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.logDrags)).toEqual([]);
  const selected = await page.locator('.xterm-selection > div').first().boundingBox();
  await page.mouse.move(selected.x + 15, selected.y + selected.height / 2);
  await page.mouse.down();
  await page.mouse.move(20, 25, { steps: 18 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.logDrags)).toEqual([{ text, effect: 'copy', types: ['text/plain'], trusted: true }]);
  expect(await page.evaluate(() => window.logDragEnds)).toEqual(['none']);
  await expect(draft).toHaveValue('LEFT|RIGHT');
  await expect(rows.filter({ hasText: 'alpha 한글' })).toBeVisible();
  await expect(page.locator('.xterm-selection > div').first()).toBeAttached();
  await expect(page.locator('.xterm-screen')).not.toHaveAttribute('draggable', 'true');
  await copyIntoDraft(page, expect, { x: selected.x + 15, y: selected.y + selected.height / 2 }, draft, text);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('untouched clipboard');
});

test('Single Entry copies selected Hub log text at the draft caret', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, captureHubLog: true });
  await configure(page);
  await create(page);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const draft = page.locator('textarea[data-instruction]');
  await draft.fill('LEFT|RIGHT');
  const message = page.locator('.hub-log-message').first();
  await expect(message).toBeInViewport();
  const { bounds, text } = await message.evaluate(node => {
    const range = document.createRange();
    range.setStart(node.firstChild, 0);
    range.setEnd(node.firstChild, 7);
    return { bounds: range.getBoundingClientRect().toJSON(), text: range.toString() };
  });
  const y = bounds.top + bounds.height / 2;
  await page.mouse.move(bounds.left, y);
  await page.mouse.down();
  await page.mouse.move(bounds.right, y, { steps: 8 });
  await page.mouse.up();
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(text);
  await copyIntoDraft(page, expect, { x: (bounds.left + bounds.right) / 2, y }, draft, text);
});

for (const single of [false, true]) test(`shared composer viewport ${single ? 'Single Entry' : 'Runner'}`, async ({ page }, info) => {
  await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
  if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  const input = page.locator('textarea[data-instruction]');
  for (const [width, height] of [[1440, 1000], [1100, 550], [700, 650]]) {
    await page.setViewportSize({ width, height }); await input.fill('Short instruction');
    await expect.poll(() => input.evaluate(n => {
      const s = getComputedStyle(n);
      return Math.abs(n.clientHeight - (parseFloat(s.lineHeight) * 3 + 2 * parseFloat(s.paddingTop)));
    })).toBeLessThanOrEqual(1);
    const base = await input.evaluate(n => n.clientHeight);
    await input.fill('wrapped words '.repeat(1100) + '\nFinal instruction line');
    await expect.poll(() => input.evaluate(n => n.clientHeight)).toBeGreaterThan(base);
    expect(await input.evaluate(n => n.scrollHeight)).toBeGreaterThan(await input.evaluate(n => n.clientHeight));
    const [editor, paste, send] = await Promise.all([input.boundingBox(),
      page.getByRole('button', { name: 'Paste (Ctrl+V)', exact: true }).boundingBox(),
      page.getByRole('button', { name: 'Send (Enter)', exact: true }).boundingBox()]);
    expect([paste.width, paste.height, send.width, send.height]).toEqual([30, 30, 30, 30]);
    const container = await page.locator('.instruction-editor').boundingBox();
    expect(editor).toEqual(container);
    expect(paste.x).toBeGreaterThan(editor.x);
    expect(send.x - (paste.x + paste.width)).toBe(4);
    expect(await input.evaluate((n, right) => right < n.getBoundingClientRect().left + n.clientWidth, send.x + send.width)).toBe(true);
    expect(editor.y + editor.height - (send.y + send.height)).toBe(6);
    const boxes = await page.evaluate(() => ['.output', '.composer-area', '.hub-activity'].map(s => {
      const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height };
    }));
    expect(boxes[0].height).toBeGreaterThan(45);
    expect(boxes[0].bottom).toBeLessThanOrEqual(boxes[1].top + 1);
    expect(boxes[1].bottom).toBeLessThanOrEqual(boxes[2].top + 1);
    expect(boxes[2].bottom).toBeLessThanOrEqual(height);
    await input.hover({ position: { x: 10, y: 10 } });
    await page.mouse.wheel(0, 100000);
    await expect.poll(() => input.evaluate(n => n.scrollHeight - n.clientHeight - n.scrollTop)).toBeLessThanOrEqual(1);
    expect(await input.evaluate(n => parseFloat(getComputedStyle(n).paddingBottom))).toBeGreaterThan(editor.y + editor.height - send.y);
    const screenshot = info.outputPath(`shared-${single}-${width}.png`);
    await page.screenshot({ path: screenshot });
    await info.attach(`shared-${single}-${width}`, { path: screenshot, contentType: 'image/png' });
    await input.fill(''); await expect.poll(() => input.evaluate(n => n.clientHeight)).toBe(base);
  }
});

for (const height of [550, 800]) test(`Runner composer preserves visible log at ${height}`, async ({ page }, info) => {
  await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await page.setViewportSize({ width: 1100, height });
  const input = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
  await expect(input).toBeEnabled();
  const geometry = () => page.evaluate(() => {
    const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height, width: r.width }; };
    const input = document.querySelector('.composer-area textarea'), style = getComputedStyle(input);
    return { input: rect('.composer-area textarea'), content: rect('.composer-area'),
      terminal: rect('.terminal-host'), slot: rect('.composer-area'), workspace: rect('.workspace'),
      logLine: document.querySelector('.xterm-rows > div').getBoundingClientRect().height,
      line: parseFloat(style.lineHeight), padding: parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) };
  });
  const empty = await geometry();
  await input.fill('one\ntwo\nthree');
  const base = await geometry();
  expect(Math.abs(base.input.height - (base.line * 3 + base.padding))).toBeLessThanOrEqual(1);
  for (const draft of ['one\ntwo\nthree\nfour', 'one\ntwo\nthree\nfour\nfive', 'wrapped words '.repeat(180)]) {
    await input.fill(draft);
    const grown = await geometry();
    expect(grown.input.height).toBeGreaterThan(base.input.height);
    expect(grown.content.bottom).toBe(base.content.bottom);
    expect(grown.content.top).toBeLessThan(base.content.top);
    expect(grown.content.top).toBeGreaterThanOrEqual(grown.workspace.top + 15);
    expect(grown.terminal.bottom).toBeLessThanOrEqual(grown.content.top + 1);
    expect(grown.terminal.height).toBeGreaterThanOrEqual(grown.logLine * 3 - 1);
    expect(grown.slot.height).toBeGreaterThan(base.slot.height);
  }
  await input.fill(Array.from({ length: 80 }, (_, i) => `editable line ${i}`).join('\n'));
  expect(await input.evaluate(n => n.scrollHeight > n.clientHeight)).toBe(true);
  await input.evaluate(n => { n.scrollTop = 0; }); await input.hover(); await page.mouse.wheel(0, 4000);
  await expect.poll(() => input.evaluate(n => n.scrollTop)).toBeGreaterThan(0);
  expect(await input.evaluate(n => n.scrollTop)).toBeGreaterThan(0);
  await info.attach(`composer-capped-${height}`, { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.locator('.runner-row .nav-row').first().click();
  await expect(input).toHaveValue(/editable line 79$/);
  expect((await geometry()).input.height).toBeGreaterThan(base.input.height);
  await input.fill('one\ntwo\nthree\nfour\nfive'); await input.press('Enter');
  await expect(input).toHaveValue('', { timeout: 35000 });
  expect(Math.abs((await geometry()).input.height - empty.input.height)).toBeLessThanOrEqual(1);
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
});

for (const language of ['en', 'ko']) for (const theme of ['light', 'black']) {
  test(`quiet Single Entry ${language}/${theme}`, async ({ page }, info) => {
    await transport(page);
    await page.addInitScript(({ language, theme }) => localStorage.setItem('agent-runner-hub.preferences.v1',
      JSON.stringify({ version: 1, language, theme, singleEntry: {} })), { language, theme });
    await page.goto('/');
    await page.locator('.runner-location input').fill('/fixture/install');
    await page.locator('.runner-location button').last().click();
    await expect(page.locator('.installation-setup')).toHaveCount(0);
    await expect(page.locator('.workspace-header, .workspace-symbol, .spare-status, .sidebar-empty')).toHaveCount(0);
    await expect(page.locator('.sidebar .add-runner')).toBeVisible();
    await expect(page.locator('.composer textarea')).toBeEnabled();
    await info.attach(`single-${language}-${theme}`, { body: await page.screenshot(), contentType: 'image/png' });
  });
}

test('Runner log follows new output until history is inspected and resumes on admitted submission', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const rows = page.locator('.xterm-rows'), terminal = page.locator('.xterm-helper-textarea');
  const owner = await activePty(page);
  const input = page.locator('textarea[data-instruction]');
  const latest = page.getByRole('button', { name: 'Jump to latest log' });
  const emit = text => page.evaluate(({ owner, text }) => window.__nativeFixture.emit(owner, text), { owner, text });
  await emit('\r\n' + Array.from({ length: 420 }, (_, i) => `history-${i}\r\n`).join(''));
  await expect(rows).toContainText('history-419');
  await expect(latest).toHaveCount(0);
  await terminal.press('Control+Home');
  await expect(rows).toContainText('history-0');
  await expect(latest).toBeVisible();
  const firstRow = rows.locator(':scope > div').first();
  const first = await firstRow.textContent();
  const next = await rows.locator(':scope > div').nth(1).textContent();
  for (const prefix of ['', 'Control+']) {
    await terminal.press(prefix + 'ArrowDown');
    await expect(firstRow).toHaveText(next);
    await terminal.press(prefix + 'ArrowUp');
    await expect(firstRow).toHaveText(first);
    await terminal.press(prefix + 'PageDown');
    await expect(rows).not.toContainText('history-0');
    await terminal.press(prefix + 'PageUp');
    await expect(firstRow).toHaveText(first);
  }
  const track = page.locator('.terminal-host .xterm-scrollable-element > .scrollbar.vertical');
  const thumb = track.locator(':scope > .slider');
  async function trackClick(direction) {
    const bar = await track.boundingBox(), slider = await thumb.boundingBox();
    const y = direction < 0 ? (bar.y + slider.y) / 2
      : (slider.y + slider.height + bar.y + bar.height) / 2;
    await page.mouse.click(bar.x + bar.width / 2, y);
  }
  for (let i = 0; i < 8; i++) await terminal.press('Control+ArrowDown');
  await expect(firstRow).not.toHaveText(first);
  await trackClick(-1);
  await expect(firstRow).toHaveText(first);
  await terminal.press('Control+PageDown');
  const secondPage = await firstRow.textContent();
  await terminal.press('Control+PageDown');
  const thirdPage = await firstRow.textContent();
  await trackClick(-1);
  await expect(firstRow).toHaveText(secondPage);
  await trackClick(1);
  await expect(firstRow).toHaveText(thirdPage);
  const slider = await thumb.boundingBox();
  const x = slider.x + slider.width / 2, y = slider.y + slider.height / 2;
  await page.mouse.click(x, y);
  await expect(firstRow).toHaveText(thirdPage);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + (await track.boundingBox()).height / 3, { steps: 5 });
  await page.mouse.up();
  await expect(firstRow).not.toHaveText(thirdPage);
  await expect(latest).toBeVisible();
  const preserveRow = async text => {
    const top = await firstRow.textContent();
    const received = () => page.evaluate(owner =>
      window.__nativeFixture.acknowledgements.filter(ack => ack.id === owner).length, owner);
    const count = await received();
    await emit(text + '\r\n');
    await expect.poll(received).toBeGreaterThan(count);
    await expect(firstRow).toHaveText(top);
  };
  await preserveRow('after scrollbar drag');
  await latest.click();
  await expect(rows).toContainText('after scrollbar drag');
  await page.locator('.xterm-screen').hover();
  await page.mouse.wheel(0, -500);
  await expect(latest).toBeVisible();
  await preserveRow('after wheel');
  await page.mouse.wheel(0, 5000);
  await expect(rows).toContainText('after wheel');
  await page.mouse.wheel(0, 5000);
  await expect(latest).toHaveCount(0);
  for (let i = 0; i < 8; i++) await terminal.press('Control+ArrowUp');
  await expect(latest).toBeVisible();
  await trackClick(1);
  await expect(latest).toHaveCount(0);
  await terminal.press('Control+PageUp');
  const historical = await rows.textContent();
  const acknowledgements = () => page.evaluate(owner =>
    window.__nativeFixture.acknowledgements.filter(ack => ack.id === owner).length, owner);
  const before = await acknowledgements();
  await emit('\x1b[6nhistorical follow-up\r\n');
  await expect.poll(acknowledgements).toBeGreaterThan(before);
  await expect(rows).toHaveText(historical);
  await input.fill('   ');
  await expect(latest).toBeVisible();
  await input.fill('admitted viewport instruction');
  await expect(latest).toBeVisible();
  await input.press('Enter');
  await expect(rows).toContainText('historical follow-up');
  await expect(latest).toHaveCount(0);
  await emit('following again\r\n');
  await expect(rows).toContainText('following again');
  for (const prefix of ['', 'Control+']) {
    await terminal.press(prefix + 'Home'); await expect(latest).toBeVisible();
    await terminal.press(prefix + 'End'); await expect(latest).toHaveCount(0);
  }
});

const submissionCases = ['multiline', 'wrapped', 'late echo', 'batched preparation'];
for (const shape of submissionCases) test('Windows composer expansion before echo ' + shape, async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows' }));
  await transport(page, undefined, { work: true, auto: true });
  await configure(page);
  await create(page);
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const id = await activePty(page);
  await enableGeometry(page);
  const lines = page.locator('.terminal-host .xterm-rows > div');
  const compact = await lines.count();
  const draft = page.locator('textarea[data-instruction]');
  const text = 'Begin ' + (shape === 'wrapped' ? 'context words '.repeat(800) : 'context\n'.repeat(120)) + 'Tail';
  await draft.fill(text);
  await expect.poll(() => lines.count()).toBeLessThan(compact / 2);
  const preparation = '\r\nPreparing\r\n\r\n';
  await page.evaluate(({ shape, preparation }) => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      if (command === 'runner_feature' && args.request.request?.operation === 'work.submit') {
        const echo = args.request.request.instruction.replaceAll('\n', '\r\n');
        const output = '\r\n' + echo + '\r\n' + (shape === 'batched preparation' ? preparation : '');
        window.echo = () => window.__nativeFixture.emit(args.id, output);
        if (shape !== 'late echo') window.echo();
      }
      return invoke(command, args);
    };
  }, { shape, preparation });
  if (shape === 'wrapped') await page.locator('.instruction-send').click();
  else await draft.press('Enter');
  await expect.poll(() => lines.count()).toBeGreaterThanOrEqual(compact);
  if (shape === 'late echo') {
    await page.waitForFunction(() => !!window.echo);
    await page.evaluate(() => window.echo());
  }
  const position = () => lines.evaluateAll(nodes => {
    const rows = nodes.map(node => node.textContent.trim());
    return { count: rows.length, tail: rows.findIndex(row => row.endsWith('Tail')),
      preparation: rows.indexOf('Preparing') };
  });
  await expect(lines.filter({ hasText: 'Tail' })).toHaveCount(1);
  if (shape !== 'batched preparation') {
    const before = await position();
    expect(before.tail).toBe(before.count - 2);
    await page.evaluate(({ id, preparation }) => window.__nativeFixture.emit(id, preparation), { id, preparation });
  }
  await expect(lines.filter({ hasText: 'Preparing' })).toHaveCount(1);
  const after = await position();
  expect(after).toEqual({ count: after.count, tail: after.count - 5, preparation: after.count - 3 });
  await page.locator('.xterm-helper-textarea').press('Control+Home');
  await expect(lines.filter({ hasText: 'Begin' })).toHaveCount(1);
  await page.evaluate(id => window.__nativeFixture.emit(id, 'Next\r\n'), id);
  await expect(page.getByRole('button', { name: 'Jump to latest log' })).toBeVisible();
  await page.locator('.xterm-helper-textarea').press('End');
  await expect(lines.filter({ hasText: 'Next' })).toHaveCount(1);
});

for (const action of ['empty composer Enter', 'short instruction', 'multiline instruction', 'wrapped instruction', 'command']) {
  test(`Runner log resumes following on ${action}`, async ({ page }) => {
    // This transport fixture exercises the legacy ordered fit path.
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh' }));
    await transport(page, undefined, { work: true, auto: true }); await configure(page); await create(page);
    await chooseQuick(page, 'Run Mode', 'Task Run');
    const owner = await activePty(page);
    const rows = page.locator('.xterm-rows');
    const draft = page.locator('textarea[data-instruction]');
    const latest = page.getByRole('button', { name: 'Jump to latest log' });
    const emit = text => page.evaluate(({ owner, text }) => window.__nativeFixture.emit(owner, text), { owner, text });
    await emit('\r\n' + Array.from({ length: 180 }, (_, i) => `submission-history-${i}\r\n`).join(''));
    await expect(rows).toContainText('submission-history-179');
    await page.locator('.xterm-screen').hover({ position: { x: 30, y: 24 } });
    await page.mouse.wheel(0, -600);
    await expect(latest).toBeVisible();
    await expect(page.locator('.xterm-helper-textarea')).not.toBeFocused();
    if (action === 'empty composer Enter') {
      await draft.press('x');
      await draft.press('Shift+Enter');
      await expect(draft).toHaveValue('x\n');
      await expect(latest).toBeVisible();
      await draft.fill('');
    }
    const long = action === 'multiline instruction' || action === 'wrapped instruction';
    const instruction = action === 'multiline instruction'
      ? Array.from({ length: 130 }, (_, row) => `instruction line ${row}`).join('\n') + '\nINSTRUCTION-END'
      : 'wrapped instruction words '.repeat(400) + 'INSTRUCTION-END';
    const rowCount = () => rows.locator(':scope > div').count();
    const compactRows = await rowCount();
    if (long) {
      await draft.fill(instruction);
      await expect.poll(rowCount).toBeLessThan(compactRows);
    }
    if (action === 'short instruction') await draft.fill('short instruction');
    if (action === 'command') await draft.fill('/help');
    await expect(latest).toBeVisible();
    const editingRows = await rowCount();
    if (action === 'wrapped instruction') await page.getByRole('button', { name: 'Send (Enter)', exact: true }).click();
    else await draft.press('Enter');
    if (long) {
      await emit('\r\n' + instruction.replaceAll('\n', '\r\n') + '\r\n');
      await expect.poll(rowCount).toBeGreaterThan(editingRows);
      await expect(rows).toContainText('INSTRUCTION-END');
    } else await expect(rows).toContainText('submission-history-179');
    await expect(latest).toHaveCount(0);
    await emit('following after submit\r\n');
    await expect(rows).toContainText('following after submit');
    await expect(latest).toHaveCount(0);
    if (long) {
      const settledRows = await rowCount();
      await page.setViewportSize({ width: 1280, height: 900 });
      await expect.poll(rowCount).toBeGreaterThan(settledRows);
      await expect(rows).toContainText('following after submit');
      await expect(latest).toHaveCount(0);
      const expandedRows = await rowCount();
      await page.setViewportSize({ width: 1280, height: 840 });
      await page.locator('.xterm-helper-textarea').press('Home');
      await emit('delayed output\r\n');
      await expect.poll(rowCount).toBeLessThan(expandedRows);
      await expect(latest).toBeVisible();
      await expect(rows.getByText('submission-history-10', { exact: true })).toBeVisible();
      await expect(rows).not.toContainText('delayed output');
      await page.locator('.xterm-helper-textarea').press('End');
      await expect(rows).toContainText('delayed output');
    }
  });
}

test('Log search panel targets exact cells, copies context and resumes reading', async ({ page, context }, info) => {
  await transport(page, undefined, { work: true, auto: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await configure(page); await create(page);
  const owner = await activePty(page);
  await page.evaluate(owner => {
    const bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => name === 'plugin:clipboard-manager|write_text'
      ? navigator.clipboard.writeText(args.text) : invoke(name, args);
    window.__nativeFixture.emit(owner, '\r\n[08:12:34] Echo Echo echo Echoes\r\nplain Echo\r\n'
      + 'other\r\n'.repeat(100) + 'reading-here\r\n');
  }, owner);
  const host = page.locator('.terminal-host'), terminal = host.locator('textarea');
  await expect(host).toContainText('reading-here');
  const box = await host.boundingBox();
  await terminal.press('Control+f');
  const panel = page.locator('.runner-log-search'), input = panel.locator('input');
  const button = name => panel.getByRole('button', { name, exact: true });
  const count = panel.locator('output');
  await input.fill('Echo');
  await expect(count).toHaveText('1 of 5');
  await button('Match case').click();
  await expect(count).toHaveText('1 of 4');
  await button('Whole word').click();
  await expect(count).toHaveText('1 of 3');
  await button('Regular expression').click();
  await input.fill('[');
  await expect(count).toHaveText('Invalid pattern');
  await input.fill('Ech[o]');
  await expect(count).toHaveText('1 of 3');
  const compact = await panel.boundingBox();
  await button('Show results').click();
  const expanded = await panel.boundingBox();
  expect(expanded.width).toBeGreaterThanOrEqual(460);
  expect(expanded.height).toBeCloseTo(box.height * 0.6, -1);
  const rows = panel.locator('.log-search-results button');
  await expect(rows.locator('time')).toHaveText(['08:12:34', '08:12:34']);
  await expect(rows.nth(2).locator('time')).toHaveCount(0);
  const selected = () => host.locator('.xterm-selection > div').first().boundingBox();
  const first = await selected();
  await rows.nth(1).click();
  await expect(count).toHaveText('2 of 3');
  await expect.poll(async () => (await selected()).x).toBeGreaterThan(first.x);
  await rows.nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy result' }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('[08:12:34] Echo Echo echo Echoes');
  const move = async (selector, dx, dy) => {
    const rect = await panel.locator(selector).boundingBox();
    const x = rect.x + 4, y = rect.y + 6;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x + dx, y + dy); await page.mouse.up();
  };
  await move('.log-search-header', -40, 30);
  expect((await panel.boundingBox()).y).toBeCloseTo(expanded.y + 30);
  await move('.log-search-resize', -35, 20);
  expect((await panel.boundingBox()).width).toBeCloseTo(expanded.width + 35);
  expect(await host.boundingBox()).toEqual(box);
  await info.attach('expanded-search', { body: await panel.screenshot(), contentType: 'image/png' });
  await button('Show results').click();
  await expect(count).toHaveText('2 of 3');
  expect((await panel.boundingBox()).width).toBe(compact.width);
  await button('Return to reading position').click();
  await expect(host).toContainText('reading-here');
  await expect(terminal).toBeFocused();
  await terminal.press('Control+f');
  await input.fill('other');
  await button('Recent searches').click();
  await page.getByRole('menuitem', { name: 'Ech[o]' }).click();
  await expect(input).toHaveValue('Ech[o]');
});

test('Runner log search and copy use retained scrollback with per-tab shortcut context', async ({ page, context }, info) => {
  await transport(page, undefined, { work: true, auto: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.preferences.v1',
    JSON.stringify({ version: 1, language: 'en', theme: 'light', singleEntry: {},
      workCompletionUrlEnabled: true, shortcuts: { assign: 'Enter', entry: 'F3', runner: 'Ctrl+Digit' } })));
  await configure(page); await create(page);
  const owner = await activePty(page);
  await create(page);
  const other = await activePty(page);
  await page.keyboard.press('Control+1');
  await page.evaluate(({ owner, other }) => {
    const fixture = window.__nativeFixture, bridge = window.__TAURI_INTERNALS__, invoke = bridge.invoke;
    bridge.invoke = (name, args) => name === 'plugin:clipboard-manager|write_text'
      ? navigator.clipboard.writeText(args.text) : invoke(name, args);
    fixture.writes.length = 0;
    fixture.emit(owner, '\r\n' + Array.from({ length: 180 }, (_, i) =>
      `row-${i}${[4, 84].includes(i) ? ' search-marker' : ''}\r\n`).join(''));
    fixture.emit(other, Array.from({ length: 180 }, (_, i) => `second-row-${i}\r\n`).join('')
      + 'second terminal only\r\n');
  }, { owner, other });
  const host = page.locator('.terminal-host'), rows = host.locator('.xterm-rows'), terminal = host.locator('textarea');
  const query = page.getByRole('textbox', { name: 'Search log' });
  const count = page.locator('.runner-log-search output');
  await expect(rows).toContainText('row-179');
  const box = await host.boundingBox();
  const bookmark = page.locator('.runner-log-viewport > .work-url-bookmark');
  await expect(bookmark).toBeVisible();
  const bookmarkBox = await bookmark.boundingBox();
  await terminal.press('Control+Home');
  await expect(rows).toContainText('row-0');
  const historicalTop = await rows.textContent();
  const writesBeforeEnter = await page.evaluate(() => window.__nativeFixture.writes);
  await host.locator('.xterm-screen').click({ position: { x: 30, y: 24 } });
  await expect(terminal).toBeFocused();
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Control+Enter');
  await expect(rows).toHaveText(historicalTop);
  await page.keyboard.press('Enter');
  await expect(rows).toContainText('row-179');
  await expect(page.getByRole('button', { name: 'Jump to latest log' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual(writesBeforeEnter);
  await terminal.press('Control+Home');
  await terminal.press('Control+a'); await terminal.press('Control+c');
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  await expect.poll(clipboard).toContain('row-179');
  expect((await clipboard()).replaceAll('\r', '').split('\n').filter(line => line.startsWith('row-'))).toEqual(
    Array.from({ length: 180 }, (_, i) => `row-${i}${[4, 84].includes(i) ? ' search-marker' : ''}`));
  await expect(rows).toHaveText(historicalTop);
  await terminal.press('Escape');
  await page.evaluate(() => navigator.clipboard.writeText('clipboard sentinel'));
  const writesBeforeSearch = await page.evaluate(() => window.__nativeFixture.writes);
  await terminal.press('Control+c');
  expect(await clipboard()).toBe('clipboard sentinel');
  await terminal.press('Control+f');
  await expect(query).toBeFocused();
  await query.fill('search-marker');
  await expect(count).toHaveText('1 of 2');
  await expect(rows).toContainText('row-4 search-marker');
  await expect(host.locator('.xterm-decoration').first()).toBeVisible();
  expect(await host.boundingBox()).toEqual(box);
  expect(await bookmark.boundingBox()).toEqual(bookmarkBox);
  await query.press('Enter'); await expect(count).toHaveText('2 of 2');
  await expect(rows).toContainText('row-84 search-marker');
  await query.press('Shift+Enter'); await expect(count).toHaveText('1 of 2');
  await query.press('F3'); await expect(count).toHaveText('2 of 2');
  await terminal.press('Shift+F3'); await expect(count).toHaveText('1 of 2');
  await page.getByRole('button', { name: 'Next match' }).click(); await expect(count).toHaveText('2 of 2');
  await page.getByRole('button', { name: 'Previous match' }).click(); await expect(count).toHaveText('1 of 2');
  await page.keyboard.press('Control+2');
  await expect(rows).toContainText('second terminal only');
  await terminal.press('Control+Home');
  await expect(rows).toContainText('second-row-0');
  await expect(query).toHaveCount(0);
  await page.keyboard.press('Control+1');
  await expect(query).toHaveValue('search-marker');
  await expect(rows).toContainText('row-4 search-marker');
  const historical = await rows.textContent();
  await page.evaluate(owner => window.__nativeFixture.emit(owner, 'incoming search-marker\r\n'), owner);
  await expect(count).toContainText('of 3');
  expect(await rows.textContent()).toBe(historical);
  await query.press('Escape');
  await expect(query).toHaveCount(0); await expect(terminal).toBeFocused();
  await expect(host.locator('.xterm-decoration')).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual(writesBeforeSearch);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).shortcuts.entry)).toBe('F3');
  await page.locator('textarea[data-instruction]').press('F3');
  await expect(page.getByRole('button', { name: 'Single Entry', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+1');
  await terminal.press('Control+f');
  await query.fill('unmatched query'); await expect(count).toHaveText('No matches');
  await page.evaluate(owner => window.__nativeFixture.emit(owner, ' capped '.repeat(1200) + '\r\nfirst terminal tail\r\n'), owner);
  await query.fill('capped'); await expect(count).toHaveText('1 of 1200');
  await page.getByRole('button', { name: 'Show results' }).click();
  await query.press('Shift+Enter');
  await expect(count).toHaveText('1200 of 1200');
  await expect(page.locator('.log-search-results [aria-current=true]')).toBeInViewport();
  await expect(rows).toContainText('first terminal tail');
  await query.press('Enter');
  await expect(count).toHaveText('1 of 1200');
  await page.getByRole('button', { name: 'Show results' }).click();
  await info.attach('runner-log-light', { body: await page.screenshot(), contentType: 'image/png' });
  await chooseAppPreference(page, 'view', 'theme', 'black');
  const searchColor = () => page.locator('.runner-log-search').evaluate(node => getComputedStyle(node).backgroundColor);
  await expect.poll(searchColor).toBe('rgb(17, 18, 20)');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await expect(page.getByRole('textbox', { name: '로그 검색' })).toBeVisible();
  await expect(page.getByRole('button', { name: '최신 로그로 이동' })).toHaveAttribute('title', '최신 로그로 이동');
  await page.keyboard.press('Escape');
  await info.attach('runner-log-dark', { body: await page.screenshot(), contentType: 'image/png' });
  await page.getByRole('button', { name: '검색 닫기' }).click();
  await expect(terminal).toBeFocused();
  await terminal.press('End');
  await expect(rows).toContainText('first terminal tail');
  await page.keyboard.press('Control+2');
  await expect(rows).toContainText('second-row-0');
  await expect(rows).not.toContainText('second terminal only');
});

test('completed log viewport retains scrollback after exit and tab switching', async ({ page }, info) => {
  await transport(page, undefined, { work: true, auto: true, workMode: 'succeeded', startupConfig: {
    'pty-1': { current: { run_mode: 'direct-run', root: 'C:/explicit-root' } },
  } }); await configure(page);
  await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).fill('representative DirectRun');
  await page.locator('textarea[data-instruction]').press('Enter');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'succeeded' })]));
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', '\r\nLOG-BEGIN\r\n' +
    Array.from({ length: 600 }, (_, i) => `line ${i} DirectRun output\r\n`).join('') + '\x1b[32mLOG-END\x1b[0m\r\n'));
  await expect(page.locator('.xterm-rows')).toContainText('LOG-END');
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 0));
  await expect(page.locator('.workspace-log-area > .output')).toHaveCount(1);
  await expect(page.locator('.workspace-log-area + .runner-quick-settings + .runner-composer')).toBeVisible();
  await expect(page.locator('.workspace > .hub-activity')).toHaveCount(1);
  await expect(page.locator('.runner-interaction, .runner-work-status, .runner-instructions, .terminal-tools')).toHaveCount(0);
  await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
  await expect(page.getByText('Process exited (1)', { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 1100, height: 550 });
  for (const height of [550, 800]) {
    await page.setViewportSize({ width: 1100, height });
    const box = await page.locator('.terminal-host').boundingBox();
    console.log('log viewport', height, box.height);
    expect(box.height).toBeGreaterThan(height === 550 ? 140 : 300);
    expect(await page.locator('.workspace').evaluate(n => n.scrollHeight - n.clientHeight)).toBeLessThan(2);
    await expect(page.locator('.terminal-tools')).toHaveCount(0);
    const host = page.locator('.terminal-host'), input = host.locator('textarea');
    const latest = page.getByRole('button', { name: 'Jump to latest log' });
    await input.press('Control+Home');
    await expect(page.locator('.xterm-rows')).toContainText('LOG-BEGIN');
    await expect(latest).toBeVisible();
    expect(await host.boundingBox()).toEqual(box);
    await latest.click();
    await expect(latest).toHaveCount(0);
    await expect(page.locator('.xterm-rows')).toContainText('LOG-END');
    expect(await host.boundingBox()).toEqual(box);
    await host.locator('.xterm-screen').hover({ position: { x: 30, y: 24 } });
    await page.mouse.wheel(0, -600);
    await expect(latest).toBeVisible();
    await page.mouse.wheel(0, 1200);
    await expect(latest).toHaveCount(0);
    await info.attach(`exited-log-${height}`, { body: await page.screenshot(), contentType: 'image/png' });
  }
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(page.locator('.workspace-header, .workspace-symbol, .spare-status, .sidebar-empty')).toHaveCount(0);
  await page.locator('.runner-row .nav-row').first().click();
  await expect(page.locator('.xterm-rows')).toContainText('LOG-END');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
});
