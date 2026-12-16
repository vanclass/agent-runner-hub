import assert from 'node:assert/strict';
import { defineNativeCase, outcome } from './case.mjs';
import { until, noActivation, displayed } from './observations.mjs';

async function endSession(browser, platform) {
  if (platform !== 'win32') return browser.deleteSession();
  await browser.switchToWindow('main');
  // Use the tray's persistence handoff. The in-process WebDriver listener
  // and its session retire with the Hub, which the native owner observes.
  await browser.execute(() => {
    // Only fixture teardown is synthetic. Keep background windows hidden and
    // let the real confirmation and shutdown owners settle the process.
    const presentation = new Map([['is_visible', true], ['is_minimized', false], ['set_focus', null]]);
    const response = command => presentation.get(command?.split('plugin:window|')[1]);
    const fetch = window.fetch;
    const bridge = window.chrome.webview, send = bridge.postMessage;
    window.fetch = (input, init) => {
      const url = new URL(input, location.href);
      const value = url.hostname === 'ipc.localhost' ? response(decodeURIComponent(url.pathname.slice(1))) : undefined;
      if (value === undefined) return fetch.call(window, input, init);
      return Promise.resolve(new Response(JSON.stringify(value), {
        headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' },
      }));
    };
    bridge.postMessage = raw => {
      const message = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const value = response(message?.cmd);
      if (value === undefined) return send.call(bridge, raw);
      queueMicrotask(() => window.__TAURI_INTERNALS__.runCallback(message.callback, value));
    };
    const accept = () => {
      const action = document.querySelector('dialog[open]:has(#hub-exit-targets) .tab-close-confirm');
      if (!action) return;
      confirm.disconnect();
      window.fetch = fetch;
      bridge.postMessage = send;
      action.click();
      return true;
    };
    const confirm = new MutationObserver(accept);
    if (accept()) return;
    confirm.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    window.setTimeout(() => {
      void window.__TAURI_INTERNALS__.invoke('plugin:event|emit_to', {
        target: { kind: 'WebviewWindow', label: 'main' },
        event: 'hub-exit-requested', payload: null,
      });
    }, 0);
  });
}

// One invocation, one case, one process/profile and one driver session.
// Resource owners implement settlement; this pipeline orders those boundaries.
export async function executeCase(spec, environment, resources) {
  const testCase = defineNativeCase(spec);
  const focusRequired = testCase.presentation === 'focus-required';
  const visibleAtCreation = environment.build?.visibleAtCreation === true;
  if (focusRequired && environment.platform !== 'win32') {
    throw new TypeError('Focus-required native cases support Windows only');
  }
  const evidence = { schemaVersion: 2, caseId: testCase.id, environment,
    startedAt: new Date().toISOString(), stage: 'prerequisites', stages: {},
    focusRequired: focusRequired ? 'input requires existing Computer Use ownership' : 'not requested' };
  // Same host UTC as the Windows sampler. Boundaries show timing, not causation.
  function mark(operation) {
    if (environment.platform === 'win32' && !focusRequired) {
      (evidence.operations ??= []).push({ operation, atUtc: new Date().toISOString() });
    }
  }
  let owner, browser, failure;
  const peers = new Set();
  async function openPeer() {
    assert.equal(environment.platform, 'win32');
    assert.equal(testCase.presentation, 'background');
    const owner = await resources.startPeer();
    let browser;
    const peer = {
      async snapshot() {
        const state = await owner.request('snapshot');
        noActivation(state);
        assert.equal(state.visible, false);
        assert.equal(state.pid, owner.pid);
        return state;
      },
      async close({ throughCloseRequest = false } = {}) {
        try {
          if (browser && throughCloseRequest) {
            // A successful exit can retire the in-process listener before it responds.
            // The owned stop receipt below requires an unforced, successful exit.
            await browser.closeWindow().catch(() => {});
          } else if (browser) {
            await endSession(browser, environment.platform);
          }
        } finally {
          browser = undefined;
          const result = await owner.stop();
          peers.delete(peer);
          noActivation(result);
          assert.equal(result.stopped, true);
          assert.equal(result.forced, false);
          assert.equal(result.exitCode, 0);
          assert.equal(result.listenerReleased, true);
        }
      },
    };
    peers.add(peer);
    await until(async () => (await peer.snapshot()).hwnd, resources.signal);
    await until(async () => (await owner.request('listener')).listeners.length, resources.signal);
    browser = await owner.connect();
    await testCase.ready(browser, { profile: environment.profile, executable: environment.executable });
    return { ...peer, browser };
  }
  try {
    mark('launch');
    owner = await resources.start();
    evidence.pid = owner.pid;
    mark('started');
    evidence.stages.initial = await until(async () => {
      const state = await owner.request('snapshot');
      return state.hwnd && (owner.initialPresentation !== 'nonactivating' || state.visible) ? state : null;
    }, resources.signal);
    evidence.initialPresentation = visibleAtCreation ? 'visible-at-creation' : owner.initialPresentation ?? 'background';
    if (visibleAtCreation) {
      assert.ok(focusRequired);
      assert.equal(evidence.stages.initial.pid, owner.pid);
      assert.equal(evidence.stages.initial.visible, true, 'Owned main window was hidden at first observation');
    } else if (evidence.initialPresentation === 'nonactivating') {
      assert.equal(testCase.presentation, 'nonactivating', 'Background evidence cannot be downgraded');
      displayed(evidence.stages.initial, evidence.stages.initial);
    } else {
      assert.equal(evidence.initialPresentation, 'background');
      assert.equal(evidence.stages.initial.visible, false);
    }
    noActivation(evidence.stages.initial);
    evidence.listener = await until(async () => {
      const state = await owner.request('listener');
      return state.listeners.length ? state : null;
    }, resources.signal);
    mark('connect');
    browser = await resources.connect();
    mark('connected');
    evidence.stages.connected = await owner.request(testCase.replaceView ? 'browser' : 'snapshot');
    noActivation(evidence.stages.connected);
    evidence.stage = 'readiness';
    await testCase.ready(browser, { profile: environment.profile, executable: environment.executable });
    resources.signal.throwIfAborted();
    if (focusRequired) {
      evidence.stage = 'presentation';
      if (visibleAtCreation) {
        const state = evidence.stages.beforeInput = await owner.request('snapshot');
        assert.equal(state.pid, owner.pid);
        assert.equal(state.hwnd, evidence.stages.initial.hwnd, 'Owned input window changed');
        assert.equal(state.visible, true, 'Owned input window became hidden');
        noActivation(state);
      } else {
        evidence.stages.placed = await owner.request('show');
        displayed(evidence.stages.initial, evidence.stages.placed);
      }
    }
    mark('ready');
    evidence.stage = 'assertions';
    evidence.observations = await testCase.run(browser, focusRequired
      ? Object.freeze({ pid: owner.pid, hwnd: evidence.stages.initial.hwnd,
        snapshot: () => owner.request('snapshot'),
        ...(testCase.replaceView ? { tray: async (action = 'tray') => (await owner.request(action)).menu } : {}),
        closeMain: () => owner.request('close-main', { hwnd: evidence.stages.initial.hwnd }) })
      : testCase.replaceView ? Object.freeze({
          initial: evidence.stages.connected,
          activity: async () => (await owner.request('activity')).activity,
          loseBrowser: () => owner.request('browser-loss'),
          tray: async (action = 'tray') => (await owner.request(action)).menu,
          show: () => owner.request('show'),
          close: hwnd => owner.request('close-main', { hwnd }),
          snapshot: () => owner.request('snapshot'),
          restored: async epoch => {
            await until(async () => {
              const { menu } = await owner.request('tray');
              if (menu.epoch > epoch && menu.stage === 'failed') throw Error('Native recovery exhausted');
              return menu.epoch > epoch && !menu.stage;
            }, resources.signal);
            const replaced = await owner.request('browser');
            assert.equal(replaced.pid, owner.pid);
            assert.ok(replaced.hwnd);
            noActivation(replaced);
            return evidence.stages.replaced = replaced;
          },
        })
      : testCase.concurrent ? Object.freeze({ openPeer, snapshot: () => owner.request('snapshot') }) : undefined);
    if (testCase.afterRestart) {
      if (testCase.presentation === 'background') {
        evidence.stages.beforeRestart = await owner.request('snapshot');
        noActivation(evidence.stages.beforeRestart);
        assert.equal(evidence.stages.beforeRestart.visible, false, 'Background Hub became visible before restart');
      }
      const connected = browser;
      browser = undefined;
      await endSession(connected, environment.platform);
      evidence.firstTeardown = await owner.stop();
      noActivation(evidence.firstTeardown);
      assert.equal(evidence.firstTeardown.stopped, true);
      assert.equal(evidence.firstTeardown.forced, false);
      assert.equal(evidence.firstTeardown.exitCode, 0);
      owner = await resources.start();
      evidence.restartPid = owner.pid;
      evidence.stages.firstInitial = evidence.stages.initial;
      evidence.stages.initial = await until(async () => {
        const state = await owner.request('snapshot');
        return state.hwnd ? state : null;
      }, resources.signal);
      noActivation(evidence.stages.initial);
      if (testCase.presentation === 'background') assert.equal(evidence.stages.initial.visible, false);
      await until(async () => (await owner.request('listener')).listeners.length, resources.signal);
      browser = await resources.connect();
      noActivation(await owner.request('snapshot'));
      await testCase.ready(browser, { profile: environment.profile, executable: environment.executable });
      evidence.restartObservations = await testCase.afterRestart(browser, evidence.observations,
        testCase.concurrent ? () => owner.request('snapshot') : undefined);
    }
    evidence.stages.afterActions = await owner.request('snapshot');
    if (focusRequired) {
      assert.equal(evidence.stages.afterActions.pid, owner.pid);
      assert.equal(evidence.stages.afterActions.hwnd, evidence.stages.initial.hwnd, 'Owned input window changed');
    } else {
      noActivation(evidence.stages.afterActions);
      if (testCase.presentation === 'background') {
        assert.equal(evidence.stages.afterActions.visible, false, 'Background Hub became visible');
      }
    }
    resources.signal.throwIfAborted();
    if (testCase.presentation === 'nonactivating') {
      evidence.stage = 'presentation';
      mark('place');
      evidence.stages.placed = await owner.request('show');
      mark('placed');
      displayed(evidence.stages.replaced ?? evidence.stages.initial, evidence.stages.placed);
      evidence.stage = 'displayed-assertions';
      evidence.displayedObservations = await testCase.observe(browser, () => owner.request('snapshot'), mark);
      mark('final-capture');
      await resources.capture(browser);
      mark('captured');
      evidence.stages.observed = await owner.request('snapshot');
      noActivation(evidence.stages.observed);
    }
    evidence.stage = 'completed';
  } catch (error) {
    failure = error;
    evidence.failure = { stage: evidence.stage, name: error.name, message: error.message };
  } finally {
    mark('teardown');
    const cleanupErrors = [];
    for (const peer of peers) {
      try { await peer.close(); }
      catch (error) { cleanupErrors.push({ stage: 'peer-teardown', message: error.message }); }
    }
    let mayTeardown = true;
    if (focusRequired && browser) {
      try { evidence.settlement = await testCase.settle(browser); }
      catch (error) {
        mayTeardown = false;
        cleanupErrors.push({ stage: 'case-settlement', message: error.message });
      }
    }
    if (browser && mayTeardown) {
      mark('exit-request');
      try { await endSession(browser, environment.platform); }
      catch (error) {
        cleanupErrors.push({ stage: environment.platform === 'win32' ? 'exit-request' : 'driver', message: error.message });
      }
    }
    if (owner && mayTeardown) {
      try {
        mark('stop');
        evidence.teardown = await owner.stop();
        mark('stopped');
        if (!focusRequired) noActivation(evidence.teardown);
        assert.equal(evidence.teardown.forced, false);
        assert.equal(evidence.teardown.exitCode, 0);
        assert.equal(evidence.teardown.listenerReleased, true);
      } catch (error) { cleanupErrors.push({ stage: 'native', message: error.message }); }
    }
    try {
      assert.ok(!owner || evidence.teardown?.stopped, 'Owned settlement required before profile removal');
      await resources.release();
      evidence.resourcesReleased = true;
    } catch (error) { cleanupErrors.push({ stage: 'profile', message: error.message }); }
    if (testCase.afterOwnedExit && evidence.teardown?.stopped && evidence.teardown.listenerReleased) {
      try { evidence.fixtureCleanup = await testCase.afterOwnedExit(); }
      catch (error) { cleanupErrors.push({ stage: 'fixture', message: error.message }); }
    }
    evidence.outcome = cleanupErrors.length ? 'failed' : outcome(failure);
    if (cleanupErrors.length) evidence.cleanupErrors = cleanupErrors;
    await resources.record(evidence);
  }
  return evidence;
}
