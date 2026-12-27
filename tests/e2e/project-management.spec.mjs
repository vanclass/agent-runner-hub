import { test, expect } from '../../.project-config/managed/web-app-testing/fixture.mjs';

async function openManagement(page, interactive = false, eventOnly = false, requestFailure, activity = [], renamed = false,
  nested = false) {
  await page.addInitScript(({ interactive, eventOnly, requestFailure, activity, renamed, nested }) => {
    const listeners = new Map(), callbacks = new Map(), requests = [];
    const workspace = { owner: 'Workspace' };
    const original = { owner: 'Project', project: 'Game', registration_id: 'a'.repeat(32) };
    const other = { owner: 'Project', project: nested === 'same-name' ? 'Workspace' : 'Other',
      registration_id: 'b'.repeat(32) };
    const current = [{ ...original, project: 'Renamed' }, workspace, other];
    let callback = 0, connected = 0, conflict = false, settled = true;
    let worker = 1;
    let settingsDone = false;
    let interaction = 'nested-action', cancelCount = 0;
    const feature = nested === true ? 'browser' : nested;
    const nestedView = active => ({ draft_id: 'settings', interaction_id: interaction,
      busy: active && feature !== 'browser', closed: false,
      cancellation: active && ['browser', 'build_release'].includes(feature)
        ? { kind: feature, continuation: 'settings.cancel_action', interaction_id: interaction } : null,
      path: [], screen: 'child', entries: active ? [] : [row('verify', 'Verify settings')] });
    const assignments = [], retained = new Map(), lost = new Set();
    const qualified = ['projects.list', 'projects.order.capture', 'projects.order.apply', 'settings.open',
      'settings.invoke', 'settings.view', 'settings.set', 'settings.submit', 'settings.review', 'settings.apply',
      'settings.back', 'settings.discard', 'settings.cancel_action', 'settings.retry_publication',
      'registration.open', 'registration.capabilities', 'registration.refresh',
      'registration.view', 'registration.invoke',
      'registration.submit', 'registration.back', 'registration.navigate', 'registration.set',
      'operations.list', 'operations.get', 'operations.cancel']
      .map(method => 'project.' + method);
    const row = (id, label, props = {}) => ({
      id, label, kind: 'execute', enabled: true, parent_id: null,
      interaction: props.enabled === false ? 'information' : props.kind === 'navigate' ? 'navigate'
        : props.kind === 'expand' ? 'disclosure' : 'action', ...props,
    });
    const settingsFixture = interactive === 'settings-controls';
    if (nested === 'godot') qualified.push('project.godot.product');
    if (interactive === 'multi') qualified.push(...[
      'repositories.open', 'repositories.review', 'repositories.apply', 'repositories.discard',
      'settings.migration_accounts',
    ].map(method => 'project.' + method));
    const inventory = { sources: false, ssh: false, 'buildweave:settings': false };
    const type = id => row('type:' + id, id === 'WebApp' ? 'Web App' : id, {
      kind: 'project_type_choice', parent_id: 'project_type', choice: id,
      selected: (values.projectType ?? 'General') === id, description: 'Guidance for ' + id,
    });
    const scm = (id, name) => row(id, name, {
      kind: 'scm_choice', parent_id: 'scm', choice: id, selected: (values.scm ?? 'git') === id,
    });
    const values = { name: 'Existing', count: 2, flag: false, choice: 'one', folder: 'C:/fixture', pr: '' };
    const gitText = [
      ['project.scm.git.repository_name', 'Repository Name', 'repo-default'],
      ['project.scm.git.root_branch', 'Root Branch', 'main'],
      ['project.scm.git.default_branch', 'Default Branch', 'main'],
    ];
    let settingsLocale = 'en', child = false, review = false, pathInput;
    const label = (en, ko) => settingsLocale === 'ko' ? ko : en;
    const field = (id, type, visibleLabel, props = {}) => row(id, visibleLabel, {
      kind: 'scalar', semantic_label: visibleLabel, parent_id: 'group',
      field: { id, type, value: values[id], editable: true }, ...props,
    });
    const pick = (kind, field_id, extra) => ({
      kind, field_id, continuation: field_id ? 'settings.set' : 'settings.submit', invoke_actions: [], ...extra,
    });
    let settledSettings;
    const displayFailure = stage => ({ failure_code: 'PROJECT_MANAGEMENT_PRESENTATION_FAILED',
      operation: 'settings.create', entry_point: 'settings_apply', failed_stage: stage,
      actual_result: 'factory failed', path: 'fixture/display', recommended_next_action: 'Reopen the view.',
      details: { diagnostic: { exception_type: 'OSError', token: 'secret-fixture' } } });
    const reportEdit = { setting_id: 'numbering', before: true, after: false };
    const change = { ...reportEdit, display_name: 'numbering', scope: 'Workspace', protected: false };
    const projected = () => ({ draft_id: 'settings', interaction_id: 'exact', language: settingsLocale, busy: false,
      closed: false, path: child ? ['child'] : [], screen: 'project_settings_root', user_action: pathInput,
      ...(nested === 'degraded' && !window.managementFixture.restored && {
        presentation_diagnostics: [displayFailure('first'), displayFailure('second'), displayFailure('first')],
        component_currency: { state: 'unavailable', diagnostic: { failure_code: 'PROJECT_COMPONENT_DISCOVERY_FAILED',
          actual_result: 'fixture unavailable', recommended_next_action: 'Correct the Component source.' } },
      }),
      ...(nested === 'retained' && { recovery: { draft_revision: 'accepted-revision', request_id: 'original-apply',
        state: 'running', owner_presence: 'dead', cancellation_requested: false } }),
      breadcrumb_labels: [label('Settings', '설정'), 'Game', ...(child ? [label('Child', '하위')] : [])],
      ...(review && { review_id: 'frozen', review: { changes: [{ setting_id: 'name', display_name: 'Name', after: values.name }] },
        review_labels: { name: label('Name', '이름') } }),
      ...(review && nested === 'review-evidence' && {
        review: {
          changes: [change, { setting_id: 'operation.alpha', display_name: 'alpha', before: 'Applied state', after: 'Update' },
            { setting_id: 'protected', protected: true, after: { present: true, replacement: true } }],
          setting_changes: [reportEdit, { setting_id: 'numbering', before: null, after: 'distinct' },
            { setting_id: 'protected', after: 'must-never-display' }],
          component_operations: [{ component: 'alpha', child: '', action: 'Update', resource: 'digest', disposition: 'Update' }],
        },
        review_labels: { numbering: label('Title numbering', '제목 번호'), 'operation.alpha': 'Alpha' },
      }),
      entries: nested === 'publication-only' ? [row('retry_publish', 'Retry publication')] :
        nested === 'workspace-report' ? [row('scm', 'SCM', { kind: 'expand', expanded: false }),
          row('child', 'Report', { kind: 'navigate', parent_id: 'scm' })] :
        review ? [row('apply', 'Apply')] : pathInput ? [] : [
        ...(nested === 'degraded' && !window.managementFixture.restored
          ? [row('component_currency', 'Unavailable', { kind: 'status', enabled: false,
              description: 'fixture unavailable Correct the Component source.' })]
          : [row('project_type', 'Project Type', { kind: 'expand' }), ...['General', 'Unity', 'Chrome Extension', 'WebApp'].map(type)]),
        row('scm', 'SCM', { kind: 'expand', field: { id: 'scm', type: 'string', value: values.scm ?? 'git' } }),
        scm('git', 'Git'), scm('svn', 'SVN'), scm('perforce', 'Perforce'),
        row('buildweave:settings', 'BuildWeave', { kind: 'expand',
          ...(!inventory['buildweave:settings'] && { acquire_action_id: 'buildweave:settings' }) }),
        row('buildweave-config', 'BuildWeave configuration', { parent_id: 'buildweave:settings' }),
        ...(inventory['buildweave:settings'] ? [row('br:open', 'Launch BuildWeave', { parent_id: 'buildweave:settings' })] : []),
        row('group', 'Group', { kind: 'expand', expanded: !values.flag }),
        field('name', 'string', label('Name', '이름')), field('count', 'integer', 'Count'),
        ...gitText.flatMap(([id, label, initial]) => [
          row(id, label, { kind: 'git_inline_group', interaction: 'disclosure', expanded: false,
            field: { id, type: 'string', value: values[id] ?? initial, editable: true, continuation: 'settings.set' } }),
          row(id + '::direct', 'Direct input', { kind: 'git_inline_child', parent_id: id }),
          row(id + '::main', 'main', { kind: 'git_inline_child', parent_id: id }),
        ]),
        field('flag', 'boolean', 'Enabled', { kind: 'toggle' }),
        row('radio-off', 'Off', { parent_id: 'group', selected: !values.radio }),
        row('radio-on', 'On', { parent_id: 'group', selected: !!values.radio }),
        ...(values.flag ? [row('dependent', 'Dependent control', { parent_id: 'group' })] : []),
        ...[['sources', 'Credential sources'], ['ssh', 'SSH candidates']].flatMap(([id, title]) => [
          row(id, title, { kind: 'expand', parent_id: 'group', expanded: false,
            interaction: inventory[id] ? 'disclosure' : 'acquire',
            validation: { state: inventory[id] ? 'success' : 'unperformed' } }),
          ...(inventory[id] ? [row(id + '-choice', title + ' option', { parent_id: id })] : []),
        ]),
        row('project.git.github_token', 'Git credentials', { kind: 'expand',
          validation: { state: values.flag ? 'success' : 'unperformed' } }),
        row('git_creation_permission', values.flag ? 'GitHub might reject creation' : 'Permission has not been validated',
          { parent_id: 'project.git.github_token', kind: 'status', enabled: false }),
        row('project.git.github_owner', 'Git account', { kind: 'expand',
          validation: { state: values.flag ? 'empty' : 'unperformed' } }),
        row('git_organizations_limited', 'No organization candidates',
          { parent_id: 'project.git.github_owner', kind: 'status', enabled: false }),
        row('git_authenticated_account', 'Selected account: fixture', { parent_id: 'project.git.github_owner',
          kind: 'status', enabled: false }),
        row('add-credential', 'Add credential', { parent_id: 'project.git.github_token', validation: { state: 'required_action' } }),
        field('choice', 'string', 'Choice', { kind: 'choice', field: { value: values.choice, choices: ['one', 'two'] } }),
        row('child', 'Open child', { kind: 'navigate', parent_id: 'name' }),
        field('folder', 'string', 'Folder', { kind: 'browse', selection: pick('directory', 'folder') }),
        row('pr', 'PR document', { selection: pick('file', 'pr', { root_directory: 'C:/repo' }) }),
        row('browse_files', 'Credential', { kind: 'data_sheet', selection: pick('file', undefined,
          { format: 'json', protected_contents: true, invoke_actions: ['direct_file'] }) }),
        row('direct_file', 'Enter credential path', { kind: 'data_sheet' }),
        row('deployment:browse', 'Deployment destination', { kind: 'data_sheet',
          selection: pick('directory', undefined, { invoke_actions: ['deployment:path'] }) }),
        row('deployment:path', 'Enter deployment destination', { kind: 'data_sheet' }),
      ] });
    let view = { draft_id: 'draft', interaction_id: 'review', review_id: 'review', kind: 'new',
      screen: 'new_project_review', phase: 'new_project_review', busy: false, closed: false, review: { project_id: 'Fresh' },
      entries: [row('start', 'Start creation')] };
    if (interactive) view = { ...view, screen: 'input', interaction_id: 'typed', review_id: undefined,
      review: undefined, entries: [], user_action: { kind: 'input', continuation: 'registration.submit',
        setting_id: 'count', prompt: 'Count', required: true, empty_allowed: false, types: ['integer'] } };
    const wizard = typeof interactive === 'string' && interactive.endsWith('-wizard');
    const inline = interactive === 'inline-information';
    const picker = interactive === 'data-sheet-picker';
    const unlinkRemoval = interactive === 'unlink-removal';
    const unlink = interactive === 'unlink-refresh' || unlinkRemoval;
    const recoverySelector = interactive === 'recovery-selector';
    if (recoverySelector) qualified.push('project.registration.recovery');
    const recoveryRows = [
      row('fresh', 'Start fresh', { kind: 'action' }),
      row('retained:draft:saved-new', 'Studio/Saved', { kind: 'action', recovery_draft_id: 'saved-new' }),
      row('retained:attempt:pending-new', 'Studio/Interrupted', { kind: 'action', recovery_attempt_id: 'pending-new' }),
      row('retained:active', 'Active', { kind: 'status', enabled: false, description: 'Owned by a running process' }),
      row('retained:blocked', 'Blocked', { kind: 'status', enabled: false, description: 'Fix retained ownership evidence' }),
    ];
    const selection = (kind, action, properties = {}) => ({ kind, continuation: 'registration.submit',
      invoke_actions: [action], initial_directory: 'C:/fixture', ...properties });
    const pathRows = () => [
      row('browse_files', 'Browse credentials', { kind: 'data_sheet',
        selection: selection('file', 'direct_file', { format: 'json', protected_contents: true }) }),
      row('direct_file', 'Credential path', { kind: 'data_sheet', selection: selection('file', 'direct_file') }),
      row('deployment:browse', 'Browse destination', { kind: 'data_sheet',
        selection: selection('directory', 'deployment:path') }),
      row('deployment:path', 'Deployment path', { kind: 'data_sheet', selection: selection('directory', 'deployment:path') }),
    ];
    const organizationSettingId = 'project.metadata.organization_name';
    const inlineIds = ['__project_id__', 'project.metadata.product_name', organizationSettingId,
      '__project_folder__'];
    const inlineValues = { __project_folder__: 'existing-folder' };
    const inlineRows = () => [
      ...inlineIds.map(id => row(id, id, { kind: 'scalar', field: {
        id, type: 'string', editable: true, value: inlineValues[id] ?? '',
      }, ...(id === '__project_folder__' ? { selection: selection('directory', id) } : {}) })),
      row('continue', 'Continue', { kind: 'continue', enabled: !!inlineValues[organizationSettingId] }),
    ];
    const info = 'new_project_information';
    const creation = interactive === 'create-folder';
    const folderField = row('__project_folder__', 'Project Folder', { kind: 'scalar',
      field: { id: '__project_folder__', type: 'string', editable: true },
      selection: selection('directory', '__project_folder__', { runner_create_directory: true,
        invoke_actions: ['__project_folder__', '__folder_path__'] }) });
    if (creation) view = { ...view, screen: info, phase: info, entries: [folderField], user_action: undefined };
    if (inline) view = { ...view, screen: info, phase: info, interaction_id: 'information',
      user_action: undefined, review_id: undefined, review: undefined, entries: inlineRows() };
    if (picker) view = { ...view, screen: 'new_project_data_sheet', phase: 'new_project_components',
      entries: pathRows(), user_action: undefined };
    let eligible = 'Game', staleRefresh = false;
    let removed = false, replaced = false;
    const replacement = { ...original, registration_id: 'c'.repeat(32) };
    const unlinkRows = () => unlinkRemoval
      ? [(!removed || replaced) && row('Game', 'Game', { registration_id: replaced ? replacement.registration_id : original.registration_id }),
        row('Other', 'Other')].filter(Boolean)
      : [row(eligible, eligible)];
    if (unlink) view = { ...view, screen: 'unlink_projects', refresh_available: true,
      selection_executes: true, consequences: ['Remove local registration settings'], entries: unlinkRows(), user_action: undefined, review: undefined };
    const wizardPhases = interactive === 'link-wizard'
      ? ['link_existing_project_information', 'link_existing_project_folder', 'link_existing_scm',
        'link_existing_versioning', 'link_existing_review', 'link_existing_execution']
      : ['new_project_information', 'new_project_type', 'new_project_scm',
        'new_project_components', 'new_project_review', 'new_project_execution'];
    let phaseIndex = 0, stepSequence = 0;
    const phaseLabels = interactive === 'link-wizard'
      ? ['Project Information', 'Project Folder', 'SCM', 'Version Management', 'Review', 'Link']
      : ['Project Information', 'Project Type', 'SCM', 'Add-ons', 'Review', 'Create'];
    const visited = new Set([0]);
    const phases = () => ({ method: 'registration.navigate', phases: wizardPhases.map((id, index) => ({
      id, label: phaseLabels[index], current: index === phaseIndex, visited: visited.has(index),
      complete: visited.has(index) && index < phaseIndex, available: index < 5 && index <= Math.max(...visited) + 1,
    })) });
    if (inline || creation) view.navigation = phases();
    if (wizard) view = { ...view, kind: interactive === 'link-wizard' ? 'link' : 'new', review_id: undefined,
      phase: wizardPhases[0], screen: wizardPhases[0], back_available: true,
      project_id: 'Retained', user_action: undefined, entries: [row('continue', 'Continue')], navigation: phases() };
    const operation = {
      draft_id: 'draft', operation_id: 'attempt', request_id: 'attempt', operation: 'new',
      state: 'running', terminal: false, cancellable: true, elapsed_seconds: 1.5,
    };
    function emit(record, event = 'project-management-event') {
      if (record && event === 'project-management-event') {
        record = { workerId: worker, ...record };
        if (record.kind === 'failure') {
          lost.add(record.workerId);
          if (record.workerId === worker) worker++;
        }
        if (record.record?.operation?.terminal) {
          retained.set(JSON.stringify([record.workerId, record.record.operation_id]), record.record.operation);
        }
      }
      for (const [id, args] of listeners) {
        if (args.event === event) callbacks.get(args.handler)?.({ id, payload: record });
      }
    }
    const response = (result, outcome = 'success', diagnostic) => ({ type: 'response', result, outcome, diagnostic });
    function terminal(origin = worker, outcome = 'success') {
      settled = true;
      const result = { project_id: 'Fresh', target_project: 'Fresh', project_folder: 'C:/fixture',
        project_root: 'C:/fixture', scm: 'git', stage: 'internal_stage' };
      const completion = outcome === 'success' && requestFailure !== 'intermediate' ? {
        operation_id: requestFailure === 'wrong-receipt' ? 'other' : 'attempt',
        operation: view.operation, project_id: 'Fresh', phase_id: view.navigation.phases.at(-1).id,
      } : undefined;
      view = { ...view, operation_id: 'attempt', interaction_id: 'attempt', busy: false, closed: true,
        review: undefined, entries: [], result };
      emit({ kind: 'event', workerId: origin, record: { event: 'completion', operation_id: 'attempt', draft_id: 'draft',
        interaction_id: 'attempt', action: operation.action, operation: { ...operation, terminal: true,
          state: 'completed', outcome, result, completion } } });
    }
    window.isTauri = true;
    let destination = interactive === 'godot' ? { page: 'godot' } : undefined;
    const dialogs = [];
    let resolveDialog;
    window.managementFixture = { requests, assignments, emit, terminal, dialogs,
      language(language) { emit({ language, theme: 'light' }, 'project-management-appearance'); },
      finishSettings() { settingsDone = true; },
      selectPath(path) { resolveDialog(path); },
      eligibility(name) { eligible = name; },
      replaceRegistration() { replaced = true; },
      supersedeUnlink() { staleRefresh = true; view = { ...view, interaction_id: 'superseding-view' }; },
      renameExternally() { conflict = true; },
      updates: [], settle() { settled = true; },
      activity, navigateTo(next) {
        destination = next;
        emit(null, 'project-management-destination');
      }, navigate(id) { this.navigateTo({ page: 'diagnostic', requestNoticeId: id }); } };
    window.__TAURI_INTERNALS__ = {
      transformCallback(fn) { callbacks.set(++callback, fn); return callback; },
      unregisterCallback(id) { callbacks.delete(id); },
      async invoke(command, args) {
        switch (command) {
          case 'plugin:event|listen': listeners.set(args.handler, args); return args.handler;
          case 'plugin:event|unlisten': listeners.delete(args.eventId); return;
          case 'plugin:event|emit_to':
            if (args.event === 'project-product-run') return window.productEntry?.(args.payload);
            window.managementFixture.updates.push(args.payload); return;
          case 'project_management_appearance': return { language: 'en', theme: 'light' };
          case 'project_management_destination': {
            const next = destination;
            destination = undefined;
            return next;
          }
          case 'plugin:clipboard-manager|write_text':
            if (window.managementFixture.rejectCopy) throw Error('Clipboard unavailable');
            window.managementFixture.clipboard = args.text;
            return;
          case 'plugin:dialog|open': dialogs.push(args.options); return new Promise(resolve => { resolveDialog = resolve; });
          case 'project_management_submit': return submit(args);
          case 'project_management_continue': {
            const { method, params, workerId, jobId } = args;
            if (!assignments.some(record => record.workerId === workerId && record.jobId === jobId))
              throw Error('Continuation missing exact assignment');
            return rpc(method, params);
          }
          case 'project_management_cancel': return false;
          case 'project_management_release_order': return null;
          default: throw Error(command);
        }
      },
    };
    async function rpc(method, params) {
        requests.push([method, params]);
        if (interactive === 'godot' && method === 'godot.manage') {
          return response({ operation: params.operation, root: 'D:/Godot', status: 'success',
            engines: window.managementFixture.editors ?? [], editions: { standard: 'Standard' } });
        }
        if (interactive === 'multi') {
          const answer = window.multiRequest(method, params, { workspace, original, other, response, row });
          if (answer) return answer;
        }
        if (nested === 'godot' && ['settings.open', 'godot.product'].includes(method)) {
          const prefix = 'component.Godot.Engine.Requirement.option.';
          const installed = { tag: '4.5.1-stable', edition: 'standard', key: 'local' };
          values[prefix + 'version'] = installed.tag;
          values[prefix + 'edition'] = installed.edition;
          const page = { ...projected(), entries: [field('name', 'string', 'Name'),
            field(prefix + 'version', 'string', 'Version'), field(prefix + 'edition', 'string', 'Edition')] };
          if (method === 'settings.open') return response(page);
          const cancelled = params.operation === 'cancel';
          return response({ operation: params.operation, status: cancelled ? 'cancelled' : 'success', view: page,
            selected: params.operation === 'select' && params.key === installed.key,
            engine: { ...installed, status: 'installed', choices: [installed] } });
        }
        if (settingsFixture && method.startsWith('settings.')) {
          if (params.language) settingsLocale = params.language;
          if (nested === 'initialization') {
            if (method === 'settings.open' && !window.managementFixture.restored)
              return response(undefined, 'rejected', {
                failure_code: 'WORKSPACE_CONFIGURATION_INCOMPLETE', operation: 'workspace_configuration',
                path: 'fixture/.project-config', actual_result: 'Missing components.json',
                recommended_next_action: 'Restore the reviewed pair from source or backup.',
              });
            if (method === 'settings.review') return response(projected(), 'unchanged');
          }
          if (nested === 'same-name' && method === 'settings.open') {
            return response({ ...projected(), draft_id: 'draft-' + params.owner,
              breadcrumb_labels: ['Settings', params.owner, 'Workspace'] });
          }
          if (method === 'settings.set') {
            if (params.value === 'invalid') return response(undefined, 'rejected',
              { failure_code: 'PROJECT_MANAGEMENT_SETTINGS_INPUT_REJECTED' });
            values[params.field_id] = params.value;
          }
          if (method === 'settings.invoke' && params.action_id === 'child') child = true;
          if (method === 'settings.invoke') {
            const id = params.action_id;
            if (Object.hasOwn(inventory, id)) inventory[id] = true;
            if (id.startsWith('type:')) values.projectType = id.slice(5);
            if (id === 'git' || id === 'svn') values.scm = id;
            if (id === 'radio-on' || id === 'radio-off') values.radio = id === 'radio-on';
          }
          if (method === 'settings.invoke' && params.action_id === 'direct_file') pathInput = {
            kind: 'input', types: ['string'], continuation: 'settings.submit', setting_id: 'credential', prompt: 'Credential path',
          };
          if (method === 'settings.invoke' && params.action_id === 'deployment:path') pathInput = {
            kind: 'input', types: ['string'], continuation: 'settings.submit', setting_id: 'destination', prompt: 'Deployment path',
          };
          if (method === 'settings.submit') pathInput = undefined;
          if (method === 'settings.back') child = false;
          if (method === 'settings.review') review = true;
          if (method === 'settings.view' && settledSettings) return response(settledSettings);
          if (method === 'settings.apply' && nested === 'component') {
            const first = params.review_id === 'frozen';
            if (!first && params.review_id !== 'remaining') throw Error('Wrong Review');
            const id = first ? 'op1' : 'op2';
            const admission = { draft_id: 'settings', operation_id: id, interaction_id: 'interaction-' + id,
              busy: true, entries: [], path: [], screen: 'apply', closed: false };
            const operation = { owner: 'Workspace', project: 'Game', operation: 'workspace_components',
              sequence: first ? 2 : 3, terminal: true, request_id: id, state: first ? 'failed' : 'completed',
              outcome: first ? 'partial' : 'success' };
            const event = { event: 'completion', action: method, ...admission, operation };
            if (!first) emit({ kind: 'event', workerId: 2, record: { ...event, interaction_id: 'interaction-op1',
              operation: { ...operation, outcome: 'failed' } } });
            emit({ kind: 'event', workerId: 2, record: event });
            settledSettings = { ...admission, busy: false, closed: !first,
              presentation_diagnostics: [displayFailure('one'), displayFailure('two')], ...(first && {
              review_id: 'remaining', entries: [row('apply', 'Apply')], diagnostic: { failure_code: 'COPY_FAILED' },
              review: { component_operations: [{ component: 'beta', action: 'Add' }] },
            }) };
            return response(admission, 'accepted');
          }
          if (method === 'settings.retry_publication' || (method === 'settings.apply' &&
              ['live-apply', 'live-apply-failed'].includes(requestFailure))) {
            const operation = method === 'settings.apply' ? 'settings_apply' : 'publication_retry';
            const id = 'live-configuration';
            const failed = requestFailure === 'live-apply-failed';
            emit({ kind: 'event', workerId: 2, record: { event: 'completion', action: method, draft_id: 'settings',
              interaction_id: id, operation_id: id, operation: { request_id: id, project: 'Game', operation,
                draft_id: 'settings', terminal: true, state: failed ? 'failed' : 'completed',
                outcome: failed ? 'failed' : 'success' } } });
            return response({ ...projected(), interaction_id: id, operation_id: id }, 'accepted');
          }
          if (method === 'settings.apply' && requestFailure === 'workspace-apply') return response(projected(), 'failed',
            { failure_code: 'REPORT_PREFERENCE_CONFLICT' });
          if (method === 'settings.apply' || method === 'settings.discard') {
            const result = { ...projected(), closed: true };
            review = false;
            return response(result, method === 'settings.apply' ? 'success' : 'cancelled');
          }
          return response(projected());
        }
        switch (method) {
          case 'projects.list':
            if (unlinkRemoval) return response({ projects: [workspace,
              ...(!removed ? [original] : replaced ? [replacement] : []), other] });
            if (requestFailure === 'post-refresh' && view.result) return response(undefined, 'failed',
              { failure_code: 'FIXTURE_REFRESH_FAILED', actual_result: 'Project list read failed' });
            return response({ projects: view.result ?
            [workspace, original, other, { owner: 'Project', project: 'Fresh' }] :
            conflict || renamed ? current : [workspace, original, other, ...(window.extraProjects ?? [])] });
          case 'projects.order.capture': return response({ order_id: 'order', projects: [workspace, original, other] });
          case 'projects.order.apply':
            conflict = true;
            return response(undefined, 'failed', { failure_code: 'RUNNER_CONFIG_PROJECT_ORDER_CONFLICT' });
          case 'settings.open': return nested ? response(nestedView(false)) :
            response({ draft_id: 'settings', path: [], screen: 'child', entries: [
            row('project_type', 'Project Type', { kind: 'expand',
              field: { id: 'project_type', type: 'string', value: 'General', editable: false } }),
            row('child', 'Child option', { enabled: false, kind: 'disabled', field: { id: 'child', type: 'boolean',
              value: false, editable: false, dependencies: { parent_setting: 'parent', requires: ['required'],
                conflicts: ['conflicting'], exclusive: true, creation_only: true } } }),
            ] });
          case 'settings.invoke':
            if (settingsDone) interaction = 'next-action';
            settingsDone = false;
            return response(nestedView(true), nested === 'browser' ? 'success' : 'accepted');
          case 'settings.view': return response(nestedView(!settingsDone));
          case 'settings.cancel_action':
            if (feature === 'browser' && nested !== true && ++cancelCount === 1) return response(nestedView(true), 'unverified');
            settingsDone = true;
            emit({ kind: 'event', workerId: 2, record: { draft_id: 'settings', interaction_id: interaction,
              event: 'completion', outcome: 'cancelled' } });
            return response(nestedView(false), 'accepted');
          case 'operations.list': return response({ operations: activity.map(({ detail, ...summary }) => summary) });
          case 'registration.capabilities': return response({ kinds: ['new', 'link', 'unlink'],
            refreshable_kinds: ['unlink'], navigation: { method: 'registration.navigate', kinds: ['new', 'link'] },
            ...(recoverySelector && { recovery: { method: 'registration.recovery', screen: 'registration_recovery',
              kinds: ['new', 'link'], refresh_method: 'registration.refresh' } }),
            field_edit: { method: 'registration.set', kinds: ['new', 'link'] } });
          case 'registration.open':
            if (unlinkRemoval && params.kind === 'unlink') {
              view = { ...view, draft_id: 'unlink-' + ++stepSequence, operation_id: undefined, closed: false,
                kind: 'unlink', intent: 'unlink', operation: 'unlink', interaction_id: 'eligible-' + stepSequence, entries: unlinkRows() };
              return response(view);
            }
            view = { ...view, kind: params.kind, intent: params.kind, operation: params.kind };
            if (view.closed && eventOnly) return response({ ...view, draft_id: 'fresh-draft', closed: false,
              interaction_id: 'fresh', operation_id: undefined, screen: 'registration_recovery',
              title: 'Recover registration', entries: [row('fresh', 'Start fresh')] });
            if (!interactive) {
              const isNew = params.kind === 'new';
              const prefix = isNew ? 'new_project' : 'link_existing';
              view.navigation = { method: 'registration.navigate', phases: [
                { id: prefix + '_review', label: 'Review', complete: true, visited: true, current: true },
                { id: prefix + '_execution', label: isNew ? 'Create' : 'Link' },
              ] };
              if (!isNew) view.entries = [row('link', 'Run registration')];
              Object.assign(operation, { operation: params.kind, action: isNew ? 'start' : 'link' });
            }
            if (recoverySelector) {
              view = { ...view, draft_id: 'draft-' + params.kind, interaction_id: 'selector', operation_id: undefined,
                closed: false, busy: false, user_action: undefined, back_available: true,
                ...(params.kind === 'new' ? { screen: 'registration_recovery', title: 'Recover New Project',
                  entries: recoveryRows, refresh_available: true, recovery_inventory: { attempts: [{
                    identity: 'Blocked', status: 'blocked', diagnostic: {
                      failure_code: 'RECOVERY_BLOCKED', actual_result: 'Ownership could not be verified',
                      recommended_next_action: 'Restore the original ownership record.',
                      details: { path: '/fixture/attempt.json', access_token: 'protected fixture value' },
                    },
                  }], diagnostics: [{
                    diagnostic: { failure_code: 'REGISTRATION_RECOVERY_EVIDENCE_UNAVAILABLE',
                      guidance: 'Restore access to the saved registration.' },
                  }] } } : { screen: 'link_existing_project_information', entries: [], refresh_available: false }) };
              return response(view);
            }
            return response(connected === 1 ? view : { ...view, draft_id: 'fresh', interaction_id: 'recovery',
              review_id: undefined, review: undefined, busy: false, screen: 'recovery', entries: [row('resume', 'Use pending review')],
              guidance: 'Pending Project found' });
          case 'registration.refresh':
            if (recoverySelector) {
              if (params.interaction_id !== view.interaction_id || params.draft_id !== view.draft_id) throw Error('Stale recovery refresh');
              view = { ...view, interaction_id: 'refreshed' };
              return response(view);
            }
            if (params.interaction_id !== view.interaction_id && staleRefresh) {
              staleRefresh = false;
              return response(undefined, 'rejected', { failure_code: 'PROJECT_MANAGEMENT_INTERACTION_CHANGED' });
            }
            if (params.interaction_id !== view.interaction_id) throw Error('Stale Unlink refresh');
            view = { ...view, interaction_id: 'eligible-' + ++stepSequence, entries: unlinkRows() };
            return response(view);
          case 'registration.invoke':
          case 'registration.submit':
          case 'registration.navigate':
          case 'registration.set':
          case 'registration.back':
            if (recoverySelector) {
              if (params.interaction_id !== view.interaction_id || params.draft_id !== view.draft_id) throw Error('Stale recovery selection');
              const id = 'recovered-' + ++stepSequence;
              if (method === 'registration.back') {
                view = { ...view, closed: true, screen: 'new_project_information',
                  interaction_id: id, operation_id: id, entries: [] };
                Object.assign(operation, { draft_id: view.draft_id, request_id: id, operation_id: id,
                  operation: view.operation, action: 'back' });
                return response({ draft_id: view.draft_id, interaction_id: id, operation_id: id }, 'accepted');
              }
              const selected = recoveryRows.find(item => item.id === params.action_id && item.enabled);
              if (!selected) throw Error('Unadvertised recovery action');
              const attempt = !!selected.recovery_attempt_id;
              view = { ...view, screen: attempt ? 'new_project_pending' : 'new_project_information',
                title: undefined, interaction_id: id, operation_id: id, refresh_available: false,
                entries: attempt ? [row('recover', 'Recover attempt')] : [] };
              Object.assign(operation, { draft_id: view.draft_id, request_id: id, operation_id: id,
                operation: view.operation, action: selected.id });
              return response({ draft_id: view.draft_id, interaction_id: id, operation_id: id }, 'accepted');
            }
            if (unlinkRemoval) {
              if (params.action_id !== 'Game' || params.interaction_id !== view.interaction_id) throw Error('Stale Unlink');
              const failed = requestFailure === 'unlink-failed';
              const id = 'unlink-attempt-' + ++stepSequence;
              const result = { project_id: 'Game', ...(!failed && { registration_removed: true }) };
              removed = !failed;
              view = { ...view, interaction_id: id, operation_id: id, result,
                ...(!failed && { closed: true, entries: [] }) };
              emit({ kind: 'event', record: { event: 'completion', action: params.action_id,
                draft_id: view.draft_id, operation_id: id, interaction_id: id,
                operation: { request_id: id, operation_id: id, draft_id: view.draft_id,
                  project: 'Game', operation: 'unlink', state: failed ? 'failed' : 'completed', terminal: true,
                  outcome: failed ? 'failed' : 'success', result } } });
              return response({ draft_id: view.draft_id, interaction_id: id, operation_id: id }, 'accepted');
            }
            if (unlink) return response(undefined, 'rejected',
              { failure_code: 'PROJECT_CONNECTION_SELECTION_CHANGED', recommended_next_action: 'Select again.' });
            if (picker) {
              if (params.interaction_id !== view.interaction_id) throw Error('Stale Data Sheet interaction');
              const id = 'path-' + ++stepSequence;
              const submit = method === 'registration.submit';
              view = { ...view, interaction_id: id, operation_id: id, entries: submit ? pathRows() : [],
                user_action: submit ? undefined : { kind: 'input', types: ['string'], prompt: 'Path',
                  setting_id: params.action_id, continuation: 'registration.submit' } };
              emit({ kind: 'event', record: { event: 'completion', operation_id: id, operation: { ...operation,
                request_id: id, operation_id: id, action: submit ? 'submit' : params.action_id,
                terminal: true, state: 'completed', outcome: 'success' } } });
              return response({ draft_id: view.draft_id, interaction_id: id, operation_id: id }, 'accepted');
            }
            if (inline) {
              if (params.interaction_id !== view.interaction_id) throw Error('Stale inline interaction');
              const id = 'inline-' + ++stepSequence;
              const invalid = method === 'registration.submit' && ['/invalid', 'invalid organization'].includes(params.value);
              const uncertain = method === 'registration.submit' && params.value === 'uncertain';
              if (method === 'registration.submit' && !invalid && !uncertain) {
                inlineValues[view.user_action.setting_id] = params.value;
                view = { ...view, screen: info, user_action: undefined, entries: inlineRows(),
                  project_id: inlineValues.__project_id__ };
              }
              if (params.action_id === 'continue') {
                phaseIndex = 1;
                visited.add(phaseIndex);
                view = { ...view, screen: 'new_project_type', phase: 'new_project_type', entries: [], navigation: phases() };
              } else if (method === 'registration.invoke') {
                view = { ...view, screen: 'new_project_scalar', entries: [], user_action: { kind: 'input',
                  continuation: 'registration.submit', types: ['string'], setting_id: params.action_id } };
              }
              const diagnostic = invalid ? { actual_result: params.value === '/invalid'
                ? 'Use a valid Project Name.' : 'Use a valid Organization Name.' } : undefined;
              view = { ...view, interaction_id: uncertain ? 'different-view' : id, operation_id: id, diagnostic };
              emit({ kind: 'event', record: { event: 'completion', operation_id: id, operation: { ...operation, request_id: id,
                operation_id: id, action: method === 'registration.submit' ? 'submit' : params.action_id,
                terminal: true, state: 'completed', outcome: invalid ? 'rejected' : 'success', diagnostic } } });
              return response({ draft_id: 'draft', interaction_id: id, operation_id: id }, 'accepted');
            }
            if (wizard) {
              if (params.interaction_id !== view.interaction_id) throw Error('Stale navigation interaction');
              const destination = method === 'registration.navigate' ? wizardPhases.indexOf(params.phase_id) : phaseIndex + 1;
              if (method === 'registration.back') throw Error('Unexpected parent Back');
              const returning = method === 'registration.navigate' && destination === 1 && interactive === 'link-wizard';
              if (method === 'registration.set') {
                if (requestFailure === 'field') return response(undefined, 'rejected', {
                  failure_code: 'FIELD_REQUEST_REJECTED', actual_result: 'The field is no longer editable.',
                });
                view = { ...view, entries: view.entries.map(entry => entry.id === params.action_id
                  ? { ...entry, field: { ...entry.field, value: params.value } } : entry) };
              } else if (params.action_id?.startsWith('type:')) {
                view = { ...view, entries: view.entries.map(entry => entry.kind === 'project_type'
                  ? { ...entry, selected: entry.id === params.action_id } : entry) };
              } else if (params.action_id === '__folder_path__') {
                view = { ...view, screen: 'link_existing_scalar', entries: [], user_action: { kind: 'input',
                  continuation: 'registration.submit', types: ['string'], setting_id: '__project_folder__' } };
              } else {
                phaseIndex = destination;
                visited.add(phaseIndex);
                const phase = wizardPhases[phaseIndex];
                const entries = returning ? [row('__folder_path__', 'Folder path', { kind: 'path_action',
                  field: { id: '__project_folder__', type: 'string', editable: true, value: 'accepted-folder' } })]
                  : [row('continue', 'Continue')];
                if (interactive === 'link-wizard' && phaseIndex === 2) {
                  entries.splice(0, entries.length, ...['git', 'svn', 'perforce'].map(id =>
                    row('scm:' + id, id === 'git' ? 'Git' : id.toUpperCase(), {
                      kind: 'scm', enabled: id !== 'perforce', selected: id === 'git', choice: id,
                      field: { id: 'scm', type: 'string', value: 'git' },
                    })));
                }
                if (interactive === 'new-wizard' && phaseIndex === 1) {
                  entries.unshift(...['General', 'Unity', 'Chrome Extension', 'WebApp'].map(id =>
                    ({ ...type(id), kind: 'project_type', parent_id: null })));
                  entries.unshift(row('option', 'Example option', { kind: 'toggle', field: {
                    id: 'option', type: 'boolean', editable: true, value: false, continuation: 'registration.set',
                  } }));
                  entries.unshift(row('profile', 'Profile', { kind: 'expand', expanded: true }),
                    row('limits', 'Limits', { parent_id: 'profile', kind: 'status' }),
                    row('count', 'Count: 4', {
                      kind: 'scalar', parent_id: 'limits', semantic_label: 'Count',
                      field: { id: 'count', type: 'integer', value: 4, editable: true, continuation: 'registration.set' },
                    }));
                }
                if (returning) view = { ...view, project_folder: 'accepted-folder' };
                view = { ...view, phase, screen: phase, entries, user_action: undefined, navigation: phases() };
              }
              const id = 'step-' + ++stepSequence;
              view = { ...view, interaction_id: id, operation_id: id };
              emit({ kind: 'event', record: { event: 'completion', operation_id: id, draft_id: view.draft_id,
                interaction_id: id, operation: { ...operation, request_id: id, operation_id: id,
                  operation: view.kind, action: method.split('.').at(-1), terminal: true, state: 'completed', outcome: 'success' } } });
              return response({ draft_id: view.draft_id, interaction_id: id, operation_id: id }, 'accepted');
            }
            if (interactive) {
              if (method === 'registration.submit' && params.value === 13) {
                const id = 'rejected-input';
                view = { ...view, operation_id: id, interaction_id: id };
                emit({ kind: 'event', record: { event: 'completion', operation_id: id, draft_id: 'draft',
                  interaction_id: id, operation: { ...operation, request_id: id, operation_id: id, action: 'submit',
                    terminal: true, state: 'blocked', outcome: 'rejected', result: null } } });
                return response({ draft_id: 'draft', interaction_id: id, operation_id: id }, 'accepted');
              }
              const next = {
                input: { screen: 'ssh', entries: [row('verify', 'Verify SSH'), row('extra', 'Unavailable choice')],
                  user_action: { kind: 'ssh_readiness', choices: ['verify'], continuation: 'registration.invoke',
                    evidence: { state: 'verified', matched: true }, public_key: 'fixture-public-key' } },
                ssh: { screen: 'confirmation', entries: [row('confirm', 'Confirm replacement')],
                  user_action: { kind: 'confirmation', choices: ['confirm'], action: 'Replace existing setting',
                    continuation: 'registration.invoke', target: 'Fixture Project', consequences: ['Existing value changes'] } },
                confirmation: { screen: 'finish', back_available: true, entries: [], user_action: undefined },
                finish: { screen: 'closed', closed: true, back_available: false, entries: [], user_action: undefined },
              }[view.screen];
              const id = view.screen + '-attempt';
              view = { ...view, ...next, interaction_id: id, operation_id: id };
              Object.assign(operation, { request_id: id, operation_id: id });
              return response({ draft_id: 'draft', interaction_id: id, operation_id: id }, 'accepted');
            }
            // Captured from RunnerError.to_payload and management transport redaction on Windows.
            if (requestFailure === 'rejected') return response(undefined, 'rejected', {
              status: 'FAILURE', failure_code: 'FIXTURE_REFRESH', failure_reason: 'FIXTURE_REFRESH',
              failure_detail: '', step: 'management_request', operation: 'registration.invoke',
              path: '', command: '', expected_result: '', actual_result: '',
              recommended_next_action: 'Restore read access.', retryable: false,
              exception_type: 'RunnerError',
              native_detail: 'FIXTURE_CHILD:readback:read_configuration:Readback unavailable',
              traceback: [{ path: 'C:\\Fixture\\reader.py', function: '<module>', line: 9 }],
              exception_chain: [{
                exception_type: 'PermissionError',
                native_detail: "[WinError 32] The process cannot access the file: 'C:\\\\Fixture\\\\session.lock'",
                traceback: [{ path: 'C:\\Fixture\\reader.py', function: '<module>', line: 7 },
                  { path: 'C:\\Fixture\\reader.py', function: 'read_project', line: 4 }],
                errno: 13, winerror: 32,
              }],
              child_code: 'FIXTURE_CHILD', child_operation: 'read_configuration', child_reason: 'Readback unavailable',
              child_details: { native_error: 32, token: '[REDACTED]',
                errors: [{ code: 'NATIVE_JOIN_FAILED', path: 'C:\\Fixture\\session.lock' }] },
              child_step: 'readback', child_path: 'C:\\Fixture\\project.json',
              child_actual_result: 'Readback unavailable',
            });
            if (requestFailure === 'unsent') throw { kind: 'request', unsent: true, detail: 'Writer stopped' };
            if (requestFailure === 'unverified') {
              const failure = { kind: 'process_exit', detail: 'Runner exited' };
              emit({ kind: 'failure', failure });
              throw { ...failure, request_id: 'transport-7' };
            }
            settled = false;
            for (const [stage, elapsed_seconds] of [['scaffold', 0.25], ['setup', 1]]) {
              emit({ kind: 'event', record: { event: 'progress', operation_id: 'attempt', draft_id: 'draft',
                stage, elapsed_seconds, interaction_id: 'attempt' } });
            }
            if (eventOnly === 'early' || eventOnly === 'reply-first') terminal();
            return response({ draft_id: 'draft', interaction_id: 'attempt', operation_id: 'attempt' }, 'accepted');
          case 'operations.get': {
            const retained = activity.find(item => item.request_id === params.operation_id);
            if (retained) {
              const { detail, ...summary } = retained;
              return response({ operation: { ...summary, ...detail } });
            }
            if (params.operation_id !== operation.operation_id) throw Error('Incorrect operation ID');
            if (interactive) return response({ operation: { ...operation, state: 'completed', terminal: true,
              outcome: 'success', cancellable: false } });
            return response({ operation: settled ? { ...operation, terminal: true, outcome: 'partial', state: 'failed',
              elapsed_seconds: 2, cancellable: false, recovery: { completed_effect_ids: ['scaffold'] },
              diagnostic: { failure_code: 'SETUP_FAILED', actual_result: 'Setup did not finish',
                recommended_next_action: 'Use pending review',
                details: { cause: { child_failure_code: 'GIT_FIXTURE_FAILED', report_path: '/fixture/result.md' },
                  trace: 'trace must stay private' } } } : operation });
          }
          case 'operations.cancel': return response({ operation_id: params.operation_id }, 'accepted');
          case 'registration.view':
            if (interactive || eventOnly || requestFailure) return response(view);
            view = { ...view, operation_id: 'attempt', interaction_id: 'attempt', busy: !settled,
              entries: settled ? [row('recover', 'Resume pending Project')] : [],
              recovery: settled ? { completed_effect_ids: ['scaffold'] } : undefined };
            return response(view);
          default: throw Error(method);
        }
    }
    async function submit({ method, params, jobId, updates, workerId = (nested || settingsFixture) && method === 'settings.open' ? 2 : worker }) {
      if (interactive === 'multi' && ['repositories.open', 'settings.open', 'projects.order.capture'].includes(method))
        workerId = 7;
      assignments.push({ method, params, workerId, jobId });
      updates.onmessage({ kind: 'queued' });
      await Promise.resolve();
      updates.onmessage({ kind: 'assigned', workerId });
      if (method === 'projects.list') connected = Math.max(connected, worker);
      const initial = await rpc(method, params);
      const result = { workerId, response: initial, methods: method === 'projects.list' ? qualified : undefined };
      if (initial.outcome !== 'accepted' && !(method === 'settings.invoke' && initial.result?.cancellation)) return result;
      if (eventOnly !== 'reply-first') updates.onmessage({ kind: 'accepted', workerId, response: initial });
      const id = initial.result.operation_id;
      let sent = false;
      while (!lost.has(workerId)) {
        if (!id) {
          const draft = (await rpc('settings.view', { draft_id: initial.result.draft_id })).result;
          if (!draft.busy && !draft.cancellation) return { ...result, draft };
          await new Promise(resolve => setTimeout(resolve, 100));
          continue;
        }
        const event = retained.get(JSON.stringify([workerId, id]));
        const receipt = event ? response({ operation: event }) : eventOnly ? undefined
          : await rpc('operations.get', { operation_id: id });
        if (receipt?.result.operation.terminal) {
          if (requestFailure === 'post-view') {
            await rpc('registration.view', { draft_id: initial.result.draft_id });
            return { ...result, operation: { ...receipt.result.operation,
              presentation_diagnostic: { failure_code: 'PROJECT_MANAGEMENT_PRESENTATION_FAILED' } } };
          }
          const viewMethod = method.startsWith('settings.') ? 'settings.view' : 'registration.view';
          return { ...result, operation: receipt.result.operation,
            draft: (await rpc(viewMethod, { draft_id: initial.result.draft_id })).result };
        }
        if (receipt && !sent) {
          updates.onmessage({ kind: 'progress', workerId, response: receipt });
          sent = true;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return { ...result, followFailure: { kind: 'process_exit', detail: 'Originating Runner exited' } };
    }
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  }, { interactive, eventOnly, requestFailure, activity, renamed, nested });
  await page.goto('/?project-management');
  if (interactive === 'godot') return;
  await expect(page.getByRole('button', { name: renamed ? 'Renamed' : 'Game', exact: true })).toBeEnabled();
}

const show = (page, destination) =>
  page.evaluate(destination => window.managementFixture.navigateTo({ page: destination }), destination);

const projectedResults = page => page.evaluate(() => window.managementFixture.updates.at(-1)?.results);

test('Godot inventory opens and refreshes without reading projects or releases', async ({ page }) => {
  await openManagement(page, 'godot');
  const root = page.locator('#engine-root');
  await expect(root).toHaveValue('D:/Godot');
  await root.fill('unsaved');
  await page.locator('[data-engine-refresh]').click();
  await expect(root).toHaveValue('D:/Godot');
  await expect(page.locator('[data-engine-refresh]')).toBeEnabled();
  expect(await page.evaluate(() => window.managementFixture.requests.map(([method, params]) =>
    [method, params.operation]))).toEqual([['godot.manage', 'view'], ['godot.manage', 'view']]);
  await show(page, 'management');
  await expect(page.getByRole('button', { name: 'Game', exact: true })).toBeEnabled();
});

import { multiCases } from './project-multi.mjs';
multiCases(openManagement);

test('Godot layout keeps path and default above the list and selected details', async ({ page }) => {
  await openManagement(page, 'godot');
  await expect(page.locator('#engine-root')).toHaveValue('D:/Godot');
  await page.evaluate(() => {
    window.managementFixture.editors = ['4.4-stable', '4.5-stable'].map(tag => ({
      key: tag, tag, edition: 'standard', removal: 'remove', templates: { status: 'missing' },
      executable: 'D:/Godot/' + tag + '/Godot.exe', actions: ['remove'],
    }));
  });
  await page.locator('[data-engine-refresh]').click();
  await page.locator('.engine-item').last().click();
  await expect(page.locator('.engine-details')).toContainText('D:/Godot/4.5-stable/Godot.exe');
  for (const width of [1040, 535]) {
    await page.setViewportSize({ width, height: 520 });
    const [root, current, item, add, remove, details] = await Promise.all([
      '#engine-root', '.engine-default', '.engine-item', '.engine-add', '.engine-remove', '.engine-details',
    ].map(selector => page.locator(selector).first().boundingBox()));
    expect(root.y).toBeLessThan(current.y);
    expect(current.y + current.height).toBeLessThanOrEqual(item.y);
    for (const control of [item, add, remove]) expect(control.x + control.width).toBeLessThan(details.x);
    expect(await page.locator('.engine-management').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});

test('Godot choice uses the draft worker and replaces only the selected fields', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, undefined, [], false, 'godot');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  const name = page.locator('[data-entry-id="name"] input');
  const version = page.locator('[data-entry-id$=".version"] input');
  await name.fill('In progress');
  await version.fill('staged');
  await page.locator('[data-engine-choose]').click();
  await page.locator('[data-engine-cancel]').click();
  await expect(version).toHaveValue('staged');
  await page.locator('[data-engine-choose]').click();
  await page.locator('.engine-picker .engine-item').click();
  await expect(version).toHaveValue('4.5.1-stable');
  await expect(name).toHaveValue('In progress');
  const calls = await page.evaluate(() => window.managementFixture.assignments.filter(row => row.method === 'godot.product'));
  expect(calls.map(row => row.params.operation)).toEqual(['view', 'cancel', 'view', 'select']);
  for (const call of calls) expect(call).toMatchObject({ workerId: 2, params: { draft_id: 'settings', interaction_id: 'exact' } });
});

test('projects Settings Apply failure with the exact admitted operation', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, 'live-apply-failed');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect.poll(() => projectedResults(page)).toMatchObject([
    { operationId: 'live-configuration', effect: 'settings', project: 'Game', outcome: 'failed' },
  ]);
  const log = page.locator('.project-log');
  await expect(log.locator('[data-log-operation="live-configuration"]')).toContainText('Game');
  await log.getByRole('button', { name: 'Management log' }).click();
  await expect(log.getByRole('separator')).toBeVisible();
  await expect(log.locator('[data-status="failed"]')).toBeVisible();
  await expect(page.locator('.project-return')).toBeInViewport();
});

test('projects Link failure with the exact admitted operation', async ({ page }) => {
  await openManagement(page, false, 'late');
  await show(page, 'link');
  await page.getByRole('button', { name: 'Run registration' }).click();
  await expect(page.locator('.project-registration-activity')).toHaveAttribute('data-operation-terminal', 'false');
  await page.evaluate(() => window.managementFixture.terminal(1, 'failed'));
  await expect.poll(() => projectedResults(page)).toMatchObject([
    { operationId: '[1,"attempt"]', effect: 'link', project: 'Fresh', outcome: 'failed' },
  ]);
});

for (const outcome of ['rejected', 'unsent', 'unverified']) {
  test(`execution request ${outcome} is navigable before Runner supplies an operation ID`, async ({ page }) => {
    await openManagement(page, false, false, outcome);
    await show(page, 'new');
    await page.getByRole('button', { name: 'Start creation' }).click();
    const latest = () => page.evaluate(() => window.managementFixture.updates.at(-1));
    await expect.poll(latest).toMatchObject({ results: [], requestFailures: [{ outcome }] });
    const [failure] = (await latest()).requestFailures;
    expect(failure.operationId).toBeUndefined();
    await expect(page.locator('[data-operation-id]')).toHaveCount(0);
    const activity = page.locator('.project-registration-activity');
    await expect(activity).toHaveAttribute('data-request-id', /.+/);
    await expect(activity.getByRole('button', { name: 'Open log' })).toHaveCount(0);
    await activity.getByRole('button', { name: 'Check result' }).click();
    await expect(page.locator('.project-operation-screen')).toContainText(failure.code);
    await page.locator('.project-operation-screen').getByRole('button', { name: 'Back' }).click();
    await page.evaluate(id => window.managementFixture.navigate(id), failure.requestNoticeId);
    const panel = page.locator('[data-request-diagnostic]');
    await expect(panel).toBeFocused();
    await expect(panel).toContainText(failure.code);
    if (outcome === 'rejected') {
      const detail = panel.locator('details');
      await detail.locator('summary').click();
      for (const text of ['FIXTURE_CHILD', 'project.json', 'NATIVE_JOIN_FAILED', 'session.lock',
        'native error', 'The process cannot access the file', 'PermissionError', 'winerror', 'reader.py', 'read_project']) {
        await expect(detail).toContainText(text);
      }
      await panel.getByRole('button', { name: 'Copy' }).click();
      const copied = await page.evaluate(() => JSON.parse(window.managementFixture.clipboard));
      expect(copied.child_details).toEqual({ native_error: 32,
        errors: [{ code: 'NATIVE_JOIN_FAILED', path: 'C:\\Fixture\\session.lock' }] });
      expect(copied.exception_chain[0]).toMatchObject({ errno: 13, winerror: 32,
        traceback: expect.arrayContaining([{ path: 'C:\\Fixture\\reader.py', function: 'read_project', line: 4 }]) });
      expect(copied.child_path).toBe('C:\\Fixture\\project.json');
    }
    if (outcome === 'unverified') {
      await page.getByRole('button', { name: 'Connect to Runner', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
      await page.evaluate(() => {
        window.managementFixture.terminal(1);
        window.managementFixture.terminal(1);
      });
      await expect.poll(latest).toMatchObject({ requestFailures: [],
        results: [{ operationId: JSON.stringify([1, 'attempt']), outcome: 'success', effect: 'create' }] });
      const observed = await page.evaluate(() => ({
        results: window.managementFixture.updates.flatMap(update => update.results),
        executionCalls: window.managementFixture.requests.filter(([method]) => method === 'registration.invoke').length,
      }));
      expect(observed.results).toHaveLength(1);
      expect(observed.executionCalls).toBe(1);
      await expect(panel).toHaveCount(0);
    }
  });
}

test('uses Runner input, SSH readiness, confirmation choices, and Back', async ({ page }) => {
  await openManagement(page, true);
  await show(page, 'new');
  await page.getByLabel('Count', { exact: true }).fill('42');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'SSH readiness' })).toBeVisible();
  await expect(page.getByText('fixture-public-key')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Unavailable choice' })).toBeDisabled();
  await page.getByRole('button', { name: 'Verify SSH' }).click();
  await expect(page.getByText('Existing value changes')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm replacement' }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('[data-registration-screen="closed"]')).toBeVisible();
  const requests = await page.evaluate(() => window.managementFixture.requests
    .filter(([method]) => ['registration.invoke', 'registration.submit', 'registration.back'].includes(method)));
  expect(requests).toEqual([
    ['registration.submit', { draft_id: 'draft', interaction_id: 'typed', value: 42 }],
    ['registration.invoke', { draft_id: 'draft', interaction_id: 'input-attempt', action_id: 'verify' }],
    ['registration.invoke', { draft_id: 'draft', interaction_id: 'ssh-attempt', action_id: 'confirm' }],
    ['registration.back', { draft_id: 'draft', interaction_id: 'confirmation-attempt' }],
  ]);
});

test('keeps folder creation in the native dialog and retains typed paths', async ({ page }) => {
  await openManagement(page, 'create-folder');
  await show(page, 'new');
  const folder = page.getByRole('textbox', { name: 'Project Folder' });
  await folder.fill('staged-location');
  await expect(page.locator('[data-registration-draft] form')).toHaveAttribute('autocomplete', 'off');
  await expect(page.getByRole('button', { name: 'Create Folder', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Previous Menu', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Browse', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.managementFixture.dialogs)).toHaveLength(1);
  await page.evaluate(() => window.managementFixture.selectPath(null));
  await expect(folder).toHaveValue('staged-location');
  await expect(folder).toBeFocused();
  await expect(page.locator('[data-kind="path_choice"]')).toHaveCount(0);
});

test('stages the native folder choice and keeps current text on cancel or late return', async ({ page }) => {
  await openManagement(page, 'inline-information');
  await show(page, 'new');
  const folder = page.getByRole('textbox', { name: 'Project Folder' });
  const browse = page.getByRole('button', { name: 'Browse', exact: true });
  const dialogs = () => page.evaluate(() => window.managementFixture.dialogs);
  const choose = path => page.evaluate(path => window.managementFixture.selectPath(path), path);
  const mutations = () => page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    ['registration.invoke', 'registration.submit', 'registration.back'].includes(method)));
  await folder.fill('typed-folder');
  await browse.click();
  await expect.poll(dialogs).toEqual([expect.objectContaining({ directory: true, multiple: false, defaultPath: 'C:/fixture' })]);
  await choose(null);
  await expect(folder).toHaveValue('typed-folder');
  await expect(folder).toBeFocused();
  await browse.click();
  await folder.fill('newer-folder');
  await choose('C:/fixture/late');
  await expect(browse).toBeEnabled();
  await expect(folder).toHaveValue('newer-folder');
  await browse.click();
  await page.evaluate(() => window.managementFixture.emit(null, 'project-management-hidden'));
  await show(page, 'new');
  await choose('C:/fixture/hidden-result');
  await expect(browse).toBeEnabled();
  await expect(folder).toHaveValue('newer-folder');
  await browse.click();
  await choose('C:/fixture/chosen');
  await expect(folder).toHaveValue('C:/fixture/chosen');
  expect(await mutations()).toHaveLength(0);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect.poll(mutations).toContainEqual(['registration.submit',
    { draft_id: 'draft', interaction_id: 'inline-1', value: 'C:/fixture/chosen' }]);
});

test('inline information retains staged edits and resumes after the rejected field', async ({ page }, info) => {
  await openManagement(page, 'inline-information');
  await show(page, 'new');
  const name = page.getByRole('textbox', { name: 'Project Name', exact: true });
  const product = page.getByRole('textbox', { name: 'Product Display Name (optional)' });
  const organization = page.getByRole('textbox', { name: 'Organization Name' });
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await expect(organization).toHaveValue('');
  await expect(page.locator('.registration-commands').getByRole('button', { name: 'Continue' })).toBeInViewport();
  await page.screenshot({ path: info.outputPath('registration-wide.png') });
  await page.setViewportSize({ width: 520, height: 380 });
  await page.evaluate(() => window.managementFixture.emit({ language: 'en', theme: 'black' }, 'project-management-appearance'));
  await expect(page.locator('.project-screens')).toHaveAttribute('data-theme', 'black');
  await organization.scrollIntoViewIfNeeded();
  await expect(next).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.registration-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('registration-narrow.png') });
  await expect(page.getByText(/Pending registrations cannot run/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Design|Art) Run$/ })).toHaveCount(0);
  await page.evaluate(() => window.managementFixture.language('ko'));
  await expect(page.getByRole('textbox', { name: '조직명', exact: true })).toHaveValue('');
  await page.evaluate(() => window.managementFixture.language('en'));
  await expect(organization).toBeVisible();
  await name.pressSequentially('/invalid');
  await expect(product).toHaveValue('/invalid');
  await name.fill('Temporary name');
  await expect(product).toHaveValue('Temporary name');
  await name.fill('/invalid');
  await expect(product).toHaveValue('/invalid');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => navigator.clipboard.writeText('Temporary display'));
  await product.press('Control+a');
  await product.press('Control+v');
  await expect(product).toHaveValue('Temporary display');
  await product.press('Control+a');
  await product.press('Backspace');
  await page.evaluate(() => navigator.clipboard.writeText('Retained organization'));
  await organization.press('Control+v');
  await expect(organization).toHaveValue('Retained organization');
  const mutations = () => page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    method === 'registration.invoke' || method === 'registration.submit'));
  expect(await mutations()).toHaveLength(0);
  await next.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-entry-id="__project_id__"]').getByLabel('Actual result')).toHaveCount(0);
  await page.locator('.project-registration-activity').getByRole('button', { name: 'Check result' }).click();
  await expect(page.locator('.project-operation-screen').getByLabel('Actual result')).toHaveText('Use a valid Project Name.');
  await page.locator('.project-operation-screen').getByRole('button', { name: 'Back' }).click();
  await expect(organization).toHaveValue('Retained organization');
  expect(await mutations()).toHaveLength(2);
  await name.fill('Fixed');
  await organization.fill('invalid organization');
  await next.click();
  await expect(organization).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveValue('Fixed');
  await organization.fill('Retained organization');
  await next.click();
  await expect(page.getByRole('heading', { name: 'Project Type' })).toBeVisible();
  expect((await mutations()).filter(([method]) => method === 'registration.submit').map(([, p]) => p.value))
    .toEqual(['/invalid', 'Fixed', '', 'invalid organization', 'Retained organization']);
  expect((await mutations()).filter(([method]) => method === 'registration.invoke').map(([, p]) => p.action_id))
    .toEqual(['__project_id__', 'project.metadata.product_name', 'project.metadata.organization_name', 'continue']);
});

test('inline information stops when the updated view does not match the terminal receipt', async ({ page }) => {
  await openManagement(page, 'inline-information');
  await show(page, 'new');
  await page.getByRole('textbox', { name: 'Project Name', exact: true }).fill('uncertain');
  await page.getByRole('textbox', { name: 'Organization Name' }).fill('Unsubmitted organization');
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await next.click();
  await expect(next).toBeDisabled();
  await expect(page.getByText('Registration controls are unavailable on this Runner connection.')).toBeVisible();
  const values = await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    method === 'registration.submit').map(([, params]) => params.value));
  expect(values).toEqual(['uncertain']);
});

test('submits the mirrored Product Display Name as an actual value', async ({ page }) => {
  await openManagement(page, 'inline-information');
  await show(page, 'new');
  const name = page.getByRole('textbox', { name: 'Project Name', exact: true });
  const product = page.getByRole('textbox', { name: 'Product Display Name' });
  await name.fill('Initial');
  await expect(product).toHaveValue('Initial');
  await name.fill('Renamed');
  await expect(product).toHaveValue('Renamed');
  await page.getByRole('textbox', { name: 'Organization Name' }).fill('Fixture');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Project Type' })).toBeVisible();
  const values = await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    method === 'registration.submit').map(([, params]) => params.value));
  expect(values).toEqual(['Renamed', 'Renamed', 'Fixture']);
});

for (const kind of ['new', 'link']) {
  test(kind + ' wizard navigates directly in both directions between visited phases', async ({ page }) => {
    await openManagement(page, kind + '-wizard');
    await show(page, kind);
    const steps = page.getByRole('navigation', { name: 'Registration steps' }).getByRole('button');
    await expect(steps).toHaveText(kind === 'new'
      ? ['1Project Information', '2Project Type', '3SCM', '4Add-ons', '5Review', '6Create']
      : ['1Project Information', '2Project Folder', '3SCM', '4Version Management', '5Review', '6Link']);
    await expect(steps.nth(2)).toBeDisabled();
    await expect(steps.nth(1)).toHaveAttribute('data-available', 'true');
    await expect(steps.nth(1)).toBeDisabled();
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(steps.nth(1)).toHaveAttribute('aria-current', 'step');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');
    await expect(steps.first()).toHaveAttribute('data-completed', 'true');
    await expect(steps.first()).toContainText('✓');
    await show(page, 'management');
    await expect(page.getByRole('heading', { name: 'Latest Project activity' })).toBeVisible();
    await show(page, kind);
    await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');
    await steps.first().click();
    await expect(steps.nth(2)).toHaveAttribute('data-visited', 'true');
    await expect(steps.nth(2)).toHaveAttribute('data-completed', 'false');
    await expect(steps.nth(2)).toBeEnabled();
    await expect(steps.first()).toHaveAttribute('aria-current', 'step');
    await steps.nth(2).click();
    await expect(steps.nth(2)).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('.project-registration-activity')).toBeEmpty();
    expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
      ['registration.back', 'registration.navigate'].includes(method)))).toEqual([
      ['registration.navigate', { draft_id: 'draft', interaction_id: 'step-2',
        phase_id: kind === 'new' ? 'new_project_information' : 'link_existing_project_information' }],
      ['registration.navigate', { draft_id: 'draft', interaction_id: 'step-3',
        phase_id: kind === 'new' ? 'new_project_scm' : 'link_existing_scm' }],
    ]);
    expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
      method === 'registration.open').length)).toBe(1);
    if (kind === 'link') {
      await expect(page.getByRole('combobox', { name: 'Source control' })).toHaveValue('scm:git');
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(steps.nth(3)).toHaveAttribute('aria-current', 'step');
      expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
        method === 'registration.invoke').at(-1))).toEqual([
        'registration.invoke', { draft_id: 'draft', interaction_id: 'step-4', action_id: 'scm:git' },
      ]);
    }
  });
}

test('assigns a projected registration field with its typed continuation', async ({ page }) => {
  await openManagement(page, 'new-wizard');
  await show(page, 'new');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const toggle = page.getByRole('checkbox', { name: 'Example option' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  expect(await page.evaluate(() => window.managementFixture.requests.filter(([method, params]) =>
    method === 'registration.set' || params.action_id === 'option'))).toEqual([
    ['registration.set', { draft_id: 'draft', interaction_id: 'step-1', action_id: 'option', value: true }],
  ]);
});

test('uses the current New Project Type choice and presents help locally', async ({ page }) => {
  await openManagement(page, 'new-wizard');
  await show(page, 'new');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const type = page.getByRole('combobox', { name: 'Project Type' });
  await expect(type.getByRole('option')).toHaveCount(4);
  await type.selectOption('type:WebApp');
  await expect(type).toHaveValue('type:WebApp');
  const requests = () => page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    method === 'registration.invoke'));
  const emitted = await requests();
  expect(emitted.at(-1)).toEqual([
    'registration.invoke', { draft_id: 'draft', interaction_id: 'step-1', action_id: 'type:WebApp' },
  ]);
  const help = page.getByRole('button', { name: 'About this project type' });
  await help.click();
  await page.getByRole('button', { name: 'Guidance for WebApp' }).click();
  await expect(help).toHaveAttribute('aria-expanded', 'false');
  expect(await requests()).toEqual(emitted);
});

test('stages a nested numeric setting and submits it before sidebar navigation', async ({ page }) => {
  await openManagement(page, 'new-wizard');
  await show(page, 'new');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const count = page.getByRole('spinbutton', { name: 'Count', exact: true });
  await expect(count).toHaveValue('4');
  await expect(page.locator('[data-entry-id="count"]')).toHaveAttribute('data-depth', '2');
  await count.fill('12');
  const profile = page.getByRole('button', { name: 'Profile' });
  const before = await page.evaluate(() => window.managementFixture.requests.length);
  await profile.click();
  await expect(count).toHaveCount(0);
  await profile.click();
  await expect(count).toHaveValue('12');
  expect(await page.evaluate(() => window.managementFixture.requests.length)).toBe(before);
  const requests = () => page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    ['registration.set', 'registration.navigate'].includes(method)));
  expect(await requests()).toHaveLength(0);
  await page.locator('[data-phase="new_project_information"]').click();
  await expect(page.locator('[data-phase="new_project_information"]')).toHaveAttribute('aria-current', 'step');
  expect(await requests()).toEqual([
    ['registration.set', { draft_id: 'draft', interaction_id: 'step-1', action_id: 'count', value: 12 }],
    ['registration.navigate', { draft_id: 'draft', interaction_id: 'step-2', phase_id: 'new_project_information' }],
  ]);
});

test('a pre-admission field rejection supersedes previous registration activity', async ({ page }) => {
  await openManagement(page, 'new-wizard', false, 'field');
  await show(page, 'new');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const count = page.getByRole('spinbutton', { name: 'Count', exact: true });
  await count.fill('12');
  await count.press('Enter');
  const activity = page.locator('.project-registration-activity');
  await expect(activity).toHaveAttribute('data-operation-outcome', 'rejected');
  expect(await activity.getAttribute('data-operation-id')).toBeNull();
  await expect(activity.getByRole('button', { name: 'Open log' })).toHaveCount(0);
  await expect(count).toHaveValue('12');
  await activity.getByRole('button', { name: 'Check result' }).click();
  await expect(page.locator('.project-operation-screen')).toContainText('FIELD_REQUEST_REJECTED');
});

test('returns focus to an inline field when its Submit button disappears', async ({ page }) => {
  await openManagement(page, 'new-wizard');
  await show(page, 'new');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const count = page.getByRole('spinbutton', { name: 'Count', exact: true });
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  await count.fill('12');
  await submit.click();
  await expect(submit).toHaveCount(0);
  await expect(count).toBeFocused();
  await expect(count).toHaveValue('12');
});

test('continues with the accepted Link folder after a direct visit', async ({ page }) => {
  await openManagement(page, 'link-wizard');
  await show(page, 'link');
  const next = page.getByRole('button', { name: 'Continue', exact: true });
  await next.click();
  await expect(page.getByRole('heading', { name: 'Project Folder' })).toBeVisible();
  await next.click();
  await expect(page.getByRole('heading', { name: 'SCM' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Registration steps' }).getByRole('button', { name: /Project Folder/ }).click();
  const folder = page.getByRole('textbox', { name: 'Project Folder' });
  await expect(folder).toHaveValue('accepted-folder');
  await expect(next).toBeEnabled();
  await expect(folder).toBeFocused();
  await next.click();
  await expect(page.getByRole('heading', { name: 'SCM' })).toBeVisible();
  const forward = await page.evaluate(() => window.managementFixture.requests
    .filter(([, params]) => ['step-3', 'step-4'].includes(params.interaction_id)));
  expect(forward.filter(([method]) => ['registration.invoke', 'registration.submit'].includes(method))).toEqual([
    ['registration.invoke', { draft_id: 'draft', interaction_id: 'step-3', action_id: '__folder_path__' }],
    ['registration.submit', { draft_id: 'draft', interaction_id: 'step-4', value: 'accepted-folder' }],
  ]);
});

test('passes only the selected Data Sheet path through the advertised continuation', async ({ page }) => {
  await openManagement(page, 'data-sheet-picker');
  await show(page, 'new');
  const trace = () => page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    ['registration.invoke', 'registration.submit', 'registration.back'].includes(method)));
  const dialogs = () => page.evaluate(() => window.managementFixture.dialogs);
  await page.getByRole('button', { name: 'Browse credentials' }).click();
  await expect.poll(dialogs).toEqual([expect.objectContaining({ directory: false, multiple: false,
    defaultPath: 'C:/fixture', filters: [{ name: 'JSON', extensions: ['json'] }] })]);
  expect(await trace()).toEqual([]);
  await page.evaluate(() => window.managementFixture.selectPath('C:/fixture/mock.json'));
  await expect.poll(trace).toEqual([
    ['registration.invoke', { draft_id: 'draft', interaction_id: 'typed', action_id: 'direct_file' }],
    ['registration.submit', { draft_id: 'draft', interaction_id: 'path-1', value: 'C:/fixture/mock.json' }],
  ]);
  await page.getByRole('button', { name: 'Deployment path' }).click();
  await expect.poll(dialogs).toHaveLength(2);
  expect((await dialogs())[1]).toMatchObject({ directory: true, defaultPath: 'C:/fixture' });
  await page.evaluate(() => window.managementFixture.selectPath(null));
  await expect(page.getByRole('button', { name: 'Deployment path' })).toBeFocused();
  expect(await trace()).toHaveLength(2);
  await page.getByRole('button', { name: 'Deployment path' }).click();
  await expect.poll(dialogs).toHaveLength(3);
  await page.evaluate(() => window.managementFixture.selectPath('C:/fixture/output'));
  await expect.poll(trace).toContainEqual(['registration.submit',
    { draft_id: 'draft', interaction_id: 'path-3', value: 'C:/fixture/output' }]);
});

test('Project list scroll keeps search reachable and long names intact', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 480 });
  await page.addInitScript(() => {
    window.extraProjects = Array.from({ length: 30 }, (_, index) => ({
      owner: 'Project', project: 'Long Project name for the navigation panel ' + index,
    }));
  });
  await openManagement(page);
  const search = page.getByRole('searchbox');
  const before = await search.boundingBox();
  await page.getByRole('button', { name: 'Workspace', exact: true }).press('Shift+F10');
  await expect(page.getByRole('menu')).toHaveCount(0);
  const label = 'Long Project name for the navigation panel 29';
  const last = page.getByRole('button', { name: label, exact: true });
  await last.focus();
  await expect(last).toBeInViewport();
  await expect(last).toHaveAttribute('title', label);
  expect(await search.boundingBox()).toEqual(before);
  await search.fill('panel 29');
  await expect(page.locator('.management-projects li')).toHaveText([label]);
});

test('Compact Project panes keep activity, form and commands accessible', async ({ page }, info) => {
  await openManagement(page, 'settings-controls', false, undefined, [
    { request_id: 'live', sequence: 2, project: 'Game', operation: 'project_update', state: 'running',
      terminal: false, last_progress: { event: 'progress', message: 'Preparing files' } },
    { request_id: 'done', sequence: 1, project: 'Other', operation: 'settings_apply', state: 'completed',
      terminal: true, outcome: 'success', completed_at: '2026-12-01T05:06:00Z' },
  ]);
  for (const [width, theme] of [[1280, 'light'], [650, 'black']]) {
    await page.setViewportSize({ width, height: 540 });
    await page.evaluate(theme => window.managementFixture.emit({ theme, language: 'en' }, 'project-management-appearance'), theme);
    const table = page.locator('.project-activity-list');
    await expect(table.getByRole('columnheader')).toHaveText(['Project', 'Latest task', 'Status', 'Processed at']);
    await expect(table.getByText('Preparing files')).toBeVisible();
    expect((await page.locator('.management-projects').boundingBox()).width).toBeLessThanOrEqual(260);
    await page.screenshot({ path: info.outputPath(theme + '-activity.png') });
    await page.getByRole('button', { name: 'Game', exact: true }).click();
    const pane = page.locator('.settings-pane:visible');
    await expect(pane.locator('.settings-commands')).toBeInViewport();
    await page.screenshot({ path: info.outputPath(theme + '-settings.png') });
    expect(await pane.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await pane.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect(pane.locator('.settings-commands')).toBeInViewport();
    await page.locator('.project-return').click();
  }
});

test('shows only the latest durable record and reuses its outcome details', async ({ page }) => {
  const failed = { request_id: 'failed-apply', project: 'Game', operation: 'settings_apply', sequence: 1,
    terminal: true, state: 'failed', detail: { outcome: 'partial', diagnostic: {
      actual_result: 'Publication stopped', recommended_next_action: 'Check the configured destination',
      failed_stage: 'push_fixture',
    } } };
  await openManagement(page, false, false, undefined, [failed]);
  const problem = page.locator('[data-operation-id="failed-apply"]');
  await expect(problem).toContainText('Time unavailable');
  await expect(problem).toContainText('Publication stopped');
  await problem.locator('.management-diagnostic summary').click();
  await expect(problem.getByText('push_fixture', { exact: true })).toBeVisible();
  await problem.getByRole('button', { name: 'Diagnostic details', exact: true }).click();
  await expect(page.locator('.project-operation-screen')).toContainText('Check the configured destination');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const timestamp = '2026-12-01T05:06:00+00:00';
  await page.evaluate(timestamp => window.managementFixture.activity.push({
    request_id: 'published', project: 'Game', operation: 'publication_retry', sequence: 2,
    terminal: true, state: 'completed', completed_at: timestamp, detail: { outcome: 'success' },
  }), timestamp);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const latest = page.locator('[data-operation-id="published"]');
  await expect(problem).toHaveCount(0);
  await expect(latest).toContainText('Succeeded');
  await expect(latest.locator('time')).toHaveAttribute('datetime', timestamp);
  expect(await latest.locator('time').textContent()).toBe(await page.evaluate(timestamp => {
    const date = new Date(timestamp);
    return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'short' }).format(date);
  }, timestamp));
  expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) => method === 'operations.get')
    .map(([, params]) => params.operation_id))).toEqual(['failed-apply', 'published']);
});

test('opens the exact Update settlement and never shows a later retry for an older popup', async ({ page }) => {
  const completedAt = '2026-12-11T00:00:02+00:00';
  await openManagement(page);
  const open = timestamp => page.evaluate(({ timestamp, completedAt }) => {
    if (!window.managementFixture.activity.length) {
      window.managementFixture.activity.push({
        request_id: 'live-update', project: 'Game', operation: 'project_update', state: 'completed',
        terminal: true, completed_at: completedAt, detail: { outcome: 'success' },
      });
    }
    window.managementFixture.navigateTo({ page: 'operations', operationId: 'live-update', completedAt: timestamp });
  }, { timestamp, completedAt });
  const detail = page.locator('.project-operation-screen');
  await open('2026-12-11T00:00:01+00:00');
  await expect(detail).toContainText('The Project Update result from this notification is unavailable.');
  await expect(page.locator('[data-log-operation="live-update"]')).toHaveCount(0);
  await open(completedAt);
  await expect(detail.locator('[data-operation-id="live-update"]')).toHaveAttribute('data-operation-outcome', 'success');
  await expect(page.locator('[data-log-operation="live-update"]')).toBeVisible();
  expect(await projectedResults(page)).toEqual([]);
  expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) => method === 'operations.get')
    .map(([, params]) => params.operation_id))).toEqual(['live-update']);
});

test('observes the exact interrupted Update and shows its continuation without replay', async ({ page }) => {
  await openManagement(page, false, false, undefined, [{
    request_id: 'update-1', sequence: 1, project: 'Game', operation: 'project_update',
    state: 'running', terminal: false, detail: { outcome: 'unverified', owner_presence: 'dead' },
  }]);
  const row = page.locator('.project-activity-list [data-operation-id="update-1"]');
  await row.getByRole('button', { name: 'Diagnostic details' }).click();
  const detail = page.locator('.project-operation-screen');
  await expect(detail.locator('[data-operation-id="update-1"]')).toHaveAttribute('data-operation-outcome', 'unverified');
  expect(await projectedResults(page)).toEqual([]);
  await detail.getByText('Recovery', { exact: true }).click();
  await expect(detail.locator('code')).toContainText("--target-project 'Game' --resume-request 'update-1'");
  await expect(detail).toContainText('owning Task thread');
  await expect(detail).toContainText('Task retry requires Runner authorization for a failed or cancelled request.');
  const reads = await page.evaluate(() => window.managementFixture.requests.map(([method, params]) =>
    [method, params.operation_id ?? null]));
  expect(reads).toEqual([
    ['projects.list', null], ['operations.list', null], ['registration.capabilities', null], ['operations.get', 'update-1'],
  ]);
});

for (const state of ['failed', 'cancelled', 'blocked', 'unverified', 'completed']) {
  test(`shows conditional Update continuation for the applicable ${state} request`, async ({ page }) => {
    const terminal = state !== 'unverified';
    await openManagement(page, false, false, undefined, [{
      request_id: 'update-state', sequence: 1, project: 'Game', operation: 'project_update',
      state, terminal, outcome: state === 'blocked' ? 'rejected' : state,
      detail: { owner_presence: state === 'completed' ? 'dead' : 'unknown' },
      ...(state === 'completed' && { presentation_diagnostic: { failure_code: 'READBACK_FAILED' } }),
    }]);
    await page.locator('.project-activity-list [data-operation-id="update-state"]')
      .getByRole('button', { name: 'Diagnostic details' }).click();
    const detail = page.locator('.project-operation-screen');
    if (state === 'completed') await expect(detail.locator('code')).toHaveCount(0);
    else {
      await detail.getByText('Recovery', { exact: true }).click();
      await expect(detail).toContainText('If this request was started from the CLI');
      await expect(detail.locator('code')).toContainText("--target-project 'Game' --resume-request 'update-state'");
    }
    expect(await page.evaluate(() => window.managementFixture.requests.map(([method]) => method)))
      .toEqual(['projects.list', 'operations.list', 'registration.capabilities', 'operations.get']);
  });
}

const renamedActivity = newerPresent => async ({ page }) => {
  const record = (request_id, project, sequence, detail, summary = {}) => ({
    request_id, project, sequence, detail, operation: 'settings_apply', terminal: true, state: 'completed',
    completed_at: '2026-12-01T05:06:00Z', outcome: 'success', ...summary,
  });
  const newer = record('newer-success', 'Renamed', 5);
  await openManagement(page, false, false, undefined, [
    record('old-failure', 'Renamed', 3, {}, { outcome: 'failed', completed_at: '2026-12-03T00:00:00Z',
      diagnostic: { actual_result: 'Failed', recommended_next_action: 'Review settings' } }),
    record('older-game', 'Game', 1, { result: { renamed_from: 'Game', project_identity: 'Other' } }),
    record('renamed-game', 'Game', 4, { result: { renamed_from: 'Game', project_identity: 'Renamed' } }),
    record('unrelated', 'Unregistered', 6, { result: { renamed_from: 'Game', project_identity: 'Renamed' } }),
    record('checkpoint-only', 'Former Other', 2, { evidence: [
      { boundary: 'identity_rename_completed', payload: { identity: 'Other' } },
    ] }),
    record('unmatched-update', 'Game', 8, {}, { operation: 'project_update' }),
    ...(newerPresent ? [newer] : []),
  ], true);
  const rows = page.locator('.project-activity-list [data-operation-id]');
  await expect(rows.locator('strong')).toHaveText(['Renamed', 'Other']);
  await expect(rows.first()).toHaveAttribute('data-operation-id', newerPresent ? newer.request_id : 'renamed-game');
  await expect(rows.last()).toHaveAttribute('data-operation-id', 'checkpoint-only');
  if (!newerPresent) await page.evaluate(item => window.managementFixture.activity.unshift(item), newer);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(rows.first()).toHaveAttribute('data-operation-id', 'newer-success');
  expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) => method === 'operations.get')
    .map(([, params]) => params.operation_id))).toEqual(['unrelated', 'renamed-game', 'checkpoint-only']);
};

test('recovers renamed Project activity with bounded exact detail requests', renamedActivity(false));
test('recovers renamed Project activity while retaining a newer operation', renamedActivity(true));

test('refresh reloads the Project list and associates activity with an externally renamed registration', async ({ page }) => {
  await openManagement(page, false, false, undefined, [{
    request_id: 'external-rename', project: 'Game', registration_id: 'a'.repeat(32), sequence: 1,
    operation: 'settings_apply', state: 'completed', terminal: true, outcome: 'success',
  }]);
  await expect(page.locator('.project-activity-list [data-operation-id="external-rename"] strong')).toHaveText('Game');
  await page.evaluate(() => window.managementFixture.renameExternally());
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Renamed', exact: true })).toBeEnabled();
  await expect(page.locator('.project-activity-list [data-operation-id="external-rename"] strong')).toHaveText('Renamed');
  const reads = await page.evaluate(() => window.managementFixture.requests.map(([method]) => method));
  expect(reads.filter(method => method === 'projects.list')).toHaveLength(2);
  expect(reads.filter(method => method === 'operations.list')).toHaveLength(2);
});

test('projects Unlink failure from the exact terminal result and retains the Project', async ({ page }) => {
  await openManagement(page, 'unlink-removal', false, 'unlink-failed');
  await show(page, 'unlink');
  await page.locator('.project-connection-screen:visible').getByRole('button', { name: 'Remove registration · Game', exact: true }).click();
  await expect.poll(() => projectedResults(page)).toMatchObject([
    { operationId: '[1,"unlink-attempt-2"]', effect: 'unlink', project: 'Game', outcome: 'failed' },
  ]);
  await show(page, 'management');
  await expect(page.locator('.management-projects').getByRole('button', { name: 'Game', exact: true })).toBeVisible();
});

test('refreshes Unlink on re-entry, explicit request, and stale selection without replay', async ({ page }, info) => {
  await openManagement(page, 'unlink-refresh');
  const requests = () => page.evaluate(() => window.managementFixture.requests);
  const update = name => page.evaluate(name => window.managementFixture.eligibility(name), name);
  await show(page, 'unlink');
  await expect(page.locator('.project-connection-screen nav')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('unlink.png') });
  await expect(page.getByText('Removing a registration leaves the Project source files in place.')).toBeVisible();
  await expect(page.getByRole('note').filter({ hasText: 'Remove local registration settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove registration · Game', exact: true }).click({ trial: true });
  await show(page, 'management');
  await update('New eligible');
  await show(page, 'unlink');
  await expect(page.getByRole('button', { name: 'Remove registration · New eligible', exact: true })).toBeVisible();
  await update('Explicit refresh');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove registration · Explicit refresh', exact: true })).toBeVisible();
  await update('Fresh choice required');
  await page.evaluate(() => window.managementFixture.supersedeUnlink());
  await page.getByRole('button', { name: 'Remove registration · Explicit refresh', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove registration · Fresh choice required', exact: true })).toBeVisible();
  expect((await requests()).filter(([method]) => method === 'registration.invoke').map(([, params]) => params.action_id))
    .toEqual(['Explicit refresh']);
  expect((await requests()).filter(([method]) => method === 'registration.refresh').map(([, params]) => params.interaction_id))
    .toEqual(['typed', 'eligible-1', 'eligible-2', 'superseding-view']);
  expect((await requests()).filter(([method]) => method === 'registration.view'))
    .toEqual([['registration.view', { draft_id: 'draft', language: 'en' }]]);
});

test('clears Settings selection and eligibility after removal and opens fresh Settings for the same name', async ({ page }) => {
  await openManagement(page, 'unlink-removal');
  const project = page.locator('.management-projects').getByRole('button', { name: 'Game', exact: true });
  await project.click();
  await expect(project).toHaveAttribute('aria-current', 'true');
  await show(page, 'unlink');
  await page.locator('.project-connection-screen:visible').getByRole('button', { name: 'Remove registration · Game', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Project unlinked' })).toBeVisible();
  await expect.poll(() => projectedResults(page)).toMatchObject([
    { operationId: '[1,"unlink-attempt-2"]', effect: 'unlink', project: 'Game', outcome: 'success' },
  ]);
  await show(page, 'management');
  await expect(project).toHaveCount(0);
  await expect(page.locator('.management-projects [aria-current="true"]')).toHaveCount(0);
  await show(page, 'unlink');
  await expect(page.locator('.project-connection-screen:visible').getByRole('button', { name: 'Other' })).toBeVisible();
  await expect(page.locator('.project-connection-screen:visible').getByRole('button', { name: 'Game' })).toHaveCount(0);
  await show(page, 'management');
  await page.evaluate(() => window.managementFixture.replaceRegistration());
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(project).not.toHaveAttribute('aria-current', 'true');
  await project.click();
  await expect.poll(() => page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    method === 'settings.open').length)).toBe(2);
});

test('opens the original Settings receipt and preserves success without a refreshed baseline', async ({ page }) => {
  const presentation = { failure_code: 'PROJECT_MANAGEMENT_PRESENTATION_FAILED',
    guidance: 'Reopen to refresh Settings.', operation: 'settings.refresh',
    payload: { child_failure_code: 'READBACK_FAILED', access_token: 'secret fixture value' } };
  await openManagement(page, 'settings-controls', false, undefined, [{
    request_id: 'original-apply', sequence: 1, project: 'Game', operation: 'settings_apply',
    state: 'completed', terminal: true, outcome: 'success', detail: {
      result: { publication: { outcome: 'published' }, presentation_diagnostic: presentation },
    },
  }], false, 'retained');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  await page.locator('.management-settings').getByText('Recovery', { exact: true }).click();
  await expect(page.getByText('accepted-revision')).toBeVisible();
  const log = page.locator('.project-log');
  await log.getByRole('button', { name: 'Management log' }).click();
  await expect(log.locator('[data-log-operation="original-apply"] [data-status="success"]')).toBeVisible();
  await expect(page.locator('.settings-pane:visible .settings-commands')).toBeInViewport();
  await page.locator('.management-content details.management-operations > summary').click();
  await page.getByRole('button', { name: 'Diagnostic details', exact: true }).click();
  const detail = page.locator('.project-operation-screen');
  await expect(detail.locator('[data-operation-id="original-apply"]')).toHaveAttribute('data-operation-outcome', 'success');
  await expect(detail.locator('.management-diagnostic > p')).toHaveText('Reopen to refresh Settings.');
  await detail.getByRole('button', { name: 'Open log' }).first().click();
  await expect(log.locator('.management-presentation')).toContainText('Reopen to refresh Settings.');
  await expect(log.locator('[data-status="success"]')).toBeVisible();
  await log.getByText('Result', { exact: true }).click();
  await expect(log.getByText('published')).toBeVisible();
  await expect(log).not.toContainText('secret fixture value');
  await detail.locator('.management-diagnostic summary').click();
  await expect(detail.locator('.management-diagnostic').getByText('READBACK_FAILED')).toBeVisible();
  await detail.locator('.management-diagnostic').getByRole('button', { name: 'Copy', exact: true }).click();
  expect(await page.evaluate(() => window.managementFixture.clipboard)).toContain('READBACK_FAILED');
  expect(await page.evaluate(() => window.managementFixture.clipboard)).not.toContain('secret fixture value');
  await expect(detail.getByText('secret fixture value')).toHaveCount(0);
  const reads = await page.evaluate(() => window.managementFixture.requests
    .filter(([method]) => method === 'operations.get' || method === 'settings.apply'));
  expect(reads).toEqual([['operations.get', { operation_id: 'original-apply' }]]);
});

test('keeps separate receipt, result and checkpoint diagnostics on readback', async ({ page }) => {
  const issue = operation => ({ failure_code: 'PROJECT_MANAGEMENT_PRESENTATION_FAILED', operation, actual_result: operation });
  await openManagement(page, 'settings-controls', false, undefined, [{
    request_id: 'original-apply', sequence: 1, project: 'Game', operation: 'settings_apply',
    state: 'failed', terminal: true, outcome: 'partial', detail: {
      presentation_diagnostic: issue('project.view'),
      result: { failure_code: 'PRIMARY_FAILURE', actual_result: 'second copy failed',
        presentation_diagnostic: issue('settings.refresh') },
      evidence: ['settings.progress', 'settings.result', 'settings.refresh'].map(operation =>
        ({ boundary: 'presentation_diagnostic', payload: issue(operation) })),
    },
  }], false, 'retained');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  await page.locator('.management-content details.management-operations > summary').click();
  await page.getByRole('button', { name: 'Diagnostic details', exact: true }).click();
  const detail = page.locator('.project-operation-screen');
  await expect(detail.locator('.management-diagnostic > p')).toHaveText([
    'second copy failed', 'project.view', 'settings.refresh', 'settings.progress', 'settings.result',
  ]);
  await expect(detail.locator('.management-diagnostic strong').first()).toHaveText('PRIMARY_FAILURE');
});

test('uses only the Runner publication retry action on the originating Settings Worker', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, undefined, [], false, 'publication-only');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  await page.getByRole('button', { name: 'Retry publication', exact: true }).click();
  const actions = await page.evaluate(() => window.managementFixture.assignments
    .filter(({ method }) => method === 'settings.apply' || method === 'settings.retry_publication')
    .map(({ method, params, workerId }) => ({ method, params, workerId })));
  expect(actions).toEqual([{ method: 'settings.retry_publication', params: { draft_id: 'settings' }, workerId: 2 }]);
  await expect.poll(() => projectedResults(page)).toMatchObject([
    { operationId: 'live-configuration', effect: 'publication_retry', project: 'Game', outcome: 'success' },
  ]);
});

test('edits direct Settings fields and preserves the draft and Review across language changes', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, 'live-apply');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('invalid');
  await name.press('Enter');
  await expect(page.getByText('PROJECT_MANAGEMENT_SETTINGS_INPUT_REJECTED', { exact: true }).first()).toBeVisible();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('invalid');
  await page.evaluate(() => window.managementFixture.emit({ language: 'ko', theme: 'light' }, 'project-management-appearance'));
  const localized = page.getByRole('textbox', { name: '이름', exact: true });
  await expect(localized).toHaveValue('invalid');
  await localized.fill('Corrected');
  await localized.press('Enter');
  await expect(localized).toBeFocused();
  const count = page.getByRole('spinbutton', { name: 'Count' });
  await count.fill('7');
  await count.press('Enter');
  await page.getByRole('checkbox', { name: 'Enabled' }).check();
  await page.getByRole('combobox', { name: 'Choice' }).selectOption('1');
  await page.evaluate(() => window.managementFixture.emit({ language: 'en', theme: 'light' }, 'project-management-appearance'));
  await expect(name).toHaveValue('Corrected');
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.locator('.management-review')).toContainText('Corrected');
  await expect(page.getByText('Setting ID', { exact: true })).toBeVisible();
  await expect(page.getByText('After', { exact: true })).toBeVisible();
  await page.evaluate(() => window.managementFixture.emit({ language: 'ko', theme: 'light' }, 'project-management-appearance'));
  await expect(page.locator('.management-review')).toContainText('이름');
  await expect(page.getByText('변경 후', { exact: true })).toBeVisible();
  await expect(page.locator('.management-review dd').filter({ hasText: /^name$/ })).toHaveCount(1);
  expect(await projectedResults(page)).toEqual([]);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const calls = await page.evaluate(() => window.managementFixture.assignments);
  expect(calls.find(call => call.method === 'settings.apply')).toMatchObject({ workerId: 2, params: { review_id: 'frozen' } });
  await expect.poll(() => projectedResults(page)).toMatchObject([
    { operationId: 'live-configuration', effect: 'settings', project: 'Game', outcome: 'success' },
  ]);
});

test('Settings disclosures and help reuse the current view without Runner requests', async ({ page }) => {
  await openManagement(page, 'settings-controls');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  const group = page.getByRole('button', { name: 'Group', exact: true });
  const requests = () => page.evaluate(() => window.managementFixture.requests.length);
  const name = page.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Staged name');
  const initial = await requests();
  await page.getByRole('button', { name: 'Git credentials' }).click();
  await page.getByRole('button', { name: 'Git account' }).click();
  await expect(page.getByText('Permission has not been validated')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add credential' })).toBeVisible();
  for (let i = 0; i < 4; i++) await group.click();
  await expect(name).toHaveValue('Staged name');
  const help = page.getByRole('button', { name: 'About this project type' });
  await help.click();
  await page.getByRole('button', { name: 'Guidance for General' }).click();
  await help.click();
  await page.getByRole('heading', { name: /Settings.*Game/ }).click();
  await expect(help).toHaveAttribute('aria-expanded', 'false');
  expect(await requests()).toBe(initial);

  for (const label of ['Credential sources', 'SSH candidates']) {
    const inventory = page.getByRole('button', { name: label, exact: true });
    const before = await requests();
    await inventory.click();
    await expect(page.getByRole('button', { name: label + ' option' })).toBeVisible();
    expect(await requests()).toBe(before + 1);
    await inventory.click();
    await inventory.click();
    expect(await requests()).toBe(before + 1);
  }
  await page.getByRole('checkbox', { name: 'Enabled' }).check();
  await expect(page.getByRole('button', { name: 'Dependent control' })).toBeVisible();
  await expect(page.getByText('GitHub might reject creation')).toHaveCount(0);
  await expect(page.getByText('No organization candidates')).toHaveCount(0);
  await expect(page.getByText('Selected account: fixture')).toBeVisible();
  await page.getByRole('radio', { name: 'On', exact: true }).check();
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('combobox', { name: 'Project Type' }).selectOption('type:WebApp');
  await page.getByRole('combobox', { name: 'SCM' }).selectOption('svn');
  await expect(page.getByRole('combobox', { name: 'SCM' })).toHaveValue('svn');
  await expect(page.getByRole('option', { name: 'Perforce' })).toHaveCount(0);
  expect(await requests()).toBe(initial + 6);
  await page.getByRole('button', { name: 'BuildWeave', exact: true }).click();
  await expect(page.getByRole('button', { name: 'BuildWeave configuration' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Launch BuildWeave' })).toHaveCount(0);
  expect(await requests()).toBe(initial + 6);
  await page.getByRole('button', { name: 'Load options', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Launch BuildWeave' })).toBeVisible();
  expect(await requests()).toBe(initial + 7);
});

test('keeps Workspace SCM as a disclosure for its separate Report destination', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, undefined, [], false, 'workspace-report');
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  const scm = page.getByRole('button', { name: 'SCM', exact: true });
  const effects = () => page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    method === 'settings.invoke'));
  await scm.click();
  await expect(page.getByRole('button', { name: 'Report', exact: true })).toBeVisible();
  expect(await effects()).toEqual([]);
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await expect.poll(effects).toEqual([['settings.invoke', { draft_id: 'settings', action_id: 'child' }]]);
});

test('sets repository and branch text once per edit without opening scalar disclosures', async ({ page }) => {
  await openManagement(page, 'settings-controls');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  const fields = [
    ['Repository Name', 'repository_name', 'repo-default', 'my-repository'],
    ['Root Branch', 'root_branch', 'main', 'trunk'],
    ['Default Branch', 'default_branch', 'main', 'develop'],
  ];
  for (const [label, id, initial, value] of fields) {
    const input = page.getByRole('textbox', { name: label, exact: true });
    await expect(input).toHaveValue(initial);
    await input.fill(value);
    await input.press('Enter');
    const row = page.locator('[data-entry-id="project.scm.git.' + id + '"]');
    await expect(row.getByRole('button', { name: 'Submit' })).toBeDisabled();
    await expect(row.locator('strong')).toHaveText(label);
    await expect(row.locator('button[aria-expanded]')).toHaveCount(0);
  }
  const calls = await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    ['settings.invoke', 'settings.set'].includes(method)));
  expect(calls).toEqual(fields.map(([, id, , value]) => ['settings.set', {
    draft_id: 'settings', field_id: 'project.scm.git.' + id, value,
  }]));
  await expect(page.getByRole('button', { name: 'Browse for PR document', exact: true })).toBeVisible();
});

test('uses the Settings pickers on the originating Worker and restores focus at narrow width', async ({ page }) => {
  await page.setViewportSize({ width: 470, height: 680 });
  await openManagement(page, 'settings-controls');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  await expect(page.locator('[data-entry-id="child"]')).toHaveAttribute('data-depth', '2');
  const child = page.getByRole('button', { name: 'Open child' });
  await child.click();
  await expect(page.locator('.management-path')).toHaveText('Settings · Game · Child');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(child).toBeFocused();
  const open = id => page.locator(`[data-entry-id="${id}"] [data-picker]`).click();
  const dialogs = () => page.evaluate(() => window.managementFixture.dialogs);
  const select = path => page.evaluate(path => window.managementFixture.selectPath(path), path);
  await open('folder');
  await expect.poll(dialogs).toHaveLength(1);
  await select(null);
  await expect(page.getByRole('textbox', { name: 'Folder' })).toBeFocused();
  await open('pr');
  await expect.poll(dialogs).toHaveLength(2);
  expect((await dialogs())[1]).toMatchObject({ directory: false, defaultPath: 'C:/repo' });
  await select('C:/repo/notes.md');
  await open('browse_files');
  await expect.poll(dialogs).toHaveLength(3);
  await select('C:/test/service.json');
  await open('deployment:browse');
  await expect.poll(dialogs).toHaveLength(4);
  await select('C:/test/deploy');
  await open('folder');
  await expect.poll(dialogs).toHaveLength(5);
  await select('C:/test/relocation');
  await expect.poll(() => page.evaluate(() => window.managementFixture.assignments
    .filter(({ method, params }) => method === 'settings.submit' || ['pr', 'folder'].includes(params.field_id))
    .map(({ method, workerId, params }) => [method, workerId, params.value])))
    .toEqual([['settings.set', 2, 'C:/repo/notes.md'], ['settings.submit', 2, 'C:/test/service.json'],
      ['settings.submit', 2, 'C:/test/deploy'], ['settings.set', 2, 'C:/test/relocation']]);
});

test('keeps Runner field metadata and reloads current order once after a baseline conflict', async ({ page }) => {
  await openManagement(page);
  const game = page.getByRole('button', { name: 'Game', exact: true });
  await game.click();
  const setting = page.locator('[data-entry-id="child"]');
  await expect(page.getByRole('combobox', { name: 'Project Type' })).toBeDisabled();
  await expect(setting).not.toContainText('Value type');
  await expect(setting).toContainText('Parent setting: parent');
  await expect(setting).toContainText('Requires: required');
  await expect(setting).toContainText('Conflicts with: conflicting');
  await expect(setting).toContainText('Only one option');
  await expect(setting).toContainText('during creation only');
  await expect(setting.getByRole('checkbox')).toBeDisabled();
  await game.press('Alt+ArrowDown');
  await expect(page.locator('.management-projects li')).toHaveText(['Renamed', 'Workspace', 'Other']);
  await expect(page.locator('.management-projects [aria-current]')).toHaveText('Renamed');
  await expect(page.getByRole('alert')).toContainText('Check the current order');
  expect(await page.evaluate(() => window.managementFixture.requests.map(([method]) => method))).toEqual([
    'projects.list', 'operations.list', 'registration.capabilities', 'settings.open',
    'projects.order.capture', 'projects.order.apply', 'projects.list',
  ]);
});

test('retains rejected input in the same pending field without a Project result', async ({ page }) => {
  await openManagement(page, true);
  await show(page, 'new');
  const input = page.getByLabel('Count', { exact: true });
  await input.fill('13');
  await page.getByRole('button', { name: 'Submit', exact: true }).click();
  await expect(page.locator('[data-operation-id="rejected-input"]')).toHaveAttribute('data-operation-outcome', 'rejected');
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('13');
  await expect(input).toBeFocused();
  const updates = await page.evaluate(() => window.managementFixture.updates);
  expect(updates.every(update => !update.results.length && !update.requests.length)).toBe(true);
});

test('correlates the current Review and displays ordered progress, cancellation, and partial recovery', async ({ page }, info) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await openManagement(page);
  await show(page, 'new');
  const registration = page.locator('.project-registration-content');
  const review = registration.locator('.management-review');
  await expect(review.locator('table')).toHaveCount(0);
  await expect(review).toContainText('Fresh');
  const originalReview = await review.elementHandle();
  const bounds = await registration.boundingBox();
  await page.getByRole('button', { name: 'Start creation' }).click();
  const row = page.locator('[data-operation-id="attempt"]');
  await expect(page.getByRole('button', { name: 'Start creation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start creation' })).toBeDisabled();
  expect(await review.evaluate((node, original) => node === original, originalReview)).toBe(true);
  expect(await registration.boundingBox()).toEqual(bounds);
  await expect(row).not.toContainText('started');
  await expect(row.locator('+ .management-log')).toHaveCount(1);
  await page.evaluate(() => window.managementFixture.emit({ kind: 'event', record: {
    event: 'checkpoint', operation_id: 'attempt', interaction_id: 'attempt', draft_id: 'draft',
    stage: 'review_files', message: 'Review ready', evidence: { report_path: '/fixture/checkpoint.md', trace: 'private' },
  } }));
  await row.getByRole('button', { name: 'Cancel operation' }).click();
  await page.evaluate(() => window.managementFixture.settle());
  await expect(page.getByRole('button', { name: 'Resume pending Project' })).toBeVisible();
  await expect(row).toHaveAttribute('data-operation-outcome', 'partial');
  await expect(row.getByRole('button', { name: 'Check result' })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Open log' })).toBeVisible();
  await expect(row).not.toContainText('trace must stay private');
  await expect(row.getByRole('button', { name: 'Cancel operation' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Open log' }).first().click();
  const log = page.getByRole('region', { name: /Management log|관리 로그/ });
  await expect(log.getByRole('columnheader')).toHaveText(['Elapsed time', 'Processing stage', 'Processing details']);
  const events = log.locator('tr[data-event]');
  await expect(events.locator('td:nth-child(3)')).toHaveText([/^scaffold$/, /^setup$/, /Review ready/]);
  await expect(events.locator('td:first-child')).toHaveText(['0.3 sec', '1 sec', '']);
  await expect(events.last().locator('td:nth-child(2)')).toContainText(/Checkpoint.*review files/);
  await events.last().locator('summary').click();
  await expect(events.last().getByText('/fixture/checkpoint.md')).toBeVisible();
  await expect(log).not.toContainText('private');
  await expect(log).toContainText('Setup did not finish');
  await log.getByText('Recovery', { exact: true }).click();
  await expect(log.locator('details[open]').last()).toContainText('scaffold');
  await expect(log.locator('[data-log-operation="attempt"]')).toBeVisible();
  await page.evaluate(() => window.managementFixture.emit({ kind: 'event', record: {
    event: 'completion', draft_id: 'draft', interaction_id: 'later-field', operation_id: 'later-field',
    operation: { draft_id: 'draft', request_id: 'later-field', operation_id: 'later-field', operation: 'new',
      action: 'set', terminal: true, state: 'completed', outcome: 'success' },
  } }));
  await expect(log.locator('[data-log-operation="attempt"]')).toBeVisible();
  await expect(log.getByRole('separator')).toHaveAttribute('aria-valuenow', '200');
  await log.getByRole('separator').press('ArrowUp');
  await expect(log.getByRole('separator')).toHaveAttribute('aria-valuenow', '224');
  const handle = await log.getByRole('separator').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2 - 25);
  await page.mouse.up();
  await expect(log.getByRole('separator')).toHaveAttribute('aria-valuenow', '249');
  await expect(log.getByRole('combobox')).toHaveCount(0);
  await expect(log.getByRole('button', { name: /Maximize|Restore size/ })).toHaveCount(0);
  const copy = log.locator('.management-log-tools').getByRole('button', { name: 'Copy', exact: true });
  await expect(copy).toHaveAttribute('title', 'Copy');
  await expect(copy.locator('svg')).toBeVisible();
  await copy.press('Enter');
  await expect(log.getByRole('status')).toBeVisible();
  const copiedLog = await page.evaluate(() => window.managementFixture.clipboard);
  expect(copiedLog).toMatch(/0.3 sec.*scaffold[\s\S]*1 sec.*setup[\s\S]*Review ready/);
  expect(copiedLog).toContain('/fixture/checkpoint.md');
  expect(copiedLog).toContain('SETUP_FAILED');
  expect(copiedLog).toContain('completed_effect_ids');
  expect(copiedLog).not.toContain('private');
  await page.evaluate(() => { window.managementFixture.rejectCopy = true; });
  await copy.click();
  await expect(log.getByRole('status')).toHaveText('Could not copy text');
  await page.evaluate(() => { window.managementFixture.rejectCopy = false; });
  await copy.click();
  await expect(log.getByRole('status')).toHaveText('Copied');
  await log.getByRole('button', { name: 'Management log' }).click();
  const toggle = log.getByRole('button', { name: 'Management log' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(log.getByRole('table')).toBeHidden();
  await expect(log.locator('[data-log-operation="attempt"]')).toBeVisible();
  expect((await log.boundingBox()).height).toBeLessThanOrEqual(36);
  await page.screenshot({ path: info.outputPath('project-collapsed.png') });
  await toggle.click();
  await expect(log.getByRole('separator')).toHaveAttribute('aria-valuenow', '249');
  await log.locator('.management-log-body').evaluate(node => { node.scrollTop = 0; });
  await page.screenshot({ path: info.outputPath('project-wide.png') });
  await page.setViewportSize({ width: 520, height: 380 });
  await page.evaluate(() => window.managementFixture.emit({ language: 'ko', theme: 'black' }, 'project-management-appearance'));
  await expect(log.getByRole('columnheader')).toHaveText(['경과 시간', '처리 단계', '처리 내용']);
  expect((await log.boundingBox()).height).toBeLessThanOrEqual(120);
  await expect(registration.locator('.registration-scroll')).toBeInViewport();
  await expect(log.getByRole('columnheader').last()).toBeInViewport();
  await page.screenshot({ path: info.outputPath('project-narrow.png') });
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.evaluate(() => window.managementFixture.language('en'));
  await expect(log.getByRole('separator')).toHaveAttribute('aria-valuenow', '249');
  await toggle.click();
  await row.getByRole('button', { name: 'Check result' }).click();
  const details = page.locator('.project-operation-screen');
  await expect(details.getByLabel('Diagnostic code')).toHaveText('SETUP_FAILED');
  await details.locator('summary').filter({ hasText: 'Diagnostic details' }).click();
  await expect(details.getByText('GIT_FIXTURE_FAILED')).toBeVisible();
  await expect(details.getByText('/fixture/result.md')).toBeVisible();
  await page.evaluate(() => window.managementFixture.navigateTo({ page: 'operations', operationId: '[1,"later-field"]' }));
  await expect(log.locator('[data-log-operation="later-field"]')).toBeVisible();
  await expect(log.locator('[data-log-operation="attempt"]')).toHaveCount(0);
  const requests = await page.evaluate(() => window.managementFixture.requests);
  expect(requests.find(([method]) => method === 'registration.invoke')?.[1]).toEqual({
    draft_id: 'draft', interaction_id: 'review', review_id: 'review', action_id: 'start',
  });
  expect(requests.find(([method]) => method === 'operations.cancel')?.[1]).toEqual({ operation_id: 'attempt' });
});

for (const [label, action, screen] of [
  ['Studio/Saved', 'retained:draft:saved-new', 'new_project_information'],
  ['Studio/Interrupted', 'retained:attempt:pending-new', 'new_project_pending'],
]) {
  test(`uses the projected recovery choice for ${label} without executing it`, async ({ page }) => {
    await openManagement(page, 'recovery-selector');
    await show(page, 'link');
    await expect(page.locator('[data-registration-screen="link_existing_project_information"]')).toBeVisible();
    await show(page, 'new');
    await expect(page.getByRole('heading', { name: 'Recover New Project' })).toBeVisible();
    await expect(page.getByText('Owned by a running process')).toBeVisible();
    await expect(page.getByText('Fix retained ownership evidence')).toBeVisible();
    await expect(page.getByText('Restore access to the saved registration.', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Active|Blocked)$/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(page.locator('[data-registration-screen="registration_recovery"]')).toHaveAttribute(
      'data-registration-interaction', 'refreshed');
    await page.getByRole('button', { name: label, exact: true }).click();
    await expect(page.locator(`[data-registration-screen="${screen}"]`)).toBeVisible();
    await expect(page.getByText(`Recovery · ${label}`, { exact: true })).toBeVisible();
    const requests = await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
      ['registration.invoke', 'registration.refresh', 'registration.recovery'].includes(method)));
    expect(requests).toEqual([
      ['registration.refresh', { draft_id: 'draft-new', interaction_id: 'selector' }],
      ['registration.invoke', { draft_id: 'draft-new', interaction_id: 'refreshed', action_id: action }],
    ]);
  });
}

test('copies blocked-entry diagnostics and leaves the selector through Runner Back', async ({ page }) => {
  await openManagement(page, 'recovery-selector');
  await show(page, 'new');
  const diagnostic = page.locator('.registration-recovery-diagnostic');
  await expect(diagnostic).toContainText('RECOVERY_BLOCKED');
  await expect(diagnostic).toContainText('Restore the original ownership record.');
  await diagnostic.getByRole('button', { name: 'Copy', exact: true }).click();
  const copied = await page.evaluate(() => JSON.parse(window.managementFixture.clipboard));
  expect(copied.details).toEqual({ path: '/fixture/attempt.json' });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('[data-project-screen="management"]')).toBeVisible();
  expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    method === 'registration.back' || method === 'registration.invoke')))
    .toEqual([['registration.back', { draft_id: 'draft-new', interaction_id: 'selector' }]]);
  await show(page, 'new');
  await expect(page.getByRole('button', { name: 'Studio/Interrupted', exact: true })).toBeVisible();
});

test('keeps an interrupted attempt unverified and opens Link recovery without mutation replay', async ({ page }) => {
  await openManagement(page);
  await show(page, 'new');
  await page.getByRole('button', { name: 'Start creation' }).click();
  await expect(page.getByRole('button', { name: 'Cancel operation' })).toBeVisible();
  await page.evaluate(() => window.managementFixture.emit({ kind: 'failure', failure: { kind: 'process_exit', detail: 'Exited' } }));
  await expect(page.locator('[data-operation-id="attempt"]')).toHaveAttribute('data-operation-outcome', 'unverified');
  await page.getByRole('button', { name: 'Connect to Runner' }).click();
  await show(page, 'link');
  await expect(page.getByText('Pending Project found')).toBeVisible();
  const requests = await page.evaluate(() => window.managementFixture.requests);
  expect(requests.filter(([method]) => method === 'registration.invoke')).toHaveLength(1);
  expect(requests.filter(([method]) => method === 'registration.open').map(([, params]) => params.kind))
    .toEqual(['new', 'link']);
});

test('opens a historical Reconnect result as operation details only', async ({ page }) => {
  await openManagement(page, false, false, undefined, [{
    request_id: 'historical', project: 'Game', operation: 'reconnect', terminal: true,
    outcome: 'success', state: 'completed', detail: { result: { project_id: 'Game' } },
  }]);
  await page.evaluate(() => window.managementFixture.navigateTo({ page: 'operations', operationId: 'historical' }));
  await expect(page.locator('.project-operation-screen').getByRole('heading', { name: 'Project reconnected' })).toBeVisible();
  expect(await projectedResults(page)).toEqual([]);
  expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) =>
    method === 'registration.open' || method === 'registration.invoke'))).toEqual([]);
});

for (const timing of ['early', 'late', 'reply-first']) {
  test(`settles an exact registration from the Runner event (${timing})`, async ({ page }) => {
    await page.clock.install();
    await openManagement(page, false, timing);
    await show(page, 'new');
    await page.getByRole('button', { name: 'Start creation' }).click();
    const row = page.locator('[data-operation-id="attempt"]');
    if (timing === 'late') {
      await expect(row).toHaveAttribute('data-operation-terminal', 'false');
      await page.clock.fastForward(121_000);
      await page.evaluate(() => window.managementFixture.terminal());
    }
    await expect(row).toHaveAttribute('data-operation-outcome', 'success');
    await expect(page.locator('.project-registration-activity')).toBeEmpty();
    await expect(page.locator('.project-result').getByText('Fresh', { exact: true })).toBeVisible();
    await expect(page.locator('[data-phase="new_project_execution"]')).toHaveAttribute('data-completed', 'true');
    await expect(page.getByRole('button', { name: 'Management log' })).toHaveAttribute('aria-expanded', 'false');
    await show(page, 'management');
    await expect(page.getByRole('button', { name: 'Fresh', exact: true })).toBeVisible();
    const methods = await page.evaluate(() => window.managementFixture.requests.map(([method]) => method));
    expect(methods.filter(method => method === 'operations.get')).toHaveLength(0);
    expect(methods.filter(method => method === 'registration.invoke')).toHaveLength(1);
    expect(methods.filter(method => method === 'registration.view')).toHaveLength(1);
    expect(methods.filter(method => method === 'projects.list')).toHaveLength(2);
  });
}

test('keeps successful registration visible when the subsequent Project list refresh fails', async ({ page }) => {
  await openManagement(page, false, 'early', 'post-refresh');
  await show(page, 'new');
  await page.getByRole('button', { name: 'Start creation' }).click();
  const activity = page.locator('.project-registration-activity');
  await expect(activity).toHaveAttribute('data-operation-outcome', 'success');
  await expect(page.locator('.project-result').getByRole('heading')).toHaveText('Project created');
  await expect(page.locator('[data-phase="new_project_execution"]')).toHaveAttribute('data-completed', 'true');
  await activity.getByRole('button', { name: 'Check result' }).click();
  const details = page.locator('.project-operation-screen');
  await expect(details.getByLabel('Diagnostic code', { exact: true })).toHaveText('PROJECT_MANAGEMENT_PRESENTATION_FAILED');
  await expect(details.locator('[data-operation-id="attempt"]')).toHaveAttribute('data-operation-outcome', 'success');
  await expect.poll(() => projectedResults(page)).toMatchObject([
    { operationId: '[1,"attempt"]', effect: 'create', outcome: 'success', presentationCode: 'PROJECT_MANAGEMENT_PRESENTATION_FAILED' },
  ]);
});

for (const [kind, verb] of [['new', 'created'], ['link', 'linked']]) {
  test(`shows ${kind} completion from the exact receipt and opens a fresh flow only on menu re-entry`, async ({ page }) => {
    await page.setViewportSize({ width: 520, height: 380 });
    await openManagement(page, false, 'early', kind === 'new' ? 'post-view' : undefined);
    await show(page, kind);
    const wizard = page.locator('.project-wizard:visible');
    const finalStep = wizard.locator('[data-phase$="_execution"]');
    await expect(finalStep).toHaveAttribute('data-completed', 'false');
    await wizard.getByRole('button', { name: kind === 'new' ? 'Start creation' : 'Run registration' }).click();
    await expect(finalStep).toHaveAttribute('data-completed', 'true');
    await expect(finalStep).toBeDisabled();
    await expect(wizard.locator('[data-phase$="_review"]')).toHaveAttribute('data-completed', 'true');
    const result = wizard.locator('.project-result');
    await expect(result.getByRole('heading')).toHaveText('Project ' + verb);
    await expect.poll(() => projectedResults(page)).toMatchObject([
      { operationId: '[1,"attempt"]', effect: kind === 'new' ? 'create' : kind, project: 'Fresh', outcome: 'success' },
    ]);
    await expect(result.getByText('C:/fixture', { exact: true })).toHaveCount(1);
    await expect(result).not.toContainText('internal_stage');
    await expect(result).toHaveCSS('overflow-y', 'visible');
    await page.evaluate(() => window.managementFixture.language('ko'));
    await expect(result.getByRole('heading')).toHaveText({
      new: '프로젝트를 생성했습니다', link: '프로젝트를 연결했습니다',
    }[kind]);
    await page.evaluate(() => window.managementFixture.language('en'));
    if (kind === 'new') await expect(wizard.getByLabel('Diagnostic code')).toHaveText('PROJECT_MANAGEMENT_PRESENTATION_FAILED');
    await page.evaluate(() => window.managementFixture.navigateTo({ page: 'operations', operationId: '[1,"attempt"]' }));
    await expect(page.locator('.project-operation-screen .project-result')).toContainText('Project ' + verb);
    await expect(page.locator('[data-log-operation="attempt"]')).toBeVisible();
    await show(page, kind);
    await expect(page.getByRole('heading', { name: 'Recover registration' })).toBeVisible();
    expect(await page.evaluate(() => window.managementFixture.requests.filter(([method]) => method === 'registration.open')))
      .toHaveLength(2);
  });
}

for (const [outcome, fixture] of [['success', 'intermediate'], ['success', 'wrong-receipt'], ['cancelled'], ['unverified']]) {
  test(`leaves the final phase incomplete for ${fixture ?? outcome}`, async ({ page }) => {
    await openManagement(page, false, 'late', fixture);
    await show(page, 'new');
    await page.getByRole('button', { name: 'Start creation' }).click();
    await expect(page.locator('.project-registration-activity')).toHaveAttribute('data-operation-terminal', 'false');
    await page.evaluate(outcome => window.managementFixture.terminal(1, outcome), outcome);
    await expect(page.locator('.project-registration-activity')).toHaveAttribute('data-operation-outcome', outcome);
    await expect(page.locator('[data-phase="new_project_execution"]')).toHaveAttribute('data-completed', 'false');
    await expect(page.getByRole('heading', { name: 'Project created' })).toHaveCount(0);
    expect((await projectedResults(page)).some(item => item.outcome === 'success')).toBe(false);
  });
}

test('Worker loss preserves another Worker’s live Settings interaction and routes its cancellation directly', async ({ page }) => {
  await openManagement(page, false, false, undefined, [], false, true);
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  await page.getByRole('button', { name: 'Verify settings' }).click();
  await expect(page.getByRole('button', { name: 'Cancel action' })).toBeVisible();
  await show(page, 'new');
  await page.getByRole('button', { name: 'Start creation' }).click();
  const row = page.locator('[data-operation-id="attempt"]');
  await expect(row.getByRole('button', { name: 'Cancel operation' })).toBeVisible();
  await page.evaluate(() => {
    window.managementFixture.terminal(2);
    window.managementFixture.emit({ kind: 'failure', workerId: 1, failure: { kind: 'process_exit', detail: 'Worker exited' } });
  });
  await expect(row).toHaveAttribute('data-operation-outcome', 'unverified');
  await show(page, 'management');
  await page.getByRole('button', { name: 'Cancel action' }).click();
  await expect(page.getByRole('button', { name: 'Verify settings' })).toBeEnabled();
  const assignments = await page.evaluate(() => window.managementFixture.assignments);
  expect(assignments.filter(({ method }) => method.startsWith('settings.')).map(({ method, workerId }) =>
    [method, workerId])).toEqual([['settings.open', 2], ['settings.invoke', 2]]);
});

for (const feature of ['browser', 'build_release', 'recommendation', 'data-sheet']) {
  test(`Settings and Hub cancellation follow the ${feature} descriptor`, async ({ page }) => {
    await openManagement(page, false, false, undefined, [], false, feature);
    await page.getByRole('button', { name: 'Game', exact: true }).click();
    const start = page.getByRole('button', { name: 'Verify settings' });
    await start.click();
    const cancellable = ['browser', 'build_release'].includes(feature);
    const cancel = page.getByRole('button', { name: 'Cancel action' });
    const jobs = () => page.evaluate(() => window.managementFixture.updates.at(-1)?.jobs);
    await expect.poll(jobs).toMatchObject([{ status: 'running', cancellable }]);
    await expect(cancel).toHaveCount(cancellable ? 1 : 0);
    if (!cancellable) return;
    if (feature === 'browser') {
      await cancel.click();
      await expect(page.getByText(/could not confirm cancellation cleanup/)).toBeVisible();
    }
    await page.evaluate(() => {
      const fixture = window.managementFixture;
      fixture.emit({ jobId: fixture.updates.at(-1).jobs[0].jobId }, 'project-management-operation-cancel');
    });
    await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
    await expect(cancel).toHaveCount(0);
    await expect(start).toBeEnabled();
    const calls = await page.evaluate(() => window.managementFixture.requests.filter(([method]) => method === 'settings.cancel_action'));
    expect(calls).toEqual(Array(feature === 'browser' ? 2 : 1).fill(['settings.cancel_action',
      { draft_id: 'settings', interaction_id: 'nested-action' }]));
  });
}

for (const completionFirst of [false, true]) {
  test(`retains BuildWeave diagnostics when ${completionFirst ? 'completion' : 'release'} arrives first`, async ({ page }) => {
    await openManagement(page, false, false, undefined, [], false, 'build_release');
    await page.getByRole('button', { name: 'Game', exact: true }).click();
    const start = page.getByRole('button', { name: 'Verify settings' });
    await start.click();
    await expect(page.getByRole('button', { name: 'Cancel action' })).toBeVisible();
    const event = (completion, identity = {}) => page.evaluate(({ completion, identity }) => {
      const fixture = window.managementFixture;
      const ids = { draft_id: 'settings', interaction_id: 'nested-action' };
      const release = { event: 'release_result', diagnostic: { failure_code: 'BUILDWEAVE_FIXTURE_FAILURE',
        actual_result: 'Launcher failed', recommended_next_action: 'Inspect launcher',
        details: { cause: { winerror: 5 }, access_token: 'fixture-only-secret' } } };
      const terminal = { event: 'completion', outcome: 'failed', message: 'BuildWeave launch failed', diagnostic: null };
      fixture.emit({ kind: 'event', workerId: identity.workerId ?? 2,
        record: { ...ids, ...(completion ? terminal : release), ...(identity.draftId && { draft_id: identity.draftId }) } });
      if (completion) fixture.finishSettings();
    }, { completion, identity });
    await event(false, { workerId: 1 });
    await event(false, { draftId: 'different-draft' });
    await expect(page.getByLabel('Diagnostic code')).toHaveCount(0);
    await event(completionFirst);
    if (completionFirst) await expect(start).toBeEnabled();
    else await expect(page.getByLabel('Diagnostic code')).toHaveText('BUILDWEAVE_FIXTURE_FAILURE');
    await event(!completionFirst);
    await expect(start).toBeEnabled();
    await expect(page.getByText('BuildWeave launch failed')).toBeVisible();
    await expect(page.getByLabel('Diagnostic code')).toHaveText('BUILDWEAVE_FIXTURE_FAILURE');
    await page.getByText('Diagnostic details', { exact: true }).click();
    await expect(page.getByText('winerror', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(window.managementFixture.clipboard ?? '{}').details))
      .toEqual({ cause: { winerror: 5 } });
    await start.click();
    await expect(page.getByText('BUILDWEAVE_FIXTURE_FAILURE')).toHaveCount(0);
  });
}

test('keeps separate drafts for identical Workspace and Project display names', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, undefined, [], false, 'same-name');
  await page.getByRole('searchbox').fill('workspace');
  const items = page.locator('.management-projects button');
  await expect(items).toHaveText(['Workspace', 'Workspace']);
  for (const [index, owner] of [[0, 'Workspace'], [1, 'Project'], [0, 'Workspace']]) {
    await items.nth(index).click();
    await expect(page.locator('.management-settings')).toHaveAttribute('data-draft-id', 'draft-' + owner);
    await expect(items.nth(index)).toHaveAttribute('aria-current', 'true');
  }
  expect(await page.evaluate(() => window.managementFixture.requests
    .filter(([method]) => method === 'settings.open').map(([, params]) => params))).toEqual([
    { owner: 'Workspace', language: 'en' }, { owner: 'Project', project: 'Workspace', language: 'en' },
  ]);
});

test('binds Workspace retries to their remaining Review and separates owner-qualified activity', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, undefined, [
    { request_id: 'registered', sequence: 1, project: 'Game', operation: 'settings_apply',
      terminal: true, state: 'completed', outcome: 'success' },
  ], false, 'component');
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  await page.getByRole('button', { name: 'Review', exact: true }).click();
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  await apply.click();
  await expect(page.locator('.management-settings')).toContainText('COPY_FAILED');
  await expect(page.locator('.management-settings .management-presentation .management-diagnostic')).toHaveCount(2);
  await expect(page.locator('.management-settings .management-review')).toContainText('beta');
  await apply.click();
  await expect(page.locator('.project-result')).toHaveAttribute('data-result-outcome', 'success');
  await expect(page.locator('.management-settings .management-presentation .management-diagnostic')).toHaveCount(2);
  await expect(apply).toHaveCount(0);
  await expect.poll(() => projectedResults(page)).toMatchObject([
    { operationId: 'op1', outcome: 'partial' }, { operationId: 'op2', outcome: 'success' },
  ]);
  await page.locator('.project-return').click();
  const list = page.locator('.project-activity-list');
  await expect(list.locator('[data-operation-id="registered"] strong')).toHaveText('Game');
  const latest = list.locator('[data-operation-id="op2"]');
  await expect(latest.locator('.project-activity-summary strong')).toHaveText('Workspace');
  await expect(latest.locator('.management-presentation .management-diagnostic')).toHaveCount(2);
});

for (const target of ['Workspace', 'Game']) {
  test('presents distinct reviewed evidence in both languages for ' + target, async ({ page }) => {
    await openManagement(page, 'settings-controls', false, undefined, [], false, 'review-evidence');
    await page.getByRole('button', { name: target, exact: true }).click();
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    const review = page.locator('.management-settings .management-review');
    for (const text of ['Title numbering', 'Update', 'digest', 'distinct', 'Alpha']) {
      await expect(review.getByText(text, { exact: true })).toHaveCount(1);
    }
    await expect(review).not.toContainText('must-never-display');
    const comparisons = review.locator('.review-comparison');
    await expect(comparisons.first().getByRole('columnheader')).toHaveText(['Setting', 'Before', 'After']);
    await expect(comparisons.locator('tbody tr > td:first-of-type:not([colspan])')).toHaveCount(3);
    await expect(comparisons.first().locator('tbody tr').first().locator('td')).toHaveText(['true', 'false']);
    await expect(review.locator('[colspan="3"]')).toContainText('protected');
    await expect(review.getByText('false', { exact: true })).toHaveCount(2);
    await page.evaluate(() => window.managementFixture.emit({ language: 'ko', theme: 'light' }, 'project-management-appearance'));
    await expect(review).not.toContainText('.project-config');
    await expect(comparisons.first().getByRole('columnheader')).toHaveText(['설정', '변경 전', '변경 후']);
    await expect(review.getByText('업데이트', { exact: true })).toHaveCount(1);
    await expect(review.getByText('적용된 상태', { exact: true })).toHaveCount(1);
    await expect(review).toContainText('제목 번호');
    await expect(page.locator('.management-path')).toHaveText('설정 · Game');
  });
}

test('reopens Workspace after initialization failure and stays editable on unchanged Review', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, undefined, [], false, 'initialization');
  await page.getByRole('button', { name: 'Workspace', exact: true }).click();
  const issue = page.locator('.management-feedback .management-diagnostic');
  await expect(issue).toContainText('WORKSPACE_CONFIGURATION_INCOMPLETE');
  await expect(issue).toContainText('Restore the reviewed pair');
  await issue.locator('summary').click();
  await expect(issue).toContainText('fixture/.project-config');
  await page.evaluate(() => { window.managementFixture.restored = true; });
  await page.getByRole('button', { name: 'Reopen Settings' }).click();
  await expect(issue).toHaveCount(0);
  await page.locator('.settings-review-trigger').click();
  await expect(page.locator('.management-settings [role="status"]')).toHaveText('No changes');
  await expect(page.locator('.settings-review-trigger')).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeEditable();
  await expect(page.locator('[data-entry-id="apply"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.managementFixture.requests.map(([method]) => method)
    .filter(method => method.startsWith('settings.')))).toEqual(['settings.open', 'settings.open', 'settings.review']);
});

test('registered Settings keeps editable metadata and clears unavailable comparison after refresh', async ({ page }) => {
  await openManagement(page, 'settings-controls', false, undefined, [], false, 'degraded');
  await page.getByRole('button', { name: 'Game', exact: true }).click();
  const settings = page.locator('.management-settings');
  await expect(settings.getByText(/fixture unavailable/).filter({ visible: true })).toHaveCount(1);
  await expect(settings.locator('[data-entry-id="component_currency"]')).toHaveCount(0);
  const name = settings.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Retained');
  await settings.locator('.management-diagnostic summary').first().click();
  await expect(name).toHaveValue('Retained');
  await name.press('Enter');
  await expect(name).toBeFocused();
  await settings.locator('.settings-review-trigger').click();
  await expect(settings.locator('.management-review')).toContainText('Retained');
  await expect(settings.locator('.management-currency')).toBeVisible();
  await settings.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(settings.getByText('Game settings saved.')).toBeVisible();
  await page.evaluate(() => { window.managementFixture.restored = true; });
  await settings.getByRole('button', { name: 'Reopen Settings' }).click();
  await expect(name).toHaveValue('Retained');
  await expect(settings.locator('.management-diagnostic')).toHaveCount(0);
  await expect(settings.locator('[data-entry-id="project_type"] button')).toBeEnabled();
});

for (const failed of [false, true]) {
  test('retains independent Settings diagnostics on ' + (failed ? 'failure' : 'save'), async ({ page }) => {
    await openManagement(page, 'settings-controls', false, failed ? 'workspace-apply' : undefined, [], false, 'degraded');
    await page.getByRole('button', { name: 'Workspace', exact: true }).click();
    const causes = page.locator('.management-settings .management-diagnostic');
    await expect(causes).toHaveCount(3);
    await expect(causes.first()).toContainText('Correct the Component source.');
    for (const [index, stage] of ['first', 'second'].entries()) {
      const item = causes.nth(index + 1);
      await item.locator('summary').click();
      for (const fact of [stage, 'settings_apply', 'factory failed', 'OSError', 'fixture/display'])
        await expect(item).toContainText(fact);
      await expect(item).not.toContainText('secret-fixture');
    }
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    await expect(causes).toHaveCount(3);
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.getByText(failed ? 'REPORT_PREFERENCE_CONFLICT' : 'Workspace settings saved.', { exact: true }).first()).toBeVisible();
    await expect(causes).toHaveCount(3);
    if (!failed) await expect(page.getByRole('button', { name: 'Apply', exact: true })).toHaveCount(0);
  });
}

for (const outcome of ['success', 'failure', 'discard']) {
  test(`Workspace synchronous Settings shows its ${outcome} outcome`, async ({ page }) => {
    await openManagement(page, 'settings-controls', false, outcome === 'failure' ? 'workspace-apply' : undefined);
    await page.getByRole('button', { name: 'Workspace', exact: true }).click();
    await page.getByRole('button', { name: 'Review', exact: true }).click();
    const saved = page.getByText('Workspace settings saved.');
    if (outcome === 'discard') {
      await page.getByRole('button', { name: 'Discard draft', exact: true }).click();
      await expect(page.getByText('Cancelled', { exact: true })).toBeVisible();
    } else {
      await page.getByRole('button', { name: 'Apply', exact: true }).click();
    }
    if (outcome === 'success') {
      await expect(saved).toBeVisible();
      await expect(page.getByText(/Settings are unavailable/)).toHaveCount(0);
      await page.getByRole('button', { name: 'Reopen Settings' }).click();
      await expect(page.getByRole('button', { name: 'Review', exact: true })).toBeVisible();
    } else if (outcome === 'failure') {
      await expect(page.getByLabel('Diagnostic code')).toHaveText('REPORT_PREFERENCE_CONFLICT');
    }
    await expect(saved).toHaveCount(0);
  });
}
