import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { defineNativeCase, BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, stopWatching, visibleConnection } from './runner-flow.mjs';
import { providerWorkCase } from './provider-switch.mjs';

const editor = '.video-editor[open]';
const video = editor + ' video';
const openButton = editor + ' .video-editor-header button';
const transport = editor + ' .video-editor-transport button';
const split = editor + ' .video-editor-actions button:first-child';
const remove = editor + ' .video-editor-actions button:nth-child(2)';
const save = editor + ' .video-editor-save';
const close = editor + ' .settings-close';
const segment = editor + ' .video-editor-track button';
const digest = async file => createHash('sha256').update(await fs.readFile(file)).digest('hex');

async function enter(hub) {
  await hub.settings.openMenu('tools');
  await hub.dom.click('[data-menu-item="video-editor"]');
  await hub.wait(async () => {
    const state = await hub.browser.execute(selector => {
      const button = document.querySelector(selector);
      return button && !button.disabled;
    }, openButton);
    return !!state;
  }, 'Installed Runner editor readiness was not reached');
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
  }, editor + ' input[type=range]', elapsed);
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
          focused: document.activeElement?.classList.contains('settings-close') };
      }, editor);
      assert.ok(panel.focused && panel.width > 0.8 * panel.viewport[0] && panel.height > 0.8 * panel.viewport[1]);
      await choose({ target, file: source, kind: 'open', trigger: () => hub.dom.click(openButton) });
      await hub.wait(async () => (await playback(browser))?.width > 0, 'The selected local video did not decode in WebView2');
      const loaded = await playback(browser);
      assert.match(loaded.source, /^https?:\/\/asset\.localhost\//);
      assert.ok(Math.abs(loaded.time - 7) < .04, JSON.stringify(loaded));
      const audio = await browser.executeAsync(async (videoSelector, playSelector, done) => {
        const media = document.querySelector(videoSelector);
        const context = new AudioContext();
        window.videoEditorAudioContext = context;
        const analyser = context.createAnalyser();
        context.createMediaElementSource(media).connect(analyser);
        analyser.connect(context.destination);
        document.querySelector(playSelector).click();
        await context.resume();
        await new Promise(resolve => setTimeout(resolve, 350));
        const pcm = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(pcm);
        document.querySelector(playSelector).click();
        const observation = { time: media.currentTime, paused: media.paused, amplitude: Math.max(...pcm.map(Math.abs)) };
        done(observation);
      }, video, transport);
      assert.ok(audio.time > 7.2 && audio.paused && audio.amplitude > .01, JSON.stringify(audio));

      for (const elapsed of [1, 2, 4, 5]) {
        await seek(hub, elapsed, 7 + elapsed);
        await hub.dom.click(split);
      }
      for (const index of [3, 1, 3]) {
        await hub.dom.click(segment + ':nth-child(' + index + ')');
        await hub.dom.click(remove);
      }
      await hub.wait(async () => (await hub.dom.state(editor + ' .video-editor-transport .video-editor-length')).text.endsWith('00:02.000'),
        'Leading, middle and trailing removal did not leave two seconds');
      await seek(hub, .8, 8.8);
      await hub.dom.click(transport);
      try {
        await hub.wait(async () => (await playback(browser)).time >= 11, 'Preview did not skip the removed middle');
      } catch (error) {
        throw new Error(error.message + ': ' + JSON.stringify(await playback(browser)));
      }
      if (!(await playback(browser)).paused) await hub.dom.click(transport);
      const editedPreviewTime = (await playback(browser)).time;

      await choose({ target, file: destination, kind: 'save', trigger: () => hub.dom.click(save) });
      await hub.wait(async () => (await hub.dom.state(editor + ' .video-editor-saved'))?.text.includes(path.basename(destination)),
        'Native one-shot export did not report a published result');
      const output = await inspectOutput(destination);
      assert.equal(await digest(source), before);
      assert.equal(await runnerTabs(), 0);
      assert.deepEqual((await fs.readdir(temp)).filter(name => name.startsWith('hub-video-')), []);

      await hub.dom.click(close);
      await hub.wait(async () => !await hub.dom.state(editor), 'Video Editor did not close');
      const released = await browser.execute(async source => {
        const response = await fetch(source, { headers: { Range: 'bytes=0-0' } });
        return { status: response.status, focused: document.activeElement?.dataset.menuTrigger };
      }, loaded.source);
      assert.deepEqual(released, { status: 404, focused: 'tools' });
      return { panel, loaded, audio, editedPreviewTime, output, sourcePreserved: true,
        requestDirectoriesAfterExport: 0, activeRunnerTabs: 0, released };
    },
    async settle(browser) {
      await browser.execute(async () => { await window.videoEditorAudioContext?.close(); });
      await stopWatching(browser);
      return settle();
    },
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
  assert.equal((await pending())?.id, command.id, 'The pending Runner interaction changed while opening the editor');
  await hub.dom.click(close);
  await hub.wait(async () => !await hub.dom.state(editor), 'Editor did not close during the Runner interaction');
  assert.equal((await pending())?.id, command.id, 'The pending Runner interaction changed while closing the editor');
  return { command: command.command, commandId: command.id, editorReadyWhileActive: true, editorClosed: true };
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
    ready = await observeActive('after native media status reached ready');
    assert.deepEqual(await runnerState(), runners, 'Opening the editor changed Runner tabs or sessions');
  } catch (error) {
    const install = await hub.dom.state(editor + ' .video-editor-empty button');
    if (install) throw new BlockedPrerequisite('Installed Runner media tools are required: ' + install.text);
    const issue = await hub.dom.state(editor + ' .video-editor-issue');
    if (issue) error.message += ' / ' + issue.text;
    throw error;
  } finally {
    if (ready || await hub.dom.state(editor)) {
      await hub.dom.click(close);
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
