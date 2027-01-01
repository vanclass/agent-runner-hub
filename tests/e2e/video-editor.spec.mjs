import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { landscapeFrames } from './video-landscape.mjs';
import { appItem, appTrigger, chooseAppPreference, openAppEntry } from './application-menu.mjs';

async function simulateMedia(page, status = 'ready', originalStreamCopy = false, standalone = false) {
  await page.addInitScript(() => {
    // Playback events are controlled here. Windows WebView2 and the service have separate checks.
    Object.defineProperty(navigator, 'userAgent', { value: 'Windows Hub renderer fixture' });
    window.hubFixtureEvents = true;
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
  if (!standalone) {
    await page.goto('/tests/fixtures/hub.html?drag');
    await expect(appTrigger(page, 'tools')).toBeVisible();
  }
  const install = ({ initialStatus, originalStreamCopy, standalone }) => {
    if (standalone) {
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      window.__VIDEO_EDITOR__ = true;
      window.isTauri = true;
      window.__TAURI_INTERNALS__ = { transformCallback: () => 0, invoke: async () => 0 };
    }
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.convertFileSrc = key => 'asset-fixture:' + key;
    window.mediaCalls = [];
    const jobs = [];
    let revision = 0;
    const changed = () => {
      ++revision;
      void bridge.invoke('plugin:event|emit', { event: 'video-exports-changed' });
    };
    bridge.invoke = async (command, args) => {
      if (command !== 'video_editor') return invoke(command, args);
      const { action } = args;
      if (action.kind === 'exports') return structuredClone({ revision, jobs });
      if (action.kind === 'cancel_export') {
        jobs[action.job].state = 'canceled';
        changed();
        return;
      }
      if (action.kind === 'export_folder') { window.folderJob = action.job; return; }
      if (action.kind === 'title') return;
      if (action.kind === 'display') return window.videoPrefs ??= { stretch: false, timeline: false };
      if (['stretch', 'timeline'].includes(action.kind)) {
        window.videoPrefs[action.kind] = action.enabled;
        return window.videoPrefs;
      }
      if (action.kind === 'save') action.output_format = action.output_formats[0];
      window.mediaCalls.push(action);
      const reply = (result, extras = {}) => ({ ok: true, result, error: null, response_error: null, cleanup_errors: [], ...extras });
      switch (action.kind) {
      case 'status': return reply({ status: initialStatus }, { supported_extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm'] });
      case 'install': return reply({ status: 'ready' });
      case 'open_drop':
        if (action.path.endsWith('broken.mp4')) throw { code: 'SOURCE_INVALID' };
      // Falls through to the same inspected source shape as the chooser.
      case 'open_launch':
        if (action.kind === 'open_launch' && window.corruptLaunch) return { preview: null, media: reply(null, { ok: false,
          error: { phase: 'probe', code: 'PROCESS_FAILED', native_classification: 'exit_nonzero' } }) };
      // Fall through for valid launch selections.
      case 'open': return {
        preview: { assetKey: 'video-fixture-' + window.mediaCalls.length, name: action.path?.split('/').at(-1) ?? 'clip.mkv' },
        media: reply({ metadata: { start: 6.979, duration: (window.clipLength ?? 6) + .021, sha256: 'a'.repeat(64) },
          range_coordinates: 'absolute_source_pts_seconds', source_range: { start: 7, end: 7 + (window.clipLength ?? 6) },
          video_frame_pts: window.previewPoints ?? [7, 7.05, 7.18, 8, 8.12, 8.84, 9, 9.2, 10, 10.9, 11, 12, 12.8],
          fast: {
            formats: [{ format: 'mkv', byte_copy: true, stream_copy: originalStreamCopy },
              { format: 'mov', byte_copy: false, stream_copy: !window.byteOnly }],
            preferred_format: 'mkv', boundary_error: null,
            boundary_precision_seconds: .000001, decode_join_min_gap_seconds: .000002,
            boundaries: (window.fastPoints ?? [7, 8, 9, 10, 11, 12, 13]).map(time =>
              ({ time, previous_video_dts_offset: -.1, next_video_dts_offset: window.rejectJoin ? -.1 : -.05 })),
            audio: { sample_rate: 48000, max_packet_duration_seconds: .021334,
              source_range: { start: 6.979, end: 7 + (window.clipLength ?? 6) } },
          } }),
      };
      case 'save': {
        const attempt = window.mediaCalls.filter(call => call.kind === 'save').length;
        const job = { id: jobs.length, mode: action.mode, destination: 'C:/Selected/final.' + action.output_format };
        jobs.push(job);
        if (attempt === 1) {
          job.state = 'failed';
          job.reply = reply(null, { ok: false, error: { code: 'DESTINATION_EXISTS', phase: 'publish' } });
        } else if (window.holdQueue && attempt > 2) job.state = 'queued';
        else if (action.mode === 'exact') {
          job.state = 'completed';
          job.reply = reply({ published: true, output_path: 'C:/Selected/final.mp4',
            effective_ranges: action.ranges, effective_duration: 6 });
        } else {
          job.state = 'running';
          window.finishSave = () => {
            job.state = 'completed';
            job.reply = reply({ published: true, output_path: 'C:/Selected/final.mov',
              effective_ranges: action.ranges, effective_duration: 2,
              effective_audio_ranges: [{ range_index: 0, source_range: { start: 8.005333, end: 9.002667 },
                output_range: { start: 0, end: 1 } }] }, {
              ok: false, response_error: { code: 'RESPONSE_FAILED', phase: 'response' },
              error: { code: 'OPERATION_CLEANUP_FAILED', phase: 'release' },
            });
            changed();
          };
        }
        changed();
        return true;
      }
      case 'fullscreen':
      case 'release':
      case 'hide': return null;
      case 'resume': return !window.runtimeChanged;
      default: throw Error('Unrecognized fixture command');
      }
    };
  };
  const options = { initialStatus: status, originalStreamCopy, standalone };
  if (standalone) {
    await page.addInitScript(install, options);
    await page.goto('/');
  } else await page.evaluate(install, options);
}

test('standalone explains a rejected launch and permits a new selection', async ({ page }) => {
  await page.addInitScript(() => { window.corruptLaunch = true; });
  await simulateMedia(page, 'ready', false, true);
  await expect(page.locator('.video-editor-issue')).toContainText('Choose a readable local video');
  await page.locator('.video-editor-open').click();
  await expect(page).toHaveTitle('clip.mkv');
  await expect(page.locator('.video-editor-issue')).toHaveCount(0);
});

test('standalone opens the launch selection once, plays and keeps replacements paused', async ({ page }) => {
  await simulateMedia(page, 'ready', false, true);
  const dialog = page.locator('dialog.video-editor[open]');
  const video = dialog.locator('.video-editor-stage video');
  await expect(video).toHaveJSProperty('paused', false);
  await expect(page.locator('.shell-body, :modal')).toHaveCount(0);
  expect(await dialog.evaluate(d => d.clientWidth === innerWidth && d.clientHeight === innerHeight)).toBe(true);
  await dialog.locator('.video-editor-eject').click();
  await dialog.locator('.video-editor-open').click();
  await expect(video).toHaveJSProperty('paused', true);
  await expect(dialog.locator('.settings-close')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.mediaCalls.map(c => c.kind)))
    .toEqual(['status', 'open_launch', 'release', 'open']);
});

async function videoMenu(dialog, item, child) {
  await dialog.locator('.video-editor-stage').click({ button: 'right' });
  const parent = dialog.locator('[data-context-item="' + item + '"]');
  if (!child) return parent;
  await parent.hover();
  return dialog.locator('[data-context-item="' + child + '"]');
}

async function expectExport(dialog, enabled, target = 'whole') {
  const button = dialog.locator('.video-editor-tools > [aria-haspopup=menu]');
  if (await button.isDisabled()) {
    await expect(button).toBeEnabled({ enabled });
    return;
  }
  await button.click();
  await expect(dialog.locator('[data-context-item="' + target + '"]')).toBeEnabled({ enabled });
  await dialog.page().keyboard.press('Escape');
  await dialog.locator('.video-editor-stage').focus();
}

async function analysisInfo(dialog) {
  await (await videoMenu(dialog, 'info')).click();
  return dialog.page().locator('.video-info .video-analysis');
}

async function expectMode(dialog, mode) {
  await expect(await videoMenu(dialog, 'mode', mode)).toContainText('✓');
  const keyboard = dialog.page().keyboard;
  await keyboard.press('Escape');
  await keyboard.press('Escape');
}

async function saveWhole(dialog) {
  await dialog.locator('.video-editor-tools > [aria-haspopup=menu]').click();
  await dialog.locator('[data-context-item=whole]').click();
}

async function chooseMode(dialog, mode) {
  await (await videoMenu(dialog, 'mode', mode)).click();
}

async function captureEditor(page, name) {
  const dir = process.env.VIDEO_EVIDENCE;
  if (dir) await page.screenshot({ path: dir + '/' + name + '.png' });
}

async function staged(page, unavailable = false, earlyExact = false) {
  await simulateMedia(page);
  await page.evaluate(unavailable => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.scans = [];
    window.resolveScan = [];
    const probes = new Map();
    bridge.invoke = async (command, args) => {
      if (command !== 'video_editor') return invoke(command, args);
      const action = args.action;
      if (action.kind === 'analyze') {
        window.scans.push(action.capability);
        const data = structuredClone(probes.get(action.asset_key));
        return new Promise(resolve => window.resolveScan.push(outcome => {
          const fast = action.capability !== 'frames';
          const frames = action.capability !== 'fast';
          if (!fast) delete data.fast;
          if (!frames) delete data.video_frame_pts;
          data.capabilities = { fast: fast ? 'ready' : 'pending', frames: frames ? 'ready' : 'pending' };
          if (outcome === 'unsupported') {
            data.capabilities.fast = 'unsupported';
            data.fast.boundaries = [];
            data.fast.boundary_error = 'FAST_BOUNDARY_UNSUPPORTED';
          }
          if (outcome === 'fast') {
            data.capabilities.fast = 'failed';
            data.fast.boundaries = [];
            data.fast.boundary_error = 'PACKET_EVIDENCE_INVALID';
          }
          if (outcome === 'frames') {
            data.capabilities.frames = 'failed';
            data.video_frame_pts = [];
            data.video_frame_pts_error = 'TIMING_UNPROVEN';
          }
          if (outcome === 'wrong-token') data.source_token = 'd'.repeat(64);
          if (outcome === 'frames-timeout') {
            resolve({ ok: false, cleanup_errors: [], result: null,
              error: { code: 'PROCESS_FAILED', phase: 'probe', stage: 'frames', native_classification: 'timeout' } });
            return;
          }
          if (outcome === 'stage-error') {
            resolve({ ok: false, cleanup_errors: [], result: null,
              error: { code: 'TIMING_UNPROVEN', phase: 'probe', stage: 'frames' } });
            return;
          }
          if (outcome === 'changed') data.metadata.sha256 = 'c'.repeat(64);
          resolve({ ok: outcome !== 'failed', cleanup_errors: [], result: data,
            error: outcome === 'failed' ? { code: 'PROCESS_FAILED', phase: 'probe', stage: 'timeline',
              path: 'C:/Video/sample.mp4', native_classification: 'timeout', timeout_seconds: 300,
              next_action: 'Check source access and retry.' } : null });
        }));
      }
      const response = await invoke(command, args);
      if (response?.preview) {
        const raw = response.media.result;
        raw.source_token = 'b'.repeat(64);
        probes.set(response.preview.assetKey, structuredClone(raw));
        delete raw.metadata.sha256;
        delete raw.fast;
        delete raw.video_frame_pts;
        raw.capabilities = { fast: 'pending', frames: 'pending' };
        raw.timing = unavailable ? 'unavailable' : 'provisional';
        if (unavailable) raw.source_range = null;
      }
      return response;
    };
  }, unavailable);
  if (earlyExact) await page.evaluate(() => { window.holdPreview = true; });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.locator('.video-editor-open').click();
  if (earlyExact) {
    await chooseMode(dialog, 'exact');
    await page.evaluate(() => { window.previewLoaded(); window.previewSeeked(); });
  }
  await expect.poll(() => page.evaluate(() => window.scans)).toEqual([earlyExact ? 'both' : 'fast']);
  await expect(dialog.locator('.video-editor-transport button').first()).toBeEnabled();
  return dialog;
}
test('held Enter activates the focused fullscreen button once per press', async ({ page }) => {
  await simulateMedia(page, 'ready', false, true);
  const dialog = page.locator('dialog.video-editor');
  const button = dialog.locator('.video-editor-transport button').last();
  await button.focus();
  await page.keyboard.down('Enter');
  await expect(dialog).toHaveClass(/fullscreen/);
  await expect(button).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  const calls = () => page.evaluate(() => window.mediaCalls.filter(call => call.kind === 'fullscreen').length);
  expect(await calls()).toBe(1);
  await expect(dialog).toHaveClass(/fullscreen/);
  await page.keyboard.press('Enter');
  await expect(dialog).not.toHaveClass(/fullscreen/);
  expect(await calls()).toBe(2);
});

test('video surface owns commands, display, fullscreen and typed export', async ({ page }) => {
  await simulateMedia(page, 'ready', false, true);
  const dialog = page.locator('dialog.video-editor');
  await expect(dialog.locator('video').first()).toHaveJSProperty('paused', false);
  const bottom = await videoMenu(dialog, 'bottom');
  await expect(dialog.locator('[data-context-item]')).toHaveCount(14);
  await expect(dialog.locator('[role=separator]')).toHaveCount(4);
  await bottom.hover();
  await expect(dialog.locator('[data-context-item=timeline0]')).toContainText('✓');
  await captureEditor(page, 'video-menu');
  await dialog.locator('[data-context-item=timeline1]').click();
  await (await videoMenu(dialog, 'aspect', 'stretch1')).click();
  await expect(dialog.locator('.video-editor-stage video')).toHaveCSS('object-fit', 'fill');
  await dialog.locator('.video-editor-stage').dblclick();
  await expect(dialog).toHaveClass(/fullscreen/);
  await expect(dialog.locator('.video-bottom')).toHaveAttribute('data-timeline', 'true');
  await captureEditor(page, 'fullscreen');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toHaveClass(/fullscreen/);
  await (await videoMenu(dialog, 'whole')).click();
  expect(await page.evaluate(() => window.mediaCalls.at(-1).output_formats)).toEqual(['mkv', 'mov']);
});

test('video surface keeps deterministic packet failure in Info and blocks Fast save', async ({ page }) => {
  const dialog = await staged(page);
  await page.evaluate(() => window.resolveScan[0]('fast'));
  await expect(dialog.locator('.video-analysis')).toHaveCount(0);
  await expect(await videoMenu(dialog, 'whole')).toBeDisabled();
  await dialog.locator('[data-context-item=info]').click();
  const info = page.locator('.video-info');
  await expect(info.locator('.video-analysis')).toHaveAttribute('data-fast', 'failed');
  await expect(info.locator('.video-analysis button')).toHaveCount(0);
  await info.locator('summary').click();
  await expect(info).toContainText('PACKET_EVIDENCE_INVALID');
  await captureEditor(page, 'video-info');
  await page.keyboard.press('Escape');
  await dialog.locator('.video-editor-stage').focus();
  await page.keyboard.press('Control+s');
  await expect(dialog.locator('.video-notice')).toBeVisible();
  expect(await page.evaluate(() => window.mediaCalls.some(c => c.kind === 'save'))).toBe(false);
});

test('video surface idle timing and overlay holds on a narrow Korean player', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 460 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => Object.defineProperty(navigator, 'language', { value: 'ko-KR' }));
  await simulateMedia(page, 'ready', false, true);
  const dialog = page.locator('.video-editor');
  await expect(dialog.locator('.video-editor-stage video')).toHaveJSProperty('paused', false);
  await dialog.locator('.video-editor-stage').focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveClass(/fullscreen/);
  await page.keyboard.press('Space');
  await page.mouse.move(221, 154);
  await page.mouse.down();
  await page.waitForTimeout(2800);
  await expect(dialog).not.toHaveClass(/video-idle/);
  await captureEditor(page, 'held');
  await page.mouse.up();
  await page.waitForTimeout(2200);
  await expect(dialog).not.toHaveClass(/video-idle/);
  await expect(dialog).toHaveClass(/video-idle/, { timeout: 900 });
  await page.waitForTimeout(300);
  await captureEditor(page, 'idle');
  await expect(dialog.locator('.video-bottom')).toHaveCSS('transition-duration', '0.25s');
  await page.mouse.move(201, 154);
  await expect(dialog.locator('.video-bottom')).toHaveCSS('transition-duration', '0.18s');
  await page.waitForTimeout(230);
  await captureEditor(page, 'awake');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toHaveClass(/fullscreen/);
  await captureEditor(page, 'restored');
});

test('staged early Exact demand coalesces with Fast and waits for proof', async ({ page }) => {
  const dialog = await staged(page, false, true);
  await expectExport(dialog, false);
  await page.keyboard.press('i');
  await expect(dialog.locator('.video-editor-range')).toHaveCount(0);
  await page.evaluate(() => window.resolveScan[0]());
  await expectExport(dialog, true);
  await position(dialog.locator('video'), 9);
  await page.keyboard.press('.');
  await expect(dialog.locator('video')).toHaveJSProperty('currentTime', 9.2);
  await chooseMode(dialog, 'fast');
  await expectExport(dialog, true);
  expect(await page.evaluate(() => window.scans)).toEqual(['both']);
});

for (const failed of ['fast', 'frames']) {
  test(`staged combined result keeps the sibling usable after deterministic ${failed} failure`, async ({ page }) => {
    const dialog = await staged(page, false, true);
    const status = await analysisInfo(dialog);
    const sibling = failed === 'fast' ? 'frames' : 'fast';
    const code = failed === 'fast' ? 'PACKET_EVIDENCE_INVALID' : 'TIMING_UNPROVEN';
    await page.evaluate(key => window.resolveScan[0](key), failed);
    await expect(status).toHaveAttribute('data-' + failed, 'failed');
    await expect(status).toHaveAttribute('data-' + sibling, 'ready');
    await status.locator('summary').click();
    await expect(status.getByRole('alert')).toContainText(code);
    await expect(status.getByRole('alert')).not.toContainText('SOURCE_CHANGED');
    await expect(status.locator('button')).toHaveCount(0);
    await page.keyboard.press('Escape');
    if (sibling === 'frames') {
      await position(dialog.locator('video'), 9);
      await page.keyboard.press('.');
      await expect(dialog.locator('video')).toHaveJSProperty('currentTime', 9.2);
    }
    if (failed === 'frames') await chooseMode(dialog, 'fast');
    await expectExport(dialog, true);
    expect(await page.evaluate(() => window.scans)).toEqual(['both']);
  });
}

test('staged envelope error recovers missing Fast proof without repeating failed frames', async ({ page }) => {
  const dialog = await staged(page, false, true);
  await page.evaluate(() => window.resolveScan[0]('stage-error'));
  await expect.poll(() => page.evaluate(() => window.scans)).toEqual(['both', 'fast']);
  await page.evaluate(() => window.resolveScan[1]('unsupported'));
  const status = await analysisInfo(dialog);
  await expect(status).toHaveAttribute('data-frames', 'failed');
  await expect(status).toHaveAttribute('data-fast', 'unsupported');
  await status.locator('summary').click();
  await expect(status.getByRole('alert')).toContainText('TIMING_UNPROVEN');
  await page.keyboard.press('Escape');
  await chooseMode(dialog, 'fast');
  await expectExport(dialog, true);
});

test('staged wrong identity cannot authorize either capability', async ({ page }) => {
  const dialog = await staged(page, false, true);
  await page.evaluate(() => window.resolveScan[0]('wrong-token'));
  const status = await analysisInfo(dialog);
  await expect(status).toHaveAttribute('data-fast', 'failed');
  await expect(status).toHaveAttribute('data-frames', 'failed');
  await page.keyboard.press('Escape');
  await expectExport(dialog, false);
});

test('staged retired retry cannot replace the new source evidence', async ({ page }) => {
  const dialog = await staged(page, false, true);
  await page.evaluate(() => window.resolveScan[0]('frames-timeout'));
  const status = await analysisInfo(dialog);
  await page.waitForFunction(() => window.resolveScan.length === 2);
  await page.evaluate(() => window.resolveScan[1]());
  await status.locator('button').first().click();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.scans)).toEqual(['both', 'fast', 'frames']);
  await page.evaluate(() => { window.holdPreview = false; });
  await scriptedDropEvent(dialog, 'drop', ['C:/Video/replaced.mp4']);
  await expect.poll(() => page.evaluate(() => window.scans)).toEqual(['both', 'fast', 'frames', 'fast']);
  await page.evaluate(() => window.resolveScan[2]());
  await analysisInfo(dialog);
  await expect(status).toHaveAttribute('data-frames', 'pending');
  await page.evaluate(() => window.resolveScan[3]());
  await expect(status).toHaveAttribute('data-fast', 'ready');
  await expect(status).toHaveAttribute('data-frames', 'pending');
});

test('staged playback stays interactive across hide, failure and retry', async ({ page }, info) => {
  const dialog = await staged(page);
  const video = dialog.locator('video');
  await expectExport(dialog, false);
  await page.keyboard.press('k');
  await expect(video).toHaveJSProperty('paused', false);
  await page.keyboard.press('5');
  await expect(video).toHaveJSProperty('currentTime', 10);
  for (const key of ['s', 'i', 'Delete', 'Control+s']) await page.keyboard.press(key);
  await expect(dialog.locator('.video-editor-track button')).toHaveCount(1);
  await expect(dialog.locator('.video-editor-range')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('pending.png') });
  await dialog.locator('.settings-close').click();
  await expect(dialog).not.toBeVisible();
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(video).toHaveJSProperty('paused', true);
  await page.evaluate(() => window.resolveScan[0]('failed'));
  const status = await analysisInfo(dialog);
  await status.locator('summary').click();
  await expect(status).toContainText('timeout_seconds = 300');
  await page.screenshot({ path: info.outputPath('failure.png') });
  await status.locator('button').click();
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.scans)).toEqual(['fast', 'fast']);
  await page.evaluate(() => window.resolveScan[1]('unsupported'));
  await expectExport(dialog, true);
  await expect(dialog.locator('.video-editor-track button')).toHaveCount(1);
});

test('staged frame analysis joins Fast without resetting preview, edits or history', async ({ page }) => {
  const dialog = await staged(page);
  const video = dialog.locator('video');
  await video.evaluate(element => { window.originalVideo = element; window.resolveScan[0](); });
  await expectExport(dialog, true);
  await position(video, 9);
  await page.keyboard.press('s');
  const segments = dialog.locator('.video-editor-track button');
  await expect(segments).toHaveCount(2);
  await page.keyboard.press('.');
  await expect.poll(() => page.evaluate(() => window.scans)).toEqual(['fast', 'frames']);
  await page.evaluate(() => window.resolveScan[1]('frames-timeout'));
  const status = await analysisInfo(dialog);
  await expect(status).toHaveAttribute('data-frames', 'failed');
  await status.locator('button').click();
  await page.waitForFunction(() => window.resolveScan.length === 3);
  await page.evaluate(() => window.resolveScan[2]());
  await expect(status).toHaveAttribute('data-frames', 'ready');
  await page.keyboard.press('Escape');
  await expectExport(dialog, true);
  expect(await video.evaluate(element => element === window.originalVideo)).toBeTruthy();
  await expect(segments.last()).toHaveAttribute('aria-pressed', 'true');
  await expect(video).toHaveJSProperty('currentTime', 9);
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(1);
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(2);
});

test('staged frame completion keeps an unchanged Fast adjustment review actionable', async ({ page }) => {
  const dialog = await staged(page);
  const video = dialog.locator('video');
  await page.evaluate(() => window.resolveScan[0]());
  await expectExport(dialog, true);
  await page.keyboard.press('.');
  await page.waitForFunction(() => window.resolveScan.length === 2);
  await markInterval(dialog, video, 7.3, 10.6);
  await page.keyboard.press('Control+Shift+s');
  const proposal = dialog.locator('.video-editor-proposal');
  await expect(proposal).toContainText('Effective 00:01.000–00:03.000');
  await page.evaluate(() => window.resolveScan[1]());
  await expect(dialog.locator('.video-analysis')).toHaveCount(0);
  await expect(proposal.locator('button').first()).toBeEnabled();
  await proposal.locator('button').first().click();
  expect(await page.evaluate(() => window.mediaCalls.find(action => action.kind === 'save')?.ranges))
    .toEqual([{ start: 8, end: 10 }]);
});

test('staged unavailable timing uses element duration and discards retired scans', async ({ page }) => {
  const dialog = await staged(page, true);
  const video = dialog.locator('video');
  await video.evaluate(element => {
    Object.defineProperty(element, 'duration', { value: 42 });
    element.dispatchEvent(new Event('durationchange'));
  });
  await expect(dialog.locator('.video-editor-seek')).toHaveAttribute('max', '42');
  await page.keyboard.press('5');
  await expect(video).toHaveJSProperty('currentTime', 21);
  await scriptedDropEvent(dialog, 'drop', ['C:/Video/new.mp4']);
  await page.waitForFunction(() => window.resolveScan.length === 2);
  await page.evaluate(() => window.resolveScan[0]('failed'));
  await expect(await analysisInfo(dialog)).toHaveAttribute('data-fast', 'pending');
  await page.keyboard.press('Escape');
  await dialog.locator('.video-editor-eject').click();
  await page.evaluate(() => window.resolveScan[1]());
  await expect(video).toHaveCount(0);
  await expect(dialog.locator('.video-editor-open')).toBeEnabled();
});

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
    window.startedMedia = [];
    bridge.invoke = (command, args) => command === 'video_editor' && kinds.includes(args.action.kind)
      ? new Promise((resolve, reject) => {
        window.startedMedia.push(args.action.kind);
        window.finishMedia[args.action.kind] = outcome => {
          delete window.finishMedia[args.action.kind];
          if (outcome === 'cancel') resolve(null);
          else if (outcome === 'conflict') reject({ code: 'DESTINATION_RESERVED' });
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

for (const language of ['en', 'ko']) test('preview geometry ' + language, async ({ page }, testInfo) => {
  await simulateMedia(page);
  if (language === 'ko') await chooseAppPreference(page, 'settings', 'language', language);
  await page.setViewportSize({ width: 1250, height: 910 });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  const capture = name => page.screenshot({ path: testInfo.outputPath(name + '.png') });
  const open = dialog.getByRole('button', { name: /Open video|비디오 열기/ });
  await expect(open).toBeEnabled();
  await capture('empty');
  await open.press('Enter');
  const save = dialog.locator('.video-editor-tools > [aria-haspopup=menu]');
  await expect(save).toBeEnabled();
  await page.keyboard.press('Control+s');
  const status = dialog.locator('.export-status');
  await expect(status).toBeVisible();
  const help = dialog.locator('.video-editor-shortcuts button');
  const eject = dialog.locator('.video-editor-eject');
  await expect(eject).toHaveAccessibleName(language === 'ko' ? '비디오 닫기' : 'Close video');
  await expect(eject).toHaveAttribute('title', await eject.getAttribute('aria-label'));
  for (const [width, height] of [[1250, 910], [390, 660]]) {
    await page.setViewportSize({ width, height });
    for (const mode of ['window', 'fullscreen']) {
      const full = mode === 'fullscreen';
      await expect(dialog).toHaveClass(full ? /video-editor-fullscreen/ : /^(?!.*video-editor-fullscreen)/);
      const preview = await dialog.locator('.video-editor-stage').boundingBox();
      console.log(language, width, mode, preview);
      await expect(save).toBeInViewport({ ratio: 1 });
      await expect(help).toBeInViewport({ ratio: 1 });
      if (!full) {
        const boxes = await Promise.all([status, help, eject, dialog.locator('.settings-close')]
          .map(locator => locator.boundingBox()));
        const [queue, keyboard, release, close] = boxes;
        await expect(dialog.locator('h1')).toHaveCSS('clip-path', 'inset(50%)');
        const saveBox = await save.boundingBox();
        const gear = await dialog.locator('.video-settings > button').boundingBox();
        expect(queue.x).toBeGreaterThanOrEqual(0);
        expect(queue.width).toBeGreaterThan(32);
        expect(queue.x + queue.width).toBeLessThanOrEqual(saveBox.x);
        expect(saveBox.x + saveBox.width).toBeLessThan(keyboard.x);
        expect(keyboard.x + keyboard.width).toBeLessThan(gear.x);
        expect(gear.x + gear.width).toBeLessThan(release.x);
        expect(keyboard.x + keyboard.width).toBeLessThan(release.x);
        expect(release.x + release.width + 12).toBeLessThan(close.x);
      }
      if (width === 1250) {
        expect(preview.height).toBeGreaterThan(full ? 703 : 566);
        const toolbar = await dialog.locator('.video-editor-tools').boundingBox();
        expect(toolbar.height).toBeLessThan(45);
      }
      await capture(width + '-' + mode);
      await help.click();
      const panel = dialog.locator('.video-editor-shortcut-list');
      await expect(panel).toBeInViewport({ ratio: 1 });
      await expect(panel).toContainText('Ctrl+Shift+S');
      expect(await panel.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      await capture(width + '-' + mode + '-help');
      await panel.press('End');
      await expect(panel.locator('li').last()).toBeInViewport();
      await page.keyboard.press('Escape');
      await page.keyboard.press('f');
    }
    await markInterval(dialog, dialog.locator('video'), 8, 11);
    await expect(dialog.locator('.video-editor-range')).toContainText('00:03.000');
    await capture(width + '-range');
    await page.keyboard.press('Escape');
  }
});

async function timelineFixture(page, boundaries) {
  await simulateMedia(page);
  await page.evaluate(points => { window.fastPoints = points; }, boundaries);
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.getByRole('button', { name: 'Open video…' }).click();
  const track = dialog.locator('.video-editor-track');
  const video = dialog.locator('video');
  await expect(track.locator('.video-editor-cut')).toBeVisible();
  return { dialog, track, video, segments: track.locator('button'),
    cut: track.locator('.video-editor-cut'), label: track.locator('.video-editor-cut-label'),
    clock: () => video.evaluate(element => element.currentTime) };
}

test('long timeline viewport edits and navigates in Korean', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 930 });
  await simulateMedia(page);
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.evaluate(landscapeFrames);
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.locator('.video-editor-open').click();
  const track = dialog.locator('.video-editor-track');
  const ruler = dialog.locator('.video-editor-ruler');
  const indicator = dialog.locator('.video-editor-navigator span');
  const seek = dialog.locator('.video-editor-seek');
  const video = dialog.locator('video');
  const labels = ruler.locator('span');
  const selected = track.locator('button[aria-pressed=true]');
  const segments = track.locator('button');
  const press = key => page.keyboard.press(key);
  const view = () => indicator.evaluate(node => [parseFloat(node.style.left), parseFloat(node.style.width)]);
  const capture = async name => {
    await expect(track.locator('img').first()).toBeVisible();
    await expect(track.locator('button > span:not(.video-editor-segment-caption)')).toHaveCount(0);
    expect(await track.locator('img').count()).toBeLessThanOrEqual(16);
    await page.evaluate(() => window.showFrame());
    await expect.poll(() => labels.evaluateAll(nodes => {
      const bounds = nodes[0].parentElement.getBoundingClientRect();
      let end = bounds.left;
      for (const node of nodes.filter(n => n.textContent)) {
        const box = node.getBoundingClientRect();
        if (box.left < end || box.right > bounds.right) return false;
        end = box.right;
      }
      return true;
    })).toBe(true);
    await dialog.screenshot({ path: info.outputPath(name + '.png') });
  };
  await expect(seek).toHaveAttribute('max', '4800');
  await press('5');
  await expect(indicator).toHaveCount(0);
  await capture('overview');
  const calls = await page.evaluate(() => window.mediaCalls.length);
  const box = await track.boundingBox();
  const x = Math.round(box.x + box.width * .25), y = box.y + 36;
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -240);
  await expect(indicator).toBeVisible();
  expect((await view())[0]).toBeCloseTo((x - box.x) / box.width * 50, 1);
  await page.mouse.wheel(0, 240);
  await expect(indicator).toHaveCount(0);
  await press('NumpadAdd');
  await press('Minus');
  await expect(indicator).toHaveCount(0);
  await ruler.hover();
  await page.mouse.wheel(0, -240);
  await expect(indicator).toBeVisible();
  await page.mouse.wheel(0, -240);
  await expect.poll(async () => (await view())[1]).toBeCloseTo(25);
  await capture('detail');
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 120);
  await page.keyboard.up('Shift');
  await expect.poll(async () => (await view())[0]).toBeGreaterThan(39);
  const shifted = (await view())[0];
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(x + 100, y);
  await page.mouse.up({ button: 'middle' });
  expect((await view())[0]).toBeLessThan(shifted);
  await expect(seek).toHaveValue('2400');
  await page.mouse.dblclick(x, y, { button: 'middle' });
  await expect(indicator).toHaveCount(0);
  const before = await page.evaluate(() => window.samples.length);
  await ruler.evaluate(node => {
    const box = node.getBoundingClientRect();
    for (let i = 0; i < 14; i++) {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true,
        clientX: box.x + box.width / 2, deltaY: -240 });
      if (node.dispatchEvent(event)) throw Error('wheel default');
    }
  });
  await expect(indicator).toBeVisible();
  expect((await view())[1] * 48).toBeCloseTo(5);
  await expect.poll(() => page.evaluate(() => window.samples.length)).toBeGreaterThan(before);
  expect(await page.evaluate(() => window.samples.length)).toBeLessThanOrEqual(before + 16);
  expect(await page.evaluate(() => window.mediaCalls.length)).toBe(calls);
  await press('0');
  await expect(seek).toHaveValue('0');
  expect((await view())[0]).toBe(0);
  await scrubTo(seek, 4800);
  await expect.poll(async () => (await view())[0] + (await view())[1]).toBeCloseTo(100);
  await scrubTo(seek, 2400);
  for (const time of [2399, 2400, 2401]) {
    await scrubTo(seek, time);
    await press('s');
  }
  await expect(segments).toHaveCount(4);
  const short = await segments.nth(1).boundingBox();
  expect(short.width).toBeCloseTo(box.width / 5, 0);
  await page.mouse.click(short.x + short.width / 2, y);
  await expect(selected).toHaveCount(1);
  expect(Number(await seek.inputValue())).toBeCloseTo(2399.5, 2);
  await scrubTo(seek, 2401.8);
  const cut = track.locator('.video-editor-cut');
  await cut.hover();
  await capture('split');
  await cut.click();
  await expect(seek).toHaveValue('2402');
  await (await videoMenu(dialog, 'bottom', 'timeline1')).click();
  await press('f');
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);
  await page.mouse.move(120, 120);
  await capture('fullscreen');
  await press('Escape');
  await expect(dialog).not.toHaveClass(/video-editor-fullscreen/);
  await page.setViewportSize({ width: 1360, height: 900 });
  await dialog.locator('.settings-close').click();
  await openAppEntry(page, 'tools', 'video-editor');
  expect((await view())[1] * 48).toBeCloseTo(5);
  const a = await segments.nth(1).boundingBox(), b = await segments.nth(2).boundingBox();
  for (const button of ['left', 'right']) {
    await page.mouse.move(a.x + 20, a.y + 32);
    await page.mouse.down({ button });
    await page.mouse.move(b.x + 20, b.y + 32);
    await page.mouse.up({ button });
    await expect(selected).toHaveCount(2);
    if (button === 'right') await press('Escape');
  }
  await page.mouse.click(a.x + 15, a.y + 34, { button: 'right' });
  await expect(selected).toHaveCount(2);
  await press('Escape');
  await press('Delete');
  await expect(seek).toHaveAttribute('max', '4798');
  await expect(segments).toHaveCount(2);
  await expect(track.locator('button > span:not(.video-editor-segment-caption)')).toHaveCount(0);
  const samples = await segments.evaluateAll(nodes => nodes.map(node =>
    [...node.querySelectorAll('img')].map(image => window.renderedSamples.get(image.src))));
  expect(samples[0].length).toBeGreaterThan(0);
  expect(samples[1].length).toBeGreaterThan(0);
  expect(samples[0].every(time => time >= 2404.5 && time < 2406)).toBe(true);
  expect(samples[1].every(time => time >= 2408 && time < 2411.5)).toBe(true);
  const right = await segments.last().boundingBox();
  await page.mouse.click(right.x + right.width / 4, right.y + 34);
  expect(await video.evaluate(node => node.currentTime)).toBeCloseTo(2408.875, 2);
  await press('Control+z');
  await expect(segments).toHaveCount(4);
  await press('Control+y');
  await expect(segments).toHaveCount(2);
  await press('Shift+Digit0');
  await expect(indicator).toHaveCount(0);
  await press('NumpadAdd');
  await expect(indicator).toBeVisible();
  const zoom = await view();
  await holdMedia(page, 'open');
  for (const outcome of ['cancel', 'fail']) {
    await press('Control+o');
    await finishMedia(page, 'open', outcome);
    await expect(seek).toBeEnabled();
    expect(await view()).toEqual(zoom);
  }
  await press('Control+o');
  await finishMedia(page, 'open', 'success');
  await expect(indicator).toHaveCount(0);
  await expect(seek).toHaveAttribute('max', '4800');
});

test('viewport follows playback crossings, permits browsing away and fits a short edit', async ({ page }) => {
  const { dialog, track, video, segments, clock } = await timelineFixture(page);
  const indicator = dialog.locator('.video-editor-navigator span');
  const seek = dialog.locator('.video-editor-seek');
  await page.keyboard.press('NumpadAdd');
  await expect(indicator).toBeVisible();
  await track.evaluate(node => node.dispatchEvent(new KeyboardEvent('keydown',
    { key: ')', shiftKey: true, bubbles: true, cancelable: true })));
  await expect(indicator).toHaveCount(0);
  await page.keyboard.press('NumpadAdd');
  const left = () => indicator.evaluate(node => parseFloat(node.style.left));
  await page.keyboard.press('k');
  await position(video, 12.5);
  await expect.poll(left).toBeCloseTo(100 / 6);
  await track.hover();
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, -500);
  await page.keyboard.up('Shift');
  await expect.poll(left).toBe(0);
  await position(video, 12.7);
  expect(await left()).toBe(0);
  expect(await clock()).toBe(12.7);
  expect(await video.evaluate(node => node.paused)).toBe(false);
  await page.keyboard.press('k');
  await scrubTo(seek, 2);
  await page.keyboard.press('s');
  await segments.first().press('Enter');
  await page.keyboard.press('Delete');
  await expect(seek).toHaveAttribute('max', '4');
  await page.keyboard.press('NumpadAdd');
  await expect(indicator).toHaveCount(0);
  await segments.first().press('Enter');
  await page.keyboard.press('Delete');
  await expect(seek).toBeDisabled();
  await page.keyboard.press('Control+z');
  await expect(seek).toHaveAttribute('max', '4');
  await expect(indicator).toHaveCount(0);
});

async function recordCanceledExports(page) {
  await page.evaluate(() => {
    window.exports = [];
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command !== 'video_editor' || args.action.kind !== 'save') return invoke(command, args);
      window.exports.push({ ...args.action, output_format: args.action.output_formats[0] });
      return null;
    };
  });
  return () => page.evaluate(() => window.exports);
}

async function markInterval(dialog, video, start, end) {
  const keyboard = dialog.page().keyboard;
  await position(video, start);
  await keyboard.press('i');
  await position(video, end);
  await keyboard.press('o');
}

async function fiveSegments(page) {
  const fixture = await timelineFixture(page);
  for (const point of [8, 9, 10, 11]) {
    await position(fixture.video, point);
    await page.keyboard.press('s');
  }
  const menu = fixture.dialog.getByRole('menu');
  const selected = () => fixture.segments.evaluateAll(nodes =>
    nodes.flatMap((node, index) => node.ariaPressed === 'true' ? ['ABCDE'[index]] : []).join(''));
  const { x, y, width } = await fixture.track.boundingBox();
  const at = elapsed => [Math.round(x + width * elapsed / 6), y + 30];
  const right = elapsed => page.mouse.click(...at(elapsed), { button: 'right' });
  return { ...fixture, at, right, selected, menu, items: menu.getByRole('menuitem') };
}

test('history traverses mixed edits with distinct adjacent boundaries, anchor and marked source positions', async ({ page }) => {
  const { dialog, track, video, segments } = await timelineFixture(page);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  const snapshot = () => dialog.evaluate(node => ({
    segments: [...node.querySelectorAll('.video-editor-track button')].map(button =>
      [button.ariaLabel, button.style.flexGrow, button.ariaPressed]),
    marks: node.querySelector('.video-editor-range [role=status]')?.textContent,
    position: node.querySelector('video').currentTime,
    duration: node.querySelector('.video-editor-time').textContent.split(' / ')[1],
  }));
  const steps = [];
  const commit = async action => {
    const before = await snapshot();
    await action();
    const after = await snapshot();
    expect(after.segments).not.toEqual(before.segments);
    steps.push({ before, after });
  };
  for (const point of [8.2, 9.1, 10.2, 11.2]) {
    await position(video, point);
    await commit(() => page.keyboard.press('s'));
  }
  expect(steps[0].after.duration).toBe(steps[0].before.duration);
  await segments.nth(2).press('Enter');
  await segments.nth(1).press('Shift+Enter');
  await commit(() => page.keyboard.press('Control+m'));
  expect(steps[4].after.duration).toBe(steps[4].before.duration);
  await segments.nth(0).press('Enter');
  await segments.nth(2).click({ modifiers: ['Control'] });
  expect(await track.locator('[aria-pressed=true]').count()).toBe(2);
  await commit(() => page.keyboard.press('Delete'));
  await markInterval(dialog, video, 9, 12);
  await commit(() => page.keyboard.press('Delete'));
  await segments.first().press('Enter');
  await commit(() => page.keyboard.press('Delete'));
  const calls = await recordCanceledExports(page);
  await saveWhole(dialog);
  expect((await calls()).at(-1).ranges).toEqual([{ start: 12, end: 13 }]);
  for (let i = steps.length - 1; i >= 0; i--) {
    await page.keyboard.press('Control+z');
    expect(await snapshot()).toEqual(steps[i].before);
    if (i === 5) {
      await segments.nth(3).press('Shift+Enter');
      expect(await track.locator('[aria-pressed=true]').count()).toBe(2);
    }
  }
  await page.keyboard.press('Control+z');
  expect(await snapshot()).toEqual(steps[0].before);
  for (const step of steps) {
    await page.keyboard.press('Control+y');
    expect(await snapshot()).toEqual(step.after);
  }
  await page.keyboard.press('Control+y');
  expect(await snapshot()).toEqual(steps.at(-1).after);
  await saveWhole(dialog);
  expect((await calls()).at(-1).ranges).toEqual([{ start: 12, end: 13 }]);
});

test('history recovers from empty with shortcuts while seeks settle', async ({ page }) => {
  const { dialog, video, segments, clock } = await timelineFixture(page);
  const seek = dialog.locator('.video-editor-seek');
  const media = await video.elementHandle();
  const calls = await page.evaluate(() => window.mediaCalls.length);
  await position(video, 8.2);
  await page.keyboard.press('s');
  await segments.nth(0).press('Shift+Enter');
  await page.keyboard.press('Delete');
  await expect(segments).toHaveCount(0);
  await expect(seek).toBeDisabled();
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(2);
  await expect(seek).toBeEnabled();
  await page.keyboard.press('Control+Shift+z');
  await expect(segments).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(2);
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('k');
  const pending = await controlSeeks(video);
  await scrubTo(seek, 3, 4);
  for (const key of ['Control+z', 'Control+Shift+z', 'Control+y', 'Control+z', 'Control+z']) {
    await page.keyboard.press(key);
  }
  await pending.settle();
  await expect(segments).toHaveCount(1);
  await expect(video).toHaveJSProperty('paused', true);
  expect(await clock()).toBeCloseTo(8.2);
  await expect(seek).toHaveValue('1.2');
  expect(await media.evaluate(node => node === document.querySelector('.video-editor video'))).toBe(true);
  expect(await page.evaluate(() => window.mediaCalls.length)).toBe(calls);
  await page.keyboard.press('s');
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(2);
});

test('history retains exactly the newest 100 structural changes', async ({ page }) => {
  const { dialog } = await timelineFixture(page);
  const result = await dialog.evaluate(async node => {
    const count = () => node.querySelectorAll('.video-editor-track button').length;
    async function press(key, ctrlKey = false) {
      node.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ctrlKey }));
      await Promise.resolve();
    }
    async function click(button, options = {}) {
      if (button.disabled) throw Error('Unexpected disabled action ' + button.outerHTML);
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, ...options }));
      await Promise.resolve();
    }
    for (let i = 0; i < 101; i++) {
      if (i % 2 === 0) await press('s');
      else {
        await click(node.querySelector('.video-editor-track button'), { shiftKey: true });
        await press('m', true);
      }
    }
    const counts = [];
    for (const key of ['z', 'y']) {
      const traversal = [];
      while (traversal.length < 102) {
        const before = count();
        await press(key, true);
        if (count() === before) break;
        traversal.push(count());
      }
      counts.push(traversal);
    }
    return counts;
  });
  const expected = Array.from({ length: 100 }, (_, i) => 1 + i % 2);
  expect(result).toEqual([expected, expected]);
});

test('history isolates Fast correction, preserves compatible modes and keeps redo until commit', async ({ page }) => {
  const { dialog, segments, video, label } = await timelineFixture(page);
  const proposal = dialog.locator('.video-editor-proposal');
  const range = dialog.locator('.video-editor-range');
  await chooseMode(dialog, 'exact');
  await position(video, 8.12);
  await page.keyboard.press('s');
  await markInterval(dialog, video, 8, 11);
  await chooseMode(dialog, 'fast');
  await page.keyboard.press('Control+z');
  await proposal.getByText('Apply').click();
  await expect(segments).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(2);
  await expectMode(dialog, 'exact');
  await expectExport(dialog, true);
  await expect(range).toContainText('Duration 00:03.000');
  await chooseMode(dialog, 'fast');
  await page.keyboard.press('Control+y');
  await proposal.getByText('Cancel').click();
  await segments.first().press('Enter');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowLeft');
  await label.click();
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(1);
  await expectMode(dialog, 'exact');
  await expect(range).toContainText('Duration 00:03.000');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await chooseMode(dialog, 'fast');
  await markInterval(dialog, video, 7.1, 7.2);
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await chooseMode(dialog, 'fast');
  await markInterval(dialog, video, 8.3, 10.6);
  await page.keyboard.press('Delete');
  await proposal.getByText('Apply').click();
  await page.keyboard.press('Control+y');
  await expect(dialog.getByText('/ 00:03.000')).toBeVisible();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(range).toContainText('Duration 00:02.300');
  await expect(segments).toHaveCount(1);
  await page.keyboard.press('Control+y');
  await expect(dialog.getByText('/ 00:03.000')).toBeVisible();
  await expect(segments).toHaveCount(2);
});

test('history survives saves, canceled and failed acquisitions, then resets on replacement and release', async ({ page }) => {
  const { dialog, segments, video } = await timelineFixture(page);
  await page.keyboard.press('s');
  await page.keyboard.press('Control+z');
  await expectMode(dialog, 'fast');
  await chooseMode(dialog, 'exact');
  await holdMedia(page, 'open', 'save');
  for (const key of ['Control+s', 'Control+Shift+s', 'Control+s']) {
    await page.keyboard.press(key);
    await page.keyboard.press('Control+y');
    await expect(segments).toHaveCount(1);
    await finishMedia(page, 'save');
  }
  expect(await page.evaluate(() => window.mediaCalls.filter(call => call.kind === 'save').length)).toBe(3);
  for (const outcome of ['cancel', 'fail']) {
    await page.keyboard.press('Control+o');
    await page.keyboard.press('Control+y');
    await expect(segments).toHaveCount(1);
    await finishMedia(page, 'open', outcome);
  }
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(2);
  await page.keyboard.press('Control+o');
  await finishMedia(page, 'open');
  await expect(segments).toHaveCount(1);
  await expect(dialog.locator('.video-editor-cut')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(1);
  await page.keyboard.press('s');
  await page.keyboard.press('Control+z');
  await dialog.locator('.video-editor-eject').click();
  await expect(video).toHaveCount(0);
  await page.keyboard.press('Control+o');
  await finishMedia(page, 'open');
  await expect(dialog.locator('.video-editor-cut')).toBeVisible();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(1);
});

test('editor-owned shortcuts prevent defaults and ignore repeat, text, composition and overlays', async ({ page }) => {
  await simulateMedia(page);
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await expect(dialog.locator('.video-editor-open')).toBeEnabled();
  await holdMedia(page, 'open');
  await page.keyboard.press('Control+o');
  await finishMedia(page, 'open', 'cancel');
  await expect(dialog.locator('.video-editor-open')).toBeEnabled();
  await page.keyboard.press('Control+o');
  await finishMedia(page, 'open');
  const segments = dialog.locator('.video-editor-track button');
  await expect(segments.first()).toBeEnabled();
  const saves = await recordCanceledExports(page);
  const exercise = () => dialog.evaluate(node => {
    const input = node.appendChild(document.createElement('textarea'));
    const keys = [{ key: 's' }, { key: 'Delete' }, { key: 'o', ctrlKey: true },
      { key: 's', ctrlKey: true }, { key: 's', shiftKey: true, ctrlKey: true }];
    const dispatch = (target, key, modifiers) => target.dispatchEvent(new KeyboardEvent('keydown',
      { bubbles: true, cancelable: true, ...key, ...modifiers }));
    const guarded = keys.every(key => dispatch(input, key) && dispatch(node, key, { isComposing: true })
      && !dispatch(node, key, { repeat: true }));
    input.remove();
    return guarded;
  });
  expect(await exercise()).toBe(true);
  await dialog.locator('.video-editor-shortcuts button').click();
  for (const key of ['s', 'Control+s', 'Control+o', 'Delete']) await page.keyboard.press(key);
  await page.keyboard.press('Escape');
  await page.keyboard.press('i');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+Shift+s');
  await expect(segments).toHaveCount(1);
  expect(await saves()).toEqual([]);
  expect(await page.evaluate(() => window.startedMedia)).toEqual(['open', 'open']);
});

test('history shortcuts respect composition, text fields, menus and hidden editor focus', async ({ page }) => {
  const { dialog, segments } = await timelineFixture(page);
  await page.keyboard.press('s');
  const workspace = dialog.locator('.video-editor-workspace');
  const ignored = (node, hidden) => {
    const key = (target, options = {}) => target.dispatchEvent(new KeyboardEvent('keydown',
      { bubbles: true, cancelable: true, ctrlKey: true, key: 'z', ...options }));
    if (hidden) return key(node);
    const input = node.appendChild(document.createElement('textarea'));
    const results = [key(input), key(node, { isComposing: true }), key(node, { altKey: true }), key(node, { key: '1' })];
    input.remove();
    return results.every(Boolean);
  };
  expect(await workspace.evaluate(ignored, false)).toBe(true);
  await expect(segments).toHaveCount(2);
  await segments.first().click({ button: 'right' });
  await expect(dialog.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+z');
  expect(await page.evaluate(() => window.mediaCalls.some(call => call.kind === 'save'))).toBe(false);
  await expect(segments).toHaveCount(2);
  await dialog.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(dialog.getByRole('menu')).toHaveCount(0);
  await expect(segments).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(1);
  await dialog.locator('.settings-close').click();
  await expect(dialog).toBeHidden();
  expect(await workspace.evaluate(ignored, true)).toBe(true);
  const composer = page.locator('.composer textarea:visible').first();
  await composer.click();
  await page.keyboard.type('x');
  await page.keyboard.press('Control+z');
  await expect(composer).toHaveValue('');
  await page.keyboard.press('Control+y');
  await expect(composer).toHaveValue('x');
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(segments).toHaveCount(1);
  await page.keyboard.press('Control+Shift+z');
  await expect(segments).toHaveCount(2);
});

test('history shortcuts and keyboard help stay accessible in narrow Korean fullscreen', async ({ page }, testInfo) => {
  await simulateMedia(page);
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.setViewportSize({ width: 390, height: 660 });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.locator('.video-editor-open').click();
  await page.keyboard.press('s');
  await page.keyboard.press('f');
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);
  await page.keyboard.press('Control+z');
  await expect(dialog.locator('.video-editor-track button')).toHaveCount(1);
  await page.keyboard.press('Control+y');
  await dialog.locator('.video-editor-shortcuts button').click();
  await expect(dialog.getByText('Ctrl+Z', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Ctrl+Y / Ctrl+Shift+Z')).toBeVisible();
  await dialog.screenshot({ path: testInfo.outputPath('history-ko.png') });
  await page.keyboard.press('Escape');
  await expect(dialog.locator('.video-editor-shortcut-list')).toHaveCount(0);
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);
});

test('secondary clicks use committed selections, preserve the anchor and submit once', async ({ page }) => {
  const { selected, at, right, clock, items, menu, segments } = await fiveSegments(page);
  const calls = await recordCanceledExports(page);
  await page.mouse.click(...at(1.5));
  await page.keyboard.down('Control');
  await right(3.5);
  await page.keyboard.up('Control');
  expect(await selected()).toBe('BD');
  expect(await clock()).toBeCloseTo(8.5, 2);
  await page.keyboard.press('Escape');
  await right(1.4);
  await expect(items).toHaveText(['Export Selection', 'Merge', 'Delete']);
  await expect(items.nth(1)).toBeDisabled();
  expect(await selected()).toBe('BD');
  const time = await clock();
  expect(time).toBeCloseTo(8.4, 2);
  for (const key of ['Delete', 'k', '.', 'ArrowDown', 'Home']) await page.keyboard.press(key);
  expect(await clock()).toBe(time);
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect.poll(calls).toMatchObject([{ ranges: [{ start: 8, end: 9 }, { start: 10, end: 11 }] }]);
  expect(await selected()).toBe('BD');
  await page.keyboard.down('Shift');
  await right(4.5);
  await page.keyboard.up('Shift');
  expect(await selected()).toBe('DE');
  expect(await clock()).toBe(time);
  await right(2.5);
  expect(await selected()).toBe('C');
  await page.keyboard.press('Escape');
  await page.keyboard.down('Meta');
  await right(2.5);
  await page.keyboard.up('Meta');
  expect(await selected()).toBe('');
  await expect(items).toHaveCount(3);
  await expect(menu.locator(':enabled')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(segments).toHaveCount(5);
});

test('secondary span feedback, release coordinates, cancellation and merge', async ({ page }) => {
  const { at, selected, clock, menu, items, segments, track } = await fiveSegments(page);
  const time = await clock();
  const button = 'right';
  for (const [from, to] of [[2.5, 4.5], [4.5, 2.5]]) {
    await page.mouse.move(...at(from));
    await page.mouse.down({ button });
    await expect(menu).toHaveCount(0);
    await page.mouse.move(...at(to), { steps: 5 });
    expect(await selected()).toBe('CDE');
    await expect(menu).toHaveCount(0);
    await page.mouse.up({ button });
    await expect(menu).toHaveCount(1);
    expect(await selected()).toBe('CDE');
    expect(await clock()).toBe(time);
    const box = await menu.boundingBox();
    expect(Math.abs(box.x - Math.min(at(to)[0], page.viewportSize().width - box.width - 4))).toBeLessThan(1);
    await page.keyboard.press('Escape');
    await expect(track).toBeFocused();
  }
  for (const event of ['pointercancel', 'lostpointercapture']) {
    await page.mouse.move(...at(.5));
    await page.mouse.down({ button });
    await page.mouse.move(...at(1.5));
    await track.dispatchEvent(event, { pointerId: 1 });
    await page.mouse.up({ button });
    await expect(menu).toHaveCount(0);
    expect(await selected()).toBe('CDE');
  }
  await page.mouse.move(...at(2.5));
  await page.mouse.down({ button });
  await page.mouse.move(page.viewportSize().width - 1, 10);
  await page.mouse.up({ button });
  await items.nth(1).click();
  await expect(segments).toHaveCount(3);
  await expect(menu).toHaveCount(0);
});

test('secondary and primary clicks resolve the same final side of a boundary', async ({ page }) => {
  const { track, at, selected, menu, clock, video } = await fiveSegments(page);
  const bounds = await track.boundingBox();
  const x = Math.round(bounds.x + bounds.width / 3);
  const y = at(0)[1];
  for (const button of ['left', 'right']) {
    await position(video, 11.2);
    await page.mouse.move(x - 2, y);
    await page.mouse.down({ button });
    await page.mouse.move(x + 2, y);
    await page.mouse.up({ button });
    expect(await selected()).toBe('C');
    expect(await clock()).toBeCloseTo(7 + (x + 2 - bounds.x) * 6 / bounds.width, 6);
    await expect(menu).toHaveCount(button === 'right' ? 1 : 0);
  }
  await page.mouse.click(...at(.4));
  await expect(menu).toHaveCount(0);
  expect(await selected()).toBe('A');
});

test('secondary split captures the proposal above marks and invalidates on change', async ({ page }) => {
  const { dialog, video, segments, cut, clock } = await timelineFixture(page);
  await markInterval(dialog, video, 8, 11);
  await position(video, 8.8);
  const box = await cut.boundingBox();
  const menu = dialog.getByRole('menu');
  await page.mouse.move(box.x + box.width - 2, box.y + 30);
  await page.mouse.down({ button: 'right' });
  await position(video, 11.7);
  await page.mouse.up({ button: 'right' });
  await expect(menu).toHaveText('Split');
  expect(await clock()).toBe(9);
  await expect(segments).toHaveCount(1);
  await position(video, 10);
  await expect(menu).toHaveCount(0);
  await expect(segments).toHaveCount(1);
  await cut.click({ button: 'right' });
  await menu.getByText('Split').click();
  await expect(segments).toHaveCount(2);
  await expect(segments.first()).toHaveAccessibleName(/00:03/);
});

test('secondary interval export reviews Fast, preserves marks and uses dedicated commands', async ({ page }) => {
  const { dialog, video, segments, clock, track } = await timelineFixture(page);
  const calls = await recordCanceledExports(page);
  const items = dialog.getByRole('menuitem');
  const right = async () => {
    const box = await track.boundingBox();
    await page.mouse.click(box.x + box.width / 4, box.y + 30, { button: 'right' });
  };
  await page.keyboard.press('i');
  await right();
  await expect(items.first()).toBeDisabled();
  await expect(items.last()).toBeDisabled();
  await page.keyboard.press('Escape');
  await markInterval(dialog, video, 11, 8);
  await right();
  await expect(items.last()).toBeDisabled();
  await page.keyboard.press('Escape');
  await markInterval(dialog, video, 7.3, 10.6);
  await right();
  expect(await clock()).toBeCloseTo(8.5, 2);
  await expect(items).toHaveText(['Export Selected Range', 'Delete Selected Range', 'Clear Range']);
  await items.first().click();
  await expect(dialog.locator('.video-editor-proposal')).toContainText('Effective 00:01.000–00:03.000');
  await right();
  await expect(items).toHaveCount(0);
  await page.keyboard.press('Escape');
  await right();
  await items.first().click();
  await dialog.getByText('Accept and Save As…').click();
  expect(await calls()).toMatchObject([{ ranges: [{ start: 8, end: 10 }] }]);
  await right();
  await items.last().click();
  await expect(track.locator('.video-editor-interval')).toHaveCount(0);
  await markInterval(dialog, video, 8, 10);
  await right();
  await items.nth(1).click();
  await expect(segments).toHaveCount(2);
  await expect(track.locator('.video-editor-interval')).toHaveCount(0);
});

test('secondary menu stays visible at edges and consumes Escape before fullscreen', async ({ page }, testInfo) => {
  const { dialog, track, menu, items, video, segments } = await fiveSegments(page);
  await (await videoMenu(dialog, 'bottom', 'timeline1')).click();
  // Fullscreen changes the track's origin and width.
  const right = async elapsed => {
    const { x, y, width } = await track.boundingBox();
    await page.mouse.click(x + width * elapsed / 6, y + 30, { button: 'right' });
  };
  for (const fullscreen of [false, true]) {
    if (fullscreen) {
      await page.keyboard.press('f');
      await dialog.locator('.video-bottom').evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
    }
    await position(video, 8.5);
    for (const t of [.1, 5.9]) {
      const before = await track.boundingBox();
      await right(t);
      await expect(items.last()).toBeInViewport({ ratio: 1 });
      expect(await track.boundingBox()).toEqual(before);
      await expect(items.first()).toBeFocused();
      await menu.screenshot({ path: testInfo.outputPath('menu-' + fullscreen + '-' + t + '.png') });
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(track).toBeFocused();
    }
  }
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);
  await right(.5);
  await items.last().click();
  await expect(segments).toHaveCount(4);
});

test('secondary compact Korean menu keeps dark theme, focus and mark priority', async ({ page }, testInfo) => {
  await simulateMedia(page);
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.setViewportSize({ width: 390, height: 620 });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.locator('.video-editor-open').click();
  const track = dialog.locator('.video-editor-track');
  const menu = dialog.getByRole('menu');
  await track.locator('button').click({ button: 'right' });
  await expect(menu.getByRole('menuitem')).toHaveText(['선택 구간 내보내기', '병합', '삭제']);
  await dialog.screenshot({ path: testInfo.outputPath('compact-menu.png') });
  await page.keyboard.press('Escape');
  await position(dialog.locator('video'), 8.98);
  await checkSplitHover(page, track, testInfo);
  await dialog.locator('.video-editor-workspace').focus();
  await expect(menu).toHaveCount(0);
  await markInterval(dialog, dialog.locator('video'), 8, 11);
  await track.locator('button').click({ button: 'right' });
  await expect(menu.getByRole('menuitem').first()).toHaveText('선택 범위 내보내기');
  await page.keyboard.press('Escape');
  await expect(track.locator('.video-editor-interval')).toHaveCount(1);
});

test('secondary ownership ends on interruption, source replacement and close', async ({ page }) => {
  const { dialog, track, at, right, menu, selected, segments } = await fiveSegments(page);
  const calls = await recordCanceledExports(page);
  await page.mouse.move(...at(.5));
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(...at(2.5));
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.up({ button: 'right' });
  expect(await selected()).toBe('E');
  await expect(menu).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await right(1.5);
  await expect(menu).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog.locator('.video-editor-shortcut-list')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(track).toBeVisible();
  await right(3.5);
  await page.keyboard.press('Control+o');
  await expect(menu).toBeVisible();
  await scriptedDropEvent(dialog, 'drop', ['C:/Selected/replacement.mkv']);
  await expect(segments).toHaveCount(1);
  await expect(menu).toHaveCount(0);
  await right(2.5);
  await expect(menu).toHaveCount(1);
  await dialog.locator('.settings-close').evaluate(button => button.click());
  await expect(page.locator('dialog.video-editor[open]')).toHaveCount(0);
  expect(await calls()).toEqual([]);
});

test('export scope follows timeline order with independent full and selection formats', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  for (const point of [8, 9, 10, 11]) {
    await position(video, point);
    await page.keyboard.press('s');
  }
  const calls = await recordCanceledExports(page);
  const toggle = index => segments.nth(index).click({ modifiers: ['Control'], position: { x: 20, y: 20 } });
  await toggle(4);
  await expectExport(dialog, false, 'segments');
  await expectExport(dialog, true);
  await segments.nth(3).click();
  await expectExport(dialog, true, 'segments');
  await page.keyboard.press('Control+Shift+s');
  await toggle(1);
  await page.keyboard.press('Control+Shift+s');
  await saveWhole(dialog);
  await expect(segments).toHaveCount(5);
  expect(await segments.evaluateAll(nodes => nodes.map(node => node.ariaPressed)))
    .toEqual(['false', 'true', 'false', 'true', 'false']);
  await toggle(2);
  await page.keyboard.press('Control+Shift+s');
  await toggle(0);
  await toggle(4);
  await expectExport(dialog, true, 'segments');
  await page.keyboard.press('Control+Shift+s');
  const b = { start: 8, end: 9 }, d = { start: 10, end: 11 };
  const whole = { output_format: 'mkv', ranges: [{ start: 7, end: 13 }] };
  expect(await calls()).toMatchObject([
    { output_format: 'mov', ranges: [d] }, { output_format: 'mov', ranges: [b, d] }, whole,
    { output_format: 'mov', ranges: [{ start: 8, end: 11 }] }, whole,
  ]);
});

test('held Escape dismisses one video menu layer per press in fullscreen', async ({ page }) => {
  const { dialog } = await timelineFixture(page);
  const stage = dialog.locator('.video-editor-stage');
  await stage.focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveClass(/fullscreen/);
  const bottom = await videoMenu(dialog, 'bottom');
  await bottom.focus();
  await page.keyboard.down('Enter');
  await expect(dialog.locator('[data-context-item=timeline0]')).toBeFocused();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(bottom).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.down('Escape');
  await expect(bottom).toBeFocused();
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  await expect(bottom).toHaveAttribute('aria-expanded', 'false');
  await expect(bottom).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(stage).toBeFocused();
  await expect(dialog).toHaveClass(/fullscreen/);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toHaveClass(/fullscreen/);
});

test('save restrictions remain readable by keyboard and outside clicks respect focus', async ({ page }) => {
  const { dialog } = await timelineFixture(page);
  const save = dialog.locator('.video-editor-tools > [aria-haspopup=menu]');
  const stage = dialog.locator('.video-editor-stage');
  await page.keyboard.press('i');
  for (const origin of [save, stage]) {
    if (origin === save) await save.click();
    else await videoMenu(dialog, 'mode');
    await page.keyboard.press('End');
    if (origin === stage) for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowUp');
    const blocked = dialog.locator('[data-context-item=marked]');
    await expect(blocked).toBeFocused();
    await expect(blocked).toBeDisabled();
    const shortcut = blocked.locator('.hub-context-menu-detail');
    expect(await shortcut.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect((await shortcut.boundingBox()).y).toBeLessThan((await blocked.boundingBox()).y + 20);
    expect(await blocked.evaluate(el => getComputedStyle(el, '::after').content)).toContain(
      await blocked.getAttribute('aria-description'));
    await page.keyboard.press('Enter');
    await expect(blocked).toBeFocused();
    await dialog.locator('.video-editor-time').click();
    await expect(origin).toBeFocused();
  }
  await save.click();
  await dialog.locator('.video-editor-transport button').first().click();
  await expect(dialog.locator('.video-editor-transport button').first()).toBeFocused();
});

test('fullscreen stacks mark feedback and confirmations for both bottoms', async ({ page }) => {
  const { dialog, video } = await timelineFixture(page);
  await markInterval(dialog, video, 7.31, 10.63);
  await page.keyboard.press('f');
  for (const variant of ['timeline0', 'timeline1']) {
    await (await videoMenu(dialog, 'bottom', variant)).click();
    await page.keyboard.press('Control+Shift+s');
    const proposal = dialog.locator('.video-editor-proposal');
    await expect(proposal).toBeVisible();
    const range = dialog.locator('.video-editor-range');
    const box = await range.boundingBox();
    expect((await proposal.boundingBox()).y).toBeGreaterThanOrEqual(box.y + box.height);
    await proposal.getByText('Accept and Save As…').click({ trial: true });
    await proposal.getByText('Cancel').click();
    await (await videoMenu(dialog, 'mode', 'exact')).click();
    const note = dialog.locator('.video-editor-note');
    await expect(note).toBeInViewport({ ratio: 1 });
    const snapped = await range.boundingBox();
    expect((await note.boundingBox()).y).toBeGreaterThanOrEqual(snapped.y + snapped.height);
    await (await videoMenu(dialog, 'mode', 'fast')).click();
  }
});

test('marks block fallback and Fast adjustment reviews only the proposed export', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  const calls = await recordCanceledExports(page);
  await page.keyboard.press('i');
  await expectExport(dialog, false, 'marked');
  for (const pair of [[9, 9], [11, 9], [8.3, 8.9]]) {
    await markInterval(dialog, video, ...pair);
    await expectExport(dialog, false, 'marked');
    await page.keyboard.press('Control+Shift+s');
    expect(await calls()).toEqual([]);
    await expectExport(dialog, true);
  }
  await markInterval(dialog, video, 7.3, 10.6);
  await expectExport(dialog, true, 'marked');
  await page.keyboard.press('Control+Shift+s');
  const proposal = dialog.locator('.video-editor-proposal');
  await expect(proposal).toContainText('Requested 00:00.300–00:03.600 → Effective 00:01.000–00:03.000');
  await expect(proposal).toContainText('Duration 00:02.000');
  await expectExport(dialog, false);
  await proposal.getByText('Cancel').click();
  expect(await calls()).toEqual([]);
  await page.keyboard.press('Control+Shift+s');
  await proposal.getByText('Accept and Save As…').click();
  await page.keyboard.press('Control+s');
  expect(await calls()).toMatchObject([
    { ranges: [{ start: 8, end: 10 }], mode: 'fast', output_format: 'mov' },
    { ranges: [{ start: 7, end: 13 }], mode: 'fast', output_format: 'mkv' },
  ]);
  await expect(segments).toHaveCount(1);
  await expect(segments).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('.video-editor-range')).toContainText('Duration 00:03.300');
});

test('Exact marks intersect retained material and survive canceled structural projection', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  const calls = await recordCanceledExports(page);
  await chooseMode(dialog, 'exact');
  await position(video, 8);
  await page.keyboard.press('s');
  await markInterval(dialog, video, 7.14, 10.89);
  await page.keyboard.press('Control+Shift+s');
  await markInterval(dialog, video, 8.12, 9.2);
  await page.keyboard.press('Delete');
  await markInterval(dialog, video, 7, 13);
  await page.keyboard.press('Control+Shift+s');
  await markInterval(dialog, video, 7.05, 11);
  const snapshot = () => segments.evaluateAll(nodes => nodes.map(node => [node.ariaLabel, node.ariaPressed]));
  const before = await snapshot();
  await chooseMode(dialog, 'fast');
  const review = dialog.locator('.video-editor-proposal');
  await review.getByText('Cancel').click();
  expect(await snapshot()).toEqual(before);
  await expectMode(dialog, 'exact');
  await page.keyboard.press('Control+Shift+s');
  expect(await calls()).toMatchObject([
    { ranges: [{ start: 7.18, end: 10.9 }] },
    { ranges: [{ start: 7, end: 8.12 }, { start: 9.2, end: 13 }] },
    { ranges: [{ start: 7.05, end: 8.12 }, { start: 9.2, end: 11 }] },
  ]);
  await chooseMode(dialog, 'fast');
  await review.getByText('Apply').click();
  await expectMode(dialog, 'fast');
  await expect(dialog.locator('.video-editor-range')).toBeVisible();
  await expectExport(dialog, false, 'marked');
  await markInterval(dialog, video, 7, 11);
  await page.keyboard.press('Control+Shift+s');
  expect((await calls()).at(-1).ranges).toEqual([{ start: 7, end: 8 }, { start: 10, end: 11 }]);
});

test('unsafe decode joins and byte-only trims block only selection export', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  const reopen = () => page.keyboard.press('Control+o');
  await page.evaluate(() => { window.rejectJoin = true; });
  await reopen();
  for (const point of [8, 10]) {
    await position(video, point);
    await page.keyboard.press('s');
  }
  await segments.first().click({ modifiers: ['Control'] });
  await expectExport(dialog, false, 'segments');
  await page.keyboard.press('Control+Shift+s');
  await expect(dialog.locator('.video-notice')).toContainText('cannot be joined');
  await expectExport(dialog, true);
  await page.evaluate(() => { window.byteOnly = true; });
  await reopen();
  await markInterval(dialog, video, 8, 10);
  await expectExport(dialog, false, 'marked');
  await page.keyboard.press('Control+Shift+s');
  await expect(dialog.locator('.video-notice')).toContainText('Exact save is available');
  await expectExport(dialog, true);
  await chooseMode(dialog, 'exact');
  await expectExport(dialog, true, 'marked');
});

test('a selection request owns saving through failure, retry and result review', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  await position(video, 9);
  await page.keyboard.press('s');
  await markInterval(dialog, video, 8, 10);
  await holdMedia(page, 'save');
  await dialog.evaluate(node => {
    for (const repeat of [false, true, false]) {
      node.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true, cancelable: true, key: 's', ctrlKey: true, shiftKey: true, repeat,
      }));
    }
    document.querySelector('.video-editor-tools > [aria-haspopup=menu]').click();
  });
  await expectExport(dialog, false, 'marked');
  await expectExport(dialog, false);
  await expect(dialog.locator('.video-editor-loading')).toBeHidden();
  await finishMedia(page, 'save');
  await dialog.locator('.export-status').click();
  await expect(page.locator('.export-list')).toContainText('DESTINATION_EXISTS');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+s');
  await expect(segments).toHaveCount(2);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.startedMedia)).toEqual(['save']);
  await page.keyboard.press('Control+Shift+s');
  await finishMedia(page, 'save', 'conflict');
  await expect(dialog.locator('.video-editor-issue')).toContainText('DESTINATION_RESERVED');
  await expect(dialog.locator('.video-editor-range')).toContainText('Duration 00:02.000');
  await expect(segments).toHaveCount(2);
  await expect(segments.last()).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+Shift+s');
  await finishMedia(page, 'save');
  await page.waitForFunction(() => !!window.finishSave);
  await page.evaluate(() => window.finishSave());
  await dialog.locator('.export-status').click();
  await expect(page.locator('.export-list .video-editor-result')).toContainText('00:02.000');
  await page.keyboard.press('Escape');
  await expect(dialog.locator('.video-editor-range')).toContainText('Duration 00:02.000');
  await expect(segments.last()).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => window.mediaCalls.filter(call => call.kind === 'save').map(call => call.ranges)))
    .toEqual([[{ start: 8, end: 10 }], [{ start: 8, end: 10 }]]);
});

test('background export leaves playback, history, source and dismissal independent', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  const save = dialog.locator('.video-editor-tools > [aria-haspopup=menu]');
  await page.evaluate(() => { window.holdQueue = true; });
  await page.keyboard.press('Control+s');
  await page.keyboard.press('Control+s');
  const status = dialog.locator('.export-status');
  await expect(status).toHaveAttribute('data-running', '1');
  await expect(dialog.locator('.video-editor-loading')).toBeHidden();
  await dialog.locator('.video-editor-transport button').first().click();
  await expect(video).toHaveJSProperty('paused', false);
  await dialog.locator('.video-editor-transport button').first().click();
  await expect(video).toHaveJSProperty('paused', true);
  await dialog.getByRole('slider', { name: 'Seek in the edited video' }).press('Home');
  await position(video, 9);
  await page.keyboard.press('s');
  await expect(segments).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(1);
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(2);
  await chooseMode(dialog, 'exact');
  await page.keyboard.press('Control+Shift+s');
  await expect(status).toHaveAttribute('data-queued', '1');
  await markInterval(dialog, video, 8, 10);
  await page.keyboard.press('Control+s');
  await expect(status).toHaveAttribute('data-queued', '2');
  await dialog.locator('.video-editor-eject').click();
  await expect(video).toHaveCount(0);
  await dialog.locator('.video-editor-open').click();
  await expect(dialog.locator('.video-editor-cut')).toBeVisible();
  await saveWhole(dialog);
  await expect(status).toHaveAttribute('data-queued', '3');
  await dialog.locator('.settings-close').click();
  await expect(dialog).toBeHidden();
  await page.locator('.toolbar > .export-status').click();
  const list = page.locator('.export-list');
  await expect(list.locator('article')).toHaveCount(5);
  await list.getByText('Cancel waiting export').first().click();
  await expect(list.locator('[data-state="canceled"]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(status).toHaveAttribute('data-queued', '2');
  await expect(segments).toHaveCount(1);
  await position(video, 10);
  await page.evaluate(() => window.finishSave());
  await expect(status).toHaveAttribute('data-running', '0');
  await expect(video).toHaveJSProperty('currentTime', 10);
  await expect(segments).toHaveCount(1);
  const calls = await page.evaluate(() => window.mediaCalls.filter(call => call.kind === 'save'));
  expect(calls[2]).toMatchObject({ mode: 'exact', output_format: 'mp4', ranges: [{ start: 9, end: 13 }] });
  expect(calls[3]).toMatchObject({ mode: 'exact', ranges: [{ start: 7, end: 13 }] });
  expect(calls[4].asset_key).not.toBe(calls[2].asset_key);
});

test('replacing a source discards export review and blocks stale acceptance', async ({ page }) => {
  const { dialog, video } = await timelineFixture(page);
  const calls = await recordCanceledExports(page);
  await markInterval(dialog, video, 7.2, 10.6);
  await page.keyboard.press('Control+Shift+s');
  await expect(dialog.locator('.video-editor-proposal')).toBeVisible();
  await page.keyboard.press('Control+o');
  await expect(dialog.locator('.video-editor-proposal')).toBeVisible();
  await scriptedDropEvent(dialog, 'drop', ['C:/Selected/replacement.mkv']);
  await expect(dialog.locator('.video-editor-proposal')).toHaveCount(0);
  await expectExport(dialog, true, 'segments');
  await expect(dialog.locator('.video-editor-range')).toHaveCount(0);
  expect(await calls()).toHaveLength(0);
});

test('a Fast adjustment removing both marks cannot expose a wider segment export', async ({ page }) => {
  const { dialog, video } = await timelineFixture(page);
  await chooseMode(dialog, 'exact');
  await markInterval(dialog, video, 7, 7.18);
  await page.keyboard.press('Delete');
  await markInterval(dialog, video, 7.18, 7.18);
  await chooseMode(dialog, 'fast');
  await dialog.locator('.video-editor-proposal').getByText('Apply').click();
  await expectExport(dialog, false, 'segments');
  await expectExport(dialog, true);
});

test('compatible mode changes preserve marks and empty selection across repeated switches', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  await segments.first().click({ modifiers: ['Control'] });
  const range = dialog.locator('.video-editor-range');
  await position(video, 7.14);
  await page.keyboard.press('i');
  await position(video, 10.89);
  await page.keyboard.press('o');
  const original = await range.innerText();
  for (let i = 0; i < 2; i++) {
    await chooseMode(dialog, 'exact');
    await expect(range).toContainText('00:00.180', { timeout: 1500 });
    await expect(range).toContainText('00:03.900');
    await chooseMode(dialog, 'fast');
    expect(await range.innerText()).toBe(original);
    await expect(segments.first()).toHaveAttribute('aria-pressed', 'false');
  }
});

test('range marks protect segments and Escape dismisses one layer at a time', async ({ page }, testInfo) => {
  const { dialog, track, segments } = await timelineFixture(page);
  const range = dialog.locator('.video-editor-range');
  await page.keyboard.press('s');
  await page.keyboard.press('End');
  await page.keyboard.press('i');
  await expect(range).toContainText('Set both points');
  await page.keyboard.press('o');
  await expect(range).toContainText('Out must follow In');
  await page.keyboard.press('Home');
  await page.keyboard.press('o');
  await expect(range).toContainText('Out must follow In');
  await page.keyboard.press('Delete');
  await expect(segments).toHaveCount(2);
  await page.keyboard.press('i');
  await page.keyboard.press('End');
  await page.keyboard.press('o');
  await expect(range).toContainText('Duration 00:06.000');
  await expectExport(dialog, true, 'marked');
  await (await videoMenu(dialog, 'bottom', 'timeline1')).click();
  for (const fullscreen of [false, true]) {
    if (fullscreen) await page.keyboard.press('f');
    if (fullscreen) await expect(dialog).toHaveClass(/video-editor-fullscreen/);
    else await expect(dialog).not.toHaveClass(/video-editor-fullscreen/);
    const bounds = await track.boundingBox();
    for (const [edge, fraction] of [['in', 0], ['out', 1]]) {
      const mark = track.locator('.video-editor-' + edge);
      await expect(mark).toHaveCSS('pointer-events', 'none');
      const box = await mark.boundingBox();
      expect(Math.abs(box.x + box.width * fraction - bounds.x - bounds.width * fraction)).toBeLessThan(1);
    }
    await track.screenshot({ path: testInfo.outputPath('range-' + fullscreen + '.png') });
  }
  await dialog.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await page.keyboard.press('Escape');
  await expect(range).toContainText('Duration');
  await dialog.locator('.video-editor-stage').focus();
  await page.mouse.move(220, 210);
  await expect(dialog).toHaveClass(/video-idle/);
  await expect(range).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toHaveClass(/video-editor-fullscreen/);
  await expect(range).toBeVisible();
  await expect(segments.last()).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(range).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.video-editor[open]')).toHaveCount(0);
});

test('range trims through each sequence edge and only Close video clears marks', async ({ page }) => {
  const { dialog, clock, video } = await timelineFixture(page);
  await page.keyboard.press('i');
  await position(video, 9);
  await page.keyboard.press('o');
  await page.keyboard.press('Home');
  await page.keyboard.press('Delete');
  await expect.poll(clock).toBe(9);
  await position(video, 11);
  await page.keyboard.press('i');
  await page.keyboard.press('End');
  await page.keyboard.press('o');
  await page.keyboard.press('Delete');
  await expect.poll(clock).toBe(10.9);
  await expect(dialog.getByText('/ 00:02.000')).toBeVisible();
  await page.keyboard.press('o');
  await expect(dialog.locator('.video-editor-range')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('dialog.video-editor[open]')).toHaveCount(0);
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(dialog.locator('.video-editor-range')).toBeVisible();
  await expect(dialog.getByText('/ 00:02.000')).toBeVisible();
  const release = dialog.getByRole('button', { name: 'Close video' });
  await release.click();
  await expect(dialog.locator('video')).toHaveCount(0);
  await expect(release).toBeDisabled();
  await dialog.getByRole('button', { name: 'Open video…' }).click();
  await expect(dialog.locator('.video-editor-range')).toHaveCount(0);
  await expect(dialog.getByText('/ 00:06.000')).toBeVisible();
});

test('range deletion previews Fast projection and preserves marks until committed', async ({ page }) => {
  const { dialog, segments, video, clock } = await timelineFixture(page);
  await position(video, 8.3);
  await page.keyboard.press('i');
  await position(video, 10.6);
  await page.keyboard.press('o');
  await page.keyboard.press('Delete');
  const proposal = dialog.locator('.video-editor-proposal');
  await expect(proposal).toContainText('00:00.000–00:01.000, 00:04.000–00:06.000');
  await expect(segments).toHaveCount(1);
  await expect(proposal).toContainText('Requested removal · Source intervals 00:01.300–00:03.600');
  await dialog.locator('.settings-close').click();
  await expect(dialog).toBeHidden();
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(proposal.getByText('Apply')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(proposal).toHaveCount(0);
  await page.keyboard.press('Delete');
  await proposal.getByText('Cancel').click();
  await expect(dialog.locator('.video-editor-range')).toContainText('Duration 00:02.300');
  await expect.poll(clock).toBe(10.6);
  await page.keyboard.press('Delete');
  await proposal.getByText('Apply').click();
  await expect.poll(clock).toBe(11);
  await expect(segments).toHaveCount(2);
  await expect(dialog.locator('.video-editor-range')).toHaveCount(0);
  await expect(dialog.getByText('/ 00:03.000')).toBeVisible();
  await page.keyboard.press('Home');
  await page.keyboard.press('i');
  await page.keyboard.press('End');
  await page.keyboard.press('o');
  await page.keyboard.press('Delete');
  await expect(segments).toHaveCount(0);
  await expectExport(dialog, false);
});

test('marks remain stationary through playback updates and slider seeks', async ({ page }, testInfo) => {
  const { dialog, track, video, clock } = await timelineFixture(page);
  await page.keyboard.press('Control+i');
  await page.keyboard.press('Shift+o');
  await dialog.locator('.video-editor-workspace').dispatchEvent('keydown', { key: 'i', isComposing: true });
  await expect(dialog.locator('.video-editor-range')).toHaveCount(0);
  await page.keyboard.press('k');
  await video.evaluate(element => { element.currentTime = 8.5; });
  await page.keyboard.press('i');
  await position(video, 11.5);
  await page.keyboard.press('o');
  const interval = track.locator('.video-editor-interval');
  const bounds = await track.boundingBox();
  const band = await interval.boundingBox();
  expect(band.width).toBeCloseTo(bounds.width / 2, 1);
  expect(band.x).toBeCloseTo(bounds.x + bounds.width / 4, 1);
  for (const pts of [11.6, 11.7, 11.8]) {
    await position(video, pts);
    await expect(dialog.locator('.video-editor-time').first()).toContainText('00:0' + (pts - 7).toFixed(3));
    expect(await interval.boundingBox()).toEqual(band);
  }
  await page.keyboard.press('k');
  const slider = dialog.locator('.video-editor-seek');
  for (const [key, pts] of [['Home', 7], ['End', 13], ['Home', 7]]) {
    await slider.press(key);
    await expect.poll(clock).toBe(pts);
    expect(await interval.boundingBox()).toEqual(band);
  }
  await position(video, 9.7);
  await dialog.screenshot({ path: testInfo.outputPath('marked.png') });
  await page.keyboard.press('Escape');
  await expect(interval).toHaveCount(0);
  await expect(dialog.locator('.video-editor-range')).toHaveCount(0);
});

test('unsupported Fast range edits preserve the original marks, mode and segments', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  for (const [pts, error] of [[7.3, 'no positive range'], [9, 'cannot be joined']]) {
    if (pts === 9) {
      await page.evaluate(() => { window.rejectJoin = true; });
      await page.keyboard.press('Control+o');
    }
    await position(video, pts);
    await page.keyboard.press('i');
    await position(video, 11);
    await page.keyboard.press('o');
    await page.keyboard.press('Delete');
    await expect(dialog.getByRole('alert')).toContainText(error);
  await expect(dialog.locator('.video-editor-range')).toBeVisible();
    await expect(segments).toHaveCount(1);
    await expectMode(dialog, 'fast');
  }
});

test('Exact range deletion follows uneven frame PTS and skips a previous gap', async ({ page }) => {
  const { dialog, video, segments, clock } = await timelineFixture(page);
  await chooseMode(dialog, 'exact');
  for (const [left, right, expected] of [[8.13, 8.85, '00:00.720'], [7.17, 10.91, '00:03.000']]) {
    await position(video, left);
    await page.keyboard.press('i');
    await position(video, right);
    await page.keyboard.press('o');
    await expect(dialog.locator('.video-editor-range')).toContainText('Duration ' + expected);
    await page.keyboard.press('Delete');
    await expect(segments).toHaveCount(2);
  }
  await expect(dialog.getByText('/ 00:02.280')).toBeVisible();
  await page.keyboard.press('Home');
  for (const pts of [7.05, 10.9, 11]) {
    await page.keyboard.press('.');
    await expect.poll(clock).toBe(pts);
  }
  await page.keyboard.press('Home');
  await page.keyboard.press('k');
  await position(video, 7.19);
  await expect.poll(clock).toBe(10.9);
  await page.keyboard.press('k');
  await saveWhole(dialog);
  await expect.poll(() => page.evaluate(() => window.mediaCalls.find(call => call.kind === 'save')?.ranges))
    .toEqual([{ start: 7, end: 7.18 }, { start: 10.9, end: 13 }]);
});

test('thumbnail navigation follows the edited clock, including both sides of a deleted interval', async ({ page }) => {
  const { dialog, track, segments, video, clock, cut } = await timelineFixture(page);
  const bounds = await track.boundingBox();
  async function navigate(fraction, total, start, index) {
    const x = Math.floor(bounds.x + bounds.width * fraction);
    const elapsed = (x - bounds.x) / bounds.width * total;
    await page.mouse.click(x, bounds.y + 30);
    await expect.poll(clock).toBeCloseTo(start + elapsed, 5);
    await expect(segments.nth(index)).toHaveAttribute('aria-pressed', 'true');
    await expect(track.locator('[aria-pressed=true]')).toHaveCount(1);
    const cursor = await track.locator('.video-editor-cursor').boundingBox();
    expect(Math.abs(cursor.x - x)).toBeLessThan(1);
    const ms = Math.round(elapsed * 1000);
    await expect(dialog.locator('.video-editor-time').first()).toContainText(
      '00:0' + Math.floor(ms / 1000) + '.' + String(ms % 1000).padStart(3, '0'));
  }
  for (const fraction of [.02, .49, .98]) await navigate(fraction, 6, 7, 0);
  for (const time of [9, 11]) {
    await position(video, time);
    await page.keyboard.press('s');
  }
  await segments.nth(1).press('Enter');
  await page.keyboard.press('Delete');
  const middle = bounds.x + bounds.width / 2;
  for (const sign of [1, -1]) {
    const x = Math.round(middle) + sign;
    await page.mouse.move(x - sign * 2, bounds.y + 30);
    await page.mouse.down();
    await page.mouse.move(x, bounds.y + 30);
    await page.mouse.up();
    const elapsed = (x - bounds.x) * 4 / bounds.width;
    await expect.poll(clock).toBeCloseTo(elapsed + (sign > 0 ? 9 : 7), 6);
    const cursor = await track.locator('.video-editor-cursor').boundingBox();
    expect(Math.abs(cursor.x - x)).toBeLessThan(1);
    await expect(dialog.locator('.video-editor-time').first()).toContainText('00:0' + elapsed.toFixed(3));
    expect(await segments.evaluateAll(nodes => nodes.map(node => node.ariaPressed)))
      .toEqual(sign > 0 ? ['false', 'true'] : ['true', 'false']);
  }
  for (const [x, index, pts] of [[bounds.x, 0, 7], [middle, 1, 11], [bounds.x + bounds.width, 1, 13]]) {
    await page.mouse.move(x + (index && pts === 13 ? -1 : 1), bounds.y + 30);
    await page.mouse.down();
    await page.mouse.move(x, bounds.y + 30);
    await page.mouse.up();
    await expect.poll(clock).toBeCloseTo(pts, 6);
    await expect(segments.nth(index)).toHaveAttribute('aria-pressed', 'true');
  }
  await page.mouse.move(middle - 2, bounds.y + 30);
  await page.mouse.down();
  await page.mouse.move(middle + 3, bounds.y + 30);
  await page.mouse.up();
  await expect(track.locator('[aria-pressed=true]')).toHaveCount(2);
  expect(await clock()).toBe(13);
  await navigate(.48, 4, 7, 0);
  await navigate(.52, 4, 9, 1);
  await expect(cut).toHaveAttribute('data-time', '3');
  await dialog.locator('.video-editor-ruler').click({ position: { x: bounds.width / 4, y: 5 } });
  await expect.poll(clock).toBeCloseTo(8, 2);
});


async function checkSplitHover(page, track, testInfo) {
  const cut = track.locator('.video-editor-cut');
  const label = track.locator('.video-editor-cut-label');
  const line = () => cut.evaluate(node => {
    const style = getComputedStyle(node, '::before');
    return [style.borderLeftWidth, style.borderLeftStyle, getComputedStyle(node).backgroundColor];
  });
  const background = () => label.evaluate(node => getComputedStyle(node).backgroundColor);
  const stripe = await cut.boundingBox();
  const caption = await label.boundingBox();
  const normal = await background();
  const x = stripe.x + 7;
  const y = stripe.y + 30;
  expect(stripe.width).toBe(14);
  await page.mouse.move(x - 8, y);
  const idle = ['2px', 'dashed', 'rgba(0, 0, 0, 0)'];
  expect(await line()).toEqual(idle);
  await track.screenshot({ path: testInfo.outputPath('normal.png') });
  const side = caption.x + caption.width / 2 < x ? caption.x + 5 : caption.x + caption.width - 5;
  const onLabel = [side, caption.y + caption.height / 2];
  expect(Math.abs(side - x)).toBeGreaterThan(7);
  for (const point of [[x - 6, y], [x, y], [x + 6, y], [x, onLabel[1]], onLabel]) {
    await page.mouse.move(...point);
    const [width, style, band] = await line();
    expect([width, style]).toEqual(['3px', 'solid']);
    expect(band).not.toBe(idle[2]);
    expect(await background()).not.toBe(normal);
    expect(await cut.boundingBox()).toEqual(stripe);
    expect(await label.boundingBox()).toEqual(caption);
    expect(await page.evaluate(([a, b]) => getComputedStyle(document.elementFromPoint(a, b)).cursor, point))
      .toBe('pointer');
  }
  await track.screenshot({ path: testInfo.outputPath('hover.png') });
  for (const point of [[side, caption.y + caption.height + 1], [x + 8, y]]) {
    await page.mouse.move(...point);
    expect(await line()).toEqual(idle);
    expect(await background()).toBe(normal);
  }
  return { x, y, onLabel };
}

for (const mode of ['Fast', 'Exact']) {
  test(mode + ' split stripe and visible label share hover and inspection', async ({ page }, testInfo) => {
    const { dialog, track, video, segments, clock } = await timelineFixture(page);
    if (mode === 'Exact') await chooseMode(dialog, 'exact');
    await position(video, 11);
    await page.keyboard.press('s');
    await segments.last().press('Enter');
    await position(video, 8.98);
    const { x, y, onLabel } = await checkSplitHover(page, track, testInfo);
    for (const [start, row] of [[x, y], onLabel]) {
      await page.mouse.move(start, row);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(start + 5, row);
      await page.mouse.up({ button: 'right' });
      await expect(dialog.getByRole('menu')).toHaveCount(0);
    }
    expect(await clock()).toBe(8.98);
    const menu = dialog.getByRole('menu');
    for (const button of ['left', 'right']) {
      for (const point of [[x, y], [x - 6, y], [x + 6, y], onLabel]) {
        await position(video, 8.98);
        await page.mouse.move(...point);
        await page.mouse.down({ button });
        if (point === onLabel) await position(video, 10.1);
        await page.mouse.up({ button });
        await expect.poll(clock).toBe(9);
        await expect(segments).toHaveCount(2);
        await expect(segments.last()).toHaveAttribute('aria-pressed', 'true');
        await expect(segments.first()).toHaveAttribute('aria-pressed', 'false');
        if (button === 'right') {
          await expect(menu).toHaveText('Split');
          await page.keyboard.press('Escape');
        }
        await expect(menu).toHaveCount(0);
      }
    }
    for (const [offset, button] of [[-8, 'left'], [8, 'right']]) {
      await segments.last().press('Enter');
      await position(video, 8.98);
      await page.mouse.click(x + offset, y, { button });
      await expect(segments.first()).toHaveAttribute('aria-pressed', 'true');
      expect((await clock() - 9) * offset).toBeGreaterThan(0);
      if (button === 'right') {
        await expect(menu.getByRole('menuitem')).toHaveCount(3);
        await page.keyboard.press('Escape');
      }
    }
    await position(video, 8.98);
    await page.mouse.click(...onLabel, { button: 'right' });
    await menu.getByText('Split').click();
    await expect(segments.first()).toHaveAccessibleName(/to 00:02\.000/);
  });
}

test('split inspection wins over In and Out and only pauses playback on release', async ({ page }) => {
  const { track, cut, video, dialog, clock } = await timelineFixture(page);
  await markInterval(dialog, video, 9, 11);
  for (const [mark, offset, time] of [['in', 3, 9], ['out', -3, 11]]) {
    await position(video, time - .1);
    await dialog.getByRole('button', { name: 'Play', exact: true }).click();
    const stripe = await cut.boundingBox();
    const badge = await track.locator('.video-editor-' + mark).boundingBox();
    await page.mouse.move(stripe.x + 7 + offset, badge.y + badge.height / 2);
    await expect(video).toHaveJSProperty('paused', false);
    expect(await clock()).toBe(time - .1);
    await page.mouse.down({ button: 'right' });
    await position(video, time + .7);
    await page.mouse.up({ button: 'right' });
    await expect(video).toHaveJSProperty('paused', true);
    await expect.poll(clock).toBe(time);
    await expect(dialog.getByRole('menu')).toHaveText('Split');
    await page.keyboard.press('Escape');
    await expect(track.locator('.video-editor-interval')).toBeVisible();
  }
});

test('Fast proposal keeps source precision and wins only the narrow marker hit area', async ({ page }) => {
  const { track, video, segments, cut, label, clock } = await timelineFixture(page, [7, 9.033333, 12, 13]);
  await position(video, 8.112);
  await expect(label).toHaveText('00:02.033333 (+0.921 s)');
  await expect(cut).toHaveAccessibleName(/Preview split at 00:02.033333/);
  const box = await cut.boundingBox();
  const x = box.x + box.width / 2;
  await page.mouse.click(x + 11, box.y + 30);
  expect(await clock()).toBeGreaterThan(9.033333);
  await expect(label).toHaveText(/\(-0\./);
  await position(video, 8.112);
  await page.mouse.move(x + 5, box.y + 30);
  await page.mouse.down();
  await position(video, 12.7);
  await expect(label).toHaveText('00:05.000 (-0.700 s)');
  await page.mouse.up();
  await expect.poll(clock).toBeCloseTo(9.033333, 6);
  await expect(label).toHaveText('00:02.033333 (0.000 s)');
  await position(video, 9.033334);
  await expect(label).toHaveText('00:02.033333 (-0.000001 s)');
  await position(video, 9.0333331);
  await expect(label).toHaveText('00:02.033333 (0.000 s)');
  await cut.click();
  await expect(segments).toHaveCount(1);
  await page.keyboard.press('s');
  await expect(segments).toHaveCount(2);
  await expect(cut).toHaveAttribute('data-time', '5');
  await segments.last().press('Enter');
  await track.locator('.video-editor-cut').press('Space');
  await expect.poll(clock).toBe(12);
  await expect(segments.last()).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('s');
  await expect(cut).toHaveCount(0);
  await expect(label).toHaveCount(0);
  await expect(cut).toHaveCount(0);
  await segments.first().press('Enter');
  await page.keyboard.press('Delete');
  await expect.poll(clock).toBe(12);
  await page.keyboard.press('Home');
  await expect.poll(clock).toBeCloseTo(9.033333, 6);
});

test('Exact proposed frames stay readable near both edges in both layouts', async ({ page }, testInfo) => {
  const { dialog, track, video, cut, label, clock, segments } = await timelineFixture(page);
  await chooseMode(dialog, 'exact');
  await (await videoMenu(dialog, 'bottom', 'timeline1')).click();
  for (const fullscreen of [false, true]) {
    if (fullscreen) {
      await page.keyboard.press('F');
      await expect(dialog).toHaveClass(/video-editor-fullscreen/);
    }
    await dialog.locator('.video-bottom').evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
    for (const [pts, text] of [[7.03, '00:00.050 (+0.020 s)'], [12.91, '00:05.800 (-0.110 s)']]) {
      await position(video, pts);
      await expect(label).toHaveText(text);
      const rect = await label.boundingBox();
      const bounds = await track.boundingBox();
      expect(rect.x).toBeGreaterThanOrEqual(bounds.x - 1);
      expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
      expect(rect.y + rect.height).toBeLessThan(bounds.y + bounds.height);
      await track.screenshot({ path: testInfo.outputPath('edge-' + fullscreen + '-' + pts + '.png') });
      await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await expect(label).toHaveCSS('cursor', 'pointer');
      expect(await cut.evaluate(node => getComputedStyle(node, '::before').borderLeftStyle)).toBe('solid');
      expect(await label.boundingBox()).toEqual(rect);
      await track.screenshot({ path: testInfo.outputPath('hover-edge-' + fullscreen + '-' + pts + '.png') });
      await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
      await expect.poll(clock).toBe(pts === 7.03 ? 7.05 : 12.8);
      await page.mouse.move(0, 0);
    }
  }
  await position(video, 9.6);
  await expect(label).toHaveText('00:02.200 (-0.400 s)');
  await position(video, 7.15);
  await expect(label).toHaveText('00:00.180 (+0.030 s)');
  await cut.click();
  await expect.poll(clock).toBe(7.18);
  await page.keyboard.press('s');
  await expect(segments.first()).toHaveAccessibleName('Segment 1, 00:00.000 to 00:00.180');
});


test('timeline modifiers, keyboard, drags and cancellation preserve the preview', async ({ page }) => {
  const { track, video, segments, clock } = await timelineFixture(page);
  for (const time of [9, 11]) {
    await position(video, time);
    await page.keyboard.press('s');
  }
  const selected = track.locator('[aria-pressed=true]');
  await segments.first().press('Space');
  await segments.last().click({ position: { x: 30, y: 25 }, modifiers: ['Meta'] });
  await expect(selected).toHaveCount(2);
  await segments.last().click({ position: { x: 30, y: 25 }, modifiers: ['Control'] });
  await expect(selected).toHaveCount(1);
  await segments.first().press('Enter');
  await segments.last().click({ position: { x: 30, y: 25 }, modifiers: ['Shift'] });
  await expect(selected).toHaveCount(3);
  const { x, y, width } = await track.boundingBox();
  const drag = async (from, to) => {
    await page.mouse.move(x + width * from, y + 30);
    await page.mouse.down();
    await page.mouse.move(x + width * to, y + 30, { steps: 5 });
  };
  for (const [from, to] of [[.1, .5], [.9, .5]]) {
    await drag(from, to);
    await page.mouse.up();
    await expect(selected).toHaveCount(2);
    await expect(segments.nth(from < .5 ? 0 : 2)).toHaveAttribute('aria-pressed', 'true');
    expect(await clock()).toBe(11);
  }
  await track.evaluate(node => node.addEventListener('pointerdown', event => {
    node.dataset.pointer = String(event.pointerId);
  }));
  for (const cancel of ['pointercancel', 'lostpointercapture']) {
    await drag(.1, .9);
    await expect(selected).toHaveCount(3);
    await track.evaluate((node, type) => {
      const pointerId = Number(node.dataset.pointer);
      if (type === 'pointercancel') node.dispatchEvent(new PointerEvent(type, { pointerId, bubbles: true }));
      else node.releasePointerCapture(pointerId);
    }, cancel);
    await page.mouse.up();
    await expect(selected).toHaveCount(2);
    expect(await clock()).toBe(11);
  }
});


test('Video Editor uses its own timeline, retains source order and preserves a published result with cleanup errors', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await simulateMedia(page);
  await holdMedia(page, 'save', 'hide');
  const runnerRows = await page.locator('.runner-row').count();

  await appTrigger(page, 'tools').focus();
  await page.keyboard.press('ArrowDown');
  await expect(appItem(page, 'workloads')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(appItem(page, 'process-management')).toBeFocused();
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
  await expectExport(dialog, true);
  await expect(dialog.getByRole('combobox', { name: 'Output extension' })).toHaveCount(0);
  for (const point of [7.8, 9.2, 10.95, 11.95]) {
    await position(video, point);
    await page.keyboard.press('s');
  }
  await expect(segments).toHaveCount(5);
  await expect(segments.nth(1)).toHaveAccessibleName('Segment 2, 00:01.000 to 00:02.000');
  await segments.first().click();
  await segments.nth(2).click({ modifiers: ['Control'] });
  await segments.last().click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  await expect(segments).toHaveCount(2);
  await expectExport(dialog, true);
  await expect(dialog.getByRole('combobox', { name: 'Output extension' })).toHaveCount(0);
  await expect(dialog.getByText('/ 00:02.000')).toBeVisible();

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

  const save = dialog.locator('.video-editor-tools > [aria-haspopup=menu]');
  const loader = dialog.locator('.video-editor-loading');
  const status = page.locator('.export-list');
  const stage = dialog.locator('.video-editor-stage');
  const toolbar = dialog.locator('.video-editor-tools');
  const layout = [await stage.boundingBox(), await toolbar.boundingBox()];
  await saveWhole(dialog);
  await expect(loader).toBeHidden();
  expect([await stage.boundingBox(), await toolbar.boundingBox()]).toEqual(layout);
  await finishMedia(page, 'save');
  await dialog.locator('.export-status').click();
  await expect(status).toContainText('That file already exists');
  await page.keyboard.press('Escape');
  await saveWhole(dialog);
  await expect(loader).toBeHidden();
  await scriptedDropEvent(dialog.locator('.video-editor-stage'), 'enter', ['C:/Selected/clip.mp4']);
  await expect(page.locator('.video-editor-drop-active')).toHaveCount(0);
  await scriptedDropEvent(dialog.locator('.video-editor-stage'), 'drop', ['C:/Selected/clip.mp4']);
  await expect(dialog.getByRole('alert')).toContainText('Wait for the current action to finish');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await finishMedia(page, 'save');
  await expect(loader).toHaveText('Closing the editor…');
  await finishMedia(page, 'hide');
  await expect(dialog).toBeHidden();
  await page.locator('.toolbar > .export-status[data-running="1"]').click();
  await expect(status).toContainText('Running');
  await page.evaluate(() => window.finishSave());
  await expect(status).toContainText('Saved to C:/Selected/final.mov');
  await status.getByText('Exported timing · 00:02.000').click();
  await expect(status.getByText('AAC source 8.005333–9.002667 s · Output 0–1 s')).toBeVisible();
  await expect(status).toContainText('problem delivering');
  await expect(status).toContainText('OPERATION_CLEANUP_FAILED');
  await status.getByText('Open output folder').click();
  await expect.poll(() => page.evaluate(() => window.folderJob)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.toolbar > .export-status')).toBeFocused();
  expect(await page.evaluate(() => window.mediaCalls.map(call => call.kind)))
    .toEqual(['status', 'open', 'save', 'save', 'hide']);
  expect(await page.evaluate(() => window.mediaCalls.find(call => call.kind === 'save')))
    .toMatchObject({ mode: 'fast', output_format: 'mov', ranges: [{ start: 8, end: 9 }, { start: 11, end: 12 }] });
  await expect(page.locator('.runner-row')).toHaveCount(runnerRows);
});

test('Exact Save As guards fullscreen interaction and leaves results in the queue', async ({ page }) => {
  await simulateMedia(page);
  await holdMedia(page, 'save');
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.getByRole('button', { name: '비디오 열기…' }).click();
  await chooseMode(dialog, 'exact');
  await dialog.locator('.video-editor-workspace').press('f');
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);

  const video = dialog.locator('.video-editor-stage video');
  const stage = dialog.locator('.video-editor-stage');
  const toolbar = dialog.locator('.video-editor-tools');
  const loader = stage.locator('.video-editor-loading');
  const save = dialog.locator('.video-editor-tools > [aria-haspopup=menu]');
  await dialog.locator('.video-editor-transport button').first().click();
  await expect(video).toHaveJSProperty('paused', false);
  await expect(loader).toBeHidden();
  const frame = await video.evaluate(element => element.currentTime);
  const layout = [await stage.boundingBox(), await toolbar.boundingBox()];
  await saveWhole(dialog);
  await expect(loader).toBeHidden();
  for (const toolbarMenu of [true, false]) {
    if (toolbarMenu) await save.click();
    else await videoMenu(dialog, 'mode');
    const mode = dialog.locator('[data-context-item=mode]');
    if (!toolbarMenu) {
      await page.keyboard.press('End');
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
    }
    await expect(mode).toBeFocused();
    await expect(mode).toBeDisabled();
    await expect(mode).toHaveAttribute('aria-description', /.+/);
    await page.keyboard.press('ArrowRight');
    await expect(mode).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(dialog.locator('[data-context-item=whole]')).toBeFocused();
    await page.keyboard.press('Escape');
  }
  await expect(video).toHaveJSProperty('paused', true);
  await expect(video).toHaveJSProperty('currentTime', frame);
  expect([await stage.boundingBox(), await toolbar.boundingBox()]).toEqual(layout);
  await finishMedia(page, 'save', 'cancel');
  await expect(loader).toBeHidden();
  await expect(save).toBeEnabled();
  await expect(dialog.locator('.export-status')).toHaveCount(0);
  for (let attempt = 0; attempt < 2; attempt++) {
    await saveWhole(dialog);
    await expect(loader).toBeHidden();
    await finishMedia(page, 'save');
    await expect(save).toBeEnabled();
  }
  await expect(dialog.locator('.export-status')).toContainText('완료 1');
  expect(await page.evaluate(() => window.mediaCalls.filter(call => call.kind === 'save')
    .map(({ mode, output_format }) => [mode, output_format]))).toEqual([['exact', 'mp4'], ['exact', 'mp4']]);
  await page.setViewportSize({ width: 1536, height: 864 });
  await expect.poll(async () => (await stage.boundingBox()).height).toBeGreaterThan(864 * .7);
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
  await expect(open).toHaveCount(0);
  await finishMedia(page, 'status');
  await expect(loader).toBeHidden();
  await open.click();
  await expect(loader).toHaveText('Opening video…');
  await expect(loader).toBeVisible();
  await expect(dialog.locator('.video-editor-drop-formats')).toHaveCount(0);
  await expect(dialog.locator('.export-status')).toHaveCount(0);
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
  await page.keyboard.press('s');
  await play.click();
  await page.keyboard.press('i');
  const range = dialog.locator('.video-editor-range');
  await expect(range).toContainText('Set both points');
  const retainedFrame = await video.evaluate(element => element.currentTime);
  for (const outcome of ['cancel', 'fail']) {
    await page.keyboard.press('Control+o');
    await expect(loader).toBeVisible();
    await expect(video).toHaveJSProperty('paused', true);
    await expect(video).toHaveJSProperty('currentTime', retainedFrame);
    await expect(segments).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(range).toContainText('Set both points');
    await finishMedia(page, 'open', outcome);
    await expect(loader).toBeHidden();
    await expect(range).toContainText('Set both points');
    await expect(video).toHaveJSProperty('currentTime', retainedFrame);
    await expect(segments).toHaveCount(2);
  }
  await expect(dialog.getByRole('alert')).toContainText('could not be opened');
  await page.keyboard.press('Control+o');
  await finishMedia(page, 'open');
  await expect(dialog.locator('.video-editor-range')).toHaveCount(0);
  await expect(segments).toHaveCount(1);
  await expect(loader).toBeVisible();
  await video.dispatchEvent('error');
  await expect(loader).toBeHidden();
  await expect(dialog.getByRole('alert')).toContainText('Try a local H.264 MP4');
  await expect(play).toBeDisabled();
});

test('closing during a media check replaces its activity and proceeds to closure', async ({ page }) => {
  await simulateMedia(page);
  await holdMedia(page, 'status', 'hide');
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.getByRole('dialog', { name: 'Video Editor' });
  const loader = dialog.locator('.video-editor-loading');
  await expect(loader).toHaveText('Checking media tools…');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(loader).toHaveText('Waiting for the operation to finish…');
  await expect(loader).toBeVisible();
  await expect(dialog.locator('.export-status')).toHaveCount(0);
  await finishMedia(page, 'status');
  await expect(loader).toHaveText('Closing the editor…');
  await expect(loader).toBeVisible();
  await finishMedia(page, 'hide');
  await expect(page.locator('dialog.video-editor[open]')).toHaveCount(0);
});

test('scripted Tauri file drops exclusively reach the editor and preserve edits after rejection', async ({ page }) => {
  await simulateMedia(page);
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
  await expect(dialog.locator('.video-editor-stage video')).toHaveAttribute('aria-label', 'FIRST.MP4');
  const video = dialog.locator('video');
  await dialog.getByRole('button', { name: 'Play', exact: true }).click();
  await dialog.getByRole('button', { name: 'Pause', exact: true }).click();
  await position(video, 9.2);
  await page.keyboard.press('s');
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
  await expect(dialog.locator('.video-editor-stage video')).toHaveAttribute('aria-label', 'FIRST.MP4');
  await dialog.getByRole('button', { name: 'Fullscreen' }).click();
  await expect(page.locator('.video-editor-fullscreen')).toBeVisible();
  const tools = dialog.locator('.video-editor-tools');
  await tools.evaluate(node => Promise.all(node.getAnimations().map(a => a.finished)));
  await scriptedDropEvent(tools, 'enter', ['C:/Selected/second.mkv']);
  await expect(active).toBeVisible();
  await scriptedDropEvent(tools, 'drop', ['C:/Selected/second.mkv']);
  await expect(active).toHaveCount(0);
  await expect(loader).toBeVisible();
  await expect(loader).toHaveText('Opening video…');
  await expect(loader.locator('.video-editor-spinner')).toHaveCSS('animation-duration', '0.9s');
  await expect(track.locator('button')).toHaveCount(2);
  await expect(dialog.locator('.video-editor-stage video')).toHaveAttribute('aria-label', 'FIRST.MP4');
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
  await expect(dialog.locator('.video-editor-stage video')).toHaveAttribute('aria-label', 'second.mkv');
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.locator('dialog.video-editor[open]')).toHaveCount(0);
  await expect(page.locator('.attachment-chip')).toHaveCount(0);
  await scriptedDropEvent(page.locator('header.toolbar'), 'drop', first);
  await expect(page.locator('.attachment-chip')).toHaveCount(1);
});

test('readiness failure on replacement requires fresh status and retains the old video', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  await position(video, 9);
  await page.keyboard.press('s');
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, original = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'video_editor' && args.action.kind === 'open') {
        return { media: { ok: false, result: null, cleanup_errors: [],
          error: { code: 'CAPABILITY_MISSING', phase: 'readiness' } } };
      }
      return original(command, args);
    };
  });
  await page.keyboard.press('Control+o');
  await page.keyboard.press('Control+o');
  await expectExport(dialog, false);
  await dialog.locator('.settings-close').click();
  await openAppEntry(page, 'tools', 'video-editor');
  await expectExport(dialog, true);
  await expect(segments).toHaveCount(2);
  expect(await page.evaluate(() => window.mediaCalls.map(a => a.kind))).toEqual(['status', 'open', 'hide', 'status']);
});

test('declining installation does not cache a missing runtime', async ({ page }) => {
  await simulateMedia(page, 'installation_required');
  const requests = () => page.evaluate(() => window.mediaCalls.map(a => a.kind));
  expect(await requests()).toEqual([]);
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(page.getByRole('button', { name: /Download and install/ })).toBeEnabled();
  await page.keyboard.press('Escape');
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(page.getByRole('button', { name: /Download and install/ })).toBeEnabled();
  expect(await requests()).toEqual(['status', 'hide', 'status']);
});

test('compact Tools opens the localized editor and install requires an explicit click', async ({ page }, testInfo) => {
  // Initialize on the desktop layout, then exercise the compact entry.
  await page.setViewportSize({ width: 800, height: 620 });
  await simulateMedia(page, 'installation_required');
  await holdMedia(page, 'install');
  await chooseAppPreference(page, 'view', 'theme', 'black');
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
  await dialog.getByRole('button', { name: '비디오 열기…' }).click();
  const track = dialog.locator('.video-editor-track');
  await expect(track.locator('.video-editor-cut')).toHaveAccessibleName(
    '분할 지점 00:01.000 미리보기, 재생 위치와의 차이 +1.000초');
  await expect(track.locator('.video-editor-cut-label')).toHaveText('00:01.000 (+1.000초)');
  await page.keyboard.press('i');
  await position(dialog.locator('video'), 11);
  await page.keyboard.press('o');
  await expect(dialog.locator('.video-editor-range')).toBeVisible();
  await expect(dialog.locator('.video-editor-range')).toContainText('길이 00:04.000');
  await expect(dialog.locator('.video-editor-transport button').last()).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: testInfo.outputPath('marked-ko.png') });
  await page.keyboard.press('Escape');
  await track.screenshot({ path: testInfo.outputPath('edge-black-ko.png') });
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
  await chooseMode(dialog, 'exact');
  await expectExport(dialog, true);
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

  for (const point of [8.13, 8.85, 10.91, 12.02]) {
    await position(video, point);
    await page.keyboard.press('s');
  }
  await segments.nth(1).click();
  await segments.nth(2).click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+m');
  await expect(segments).toHaveCount(4);
  const first = await segments.first().boundingBox();
  const second = await segments.nth(1).boundingBox();
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(dialog.locator('.video-editor-track [aria-pressed=true]')).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(segments).toHaveCount(2);
  await chooseMode(dialog, 'fast');
  await expect(dialog.getByText(/Fast adjustment · 00:02.000 retained/)).toBeVisible();
  await expect(dialog.getByText('/ 00:02.100')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expectExport(dialog, true);
  await chooseMode(dialog, 'fast');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expectExport(dialog, true);
  await expect(dialog.getByRole('combobox', { name: 'Output extension' })).toHaveCount(0);
  await expect(dialog.getByText('/ 00:02.000')).toBeVisible();
  await workspace.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Control+ArrowRight');
  await expect.poll(clock).toBeCloseTo(12, 6);
  await page.keyboard.press('Control+ArrowLeft');
  await expect.poll(clock).toBeCloseTo(11, 6);
  await segments.last().click();
  const clicked = await clock();
  expect(clicked).toBeCloseTo(12.5, 2);
  await page.keyboard.press('F');
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);
  await expect(dialog.locator('h1')).toHaveCSS('clip-path', 'inset(50%)');
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toBeHidden();
  await dialog.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(dialog.getByText('Previous or next frame while paused')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog.locator('.video-editor-shortcut-list')).toHaveCount(0);
  await expect(dialog).toHaveClass(/video-editor-fullscreen/);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toHaveClass(/video-editor-fullscreen/);
  await expect(segments.last()).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(clock).toBe(clicked);

  await page.keyboard.press('Control+o');
  await expect(segments).toHaveCount(1);
  await expectExport(dialog, true);
  await expect(dialog.getByRole('combobox', { name: 'Output extension' })).toHaveCount(0);
  await expect.poll(clock).toBeCloseTo(7, 6);
  expect(await page.evaluate(() => window.mediaCalls.map(action => action.kind)))
    .toEqual(['status', 'open', 'fullscreen', 'fullscreen', 'open']);
});

// Seeks on the preview stay pending until the test settles them, like a slow WebView2 seek.
async function controlSeeks(video) {
  await video.evaluate(element => {
    let time = element.currentTime, seeking = false;
    window.seekLog = [];
    Object.defineProperty(element, 'currentTime', { configurable: true, get: () => time,
      set: value => { window.seekLog.push({ value, overlapping: seeking }); time = value; seeking = true; } });
    Object.defineProperty(element, 'seeking', { configurable: true, get: () => seeking });
    window.settleSeek = () => { seeking = false; element.dispatchEvent(new Event('seeked')); };
  });
  return {
    log: () => video.evaluate(() => window.seekLog.map(entry => entry.value)),
    overlapping: () => video.evaluate(() => window.seekLog.filter(entry => entry.overlapping).length),
    settle: () => video.evaluate(() => window.settleSeek()),
  };
}

async function scrubTo(slider, ...values) {
  await slider.evaluate((node, values) => {
    for (const value of values) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, String(value));
      node.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, values);
}

// A MediaError is visible only during the synchronous error dispatch, as for a transient failure.
async function mediaFailure(video, code = 3, message = 'PIPELINE_ERROR_DECODE') {
  await video.evaluate((element, { code, message }) => {
    Object.defineProperty(element, 'error', { configurable: true, get: () => ({ code, message }) });
    element.dispatchEvent(new Event('error'));
    delete element.error;
  }, { code, message });
}

for (const stage of ['load', 'seek']) test('stalled recovery ' + stage + ' expires and retries safely', async ({ page }) => {
  const { dialog, video, clock } = await timelineFixture(page);
  await position(video, 9.5);
  await page.clock.install();
  await page.evaluate(() => { window.holdPreview = true; });
  await mediaFailure(video);
  await page.waitForFunction(() => !!window.previewLoaded);
  await page.evaluate(stage => {
    window.late = window.previewLoaded;
    window.lateSeek = window.previewSeeked;
    if (stage === 'seek') window.previewLoaded();
  }, stage);
  await page.clock.fastForward(65_000);
  const retry = dialog.getByRole('button', { name: 'Retry playback' });
  await expect(retry).toBeEnabled({ timeout: 1500 });
  await expect(dialog.locator('.video-editor-loading')).toHaveAttribute('data-active', 'false');
  await retry.click();
  await page.evaluate(() => { window.late(); window.lateSeek(); });
  const play = dialog.locator('.video-editor-transport button').first();
  await expect(play).toBeDisabled();
  await page.evaluate(() => { window.previewLoaded(); window.previewSeeked(); });
  await page.clock.fastForward(65_000);
  await expect(play).toBeEnabled();
  expect(await clock()).toBe(9.5);
});

for (const replace of [false, true]) test('pending HEAD aborts on ' + (replace ? 'replacement' : 'timeout'), async ({ page }) => {
  const { dialog, video } = await timelineFixture(page);
  await page.clock.install();
  await page.evaluate(() => {
    window.__TAURI_INTERNALS__.convertFileSrc = key => 'http://asset.localhost/' + key;
    window.fetch = (_, { signal }) => new Promise(resolve => {
      window.check = signal;
      window.respond = () => resolve(new Response(null, { status: 404 }));
    });
  });
  await mediaFailure(video);
  if (replace) await page.keyboard.press('Control+o');
  else await page.clock.fastForward(6000);
  expect(await page.evaluate(() => window.check?.aborted)).toBe(true);
  await page.evaluate(() => window.respond());
  await expect(dialog.locator('.video-editor-transport button').first()).toBeEnabled();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

for (const end of [false, true]) test('pending scrub recovery ends at ' + (end ? 'endpoint' : 'middle'), async ({ page }) => {
  const { dialog, video, segments, clock } = await timelineFixture(page);
  for (const point of [8, 9, 10, 12]) {
    await position(video, point);
    await page.keyboard.press('s');
  }
  await segments.last().click();
  await page.keyboard.press('Delete');
  await segments.first().click();
  await segments.nth(2).click({ modifiers: ['Control'] });
  await position(video, 8.5);
  await page.keyboard.press('i');
  await position(video, 11.5);
  await page.keyboard.press('o');
  await page.keyboard.press('>');
  await page.keyboard.press('m');
  const marks = await dialog.locator('.video-editor-range').innerText();
  await controlSeeks(video);
  const slider = dialog.locator('.video-editor-seek');
  await scrubTo(slider, ...(end ? [2, 5] : [5, 2]));
  await mediaFailure(video);
  await expect.poll(clock, { timeout: 1500 }).toBe(end ? 11 : 9);
  await expect(slider).toHaveValue(end ? '5' : '2');
  await expect(slider).toBeEnabled();
  expect(await segments.evaluateAll(nodes => nodes.map(n => n.ariaPressed))).toEqual(['true', 'false', 'true', 'false']);
  expect(await dialog.locator('.video-editor-range').innerText()).toBe(marks);
  await expect(video).toHaveJSProperty('playbackRate', 1.25);
  await expect(video).toHaveJSProperty('muted', true);
});

test('presented PTS resolves clock drift without skipping microsecond neighbors', async ({ page }) => {
  await simulateMedia(page);
  await page.evaluate(() => {
    window.previewPoints = [7, 8, 8.04, 8.12, 8.120001, 8.120002, 12];
    HTMLVideoElement.prototype.requestVideoFrameCallback = function(callback) {
      this.present = mediaTime => callback(performance.now(), { mediaTime });
      return 1;
    };
    HTMLVideoElement.prototype.cancelVideoFrameCallback = function() { delete this.present; };
  });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.getByRole('button', { name: 'Open video…' }).click();
  await expect(dialog.locator('.video-editor-seek')).toBeEnabled();
  await dialog.locator('.video-editor-workspace').focus();
  const video = dialog.locator('video');
  for (const [clock, presented, key, expected] of [
    [8.039999, 8.04, '.', 8.12], [8.120001, 8.12, ',', 8.04],
    [8.04, 8.04, '.', 8.12], [8.12, 8.12, '.', 8.120001],
    [8.120001, 8.120001, '.', 8.120002], [8.120002, 8.120002, ',', 8.120001],
    [8.120001, 8.120001, ',', 8.12], [8.1, 8.04, ',', 8],
  ]) {
    await video.evaluate((v, [clock, pts]) => {
      v.currentTime = clock;
      v.present?.(pts);
    }, [clock, presented]);
    await page.keyboard.press(key);
    const assigned = await video.evaluate(v => v.currentTime);
    // 8.04 truncates to the preceding tick. 8.12 has no spare tick before 8.120001.
    const imageClock = expected === 8.04 ? 8.040001 : expected === 8.120002 ? 8.120003 : expected;
    expect(assigned).toBeCloseTo(imageClock, 9);
    expect(Number(await dialog.locator('.video-editor-seek').inputValue())).toBeCloseTo(expected - 7, 9);
  }
});

test('timeline waits for the requested frame and discards retired decoder callbacks', async ({ page }) => {
  await simulateMedia(page);
  await page.evaluate(() => {
    window.decoders = [];
    window.previewPoints = [7, 10];
    HTMLVideoElement.prototype.requestVideoFrameCallback = function(callback) {
      if (this.isConnected) return 1;
      if (!window.decoders.includes(this)) window.decoders.push(this);
      this.present = mediaTime => callback(performance.now(), { mediaTime });
      return 1;
    };
    HTMLVideoElement.prototype.cancelVideoFrameCallback = function() {};
    Object.defineProperties(HTMLVideoElement.prototype, {
      videoWidth: { get: () => 128 }, videoHeight: { get: () => 72 },
    });
    window.drawOriginal = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(video) {
      this.fillStyle = video.color;
      this.fillRect(0, 0, 128, 72);
    };
  });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  const open = dialog.getByRole('button', { name: 'Open video…' });
  await open.click();
  await page.waitForFunction(() => window.decoders.length > 0);
  await page.evaluate(() => {
    const decoder = window.decoders.at(-1);
    decoder.color = 'red';
    decoder.onseeked();
    decoder.present(7);
    decoder.onseeked();
    decoder.present(7);
    window.staleDecoder = decoder;
  });
  const images = dialog.locator('.video-editor-track img');
  await expect(images.first()).toBeVisible();
  await expect(dialog.locator('.video-editor-track button > span:not(.video-editor-segment-caption)').first()).toBeVisible();
  await page.keyboard.press('Control+o');
  await page.waitForFunction(() => window.decoders.at(-1) !== window.staleDecoder);
  await page.evaluate(() => {
    window.staleDecoder.present(10);
    const decoder = window.decoders.at(-1);
    decoder.color = 'blue';
    decoder.present(7);
    decoder.present(10);
  });
  await expect(dialog.locator('.video-editor-track button > span:not(.video-editor-segment-caption)')).toHaveCount(0);
  expect(await images.count()).toBeGreaterThan(2);
  const cached = await page.evaluate(() => window.decoders.length);
  await page.keyboard.press('s');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(dialog.locator('.video-editor-track button')).toHaveCount(2);
  expect(await page.evaluate(() => window.decoders.length)).toBe(cached);
  expect(await images.evaluateAll(async nodes => {
    const ctx = document.createElement('canvas').getContext('2d');
    for (const image of nodes) {
      await image.decode();
      window.drawOriginal.call(ctx, image, 0, 0);
      if (image.naturalWidth !== 128 || ctx.getImageData(64, 36, 1, 1).data[2] < 245) return false;
    }
    return window.staleDecoder.onseeked === null && window.decoders.at(-1).onseeked === null;
  })).toBe(true);
});

test('inconclusive initial asset check leaves retry available without format guidance', async ({ page }) => {
  await simulateMedia(page);
  await page.clock.install();
  await page.evaluate(() => {
    window.holdPreview = true;
    window.__TAURI_INTERNALS__.convertFileSrc = key => 'http://asset.localhost/' + key;
    window.fetch = () => new Promise(() => {});
  });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.getByRole('button', { name: 'Open video…' }).click();
  await page.waitForFunction(() => !!window.previewLoaded);
  await mediaFailure(dialog.locator('video'), 4);
  await page.clock.fastForward(6000);
  const alert = dialog.getByRole('alert');
  await alert.locator('summary').click();
  await expect(alert).toContainText('asset timeout');
  await expect(alert).not.toContainText('H.264');
  await expect(dialog.getByRole('button', { name: 'Retry playback' })).toBeEnabled();
});

test('an interrupted preview defers its classified recovery until reopening', async ({ page }) => {
  const { dialog, video, clock } = await timelineFixture(page);
  await position(video, 9);
  await page.evaluate(() => {
    window.__TAURI_INTERNALS__.convertFileSrc = key => 'http://asset.localhost/' + key;
    window.fetch = () => new Promise(resolve => { window.readable = () => resolve(new Response()); });
    window.original = document.querySelector('.video-editor video');
  });
  await mediaFailure(video);
  await dialog.locator('.settings-close').click();
  await expect(dialog).toBeHidden();
  await page.evaluate(() => window.readable());
  expect(await video.evaluate(v => v === window.original)).toBe(true);
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(dialog.locator('.video-editor-seek')).toBeEnabled();
  expect(await video.evaluate(v => v !== window.original && v.paused)).toBe(true);
  expect(await clock()).toBe(9);
});

test('a seek during classification supersedes the failed destination', async ({ page }) => {
  const { dialog, video, clock } = await timelineFixture(page);
  await page.evaluate(() => {
    window.__TAURI_INTERNALS__.convertFileSrc = key => 'http://asset.localhost/' + key;
    window.fetch = () => new Promise(resolve => { window.readable = () => resolve(new Response()); });
  });
  await position(video, 8);
  await mediaFailure(video);
  await scrubTo(dialog.locator('.video-editor-seek'), 4);
  await page.evaluate(() => { window.holdPreview = true; window.readable(); });
  await page.waitForFunction(() => !!window.previewLoaded);
  await page.evaluate(() => { window.previewLoaded(); window.previewSeeked(); });
  await expect.poll(clock).toBe(11);
  await expect(dialog.locator('.video-editor-seek')).toBeEnabled();
});

test('hiding during a held seek preserves the final target without resuming', async ({ page }) => {
  const { dialog, video, clock } = await timelineFixture(page);
  const slider = dialog.locator('.video-editor-seek');
  const seeks = await controlSeeks(video);
  await page.keyboard.press('k');
  await expect(video).toHaveJSProperty('paused', false);
  await slider.dispatchEvent('pointerdown', { isPrimary: true });
  await scrubTo(slider, 1, 6, 3.25);
  await dialog.locator('.settings-close').evaluate(button => button.click());
  await expect(dialog).toBeHidden();
  await seeks.settle();
  await seeks.settle();
  await openAppEntry(page, 'tools', 'video-editor');
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup')));
  await expect(slider).toBeEnabled();
  await expect(video).toHaveJSProperty('paused', true);
  expect(await clock()).toBe(10.25);
  expect(await seeks.overlapping()).toBe(0);
});

test('continuous seek-bar input keeps one seek in flight and settles at the final release', async ({ page }) => {
  const { dialog, video, clock } = await timelineFixture(page);
  const slider = dialog.locator('.video-editor-seek');
  const time = dialog.locator('.video-editor-time').first();
  const seeks = await controlSeeks(video);
  await scrubTo(slider, 1, 4.5, .2, 5.9, 3.1, 3.2, 3.15);
  // The first input seeks immediately; later input only replaces the single pending destination.
  expect(await seeks.log()).toEqual([8]);
  await expect(time).toContainText('00:03.150');
  await expect(slider).toHaveValue('3.15');
  await seeks.settle();
  expect(await seeks.log()).toEqual([8, 10.15]);
  await seeks.settle();
  await seeks.settle();
  expect(await seeks.log()).toEqual([8, 10.15]);
  expect(await seeks.overlapping()).toBe(0);
  await expect.poll(clock).toBe(10.15);
  await expect(time).toContainText('00:03.150');
  await expect(dialog.locator('.video-editor-transport button').first()).toBeEnabled();

  // A ruler click or frame command supersedes pending scrubbing without a later overwrite.
  await scrubTo(slider, 2, 5);
  const ruler = dialog.locator('.video-editor-ruler');
  const box = await ruler.boundingBox();
  await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
  const [scrubbed, ruled] = (await seeks.log()).slice(2);
  expect(scrubbed).toBe(9);
  expect(ruled).toBeCloseTo(8.5, 1);
  await seeks.settle();
  expect((await seeks.log()).length).toBe(4);
  await expect(time).toContainText('00:01.' + String(Math.round((ruled - 7) * 1000)).slice(-3));
  await dialog.locator('.video-editor-workspace').focus();
  await scrubTo(slider, 4, 2.2);
  await page.keyboard.press('.');
  // The frame step starts from the pending 9.2 s destination and lands on the next frame.
  expect((await seeks.log()).slice(4)).toEqual([11, 10]);
  await seeks.settle();
  expect((await seeks.log()).length).toBe(6);
  await expect(time).toContainText('00:03.000');
});

test('scrubbing an edited sequence maps across retained boundaries and the exclusive end', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  await chooseMode(dialog, 'exact');
  for (const point of [8, 10, 12]) {
    await position(video, point);
    await page.keyboard.press('s');
  }
  await segments.nth(1).click();
  await segments.nth(3).click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  await expect(dialog.locator('.video-editor-time')).toContainText('/ 00:03.000');
  const slider = dialog.locator('.video-editor-seek');
  const seeks = await controlSeeks(video);
  await scrubTo(slider, .5, 2.9, .99, 1.25);
  await seeks.settle();
  await scrubTo(slider, 2.5, 3);
  await seeks.settle();
  await seeks.settle();
  // 1.25 s skips the deleted 8–10 s interval; the end shows the last frame before the exclusive 12 s.
  expect(await seeks.log()).toEqual([7.5, 10.25, 11]);
  await expect(dialog.locator('.video-editor-time').first()).toContainText('00:03.000');
  expect(await seeks.overlapping()).toBe(0);
});

test('changing Runner while hidden preserves edits until explicit release', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  await position(video, 9);
  await page.keyboard.press('s');
  await dialog.locator('.settings-close').click();
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__, original = bridge.invoke;
    bridge.invoke = async (command, args) => {
      if (command === 'runner_resolve') return { root: args.location, python: args.location + '/python' };
      if (command !== 'runner_location_save') return original(command, args);
    };
  });
  await openAppEntry(page, 'runner', 'installation');
  await page.locator('.runner-location input').fill('/new');
  await page.locator('.installation-verify').click();
  await expect(page.locator('.installation-success')).toBeVisible();
  await page.keyboard.press('Escape');
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(segments).toHaveCount(2);
  await expect(dialog.getByRole('alert')).toContainText('Runner installation changed');
  await expectExport(dialog, false);
  await dialog.getByRole('button', { name: 'Close video' }).click();
  await expect(dialog.getByRole('button', { name: 'Open video…' })).toBeEnabled();
  expect(await page.evaluate(() => window.mediaCalls.at(-1))).toEqual({ kind: 'status', location: '/new' });
});

test('ten dismissals preserve a paused workspace and refresh only invalid readiness', async ({ page }) => {
  const { dialog, video, segments } = await timelineFixture(page);
  await position(video, 9);
  await page.keyboard.press('s');
  await video.evaluate(v => { window.original = v; return v.play(); });
  for (let cycle = 0; cycle < 10; cycle++) {
    await dialog.locator('.settings-close').click();
    await expect(dialog).toBeHidden();
    await expect(appTrigger(page, 'tools')).toBeFocused();
    expect(await video.evaluate(v => v.paused && !v.closest(':modal'))).toBe(true);
    await page.keyboard.press('Delete');
    await page.setViewportSize({ width: cycle % 2 ? 1280 : 930, height: 770 });
    await openAppEntry(page, 'tools', 'video-editor');
    await expect(dialog.locator('.video-editor-seek')).toBeEnabled();
    await expect(segments).toHaveCount(2);
    expect(await video.evaluate(v => v === window.original && v.paused && v.currentTime === 9)).toBe(true);
  }
  const requests = () => page.evaluate(() => window.mediaCalls.map(a => a.kind));
  expect(await requests()).toEqual(['status', 'open', ...Array(10).fill(['hide', 'resume']).flat()]);
  await page.evaluate(() => { window.runtimeChanged = true; });
  await page.keyboard.press('Escape');
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(dialog.locator('.video-editor-seek')).toBeEnabled();
  expect((await requests()).slice(-3)).toEqual(['hide', 'resume', 'status']);
});

test('playback recovers automatically after a runtime failure and preserves the editing session', async ({ page }) => {
  const { dialog, video, segments, clock } = await timelineFixture(page);
  for (const point of [8, 9, 10]) {
    await position(video, point);
    await page.keyboard.press('s');
  }
  await segments.nth(0).click();
  await segments.nth(2).click({ modifiers: ['Control'] });
  await position(video, 8.5);
  await page.keyboard.press('i');
  await position(video, 11.5);
  await page.keyboard.press('o');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('>');
  await page.keyboard.press('m');
  await expectMode(dialog, 'fast');
  await position(video, 9.5);
  const snapshot = () => dialog.evaluate(node => ({
    pressed: [...node.querySelectorAll('.video-editor-track button')].map(button => button.ariaPressed),
    range: node.querySelector('.video-editor-range [role="status"]')?.textContent,
    volume: node.querySelector('.video-editor-volume').value,
    speed: node.querySelector('.video-editor-transport select').value,
    muted: node.querySelector('.video-editor-stage video').muted,
    time: node.querySelector('.video-editor-time').textContent,
  }));
  const before = await snapshot();
  expect(before.pressed).toEqual(['true', 'false', 'true', 'false']);
  expect(before.range).toContain('00:01.500');
  await dialog.locator('.settings-close').click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('Control+2');
  await expect(page.locator('.runner-row .nav-row').nth(1)).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Control+1');
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(dialog.locator('.video-editor-seek')).toBeEnabled();
  expect(await snapshot()).toEqual(before);
  const calls = await page.evaluate(() => window.mediaCalls.length);
  const play = dialog.locator('.video-editor-transport button').first();
  await page.evaluate(() => { window.holdPreview = true; });
  await mediaFailure(video);
  const loader = dialog.locator('.video-editor-loading');
  await expect(loader).toHaveAttribute('data-active', 'true');
  await expect(loader).toContainText('Restoring playback');
  await expect(play).toBeDisabled();
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(4);
  await page.evaluate(() => window.previewLoaded());
  await page.evaluate(() => window.previewSeeked());
  await expect(play).toBeEnabled();
  await expect(loader).toHaveAttribute('data-active', 'false');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  expect(await snapshot()).toEqual(before);
  await expect.poll(clock).toBe(9.5);
  expect(await video.evaluate(element => element.playbackRate)).toBe(1.25);
  expect(await video.evaluate(element => element.paused)).toBe(true);
  await page.keyboard.press('Control+z');
  await expect(segments).toHaveCount(3);
  await page.keyboard.press('Control+y');
  await expect(segments).toHaveCount(4);
  // Recovery neither reopens nor exports the source.
  expect(await page.evaluate(calls => window.mediaCalls.slice(calls).map(call => call.kind), calls)).toEqual([]);
});

test('a failed automatic recovery offers Retry Playback without an automatic loop', async ({ page }) => {
  const { dialog, video, segments, clock } = await timelineFixture(page);
  await position(video, 10.4);
  const play = dialog.locator('.video-editor-transport button').first();
  const retry = dialog.getByRole('button', { name: 'Retry playback' });
  const loader = dialog.locator('.video-editor-loading');
  await page.evaluate(() => { window.holdPreview = true; });
  await mediaFailure(video, 2, 'PIPELINE_ERROR_READ');
  await expect(loader).toContainText('Restoring playback');
  await mediaFailure(video);
  const alert = dialog.getByRole('alert');
  await expect(alert).toContainText('Playback stopped unexpectedly. Your edits are kept.');
  await expect(alert).not.toContainText('H.264');
  await expect(retry).toBeEnabled();
  await expect(play).toBeDisabled();
  await alert.locator('summary').click();
  await expect(alert).toContainText('MEDIA_ERR_DECODE · recovery');
  await expect(alert).toContainText('previously playable');
  await page.waitForTimeout(300);
  await expect(retry).toBeVisible();
  await expect(loader).toHaveAttribute('data-active', 'false');
  await holdMedia(page, 'open');
  await page.keyboard.press('Control+o');
  await finishMedia(page, 'open', 'cancel');

  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(loader).toContainText('Restoring playback');
  await page.evaluate(() => window.previewLoaded());
  await page.evaluate(() => window.previewSeeked());
  await expect(play).toBeEnabled();
  await expect.poll(clock).toBe(10.4);
  await expect(segments).toHaveCount(1);
  await expect(dialog.locator('.video-editor-workspace')).toBeFocused();

  // Without user-driven playback since recovery, a repeated failure is not retried automatically.
  await mediaFailure(video);
  await expect(retry).toBeVisible();
  await expect(play).toBeDisabled();
  await retry.click();
  await page.evaluate(() => window.previewLoaded());
  await page.evaluate(() => window.previewSeeked());
  await expect(play).toBeEnabled();
  // Successful playback restores the automatic attempt; superseded play requests are not failures.
  await play.click();
  await play.click();
  await video.evaluate(element => {
    element.play = () => Promise.reject(new DOMException('The play() request was interrupted', 'AbortError'));
  });
  await play.click();
  await page.waitForTimeout(200);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await video.evaluate(element => { delete element.play; });
  await mediaFailure(video);
  await expect(loader).toContainText('Restoring playback');
});

test('unavailable and never-playable sources give accurate guidance and keep replacement', async ({ page }) => {
  await simulateMedia(page);
  await page.evaluate(() => {
    window.__TAURI_INTERNALS__.convertFileSrc = key => 'http://asset.localhost/' + key;
    window.fetch = async () => new Response(null, { status: 404 });
  });
  await openAppEntry(page, 'tools', 'video-editor');
  const dialog = page.locator('.video-editor');
  await dialog.getByRole('button', { name: 'Open video…' }).click();
  const video = dialog.locator('video');
  const play = dialog.locator('.video-editor-transport button').first();
  await expect(play).toBeEnabled();
  await mediaFailure(video, 2, 'PIPELINE_ERROR_NETWORK');
  const alert = dialog.getByRole('alert');
  await expect(alert).toContainText('could not read the video file');
  await expect(alert).not.toContainText('H.264');
  await expect(dialog.getByRole('button', { name: 'Retry playback' })).toBeEnabled();
  await alert.locator('summary').click();
  await expect(alert).toContainText('asset unavailable (404)');

  await page.evaluate(() => {
    window.fetch = async () => new Response(null, { status: 200 });
    window.holdPreview = true;
  });
  await page.keyboard.press('Control+o');
  await expect(dialog.locator('.video-editor-loading')).toHaveAttribute('data-active', 'true');
  await mediaFailure(dialog.locator('video'), 4, 'MEDIA_ELEMENT_ERROR: Format error');
  await expect(alert).toContainText('Try a local H.264 MP4');
  await expect(dialog.getByRole('button', { name: 'Retry playback' })).toHaveCount(0);
  await holdMedia(page, 'open');
  await page.keyboard.press('Control+o');
  await finishMedia(page, 'open', 'cancel');
  await dialog.locator('.settings-close').click();
  await expect(dialog).toBeHidden();
});

test('replacing or closing during recovery cannot revive the previous player', async ({ page }) => {
  const { dialog, video } = await timelineFixture(page);
  await page.evaluate(() => { window.holdPreview = true; });
  await mediaFailure(video);
  await expect(dialog.locator('.video-editor-loading')).toContainText('Restoring playback');
  await page.evaluate(() => {
    window.staleLoaded = window.previewLoaded;
    window.holdPreview = false;
  });
  await page.keyboard.press('Control+o');
  const play = dialog.locator('.video-editor-transport button').first();
  await expect(play).toBeEnabled();
  await page.evaluate(() => window.staleLoaded());
  await expect(dialog.locator('video')).toHaveCount(1);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(play).toBeEnabled();

  await page.evaluate(() => { window.holdPreview = true; });
  await mediaFailure(dialog.locator('video'));
  await expect(dialog.locator('.video-editor-loading')).toContainText('Restoring playback');
  await dialog.locator('.settings-close').click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => window.mediaCalls.at(-1).kind)).toBe('hide');
  await page.evaluate(() => { window.previewLoaded(); window.previewSeeked(); });
  await openAppEntry(page, 'tools', 'video-editor');
  await expect(play).toBeEnabled();
  await expect(video).toHaveJSProperty('paused', true);
  await mediaFailure(video);
  await expect(dialog.locator('.video-editor-loading')).toContainText('Restoring playback');
  await dialog.getByRole('button', { name: 'Close video' }).click();
  await page.evaluate(() => { window.previewLoaded(); window.previewSeeked(); });
  await expect(video).toHaveCount(0);
  await expect(dialog.locator('.video-editor-empty')).toBeVisible();
});
