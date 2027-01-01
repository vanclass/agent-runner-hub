import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { defineNativeCase, BlockedPrerequisite, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { providerWorkCase } from './provider-switch.mjs';

const editor = '.video-editor[open]';
const video = editor + ' video';
const openButton = editor + ' .video-editor-open';
const transport = editor + ' .video-editor-transport button:first-child';
const save = editor + ' .video-editor-tools > [aria-haspopup=menu]';
const label = 'video-editor';

async function dismiss(hub) {
  await hub.browser.closeWindow();
  await hub.wait(async () => !await hub.dom.state(editor), 'Retained editor did not hide');
  await hub.browser.switchToWindow('main');
}

async function saveCommand(hub, mode) {
  await hub.dom.click(save);
  if (mode) await hub.dom.click('[data-context-item=mode]');
  await hub.dom.click('[data-context-item=' + (mode ?? 'whole') + ']');
}
const segment = editor + ' .video-editor-track button';
const digest = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');

async function enter(hub) {
  await hub.browser.switchToWindow('main');
  await hub.settings.openMenu('tools');
  await hub.dom.click('[data-menu-item="video-editor"]');
  await hub.wait(async () => (await hub.browser.getWindowHandles()).includes(label), 'No editor window');
  await hub.browser.switchToWindow(label);
  await hub.wait(async () => {
    const state = await hub.browser.execute((selector, loaded) => {
      const button = document.querySelector(selector);
      return (button && !button.disabled) || !!document.querySelector(loaded);
    }, openButton, video);
    return !!state;
  }, 'Installed Runner editor readiness was not reached');
}

async function observeOpening(hub) {
  const { browser } = hub;
  const editorOpened = Date.now();
  await enter(hub);
  await browser.execute(editorOpened => {
    const times = window.videoTimes = { editorOpened, requests: [], identity: performance.timeOrigin };
    const bridge = window.__TAURI_INTERNALS__;
    if (Object.getOwnPropertyDescriptor(bridge, 'invoke')?.writable === false) {
      const callbacks = bridge.callbacks, set = callbacks.set;
      callbacks.set = function(id, callback) {
        return set.call(this, id, data => {
          const reply = data?.media ?? data;
          if (reply?.schema_version === 1 && ['status', 'playback', 'analyze', 'probe'].includes(reply.operation)) {
            const states = reply.result?.capabilities;
            const capability = reply.operation === 'analyze' && states
              ? states.frames === 'pending' ? 'fast' : states.fast === 'pending' ? 'frames' : 'both'
              : undefined;
            times.requests.push({ action: reply.operation, capability, end: Date.now(), ok: reply.ok });
          }
          return callback(data);
        });
      };
      times.observation = 'reply';
      return;
    }
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args, ...rest) => {
      if (command !== 'video_editor') return invoke(command, args, ...rest);
      const row = { action: args.action.kind, capability: args.action.capability, start: Date.now() };
      times.requests.push(row);
      const result = await invoke(command, args, ...rest);
      if (result?.media) row.action = result.media.operation;
      row.end = Date.now();
      return result;
    };
  }, editorOpened);
}

export function videoEditorReadiness(runnerRoot) {
  return defineNativeCase({
    id: 'video-editor-readiness', presentation: 'background',
    async ready(browser) { await readyInstalledHub(browser, runnerRoot); },
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await observeOpening(hub);
        const identity = await browser.execute(() => performance.timeOrigin);
        await dismiss(hub);
        await hub.wait(async () => !(await hub.dom.state(editor)), 'Editor did not hide');
        await enter(hub);
        const times = await browser.execute(() => window.videoTimes);
        console.log('Readiness reuse', JSON.stringify(times));
        assert.equal(times.identity, identity);
        assert.equal(times.requests.filter(row => row.action === 'status').length, 0);
        await dismiss(hub);
        return times;
      } finally { await stopWatching(browser); }
    },
  });
}

export function stagedVideoPlayback({ runnerRoot, source, choose, settle, capture, startupOnly = false }) {
  return defineNativeCase({
    id: startupOnly ? 'video-editor-startup' : 'video-editor-staged', presentation: 'focus-required',
    async ready(browser) { await readyInstalledHub(browser, runnerRoot); },
    async settle(browser) { await stopWatching(browser); return settle(); },
    async run(browser, target) {
      const hub = new HubActions(browser);
      await observeOpening(hub);
      await observePlayback(browser);
      await choose({ target, file: source, kind: 'open', trigger: () => hub.dom.click(openButton) });
      try {
        await hub.wait(() => browser.execute(() => !!window.videoTimes.sought), 'WebView2 seek did not present', 300000);
      } finally {
        console.log('Video readiness', JSON.stringify(await browser.execute(() => ({
          times: window.videoTimes, issue: document.querySelector('.video-editor-issue')?.textContent,
        }))));
      }
      if (capture) await capture(browser);
      await waitForEvidence(hub, 'fast');
      if (startupOnly) {
        const times = await browser.execute(() => window.videoTimes);
        console.log('Startup and Fast observation', JSON.stringify(times));
        assert.deepEqual(times.requests.filter(row => ['status', 'playback', 'probe', 'analyze'].includes(row.action))
          .map(row => row.action), ['playback', 'analyze']);
        assert.equal(times.requests.find(row => row.action === 'analyze').capability, 'fast');
        assert.ok(times.chooserReturned && times.chooserReturned <= times.attached);
        assert.ok(times.metadata && times.frame && times.playing && times.advanced && times.uncovered);
        assert.ok(times.sought < times.fast);
        await hub.dom.click(editor + ' .video-editor-eject');
        await dismiss(hub);
        return times;
      }
      await saveCommand(hub, 'exact');
      await waitForEvidence(hub, 'frames');
      const times = await browser.execute(() => window.videoTimes);
      console.log('Staged video observation', JSON.stringify(times));
      assert.ok(times.duration > 3500 && times.frame && times.playing && times.advanced && times.sought);
      assert.ok(times.sought < times.fast && times.fast < times.frames);
      assert.equal(times.requests.filter(row => row.action === 'status').length, 0);
      assert.deepEqual(times.requests.filter(row => row.action === 'analyze').map(row => row.capability),
        ['fast', 'frames']);
      await hub.dom.click(editor + ' .video-editor-eject');
      await dismiss(hub);
      return times;
    },
  });
}

async function observePlayback(browser) {
  await browser.execute(() => {
    const times = window.videoTimes;
    times.ready = Date.now();
    window.addEventListener('focus', () => {
      if (!times.attached) times.chooserReturned = Date.now();
    });
    const observer = new MutationObserver(() => {
      const video = document.querySelector('.video-editor-stage video');
      if (!video) return;
      if (times.attached) observer.disconnect();
      if (times.attached) return;
      times.attached = Date.now();
      video.addEventListener('loadeddata', () => { times.loaded = Date.now(); }, { once: true });
      video.addEventListener('canplay', () => { times.canPlay = Date.now(); }, { once: true });
      video.addEventListener('loadedmetadata', () => {
        times.metadata = Date.now();
        times.duration = video.duration;
      }, { once: true });
      const presented = (_, { mediaTime, expectedDisplayTime }) => {
        times.frame ??= Date.now();
        times.expectedDisplay ??= Math.round(performance.timeOrigin + expectedDisplayTime);
        if (mediaTime > .05 && !times.advanced) times.advanced = Date.now();
        if (mediaTime > 1799 && !video.seeking) times.sought = Date.now();
        else video.requestVideoFrameCallback(presented);
      };
      video.requestVideoFrameCallback(presented);
      video.addEventListener('playing', () => { times.playing ??= Date.now(); });
      const exercise = () => {
        const play = document.querySelector('.video-editor-transport button');
        const overlay = document.querySelector('.video-editor-loading');
        if (times.frame && (!overlay || Number(getComputedStyle(overlay).opacity) === 0)) {
          times.uncovered ??= Date.now();
        }
        if (times.frame && play && !play.disabled && !times.play) {
          times.play = Date.now();
          play.click();
        }
        if (times.advanced && times.uncovered && !times.seek) {
          times.seek = Date.now();
          const slider = document.querySelector('.video-editor-seek');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '1800');
          slider.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (!times.sought && Date.now() - times.attached < 60000) requestAnimationFrame(exercise);
        else if (times.sought) play.click();
      };
      requestAnimationFrame(exercise);
    });
    observer.observe(document.body, { subtree: true, attributes: true, childList: true });
  });
}

async function waitForEvidence(hub, capability) {
  await hub.browser.execute(() => document.querySelector('video').dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })));
  await hub.dom.click('[data-context-item=info]');
  await hub.wait(async () => hub.browser.execute(key => {
    const status = document.querySelector('.video-info .video-analysis');
    if (status?.dataset[key] !== 'ready') return false;
    if (window.videoTimes) window.videoTimes[key] = window.videoTimes.requests
      .find(row => row.capability === key)?.end;
    return true;
  }, capability), 'Missing ' + capability + ' evidence', 900000);
  await hub.dom.click('.video-info .settings-close');
}

async function playback(browser) {
  return browser.execute(selector => {
    const media = document.querySelector(selector);
    return media ? { time: media.currentTime, duration: media.duration, seeking: media.seeking,
      paused: media.paused, width: media.videoWidth, source: media.currentSrc } : null;
  }, video);
}

async function seek(hub, elapsed, expectedSourceTime) {
  await hub.browser.execute((selector, elapsed) => {
    const slider = document.querySelector(selector);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(elapsed));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, editor + ' .video-editor-seek', elapsed);
  await hub.wait(async () => {
    const current = await playback(hub.browser);
    return !current.seeking && Math.abs(current.time - expectedSourceTime) < 0.04;
  }, 'WebView2 did not seek to source ' + expectedSourceTime);
}

// The editor fixture can prove timing and file-dialog delivery without
// attaching to an existing Hub. The caller supplies the fixture-owned Computer Use interval.
export function videoEditorAcceptance({ runnerRoot, source, destination, choose, settle, inspectOutput }) {
  let temp;
  return defineNativeCase({
    id: 'video-editor-windows', presentation: 'focus-required',
    async ready(browser, { profile }) {
      if (!choose || !settle) throw new BlockedPrerequisite('A dedicated Computer Use chooser is required.');
      temp = path.join(path.dirname(profile), 'tmp');
      await readyInstalledHub(browser, runnerRoot);
    },
    async run(browser, target) {
      const hub = new HubActions(browser);
      const before = await digest(source);
      const runnerTabs = () => browser.execute(() => document.querySelectorAll('.runner-row').length);
      assert.equal(await runnerTabs(), 0);
      await enter(hub);

      const panel = await browser.execute(selector => {
        const dialog = document.querySelector(selector);
        const rect = dialog.getBoundingClientRect();
        return { width: rect.width, height: rect.height, viewport: [innerWidth, innerHeight],
          focused: dialog.contains(document.activeElement) };
      }, editor);
      assert.ok(panel.focused && panel.width > 0.8 * panel.viewport[0] && panel.height > 0.8 * panel.viewport[1]);
      await choose({ target, file: source, kind: 'open', trigger: () => hub.dom.click(openButton) });
      await hub.wait(async () => (await playback(browser))?.width > 0
        && (await hub.dom.state(transport))?.disabled === false, 'The selected local video did not become playable in WebView2');
      const loaded = await playback(browser);
      assert.match(loaded.source, /^https?:\/\/asset\.localhost\//);
      assert.ok(Math.abs(loaded.time) < .04, JSON.stringify(loaded));
      const audio = await browser.executeAsync(async (videoSelector, playSelector, done) => {
        const media = document.querySelector(videoSelector);
        const context = new AudioContext();
        window.videoEditorAudioContext = context;
        const analyser = context.createAnalyser();
        context.createMediaElementSource(media).connect(analyser);
        analyser.connect(context.destination);
        document.querySelector(playSelector).click();
        await context.resume();
        const pcm = new Float32Array(analyser.fftSize);
        const deadline = performance.now() + 3000;
        let amplitude = 0;
        while (performance.now() < deadline && (media.currentTime <= .2 || amplitude <= .01)) {
          await new Promise(resolve => setTimeout(resolve, 50));
          analyser.getFloatTimeDomainData(pcm);
          amplitude = Math.max(amplitude, ...pcm.map(Math.abs));
        }
        document.querySelector(playSelector).click();
        const observation = { time: media.currentTime, paused: media.paused, amplitude };
        done(observation);
      }, video, transport);
      assert.ok(audio.time > .2 && audio.paused && audio.amplitude > .01, JSON.stringify(audio));

      await waitForEvidence(hub, 'fast');
      const text = async selector => (await hub.dom.state(selector))?.text ?? '';
      const publish = async file => {
        await choose({ target, file, kind: 'save', trigger: () => saveCommand(hub) });
        await hub.dom.click(editor + ' .export-status');
        await hub.wait(async () => (await text('.export-list article:last-child .video-editor-saved')).includes(path.basename(file)),
          'Native export did not report publication of ' + path.basename(file));
        await hub.dom.click('.export-list .settings-close');
      };
      await hub.dom.click(save);
      await hub.dom.click('[data-context-item=mode]');
      assert.match(await text('[data-context-item=fast]'), /✓/);
      await hub.dom.click('[data-context-item=fast]');
      const unchanged = destination.replace(/\.mp4$/i, '-unchanged.mp4');
      await publish(unchanged);
      assert.equal(await digest(unchanged), before);

      for (const [requested, snapped] of [[1.8, 2], [6.1, 6], [11.9, 12], [18.1, 18]]) {
        await seek(hub, requested, requested);
        await hub.browser.keys('s');
        await hub.wait(async () => Math.abs((await playback(browser)).time - snapped) < .04,
          'Fast split did not commit ' + snapped);
      }
      await browser.execute(selector => {
        const buttons = document.querySelectorAll(selector);
        for (const index of [0, 2, 4]) buttons[index].dispatchEvent(new MouseEvent('click', {
          bubbles: true, ctrlKey: index > 0,
        }));
      }, segment);
      await hub.browser.keys('Delete');
      await hub.wait(async () => (await text(editor + ' .video-editor-transport .video-editor-time')).endsWith('00:10.000'),
        'Batch removal did not leave 10 seconds');
      const count = () => browser.execute(selector => document.querySelectorAll(selector).length, segment);
      await browser.keys(['Control', 'z']);
      await hub.wait(async () => await count() === 5 && !(await playback(browser)).seeking,
        'Undo did not restore the five original segments');
      assert.equal(await browser.execute(selector => document.querySelectorAll(selector + '[aria-pressed=true]').length,
        segment), 3);
      await browser.keys(['Control', 'y']);
      await hub.wait(async () => await count() === 2 && !(await playback(browser)).seeking,
        'Redo did not reinstate the two remaining segments');
      const restored = await playback(browser);
      assert.ok(restored.paused && Math.abs(restored.time - 18) < .04);
      assert.equal(restored.source, loaded.source);
      await seek(hub, 3.8, 5.8);
      await hub.dom.click(transport);
      await hub.wait(async () => (await playback(browser)).time >= 12, 'Preview did not skip the removed middle');
      if (!(await playback(browser)).paused) await hub.dom.click(transport);
      const editedPreviewTime = (await playback(browser)).time;

      const layout = () => browser.execute(selector => {
        const dialog = document.querySelector(selector);
        const stage = dialog.querySelector('.video-editor-stage').getBoundingClientRect();
        const visible = child => !!dialog.querySelector(child)?.getClientRects().length;
        return { stageTop: stage.top, stageWidth: stage.width, stageHeight: stage.height,
          width: innerWidth, height: innerHeight, screenWidth: screen.width, screenHeight: screen.height,
          title: !dialog.classList.contains('video-editor-fullscreen'), source: visible('.video-editor-header'), close: visible('.settings-close'),
          toolbar: visible('.video-editor-tools'), track: visible('.video-editor-track'),
          selected: [...dialog.querySelectorAll('.video-editor-track [aria-pressed=true]')].map(item => item.ariaLabel) };
      }, editor);
      const press = key => browser.execute((selector, key) => {
        document.querySelector(selector).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      }, editor + ' .video-editor-workspace', key);
      const windowed = await layout();
      await press('f');
      await hub.wait(async () => {
        const state = await layout();
        return !state.title && state.width === state.screenWidth && state.height === state.screenHeight;
      }, 'Native borderless fullscreen did not fill the monitor');
      const fullscreen = await layout();
      assert.ok(!fullscreen.close && !fullscreen.source && fullscreen.toolbar);
      assert.equal(fullscreen.stageTop, 0);
      assert.equal(fullscreen.stageWidth, fullscreen.width);
      assert.ok(fullscreen.stageHeight > fullscreen.height * .7, JSON.stringify(fullscreen));
      await press('Escape');
      await hub.wait(async () => {
        const state = await layout();
        return state.title && state.width === windowed.width && state.height === windowed.height;
      }, 'Escape did not restore the windowed editor');
      assert.deepEqual((await layout()).selected, windowed.selected);
      assert.ok(Math.abs((await playback(browser)).time - editedPreviewTime) < .04);

      // The chooser must select MOV in the native File type list.
      const trimmed = destination.replace(/\.mp4$/i, '-trimmed.mov');
      await publish(trimmed);
      await hub.dom.click(editor + ' .export-status');
      await hub.dom.click('.export-list article:last-child summary');
      const timing = await text('.export-list article:last-child details');
      await hub.dom.click('.export-list .settings-close');
      assert.match(timing, /00:10\.000/);
      assert.match(timing, /Video source PTS 2–6/);
      assert.match(timing, /Video source PTS 12–18/);
      assert.match(timing, /AAC source 2\.00533/);
      const fastOutput = await inspectOutput(trimmed);
      await saveCommand(hub, 'exact');
      await waitForEvidence(hub, 'frames');
      await publish(destination);
      const output = await inspectOutput(destination);
      assert.equal(await digest(source), before);
      assert.equal(await runnerTabs(), 0);
      assert.deepEqual((await fs.readdir(temp)).filter(name => name.startsWith('hub-video-')), []);

      await dismiss(hub);
      await hub.wait(async () => !await hub.dom.state(editor), 'Video Editor did not close');
      await enter(hub);
      const retained = await playback(browser);
      assert.equal(retained.source, loaded.source);
      assert.ok(retained.paused);
      await hub.dom.click(editor + ' .video-editor-eject');
      await hub.wait(async () => !await playback(browser), 'Close video did not release the player');
      await dismiss(hub);
      await hub.wait(async () => !await hub.dom.state(editor), 'Empty editor did not hide');
      const released = await browser.execute(async source => {
        const response = await fetch(source, { headers: { Range: 'bytes=0-0' } });
        return { status: response.status, focused: document.activeElement?.dataset.menuTrigger };
      }, loaded.source);
      assert.equal(released.status, 403);
      return { panel, loaded, audio, editedPreviewTime, windowed, fullscreen, fastOutput, output, sourcePreserved: true,
        requestDirectoriesAfterExport: 0, activeRunnerTabs: 0, released };
    },
    async settle(browser) {
      await browser.execute(async () => { await window.videoEditorAudioContext?.close(); });
      await stopWatching(browser);
      return settle();
    },
  });
}

// Use a sufficiently long H.264/AAC source so Exact remains active across the second dialog.
export function videoQueueAcceptance({ runnerRoot, source, destination, choose, settle, inspectOutput }) {
  return defineNativeCase({
    id: 'video-editor-queue', presentation: 'focus-required',
    async ready(browser) { await readyInstalledHub(browser, runnerRoot); },
    async run(browser, target) {
      const hub = new HubActions(browser);
      const before = await digest(source);
      const copy = destination.replace(/\.mp4$/i, '-copy.mp4');
      const state = selector => hub.dom.state(selector);
      const running = '.export-status[data-running="1"]';
      await enter(hub);
      await choose({ target, file: source, kind: 'open', trigger: () => hub.dom.click(openButton) });
      await hub.wait(async () => (await playback(browser))?.width > 0 && !(await state(save)).disabled,
        'Source did not become playable', 90000);
      const loaded = await playback(browser);
      await saveCommand(hub, 'exact');
      await waitForEvidence(hub, 'frames');
      await choose({ target, file: destination, kind: 'save', trigger: () => saveCommand(hub) });
      await hub.wait(() => state(editor + ' ' + running), 'Exact was not running');
      await seek(hub, 2, 2);
      await hub.dom.click(transport);
      await hub.wait(async () => (await playback(browser)).time > 2.15, 'Playback stalled');
      await hub.dom.click(transport);
      const played = await playback(browser);
      await saveCommand(hub, 'fast');
      await choose({ target, file: copy, kind: 'save', trigger: () => saveCommand(hub) });
      const queued = running + '[data-queued="1"]';
      await hub.wait(() => state(editor + ' ' + queued), 'Fast did not queue behind Exact');
      await dismiss(hub);
      await hub.wait(async () => !await state(editor), 'Editor remained open');
      assert.ok(await state('.toolbar > ' + queued));
      await hub.dom.click('.toolbar > ' + queued);
      const states = () => browser.execute(() => [...document.querySelectorAll('.export-list article')]
        .map(node => node.dataset.state));
      const first = await states();
      assert.deepEqual(first, ['running', 'queued']);
      await hub.wait(async () => (await states()).every(value => !['running', 'queued'].includes(value)),
        'Queue did not drain', 300000);
      assert.deepEqual(await states(), ['completed', 'completed'], (await state('.export-list')).text);
      assert.equal(await digest(copy), before);
      assert.equal(await digest(source), before);
      const output = await inspectOutput(destination);
      assert.ok(Math.abs(output.duration - loaded.duration) < .1);
      await hub.dom.click('.export-list .settings-close');
      await enter(hub);
      const retained = await playback(browser);
      assert.ok(retained.paused && retained.source === loaded.source);
      await dismiss(hub);
      return { played, first, output, byteCopyVerified: true, retained };
    },
    async settle(browser) { await stopWatching(browser); return settle(); },
  });
}

async function watchPresentedFrames(browser) {
  await browser.execute(selector => {
    const state = window.videoEditorFrames = { frames: [], seeks: 0 };
    const observer = new MutationObserver(() => {
      const media = document.querySelector(selector);
      if (!media) return;
      observer.disconnect();
      state.supported = typeof media.requestVideoFrameCallback === 'function';
      if (!state.supported) return;
      media.addEventListener('seeking', () => { state.seeks += 1; });
      const record = (_, { mediaTime, presentedFrames }) => {
        state.frames.push({ mediaTime, presentedFrames });
        media.requestVideoFrameCallback(record);
      };
      media.requestVideoFrameCallback(record);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }, video);
}

async function presentedFrames(browser) {
  const observation = await browser.execute(selector => {
    const media = document.querySelector(selector);
    return { ...window.videoEditorFrames, seeking: media.seeking, paused: media.paused, clock: media.currentTime };
  }, video);
  if (!observation.supported) throw new UnverifiedObservation('WebView2 frame presentation callbacks are unavailable');
  return observation;
}

async function frameStep(hub, key, expected, offset, boundary = false) {
  const { browser } = hub;
  const before = await presentedFrames(browser);
  const handled = await browser.execute((selector, key) => !document.querySelector(selector).dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })), editor + ' .video-editor-workspace', key);
  assert.ok(handled, 'The editor did not handle ' + key);
  if (!boundary) await hub.wait(async () => {
    const current = await presentedFrames(browser);
    return !current.seeking && current.frames.length > before.frames.length;
  }, 'No new presented frame for ' + key + ' at source PTS ' + expected).catch(async error => {
    throw new UnverifiedObservation(error.message + ': ' + JSON.stringify(await presentedFrames(browser)));
  });
  const after = await presentedFrames(browser);
  assert.ok(after.paused && !after.seeking, JSON.stringify(after));
  if (boundary) assert.equal(after.seeks, before.seeks, 'A boundary shortcut initiated a seek');
  const frames = after.frames.slice(boundary ? before.frames.length - 1 : before.frames.length);
  for (const { mediaTime } of frames) assert.ok(Math.abs(mediaTime + offset - expected) < .001,
    JSON.stringify({ key, expected, actual: mediaTime + offset, clock: after.clock }));
  return { key, expected, mediaTimes: frames.map(frame => frame.mediaTime), boundary };
}

async function checkFrameSequence(hub, points, offset) {
  const steps = [];
  const step = async (key, index, boundary) => steps.push(await frameStep(hub, key, points[index], offset, boundary));
  await step(',', 0, true);
  await step('.', 1);
  await step('.', 2);
  await step(',', 1);
  await step(',', 0);

  await saveCommand(hub, 'exact');
  for (const index of [3, 6]) {
    const target = points[index];
    const start = target - (target - points[index - 1]) / 4;
    await seek(hub, start - points[0], start - offset);
    const cut = editor + ' .video-editor-cut';
    const proposal = await hub.browser.execute(selector => ({
      elapsed: Number(document.querySelector(selector).dataset.time),
      label: document.querySelector(selector + '-label').textContent,
    }), cut);
    assert.ok(Math.abs(proposal.elapsed - (target - points[0])) < .000001);
    await hub.dom.click(cut);
    await hub.wait(async () => {
      const state = await presentedFrames(hub.browser);
      return !state.seeking && state.paused && Math.abs(state.clock + offset - target) < .001
        && Math.abs(state.frames.at(-1).mediaTime + offset - target) < .001;
    }, 'Preview did not present the proposed frame');
    steps.push({ start, proposal, presented: (await presentedFrames(hub.browser)).frames.at(-1).mediaTime });
    await hub.browser.keys('s');
  }
  const clickSegment = index => hub.browser.execute((selector, index) => {
    document.querySelectorAll(selector)[index].click();
  }, segment, index);
  await clickSegment(1);
  await hub.browser.keys('Delete');
  const count = () => hub.browser.execute(selector => document.querySelectorAll(selector).length, segment);
  assert.equal(await count(), 2, 'The middle segment was not removed');
  await step(',', 2);
  await step('.', 6);
  for (let index = 7; index < points.length; index += 1) await step('.', index);
  await step('.', points.length - 1, true);
  return steps;
}

export function videoEditorFrameNavigation({ runnerRoot, source, probe, choose, settle }) {
  return defineNativeCase({
    id: 'video-editor-frame-navigation', presentation: 'focus-required',
    async ready(browser) {
      if (!choose || !settle) throw new BlockedPrerequisite('A dedicated Computer Use chooser is required.');
      await readyInstalledHub(browser, runnerRoot);
    },
    async run(browser, target) {
      const hub = new HubActions(browser);
      const points = probe.video_frame_pts;
      assert.equal(probe.metadata.sha256, await digest(source));
      assert.ok(points.length >= 8 && points[0] > 0 && points[0] === probe.source_range.start);
      assert.ok(points[1] > points[0] && points[2] > points[1]);
      assert.ok(Math.abs((points[2] - points[1]) - (points[1] - points[0])) > .01);
      await enter(hub);
      await watchPresentedFrames(browser);
      await choose({ target, file: source, kind: 'open', trigger: () => hub.dom.click(openButton) });
      await hub.wait(async () => (await hub.dom.state(transport))?.disabled === false,
        'The selected VFR video did not become playable in WebView2');
      const loaded = await playback(browser);
      assert.match(loaded.source, /^https?:\/\/asset\.localhost\//);
      await hub.wait(async () => (await presentedFrames(browser)).frames.length > 0,
        'WebView2 did not report the initially presented frame').catch(error => { throw new UnverifiedObservation(error.message); });
      const offset = points[0] - loaded.time;
      await browser.execute(selector => document.querySelector(selector).dispatchEvent(
        new KeyboardEvent('keydown', { key: ',', bubbles: true, cancelable: true })), editor);
      await waitForEvidence(hub, 'frames');
      const steps = await checkFrameSequence(hub, points, offset);
      await dismiss(hub);
      return { sourceFramePts: points, offset, removed: { start: points[3], end: points[6] }, steps };
    },
    async settle(browser) { await stopWatching(browser); return settle(); },
  });
}

async function observeCommandWithEditor(hub, connection) {
  const snapshot = () => hub.observations.snapshot(connection);
  await hub.wait(async () => {
    const active = await hub.observations.active();
    return active?.fresh && !active.controlBusy;
  }, 'Owned Runner command control was unavailable');
  const prior = (await snapshot()).results.at(-1)?.id ?? 0;
  await hub.draft('runner', '/model');
  await hub.submit('runner');
  const pending = async () => (await snapshot()).results.find(result =>
    result.id > prior && result.command === '/model' && result.state === 'pending-interaction');
  await hub.wait(pending, 'Owned Runner did not open the model interaction');
  const command = await pending();
  await enter(hub);
  await hub.browser.switchToWindow('main');
  assert.equal((await pending())?.id, command.id, 'The pending Runner interaction changed while opening the editor');
  await hub.browser.switchToWindow(label);
  await dismiss(hub);
  assert.equal((await pending())?.id, command.id, 'The pending Runner interaction changed while closing the editor');
  return { command: command.command, commandId: command.id, editorReadyWhileActive: true, editorClosed: true };
}

export function videoEditorKeyboard(runnerRoot, computerUse) {
  let inputAttempted = false;
  return defineNativeCase({
    id: 'video-editor-keyboard', presentation: 'focus-required',
    async ready(browser) {
      if (!computerUse?.pressShortcuts || !computerUse?.settle)
        throw new BlockedPrerequisite('An authorized Computer Use owner is required for native shortcuts');
      await readyInstalledHub(browser, runnerRoot);
      await enter(new HubActions(browser));
      await browser.execute(selector => {
        window.editorKeys = [];
        document.querySelector(selector).addEventListener('keydown', event => {
          if (event.ctrlKey && /^[sm]$/i.test(event.key)) window.editorKeys.push(event);
        }, true);
      }, editor);
    },
    async run(browser, target) {
      inputAttempted = true;
      await computerUse.pressShortcuts(target);
      const keys = await browser.execute(() => window.editorKeys.map(event =>
        [event.key.toLowerCase(), event.shiftKey, event.defaultPrevented, event.isTrusted]));
      assert.deepEqual(keys, [['s', false, true, true], ['s', true, true, true], ['m', false, true, true]]);
      return { keys };
    },
    async settle(browser) {
      let status;
      if (inputAttempted) {
        status = await computerUse.settle();
        assert.equal(status.desktop_owned, false);
        for (const field of ['native_input', 'presentation', 'desktop_lease', 'worker_exit'])
          assert.equal(status.settlement?.[field], true);
      }
      await stopWatching(browser);
      return status?.settlement;
    },
  });
}

export function videoEditorDuringCommand(runnerRoot) {
  return defineNativeCase({
    id: 'video-editor-during-runner-command', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        return await observeCommandWithEditor(hub, connection);
      } finally { await stopWatching(browser); }
    },
  });
}

async function observeProviderWorkWithEditor(hub, observeActive) {
  const runnerState = () => hub.browser.execute(() => ({
    tabs: [...document.querySelectorAll('.runner-row')].map(row => row.dataset.runnerId),
    sessions: Object.keys(window.__wg3Observation.snapshots).sort(),
  }));
  const runners = await runnerState();
  const before = await observeActive('before opening the editor');
  let ready;
  try {
    await enter(hub);
    await hub.browser.switchToWindow('main');
    ready = await observeActive('after native media status reached ready');
    assert.deepEqual(await runnerState(), runners, 'Opening the editor changed Runner tabs or sessions');
  } catch (error) {
    const install = await hub.dom.state(editor + ' .video-editor-empty button');
    if (install) throw new BlockedPrerequisite('Installed Runner media tools are required: ' + install.text);
    const issue = await hub.dom.state(editor + ' .video-editor-issue');
    if (issue) error.message += ' / ' + issue.text;
    throw error;
  } finally {
    if ((await hub.browser.getWindowHandles()).includes(label)) {
      await hub.browser.switchToWindow(label);
      await dismiss(hub);
      await hub.wait(async () => !await hub.dom.state(editor), 'Editor did not close during Provider work');
    }
  }
  const closed = await observeActive('after closing the editor');
  assert.deepEqual(await runnerState(), runners, 'Closing the editor changed Runner tabs or sessions');
  return { before, ready, closed, runnerTabs: runners.tabs, runnerSessions: runners.sessions };
}

export function videoEditorDuringProviderWork(runnerRoot) {
  const work = providerWorkCase(runnerRoot, 'runner', { duringWork: observeProviderWorkWithEditor });
  return defineNativeCase({ ...work, id: 'video-editor-during-provider-work' });
}
