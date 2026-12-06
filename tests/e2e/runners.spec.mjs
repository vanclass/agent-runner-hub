import { quickField, quickMenu, chooseQuick, expectQuickChoice } from './quick-settings-actions.mjs';
import { openAppEntry, chooseAppPreference } from './application-menu.mjs';
import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';
import { PNG } from 'pngjs';
import { imageGestures } from './preview-views.mjs';
import { createHash } from 'node:crypto';
import { registerSessionConfigUI } from './session-config-ui.mjs';
import { registerSingleEntryWork } from './single-entry-work.mjs';
import { registerHubShortcuts } from './hub-shortcuts.mjs';
import { registerBriefSubmission } from './brief-submission.mjs';
import { registerRunnerTabs } from './runner-tabs.mjs';
import { registerRunnerStatus } from './runner-status.mjs';
import { registerWorkNotifications } from './work-notifications.mjs';
import { registerRunnerTabRaces } from './runner-tab-races.mjs';
import { registerRunnerPromotion } from './runner-promotion.mjs';
import { registerRunnerDiscovery } from './runner-work-discovery.mjs';
import { registerRunnerNavigation } from './runner-navigation.mjs';
import { registerRunnerAddDirectory } from './runner-add-directory.mjs';
import { registerRunnerRestarts } from './runner-restarts.mjs';
import { registerRunnerTabMenu } from './runner-tab-menu.mjs';
import { tabAction } from './runner-tab-actions.mjs';
import { registerInstallationSetup } from './installation-setup.mjs';
import { registerQuickSettingsLayout } from './quick-settings-layout.mjs';
import { registerLogViewport } from './log-viewport.mjs';
import { registerHubSelectionUI } from './hub-selection-ui.mjs';
import { registerComposerAttachments, drop } from './composer-attachments.mjs';
import { registerRunnerInteractions } from './runner-interactions.mjs';
import { registerQuickSettings } from './runner-quick-settings.mjs';
import { registerSlashCommands } from './slash-commands.mjs';
import { registerWG2 } from './wg2.mjs';
import { registerWG3 } from './wg3.mjs';
import { registerAutoRecovery } from './runner-auto-recovery.mjs';
import { registerPtyViewport } from './pty-viewport.mjs';
import { registerComposerSubmission } from './composer-submission.mjs';
import { registerInstructionHistory } from './instruction-history.mjs';
import { registerHubFileDrop } from './hub-file-drop.mjs';
import { registerGeneratedConsumer } from './generated-consumer.mjs';
import { registerAccountUsage } from './account-usage.mjs';
import { registerAccountAvatars } from './account-avatars.mjs';
import { registerPtyProvenance } from './runner-pty-provenance.mjs';
import { registerStartupWaiting } from './runner-startup-waiting.mjs';

test.setTimeout(90_000);
test.use({ navigationTimeout: 60_000 });
registerGeneratedConsumer({ test, expect, transport, configure, generatedFixture });
registerAccountUsage({ test, expect, transport, configure, create: createPrepared });
registerAccountAvatars({ test, expect, transport, configure, create, chooseAppPreference });
registerPtyProvenance({ test, expect, transport });
registerStartupWaiting({ test, expect, transport, configure, create, activePty, chooseAppPreference });
registerPtyViewport({ test, expect, transport, configure, create: createWork });
registerComposerSubmission({ test, expect, transport, configure, create: createWork });
registerInstructionHistory({ test, expect, transport, configure, create: createWork });
registerHubFileDrop({ test, expect, transport, configure, create: createWork });
registerWG2({ test, expect, transport, configure });
registerWG3({ test, expect, transport, configure });
registerAutoRecovery({ test, expect, transport, configure, create: createPrepared });
registerRunnerStatus({ test, expect, transport, configure, create: createWork });
registerWorkNotifications({ test, expect, transport, configure, create });
registerLogViewport({ test, expect, transport, configure, create, activePty });
registerHubSelectionUI({ test, expect, transport, configure, create });
registerComposerAttachments({ test, expect, transport, configure, create: createWork });
registerRunnerInteractions({ test, expect, transport, configure, create: createWork, generatedFixture, activePty });
registerQuickSettings({ test, expect, transport, configure, create: createWork, chooseAppPreference });
registerSlashCommands({ test, expect, transport, configure, create, entry });

async function transport(page, freshTarget, referenceOptions) {
  await page.addInitScript(({ freshTarget, referenceOptions }) => {
    const tray = { visible: false, commands: [], failure: '', closeBehavior: 'exit', configuration: null };
    if (referenceOptions?.tray) {
      Object.defineProperty(navigator, 'userAgent', { value: navigator.userAgent + ' Windows' });
    }
    const sessions = new Map();
    const observed = new Map();
    const observationReads = [], snapshotReads = [];
    const callbacks = new Map(), listeners = new Map();
    const writes = [], resizes = [], acknowledgements = [], closed = [], commands = [], referenceRequests = [];
    const logRecords = [];
    const staged = [], clipboardReads = [], imageCloses = [], deliveredSets = [], revokedUrls = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = url => { revokedUrls.push(url); revoke(url); };
    let missingImage = false, stageFailure = false, stageGate, releaseStage;
    let referenceSequence = 100, stableSequence = 0;
    const inventory = (items, offset = 0) => ({ total_count: items.length, offset,
      next_offset: offset + 2 < items.length ? offset + 2 : null,
      references: items.slice(offset, offset + 2).map((item, index) => ({ ...item, display_index: offset + index + 1 })) });
    const finishReference = (id, requestId, state = 'registered') => {
      const session = sessions.get(id), results = session.control.references.results;
      const result = results.find(item => item.id === requestId);
      const request = referenceRequests.find(item => item.id === id && item.requestId === requestId).request;
      if (request.operation === 'references.remove') {
        result.referenceId = request.reference_id;
        result.state = state === 'registered' ? 'removed' : state;
        result.removalStatus = result.state === 'removed' ? 'removed' : result.state === 'outcome-unknown' ? 'unknown' : 'not_removed';
        if (result.state === 'removed') session.items = session.items.filter(item => item.reference_id !== request.reference_id);
        return;
      }
      result.state = state;
      if (state === 'registered') {
        const request = referenceRequests.find(item => item.id === id && item.requestId === requestId).request;
        const reference = { reference_id: (++stableSequence).toString(16).padStart(32, '0'),
          display_index: session.items.length + 1, display_name: request.path.split(/[\\/]/).pop(), kind: 'file', image_detail: null, media_kind: null };
        session.items.push(reference);
        Object.assign(result, { registrationStatus: 'registered', reference, inventory: inventory(session.items) });
      } else if (['rejected', 'failure', 'outcome-unknown'].includes(state)) {
        Object.assign(result, { registrationStatus: state === 'outcome-unknown' ? 'unknown' : 'not_registered', code: `REFERENCE_${state.toUpperCase().replace('-', '_')}` });
      }
    };
    const canonical = id => ({ run_mode: 'task-run', target: freshTarget ?? { binding_state: 'bound', owner: 'Project', project: id },
      selection: { agent_id: 'codex', account: id, model: 'effective-model', reasoning_effort: 'medium', service_tier: 'default', source: 'execution',
        next_model: alignNew ? 'effective-model' : 'configured-model', next_reasoning_effort: alignNew ? 'medium' : 'high', next_service_tier: 'default' },
      execution: { lifecycle_state: 'INTERACTIVE_READY', owned_execution_alive: false, workflow_kind: '' },
      attention: { foreground_interaction_active: false, restart_confirmation_required: false,
        termination_confirmation_active: false, account_setup_required: false,
        awaiting_user_command_reason: '', suspension_status: 'inactive', suspension_reason: '' },
      commands: ['/status', '/target', '/model', '/account', '/run-mode', '/files', '/resume'].map(text => ({
        id: text, text, aliases: [], parent_id: null, visible: true, enabled: text !== '/resume',
        disabled_reason: text === '/resume' ? 'No suspended execution' : '', description: text,
        children: text === '/account' ? [
          { id: 'account.select', text: 'Select', aliases: [], parent_id: '/account', visible: true, enabled: true,
            disabled_reason: '', description: '', children: [] },
          { id: 'account.caption', text: '', aliases: [], parent_id: '/account', visible: true, enabled: true,
            disabled_reason: '', description: '', children: [] },
        ] : [],
      })) });
    let count = 0, callback = 0, failNext = false, failWrite = false, serial = 0, alignNew = false;
    let writeGate, releaseWrite;
    const emit = (id, text, provenance) => {
      const session = sessions.get(id);
      const bytes = typeof text === 'string' ? [...new TextEncoder().encode(text)] : text;
      session.channel.onmessage({ type: 'output', id, sequence: ++session.sequence, bytes, provenance });
    };
    const exit = (id, code = 0, control, result = {}) =>
      sessions.get(id).channel.onmessage({ type: 'exit', id, code, error: null, settled: true, control, ...result });
    const topics = ['runner.observation.changed', 'work.changed', 'recovery.changed', 'generated_images.changed',
      'brief.changed', 'run.changed'];
    if (referenceOptions?.accountUsage) topics.push('account.usage.changed');
    const recoveryLifecycle = c => ({ reference: c.reference, run_mode: c.runMode, lifecycle_version: 1,
      authoritative: true, ownership: 'available', disposition: c.disposition,
      eligibility: c.ineligible ? 'ineligible' : 'eligible' });
    const connectedRecovery = session => {
      const connected = session.connectedRecovery;
      const reference_status = session.currentStatus ?? (connected ? 'present' : 'absent');
      return { status: 'accepted', connected_version: 1, reference_status,
        run_mode: session.feature.config.current.run_mode,
        code: ['unverified', 'identity_conflict'].includes(reference_status) ? session.currentCode ?? '' : '',
        reference: reference_status === 'present' ? connected?.reference : null,
        lifecycle: reference_status === 'present' && connected ? recoveryLifecycle(connected) : null };
    };
    const notify = (id, topic, payload = {}) => sessions.get(id).channel.onmessage({ type: 'control', id,
      update: { kind: 'notification', notification: { topic, payload: structuredClone(payload) } } });
    const publish = async (id, refresh = false) => {
      const session = sessions.get(id);
      if (!session) return;
      const snapshot = await fixtureInvoke('runner_observe', { id, refresh });
      session.channel.onmessage({ type: 'control', id, update: { kind: 'snapshot', snapshot } });
    };
    const nativeEvent = (event, payload, label = 'main') => {
      for (const [id, subscription] of listeners) {
        const receiver = subscription.target;
        const matches = receiver.kind === 'Any'
          || receiver.label === label && ['Window', 'Webview', 'WebviewWindow'].includes(receiver.kind);
        if (subscription.event === event && matches) callbacks.get(id)({ event, id, payload });
      }
    };
    window.isTauri = true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: handler => { callbacks.set(++callback, handler); return callback; },
      unregisterCallback: () => {},
      invoke: async (command, args) => {
        if (command === 'hub_instance_language') return;
        if (command === 'runner_location_read' || command === 'runner_location_save') {
          if (referenceOptions?.sharedInstallation) return window.fixtureInstallationStore(command, args);
          const key = 'fixture.runner-installation-root';
          if (command === 'runner_location_read') return sessionStorage.getItem(key);
          if (args.migrate && sessionStorage.getItem(key) !== null) throw new Error('Installation already saved');
          sessionStorage.setItem(key, args.location);
          return;
        }
        if (command === 'configure_hub_tray') {
          tray.configuration = args;
          tray.closeBehavior = args.closeBehavior;
          return;
        }
        if (referenceOptions?.tray) {
          if (command === 'desktop_notifications_settings' || command === 'project_management_appearance') return;
          if (['project_management_settle', 'workload_management_settle'].includes(command) || command.startsWith('plugin:window|')) {
            const action = command.replace('plugin:window|', '');
            tray.commands.push(action);
            if (action === tray.failure) throw new Error('Fixture could not present the window');
            if (action === 'is_visible') return tray.visible;
            if (action === 'is_minimized') return false;
            if (action === 'show' || action === 'hide') tray.visible = action === 'show';
            return null;
          }
        }
        if (command === 'hub_log' && referenceOptions?.captureHubLog) {
          const event = args.request.event;
          if (event) logRecords.push({ ...event, sequence: logRecords.length + 1, timestamp: Date.now() });
          return { records: logRecords, issue: null };
        }
        if (command === 'runner_resolve') {
          if (args.location === '/missing') throw new Error('Runner managed Python is missing. Run native bootstrap.');
          return { root: args.location === '/fixture/other' ? '/fixture/other' : '/fixture/install', python: '/fixture/python' };
        }
        if (command === 'pty_open') {
          const opening = ++count;
          const failure = referenceOptions?.failedLocations?.[args.request.runnerLocation];
          if (failure) throw failure;
          if (failNext) { failNext = false; throw { code: 'process-launch', detail: 'fixture process launch failed' }; }
          if (!['/fixture/install', '/fixture/other'].includes(args.request.runnerLocation)) throw new Error('Wrong configured installation');
          const id = `pty-${opening}`;
          sessions.set(id, { channel: args.onEvent, sequence: 0,
            currentStatus: referenceOptions?.initialCurrent?.[id]?.status,
            currentCode: referenceOptions?.initialCurrent?.[id]?.code, control: {
            state: referenceOptions?.pendingStartups?.includes(id) ? 'connecting' : 'ready',
            runnerSessionId: id, activity: 'idle', observation: canonical(id), results: [],
            features: { generation: opening, results: [] },
            clipboardStaging: !!referenceOptions?.clipboard } });
          if (referenceOptions?.inputBeforeReady) {
            const session = sessions.get(id);
            session.inputReady = new Promise(resolve => { session.resolveInput = resolve; });
          }
          if (referenceOptions?.work) {
            const { WorkFixture } = await import('/tests/fixtures/work.ts');
            const fixture = new WorkFixture(id, opening);
            for (const project of referenceOptions.extraTargetProjects ?? []) {
              fixture.config.targets.push({ id: 'project:' + project, owner: 'Project', project });
            }
            if (referenceOptions.workOperations) fixture.features.work.operations = [...referenceOptions.workOperations];
            fixture.mode = referenceOptions.workMode ?? 'started';
            for (const work of referenceOptions.workHistory ?? []) fixture.observations.set(work.observation_id, work);
            sessions.get(id).feature = fixture;
            sessions.get(id).control.features = fixture.features;
            fixture.changed = () => { void publish(id); };
            fixture.push = (work, change) => notify(id, 'work.changed', { work, change });
            const startup = referenceOptions.startupConfig?.[id];
            if (startup) {
              if (startup.extraAccount) fixture.config.accounts.push({ agent_id: 'codex', profile_name: startup.extraAccount });
              if (startup.provider) fixture.config.current.account = fixture.config.accounts.find(a => a.agent_id === startup.provider);
              if (startup.current) Object.assign(fixture.config.current, startup.current);
              if (startup.fault) fixture.config.fault = startup.fault;
              if (startup.planStatus) fixture.config.planStatus = startup.planStatus;
              if (startup.omitTargets) {
                const inspect = fixture.config.inspection.bind(fixture.config);
                fixture.config.inspection = (...args) => {
                  const page = inspect(...args);
                  page.options.targets = [];
                  page.options_page.totals.targets = 0;
                  return page;
                };
              }
              if (startup.applyOutcome) fixture.config.applyOutcome = startup.applyOutcome;
              if (startup.providerRejection) fixture.config.providerRejection = startup.providerRejection;
            }
            if (referenceOptions.quick) fixture.features.sessionConfig.operations.push('session_config.providers', 'session_config.select_provider');
            if (referenceOptions.quickConfirm) {
              fixture.features.interaction = { version: 1, operations: ['interaction.observe', 'interaction.respond'] };
              sessions.get(id).control.observation.commands.push({ id: 'provider', text: '/provider',
                aliases: [], visible: true, enabled: true, children: [] });
              sessions.get(id).control.observation.commands.push({ id: 'clear', text: '/clear',
                aliases: [], visible: true, enabled: true, children: [] });
            }
            if (referenceOptions.brief !== undefined && referenceOptions.brief !== 'unsupported')
              fixture.features.brief = { version: 1, operations: ['brief.stage'] };
            if (referenceOptions.recoveryContexts) fixture.features.recovery = referenceOptions.recoverOnly
              ? { version: 1, families: ['direct-run', 'task-run', 'issue-run'], operations: ['recovery.recover'] } : {
              version: 1, lifecycle_version: 1, connected_version: 1, eligibility_version: 1,
              families: ['direct-run', 'task-run', 'issue-run', 'subagent-run'],
              connected_run_modes: ['pure-direct-run', 'direct-run', 'task-run', 'issue-run'],
              operations: ['recovery.reference', 'recovery.observe', 'recovery.recover', 'recovery.current'],
            };
            if (referenceOptions.brief !== undefined) {
              const { RunFixture } = await import('/tests/fixtures/run.ts');
              sessions.get(id).run = new RunFixture(fixture.features, referenceOptions.runResult,
                run => notify(id, 'run.changed', { run }));
            }
          }
          if (referenceOptions?.generatedImages) {
            sessions.get(id).control.generatedImagesSupported = true;
            sessions.get(id).images = referenceOptions.generatedImages.map((image, index) => ({ ...image,
              imageId: (opening * 10 + index).toString(16).padStart(32, '0') }));
            if (opening === 1 && referenceOptions.pauseFirstImage) {
              const session = sessions.get(id);
              session.imageReadGate = new Promise(resolve => { session.releaseImage = resolve; });
            }
          }
          if (referenceOptions) {
            sessions.get(id).items = [];
            sessions.get(id).control.references = { capability: { version: 1, inventory_page_size: 2,
              image_details: ['auto', 'low', 'high', 'original'] },
              removalCapability: referenceOptions.legacyRemoval ? null : { version: 1 }, results: [] };
          }
          const initialUsage = referenceOptions?.initialUsage?.[id];
          if (initialUsage) {
            await publish(id);
            for (const payload of initialUsage) notify(id, 'account.usage.changed', payload);
          }
          setTimeout(() => {
            if (!initialUsage) void publish(id);
            if (!referenceOptions?.deferInitialOutput?.includes(id))
              emit(id, `\x1b[?9001h\x1b[?2004h\x1b[32m${id}: 안녕 🌍\x1b[0m\r\n`);
          }, 10);
          return id;
        }
        if (command === 'pty_write') {
          writes.push({ id: args.id, bytes: args.bytes });
          deliveredSets.push({ id: args.id, bytes: args.bytes, ids: sessions.get(args.id).items?.map(item => item.reference_id) ?? [] });
          if (writeGate) await writeGate;
          if (failWrite) { failWrite = false; throw new Error('fixture PTY write failed'); }
          return;
        }
        if (command === 'runner_observe') {
          const session = sessions.get(args.id);
          if (session.inputReady) await session.inputReady;
          const current = session.feature?.config.current;
          if (current && session.control.observation) {
            const target = current.target === '' ? { binding_state: 'unset', owner: '', project: '' }
              : current.target === 'workspace' ? { binding_state: 'bound', owner: 'Workspace', project: '' }
                : current.target === 'project:Exact' ? { binding_state: 'bound', owner: 'Project', project: 'Exact' }
                  : { binding_state: 'unavailable', owner: '', project: '' };
            Object.assign(session.control.observation, { run_mode: current.run_mode, target,
              session_config: session.feature.config.configuration() });
            Object.assign(session.control.observation.selection, { agent_id: current.account.agent_id, account: current.account.profile_name,
              ...(!session.control.observation.execution.owned_execution_alive && {
                model: current.model.id, reasoning_effort: current.model.reasoning_effort, service_tier: current.service_tier,
                source: 'configuration',
              }), next_model: current.model.id, next_reasoning_effort: current.model.reasoning_effort, next_service_tier: current.service_tier });
            if (referenceOptions.quick) session.control.observation.context_location =
              ['pure-direct-run', 'direct-run'].includes(current.run_mode)
                ? { kind: 'direct_root', path: current.root } : { kind: 'target', ...session.control.observation.target,
                  label: current.target === 'workspace' ? 'Workspace' : 'Exact · A long registered Target label for truncation at narrow widths' };
          }
          observed.set(args.id, JSON.stringify(sessions.get(args.id).control));
          return structuredClone({ ...session.control, observationSerial: ++serial,
            observationAgeMs: session.control.observation ? 0 : null,
            observationCurrent: !!session.control.observation && !session.control.unverified && !session.incomplete,
            subscription: session.subscription === undefined ? 1 : session.subscription,
            coverage: session.subscription === null ? [] : topics, deliveryIncomplete: !!session.incomplete });
        }
        if (command === 'runner_refresh_observation') {
          observationReads.push(args.id);
          await publish(args.id, true);
          return;
        }
        if (command === 'runner_images_list') {
          const session = sessions.get(args.id);
          session.imageLists = (session.imageLists ?? 0) + 1;
          if (session.imageFailure) throw session.imageFailure;
          return structuredClone({ images: session.images, incomplete: session.imageWarning ?? null });
        }
        if (command === 'runner_image_read') {
          const session = sessions.get(args.id);
          if (session.imageReadGate) await session.imageReadGate;
          const image = session.images.find(image => image.imageId === args.imageId);
          if (!image) throw { state: 'unavailable', detail: 'Fixture image is unavailable' };
          return { image, bytes: referenceOptions.generatedPng };
        }
        if (command === 'runner_command') {
          commands.push(args);
          const control = sessions.get(args.id).control;
          control.results = [{ id: commands.length, command: args.command, state: 'queued', changed: true }];
          if (referenceOptions?.quickConfirm && ['/provider', '/queue', '/clear'].includes(args.command)) {
            control.results[0].state = 'pending-interaction';
            control.observation.attention.foreground_interaction_active = true;
          }
          if (writeGate) await writeGate;
          if (failWrite) {
            failWrite = false; control.results[0].state = 'outcome-unknown';
            return { state: 'outcome-unknown', detail: 'Fixture command admission receipt lost' };
          }
          return { state: 'submitted', id: commands.length, generation: control.features?.generation ?? 1 };
        }
        if (command === 'runner_feature') {
          const fixture = sessions.get(args.id).feature;
          if (args.request.feature === 'interaction' && referenceOptions.quickConfirm) {
            const request = args.request.request, control = sessions.get(args.id).control;
            const reservation = control.results[0]?.command === '/queue';
            const id = Math.max(1000, ...fixture.features.results.map(r => r.id)) + 1;
            if (request.operation === 'interaction.respond') {
              const accepted = referenceOptions.quickAccept && request.choice_id === 'yes';
              if (request.action !== 'confirm' || request.interaction_id !== 'fixture-confirmation'
                || (!accepted && request.choice_id !== 'no')) throw new Error('Expected an explicit confirmation choice');
              if (accepted && reservation) fixture.config.reservedAccount = fixture.config.accounts[1];
              if (accepted && !reservation) fixture.config.providerRejection = '';
              if (accepted && control.results[0]?.command === '/clear') {
                fixture.config.current.target = '';
                fixture.config.planStatus = 'ready';
              }
              Object.assign(control.results[0], { state: 'accepted', phase: 'completed', ownerStatus: accepted ? 'SUCCESS' : 'CANCELLED' });
              control.observation.attention.foreground_interaction_active = false;
            }
            const interaction = { state: 'active', interaction_id: 'fixture-confirmation', kind: 'confirmation',
              prompt: reservation ? 'Release context when the reserved account switches?' : 'Release Provider context?',
              context: '', actions: ['confirm'], text_input: null,
              consequences: [{ role: 'destructive', text: reservation ? 'The switch will release the context after work.'
                : 'Current context will be released.', details: [] }],
              choices: [{ choice_id: 'no', label: 'Keep context', description: '', enabled: true, disabled_reason: '' },
                ...(referenceOptions.quickAccept ? [{ choice_id: 'yes', label: 'Release context', description: '', enabled: true, disabled_reason: '' }] : [])] };
            fixture.features.results.push({ id, feature: 'interaction', operation: request.operation, state: 'accepted',
              admission: 'queued', phase: 'completed', reply: request.operation === 'interaction.observe'
                ? { interaction } : { input_status: 'accepted',
                  interaction_status: request.choice_id === 'yes' ? 'completed' : 'cancelled', outcome_unknown: false } });
            return { state: 'submitted', id, generation: fixture.features.generation };
          }
          if (args.request.feature === 'recovery') {
            const request = args.request.request, id = 9000 + (sessions.get(args.id).recoveries ??= []).length;
            sessions.get(args.id).recoveries.push(structuredClone(request));
            const reference = request.reference;
            if (referenceOptions.recoveryContexts) {
              const session = sessions.get(args.id);
              const exact = referenceOptions.recoveryContexts.find(c => JSON.stringify(c.reference) === JSON.stringify(request.reference));
              const outcome = referenceOptions.recoveryResults?.[args.id]
                ?? (exact?.ineligible || !exact ? 'absent' : 'recovered');
              let reply, state = 'accepted';
              if (request.operation === 'recovery.current') {
                reply = connectedRecovery(session);
              } else if (exact && request.operation === 'recovery.observe') {
                reply = { ...recoveryLifecycle(exact), ...exact.observation };
              }
              else if (exact && outcome === 'queued') {
                fixture.features.results.push({ id, feature: 'recovery', operation: request.operation,
                  admission: 'queued', state: 'queued', phase: 'queued' });
                return { state: 'submitted', id, generation: fixture.features.generation };
              }
              else if (exact && outcome === 'recovered') {
                fixture.config.current.run_mode = exact.runMode;
                if (exact.target !== undefined) fixture.config.current.target = exact.target;
                session.connectedRecovery = exact;
                const observation = session.control.observation;
                if (exact.runMode === 'task-run') {
                  observation.execution.lifecycle_state = 'TASK_SUSPENDED';
                  observation.attention.suspension_status = 'active';
                  observation.attention.awaiting_user_command_reason = 'task_suspended';
                } else if (exact.runMode === 'issue-run') {
                  observation.issue_run_execution = { status: 'idle', issue_run_id: exact.reference.issue_run_id };
                }
                if (exact.runMode === 'task-run' || exact.runMode === 'issue-run')
                  for (const command of observation.commands)
                    if (['/target', '/files'].includes(command.text)) command.enabled = false;
                emit(args.id, `\x1b[32m${exact.runMode} first\x1b[0m\r\n${exact.runMode} second\r\n`);
                const tabs = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))?.tabs ?? [];
                session.recoveryAtAdmission = tabs.find(tab => JSON.stringify(tab.recovery?.reference) === JSON.stringify(reference))?.recovery;
                reply = { reference, run_mode: exact.runMode, recovery_status: outcome, outcome_unknown: false,
                  ...(exact.history === null ? {} : { historical_replay: { status: exact.history ?? 'displayed', diagnostics: [] } }) };
              } else {
                state = ['partial', 'unverified'].includes(outcome) ? 'outcome-unknown' : 'rejected';
                const code = { absent: 'RECOVERY_NOT_FOUND', blocked: 'RECOVERY_IN_USE',
                  identity_conflict: 'RECOVERY_IDENTITY_MISMATCH', interaction_required: 'RECOVERY_CONFIRMATION_REQUIRED',
                  unverified: 'RECOVERY_DISCOVERY_INCOMPLETE' }[outcome];
                reply = { reference, recovery_status: outcome, code,
                  ...(outcome === 'unverified' ? { owner_status: '', evidence_code: 'RECOVERY_TARGET_READ_FAILED' } : {}),
                  outcome_unknown: outcome === 'partial' || outcome === 'unverified' };
              }
              fixture.features.results.push({ id, feature: 'recovery', operation: request.operation, admission: 'queued',
                state, phase: 'completed', reply });
              return { state: 'submitted', id, generation: fixture.features.generation };
            }
            return { state: 'not-sent', detail: 'Recovery is unavailable in this fixture' };
          }
          if (args.request.feature === 'run') return sessions.get(args.id).run.submit(args.request.request);
          if (args.request.feature === 'brief') {
            const session = sessions.get(args.id), id = 7000;
            (session.briefRequests ??= []).push(structuredClone(args.request.request));
            const mode = referenceOptions.brief;
            fixture.features.results.push({ id, feature: 'brief', operation: 'brief.stage', admission: 'queued',
              state: mode === 'unknown' ? 'outcome-unknown' : mode === 'rejected' ? 'rejected' : 'accepted', phase: 'completed',
              reply: { staging_status: mode === 'rejected' ? 'not_staged' : 'staged', owner: 'brief_staging',
                count: mode === 'malformed' ? 0 : 1, outcome_unknown: mode === 'unknown' } });
            if (mode === 'disconnected') session.control.state = 'disconnected';
            return { state: 'submitted', id, generation: fixture.features.generation + (mode === 'crossed' ? 1 : 0) };
          }
          if (args.request.feature === 'session_config') return fixture.config.submit(args.id, args.request.request);
          if (args.request.request.operation === 'work.submit') deliveredSets.push({ id: args.id,
            instruction: args.request.request.instruction, ids: sessions.get(args.id).items.map(item => item.reference_id) });
          return fixture.submit(args.request.request);
        }
        if (command === 'runner_reference') {
          const session = sessions.get(args.id), requestId = ++referenceSequence;
          referenceRequests.push({ ...args, requestId });
          if (referenceOptions.recoveryContexts && args.request.operation === 'references.list'
            && !session.control.observation.commands.find(command => command.text === '/files')?.enabled)
            return { state: 'failure', detail: 'Reference inventory is unavailable in a retained workload' };
          if (args.request.operation === 'references.register' && referenceOptions.admissionFailure) return { state: 'failure', detail: 'Reference request was not submitted: fixture queue unavailable' };
          if (args.request.operation === 'references.register' && referenceOptions.unknownAdmission) return { state: 'outcome-unknown', detail: 'Fixture admission receipt lost; do not repeat' };
          const result = { id: requestId, operation: args.request.operation, offset: args.request.offset ?? 0, state: 'queued' };
          session.control.references.results.push(result);
          if (args.request.operation === 'references.list') {
            session.sampleCount = (session.sampleCount ?? 0) + 1;
            if (session.changeInventoryAt === session.sampleCount) session.items.push({ reference_id: 'f'.repeat(32),
              display_index: session.items.length + 1, display_name: 'terminal-added.txt', kind: 'file', image_detail: null, media_kind: null });
            Object.assign(result, { state: 'accepted', inventory: inventory(session.items, args.request.offset) });
          } else if (referenceOptions.auto) finishReference(args.id, requestId);
          return { state: 'admitted', id: requestId };
        }
        if (command === 'plugin:clipboard-manager|read_image') {
          clipboardReads.push(true);
          if (missingImage) throw new Error('Clipboard has no image');
          return 42;
        }
        if (command === 'plugin:image|size') return { width: 2, height: 1 };
        if (command === 'plugin:image|rgba') return [255, 0, 0, 255, 0, 255, 0, 255];
        if (command === 'plugin:resources|close') { imageCloses.push(args.rid); return; }
        if (command === 'runner_stage_clipboard') {
          if (stageGate) await stageGate;
          if (stageFailure) throw new Error('Fixture staging is not writable');
          const path = `/fixture/hub-owned/clipboard/session-${args.id}/image-${staged.length + 1}.png`;
          staged.push({ ...args, path }); return path;
        }
        if (command === 'plugin:dialog|open') return args.options.directory ? '/fixture/folder' : ['/fixture/image.png'];
        if (command === 'plugin:event|listen') { listeners.set(args.handler, { event: args.event, target: args.target }); return args.handler; }
        if (command === 'plugin:event|emit_to') { nativeEvent(args.event, args.payload, args.target.label); return; }
        if (command === 'plugin:event|unlisten') { listeners.delete(args.eventId); return; }
        if (command === 'pty_resize') { resizes.push(args); return; }
        if (command === 'pty_ack') {
          acknowledgements.push(args);
          sessions.get(args.id)?.resolveInput?.();
          return;
        }
        if (command === 'pty_close') { closed.push(args.id); exit(args.id, 1); return; }
        throw new Error(`Unexpected native fixture command: ${command}`);
      },
    };
    const fixtureInvoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (command, args) => {
      if (command === 'runner_observe') snapshotReads.push(args.id);
      try { return await fixtureInvoke(command, args); }
      finally {
        if (['runner_command', 'runner_feature', 'runner_reference'].includes(command)) void publish(args.id);
      }
    };
    window.__nativeFixture = { sessions, observed, observationReads, snapshotReads, publish, notify, connectedRecovery,
      writes, resizes, acknowledgements, closed, commands, emit, exit, logRecords,
      referenceRequests, finishReference: (...args) => { finishReference(...args); void publish(args[0]); },
      staged, clipboardReads, imageCloses, deliveredSets, revokedUrls,
      missingImage: value => { missingImage = value; }, stageFailure: value => { stageFailure = value; },
      pauseStage: () => { stageGate = new Promise(resolve => { releaseStage = resolve; }); },
      resumeStage: () => { stageGate = undefined; releaseStage(); },
      // Browser simulation only. The configured native content window emits by label.
      nativeEvent, tray,
      closeButton: () => {
        if (tray.closeBehavior === 'tray') tray.visible = false;
        else nativeEvent('hub-exit-requested');
      },
      openTrayWindow: () => { tray.visible = true; },
      dragListeners: () => [...listeners].filter(([, item]) => item.event.startsWith('tauri://drag-')).map(([id]) => id),
      drop: paths => nativeEvent('tauri://drag-drop', { paths, position: { x: -1, y: -1 } }),
      pauseWrites: () => { writeGate = new Promise(resolve => { releaseWrite = resolve; }); },
      resumeWrites: () => { writeGate = undefined; releaseWrite(); },
      count: () => count, failNext: () => { failNext = true; }, failWrite: () => { failWrite = true; },
      readyNew: () => { alignNew = true; } };
  }, { freshTarget, referenceOptions });
}

registerSessionConfigUI({ test, expect, transport, configure });
registerQuickSettingsLayout({ test, expect, transport, configure, create, generatedFixture });
registerSingleEntryWork({ test, expect, transport, configure, create });
registerHubShortcuts({ test, expect, transport, configure, create, foreground, activePty });
registerBriefSubmission({ test, expect, transport, configure, create });
registerRunnerTabs({ test, expect, transport, configure, create, drop });
registerRunnerTabRaces({ test, expect, transport, configure, create: createPrepared, records });
registerRunnerPromotion({ test, expect, transport, configure, create: createPrepared, generatedFixture });
registerRunnerDiscovery({ test, expect, transport, configure, create: createPrepared, records, generatedFixture });
registerRunnerNavigation({ test, expect, transport, configure, create: createPrepared });
registerRunnerAddDirectory({ test, expect, transport, configure, create });
registerRunnerRestarts({ test, expect, transport, configure, create: createPrepared });
registerRunnerTabMenu({ test, expect, transport, configure, create: createPrepared });
registerInstallationSetup({ test, expect, transport, configure, create });

test('hidden spare parses output and promotes the original PTY without a workspace record', async ({ page }) => {
  await transport(page);
  await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
    window.__spares = new RunnerSessions();
    const { HubLog } = await import('/src/hub/HubLog.ts');
    const { createHubLogCapture } = await import('/src/hub/HubLogCapture.ts');
    window.__spareEvents = [];
    const log = new HubLog(30);
    log.record = async event => { window.__spareEvents.push(event); };
    window.__stopSpareCapture = createHubLogCapture(log)(window.__spares);
    window.__spares.setInstallation(await resolveRunnerInstallation('/fixture/install'));
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await expect(page.locator('.runner-row')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs)).toEqual([]);
  const promoted = await page.evaluate(() => {
    const { session } = window.__spares.allocate('/fixture/install');
    window.__promoted = session;
    return { id: session.control.sessionId, name: session.tab.name, protocol: session.input.win32,
      output: session.terminal.buffer.active.getLine(0).translateToString(true) };
  });
  expect(promoted).toEqual({ id: 'pty-1', name: 'Runner 1', protocol: true, output: 'pty-1: 안녕 🌍' });
  await page.evaluate(() => {
    const container = document.createElement('div');
    container.id = 'promoted-terminal';
    container.style.cssText = 'position:fixed;inset:80px 20px 20px;z-index:10';
    document.body.appendChild(container);
    window.__detachPromoted = window.__promoted.attach(container, 'light');
  });
  await expect(page.locator('#promoted-terminal .xterm-rows')).toContainText('pty-1: 안녕 🌍');
  expect(await page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  await page.evaluate(() => { window.__detachPromoted(); return window.__spares.dispose(); });
});

async function spareOwner(page) {
  await page.goto('/');
  await page.evaluate(async () => {
    const { RunnerSessions } = await import('/src/hub/RunnerSessions.ts');
    window.__spares = new RunnerSessions();
    const { HubLog } = await import('/src/hub/HubLog.ts');
    const { createHubLogCapture } = await import('/src/hub/HubLogCapture.ts');
    window.__spareEvents = [];
    const log = new HubLog(30);
    log.record = async event => { window.__spareEvents.push(event); };
    window.__stopSpareCapture = createHubLogCapture(log)(window.__spares);
  });
}
async function prepareSpare(page, root = '/fixture/install') {
  await page.evaluate(async root => {
    const { resolveRunnerInstallation } = await import('/src/hub/runnerInstallation.ts');
    window.__spares.setInstallation(await resolveRunnerInstallation(root));
  }, root);
}

test('automatic names skip retained labels across modes and reset with a new Hub', async ({ page }) => {
  await transport(page); await spareOwner(page);
  const restored = [
    { id: '10000000-0000-4000-8000-000000000001', name: 'Runner 1', createdOrder: 80 },
    { id: '10000000-0000-4000-8000-000000000002', name: 'Custom', createdOrder: 90 },
  ];
  await page.evaluate(tabs => {
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1,
      tabs: tabs.map(tab => ({ ...tab, installationRoot: '/fixture/install', launchOnOpen: false })),
      presentation: { executedModes: ['issue-run'], order: [tabs[1].id, tabs[0].id],
        affinities: { [tabs[0].id]: 'issue-run' } },
    }));
  }, restored);
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const result = await page.evaluate(async ([first, second]) => {
    const owner = window.__spares;
    owner.get(second.id).rename('Runner 3');
    const fresh = owner.create('/fixture/install').session;
    const promoted = owner.allocate('/fixture/install').session;
    const tabs = owner.getSnapshot().map(({ id, name, createdOrder }) => ({ id, name, createdOrder }));
    const displayOrder = owner.navigation.project(owner.getSnapshot(), 'unified')[0].runners.map(tab => tab.id);
    owner.close(fresh.tab.id); owner.close(promoted.tab.id);
    const next = owner.create('/fixture/install').session;
    const nextName = next.tab.name;
    owner.close(next.tab.id);
    await owner.dispose();
    return { tabs, displayOrder, nextName };
  }, restored);
  expect(result.tabs).toEqual([
    restored[0], { ...restored[1], name: 'Runner 3' },
    { id: expect.any(String), name: 'Runner 2', createdOrder: 91 },
    { id: expect.any(String), name: 'Runner 4', createdOrder: 92 },
  ]);
  expect(result.displayOrder).toEqual([restored[1].id, restored[0].id, result.tabs[2].id, result.tabs[3].id]);
  expect(result.nextName).toBe('Runner 5');
  await spareOwner(page);
  const afterReload = await page.evaluate(async () => {
    const owner = window.__spares;
    const { session } = owner.create('/fixture/install');
    const name = session.tab.name;
    await owner.dispose();
    return name;
  });
  expect(afterReload).toBe('Runner 2');
});

test('spare promotion assigns workspace order and replenishes once while other sessions remain independent', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.evaluate(async () => {
    window.__visible = window.__spares.create('/fixture/install').session;
    const { RunnerSession } = await import('/src/hub/RunnerSessions.ts');
    window.__unrelated = new RunnerSession({ installationRoot: '/fixture/install' }, () => {});
    await window.__unrelated.open('/fixture/install');
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const first = await page.evaluate(() => {
    const { session } = window.__spares.allocate('/fixture/install');
    return { id: session.control.sessionId, order: session.tab.createdOrder, name: session.tab.name,
      remaining: window.__spares.poolSnapshot.state,
      identical: window.__spares.get(session.tab.id) === session, total: window.__nativeFixture.count() };
  });
  expect(first).toEqual({ id: 'pty-3', order: 2, name: 'Runner 2', remaining: 'unavailable', identical: true, total: 3 });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__spareEvents.filter(e => e.operation.startsWith('spare-'))
    .map(e => [e.operation, e.runner]))).toEqual([
    ['spare-prepared', ''], ['spare-promoted', 'Runner 2'], ['spare-prepared', ''],
  ]);
  await page.evaluate(() => { window.__spares.allocate('/fixture/install'); });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const state = await page.evaluate(async () => {
    const f = window.__nativeFixture, m = window.__spares;
    const result = { total: f.count(), ids: m.getSnapshot().map(v => m.get(v.id).control.sessionId),
      names: m.getSnapshot().map(v => v.name), saved: JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs.length };
    await m.dispose();
    result.closed = [...f.closed];
    result.unrelated = window.__unrelated.assignmentAvailable;
    await window.__unrelated.dispose();
    return result;
  });
  expect(state).toEqual({ total: 5, ids: ['pty-1', 'pty-3', 'pty-4'], names: ['Runner 1', 'Runner 2', 'Runner 3'],
    saved: 3, closed: expect.arrayContaining(['pty-1', 'pty-3', 'pty-4', 'pty-5']), unrelated: true });
  expect(state.closed).not.toContain('pty-2');
});

test('pool excludes closed idle Runners and permits direct allocation during replenishment', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page);
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(async () => {
    const owner = window.__spares;
    window.__closingTabs = [];
    for (let index = 0; index < 2; index++) {
      const { session, launched } = owner.create('/fixture/install');
      await launched;
      await session.control.fresh();
      await session.references.verifyAssignment();
      window.__closingTabs.push(session);
    }
  });
  await expect.poll(() => page.evaluate(() => window.__closingTabs.every(session => session.reusableIdle))).toBe(true);
  await page.evaluate(() => window.__closingTabs.forEach(session => window.__spares.close(session.view.id)));
  await expect.poll(() => page.evaluate(() => [...window.__nativeFixture.closed].sort())).toEqual(['pty-2', 'pty-3']);

  const last = await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const gate = new Promise(resolve => { window.__releaseBackground = resolve; });
    native.invoke = async (command, args) => {
      const id = await invoke(command, args);
      if (command === 'pty_open' && id === 'pty-4') await gate;
      return id;
    };
    return window.__spares.allocate('/fixture/install', Symbol()).session.control.sessionId;
  });
  expect(last).toBe('pty-1');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(4);
  const fallback = await page.evaluate(async () => {
    const { session, launched } = window.__spares.allocate('/fixture/install', Symbol());
    await launched;
    return session.control.sessionId;
  });
  expect(fallback).toBe('pty-5');
  await page.evaluate(() => window.__releaseBackground());
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(5);
  await page.evaluate(() => window.__spares.dispose());
});

test('closing an idle tab leaves automatic standby replenishment independent', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(async () => {
    const { session, launched } = window.__spares.create('/fixture/install');
    window.__closingTab = session;
    await launched; await session.control.fresh(); await session.references.verifyAssignment();
  });
  await expect.poll(() => page.evaluate(() => window.__closingTab.reusableIdle)).toBe(true);
  const promoted = await page.evaluate(() => {
    window.__spares.close(window.__closingTab.view.id);
    return window.__spares.allocate('/fixture/install').session.control.sessionId;
  });
  expect(promoted).toBe('pty-1');
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  expect(await page.evaluate(() => window.__spares.allocate('/fixture/install').session.control.sessionId)).toBe('pty-3');
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(4);
  await page.evaluate(() => window.__spares.dispose());
});

test('failed close retains the exact Runner for retry while standby remains assignable', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const closedTab = await page.evaluate(async () => {
    const owner = window.__spares, native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    const { session, launched } = owner.create('/fixture/install');
    await launched;
    const id = session.control.sessionId;
    native.invoke = (command, args) => command === 'pty_close' && args.id === id
      ? Promise.reject({ code: 'termination-failed', detail: 'fixture exact cleanup denied' }) : invoke(command, args);
    window.__allowTermination = () => { native.invoke = invoke; };
    window.__failedClose = session;
    owner.close(session.view.id);
    return session.view.id;
  });
  await expect.poll(() => page.evaluate(id => window.__spares.getFailure(id) === window.__failedClose, closedTab)).toBe(true);
  expect(await page.evaluate(() => window.__spares.allocate('/fixture/install').session.control.sessionId)).toBe('pty-1');
  await page.evaluate(id => {
    window.__allowTermination();
    window.__spares.retryFailure(id);
  }, closedTab);
  await expect.poll(() => page.evaluate(() => window.__spares.failures.length)).toBe(0);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
  await page.evaluate(() => window.__spares.dispose());
});

test('failed standby promotion terminates the acquired Runner', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true }); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const failure = await page.evaluate(() => {
    try {
      window.__spares.allocate({ location: '/fixture/install', eligible: session => {
        session.promote = () => { throw new Error('fixture promotion failed'); };
        return true;
      } });
    } catch (reason) { return String(reason); }
  });
  expect(failure).toContain('fixture promotion failed');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  expect(await page.evaluate(() => window.__spares.getSnapshot())).toEqual([]);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__spares.allocate('/fixture/install').session.control.sessionId)).toBe('pty-2');
  await page.evaluate(() => window.__spares.dispose());
});

test('pool retains a prepared process when provider matching or reservation refuses assignment', async ({ page }) => {
  await transport(page); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  const evidence = await page.evaluate(async () => {
    const owner = window.__spares, location = '/fixture/install';
    const other = owner.allocate({ location, provider: 'claude', token: Symbol() });
    await other.launched;
    const source = owner.pool.optionsSource, reserve = source.reserve;
    source.reserve = () => false;
    const refused = owner.allocate({ location, provider: 'codex', token: Symbol() });
    await refused.launched;
    source.reserve = reserve;
    const count = window.__nativeFixture.count();
    const matched = owner.allocate({ location, provider: 'codex', token: Symbol() });
    return { count, other: other.session.control.sessionId, refused: refused.session.control.sessionId,
      matched: matched.session.control.sessionId, reserved: matched.session.assignmentReserved };
  });
  expect(evidence).toEqual({ count: 3, other: 'pty-2', refused: 'pty-3', matched: 'pty-1', reserved: true });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(4);
  await page.evaluate(() => window.__spares.dispose());
});

for (const blocked of ['setup', 'foreground', 'authority', 'release', 'suspended', 'unsettled', 'settings']) {
  test(`pool withholds canonical ${blocked} readiness and recovers when eligible`, async ({ page }) => {
    await transport(page); await spareOwner(page);
    await page.clock.install();
    await page.evaluate(blocked => {
      const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
      native.invoke = async (command, args) => {
        const value = await invoke(command, args);
        if (command === 'pty_open' && value === 'pty-1') {
          const control = window.__nativeFixture.sessions.get(value).control, o = control.observation;
          if (blocked === 'setup') o.attention.account_setup_required = true;
          if (blocked === 'settings') o.selection.account = '';
          if (blocked === 'foreground') o.attention.foreground_interaction_active = true;
          if (blocked === 'authority') o.execution.owned_execution_alive = true;
          if (blocked === 'release') o.commands.find(c => c.text === '/target').enabled = false;
          if (blocked === 'suspended') o.attention.suspension_status = 'suspended';
          if (blocked === 'unsettled') control.results = [{ id: 1, command: '/model', state: 'outcome-unknown' }];
        }
        return value;
      };
    }, blocked);
    await prepareSpare(page);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(1);
    await page.clock.fastForward(41_000);
    await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
    expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(blocked === 'setup' ? [] : ['pty-1']);
    if (blocked === 'setup') {
      await page.evaluate(async () => {
        const fixture = window.__nativeFixture;
        fixture.sessions.get('pty-1').control.observation.attention.account_setup_required = false;
        await fixture.publish('pty-1', true);
      });
    } else await page.clock.fastForward(5000);
    await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(blocked === 'setup' ? 1 : 2);
    await page.evaluate(() => window.__spares.dispose());
  });
}

test('spare waits for authenticated observation and terminal protocol, drains queries, and rechecks freshness on promotion', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      const value = await invoke(command, args);
      if (command === 'pty_open') {
        const session = window.__nativeFixture.sessions.get(value);
        session.control.state = 'connecting';
        const receive = session.channel.onmessage;
        window.__receiveSpare = receive;
        session.channel.onmessage = event => {
          if (event.type === 'output') event = { ...event, bytes: [...new TextEncoder().encode('Runner ready is only terminal text\r\n')] };
          receive(event);
        };
      }
      return value;
    };
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('preparing');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.state = 'ready';
    await f.publish('pty-1');
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('preparing');
  await page.evaluate(() => {
    const session = window.__nativeFixture.sessions.get('pty-1');
    session.channel.onmessage = window.__receiveSpare;
  });
  // Send negotiated protocol through the original bridge, retaining the hidden terminal buffer.
  await page.evaluate(() => {
    const f = window.__nativeFixture, session = f.sessions.get('pty-1');
    session.channel.onmessage({ type: 'output', id: 'pty-1', sequence: ++session.sequence,
      bytes: [...new TextEncoder().encode('\x1b[?9001h\x1b[6n')] });
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.length)).toBeGreaterThan(0);
  await page.evaluate(async () => {
    const f = window.__nativeFixture, control = f.sessions.get('pty-1').control;
    control.unverified = true;
    await f.publish('pty-1');
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  expect(await page.evaluate(async () => {
    const fallback = window.__spares.allocate('/fixture/install');
    await fallback.launched;
    return fallback.session.control.sessionId;
  })).toBe('pty-2');
  await page.evaluate(async () => {
    const f = window.__nativeFixture;
    f.sessions.get('pty-1').control.unverified = false;
    await f.publish('pty-1');
  });
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__spareEvents.filter(e => e.operation.startsWith('spare-'))
    .map(e => e.operation))).toEqual(['spare-prepared']);
  const protocol = await page.evaluate(() => {
    const { session } = window.__spares.allocate('/fixture/install');
    return { id: session.control.sessionId, available: session.assignmentAvailable, win32: session.input.win32 };
  });
  expect(protocol).toEqual({ id: 'pty-1', available: true, win32: true });
  await page.evaluate(() => window.__spares.dispose());
});

test('pool retries launch, disconnection, timeout and exit after owned cleanup', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.clock.install();
  await page.evaluate(() => window.__nativeFixture.failNext());
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.clock.fastForward(5000);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-2').control.state = 'disconnected';
    await fixture.publish('pty-2');
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = async (command, args) => {
      const value = await invoke(command, args);
      if (command === 'pty_open' && value === 'pty-3') window.__nativeFixture.sessions.get(value).control.state = 'connecting';
      return value;
    };
  });
  await page.clock.fastForward(5000);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await page.clock.fastForward(25_000);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
  await page.clock.fastForward(16_000);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2', 'pty-3']);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await page.clock.fastForward(5000);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(() => window.__nativeFixture.exit('pty-4', 7, undefined, { settled: true }));
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  await page.clock.fastForward(5000);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(5);
  expect(await page.evaluate(() => window.__spareEvents.filter(e => e.operation === 'spare-failed').length)).toBe(4);
  await page.evaluate(() => window.__spares.dispose());
});

test('installation change and shutdown join late spare launches and discard stale results', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let release;
    window.__openGate = new Promise(resolve => { release = resolve; });
    window.__releaseOpen = release;
    native.invoke = async (command, args) => {
      if (command === 'pty_open' && !window.__heldOpen) {
        window.__heldOpen = true;
        const result = await invoke(command, args);
        await window.__openGate;
        return result;
      }
      return invoke(command, args);
    };
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => {
    window.__spares.setInstallation({ root: '/fixture/other', python: '/fixture/reverified-python' });
  });
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => window.__releaseOpen());
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let release;
    window.__secondGate = new Promise(resolve => { release = resolve; });
    window.__releaseSecond = release;
    native.invoke = async (command, args) => {
      if (command === 'pty_open') { const id = await invoke(command, args); await window.__secondGate; return id; }
      return invoke(command, args);
    };
    window.__spares.setInstallation({ root: '/fixture/install', python: '/fixture/third-python' });
  });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  await page.evaluate(() => { window.__disposing = window.__spares.dispose(); window.__releaseSecond(); });
  await page.evaluate(() => window.__disposing);
  expect(await page.evaluate(() => ({ state: window.__spares.poolSnapshot.state,
    count: window.__nativeFixture.count(), closed: window.__nativeFixture.closed, tabs: window.__spares.getSnapshot().length })))
    .toEqual({ state: 'disposed', count: 3, closed: ['pty-1', 'pty-2', 'pty-3'], tabs: 0 });
});

test('pool waits for installation re-verification after an actionable launch failure', async ({ page }) => {
  await transport(page); await spareOwner(page); await page.clock.install();
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.__invalidOpens = 0;
    native.invoke = (command, args) => {
      if (command !== 'pty_open') return invoke(command, args);
      window.__invalidOpens++;
      return Promise.reject({ code: 'invalid-installation', detail: 'fixture managed installation changed' });
    };
    window.__restoreLaunch = () => { native.invoke = invoke; };
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => JSON.stringify(window.__spares.poolSnapshot.detail)))
    .toContain('invalid-installation');
  await page.clock.fastForward(60_000);
  expect(await page.evaluate(() => window.__invalidOpens)).toBe(1);
  await page.evaluate(() => window.__restoreLaunch());
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => window.__spares.dispose());
});

test('invalid saved installation blocks restart prewarming until the user verifies a correction', async ({ page }) => {
  await transport(page);
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.installation', '/missing'));
  await page.goto('/');
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('native bootstrap');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(0);
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('runner_location_read'))).toBe('/fixture/install');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
});

test('spare cleanup failure prevents competing launches and remains observable on shutdown', async ({ page }) => {
  await transport(page); await spareOwner(page); await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    native.invoke = (command, args) => command === 'pty_close'
      ? Promise.reject(new Error('fixture teardown denied')) : invoke(command, args);
    window.__spares.setInstallation(null);
  });
  await expect.poll(() => page.evaluate(() => JSON.stringify(window.__spares.poolSnapshot.detail))).toContain('fixture teardown denied');
  expect(await page.evaluate(() => JSON.stringify(window.__spares.poolSnapshot.detail))).toContain('spare.cleanupFailed');
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  expect(await page.evaluate(async () => {
    try { await window.__spares.dispose(); return ''; } catch (reason) { return reason.message; }
  })).toContain('fixture teardown denied');
});

test('spare startup deadline refuses late PTY completion and joins it before replacement', async ({ page }) => {
  await transport(page); await spareOwner(page);
  await page.clock.install();
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    let release, held = false;
    const gate = new Promise(resolve => { release = resolve; });
    window.__releaseStartup = release;
    native.invoke = async (command, args) => {
      if (command === 'pty_open' && !held) {
        held = true;
        const id = await invoke(command, args);
        await gate;
        return id;
      }
      return invoke(command, args);
    };
  });
  await prepareSpare(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.clock.fastForward(41000);
  expect(await page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('unavailable');
  await page.evaluate(() => window.__spares.setInstallation({ root: '/fixture/other', python: '/fixture/python' }));
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  await page.evaluate(() => window.__releaseStartup());
  await page.clock.resume();
  await expect.poll(() => page.evaluate(() => window.__spares.poolSnapshot.state)).toBe('ready');
  expect(await page.evaluate(() => ({ count: window.__nativeFixture.count(), closed: window.__nativeFixture.closed,
    tabs: window.__spares.getSnapshot().length, root: window.__spares.poolSnapshot.installation.root })))
    .toEqual({ count: 2, closed: ['pty-1'], tabs: 0, root: '/fixture/other' });
  await page.evaluate(() => window.__spares.dispose());
});

async function configure(page) {
  await page.goto('/');
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'New Runner', exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
}

test('opens Work History from Work by click and keyboard in both menu layouts', async ({ page }) => {
  await transport(page);
  await configure(page);
  await page.evaluate(() => {
    const native = window.__TAURI_INTERNALS__, invoke = native.invoke;
    window.workloadOpens = [];
    native.invoke = (command, args) => {
      if (command !== 'workload_management_open') return invoke(command, args);
      window.workloadOpens.push(args);
      return window.workloadOpens.length === 3 ? Promise.reject('Management window unavailable') : Promise.resolve();
    };
  });
  const work = page.getByRole('button', { name: 'Work', exact: true });
  const panel = page.locator('#application-menu-panel');
  const history = panel.getByRole('menuitem', { name: 'Work History' });
  await page.locator('[data-menu-trigger="runner"]').click();
  await work.hover();
  const entries = panel.getByRole('menuitem');
  await expect(entries).toHaveCount(2);
  await expect(entries.nth(0)).toHaveAccessibleName('Notifications');
  await expect(entries.nth(1)).toHaveAccessibleName('Work History');
  expect(await page.evaluate(() => window.workloadOpens)).toEqual([]);
  await history.click();
  await expect(panel).toHaveCount(0);
  await expect(work).toBeFocused();
  await work.press('ArrowDown');
  await page.keyboard.press('End');
  await expect(history).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(work).toBeFocused();
  await page.setViewportSize({ width: 440, height: 740 });
  const compact = page.locator('[data-menu-trigger="compact"]');
  await compact.click();
  await panel.getByRole('menuitem', { name: 'Work', exact: true }).press('ArrowRight');
  await history.press('Space');
  await expect(compact).toBeFocused();
  await expect(page.locator('.application-menu [role="alert"]')).toHaveText('Management window unavailable');
  expect(await page.evaluate(() => window.workloadOpens.map(args => Object.keys(args).sort())))
    .toEqual(Array.from({ length: 3 }, () => ['appearance', 'root']));
});

function generatedFixture() {
  // Synthetic PNG and delivery boundary; never genuine Codex generation evidence.
  const png = PNG.sync.write({ width: 2, height: 1, data: Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]) });
  const image = { sourceSequence: 1, outputIndex: 0, source: 'codex.imageGeneration', mimeType: 'image/png',
    byteLength: png.length, sha256: createHash('sha256').update(png).digest('hex'), width: 2, height: 1 };
  return { generatedImages: [image, { ...image, sourceSequence: 2 }], generatedPng: [...png] };
}

test('live Hub language and theme preserve Runner output, ownership, settings, controls and references', async ({ page }, testInfo) => {
  await transport(page, undefined, { clipboard: true, auto: true, ...generatedFixture() });
  await configure(page); await create(page);
  const id = await page.locator('.runner-row').first().getAttribute('data-runner-id');
  const target = await quickField(page, 'Project / Target').textContent();
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('draft /status 그대로');
  await drop(page, ['/fixture/image.png']);
  await expect(page.getByRole('button', { name: 'Open attachment image.png', exact: true })).toBeVisible();
  await expect(page.locator('.generated-images summary')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Verified generated image', exact: true })).toBeVisible();
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await expect(quickField(page, '프로젝트 / 대상')).toHaveText(target);
  await expect(page.getByRole('textbox', { name: 'Runner 지시문', exact: true })).toHaveValue('draft /status 그대로');
  await expect(page.getByRole('button', { name: '첨부 파일 image.png 열기', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: '검증된 생성 이미지', exact: true })).toBeVisible();
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await expect(page.locator('.xterm-scrollable-element')).toHaveCSS('background-color', 'rgb(17, 18, 20)');
  await expect(page.locator('.xterm-rows')).toContainText('pty-1: 안녕 🌍');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  expect(await page.locator('.runner-row').first().getAttribute('data-runner-id')).toBe(id);
  await testInfo.attach('live-runner-korean-black', { body: await page.screenshot(), contentType: 'image/png' });
});


test('Single Entry persists allocation choices independently of instructions', async ({ page }) => {
  await transport(page, undefined, { work: true, auto: true, quick: true });
  await configure(page);
  const mode = quickField(page, 'Run Mode');
  const provider = quickField(page, 'Provider');
  await provider.click();
  await expect(quickMenu(page).locator('.quick-heading')).toHaveText('Provider');
  await chooseQuick(page, 'Provider', 'Codex');
  await mode.click();
  await expect(quickMenu(page).locator('.quick-heading')).toHaveText('Run Mode');
  await chooseQuick(page, 'Run Mode', 'Task Run');
  const editor = page.locator('textarea[data-instruction]');
  await editor.fill('private instruction never saved');
  await page.reload();
  await expect(mode).toHaveText('Task Run');
  await expect(provider).toHaveText('Codex');
  await expect(editor).toHaveValue('');
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.preferences.v1'))).not.toContain('private instruction');
});

test('Runner observations do not become Hub defaults and raw native errors retain their diagnostic language', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.preferences.v1'))).toBeNull();
  await chooseAppPreference(page, 'settings', 'language', 'ko');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.preferences.v1')).singleEntry)).toEqual({});
  await openAppEntry(page, 'runner', 'installation');
  await page.getByRole('textbox', { name: 'AgentRunner 위치', exact: true }).fill('/missing');
  await page.getByRole('button', { name: '설치 검증', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Runner managed Python is missing. Run native bootstrap.');
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
});

test('generated image partial collection keeps an automatic preview and independent warning', async ({ page }, info) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  const image = page.getByRole('img', { name: 'Verified generated image', exact: true });
  await expect(image).toBeVisible();
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).focus();
  const original = await image.getAttribute('src');
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').imageWarning = {
    state: 'incomplete', detail: 'GENERATED_IMAGE_RESOLVER_UNAVAILABLE: Request native inline PNG output.' }; });
  await page.getByRole('button', { name: 'Refresh images', exact: true }).click();
  await expect(image).toBeVisible();
  await expect(image).not.toHaveAttribute('src', original);
  await expect(page.locator('.generated-images')).toHaveAttribute('data-incomplete', 'true');
  await expect(page.locator('.generated-image-warning')).toContainText('GENERATED_IMAGE_RESOLVER_UNAVAILABLE');
  await expect(page.locator('.generated-images')).toContainText('Verified PNG');
  await page.getByRole('button', { name: 'Enlarge generated image', exact: true }).click();
  await expect(page.locator('.generated-image-dialog')).toBeVisible();
  await page.keyboard.press('Escape'); await expect(page.locator('.generated-image-dialog')).not.toBeVisible();
  await info.attach('partial-image-collection', { body: await page.screenshot(), contentType: 'image/png' });
});

test('generated image discovery reveals new output without moving input focus or terminal scrollback', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  const image = page.getByRole('img', { name: 'Verified generated image', exact: true });
  await expect(image).toBeVisible(); const original = await image.getAttribute('src');
  const input = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
  await input.fill('keep this draft'); await input.focus();
  await page.evaluate(() => {
    const fixture = window.__nativeFixture, session = fixture.sessions.get('pty-1');
    fixture.emit('pty-1', Array.from({ length: 90 }, (_, n) => `history ${n}\r\n`).join(''));
    session.images.push({ ...session.images[0], imageId: 'f'.repeat(32), sourceSequence: 90 });
  });
  await expect(page.getByRole('combobox', { name: 'Select generated image' })).toHaveValue('f'.repeat(32), { timeout: 20000 });
  await expect(image).toBeVisible(); await expect(image).not.toHaveAttribute('src', original);
  await expect(input).toBeFocused(); await expect(input).toHaveValue('keep this draft');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.locator('.xterm-screen').innerText()).toContain('history 89');
});

test('generated image incomplete empty collection and failed verification remain distinct', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await expect(page.locator('.generated-image-preview img')).toBeVisible();
  await page.evaluate(() => { const session = window.__nativeFixture.sessions.get('pty-1');
    session.images = []; session.imageWarning = { state: 'incomplete', detail: 'GENERATED_IMAGE_CONTRACT_INVALID: Regenerate inline PNG.' }; });
  await page.getByRole('button', { name: 'Refresh images', exact: true }).click();
  await expect(page.locator('.generated-images')).toHaveAttribute('data-state', 'unavailable');
  await expect(page.locator('.generated-image-warning')).toContainText('GENERATED_IMAGE_CONTRACT_INVALID');
  await expect(page.locator('.generated-image-preview')).toHaveCount(0);
  await page.evaluate(() => { const session = window.__nativeFixture.sessions.get('pty-1');
    session.imageFailure = { state: 'failed', detail: 'Image length or SHA-256 verification failed' }; });
  await page.getByRole('button', { name: 'Refresh images', exact: true }).click();
  await expect(page.locator('.generated-images')).toHaveAttribute('data-state', 'failed');
  await expect(page.locator('.generated-images')).toContainText('SHA-256 verification failed');
  await expect(page.locator('.generated-image-preview')).toHaveCount(0);
});

test('generated image reads retain their original owner across asynchronous tab switches', async ({ page }) => {
  await transport(page, undefined, { ...generatedFixture(), pauseFirstImage: true }); await configure(page); await create(page);
  await expect(page.locator('.generated-images')).toHaveAttribute('data-state', 'loading');
  const firstId = await page.getByRole('combobox', { name: 'Select generated image' }).inputValue();
  await create(page); const image = page.getByRole('img', { name: 'Verified generated image', exact: true });
  await expect(image).toBeVisible(); const secondUrl = await image.getAttribute('src');
  await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').releaseImage());
  await expect(image).toHaveAttribute('src', secondUrl);
  expect(await page.getByRole('combobox', { name: 'Select generated image' }).inputValue()).not.toBe(firstId);
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await expect(page.locator('.generated-images summary')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Select generated image' })).toHaveValue(firstId);
  await expect(image).toBeVisible(); await expect(image).not.toHaveAttribute('src', secondUrl);
});

test('generated image resources revoke on selection and owned exit without affecting another live Runner', async ({ page }) => {
  await page.addInitScript(() => { const original = URL.revokeObjectURL.bind(URL); window.__revokedImages = [];
    URL.revokeObjectURL = url => { window.__revokedImages.push(url); original(url); }; });
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  const image = page.getByRole('img', { name: 'Verified generated image', exact: true }); await expect(image).toBeVisible();
  const original = await image.getAttribute('src');
  await page.getByRole('combobox', { name: 'Select generated image' }).selectOption({ index: 1 }); await expect(image).toBeVisible();
  await expect.poll(() => page.evaluate(url => window.__revokedImages.includes(url), original)).toBe(true);
  const first = await image.getAttribute('src'); await create(page); await expect(image).toBeVisible();
  const second = await image.getAttribute('src'); await page.evaluate(() => window.__nativeFixture.exit('pty-1'));
  await expect.poll(() => page.evaluate(url => window.__revokedImages.includes(url), first)).toBe(true);
  expect(await page.evaluate(url => window.__revokedImages.includes(url), second)).toBe(false);
  await expect(image).toHaveAttribute('src', second);
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-2').control.generatedImagesSupported = false; });
  await expect(page.locator('.generated-images')).toHaveAttribute('data-state', 'unsupported');
  await expect.poll(() => page.evaluate(url => window.__revokedImages.includes(url), second)).toBe(true);
});

test('generated image states reject unavailable sources and discard late reads after Runner exit', async ({ page }) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  await expect(page.getByRole('img', { name: 'Verified generated image', exact: true })).toBeVisible();
  await page.evaluate(() => { const a = window.__nativeFixture.sessions.get('pty-1');
    a.imageFailure = { state: 'unavailable', detail: 'Fixture image expired' }; });
  await page.getByRole('button', { name: 'Refresh images' }).click();
  await expect(page.locator('.generated-images')).toHaveAttribute('data-state', 'unavailable');
  await expect(page.locator('.generated-image-preview')).toHaveCount(0);
  await page.evaluate(() => { const a = window.__nativeFixture.sessions.get('pty-1'); a.imageFailure = undefined; a.images = []; });
  await page.getByRole('button', { name: 'Refresh images' }).click();
  await expect(page.locator('.generated-images')).toHaveAttribute('data-state', 'empty');
  await create(page); await expect(page.getByRole('img', { name: 'Verified generated image', exact: true })).toBeVisible();
  await page.evaluate(() => { const a = window.__nativeFixture.sessions.get('pty-2');
    a.imageReadGate = new Promise(resolve => { a.releaseImage = resolve; }); });
  await page.getByRole('button', { name: 'Refresh images' }).click();
  await expect(page.locator('.generated-images')).toHaveAttribute('data-state', 'loading');
  await page.evaluate(() => { window.__nativeFixture.exit('pty-2'); window.__nativeFixture.sessions.get('pty-2').releaseImage(); });
  await expect(page.locator('.generated-images')).toHaveAttribute('data-state', 'unavailable');
  await expect(page.locator('.generated-image-preview')).toHaveCount(0);
  const stored = await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'));
  expect(stored).not.toMatch(/sha256|imageId|blob:|data:image|generatedImages/);
});

test('generated image previews render verified delivery, select, enlarge, refresh and isolate tabs', async ({ page }, testInfo) => {
  await transport(page, undefined, generatedFixture()); await configure(page); await create(page);
  const image = page.getByRole('img', { name: 'Verified generated image', exact: true });
  await expect(image).toBeVisible();
  expect(await image.evaluate(element => element.naturalWidth)).toBe(2);
  const firstUrl = await image.getAttribute('src');
  await page.getByRole('button', { name: 'Enlarge generated image' }).click();
  await expect(page.getByRole('dialog', { name: 'Image preview', exact: true })).toBeVisible();
  await expect(page.locator('.focused-viewer[open] header, .focused-viewer[open] button')).toHaveCount(0);
  await imageGestures(page, expect, 2);
  await page.getByRole('combobox', { name: 'Select generated image' }).selectOption({ index: 1 });
  await expect(image).toBeVisible(); await expect(image).not.toHaveAttribute('src', firstUrl);
  await create(page); await expect(image).toBeVisible(); const secondUrl = await image.getAttribute('src');
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await expect(page.locator('.generated-images summary')).toHaveCount(0);
  await expect(image).toBeVisible(); await expect(image).not.toHaveAttribute('src', secondUrl);
  await page.getByRole('button', { name: 'Refresh images' }).click(); await expect(image).toBeVisible();
  expect(await page.locator('.terminal-host').evaluate(element => !!element.querySelector('.xterm'))).toBe(true);
  await testInfo.attach('synthetic-generated-image-preview', { body: await page.screenshot(), contentType: 'image/png' });
});






async function activePty(page) {
  const rows = page.locator('.xterm-rows');
  await expect(rows).toContainText(/pty-\d+:/);
  return (await rows.textContent()).match(/pty-\d+(?=:)/)[0];
}

async function create(page) {
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await expect(page.locator('.runner-terminal')).toBeVisible();
  await expect(page.locator('.terminal-host .xterm-screen')).toBeAttached();
  await expect(page.locator('textarea[data-instruction]')).toBeEnabled();
}
async function foreground(page, id, active) {
  await page.evaluate(({ id, active }) => {
    window.__nativeFixture.sessions.get(id).control.observation.attention.foreground_interaction_active = active;
  }, { id, active });
  await page.waitForFunction(({ id, active }) => JSON.parse(window.__nativeFixture.observed.get(id))
    .observation.attention.foreground_interaction_active === active, { id, active });
  await page.waitForTimeout(600);
}
async function createWork(page) {
  await create(page);
  await quickField(page, 'Run Mode').focus();
  await chooseQuick(page, 'Run Mode', 'Task Run');
}
async function createPrepared(page) {
  const prepared = () => page.evaluate(() => {
    const f = window.__nativeFixture, id = `pty-${f.count()}`;
    return f.observed.has(id) && f.acknowledgements.some(ack => ack.id === id);
  });
  await expect.poll(prepared).toBe(true);
  await create(page);
  await expect.poll(prepared).toBe(true);
}








test('unsupported foreground blocks composer replies and preserves the draft without PTY input', async ({ page }) => {
  await transport(page, undefined, { auto: true }); await configure(page); await create(page);
  await page.getByLabel('Runner instructions', { exact: true }).fill('One uncertain ordinary delivery');
  await foreground(page, 'pty-1', true);
  await expect(page.getByLabel('Runner interaction', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Runner instructions', { exact: true })).toHaveValue('One uncertain ordinary delivery');
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toHaveLength(0);
});




function records(writes, id) {
  const text = writes.filter(write => write.id === id).map(write => String.fromCharCode(...write.bytes)).join('');
  return [...text.matchAll(/\x1b\[(\d+);(\d+);(\d+);([01]);(\d+);(\d+)_/g)]
    .map(match => ({ vk: +match[1], char: +match[3], down: match[4] === '1', modifiers: +match[5] }));
}

test('workspace restores five stable tabs without replaying input or commands', async ({ page }) => {
  await transport(page); await configure(page);
  for (let index = 0; index < 5; index++) await create(page);
  await tabAction(page.locator('.runner-row').filter({ has: page.getByText('Runner 2', { exact: true }) }), 'rename');
  await page.getByRole('textbox', { name: 'Runner name', exact: true }).fill('Durable 이름');
  await page.getByRole('textbox', { name: 'Runner name', exact: true }).press('Enter');
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('must never replay');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
  expect(saved.tabs).toHaveLength(5);
  expect(saved.tabs[1].name).toBe('Durable 이름');
  expect(saved.tabs[1].lastVerified.target.owner).toBe('Project');
  expect(JSON.stringify(saved)).not.toContain('must never replay');
  for (let reopening = 0; reopening < 2; reopening++) {
    await page.reload();
    await expect(page.locator('.runner-row')).toHaveCount(5);
    await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(6);
    expect(await page.locator('.runner-row').evaluateAll(rows => rows.map(row => row.dataset.runnerId)))
      .toEqual(saved.tabs.map(tab => tab.id));
    await page.locator('.runner-row').nth(1).locator('.nav-row').click();
    await expect(page.locator('.runner-row .nav-row[aria-current="page"]')).toContainText('Durable 이름');
    await expect(page.locator('.runner-recovery')).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toHaveValue('');
    expect(await page.evaluate(() => [window.__nativeFixture.writes, window.__nativeFixture.commands])).toEqual([[], []]);
  }
});

for (const target of [
  { binding_state: 'bound', owner: 'Project', project: 'Fresh B' },
  { binding_state: 'unbound', owner: '', project: '' },
]) {
  test(`workspace retains historical A across fresh ${target.project || 'unbound'} observations and settings changes`, async ({ page }) => {
    await transport(page, target); await configure(page); await create(page);
    const historical = { target: { binding_state: 'bound', owner: 'Project', project: 'Historical A' },
      runMode: 'issue-run', workflowKind: 'IssueRun' };
    await page.evaluate(context => {
      const observation = window.__nativeFixture.sessions.get('pty-1').control.observation;
      observation.target = context.target; observation.run_mode = context.runMode;
      observation.execution.workflow_kind = context.workflowKind;
    }, historical);
    const verified = () => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].lastVerified);
    await expect.poll(verified).toEqual(historical);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
    expect(saved.tabs[0].lastVerified).toEqual(historical);
    expect(saved.tabs[0].recoveryHint).toBeUndefined();
    for (let reopening = 0; reopening < 3; reopening++) {
      await page.reload();
      await expect(page.locator('.runner-row')).toHaveCount(1);
      await page.locator('.runner-row .nav-row').click();
      await expect.poll(verified).toEqual({ target, runMode: 'task-run', workflowKind: '' });
      const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
      expect(persisted.tabs[0].id).toBe(saved.tabs[0].id);
      expect(persisted.tabs[0].createdOrder).toBe(saved.tabs[0].createdOrder);
      expect(persisted.tabs[0].lastVerified).toEqual({ target, runMode: 'task-run', workflowKind: '' });
      await expect(page.locator('.runner-recovery')).toHaveCount(0);
      expect(persisted.tabs[0].recoveryHint).toEqual(historical);
      await expect(page.locator('.task-panel .terminal-observation')).toHaveCount(0);
      expect(await page.evaluate(() => [window.__nativeFixture.writes, window.__nativeFixture.commands])).toEqual([[], []]);
      if (reopening === 0) {
        // This observation fixture has no work/configuration capability; simulate a fresh settings change.
        await page.evaluate(() => {
          const control = window.__nativeFixture.sessions.get('pty-1').control;
          control.observation.target = { binding_state: 'bound', owner: 'Project', project: 'Changed C' };
          control.observation.run_mode = 'direct-run';
          control.results = [{ id: 1, command: '/target', state: 'accepted', changed: true }];
          control.observation.commands.push({ id: 'recover', text: '/recover', aliases: [], parent_id: null,
            visible: true, enabled: true, disabled_reason: '', description: 'Discover work', children: [] });
        });
        await expect.poll(verified).toEqual({ target: { binding_state: 'bound', owner: 'Project', project: 'Changed C' },
          runMode: 'direct-run', workflowKind: '' });
        await expect(page.getByRole('button', { name: 'Recover earlier work', exact: true })).toHaveCount(0);
        const changed = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0]);
        expect(changed.lastVerified.target.project).toBe('Changed C');
        expect(changed.lastVerified.runMode).toBe('direct-run');
        expect(changed.recoveryHint).toEqual(historical);
      }
    }
  });
}

test('workspace isolates malformed records, duplicate identities and launch failures', async ({ page }) => {
  await transport(page);
  await page.addInitScript(() => {
    localStorage.setItem('agent-runner-hub.installation', '/fixture/install');
    const tab = (index, root = '/fixture/install') => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      name: `Saved ${index}`, createdOrder: index, installationRoot: root, launchOnOpen: true });
    localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1,
      tabs: [tab(3), tab(1), tab(1), { ...tab(9), id: 'bad' }, tab(2, '/missing'),
        { ...tab(8), createdOrder: 3 }, { ...tab(4), installationRoot: 'relative' },
        { ...tab(5), recoveryHint: { target: null } }] }));
    window.__nativeFixture.failNext();
  });
  await page.goto('/');
  await expect(page.locator('.runner-row')).toHaveCount(3);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(4);
  expect(await page.locator('.runner-row .runner-name').allTextContents()).toEqual(['Saved 1', 'Saved 2', 'Saved 3']);
  await page.locator('.runner-row').nth(0).locator('.nav-row').click();
  await expect(page.getByRole('alert').filter({ hasText: 'fixture process launch failed' })).toBeVisible();
  await page.locator('.runner-row').nth(1).locator('.nav-row').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Wrong configured installation' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Runner interaction', exact: true })).toHaveCount(0);
  await expect(page.locator('.runner-recovery')).toHaveCount(0);
  await page.locator('.runner-row').nth(2).locator('.nav-row').click();
  await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'invalid or duplicate' })).toBeVisible();
});

for (const raw of ['{"version":1,"tabs":[', '{"version":99,"tabs":[]}']) {
  test(`workspace retains unreadable or unsupported data: ${raw}`, async ({ page }) => {
    await transport(page);
    await page.addInitScript(raw => localStorage.setItem('agent-runner-hub.workspace.v1', raw), raw);
    await configure(page);
    await expect(page.getByRole('alert').filter({ hasText: 'Workspace restoration unavailable' })).toBeVisible();
    expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'))).toBe(raw);
  });
}

test('workspace retains the last atomic commit when storage rejects a write', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await page.reload();
  await page.locator('.runner-row .nav-row').click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))
    .tabs[0].lastVerified?.target.project)).toBe('pty-1');
  const before = await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'));
  expect(JSON.parse(before).tabs[0].recoveryHint.target.project).toBe('pty-1');
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'agent-runner-hub.workspace.v1') throw new Error('fixture storage interrupted');
      original.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: 'Rename Runner 1', exact: true }).click();
  await page.getByRole('textbox', { name: 'Runner name', exact: true }).fill('Uncommitted');
  await page.getByRole('textbox', { name: 'Runner name', exact: true }).press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Workspace save failed' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'))).toBe(before);
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-recovery')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')).tabs[0].name)).toBe('Runner 1');
});


test('workspace keeps ended tabs dormant and strips untrusted replay fields', async ({ page }) => {
  await transport(page);
  await page.addInitScript(() => localStorage.setItem('agent-runner-hub.workspace.v1', JSON.stringify({ version: 1,
    tabs: [{ id: '10000000-0000-4000-8000-000000000001', name: 'Ended', createdOrder: 4,
      installationRoot: '/fixture/install', launchOnOpen: false,
      recoveryHint: { target: { binding_state: 'bound', owner: 'Project', project: 'Retained A', key: 'private' },
        runMode: 'task-run', workflowKind: 'TaskRun', instructions: 'never persist' },
      pid: 42, pty: 'old', key: 'secret', draft: 'replay', instruction: 'execute', sessionId: 'stale' }] })));
  await configure(page);
  await expect(page.locator('.runner-row')).toHaveCount(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(1);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1')));
  expect(Object.keys(stored.tabs[0]).sort()).toEqual(['createdOrder', 'id', 'installationRoot', 'launchOnOpen', 'name', 'recoveryHint']);
  expect(stored.tabs[0].recoveryHint).toEqual({ target: { binding_state: 'bound', owner: 'Project', project: 'Retained A' },
    runMode: 'task-run', workflowKind: 'TaskRun' });
  await page.locator('.runner-row .nav-row').click();
  await expect(page.locator('.runner-recovery')).toHaveCount(0);
  await expect(page.locator('.task-panel .terminal-observation')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Project / Target /target', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Recover earlier work', exact: true })).toHaveCount(0);
});

test('workspace drops an uncertain Single Entry submission on reopening', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await entry(page, '/status WG6 uncertain instruction');
  await page.evaluate(() => window.__nativeFixture.failWrite());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-log-records').filter({ hasText: 'actual=unknown' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('agent-runner-hub.workspace.v1'))).not.toContain('WG6 uncertain instruction');
  await page.reload();
  await expect(page.locator('.runner-row')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toHaveValue('');
  expect(await page.evaluate(() => [window.__nativeFixture.writes, window.__nativeFixture.commands])).toEqual([[], []]);
});

test('Single Entry creates when no eligible idle Runner exists', async ({ page }) => {
  await transport(page, undefined, { captureHubLog: true }); await configure(page); await create(page);
  await page.evaluate(async () => {
    const view = window.__nativeFixture.sessions.get('pty-1').control.observation;
    view.execution.owned_execution_alive = true;
    view.commands.find(command => command.text === '/target').enabled = false;
    await window.__nativeFixture.publish('pty-1');
  });
  await page.waitForFunction(() => {
    const f = window.__nativeFixture;
    return f.observed.get('pty-1') === JSON.stringify(f.sessions.get('pty-1').control);
  });
  await entry(page);
  await page.evaluate(() => window.__nativeFixture.readyNew());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  expect((await page.evaluate(() => window.__nativeFixture.commands)).map(w => w.id)).toEqual(['pty-2']);
});

for (const exclusion of ['suspended', 'disconnected', 'retained', 'unknown', 'foreground', 'confirmation', 'incomplete-evidence', 'unverified']) {
  test(`Single Entry excludes ${exclusion} Runner`, async ({ page }) => {
    await transport(page, undefined, { captureHubLog: true }); await configure(page); await create(page); await create(page);
    await page.evaluate(async kind => {
      const c = window.__nativeFixture.sessions.get('pty-1').control;
      if (kind === 'suspended') c.observation.attention.suspension_status = 'active';
      if (kind === 'disconnected') c.state = 'disconnected';
      if (kind === 'retained') c.observation.commands.find(c => c.text === '/target').enabled = false;
      if (kind === 'unknown') c.results = [{ id: 1, command: '/model', state: 'outcome-unknown' }];
      if (kind === 'foreground') c.observation.attention.foreground_interaction_active = true;
      if (kind === 'confirmation') c.observation.attention.restart_confirmation_required = true;
      if (kind === 'incomplete-evidence') c.observation = null;
      if (kind === 'unverified') c.unverified = true;
      if (['suspended', 'foreground', 'confirmation'].includes(kind))
        c.observation.commands.find(command => command.text === '/files').enabled = false;
      await window.__nativeFixture.publish('pty-1');
    }, exclusion);
    await page.waitForFunction(() => {
      const f = window.__nativeFixture;
      return f.observed.get('pty-1') === JSON.stringify(f.sessions.get('pty-1').control);
    });
    if (['disconnected', 'unknown'].includes(exclusion)) {
      await page.locator('.runner-row').first().locator('.nav-row').click();
      await expect(page.locator('.task-panel .runner-controls')).toHaveCount(0);
    }
    await entry(page);
    await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
    expect((await page.evaluate(() => window.__nativeFixture.commands)).map(w => w.id)).toEqual(['pty-2']);
  });
}

test('Single Entry command uncertainty blocks replay or reassignment', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await entry(page); await page.evaluate(() => window.__nativeFixture.failWrite());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-log-records')).toContainText('actual=unknown');
  await page.keyboard.press('Control+End');
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toHaveValue('/status');
  await expect(page.locator('textarea[data-instruction]')).toBeDisabled();
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toHaveLength(0);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toHaveLength(1);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
});

test('Single Entry launch failure retains its draft without retry', async ({ page }) => {
  await transport(page); await configure(page);
  await page.getByRole('textbox', { name: 'Single Entry instructions' }).fill('/status');
  await page.evaluate(() => { window.__nativeFixture.sessions.get('pty-1').control.state = 'disconnected'; });
  await expect(page.getByRole('status').filter({ hasText: 'Spare unavailable:' })).toBeVisible();
  await page.evaluate(() => window.__nativeFixture.failNext());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.getByRole('status').filter({ hasText: 'fixture process launch failed' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions' })).toHaveValue('/status');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
});

test('Single Entry process exit during readiness leaves the instruction unsent', async ({ page }) => {
  await transport(page); await configure(page); await create(page); await entry(page);
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 7));
  await expect(page.getByRole('status').filter({ hasText: /Runner process exited|Instruction unsent/ })).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
});

test('Single Entry excludes delivered terminal input from explicit idle reuse', async ({ page }) => {
  await transport(page, undefined, { captureHubLog: true }); await configure(page); await create(page); await create(page); await entry(page);
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    const origin = fixture.sessions.get('pty-1').control;
    Object.assign(origin.results[0], { state: 'accepted', phase: 'completed' });
    origin.observation.commands.find(command => command.text === '/files').enabled = false;
    await fixture.publish('pty-1');
  });
  await page.getByRole('textbox', { name: 'Single Entry instructions' }).fill('/status');
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.map(w => w.id))).toEqual(['pty-1', 'pty-2']);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
});

test('Single Entry uses authenticated command control on VT terminals', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', '\x1b[?9001l\x1b[?2004l'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.filter(item => item.id === 'pty-1').length))
    .toBeGreaterThan(1);
  await entry(page, '/status');
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands))
    .toEqual([{ id: 'pty-1', command: '/status' }]);
  const writes = await page.evaluate(() => window.__nativeFixture.writes);
  expect(writes).toHaveLength(0);
});

test('Single Entry creates its first Runner and rapid concurrent calls deliver once', async ({ page }) => {
  await transport(page, undefined, { captureHubLog: true }); await configure(page);
  await page.evaluate(() => window.__nativeFixture.readyNew());
  await page.getByRole('textbox', { name: 'Single Entry instructions' }).fill('/status');
  await page.locator('textarea[data-instruction]').focus();
  await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toHaveLength(0);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toHaveLength(1);
});

test('terminal color, cursor, device and focus replies preserve idle input ownership', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', '\x1b]10;?\x07\x1b[5n\x1b[6n\x1b[c\x1b[?1004h'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.length)).toBeGreaterThan(0);
  await entry(page);
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(2);
  const writes = await page.evaluate(() => window.__nativeFixture.writes);
  expect(records(writes, 'pty-1')).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
});

test('blocked terminal typing leaves idle assignment available without user bytes', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await foreground(page, 'pty-1', true);
  await page.locator('.xterm-helper-textarea').press('x');
  await foreground(page, 'pty-1', false);
  await entry(page); await page.evaluate(() => window.__nativeFixture.readyNew());
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
  const writes = await page.evaluate(() => window.__nativeFixture.writes);
  expect(records(writes, 'pty-1').some(record => record.char === 47)).toBe(false);
  expect(writes).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
});

async function assignedEntry(page) {
  await expect(page.getByRole('main', { name: 'Runner workspace', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
}

async function entry(page, text = '/status') {
  await page.evaluate(() => { for (const { control } of window.__nativeFixture.sessions.values()) {
    const s = control.observation?.selection;
    if (!s) continue;
    s.next_model = s.model; s.next_reasoning_effort = s.reasoning_effort; s.next_service_tier = s.service_tier;
  } });
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await chooseAppPreference(page, 'runner', 'allocation', 'reuse-idle');
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Single Entry instructions', exact: true }).fill(text);
}


test('Single Entry skips a Runner with prepared references and verifies the chosen empty inventory', async ({ page }) => {
  await transport(page, undefined, { auto: true }); await configure(page); await create(page);
  await drop(page, ['/fixture/image.png']);
  await expect(page.getByRole('button', { name: 'Open attachment image.png' })).toBeVisible();
  await create(page); await entry(page);
  await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  expect(await page.evaluate(() => window.__nativeFixture.commands.map(item => item.id))).toEqual(['pty-2']);
  expect(await page.evaluate(() => window.__nativeFixture.observationReads)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.referenceRequests.filter(item => item.request.operation === 'references.list').map(item => item.id))).toEqual(['pty-2']);
  expect(await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').items.length)).toBe(0);
  await page.locator('.runner-row').filter({ hasText: 'Runner 1' }).locator('.nav-row').click();
  await expect(page.getByRole('button', { name: 'Open attachment image.png' })).toBeVisible();
});


test('Single Entry leaves an instruction unsent when a fresh inventory reveals terminal-prepared references', async ({ page }) => {
  await transport(page, undefined, {}); await configure(page); await create(page);
  await page.evaluate(() => window.__nativeFixture.sessions.get('pty-1').items.push({ reference_id: 'a'.repeat(32),
    display_index: 1, display_name: 'terminal-only.txt', kind: 'file', image_detail: null, media_kind: null }));
  await entry(page); await page.locator('textarea[data-instruction]').press('Enter');
  await assignedEntry(page);
  await expect(page.getByRole('status').filter({ hasText: 'Runner pending references are present or unverified' })).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toHaveValue('/status');
});

test('Single Entry reserves authenticated command admission once across tabs', async ({ page }, testInfo) => {
  await transport(page); await configure(page); await create(page); await create(page);
  await entry(page, '/status');
  await page.evaluate(() => window.__nativeFixture.pauseWrites());
  await page.locator('textarea[data-instruction]').focus();
  await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.length)).toBe(1);
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Single Entry', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toBeDisabled();
  await page.evaluate(() => window.__nativeFixture.resumeWrites());
  await expect(page.locator('.hub-activity')).toContainText('Command submitted through authenticated control');
  await expect(page.getByRole('textbox', { name: 'Single Entry instructions', exact: true })).toHaveValue('');
  const writes = await page.evaluate(() => window.__nativeFixture.writes);
  expect(writes).toHaveLength(0);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-1', command: '/status' }]);
  await testInfo.attach('single-entry-delivered', { body: await page.screenshot(), contentType: 'image/png' });
});

test('unsupported foreground replies stay blocked across tab switches', async ({ page }) => {
  await transport(page); await configure(page); await create(page); await create(page);
  await page.locator('.runner-row').first().locator('.nav-row').click();
  await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).fill('answer');
  await foreground(page, 'pty-1', true);
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toHaveValue('answer');
  expect(await page.evaluate(() => window.__nativeFixture.writes)).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([]);
  await page.locator('.runner-row').nth(1).locator('.nav-row').click();
  await expect(page.locator('.task-panel .command-button, .task-panel .shortcut-bar')).toHaveCount(0);
});

test('process exit retains final output without restoring command controls', async ({ page }) => {
  await transport(page); await configure(page); await create(page);
  await page.evaluate(() => {
    const n = window.__nativeFixture;
    n.emit('pty-1', '\r\nfinal output\r\n');
    n.exit('pty-1', 0, { ...n.sessions.get('pty-1').control, state: 'disconnected' });
  });
  const result = page.locator('.runner-output-result');
  await expect(result).toContainText('Runner exited normally.');
  await result.getByRole('button', { name: /^Dismiss message/ }).click();
  await expect(page.locator('.runner-output-diagnostics')).toHaveCount(0);
  await expect(page.locator('textarea[data-instruction]')).toBeDisabled();
  await expect(page.locator('.xterm-rows')).toContainText('final output');
  await expect(page.locator('.task-panel .command-button, .task-panel .shortcut-bar')).toHaveCount(0);
});



test('Runner Quick Settings expose localized fields', async ({ page }) => {
  await transport(page, undefined, { auto: true, work: true });
  await configure(page);
  await create(page);
  for (const [locale, field] of [['en', 'Model'], ['ko', '모델']]) {
    await chooseAppPreference(page, 'settings', 'language', locale);
    await page.keyboard.press('Escape');
    await expectQuickChoice(page, field, 'm0');
    await expect(page.locator('.task-panel')).toHaveCount(0);
  }
});
test('two terminal sessions survive keyed views and keep independent output, input, drafts and geometry', async ({ page }, testInfo) => {
  await transport(page); await configure(page); await create(page);
  expect((await page.locator('.terminal-host').boundingBox()).height).toBeGreaterThan(180);
  const first = page.locator('.runner-row').first();
  const firstId = await first.getAttribute('data-runner-id');
  await page.evaluate(() => { window.__firstTerminal = document.querySelector('.xterm'); });
  const composer = page.getByRole('textbox', { name: 'Runner instructions', exact: true });
  await composer.fill('first line\n안녕 🌍');
  await create(page);
  const secondId = await page.locator('.runner-row').last().getAttribute('data-runner-id');
  await expect(page.locator('.xterm-rows')).toContainText('pty-2: 안녕 🌍');
  await page.evaluate(() => window.__nativeFixture.emit('pty-2', '\x1b[6n'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.writes.some(write =>
    write.id === 'pty-2' && /^\x1b\[\d+;\d+R$/.test(String.fromCharCode(...write.bytes))))).toBe(true);
  await page.evaluate(() => window.__nativeFixture.emit('pty-1', '\r\ninactive output, Task complete is just terminal text\r\n'));
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.filter(value => value.id === 'pty-1').length)).toBeGreaterThan(1);
  for (let index = 0; index < 4; index++) {
    await page.locator(`[data-runner-id="${firstId}"] .nav-row`).click();
    await expect(page.locator('.xterm-rows')).toContainText('inactive output');
    await expect(composer).toHaveValue('first line\n안녕 🌍');
    expect(await page.evaluate(() => document.querySelector('.xterm') === window.__firstTerminal)).toBe(true);
    await page.locator(`[data-runner-id="${secondId}"] .nav-row`).click();
  }
  await page.locator(`[data-runner-id="${firstId}"] .nav-row`).click();
  await foreground(page, 'pty-1', true);
  await expect(composer).toBeDisabled();
  await page.locator(`[data-runner-id="${secondId}"] .nav-row`).click();
  await expect(composer).toBeEnabled();
  await page.locator(`[data-runner-id="${firstId}"] .nav-row`).click();
  await expect(composer).toHaveValue('first line\n안녕 🌍');
  await expect(composer).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeDisabled();
  await expect(composer).toHaveValue('first line\n안녕 🌍');
  const sent = records(await page.evaluate(() => window.__nativeFixture.writes), 'pty-1').filter(record => record.down);
  expect(sent).toEqual([]);
  await page.locator('.xterm-helper-textarea').press('Shift+Enter');
  const physical = records(await page.evaluate(() => window.__nativeFixture.writes), 'pty-1');
  expect(physical).toEqual([]);
  await chooseAppPreference(page, 'view', 'theme', 'black');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.resizes.length)).toBeGreaterThan(1);
  await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
  expect(await page.evaluate(() => window.__nativeFixture.count())).toBe(3);
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual([]);
  await testInfo.attach('persistent-black-terminal', { body: await page.screenshot(), contentType: 'image/png' });
  await tabAction(page.locator(`[data-runner-id="${firstId}"]`), 'close');
  await page.getByRole('dialog').locator('.tab-close-confirm').click();
  await expect(page.locator(`[data-runner-id="${firstId}"]`)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-1']);
  await page.locator(`[data-runner-id="${secondId}"] .nav-row`).click();
  await expect(composer).toBeEnabled();
  await composer.fill('/status'); await page.getByRole('textbox', { name: 'Runner instructions', exact: true }).press('Enter');
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.commands.length)).toBe(1);
  await expect(composer).toHaveValue('/status');
  await page.evaluate(() => {
    const result = window.__nativeFixture.sessions.get('pty-2').control.results[0];
    Object.assign(result, { state: 'accepted', phase: 'completed', ownerStatus: 'SUCCESS' });
  });
  await expect(composer).toHaveValue('');
  expect(records(await page.evaluate(() => window.__nativeFixture.writes), 'pty-2')).toEqual([]);
  expect(await page.evaluate(() => window.__nativeFixture.commands)).toEqual([{ id: 'pty-2', command: '/status' }]);
  await expect(page.getByRole('navigation').locator('.nav-row').first()).toHaveAccessibleName('Single Entry');
});

test('configuration failure, launch failure and unexpected exit stay local to their affected context', async ({ page }) => {
  await transport(page, undefined, { captureHubLog: true }); await page.goto('/');
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/missing');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('native bootstrap');
  await expect(page.getByRole('button', { name: 'New Runner', exact: true })).toBeDisabled();
  await expect(page.locator('.runner-row')).toHaveCount(0);
  await page.getByRole('textbox', { name: 'AgentRunner location', exact: true }).fill('/fixture/install');
  await page.getByRole('button', { name: 'Verify and Start', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__nativeFixture.acknowledgements.length)).toBeGreaterThan(0);
  await create(page);
  const firstId = await page.locator('.runner-row').first().getAttribute('data-runner-id');
  await page.evaluate(async () => {
    const fixture = window.__nativeFixture;
    fixture.sessions.get('pty-2').control.state = 'disconnected';
    await fixture.publish('pty-2');
    fixture.failNext();
  });
  await page.getByRole('button', { name: 'New Runner', exact: true }).click();
  await expect(page.locator('.runner-row').last().locator('.status-dot.failed')).toBeVisible();
  await expect(page.locator('.runner-output-diagnostic')).toContainText('fixture process launch failed');
  await page.locator(`[data-runner-id="${firstId}"] .nav-row`).click();
  await expect(page.locator('.terminal-host .xterm-screen')).toBeVisible();
  await page.evaluate(() => window.__nativeFixture.exit('pty-1', 23));
  await expect(page.locator('.runner-output-diagnostic')).toContainText('Runner exited with code 23.');
  await expect(page.getByRole('textbox', { name: 'Runner instructions', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => window.__nativeFixture.closed)).toEqual(['pty-2']);
});
