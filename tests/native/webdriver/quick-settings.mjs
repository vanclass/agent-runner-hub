import assert from 'node:assert/strict';
import { BlockedPrerequisite, defineNativeCase } from '../../../tools/native-probe/case.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, visibleConnection, inspectRequest, readConfigRequest, stopWatching } from './runner-flow.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { readyHub } from './probe.mjs';

async function measureReasoning(browser) {
  const size = await browser.execute(async () => {
    await document.fonts.ready;
    const button = document.querySelector('.quick-grid button[name="reasoning"]');
    const style = getComputedStyle(button);
    const padding = [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)];
    const range = document.createRange();
    range.selectNodeContents(button);
    const { width, height } = button.getBoundingClientRect();
    return { viewport: innerWidth, grid: button.parentElement.clientWidth, width, height, padding,
      content: button.clientWidth - padding[0] - padding[1], label: button.innerText,
      text: range.getBoundingClientRect().width };
  });
  assert.equal(size.label, 'persistent');
  assert.ok(size.text > 0 && size.text <= size.content, JSON.stringify(size));
  return size;
}

export function reasoningFit(runnerRoot) {
  return defineNativeCase({
    id: 'reasoning-fit', presentation: 'nonactivating',
    ready: readyHub,
    async run(browser) {
      await browser.execute(() => {
        const execution = { modelProvider: 'claude', model: 'opus', reasoning: 'persistent' };
        localStorage.setItem('agent-runner-hub.preferences.v1', JSON.stringify({
          version: 1, language: 'en', theme: 'light', confirmRunnerRemoval: true,
          singleEntry: { provider: 'claude', execution },
        }));
      });
      await browser.refresh();
      await readyInstalledHub(browser, runnerRoot);
      await stopWatching(browser);
      return { surface: 'Single Entry' };
    },
    async observe(browser) {
      return measureReasoning(browser);
    },
  });
}

export function quickSettings(runnerRoot, entryOnly = false, latestOnly = false, accountOnly = false) {
  return defineNativeCase({
    id: accountOnly ? 'idle-account' : latestOnly ? 'latest-settings' : entryOnly ? 'single-entry-catalog' : 'quick-settings', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      const selector = '.quick-grid > button';
      const button = index => selector + ':nth-child(' + index + ')';
      let field;
      async function click(index, stage = 'initial') {
        field = index;
        const trigger = button(index);
        await hub.wait(async () => (await mountedRunner(browser, 'quick-state'))?.quick
          && browser.execute(trigger =>
            document.querySelector(trigger)?.getAttribute('aria-disabled') === 'false', trigger), 'Quick control unavailable: ' + index)
          .catch(async error => { throw new Error(error.message + ' (' + stage + ') ' + JSON.stringify(await mountedRunner(browser, 'quick-state'))); });
        await hub.dom.click(trigger);
      }
      async function choices() {
        await hub.wait(() => browser.execute(() => !!document.querySelector('.quick-popover button.quick-option')),
          'Runner quick candidate list did not render for control ' + field).catch(async error => {
          const popup = await hub.dom.state('.quick-popover [role="status"]');
          const snapshot = await hub.observations.snapshot(connection);
          const receipts = snapshot.features?.results.slice(-8).map(({ feature, operation, state, code }) =>
            ({ feature, operation, state, code }));
          throw new Error(error.message + ': ' + (popup?.text ?? 'popover unavailable') + ' ' + JSON.stringify({
            observedProvider: snapshot.observation?.selection.agent_id,
            quick: await mountedRunner(browser, 'quick-state'), receipts,
          }));
        });
        return browser.execute(() => [...document.querySelectorAll('.quick-popover button.quick-option')].map(node => ({
          id: node.value, checked: node.firstElementChild?.innerText === '✓',
          value: node.querySelector('.quick-option-label').textContent, selected: node.getAttribute('aria-current') === 'true',
          enabled: node.getAttribute('aria-disabled') === 'false',
          isAction: node.hasAttribute('aria-label')
        })));
      }
      const close = () => hub.dom.click('.quick-grid > button[aria-expanded="true"]');
      const choose = (options, candidate) => hub.clickQuickOption(options.indexOf(candidate));
      const observe = async matches => {
        let observation;
        await hub.wait(async () => {
          const snapshot = await hub.observations.snapshot(connection);
          observation = snapshot.observation;
          return observation && matches(observation);
        }, 'Quick setting did not reach the effective Runner observation');
        return observation;
      };
      let connection;
      // Native retires completed reads when another configuration request begins.
      const waitForCatalogs = () => hub.wait(async () => {
        const state = await mountedRunner(browser, 'quick-state');
        return state?.loading === false && state.configActivity === 'idle' && !state.assignment
          && !state.optionsRefreshing && !state.providersRefreshing;
      }, 'Runner catalog preparation still active before direct inspection');
      const readCurrent = async () => {
        let current;
        await hub.wait(async () => {
          current = await mountedRunner(browser, 'quick-state', connection.session);
          return !!current?.current && !!current.effective && current.model_catalog_status !== 'missing';
        }, 'Quick settings did not publish current values and applicable catalog');
        return current;
      };
      const layout = () => browser.execute(() => {
        const bar = document.querySelector('.runner-quick-settings');
        const row = bar?.getBoundingClientRect(), composer = document.querySelector('.composer')?.getBoundingClientRect();
        return { fields: bar?.querySelectorAll('.quick-grid > button').length,
          aligned: !!row && !!composer && row.left === composer.left && row.width === composer.width
            && row.bottom <= composer.top,
          panel: !!document.querySelector('.task-panel, .task-panel-toggle, .task-panel-body') };
      });
      try {
        const singleEntryLayout = await layout();
        assert.deepEqual(singleEntryLayout, { fields: 7, aligned: true, panel: false });
        for (const index of [1, 2, 3, 4, 5, 7]) {
          const trigger = button(index);
          assert.equal(await browser.execute(selector =>
            document.querySelector(selector)?.getAttribute('aria-disabled'), trigger), 'false');
          await hub.dom.click(trigger);
          await hub.wait(() => hub.dom.state('.quick-popover'), 'Single Entry menu did not open: ' + index);
          await hub.dom.key('.quick-popover', 'Escape');
          assert.equal((await hub.dom.state(trigger)).focused, true);
        }
        await hub.addRunner();
        connection = await visibleConnection(browser, runnerRoot);
        if (accountOnly) {
          const trace = new Map();
          for (let pass = 0; pass < 2; pass++) {
            await click(2);
            const options = await choices();
            const next = options.find(o => o.enabled && !o.selected && !o.isAction);
            if (!next) throw new BlockedPrerequisite('Need two available accounts');
            const before = (await hub.observations.snapshot(connection)).observation;
            assert.equal(before.selection.agent_id, 'codex');
            assert.equal(before.execution.owned_execution_alive, false);
            assert.notEqual(before.selection.account, next.value);
            await choose(options, next);
            await hub.wait(async () => {
              const { observation } = await hub.observations.snapshot(connection);
              const results = await mountedRunner(browser, 'config-trace', connection.session);
              for (const result of results) trace.set(result.id, result);
              if (results.some(r => r.code === 'CONFIG_RECEIPT_UNVERIFIED'))
                throw new Error('Unreadable account receipt');
              return results.filter(r => r.apply === 'applied').length === pass + 1
                && observation?.selection.account === next.value
                && observation.session_config.current_account.profile_name === next.value
                && (await hub.dom.state(button(2))).text === next.value;
            }, 'Idle account switch').catch(error => {
              throw new Error(error.message + JSON.stringify([...trace.values()]));
            });
            await waitForCatalogs();
            await click(3);
            assert.ok((await choices()).length);
            await close();
          }
          assert.deepEqual([...trace.values()].filter(r => r.plan || r.apply).map(r => r.plan ?? r.apply),
            ['ready', 'applied', 'ready', 'applied']);
          assert.ok([...trace.values()].filter(r => r.plan).every(r => r.directorType === 'boolean'));
          assert.equal(await browser.execute(() => document.querySelector('.runner-output-diagnostics')
            ?.textContent.includes('CONFIG_RECEIPT_UNVERIFIED') ?? false), false);
          return { receipts: [...trace.values()] };
        }
        const inventorySource = await readCurrent();
        await hub.selectSingleEntry();
        const entryMode = '.quick-grid > button[name="mode"]';
        await hub.dom.click(entryMode);
        assert.equal((await hub.dom.state('.quick-heading')).text, 'Run Mode');
        await hub.wait(() => browser.execute(() => !!document.querySelector('.quick-popover button[value="task-run"]')),
          'Runner did not publish its Run Mode choices').catch(async error => {
          const snapshot = await hub.observations.snapshot(connection);
          const configuration = snapshot.features.results.filter(result => result.feature === 'session_config')
            .map(({ operation, state, code }) => ({ operation, state, code }));
          throw new Error(error.message + ': ' + JSON.stringify({ runnerRoot: snapshot.features.runnerRoot, configuration }));
        });
        const entryModes = (await choices()).filter(option => !['automatic_art_director', 'automatic_language_director'].includes(option.id));
        const labels = new Map([['pure-direct-run', 'Pure Direct Run'], ['direct-run', 'Direct Run'],
          ['task-run', 'Task Run'], ['issue-run', 'Issue Run'], ['subagent-run', 'Subagent Run'], ['design-run', 'Design Run'], ['art-run', 'Art Run']]);
        assert.equal(entryModes[0].value, '—');
        assert.deepEqual(entryModes.slice(1).map(option => option.id),
          inventorySource.options.run_modes.filter(mode => !['design-run', 'art-run'].includes(mode)));
        for (const option of entryModes.slice(1)) {
          assert.equal(option.value, labels.get(option.id) ?? option.id);
          assert.equal(option.enabled, labels.has(option.id));
        }
        await hub.dom.key('.quick-popover', 'Escape');
        assert.equal((await hub.dom.state(entryMode)).focused, true);
        if (entryOnly) {
          const writes = snapshot => snapshot.features.results.filter(result =>
            ['session_config.apply', 'session_config.select_provider', 'session_config.reserve_provider'].includes(result.operation));
          const originalWrites = writes(await hub.observations.snapshot(connection));
          const { model } = inventorySource.current;
          const advertised = inventorySource.options.models.find(choice => choice.id === model.id);
          const effort = advertised?.reasoning_efforts.find(choice => choice !== model.reasoning_effort);
          const target = inventorySource.options.targets[0];
          if (!effort || !target) throw new BlockedPrerequisite('No alternate Runner-advertised effort or Target');
          await hub.selectEntrySetting('reasoning', effort);
          assert.equal((await hub.dom.state(button(4))).text, effort);
          assert.match((await hub.dom.state(button(1))).text, / · —$/);
          assert.match((await hub.dom.state(button(3))).text, / · —$/);
          await hub.selectEntrySetting('location', target.id);
          assert.equal((await hub.dom.state(button(7))).text, target.project || target.id);
          await hub.selectRunner(connection.tab);
          assert.deepEqual((await readCurrent()).current, inventorySource.current);
          assert.deepEqual(writes(await hub.observations.snapshot(connection)), originalWrites);
          await hub.wait(async () => await mountedRunner(browser, 'removal-risk') === 'settled',
            'Inventory-producing Runner did not become idle before close');
          await hub.tabs.requestRemoval(connection.tab);
          await hub.tabs.confirmRemoval();
          await hub.wait(() => hub.observations.exited(connection.session), 'Inventory-producing Runner did not exit');
          await hub.selectSingleEntry();
          await hub.selectEntrySetting('reasoning', effort);
          assert.equal((await hub.dom.state(button(4))).text, effort);
          return { layout: singleEntryLayout, reasonSelected: true, targetSelected: true,
            preservedRunnerSettings: true, retainedAfterExit: true };
        }
        await hub.selectRunner(connection.tab);
        const runnerLayout = await layout();
        assert.deepEqual(runnerLayout, { fields: 7, aligned: true, panel: false });
        const features = connection.snapshot.features.sessionConfig.operations;
        if (!['session_config.providers', 'session_config.select_provider'].every(operation => features.includes(operation)))
          throw new BlockedPrerequisite('Configured Runner has no authenticated Provider selection capability');
        await click(1);
        const providers = await choices();
        assert.equal(providers.filter(p => p.selected).length, 1);
        assert.ok(providers.some(p => p.value));
        await close();
        const before = await readCurrent();
        if (!before.current.account.profile_name || before.model_catalog_status !== 'available')
          throw new BlockedPrerequisite('Configured Runner has no verified current account/model catalog.');
        assert.equal(await browser.execute(() => document.querySelector('.quick-feedback[role="status"]')?.textContent ?? ''), '');
        await click(2);
        const accounts = await choices();
        assert.equal((await hub.dom.state('.quick-heading')).text, 'Account');
        assert.ok(accounts.some(account => account.selected && account.value === before.effective.account));
        await close();
        await click(3);
        const models = await choices();
        const requested = before.effective.model_selection?.id
          ?? (before.effective.source === 'configuration' ? before.effective.model : undefined);
        const inventory = before.options.models;
        const exact = inventory.find(row => row.id === requested);
        const aliases = inventory.filter(row => row.selection_aliases?.includes(requested));
        const unique = aliases.length === 1 && !['Latest', 'default'].includes(requested)
          && !['Latest', 'default'].includes(aliases[0].id) ? aliases[0] : undefined;
        const expected = exact ?? unique;
        const selectedIds = options => options.filter(row => row.selected).map(row => row.id);
        assert.deepEqual(selectedIds(models), expected ? [expected.id] : []);
        assert.ok(models.every(row => row.checked === row.selected));
        if (latestOnly) {
          if (!connection.snapshot.features.sessionConfig.latest_model_selection || models[0].id !== 'Latest')
            throw new BlockedPrerequisite('Latest unavailable for the installed Runner account');
          const modelText = id => inventory.find(row => row.id === id)?.display_name?.trim() || id;
          assert.equal((await hub.dom.state(button(3))).text, modelText(before.effective.next_model));
          assert.equal((await hub.dom.state(button(4))).text, before.effective.reasoning_effort);
          const latest = inventorySource.options.models.find(choice => choice.id === 'Latest');
          assert.equal(latest.agent_id, before.current.account.agent_id);
          const previous = (await hub.observations.snapshot(connection)).features.results.at(-1)?.id ?? 0;
          await choose(models, models[0]);
          await hub.wait(async () => (await hub.observations.snapshot(connection)).features.results
            .some(r => r.id > previous && r.operation === 'session_config.apply' && r.state === 'accepted'),
          'Latest apply did not complete');
          const { selection } = await observe(o => o.selection.model_selection?.id === 'Latest');
          assert.equal(selection.model_selection.reasoning_effort, before.current.model.reasoning_effort);
          await click(3);
          const latestChoices = await choices();
          assert.deepEqual(selectedIds(latestChoices), ['Latest']);
          assert.ok(latestChoices.every(row => row.checked === row.selected));
          await close();
          assert.equal((await hub.dom.state(button(3))).text, modelText(selection.next_model));
          assert.equal((await hub.dom.state(button(4))).text, selection.reasoning_effort);
          if (!connection.snapshot.features.sessionConfig.latest_preference_restore)
            throw new BlockedPrerequisite('Installed Runner lacks saved Latest restoration support');
          const saved = selection.model_selection;
          const alternate = latest.reasoning_efforts.find(value => value !== saved.reasoning_effort);
          if (!alternate) throw new BlockedPrerequisite('No alternate effort for the restoration check');
          await click(4);
          const efforts = await choices();
          await choose(efforts, efforts.find(row => row.enabled && row.value === alternate));
          await observe(o => o.selection.model_selection?.reasoning_effort === alternate);
          const desired = { model: { ...saved, restore: true } };
          const send = async request => {
            const { result } = await readConfigRequest(browser, connection, { api_version: 1, ...request });
            assert.equal(result.state, 'accepted', result.code);
            return result.reply;
          };
          const plan = await send({ operation: 'session_config.plan', desired });
          assert.deepEqual(plan.desired, desired);
          assert.equal(plan.plan_status, 'ready');
          assert.deepEqual(plan.reservations ?? {}, {});
          const applied = await send({ operation: 'session_config.apply', desired: plan.desired,
            plan_id: plan.plan_id, revision: plan.revision });
          assert.equal(applied.apply_status, 'applied');
          const readback = await send({ operation: 'session_config.inspect', offset: 0 });
          assert.deepEqual(readback.current.model, applied.current.model);
          assert.deepEqual(readback.current.model, { id: saved.id, reasoning_effort: saved.reasoning_effort });
          assert.deepEqual(readback.effective.model_selection, saved);
          assert.deepEqual(readback.next_execution.model, {
            id: plan.effective_model.id, reasoning_effort: plan.effective_model.reasoning_effort });
          const restored = await observe(o => o.selection.model_selection?.reasoning_effort === saved.reasoning_effort);
          assert.deepEqual(restored.selection.model_selection, saved);
          assert.equal((await hub.dom.state(button(3))).text, modelText(restored.selection.next_model));
          assert.equal((await hub.dom.state(button(4))).text, restored.selection.reasoning_effort);
          return { intent: saved, model: restored.selection.model, effort: restored.selection.reasoning_effort,
            restored: plan.desired.model, next: readback.next_execution.model };
        }
        await close();
        await click(4);
        const efforts = await choices();
        const next = efforts.find(effort => effort.enabled && !effort.selected);
        if (!next) throw new BlockedPrerequisite('No alternate reasoning effort advertised by the current model.');
        const reasoningStarted = performance.now();
        await choose(efforts, next);
        await hub.wait(() => browser.execute(({ trigger, value }) =>
          document.querySelector(trigger)?.textContent === value, { trigger: button(4), value: next.value }),
        'Effective reasoning did not update from the confirmed Runner change');
        const after = await readCurrent();
        const reasoningVerificationMs = Math.round(performance.now() - reasoningStarted);
        assert.equal(after.current.model.reasoning_effort, next.value);
        assert.equal(after.effective.reasoning_effort, next.value);
        assert.ok(connection.snapshot.observation.context_location, 'Authenticated context_location missing');
        let switchedAccount = false;
        for (const account of after.options.accounts.filter(a => a.profile_name !== after.current.account.profile_name)) {
          await waitForCatalogs();
          const destination = await inspectRequest(browser, connection, { operation: 'session_config.inspect',
            api_version: 1, account, offset: 0 });
          if (destination.result.state !== 'accepted' || !destination.result.reply.options.models.some(model =>
            model.id === after.current.model.id && model.reasoning_efforts.includes(next.value)
              && model.service_tiers.includes(after.current.service_tier))) continue;
          await click(2, 'destination account');
          const available = await choices();
          const option = available.find(o => o.value === account.profile_name && o.enabled);
          if (!option) { await close(); continue; }
          await choose(available, option);
          await observe(o => o.selection.account === account.profile_name);
          switchedAccount = true;
          break;
        }
        const updated = await readCurrent();
        const compatibleModels = updated.options.models.filter(model => model.id !== updated.current.model.id
          && model.reasoning_efforts.includes(updated.current.model.reasoning_effort)
          && model.service_tiers.includes(updated.current.service_tier));
        const otherModel = compatibleModels.find(model => model.service_tiers.includes('fast')) ?? compatibleModels[0];
        let switchedModel = false;
        if (otherModel) {
          await click(3);
          const available = await choices();
          const option = available.find(o => o.id === otherModel.id && o.enabled);
          if (option) { await choose(available, option); await observe(o => (o.selection.model_selection?.id ?? o.selection.model) === otherModel.id); switchedModel = true; }
          else await close();
        }
        const configured = await readCurrent();
        const model = configured.options.models.find(m => m.id === configured.current.model.id);
        let fastToggled = false;
        if (model?.service_tiers.includes('fast') && model.service_tiers.includes('default')) {
          await click(5);
          const speed = await choices();
          await choose(speed, speed.find(o => o.enabled && !o.selected));
          await observe(o => o.selection.service_tier !== configured.effective.service_tier);
          fastToggled = true;
        }
        await click(6);
        const modes = await choices();
        const mode = modes.find(o => !o.selected && o.enabled && ['Task Run', 'Issue Run'].includes(o.value));
        assert.ok(mode, 'No alternative Target-based mode in native inventory (' + modes.filter(o => o.enabled).length + ' enabled)');
        await choose(modes, mode);
        await observe(o => o.run_mode === (mode.value === 'Issue Run' ? 'issue-run' : 'task-run'));
        await click(7);
        const targets = await choices();
        assert.ok(!targets.some(o => o.value === 'Direct / Pure Direct Root'));
        assert.ok(!await hub.dom.state('.quick-popover form'));
        const target = targets.find(o => !o.isAction && !o.selected && o.enabled);
        assert.ok(target, 'No enabled alternate Target (' + targets.length + ' choices, '
          + targets.filter(o => o.enabled).length + ' enabled)');
        await choose(targets, target);
        await observe(o => o.context_location?.kind === 'target');
        await click(6);
        await hub.chooseQuickLabel('Direct Run');
        const direct = await observe(o => o.run_mode === 'direct-run');
        await hub.wait(async () => (await hub.dom.state(button(6)))?.text === 'Direct Run',
          'The mounted mode has not caught up with the Direct Run observation');
        await click(7);
        await hub.wait(() => browser.execute(() =>
          !!document.querySelector('.quick-popover .directory-input input:enabled')),
        'Direct Root editor did not become available');
        assert.ok(!await hub.dom.state('.quick-popover button[value="workspace"]'));
        await hub.dom.changeValue('.quick-popover input', 'hub-relative-root-validation');
        await hub.dom.click('.quick-popover button[type="submit"]');
        let rejectedRoot;
        await hub.wait(async () => {
          rejectedRoot = await hub.observations.snapshot(connection);
          const plan = rejectedRoot.features.results.findLast(r => r.operation === 'session_config.plan');
          if (plan?.state !== 'rejected' || plan.reply?.plan_status !== 'invalid'
            || plan.reply.desired?.root !== 'hub-relative-root-validation') return false;
          const disposition = plan.reply.presentation_disposition ?? plan.presentation_disposition;
          return disposition === 'runner_published' || disposition === 'silent'
            || browser.execute(() => !!document.querySelector('.runner-output-diagnostic'));
        }, 'Runner did not present its invalid-root rejection');
        assert.equal(rejectedRoot.observation.run_mode, 'direct-run');
        assert.deepEqual(rejectedRoot.observation.context_location, direct.context_location);
        await click(6);
        await hub.chooseQuickLabel(mode.value);
        await observe(o => o.run_mode === (mode.value === 'Issue Run' ? 'issue-run' : 'task-run')
          && o.context_location?.kind === 'target');
        assert.ok(rejectedRoot.features.results.some(r => r.operation === 'session_config.plan' && r.state === 'rejected'
          && r.reply?.plan_status === 'invalid'), 'Runner must reject the invalid directory through its plan owner');
        await waitForCatalogs();
        const providerCatalog = await readConfigRequest(browser, connection, { operation: 'session_config.providers', api_version: 1 });
        const none = providerCatalog.result.reply.providers.find(p => p.agent_id === 'none' && p.available);
        let switchedProvider = false;
        if (none) {
          await click(1);
          const available = await choices();
          const option = available.find(p => p.value === none.label && p.enabled);
          assert.ok(option, 'Runner-advertised None selection missing');
          await choose(available, option);
          await observe(o => o.selection.agent_id === 'none');
          await waitForCatalogs();
          const inspection = await inspectRequest(browser, connection, {
            operation: 'session_config.inspect', api_version: 1, offset: 0,
          });
          assert.equal(inspection.admission.state, 'submitted');
          assert.equal(inspection.result.state, 'rejected');
          assert.equal(inspection.result.code, 'AGENT_PLATFORM_NOT_SELECTED');
          await click(1, 'Provider None');
          const choicesAfterNone = await choices();
          const original = providerCatalog.result.reply.providers.find(p => p.agent_id === before.effective.agent_id);
          const restore = choicesAfterNone.find(p => p.value === original?.label && p.enabled);
          assert.ok(restore, 'Original Provider missing from live discovery after selecting None');
          await choose(choicesAfterNone, restore);
          await observe(o => o.selection.agent_id === before.effective.agent_id);
          assert.equal((await readCurrent()).effective.agent_id, before.effective.agent_id);
          switchedProvider = true;
        }
        return { authenticated: true, providers: providers.length, accounts: accounts.length, models: models.length,
          reasoningCommitted: true, reasoningVerificationMs, effectiveConfirmed: true,
          switchedAccount, switchedModel, fastToggled, switchedProvider, noneInspectionRejectedAndCatalogRestored: switchedProvider,
          modeChanged: true, targetChanged: true, invalidRootRejected: true, contextLocation: 'target',
          sharedLayout: { singleEntry: singleEntryLayout, runner: runnerLayout } };
      } finally { await stopWatching(browser); }
    },
  });
}
