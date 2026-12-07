import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { appItem, appTrigger, chooseAppPreference, openAppEntry } from './application-menu.mjs';

async function simulateMedia(page, status = 'ready', originalStreamCopy = false, drag = false) {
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
      currentTime: { get() { return clock(this).time; }, set(value) {
        clock(this).time = value;
        clock(this).seeking = window.holdPreview && !clock(this).initialSeekSettled
          && this.matches('.video-editor-stage video');
      } },
      paused: { get() { return clock(this).paused; } },
      seeking: { get() { return !!clock(this).seeking; } },
      readyState: { get() { return 4; } },
      src: { set() {
        if (window.holdPreview && this.matches('.video-editor-stage video')) {
          window.previewLoaded = () => this.dispatchEvent(new Event('loadeddata'));
          window.previewSeeked = () => {
            clock(this).seeking = false;
            clock(this).initialSeekSettled = true;
            this.dispatchEvent(new Event('seeked'));
          };
        } else queueMicrotask(() => this.dispatchEvent(new Event('loadeddata')));
      } },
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
  await page.goto('/tests/fixtures/hub.html' + (drag ? '?drag' : ''));
  await expect(appTrigger(page, 'tools')).toBeVisible();
  await page.evaluate(({ initialStatus, originalStreamCopy }) => {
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
      case 'status': return reply({ status: initialStatus }, { supported_extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm'] });
      case 'install': return reply({ status: 'ready' });
      case 'open_drop':
        if (action.path.endsWith('broken.mp4')) throw { code: 'SOURCE_INVALID' };
      // Falls through to the same inspected source shape as the chooser.
      case 'open': return {
        preview: { assetKey: 'video-fixture-' + window.mediaCalls.length, name: action.path?.split('/').at(-1) ?? 'clip.mkv' },
        media: reply({ metadata: { start: 6.979, duration: 6.021, sha256: 'a'.repeat(64) },
          range_coordinates: 'absolute_source_pts_seconds', source_range: { start: 7, end: 13 },
          video_frame_pts: [7, 7.05, 7.18, 8, 8.12, 8.84, 9, 9.2, 10, 10.9, 11, 12, 12.8],
          fast: {
            formats: [{ format: 'mkv', byte_copy: true, stream_copy: originalStreamCopy },
              { format: 'mov', byte_copy: false, stream_copy: true }],
            preferred_format: 'mkv', boundary_error: null,
            boundary_precision_seconds: .000001, decode_join_min_gap_seconds: .000002,
            boundaries: [7, 8, 9, 10, 11, 12, 13].map(time =>
              ({ time, previous_video_dts_offset: -.1, next_video_dts_offset: -.05 })),
            audio: { sample_rate: 48000, max_packet_duration_seconds: .021334, source_range: { start: 6.979, end: 13 } },
          } }),
      };
      case 'save': {
        const attempt = window.mediaCalls.filter(call => call.kind === 'save').length;
        if (attempt === 1) return reply(null, { ok: false, error: { code: 'DESTINATION_EXISTS', phase: 'publish' } });
        if (action.mode === 'exact') return reply({ published: true, output_path: 'C:/Selected/final.mp4',
          effective_ranges: action.ranges, effective_duration: 6 });
        return new Promise(resolve => {
          window.finishSave = () => resolve(reply({ published: true, output_path: 'C:/Selected/final.mov',
            effective_ranges: action.ranges, effective_duration: 2,
            effective_audio_ranges: [{ range_index: 0, source_range: { start: 8.005333, end: 9.002667 },
              output_range: { start: 0, end: 1 } }] }, {
            ok: false, response_error: { code: 'RESPONSE_FAILED', phase: 'response' },
            error: { code: 'OPERATION_CLEANUP_FAILED', phase: 'release' },
          }));
        });
      }
      case 'fullscreen':
      case 'close': return null;
      default: throw Error('Unrecognized fixture command');
      }
    };
  }, { initialStatus: status, originalStreamCopy });
}

async function scriptedDropEvent(surface, type, paths) {
  await surface.evaluate((node, { type, paths }) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {
      event: `tauri://drag-${type}`,
      payload: { paths, position: { x: (x + width / 2) * devicePixelRatio, y: (y + height / 2) * devicePixelRatio } },
    });
  }, { type, paths });
}

async function position(video, time) {
  await video.evaluate((element, time) => {
    element.currentTime = time;
    element.dispatchEvent(new Event('timeupdate'));
  }, time);
}

async function holdMedia(page, ...kinds) {
  await page.evaluate(kinds => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.finishMedia = {};
    bridge.invoke = (command, args) => command === 'video_editor' && kinds.includes(args.action.kind)
      ? new Promise((resolve, reject) => {
        window.finishMedia[args.action.kind] = outcome => {
          delete window.finishMedia[args.action.kind];
          if (outcome === 'cancel') resolve(null);
          else if (outcome === 'fail') reject({ code: 'SOURCE_INVALID' });
          else resolve(invoke(command, args));
        };
      }) : invoke(command, args);
  }, kinds);
}

async function finishMedia(page, kind, outcome) {
  await page.waitForFunction(kind => !!window.finishMedia[kind], kind);
  await page.evaluate(({ kind, outcome }) => window.finishMedia[kind](outcome), { kind, outcome });
}

test('Video Editor uses its own timeline, retains source order and preserves a published result with cleanup errors', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await simulateMedia(page, 'ready', false, true);
  await holdMedia(page, 'save', 'close');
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
  const split = dialog.getByRole('button', { name: 'Split', exact: true });
  const format = dialog.getByRole('combobox', { name: 'Output extension' });
  await expect(format).toHaveValue('mkv');
  await expect(format.locator('option').first()).toHaveText('.mkv · Byte copy');
  for (const point of [7.8, 9.2, 10.95, 11.95]) {
    await position(video, point);
    await split.click();
  }
  await expect(segments).toHaveCount(5);
  await expect(segments.nth(1)).toHaveAccessibleName('Segment 2, 00:01.000 to 00:02.000');
  await segments.first().click();
  await segments.nth(2).click({ modifiers: ['Control'] });
  await segments.last().click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  await expect(segments).toHaveCount(2);
  await expect(format).toHaveValue('mov');
  await expect(format.locator('option')).toHaveCount(1);
  await expect(dialog.getByText('Edited duration 00:02.000')).toBeVisible();

  const seek = dialog.getByRole('slider', { name: 'Seek in the edited video' });
  await dialog.locator('.video-editor-workspace').focus();
  await page.keyboard.press('End');
  await expect(seek).toHaveValue('2');
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBe(11);
  await seek.evaluate(element => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, '0.5');
    element.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBe(8.5);
  await dialog.getByRole('button', { name: 'Play', exact: true }).click();
  await position(video, 9.05);
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBe(11);
  await dialog.getByRole('button', { name: 'Pause', exact: true }).click();

  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  const loader = dialog.locator('.video-editor-loading');
  const status = dialog.locator('.video-editor-status');
  const stage = dialog.locator('.video-editor-stage');
  const toolbar = dialog.locator('.video-editor-toolbar');
  const layout = [await stage.boundingBox(), await toolbar.boundingBox()];
  await save.click();
  await expect(loader).toBeVisible();
  await expect(loader).toContainText('Saving video…');
  await expect(loader.locator('small')).toHaveText('Fast save · Preserves original quality');
  await expect(status).toBeEmpty();
  expect([await stage.boundingBox(), await toolbar.boundingBox()]).toEqual(layout);
  await finishMedia(page, 'save');
  await expect(loader).toBeHidden();
  await expect(dialog.getByRole('alert')).toContainText('That file already exists');
  await save.click();
  await expect(loader).toBeVisible();
  await scriptedDropEvent(dialog.locator('.video-editor-stage'), 'enter', ['C:/Selected/clip.mp4']);
  await expect(page.locator('.video-editor-drop-active')).toHaveCount(0);
  await scriptedDropEvent(dialog.locator('.video-editor-stage'), 'drop', ['C:/Selected/clip.mp4']);
  await expect(dialog.getByRole('alert')).toContainText('Wait for the current action to finish');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(loader).toHaveText('Waiting for save to finish…');
  await expect(status).toBeEmpty();
  await finishMedia(page, 'save');
  await page.waitForFunction(() => !!window.finishSave);
  await page.evaluate(() => window.finishSave());
  await expect(loader).toBeHidden();
  await expect(status).toContainText('Review the result');
  await expect(status).toContainText('Saved to C:/Selected/final.mov');
  await dialog.getByText('Exported timing · 00:02.000').click();
  await expect(dialog.getByText('AAC source 8.005333–9.002667 s · Output 0–1 s')).toBeVisible();
  await expect(dialog.getByRole('alert')).toContainText('problem delivering');
  await dialog.getByText('Details', { exact: true }).click();
  await expect(dialog.getByText('OPERATION_CLEANUP_FAILED')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(loader).toHaveText('Closing the editor…');
  await expect(loader).toBeVisible();
  await finishMedia(page, 'close');
  await expect(dialog).toHaveCount(0);
  await expect(appTrigger(page, 'tools')).toBeFocused();
  expect(await page.evaluate(() => window.mediaCalls.map(call => call.kind)))
    .toEqual(['status', 'open', 'save', 'save', 'close']);
  expect(await page.evaluate(() => window.mediaCalls.find(call => call.kind === 'save')))
    .toMatchObject({ mode: 'fast', output_format: 'mov', ranges: [{ start: 8, end: 9 }, { start: 11, end: 12 }] });
  await expect(page.locator('.runner-row')).toHaveCount(runnerRows);
});

test('Exact save overlays the paused fullscreen preview and clears on settlement', async ({ page }) => {
  await simulateMedia(page);
  await holdMedia(page, 'save');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.getByRole('button', { name: '비디오 열기…' }).click();
  await dialog.locator('.video-editor-modes button').nth(1).click();
  await dialog.locator('.video-editor-workspace').press('f');
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);

  const video = dialog.locator('.video-editor-stage video');
  const stage = dialog.locator('.video-editor-stage');
  const toolbar = dialog.locator('.video-editor-toolbar');
  const loader = stage.locator('.video-editor-loading');
  const save = dialog.locator('.video-editor-save');
  await dialog.locator('.video-editor-transport button').first().click();
  await expect(video).toHaveJSProperty('paused', false);
  await expect(loader).toBeHidden();
  const frame = await video.evaluate(element => element.currentTime);
  const layout = [await stage.boundingBox(), await toolbar.boundingBox()];
  await save.click();
  await expect(loader).toBeVisible();
  await expect(loader).toContainText('비디오 저장 중…');
  await expect(loader.locator('small')).toHaveText('정밀 저장 · MP4 인코딩');
  await expect(video).toHaveJSProperty('paused', true);
  await expect(video).toHaveJSProperty('currentTime', frame);
  expect([await stage.boundingBox(), await toolbar.boundingBox()]).toEqual(layout);
  await finishMedia(page, 'save', 'cancel');
  await expect(loader).toBeHidden();
  await expect(save).toBeEnabled();
  await expect(dialog.locator('.video-editor-status')).toBeEmpty();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  for (const outcome of ['failure', 'success']) {
    await save.click();
    await expect(loader).toBeVisible();
    await finishMedia(page, 'save');
    await expect(loader).toBeHidden();
    if (outcome === 'failure') await expect(dialog.getByRole('alert')).toBeVisible();
    else await expect(dialog.locator('.video-editor-saved')).toContainText('C:/Selected/final.mp4');
  }
  expect(await page.evaluate(() => window.mediaCalls.filter(call => call.kind === 'save')
    .map(({ mode, output_format }) => [mode, output_format]))).toEqual([['exact', 'mp4'], ['exact', 'mp4']]);
});

test('chooser loading waits for playback preparation and preserves edits when acquisition does not commit', async ({ page }) => {
  await simulateMedia(page);
  await holdMedia(page, 'status', 'open');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => { window.holdPreview = true; });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  const loader = dialog.locator('.video-editor-loading');
  const open = dialog.getByRole('button', { name: 'Open video…' });
  const play = dialog.getByRole('button', { name: 'Play', exact: true });
  const video = dialog.locator('video');
  const segments = dialog.locator('.video-editor-track button');
  await expect(loader).toHaveText('Checking media tools…');
  await expect(loader).toBeVisible();
  await expect(loader.locator('.video-editor-spinner')).toHaveCSS('animation-name', 'none');
  await expect(open).toBeDisabled();
  await finishMedia(page, 'status');
  await expect(loader).toBeHidden();
  await open.click();
  await expect(loader).toHaveText('Opening video…');
  await expect(loader).toBeVisible();
  await expect(dialog.locator('.video-editor-drop-formats')).toHaveCount(0);
  await expect(dialog.locator('.video-editor-status')).toBeEmpty();
  await finishMedia(page, 'open');
  await expect(video).toBeVisible();
  await expect(play).toBeDisabled();
  await expect(loader).toBeVisible();
  await page.waitForFunction(() => !!window.previewLoaded);
  await page.evaluate(() => window.previewLoaded());
  await expect(play).toBeDisabled();
  await expect(loader).toBeVisible();
  await page.evaluate(() => window.previewSeeked());
  await expect(play).toBeEnabled();
  await expect(loader).toBeHidden();

  await position(video, 9.2);
  await dialog.getByRole('button', { name: 'Split', exact: true }).click();
  await play.click();
  const retainedFrame = await video.evaluate(element => element.currentTime);
  for (const outcome of ['cancel', 'fail']) {
    await open.click();
    await expect(loader).toBeVisible();
    await expect(video).toHaveJSProperty('paused', true);
    await expect(video).toHaveJSProperty('currentTime', retainedFrame);
    await expect(segments).toHaveCount(2);
    await finishMedia(page, 'open', outcome);
    await expect(loader).toBeHidden();
    await expect(video).toHaveJSProperty('currentTime', retainedFrame);
    await expect(segments).toHaveCount(2);
  }
  await expect(dialog.getByRole('alert')).toContainText('could not be opened');
  await open.click();
  await finishMedia(page, 'open');
  await expect(segments).toHaveCount(1);
  await expect(loader).toBeVisible();
  await video.dispatchEvent('error');
  await expect(loader).toBeHidden();
  await expect(dialog.getByRole('alert')).toContainText('Try a local H.264 MP4');
  await expect(play).toBeDisabled();
});

test('closing during a media check replaces its activity and proceeds to closure', async ({ page }) => {
  await simulateMedia(page);
  await holdMedia(page, 'status', 'close');
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.getByRole('dialog', { name: 'Video Editor' });
  const loader = dialog.locator('.video-editor-loading');
  await expect(loader).toHaveText('Checking media tools…');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(loader).toHaveText('Waiting for the operation to finish…');
  await expect(loader).toBeVisible();
  await expect(dialog.locator('.video-editor-status')).toBeEmpty();
  await finishMedia(page, 'status');
  await expect(loader).toHaveText('Closing the editor…');
  await expect(loader).toBeVisible();
  await finishMedia(page, 'close');
  await expect(dialog).toHaveCount(0);
});

test('scripted Tauri file drops exclusively reach the editor and preserve edits after rejection', async ({ page }) => {
  await simulateMedia(page, 'ready', false, true);
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  const preview = dialog.locator('.video-editor-stage');
  const active = page.locator('.video-editor-drop-active');
  const first = ['C:/Selected/FIRST.MP4'];
  const loader = dialog.locator('.video-editor-loading');
  await expect(preview).toContainText('.mp4, .m4v, .mov, .mkv, .webm');
  const bounds = await preview.boundingBox();
  await scriptedDropEvent(preview, 'enter', first);
  await expect(active).toBeVisible();
  expect(await preview.boundingBox()).toEqual(bounds);
  await scriptedDropEvent(preview, 'leave');
  await expect(active).toHaveCount(0);
  await holdMedia(page, 'open_drop');
  await scriptedDropEvent(preview, 'drop', first);
  await expect(loader).toBeVisible();
  await expect(preview.locator('.video-editor-drop-formats')).toHaveCount(0);
  expect(await preview.boundingBox()).toEqual(bounds);
  await finishMedia(page, 'open_drop');
  await expect(loader).toBeHidden();
  await expect(dialog.locator('.video-editor-source')).toHaveText('FIRST.MP4');
  const video = dialog.locator('video');
  await dialog.getByRole('button', { name: 'Play', exact: true }).click();
  await dialog.getByRole('button', { name: 'Pause', exact: true }).click();
  await position(video, 9.2);
  await dialog.getByRole('button', { name: 'Split', exact: true }).click();
  const track = dialog.locator('.video-editor-track');
  await expect(track.locator('button')).toHaveCount(2);
  await scriptedDropEvent(track, 'drop', [...first, ...first]);
  await expect(dialog.getByRole('alert')).toContainText('Drop one video at a time');
  await scriptedDropEvent(track, 'enter', ['C:/Selected/file.txt']);
  await expect(active).toHaveCount(0);
  await scriptedDropEvent(track, 'drop', ['C:/Selected/file.txt']);
  await expect(dialog.getByRole('alert')).toContainText('Drop a supported local video file');
  await scriptedDropEvent(track, 'drop', ['C:/Selected/broken.mp4']);
  await finishMedia(page, 'open_drop');
  await expect(dialog.getByRole('alert')).toContainText('could not be opened');
  await expect(track.locator('button')).toHaveCount(2);
  await expect(dialog.locator('.video-editor-source')).toHaveText('FIRST.MP4');
  await dialog.getByRole('button', { name: 'Fullscreen editor' }).click();
  await expect(page.locator('.video-editor-fullscreen')).toBeVisible();
  const tools = dialog.locator('.video-editor-tools');
  await scriptedDropEvent(tools, 'enter', ['C:/Selected/second.mkv']);
  await expect(active).toBeVisible();
  await scriptedDropEvent(tools, 'drop', ['C:/Selected/second.mkv']);
  await expect(active).toHaveCount(0);
  await expect(loader).toBeVisible();
  await expect(loader).toHaveText('Opening video…');
  await expect(loader.locator('.video-editor-spinner')).toHaveCSS('animation-duration', '0.9s');
  await expect(track.locator('button')).toHaveCount(2);
  await expect(dialog.locator('.video-editor-source')).toHaveText('FIRST.MP4');
  await page.evaluate(() => { window.holdPreview = true; });
  await finishMedia(page, 'open_drop');
  await expect(track.locator('button')).toHaveCount(1);
  await expect(page.locator('.video-editor-fullscreen')).toBeVisible();
  await expect(loader).toBeVisible();
  await page.waitForFunction(() => !!window.previewLoaded);
  await page.evaluate(() => { window.previewLoaded(); window.previewSeeked(); });
  await expect(dialog.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await expect(loader).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dialog.locator('.video-editor-source')).toHaveText('second.mkv');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await scriptedDropEvent(page.locator('header.toolbar'), 'drop', first);
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
});

test('compact Tools opens the localized editor and install requires an explicit click', async ({ page }) => {
  // Initialize on the desktop layout, then exercise the compact entry.
  await page.setViewportSize({ width: 800, height: 620 });
  await simulateMedia(page, 'installation_required', false, true);
  await holdMedia(page, 'install');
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
  await scriptedDropEvent(dialog.locator('.video-editor-stage'), 'drop', ['C:/Selected/clip.mp4']);
  await expect(dialog.getByRole('alert')).toContainText(await dialog.locator('.video-editor-stage p').innerText());
  expect(await page.evaluate(() => window.mediaCalls.map(call => call.kind))).toEqual(['status']);
  await install.click();
  const loader = dialog.locator('.video-editor-loading');
  await expect(loader).toHaveText('미디어 도구 설치 중…');
  await expect(loader).toBeVisible();
  await finishMedia(page, 'install');
  await expect(dialog.getByRole('button', { name: '비디오 열기…' })).toBeEnabled();
  await expect(loader).toBeHidden();
  expect(await page.evaluate(() => window.mediaCalls.find(call => call.kind === 'install').authorized)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(appTrigger(page, 'compact')).toBeFocused();
});
test('Video Editor previews inward Fast adjustments and preserves edited state across fullscreen and shortcuts', async ({ page }) => {
  await simulateMedia(page, 'ready', true);
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.getByRole('dialog', { name: 'Video Editor' });
  const workspace = dialog.locator('.video-editor-workspace');
  await dialog.getByRole('button', { name: 'Open video…' }).click();
  const video = dialog.locator('video');
  const segments = dialog.locator('.video-editor-track button');
  const format = dialog.getByRole('combobox', { name: 'Output extension' });
  await dialog.getByRole('button', { name: 'Exact', exact: true }).click();
  await expect(format).toHaveValue('mp4');
  await workspace.focus();
  const clock = () => video.evaluate(element => element.currentTime);
  for (const [key, expected] of [['End', 13], ['Home', 7], ['ArrowRight', 12], ['ArrowLeft', 7],
    ['L', 13], ['J', 7], ['5', 10], ['0', 7], ['.', 7.05], ['.', 7.18], [',', 7.05]]) {
    await page.keyboard.press(key);
    await expect.poll(clock).toBeCloseTo(expected, 6);
  }
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('M');
  await page.keyboard.press('Shift+Comma');
  await page.keyboard.press('Shift+Period');
  await page.keyboard.press('Shift+Period');
  await expect.poll(() => video.evaluate(element => [element.playbackRate, element.volume, element.muted]))
    .toEqual([1.25, .95, true]);
  await page.keyboard.press('K');
  await expect(dialog.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(dialog.getByRole('button', { name: 'Play', exact: true })).toBeVisible();

  const split = dialog.getByRole('button', { name: 'Split', exact: true });
  for (const point of [8.13, 8.85, 10.91, 12.02]) {
    await position(video, point);
    await split.click();
  }
  await segments.nth(1).click();
  await segments.nth(2).click({ modifiers: ['Shift'] });
  await dialog.getByRole('button', { name: 'Merge', exact: true }).click();
  await expect(segments).toHaveCount(4);
  const first = await segments.first().boundingBox();
  const second = await segments.nth(1).boundingBox();
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(dialog.locator('.video-editor-track [aria-pressed=true]')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(segments).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Fast', exact: true }).click();
  await expect(dialog.getByText(/Fast adjustment · 00:02.000 retained/)).toBeVisible();
  await expect(dialog.getByText('Edited duration 00:02.100')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(format).toHaveValue('mp4');
  await dialog.getByRole('button', { name: 'Fast', exact: true }).click();
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(format).toHaveValue('mkv');
  await expect(format.locator('option').first()).toHaveText('.mkv · Stream copy');
  await expect(dialog.getByText('Edited duration 00:02.000')).toBeVisible();
  await workspace.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Control+ArrowRight');
  await expect.poll(clock).toBeCloseTo(12, 6);
  await page.keyboard.press('Control+ArrowLeft');
  await expect.poll(clock).toBeCloseTo(11, 6);
  await segments.last().click();
  await page.keyboard.press('F');
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);
  await expect(dialog.locator('h1')).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeHidden();
  await dialog.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(dialog.getByText('Previous or next frame while paused')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toHaveClass(/video-editor-fullscreen/);
  await expect(segments.last()).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(clock).toBeCloseTo(11, 6);

  await dialog.getByRole('button', { name: 'Open video…' }).click();
  await expect(segments).toHaveCount(1);
  await expect(format).toHaveValue('mkv');
  await expect(format.locator('option').first()).toHaveText('.mkv · Byte / stream copy');
  await expect.poll(clock).toBeCloseTo(7, 6);
  expect(await page.evaluate(() => window.mediaCalls.map(action => action.kind)))
    .toEqual(['status', 'open', 'fullscreen', 'fullscreen', 'open']);
});
