import type { EntryDefaults } from './singleEntry';
import type { RunnerObservation } from './runnerControl';
import type { OptionCatalog } from './RunnerOptionCatalogs';
import { isDirectRunMode, isSessionProvider, same, type ConfigDesired,
  type ConfigSettings } from './runnerConfigContract';

export function savedProvider(defaults: EntryDefaults) {
  if (defaults.provider) return defaults.provider;
  const ids = new Set([defaults.accountIdentity?.agent_id, defaults.model?.agent_id].filter(id => id !== undefined));
  const [id] = ids;
  return ids.size === 1 && isSessionProvider(id) ? id : undefined;
}

export function configuredTarget(target: EntryDefaults['target']) {
  if (target?.binding_state !== 'bound') return;
  if (target.owner === 'Workspace' && ['', 'agent-workspace'].includes(target.project)) return 'workspace';
  if (target.owner === 'Project' && target.project && target.project.trim() === target.project
    && !/[\r\n\v\f\x1c-\x1e\x85\u2028\u2029]/.test(target.project)) return `project:${target.project}`;
}

export function isUnboundTarget(target: EntryDefaults['target']) {
  return target?.binding_state === 'unset' && target.owner === '' && target.project === '';
}

export function observedSettings(observation: RunnerObservation) {
  const { selection, target, context_location, run_mode } = observation;
  return {
    target: isUnboundTarget(target) ? '' : configuredTarget(target),
    account: observation.session_config?.current_account
      ?? (selection.agent_id ? { agent_id: selection.agent_id, profile_name: selection.account } : undefined),
    model: { id: selection.next_model ?? selection.model, reasoning_effort: selection.next_reasoning_effort ?? selection.reasoning_effort },
    service_tier: selection.next_service_tier ?? selection.service_tier,
    run_mode, root: context_location?.kind === 'direct_root' ? context_location.path : undefined,
  };
}

export function settingChanges(desired: ConfigDesired, current: ConfigDesired): ConfigDesired {
  return Object.fromEntries(Object.entries(desired).filter(([key, value]) => !same(value, current[key as keyof ConfigDesired])));
}

export function entryDefaultsToDesired(defaults: EntryDefaults, provider?: string, currentMode?: string) {
  const desired: ConfigDesired = {}, unresolved: (keyof EntryDefaults)[] = [];
  if (defaults.target) {
    const target = configuredTarget(defaults.target);
    if (target) desired.target = target;
    else unresolved.push('target');
  }
  if (defaults.accountIdentity !== undefined) {
    if (defaults.accountIdentity.agent_id === provider) desired.account = defaults.accountIdentity;
    else unresolved.push('accountIdentity');
  }
  if (defaults.model) {
    if (provider && defaults.model.agent_id === provider && !unresolved.includes('accountIdentity')) {
      desired.model = { id: defaults.model.model, reasoning_effort: defaults.model.reasoning_effort };
      desired.service_tier = defaults.model.service_tier;
    } else unresolved.push('model');
  }
  const mode = defaults.runMode;
  if (mode !== undefined) desired.run_mode = mode;
  if (isDirectRunMode(mode ?? currentMode)) {
    if (defaults.root) desired.root = defaults.root;
    else if (mode !== undefined && mode !== currentMode) {
      delete desired.run_mode;
      unresolved.push('root');
    }
  }
  return { desired, unresolved };
}

export function currentProviderDefaults(settings: ConfigSettings, catalog: OptionCatalog,
  selection?: Pick<RunnerObservation['selection'], 'agent_id' | 'account'>) {
  const model = catalog.options.models.find(m => m.id === settings.model.id);
  if (!catalog.options.accounts.some(a => same(a, settings.account))
    || !selection || selection.agent_id !== settings.account.agent_id
    || catalog.inspection.effective.agent_id !== settings.account.agent_id
    || selection.account !== settings.account.profile_name) return;
  return { accountIdentity: { ...settings.account },
    model: model && same(settings.account, catalog.inspection.model_options_account)
      && model.reasoning_efforts.includes(settings.model.reasoning_effort) && model.service_tiers.includes(settings.service_tier)
      ? { model: model.id, reasoning_effort: settings.model.reasoning_effort,
        service_tier: settings.service_tier, agent_id: settings.account.agent_id } : undefined };
}
export function configToEntryDefaults(settings: ConfigSettings, catalog: OptionCatalog, observation?: RunnerObservation): EntryDefaults | undefined {
  const target = catalog.options.targets.find(t => t.id === settings.target);
  const unbound = settings.target === '' && observation?.target?.binding_state === 'unset'
    && observation.target.owner === '' && observation.target.project === '';
  const provider = currentProviderDefaults(settings, catalog, observation?.selection);
  if ((!target && !unbound) || !provider?.model || !catalog.options.run_modes.includes(settings.run_mode)) return;
  return { ...(target ? { target: { binding_state: 'bound', owner: target.owner, project: target.project } } : {}),
    ...provider, runMode: settings.run_mode,
    ...(['pure-direct-run', 'direct-run'].includes(settings.run_mode) && settings.root ? { root: settings.root } : {}) };
}
