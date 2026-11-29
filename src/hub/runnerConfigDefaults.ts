import type { EntryDefaults } from './singleEntry';
import type { RunnerObservation } from './runnerControl';
import type { OptionCatalog } from './RunnerOptionCatalogs';
import { isSessionProvider, same, validDesired, type ConfigCatalog, type ConfigDesired, type ConfigInspect,
  type ConfigSettings } from './runnerConfigContract';

export function savedProvider(defaults: EntryDefaults) {
  if (defaults.provider) return defaults.provider;
  const ids = new Set([defaults.accountIdentity?.agent_id, defaults.model?.agent_id].filter(id => id !== undefined));
  const [id] = ids;
  return ids.size === 1 && isSessionProvider(id) ? id : undefined;
}

type RestoredField = keyof EntryDefaults | 'reasoning' | 'serviceTier';

export function restorationDesired(defaults: EntryDefaults, catalog: ConfigCatalog, actual: ConfigInspect) {
  const { current, availability } = actual;
  const mapped = entryDefaultsToDesired({ ...defaults, model: undefined }, catalog, current.run_mode);
  const { desired } = mapped;
  const unresolved: RestoredField[] = mapped.unresolved;
  const model = defaults.model;
  if (model) {
    const candidate = catalog.options.models.find(option => option.id === model.model);
    const account = desired.account ?? current.account;
    if (!candidate || model.agent_id !== account.agent_id || !same(account, catalog.inspection.model_options_account)
      || unresolved.includes('accountIdentity')) unresolved.push('model');
    else {
      if (candidate.reasoning_efforts.includes(model.reasoning_effort))
        desired.model = { id: candidate.id, reasoning_effort: model.reasoning_effort };
      else unresolved.push('reasoning');
      if (candidate.id === (desired.model?.id ?? current.model.id) && candidate.service_tiers.includes(model.service_tier))
        desired.service_tier = model.service_tier;
      else unresolved.push('serviceTier');
    }
  }
  if (defaults.root && desired.root === undefined) unresolved.push('root');
  if (desired.run_mode && desired.run_mode !== current.run_mode
    && ['direct-run', 'pure-direct-run'].includes(desired.run_mode) && !desired.root) {
    delete desired.run_mode;
    unresolved.push('runMode');
  }
  const requested: [keyof ConfigDesired, RestoredField, string][] = [
    ['account', 'accountIdentity', 'account'], ['model', 'model', 'model'], ['service_tier', 'serviceTier', 'service_tier'],
    ['target', 'target', 'target'], ['run_mode', 'runMode', 'run_mode'], ['root', 'root', 'run_mode'],
  ];
  const changes: ConfigDesired = {};
  for (const [key, field, capability] of requested) {
    if (desired[key] === undefined || same(desired[key], current[key])) continue;
    if (availability[capability] === false) unresolved.push(field);
    else Object.assign(changes, { [key]: desired[key] });
  }
  if (changes.root && !validDesired({ root: changes.root,
    ...(changes.run_mode ? { run_mode: changes.run_mode } : {}) }, current, catalog)) {
    delete changes.root;
    unresolved.push('root');
  }
  if (changes.run_mode && ['direct-run', 'pure-direct-run'].includes(changes.run_mode)
    && !changes.root && desired.root !== current.root) {
    delete changes.run_mode;
    unresolved.push('runMode');
  }
  if (changes.service_tier && model?.model !== (changes.model?.id ?? current.model.id)) {
    delete changes.service_tier;
    unresolved.push('serviceTier');
  }
  const { target, run_mode, root, ...identity } = changes;
  if (!validDesired(identity, current, catalog)) {
    for (const [key, field] of requested.slice(0, 3)) {
      if (changes[key] !== undefined) unresolved.push(field);
      delete changes[key];
    }
  }
  const expected = Object.fromEntries(requested.flatMap(([key]) => desired[key] !== undefined
    && (Object.hasOwn(changes, key) || same(desired[key], current[key])) ? [[key, desired[key]]] : []));
  return { changes, expected, unresolved: [...new Set(unresolved)] };
}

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
