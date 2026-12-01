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

export function configurationSelection(runnerRoot, directRoot) {
  return defineNativeCase({
    id: 'configuration-selection', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        const connection = await ownedConnection(browser, runnerRoot);
        const before = await inspection(browser, connection);
        const provider = before.result.reply.effective.agent_id;
        const providerLabel = id => ({ codex: 'Codex', claude: 'Claude', none: 'None' })[id] ?? 'Unavailable';
        const account = before.result.reply.options.accounts.find(value => value.agent_id === provider
          && JSON.stringify(value) === JSON.stringify(before.result.reply.current.account));
        if (!account || !before.result.reply.availability.account) throw new BlockedPrerequisite(
          'The effective Provider has no current account available in the authenticated catalog.');
        await hub.selectProviderAccount(provider, account);
        await hub.wait(async () => (await hub.field('account'))?.disabled === false,
          'Hub account catalog did not settle');
        const providers = (await hub.field('account')).options
          .filter(option => option.value && !option.disabled).map(option => option.value.agent_id);
        assert.ok(providers.every(id => id === provider));
        const catalog = await inspectRequest(browser, connection,
          { operation: 'session_config.inspect', api_version: 1, account, offset: 0 });
        assert.equal(catalog.result.state, 'accepted');
        assert.ok(isInspection(catalog.result.reply));
        assert.deepEqual(catalog.result.reply.model_options_account, account);
        if (catalog.result.reply.model_catalog_status !== 'available') throw new BlockedPrerequisite(
          'Ordinary startup account model catalog unavailable: ' + catalog.result.reply.model_catalog_status);
        let models;
        await hub.wait(async () => {
          const field = await hub.field('model');
          if (!field || field.disabled) return false;
          models = field.options.filter(option => option.value && !option.disabled).map(option => option.value);
          return models.length > 0;
        }, 'Hub model catalog did not settle after account selection');
        const uiModels = models.map(model => model.model);
        for (const model of catalog.result.reply.options.models) assert.ok(uiModels.includes(model.id));
        const compatible = models.filter(choice => catalog.result.reply.options.models.some(value => value.id === choice.model
          && value.reasoning_efforts.includes(choice.reasoning_effort) && value.service_tiers.includes(choice.service_tier)));
        const currentModel = (await hub.field('model')).value;
        const model = compatible.find(choice => choice.model !== currentModel?.model) ?? compatible[0];
        if (!model) throw new BlockedPrerequisite('No compatible authenticated model candidate');
        assert.equal(model.agent_id, provider);
        await hub.edit('model', model);
        assert.deepEqual((await hub.field('model')).value, model);
        const reasoning = (await hub.field('reasoning')).options.find(option => !option.disabled && option.value !== model.reasoning_effort);
        if (reasoning) await hub.edit('reasoning', reasoning.value);
        const fast = await hub.field('fast');
        if (!fast.disabled) await hub.edit('fast', !fast.value);
        const requestedModel = (await hub.field('model')).value;
        if (reasoning) assert.equal(requestedModel.reasoning_effort, reasoning.value);
        if (!fast.disabled) assert.equal(requestedModel.service_tier, fast.value ? 'default' : 'fast');
        const modeField = await hub.field('mode');
        const modes = modeField.options.filter(option => option.value && !option.disabled).map(option => option.value);
        const targetModes = modes.filter(value => !['direct-run', 'pure-direct-run'].includes(value));
        const mode = targetModes.find(value => value !== modeField.value) ?? targetModes[0] ?? modes[0];
        if (!mode) throw new BlockedPrerequisite('No available run-mode candidate in native catalog');
        await hub.edit('mode', mode);
        const target = (await hub.field('target'))?.options.find(option => !option.disabled && option.value)?.value;
        if (target) {
          await hub.edit('target', target);
          assert.deepEqual((await hub.field('target')).value, target);
        }
        const saved = (await hub.settings.saved()).singleEntry;
        assert.deepEqual((await hub.field('account')).value, account);
        assert.deepEqual(saved.accountIdentity, account);
        assert.equal((await hub.field('mode')).value, mode);
        assert.equal(saved.runMode, mode);
        assert.deepEqual(saved.model, requestedModel);
        assert.equal((await hub.instructionState('single-entry')).value, '');
        const directMode = modes.find(value => ['direct-run', 'pure-direct-run'].includes(value));
        if (directRoot && directMode) {
          await hub.edit('mode', directMode);
          await hub.edit('directRoot', directRoot);
          assert.equal((await hub.field('directRoot')).value, directRoot);
        }
        for (const surface of ['Single Entry', 'Runner']) {
          if (surface === 'Runner') await hub.addRunner();
          await hub.wait(async () => (await hub.providerLabels()).includes(`Effective Provider: ${providerLabel(provider)}`),
            'Effective Provider unavailable: ' + surface);
        }
        const after = await inspection(browser, connection);
        assert.equal(after.result.reply.revision, before.result.reply.revision, 'Hub draft must not apply native configuration');
        return { method: 'actual Hub draft selection from ordinary authenticated catalog',
          identity: { session: connection.session, generation: connection.generation },
          initialInspection: receiptEvidence(before), catalog: receiptEvidence(catalog),
          uiCatalogAgreesWithNative: true, draftPersisted: true, nativeRevisionUnchanged: true,
          edited: { account: true, model: true, mode: true, reasoning: !!reasoning, fast: !fast.disabled,
            target: !!target, directRoot: !!(directRoot && directMode) },
          workAdmission: 'not exercised', workStart: 'not exercised' };
      } finally { await stopWatching(browser); }
    }
  });
}
