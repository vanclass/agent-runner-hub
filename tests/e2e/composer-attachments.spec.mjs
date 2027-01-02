import { quickField, chooseQuick } from './quick-settings-actions.mjs';
import { appTrigger, chooseAppPreference } from './application-menu.mjs';
import { PNG } from 'pngjs';
import { registerAttachmentOutcomes } from './attachment-outcomes.mjs';
import { registerLocalPreviews } from './local-previews.mjs';
import { registerPreviewViews } from './preview-views.mjs';
import { HubActions } from '../native/webdriver/hub-actions.mjs';
import { testBrowser } from './test-browser.mjs';
import { mountedRunner } from '../native/webdriver/mounted-runner.mjs';
import { test, expect as managedExpect, useRunnerTestSettings, transport, configure, createWork as create } from './runner-test-setup.mjs';
import { drop } from './composer-drop.mjs';

useRunnerTestSettings();

const png = [...PNG.sync.write({ width: 1, height: 1, data: Buffer.from([31, 87, 201, 255]) })];

const actions = page => new HubActions(testBrowser(page));

async function paste(page, surface = 'runner') {
  return actions(page).attachments.pasteImage(surface, { bytes: png, name: 'paste.png', type: 'image/png' });
}

async function requests(page) {
  return page.evaluate(() => window.__nativeFixture.referenceRequests.filter(r => r.request.operation !== 'references.list'));
}

const expect = managedExpect.configure({ timeout: 30000 });

async function ready(page, options = {}) {
  await transport(page, undefined, { work: true, clipboard: true, auto: true, ...options });
  await configure(page); await create(page);
  await expect(quickField(page, 'Model')).toBeEnabled();
}

async function send(page, text = 'submit final attachments') {
  const hub = new HubActions(testBrowser(page, expect));
  await hub.draft('runner', text);
  await hub.submit('runner');
}

registerAttachmentOutcomes({ test, expect, ready, paste, requests, send, drop });

registerLocalPreviews({ test, expect, ready, paste, requests, drop });

registerPreviewViews({ test, expect, ready, drop });

test('pasted PNG shows its byte count without a filesystem identity', async ({ page }, info) => {
  await ready(page);
  const pixels = Buffer.alloc(480 * 240 * 4);
  for (let y = 0; y < 240; y++) for (let x = 0; x < 480; x++) {
    pixels.set([30 + y / 3, 65 + x / 4, 185, 255], (y * 480 + x) * 4);
  }
  const bytes = [...PNG.sync.write({ width: 480, height: 240, data: pixels })];
  await actions(page).attachments.pasteImage('runner', { bytes, name: 'paste.png', type: 'image/png' });
  await page.locator('.attachment-open').click();
  const viewer = page.locator('.focused-viewer');
  await expect(viewer).toHaveAccessibleName('Clipboard image');
  await expect(viewer.locator('img')).toHaveAccessibleName('Clipboard image');
  await expect(viewer.getByRole('button', { name: 'Copy File' })).toBeDisabled();
  await expect(viewer.getByRole('button', { name: 'Show in Folder' })).toBeDisabled();
  await viewer.getByRole('button', { name: 'File Information' }).click();
  const panel = viewer.locator('.image-details');
  await expect(panel.getByText('File size', { exact: true })).toBeVisible();
  await expect(panel.getByTitle(bytes.length + ' bytes', { exact: true }))
    .toHaveText(Number((bytes.length / 1024).toFixed(2)) + ' KiB');
  await expect(panel.locator(':scope > div > dd > bdi')).toHaveCount(0);
  await expect(panel.getByRole('button')).toHaveCount(0);
  await info.attach('paste-size', { body: await viewer.screenshot(), contentType: 'image/png' });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await page.locator('.attachment-open').click();
  await expect(viewer.locator('header strong')).toHaveText('클립보드 이미지');
  await expect(viewer).toHaveAccessibleName('클립보드 이미지');
  await expect(viewer.locator('img')).toHaveAccessibleName('클립보드 이미지');
  await page.screenshot({ path: info.outputPath('clipboard.png') });
});

test('composer attachments keep only Paste and Send before and after file and folder drops', async ({ page }) => {
  await ready(page);
  for (const surface of ['runner', 'single-entry']) {
    if (surface === 'single-entry') await actions(page).selectSingleEntry();
    const composer = page.locator('.attachment-composer');
    const checkActions = async () => {
      const buttons = composer.locator('button:not(.attachment-open, .attachment-remove)');
      await expect(buttons).toHaveCount(2);
      await expect(buttons.first()).toHaveAccessibleName('Paste (Ctrl+V)');
      await expect(buttons.last()).toHaveAccessibleName('Send (Enter)');
      await expect(composer.locator('.instruction-actions')).toHaveCSS('width', '64px');
    };
    await checkActions();
    await expect(composer.locator('.composer-reference-content')).toHaveCSS('height', '0px');
    await drop(page, ['/fixture/image.png', '/fixture/folder/']);
    await expect(composer.locator('.attachment-open > span')).toHaveText(['image.png', 'folder']);
    await checkActions();
  }
  expect(await requests(page)).toEqual([]);
});

test('composer attachments accept large mixed drafts without registering them', async ({ page }) => {
  await ready(page);
  for (let i = 0; i < 17; i++) await paste(page);
  const items = page.locator('.pending-attachments > li');
  await expect(items).toHaveCount(17);
  await drop(page, Array.from({ length: 113 }, (_, i) => `C:/fixture/path-${i}.txt`));
  await expect(items).toHaveCount(130);
  expect(await requests(page)).toEqual([]);
});

for (const surface of ['runner', 'single-entry']) {
  test(`${surface} keeps attachments on empty Enter and sends whitespace verbatim with Send`, async ({ page }) => {
    await ready(page);
    const hub = actions(page);
    if (surface === 'single-entry') {
      await hub.selectSingleEntry();
      await chooseQuick(page, 'Run Mode', 'Task Run');
    }
    await hub.attachments.dropPaths(surface, ['/fixture/one.txt']);
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    const input = page.locator('textarea[data-instruction]');
    await input.press('Enter');
    await page.locator('.instruction-send').click();
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    expect(await requests(page)).toEqual([]);
    const text = '  \n\t ';
    await input.fill(text);
    await page.locator('.instruction-send').click();
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets
      .map(item => [item.instruction, item.ids.length]))).toEqual([[text, 1]]);
    const owner = surface === 'runner' ? 'pty-1' : 'pty-2';
    expect((await requests(page)).map(item => item.id)).toEqual([owner]);
    expect(await page.evaluate(() => [...window.__nativeFixture.sessions].flatMap(([id, session]) =>
      session.feature.requests.filter(r => r.operation === 'work.submit').map(r => [id, r.instruction]))))
      .toEqual([[owner, text]]);
  });
}

test('both composers preserve staged files across slash commands', async ({ page }) => {
  await ready(page);
  const hub = actions(page);
  for (const surface of ['runner', 'single-entry']) {
    if (surface === 'single-entry') await hub.selectSingleEntry();
    await hub.attachments.dropPaths(surface, ['/fixture/one.txt']);
    await expect.poll(async () => (await hub.attachments.inventory(surface)).items.length).toBe(1);
    await hub.draft(surface, '/status');
    await hub.submit(surface);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.length))
      .toBe(surface === 'runner' ? 1 : 2);
    if (surface === 'single-entry') await hub.selectSingleEntry();
    expect((await hub.attachments.inventory(surface)).items.map(item => item.path)).toEqual(['/fixture/one.txt']);
    expect(await requests(page)).toEqual([]);
  }
});

test('Runner delivers staged attachments after an unrelated setting changes', async ({ page }) => {
  await ready(page);
  await drop(page, ['/fixture/one.txt']);
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  await page.evaluate(() => window.__nativeFixture.pauseWrites());
  await send(page, '/status');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.length)).toBe(1);
  await send(page, 'Instruction across a model change');
  await expect(page.locator('textarea[data-instruction]')).toHaveValue('');
  await page.evaluate(async () => {
    const f = window.__nativeFixture, s = f.sessions.get('pty-1');
    s.feature.config.current.model = { id: 'm2', reasoning_effort: 'high' };
    Object.assign(s.control.results[0], { state: 'accepted', phase: 'completed' });
    await f.publish('pty-1');
    f.resumeWrites();
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.map(item => item.instruction)))
    .toEqual(['Instruction across a model change']);
  await expect(quickField(page, 'Model')).toHaveText('m2');
});

test('background composer helpers preserve text edits and isolate attachment owners', async ({ page }) => {
  await ready(page);
  const hub = actions(page), attachments = hub.attachments;
  const input = page.locator('textarea[data-instruction]');
  const runner = await hub.activeRunner();
  await hub.draft('runner', 'left middle right');
  await input.evaluate(node => node.setSelectionRange(5, 11));
  expect(await attachments.pasteText('runner', '한글\r\n🌍')).toEqual({ cancelled: false, inserted: true });
  await expect(input).toHaveValue('left 한글\n🌍 right');
  expect(await input.evaluate(node => [node.selectionStart, node.selectionEnd])).toEqual([10, 10]);
  expect(await input.evaluate(node => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'keep this text');
    clipboardData.items.add(new File(['fixture'], 'image.png', { type: 'image/png' }));
    return node.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  })).toBe(true);
  expect((await attachments.inventory('runner')).items).toEqual([]);
  await input.evaluate(node => node.addEventListener('paste', event => event.preventDefault(), { once: true }));
  expect(await attachments.pasteText('runner', 'ignored')).toEqual({ cancelled: true, inserted: false });
  await expect(input).toHaveValue('left 한글\n🌍 right');
  await attachments.dropPaths('runner', ['/fixture/one.txt', '/fixture/folder']);
  await expect.poll(async () => (await attachments.inventory('runner')).items.map(item => item.path))
    .toEqual(['/fixture/one.txt', '/fixture/folder']);
  await attachments.remove('runner', 0);
  const second = await hub.addRunner();
  expect((await attachments.inventory('runner')).items).toEqual([]);
  await hub.selectSingleEntry();
  await hub.draft('single-entry', '');
  await paste(page, 'single-entry');
  await expect.poll(async () => (await attachments.inventory('single-entry')).items[0]?.thumbnail?.width).toBe(1);
  await hub.selectRunner(runner);
  expect((await attachments.inventory('runner')).items.map(item => item.path)).toEqual(['/fixture/folder']);
  await expect(input).toHaveValue('left 한글\n🌍 right');
  await hub.selectRunner(second);
  expect((await attachments.inventory('runner')).items).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.clipboardReads)).toEqual([]);
});

for (const outcome of ['unknown', 'rejected']) test(`IssueRun preserves draft ownership on ${outcome}`, async ({ page }) => {
  await ready(page, { workMode: outcome });
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  await paste(page);
  const input = page.locator('textarea[data-instruction]');
  const draft = 'Original IssueRun draft\nWith an image';
  await input.fill(draft); await input.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
  await expect(input).toBeEditable();
  await expect(input).toHaveValue(outcome === 'rejected' ? draft : '');
  if (outcome === 'rejected') {
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    expect(await requests(page)).toHaveLength(1);
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
    return;
  }
  await input.fill('New draft before late matching start');
  await drop(page, ['/fixture/next.txt']);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').feature.mode = 'started'; });
  await page.locator('.runner-row .nav-row').first().click();
  await expect(input).toHaveValue('New draft before late matching start');
  await expect(page.locator('.attachment-chip .attachment-open')).toHaveAttribute('title', '/fixture/next.txt');
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
});

test('IssueRun confirmed start retires image and permits a new draft without terminal input modes', async ({ page }) => {
  await ready(page);
  await chooseQuick(page, 'Run Mode', 'Issue Run');
  const input = page.locator('textarea[data-instruction]');
  await paste(page);
  await input.fill('Investigate the elapsed timer\nPreserve the paused work.');
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', '\x1b[?9001l\x1b[?2004l'));
  await expect(input).toBeEnabled();
  await input.fill('Independent next draft');
  await expect(input).toHaveValue('Independent next draft');
  await expect(input).toBeEnabled();
  await paste(page);
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await page.locator('.runner-row .nav-row').first().click();
  await expect(input).toHaveValue('Independent next draft');
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  expect(await page.evaluate(() => [...window.__nativeFixture.sessions.values()].flatMap(s => s.feature.requests)
    .filter(r => r.operation === 'work.submit').length)).toBe(1);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets.length)).toBe(1);
});

for (const kind of ['image', 'file', 'mixed']) for (const single of [false, true]) test(`attachment wheel regions ${single ? 'Single Entry' : 'Runner'} ${kind}`, async ({ page }) => {
  if (kind === 'image') await page.setViewportSize({ width: 800, height: 800 });
  await ready(page);
  if (single) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  if (kind !== 'image') await drop(page, Array.from({ length: 80 }, (_, i) => `/fixture/scroll-${i}.txt`));
  if (kind !== 'file') for (let i = 0; i < (kind === 'image' ? 16 : 2); i++)
    await paste(page, single ? 'single-entry' : 'runner');
  const input = page.locator('textarea[data-instruction]');
  await input.fill('editable line\n'.repeat(100));
  await expect.poll(() => page.locator('.attachment-composer').evaluate(n => n.scrollHeight - n.clientHeight)).toBeLessThanOrEqual(1);
  await input.evaluate(n => { n.scrollTop = 0; });
  await input.hover(); await page.mouse.wheel(0, 240);
  await expect.poll(() => input.evaluate(n => n.scrollTop)).toBeGreaterThan(100);
  const references = page.locator('.composer-reference-content');
  if (kind === 'mixed') {
    await expect(references.locator(':scope > :not(.pending-attachments), .attachment-chip > :not(.attachment-tile)')).toHaveCount(0);
    expect(await references.locator('.attachment-chip').evaluateAll(chips => chips.every(chip =>
      chip.offsetHeight === chip.firstElementChild.offsetHeight && chip.offsetWidth === 112))).toBe(true);
  }
  await references.evaluate(n => { n.scrollTop = 0; });
  await references.hover(); await page.mouse.wheel(0, 240);
  await expect.poll(() => references.evaluate(n => n.scrollTop)).toBeGreaterThan(100);
  expect(await page.locator('.composer-area').evaluate(n => n.scrollTop)).toBe(0);
  const before = await page.locator('.attachment-chip').count();
  await page.locator('.attachment-tile').first().hover();
  await page.locator('.attachment-remove').first().click();
  await expect(page.locator('.attachment-chip')).toHaveCount(before - 1);
});

test('instruction focus has no outline in either shared composer', async ({ page }, info) => {
  await ready(page);
  for (const label of ['Runner instructions', 'Single Entry instructions']) {
    if (label.startsWith('Single')) await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
    const input = page.getByRole('textbox', { name: label, exact: true });
    await input.click();
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS('outline-style', 'none');
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS('outline-style', 'none');
    await input.fill('editable'); await input.press('Shift+Enter');
    await expect(input).toHaveValue('editable\n');
    await input.press('ControlOrMeta+A'); await input.press('Backspace');
    await expect(input).toHaveValue('');
    await info.attach(label, { body: await page.screenshot(), contentType: 'image/png' });
  }
  const settings = appTrigger(page, 'settings');
  await settings.focus(); await expect(settings).toHaveCSS('outline-style', 'solid');
});

test('composer attachments stage repeated drop/paste edits without reference mutations', async ({ page }, info) => {
  await ready(page);
  await expect(page.locator('.image-gallery')).toHaveCount(0);
  await expect(page.locator('.attachments, .composer-actions')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send instruction', exact: true })).toHaveCount(0);
  await drop(page, ['/fixture/image.png']);
  await drop(page, ['/fixture/folder']);
  await paste(page);
  await expect(page.locator('.attachment-chip')).toHaveCount(3);
  await expect(page.locator('.attachment-chip img')).toBeVisible();
  await expect(page.getByRole('button', { name: /Move attachment/ })).toHaveCount(0);
  await expect(page.locator('.attachment-open > span')).toHaveText(['image.png', 'folder', 'Clipboard image 3']);
  await expect(page.locator('.attachment-chip [role=status]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Remove attachment /fixture/image.png', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.attachment-chip')).toHaveCount(2);
  await page.locator('.attachment-composer').evaluate(element => {
    const r = element.getBoundingClientRect(); const position = { x: (r.x + 20) * devicePixelRatio, y: (r.y + 20) * devicePixelRatio };
    window.__nativeFixture.nativeEvent('tauri://drag-enter', { paths: ['/drop/folder'], position });
  });
  await expect(page.locator('.attachment-drop-active')).toBeVisible();
  await page.evaluate(() => window.__nativeFixture.nativeEvent('tauri://drag-over', { position: { x: -1, y: -1 } }));
  await expect(page.locator('.attachment-drop-active')).toHaveCount(0);
  await page.locator('.attachment-composer').evaluate(element => {
    const r = element.getBoundingClientRect();
    window.__nativeFixture.nativeEvent('tauri://drag-over', {
      position: { x: (r.x + 20) * devicePixelRatio, y: (r.y + 20) * devicePixelRatio } });
  });
  await expect(page.locator('.attachment-drop-active')).toBeVisible();
  await page.evaluate(() => window.__nativeFixture.nativeEvent('tauri://drag-leave', {}));
  await expect(page.locator('.attachment-drop-active')).toHaveCount(0);
  await page.locator('.attachment-composer').evaluate(element => {
    const r = element.getBoundingClientRect();
    window.__nativeFixture.nativeEvent('tauri://drag-enter', { paths: ['/drop/folder'],
      position: { x: (r.x + 20) * devicePixelRatio, y: (r.y + 20) * devicePixelRatio } });
  });
  await expect(page.locator('.attachment-drop-active')).toBeVisible();
  await info.attach('highlighted-composer', { body: await page.screenshot(), contentType: 'image/png' });
  await drop(page, ['/drop/folder']);
  await expect(page.locator('.attachment-chip')).toHaveCount(3);
  await expect(page.locator('.attachment-drop-active')).toHaveCount(0);
  await page.evaluate(() => window.__nativeFixture.drop(['/outside']));
  await expect(page.locator('.attachment-chip')).toHaveCount(3);
  expect(await requests(page)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.staged)).toEqual([]);
  await expect(page.locator('.runner-references')).toHaveCount(0);
});

test('composer attachments submit only remaining paths and frozen paste bytes to exact Runner', async ({ page }) => {
  await ready(page);
  const composer = page.locator('.runner-composer');
  await expect(composer).toBeVisible();
  await expect(composer.getByRole('button', { name: 'Send (Enter)' })).toBeVisible();
  await drop(page, ['/fixture/image.png']);
  await paste(page);
  await drop(page, ['/fixture/dropped.txt']);
  await expect(composer.locator('.attachment-open > span')).toHaveText(['image.png', 'Clipboard image 2', 'dropped.txt']);
  await actions(page).attachments.remove('runner', 0);
  await expect(composer.locator('.attachment-open > span')).toHaveText(['Clipboard image 2', 'dropped.txt']);
  await page.evaluate(() => window.__nativeFixture.missingImage(true));
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    window.__submissionBitmapReads = 0;
    window.createImageBitmap = (...args) => { window.__submissionBitmapReads++; return decode(...args); };
  });
  await send(page);
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  const result = await page.evaluate(() => ({ staged: window.__nativeFixture.staged, reads: window.__nativeFixture.clipboardReads,
    bitmapReads: window.__submissionBitmapReads,
    refs: window.__nativeFixture.referenceRequests.filter(r => r.request.operation === 'references.register'),
    deliveries: window.__nativeFixture.deliveredSets }));
  expect(result.staged[0].png).toEqual(png); expect(result.reads).toEqual([]);
  expect(result.bitmapReads).toBe(0);
  expect(result.refs.map(r => [r.id, r.request.path])).toEqual([['pty-1', result.staged[0].path], ['pty-1', '/fixture/dropped.txt']]);
  expect(result.deliveries).toHaveLength(1); expect(result.deliveries[0].ids).toHaveLength(2);
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toHaveValue('');
});

test('composer attachments Single Entry retains preallocation selection independent of Runner tab', async ({ page }) => {
  await ready(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.dragListeners().length)).toBe(4);
  const previousListeners = await page.evaluate(() => window.__nativeFixture.dragListeners());
  await drop(page, ['/fixture/folder']);
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await chooseQuick(page, 'Run Mode', 'Task Run');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.dragListeners().length)).toBe(4);
  expect(await page.evaluate(ids => window.__nativeFixture.dragListeners().filter(id => ids.includes(id)), previousListeners)).toEqual(previousListeners);
  await drop(page, ['/fixture/image.png']); await paste(page, 'single-entry');
  expect(await requests(page)).toEqual([]);
  const hub = actions(page);
  await hub.draft('single-entry', 'allocate attachments once');
  await hub.submit('single-entry');
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .some(session => session.feature.work?.started_event_id > 0))).toBe(true);
  const sent = await requests(page);
  expect(sent.filter(r => r.request.operation === 'references.register').map(r => r.id)).toEqual(['pty-2', 'pty-2']);
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
  await expect(page.locator('.attachment-open > span')).toHaveText('folder');
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
});

for (const fault of ['admissionFailure', 'unknownAdmission', 'staging', 'unsupported']) {
  test('composer attachments retain selection and block work on ' + fault, async ({ page }) => {
    await ready(page, { [fault]: true });
    if (fault === 'staging' || fault === 'unsupported') {
      await paste(page);
      const origin = await page.locator('.xterm-rows').innerText();
      const id = origin.match(/pty-\d+/)[0];
      await page.evaluate(({ fault, id }) => { const f = window.__nativeFixture;
        if (fault === 'staging') f.stageFailure(true); else f.sessions.get(id).control.clipboardStaging = false;
        return f.publish(id);
      }, { fault, id });
    } else await drop(page, ['/fixture/image.png']);
    await send(page, 'retain original draft');
    const input = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
    await expect(input).toBeEditable();
    await expect(input).toHaveValue('retain original draft');
    await expect(page.locator('.attachment-chip')).toHaveCount(1);
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
    const before = await requests(page);
    if (fault === 'unknownAdmission') {
      await input.press('Control+z');
      await input.press('Enter');
      expect(await requests(page)).toEqual(before);
    }
  });
}

test('composer attachments partial rejection retains both tiles and retries only that path', async ({ page }) => {
  await ready(page, { auto: false });
  await drop(page, ['/fixture/image.png']);
  await drop(page, ['/fixture/folder']); await send(page);
  await expect.poll(async () => (await requests(page)).length).toBe(1);
  await page.evaluate(() => { const f = window.__nativeFixture, r = f.referenceRequests.find(r => r.request.operation === 'references.register'); f.finishReference(r.id, r.requestId); });
  await expect.poll(async () => (await requests(page)).length).toBe(2);
  await page.evaluate(() => {
    const f = window.__nativeFixture;
    const r = f.referenceRequests.filter(r => r.request.operation === 'references.register')[1];
    Object.assign(f.sessions.get(r.id).control.references.results.find(item => item.id === r.requestId),
      { detail: 'Folder unavailable', diagnostic: 'Check the source path' });
    f.finishReference(r.id, r.requestId, 'rejected');
  });
  await expect(page.locator('.runner-output-diagnostic')).toContainText('REFERENCE_REJECTED · Folder unavailable · Check the source path');
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  await expect(page.locator('.attachment-name')).toHaveText(['image.png', 'folder']);
  await expect(page.locator('.attachment-chip > :not(.attachment-tile)')).toHaveCount(0);
  await expect(page.locator('.composer-reference-content button:not(.attachment-open, .attachment-remove)')).toHaveCount(0);
  await send(page, 'corrected');
  await expect.poll(async () => (await requests(page)).map(r => r.request.path))
    .toEqual(['/fixture/image.png', '/fixture/folder', '/fixture/folder']);
  await page.evaluate(() => {
    const f = window.__nativeFixture, r = f.referenceRequests.at(-1);
    f.finishReference(r.id, r.requestId);
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([
    { id: 'pty-1', instruction: 'corrected', ids: ['1'.padStart(32, '0'), '2'.padStart(32, '0')] },
  ]);
});

test('queued attachment registration still expires at the ordinary completion deadline', async ({ page }) => {
  await page.clock.install();
  await ready(page, { auto: false });
  await drop(page, ['/fixture/image.png']);
  await send(page);
  await expect.poll(async () => (await requests(page)).length).toBe(1);
  await page.clock.fastForward(66_000);
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Attachment registration did not complete');
  expect(await requests(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

test('submission waits for each authenticated receipt without losing the next file', async ({ page }) => {
  await ready(page, { auto: false });
  await drop(page, ['/fixture/한 글.txt', '/fixture/image.png']);
  expect(await requests(page)).toEqual([]);
  await send(page);
  for (let index = 0; index < 2; index++) {
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
    await expect.poll(async () => (await requests(page)).length).toBe(index + 1);
    await page.evaluate(({ id, requestId }) => window.__nativeFixture.finishReference(id, requestId, 'registered'),
      (await requests(page))[index]);
  }
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.map(d => d.ids)))
    .toEqual([['1'.padStart(32, '0'), '2'.padStart(32, '0')]]);
  expect(await requests(page)).toHaveLength(2);
});

for (const outcome of ['registered', 'cancelled', 'failure', 'disconnected']) {
  test('pending image detail outlives the completion timeout and settles on ' + outcome, async ({ page }) => {
    await page.clock.install();
    await ready(page, { auto: false });
    await drop(page, ['/fixture/image.png']);
    await send(page);
    await expect.poll(async () => (await requests(page)).length).toBe(1);
    const [registration] = await requests(page);
    const finish = (state) => page.evaluate(({ id, requestId, state }) => {
      const fixture = window.__nativeFixture;
      if (state === 'disconnected') {
        fixture.sessions.get(id).control.state = 'disconnected';
        return fixture.publish(id);
      }
      if (state === 'cancelled') {
        const receipt = fixture.sessions.get(id).control.references.results.find(item => item.id === requestId);
        Object.assign(receipt, { state: 'rejected', code: 'REFERENCE_SELECTION_CANCELLED' });
        return fixture.publish(id);
      }
      fixture.finishReference(id, requestId, state);
    }, { ...registration, state });
    const lease = () => mountedRunner(testBrowser(page, expect), 'submission-state', registration.id);
    await expect.poll(lease).toMatchObject({ attachmentLocked: true });
    await finish('pending-interaction');
    const input = page.locator('.runner-composer textarea');
    const unsent = page.locator('.runner-output-diagnostic').filter({ hasText: 'Instruction not sent' });
    await page.clock.fastForward(66_000);
    await expect.poll(lease).toMatchObject({ attachmentLocked: true });
    await expect(unsent).toHaveCount(0);
    expect(await requests(page)).toEqual([registration]);
    expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
    if (outcome === 'registered' || outcome === 'cancelled') {
      if (outcome === 'registered') await input.fill('1');
      await input.press(outcome === 'registered' ? 'Enter' : 'Escape');
      await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.map(({ id, bytes }) =>
        [id, new TextDecoder().decode(Uint8Array.from(bytes))]))).toEqual(
        [[registration.id, outcome === 'registered' ? '\x1b[0;0;49;1;0;1_' : '\x1b[27;0;27;1;0;1_']]);
    }
    await finish(outcome);
    const deliveries = () => page.evaluate(() => window.__nativeFixture.deliveredSets
      .map(item => [item.instruction, item.ids.length]));
    if (outcome === 'registered') {
      await expect.poll(deliveries).toEqual([['submit final attachments', 1]]);
    } else {
      await expect(unsent).toContainText('Attachment registration did not complete');
      if (outcome === 'cancelled') await expect(page.locator('.attachment-chip')).toHaveCount(0);
      expect(await deliveries()).toEqual([]);
    }
    expect(await requests(page)).toEqual([registration]);
  });
}

test('composer waits for full video registration before delivering the original instruction with mixed attachments', async ({ page }) => {
  await ready(page, { auto: false });
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-1').control.references.mediaCapability = {
      version: 2, operations: ['references.register'], media_selections: ['full', 'interactive'],
    };
    await fixture.publish('pty-1');
  });
  await drop(page, ['/fixture/video.mp4', '/fixture/source.ts', '/fixture/folder.mp4/']);
  await expect(page.locator('.attachment-chip select')).toHaveCount(0);
  await send(page);
  await expect.poll(async () => (await requests(page)).map(item => item.request)).toEqual([
    { operation: 'references.register', path: '/fixture/video.mp4', media_selection: 'full' },
  ]);
  const finish = (index, state) => page.evaluate(({ index, state }) => {
    const fixture = window.__nativeFixture;
    const item = fixture.referenceRequests.filter(item => item.request.operation === 'references.register')[index];
    fixture.finishReference(item.id, item.requestId, state);
  }, { index, state });
  await expect(page.getByRole('button', { name: 'Continue attachment in Runner' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
  expect(await requests(page)).toHaveLength(1);
  await finish(0, 'registered');
  await expect.poll(async () => (await requests(page)).length).toBe(2);
  expect((await requests(page))[1].request).toEqual({ operation: 'references.register', path: '/fixture/source.ts' });
  await finish(1, 'registered');
  await expect.poll(async () => (await requests(page)).length).toBe(3);
  expect((await requests(page))[2].request).toEqual({ operation: 'references.register', path: '/fixture/folder.mp4/' });
  await finish(2, 'registered');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets
    .map(item => [item.instruction, item.ids.length]))).toEqual([['submit final attachments', 3]]);
});

test('rejected full-media attachment never retries as an ordinary file or delivers the draft', async ({ page }) => {
  await ready(page, { auto: false });
  await drop(page, ['/fixture/video.mp4']);
  await send(page);
  await expect.poll(async () => (await requests(page)).map(item => item.request)).toEqual([
    { operation: 'references.register', path: '/fixture/video.mp4', media_selection: 'full' },
  ]);
  await page.evaluate(() => {
    const f = window.__nativeFixture;
    const item = f.referenceRequests.find(item => item.request.operation === 'references.register');
    f.finishReference(item.id, item.requestId, 'rejected');
  });
  await expect(page.locator('.runner-output-diagnostic')).toContainText('REFERENCE_REJECTED');
  await expect(page.locator('.attachment-name')).toHaveText('video.mp4');
  await expect(page.locator('.attachment-chip > :not(.attachment-tile)')).toHaveCount(0);
  expect(await requests(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.__nativeFixture.deliveredSets)).toEqual([]);
});

for (const surface of ['runner', 'single-entry']) test(`composer Paste and Send in ${surface}`, async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let reads = 0;
    native.invoke = async (command, args) => {
      if (command !== 'plugin:clipboard-manager|read_text') return invoke(command, args);
      if (++reads === 1) throw new Error('clipboard unavailable');
      return reads === 2 ? 'one\r\ntwo' : '!';
    };
  });
  if (surface === 'single-entry') await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const input = page.locator('textarea[data-instruction]');
  const pasteButton = page.getByRole('button', { name: 'Paste (Ctrl+V)', exact: true });
  await input.fill('start replace end');
  await input.evaluate(node => node.setSelectionRange(6, 13));
  await pasteButton.click();
  await expect(page.locator(surface === 'runner' ? '.runner-output-diagnostic' : '.hub-activity').filter({ hasText: 'Could not read clipboard text.' })).toBeVisible();
  await expect(input).toHaveValue('start replace end');
  await pasteButton.click();
  await expect(input).toHaveValue('start one\ntwo end');
  await expect(page.locator('.composer-reference-content p')).toHaveCount(0);
  await input.press('Control+z');
  await expect(input).toHaveValue('start replace end');
  await input.press('Control+y');
  await expect(input).toHaveValue('start one\ntwo end');
  await input.evaluate(node => node.setSelectionRange(13, 13));
  await pasteButton.click();
  await expect(input).toHaveValue('start one\ntwo! end');
  await paste(page, surface);
  await expect(page.locator('.attachment-chip img')).toBeVisible();
  await page.getByRole('button', { name: 'Send (Enter)', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.deliveredSets.map(set => set.ids.length))).toEqual([1]);
  const submissions = await page.evaluate(() => [...window.__nativeFixture.sessions.values()]
    .flatMap(session => session.feature.requests).filter(request => request.operation === 'work.submit'));
  expect(submissions.map(request => request.instruction)).toEqual(['start one\ntwo! end']);
});

test('composer attachments keyboard paste preserves text and captures image before clipboard changes', async ({ page, context }) => {
  await ready(page); await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const input = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
  await page.evaluate(() => navigator.clipboard.writeText('ordinary pasted text'));
  await input.focus(); await page.keyboard.press('Control+v'); await expect(input).toHaveValue('ordinary pasted text');
  await page.evaluate(bytes => navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }) })]), png);
  await input.focus(); await page.keyboard.press('Control+v');
  await expect(page.locator('.attachment-chip img')).toBeVisible();
  await page.evaluate(() => navigator.clipboard.writeText('clipboard changed'));
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.sessions.values()].map(s => s.feature.work).filter(Boolean)), { timeout: 35000 }).toEqual(expect.arrayContaining([expect.objectContaining({ started_event_id: expect.any(Number), work_id: expect.any(Object) })]));
  expect(await page.evaluate(() => window.__nativeFixture.staged.length)).toBe(1);
});
