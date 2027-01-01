import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pollMs, startupMs } from '../../tools/native-probe/limits.mjs';
import { editor, inspect } from './video-process.mjs';

function key(browser, value, ctrlKey = false) {
  return browser.execute((key, ctrlKey) => {
    const target = document.querySelector('[role=menu]') ? document.activeElement :
      document.querySelector('.video-editor-stage');
    target.focus();
    target.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
  }, value, ctrlKey);
}

async function menu(browser, ...items) {
  await browser.execute(() => {
    const target = document.querySelector('.video-editor-stage');
    target.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: innerWidth - 3, clientY: innerHeight - 3
    }));
  });
  for (const item of items) {
    await browser.waitUntil(() => browser.execute(id =>
      !!document.querySelector('[data-context-item="' + id + '"]'), item));
    await browser.execute(id => document.querySelector('[data-context-item="' + id + '"]').click(), item);
  }
}

function read(browser) {
  return browser.execute(() => window.__TAURI_INTERNALS__.invoke('video_editor',
    { id: '', action: { kind: 'display' } }));
}

async function expectPrefs(browser, stretch, timeline) {
  await browser.waitUntil(async () => {
    const prefs = await read(browser);
    return prefs.stretch === stretch && prefs.timeline === timeline;
  });
  console.log('display', await read(browser));
}

async function segments(browser) {
  return browser.execute(() => Array.from(document.querySelectorAll('.video-editor-track button[aria-pressed]'),
    b => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')]));
}

async function edit(browser, seconds) {
  await browser.execute(time => {
    const v = document.querySelector('video');
    if (!v.paused) document.querySelector('.video-editor-transport button').click();
    const slider = document.querySelector('.video-editor-seek');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, String(time));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, seconds);
  await browser.waitUntil(() => browser.execute(time => {
    const v = document.querySelector('video');
    return v.paused && !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - time) < .05
      && !!document.querySelector('.video-editor-track button');
  }, seconds), { timeout: startupMs, interval: pollMs });
  console.log('seek', seconds, await segments(browser));
  await browser.waitUntil(() => browser.execute(() =>
    !!document.querySelector('.video-editor-track button:enabled') &&
    !!document.querySelector('.video-editor-cut')), { timeout: startupMs, interval: pollMs });
  await key(browser, 's');
  await browser.waitUntil(async () => (await segments(browser)).length === 2);
  return segments(browser);
}

async function concurrent(a, b, enabled) {
  const start = Date.now() + 800;
  const invoke = (browser, kind) => browser.execute(async (kind, enabled, start) => {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, start - Date.now())));
    const begin = Date.now();
    await window.__TAURI_INTERNALS__.invoke('video_editor', { id: '', action: { kind, enabled } });
    return { kind, begin, end: Date.now() };
  }, kind, enabled, start);
  const results = await Promise.allSettled([invoke(a, 'stretch'), invoke(b, 'timeline')]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
  console.log('parallel', enabled, results.map(r => r.value));
  const [first, second] = results.map(r => r.value);
  assert.ok(Math.max(first.begin, second.begin) < Math.min(first.end, second.end),
    'The two native command intervals did not overlap');
  await expectPrefs(a, enabled, enabled);
}

async function copy(browser, playing) {
  const result = await browser.execute(async playing => {
    const v = document.querySelector('video');
    if (playing) await v.play();
    else v.pause();
    if (playing) {
      const start = v.currentTime;
      for (let n = 0; n < 30 && v.currentTime - start < 0.5; n++) {
        await new Promise(resolve => v.requestVideoFrameCallback(resolve));
      }
      if (v.currentTime - start < 0.5) throw Error('Playback did not advance');
    }
    let accept;
    const copied = new Promise(resolve => { accept = resolve; });
    const sink = { write: async items => accept(await items[0].getType('image/png')) };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: sink });
    try {
      if (navigator.clipboard !== sink) throw Error('No safe clipboard sink');
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext('2d');
      const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const after = document.createElement('canvas');
      after.width = canvas.width;
      after.height = canvas.height;
      ctx.drawImage(v, 0, 0);
      const time = v.currentTime;
      const paused = v.paused;
      const target = document.querySelector('.video-editor-stage');
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true, cancelable: true }));
      const second = after.getContext('2d');
      second.drawImage(v, 0, 0);
      const expected = pixels();
      const next = second.getImageData(0, 0, after.width, after.height).data;
      const image = await createImageBitmap(await copied);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0);
      const actual = pixels();
      return { time, paused, width: image.width, height: image.height,
        bracketStable: next.every((byte, i) => byte === expected[i]),
        differingBytes: actual.reduce((n, byte, i) => n + Number(byte !== expected[i]), 0),
        equal: actual.every((byte, i) => byte === expected[i]) };
    } finally {
      delete navigator.clipboard;
    }
  }, playing);
  console.log('clipboard sink', result);
  assert.equal(result.paused, !playing);
  assert.ok(result.bracketStable && result.equal && result.width === 640 && result.height === 360);
}

async function interruptSlide(browser, shown) {
  const trace = await browser.execute(async () => {
    const stage = document.querySelector('.video-editor-stage');
    const video = stage.querySelector('video');
    const bars = ['.video-editor-tools', '.video-bottom'].map(s => document.querySelector(s));
    const wake = () => stage.dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, pointerType: 'mouse', clientX: innerWidth / 2, clientY: innerHeight / 2
    }));
    stage.focus();
    wake();
    const frames = [];
    const losses = [];
    const lost = event => losses.push([event.type, performance.now()]);
    window.addEventListener('blur', lost, true);
    const start = performance.now();
    let interrupted = null;
    let settled = 0;
    try {
      while (performance.now() - start < 5000) {
        const time = await new Promise(resolve => requestAnimationFrame(resolve));
        const [top, bottom] = bars.map(bar => bar.getBoundingClientRect());
        const rect = video.getBoundingClientRect();
        const idle = !!document.querySelector('.video-idle');
        const frame = {
          time, idle, top: top.y, bottom: bottom.y,
          video: [rect.left, rect.top, rect.right, rect.bottom],
          cursor: getComputedStyle(stage).cursor,
          stageFocused: document.activeElement === stage, focused: document.hasFocus(),
          visible: [video, ...bars].every(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        };
        if (!idle && interrupted === null) frames.length = 0;
        frames.push(frame);
        if (idle && interrupted === null && top.y < -top.height / 4 && top.bottom > 0 &&
            bottom.bottom > innerHeight + bottom.height / 4 && bottom.y < innerHeight) {
          interrupted = { index: frames.length - 1, time: performance.now() };
          wake();
        }
        if (interrupted && !idle && time - interrupted.time > 350) {
          if (++settled === 3) break;
        }
      }
    } finally {
      window.removeEventListener('blur', lost, true);
    }
    return { frames, losses, interrupted, scale: devicePixelRatio };
  });
  console.log('Synthetic pointermove', JSON.stringify(trace));
  const { frames, losses, interrupted } = trace;
  assert.ok(interrupted, 'No mid-slide wake');
  assert.deepEqual(losses, []);
  const first = frames[0];
  assert.notEqual(first.cursor, 'none');
  for (const [i, frame] of frames.entries()) {
    assert.deepEqual(frame.video, shown.stage);
    assert.ok(frame.stageFocused && frame.focused && frame.visible);
    assert.equal(frame.idle, i > 0 && i <= interrupted.index);
    assert.equal(frame.cursor, frame.idle ? 'none' : first.cursor);
  }
  for (const [bar, height] of [['top', shown.top[3] - shown.top[1]],
    ['bottom', shown.bottom[3] - shown.bottom[1]]]) {
    const offsets = frames.map(f => (f[bar] - shown[bar][1]) / height * (bar === 'top' ? -1 : 1));
    const peak = offsets.indexOf(Math.max(...offsets));
    assert.ok(peak >= interrupted.index && peak <= interrupted.index + 1);
    assert.ok(offsets[interrupted.index - 1] > 0 && offsets[peak + 1] > 0);
    assert.ok(offsets.every(v => v >= -0.001 && v < 1));
    assert.ok(offsets.every((v, i) => !i || (i <= peak
      ? v >= offsets[i - 1] - 0.001 : v <= offsets[i - 1] + 0.001)));
    assert.ok(offsets.slice(-3).every(v => Math.abs(v) < 0.001));
  }
}

async function capture(browser, dir, name) {
  await delay(400);
  const geometry = await browser.execute(() => {
    const box = selector => {
      const b = document.querySelector(selector)?.getBoundingClientRect();
      return b && b.height && b.width ? [b.left, b.top, b.right, b.bottom] : null;
    };
    return { viewport: [innerWidth, innerHeight], scale: devicePixelRatio,
      fit: document.querySelector('video').style.objectFit,
      top: box('.video-editor-tools'), bottom: box('.video-bottom'), stage: box('video'),
      track: box('.video-editor-track'), menus: Array.from(document.querySelectorAll('[role=menu]'),
        el => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }) };
  });
  console.log(name, geometry);
  await browser.saveScreenshot(path.join(dir, name + '.png'));
  return geometry;
}

export async function verify(attempt, executable, clip) {
  const hive = path.join(attempt, 'display.hiv');
  const receipt = path.join(attempt, 'reveal.json');
  const bytes = await fs.readFile(executable);
  assert.ok(bytes.includes(Buffer.from(hive)) && bytes.includes(Buffer.from(receipt)),
    'Missing private bindings in native test executable');
  const marker = path.basename(attempt);
  assert.deepEqual(inspect('read', attempt), { Unrelated: marker });
  const launch = run => editor(attempt, executable, clip, run);
  await launch(async a => {
    await expectPrefs(a, false, false);
    const left = await edit(a, 3);
    await launch(b => compare(a, b, left));
  });
  async function compare(a, b, left) {
    await expectPrefs(b, false, false);
    const right = await edit(b, 7);
    console.log('independent edits', left, right);
    assert.notDeepEqual(left, right);
    await menu(a, 'aspect', 'stretch1');
    await expectPrefs(a, true, false);
    await menu(b, 'bottom', 'timeline1');
    await expectPrefs(b, true, true);
    assert.equal(await b.execute(() => document.querySelector('video').style.objectFit), 'contain');
    await concurrent(a, b, false);
    await concurrent(a, b, true);
    assert.deepEqual(await segments(a), left);
    assert.deepEqual(await segments(b), right);
    await key(a, 'z', true);
    await a.waitUntil(async () => (await segments(a)).length === 1);
    assert.deepEqual(await segments(b), right);
    await key(a, 'y', true);
    await a.waitUntil(async () => (await segments(a)).length === 2);
    assert.deepEqual(await segments(a), left);
  }
  const saved = inspect('read', attempt);
  console.log('after both exits', saved);
  assert.deepEqual(saved, { Stretch: 1, Timeline: 1, Unrelated: marker });
  await launch(async browser => {
    await expectPrefs(browser, true, true);
    await browser.execute(() => document.querySelector('video').pause());
    await browser.waitUntil(() => browser.execute(() => {
      const tiles = Array.from(document.querySelectorAll('.video-editor-track img'));
      return tiles.length > 0 && tiles.every(tile => tile.complete && tile.naturalWidth > 0);
    }), { timeout: startupMs, interval: pollMs });
    await key(browser, 'Enter');
    await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.video-editor-fullscreen')));
    await browser.waitUntil(() => browser.execute(() => {
      const track = document.querySelector('.video-editor-track');
      const tiles = Array.from(track.querySelectorAll('img'));
      return tiles.length > 0 && tiles.every(tile => tile.complete && tile.naturalWidth > 0)
        && !document.querySelector('.video-bottom').getAnimations().length;
    }));
    const shown = await capture(browser, attempt, 'timeline');
    assert.ok(shown.track && shown.fit === 'fill');
    await browser.waitUntil(() => browser.execute(() => !!document.querySelector('.video-idle')));
    const hidden = await capture(browser, attempt, 'hidden');
    assert.deepEqual(hidden.stage, shown.stage);
    assert.ok(hidden.top[3] <= 1 && hidden.bottom[1] >= hidden.viewport[1] - 1);
    await browser.execute(() => document.querySelector('.video-editor-stage')
      .dispatchEvent(new PointerEvent('pointermove', { bubbles: true })));
    await browser.waitUntil(() => browser.execute(() =>
      !document.querySelector('.video-idle') && !document.querySelector('.video-bottom').getAnimations().length));
    await interruptSlide(browser, shown);
    await menu(browser, 'bottom');
    const edge = await capture(browser, attempt, 'edge');
    assert.equal(edge.menus.length, 2);
    for (const [x,y,r,d] of edge.menus) assert.ok(x >= 0 && y >= 0 && r <= edge.viewport[0] && d <= edge.viewport[1]);
    await key(browser, 'Escape');
    await browser.waitUntil(() => browser.execute(() => document.querySelectorAll('[role=menu]').length === 1));
    await key(browser, 'Escape');
    await browser.waitUntil(() => browser.execute(() => !document.querySelector('[role=menu]')));
    await menu(browser, 'bottom', 'timeline0');
    await expectPrefs(browser, true, false);
    const seek = await capture(browser, attempt, 'seek');
    assert.deepEqual(seek.stage, shown.stage);
    assert.ok(!seek.track);
    await interruptSlide(browser, seek);
    await key(browser, 'Escape');
    await browser.waitUntil(() => browser.execute(() => !document.querySelector('.video-editor-fullscreen')));
    assert.ok((await capture(browser, attempt, 'normal')).track);
    const failures = [];
    try {
      await menu(browser, 'location');
      await browser.waitUntil(async () => !!await fs.stat(receipt).catch(() => false));
      const args = JSON.parse(await fs.readFile(receipt, 'utf8'));
      console.log('Explorer sink', args);
      assert.deepEqual(args, ['/select,', clip]);
    } catch (error) { failures.push(error); }
    for (const playing of [false, true]) {
      try { await copy(browser, playing); }
      catch (error) { failures.push(error); }
    }
    if (failures.length) throw new AggregateError(failures);
  });
}
