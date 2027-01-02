export function installRunnerTransport({ freshTarget, referenceOptions }, nativeBridge = false) {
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
    execution: { lifecycle_state: 'INTERACTIVE_READY', owned_execution_alive: false, workflow_kind: '',
      fresh_work_eligible: true, work_disposition: 'ready', work_blocker: '', work_blocking_reason: '', work_next_command: '' },
    attention: { foreground_interaction_active: false, restart_confirmation_required: false,
      termination_confirmation_active: false, account_setup_required: false,
      awaiting_user_command_reason: '', suspension_status: 'inactive', suspension_reason: '' },
    commands: ['/status', '/target', '/model', '/account', '/run-mode', '/files', '/resume'].map(text => ({
      id: text === '/resume' ? 'resume' : text, text, aliases: [], parent_id: null, visible: true, enabled: text !== '/resume',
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
  const topics = ['runner.observation.changed', 'work.changed', 'work.operation.changed', 'recovery.changed', 'generated_images.changed',
    'brief.changed', 'run.changed'];
  if (referenceOptions?.accountUsage) topics.push('account.usage.changed');
  const recoveryLifecycle = c => ({ reference: c.reference, run_mode: c.runMode, lifecycle_version: 1,
    authoritative: true, ownership: 'available', disposition: c.disposition,
    eligibility: c.ineligible ? 'ineligible' : 'eligible', ...c.lifecycle });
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
  const fixtureBridge = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback: handler => { callbacks.set(++callback, handler); return callback; },
    unregisterCallback: () => {},
    invoke: async (command, args) => {
      if (command === 'hub_attach') return { epoch: 1, sessions: [], edits: {} };
      if (['hub_checkpoint', 'hub_detach', 'pty_promote', 'pty_release'].includes(command)) return;
      if (command === 'video_export_exit') return true;
      if (command === 'video_editor' && args.action.kind === 'exports') return { jobs: [], revision: 0 };
      if (command === 'shutdown_hub') command = 'plugin:window|destroy';
      if (command === 'hub_instance_language') return;
      if (command === 'hub_process_update') return;
      if (command === 'external_work_observe') {
        if (referenceOptions?.observationFailure) throw new Error(referenceOptions.observationFailure);
        window.externalWorkUpdates = args.updates;
        return;
      }
      if (command === 'external_work_restart') return { requestId: 1, targets: [] };
      if (command === 'external_work_configure') {
        (window.externalWorkConfigurations ??= []).push(args);
        return;
      }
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
        if (command === 'external_work_settle' || command.startsWith('plugin:window|')) {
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
          presentationGeneration: opening,
          features: { generation: opening, results: [] },
          clipboardStaging: !!referenceOptions?.clipboard } });
        if (referenceOptions?.inputBeforeReady) {
          const session = sessions.get(id);
          session.inputReady = new Promise(resolve => { session.resolveInput = resolve; });
        }
        if (referenceOptions?.work) {
          const { WorkFixture } = await import('/tests/fixtures/work.ts');
          const fixture = new WorkFixture(id, opening);
          if (referenceOptions.languageFeatures) Object.assign(fixture.features, referenceOptions.languageFeatures);
          fixture.features.runnerRoot = args.request.runnerLocation;
          for (const project of referenceOptions.extraTargetProjects ?? []) {
            fixture.config.targets.push({ id: 'project:' + project, owner: 'Project', project });
          }
          if (referenceOptions.workOperations) {
            fixture.features.work.operations = [...referenceOptions.workOperations];
            if (referenceOptions.workOperations.includes('work.history')) fixture.features.work.history_version = 2;
          }
          fixture.mode = referenceOptions.workMode ?? 'started';
          for (const work of referenceOptions.workHistory ?? []) fixture.observations.set(work.observation_id, work);
          sessions.get(id).feature = fixture;
          sessions.get(id).control.features = fixture.features;
          fixture.changed = () => { void publish(id); };
          fixture.push = (work, change) => notify(id, 'work.changed', { work, change });
          if (referenceOptions.unboundIssue) fixture.config.current.target = '';
          const startup = referenceOptions.startupConfig?.[id];
          const modes = startup?.modes ?? referenceOptions.modes;
          if (modes) {
            const inspect = fixture.config.inspection.bind(fixture.config);
            fixture.config.inspection = (...args) => {
              const page = inspect(...args);
              page.options.run_modes = [...modes];
              return page;
            };
          }
          if (startup) {
            if (startup.extraAccount) fixture.config.accounts.push(typeof startup.extraAccount === 'string'
              ? { agent_id: 'codex', profile_name: startup.extraAccount } : startup.extraAccount);
            if (startup.provider) fixture.config.current.account = fixture.config.accounts.find(a => a.agent_id === startup.provider);
            if (startup.current) Object.assign(fixture.config.current, startup.current);
            for (const key of ['automatic_art_director', 'automatic_language_director']) {
              if (typeof startup.current?.[key] === 'boolean') fixture.config.availability[key] = startup.availability?.[key] ?? true;
            }
            if (startup.models) fixture.config.models = () => startup.models;
            if (startup.modelNames) {
              const models = fixture.config.models.bind(fixture.config);
              fixture.config.models = account => models(account).map(option => ({
                ...option, display_name: startup.modelNames[account.profile_name]?.[option.id],
              }));
            }
            if (startup.fault) fixture.config.fault = startup.fault;
            if (startup.holdOperation) fixture.config.holdOperation = startup.holdOperation;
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
          if (referenceOptions.latest) {
            fixture.features.sessionConfig.latest_model_selection = true;
            fixture.features.sessionConfig.latest_preference_restore = referenceOptions.latestRestore !== false;
            if (referenceOptions.lowOnly || sessionStorage.getItem('replacementCatalog')) {
              fixture.config.latestEfforts = ['low'];
              fixture.config.latestId = 'fixture-replacement';
            }
            fixture.features.sessionConfig.independent_quick_settings = true;
            const config = fixture.config, original = config.configuration.bind(config);
            config.configuration = () => ({ ...original(), setting_application: {
              provider: 'immediate', account: 'immediate', model: 'next_execution', reasoning_effort: 'next_execution',
              service_tier: 'next_execution', run_mode: 'immediate', root: 'immediate', target: 'immediate',
              ...config.inspection().setting_application,
            } });
          }
          if (referenceOptions.quick) fixture.features.sessionConfig.operations.push('session_config.providers', 'session_config.select_provider');
          if (referenceOptions.roles) {
            fixture.config.roles = referenceOptions.roles;
            for (const text of ['/subject', '/handoff']) sessions.get(id).control.observation.commands.push({
              id: text.slice(1), text, visible: true, enabled: true, aliases: [], children: [] });
          }
          if (referenceOptions.destinationCatalogs) {
            fixture.features.sessionConfig.operations.push('session_config.catalog');
            fixture.features.sessionConfig.destination_catalogs = referenceOptions.destinationCatalogs;
          }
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
          if (referenceOptions.specialistRecovery) {
            fixture.features.recovery.families.push('design-run', 'art-run');
            fixture.features.recovery.connected_run_modes.push('subagent-run', 'language-run', 'design-run', 'art-run');
            fixture.features.recovery.operations.push('recovery.adopt');
            fixture.features.interaction ??= { version: 1, operations: ['interaction.observe', 'interaction.respond'] };
          }
          if (referenceOptions.brief !== undefined) {
            const { RunFixture } = await import('/tests/fixtures/run.ts');
            sessions.get(id).run = new RunFixture(fixture.features, referenceOptions.runResult,
              run => notify(id, 'run.changed', { run }));
            if (referenceOptions.design) {
              const { installDesign } = await import('/tests/fixtures/design.mjs');
              installDesign(sessions.get(id), text => emit(id, text + '\r\n'), referenceOptions.design);
            }
            if (referenceOptions.roles) fixture.features.run.run_modes = ['issue-run', 'subagent-run'];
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
        const { control, feature } = sessions.get(args.id);
        const active = control?.results[0];
        if (referenceOptions?.quickConfirm && active?.state === 'pending-interaction'
          && ['/clear', '/queue', '/provider', '/handoff', '/subject', '/account', '/run-mode'].includes(active.command)) {
          const key = new TextDecoder().decode(new Uint8Array(args.bytes));
          const digit = key === '1' || key === '\x1b[0;0;49;1;0;1_';
          const cancel = key === '\x1b' || key === '\x1b[27;0;27;1;0;1_';
          if (active.command === '/account' && digit) {
            active.nested = true;
            emit(args.id, 'Account details\r\n');
          } else if (active.nested && cancel) {
            active.nested = false;
            emit(args.id, 'Back to accounts\r\n');
          } else if (digit || cancel) {
            if (active.command === '/handoff') feature.handoffResponse = { action: digit ? 'select' : 'cancel', key };
            if (digit && active.command === '/clear' && referenceOptions.quickAccept) {
              feature.config.current.target = '';
              feature.config.planStatus = 'ready';
            }
            if (digit && active.command === '/queue') feature.config.reservedAccount = feature.config.accounts[1];
            Object.assign(active, { state: 'accepted', phase: 'completed', ownerStatus: digit ? 'SUCCESS' : 'CANCELLED' });
            control.observation.attention.foreground_interaction_active = false;
            await publish(args.id, true);
          }
        }
        if (writeGate) await writeGate;
        if (failWrite) { failWrite = false; throw new Error('fixture PTY write failed'); }
        return;
      }
      if (command === 'runner_observe') {
        const session = sessions.get(args.id);
        if (session.inputReady) await session.inputReady;
        const current = session.feature?.config.current;
        if (current && session.control.observation) {
          const registered = session.feature.config.targets.find(target => target.id === current.target);
          const target = current.target === '' ? { binding_state: 'unset', owner: '', project: '' }
            : registered ? { binding_state: 'bound', owner: registered.owner, project: registered.project }
              : { binding_state: 'unavailable', owner: '', project: '' };
          Object.assign(session.control.observation, { run_mode: current.run_mode, target,
            session_config: session.feature.config.configuration() });
          if (referenceOptions.unboundIssue && current.run_mode === 'issue-run' && target.binding_state === 'unset')
            Object.assign(session.control.observation.execution, { fresh_work_eligible: false,
              work_disposition: 'configuration', work_blocker: 'target', work_next_command: '/target' });
          const execution = session.feature.config.executionModel;
          Object.assign(session.control.observation.selection, { agent_id: current.account.agent_id, account: current.account.profile_name,
            ...(referenceOptions.latest && { model_selection: { agent_id: current.account.agent_id, ...current.model } }),
            ...(!session.control.observation.execution.owned_execution_alive && {
              model: execution.id, reasoning_effort: execution.reasoning_effort, service_tier: current.service_tier,
              source: 'configuration',
            }), next_model: execution.id, next_reasoning_effort: execution.reasoning_effort, next_service_tier: current.service_tier });
          if (referenceOptions.quick) session.control.observation.context_location =
            ['pure-direct-run', 'direct-run'].includes(current.run_mode)
              ? { kind: 'direct_root', path: current.root } : { kind: 'target', ...session.control.observation.target,
                label: session.design ? target.project : current.target === 'workspace' ? 'Workspace' : 'Exact · A long registered Target label for truncation at narrow widths' };
        }
        observed.set(args.id, JSON.stringify(sessions.get(args.id).control));
        const connecting = session.control.state === 'connecting';
        return structuredClone({ ...session.control,
          ...(connecting && { features: { generation: 0, results: [] }, presentationGeneration: 0 }),
          observationSerial: ++serial,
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
        commands.push({ id: args.id, command: args.command });
        const control = sessions.get(args.id).control;
        control.results = [{ id: commands.length, command: args.command,
          ...(args.connectionGeneration !== undefined && { ticket: args.ticket }), state: 'queued', changed: true }];
        sessions.get(args.id).design?.command(control.results[0]);
        if (referenceOptions?.roles && args.command.startsWith('/subject ')) {
          Object.assign(control.results[0], { state: 'rejected', phase: 'completed', ownerStatus: 'REJECTED',
            code: 'SUBAGENT_RUN_INVALID_ROLE' });
        }
        if (referenceOptions?.quickConfirm && ['/provider', '/queue', '/clear', '/handoff', '/subject', '/account', '/run-mode'].includes(args.command)) {
          emit(args.id, (args.command === '/handoff' ? '1 Report 7' : 'Current context will be released.') + '\r\n');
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
        if (args.request.feature === 'recovery') {
          const request = args.request.request, id = args.confirmed ?? 9000 + (sessions.get(args.id).recoveries ??= []).length;
          sessions.get(args.id).recoveries.push(structuredClone(request));
          const reference = request.reference;
          if (referenceOptions.recoveryContexts) {
            const session = sessions.get(args.id);
            const exact = referenceOptions.recoveryContexts.find(c => JSON.stringify(c.reference) === JSON.stringify(request.reference));
            // Runner confirms every Product conversation, and recover carries no confirmation.
            const confirms = !!reference?.run_id && !!exact && !exact.ineligible
              && ['recovery.recover', 'recovery.adopt'].includes(request.operation);
            if (confirms && request.operation === 'recovery.adopt' && !args.confirmed) {
              const item = { id, feature: 'recovery', operation: request.operation, admission: 'queued',
                state: 'pending-interaction', phase: 'awaiting_interaction' };
              fixture.features.results.push(item);
              emit(args.id, 'Recover the selected workload? 1 Yes 2 No\r\n');
              session.answerRecovery = async accepted => {
                fixture.features.results.splice(fixture.features.results.indexOf(item), 1);
                if (accepted) {
                  await fixtureInvoke('runner_feature', { ...args, confirmed: id });
                  session.recoveries.pop();
                } else fixture.features.results.push({ ...item, state: 'rejected', phase: 'completed',
                  reply: { reference, recovery_status: 'cancelled', code: 'RECOVERY_CANCELLED', outcome_unknown: false } });
                await publish(args.id);
              };
              return { state: 'submitted', id, generation: fixture.features.generation };
            }
            const outcome = referenceOptions.recoveryResults?.[args.id]
              ?? (confirms && !args.confirmed ? 'interaction_required'
                : exact && !exact.ineligible ? 'recovered' : reference?.run_id
                && referenceOptions.recoveryContexts.some(c => c.reference.run_id === reference.run_id)
                ? 'identity_conflict' : 'absent');
            let reply, state = 'accepted';
            if (request.operation === 'recovery.current') {
              reply = session.currentReply ?? connectedRecovery(session);
            } else if (exact && request.operation === 'recovery.observe') {
              reply = { ...recoveryLifecycle(exact), ...exact.observation };
            }
            else if (exact && outcome === 'queued') {
              fixture.features.results.push({ id, feature: 'recovery', operation: request.operation,
                admission: 'queued', state: 'queued', phase: 'queued' });
              return { state: 'submitted', id, generation: fixture.features.generation };
            }
            else if (exact && outcome === 'recovered') {
              if (exact.effective) {
                Object.assign(fixture.config.current, exact.effective);
                session.control.observation.attention.account_setup_required = false;
                session.control.activity = 'suspended';
              }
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
              if (exact.history !== null) emit(args.id, `\x1b[32m${exact.runMode} first\x1b[0m\r\n${exact.runMode} second\r\n`);
              const tabs = JSON.parse(localStorage.getItem('agent-runner-hub.workspace.v1'))?.tabs ?? [];
              session.recoveryAtAdmission = tabs.find(tab => JSON.stringify(tab.recovery?.reference) === JSON.stringify(reference))?.recovery;
              reply = { reference, run_mode: exact.runMode, recovery_status: outcome, outcome_unknown: false,
                ...(exact.history === null ? {} : { historical_replay: exact.replay ?? { status: exact.history ?? 'displayed', diagnostics: [] } }) };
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
          ...(referenceOptions.latest && { selection: structuredClone(sessions.get(args.id).control.observation.selection) }),
          instruction: args.request.request.instruction, ids: args.request.request.reference_ids ?? sessions.get(args.id).items.map(item => item.reference_id) });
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
      if (command === 'pty_resize') { resizes.push({ id: args.id, cols: args.cols, rows: args.rows }); return; }
      if (command === 'pty_ack') {
        acknowledgements.push({ id: args.id, sequence: args.sequence });
        sessions.get(args.id)?.resolveInput?.();
        return;
      }
      if (command === 'pty_close') { closed.push(args.id); exit(args.id, 1); return; }
      throw new Error(`Unexpected native fixture command: ${command}`);
    },
  };
  const fixtureInvoke = fixtureBridge.invoke;
  fixtureBridge.invoke = async (command, args) => {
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
  if (!nativeBridge) {
    window.isTauri = true;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    window.__TAURI_INTERNALS__ = fixtureBridge;
  }
  return fixtureBridge.invoke;
}
