import type { EntryDefaults } from './singleEntry';
import type { RunnerObservation } from './runnerControl';
import type { OptionCatalog } from './RunnerOptionCatalogs';
import { same, type ConfigCatalog, type ConfigDesired, type ConfigSettings } from './runnerConfigContract';

export function entryDefaultsToDesired(defaults: EntryDefaults, catalog: OptionCatalog | ConfigCatalog,
  currentMode = 'identity' in catalog ? catalog.inspection.current.run_mode : undefined) {
  const desired: ConfigDesired = {}, unresolved: (keyof EntryDefaults)[] = [];
  const { options } = catalog;
  if (defaults.target) {
    const matches = options.targets.filter(t => defaults.target?.binding_state === 'bound'
      && t.owner === defaults.target.owner && t.project === defaults.target.project);
    if (matches.length === 1) desired.target = matches[0].id;
    else unresolved.push('target');
  }
  if (defaults.accountIdentity !== undefined) {
    if (options.accounts.some(a => same(a, defaults.accountIdentity))
      && same(defaults.accountIdentity, catalog.inspection.model_options_account)) desired.account = defaults.accountIdentity;
    else unresolved.push('accountIdentity');
  }
  if (defaults.model) {
    const model = options.models.find(m => m.id === defaults.model?.model);
    if (defaults.model.agent_id && defaults.model.agent_id === catalog.inspection.effective.agent_id
      && model && model.reasoning_efforts.includes(defaults.model.reasoning_effort)
      && model.service_tiers.includes(defaults.model.service_tier)
      && !unresolved.includes('accountIdentity')) {
      desired.model = { id: model.id, reasoning_effort: defaults.model.reasoning_effort };
      desired.service_tier = defaults.model.service_tier;
    } else unresolved.push('model');
  }
  if (defaults.runMode !== undefined) {
    if (options.run_modes.includes(defaults.runMode)) desired.run_mode = defaults.runMode;
    else unresolved.push('runMode');
  }
  if (defaults.root !== undefined) {
    if (['direct-run', 'pure-direct-run'].includes(desired.run_mode ?? currentMode ?? '')) desired.root = defaults.root;
  }
  if (['direct-run', 'pure-direct-run'].includes(desired.run_mode ?? currentMode ?? '')
    && !defaults.root) unresolved.push('root');
  return { desired, unresolved };
}

export function currentProviderDefaults(settings: ConfigSettings, catalog: OptionCatalog, observation?: RunnerObservation) {
  const model = catalog.options.models.find(m => m.id === settings.model.id);
  if (!catalog.options.accounts.some(a => same(a, settings.account))
    || !observation || observation.selection.agent_id !== settings.account.agent_id
    || catalog.inspection.effective.agent_id !== settings.account.agent_id
    || observation.selection.account !== settings.account.profile_name) return;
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
  const provider = currentProviderDefaults(settings, catalog, observation);
  if ((!target && !unbound) || !provider?.model || !catalog.options.run_modes.includes(settings.run_mode)) return;
  return { ...(target ? { target: { binding_state: 'bound', owner: target.owner, project: target.project } } : {}),
    ...provider, runMode: settings.run_mode,
    ...(['pure-direct-run', 'direct-run'].includes(settings.run_mode) && settings.root ? { root: settings.root } : {}) };
}
