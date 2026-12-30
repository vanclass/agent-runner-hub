
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { commandMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { readyInstalledHub, visibleConnection, stopWatching } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { prepareRunnerToast, verifyRunnerToast } from './desktop-work-toasts.mjs';
import { bundledSoundNames, fixtureWav, readBundledSound } from '../../fixtures/notification-audio.mjs';
import { subagentNotifications } from '../../fixtures/subagent-notifications.mjs';

function addedName(bundled) {
  let index = 0;
  const name = () => `Native probe chime ${index}.WAV`;
  while (bundled.some(file => file.toLowerCase() === name().toLowerCase())) ++index;
  return name();
}

const list = browser => browser.execute(() => window.__TAURI_INTERNALS__.invoke('list_notification_sounds'));

async function prepareSoundFiles(browser, profile) {
  await browser.waitUntil(() => browser.execute(() => !!window.__TAURI_INTERNALS__?.invoke
    && document.readyState === 'complete'));
  const folder = path.join(profile, 'notification-sounds');
  const bundled = await bundledSoundNames();
  const added = addedName(bundled);
  const files = await list(browser);
  if (files.includes(added)) {
    assert.deepEqual(await fs.readFile(path.join(folder, added)), fixtureWav());
    if (bundled.length) assert.deepEqual(await fs.readFile(path.join(folder, bundled[0])), fixtureWav());
    return;
  }
  assert.deepEqual(files.sort(), bundled);
  for (const name of bundled) {
    assert.deepEqual(await fs.readFile(path.join(folder, name)), await readBundledSound(name));
  }
  if (bundled.length) await fs.writeFile(path.join(folder, bundled[0]), fixtureWav());
  await fs.writeFile(path.join(folder, added), fixtureWav(), { flag: 'wx' });
  await fs.writeFile(path.join(folder, 'notes.txt'), 'excluded', { flag: 'wx' });
}

export const notificationSoundsCase = defineNativeCase({
  id: 'notification-sounds',
  presentation: 'background',
  ready: (browser, { profile }) => prepareSoundFiles(browser, profile),
  async run(browser) {
    const bundled = await bundledSoundNames();
    const added = addedName(bundled);
    const files = (await list(browser)).sort();
    assert.deepEqual(files, [added, ...bundled].sort());
    const playback = await browser.execute(playNativeFile, added);
    assert.ok(playback.duration > 0 && playback.elapsed >= playback.duration && playback.state === 'running');
    return { files, playback, audibleOutput: 'not exercised (muted graph)' };
  },
  async afterRestart(browser, { files }) {
    assert.deepEqual((await list(browser)).sort(), files);
    return { files, localFilesPreserved: true };
  },
});

export const subagentBindingCase = runnerRoot => defineNativeCase({
  id: 'subagent-binding-toast',
  presentation: 'background',
  ready: browser => readyInstalledHub(browser, runnerRoot),
  async run(browser) {
    const hub = new HubActions(browser);
    await hub.addRunner();
    const { session, generation, tab } = await visibleConnection(browser, runnerRoot);
    try {
      const popup = await prepareRunnerToast(browser, hub, 'background', true);
      const tabName = await browser.execute(() => document.querySelector('.runner-row.active .runner-name').textContent);
      const send = observations => mountedRunner(browser, 'notification-probe', { session, generation, observations });
      const { admitted, bound, started, interrupted, completed } = subagentNotifications('native-invocation');
      assert.equal(await send([admitted, bound, started, interrupted]), true);
      const before = await verifyRunnerToast(browser, popup, { tabName, heading: 'Work Interrupted' });
      assert.equal(await send([completed]), true);
      const key = JSON.stringify(['subagent_turn', bound.work_id.id, bound.execution_id]);
      const id = JSON.stringify(['work', tab, key]);
      const after = await verifyRunnerToast(browser, popup, { tabName, heading: 'Work Completed', id });
      return { before, after, id, eventSource: 'controlled Work in the mounted Runner' };
    } finally {
      await stopWatching(browser);
    }
  },
});

export const issueInterruptionCase = (runnerRoot, source) => defineNativeCase({
  id: 'issue-interruption-events',
  presentation: 'nonactivating',
  async ready(browser, { profile }) {
    if (!runnerRoot && source) {
      const { stageProducer } = await import('./issue-sidebar-lifecycle.mjs');
      runnerRoot = path.join(profile, 'issue-interruption');
      await stageProducer(source, runnerRoot, true);
    }
    await readyInstalledHub(browser, runnerRoot);
    await prepareSoundFiles(browser, profile);
  },
  async run() {},
  async observe(browser) {
    const hub = new HubActions(browser);
    await hub.addRunner();
    const { session, generation, tab } = await visibleConnection(browser, runnerRoot, subagentCompletionMs);
    await browser.execute(observePlayback, false);
    const playback = index => browser.execute(i => window.notificationProbe.playbacks[i], index);
    const bundled = await bundledSoundNames();
    const soundName = bundled[1];
    const others = [...bundled.filter(name => name !== soundName), addedName(bundled)];
    await selectSound(browser, hub, 'workInterrupted', soundName, others, () => playback(0));
    const popup = await prepareRunnerToast(browser, hub, 'background', true);
    const tabName = await browser.execute(() => document.querySelector('.runner-row.active .runner-name').textContent);
    const card = (event, count = 1) => verifyRunnerToast(browser, popup, { tabName, count, heading: 'Work Interrupted',
      id: JSON.stringify(['work', tab, event]) });
    const starts = () => browser.execute(() => window.notificationProbe.starts);
    const windowState = key => browser.execute(key => window.__TAURI_INTERNALS__.invoke('plugin:window|is_' + key), key);
    async function activate() {
      await browser.switchToWindow('desktop-notifications');
      try {
        // Restoration can precede the foreground verdict and originating-tab selection.
        const selector = '.work-toast-card:not(:disabled):not([data-outcome])';
        const id = await browser.execute(selector => document.querySelector(selector)?.dataset.card, selector);
        assert.ok(id, 'Expected a fresh actionable interruption');
        await hub.dom.click(selector);
        await hub.wait(() => browser.execute(id => {
          const card = [...document.querySelectorAll('.work-toast-card')].find(node => node.dataset.card === id);
          return !card || card.classList.contains('dismissing') || !!card.dataset.outcome;
        }, id), 'Popup activation did not settle', commandMs);
      } finally {
        await browser.switchToWindow('main');
      }
      await hub.wait(async () => await windowState('visible') && !await windowState('minimized')
        && await browser.execute(tab => document.querySelector('.runner-row.active')?.dataset.runnerId === tab, tab),
      'The popup did not restore its originating Runner', commandMs);
    }
    async function send(event, activity, incident = 0, groups = []) {
      const work = { observation_id: 'terminal:1', origin: 'terminal', submission_request_id: null,
        run_mode: 'issue-run', state: incident ? 'suspended' : 'active', admission: 'admitted',
        terminal: false, outcome: incident ? 'interrupted' : 'pending',
        work_id: { kind: 'issue', id: 'fixture-issue' }, execution_id: 'fixture-exec',
        event_id: event, started_event_id: 1, owner_revision: event, interruption_event_id: incident,
        owner: incident === 2 ? 'issue_lifecycle' : 'issue_stage_control', code: '',
        result: groups.length ? { interruptions: groups.map(([work_group_id, interruption_event_id]) =>
          ({ work_group_id, interruption_event_id, action: 'EXECUTE_WORKER', candidate_generation: 9 })) } : null };
      assert.equal(await mountedRunner(browser, 'notification-probe', { session, generation, observations: [work],
        activity, groups: activity === 'mixed' ? { active: 1, suspended: 1 } : undefined }), true);
      await hub.wait(() => hub.dom.state('.runner-row.active .status-dot.' + activity),
        'Missing ' + activity + ' marker', commandMs);
    }
    try {
      await send(1, 'running');
      await send(2, 'suspended', 2);
      await hub.wait(() => playback(1), 'First interruption sound', commandMs);
      const first = await card(1);
      await send(3, 'suspended', 2);
      await card(1);
      assert.equal(await starts(), 2); // Includes selector preview.
      await send(4, 'running');
      await browser.minimizeWindow();
      await hub.wait(() => windowState('minimized'), 'Window did not minimize');
      await send(5, 'mixed', 5);
      await hub.wait(() => playback(2), 'Second interruption sound', commandMs);
      const second = await card(2);
      assert.equal(second.main.minimized, true);
      assert.equal(await starts(), 3);
      await activate();
      await send(6, 'running');
      await hub.settings.edit('closeBehavior', 'tray');
      await browser.closeWindow();
      await hub.wait(async () => !await windowState('visible'), 'Window did not hide to tray');
      await send(9, 'suspended', 9, [['B3-D', 9], ['', 8]]);
      await hub.wait(() => playback(4), 'Both scoped sounds must finish', commandMs);
      const parallel = await card(4, 2);
      assert.equal(parallel.main.visible, false);
      await send(10, 'mixed', 8, [['', 8]]);
      await card(3, 2);
      assert.equal(await starts(), 5);
      await activate();
      if (source) {
        await hub.addRunner();
        const other = await visibleConnection(browser, runnerRoot, subagentCompletionMs);
        assert.notEqual(other.tab, tab);
        await activate();
      }
      const sounds = await browser.execute(() => window.notificationProbe.playbacks.slice(1));
      for (const sound of sounds) {
        assert.ok(sound.hasSignal);
        assert.equal(sound.duration, (await playback(0)).duration);
        assert.ok(sound.duration > 0 && sound.elapsed >= sound.duration && sound.state === 'running');
      }
      return { first, second, parallel, soundName, sounds, source: 'controlled Work on the mounted session',
        output: 'Unmodified WebView audio destination', audibleOutput: 'unobserved' };
    } finally {
      await stopWatching(browser);
    }
  },
});

export const notificationSoundEventsCase = runnerRoot => defineNativeCase({
  id: 'notification-sound-events',
  presentation: 'background',
  async ready(browser, { profile }) {
    await readyInstalledHub(browser, runnerRoot);
    await prepareSoundFiles(browser, profile);
  },
  async run(browser) {
    const bundled = await bundledSoundNames();
    const added = addedName(bundled);
    const files = (await list(browser)).sort();
    assert.deepEqual(files, [added, ...bundled].sort());
    const { playback, publicationCard, taskAttention } = await exerciseHubPlayback(browser, runnerRoot, added, bundled)
      .finally(() => stopWatching(browser));
    assert.ok(playback.duration > 0 && playback.elapsed >= playback.duration && playback.state === 'running',
      'Event playback must run through the full sound buffer');
    return { files, playback, publicationCard, taskAttention, eventSource: 'controlled observations in the mounted Runner', selector: 'preview and select',
      audibleOutput: 'not exercised (muted graph)' };
  },
});

async function exerciseHubPlayback(browser, runnerRoot, added, bundled) {
  const hub = new HubActions(browser);
  await hub.addRunner();
  const { session, generation } = await visibleConnection(browser, runnerRoot);
  await browser.execute(observePlayback, true);
  const playback = index => browser.execute(i => window.notificationProbe.playbacks[i], index);

  await selectSound(browser, hub, 'workCompleted', added, bundled, () => playback(0));
  const popup = process.platform === 'win32' ? await prepareRunnerToast(browser, hub, 'background', true) : undefined;
  const tabName = await browser.execute(() => document.querySelector('.runner-row.active .runner-name').textContent);
  assert.equal(await mountedRunner(browser, 'notification-probe', { session, generation }), true);
  await hub.wait(() => playback(1), 'Publication sound did not finish before settlement in the WebView', commandMs);
  const publicationCard = popup && await verifyRunnerToast(browser, popup, { tabName, heading: 'Task Published' });
  assert.equal(await mountedRunner(browser, 'notification-probe', { session, generation, settled: true }), true);
  const result = { playback: await playback(1), publicationCard };
  if (!popup) return result;

  await selectSound(browser, hub, 'userRequest', added, bundled, () => playback(2));
  const phases = [['MERGE_REQUIRED', false], ['MERGE_REQUIRED', true], ['MERGE_REQUIRED', true],
    ['REVALIDATION_REQUIRED', false], ['VALIDATING', false], ['REPAIR_EXHAUSTED', false]];
  // Resolved requests are retired even while the notice checkpoint is in flight.
  const observe = phases => mountedRunner(browser, 'notification-attention-probe', { session, generation, phases });
  assert.equal(await observe(phases.slice(0, 3)), true);
  await hub.wait(() => playback(3), 'Request sound did not finish in the WebView', commandMs);
  const card = await verifyRunnerToast(browser, popup, { tabName, count: 2, headings: ['Task Published', 'User Request'] });
  assert.equal(await observe(phases.slice(3)), true);
  await browser.switchToWindow('desktop-notifications');
  try {
    await browser.waitUntil(() => browser.execute(() => document.querySelectorAll('.work-toast-card').length === 1),
      { timeout: commandMs, timeoutMsg: 'Resolved request remained visible' });
  } finally {
    await browser.switchToWindow('main');
  }
  await verifyRunnerToast(browser, popup, { tabName, heading: 'Task Published' });
  assert.equal(await browser.execute(() => window.notificationProbe.starts), 4);
  return { ...result, taskAttention: { phases, card, playback: await playback(3) } };
}

async function selectSound(browser, hub, category, added, bundled, preview) {
  await hub.settings.openMenu('settings');
  await hub.dom.click('[data-menu-item="notification-sounds"]');
  await hub.dom.click(`[data-menu-item="${category}"]`);
  const dialog = '.notification-sound-selector[open]';
  const findOption = () => browser.execute(name => {
    const options = [...document.querySelectorAll('.notification-sound-selector[open] [role="option"]')];
    return options.findIndex(row => row.textContent === name) + 1;
  }, added);
  await hub.wait(() => findOption(), 'Native selector did not list the added sound', commandMs);
  assert.deepEqual((await browser.execute(() => [...document.querySelectorAll(
    '.notification-sound-selector[open] [role="option"]')].map(row => row.textContent))).sort(),
  ['Silent', added, ...bundled].sort());
  assert.equal(await browser.execute(() => document.querySelector(
    '.notification-sound-selector[open] [role="option"][aria-selected="true"]')?.textContent), 'Silent');
  const option = await findOption();
  await hub.dom.click(`${dialog} [role="option"]:nth-child(${option})`);
  await hub.wait(preview, 'Selector preview did not finish in the WebView', commandMs);
  await hub.dom.click(dialog + ' .notification-sound-select');
  await hub.wait(() => browser.execute(() => !document.querySelector('.notification-sound-selector[open]')),
    'Select did not close the selector', commandMs);
  assert.equal(await browser.execute(category => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1') ?? '{}')
    .notificationSounds?.[category], category), added);
  if (await hub.dom.state('.application-menu-shield')) await hub.dom.click('.application-menu-shield');
}

export function observePlayback(muted) {
  const playbacks = [];
  const probe = window.notificationProbe = { playbacks, starts: 0 };
  const prototype = AudioBufferSourceNode.prototype;
  const start = prototype.start;
  prototype.start = function (...args) {
    probe.starts++;
    const context = this.context, started = context.currentTime, duration = this.buffer.duration;
    const activated = navigator.userActivation.hasBeenActive;
    const hasSignal = !muted && this.buffer.getChannelData(0).some(sample => sample !== 0);
    if (muted) {
      const mute = context.createGain();
      mute.gain.value = 0;
      this.disconnect();
      this.connect(mute).connect(context.destination);
    }
    this.addEventListener('ended', () => {
      const outputContextTime = muted ? undefined : context.getOutputTimestamp().contextTime;
      playbacks.push({ duration, elapsed: context.currentTime - started, state: context.state, activated,
        ...(!muted && { hasSignal, sourceStartContextTime: started, outputContextTime }) });
    }, { once: true });
    return start.apply(this, args);
  };
}

async function playNativeFile(name) {
  const bytes = await window.__TAURI_INTERNALS__.invoke('read_notification_sound', { name });
  const audio = new AudioContext();
  const elapsed = audio.currentTime;
  let timeout;
  const run = async () => {
    const buffer = await audio.decodeAudioData(bytes);
    const source = audio.createBufferSource();
    source.buffer = buffer;
    const silentOutput = audio.createGain();
    silentOutput.gain.value = 0;
    source.connect(silentOutput).connect(audio.destination);
    await audio.resume();
    await new Promise(resolve => { source.onended = resolve; source.start(); });
    return { duration: buffer.duration, elapsed: audio.currentTime - elapsed, state: audio.state };
  };
  try {
    return await Promise.race([run(), new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('WebView playback did not settle')), 5_000);
    })]);
  } finally {
    clearTimeout(timeout);
    await audio.close();
  }
}
