import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { appItem, appTrigger, chooseAppPreference, openAppEntry } from './application-menu.mjs';

async function simulateMedia(page, status = 'ready') {
  await page.addInitScript(() => {
    // Playback events are controlled here. Windows WebView2 and the service have separate checks.
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows Hub renderer fixture' });
    const media = HTMLMediaElement.prototype;
    const clocks = new WeakMap();
    const clock = element => {
      if (!clocks.has(element)) clocks.set(element, { time: 6.979, paused: true });
      return clocks.get(element);
    };
    Object.defineProperties(media, {
      currentTime: { get() { return clock(this).time; }, set(value) { clock(this).time = value; } },
      paused: { get() { return clock(this).paused; } },
      readyState: { get() { return 4; } },
      src: { set() { queueMicrotask(() => this.dispatchEvent(new Event('loadeddata'))); } },
    });
    media.play = async function() {
      clock(this).paused = false;
      this.dispatchEvent(new Event('playing'));
    };
    media.pause = function() {
      clock(this).paused = true;
      this.dispatchEvent(new Event('pause'));
    };
    media.load = function() {};
  });
  await page.goto('/tests/fixtures/hub.html');
  await expect(appTrigger(page, 'tools')).toBeVisible();
  await page.evaluate(initialStatus => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.convertFileSrc = key => 'asset-fixture:' + key;
    window.mediaCalls = [];
    bridge.invoke = async (command, args) => {
      if (command !== 'video_editor') return invoke(command, args);
      const { action } = args;
      window.mediaCalls.push(action);
      const reply = (result, extras = {}) => ({ ok: true, result, error: null, response_error: null, cleanup_errors: [], ...extras });
      switch (action.kind) {
      case 'status': return reply({ status: initialStatus });
      case 'install': return reply({ status: 'ready' });
      case 'open': return {
        preview: { assetKey: 'video-fixture.mkv', name: 'clip.mkv' },
        media: reply({ metadata: { start: 6.979, duration: 6.021, sha256: 'a'.repeat(64) },
          range_coordinates: 'absolute_source_pts_seconds', source_range: { start: 7, end: 13 } }),
      };
      case 'save': {
        const attempt = window.mediaCalls.filter(call => call.kind === 'save').length;
        if (attempt === 1) return reply(null, { ok: false, error: { code: 'DESTINATION_EXISTS', phase: 'publish' } });
        return new Promise(resolve => {
          window.finishSave = () => resolve(reply({ published: true, output_path: 'C:/Selected/final.mp4' }, {
            ok: false, response_error: { code: 'RESPONSE_FAILED', phase: 'response' },
            error: { code: 'OPERATION_CLEANUP_FAILED', phase: 'release' },
          }));
        });
      }
      case 'close': return null;
      default: throw Error('Unrecognized fixture command');
      }
    };
  }, status);
}

async function position(video, time) {
  await video.evaluate((element, time) => {
    element.currentTime = time;
    element.dispatchEvent(new Event('timeupdate'));
  }, time);
}

test('Video Editor uses its own timeline, retains source order and preserves a published result with cleanup errors', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await simulateMedia(page);
  const runnerRows = await page.locator('.runner-row').count();

  await appTrigger(page, 'tools').focus();
  await page.keyboard.press('ArrowDown');
  await expect(appItem(page, 'video-editor')).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Video Editor' });
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
  const bounds = await dialog.boundingBox();
  expect(bounds.width).toBeGreaterThan(900);
  expect(bounds.height).toBeGreaterThan(600);
  await dialog.getByRole('button', { name: 'Open video…' }).click();

  const video = dialog.locator('video');
  const segments = dialog.locator('.video-editor-track button');
  const split = dialog.getByRole('button', { name: 'Split at playhead' });
  for (const point of [8, 9, 11, 12]) {
    await position(video, point);
    await split.click();
  }
  await expect(segments).toHaveCount(5);
  await segments.nth(2).click();
  await page.keyboard.press('Delete');
  await expect(segments.nth(2)).toBeFocused();
  await segments.first().click();
  await dialog.getByRole('button', { name: 'Delete segment' }).click();
  await segments.last().click();
  await dialog.getByRole('button', { name: 'Delete segment' }).click();
  await expect(segments).toHaveCount(2);
  await expect(dialog.getByText('Edited duration 00:02.000')).toBeVisible();

  const seek = dialog.getByRole('slider', { name: 'Seek in the edited video' });
  await seek.evaluate(element => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, '0.5');
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBe(8.5);
  await dialog.getByRole('button', { name: 'Play', exact: true }).click();
  await position(video, 9.05);
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBe(11);
  await dialog.getByRole('button', { name: 'Pause', exact: true }).click();

  const save = dialog.getByRole('button', { name: 'Save as MP4…' });
  await save.click();
  await expect(dialog.getByRole('alert')).toContainText('That file already exists');
  await save.click();
  await expect(dialog.getByRole('status')).toContainText('Saving the edited MP4');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Waiting for the current action');
  await page.evaluate(() => window.finishSave());
  await expect(dialog.getByRole('status')).toContainText('Saved to C:/Selected/final.mp4');
  await expect(dialog.getByRole('alert')).toContainText('problem delivering');
  await dialog.getByText('Details', { exact: true }).click();
  await expect(dialog.getByText('OPERATION_CLEANUP_FAILED')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(appTrigger(page, 'tools')).toBeFocused();
  expect(await page.evaluate(() => window.mediaCalls.map(call => call.kind)))
    .toEqual(['status', 'open', 'save', 'save', 'close']);
  expect(await page.evaluate(() => window.mediaCalls.find(call => call.kind === 'save').ranges))
    .toEqual([{ start: 1, end: 2 }, { start: 4, end: 5 }]);
  await expect(page.locator('.runner-row')).toHaveCount(runnerRows);
});

test('compact Tools opens the localized editor and install requires an explicit click', async ({ page }) => {
  // Initialize on the desktop layout, then exercise the compact entry.
  await page.setViewportSize({ width: 800, height: 620 });
  await simulateMedia(page, 'installation_required');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.setViewportSize({ width: 390, height: 620 });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.getByRole('dialog', { name: '비디오 편집기' });
  const install = dialog.getByRole('button', { name: '미디어 도구 다운로드 및 설치' });
  await expect(install).toBeVisible();
  expect(await page.evaluate(() => window.mediaCalls.map(call => call.kind))).toEqual(['status']);
  const bounds = await dialog.boundingBox();
  expect(bounds.x).toBeGreaterThan(0);
  expect(bounds.x + bounds.width).toBeLessThan(390);
  await install.click();
  await expect(dialog.getByRole('button', { name: '비디오 열기…' })).toBeEnabled();
  expect(await page.evaluate(() => window.mediaCalls.find(call => call.kind === 'install').authorized)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(appTrigger(page, 'compact')).toBeFocused();
});
