import assert from 'node:assert/strict';
import { defineNativeCase, BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { isInspection } from './config-contract.mjs';
import { HubActions } from './hub-actions.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyInstalledHub, ownedConnection, inspection,
  inspectRequest, receiptEvidence, stopWatching, visibleConnection } from './runner-flow.mjs';

const progress = 'Hub Processing the settings change\u2026';
const success = 'Hub Settings application verified.';
const observedTier = selection => selection?.next_service_tier ?? selection?.service_tier;

function watchActivity(session, verifiedMessage) {
  const line = document.querySelector('.hub-activity');
  const messages = [];
  const confirmations = [];
  let last = line.textContent.trim();
  const visible = () => {
    const rect = line.getBoundingClientRect();
    return line === document.querySelector('.hub-activity') && document.visibilityState === 'visible'
      && line.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      && rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.left >= 0
      && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth;
  };
  let remainedVisible = visible();
  const sample = () => {
    remainedVisible = visible() && remainedVisible;
    const message = line.textContent.trim();
    if (message !== last) {
      messages.push(message);
      if (message === verifiedMessage) {
        confirmations.push(window.__TAURI_INTERNALS__.invoke('runner_observe', { id: session }).then(
          snapshot => snapshot.state === 'ready' ? {
            generation: snapshot.features.generation,
            applied: snapshot.features.results.filter(result => result.feature === 'session_config'
              && result.operation === 'session_config.apply' && result.phase === 'completed'
              && result.state === 'accepted' && result.reply?.apply_status === 'applied').map(result => result.id)
          } : null, () => null));
      }
    }
    last = message;
  };
  const observer = new MutationObserver(sample);
  observer.observe(line, { subtree: true, childList: true, characterData: true });
  window.__configurationActivity = { read: async () => ({
    messages: [...messages], confirmed: await Promise.all(confirmations), visible: visible() && remainedVisible
  }),
    disconnect: () => observer.disconnect() };
}

async function toggleFast(hub, connection, before, tier) {
  const priorIds = new Set(before.features.results.map(result => result.id));
  await hub.edit('fast', tier === 'fast');
  let snapshot, receipt;
  await hub.wait(async () => {
    snapshot = await hub.observations.snapshot(connection);
    const receipts = snapshot.features.results.filter(result => !priorIds.has(result.id)
      && result.feature === 'session_config' && result.operation === 'session_config.apply'
      && result.phase === 'completed');
    assert.ok(receipts.length <= 1, 'Expected one new apply receipt for one Fast change');
    receipt = receipts[0];
    return !!receipt;
  }, 'No completed authenticated session_config.apply receipt for Fast ' + tier);
  assert.equal(receipt.state, 'accepted', receipt.code);
  assert.equal(receipt.reply.apply_status, 'applied');
  assert.equal(receipt.reply.current?.service_tier, tier);
  assert.ok(receipt.reply.results.some(step => step.setting === 'service_tier' && step.outcome === 'success'
    && step.committed?.service_tier === tier));
  await hub.wait(async () => {
    snapshot = await hub.observations.snapshot(connection);
    const fast = await hub.field('fast');
    return observedTier(snapshot.observation?.selection) === tier && fast && !fast.disabled && fast.value === (tier === 'fast');
  }, 'Fast ' + tier + ' did not settle in both the Runner observation and the Hub control');
  assert.ok(snapshot.observationSerial > before.observationSerial);
  const { agent_id, account, model, reasoning_effort } = before.observation.selection;
  const selection = snapshot.observation.selection;
  assert.deepEqual({ agent_id: selection.agent_id, account: selection.account, model: selection.model,
    reasoning_effort: selection.reasoning_effort }, { agent_id, account, model, reasoning_effort });
  return { snapshot, apply: { id: receipt.id, operation: receipt.operation, phase: receipt.phase, state: receipt.state,
    status: receipt.reply.apply_status, tier, observationSerial: snapshot.observationSerial } };
}

async function fastActivity(browser, hub, connection) {
  const operations = connection.snapshot.features.sessionConfig.operations;
  if (!['session_config.plan', 'session_config.apply'].every(operation => operations.includes(operation))) {
    throw new BlockedPrerequisite('Configured Runner does not advertise session_config.plan and session_config.apply.');
  }
  let config;
  await hub.wait(async () => {
    config = await mountedRunner(browser, 'quick-state', connection.session);
    return !!config?.current && config.model_catalog_status !== 'missing';
  }, 'Authenticated current settings and model catalog did not settle for the owned Runner');
  const initialTier = config.current.service_tier;
  const model = config.options.models.find(option => option.id === config.current.model?.id);
  if (!config.current.account?.profile_name || config.model_catalog_status !== 'available'
      || !['default', 'fast'].includes(initialTier)
      || !['default', 'fast'].every(tier => model?.service_tiers.includes(tier))) {
    throw new BlockedPrerequisite('Current authenticated account/model does not expose both default and fast tiers.');
  }
  const initial = await hub.observations.snapshot(connection);
  assert.equal(observedTier(initial.observation.selection), initialTier);
  const fast = await hub.field('fast');
  assert.ok(fast && !fast.disabled && fast.value === (initialTier === 'fast'), 'Fast control was not ready');
  await browser.execute(watchActivity, connection.session, success);
  const read = () => browser.execute(() => window.__configurationActivity.read());
  const first = await toggleFast(hub, connection, initial, initialTier === 'fast' ? 'default' : 'fast');
  const afterFirst = await read();
  const second = await toggleFast(hub, connection, first.snapshot, initialTier);
  const afterSecond = await read();
  const messages = [afterFirst.messages, afterSecond.messages.slice(afterFirst.messages.length)];
  assert.deepEqual(messages, [[progress, success], [progress, success]], 'Activity messages for the two Fast changes');
  assert.ok(afterFirst.visible && afterSecond.visible, 'Activity footer was not visible throughout both Fast changes');
  const changes = [first, second].map(({ apply }, index) => {
    const confirmation = afterSecond.confirmed[index];
    assert.ok(confirmation?.generation === connection.generation && confirmation.applied.includes(apply.id),
      'Activity success appeared without the matching completed Fast apply receipt');
    return { messages: messages[index], apply, receiptObservedAtSuccess: true };
  });
  return { session: connection.session, generation: connection.generation, initialTier, restoredTier: second.apply.tier,
    footerVisible: true, changes };
}

export function configurationPresentation(runnerRoot) {
  return defineNativeCase({
    id: 'configuration-presentation', presentation: 'nonactivating',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      await ownedConnection(browser, runnerRoot);
      const hub = new HubActions(browser);
      return { tab: await hub.addRunner() };
    },
    async observe(browser) {
      const hub = new HubActions(browser);
      const id = await hub.activeRunner();
      const instructionFocus = [];
      for (const surface of ['single-entry', 'runner']) {
        if (surface === 'single-entry') await hub.selectSingleEntry();
        else await hub.selectRunner(id);
        await hub.wait(async () => (await hub.instructionState(surface))?.disabled === false,
          'Displayed editor unavailable: ' + surface);
        const focus = await browser.execute(() => {
          const input = document.querySelector('textarea[data-instruction]');
          input.focus();
          const rect = input.getBoundingClientRect();
          return { surface: input.getAttribute('aria-label'), focused: input === document.activeElement,
            outline: getComputedStyle(input).outlineStyle, disabled: input.disabled,
            visible: rect.height > 0 && rect.width > 0 && document.visibilityState === 'visible' };
        });
        assert.equal(focus.focused, true); assert.equal(focus.outline, 'none');
        assert.equal(focus.disabled, false); assert.equal(focus.visible, true);
        instructionFocus.push(focus);
      }
      const activity = await browser.execute(() => {
        const line = document.querySelector('.hub-activity');
        return { height: line.getBoundingClientRect().height, wrap: getComputedStyle(line).whiteSpace,
          belowComposer: Math.abs(line.getBoundingClientRect().top - line.previousElementSibling.getBoundingClientRect().bottom) < 1,
          settingsOpen: !!document.querySelector('.installation-setup[open]'),
          detailedPanels: document.querySelectorAll('.config-evidence, .config-plan, .config-receipt').length };
      });
      assert.deepEqual(activity, { height: 22, wrap: 'nowrap', belowComposer: true, settingsOpen: false, detailedPanels: 0 });
      try {
        const connection = await visibleConnection(browser, runnerRoot);
        const fast = await fastActivity(browser, hub, connection);
        return { ...activity, instructionFocus, fast };
      } finally {
        await browser.execute(() => {
          window.__configurationActivity?.disconnect();
          delete window.__configurationActivity;
        });
        await stopWatching(browser);
      }
    }
  });
}

export function configurationSelection(runnerRoot) {
  return defineNativeCase({
    id: 'configuration-selection', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        const connection = await ownedConnection(browser, runnerRoot);
        const before = await inspection(browser, connection);
        const provider = before.result.reply.effective.agent_id;
        if (!['codex', 'claude'].includes(provider))
          throw new BlockedPrerequisite('An active Provider is needed to check Single Entry allocation choices.');
        await hub.selectEntrySetting('provider', provider);
        await hub.selectEntrySetting('mode', 'issue-run');
        const saved = (await hub.settings.saved()).singleEntry;
        assert.deepEqual(saved, { provider, runMode: 'issue-run' });
        const after = await inspection(browser, connection);
        assert.equal(after.result.reply.revision, before.result.reply.revision);
        return { method: 'Single Entry allocation preference selection', identity: {
          session: connection.session, generation: connection.generation,
        }, initialInspection: receiptEvidence(before), saved, nativeRevisionUnchanged: true };
      } finally { await stopWatching(browser); }
    }
  });
}
