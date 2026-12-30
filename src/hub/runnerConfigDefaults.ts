import { supportsRunMode } from './runnerWork';
import type { EntryDefaults, EntryExecution, SingleEntryDefaults } from './singleEntry';
import type { RunnerObservation } from './runnerControl';
import { isDirectRunMode, isSessionProvider, locationFields, same, type ConfigDesired } from './runnerConfigContract';

export function savedProvider(defaults: EntryDefaults) {
  if (defaults.provider) return defaults.provider;
  const ids = new Set([defaults.accountIdentity?.agent_id, defaults.model?.agent_id].filter(id => id !== undefined));
  const [id] = ids;
  return ids.size === 1 && isSessionProvider(id) ? id : undefined;
}

export function providerChoices(saved: EntryDefaults, provider = savedProvider(saved)) {
  const picks = provider && saved.providerPreferences?.[provider];
  const accountIdentity = picks?.accountIdentity === null ? null
    : (saved.accountIdentity?.agent_id === provider ? saved.accountIdentity : undefined) ?? picks?.accountIdentity;
  const model = accountIdentity === null || picks?.model === null ? null
    : (saved.model?.agent_id === provider ? saved.model : undefined) ?? picks?.model;
  return { accountIdentity, model };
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

export function nextModel(observation: RunnerObservation) {
  const { selection } = observation;
  return observation.session_config?.next_execution?.model
    ?? { id: selection.next_model ?? selection.model, reasoning_effort: selection.next_reasoning_effort ?? selection.reasoning_effort };
}

export function observedSettings(observation: RunnerObservation, requiresIntent = false) {
  const { selection, target, context_location, run_mode } = observation;
  const intent = selection.model_selection;
  const model = intent && intent.agent_id === selection.agent_id
    ? { id: intent.id, reasoning_effort: intent.reasoning_effort }
    : intent || requiresIntent ? undefined : nextModel(observation);
  return {
    target: isUnboundTarget(target) ? '' : configuredTarget(target),
    account: observation.session_config?.current_account
      ?? (selection.agent_id ? { agent_id: selection.agent_id, profile_name: selection.account } : undefined),
    model,
    service_tier: observation.session_config?.next_execution?.service_tier ?? selection.next_service_tier ?? selection.service_tier,
    run_mode, root: context_location?.kind === 'direct_root' ? context_location.path : undefined,
  };
}

export function settingChanges(desired: ConfigDesired, current: ConfigDesired): ConfigDesired {
  return Object.fromEntries(Object.entries(desired).filter(([key, value]) => {
    if (key !== 'model' || !desired.model) return !same(value, current[key as keyof ConfigDesired]);
    const { id, reasoning_effort } = desired.model;
    return id !== undefined && id !== current.model?.id
      || reasoning_effort !== undefined && reasoning_effort !== current.model?.reasoning_effort;
  }));
}

export function savedModelRequest(agent_id?: string, id?: string, reasoning_effort?: string): ConfigDesired['model'] {
  if (agent_id && id === 'Latest' && reasoning_effort)
    return { agent_id, id, reasoning_effort, restore: true };
  if (id || reasoning_effort) return { ...(id && { id }), ...(reasoning_effort && { reasoning_effort }) };
}

export function providerFor({ provider, execution }: SingleEntryDefaults) {
  return provider ?? execution?.account?.agent_id ?? execution?.modelProvider;
}

export function entryMode(defaults: SingleEntryDefaults, brief: boolean) {
  return brief ? 'issue-run' : defaults.runMode;
}

export function entrySettings(defaults: SingleEntryDefaults, brief: boolean, destinationMode?: string) {
  const mode = entryMode(defaults, brief);
  const effective = mode ?? destinationMode;
  const fields = effective ? locationFields(effective) : undefined;
  const { root, target, ...picks } = defaults.execution ?? {};
  const execution: EntryExecution = picks;
  const desired: ConfigDesired = {};
  if (mode) desired.run_mode = mode;
  if (fields?.root && root) execution.root = desired.root = root;
  if (fields?.target && target) execution.target = desired.target = target;
  // Unbound is a Subagent precondition, never a request to release context.
  if (effective === 'subagent-run' && target === null) execution.target = null;
  if (picks.account) desired.account = picks.account;
  if (picks.tier) desired.service_tier = picks.tier;
  const model = savedModelRequest(picks.modelProvider, picks.model, picks.reasoning);
  if (model) desired.model = model;
  const provider = providerFor(defaults);
  const selected = !!provider || Object.keys(desired).length > 0 || execution.target === null;
  return { mode, provider, execution, desired, selected };
}

export function startupSettings(defaults: EntryDefaults, provider: string, currentMode: string): ConfigDesired {
  const desired: ConfigDesired = {};
  const account = defaults.accountIdentity;
  if (account?.agent_id === provider) desired.account = account;
  if (defaults.model?.agent_id === provider && (!account || desired.account)) {
    desired.model = savedModelRequest(provider, defaults.model.model, defaults.model.reasoning_effort);
    desired.service_tier = defaults.model.service_tier;
  }
  const mode = defaults.runMode;
  if (!supportsRunMode(currentMode) || mode !== undefined && !supportsRunMode(mode)) return desired;
  if (mode !== undefined) desired.run_mode = mode;
  if (isDirectRunMode(mode ?? currentMode) && defaults.root !== undefined) desired.root = defaults.root;
  return desired;
}
