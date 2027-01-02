import { transportDetail, directors, featureDetail, directorValue, isDirector, type SubagentRole } from './runnerConfigContract';
import { msg, errorText, HubError, type HubText } from './i18n';
import type { RunnerObservation } from './runnerControl';
import { observedSettings, settingChanges } from './runnerConfigDefaults';
import { roleSelector, RunnerOptionCatalogs, type CatalogDestination } from './RunnerOptionCatalogs';
import { destinationPage, type DestinationSelector, type ConfigModelOption } from './runnerConfigContract';
import { copy, same, record, isInspection, isTestSelection, isSessionProvider, sameInstallation, isPlan, isApply, validatePage, uniqueOptions,
  type SettingKey, type SettingApplication, type ConfigAccount, type ConfigCapability, type ConfigCatalog, type ConfigDesired, type ConfigIdentity,
  type ConfigInspect, type ConfigPlan, type ConfigApply, type ConfigRequest, type FeatureSnapshot,
  type FeatureAdmission, type FeatureResult, type BoundTestSelection, type SessionProvider,
  isProviderCatalog, isProviderReservationReceipt, type ProviderCatalog, type ConfigAction } from './runnerConfigContract';
import { runnerOwnsPresentation } from './runnerSubmission';

export interface ConfigTransport {
  identity(): ConfigIdentity | undefined;
  connection?(): string;
  available(): boolean;
  backgroundAvailable(): boolean;
  submit(session: string, request: ConfigRequest): Promise<FeatureAdmission>;
}
export type ConfigActivity = 'idle' | 'inspecting' | 'catalog' | 'planning' | 'applying' | 'verifying' | 'closed';
export type ConfigApplication = { receipt: FeatureResult; result?: ConfigApply;
  plan: ConfigPlan; before?: ConfigDesired; readbackError?: HubText;
  differences?: { setting: string; expected: unknown; observed: unknown }[];
  readbackScope?: { connection?: string; providerRevision: number };
  settingsVerifiedRevision?: number;
  verification: 'verified' | 'unavailable' | 'unknown' | 'observed' | 'different' };
export function planDiagnostic(plan?: ConfigPlan | null, receipt?: FeatureResult): HubText {
  if (!plan?.errors.length && !plan?.recommended_next_action) return '';
  const details = [...featureDetail(receipt).split('\n'), ...plan.errors, plan.recommended_next_action];
  return msg('config.requestFailed', { code: [...new Set(details.filter(Boolean))].join('\n') });
}
export function settingDifferences(expected: ConfigDesired, effective: ConfigDesired) {
  const changes = settingChanges(expected, effective);
  return (Object.keys(changes) as (keyof ConfigDesired)[]).map(setting =>
    ({ setting, expected: expected[setting], observed: effective[setting] }));
}
export function confirmedSettings(application: ConfigApplication): ConfigDesired {
  const result = application.result;
  return (!result?.outcome_unknown && result?.current) || Object.assign({}, application.before,
    ...result?.results.filter(step => step.outcome === 'success').map(step => step.committed) ?? []);
}
export function appliedRunMode(application: ConfigApplication) {
  if (application.verification !== 'verified') return;
  const result = application.result;
  const step = result?.results.find(step => step.setting === 'run_mode' && step.outcome === 'success');
  if (step?.committed?.run_mode) return result?.current?.run_mode ?? step.committed.run_mode;
  if (result?.apply_status === 'applied' && !application.plan.steps.includes('run_mode'))
    return result.current?.run_mode;
}
const terminal = (result: FeatureResult) => ['accepted', 'rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(result.state);
type ConfigWait = { id?: number; identity: ConfigIdentity; request: ConfigRequest;
  finish: (result: FeatureResult) => void; timer: ReturnType<typeof setTimeout> };

/** One Runner instance owns this service; drafts and receipts never enter preferences. */
export class RunnerConfigService {
  capability?: ConfigCapability;
  inspectionUnsupported = false;
  activity: ConfigActivity = 'idle';
  progress?: FeatureResult;
  actual?: ConfigInspect;
  private observation?: RunnerObservation;
  get settings() {
    const current = this.observation ? observedSettings(this.observation, this.capability?.latest_model_selection)
      : this.actual?.current;
    if (!current) return;
    return { ...current, automatic_art_director: directorValue(this.actual, 'automatic_art_director'),
      automatic_language_director: directorValue(this.actual, 'automatic_language_director') };
  }
  get availability() { return this.observation?.session_config?.availability ?? this.actual?.availability; }
  private get projection() { return this.observation?.session_config ?? this.actual; }
  get pendingSettings() { return this.projection?.pending_settings ?? {}; }
  get postRunActions() { return this.projection?.post_run_actions ?? []; }
  get tuningAccount() {
    return this.reservedAccount ?? (this.reservedProvider === null ? this.settings?.account : undefined);
  }
  get reservedAccount() { return this.observation?.session_config
    ? this.observation.session_config.reserved_account : this.actual?.reserved_account; }
  get reservedProvider() {
    return (this.observation?.session_config ?? this.actual)?.reserved_provider ?? null;
  }
  settingKeys(desired: ConfigDesired): SettingKey[] {
    const keys: SettingKey[] = [];
    for (const key of Object.keys(desired) as (keyof ConfigDesired)[]) {
      if (key !== 'model') keys.push(key);
      else {
        if (!desired.model || 'id' in desired.model) keys.push('model');
        if (desired.model && 'reasoning_effort' in desired.model) keys.push('reasoning_effort');
      }
    }
    return keys;
  }
  settingApplication(key: SettingKey): SettingApplication {
    if (isDirector(key)) return directorValue(this.actual, key) !== undefined
      && this.actual?.availability[key] && this.actual.setting_application?.[key] === 'next_execution'
      ? 'next_execution' : 'unavailable';
    if (this.capability?.independent_quick_settings) {
      const mode = this.projection?.setting_application?.[key];
      if (mode === undefined && (key === 'account' && this.projection?.account_reservation_available
        || key === 'provider' && this.projection?.provider_reservation_available)) return 'reservation';
      return mode === 'immediate' || mode === 'next_execution' || mode === 'reservation' ? mode : 'unavailable';
    }
    if (key === 'provider') {
      const action = this.providerAction;
      return action === 'reserve_provider' ? 'reservation' : action ? 'immediate' : 'unavailable';
    }
    const enabled = this.availability?.[key] ?? (key === 'reasoning_effort' ? this.availability?.model : undefined);
    if (key === 'account' && this.projection?.account_reservation_available && !enabled) return 'reservation';
    return enabled === false ? 'unavailable' : 'immediate';
  }
  get providerAction() {
    if (this.capability?.independent_quick_settings) {
      const mode = this.settingApplication('provider');
      if (mode === 'reservation') return this.supports('reserve_provider') ? 'reserve_provider' : undefined;
      return mode === 'immediate' && this.supports('select_provider') ? 'select_provider' : undefined;
    }
    const reserve = this.supports('reserve_provider') && this.capability?.provider_reservation === true
      && (this.observation?.session_config ?? this.actual)?.provider_reservation_available === true;
    const immediate = this.supports('select_provider') && (this.availability?.provider ?? !this.observation?.session_config);
    if (reserve && (this.reservedProvider !== null || !immediate)) return 'reserve_provider';
    if (this.supports('select_provider')) return 'select_provider';
  }
  get dependentAccounts() {
    const scope = this.scope, provider = this.reservedProvider;
    if (scope && provider !== null)
      return this.optionCatalogs.accountsFor(scope, provider);
  }
  catalog?: ConfigCatalog;
  private observedAccount?: string;
  private accountSetupRequired?: boolean;
  private configurationRequestId = 0;
  private optionsEpoch = 0;
  private catalogConnection?: string;
  private refreshEffectiveOptions = false;
  private backgroundCollection = false;
  private foregroundCatalogKey?: string;
  // Keep read progress separate while native continues to own admission and FIFO.
  private backgroundWait?: ConfigWait;
  get currentCatalog() {
    return this.optionsFor(undefined, true);
  }
  get quickSettingsCatalog() {
    const catalog = this.optionCatalogs.quickSettings(this.scope);
    return this.capability?.latest_model_selection ? catalog
      : { ...catalog, models: catalog.models.filter(model => model.id !== 'Latest') };
  }
  private get scope() {
    const root = this.snapshot?.runnerRoot;
    if (!this.capability) return;
    return root ? RunnerOptionCatalogs.rootKey(root) : this.identity?.session && JSON.stringify([this.identity.session]);
  }
  private get currentAccount(): ConfigAccount | undefined {
    if (this.observedAgentId && this.observedAccount !== undefined)
      return { agent_id: this.observedAgentId, profile_name: this.observedAccount };
    if (this.actual?.current.account.agent_id === this.observedAgentId) return this.actual?.current.account;
  }
  private optionKey(account = this.currentAccount) {
    return account ? RunnerOptionCatalogs.accountKey(account)
      : JSON.stringify([this.observedAgentId, null, this.identity?.session]);
  }
  optionsFor(account = this.currentAccount, partial = false) {
    const scope = this.scope;
    if (!scope || !account || !this.inspectionApplicable || this.providerOutcomeUnknown
      || account.agent_id !== this.observedAgentId) return;
    return this.optionCatalogs.options(scope, account, partial);
  }
  providerOutcomeUnknown = false;
  draft: ConfigDesired = {};
  plan?: ConfigPlan;
  error: HubText = '';
  readonly applications: ConfigApplication[] = [];
  private confirmations = new WeakMap<ConfigApplication, (application: ConfigApplication) => void>();
  get loadingOptions() { return this.backgroundCollection; }
  private identity?: ConfigIdentity;
  private agentId?: string;
  get observedAgentId() { return this.agentId; }
  private effectiveRevision = 0;
  get providerRevision() { return this.effectiveRevision; }
  private draftVersion = 0;
  private planned?: { identity: ConfigIdentity; draftVersion: number; connection?: string };
  private closed = false;
  private snapshot?: FeatureSnapshot;
  private receipts = new Map<number, FeatureResult>();
  private waiting?: ConfigWait;
  private selections: Promise<unknown> = Promise.resolve();
  serializeSelection<T>(run: () => Promise<T>, unavailable: () => T): Promise<T> {
    const identity = this.transport.identity(), connection = this.transport.connection?.();
    const selection = this.selections.then(() => !this.closed && identity && same(identity, this.transport.identity())
      && connection === this.transport.connection?.()
      ? run() : unavailable());
    this.selections = selection.catch(() => {});
    return selection;
  }
  private readonly optionCatalogs: RunnerOptionCatalogs;
  constructor(private readonly transport: ConfigTransport, private readonly changed: () => void,
    destination?: CatalogDestination) {
    this.optionCatalogs = new RunnerOptionCatalogs(changed, destination);
  }
  prepareSavedOptions(root: string, accounts: readonly (ConfigAccount | null | undefined)[]) {
    this.optionCatalogs.prepare(root, accounts);
  }
  get busy() { return !['idle', 'closed'].includes(this.activity); }
  get latestApplication() { return this.applications.at(-1); }
  get reservationPending() {
    return this.reservedProvider !== null || !!this.reservedAccount || Object.keys(this.pendingSettings).length > 0
      || this.postRunActions.some(action => !action.terminal && !action.settlement && action.phase !== 'cancelled');
  }
  get uncertain() { return this.blocksSettings(); }
  blocksSettings(keys?: SettingKey[]) {
    if (this.providerOutcomeUnknown || this.postRunActions.some(action => action.settlement?.outcome === 'uncertain'))
      return true;
    return this.applications.some(application => {
      if (application.verification !== 'unknown') return false;
      if (application.settingsVerifiedRevision === this.providerRevision
        && application.readbackScope?.connection === this.transport.connection?.()) return false;
      if (!keys || application.result || application.receipt.phase !== 'completed') return true;
      const affected = new Set(this.settingKeys(application.plan.desired));
      for (const step of application.plan.steps) affected.add(step);
      const dependencies: SettingKey[][] = [
        ['provider', 'account', 'model', 'reasoning_effort', 'service_tier'],
        ['run_mode', 'root', 'target'],
      ];
      return !affected.size || keys.some(key => affected.has(key)
        || dependencies.some(group => group.includes(key) && group.some(other => affected.has(other))));
    });
  }
  supports(action: ConfigAction) {
    return !this.closed && this.capability?.version === 1 && this.capability.options_revision === true
      && this.capability.operations.includes(`session_config.${action}`) === true;
  }
  get inspectionApplicable() {
    return this.observedAgentId !== 'none' && this.supports('inspect');
  }
  get requestAvailable() { return this.transport.available(); }
  get canApply() {
    const operation = this.plan?.plan_status === 'ready' ? 'apply' : this.plan?.continuation && 'confirm_reservation';
    const plan = this.plan;
    if (plan?.errors.length) return false;
    if (plan?.continuation && ('account' in plan.desired || plan.steps.includes('account'))
      && (plan.impact.account_selection !== 'reservation' || plan.steps.length !== 1 || plan.steps[0] !== 'account'
        || !('account' in plan.desired) || Object.keys(plan.desired).length !== 1
        || plan.changes.account && !same(plan.changes.account.to, plan.desired.account))) return false;
    return !!operation && this.supports(operation) && !this.busy && !!this.plan
      && !this.blocksSettings([...this.settingKeys(this.plan.desired), ...this.plan.steps])
      && !!this.planned && this.planned.draftVersion === this.draftVersion
      && this.planned.connection === this.transport.connection?.()
      && same(this.planned.identity, this.transport.identity()) && this.transport.available();
  }
  getReceipt(id: number) { return this.receipts.get(id); }
  observe(session: string, state: string, snapshot?: FeatureSnapshot, agentId?: string, account?: string,
    setupRequired?: boolean, observation?: RunnerObservation) {
    if (this.closed) return;
    const previousReservation = this.reservedProvider;
    this.observation = observation;
    const previousCapability = this.capability, previousAgentId = this.observedAgentId;
    this.agentId = state === 'ready' ? agentId : undefined;
    const connection = this.transport.connection?.();
    const replaced = state === 'ready' && this.catalogConnection !== undefined && connection !== this.catalogConnection;
    if (previousAgentId !== this.observedAgentId || replaced) {
      this.configurationRequestId = 0;
      this.effectiveRevision++;
      this.draftVersion++;
      this.actual = undefined;
      this.catalog = undefined;
      this.providerRecoveryError = '';
      this.plan = undefined;
      this.planned = undefined;
      const { account, model, service_tier, ...independent } = this.draft;
      this.draft = independent;
    }
    const accountChanged = previousAgentId !== this.observedAgentId || this.observedAccount !== account;
    this.observedAccount = account;
    const reservationChanged = previousReservation !== this.reservedProvider;
    if (reservationChanged) {
      this.actual = undefined;
      if (this.reservedProvider !== null && this.scope) this.optionCatalogs.retry(this.scope, this.reservationKey);
      if (previousReservation !== null && previousReservation === this.observedAgentId && accountChanged) {
        this.refreshEffectiveOptions = true;
        if (this.scope) this.optionCatalogs.retry(this.scope, this.optionKey());
      }
    }
    const setupCompleted = !accountChanged && this.accountSetupRequired === true && setupRequired === false
      && this.currentCatalog?.inspection.model_catalog_status !== 'available';
    if (accountChanged || setupCompleted || reservationChanged) {
      // Release waits for receipts that can no longer publish into the active scope.
      const background = this.backgroundWait;
      if (background && (previousAgentId !== this.observedAgentId || background.request.operation === 'session_config.inspect'))
        background.finish(this.unknown(background.request, background.id, true));
      this.optionsEpoch++;
      if (setupCompleted && this.scope && this.currentAccount)
        this.optionCatalogs.setupCompleted(this.scope, this.currentAccount);
    }
    this.accountSetupRequired = setupRequired;
    const previousUnsupported = this.inspectionUnsupported;
    let applicationChanged = false;
    const identity = state === 'ready' && snapshot && snapshot.generation > 0
      ? { session, generation: snapshot.generation } : undefined;
    if (this.identity && identity && !same(identity, this.identity)) { this.close(); return; }
    if (identity) this.identity = identity;
    this.snapshot = snapshot;
    const cap = snapshot?.sessionConfig;
    this.capability = state === 'ready' && cap?.version === 1 && cap.options_revision === true
      && Number.isSafeInteger(cap.options_page_size) && cap.options_page_size > 0 && cap.options_page_size <= 32
      && Array.isArray(cap.operations) && cap.operations.includes('session_config.inspect') ? cap : undefined;
    // Native ready snapshots publish capabilities from a completed authenticated observation.
    this.inspectionUnsupported = !!identity && !this.supports('inspect');
    const scope = this.scope;
    if (scope) {
      if (previousAgentId !== this.observedAgentId && this.needsProviderInspection)
        this.optionCatalogs.retry(scope, this.reservedProvider === null ? this.optionKey() : this.reservationKey);
      this.catalogConnection = connection;
      if (replaced || !previousCapability
        || !!previousCapability.latest_model_selection !== !!this.capability?.latest_model_selection) {
        this.optionsEpoch++;
        if (replaced) this.optionCatalogs.clear();
        else this.optionCatalogs.refresh(scope);
        const background = this.backgroundWait;
        if (background) background.finish(this.unknown(background.request, background.id, true));
      }
    }
    if (!this.capability) {
      if (previousCapability) this.effectiveRevision++;
      this.actual = undefined; this.catalog = undefined;
      if (previousCapability) this.optionsEpoch++;
      this.plan = undefined; this.planned = undefined;
    }
    for (const receipt of snapshot?.results ?? []) {
      if (receipt.feature !== 'session_config' || (receipt.id !== this.waiting?.id && !this.receipts.has(receipt.id))) continue;
      if (terminal(receipt)) this.receipts.set(receipt.id, copy(receipt));
      const application = this.applications.find(a => a.receipt.id === receipt.id && a.receipt.phase !== 'completed');
      if (application && receipt.phase === 'completed' && receipt.operation === application.receipt.operation) {
        if (!isApply(receipt.reply, application.plan, receipt.state)) {
          application.receipt = copy(receipt);
          this.confirmations.delete(application);
          applicationChanged = true;
          if (receipt.state === 'rejected' || receipt.state === 'failure' && !receipt.decodeError) {
            application.verification = 'unavailable';
            delete application.readbackScope;
            this.error = msg('config.requestFailed', { code: featureDetail(receipt) || receipt.state });
          } else if (identity && application.readbackScope) {
            const scope = application.readbackScope;
            void this.serializeSelection(async () => {
              if (this.busy || scope.connection !== this.transport.connection?.()
                || scope.providerRevision !== this.providerRevision || !application.readbackScope) return;
              try { await this.readback(identity, application, scope.connection); }
              finally { if (!this.closed) this.activity = 'idle'; this.changed(); }
            }, () => undefined);
          }
          continue;
        }
        const scope = application.readbackScope;
        delete application.readbackScope;
        application.receipt = copy(receipt);
        application.result = copy(receipt.reply);
        application.verification = receipt.reply.outcome_unknown ? 'unknown' : 'verified';
        if (!scope || scope.providerRevision !== this.providerRevision || scope.connection !== this.transport.connection?.()) {
          this.confirmations.delete(application);
          applicationChanged = true;
          continue;
        }
        if (this.latestApplication === application && !receipt.reply.outcome_unknown) this.error = '';
        this.publishConfirmation(application);
        if (identity && directors.some(key => key in application.plan.desired)) {
          void this.serializeSelection(async () => {
            if (this.busy || scope.connection !== this.transport.connection?.()
              || scope.providerRevision !== this.providerRevision) return;
            try { await this.refreshDirectors(application.plan.desired, identity); }
            finally { if (!this.closed) this.activity = 'idle'; this.changed(); }
          }, () => undefined);
        }
        applicationChanged = true;
      }
    }
    this.deliver();
    if (this.backgroundWait) this.deliver(this.backgroundWait);
    if (state === 'disconnected') this.close();
    else if (applicationChanged || this.waiting || previousUnsupported !== this.inspectionUnsupported
      || replaced || previousAgentId !== this.observedAgentId || !same(previousCapability, this.capability)) this.changed();
  }
  private deliver(wait = this.waiting) {
    if (!wait || wait.id === undefined || !same(wait.identity, this.identity)) return;
    const result = this.snapshot?.results.find(r => r.id === wait.id && r.feature === 'session_config'
      && r.operation === wait.request.operation);
    if (!result) return;
    if (wait === this.waiting) {
      this.progress = copy(result);
      // A confirmation can outlive the delivery deadline while Runner owns input.
      if (result.state === 'pending-interaction' && result.operation === 'session_config.confirm_reservation')
        clearTimeout(wait.timer);
    }
    if (terminal(result)) wait.finish(copy(result));
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.optionCatalogs.clear();
    this.effectiveRevision++;
    this.agentId = undefined;
    this.inspectionUnsupported = false;
    this.capability = undefined;
    this.actual = undefined;
    this.catalog = undefined;
    this.plan = undefined;
    this.planned = undefined;
    const wait = this.waiting;
    if (wait) wait.finish(this.unknown(wait.request, wait.id));
    const background = this.backgroundWait;
    if (background) background.finish(this.unknown(background.request, background.id, true));
    this.activity = 'closed';
    this.changed();
  }
  private unknown(request: ConfigRequest, id = 0, background = false): FeatureResult {
    return { id, feature: 'session_config', operation: request.operation, state: 'outcome-unknown',
      admission: !background && this.progress?.id === id ? this.progress.admission : 'unconfirmed', code: 'CONFIG_RECEIPT_UNAVAILABLE' };
  }
  private assertIdentity(identity: ConfigIdentity) {
    if (this.closed || !same(identity, this.transport.identity()) || !same(identity, this.identity))
      throw new HubError(msg('config.identityChanged'));
  }
  private request(request: ConfigRequest, background = false): Promise<FeatureResult> {
    const identity = this.transport.identity();
    const action = request.operation.split('.')[1] as ConfigAction;
    const slot = background ? 'backgroundWait' : 'waiting';
    if (action === 'inspect' && !this.inspectionApplicable) throw new HubError(msg('config.unsupported'));
    if (!identity || !this.supports(action) || this[slot]) throw new HubError(msg('config.unsupported'));
    this.assertIdentity(identity);
    if (!background) {
      this.progress = { id: 0, feature: 'session_config', operation: request.operation,
        state: 'sending', admission: 'unconfirmed' };
      this.changed();
    }
    return new Promise(resolve => {
      const finish = (result: FeatureResult) => {
        if (this[slot]?.finish !== finish) return;
        clearTimeout(this[slot].timer);
        this[slot] = undefined;
        if (!background) {
          this.progress = result;
          if (result.id) this.receipts.set(result.id, copy(result));
          this.changed();
        }
        resolve(result);
      };
      // Native owns the FIFO-head deadline; this is a bounded delivery grace.
      const timer = setTimeout(() => finish(this.unknown(request, this[slot]?.id, background)),
        (action === 'apply' || action === 'confirm_reservation' || action === 'select_provider' || action === 'reserve_provider'
          ? 1830 : action === 'plan' ? 630 : 450) * 1000);
      this[slot] = { identity: copy(identity), request, finish, timer };
      void this.transport.submit(identity.session, request).then(admission => {
        if (this[slot]?.finish !== finish) return;
        if (admission.state !== 'submitted') {
          finish({ ...this.unknown(request, 0, background), state: admission.state,
            admission: admission.state === 'not-sent' ? 'not-sent' : 'unconfirmed', code: admission.detail });
          return;
        }
        if (admission.generation !== identity.generation) { finish(this.unknown(request, admission.id, background)); return; }
        this[slot].id = admission.id;
        this.deliver(this[slot]);
        if (!background && this[slot]?.finish === finish) this.changed();
      }, reason => finish({ ...this.unknown(request, this[slot]?.id, background),
        code: transportDetail(request.operation, reason) }));
    });
  }
  private completion(receipt: FeatureResult) {
    if (receipt.decodeError && receipt.state !== 'rejected') throw new HubError(featureDetail(receipt));
    if (receipt.admission === 'rejected') throw new HubError(msg('config.requestFailed', {
      code: featureDetail(receipt) || 'CONFIG_REQUEST_REJECTED' }));
    if (receipt.phase !== 'completed' || !['accepted', 'rejected', 'failure', 'outcome-unknown'].includes(receipt.state)) {
      const status = msg(receipt.state === 'not-sent' ? 'config.notSent' : 'runtime.references.receiptUnknown');
      throw new HubError(msg('quick.outcome', { status, code: [receipt.operation, featureDetail(receipt)].join(' · ') }));
    }
    return receipt.reply;
  }
  async selectProvider(agentId: string, action: 'select_provider' | 'reserve_provider' = 'select_provider') {
    const current = this.observedAgentId;
    if (this.busy || this.blocksSettings(['provider']) || !current || !this.supports(action) || !this.transport.available()) return;
    if (action === 'select_provider' && agentId === current) return { confirmed: true, changed: false };
    this.progress = undefined;
    this.error = '';
    this.activity = 'applying'; this.changed();
    try {
      let consent: string | undefined;
      if (action === 'reserve_provider' && this.capability?.reservation_consent) {
        const connection = this.transport.connection?.(), revision = this.providerRevision;
        // Shared installation options cannot authorize release of this session's conversation.
        const discovery = await this.request({ operation: 'session_config.providers', api_version: 1 });
        if (discovery.state !== 'accepted')
          return { confirmed: false, receipt: discovery, code: featureDetail(discovery) || 'CONFIG_PROVIDER_INSPECTION_FAILED' };
        const catalog = this.completion(discovery);
        if (!isProviderCatalog(catalog)) throw new HubError('Hub session_config.providers: invalid Provider catalog');
        const candidate = catalog.providers.find(option => option.agent_id === agentId);
        if (!candidate || current !== catalog.current_agent_id || revision !== this.providerRevision
          || connection !== this.transport.connection?.() || this.closed) throw new HubError(msg('config.identityChanged'));
        if (!catalog.provider_reservation_available) throw new HubError(msg('assignment.unavailable'));
        consent = candidate.reservation_consent;
      }
      const receipt = await this.request({ operation: `session_config.${action}`, api_version: 1,
        expected_agent_id: current, agent_id: agentId, ...(consent && { reservation_consent: consent }) });
      const reply = receipt.reply;
      if (receipt.phase === 'completed' && record(reply) && reply.api_version === 1) {
        if (receipt.state === 'rejected' && !reply.outcome_unknown)
          return { confirmed: false, receipt, code: featureDetail(receipt), reason: typeof reply.reason === 'string' ? reply.reason : undefined,
            confirmations: reply.interaction_owner === 'runner_terminal' && Array.isArray(reply.required_confirmations)
              ? reply.required_confirmations.filter((v): v is string => typeof v === 'string') : [] };
        if (receipt.state === 'accepted' && action === 'reserve_provider' && isProviderReservationReceipt(reply)
          && reply.current_agent_id === current
          && reply.reserved_provider === (agentId === current ? null : agentId)) {
          return { confirmed: true, changed: false, reservation: reply.reservation_outcome };
        }
        if (receipt.state === 'accepted' && action === 'select_provider'
          && reply.current_agent_id === agentId && reply.selection_outcome !== 'reservation' && typeof reply.changed === 'boolean') {
          return { confirmed: true, changed: reply.changed };
        }
      }
      if (receipt.admission === 'rejected' || receipt.state === 'rejected') {
        return { confirmed: false, receipt, code: featureDetail(receipt) || 'CONFIG_PROVIDER_REJECTED' };
      }
      this.providerOutcomeUnknown = receipt.state !== 'not-sent';
      if (this.providerOutcomeUnknown) {
        this.optionsEpoch++;
        this.providerRecoveryError = '';
      }
      const status = msg(this.providerOutcomeUnknown ? 'config.receiptUnknown' : 'config.notSent');
      const code = runnerOwnsPresentation(receipt.presentation_disposition) ? receipt.decodeError
        : featureDetail(receipt) || `Hub ${receipt.operation}: expected correlated Provider selection`;
      this.error = code ? msg('quick.outcome', { status, code }) : status;
    } catch (reason) { this.error = errorText(reason); }
    finally { if (!this.closed) this.activity = 'idle'; this.changed(); }
  }
  get providers(): ProviderCatalog | undefined {
    const current = this.observedAgentId, scope = this.scope;
    if (!current || !scope || !this.supports('providers')) return;
    const inventory = this.optionCatalogs.providers(scope);
    if (!inventory?.choices.some(option => option.agent_id === current)) return;
    const immediate = this.availability?.provider;
    const wasBusy = inventory.immediateAvailable === false;
    return { api_version: 1, current_agent_id: current, provider_immediate_available: immediate,
      provider_reservation_available: (this.observation?.session_config ?? this.actual)?.provider_reservation_available,
      reserved_provider: this.reservedProvider, reserved_account: this.reservedProvider === null ? null : this.reservedAccount,
      providers: inventory.choices.map(option => ({ ...option, selected: option.agent_id === current,
        available: option.agent_id === current || (wasBusy && immediate === true) || option.available })) };
  }
  private providerRecoveryError: HubText = '';
  get providersError() {
    return this.providerRecoveryError || (this.scope ? this.optionCatalogs.error(this.scope, 'providers') : '');
  }
  get providersRefreshing() {
    return this.providerOutcomeUnknown ? this.backgroundCollection
      : !!this.scope && !!this.optionCatalogs.pending(this.scope, 'providers');
  }
  private async loadProviders(scope: string) {
    const revision = this.providerRevision, epoch = this.optionsEpoch;
    if (!this.canLoadOptions || scope !== this.scope) return;
    this.backgroundCollection = true;
    const order = this.optionCatalogs.beginCollection();
    try {
      const receipt = await this.request({ operation: 'session_config.providers', api_version: 1 }, true);
      if (this.closed || scope !== this.scope || revision !== this.providerRevision || epoch !== this.optionsEpoch) return;
      const reply = this.completion(receipt);
      if (receipt.state !== 'accepted') throw new HubError(msg('config.requestFailed', {
        code: featureDetail(receipt) || 'CONFIG_PROVIDER_INSPECTION_FAILED' }));
      if (!isProviderCatalog(reply)) throw new HubError('Hub session_config.providers: invalid providers or current_agent_id');
      if (reply.current_agent_id !== this.observedAgentId) throw new HubError(msg('config.identityChanged'));
      this.optionCatalogs.publishProviders(scope, reply, order);
      this.providerOutcomeUnknown = false;
    }
    finally { this.backgroundCollection = false; this.changed(); }
  }
  private readonly inspectionSources = new WeakMap<ConfigInspect, { id: number; revision: number; connection?: string }>();
  private async page(identity: ConfigIdentity, account?: ConfigAccount, offset = 0, guard?: string, background = false) {
    this.assertIdentity(identity);
    const revision = this.providerRevision, connection = this.transport.connection?.();
    const receipt = await this.request({ operation: 'session_config.inspect', api_version: 1, offset,
      ...(account ? { account: copy(account) } : {}), ...(guard ? { options_revision: guard } : {}) }, background);
    this.assertIdentity(identity);
    if (revision !== this.providerRevision || connection !== this.transport.connection?.())
      throw new HubError(msg('config.identityChanged'));
    const reply = this.completion(receipt);
    if (receipt.state !== 'accepted') throw new HubError(msg('config.requestFailed', {
      code: featureDetail(receipt) || 'CONFIG_INSPECTION_FAILED' }));
    if (!isInspection(reply) || this.observedAgentId !== undefined && !reply.effective.agent_id)
      throw new HubError('Hub session_config.inspect: expected valid current, effective Provider and options page');
    if (this.observedAgentId !== undefined && reply.effective.agent_id !== this.observedAgentId)
      throw new HubError(msg('config.identityChanged'));
    const inspection = copy(reply);
    this.inspectionSources.set(inspection, { id: receipt.id, revision, connection });
    return inspection;
  }
  /** Read-only admission evidence for explicit native acceptance, never a preference. */
  async selectTestAccount(provider: SessionProvider): Promise<BoundTestSelection | undefined> {
    if (this.busy || this.closed || this.uncertain) return;
    const identity = this.transport.identity(), root = this.snapshot?.runnerRoot;
    this.activity = 'inspecting'; this.error = ''; this.changed();
    try {
      if (!identity || !root || !this.transport.available() || !isSessionProvider(provider)
        || this.capability?.test_account_selection !== true || !this.capability.test_account_providers?.includes(provider))
        throw new Error('TEST_ACCOUNT_SELECTION_UNSUPPORTED');
      this.assertIdentity(identity);
      const receipt = await this.request({ operation: 'session_config.inspect', api_version: 1, execution_context: 'test', agent_id: provider });
      this.assertIdentity(identity);
      const reply = this.completion(receipt);
      if (receipt.state !== 'accepted' || !isTestSelection(reply)) {
        const details = !receipt.diagnostics?.length && record(reply) ? [reply.actual_result, reply.recommended_next_action]
          .filter((s): s is string => typeof s === 'string' && !!s) : [];
        throw new Error([featureDetail(receipt) || 'TEST_ACCOUNT_EVIDENCE_UNVERIFIED', ...details].join('. '));
      }
      if (reply.account.agent_id !== provider) throw new Error('TEST_ACCOUNT_PROVIDER_MISMATCH');
      if (this.snapshot?.runnerRoot !== root || !sameInstallation(reply.runner_root, root))
        throw new Error('TEST_ACCOUNT_INSTALLATION_MISMATCH');
      const home = reply.codex_home ?? reply.claude_config_dir;
      const expectedHome = `${reply.runner_root.replace(/\/$/, '')}/local/profiles/${provider}/accounts/${reply.account.profile_name}`;
      if (!sameInstallation(home, expectedHome)) throw new Error('TEST_ACCOUNT_PROFILE_MISMATCH');
      return { identity: copy(identity), selection: copy(reply) };
    } catch (reason) {
      this.error = msg('config.testAccountFailed', { diagnostic: String(reason instanceof Error ? reason.message : reason) });
      return undefined;
    } finally { if (!this.closed) this.activity = 'idle'; this.changed(); }
  }
  async inspect(account?: ConfigAccount, reuseOptions = false, refreshSettings = false) {
    if (this.busy || this.closed) return;
    this.activity = account ? 'catalog' : 'inspecting';
    this.error = '';
    this.catalog = undefined;
    this.plan = undefined;
    this.planned = undefined;
    this.changed();
    const version = this.draftVersion;
    const providerRevision = this.providerRevision;
    try {
      const identity = this.transport.identity();
      if (!identity) throw new HubError(msg('config.notReady'));
      const epoch = this.optionsEpoch;
      const selected = account?.agent_id === this.observedAgentId ? account : undefined;
      const catalog = await this.inspectCatalog(identity, selected, reuseOptions, refreshSettings);
      this.assertIdentity(identity);
      if (version !== this.draftVersion) throw new HubError(msg('config.draftChanged'));
      if (providerRevision !== this.providerRevision || epoch !== this.optionsEpoch)
        throw new HubError(msg('config.identityChanged'));
      this.catalog = catalog;
      return { catalog };
    } catch (reason) {
      this.error = errorText(reason);
      return { error: this.error };
    }
    finally { this.foregroundCatalogKey = undefined; if (!this.closed) this.activity = 'idle'; this.changed(); }
  }
  private async inspectCatalog(identity: ConfigIdentity, selected: ConfigAccount | undefined,
    reuseOptions: boolean, refreshSettings: boolean): Promise<ConfigCatalog> {
    const account = selected ?? this.currentAccount, scope = this.scope, epoch = this.optionsEpoch;
    const key = account && RunnerOptionCatalogs.accountKey(account);
    const pending = scope && key ? this.optionCatalogs.pending(scope, key) : undefined;
    if (pending) {
      this.foregroundCatalogKey = key;
      await pending;
    }
    if (epoch !== this.optionsEpoch || scope !== this.scope) throw new HubError(msg('config.identityChanged'));
    let retained = reuseOptions || pending ? this.optionsFor(account) : undefined;
    if (scope && key && !retained) {
      let collected: ConfigCatalog | undefined;
      await this.optionCatalogs.load(scope, key, async () => {
        const version = this.optionCatalogs.beginCollection();
        const result = await this.collect(identity, selected);
        if (result && epoch === this.optionsEpoch && scope === this.scope) {
          collected = result;
          this.acceptCollection(scope, result, version);
        }
      }, true);
      if (epoch !== this.optionsEpoch || scope !== this.scope) throw new HubError(msg('config.identityChanged'));
      if (collected) return collected;
      retained = this.optionsFor(account);
      const error = this.optionCatalogs.error(scope, key);
      if (!retained) throw new HubError(error || msg('config.incomplete'));
    }
    return this.finishInspection(identity, scope, epoch, selected, retained, refreshSettings);
  }
  private async finishInspection(identity: ConfigIdentity, scope: string | undefined, epoch: number,
    selected: ConfigAccount | undefined, retained: ReturnType<RunnerConfigService['optionsFor']>,
    refreshSettings: boolean): Promise<ConfigCatalog> {
    if (!retained) {
      const version = this.optionCatalogs.beginCollection();
      const collected = await this.collect(identity, selected);
      if (!collected || epoch !== this.optionsEpoch) throw new HubError(msg('config.identityChanged'));
      this.acceptCollection(scope, collected, version);
      return collected;
    }
    if (!this.actual || refreshSettings && !this.observation?.session_config) {
      const order = this.optionCatalogs.beginCollection();
      const actual = await this.page(identity);
      if (epoch !== this.optionsEpoch) throw new HubError(msg('config.identityChanged'));
      this.observeVerifiedPage(actual, order);
    }
    const applicable = this.optionsFor(selected);
    if (!applicable || !this.actual) throw new HubError(msg('config.incomplete'));
    return { identity: copy(identity), account: copy(selected), options: applicable.options,
      inspection: { ...this.actual, model_options_account: applicable.inspection.model_options_account,
        model_catalog_status: applicable.inspection.model_catalog_status } };
  }
  private async collect(identity: ConfigIdentity, selected?: ConfigAccount, background?: () => boolean) {
      const cap = this.capability;
      if (!cap || !this.inspectionApplicable) throw new HubError(msg('config.unsupported'));
      const observedAgentId = this.observedAgentId;
      const first = await this.page(identity, selected, 0, undefined, !!background);
      const expected = selected ?? (this.capability?.independent_quick_settings
        ? first.reserved_account ?? (first.reserved_provider != null ? null : first.current.account)
        : first.current.account);
      if (!same(first.model_options_account, expected)) throw new HubError(msg('config.identityChanged'));
      const options = copy(first.options);
      let page = first, offset = 0;
      for (;;) {
        if (!validatePage(page, first, offset, cap.options_page_size)) throw new HubError(msg('config.incomplete'));
        if (page.options_page.next_offset === null) break;
        if (background && !background()) return undefined;
        offset = page.options_page.next_offset;
        page = await this.page(identity, selected, offset, first.options_revision, !!background);
        for (const key of ['targets', 'accounts', 'models'] as const) {
          // Concatenate only after validating this page; publish only at terminal null.
          if (!validatePage(page, first, offset, cap.options_page_size)) throw new HubError(msg('config.incomplete'));
          (options[key] as unknown[]).push(...page.options[key]);
        }
        if (!uniqueOptions(options)) throw new HubError(msg('config.identityChanged'));
      }
      if (!uniqueOptions(options) || (selected && !options.accounts.some(a => same(a, selected))))
        throw new HubError(msg('config.identityChanged'));
      const applicable = isSessionProvider(observedAgentId) && first.effective.agent_id === observedAgentId;
      const accountsProvider = first.reserved_provider ?? observedAgentId;
      options.accounts = isSessionProvider(accountsProvider) ? options.accounts.filter(a => a.agent_id === accountsProvider) : [];
      if (!applicable || first.model_options_account?.agent_id !== observedAgentId) options.models = [];
      return { identity: copy(identity), account: copy(selected), inspection: first, options };
  }
  private observeInspection(inspection: ConfigInspect) {
    const read = this.inspectionSources.get(inspection);
    if (!read || read.revision !== this.providerRevision || read.connection !== this.transport.connection?.()) return;
    if (read.id < this.configurationRequestId) return;
    this.configurationRequestId = read.id;
    this.actual = inspection;
    if (inspection.current.account.agent_id !== this.observedAgentId || !this.capability
      || !validatePage(inspection, inspection, 0, this.capability.options_page_size)
      || !uniqueOptions(inspection.options)) return;
    for (const application of this.applications) {
      const scope = application.readbackScope;
      if (scope && application.receipt.phase === 'completed' && scope.connection === read.connection
        && read.id > application.receipt.id) this.reconcile(application, inspection);
    }
  }
  private acceptCollection(scope: string | undefined, catalog: ConfigCatalog, version: number, observe = true) {
    const sampledAccount = catalog.inspection.model_options_account;
    const validModels = sampledAccount?.agent_id === this.observedAgentId;
    const account = validModels && sampledAccount ? sampledAccount : catalog.inspection.current.account;
    if (scope && scope === this.scope && account.agent_id === this.observedAgentId) {
      this.optionCatalogs.publish(scope, account, catalog.options,
        validModels ? catalog.inspection.model_catalog_status : undefined, version,
        catalog.inspection.reserved_provider ?? account.agent_id, catalog.inspection.options_page.totals.accounts);
      if (catalog.inspection.reserved_provider == null && same(account, this.currentAccount))
        this.refreshEffectiveOptions = false;
    }
    if (!observe) return;
    this.observeInspection(catalog.inspection);
  }
  private get reservationKey() { return JSON.stringify(['reserved-accounts', this.reservedProvider]); }
  get optionsRefreshing() {
    return !!this.scope && !!this.optionCatalogs.pending(this.scope, this.optionKey());
  }
  private get canLoadOptions() {
    return !this.closed && !this.busy && !this.backgroundCollection
      && !this.backgroundWait && this.transport.backgroundAvailable();
  }

  get supportsRoles() {
    return this.supports('catalog') && !!this.capability?.destination_catalogs?.includes('subagent_roles');
  }
  private get roleSelector() {
    return roleSelector(this.observedAgentId);
  }
  get roles() {
    return this.scope && this.supportsRoles
      ? this.optionCatalogs.rolesFor(this.scope, JSON.stringify(this.roleSelector)) : undefined;
  }
  entryRoleStatus(provider?: string, prepare = false) {
    const scope = this.scope;
    if (!scope || !this.supportsRoles) return;
    const selector = roleSelector(provider ?? this.observedAgentId), key = JSON.stringify(selector);
    const error = this.optionCatalogs.error(scope, key);
    if (error) return error;
    if (prepare && this.canLoadOptions && !this.optionCatalogs.rolesFor(scope, key)
      && !this.optionCatalogs.pending(scope, key)) void this.loadDestination(scope, key, selector);
    return msg('runtime.entry.checking');
  }

  private prepareDestination(scope: string, selector: DestinationSelector) {
    const account = selector.account, provider = account?.agent_id ?? selector.agent_id!;
    const key = account ? this.optionKey(account) : JSON.stringify(['accounts', provider]);
    if (!this.supports('catalog') || !this.capability?.destination_catalogs?.includes(account ? 'models' : 'accounts')
      || this.optionCatalogs.pending(scope, key) || this.optionCatalogs.error(scope, key)) return;
    if (account ? this.optionCatalogs.hasModelResult(scope, account) : this.optionCatalogs.accountsFor(scope, provider)) return;
    return this.loadDestination(scope, key, selector);
  }
  async requireRoles() {
    const scope = this.scope, selector = this.roleSelector, key = JSON.stringify(selector);
    if (!scope || !this.supportsRoles || this.roles) return;
    this.foregroundCatalogKey = key;
    try {
      await (this.optionCatalogs.pending(scope, key) ?? this.loadDestination(scope, key, selector, true));
      const error = this.optionCatalogs.error(scope, key);
      if (error) throw new HubError(error);
    } finally { this.foregroundCatalogKey = undefined; }
  }

  private loadDestination(scope: string, key: string, selector: DestinationSelector, assigned = false) {
    const identity = this.transport.identity(), size = this.capability?.options_page_size;
    if (!identity || !size) return;
    const epoch = this.optionsEpoch;
    const applicable = () => !this.closed && scope === this.scope && epoch === this.optionsEpoch
      && same(identity, this.transport.identity());
    if (!assigned) this.backgroundCollection = true;
    return this.optionCatalogs.load(scope, key, async () => {
      try {
        const roles: SubagentRole[] = [];
        const accounts: ConfigAccount[] = [], models: ConfigModelOption[] = [];
        const version = this.optionCatalogs.beginCollection();
        let offset: number | null = 0, first: { revision: string; total: number } | undefined;
        while (offset !== null) {
          this.assertIdentity(identity);
          if (!applicable() || offset && this.foregroundCatalogKey !== key && !this.transport.backgroundAvailable()) return;
          const receipt = await this.request({ ...selector, operation: 'session_config.catalog', api_version: 1,
            offset, ...(first ? { options_revision: first.revision } : {}) }, !assigned);
          this.assertIdentity(identity);
          const reply = this.completion(receipt);
          if (receipt.state !== 'accepted')
            throw new HubError(msg('config.requestFailed', { code: featureDetail(receipt) || 'CONFIG_CATALOG_RETRIEVAL_FAILED' }));
          const page = destinationPage(reply, selector, offset, size, first);
          if (!page) throw new HubError(`Hub session_config.catalog: invalid selector, revision or options_page at offset ${offset}`);
          first ??= page;
          if (page.roles) roles.push(...page.roles);
          accounts.push(...page.accounts ?? []); models.push(...page.models ?? []);
          offset = page.next;
        }
        if (selector.catalog) {
          if (new Set(roles.map(role => role.id)).size !== roles.length) throw new HubError(msg('config.incomplete'));
          if (applicable()) this.optionCatalogs.publishRoles(scope, key, version, roles);
          return;
        }
        if (!uniqueOptions({ accounts, models, targets: [], run_modes: [] })) throw new HubError(msg('config.incomplete'));
        if (applicable()) this.optionCatalogs.publishDestination(scope, selector.account?.agent_id ?? selector.agent_id!,
          version, selector.account ? { account: selector.account, models } : { accounts });
      } catch (reason) {
        if (applicable()) throw reason;
      } finally { if (!assigned) this.backgroundCollection = false; this.changed(); }
    });
  }
  prepareOptions() {
    const scope = this.scope, root = this.snapshot?.runnerRoot, provider = this.observedAgentId;
    if (!scope || !this.canLoadOptions || !provider) return;
    if (this.providerOutcomeUnknown) {
      if (!this.providerRecoveryError) void this.loadProviders(scope).catch(reason => {
        this.providerRecoveryError = errorText(reason); this.changed();
      });
      return;
    }
    if (this.supports('providers') && (!this.providers || this.optionCatalogs.needsProviders(scope)) && !this.providersError
      && !this.optionCatalogs.pending(scope, 'providers')) {
      void this.optionCatalogs.load(scope, 'providers', () => this.loadProviders(scope));
      return;
    }
    const destination = this.tuningAccount;
    if (destination && !same(destination, this.currentAccount) && this.prepareDestination(scope, { account: destination })) return;
    if (this.lookupOptions()) return;
    if (this.supportsRoles && !this.roles) {
      const selector = this.roleSelector, key = JSON.stringify(selector);
      if (!this.optionCatalogs.pending(scope, key) && !this.optionCatalogs.error(scope, key)
        && this.loadDestination(scope, key, selector)) return;
    }
    if (this.reservedProvider !== null) return;
    if (root && this.currentCatalog) for (const account of this.optionCatalogs.preparedAccounts(root, provider)) {
      if (this.currentCatalog.options.accounts.some(candidate => same(candidate, account))
        && !this.optionsFor(account)) this.lookupOptions(account);
      if (this.backgroundCollection) return;
    }
    const providers = new Set([provider, ...this.optionCatalogs.providers(scope)?.choices.map(choice => choice.agent_id) ?? []]);
    for (const agent_id of providers) {
      if (!isSessionProvider(agent_id)) continue;
      const accounts = this.optionCatalogs.accountsFor(scope, agent_id);
      if (!accounts) {
        if (this.prepareDestination(scope, { agent_id })) return;
        continue;
      }
      for (const account of accounts) if (this.prepareDestination(scope, { account })) return;
    }
  }
  private get needsProviderInspection() {
    return !this.actual && this.applications.some(({ receipt, readbackScope, settingsVerifiedRevision }) =>
      receipt.phase === 'completed' && readbackScope && readbackScope.connection === this.transport.connection?.()
      && readbackScope.providerRevision !== this.providerRevision && settingsVerifiedRevision !== this.providerRevision);
  }
  lookupOptions(selected?: ConfigAccount, retry = false) {
    const account = selected ?? (this.capability?.independent_quick_settings && this.reservedProvider === null
      ? this.reservedAccount ?? this.currentAccount : this.currentAccount), scope = this.scope;
    const identity = this.transport.identity();
    const reservation = this.reservedProvider;
    if (selected && reservation !== null || reservation === 'none') return;
    const needsReadback = !selected && this.needsProviderInspection;
    const refresh = needsReadback || (reservation !== null ? !this.dependentAccounts : !selected && this.refreshEffectiveOptions);
    if (!identity || !scope || !this.observedAgentId || !this.inspectionApplicable || this.providerOutcomeUnknown
      || account && account.agent_id !== this.observedAgentId
      || (reservation !== null ? !refresh : !refresh && this.optionsFor(account))) return;
    const key = reservation === null ? this.optionKey(account) : this.reservationKey;
    const pending = this.optionCatalogs.pending(scope, key);
    if (pending) return pending;
    if (!this.canLoadOptions || !retry && this.optionCatalogs.error(scope, key)) return;
    const epoch = this.optionsEpoch;
    const applicable = () => !this.closed && scope === this.scope && epoch === this.optionsEpoch && !this.providerOutcomeUnknown;
    this.backgroundCollection = true;
    return this.optionCatalogs.load(scope, key, async () => {
      try {
        if (!applicable() || this.foregroundCatalogKey !== key && !this.transport.backgroundAvailable()) return;
        const version = this.optionCatalogs.beginCollection();
        const catalog = await this.collect(identity, selected,
          () => applicable() && (this.foregroundCatalogKey === key || !this.busy && this.transport.backgroundAvailable()));
        if (!catalog || !applicable()) return;
        if (selected && !same(catalog.inspection.model_options_account, selected)
          || this.observedAccount !== undefined && catalog.inspection.effective.account !== this.observedAccount)
          throw new HubError(msg('config.identityChanged'));
        this.acceptCollection(scope, catalog, version, this.foregroundCatalogKey === key || !this.busy && !this.plan);
      } catch (reason) {
        if (applicable()) throw reason;
      } finally { this.backgroundCollection = false; this.changed(); }
    }, retry);
  }
  setDraft(change: ConfigDesired) {
    if (this.closed) return;
    this.draft = { ...this.draft, ...copy(change) };
    if (this.draft.model?.id === 'Latest' && !this.draft.model.agent_id)
      this.draft.model.agent_id = this.reservedProvider ?? this.observedAgentId;
    this.draftVersion++;
    this.plan = undefined;
    this.planned = undefined;
    this.error = '';
    this.changed();
  }
  resetDraft() {
    if (this.busy || this.closed) return;
    this.draft = {};
    this.draftVersion++;
    this.plan = undefined;
    this.planned = undefined;
    this.catalog = undefined;
    this.changed();
  }
  async createPlan() {
    if (this.busy || this.closed) return;
    this.progress = undefined;
    this.error = '';
    this.plan = undefined;
    this.planned = undefined;
    const identity = this.transport.identity(), version = this.draftVersion, desired = copy(this.draft);
    const providerRevision = this.providerRevision, connection = this.transport.connection?.();
    if (directors.some(key => key in desired && (typeof desired[key] !== 'boolean'
      || this.settingApplication(key) === 'unavailable'))) {
      this.error = msg('assignment.unavailable'); this.changed(); return;
    }
    if (desired.model?.restore && (!this.capability?.latest_preference_restore || !this.capability.latest_model_selection)) {
      this.error = msg('config.restoreUnavailable'); this.changed(); return;
    }
    if (desired.model?.id === 'Latest' && !this.capability?.latest_model_selection) {
      this.error = msg('config.unsupported'); this.changed(); return;
    }
    if (!identity || !this.supports('plan') || !this.transport.available()) {
      this.error = msg('config.notReady'); this.changed(); return;
    }
    this.activity = 'planning'; this.changed();
    let outcome: FeatureResult['state'] | undefined;
    try {
      const receipt = await this.request({ operation: 'session_config.plan', api_version: 1, desired });
      outcome = receipt.state;
      this.assertIdentity(identity);
      const reply = this.completion(receipt);
      if (!isPlan(reply)) {
        if (receipt.state !== 'accepted') throw new HubError(msg('config.requestFailed', {
          code: featureDetail(receipt) || 'session_config.plan · ' + receipt.state }));
        throw new HubError('Hub session_config.plan: expected valid plan_status, steps, revision and plan evidence');
      }
      if (!same(reply.desired, desired) || (reply.plan_status === 'ready' && receipt.state !== 'accepted'))
        throw new HubError('Hub session_config.plan: desired settings or completion status do not match');
      if (version !== this.draftVersion || providerRevision !== this.providerRevision)
        throw new HubError(msg('config.draftChanged'));
      this.plan = copy(reply);
      this.planned = { identity: copy(identity), draftVersion: version, connection };
      if (reply.plan_status !== 'ready') await this.refreshDirectors(desired, identity);
    } catch (reason) { this.error = errorText(reason); }
    finally { if (!this.closed) this.activity = 'idle'; this.changed(); }
    return outcome;
  }
  private publishConfirmation(application: ConfigApplication) {
    if (!application.result) return;
    const notify = this.confirmations.get(application);
    this.confirmations.delete(application);
    notify?.(application);
  }
  async apply(onConfirmed?: (application: ConfigApplication) => void, stillApplicable?: () => boolean,
    explicitAccountReservation = false) {
    if (!this.canApply || !this.plan || !this.planned) return;
    const plan = copy(this.plan), before = copy(this.settings), { identity, connection } = this.planned;
    const providerRevision = this.providerRevision;
    this.error = '';
    try {
      if (stillApplicable && !stillApplicable()) return;
      this.activity = 'applying'; this.changed();
      const receipt = await this.request({ operation: plan.continuation?.operation ?? 'session_config.apply', api_version: 1,
        desired: copy(plan.desired), revision: plan.revision, plan_id: plan.plan_id!,
        ...(explicitAccountReservation && this.capability?.reservation_consent && plan.continuation
          && plan.plan_status === 'confirmation_required' && 'account' in plan.desired
          && { reservation_consent: plan.plan_id! }) });
      const reply = receipt.phase === 'completed' ? receipt.reply : undefined;
      const valid = isApply(reply, plan, receipt.state);
      const ownerRejected = receipt.state === 'rejected' && valid && reply.apply_status === 'rejected' && reply.results.length === 0;
      const rejected = receipt.admission === 'rejected' || receipt.state === 'rejected' && !valid;
      const noEffect = receipt.state === 'not-sent' || rejected || ownerRejected
        || !valid && receipt.state === 'failure' && !receipt.decodeError;
      const application: ConfigApplication = { receipt: copy(receipt), result: valid ? copy(reply) : undefined,
        plan, before,
        verification: noEffect ? 'unavailable' : !valid || receipt.state === 'outcome-unknown' || reply.outcome_unknown
          ? 'unknown' : 'verified' };
      this.applications.push(application);
      const applicable = providerRevision === this.providerRevision && connection === this.transport.connection?.() && !this.closed;
      if (applicable) this.configurationRequestId = Math.max(this.configurationRequestId, receipt.id);
      if (valid && !applicable) return;
      if (onConfirmed && applicable && (valid || receipt.phase !== 'completed' && !noEffect))
        this.confirmations.set(application, onConfirmed);
      this.publishConfirmation(application);
      this.plan = undefined; this.planned = undefined; this.catalog = undefined;
      if (ownerRejected) {
        this.error = msg('config.requestFailed', { code: featureDetail(receipt) || reply.code || 'CONFIG_REQUEST_REJECTED' });
      }
      if (!valid) {
        const detail = featureDetail(receipt);
        const status = msg(receipt.state === 'not-sent' ? 'config.notSent' : 'config.receiptUnknown');
        this.error = rejected ? msg('config.requestFailed', { code: detail || 'CONFIG_REQUEST_REJECTED' })
          : detail ? msg('quick.outcome', { status, code: detail }) : status;
        if (!noEffect && connection === this.transport.connection?.() && !this.closed) {
          application.readbackScope = { connection, providerRevision };
          if (receipt.phase === 'completed' && providerRevision === this.providerRevision
            && !directors.some(key => key in plan.desired))
            await this.readback(identity, application, connection);
        }
      }
      if (applicable && (valid || rejected || !noEffect && receipt.phase === 'completed')) await this.refreshDirectors(plan.desired, identity);
      return application;
    } catch (reason) {
      this.plan = undefined; this.planned = undefined; this.error = errorText(reason);
    } finally { if (!this.closed) this.activity = 'idle'; this.changed(); }
  }
  private async refreshDirectors(desired: ConfigDesired, identity: ConfigIdentity) {
    if (!this.actual || !directors.some(key => key in desired)) return;
    const current = { ...this.actual.current };
    for (const key of directors) if (key in desired) delete current[key];
    this.actual = { ...this.actual, current };
    this.activity = 'verifying';
    try {
      const order = this.optionCatalogs.beginCollection();
      const page = await this.page(identity);
      this.observeVerifiedPage(page, order);
      if (directors.some(key => key in desired && directorValue(page, key) === undefined))
        this.error = msg('runtime.entry.freshUnavailable');
    } catch (reason) {
      this.error = errorText(reason);
    }
  }
  private async readback(identity: ConfigIdentity, application: ConfigApplication, connection?: string) {
    this.activity = 'verifying';
    const order = this.optionCatalogs.beginCollection();
    const observed = await this.page(identity).catch(reason => {
      application.readbackError = errorText(reason);
      return undefined;
    });
    if (!observed || connection !== this.transport.connection?.() || !this.capability
      || observed.current.account.agent_id !== this.observedAgentId
      || !validatePage(observed, observed, 0, this.capability.options_page_size)
      || !uniqueOptions(observed.options)) return;
    this.observeVerifiedPage(observed, order);
  }
  private reconcile(application: ConfigApplication, observed: ConfigInspect) {
    const { plan } = application;
    // resolved is a full snapshot. Unrelated settings are not part of this operation.
    const expected = { ...plan.desired };
    for (const key of Object.keys(expected) as (keyof ConfigDesired)[]) {
      if (plan.resolved && key in plan.resolved) Object.assign(expected, { [key]: plan.resolved[key] });
    }
    if (directors.some(key => key in expected && directorValue(observed, key) === undefined)) return;
    const effective: ConfigDesired = { ...observed.current };
    if (plan.impact.account_selection === 'reservation') {
      if (observed.reserved_account === undefined) return;
      const change = plan.changes.account;
      if (change && same(change.from, change.to)) expected.account = null;
      effective.account = observed.reserved_account;
    }
    for (const [step, reserved] of Object.entries(plan.reservations ?? {})) {
      if (!record(observed.pending_settings) || !Array.isArray(observed.post_run_actions)) return;
      const keys = step === 'run_mode' ? ['run_mode', 'root'] : [step];
      for (const key of keys as (keyof ConfigDesired)[]) {
        if (!(key in expected) && !(key in reserved)) continue;
        Object.assign(expected, { [key]: reserved[key] ?? null });
        Object.assign(effective, { [key]: observed.pending_settings[key] ?? null });
      }
    }
    // A later Provider revision can establish current values only. Keep the original receipt unresolved.
    if (application.readbackScope?.providerRevision !== this.providerRevision) {
      application.settingsVerifiedRevision = this.providerRevision;
      return;
    }
    application.differences = settingDifferences(expected, effective);
    application.verification = application.differences.length ? 'different' : 'observed';
    delete application.readbackScope;
    if (this.activity === 'verifying' && application === this.latestApplication)
      this.error = msg(application.verification === 'different' ? 'config.readbackDifferent' : 'config.readbackMatches');
  }
  private observeVerifiedPage(observed: ConfigInspect, order: number) {
    const previous = this.actual;
    this.observeInspection(observed);
    const size = this.capability?.options_page_size, scope = this.scope;
    if (!scope || !size || !isSessionProvider(this.observedAgentId)
      || !validatePage(observed, observed, 0, size) || !uniqueOptions(observed.options)
      || !same(observed.model_options_account, observed.current.account)
      || observed.model_options_account?.agent_id !== this.observedAgentId) return;
    const optionsChanged = previous?.options_page.offset === 0
      && same(previous.model_options_account, observed.model_options_account)
      && previous.options_revision !== observed.options_revision;
    this.optionCatalogs.observePage(scope, observed, optionsChanged, order);
  }
}
