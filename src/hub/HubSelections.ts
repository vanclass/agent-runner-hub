import { msg, errorText, HubError, type HubText } from './i18n';
import { projectEntryDefaults } from './preferences';
import type { EntryDefaults } from './singleEntry';
import type { RunnerConfigService } from './RunnerConfigService';
import type { OptionCatalog } from './RunnerOptionCatalogs';
import { copy, same, isSessionProvider, type ConfigCatalog, type ConfigDesired, type ConfigInspect, type ConfigSettings } from './runnerConfigContract';
import { configToEntryDefaults, currentProviderDefaults, savedProvider } from './runnerConfigDefaults';
import type { ConfigAccount, SessionProvider } from './runnerConfigContract';
import type { RunnerObservation } from './runnerControl';
import { runModes } from './runnerWork';
import type { RunMode } from './RunnerNavigation';

export type EntryCatalogAccess = {
  matching: (provider: SessionProvider, source: RunnerConfigService) => RunnerConfigService | undefined;
  loadSpare: (provider: SessionProvider, account?: ConfigAccount) => Promise<void> | undefined;
};

/** Owns saved requests independently of the Runner's actual settings. */
export class HubSelections {
  defaults: EntryDefaults;
  get catalog() {
    const source = this.source();
    if (this.entryCatalogs && this.defaults.provider)
      return source?.sharedOptions(this.defaults.provider, this.defaults.accountIdentity);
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
    readonly restoreOnConnect = false, private readonly entryCatalogs?: EntryCatalogAccess) {
    this.defaults = projectEntryDefaults(defaults) ?? {};
    this.restoredDefaults = Object.keys(this.defaults).some(key => key !== 'allocationPolicy'
      && (initialMode === undefined || key !== 'root'));
    if (initialMode !== undefined) this.defaults.runMode = initialMode;
    if (entryCatalogs) {
      const provider = savedProvider(this.defaults);
      if (provider) this.defaults.provider = provider;
    }
  }
  get editable() { return this.canEdit(); }
  get effectiveAgentId() {
    return this.defaults.provider && this.entryCatalogs ? this.defaults.provider : this.source()?.observedAgentId;
  }
  get providerOptions() { return this.source()?.providers?.providers.filter(p => isSessionProvider(p.agent_id)); }
  get providersLoading() { return this.source()?.providersRefreshing ?? false; }
  get providersError() { return this.source()?.providersError ?? ''; }
  get initialized() {
    return this.restoredDefaults || Object.keys(this.defaults).some(key => !['allocationPolicy', 'root'].includes(key)
      && (this.initialMode === undefined || key !== 'runMode'));
  }
  initialize() {
    if (this.entryCatalogs && this.defaults.provider) {
      this.loadRequestedOptions(this.defaults.provider, this.entryCatalogs);
      return;
    }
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
  selectProvider(provider: string) {
    if (!this.entryCatalogs || !this.editable || !isSessionProvider(provider)
      || !this.providerOptions?.some(option => option.agent_id === provider && option.available)
      || this.defaults.provider === provider) return;
    const providerPreferences = this.savedProviders();
    const previous = this.defaults.provider;
    const { accountIdentity, model } = this.defaults;
    if (previous) providerPreferences[previous] = {
      accountIdentity: accountIdentity?.agent_id === previous ? accountIdentity : null,
      model: model?.agent_id === previous ? model : null,
    };
    const picks = providerPreferences[provider];
    this.defaults = { ...this.defaults, provider, providerPreferences, initialized: true,
      accountIdentity: picks?.accountIdentity ?? undefined, model: picks?.model ?? undefined };
    this.catalogFailure = undefined;
    this.detail = '';
    this.save(copy(this.defaults));
    this.changed();
  }

  private catalogFailure?: { provider: SessionProvider; account?: ConfigAccount; source: RunnerConfigService };
  private loadRequestedOptions(provider: SessionProvider, access: EntryCatalogAccess) {
    const source = this.source(), catalog = this.catalog, account = this.defaults.accountIdentity;
    const missing = !catalog?.accountsAvailable || !!account && catalog.options.accounts.some(choice => same(choice, account))
      && catalog.inspection.model_catalog_status === 'missing';
    const failed = this.catalogFailure;
    if (!source || !missing || !this.editable || this.loadingOptions || this.inspectionEdits
      || failed && failed.provider === provider && same(failed.account, account) && failed.source === source) return;
    const matching = access.matching(provider, source);
    const exact = catalog?.accountsAvailable ? account : undefined;
    this.loadingOptions = true;
    const pending = matching ? matching.lookupOptions(exact) : access.loadSpare(provider, exact);
    if (!pending) {
      this.loadingOptions = false;
      this.detail = matching?.sharedOptionsError(exact) || this.detail;
      return;
    }
    this.detail = '';
    void this.settleRequestedOptions(pending, { provider, account, source }, matching, exact);
  }
  private async settleRequestedOptions(pending: Promise<void>, identity: NonNullable<HubSelections['catalogFailure']>,
    matching?: RunnerConfigService, exact?: ConfigAccount) {
    let failure: HubText = '';
    try { await pending; failure = matching?.sharedOptionsError(exact) || ''; }
    catch (reason) { failure = errorText(reason); }
    finally {
      this.loadingOptions = false;
      if (this.defaults.provider === identity.provider && same(this.defaults.accountIdentity, identity.account)
        && this.source() === identity.source && failure) {
        this.catalogFailure = identity;
        this.detail = failure;
      }
      this.changed();
    }
  }
  private observeProvider(service: RunnerConfigService) {
    if (this.entryCatalogs) return;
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
  changeRequested(desired: ConfigDesired) {
    if (desired.account) this.setDefault('accountIdentity', desired.account);
    else if (desired.run_mode) this.updateDefault('runMode', desired.run_mode, undefined, desired.root);
    else if (desired.root !== undefined) this.setDefault('root', desired.root);
    else if (desired.target !== undefined) {
      const target = this.catalog?.options.targets.find(option => option.id === desired.target);
      if (target) this.setDefault('target', { binding_state: 'bound', owner: target.owner, project: target.project });
      else if (!desired.target) this.setDefault('target', undefined);
    } else {
      const { model } = this.defaults, provider = this.effectiveAgentId;
      const id = desired.model?.id ?? model?.model;
      const effort = desired.model?.reasoning_effort ?? model?.reasoning_effort;
      const tier = desired.service_tier ?? model?.service_tier;
      if (isSessionProvider(provider) && id && effort && tier) this.setDefault('model', {
        agent_id: provider, model: id, reasoning_effort: effort, service_tier: tier,
      });
    }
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
  private updateDefault<K extends keyof EntryDefaults>(key: K, value: EntryDefaults[K], commitOrder?: () => void, root?: string) {
    if (!this.editable) return;
    if (key === 'runMode' && this.commitTabMode
      && (value === undefined || !this.source())) return;
    const projected = projectEntryDefaults({ ...this.defaults, [key]: value, ...(root !== undefined && { root }),
      ...(!['allocationPolicy', 'root'].includes(key) ? { initialized: true } : {}) });
    if (!projected || value !== undefined && !this.choiceAllowed(key, value)) return;
    const provider = this.effectiveAgentId;
    if ((key === 'accountIdentity' || key === 'model') && isSessionProvider(provider)) {
      const saved = this.savedProviders();
      saved[provider] = { ...saved[provider], [key]: projected[key] ?? null };
      projected.providerPreferences = saved;
      if (this.commitTabMode || this.entryCatalogs) projected.provider = provider;
    }
    this.inspectionEdits?.add(key);
    const committedMode = key === 'runMode' && (commitOrder || projected.runMode !== this.defaults.runMode)
      ? projected.runMode as RunMode : undefined;
    this.defaults = projected;
    if (this.entryCatalogs && key === 'accountIdentity') {
      this.catalogFailure = undefined;
      this.detail = '';
    }
    if (committedMode) this.commitTabMode?.(committedMode);
    commitOrder?.();
    this.save(copy(projected));
    this.changed();
    if (key === 'accountIdentity' && !this.entryCatalogs) void this.inspectOptions();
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
      if (this.entryCatalogs && before.provider !== this.defaults.provider) return;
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
        const provider = service.observedAgentId;
        const initial: EntryDefaults = { ...verified, initialized: true,
          ...(!this.commitTabMode && { runMode: 'task-run' }),
          ...(this.entryCatalogs && isSessionProvider(provider) && { provider }) };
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
