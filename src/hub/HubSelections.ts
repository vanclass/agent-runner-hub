import { msg, errorText, HubError, type HubText } from './i18n';
import { projectEntryDefaults } from './preferences';
import type { EntryDefaults } from './singleEntry';
import type { RunnerConfigService } from './RunnerConfigService';
import type { OptionCatalog } from './RunnerOptionCatalogs';
import { copy, same, isSessionProvider, type ConfigCatalog, type ConfigDesired, type ConfigInspect, type ConfigSettings } from './runnerConfigContract';
import { configToEntryDefaults, currentProviderDefaults } from './runnerConfigDefaults';
import type { RunnerObservation } from './runnerControl';
import { runModes } from './runnerWork';
import type { RunMode } from './RunnerNavigation';

/** Owns saved requests independently of the Runner's actual settings. */
export class HubSelections {
  defaults: EntryDefaults;
  get catalog() {
    const source = this.source();
    const service = this.inspectionEdits ? source : this.catalogSource;
    if (source && service !== source) return;
    return service?.optionsFor(this.defaults.accountIdentity) ?? service?.currentCatalog;
  }
  loadingOptions = false;
  detail: HubText = '';
  readonly restoredDefaults: boolean;
  private attempted?: RunnerConfigService;
  private attemptedRevision?: number;
  private attemptedCatalog?: OptionCatalog;
  private attemptedActual?: ConfigInspect;
  private catalogSource?: RunnerConfigService;
  private providerSource?: RunnerConfigService;
  private providerRevision?: number;
  private provider?: string;
  private refreshProvider = false;
  private inspectionEdits?: Set<keyof EntryDefaults>;
  constructor(private readonly source: () => RunnerConfigService | undefined,
    private readonly changed: () => void, defaults: EntryDefaults = {},
    private readonly save: (value: EntryDefaults, observed?: boolean) => void = () => {},
    private readonly canEdit: () => boolean = () => true,
    private readonly observation: (service: RunnerConfigService) => RunnerObservation | undefined = () => undefined,
    private readonly initialMode?: RunMode,
    private readonly commitTabMode?: (mode: RunMode) => void,
    readonly restoreOnConnect = false) {
    this.defaults = projectEntryDefaults(defaults) ?? {};
    this.restoredDefaults = Object.keys(this.defaults).some(key => key !== 'allocationPolicy'
      && (initialMode === undefined || key !== 'root'));
    if (initialMode !== undefined) this.defaults.runMode = initialMode;
  }
  get editable() { return this.canEdit(); }
  get effectiveAgentId() {
    return this.source()?.observedAgentId;
  }
  get configuredStartupAgentId() {
    const service = this.source();
    return service && this.observation(service)?.configured_startup_agent_id;
  }
  get initialized() {
    return this.restoredDefaults || Object.keys(this.defaults).some(key => !['allocationPolicy', 'root'].includes(key)
      && (this.initialMode === undefined || key !== 'runMode'));
  }
  initialize() {
    const service = this.source();
    const unsupported = msg('config.unsupported');
    if (same(this.detail, unsupported) && !service?.inspectionUnsupported) {
      this.detail = ''; this.changed();
    }
    if (!service || !service.supports('inspect') || this.attempted && this.attempted !== service) {
      this.attempted = undefined;
      this.catalogSource = undefined;
    }
    if (this.attempted && service?.providerRevision !== this.attemptedRevision) {
      this.attempted = undefined;
      this.catalogSource = undefined;
    }
    if (this.inspectionEdits || !this.editable || !service) return;
    if (!service.supports('inspect')) {
      if (service.inspectionUnsupported && !this.detail) {
        this.detail = unsupported; this.changed();
      }
      return;
    }
    if (service.busy) return;
    this.observeProvider(service);
    if (!service.inspectionApplicable) return;
    if (this.observation(service)?.attention?.foreground_interaction_active) return;
    const current = service.currentCatalog;
    if (!current && service.optionsError) {
      this.detail = service.optionsError;
      return;
    }
    const actual = service.actual;
    const recovered = (this.refreshProvider || !this.initialized) && (actual !== this.attemptedActual
      || !this.catalogSource && actual && current && configToEntryDefaults(actual.current, current, this.observation(service))
        && ['target', 'account', 'run_mode', 'model', 'service_tier'].every(key => actual.availability[key] === true));
    if (current && this.attempted === service && this.attemptedCatalog === current && !recovered) return;
    void this.loadOptions();
  }
  private savedProviders() {
    const { providerPreferences, accountIdentity, model } = this.defaults;
    if (providerPreferences) return copy(providerPreferences);
    const saved: NonNullable<EntryDefaults['providerPreferences']> = {};
    if (isSessionProvider(accountIdentity?.agent_id)) saved[accountIdentity.agent_id] = { accountIdentity };
    if (isSessionProvider(model?.agent_id)) saved[model.agent_id] = { ...saved[model.agent_id], model };
    return saved;
  }
  confirmRestoredProvider(snapshot: EntryDefaults, provider: EntryDefaults['provider']) {
    if (snapshot !== this.defaults || !provider || snapshot.provider === provider) return;
    this.defaults = { ...snapshot, provider };
    this.save(copy(this.defaults));
  }
  private observeProvider(service: RunnerConfigService) {
    const provider = service.observedAgentId;
    const sameSource = this.providerSource === service;
    if (sameSource && this.providerRevision === service.providerRevision) return;
    const previous = this.provider;
    const first = !this.providerSource;
    this.providerSource = service;
    this.providerRevision = service.providerRevision;
    this.provider = provider;
    if (this.restoreOnConnect) return;
    const { accountIdentity, model, providerPreferences } = this.defaults;
    const incompatible = [accountIdentity?.agent_id, model?.agent_id]
      .some(id => isSessionProvider(id) && id !== provider);
    if ((first && !incompatible && !providerPreferences) || (!first && previous === provider)) return;
    const saved = this.savedProviders();
    const picks = isSessionProvider(provider) ? saved[provider] : undefined;
    this.defaults = { ...this.defaults, providerPreferences: saved,
      accountIdentity: picks?.accountIdentity ?? (accountIdentity && !isSessionProvider(accountIdentity.agent_id) ? accountIdentity : undefined),
      model: picks?.model ?? (model && !isSessionProvider(model.agent_id) ? model : undefined) };
    this.refreshProvider = true;
  }
  canSetTabMode(mode: RunMode) {
    return !!(this.commitTabMode && this.editable && this.source()
      && this.choiceAllowed('runMode', mode));
  }
  setTabMode(mode: RunMode, commitOrder: () => void) {
    if (this.canSetTabMode(mode)) this.updateDefault('runMode', mode, commitOrder);
  }
  setDefault<K extends keyof EntryDefaults>(key: K, value: EntryDefaults[K]) {
    this.updateDefault(key, value);
  }
  refreshConfirmedCatalog() {
    this.attemptedCatalog = undefined;
    this.changed();
  }
  reconcileObserved(runMode: RunMode | undefined, target: EntryDefaults['target'] | null) {
    if (runMode === undefined && target === undefined) return;
    const next = { ...this.defaults };
    if (runMode !== undefined) next.runMode = runMode;
    if (target === null) delete next.target;
    else if (target !== undefined) next.target = target;
    // An in-flight initialization must not seed a Target that was just cleared.
    if (target !== undefined) this.inspectionEdits?.add('target');
    if (same(next, this.defaults)) return;
    this.defaults = next;
    this.save(copy(next), true);
  }
  synchronizeConfirmed(service: RunnerConfigService, committed: ConfigDesired, current?: ConfigSettings,
    catalog?: ConfigCatalog, providerChanged = false) {
    this.observeProvider(service);
    const defaults = copy(this.defaults);
    const provider = service.observedAgentId;
    if (!this.initialized && current && catalog) {
      // Apply can invalidate the live observation before its receipt reaches Hub.
      // The inspected account is still scoped to the confirmed operation and Provider.
      const effective = catalog.inspection.effective;
      const selection = this.observation(service)?.selection ?? (effective.agent_id === provider ? effective : undefined);
      const verified = currentProviderDefaults(current, catalog, selection);
      if (verified) {
        defaults.accountIdentity = verified.accountIdentity;
        defaults.model = verified.model;
      }
    }
    const providerCommit = providerChanged || committed.account || committed.model || committed.service_tier;
    if (providerCommit) {
      defaults.accountIdentity = current?.account.profile_name ? current.account : undefined;
      defaults.model = current?.model.id && isSessionProvider(provider) && current.account.agent_id === provider
        && current.model.reasoning_effort && current.service_tier
        ? { agent_id: provider, model: current.model.id, reasoning_effort: current.model.reasoning_effort,
          service_tier: current.service_tier } : undefined;
    }
    if (providerCommit) {
      const saved = this.savedProviders();
      if (isSessionProvider(provider)) {
        if (providerChanged && this.commitTabMode) {
          const picks = saved[provider];
          if (picks?.accountIdentity !== undefined) defaults.accountIdentity = picks.accountIdentity ?? undefined;
          if (picks?.model !== undefined) defaults.model = picks.model ?? undefined;
          else if (!same(defaults.accountIdentity, current?.account)) defaults.model = undefined;
        }
        saved[provider] = { accountIdentity: defaults.accountIdentity ?? null, model: defaults.model ?? null };
        if (this.commitTabMode) defaults.provider = provider;
      }
      defaults.providerPreferences = saved;
    }
    const mode = runModes.find(mode => mode === committed.run_mode);
    if (mode) defaults.runMode = mode;
    if (committed.root !== undefined) defaults.root = committed.root || undefined;
    const target = catalog?.options.targets.find(t => t.id === committed.target);
    if (target) defaults.target = { binding_state: 'bound', owner: target.owner, project: target.project };
    else if (committed.target === '') defaults.target = undefined;
    this.defaults = { ...defaults, initialized: true };
    this.refreshProvider = false;
    if (mode) this.commitTabMode?.(mode);
    this.save(copy(this.defaults));
    this.changed();
  }
  private updateDefault<K extends keyof EntryDefaults>(key: K, value: EntryDefaults[K], commitOrder?: () => void) {
    if (!this.editable) return;
    if (key === 'runMode' && this.commitTabMode
      && (value === undefined || !this.source())) return;
    const projected = projectEntryDefaults({ ...this.defaults, [key]: value,
      ...(!['allocationPolicy', 'root'].includes(key) ? { initialized: true } : {}) });
    if (!projected || value !== undefined && !this.choiceAllowed(key, value)) return;
    const provider = this.effectiveAgentId;
    if ((key === 'accountIdentity' || key === 'model') && isSessionProvider(provider)) {
      const saved = this.savedProviders();
      saved[provider] = { ...saved[provider], [key]: projected[key] ?? null };
      projected.providerPreferences = saved;
      if (this.commitTabMode) projected.provider = provider;
    }
    this.inspectionEdits?.add(key);
    const committedMode = key === 'runMode' && (commitOrder || projected.runMode !== this.defaults.runMode)
      ? projected.runMode as RunMode : undefined;
    this.defaults = projected;
    if (committedMode) this.commitTabMode?.(committedMode);
    commitOrder?.();
    this.save(copy(projected));
    this.changed();
    if (key === 'accountIdentity') void this.inspectOptions();
  }
  private choiceAllowed(key: keyof EntryDefaults, value: unknown) {
    if (key === 'allocationPolicy' || key === 'root') return true;
    const catalog = this.catalog, options = catalog?.options;
    if (!options) return false;
    if (key === 'accountIdentity') return options.accounts.some(a => a.agent_id === this.effectiveAgentId && same(a, value));
    if (key === 'target') return options.targets.some(t => same({ binding_state: 'bound', owner: t.owner, project: t.project }, value));
    if (key === 'runMode') return runModes.includes(value as typeof runModes[number]) && options.run_modes.includes(String(value));
    if (key === 'model') {
      const model = value as NonNullable<EntryDefaults['model']>;
      const previous = this.defaults.model?.agent_id === model.agent_id ? this.defaults.model : undefined;
      return !!model.agent_id && model.agent_id === this.effectiveAgentId
        && same(this.defaults.accountIdentity, catalog.inspection.model_options_account)
        && options.models.some(m => m.id === model.model
          && (m.reasoning_efforts.includes(model.reasoning_effort) || model.reasoning_effort === previous?.reasoning_effort)
          && (m.service_tiers.includes(model.service_tier) || model.service_tier === previous?.service_tier));
    }
    return false;
  }
  inspectOptions() {
    this.attemptedCatalog = undefined;
    return this.loadOptions(true);
  }
  private async loadOptions(retry = false) {
    if (!this.editable || this.inspectionEdits) return;
    const service = this.source();
    if (service?.busy) { this.attempted = undefined; return; }
    if (service?.supports('inspect')) this.observeProvider(service);
    const before = this.defaults, initialize = !this.initialized;
    const current = service?.currentCatalog;
    if (!service?.inspectionApplicable) return;
    const account = before.accountIdentity;
    const retained = service.optionsFor(account);
    const needsDestination = account && current?.options.accounts.some(candidate => same(candidate, account))
      && !same(account, current.inspection.model_options_account);
    const lookup = needsDestination && !retained ? service.lookupOptions(account, retry)
      : !current || current.inspection.model_catalog_status === 'missing' ? service.lookupOptions(undefined, retry) : undefined;
    const needsProviderDefaults = this.refreshProvider && (!before.accountIdentity || !before.model);
    const settings = current && (initialize || needsProviderDefaults)
      ? service.lookupSettings(retry && !this.catalogSource) : undefined;
    if (!current && !lookup) return;
    this.attempted = service;
    this.attemptedCatalog = current;
    const revision = this.attemptedRevision = service?.providerRevision;
    const edits = this.inspectionEdits = new Set<keyof EntryDefaults>();
    this.loadingOptions = !!lookup && !retained;
    if (this.loadingOptions) { this.detail = msg('config.inspecting'); this.changed(); }
    try {
      if (lookup) await lookup;
      if (settings) await settings;
      const effective = service.currentCatalog;
      const catalog = service.optionsFor(account) ?? effective;
      if (!this.editable || this.source() !== service || this.attempted !== service || revision !== service.providerRevision) {
        this.attemptedCatalog = undefined;
        this.detail = msg('config.incomplete');
        return;
      }
      if (!catalog) throw new HubError(service.optionsError || msg('config.incomplete'));
      this.attemptedCatalog = !current && account && !same(account, catalog.inspection.model_options_account)
        && catalog.options.accounts.some(candidate => same(candidate, account)) ? undefined : effective;
      const observation = this.observation(service);
      if (this.refreshProvider && isSessionProvider(service.observedAgentId) && !observation) {
        this.detail = msg('config.incomplete');
        return;
      }
      const actual = service.actual;
      this.attemptedActual = actual;
      if (this.refreshProvider) {
        const provider = service.observedAgentId;
        const picks = isSessionProvider(provider) ? this.defaults.providerPreferences?.[provider] : undefined;
        const current = actual && currentProviderDefaults(actual.current, catalog, observation?.selection);
        const accountIdentity = this.defaults.accountIdentity ?? (picks?.accountIdentity === undefined ? current?.accountIdentity : undefined);
        const model = this.defaults.model ?? (picks?.model === undefined && same(accountIdentity, current?.accountIdentity)
          ? current?.model : undefined);
        this.defaults = { ...this.defaults, accountIdentity, model };
        this.refreshProvider = false;
      }
      if (initialize) {
        if (!actual || !actual.current.target) {
          // A newly loaded shared catalog may still need a same-session settings read.
          if (!actual && !current) this.attemptedCatalog = undefined;
          this.catalogSource = service;
          this.detail = msg(actual ? 'config.chooseTarget' : 'config.incomplete');
          return;
        }
        if (catalog.inspection.model_catalog_status !== 'available') {
          this.catalogSource = service;
          this.detail = service.optionsError || msg('config.incomplete');
          return;
        }
        const available = actual.availability;
        const verified = configToEntryDefaults(actual.current, catalog, observation);
        if (!verified || !catalog.options.run_modes.includes('task-run')
          || !['target', 'account', 'run_mode', 'model', 'service_tier'].every(key => available[key] === true))
          throw new HubError(msg('config.incomplete'));
        const initial: EntryDefaults = { ...verified, initialized: true, runMode: 'task-run' };
        if (this.initialMode !== undefined) delete initial.root;
        // Account edits invalidate dependent model defaults, including explicit account clears.
        for (const key of edits) delete initial[key];
        if (edits.has('accountIdentity')) delete initial.model;
        const projected = projectEntryDefaults({ ...initial, ...this.defaults, initialized: true,
          providerPreferences: this.defaults.providerPreferences ?? {} });
        if (!projected) throw new HubError(msg('config.incomplete'));
        this.defaults = projected;
        this.save(copy(projected));
      }
      this.catalogSource = service;
      this.detail = service.optionsError && catalog.inspection.model_catalog_status === 'missing' ? service.optionsError
        : before.accountIdentity && !same(before.accountIdentity, catalog.inspection.model_options_account)
          ? msg('config.defaultsUnresolved', { fields: 'accountIdentity' }) : '';
    } catch (reason) {
      this.catalogSource = undefined;
      this.detail = this.source() === service ? errorText(reason) : msg('config.incomplete');
    } finally {
      if (edits.has('accountIdentity')) this.attemptedCatalog = undefined;
      this.inspectionEdits = undefined; this.loadingOptions = false; this.changed();
      this.initialize();
    }
  }
}
