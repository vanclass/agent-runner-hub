import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { defineNativeCase, BlockedPrerequisite } from '../../../tools/native-probe/case.mjs';
import { isInspection, sameInstallation } from './config-contract.mjs';
import { HubActions } from './hub-actions.mjs';
import { subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { directPreference } from './provider-switch.mjs';
import { workloadFixture } from './workload-management.mjs';
import { readyInstalledHub, ownedConnection, inspection,
  inspectRequest, readConfigRequest, receiptEvidence, stopWatching, visibleConnection } from './runner-flow.mjs';

const progress = 'Hub Processing the settings change\u2026';
const observedTier = selection => selection?.next_service_tier ?? selection?.service_tier;

function watchActivity() {
  const line = document.querySelector('.hub-activity');
  const messages = [];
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
    if (message !== last) messages.push(message);
    last = message;
  };
  const observer = new MutationObserver(sample);
  observer.observe(line, { subtree: true, childList: true, characterData: true });
  window.__configurationActivity = { read: async () => ({
    messages: [...messages], visible: visible() && remainedVisible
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
  await browser.execute(watchActivity);
  const read = () => browser.execute(() => window.__configurationActivity.read());
  const cleared = () => hub.wait(() => browser.execute(() => !document.querySelector('.hub-activity').textContent.trim()),
    'Runner Activity did not clear after Fast change');
  const first = await toggleFast(hub, connection, initial, initialTier === 'fast' ? 'default' : 'fast');
  await cleared();
  const afterFirst = await read();
  const second = await toggleFast(hub, connection, first.snapshot, initialTier);
  await cleared();
  const afterSecond = await read();
  const messages = [afterFirst.messages, afterSecond.messages.slice(afterFirst.messages.length)];
  for (const change of messages) {
    assert.ok(change.includes(progress), 'Fast change must show processing');
    assert.equal(change.at(-1), '', 'Activity must clear after each Fast change');
    assert.ok(change.every(message => [progress, 'Hub Loading execution options…', ''].includes(message)),
      'Activity included a completed result or diagnostic: ' + JSON.stringify(change));
  }
  assert.ok(afterFirst.visible && afterSecond.visible, 'Activity footer was not visible throughout both Fast changes');
  const changes = [first, second].map(({ apply }, index) => ({ messages: messages[index], apply }));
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

export function configurationActivity(runnerRoot) {
  return defineNativeCase({
    id: 'configuration-activity', presentation: 'nonactivating',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    run: browser => new HubActions(browser).addRunner(),
    async observe(browser) {
      try {
        const hub = new HubActions(browser);
        return await fastActivity(browser, hub, await visibleConnection(browser, runnerRoot));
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

export function accountReservationPresentation(runnerRoot, root) {
  return defineNativeCase({
    id: 'account-reservation-presentation', presentation: 'nonactivating', configuredRunnerProfile: true,
    async ready(browser) {
      if (!root) throw new BlockedPrerequisite('Pass --direct-root with a test-owned working directory.');
      const directory = await stat(root).catch(error => {
        throw new BlockedPrerequisite(`Selected Direct Root unavailable (${error.code}): ${root}`);
      });
      if (!directory.isDirectory()) throw new BlockedPrerequisite('Selected Direct Root is not a directory: ' + root);
      await readyInstalledHub(browser, runnerRoot);
    },
    run: browser => new HubActions(browser).addRunner(),
    async observe(browser) {
      const hub = new HubActions(browser);
      try {
        const connection = await visibleConnection(browser, runnerRoot);
        let config;
        await hub.wait(async () => (config = await mountedRunner(browser, 'quick-state', connection.session))?.current?.account,
          'Authenticated account catalog unavailable');
        const current = config.current.account;
        const destination = config.options.accounts.find(account =>
          account.agent_id === current.agent_id && account.profile_name !== current.profile_name);
        if (!destination) throw new BlockedPrerequisite('The installed Runner has no second profile for the current Provider.');
        await configureReservationRoot(browser, connection, runnerRoot, root);
        await hub.wait(async () => {
          const { observation } = await hub.observations.snapshot(connection);
          return observation.run_mode === 'direct-run' && observation.context_location?.kind === 'direct_root'
            && sameInstallation(observation.context_location.path, root);
        }, 'Owned Runner did not confirm Direct Run with the selected test Root');
        return await observeAccountReservation(hub, connection, current, destination);
      } finally { await stopWatching(browser); }
    },
  });
}

async function configureReservationRoot(browser, connection, runnerRoot, root) {
  const preference = await directPreference(runnerRoot);
  const result = await mountedRunner(browser, 'reservation-root-plan',
    { session: connection.session, generation: connection.generation, root });
  const plan = result.reply;
  const impact = plan?.impact?.direct_root_preference;
  if (result.state !== 'accepted' || plan?.plan_status !== 'ready' || impact !== 'unchanged') {
    throw new BlockedPrerequisite('Runner did not admit the alternate Direct Root without changing the shared preference: '
      + JSON.stringify({ root, id: result.id, state: result.state, code: result.code, status: plan?.plan_status,
        impact, errors: plan?.errors }));
  }
  if ((await workloadFixture(runnerRoot)('check-settlement-notifications')).configured) {
    throw new BlockedPrerequisite('Installed Runner has external settlement notifications configured.');
  }
  assert.deepEqual(await readFile(preference.file), preference.bytes, 'Shared Direct Root preference changed during preflight');
  if (plan.steps.length === 0) return;
  try {
    const { result: applied } = await readConfigRequest(browser, connection, {
      operation: 'session_config.apply', api_version: 1, desired: plan.desired,
      revision: plan.revision, plan_id: plan.plan_id,
    });
    assert.equal(applied.state, 'accepted', applied.code);
    assert.equal(applied.reply.apply_status, 'applied');
  } finally {
    assert.deepEqual(await readFile(preference.file), preference.bytes, 'Shared Direct Root preference changed');
  }
}

export const accountScheduled = /(?:Account change scheduled|계정 변경 예약)(?=[:\s]|$)/u;

async function observeAccountReservation(hub, connection, current, destination) {
  const snapshot = () => hub.observations.snapshot(connection);
  await hub.draft('runner', 'For this read-only acceptance Turn, run Start-Sleep -Seconds 75 once, then reply VERIFIED_RESERVATION. Do not inspect or modify files.');
  await hub.submit('runner');
  await hub.wait(async () => {
    const { observation } = await snapshot();
    return observation.execution.owned_execution_alive && observation.session_config?.account_reservation_available;
  }, 'Installed Runner did not open the account reservation window');
  await hub.browser.execute(watchActivity);
  try {
    const registered = await observeAccountChange(hub, snapshot, current, destination,
      () => hub.edit('account', destination), accountScheduled);
    if (registered.declined) return { confirmation: registered };
    const cancelled = await observeAccountChange(hub, snapshot, current, null, async () => {
      await hub.dom.click('.quick-grid > button:nth-child(2)');
      await hub.chooseQuickLabel(current.profile_name);
    }, /Account change reservation cleared\.|계정 변경 예약을 취소했습니다\./u);
    const activity = await hub.browser.execute(() => window.__configurationActivity.read());
    assert.ok(activity.visible);
    assert.ok(activity.messages.every(message => [progress, 'Hub Loading execution options…', ''].includes(message)));
    return { registered, cancelled, activity };
  } finally {
    await hub.browser.execute(() => {
      window.__configurationActivity.disconnect();
      delete window.__configurationActivity;
    });
  }
}

async function observeAccountChange(hub, snapshot, current, destination, select, terminalMessage) {
  const before = new Set((await snapshot()).features.results.map(result => result.id));
  let receipt, answerSent = false;
  await select();
  await hub.wait(async () => {
    const { features } = await snapshot();
    receipt = features.results.findLast(result => !before.has(result.id)
      && ['session_config.apply', 'session_config.confirm_reservation'].includes(result.operation));
    if (!answerSent && receipt?.state === 'pending-interaction') {
      assert.equal(receipt.operation, 'session_config.confirm_reservation');
      assert.equal(features.results.filter(item => !before.has(item.id)
        && item.operation === receipt.operation).length, 1);
      assert.equal(await hub.dom.state('.quick-interaction, .quick-feedback'), null);
      if (!(await hub.terminal.buffer()).visible.includes(destination.profile_name)) return false;
      answerSent = true;
      await hub.dom.key('.runner-composer textarea[data-instruction]', 'Escape');
    }
    return receipt?.phase === 'completed';
  }, 'No completed account reservation receipt');
  if (answerSent) {
    assert.equal(receipt.reply.apply_status, 'cancelled');
    const { observation } = await snapshot();
    assert.deepEqual(observation.session_config.current_account, current);
    assert.equal(observation.session_config.reserved_account ?? null, null);
    return { id: receipt.id, declined: true, code: receipt.reply.code };
  }
  assert.equal(receipt.state, 'accepted', receipt.code);
  assert.equal(receipt.reply.apply_status, 'applied');
  const step = receipt.reply.results.find(item => item.setting === 'account');
  assert.equal(step?.reservation_changed, true);
  assert.deepEqual(step.reserved_account, destination);
  assert.equal(step.presentation_disposition, 'runner_published');
  assert.deepEqual(receipt.reply.current.account, current);
  await hub.wait(async () => {
    const { observation } = await snapshot();
    const reserved = observation.session_config?.reserved_account ?? null;
    const marker = await hub.dom.state('.quick-grid > button:nth-child(2) .quick-reserved');
    return reserved?.profile_name === destination?.profile_name && !!marker === !!destination
      && terminalMessage.test((await hub.terminal.buffer()).full)
      && !(await hub.dom.state('.hub-activity')).text.trim();
  }, 'Account reservation state, Runner output or Activity clearance missing');
  const quickFeedback = await hub.browser.execute(() => document.querySelector('.runner-quick-settings .quick-feedback')?.textContent ?? '');
  assert.equal(quickFeedback, '');
  assert.equal(await hub.dom.state('.runner-output-diagnostic'), null);
  return { id: receipt.id, presentation: step.presentation_disposition, activityCleared: true };
}

export function designSelection(runnerRoot, project = 'AgentRunnerHub', discuss = false) {
  return defineNativeCase({
    id: discuss ? 'design-advisor' : 'design-selection', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await ownedConnection(browser, runnerRoot);
        await browser.execute(() => {
          const samples = window.designLayout = {};
          const record = () => {
            const grid = document.querySelector('.workspace .quick-grid');
            const phase = grid?.querySelector('[name=product], [name=design]')?.name;
            if (!phase || samples[phase]) return;
            const settings = grid.closest('.runner-quick-settings');
            const composer = document.querySelector('.runner-composer');
            const row = grid.getBoundingClientRect();
            samples[phase] = {
              adjacent: settings.nextElementSibling === composer,
              visible: row.height > 0 && row.top >= 0 && row.bottom <= innerHeight,
              fields: Array.from(grid.children, button => button.name),
              gap: composer?.getBoundingClientRect().top - row.bottom,
            };
          };
          window.designObserver = new MutationObserver(record);
          window.designObserver.observe(document.querySelector('.workspace'), { childList: true, subtree: true });
        });
        await hub.settings.openMenu('project');
        await hub.dom.click('[data-menu-item="project-management"]');
        await hub.wait(async () => (await browser.getWindowHandles()).includes('project-management'), 'Management');
        await browser.switchToWindow('project-management');
        try {
          await hub.wait(() => browser.execute(key => {
            const item = [...document.querySelectorAll('.management-projects li[data-project-key] button:enabled')]
              .find(button => button.textContent.trim() === key);
            item?.click();
            return !!item;
          }, project), 'Registered Product');
          await hub.wait(() => browser.execute(key => {
            const item = document.querySelector('.management-projects button[aria-current="true"]:enabled');
            if (item?.textContent.trim() !== key) return false;
            item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
            return true;
          }, project), 'Selected Product');
          const action = '.hub-context-menu [data-context-item="design-run"]:enabled';
          await hub.wait(() => hub.dom.state(action), 'Design action').catch(async error => {
            const state = await browser.execute(() => ({
              selected: document.querySelector('.management-projects [aria-current]')?.textContent,
              screen: document.querySelector('[data-settings-screen]')?.dataset.settingsScreen,
              guidance: document.querySelector('.product-run-feedback')?.textContent,
              feedback: document.querySelector('.management-feedback [role=status]')?.textContent,
            }));
            throw new Error(JSON.stringify({ message: error.message, state }));
          });
          await hub.dom.click(action);
          await hub.wait(async () => (await hub.dom.state('.product-run-feedback'))?.text.includes('Runner '),
            'Hub tab allocation');
        } finally { await browser.switchToWindow('main'); }
        const tab = await visibleConnection(browser, runnerRoot);
        const snapshot = () => hub.observations.snapshot(tab);
        await hub.wait(async () => {
          const view = (await snapshot()).observation;
          const binding = view?.design_run?.target;
          return view?.run_mode === 'design-run' && view.target.binding_state === 'bound'
            && binding?.project === view.target.project && binding.product === project && !!binding.product_id;
        }, 'Design Product binding');
        await hub.wait(() => browser.execute(() => !!document.querySelector(
          '.runner-quick-settings[aria-busy=false] [name=design][aria-disabled=false]')),
          'Design selector unavailable after Product binding').catch(async error => {
          const state = await browser.execute(() => ({
            layout: window.designLayout,
            status: document.querySelector('.quick-grid [name=product]')?.textContent,
          }));
          throw new Error(JSON.stringify({ message: error.message, state }));
        });
        const layout = await browser.execute(() => {
          window.designObserver.disconnect();
          return window.designLayout;
        });
        console.log('DESIGN_LAYOUT', layout);
        for (const phase of ['product', 'design']) {
          const sample = layout[phase];
          assert.ok(sample?.visible && sample.adjacent && sample.gap >= 0, JSON.stringify(layout));
          assert.deepEqual(sample.fields, ['provider', 'account', 'model', 'reasoning', 'fast', 'mode', 'location', phase]);
        }
        assert.equal(layout.product.gap, layout.design.gap);
        let started = Date.now();
        await hub.dom.click('.quick-grid [name="design"]');
        const result = await hub.wait(async () => (await snapshot()).results.find(item =>
          item.command === '/subject --list' && item.phase === 'completed'), 'Domain discovery').catch(async error => {
          const state = await snapshot();
          const command = state.observation.commands.find(item => item.text === '/subject');
          const ui = await browser.execute(() => document.querySelector('.quick-design')?.textContent);
          throw new Error(JSON.stringify({ error: error.message, command, ui,
            result: state.results.find(item => item.command === '/subject --list') }));
        });
        assert.equal(result.state, 'accepted', result.code);
        console.log('LIST_RECEIPT_MS', Date.now() - started, result.id);
        assert.ok(result.subjects.length);
        for (const { id, registered } of result.subjects) {
          assert.equal(typeof registered, 'boolean');
          const marker = await hub.wait(() => hub.dom.state('.quick-option[value="' + id + '"] small'), 'Missing service ' + id);
          assert.equal(marker.text, registered ? 'Existing' : 'New');
        }
        console.log('DESIGN_SUBJECTS', result.subjects);
        console.log('FIRST_MS', Date.now() - started);
        const open = () => hub.dom.click('.quick-grid [name="design"]');
        const close = () => hub.dom.key('.runner-quick-settings .quick-popover', 'Escape');
        await close();
        assert.ok(!(await snapshot()).observation.design_run?.domain);
        started = Date.now();
        await open();
        const choice = result.subjects.find(row => row.id === 'web-app-ui' && !row.registered) ?? result.subjects[0];
        const option = '.quick-option[value="' + choice.id + '"]';
        await hub.wait(() => hub.dom.state(option), 'Reopen');
        assert.equal((await snapshot()).results.find(r => r.command === result.command)?.id, result.id);
        console.log('REOPEN_MS', Date.now() - started);
        started = Date.now();
        await hub.chooseQuickLabel(choice.id);
        const receipt = await hub.wait(async () => (await snapshot()).results.find(item =>
          item.command === '/subject ' + choice.id && item.phase === 'completed'), 'Selection receipt', 65000)
          .catch(async error => {
            const state = await snapshot();
            throw new Error(JSON.stringify({ message: error.message, activity: state.activity,
              domain: state.observation?.design_run?.domain, commands: state.results.map(
                ({ command, phase, ownerStatus, code }) => ({ command, phase, ownerStatus, code })) }));
          });
        assert.equal(receipt.ownerStatus, 'SUCCESS', JSON.stringify(receipt));
        console.log('SELECT_RECEIPT_MS', Date.now() - started, receipt.id);
        console.log('DESIGN_RECEIPT', receipt, (await snapshot()).observation.design_run);
        const design = await hub.wait(async () => (await snapshot()).observation?.design_run?.domain && (await snapshot()).observation.design_run, 'Domain binding', 15000)
          .catch(async error => {
            const state = await snapshot();
            throw new Error(JSON.stringify({ message: error.message, selection: state.observation?.design_run,
              target: state.observation?.target, serial: state.observationSerial, current: state.observationCurrent,
              commands: state.results.map(({ command, ownerStatus, code }) => ({ command, ownerStatus, code })),
              quick: await browser.execute(() => document.querySelector('.runner-quick-settings').innerText) }));
          });
        assert.equal(design.target.product, project);
        assert.equal(design.target.project, (await snapshot()).observation.target.project);
        assert.equal(design.domain, choice.id);
        const name = '.runner-row.active .runner-name';
        await hub.wait(() => browser.execute(expected => document.querySelector('.runner-row.active .nav-row')
          ?.title.includes(expected), project + ' · ' + design.domain), 'Product and subject tooltip');
        assert.match((await hub.dom.state(name)).text, /^Runner \d+$/);
        if (!discuss) {
          await hub.tabs.rename(tab.tab, 'My Design');
          assert.equal((await hub.dom.state(name)).text, 'My Design');
          assert.ok(await browser.execute(expected => document.querySelector('.runner-row.active .nav-row')
            .title.startsWith('My Design\n' + expected), project + ' · ' + design.domain));
        }
        assert.equal(design.registered, choice.registered);
        console.log('SELECT_MS', Date.now() - started);
        if (!discuss && !choice.registered) {
          started = Date.now();
          await open();
          await hub.wait(() => hub.dom.state(option), 'Reopen after selection', 65000);
          console.log('AFTER_MS', Date.now() - started);
          started = Date.now();
          await hub.chooseQuickLabel(choice.id);
          await hub.wait(async () => !await hub.dom.state(option), 'Dismiss current selection');
          const after = await snapshot();
          console.log('REPEAT_MS', Date.now() - started, after.results.map(r => [r.id, r.command]));
          assert.deepEqual(after.observation.design_run, design);
          assert.equal(after.results.find(r => r.command === receipt.command)?.id, receipt.id);
          assert.ok(!after.results.some(r => r.command.startsWith('/subject ') && r.id > receipt.id));
        }
        if (!discuss) {
          await hub.tabs.openMenu(tab.tab);
          await hub.wait(() => hub.dom.state('.hub-context-menu [data-context-item="run"]'), 'Bound Design Run action');
          const first = await browser.execute(() => {
            const item = document.querySelector('.hub-context-menu [data-context-item]');
            return [item.dataset.contextItem, item.textContent.trim()];
          });
          assert.deepEqual(first, ['run', 'Run']);
          await hub.dom.key('.hub-context-menu', 'Escape');
        }
        assert.equal((await snapshot()).features.results.some(r => ['run.invoke', 'work.submit'].includes(r.operation)), false);
        if (result.subjects.length > 1) {
          await open();
          const next = result.subjects.find(row => row.id !== choice.id).id;
          await hub.chooseQuickLabel(next);
          const refusal = await hub.wait(async () => (await snapshot()).results.find(item =>
            item.command === '/subject ' + next && item.phase === 'completed'), 'Bound change');
          assert.notEqual(refusal.ownerStatus, 'SUCCESS');
          assert.equal((await snapshot()).observation.design_run.domain, design.domain);
        }
        if (discuss) {
          const instruction = 'For a back navigation control, give a concise English label. Start your reply with the word Navigation followed by a colon. Consultation only.';
          await hub.draft('runner', instruction);
          await hub.submit('runner');
          const work = await hub.wait(async () => {
            const state = await mountedRunner(browser, 'submission-state', { session: tab.session, instruction });
            const attempt = state?.work.find(item => item.matchesInstruction);
            if (attempt?.notSent) throw new Error(attempt.receiptState);
            return attempt?.evidence?.terminal && attempt.evidence;
          }, 'Design Advisor work', subagentCompletionMs);
          assert.equal(work.outcome, 'succeeded', work.code);
          assert.equal(work.work_id?.role_id, 'design_advisor');
          const terminal = () => browser.execute(() => document.querySelector('.xterm-rows').textContent);
          const completed = await hub.wait(async () => {
            const output = await terminal();
            return /(?:턴\s*완료|Turn\s*completed)/i.test(output) && output;
          }, 'Advisor completion in terminal', 65000);
          await open();
          await hub.wait(() => hub.dom.state(option), 'Reopen after consultation');
          await close();
          await hub.draft('runner', '/subject --list');
          await hub.submit('runner');
          const refreshed = await hub.wait(async () => (await snapshot()).results.find(item =>
            item.command === '/subject --list' && item.id > receipt.id && item.phase === 'completed'),
            'Discovery after consultation', 65000);
          assert.equal(refreshed.state, 'accepted', refreshed.code);
          assert.equal(await terminal(), completed, 'Refreshing Design appended terminal output');
          assert.match(completed, /Navigation[：:][\s\S]*(?:사용량|Usage)/i);
          await hub.draft('runner', '/brief');
          await hub.submit('runner');
          const brief = await hub.wait(async () => (await snapshot()).results.find(item =>
            item.command === '/brief' && item.phase === 'completed'), 'Design brief', subagentCompletionMs);
          assert.equal(brief.ownerStatus, 'SUCCESS', brief.code);
        }
        await hub.tabs.requestRemoval(tab.tab);
        await hub.wait(() => hub.tabs.removalPrompt(), 'Design tab removal confirmation');
        await hub.tabs.confirmRemoval();
        await hub.wait(async () => !(await hub.tabs.inventory()).domains.some(domain =>
          domain.tabs.some(item => item.id === tab.tab)), 'Design tab closure', 65000);
        await browser.switchToWindow('project-management');
        try {
          const selected = await hub.dom.state('.management-projects [aria-current="true"]');
          assert.equal(selected?.text, project, 'Management retained its selected Product');
          await browser.closeWindow();
        } finally { await browser.switchToWindow('main'); }
        return { project, domain: design.domain, registered: design.registered, discuss };
      } finally { await stopWatching(browser); }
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
