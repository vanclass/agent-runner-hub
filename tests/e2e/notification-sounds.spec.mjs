
import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { appItem, openAppEntry } from './application-menu.mjs';
import { bundledSoundNames, fixtureWav } from '../fixtures/notification-audio.mjs';

const preferenceKey = 'agent-runner-hub.preferences.v1';
const fixtures = ['First.wav', 'Second.wav', 'Third.wav'];
const categories = ['userRequest', 'workCompleted', 'workInterrupted'];
const existingPreferences = { version: 1, language: 'en', theme: 'light', singleEntry: {}, confirmRunnerRemoval: true };

const openSettings = page => openAppEntry(page, 'settings', 'notification-sounds');
const starts = page => page.evaluate(() => window.audioCalls.filter(call => call.type === 'start').map(call => call.duration));
const selections = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)).notificationSounds, preferenceKey);

function installSoundTransport(page) {
  return page.evaluate(({ names, audio }) => {
    const native = window.__TAURI_INTERNALS__;
    const invoke = native.invoke;
    window.soundFiles = [...names];
    window.folderCalls = 0;
    native.invoke = async (command, args, options) => {
      if (command === 'list_notification_sounds') return [...window.soundFiles];
      if (command === 'open_notification_sound_folder') { ++window.folderCalls; return; }
      if (command === 'read_notification_sound') {
        if (args.name === 'Broken.wav') return new ArrayBuffer(8);
        return Uint8Array.from(audio[names.indexOf(args.name)] ?? audio[0]).buffer;
      }
      return invoke(command, args, options);
    };
  }, { names: fixtures, audio: fixtures.map((_, index) => [...fixtureWav(800 * (index + 1))]) });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ key, existingPreferences }) => {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(existingPreferences));
    window.audioCalls = [];
    const prototype = AudioBufferSourceNode.prototype;
    const start = prototype.start;
    const stop = prototype.stop;
    prototype.start = function (...args) {
      // Keep sources active until the player stops them, without using the physical audio device as evidence.
      const muted = this.context.createGain();
      muted.gain.value = 0;
      this.disconnect();
      this.connect(muted).connect(this.context.destination);
      this.loop = true;
      start.apply(this, args);
      window.audioCalls.push({ type: 'start', duration: this.buffer.duration });
    };
    prototype.stop = function (...args) {
      stop.apply(this, args);
      window.audioCalls.push({ type: 'stop' });
    };
  }, { key: preferenceKey, existingPreferences });
  // The Hub subscribes to native events even when the popup preference is off.
  await page.goto('/tests/fixtures/hub.html?drag');
  await page.locator('.application-menu').waitFor();
});

test('browser notification sound selector lists the bundled inventory and starts Silent', async ({ page }) => {
  await page.evaluate(() => { window.isTauri = false; });
  await openSettings(page);
  for (const category of categories) await expect(appItem(page, category)).toContainText('Silent');
  await appItem(page, 'userRequest').click();
  const list = page.getByRole('listbox');
  const names = (await bundledSoundNames()).sort((a, b) => a.localeCompare(b));
  await expect(list).toHaveAttribute('aria-busy', 'false');
  await expect(list.getByRole('option')).toHaveText(['Silent', ...names]);
  await expect(list.getByRole('option', { selected: true })).toHaveText('Silent');
  expect(await starts(page)).toEqual([]);
  expect(await selections(page)).toBeUndefined();
});

test('notification sound previews switch, replay and stop without saving on dismissal', async ({ page }) => {
  await installSoundTransport(page);
  await openSettings(page);
  expect(await selections(page)).toBeUndefined();

  await appItem(page, 'userRequest').click();
  const dialog = page.getByRole('dialog', { name: 'User Request Sound' });
  const list = dialog.getByRole('listbox');
  await expect(list.getByRole('option', { selected: true })).toHaveText('Silent');
  await expect.poll(() => starts(page)).toEqual([]);

  const counts = async () => page.evaluate(() => window.audioCalls.map(call => call.type));
  await list.getByRole('option', { name: fixtures[0] }).click();
  await expect.poll(counts).toEqual(['start']);
  await list.getByRole('option', { name: fixtures[0] }).click();
  await expect.poll(counts).toEqual(['start', 'stop', 'start']);
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('option', { selected: true })).toHaveText(fixtures[1]);
  await expect.poll(counts).toEqual(['start', 'stop', 'start', 'stop', 'start']);
  await page.keyboard.press('ArrowDown');
  await expect(list.getByRole('option', { selected: true })).toHaveText(fixtures[2]);
  await expect.poll(() => starts(page).then(values => new Set(values).size)).toBe(3);

  await list.getByRole('option', { name: 'Silent' }).click();
  await expect.poll(counts).toEqual(['start', 'stop', 'start', 'stop', 'start', 'stop', 'start', 'stop']);
  await page.keyboard.press('ArrowDown');
  await expect.poll(counts).toHaveLength(9);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect.poll(counts).toHaveLength(10);
  await expect(appItem(page, 'userRequest')).toBeFocused();
  expect(await selections(page)).toBeUndefined();
});

for (const navigation of ['hover', 'click']) {
  test(`notification sound selector survives pointer exit from ${navigation} navigation`, async ({ page }) => {
    await installSoundTransport(page);
    await page.locator('[data-menu-trigger="settings"]').click();
    const branch = appItem(page, 'notification-sounds');
    if (navigation === 'hover') await branch.hover();
    else await branch.click();
    const category = appItem(page, 'userRequest');
    await category.click();
    const dialog = page.getByRole('dialog', { name: 'User Request Sound' });
    await dialog.getByRole('option', { name: fixtures[0] }).click();
    await expect.poll(() => starts(page)).toHaveLength(1);
    await page.clock.install();

    const nav = page.locator('.application-menu');
    await nav.evaluate(element => {
      element.addEventListener('pointerleave', event => {
        if (event.isTrusted && event.pointerType === 'mouse') element.dataset.mouseLeft = 'true';
      });
    });
    await page.mouse.move(-1, 0);
    await expect(nav).toHaveAttribute('data-mouse-left', 'true');
    await page.clock.runFor(250);
    await expect(dialog.getByRole('listbox')).toBeFocused();
    expect(await page.evaluate(() => window.audioCalls.map(call => call.type))).toEqual(['start']);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(category).toBeFocused();
    expect(await selections(page)).toBeUndefined();
  });
}

test('notification dispatch isolates delivery settings and errors', async ({ page }) => {
  await page.goto('/');
  const calls = await page.evaluate(async () => {
    const { createNotificationDispatcher } = await import('/src/hub/notificationDispatch.ts');
    const calls = [];
    let show = false, selected = null, failPopup = false, failSound = false;
    const dispatch = createNotificationDispatcher(() => {
      if (!show) return;
      calls.push('popup');
      if (failPopup) throw new Error('fixture window failure');
    }, () => ({ projectCompleted: selected }), async sound => {
      calls.push(sound);
      if (failSound) throw new Error('fixture playback failure');
      return true;
    });
    const event = { popup: {}, sound: 'projectCompleted' };
    const observed = [];
    const deliver = () => { dispatch(event); observed.push(calls.splice(0)); };
    deliver();
    show = true; deliver();
    selected = 'chime.wav'; show = false; deliver();
    show = true; deliver();
    failPopup = true; deliver();
    failSound = true; failPopup = false; deliver();
    return observed;
  });
  expect(calls).toEqual([[], ['popup'], ['chime.wav'], ...Array(3).fill(['popup', 'chime.wav'])]);
});

test('notification sound discovery, fixed geometry and category persistence through Settings', async ({ page }) => {
  await installSoundTransport(page);
  await openSettings(page);
  const toggle = appItem(page, 'notification-sounds-enabled');
  await expect(toggle).toHaveRole('menuitemcheckbox');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(toggle).toHaveText('✓Notification SoundsEnabled');
  expect(await toggle.evaluate(row => row.closest('[role=menu]').querySelector('[data-menu-item]') === row)).toBe(true);
  await toggle.click();
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(toggle).toContainText('Disabled');
  const saved = await selections(page);
  const rows = page.locator(categories.map(id => `[data-menu-item="${id}"]`).join(', '));
  await expect(rows).toHaveText(['User RequestSilent', 'Work CompletedSilent', 'Work InterruptedSilent']);
  const projectRows = ['projectRequest', 'projectCompleted', 'projectFailed'];
  await expect(page.locator(projectRows.map(id => `[data-menu-item="${id}"]`).join(', ')))
    .toHaveText(['User RequestSilent', 'Work CompletedSilent', 'Work FailedSilent']);
  const positions = () => Promise.all(categories.map(category => appItem(page, category).boundingBox()));
  const originalRows = await positions();
  await appItem(page, 'open-sound-folder').click();
  expect(await page.evaluate(() => window.folderCalls)).toBe(1);

  await appItem(page, 'workCompleted').click();
  const dialog = page.locator('.notification-sound-selector[open]');
  const list = dialog.getByRole('listbox');
  await expect(dialog.getByRole('heading')).toHaveText('Work Completed Sound');
  await expect(list.getByRole('option')).toHaveCount(4);
  const dimensions = () => dialog.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    const list = element.querySelector('[role=listbox]');
    return { width: bounds.width, height: bounds.height, padding: getComputedStyle(element).padding,
      centered: Math.abs(bounds.x + bounds.width / 2 - innerWidth / 2) < 1
        && Math.abs(bounds.y + bounds.height / 2 - innerHeight / 2) < 1,
      listHeight: list.clientHeight + 2, rowHeight: list.firstElementChild.getBoundingClientRect().height,
      outerScroll: element.scrollHeight > element.clientHeight, listScroll: list.scrollHeight > list.clientHeight };
  });
  const geometry = { width: 400, height: 360, padding: '16px', centered: true, listHeight: 240,
    rowHeight: 36, outerScroll: false, listScroll: false };
  expect(await dimensions()).toEqual(geometry);
  expect(await positions()).toEqual(originalRows);
  await list.getByRole('option', { name: 'Silent' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(await positions()).toEqual(originalRows);
  expect(await selections(page)).toEqual(saved);

  await page.evaluate(() => window.soundFiles.push('My chime.WAV', 'Broken.wav',
    ...Array.from({ length: 12 }, (_, index) => 'Extra ' + index + '.wav')));
  await page.setViewportSize({ width: 560, height: 440 });
  await appItem(page, 'workCompleted').click();
  await expect(list.getByRole('option', { name: 'My chime.WAV' })).toBeVisible();
  expect(await dimensions()).toEqual({ ...geometry, listScroll: true });
  await list.getByRole('option', { name: 'Broken.wav' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Preview unavailable');
  await list.getByRole('option', { name: 'My chime.WAV' }).click();
  await expect.poll(() => starts(page)).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Select' }).click();
  await expect(dialog).toHaveCount(0);

  await appItem(page, 'workInterrupted').click();
  await list.getByRole('option', { name: 'Silent' }).click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect(list.getByRole('option', { selected: true })).toHaveText('Silent');
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(await selections(page)).toEqual({ workCompleted: 'My chime.WAV', workInterrupted: null,
    workloadCompleted: null, workloadFailed: null, projectRequest: null, projectCompleted: null, projectFailed: null });

  const previews = (await starts(page)).length;
  await appItem(page, 'projectCompleted').click();
  await list.getByRole('option', { name: 'Second.wav' }).click();
  await expect.poll(() => starts(page)).toHaveLength(previews + 1);
  await dialog.getByRole('button', { name: 'Select' }).click();

  await appItem(page, 'workCompleted').click();
  await list.getByRole('option', { name: 'Silent' }).click();
  await page.mouse.click(10, 10);
  await expect(dialog).toHaveCount(0);
  expect(await selections(page)).toMatchObject({ workCompleted: 'My chime.WAV', workInterrupted: null });

  await page.reload();
  await openSettings(page);
  await expect(appItem(page, 'userRequest')).toContainText('Silent');
  await expect(appItem(page, 'workCompleted')).toContainText('My chime.WAV');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(appItem(page, 'projectCompleted')).toContainText('Second.wav');
  await expect(appItem(page, 'workInterrupted')).toContainText('Silent');
});

test('Korean notification rows keep labels and sound filenames on one line', async ({ page }) => {
  const filename = 'An unusually long notification sound filename that needs truncation.wav';
  await page.setViewportSize({ width: 420, height: 600 });
  await page.evaluate(({ key, filename }) => {
    const preferences = JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify({ ...preferences, language: 'ko', notificationSounds: { userRequest: filename } }));
  }, { key: preferenceKey, filename });
  await page.reload();
  await openSettings(page);

  const toggle = appItem(page, 'notification-sounds-enabled');
  await expect(toggle).toHaveAccessibleName('알림음');
  await expect(toggle.locator('.menu-value')).toHaveText('사용');
  await toggle.click();
  await expect(toggle.locator('.menu-value')).toHaveText('사용 안 함');
  expect(await selections(page)).toMatchObject({ userRequest: filename, projectRequest: filename });

  for (const [index, label] of ['사용자 요청', '작업 완료', '작업 중단'].entries()) {
    const row = appItem(page, categories[index]);
    const value = row.locator('.menu-value');
    await expect(row).toHaveAccessibleName(label);
    await expect(value).toHaveText(index === 0 ? filename : '무음');
    if (index === 0) await expect(row).toHaveAttribute('title', filename);
    const layout = await row.evaluate(element => {
      const [, label, value] = element.children;
      const rowStyle = getComputedStyle(element);
      const range = document.createRange();
      range.selectNodeContents(value);
      const available = element.clientWidth - parseFloat(rowStyle.paddingLeft) - parseFloat(rowStyle.paddingRight);
      return { height: element.offsetHeight, overflow: element.scrollWidth > element.clientWidth,
        labelWrap: getComputedStyle(label).whiteSpace, valueWrap: getComputedStyle(value).whiteSpace,
        width: value.getBoundingClientRect().width,
        naturalWidth: range.getBoundingClientRect().width, cap: available * 0.45,
        ellipsis: getComputedStyle(value).textOverflow, clipped: value.scrollWidth > value.clientWidth };
    });
    expect(layout).toMatchObject({ height: 34, overflow: false, labelWrap: 'nowrap', valueWrap: 'nowrap',
      ellipsis: 'ellipsis', clipped: index === 0 });
    expect(layout.width).toBeLessThanOrEqual(layout.cap + 0.1);
    if (index > 0) expect(layout.width).toBeCloseTo(layout.naturalWidth);
  }
});

test('notification sound preferences restore independently when fields are missing or invalid', async ({ page }) => {
  const saved = { userRequest: '../invalid.wav', workCompleted: 'Saved chime.MP3' };
  await page.evaluate(({ key, preferences, saved }) => {
    localStorage.setItem(key, JSON.stringify({ ...preferences, notificationSounds: saved }));
  }, { key: preferenceKey, preferences: existingPreferences, saved });
  await page.reload();
  await openSettings(page);
  await expect(appItem(page, 'userRequest')).toContainText('Silent');
  await expect(appItem(page, 'workCompleted')).toContainText('Saved chime.MP3');
  await expect(appItem(page, 'projectCompleted')).toContainText('Saved chime.MP3');
  await expect(appItem(page, 'workInterrupted')).toContainText('Silent');
  expect(await selections(page)).toEqual(saved);
  await appItem(page, 'projectCompleted').click();
  await page.getByRole('option', { name: 'Silent' }).click();
  await page.locator('.notification-sound-selector[open]').getByRole('button', { name: 'Select' }).click();
  await page.reload();
  await openSettings(page);
  await expect(appItem(page, 'projectCompleted')).toContainText('Silent');
  expect(await selections(page)).toMatchObject({ projectCompleted: null, workCompleted: 'Saved chime.MP3' });
});
