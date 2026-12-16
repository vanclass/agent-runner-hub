import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { defineNativeCase, BlockedPrerequisite, UnverifiedObservation } from '../../../tools/native-probe/case.mjs';
import { startupMs, subagentCompletionMs } from '../../../tools/native-probe/limits.mjs';
import { HubActions } from './hub-actions.mjs';
import { readyInstalledHub, visibleConnection, ownedConnection, inspectRequest, inspection, planRequest, receiptEvidence, stopWatching } from './runner-flow.mjs';
import { executionReleased, workSubmissions } from './runner-observations.mjs';
import { mountedRunner } from './mounted-runner.mjs';
import { sameInstallation } from './config-contract.mjs';

const providerLabels = { codex: 'Codex', claude: 'Claude', none: 'None' };
const directMode = 'direct-run';

export function verifyProviderWorkSettings({ current }, desired) {
  assert.deepEqual(current.account, desired.account, 'Configured account');
  assert.equal(current.model.id, desired.model.id, 'Configured model');
  assert.equal(current.model.reasoning_effort, desired.model.reasoning_effort, 'Configured reasoning effort');
  assert.equal(current.service_tier, desired.service_tier, 'Configured service tier');
  assert.equal(current.run_mode, desired.run_mode, 'Configured Run Mode');
  assert.ok(sameInstallation(current.root, desired.root), 'Configured Direct Root');
  return { model: current.model.id, reasoningEffort: current.model.reasoning_effort,
    serviceTier: current.service_tier, runMode: current.run_mode, root: current.root };
}

export async function directPreference(runnerRoot) {
  const file = path.join(runnerRoot, 'local', 'config', 'direct-policy.json');
  const bytes = await readFile(file).catch(error => {
    throw new BlockedPrerequisite('Existing Direct Root preference unavailable: ' + error.code);
  });
  const { working_path: root } = JSON.parse(bytes);
  if (typeof root !== 'string' || !path.isAbsolute(root)) {
    throw new BlockedPrerequisite('Existing absolute Direct Root preference required');
  }
  return { file, bytes, root };
}

async function interaction(hub, connection, fields) {
  const admission = await hub.browser.execute((id, fields) => window.__TAURI_INTERNALS__.invoke('runner_feature', { epoch: window.__HUB_EPOCH__,
    id, request: { feature: 'interaction', request: { api_version: 1, ...fields } },
  }), connection.session, fields);
  assert.equal(admission.state, 'submitted', 'Foreground input request must be sent once');
  assert.equal(admission.generation, connection.generation);
  let result;
  await hub.wait(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    result = snapshot.features.results.find(r => r.id === admission.id && r.feature === 'interaction');
    return result && ['accepted', 'rejected', 'failure', 'outcome-unknown'].includes(result.state);
  }, 'Foreground input receipt unavailable');
  assert.equal(result.state, 'accepted', result.code);
  return result.reply;
}

const selectionLabels = ['Provider Selection', '공급자 선택'];
const reasoningLabels = ['Reasoning Settings', '추론 설정'];
const defaultLabels = ['Default provider settings', '기본 공급자 설정'];

async function providerPage(hub, connection, labels) {
  let view;
  await hub.wait(async () => {
    view = (await interaction(hub, connection, { operation: 'interaction.observe' })).interaction;
    return view?.state === 'active' && view.choices.some(choice => labels.includes(choice.label));
  }, 'Runner page unavailable: ' + labels[0]);
  return view;
}

async function respond(hub, connection, view, labels) {
  const choice = labels && view.choices.find(c => labels.includes(c.label) && c.enabled);
  if (labels) assert.ok(choice, labels[0] + ' unavailable');
  return interaction(hub, connection, { operation: 'interaction.respond', interaction_id: view.interaction_id,
    ...(choice ? { action: 'select', choice_id: choice.choice_id } : { action: 'back' }) });
}

async function openProvider(hub, connection) {
  await hub.draft('runner', '/provider');
  await hub.wait(async () => {
    const state = await hub.observations.active();
    return state?.fresh && !state.controlBusy;
  }, 'Owned Runner command control did not become ready for Provider selection');
  const before = (await hub.observations.snapshot(connection)).results.at(-1)?.id ?? 0;
  await hub.submit('runner');
  let view, command;
  await hub.wait(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    command = snapshot.results.find(r => r.id > before && r.command === '/provider');
    if (command && ['rejected', 'failure', 'outcome-unknown'].includes(command.state))
      throw new Error('Provider command ' + command.state + ': ' + command.code);
    if (command?.state !== 'pending-interaction' && !snapshot.observation?.attention.foreground_interaction_active) return false;
    if (!snapshot.features.interaction) throw new BlockedPrerequisite('Installed Runner lacks structured foreground input');
    view = (await interaction(hub, connection, { operation: 'interaction.observe' })).interaction;
    return view?.state === 'active' && view.choices.some(choice => selectionLabels.includes(choice.label) && choice.enabled);
  }, 'Session Provider choices unavailable').catch(async error => {
    const mounted = await hub.observations.active();
    error.message += ' ' + JSON.stringify({ command, prompt: view?.prompt, choices: view?.choices?.map(c => c.label),
      activity: mounted?.activity, editor: (await hub.instructionState('runner'))?.value,
      foreground: mounted?.observation?.attention.foreground_interaction_active });
    throw error;
  });
  return { view, command };
}

async function switchProvider(hub, connection, label, agentId) {
  const root = await openProvider(hub, connection);
  await respond(hub, connection, root.view, selectionLabels);
  const choices = await providerPage(hub, connection, defaultLabels);
  await respond(hub, connection, choices, agentId === 'none' ? [label, '없음'] : [label]);
  const view = await providerPage(hub, connection, selectionLabels);
  await interaction(hub, connection, { operation: 'interaction.respond', interaction_id: view.interaction_id, action: 'back' });
  await hub.wait(async () => {
    const snapshot = await hub.observations.snapshot(connection);
    const result = snapshot.results.find(r => r.id === root.command.id);
    return snapshot.observation?.selection.agent_id === agentId && result?.phase === 'completed'
      && result.ownerStatus === 'SUCCESS' && snapshot.observation.attention.foreground_interaction_active === false;
  }, 'Effective Provider did not settle: ' + agentId);
}

async function readChoices(hub, connection, provider, startup) {
  const label = { codex: 'Codex', claude: 'Claude', none: 'None' }[provider];
  let fields, account, model, labels;
  if (provider !== 'none') {
    const { observation } = await hub.observations.snapshot(connection);
    const active = { agent_id: provider, profile_name: observation.selection.account };
    await hub.wait(async () => {
      labels = await hub.providerLabels();
      account = await hub.field('account');
      return labels[0]?.endsWith(label) && account && !account.disabled
        && account.options.some(o => !o.disabled && o.value?.agent_id === provider);
    }, 'Hub accounts did not refresh for ' + provider);
    if (!account.value && account.options.some(o => !o.disabled
      && o.value?.agent_id === provider && o.value?.profile_name === active.profile_name))
      await hub.selectProviderAccount(provider, active);
  }
  await hub.wait(async () => {
    labels = await hub.providerLabels();
    account = await hub.field('account');
    model = await hub.field('model');
    if (!labels[0]?.endsWith(label) || !account || !model
      || provider !== 'none' && (account.disabled || model.disabled)) return false;
    const accounts = account.options.filter(o => o.value && !o.disabled).map(o => o.value);
    const models = model.options.filter(o => o.value && !o.disabled).map(o => o.value);
    if (provider === 'none' ? accounts.length || models.length : !accounts.length || !models.length) return false;
    assert.ok([...accounts, ...models].every(v => v.agent_id === provider));
    fields = { account: account.value, model: model.value, accounts: accounts.length, models: models.length,
      reasoning: (await hub.field('reasoning')).options.map(o => o.value), fast: await hub.field('fast') };
    return true;
  }, 'Hub configuration did not refresh for ' + provider).catch(async error => {
    const { features } = await hub.observations.snapshot(connection);
    error.message += ' ' + JSON.stringify({ labels, account: account?.value, model: model?.value,
      receipts: features.results.filter(r => r.feature === 'session_config').map(({ state, code, reply }) => ({
        state, code, models: reply?.options_page?.totals?.models, reason: reply?.model_catalog_status,
      })) });
    throw error;
  });
  const { observation, features } = await hub.observations.snapshot(connection);
  assert.equal(observation.selection.agent_id, provider);
  assert.equal(observation.configured_startup_agent_id, startup);
  return { provider, startup, labels: await hub.providerLabels(), ...fields,
    fast: { value: fields.fast.value, disabled: fields.fast.disabled },
    commands: observation.commands.filter(c => c.enabled && c.visible).map(c => c.text),
    configuration: features.sessionConfig?.operations };
}

async function submitProbe(hub, connection, provider, surface, preference, duringWork) {
  try {
    await hub.edit('provider', providerLabels[provider]);
    await hub.wait(async () => {
      if (!(await hub.providerLabels())[0]?.endsWith(providerLabels[provider])) return false;
      return (await hub.observations.snapshot(connection)).observation?.selection.agent_id === provider;
    }, surface + ': Quick Settings did not confirm Provider ' + provider);
  } catch (error) {
    const { observation, features } = await hub.observations.snapshot(connection);
    const selections = features.results.filter(r => r.operation === 'session_config.select_provider')
      .map(({ id, state, code, reply }) => ({ id, state, code, confirmations: reply?.required_confirmations }));
    const detail = await hub.dom.state('.quick-feedback');
    throw new UnverifiedObservation(error.message + ' ' + JSON.stringify({
      effectiveProvider: observation.selection.agent_id, selections, detail: detail?.text,
    }));
  }
  const selected = await inspectRequest(hub.browser, connection, {
    operation: 'session_config.inspect', api_version: 1, execution_context: 'test', agent_id: provider,
  });
  if (selected.result.state !== 'accepted' || selected.result.reply?.authentication !== 'available') {
    throw new BlockedPrerequisite('Configured test account unavailable: ' + JSON.stringify({
      provider, ...receiptEvidence(selected).authoritative, authentication: selected.result.reply?.authentication,
    }));
  }
  const account = selected.result.reply.account;
  await hub.selectProviderAccount(provider, account);
  await hub.wait(async () => {
    const shown = (await hub.field('account'))?.value;
    return shown?.agent_id === provider && shown.profile_name === account.profile_name;
  }, surface + ': Quick Settings did not confirm the test account');
  const current = await inspection(hub.browser, connection);
  assert.deepEqual(current.result.reply.current.account, account);
  const { root } = preference;
  let model;
  await hub.wait(async () => {
    model = await hub.field('model');
    return model?.options.some(o => !o.disabled && o.value?.agent_id === provider);
  }, surface + ': Test account model catalog unavailable');
  const choices = model.options.filter(o => !o.disabled && o.value?.agent_id === provider);
  const catalog = (await inspectRequest(hub.browser, connection, {
    operation: 'session_config.inspect', api_version: 1, account, offset: 0,
  })).result;
  if (catalog.state !== 'accepted')
    throw new BlockedPrerequisite(surface + ': Test account model inspection ' + catalog.state + ' ' + catalog.code);
  const models = catalog.reply.options.models;
  const compatible = models.filter(m => choices.some(o => o.value.model === m.id)
    && m.reasoning_efforts.length && m.service_tiers.length);
  const active = current.result.reply.current;
  const candidate = compatible.find(m => m.id === active.model.id) ?? compatible[0];
  if (!candidate) throw new BlockedPrerequisite(surface + ': No verified test-account model is selectable');
  const option = { model: candidate.id,
    reasoning_effort: candidate.reasoning_efforts.includes(active.model.reasoning_effort)
      ? active.model.reasoning_effort : candidate.reasoning_efforts[0],
    service_tier: candidate.service_tiers.includes(active.service_tier) ? active.service_tier : candidate.service_tiers[0] };
  await hub.edit('model', option);
  await hub.wait(async () => (await hub.field('model'))?.options.some(o => o.selected && o.value?.model === option.model),
    surface + ': Quick Settings did not confirm the model');
  const desired = {
    run_mode: directMode, root, account,
    model: { id: option.model, reasoning_effort: option.reasoning_effort },
    service_tier: option.service_tier,
  };
  const { result: plan } = await planRequest(hub.browser, connection, desired);
  const impact = plan.reply?.impact?.direct_root_preference;
  if (plan.state !== 'accepted' || plan.reply?.plan_status !== 'ready'
    || !['unchanged', 'official_owner_update'].includes(impact)) {
    throw new BlockedPrerequisite(`${surface}: work preflight blocked ` + JSON.stringify({
      provider, session: connection.session, generation: connection.generation,
      request: plan.id, state: plan.state, code: plan.code, status: plan.reply?.plan_status,
      errors: plan.reply?.errors, confirmations: plan.reply?.required_confirmations, directRootPreference: impact,
    }));
  }
  // The Runner's Direct preference owner treats an exact reuse of its saved path as a no-op.
  assert.deepEqual(await readFile(preference.file), preference.bytes, 'Saved Direct Root changed during preflight');
  if ((await hub.field('mode'))?.value !== directMode) {
    await hub.edit('mode', directMode);
    await hub.edit('directRoot', root);
  } else if ((await hub.field('directRoot'))?.value !== root) {
    await hub.edit('directRoot', root);
  }
  await hub.wait(async () => (await hub.field('directRoot'))?.value?.replaceAll('\\', '/').toLowerCase()
    === root.replaceAll('\\', '/').toLowerCase(), surface + ': Quick Settings did not confirm the Direct Root');
  await hub.wait(async () => (await mountedRunner(hub.browser, 'quick-state'))?.quick,
    'Runner Quick Settings application did not settle');
  const inspected = await inspection(hub.browser, connection);
  let configured = { inspectionRequest: inspected.result.id, ...verifyProviderWorkSettings(inspected.result.reply, desired),
    ...(duringWork && { receipt: receiptEvidence(inspected) }) };
  if (duringWork) {
    console.log('HUB_PROVIDER_CONFIGURATION ' + JSON.stringify({ ...configured,
      session: connection.session, generation: connection.generation, testAccountVerified: true }));
  }
  assert.deepEqual(await readFile(preference.file), preference.bytes, 'Saved Direct Root changed before submission');
  if (surface === 'single-entry') {
    await hub.settings.edit('allocation', 'reuse-idle');
    await hub.selectSingleEntry();
    await hub.selectEntrySetting('provider', provider);
    await hub.selectEntrySetting('mode', directMode);
  }
  const marker = surface === 'runner' ? 'VERIFIED_RUNNER_312_FINAL' : 'VERIFIED_SINGLE_ENTRY_FINAL';
  const instruction = `Reply with exactly ${marker}. Use no tools and modify nothing.`;
  await hub.draft(surface, instruction);
  assert.equal((await hub.instructionState(surface)).value, instruction);
  const before = new Set(workSubmissions(await hub.observations.snapshot(connection)).map(r => r.id));
  await hub.submit(surface);
  const destination = await visibleConnection(hub.browser, connection.snapshot.features.runnerRoot);
  assert.equal(destination.session, connection.session, 'Work must use the explicitly configured Runner');
  assert.equal(destination.generation, connection.generation);
  let result, selection, snapshot, receipt, work, started, state, attempts, rejection, overlap, overlapError;
  const composerState = () => mountedRunner(hub.browser, 'submission-state', { session: destination.session, instruction });
  const running = (item, observed) => item?.admission === 'admitted' && item.terminal === false
    && ['execution_started', 'active'].includes(item.state) && observed.observation.execution.owned_execution_alive === true;
  const identity = item => ({
    session: destination.session, generation: destination.generation,
    request: item.submission_request_id, started: item.started_event_id,
    workId: item.work_id, executionId: item.execution_id,
  });
  const observeActive = async stage => {
    const activeSnapshot = await hub.observations.snapshot(destination);
    const composer = await composerState();
    assert.equal(composer?.generation, destination.generation);
    assert.equal(composer.work.length, 1, 'Only the originating Work attempt may exist');
    const [attempt] = composer.work;
    assert.equal(attempt.matchesInstruction, true);
    const active = attempt.evidence;
    if (attempt.uncertain || attempt.notSent || !running(active, activeSnapshot)) {
      throw new UnverifiedObservation('Provider execution was not observed active ' + stage);
    }
    assert.deepEqual(identity(active), identity(started), 'Provider work identity changed ' + stage);
    assert.equal(attempt.requestId, started.submission_request_id);
    const evidence = { ...identity(active), stage, event: active.event_id,
      admission: active.admission, state: active.state, terminal: active.terminal, ownedExecutionAlive: true };
    console.log('HUB_PROVIDER_OVERLAP ' + JSON.stringify(evidence));
    return evidence;
  };
  const waitForWork = allowActive => hub.wait(async () => {
    snapshot = await hub.observations.snapshot(destination);
    const submissions = workSubmissions(snapshot).filter(r => destination.session !== connection.session
      || destination.generation !== connection.generation || !before.has(r.id));
    assert.ok(submissions.length <= 1, 'The composer must submit work at most once');
    receipt = submissions[0] ?? receipt;
    state = await composerState();
    if (state?.generation !== destination.generation) return false;
    attempts = state.work.filter(({ identity }) => identity.session === destination.session
      && identity.generation === destination.generation);
    assert.ok(attempts.length <= 1, 'The originating composer must make at most one Work attempt');
    const attempt = attempts.find(item => item.matchesInstruction);
    work = attempt?.evidence;
    if (receipt && attempt?.requestId) assert.equal(receipt.id, attempt.requestId);
    if (receipt?.state === 'rejected' || (attempt?.notSent && attempt.receiptState) || work?.admission === 'rejected') {
      rejection = new BlockedPrerequisite('Work not admitted: ' + (work?.code || attempt?.receiptCode || receipt?.code));
      return true;
    }
    if (!work || attempt.uncertain || attempt.notSent) return false;
    assert.ok(Number.isSafeInteger(attempt.requestId) && attempt.requestId > 0);
    assert.equal(work.origin, 'api');
    assert.equal(work.submission_request_id, attempt.requestId);
    assert.equal(work.observation_id, 'api:' + attempt.requestId);
    if (!Number.isSafeInteger(work.started_event_id) || work.started_event_id <= 0) return false;
    assert.equal(work.admission, 'admitted');
    assert.equal(work.run_mode, directMode);
    assert.equal(work.work_id?.kind, 'direct_turn');
    assert.ok(work.work_id.id);
    assert.ok(work.execution_id);
    if (!started && surface === 'single-entry') {
      console.log('HUB_SINGLE_ENTRY_ADMISSION ' + JSON.stringify({ session: destination.session,
        generation: destination.generation, request: attempt.requestId, started: work.started_event_id,
        workId: work.work_id, executionId: work.execution_id }));
    }
    started ??= work;
    assert.deepEqual(identity(work), identity(started), 'Original Provider work identity changed');
    selection ??= snapshot.observation?.selection;
    if (allowActive && running(work, snapshot)) return true;
    if (!work.terminal || !executionReleased(snapshot)) return false;
    result = work;
    return true;
  }, 'Provider work did not settle; do not replay', 120_000).then(() => {
    if (rejection) throw rejection;
  }).catch(async error => {
    const { records } = await hub.logs.history();
    error.message += ' ' + JSON.stringify({
      surface, destination: destination.session, generation: destination.generation, request: receipt?.id,
      attempts: attempts?.map(({ evidence, ...attempt }) => attempt),
      submitting: state?.submitting, provider: selection?.agent_id, model: selection?.model,
      testAccountVerified: selection ? selection.account === account.profile_name : undefined,
      work: work && { id: work.work_id, state: work.state, outcome: work.outcome, code: work.code,
        owner: work.owner, startedEvent: work.started_event_id, terminal: work.terminal },
      receipts: snapshot?.features.results.map(({ operation, state, code, reply }) => ({
        operation, state, code, plan: reply?.plan_status, errors: reply?.errors,
        confirmations: reply?.required_confirmations, apply: reply?.apply_status,
      })),
      recentEvents: records.slice(-7).map(({ operation, actual, code }) => ({ operation, actual, code })),
    });
    if (error instanceof assert.AssertionError || error instanceof BlockedPrerequisite) throw error;
    throw new UnverifiedObservation(error.message);
  });
  await waitForWork(Boolean(duringWork));
  if (duringWork) {
    if (result) {
      overlapError = new UnverifiedObservation('Provider work settled before Video Editor could overlap');
    } else {
      try { overlap = await duringWork(hub, observeActive); }
      catch (error) { overlapError = error; }
      await waitForWork(false);
    }
    console.log('HUB_PROVIDER_TERMINAL ' + JSON.stringify({ ...identity(result),
      state: result.state, outcome: result.outcome, released: true }));
  }
  if (surface === 'single-entry') {
    console.log('HUB_SINGLE_ENTRY_TERMINAL ' + JSON.stringify({ session: destination.session,
      generation: destination.generation, request: result.submission_request_id, workId: result.work_id,
      executionId: result.execution_id, state: result.state, outcome: result.outcome, released: true }));
    const { result: inspected } = await inspection(hub.browser, destination);
    configured = { inspectionRequest: inspected.id, ...verifyProviderWorkSettings(inspected.reply, desired) };
    console.log('HUB_PROVIDER_CONFIGURATION ' + JSON.stringify({ ...configured,
      session: destination.session, generation: destination.generation }));
  }
  assert.equal(selection.agent_id, provider);
  assert.equal(selection.account, account.profile_name);
  assert.equal(selection.model_selection?.id ?? selection.model, option.model);
  assert.equal(selection.model_selection?.reasoning_effort ?? selection.reasoning_effort, option.reasoning_effort);
  assert.notEqual(selection.model, 'Latest');
  assert.equal(snapshot.observation.run_mode, directMode);
  assert.equal(snapshot.observation.context_location?.kind, 'direct_root');
  assert.equal(snapshot.observation.context_location.path.replaceAll('\\', '/').toLowerCase(),
    root.replaceAll('\\', '/').toLowerCase());
  assert.equal(result.state, 'succeeded');
  assert.equal(result.outcome, 'succeeded');
  if (surface === 'single-entry') await hub.selectSingleEntry();
  let editor;
  await hub.wait(async () => {
    editor = await hub.instructionState(surface);
    return editor?.value === '' && editor.disabled === false && editor.readOnly === false;
  }, surface + ': Originating draft did not clear and settle');
  if (surface === 'runner') {
    const settled = await composerState();
    assert.equal(settled?.generation, destination.generation);
    assert.equal(settled.submitting, false);
    assert.equal(settled.work.length, 1, 'Only one Work attempt may survive composer settlement');
    assert.equal(settled.work[0].requestId, result.submission_request_id);
    assert.equal(settled.work[0].matchesInstruction, true);
  }
  if (overlapError) throw overlapError;
  return { provider, testAccountVerified: true, model: selection.model, request: result.submission_request_id,
    receiptState: receipt?.state ?? 'unobserved', runMode: directMode, directRootVerified: true, admitted: 1,
    marker, configured, workAttempts: attempts.length,
    started: result.started_event_id, workId: result.work_id, state: result.state, outcome: result.outcome,
    composer: { value: editor.value, disabled: editor.disabled, readOnly: editor.readOnly },
    execution: { lifecycleState: snapshot.observation.execution.lifecycle_state,
      ownedExecutionAlive: snapshot.observation.execution.owned_execution_alive,
      workflowKind: snapshot.observation.execution.workflow_kind },
    executionId: result.execution_id, terminal: result.terminal, draftCleared: true, submissionSettled: true,
    session: destination.session, generation: destination.generation, released: true, ...(duringWork && { overlap }) };
}

export function providerNavigationCase(runnerRoot, isolated) {
  return defineNativeCase({
    id: isolated?.artDirector ? 'art-director' : isolated?.startupDefaults ? 'terminal-startup-default'
      : isolated ? 'provider-reasoning' : 'provider-navigation',
    presentation: 'background',
    async ready(browser, { profile }) {
      if (isolated) {
        const { stageProducer } = await import('./issue-sidebar-lifecycle.mjs');
        runnerRoot = path.join(profile, 'reasoning');
        const { envRoot } = await stageProducer(isolated.source, runnerRoot, true, './provider-reasoning-bootstrap.py');
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        await promisify(execFile)(path.join(envRoot, 'Scripts/python.exe'), ['-I', '-m', 'runner', '--prepare'],
          { cwd: runnerRoot, windowsHide: true, timeout: startupMs });
      }
      await readyInstalledHub(browser, runnerRoot);
    },
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot).catch(async error => {
          if (isolated) error.message += ' ' + (await hub.terminal.buffer()).visible.slice(-700);
          throw error;
        });
        const snapshot = () => hub.observations.snapshot(connection);
        const initial = (await snapshot()).observation.selection;
        const page = labels => providerPage(hub, connection, labels);
        const select = (view, labels) => respond(hub, connection, view, labels);
        const receipt = async command => {
          let result;
          await hub.wait(async () => {
            const state = await snapshot();
            result = state.results.find(r => r.id === command.id);
            return result?.phase === 'completed' && !state.observation.attention.foreground_interaction_active;
          }, 'Provider command still active');
          return result.ownerStatus;
        };
        if (isolated?.artDirector) {
          const trigger = '.quick-grid button[name="mode"]';
          const toggle = '.quick-option[value="automatic_art_director"]';
          const settings = async () => JSON.parse(await readFile(path.join(runnerRoot, 'local/config/runner-settings.json'), 'utf8'));
          const current = async () => {
            // A subsequent catalog request retires completed native reads.
            await hub.wait(async () => (await mountedRunner(browser, 'quick-state'))?.loading === false,
              'Catalog preparation did not settle before Art Director inspection');
            return (await inspection(browser, connection)).result.reply.current;
          };
          const open = async enabled => {
            await hub.dom.click(trigger);
            await hub.wait(() => browser.execute((selector, value) => {
              const item = document.querySelector(selector);
              const rows = [...document.querySelectorAll('.quick-popover .quick-option')];
              return item?.getAttribute('aria-pressed') === String(value) && item.getAttribute('aria-disabled') === 'false'
                && rows[rows.indexOf(item) - 1]?.value === 'issue-run' && item.getBoundingClientRect().height > 0;
            }, toggle, enabled), 'Expected Art Director immediately after Issue Run, enabled=' + enabled);
          };
          await open(true);
          const original = await current(), saved = await settings();
          assert.equal(original.automatic_art_director, true);
          for (const enabled of [false, true]) {
            await hub.dom.click(toggle);
            await hub.wait(async () => (await settings()).automatic_art_director === enabled, 'Preference did not persist');
            await hub.wait(async () => (await mountedRunner(browser, 'quick-state', connection.session))
              ?.current.automatic_art_director === enabled, 'Missing Art Director readback');
            await open(enabled);
            assert.deepEqual(await current(), { ...original, automatic_art_director: enabled });
            assert.deepEqual(await settings(), { ...saved, automatic_art_director: enabled });
          }
          return { defaultEnabled: true, reopened: [false, true], unrelatedSettingsPreserved: true };
        }
        if (isolated?.startupDefaults) {
          const before = (await snapshot()).observation.run_mode;
          const trigger = '.quick-grid button[name="mode"]';
          const star = mode => '.quick-option[value="' + mode + '"] + .quick-star';
          const pressed = mode => browser.execute(selector =>
            document.querySelector(selector)?.getAttribute('aria-pressed') === 'true', star(mode));
          await hub.dom.click(trigger);
          const saved = '.quick-option + .quick-star[aria-pressed="true"]';
          await hub.wait(() => browser.execute(selector => !!document.querySelector(selector), saved), 'No saved mode');
          const original = await browser.execute(selector => document.querySelector(selector).previousElementSibling.value, saved);
          await hub.dom.click(trigger);
          const task = original !== 'task-run';
          const next = task ? 'task-run' : 'issue-run';
          await hub.draft('runner', '/run-mode');
          await hub.wait(async () => {
            const active = await hub.observations.active();
            return active?.fresh && !active.controlBusy;
          }, 'Mode command unavailable');
          await hub.submit('runner');
          const command = () => snapshot().then(state => state.results.findLast(r => r.command === '/run-mode'));
          await hub.wait(async () => (await command())?.state === 'pending-interaction'
            || (await snapshot()).observation.attention.foreground_interaction_active, 'Mode menu unavailable');
          const chooseNumber = async (title, digit) => {
            await hub.wait(async () => title.test((await hub.terminal.buffer()).visible),
              'Missing terminal choice ' + title).catch(async error => {
              error.message += ' ' + (await hub.terminal.buffer()).visible.slice(-800);
              throw error;
            });
            await hub.draft('runner', digit);
            await hub.submit('runner');
          };
          await chooseNumber(/Default run mode settings|기본 실행 모드 설정/, '6');
          await chooseNumber(/Select default startup run mode|시작 시 기본 실행 모드 선택/, task ? '3' : '4');
          const result = await receipt(await command()).catch(async error => {
            error.message = 'Mode command still active ' + (await hub.terminal.buffer()).visible.slice(-800);
            throw error;
          });
          assert.equal(result, 'SUCCESS');
          await hub.dom.click(trigger);
          await hub.wait(() => pressed(next), 'Terminal change did not reach the star');
          await hub.dom.click(star(original));
          await hub.wait(() => pressed(original), 'Former default did not persist');
          assert.equal((await snapshot()).observation.run_mode, before);
          return { original, next, restored: original, current: before };
        }
        const root = await openProvider(hub, connection);
        assert.ok(root.view.choices.some(c => ['Version management', '버전 관리'].includes(c.label)));
        await select(root.view, selectionLabels);

        const expanded = await page(defaultLabels);
        for (const label of ['Codex', 'Claude', 'None'])
          assert.ok(expanded.choices.some(c => c.label === label || label === 'None' && c.label === '없음'));
        await select(expanded, defaultLabels);
        await select(await page(['Codex']));
        await select(await page(reasoningLabels), reasoningLabels);
        const grades = await page(['low']);
        const sections = /Reasoning Grades|추론 등급/;
        const agents = /Subagents|서브에이전트/;
        await hub.wait(async () => {
          const { visible } = await hub.terminal.buffer();
          return sections.test(visible) && agents.test(visible);
        }, 'Reasoning Grades and Subagents missing from xterm');
        let saved;
        if (isolated) {
          assert.equal(initial.agent_id, 'codex');
          const model = 'codex-other-fixture', effort = 'high';
          const openGrade = async rows => {
            await select(rows, ['low']);
            return page([model]);
          };
          const assertPair = () => hub.wait(async () => (await hub.terminal.buffer()).visible.split('\n')
            .some(line => line.includes('low') && line.includes(model) && line.includes(effort)),
          'Saved low grade missing from the reopened Reasoning Settings');
          await select(await openGrade(grades), [model]);
          await select(await page([effort]), [effort]);
          await select(await page(['low']));
          await select(await page(reasoningLabels), reasoningLabels);
          const reopened = await page(['low']);
          await assertPair();
          await select(await openGrade(reopened), ['codex-default-fixture']);
          await select(await page([effort]));
          await select(await page([model]));
          await page(['low']);
          await assertPair();
          saved = { grade: 'low', model, effort };
        }
        await select(isolated ? await page(['low']) : grades);
        const returned = await page(reasoningLabels);
        let focus;
        await hub.wait(async () => {
          focus = (await hub.terminal.buffer()).visible.split('\n')
            .find(line => /^\s*>/.test(line) && reasoningLabels.some(label => line.includes(label)));
          return !!focus;
        }, 'Back did not restore Reasoning Settings focus');
        await select(returned);
        if (isolated) {
          assert.equal(await receipt(root.command), 'SUCCESS');
          const settings = JSON.parse(await readFile(path.join(runnerRoot, 'local/config/runner-settings.json'), 'utf8'));
          assert.deepEqual(settings.reasoning.codex.low, { model: saved.model, reasoning_effort: saved.effort });
          return { saved, reopened: true, cancelledEdit: true, focus };
        }
        assert.equal(await receipt(root.command), 'CANCELLED');
        await switchProvider(hub, connection, 'None', 'none');
        await switchProvider(hub, connection, providerLabels[initial.agent_id], initial.agent_id);
        const restored = (await snapshot()).observation.selection;
        assert.deepEqual(restored.model_selection, initial.model_selection);
        return { expanded: true, sections: true, focus, cancelled: true, provider: initial.agent_id };
      } finally { await stopWatching(browser); }
    },
  });
}

export function providerSwitchCase(runnerRoot) {
  return defineNativeCase({
    id: 'provider-switch', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        const retained = await hub.addRunner();
        const retainedConnection = await visibleConnection(browser, runnerRoot);
        const retainedBefore = (await hub.observations.snapshot(retainedConnection)).observation.selection;
        const tab = await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const snapshot = await hub.observations.snapshot(connection);
        const startup = snapshot.observation.configured_startup_agent_id;
        const start = snapshot.observation.selection.agent_id;
        if (!['codex', 'claude'].includes(start)) throw new BlockedPrerequisite('Codex or Claude startup is required');
        const other = start === 'codex' ? 'claude' : 'codex';
        const observations = [await readChoices(hub, connection, start, startup)];
        console.log('HUB_PROVIDER_OBSERVATION ' + JSON.stringify(observations[0]));
        for (const provider of [other, start, other, 'none', start, 'none', other]) {
          await switchProvider(hub, connection, providerLabels[provider], provider);
          observations.push(await readChoices(hub, connection, provider, startup));
          console.log('HUB_PROVIDER_OBSERVATION ' + JSON.stringify(observations.at(-1)));
        }
        const active = await visibleConnection(browser, runnerRoot);
        assert.equal(active.tab, tab);
        assert.equal(active.session, connection.session);
        assert.equal(active.generation, connection.generation);
        await hub.selectRunner(retained);
        assert.deepEqual((await hub.observations.snapshot(retainedConnection)).observation.selection, retainedBefore);
        await hub.selectSingleEntry();
        const ids = await browser.execute(() => Object.keys(window.__wg3Observation.snapshots));
        const spares = ids.filter(id => id !== connection.session && id !== retainedConnection.session);
        if (spares.length !== 1) throw new BlockedPrerequisite('Could not identify one owned hidden spare for Single Entry');
        const spare = await ownedConnection(browser, runnerRoot, spares[0]);
        const spareProvider = spare.snapshot.observation.selection.agent_id;
        const [label] = await hub.providerLabels();
        assert.ok(label?.endsWith(providerLabels[spareProvider]));
        await hub.draft('single-entry', '/help');
        await hub.submit('single-entry');
        let receipt;
        await hub.wait(async () => {
          receipt = (await hub.observations.snapshot(spare)).results.find(r => r.command === '/help');
          return receipt?.phase === 'completed';
        }, 'Single Entry command completion unavailable');
        assert.equal(receipt.state, 'accepted');
        const singleEntry = { provider: spareProvider, commandRequest: receipt.id };
        const promoted = await visibleConnection(browser, runnerRoot);
        assert.equal(promoted.session, spare.session);
        assert.equal(promoted.generation, spare.generation);
        return { tab, session: connection.session, generation: connection.generation, observations,
          retainedUnchanged: true, singleEntry };
      } finally { await stopWatching(browser); }
    },
  });
}

async function reservationReceipt(hub, snapshot, operation, after = 0, allowConfirmation = false) {
  let receipt;
  await hub.wait(async () => {
    receipt = (await snapshot()).features.results.find(result => result.operation === operation && result.id > after);
    return receipt?.phase === 'completed' || receipt?.state === 'outcome-unknown';
  }, 'Reservation receipt unavailable: ' + operation);
  if (receipt.state !== 'accepted' && !(allowConfirmation && receipt.code === 'CONFIG_CONFIRMATION_REQUIRED'))
    throw new UnverifiedObservation(operation + ' ' + receipt.state + ' ' + (receipt.code ?? ''));
  return receipt;
}

async function observeDestination(hub, snapshot, active, reservation, destination, trigger, choice) {
  const marker = '.quick-reserved';
  await hub.wait(async () => (await snapshot()).observation.session_config.reserved_provider === destination,
    'Provider reservation observation unavailable');
  await hub.dom.click(trigger(1));
  assert.equal((await hub.dom.state(choice + ' > ' + marker)).text, 'Reserved');
  await hub.dom.key('.quick-popover', 'Escape');
  await hub.dom.click(trigger(2));
  const options = '.quick-popover .quick-account-option .quick-option[aria-disabled="false"]';
  await hub.wait(() => hub.dom.state(options), 'Destination Account choices unavailable');
  const profile_name = (await hub.dom.state(options + ' .quick-option-label')).text;
  const after = (await snapshot()).features.results.at(-1)?.id ?? reservation.id;
  await hub.dom.click(options);
  const apply = await reservationReceipt(hub, snapshot, 'session_config.apply', after);
  const account = { agent_id: destination, profile_name };
  assert.deepEqual(apply.reply.reserved_account, account);
  assert.equal(apply.reply.current.account.agent_id, active.observation.selection.agent_id);
  await hub.wait(() => hub.dom.state(trigger(2) + ' ' + marker), 'Account reservation marker unavailable');
  console.log('Destination Account reserved ' + JSON.stringify({ provider: destination, receipt: apply.id }));
  await hub.dom.click(trigger(3));
  const modelChoice = '.quick-popover .quick-option[value]:not([value="cancel"])[aria-disabled="false"]';
  await hub.wait(() => hub.dom.state(modelChoice), 'Runner advertised no selectable destination Model');
  const model = (await hub.dom.state(modelChoice + ' .quick-option-label')).text;
  await hub.dom.click(modelChoice);
  const tuning = await reservationReceipt(hub, snapshot, 'session_config.apply', apply.id);
  assert.equal(tuning.reply.pending_settings?.model?.id, model);
  await hub.wait(() => hub.dom.state(trigger(3) + ' ' + marker), 'Model reservation marker unavailable');
  const frozen = await snapshot();
  assert.ok(frozen.observation.execution.owned_execution_alive);
  assert.deepEqual(frozen.observation.selection, active.observation.selection);
  console.log('Destination Model reserved with frozen execution ' + JSON.stringify({ model, receipt: tuning.id }));
  const actions = frozen.observation.session_config.post_run_actions.filter(action =>
    ['provider_change', 'destination_settings_change'].includes(action.kind) && !action.terminal);
  assert.equal(actions.length, 2);
  let settlements;
  await hub.wait(async () => {
    const view = await snapshot();
    if (!executionReleased(view)) return false;
    settlements = actions.map(({ action_id }) => view.observation.session_config.post_run_actions
      .find(action => action.action_id === action_id)?.settlement);
    if (settlements.some(result => result && result.outcome !== 'completed'))
      throw new UnverifiedObservation('Runner reservation settlement: ' + JSON.stringify(settlements));
    return settlements.every(result => result?.outcome === 'completed')
      && view.observation.selection.agent_id === destination && (view.observation.selection.model_selection?.id ?? view.observation.selection.model) === model
      && (await hub.dom.state(trigger(1)))?.text === providerLabels[destination]
      && (await hub.dom.state(trigger(2)))?.text === profile_name
      && (await hub.dom.state(trigger(3)))?.text === view.observation.selection.model;
  }, 'Committed Provider, Account and Model were not observed after release', subagentCompletionMs);
  await hub.dom.click(trigger(1));
  await hub.wait(() => hub.dom.state(choice.replace('.quick-option', '.quick-option[aria-current="true"]')),
    'Committed Provider was not selected when Quick Settings reopened');
  await hub.dom.key('.quick-popover', 'Escape');
  return { provider: destination, reservationReceipt: reservation.id, accountReceipt: apply.id,
    modelReceipt: tuning.id, model, frozen: true, settlements, menuAfterCompletion: true };
}

async function confirmProviderReservation(hub, snapshot, destination) {
  const continuation = '.quick-feedback button';
  await hub.wait(() => hub.dom.state(continuation), 'Runner Provider consent continuation unavailable');
  const before = Math.max(0, ...(await snapshot()).results.map(result => result.id));
  await hub.dom.click(continuation);
  let command;
  await hub.wait(async () => {
    command = (await snapshot()).results.find(result => result.id > before && result.command === '/provider');
    return !!command;
  }, 'Hub did not issue the Provider foreground command');
  const commandId = command.id;
  const outstanding = async stage => {
    const current = (await snapshot()).results.find(result => result.id === commandId);
    assert.ok(['sending', 'queued', 'pending-interaction'].includes(current?.state) && current.phase !== 'completed',
      'Provider command settled during ' + stage + ': ' + JSON.stringify(current));
    return { stage, state: current.state, phase: current.phase };
  };
  const pending = [await outstanding('preparation')];
  const choose = async (stage, labels) => {
    await hub.wait(() => hub.browser.execute(labels => {
      const choice = [...document.querySelectorAll('.quick-interaction button')].find(button =>
        !button.disabled && labels.includes(button.firstChild?.textContent.trim()));
      if (!choice) {
        [...document.querySelectorAll('.runner-quick-settings button')].find(button =>
          !button.disabled && button.textContent === 'Refresh Runner interaction')?.click();
      }
      return !!choice;
    }, labels), 'Runner interaction choice unavailable: ' + labels.join(' / ')).catch(async error => {
      const state = await snapshot();
      const command = state.results.find(result => result.id === commandId);
      const interactions = state.features.results.filter(result => result.feature === 'interaction')
        .map(({ id, operation, state, code, reply }) => ({ id, operation, state, code,
          interaction: reply?.interaction?.state, choices: reply?.interaction?.choices?.map(({ label, enabled }) => ({ label, enabled })) }));
      throw new UnverifiedObservation(error.message + ' ' + JSON.stringify({ command, interactions,
        active: state.observation.attention.foreground_interaction_active }));
    });
    pending.push(await outstanding(stage));
    await hub.browser.execute(labels => [...document.querySelectorAll('.quick-interaction button')]
      .find(button => !button.disabled && labels.includes(button.firstChild?.textContent.trim())).click(), labels);
  };
  await choose('expand Provider Selection', selectionLabels);
  await choose('menu selection', [providerLabels[destination]]);
  await choose('confirmation', ['Yes', '예']);
  await hub.wait(async () => (await snapshot()).observation.session_config?.reserved_provider === destination,
    'Runner did not register the confirmed Provider reservation');
  await choose('menu closure', ['Back']);
  await hub.wait(async () => {
    const state = await snapshot();
    command = state.results.find(result => result.id === commandId);
    return !state.observation.attention.foreground_interaction_active && command?.phase === 'completed';
  }, 'Runner Provider confirmation did not settle');
  assert.equal(command.state, 'accepted', JSON.stringify(command));
  assert.equal(command.ownerStatus, 'SUCCESS', JSON.stringify(command));
  assert.equal(command.settingsChangeCount, 1, JSON.stringify(command));
  return { command, pending };
}

async function observeReservation(hub, connection, destination) {
  const snapshot = () => hub.observations.snapshot(connection);
  const popover = '.quick-popover';
  const trigger = field => '.quick-grid > button:nth-child(' + field + ')';
  const choice = `${popover} .quick-option:has([data-provider="${destination}"])`;
  await hub.wait(async () => !(await hub.field('provider'))?.disabled
    && await hub.observations.active().then(view => view?.fresh && !view.controlBusy),
  'Quick Settings were unavailable before starting the test Turn');
  await hub.draft('runner', 'For this read-only acceptance Turn, run the PowerShell command Start-Sleep -Seconds 75 once, '
    + 'then reply VERIFIED_RESERVATION. This is the entire task. Do not inspect or modify any files.');
  await hub.submit('runner');
  let active;
  await hub.wait(async () => {
    active = await snapshot();
    return active.observation?.session_config?.provider_reservation_available
      && active.observation.execution.owned_execution_alive
      && hub.browser.execute(selector => document.querySelector(selector)?.getAttribute('aria-disabled') === 'false', trigger(1));
  }, 'An authenticated active Turn with Provider reservation admission was not observed')
    .catch(error => { throw new UnverifiedObservation(error.message); });
  await hub.dom.click(trigger(1));
  await hub.dom.click(choice);
  const reservation = await reservationReceipt(hub, snapshot, 'session_config.reserve_provider', 0, true);
  assert.equal(reservation.code, 'CONFIG_CONFIRMATION_REQUIRED');
  assert.ok(reservation.reply.required_confirmations.includes('release_provider_context_in_runner_terminal'));
  const confirmation = await confirmProviderReservation(hub, snapshot, destination);
  console.log('Provider reservation confirmed ' + JSON.stringify({ provider: destination,
    rejectedRequest: reservation.id, ...confirmation }));
  return { ...await observeDestination(hub, snapshot, active, reservation, destination, trigger, choice), confirmation };
}

export function providerReservationCase(runnerRoot, directRoot) {
  return defineNativeCase({
    id: 'provider-reservation', presentation: 'background',
    configuredRunnerProfile: true,
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      let preference;
      try {
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        const snapshot = () => hub.observations.snapshot(connection);
        const initial = await snapshot();
        if (!initial.features.sessionConfig?.operations.includes('session_config.reserve_provider')
            || !initial.features.sessionConfig.dependent_account_reservation)
          throw new BlockedPrerequisite('Configured Runner does not advertise both reservation capabilities');
        const original = initial.observation.selection.agent_id;
        if (!['codex', 'claude'].includes(original) || !initial.observation.selection.account)
          throw new BlockedPrerequisite('An existing signed-in Runner startup Account is required');
        const destination = original === 'codex' ? 'claude' : 'codex';
        const trigger = '.quick-grid > button:first-child';
        await hub.wait(() => browser.execute(selector =>
          document.querySelector(selector)?.getAttribute('aria-disabled') === 'false', trigger),
        'Authenticated Provider control unavailable');
        await hub.dom.click(trigger);
        const selected = `.quick-popover .quick-option[aria-current="true"]:has([data-provider="${original}"])`;
        await hub.wait(() => hub.dom.state(selected), 'Authenticated current Provider choice unavailable');
        await hub.dom.key('.quick-popover', 'Escape');
        console.log('HUB_PROVIDER_RESERVATION_READY ' + JSON.stringify({
          provider: original, session: connection.session, generation: connection.generation,
          reservationCapability: true, dependentAccountCapability: true, providerMenuObserved: true,
        }));
        preference = await directPreference(runnerRoot);
        const root = directRoot ?? preference.root;
        const directory = await stat(root).catch(error => {
          throw new BlockedPrerequisite(`Selected Direct Root unavailable (${error.code}): ${root}`);
        });
        if (!directory.isDirectory()) throw new BlockedPrerequisite('Selected Direct Root is not a directory: ' + root);
        if (initial.observation.attention.account_setup_required)
          throw new BlockedPrerequisite('Runner reports that the configured startup Account requires authentication');
        if (root !== preference.root) {
          const { result } = await planRequest(browser, connection, { run_mode: directMode, root });
          const plan = result.reply;
          if (result.state !== 'accepted' || plan?.plan_status !== 'ready' || plan.impact?.direct_root_preference !== 'unchanged') {
            throw new BlockedPrerequisite('Runner did not admit the alternate Direct Root without changing the shared preference: '
              + JSON.stringify({ root, state: result.state, code: result.code, status: plan?.plan_status,
                impact: plan?.impact?.direct_root_preference, errors: plan?.errors }));
          }
        }
        if ((await hub.field('mode'))?.value !== directMode) {
          await hub.edit('mode', directMode);
          await hub.edit('directRoot', root);
        } else if (!sameInstallation((await hub.field('directRoot'))?.value ?? '', root)) {
          await hub.edit('directRoot', root);
        }
        await hub.wait(async () => {
          const { observation } = await snapshot();
          return observation.run_mode === directMode && sameInstallation(observation.context_location?.path ?? '', root);
        }, 'Owned Runner did not confirm the selected Direct Root');
        return await observeReservation(hub, connection, destination);
      } finally {
        try { await stopWatching(browser); }
        finally {
          if (preference) assert.deepEqual(await readFile(preference.file), preference.bytes, 'Shared Direct Root preference changed');
        }
      }
    },
  });
}

export function providerWorkCase(runnerRoot, surface, { duringWork } = {}) {
  const runner = surface === 'runner';
  return defineNativeCase({
    id: runner ? 'provider-work-runner' : 'provider-work-single-entry', presentation: 'background',
    ready: browser => readyInstalledHub(browser, runnerRoot),
    async run(browser) {
      const hub = new HubActions(browser);
      try {
        const preference = await directPreference(runnerRoot);
        const directory = await stat(preference.root).catch(error => {
          throw new BlockedPrerequisite(`Saved Direct Root unavailable (${error.code}): ${preference.root}`);
        });
        if (!directory.isDirectory())
          throw new BlockedPrerequisite('Saved Direct Root is not a directory: ' + preference.root);
        await hub.addRunner();
        const retained = await visibleConnection(browser, runnerRoot);
        const settings = ({ observation }) => ({
          selection: observation.selection, mode: observation.run_mode,
          location: observation.context_location, target: observation.target,
        });
        const before = settings(await hub.observations.snapshot(retained));
        await hub.addRunner();
        const connection = await visibleConnection(browser, runnerRoot);
        try {
          const start = connection.snapshot.observation.selection.agent_id;
          if (!['codex', 'claude'].includes(start)) throw new BlockedPrerequisite('Codex or Claude startup is required');
          try {
            const work = await submitProbe(hub, connection, 'claude', surface, preference, duringWork);
            assert.notEqual(work.session, retained.session);
            if (!runner) console.log('HUB_SINGLE_ENTRY_ACCEPTANCE ' + JSON.stringify(work));
            return { surface, start, ...work, retainedUnchanged: true, directPreferenceUnchanged: true };
          } finally {
            assert.deepEqual(await readFile(preference.file), preference.bytes, 'Shared Direct Root preference changed');
          }
        } finally {
          const after = await hub.observations.snapshot(retained);
          assert.deepEqual(settings(after), before, 'Unrelated Runner settings changed');
          assert.equal(workSubmissions(after).length, 0, 'Unrelated Runner received a submission');
          console.log('HUB_PROVIDER_ISOLATION ' + JSON.stringify({ surface, session: retained.session, unchanged: true }));
        }
      } finally { await stopWatching(browser); }
    },
  });
}
