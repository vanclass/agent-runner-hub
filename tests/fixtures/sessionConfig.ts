import { RunnerConfigService } from '../../src/hub/RunnerConfigService';
import type { CatalogDestination } from '../../src/hub/RunnerOptionCatalogs';
import type { RunnerObservation } from '../../src/hub/runnerControl';
import { copy, same, type ConfigRequest, type ConfigInspect, type ConfigDesired,
  type FeatureSnapshot, type FeatureResult, type ConfigPlan } from '../../src/hub/runnerConfigContract';

/** Synthetic Runner responses; native/public Runner acceptance is separate. */
export class ConfigFixture {
  readonly session: string;
  readonly features: FeatureSnapshot;
  roles: import('../../src/hub/runnerConfigContract').SubagentRole[] = [];
  readonly requests: ConfigRequest[] = [];
  readonly targets = [{ id: 'workspace', owner: 'Workspace', project: '' },
    { id: 'project:Exact', owner: 'Project', project: 'Exact' }];
  readonly accounts = [{ agent_id: 'codex', profile_name: 'first' }, { agent_id: 'codex', profile_name: 'second' },
    { agent_id: 'claude', profile_name: 'first' }];
  current = { target: 'workspace', account: this.accounts[0], model: { id: 'm0', reasoning_effort: 'medium' },
    service_tier: 'default', run_mode: 'task-run', root: '' };
  reservedAccount: ConfigDesired['account'] = undefined;
  reservationAvailable = false;
  modelReservation?: ConfigDesired;
  targetReservation?: string;
  rootReservation?: ConfigDesired;
  reservedProvider: string | null = null;
  providerReservationAvailable = false;
  availability = { provider: true, target: true, account: true, model: true, service_tier: true, run_mode: true, root: true };
  configuration(): NonNullable<RunnerObservation['session_config']> {
    return { current_account: copy(this.current.account), reserved_account: copy(this.reservedAccount ?? null),
      reserved_provider: this.reservedProvider, provider_reservation_available: this.providerReservationAvailable,
      availability: copy(this.availability), account_reservation_available: this.reservationAvailable && this.reservedProvider !== 'none' };
  }
  revision = 'a'.repeat(64);
  hold = false;
  holdOperation = '';
  fault = '';
  applyOutcome = '';
  providerRejection = '';
  planStatus = 'ready';
  planReceiptState?: 'failure' | 'outcome-unknown';
  postApplyFailure = false;
  testSelection: unknown = { api_version: 1, execution_context: 'test',
    account: this.accounts[1], codex_home: 'D:/Runner/local/profiles/codex/accounts/second',
    runner_root: 'D:/Runner', authentication: 'available' };
  testSelectionCode = '';
  private applied = false;
  private sequence = 1000;
  private pending: { request: ConfigRequest; result: FeatureResult }[] = [];
  changed: () => void = () => {};
  constructor(session = 'fixture-a', generation = 1) {
    this.session = session;
    this.features = { generation, runnerRoot: 'D:/Runner', sessionConfig: { version: 1, test_account_selection: true,
      test_account_providers: ['codex', 'claude'],
      operations: ['session_config.inspect', 'session_config.plan', 'session_config.apply'],
      options_page_size: 2, options_revision: true }, results: [] };
  }
  latestEfforts = ['low', 'max'];
  latestId = 'fixture-concrete';
  private concrete(requested: string) {
    return { id: this.latestId, reasoning_effort: this.latestEfforts.includes(requested) ? requested : 'low' };
  }
  get executionModel() {
    return this.current.model.id === 'Latest' ? this.concrete(this.current.model.reasoning_effort) : this.current.model;
  }
  models(account: typeof this.current.account) {
    const models: ConfigInspect['options']['models'] = Array.from({ length: 5 }, (_, i) => ({ id: `${account.profile_name === 'second' ? 's' : 'm'}${i}`,
      reasoning_efforts: ['medium', 'high'], service_tiers: i % 2 ? ['default'] : ['default', 'fast'] }));
    if (this.features.sessionConfig?.latest_model_selection) {
      const concrete = { id: this.latestId, reasoning_efforts: this.latestEfforts, service_tiers: ['default', 'fast'] };
      models.unshift({ ...concrete, id: 'Latest', agent_id: account.agent_id, effective_id: concrete.id,
        default_reasoning_effort: 'low' }, concrete);
    }
    return models;
  }
  inspection(account = this.current.account, offset = 0): ConfigInspect {
    const models = this.models(account);
    const targets = this.targets;
    const accounts = this.reservedProvider === null ? this.accounts
      : this.accounts.filter(candidate => candidate.agent_id === this.reservedProvider);
    const options = { targets: targets.slice(offset, offset + 2), accounts: accounts.slice(offset, offset + 2),
      models: models.slice(offset, offset + 2), run_modes: ['pure-direct-run', 'direct-run', 'task-run', 'issue-run', 'subagent-run'] };
    return { api_version: 1, revision: this.revision, options_revision: 'b'.repeat(64), current: copy(this.current),
      setting_application: Object.fromEntries(['automatic_art_director', 'automatic_language_director']
        .filter(key => key in this.current)
        .map(key => [key, this.availability[key] ? 'next_execution' : 'unavailable'])),
      next_execution: { model: copy(this.executionModel), service_tier: this.current.service_tier,
        automatic_art_director: this.current.automatic_art_director,
        automatic_language_director: this.current.automatic_language_director },
      effective: { agent_id: this.current.account.agent_id, account: this.current.account.profile_name,
        model: 'running-model', reasoning_effort: 'medium', service_tier: 'default',
        ...(this.features.sessionConfig?.latest_model_selection && {
          model_selection: { agent_id: this.current.account.agent_id, ...this.current.model } }),
        source: 'execution', next_model: this.executionModel.id, next_reasoning_effort: this.executionModel.reasoning_effort,
        next_service_tier: this.current.service_tier }, runner_kind: 'existing', setup_required: false,
      availability: copy(this.availability), constraints: [], reserved_account: copy(this.reservedAccount ?? null),
      reserved_provider: this.reservedProvider, provider_reservation_available: this.providerReservationAvailable,
      account_reservation_available: this.reservationAvailable && this.reservedProvider !== 'none',
      root_requirements: { 'direct-run': 'readable_absolute_directory' }, model_catalog_status: 'available',
      model_options_account: copy(account), options, options_page: { offset, totals: { targets: targets.length,
        accounts: accounts.length, models: models.length },
        next_offset: offset + 2 < Math.max(targets.length, accounts.length, models.length) ? offset + 2 : null } };
  }
  plan(desired: ConfigDesired): ConfigPlan {
    const resolved = { ...desired, ...(desired.model && { model: { ...this.current.model, ...desired.model } }) };
    if (resolved.model) {
      delete resolved.model.agent_id;
      delete resolved.model.restore;
      if (this.features.sessionConfig?.latest_model_selection && desired.model?.id && !desired.model.reasoning_effort
        && !(desired.model.id === 'Latest' && this.current.model.id === 'Latest')) {
        const row = this.models(desired.account ?? this.current.account).find(m => m.id === desired.model?.id);
        if (row && !row.reasoning_efforts.includes(this.current.model.reasoning_effort))
          resolved.model.reasoning_effort = row.default_reasoning_effort ?? row.reasoning_efforts[0];
      }
    }
    const changes = Object.fromEntries(Object.entries(resolved).filter(([key, value]) => !same(this.current[key as keyof typeof this.current], value))
      .map(([key, value]) => [key, { from: this.current[key as keyof typeof this.current], to: value }]));
    if (desired.account && this.reservedAccount && !changes.account)
      changes.account = { from: this.current.account, to: desired.account };
    const reservation = !!changes.account && this.reservationAvailable;
    const reservations = this.modelReservation && desired.model
      ? { model: desired.model.id ? { model: { id: desired.model.id } } : {} }
      : this.targetReservation !== undefined && 'target' in desired
        ? { target: desired.target ? { target: desired.target } : {} }
        : this.rootReservation && 'root' in desired
          ? { run_mode: desired.root == null ? {} : { root: desired.root } } : undefined;
    const steps = ['account', 'model', 'service_tier', 'run_mode', 'target', 'automatic_art_director', 'automatic_language_director']
      .filter(k => k in changes || k === 'run_mode' && 'root' in changes);
    if (reservations?.model && !steps.includes('model')) steps.push('model');
    const errors = this.planStatus === 'invalid' ? ['CONFIG_MODEL_INVALID'] : [];
    if (this.fault === 'invalid-root' && desired.root) errors.push('DIRECT_WORKING_PATH_INVALID');
    const edit = desired.model, provider = this.reservedProvider ?? desired.account?.agent_id ?? this.current.account.agent_id;
    if (edit && 'restore' in edit && (edit.restore !== true || edit.id !== 'Latest'
      || !edit.agent_id || !edit.reasoning_effort || !this.features.sessionConfig?.latest_preference_restore))
      errors.push('INVALID_SESSION_CONFIG_REQUEST');
    else if (edit && resolved.model?.id === 'Latest') {
      const effort = edit.reasoning_effort;
      if (edit.agent_id && edit.agent_id !== provider || effort && !(edit.restore
        ? ['low', 'medium', 'high', 'xhigh', 'max', ...(provider === 'claude' ? ['default'] : [])]
        : this.latestEfforts).includes(effort)) errors.push('CONFIG_MODEL_INVALID');
      else if (this.fault === 'latest-unavailable') errors.push('CONFIG_LATEST_UNAVAILABLE');
    }
    if (desired.account?.profile_name === 'second' && desired.model?.id && desired.model.id !== 'Latest' && !desired.model.id.startsWith('s'))
      errors.push('CONFIG_MODEL_INVALID');
    if (desired.run_mode && !this.inspection().options.run_modes.includes(desired.run_mode)) errors.push('CONFIG_RUN_MODE_INVALID');
    const status = errors.length ? 'invalid' : this.planStatus as ConfigPlan['plan_status'];
    return { api_version: 1, desired: copy(desired), resolved, revision: this.revision, changes, steps: steps as ConfigPlan['steps'], atomic: false,
      errors, reservations,
      ...(errors.includes('CONFIG_LATEST_UNAVAILABLE') && {
        recommended_next_action: 'Check the destination Account and its Provider model catalog.' }),
      ...(!errors.length && resolved.model?.id === 'Latest' && { effective_model: {
        agent_id: provider, ...this.concrete(resolved.model.reasoning_effort ?? 'low') } }),
      required_confirmations: this.planStatus === 'confirmation_required' ? ['release_context_in_runner_terminal'] : [],
      impact: { existing_work: 'preserved', execution_settings: 'next_execution',
        account_selection: reservation ? 'reservation' : changes.account ? 'immediate' : 'unchanged' }, plan_status: status,
      ...(status === 'ready' ? { plan_id: 'c'.repeat(64) } : {}) };
  }
  async submit(session: string, request: ConfigRequest) {
    if (session !== this.session) throw new Error('foreign session');
    this.requests.push(copy(request));
    this.sequence = Math.max(this.sequence, ...this.features.results.map(r => r.id)) + 1;
    const result: FeatureResult = { id: this.sequence, feature: 'session_config', operation: request.operation,
      state: 'queued', phase: 'queued', admission: 'queued' };
    this.features.results.push(result);
    this.pending.push({ request: copy(request), result });
    this.changed();
    if (!this.hold && this.holdOperation !== request.operation) setTimeout(() => this.complete(), 0);
    return { state: 'submitted' as const, id: result.id, generation: this.features.generation };
  }
  complete() {
    const item = this.pending.shift();
    if (!item) return;
    const { request, result } = item;
    result.phase = 'completed'; result.state = 'accepted';
    if (request.operation === 'session_config.inspect') {
      if ('execution_context' in request) {
        result.reply = copy(this.testSelection);
        if (this.testSelectionCode) { result.state = 'rejected'; result.code = this.testSelectionCode; }
        this.changed(); return;
      }
      if (this.applied && this.postApplyFailure) { result.state = 'failure'; result.code = 'CONFIG_INSPECTION_FAILED'; result.reply = { api_version: 1 }; }
      else {
        const page = this.inspection(request.account, request.offset);
        if (request.offset && this.fault) {
          if (this.fault === 'token') page.options_revision = 'd'.repeat(64);
          if (this.fault === 'revision') page.revision = 'd'.repeat(64);
          if (this.fault === 'totals') page.options_page.totals.models++;
          if (this.fault === 'account') page.model_options_account = this.accounts[2];
          if (this.fault === 'offset') page.options_page.offset = 0;
          if (this.fault === 'next') page.options_page.next_offset = request.offset;
          if (this.fault === 'duplicate') page.options.models[0] = this.inspection(request.account).options.models[0];
          if (this.fault === 'unavailable') page.model_catalog_status = 'unavailable';
          if (this.fault === 'short') page.options.models.pop();
          if (this.fault === 'missing') { result.state = 'failure'; result.code = 'CONFIG_STATE_CHANGED'; }
        }
        result.reply = page;
      }
    } else if (request.operation === 'session_config.catalog') {
      const { account, offset } = request;
      const provider = account?.agent_id ?? request.agent_id;
      const kind = request.catalog ?? (account ? 'models' : 'accounts'), size = this.features.sessionConfig!.options_page_size;
      const models = account ? this.models(account) : [];
      const all = request.catalog ? provider ? this.roles : this.roles.map(({ enabled, disabled_reason, ...row }) => row)
        : account ? models : this.accounts.filter(candidate => candidate.agent_id === provider);
      const revision = 'e'.repeat(64);
      if (offset && request.options_revision !== revision) {
        result.state = 'rejected'; result.code = 'CONFIG_OPTIONS_REVISION_STALE';
      } else result.reply = { api_version: 1, agent_id: provider ?? null, account: account ?? null, locale: request.locale,
        options_revision: offset && this.fault === 'token' ? 'f'.repeat(64) : revision,
        options: { [kind]: all.slice(offset, offset + size) }, options_page: { offset,
          totals: { [kind]: all.length }, next_offset: offset + size < all.length ? offset + size : null } };
    } else if (request.operation === 'session_config.providers') {
      result.reply = { api_version: 1, current_agent_id: this.current.account.agent_id,
        provider_reservation_available: this.providerReservationAvailable,
        providers: ['codex', 'claude', 'none'].map(id => ({
          ...(this.providerReservationAvailable && id !== this.current.account.agent_id && id !== this.reservedProvider
            && { reservation_consent: (id === 'claude' ? 'd' : 'e').repeat(64) }),
          agent_id: id, label: id === 'codex' ? 'Codex' : id === 'claude' ? 'Claude' : 'None',
          selected: id === this.current.account.agent_id, available: this.availability.provider && id !== 'none',
          disabled_reason: id === 'none' ? 'Fixture Provider is unavailable' : '',
        })) };
    } else if (request.operation === 'session_config.select_provider') {
      const before = this.current.account.agent_id;
      if (this.providerRejection || before !== request.expected_agent_id) {
        result.state = 'rejected';
        result.code = this.providerRejection || 'CONFIG_PROVIDER_STALE';
      } else {
        this.current = { ...this.current, account: this.accounts.find(a => a.agent_id === request.agent_id)!,
          model: { id: 'm0', reasoning_effort: 'medium' }, service_tier: 'default' };
      }
      result.reply = { api_version: 1, current_agent_id: this.current.account.agent_id,
        changed: before !== this.current.account.agent_id,
        ...(result.code === 'CONFIG_CONFIRMATION_REQUIRED' ? { interaction_owner: 'runner_terminal',
          required_confirmations: ['release_provider_context_in_runner_terminal'] } : {}) };
    } else if (request.operation === 'session_config.reserve_provider') {
      const current = this.current.account.agent_id;
      if (this.providerRejection) {
        result.state = 'rejected';
        result.code = this.providerRejection;
        result.reply = { api_version: 1, code: result.code, current_agent_id: current };
        this.changed();
        return;
      }
      const previous = this.reservedProvider;
      const next = request.agent_id === current ? null : request.agent_id;
      const changed = previous !== next;
      if (changed) {
        this.reservedProvider = next;
        this.reservedAccount = null;
      }
      result.reply = { api_version: 1, current_agent_id: current, changed: false, selection_outcome: 'reservation',
        provider_immediate_available: this.availability.provider, provider_reservation_available: this.providerReservationAvailable,
        reserved_provider: this.reservedProvider, reserved_account: this.reservedAccount ?? null, reservation_changed: changed,
        reservation_outcome: !changed ? 'unchanged' : next === null ? 'cancelled' : previous ? 'replaced' : 'registered' };
    } else if (request.operation === 'session_config.plan') {
      const plan = this.plan(request.desired);
      result.reply = plan;
      result.state = this.planReceiptState ?? (plan.plan_status === 'ready' ? 'accepted' : 'rejected');
    } else {
      const plan = this.plan(request.desired);
      if (request.revision !== this.revision || request.plan_id !== 'c'.repeat(64)) {
        result.state = 'rejected'; result.code = 'CONFIG_REVISION_STALE'; result.reply = { api_version: 1, atomic: false,
          apply_status: 'rejected', results: [], outcome_unknown: false, code: result.code };
      } else {
        const results = plan.steps.map((setting, index) => {
          const outcome = this.applyOutcome && (this.applyOutcome === 'partial' ? index === 1 : index === 0)
            ? this.applyOutcome === 'partial' ? 'failed' : this.applyOutcome : undefined;
          const stopped = this.applyOutcome && index > (this.applyOutcome === 'partial' ? 1 : 0);
          if (outcome || stopped) return { setting, outcome: stopped ? 'not_attempted' : outcome,
            ...(setting === 'automatic_language_director' && { code: 'AUTOMATIC_LANGUAGE_DIRECTOR_WRITE_FAILED' }),
            ...(setting === 'automatic_art_director' && { code: 'AUTOMATIC_ART_DIRECTOR_WRITE_FAILED' }) };
          if (setting === 'run_mode' && plan.reservations?.run_mode) {
            const reserved = this.rootReservation = plan.reservations.run_mode;
            return { setting, outcome: 'success', status: 'SUCCESS', reserved, committed: null,
              reservation_outcome: 'root' in reserved ? 'registered' : 'cancelled', run_id: 'run', action_id: 'root' };
          }
          if (setting === 'target' && plan.reservations?.target) {
            const reserved = plan.reservations.target;
            this.targetReservation = reserved.target ?? '';
            return { setting, outcome: 'success', status: 'SUCCESS', reserved, committed: null,
              reservation_outcome: this.targetReservation ? 'registered' : 'cancelled', run_id: 'run', action_id: 'target' };
          }
          if (setting === 'model' && plan.reservations?.model) {
            const reserved = plan.reservations.model;
            const outcome = !reserved.model ? 'cancelled' : this.modelReservation?.model ? 'replaced' : 'registered';
            this.modelReservation = reserved;
            return { setting, outcome: 'success', status: 'SUCCESS', reservation_outcome: outcome, reserved,
              run_id: 'run', action_id: 'tuning', committed: null };
          }
          if (setting === 'account' && plan.impact.account_selection === 'reservation') {
            const destination = same(request.desired.account, this.current.account) ? undefined : request.desired.account;
            const changed = !same(destination, this.reservedAccount);
            this.reservedAccount = copy(destination);
            return { setting, outcome: 'success', owner_status: changed ? 'SUCCESS' : 'UNCHANGED',
              reserved_account: copy(destination ?? null), reservation_changed: changed };
          }
          const committed = setting === 'run_mode' ? { run_mode: request.desired.run_mode ?? this.current.run_mode,
            root: request.desired.root ?? this.current.root } : { [setting]: plan.resolved?.[setting] };
          this.current = { ...this.current, ...committed };
          if (setting === 'account' && !request.desired.model && request.desired.account?.profile_name === 'second')
            this.current.model = { id: 's0', reasoning_effort: 'medium' };
          return { setting, outcome: 'success', owner_status: 'SUCCESS', committed };
        });
        this.revision = 'e'.repeat(64); this.applied = true;
        if (this.fault === 'applied-mode-mismatch') this.current.run_mode = 'task-run';
        result.state = this.applyOutcome ? this.applyOutcome === 'unknown' ? 'outcome-unknown' : 'failure' : 'accepted';
        result.reply = { api_version: 1, apply_status: this.applyOutcome || 'applied', atomic: false,
          results, outcome_unknown: this.applyOutcome === 'unknown', revision: this.revision, current: copy(this.current),
          next_execution: this.inspection().next_execution,
          reserved_account: copy(this.reservedAccount ?? null) };
        if (this.fault.startsWith('copy-') && request.desired.target) {
          const variant = this.fault.slice(5);
          if (variant === 'different') this.current.target = 'workspace';
          if (variant === 'unavailable') this.postApplyFailure = true;
          Object.assign(result, { reply: null,
            state: variant === 'rejected' ? 'rejected' : variant === 'failed' ? 'failure' : 'outcome-unknown',
            stateBeforeDecode: variant === 'rejected' ? 'rejected' : variant === 'failed' ? 'failure' : 'accepted',
            code: variant === 'rejected' ? 'CONFIG_REJECTED' : 'CONFIG_RECEIPT_UNVERIFIED',
            decodeError: 'Hub session_config.apply response decoding: results[0].committed.target',
            diagnostics: ['original detail', 'next action'] });
        }
      }
    }
    this.changed();
  }
}

export function createConfigHarness(session = 'fixture-a', generation = 1, catalogs?: CatalogDestination) {
  const fixture = new ConfigFixture(session, generation);
  const identity = { session, generation };
  const service = new RunnerConfigService({ identity: () => identity, available: () => true,
    backgroundAvailable: () => true,
    submit: (session, request) => fixture.submit(session, request) }, () => {}, catalogs);
  fixture.changed = () => service.observe(session, 'ready', copy(fixture.features), fixture.current.account.agent_id,
    fixture.current.account.profile_name, JSON.stringify(fixture.current));
  fixture.changed();
  return { fixture, service, identity };
}

export async function attachConfigToHub() {
  const native = (window as any).__nativeFixture;
  const original = (window as any).__TAURI_INTERNALS__.invoke;
  const fixtures = new Map<string, ConfigFixture>();
  for (const [id, session] of native.sessions) {
    const fixture = new ConfigFixture(id, fixtures.size + 1);
    session.control.features = fixture.features;
    fixtures.set(id, fixture);
  }
  (window as any).__TAURI_INTERNALS__.invoke = (command: string, args: any) => command === 'runner_feature'
    ? fixtures.get(args.id)!.submit(args.id, args.request.request) : original(command, args);
  (window as any).__configFixtures = fixtures;
}
