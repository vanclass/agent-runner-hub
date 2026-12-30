import { projectEntryDefaults } from './preferences';
import type { EntryDefaults } from './singleEntry';
import type { RunnerConfigService } from './RunnerConfigService';
import { copy, isSessionProvider, type ConfigDesired } from './runnerConfigContract';
import { runModes } from './runnerWork';
import type { RunMode } from './RunnerNavigation';

/** Owns saved requests independently of the Runner's actual settings. */
export class HubSelections {
  defaults: EntryDefaults;
  // Explicit session intent only. Never restore a Project from workspace or recovery metadata.
  private selectedTarget?: string;
  rememberTarget(target: string) { this.selectedTarget = target; }
  observeTarget(target?: string) {
    if (target !== this.selectedTarget) this.selectedTarget = undefined;
  }
  get copyTarget() { return this.selectedTarget; }
  constructor(defaults: EntryDefaults, private readonly save: (value: EntryDefaults) => void,
    private readonly commitTabMode: (mode: RunMode) => void, readonly restoreAtStartup: boolean,
    readonly resume?: { target?: string }) {
    const { target: _legacyTarget, ...settings } = projectEntryDefaults(defaults, true) ?? {};
    this.defaults = settings;
  }

  initializeCopy(settings: EntryDefaults) {
    this.defaults = copy(settings);
    this.save(copy(settings));
  }

  private savedProviders() {
    const { providerPreferences, accountIdentity, model } = this.defaults;
    if (providerPreferences) return copy(providerPreferences);
    const saved: NonNullable<EntryDefaults['providerPreferences']> = {};
    if (isSessionProvider(accountIdentity?.agent_id)) saved[accountIdentity.agent_id] = { accountIdentity };
    if (isSessionProvider(model?.agent_id)) saved[model.agent_id] = { ...saved[model.agent_id], model };
    return saved;
  }
  confirmTabMode(mode: string) {
    const selected = runModes.find(candidate => candidate === mode);
    if (selected) this.commitTabMode?.(selected);
  }
  synchronizeProvider(service: RunnerConfigService) {
    this.synchronizeConfirmed(service, {}, service.settings, true);
  }

  synchronizeConfirmed(service: RunnerConfigService, committed: ConfigDesired, current?: ConfigDesired, providerChanged = false) {
    const defaults = copy(this.defaults);
    const provider = service.observedAgentId;
    const providerCommit = providerChanged || committed.account || committed.model || committed.service_tier;
    if (providerCommit) {
      defaults.accountIdentity = current?.account?.profile_name ? current.account : undefined;
      defaults.model = current?.model?.id && isSessionProvider(provider) && current.account?.agent_id === provider
        && current.model.reasoning_effort && current.service_tier
        ? { agent_id: provider, model: current.model.id, reasoning_effort: current.model.reasoning_effort,
          service_tier: current.service_tier } : undefined;
    }
    if (providerCommit) {
      const saved = this.savedProviders();
      if (isSessionProvider(provider)) {
        saved[provider] = { accountIdentity: defaults.accountIdentity ?? null, model: defaults.model ?? null };
        defaults.provider = provider;
      }
      defaults.providerPreferences = saved;
    }
    const mode = runModes.find(mode => mode === committed.run_mode);
    if (mode) defaults.runMode = mode;
    if (committed.root !== undefined) defaults.root = committed.root || undefined;
    this.defaults = defaults;
    if (mode) this.confirmTabMode(mode);
    this.save(copy(defaults));
  }
}
