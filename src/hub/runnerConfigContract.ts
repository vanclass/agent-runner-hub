import type { RunnerObservation } from './runnerControl';
import type { WorkCapability, WorkRequest } from './runnerWork';
import type { RecoveryCapability, RecoveryRequest } from './RunnerRecovery';
import type { RunCapability, RunRequest } from './runnerRunContract';
import type { WorkloadOperation as InventoryOperation } from './workloadManagement';

// Keep selections, approval evidence, command arguments and private owner payloads out of details.
export function workloadDetail(result: Pick<FeatureResult, 'code' | 'reply' | 'diagnostics' | 'decodeError'>) {
  const fields = ['failure_code', 'failed_step', 'failed_check', 'step', 'stage', 'operation', 'expected_result',
    'actual_result', 'expected_condition', 'failure_detail', 'first_unproven_effect', 'child_code',
    'child_operation', 'child_reason', 'recommended_next_action', 'path', 'relevant_path', 'identity',
    'profile_id', 'resource_request_id', 'receipt', 'window_return_code', 'exception_type', 'owner',
    'condition', 'owner_status', 'retained_reason', 'reference_id', 'delivery_failure', 'delivery_state',
    'message_id', 'exec_run_id', 'turn_id', 'predecessor_exec_run_id', 'reference_bundle_id', 'reference_input_sha256'];
  const reply = record(result.reply) ? result.reply : {};
  const operation = record(reply.task_operation) ? reply.task_operation : {};
  const describe = (source: Record<string, unknown>) => fields.flatMap(key => {
    const value = source[key];
    return typeof value === 'string' && value && value !== result.code && !result.diagnostics?.includes(value)
      ? [key + ' = ' + diagnosticText(value)] : [];
  });
  const nested = Array.isArray(reply.secondary_diagnostics)
    ? reply.secondary_diagnostics.filter(record).map(item => describe(item).join(' · ')) : [];
  return [featureDetail(result), ...new Set([...describe(operation), ...describe(reply)]), ...nested].filter(Boolean).join(' · ');
}

export type FinalizeRequest = { api_version: 1; connection_generation: number } & (
  { operation: 'workload.finalize.inspect' }
  | { operation: 'workload.finalize'; approved: true;
    selection: { session_id: string; task_number: string; task_workload_id: string; evidence: string } });
type WorkloadOperation = InventoryOperation | FinalizeRequest['operation'];
type InteractionCapability = { version: 1; operations: string[]; dispatch_boundary: 'foreground_input'; automatic_replay: false; lifetime: 'current_owner' };
export type InteractionAction = { action: 'confirm' | 'select'; choice_id: string }
  | { action: 'back' | 'cancel' } | { action: 'text'; text: string };
export type InteractionRequest = { operation: 'interaction.observe' }
  | ({ operation: 'interaction.respond'; interaction_id: string } & InteractionAction);
export type StructuredInteraction = { interaction_id: string; state: 'active'; prompt: string; context: string;
  kind: 'selection' | 'confirmation' | 'text'; actions: InteractionAction['action'][];
  choices: { choice_id: string; label: string; description: string; enabled: boolean; disabled_reason: string }[];
  consequences?: { text: string; role: string; details: string[] }[] };

export type ConfigAccount = { agent_id: string; profile_name: string };
export type ObservedConfig = SettingProjection & {
  current_account: ConfigAccount; reserved_account: ConfigAccount | null;
  reserved_provider?: string | null; provider_reservation_available?: boolean;
  availability: Record<string, boolean>; account_reservation_available: boolean;
};
export type ConfigModel = { id: string; reasoning_effort: string };
export type QualifiedModel = ConfigModel & { agent_id: string };
export const directors = ['automatic_art_director', 'automatic_language_director'] as const;
export type Director = typeof directors[number];
export function isDirector(key: string): key is Director {
  return directors.some(setting => setting === key);
}
export function directorValue(config: ConfigInspect | undefined, key: Director) {
  const application = config?.setting_application?.[key];
  if (typeof config?.current[key] === 'boolean' && typeof config.availability[key] === 'boolean'
    && (application === 'next_execution' || application === 'unavailable')
    && typeof config.next_execution?.[key] === 'boolean') return config.current[key];
}
export type ConfigSettings = Partial<Record<Director, boolean>> & {
  target: string; account: ConfigAccount; model: ConfigModel;
  service_tier: string; run_mode: string; root: string };
export type ConfigDesired = {
  [K in keyof ConfigSettings]?: (K extends 'model'
    ? { agent_id?: string; id?: string | null; reasoning_effort?: string | null; restore?: true } : ConfigSettings[K]) | null;
};
export type SettingKey = keyof ConfigSettings | 'provider' | 'reasoning_effort';
export type SettingApplication = 'immediate' | 'next_execution' | 'reservation' | 'unavailable';
type SettingProjection = {
  setting_application?: Partial<Record<SettingKey, SettingApplication>>;
  next_execution?: Pick<ConfigSettings, 'model' | 'service_tier' | Director>;
  pending_settings?: ConfigDesired;
  post_run_actions?: PostRunAction[];
};
export type PostRunAction = { run_id: string; action_id: string; kind: string; run_phase: string;
  presentation_disposition?: unknown;
  phase: string; terminal: boolean; settings?: ConfigDesired;
  settlement: { outcome: 'completed' | 'failed' | 'uncertain'; evidence: string } | null };
export type ConfigTarget = { id: string; owner: string; project: string };
export type ConfigModelOption = { id: string; agent_id?: string; effective_id?: string; default_reasoning_effort?: string;
  display_name?: string; selection_aliases?: string[];
  reasoning_efforts: string[]; service_tiers: string[] };
export type ConfigOptions = { targets: ConfigTarget[]; accounts: ConfigAccount[]; models: ConfigModelOption[]; run_modes: string[] };
export type ConfigCapability = { version: 1; operations: string[]; options_page_size: number; options_revision: boolean;
  provider_selection_scope?: string; provider_reservation?: boolean; reservation_consent?: boolean; dependent_account_reservation?: boolean;
  latest_model_selection?: boolean; latest_preference_restore?: boolean; independent_quick_settings?: boolean;
  test_account_selection?: boolean; test_account_providers?: string[]; destination_catalogs?: string[] };
export type SessionProvider = 'codex' | 'claude';
export const isSessionProvider = (value: unknown): value is SessionProvider => value === 'codex' || value === 'claude';
export type ProviderOption = { reservation_consent?: string; agent_id: string; label: string; selected: boolean; available: boolean; disabled_reason: string };
export type ProviderCatalog = { api_version: 1; current_agent_id: string; providers: ProviderOption[];
  provider_immediate_available?: boolean | null; provider_reservation_available?: boolean | null;
  reserved_provider?: string | null; reserved_account?: ConfigAccount | null };
export type ProviderReservationOutcome = 'registered' | 'replaced' | 'cancelled' | 'unchanged';
export type ProviderReservationReceipt = Omit<ProviderCatalog, 'providers'> & {
  run_id?: string; action_id?: string;
  presentation_disposition?: unknown;
  changed: false; selection_outcome: 'reservation'; reservation_outcome: ProviderReservationOutcome;
  reservation_changed: boolean; reserved_provider: string | null; reserved_account: ConfigAccount | null;
};
export function isProviderReservationReceipt(value: unknown): value is ProviderReservationReceipt {
  if (!record(value) || value.api_version !== 1 || value.changed !== false || value.selection_outcome !== 'reservation'
    || typeof value.current_agent_id !== 'string' || (value.reserved_account !== null && !isAccount(value.reserved_account))
    || (value.reserved_provider !== null && typeof value.reserved_provider !== 'string')) return false;
  const outcome = value.reservation_outcome;
  return (outcome === 'registered' || outcome === 'replaced' || outcome === 'cancelled' || outcome === 'unchanged')
    && value.reservation_changed === (outcome !== 'unchanged');
}
export function isProviderCatalog(value: unknown): value is ProviderCatalog {
  if (!record(value) || value.api_version !== 1 || typeof value.current_agent_id !== 'string'
    || !Array.isArray(value.providers)) return false;
  const { providers, current_agent_id } = value;
  return providers.every(p => record(p) && typeof p.agent_id === 'string' && !!p.agent_id
    && typeof p.label === 'string' && typeof p.available === 'boolean' && typeof p.disabled_reason === 'string'
    && (p.reservation_consent === undefined || isDigest(p.reservation_consent))
    && p.selected === (p.agent_id === current_agent_id))
    && providers.some(p => p.selected) && new Set(providers.map(p => p.agent_id)).size === providers.length;
}
export type ConfigTestSelection = { api_version: 1; execution_context: 'test';
  runner_root: string; authentication: 'available' } & (
    | { account: ConfigAccount & { agent_id: 'codex' }; codex_home: string; claude_config_dir?: never }
    | { account: ConfigAccount & { agent_id: 'claude' }; claude_config_dir: string; codex_home?: never });
export type BoundTestSelection = { identity: ConfigIdentity; selection: ConfigTestSelection };
export type ConfigInspect = SettingProjection & { api_version: 1; revision: string; options_revision: string;
  current: ConfigSettings; effective: RunnerObservation['selection']; runner_kind: string; setup_required: boolean;
  availability: Record<string, boolean>; constraints: string[]; root_requirements: Record<string, string>;
  reserved_account?: ConfigAccount | null; account_reservation_available?: boolean;
  reserved_provider?: string | null; provider_reservation_available?: boolean;
  model_catalog_status: string; model_options_account: ConfigAccount | null; options: ConfigOptions;
  options_page: { offset: number; totals: Record<'targets' | 'accounts' | 'models', number>; next_offset: number | null } };
export type ConfigPlan = { api_version: 1; revision: string; desired: ConfigDesired;
  presentation_disposition?: unknown;
  changes: Partial<Record<keyof ConfigSettings, { from: unknown; to: unknown }>>; steps: ConfigStep[];
  atomic: false; errors: string[]; required_confirmations: string[]; impact: Record<string, string>;
  effective_model?: QualifiedModel | null;
  recommended_next_action?: string;
  resolved?: ConfigDesired; reservations?: Partial<Record<ConfigStep, ConfigDesired>>;
  continuation?: { operation: 'session_config.confirm_reservation'; interaction_owner: 'runner_terminal' };
  plan_status: 'ready' | 'invalid' | 'confirmation_required'; plan_id?: string | null };

export type ConfigStep = 'account' | 'model' | 'service_tier' | 'run_mode' | 'target' | Director;
export const isDirectRunMode = (mode?: string) => mode === 'direct-run' || mode === 'pure-direct-run';

export function locationFields(mode?: string | null) {
  const direct = isDirectRunMode(mode ?? undefined);
  const both = !mode || mode === 'design-run';
  return { target: !direct, root: direct || both };
}

export type ConfigReceipt = { setting: ConfigStep; outcome: 'success' | 'rejected' | 'cancelled' | 'failed' | 'unknown' | 'not_attempted';
  presentation_disposition?: unknown;
  reserved_account?: ConfigAccount | null; reservation_changed?: boolean | null;
  run_id?: string; action_id?: string; reserved?: ConfigDesired; reservation_outcome?: ProviderReservationOutcome;
  status?: string;
  diagnostics?: string[];
  committed?: ConfigDesired | null; owner_status?: string | null; code?: string | null; codes?: string[] | null };

export type ConfigApply = SettingProjection & { api_version: 1; apply_status: 'applied' | 'partial' | 'rejected' | 'cancelled' | 'failed' | 'unknown';
  presentation_disposition?: unknown;
  atomic: false; results: ConfigReceipt[]; outcome_unknown: boolean; inspection_unavailable?: boolean | null;
  current?: ConfigSettings | null; reserved_account?: ConfigAccount | null; reserved_provider?: string | null;
  revision?: string | null; code?: string | null; plan?: ConfigPlan | null };

export function agentDisplayName(id: string, fallback: string) {
  switch (id) {
    case 'art_director': return 'Art Director';
    case 'art_surveyor': return 'Art Surveyor';
    case 'artist': return 'Artist';
    case 'design_advisor': return 'Design Advisor';
    default: return fallback;
  }
}

export type SubagentRole = {
  id: string; label: string; description: string; dialogue: boolean; specialist: boolean; handoff: boolean;
  enabled?: boolean; disabled_reason?: string;
};
export type DestinationSelector = ({ agent_id: SessionProvider; account?: never }
  | { account: ConfigAccount; agent_id?: never }) & { catalog?: never; locale?: never }
  | { catalog: 'subagent_roles'; locale: 'en' | 'ko'; agent_id?: string; account?: never };
export type ConfigRequest = { operation: 'session_config.inspect'; api_version: 1; execution_context?: never; account?: ConfigAccount; offset: number; options_revision?: string }
  | { operation: 'session_config.inspect'; api_version: 1; execution_context: 'test'; agent_id: SessionProvider;
      account?: never; offset?: never; options_revision?: never }
  | { operation: 'session_config.plan'; api_version: 1; desired: ConfigDesired }
  | { operation: 'session_config.apply' | 'session_config.confirm_reservation'; api_version: 1; desired: ConfigDesired; revision: string; plan_id: string; reservation_consent?: string }
  | { operation: 'session_config.providers'; api_version: 1 }
  | ({ operation: 'session_config.catalog'; api_version: 1; offset: number; options_revision?: string } & DestinationSelector)
  | { operation: 'session_config.select_provider' | 'session_config.reserve_provider'; api_version: 1;
      agent_id: string; expected_agent_id: string; reservation_consent?: string };
export type ConfigAction = ConfigRequest['operation'] extends `session_config.${infer Action}` ? Action : never;
export type DetachSelection = Readonly<{ run_mode: 'task-run' | 'issue-run'; workload_id: string; claim_id: string }>;
export type DetachRequest = { operation: 'workload.detach.inspect' }
  | { operation: 'workload.detach'; selection: DetachSelection };
export type FeatureResult = { id: number; feature: 'issue_reports' | 'language' | 'startup_defaults' | 'account_usage' | 'recovery' | 'session_config' | 'work' | 'brief' | 'run' | 'interaction' | 'workload_actions' | 'workload_detach'; operation: 'issue_reports.list' | 'issue_reports.read' | `language.${string}` | import('./startupDefaults').DefaultRequest['operation'] | import('./accountUsageContract').UsageOperation | RecoveryRequest['operation'] | ConfigRequest['operation'] | WorkRequest['operation'] | RunRequest['operation'] | InteractionRequest['operation'] | WorkloadOperation | DetachRequest['operation'] | 'brief.stage';
  decodeError?: string; diagnostics?: string[];
  stateBeforeDecode?: 'accepted' | 'rejected' | 'failure' | 'outcome-unknown';
  presentation_disposition?: unknown;
  state: 'sending' | 'queued' | 'pending-interaction' | 'accepted' | 'rejected' | 'failure' | 'outcome-unknown' | 'not-sent';
  admission: 'unconfirmed' | 'queued' | 'rejected' | 'not-sent'; phase?: string | null; code?: string | null;
  reply?: unknown };
const quoted = String.raw`"(?:\\.|[^"\\])*(?:"|$)|'(?:\\.|[^'\\])*(?:'|$)`;
const value = '(?:' + quoted + String.raw`|[^\s,;"'][^\s,;]*)`;
const assignment = String.raw`["']?[ \t]*[:=][ \t]*`;
const cookiePair = String.raw`[^\s=;,"']+[ \t]*=[ \t]*` + value + '?';
const credential = new RegExp([
  '(cookie' + assignment + ')(?:' + cookiePair + '(?:[ \t]*;[ \t]*' + cookiePair + ')*|' + value + ')',
  '((?:password|token|api[_-]?key|secret|authorization)' + assignment
    + String.raw`(?:(?:bearer|basic)[ \t]+)?|bearer[ \t]+)` + value,
  'sk-[a-z0-9_-]{16,}',
].join('|'), 'gi');

function diagnosticText(text: string) {
  return text.replace(credential, '$1$2[redacted]');
}

export function transportDetail(operation: string, reason: unknown) {
  const parts = record(reason) && !(reason instanceof Error)
    ? [reason.code, reason.messages, reason.message, reason.diagnostics].flat()
      .filter((part): part is string => typeof part === 'string' && !!part)
    : [];
  const detail = (parts.length ? parts : [String(reason)]).map(diagnosticText).join('\n');
  return 'Hub ' + operation + ' transport: ' + detail;
}
export function featureDetail(result?: Pick<FeatureResult, 'code' | 'decodeError' | 'diagnostics'>) {
  return [result?.decodeError, result?.code, ...result?.diagnostics ?? []].filter(Boolean).join('\n');
}

export type FeatureSnapshot = { generation: number; runnerRoot?: string | null; sessionConfig?: ConfigCapability | null; work?: WorkCapability | null;
  startupDefaults?: import('./startupDefaults').DefaultCapability | null;
  accountUsage?: import('./accountUsageContract').UsageCapability | null;
  recovery?: RecoveryCapability | null;
  workloadActions?: { version: 1; operations: WorkloadOperation[] } | null;
  issueReports?: { version: 1; operations: string[] } | null;
  workloadDetach?: { version: 1; operations: DetachRequest['operation'][]; run_modes: DetachSelection['run_mode'][] } | null;
  languageRun?: import('./languageRun').LanguageCapability | null;
  interaction?: InteractionCapability | null;
  brief?: { version: 1; operations: string[] } | null; run?: RunCapability | null; results: FeatureResult[] };
export type FeatureAdmission = { state: 'submitted'; id: number; generation: number }
  | { state: 'not-sent' | 'outcome-unknown'; detail: string };
export type ConfigIdentity = { session: string; generation: number };
export type ConfigCatalog = { identity: ConfigIdentity; account?: ConfigAccount; inspection: ConfigInspect; options: ConfigOptions };

export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const left = Object.keys(a).sort(), right = Object.keys(b).sort();
  return left.length === right.length && left.every((key, i) => key === right[i]
    && same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
};
export const copy = <T,>(value: T): T => structuredClone(value);
export const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(item => typeof item === 'string' && !!item);
export const isDigest = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
export function isAccount(v: unknown): v is ConfigAccount {
  return record(v) && typeof v.agent_id === 'string' && typeof v.profile_name === 'string';
}
function isModel(v: unknown): v is ConfigModel {
  return record(v) && typeof v.id === 'string' && typeof v.reasoning_effort === 'string';
}
function isQualifiedModel(v: unknown): v is QualifiedModel {
  return record(v) && typeof v.agent_id === 'string' && isModel(v);
}
function isModelOption(v: unknown, provider?: string): v is ConfigModelOption {
  return record(v) && typeof v.id === 'string' && strings(v.reasoning_efforts) && strings(v.service_tiers)
    && (v.display_name === undefined || typeof v.display_name === 'string')
    && (v.selection_aliases === undefined || strings(v.selection_aliases))
    && (v.id !== 'Latest' || !!provider && v.agent_id === provider
      && typeof v.effective_id === 'string' && typeof v.default_reasoning_effort === 'string');
}
function validNext(v: unknown) {
  return v === undefined || record(v) && isModel(v.model) && typeof v.service_tier === 'string';
}
export function isTestSelection(v: unknown): v is ConfigTestSelection {
  const text = (s: unknown): s is string => typeof s === 'string' && !!s && s.trim() === s && !s.includes('\0');
  const path = (s: unknown) => text(s) && /^(?:[A-Za-z]:\/|\/)/.test(s)
    && !s.includes('\\') && !s.split('/').some(part => part === '.' || part === '..');
  return record(v) && v.api_version === 1 && v.execution_context === 'test' && isAccount(v.account)
    && text(v.account.agent_id) && text(v.account.profile_name) && v.authentication === 'available'
    && !/[\\/:]/.test(v.account.profile_name) && !['.', '..'].includes(v.account.profile_name)
    && path(v.runner_root) && (v.account.agent_id === 'codex' && path(v.codex_home) && !('claude_config_dir' in v)
      || v.account.agent_id === 'claude' && path(v.claude_config_dir) && !('codex_home' in v));
}
export function sameInstallation(a: string, b: string) {
  const normalize = (s: string) => {
    const path = s.replace(/\\/g, '/').replace(/\/$/, '');
    return /^(?:[A-Za-z]:|\/\/)/.test(path) ? path.toLowerCase() : path;
  };
  return normalize(a) === normalize(b);
}
function isSettings(v: unknown): v is ConfigSettings {
  return record(v) && ['target', 'service_tier', 'run_mode', 'root'].every(k => typeof v[k] === 'string')
    && directors.every(key => v[key] === undefined || typeof v[key] === 'boolean')
    && isAccount(v.account) && isModel(v.model);
}
export function isInspection(v: unknown): v is ConfigInspect {
  if (!record(v) || v.api_version !== 1 || !isDigest(v.revision) || !isDigest(v.options_revision) || !isSettings(v.current)
    || (!isAccount(v.model_options_account) && !(v.model_options_account === null
      && typeof v.reserved_provider === 'string' && v.model_catalog_status === 'unavailable'))
    || !record(v.options) || !record(v.options_page)
    || !record(v.availability) || !strings(v.constraints) || !record(v.root_requirements)
    || !record(v.effective) || (v.effective.agent_id !== undefined && typeof v.effective.agent_id !== 'string')
    || typeof v.runner_kind !== 'string' || typeof v.setup_required !== 'boolean'
    || typeof v.model_catalog_status !== 'string') return false;
  if (!validNext(v.next_execution) || v.effective.model_selection != null
    && (!isQualifiedModel(v.effective.model_selection) || v.effective.model_selection.agent_id !== v.effective.agent_id)) return false;
  const provider = v.model_options_account?.agent_id;
  const o = v.options, p = v.options_page;
  return Array.isArray(o.targets) && o.targets.every(x => record(x) && typeof x.id === 'string'
    && typeof x.owner === 'string' && typeof x.project === 'string')
    && Array.isArray(o.accounts) && o.accounts.every(isAccount) && Array.isArray(o.models)
    && o.models.every(m => isModelOption(m, provider))
    && strings(o.run_modes) && Number.isSafeInteger(p.offset) && record(p.totals)
    && ['targets', 'accounts', 'models'].every(k => Number.isSafeInteger((p.totals as Record<string, unknown>)[k])
      && Number((p.totals as Record<string, unknown>)[k]) >= 0)
    && (p.next_offset === null || Number.isSafeInteger(p.next_offset));
}
const steps = ['account', 'model', 'service_tier', 'run_mode', 'target', ...directors];
export function isPlan(v: unknown): v is ConfigPlan {
  return record(v) && v.api_version === 1 && isDigest(v.revision) && record(v.desired) && record(v.changes)
    && v.atomic === false && Array.isArray(v.steps) && v.steps.every(s => steps.includes(s))
    && new Set(v.steps).size === v.steps.length && strings(v.errors) && strings(v.required_confirmations)
    && record(v.impact) && ['ready', 'invalid', 'confirmation_required'].includes(String(v.plan_status))
    && (v.effective_model == null || isQualifiedModel(v.effective_model))
    && (v.recommended_next_action === undefined || typeof v.recommended_next_action === 'string')
    && (v.resolved === undefined || record(v.resolved))
    && (v.reservations === undefined || record(v.reservations)
      && Object.entries(v.reservations).every(([step, value]) => steps.includes(step) && record(value)))
    && (v.continuation === undefined || record(v.continuation)
      && v.plan_status === 'confirmation_required' && isDigest(v.plan_id)
      && v.continuation.operation === 'session_config.confirm_reservation'
      && v.continuation.interaction_owner === 'runner_terminal')
    && (v.plan_status !== 'ready' || isDigest(v.plan_id));
}
export function isApply(v: unknown, plan: ConfigPlan, state?: FeatureResult['state']): v is ConfigApply {
  if (!record(v) || v.api_version !== 1 || v.atomic !== false || !Array.isArray(v.results)
    || !validNext(v.next_execution) || (v.current != null && !isSettings(v.current))
    || (v.reserved_account != null && !isAccount(v.reserved_account))
    || typeof v.outcome_unknown !== 'boolean' || !['applied', 'partial', 'rejected', 'cancelled', 'failed', 'unknown'].includes(String(v.apply_status))) return false;
  if (v.apply_status === 'applied' && state !== undefined && state !== 'accepted') return false;
  const results = v.results;
  const successCount = results.filter(r => record(r) && r.outcome === 'success').length;
  const unknown = results.some(r => record(r) && r.outcome === 'unknown');
  const firstStop = results.findIndex(r => !record(r) || r.outcome !== 'success');
  if (unknown !== v.outcome_unknown || (results.length && v.apply_status !== (unknown ? 'unknown'
    : successCount === results.length ? 'applied' : successCount ? 'partial' : results[0]?.outcome))) return false;
  if (firstStop >= 0 && results.slice(firstStop + 1).some(r => !record(r) || r.outcome !== 'not_attempted')) return false;
  if (results.length === 0) return (v.apply_status === 'applied' && plan.steps.length === 0)
    || v.apply_status === 'rejected' || v.apply_status === 'cancelled' && v.code === 'CONFIG_CANCELLED';
  return results.length === plan.steps.length && results.every((r, index) => {
    const setting = plan.steps[index];
    if (!record(r) || r.setting !== setting
      || !['success', 'rejected', 'cancelled', 'failed', 'unknown', 'not_attempted'].includes(String(r.outcome))) return false;
    if (r.outcome !== 'success') return true;
    const reserved = plan.reservations?.[setting];
    if (reserved) return r.status === 'SUCCESS' && r.committed == null
      && typeof r.run_id === 'string' && !!r.run_id && typeof r.action_id === 'string' && !!r.action_id
      && ['registered', 'replaced', 'cancelled', 'unchanged'].includes(String(r.reservation_outcome))
      && same(r.reserved, reserved);
    if (r.reservation_outcome !== undefined || !['SUCCESS', 'UNCHANGED'].includes(String(r.owner_status))) return false;
    if (setting === 'account' && plan.impact.account_selection === 'reservation') {
      const change = plan.changes.account;
      return !!change && r.committed == null && typeof r.reservation_changed === 'boolean'
        && same(r.reserved_account, same(change.from, change.to) ? null : plan.desired.account);
    }
    if (!record(r.committed) || r.reservation_changed != null) return false;
    const changes = setting === 'run_mode' ? ['run_mode', 'root'] as const : [setting];
    const committed = r.committed;
    return changes.every(key => {
      const expected = plan.resolved?.[key] ?? plan.desired[key] ?? plan.changes[key]?.to;
      return expected === undefined ? typeof committed[key] === 'string' : same(committed[key], expected);
    });
  });
}

export function validatePage(page: ConfigInspect, first: ConfigInspect, offset: number, size: number) {
  if (page.options_page.offset !== offset || !same(page.model_options_account, first.model_options_account)
    || page.revision !== first.revision || !same(page.options_page.totals, first.options_page.totals)
    || !same(page.options.run_modes, first.options.run_modes) || page.effective.agent_id !== first.effective.agent_id
    || page.model_catalog_status !== first.model_catalog_status
    || page.reserved_provider !== first.reserved_provider
    || (page.model_catalog_status !== 'available' && (page.model_catalog_status !== 'unavailable' || page.options_page.totals.models !== 0))
    || !isDigest(page.options_revision) || page.options_revision !== first.options_revision) return false;
  const lists = ['targets', 'accounts', 'models'] as const;
  if (lists.some(k => page.options[k].length !== Math.min(size, Math.max(0, first.options_page.totals[k] - offset)))) return false;
  const expected = lists.some(k => first.options_page.totals[k] > offset + size) ? offset + size : null;
  return page.options_page.next_offset === expected;
}
export function destinationPage(reply: unknown, selector: DestinationSelector, offset: number, size: number,
  first?: { revision: string; total: number }) {
  const kind = selector.catalog ?? (selector.account ? 'models' : 'accounts');
  if (!record(reply) || reply.api_version !== 1 || reply.agent_id !== (selector.account?.agent_id ?? selector.agent_id ?? null)
    || reply.locale !== selector.locale
    || !same(reply.account, selector.account ?? null) || !isDigest(reply.options_revision)
    || !record(reply.options_page) || !record(reply.options)) return;
  const { options, options_page: page, options_revision: revision } = reply;
  if (!record(page.totals) || page.offset !== offset || !Array.isArray(options[kind])) return;
  const total = Number(page.totals[kind]), rows: unknown[] = options[kind];
  if (!Number.isSafeInteger(page.totals[kind]) || total < offset || first && (first.revision !== revision || first.total !== total)
    || rows.length !== Math.min(size, total - offset)) return;
  const next = offset + size < total ? offset + size : null;
  if (page.next_offset !== next) return;
  if (kind === 'subagent_roles' && rows.every((r): r is SubagentRole => record(r)
    && ['id', 'label', 'description'].every(key => typeof r[key] === 'string' && r[key])
    && ['dialogue', 'specialist', 'handoff'].every(key => typeof r[key] === 'boolean')
    && (selector.agent_id ? typeof r.enabled === 'boolean' && typeof r.disabled_reason === 'string'
      : r.enabled === undefined && r.disabled_reason === undefined)))
    return { revision, total, next, roles: rows.map(role => ({ ...role, label: agentDisplayName(role.id, role.label) })) };
  if (kind === 'models' && rows.every((m): m is ConfigModelOption => isModelOption(m, selector.account?.agent_id)) && rows.every(model => !!model.id))
    return { revision, total, next, models: rows };
  if (kind === 'accounts' && rows.every(isAccount)
    && rows.every(account => account.agent_id === selector.agent_id && !!account.profile_name))
    return { revision, total, next, accounts: rows };
}

export function uniqueOptions(options: ConfigOptions) {
  return new Set(options.targets.map(t => t.id)).size === options.targets.length
    && new Set(options.accounts.map(a => JSON.stringify([a.agent_id, a.profile_name]))).size === options.accounts.length
    && new Set(options.models.map(m => m.id)).size === options.models.length
    && new Set(options.run_modes).size === options.run_modes.length;
}
