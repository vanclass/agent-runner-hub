import { HubError, msg } from './i18n';
import { checkpointId, isDesignMode, type DesignObservation } from './runnerRunContract';
import type { PageSelector } from './runnerPageStream';
import { readHistory } from './runnerPageHistory';
import { checkpoint, retained } from './hubAttachment';
import type { ControlSnapshot, RunnerObservation } from './runnerControl';
import type { ConnectedRunMode, RecoveryReference } from './RunnerRecovery';
import { transportDetail, copy, record, same, type ConfigIdentity, type FeatureAdmission, type FeatureResult, type FeatureSnapshot } from './runnerConfigContract';

export const selectableModes = ['pure-direct-run', 'direct-run', 'task-run', 'issue-run', 'subagent-run'] as const;
export const runModes = [...selectableModes, 'design-run', 'art-run', 'language-run'] as const;
export const selectableMode = (mode: unknown) => selectableModes.some(id => id === mode);
export function supportsRunMode(mode: unknown): mode is typeof runModes[number] {
  return runModes.some(id => id === mode);
}

// Hub delivery/start grace beyond the native FIFO deadline; all work waits share it.
const deliveryTimeoutMs = 90000;
type ScopedDestination = import('./runnerControl').ScopedDestination;
export type WorkRequest = { operation: 'work.submit'; api_version: 1; instruction: string; checkpoint?: string;
  scoped_destination?: ScopedDestination; reference_ids?: string[] }
  | { operation: 'work.status'; api_version: 1; submission_request_id: number }
  | { operation: 'work.list'; api_version: 1; after_event_id: number; limit: number }
  | { operation: 'work.history'; api_version: 1; page: PageSelector; cursor: string; reference_context_version?: 1 }
  | { operation: 'work.observe'; api_version: 1; observation_id: string };
export type TaskOperation = {
  operation_id: string; kind: 'finalize' | 'settle';
  outcome: 'pending' | 'succeeded' | 'failed' | 'retained' | 'rejected' | 'cancelled' | 'unknown';
  task_number?: string;
  published_revision?: string; task_workload_id?: string; delegated_settlement?: boolean;
  failure_code?: string; first_unproven_effect?: string;
};

export function operationFailed(operation: unknown) {
  return record(operation) && ['retained', 'failed', 'rejected'].includes(String(operation.outcome));
}

export class TaskOperations {
  private scope?: string;
  private subscription?: number | null;
  private needsBaseline = true;
  private observationSerial?: number;
  private connected = false;
  private readonly observed = new Map<string, TaskOperation & { executing?: boolean }>();
  private publicationSupported = false;
  private readonly returned: { key: string; item: TaskOperation; completion: boolean }[] = [];
  private readonly outstanding = new Set<number>();

  observe(session: string, snapshot: ControlSnapshot) {
    const { runnerSessionId, features, subscription, observation } = snapshot;
    if (snapshot.state !== 'ready' || !runnerSessionId || !features) {
      this.connected = false;
      return;
    }
    const scope = JSON.stringify([session, runnerSessionId, snapshot.presentationGeneration, features.generation]);
    this.publicationSupported = features.work?.pending_publication_revision === true;
    if (scope !== this.scope) {
      this.scope = scope;
      this.connected = false;
      this.observed.clear();
      this.observationSerial = undefined;
      this.returned.length = 0;
      this.outstanding.clear();
    }
    const baseline = !this.connected || this.subscription !== subscription;
    this.needsBaseline ||= baseline || !!snapshot.deliveryIncomplete;
    this.connected = !snapshot.deliveryIncomplete && !!snapshot.coverage?.includes('work.operation.changed');
    if (baseline && this.connected) this.outstanding.clear();
    this.subscription = subscription;
    for (const result of snapshot.results) {
      const command = result.command.trim().split(/\s+/)[0];
      if (command === '/finalize' || command === '/settle')
        this.receipt(result, command.slice(1), result.task_operation, baseline);
    }
    for (const result of features.results)
      if (result.feature === 'workload_actions'
        && (result.operation === 'workload.settle' || result.operation === 'workload.finalize'))
        this.receipt(result, result.operation.slice('workload.'.length),
          record(result.reply) ? result.reply.task_operation : undefined, baseline);
    const rows = observation?.task_operations ?? snapshot.task_operations;
    const complete = snapshot.observationCurrent && snapshot.coverage?.includes('runner.observation.changed');
    if (!snapshot.deliveryIncomplete && rows && (complete || !observation)
      && (baseline || snapshot.observationSerial !== this.observationSerial || snapshot.observationSerial === undefined)) {
      this.observationSerial = snapshot.observationSerial;
      if (this.needsBaseline && complete) {
        // The restored inventory includes every open operation, but only the
        // latest terminal receipt per kind. Earlier completions can be lost.
        const inventory = new Set(rows.map(row => row.operation_id));
        for (const [id, item] of this.observed) {
          // Omission proves release, never success. Preserve the ID against
          // delayed pending receipts, and accept a later definitive outcome.
          if (item.outcome === 'pending' && !inventory.has(id)) item.outcome = 'unknown';
        }
        this.needsBaseline = false;
      }
      const restart = observation?.commands.find(c => c.id === 'restart' || c.text === '/restart');
      const settledControlRequired = restart?.enabled === false && [
        '/restart requires all control transitions and automatic continuation to be settled',
        '/restart를 사용하려면 제어 전환과 자동 계속 실행이 모두 정리되어야 합니다',
      ].includes(restart.disabled_reason);
      for (const item of rows) {
        this.receive(item, baseline, snapshot.activity === 'running'
          || settledControlRequired && !observation?.attention.foreground_interaction_active);
      }
    }
  }

  private receipt(result: { id: number; phase?: string | null }, kind: string, operation: unknown, baseline: boolean) {
    if (result.phase !== 'completed') {
      if (result.phase === 'queued' || result.phase === 'awaiting_interaction') this.outstanding.add(result.id);
      return;
    }
    const tracked = this.outstanding.delete(result.id);
    if (record(operation) && operation.kind === kind) this.receive(operation, baseline && !tracked);
  }

  publicationFor(page: PageSelector) {
    if (page.run_mode !== 'task-run') return;
    for (const item of this.observed.values())
      if (item.published_revision && item.task_workload_id === page.task_workload_id &&
        (!item.task_number || item.task_number === page.task_number)) return item.published_revision;
  }

  takeOutcomes() {
    return this.returned.splice(0);
  }
  get observedPending() { return [...this.observed.values()].some(item => item.outcome === 'pending'); }
  get processing() { return this.outstanding.size > 0 || this.observedPending; }
  get pendingOperations() {
    return [...this.observed.values()].filter(item => item.outcome === 'pending');
  }
  get executing() {
    return this.connected && this.pendingOperations.some(item =>
      item.executing || item.published_revision || item.delegated_settlement);
  }

  receive(value: unknown, historical = false, executing = false) {
    if (!this.scope || !record(value) || typeof value.operation_id !== 'string' || !value.operation_id.trim()
      || value.kind !== 'finalize' && value.kind !== 'settle'
      || !['pending', 'succeeded', 'failed', 'retained', 'rejected', 'cancelled', 'unknown'].includes(String(value.outcome))) return;
    const item = value as TaskOperation;
    const prior = this.observed.get(item.operation_id);
    if (prior && (prior.kind !== item.kind
      || prior.task_number && item.task_number && prior.task_number !== item.task_number
      || prior.task_workload_id && item.task_workload_id && prior.task_workload_id !== item.task_workload_id)) return;
    const terminal = prior && prior.outcome !== 'pending'
      && (prior.outcome !== 'unknown' || item.outcome === 'pending' || item.outcome === 'unknown');
    const revision = prior?.published_revision || (typeof item.published_revision === 'string'
      && item.published_revision.trim() ? item.published_revision : undefined);
    const merged = terminal ? { ...item, ...prior, published_revision: revision }
      : { ...prior, ...item, published_revision: revision };
    this.observed.set(item.operation_id, { ...merged, executing: executing || prior?.executing });
    if (historical && prior?.outcome !== 'pending') return;

    const key = JSON.stringify(['operation', this.scope, item.operation_id]);
    // A single receipt can both prove publication and report a later cleanup failure.
    if (revision && !prior?.published_revision)
      this.returned.push({ key, item: merged, completion: true });
    if (terminal || item.outcome === 'pending') return;
    if (item.outcome !== 'succeeded' || !revision && !this.publicationSupported)
      this.returned.push({ key, item: merged, completion: item.outcome === 'succeeded' });
  }
}
export function explicitReferences(mode?: string) {
  return mode === 'task-run' || mode === 'direct-run' || mode === 'pure-direct-run';
}

export type WorkCapability = { reference_ids?: { ordered: boolean; empty: string; run_modes: string[] }; version: 1; operations: string[]; run_modes: string[]; origins: string[];
  history_version?: number; reference_context_version?: number;
  max_page_size: number; pending_publication_revision?: boolean;
  product_discussion?: boolean; discussion_run_id?: boolean };

type Discussion = Partial<Pick<DesignObservation, 'target' | 'domain' | 'operation' | 'concept_id'>> & {
  state: 'pending' | 'incorporated' | 'rejected' | 'interrupted' | 'failed' | 'unknown';
  code: string;
  discussion_run_id: string | null;
};

function validDiscussion(value: unknown) {
  return record(value) && typeof value.code === 'string'
    && (value.target == null || record(value.target))
    && (value.domain == null || typeof value.domain === 'string')
    && (value.operation == null || typeof value.operation === 'string')
    && (value.state === 'incorporated' ? checkpointId(value.discussion_run_id)
      : value.discussion_run_id === null && typeof value.state === 'string'
        && ['pending', 'rejected', 'interrupted', 'failed', 'unknown'].includes(value.state));
}
export type WorkObservation = {
  discussion?: Discussion;
  presentation_disposition?: unknown;
  observation_id: string; origin: 'api' | 'terminal'; submission_request_id: number | null; run_mode: string;
  state: 'dispatching' | 'instruction_admitted' | 'execution_started' | 'active' | 'suspended' | 'incomplete'
    | 'succeeded' | 'failed' | 'interrupted' | 'unknown' | 'rejected'
    | 'accepted' | 'pending' | 'delivered' | 'uncertain';
  admission: 'pending' | 'admitted' | 'rejected' | 'unknown';
  work_id: { kind: string; id: string; role_id?: string; workload_name?: string; original_session_id?: string } | null; execution_id: string;
  result?: unknown;
  interruption_event_id?: number; termination_action?: string; operation_id?: string;
  event_id: number; started_event_id: number; terminal: boolean;
  outcome: 'pending' | 'succeeded' | 'failed' | 'interrupted' | 'incomplete' | 'unknown' | 'rejected';
  code: string; owner: string; owner_revision: number;
};
export type WorkAttempt = { identity: ConfigIdentity; readonly instruction?: string; readonly issueFollowup?: boolean;
  submissionId?: number; submission?: FeatureResult; observationId?: string;
  scopedDestination?: ScopedDestination; referenceIds?: string[];
  historicalInterruption?: number;
  status?: FeatureResult; work?: WorkObservation; uncertain: boolean; notSent: boolean; notified?: boolean;
  completion?: 'WORK_SUCCESS_LIVE' | 'WORK_SUCCESS_RECONCILED' | 'WORK_SUCCESS_HISTORICAL' | 'WORK_SUCCESS_DUPLICATE' };
export type WorkActivity = 'idle' | 'running' | 'attention' | 'completed' | 'failed' | 'interrupted' | 'unknown';
type WorkSource = 'live' | 'inventory' | 'baseline';
export type WorkCompletion = { workId: string; revision?: string; partial?: boolean };
export type WorkObservationListener = (attempt: WorkAttempt, completion?: WorkCompletion) => void;

export function workKey(attempt: WorkAttempt, work: WorkObservation) {
  const id = work.work_id;
  return JSON.stringify(id
    ? [id.kind, id.id, id.kind === 'subagent_turn' ? work.execution_id : '']
    : [attempt.identity, work.observation_id]);
}

export function provisionalSubagentInvocation(work: WorkObservation) {
  if (work.owner === 'subagent_turn' && work.state === 'instruction_admitted'
    && work.work_id?.kind === 'subagent_turn' && !work.work_id.role_id && !work.started_event_id)
    return work.work_id.id;
}

// The caller scopes both observations to the same Run Mode.
export function bindsSubagent(invocation: string | undefined, work: WorkObservation) {
  return !!invocation && ['subagent-run', 'design-run', 'art-run', 'language-run'].includes(work.run_mode)
    && work.work_id?.kind === 'subagent_turn' && !!work.work_id.role_id && !!work.work_id.original_session_id
    && (!work.execution_id || work.execution_id === invocation);
}

export function workStartOrder(work: WorkObservation) {
  return work.started_event_id || work.event_id;
}

export function allocatedWork(work: WorkObservation) {
  if (work.admission !== 'admitted' || !work.work_id?.id.trim()) return false;
  const id = work.work_id;
  switch (work.run_mode) {
    case 'task-run': return id.kind === 'task';
    case 'issue-run': return id.kind === 'issue';
    case 'direct-run':
    case 'pure-direct-run': return id.kind === 'direct_turn';
    case 'language-run': return id.kind === 'subagent_turn' && id.role_id === 'language_advisor' && !!id.workload_name?.trim();
    case 'design-run': return id.kind === 'subagent_turn' && id.role_id === 'design_advisor' && !!id.workload_name?.trim();
    case 'art-run':
    case 'subagent-run': return id.kind === 'subagent_turn' && !!id.role_id?.trim() && !!id.workload_name?.trim();
    default: return false;
  }
}

export function matchesWorkReference(work: WorkObservation, reference: RecoveryReference) {
  if (!work.work_id) return false;
  const { kind, id } = work.work_id;
  switch (reference.family) {
    case 'direct-run': return kind === 'direct_turn' && (work.execution_id || id) === reference.source_exec_run_id;
    case 'task-run': return kind === 'task' && id === reference.task_workload_id;
    case 'issue-run': return kind === 'issue' && id === reference.issue_run_id;
    case 'subagent-run': return kind === 'subagent_turn' && id === reference.subagent_run_id
      && work.work_id.role_id === reference.role_id && work.work_id.workload_name === reference.workload_name;
    // Product Work identifies its Advisor allocation. Only the retained discussion names the Product run.
    case 'design-run':
    case 'art-run': return work.run_mode === reference.family
      && work.discussion?.discussion_run_id === reference.run_id;
  }
}

function successfulWork(work?: WorkObservation) {
  return work?.terminal === true && work.state === 'succeeded' && work.outcome === 'succeeded';
}

export function failedBeforeExecution(work?: WorkObservation) {
  return work?.terminal === true && work.state === 'failed' && work.outcome === 'failed'
    && record(work.result) && work.result.execution_outcome === 'not_started';
}

export function taskPreparationFailed(work: WorkObservation) {
  return work.run_mode === 'task-run' && work.admission === 'admitted' && work.outcome === 'failed'
    && record(work.result) && work.result.execution_outcome === 'not_started'
    && (work.terminal || work.state === 'suspended');
}

export function publishedRevision(work?: WorkObservation) {
  const revision = work?.run_mode === 'task-run' && record(work.result) ? work.result.published_revision : undefined;
  return typeof revision === 'string' && revision.trim() ? revision : undefined;
}
export function isInputDelivery(work?: WorkObservation) {
  const kind = work?.work_id?.kind;
  return kind === 'direct_input' || kind === 'task_input' || kind === 'issue_input' || kind === 'dialogue_input';
}
export function isIssueInputAttempt(attempt: WorkAttempt) {
  const work = attempt.work;
  return work?.work_id?.kind === 'issue_input' || !work && attempt.issueFollowup === true
    // An IssueRun admission rejection can be published before any input identity is bound.
    || work?.run_mode === 'issue-run' && work.work_id === null
      && work.owner === 'input_admission' && work.admission === 'rejected';
}
export function isInputAttempt(attempt: WorkAttempt) {
  return isInputDelivery(attempt.work) || isIssueInputAttempt(attempt);
}

// Detach releases session ownership without settling the workload. Recovery updates the same attempt.
function detached(attempt: WorkAttempt) {
  const { work } = attempt;
  return !attempt.uncertain && work?.owner === 'workload_detach' && !work.terminal
    && work.state !== 'unknown' && work.outcome !== 'unknown' && allocatedWork(work)
    && (work.run_mode === 'task-run' || work.run_mode === 'issue-run');
}

export function stoppedTaskRecovery({ activity, observation }: ControlSnapshot) {
  return activity === 'suspended' && observation?.run_mode === 'task-run'
    && observation.execution.recovery_supervision_active === true
    && observation.execution.owned_execution_alive === false && observation.execution.task_phase_active === false;
}

function unresolved(attempt: WorkAttempt) {
  return !attempt.notSent && !rejectedBeforeWork(attempt.submission) && !detached(attempt)
    && (attempt.uncertain || !attempt.work?.terminal || attempt.work.outcome === 'unknown');
}

export function browserAuthentication(observation?: RunnerObservation) {
  const signal = observation?.direct_user_action;
  return observation && ['direct-run', 'pure-direct-run'].includes(observation.run_mode)
    && signal?.kind === 'browser_authentication' && signal.state === 'waiting'
    && nonempty(signal.request_id) && nonempty(signal.waiting_since) ? signal : undefined;
}

function issueActionSignal(attempt: WorkAttempt | undefined, observation: RunnerObservation) {
  const signal = observation.issue_run_user_action;
  const work = attempt?.work;
  const unbound = signal?.status === 'not_required' && signal.issue_run_id === '' && signal.state_revision === null
    && (!work || work.terminal);
  if (observation.run_mode !== 'issue-run' || !signal || signal.schema_version !== 'issue-run-user-action-v1'
    || !['required', 'not_required', 'unknown'].includes(signal.status)
    || typeof signal.issue_run_id !== 'string' || !unbound && (!signal.issue_run_id
      || !Number.isSafeInteger(signal.state_revision) || Number(signal.state_revision) < 0)
    || !Array.isArray(signal.requirements) || !signal.requirements.every(r => r
      && nonempty(r.request_key) && typeof r.request_version === 'string' && typeof r.waiting_since === 'string'
      && (['clarification', 'approval', 'discussion'].includes(r.kind)
        ? r.work_group_id === ''
        : ['dialogue', 'human_request'].includes(r.kind) && nonempty(r.work_group_id) && nonempty(r.request_version)))
    || (signal.status === 'required' ? !signal.requirements.length : !!signal.requirements.length)
    || work && !unbound && (work.run_mode !== 'issue-run'
      || work.work_id && (work.work_id.kind !== 'issue' || work.work_id.id !== signal.issue_run_id))) return undefined;
  return signal;
}
function workAheadOfIssueAction(work: WorkObservation | undefined, revision: number | null) {
  return work !== undefined && revision !== null && work.owner_revision > revision;
}
export function issueUserAction(attempt: WorkAttempt | undefined, observation: RunnerObservation) {
  const signal = issueActionSignal(attempt, observation);
  return signal && !workAheadOfIssueAction(attempt?.work, signal.state_revision) ? signal.status : 'unknown';
}
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

export interface WorkTransport {
  supervisedTask?(): RecoveryReference | undefined;
  identity(): ConfigIdentity | undefined;
  available(operation: WorkRequest['operation'], attachmentLease?: symbol): boolean;
  whenAvailable?(ready: () => true | undefined, timeout: number): Promise<true | undefined>;
  submit(session: string, request: WorkRequest, ticket?: string): Promise<FeatureAdmission>;
}
const settled = (r: FeatureResult) => ['accepted', 'rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(r.state);
export const rejectedBeforeWork = (r?: FeatureResult) => (r?.state === 'rejected'
  || r?.state === 'failure' && r.admission === 'rejected')
  && (r.reply == null || record(r.reply) && r.reply.work == null);
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
function validIdentity(v: Record<string, unknown>) {
  const id = v.submission_request_id;
  return v.origin === 'api' ? positive(id) && v.observation_id === `api:${id}`
    : v.origin === 'terminal' && id === null && typeof v.observation_id === 'string'
      && /^terminal:[1-9][0-9]*$/.test(v.observation_id) && positive(Number(v.observation_id.slice(9)));
}
type WorkPage = { works: WorkObservation[]; has_more: boolean; next_after_event_id: number; latest_event_id: number };
function isPage(v: unknown, after: number, limit: number): v is WorkPage {
  if (!record(v) || !Array.isArray(v.works) || v.works.length > limit || typeof v.has_more !== 'boolean'
    || !Number.isSafeInteger(v.next_after_event_id) || !Number.isSafeInteger(v.latest_event_id)
    || Number(v.latest_event_id) < after) return false;
  let previous = after;
  for (const work of v.works) {
    if (!validWork(work, undefined, true) || !work.observation_id || work.event_id <= previous || work.event_id > Number(v.latest_event_id)) return false;
    previous = work.event_id;
  }
  return v.has_more ? v.works.length > 0 && v.next_after_event_id === previous && previous < Number(v.latest_event_id)
    : v.next_after_event_id === v.latest_event_id && Number(v.next_after_event_id) >= previous;
}
export function isWork(value: unknown, original?: number): value is WorkObservation {
  return validWork(value, original, false);
}
function validWork(value: unknown, original?: number, allowUnknown = false): value is WorkObservation {
  if (!record(value) || original !== undefined && value.submission_request_id !== original || !validIdentity(value)
    || !Number.isSafeInteger(value.event_id)
    || Number(value.event_id) < 1 || !Number.isSafeInteger(value.started_event_id) || Number(value.started_event_id) < 0
    || value.interruption_event_id !== undefined && (!Number.isSafeInteger(value.interruption_event_id)
      || Number(value.interruption_event_id) < 0 || Number(value.interruption_event_id) > Number(value.event_id))
    || value.termination_action !== undefined && typeof value.termination_action !== 'string'
    || value.operation_id !== undefined && typeof value.operation_id !== 'string'
    || Number(value.started_event_id) > Number(value.event_id) || !Number.isSafeInteger(value.owner_revision)
    || Number(value.owner_revision) < 0 || typeof value.run_mode !== 'string' || !value.run_mode
    || value.discussion !== undefined && (value.origin !== 'api' || value.run_mode !== 'language-run' && !isDesignMode(value.run_mode)
      || !validDiscussion(value.discussion))
    || !allowUnknown && !supportsRunMode(value.run_mode)) return false;
  const input = record(value.work_id) && (value.work_id.kind === 'task_input' && value.run_mode === 'task-run'
    || value.work_id.kind === 'dialogue_input' && (isDesignMode(value.run_mode)
      || value.run_mode === 'language-run' || value.run_mode === 'subagent-run')
    || value.work_id.kind === 'direct_input' && ['direct-run', 'pure-direct-run'].includes(value.run_mode));
  const issueInput = record(value.work_id) && value.work_id.kind === 'issue_input' && value.run_mode === 'issue-run';
  const deliveryState = { accepted: 'pending', pending: 'pending', delivered: 'succeeded',
    rejected: 'rejected', uncertain: 'unknown', unknown: 'unknown' };
  const issueAdmission = { pending: 'pending', delivered: 'admitted', rejected: 'rejected', unknown: 'unknown' };
  const confirming = input && value.state === 'delivered' && value.terminal === false && value.outcome === 'pending';
  const validState = input || issueInput ? typeof value.state === 'string' && Object.hasOwn(deliveryState, value.state)
    && (confirming || value.outcome === deliveryState[value.state as keyof typeof deliveryState]) && value.started_event_id === 0
    && (issueInput ? Object.hasOwn(issueAdmission, value.state)
      && value.admission === issueAdmission[value.state as keyof typeof issueAdmission] : value.admission === 'admitted')
    && (confirming || value.terminal === ['delivered', 'rejected'].includes(value.state))
    : ['dispatching', 'instruction_admitted', 'execution_started', 'active', 'suspended', 'incomplete', 'succeeded',
      'failed', 'interrupted', 'unknown', 'rejected'].includes(String(value.state));
  return validState
    && ['pending', 'admitted', 'rejected', 'unknown'].includes(String(value.admission))
    && ['pending', 'succeeded', 'failed', 'interrupted', 'incomplete', 'unknown', 'rejected'].includes(String(value.outcome))
    && typeof value.terminal === 'boolean' && ['code', 'owner', 'execution_id'].every(k => typeof value[k] === 'string')
    && (value.work_id === null || record(value.work_id) && (allowUnknown && !supportsRunMode(value.run_mode)
      || input || issueInput || ['direct_turn', 'task', 'issue', 'subagent_turn'].includes(String(value.work_id.kind)))
      && typeof value.work_id.kind === 'string' && !!value.work_id.kind
      && typeof value.work_id.id === 'string' && !!value.work_id.id
      && ['role_id', 'workload_name', 'original_session_id'].every(k => (value.work_id as Record<string, unknown>)[k] === undefined
        || typeof (value.work_id as Record<string, unknown>)[k] === 'string'))
    && (value.result === undefined || value.result === null || record(value.result))
    && (!value.started_event_id || value.admission === 'admitted') && (!value.terminal || value.outcome !== 'pending');
}

/** Process-local observations; exact durable recovery references belong to RunnerRecovery. */
export class RunnerWork {
  readonly attempts: WorkAttempt[] = [];
  capability?: WorkCapability;
  progress?: FeatureResult;
  private snapshot?: FeatureSnapshot;
  private identity?: ConfigIdentity;
  private runMode?: string;
  private closed = false;
  private inventory?: Promise<void>;
  private inventoryDirty = true;
  private coverageRevision = 0;
  private inventoryUnverified = false;
  private inventoryVerified = false;
  private coverage = false;
  private deferredWork: WorkObservation[] = [];
  private readonly pendingDelivery = new Map<WorkAttempt, number | undefined>();
  private refreshing?: { attempt: WorkAttempt; result: Promise<FeatureResult> };
  private discoveryPaused = false;
  private viewed = false;
  unread = false;
  private readonly notifiedCompletions = new Set<string>();
  private afterEventId = 0;
  private initialInventoryEnd?: number;
  private readonly liveObservations = new WeakSet<WorkAttempt>();
  private more = false;
  private discoveryFailed = false;
  private discoveryDisabled = false;
  private readonly waiting = new Map<'delivery' | 'query' | 'history', { id?: number; request: WorkRequest;
    finish: (result: FeatureResult) => void; timer: ReturnType<typeof setTimeout> }>();
  private readonly requests = new Map<number, WorkRequest>();
  private readonly seen = new Map<number, FeatureResult>();
  private readonly confirmedStarts = new WeakSet<WorkAttempt>();
  constructor(private readonly transport: WorkTransport, private readonly changed: () => void,
    private readonly observationApplied?: WorkObservationListener) {}
  private latest(attempts: readonly WorkAttempt[], order = (work: WorkObservation) => work.event_id) {
    let latest: WorkAttempt | undefined;
    for (const attempt of attempts) {
      if (!latest || !attempt.work || latest.work && order(attempt.work) >= order(latest.work)) latest = attempt;
    }
    return latest;
  }
  get current() {
    return this.latest(this.attempts.filter(attempt => !isInputAttempt(attempt) && !detached(attempt)
      && (attempt.work || !rejectedBeforeWork(attempt.submission))));
  }
  // A validation checkpoint can publish active again after the recovery failure.
  // Only the corresponding supervised Task has stopped executing.
  private supervised(work: WorkObservation) {
    if (work.run_mode !== 'task-run' || work.owner !== 'task_lifecycle' || work.state !== 'active') return false;
    const reference = this.transport.supervisedTask?.();
    return reference?.family === 'task-run' && matchesWorkReference(work, reference);
  }
  attemptExecution(attempt: WorkAttempt) {
    if (attempt.notSent || rejectedBeforeWork(attempt.submission) || detached(attempt)) return 'settled';
    const work = attempt.work;
    if (attempt.uncertain || !work || work.state === 'unknown' || work.outcome === 'unknown'
      || work.admission === 'unknown') return 'unverified';
    if (work.terminal) return 'settled';
    if (this.supervised(work) || work.state === 'suspended' || work.state === 'incomplete' || work.outcome === 'failed') return 'attention';
    return work.admission === 'admitted' && !isInputAttempt(attempt) ? 'running' : 'unverified';
  }
  get awaitingTaskBinding() {
    // A later request can settle before the original admission binds its workload.
    return this.attempts.some(({ work, notSent, uncertain, identity, submissionId }) =>
      !notSent && !uncertain && same(identity, this.identity)
      && work?.run_mode === 'task-run' && work.origin === 'api' && work.submission_request_id === submissionId
      && work.owner === 'input_admission' && work.state === 'instruction_admitted' && work.admission === 'admitted'
      && !work.terminal && !work.work_id && !work.started_event_id);
  }
  // Direct recovery can still point at the completed turn while its successor is running.
  completedBefore(reference: RecoveryReference, current: WorkObservation) {
    return reference.family === 'direct-run' && !!current.execution_id && this.attempts.some(previous =>
      same(previous.identity, this.identity) && !previous.uncertain && !previous.notSent
      && previous.work?.run_mode === current.run_mode && previous.work.terminal
      && previous.work.event_id < current.started_event_id && matchesWorkReference(previous.work, reference));
  }

  instructionOwner(mode: string) {
    const attempt = this.latest(this.attempts.filter(a => a.work?.run_mode === mode && allocatedWork(a.work)
      && !a.notSent && !detached(a) && same(a.identity, this.identity)), workStartOrder);
    if (!attempt?.work || attempt.work.terminal) return;
    return { work: attempt.work, uncertain: attempt.uncertain, started: this.hasConfirmedStart(attempt) };
  }
  hasExecution(mode: string) {
    return this.attempts.some(attempt => attempt.work?.run_mode === mode && !attempt.work.terminal && !detached(attempt)
      && ['execution_started', 'active'].includes(attempt.work.state)
      && !this.supervised(attempt.work) && this.hasConfirmedStart(attempt));
  }
  delivery(attempt: WorkAttempt, observation?: RunnerObservation) {
    const work = attempt.work;
    if (work?.state === 'delivered' && isInputDelivery(work)) {
      const result = work.result;
      if (attempt.uncertain) return 'unknown';
      if (!work.terminal) return 'pending';
      if (work.outcome !== 'succeeded') return 'unknown';
      if (work.work_id?.kind === 'task_input' || work.work_id?.kind === 'direct_input') {
        if (!record(result) || result.message_id !== work.work_id.id) return 'unknown';
        if (attempt.referenceIds && !same(result.reference_ids ?? [], attempt.referenceIds)) return 'unknown';
      }
      if (record(result) && !('predecessor_exec_run_id' in result) && !result.confirmed
        && (result.confirmation_required || result.reference_input_sha256 || result.submission_only)) return 'unknown';
      return 'delivered';
    }
    if (this.hasConfirmedStart(attempt) || observation && this.hasLiveIssueStart(attempt, observation)) return 'delivered';
    if (work?.admission === 'admitted' && !isInputDelivery(work)) {
      if (attempt.uncertain) return 'unknown';
      return work.terminal || ['suspended', 'failed', 'incomplete'].includes(work.state) ? 'delivered' : 'pending';
    }
    if (attempt.notSent || rejectedBeforeWork(attempt.submission)
      || !attempt.uncertain && (work?.admission === 'rejected' || isInputDelivery(work) && work?.terminal)) return 'rejected';
    if (work?.terminal) return 'unknown';
    return attempt.uncertain ? 'unknown' : 'pending';
  }
  hasLiveObservation(attempt: WorkAttempt) {
    return this.liveObservations.has(attempt);
  }
  get stoppedIssue() {
    if (this.closed || this.inventoryUnverified || !same(this.identity, this.transport.identity())) return;
    // Include restored inventory. Zero identifies an earlier stop, not a new incident.
    const owner = this.instructionOwner('issue-run');
    if (!owner || owner.uncertain) return;
    const { work } = owner;
    if (work.state !== 'suspended' || !['interrupted', 'incomplete'].includes(work.outcome)) return;
    return work;
  }
  get latestLiveAllocation() {
    const latest = this.latest(this.presentedAttempts.filter(attempt => !attempt.notSent && attempt.work
      && same(attempt.identity, this.identity) && (attempt.instruction || this.hasLiveObservation(attempt))
      && allocatedWork(attempt.work)), workStartOrder);
    return latest && !detached(latest) ? latest.work : undefined;
  }
  matchesAdmittedWork(mode: ConnectedRunMode, reference: RecoveryReference) {
    if (this.closed) return false;
    // A delayed update to older Work must not displace a more recent start.
    const attempt = this.latest(this.presentedAttempts.filter(a => a.work?.admission === 'admitted'
      && a.work.work_id && (a.instruction || this.hasLiveObservation(a))), workStartOrder);
    const work = attempt?.work;
    if (!attempt || attempt.notSent || attempt.uncertain || detached(attempt) || !same(attempt.identity, this.transport.identity())
      || !work?.work_id || work.run_mode !== mode) return false;
    return matchesWorkReference(work, reference);
  }
  hasConfirmedStart(attempt: WorkAttempt) {
    return !attempt.notSent && this.confirmedStarts.has(attempt);
  }
  hasLiveIssueStart(attempt: WorkAttempt, observation: RunnerObservation) {
    const { work, submissionId } = attempt;
    return !!work && work.origin === 'api' && positive(submissionId) && work.observation_id === `api:${submissionId}`
      && work.submission_request_id === submissionId && this.hasIssueExecutionStart(attempt, observation);
  }

  hasIssueExecutionStart(attempt: WorkAttempt, observation: RunnerObservation) {
    const { work, identity } = attempt;
    if (this.closed || attempt.notSent || attempt.uncertain
      || !same(identity, this.identity) || !same(identity, this.transport.identity())
      || !work || work.run_mode !== 'issue-run' || detached(attempt)
      || work.terminal || work.admission !== 'admitted' || work.started_event_id !== 0
      || work.work_id?.kind !== 'issue' || observation.run_mode !== 'issue-run') return false;
    const live = observation.issue_run_execution;
    const native = live?.interpreter;
    return live?.schema_version === 'issue-run-execution-v1' && live.status === 'running'
      && !!live.issue_run_id && live.issue_run_id === work.work_id.id
      && positive(live.state_revision) && live.state_revision === work.owner_revision
      && !!native && positive(native.launch_generation)
      && [native.invocation_id, native.thread_id, native.turn_id, native.instance_id]
        .every(id => typeof id === 'string' && id.length > 0);
  }
  isPresented(attempt: WorkAttempt) {
    return !isInputAttempt(attempt);
  }

  get presentedAttempts() {
    return this.attempts.filter(a => this.isPresented(a));
  }
  suspendDiscovery() {
    this.discoveryPaused = true;
  }
  coverageChanged(covered: boolean) {
    this.inventoryUnverified ||= this.coverage && !covered;
    if (this.coverage || covered)
      for (const attempt of this.pendingDelivery.keys()) this.pendingDelivery.set(attempt, undefined);
    this.coverage = covered;
    this.coverageRevision++;
    this.inventoryVerified = false;
    this.inventoryDirty = covered;
  }
  syncInventory() {
    if (!this.inventoryDirty || this.discoveryPaused || this.busy || this.inventory
      || !this.discoverySupported || !this.transport.available('work.list')) return;
    void this.refreshInventory().catch(() => {});
  }
  refreshInventory() {
    if (this.inventory) return this.inventory;
    if (!this.supports('work.list')) return Promise.resolve();
    if (!this.discoverySupported) return Promise.reject(new HubError(msg('work.unavailable')));
    if (!this.inventoryDirty && this.coverage && this.inventoryVerified) return Promise.resolve();
    this.inventoryDirty = false;
    this.afterEventId = 0;
    const revision = this.coverageRevision;
    this.inventoryVerified = false;
    this.inventory = this.readInventory(revision).finally(() => {
      this.inventory = undefined;
      this.changed();
    });
    return this.inventory;
  }
  private async readInventory(revision: number) {
    do {
      // Only a correlated complete page can clear this, including after a lost native admission.
      this.discoveryFailed = true;
      await this.request({ operation: 'work.list', api_version: 1,
        after_event_id: this.afterEventId, limit: this.capability!.max_page_size! });
      if (this.discoveryFailed) throw new HubError(msg('work.unavailable'));
    } while (this.more && revision === this.coverageRevision);
    if (revision !== this.coverageRevision) throw new HubError(msg('work.unavailable'));
    this.inventoryVerified = true;
    this.inventoryUnverified = false;
  }
  get busy() { return this.writing || this.waiting.has('query'); }
  get historyReady() { return !this.reading && !this.busy && this.transport.available('work.history'); }
  private reading?: { page: PageSelector; result: ReturnType<typeof readHistory> };
  history(page: PageSelector, current: () => boolean) {
    if (this.reading && same(page, this.reading.page)) return this.reading.result;
    if (this.reading) throw new HubError(msg('work.unavailable'));
    const references = this.capability?.reference_context_version === 1;
    const result = readHistory(page, async cursor => {
      // A background read can take the control channel between receipts.
      // Keep the forward-only chain while waiting for the existing release signal.
      if (cursor && current() && !this.transport.available('work.history')) {
        await this.transport.whenAvailable?.(() =>
          !current() || this.transport.available('work.history') ? true : undefined, deliveryTimeoutMs);
      }
      if (!current()) throw new HubError(msg('work.unavailable'));
      return this.request({ operation: 'work.history', api_version: 1, page, cursor,
        ...references && { reference_context_version: 1 } });
    }, references).finally(() => { this.reading = undefined; });
    this.reading = { page, result };
    return result;
  }
  get writing() { return this.waiting.has('delivery'); }
  get activity(): WorkActivity {
    return this.inventoryUnverified ? 'unknown' : this.observedActivity;
  }
  get observedActivity(): WorkActivity {
    const attempt = this.latest(this.attempts.filter(a => !isInputAttempt(a) && unresolved(a))) ?? this.current;
    const work = attempt?.work;
    if (!attempt || attempt.notSent) return 'idle';
    if (attempt.uncertain || !work || work.state === 'unknown') return 'unknown';
    if (work.terminal) return work.outcome === 'succeeded' ? 'completed'
      : work.outcome === 'failed' || work.outcome === 'rejected' ? 'failed'
        : work.outcome === 'interrupted' ? 'interrupted' : work.outcome === 'incomplete' ? 'attention' : 'unknown';
    if (work.outcome === 'failed') return 'failed';
    return this.supervised(work) || ['suspended', 'incomplete'].includes(work.state) ? 'attention' : 'running';
  }
  setViewed(viewed: boolean) {
    this.viewed = viewed;
    if (viewed && this.unread) { this.unread = false; this.changed(); }
  }
  get restartEvidence() {
    return this.restartEvidenceFor();
  }
  restartEvidenceFor(absent?: { issue_run_id: string; state_revision: number }, suspended = false) {
    if (this.closed) return 'unverified';
    const incomplete = this.inventoryUnverified || this.discoveryFailed
      || !this.discoverySupported || !this.coverage || !this.inventoryVerified;
    let uncertain = incomplete;
    let attention = false;
    for (const attempt of this.attempts) {
      const state = this.attemptExecution(attempt);
      if (state === 'running') {
        // A stopped Issue can advance beyond the retained start. Never dismiss
        // Work newer than the authenticated absence or from another operation.
        const work = attempt.work;
        if (incomplete || !absent || !same(attempt.identity, this.identity) || !same(this.identity, this.transport.identity())
          || !work || work.run_mode !== 'issue-run' || work.work_id?.kind !== 'issue'
          || work.work_id.id !== absent.issue_run_id || !positive(work.owner_revision)
          || work.owner_revision > absent.state_revision
          || work.outcome !== 'pending' || !['active', 'instruction_admitted'].includes(work.state)) return state;
        // Rebinding detached Issue Work restores the admission owner without starting execution.
        if (work.owner !== 'issue_lifecycle' && !(suspended && work.owner === 'issue'
          && work.state === 'instruction_admitted')) return state;
        attention = true;
      } else if (state === 'attention') attention = true;
      if (state === 'unverified') uncertain = true;
    }
    if (uncertain) return 'unverified';
    return attention || this.activity === 'attention' ? 'attention' : 'settled';
  }
  get blocked() {
    return this.inventoryUnverified || this.hasUnresolvedAttempts;
  }
  get hasUnresolvedAttempts() {
    return this.attempts.some(unresolved);
  }
  get supported() {
    return this.supports('work.submit');
  }
  supports(operation: WorkRequest['operation'], mode: string | null | undefined = this.runMode) {
    const cap = this.capability;
    return !this.closed && cap?.version === 1
      && (operation !== 'work.history' || cap.history_version === 2)
      && Array.isArray(cap.operations) && Array.isArray(cap.run_modes)
      && cap.operations.includes(operation)
      && (mode ? supportsRunMode(mode) && cap.run_modes.includes(mode)
        : runModes.some(mode => cap.run_modes.includes(mode)))
      && cap.origins?.length === 2 && ['api', 'terminal'].every(origin => cap.origins.includes(origin))
      && positive(cap.max_page_size) && cap.max_page_size <= 100;
  }
  get discoverySupported() {
    return this.supports('work.list') && !this.discoveryDisabled;
  }
  observe(session: string, state: string, snapshot?: FeatureSnapshot, runMode?: string) {
    if (this.closed) return;
    const identity = state !== 'disconnected' && snapshot && positive(snapshot.generation)
      ? { session, generation: snapshot.generation } : undefined;
    if (this.identity && (session !== this.identity.session
      || snapshot && snapshot.generation !== this.identity.generation)) { this.close(); return; }
    if (identity) this.identity = identity;
    this.snapshot = snapshot;
    if (runMode !== undefined) this.runMode = runMode;
    this.capability = state === 'ready' ? snapshot?.work ?? undefined : undefined;
    if (this.identity && snapshot?.generation === this.identity.generation)
      for (const result of snapshot.results) this.consume(result);
    for (const [slot, wait] of this.waiting) {
      const receipt = snapshot?.results.find(r => r.id === wait.id && r.feature === 'work' && r.operation === wait.request.operation);
      if (!receipt) continue;
      if (slot === 'delivery' || slot === 'query' && !this.writing) this.progress = copy(receipt);
      if (settled(receipt)) wait.finish(copy(receipt));
    }
    if (state === 'disconnected') this.close();
  }
  receive(payload: Record<string, unknown>) {
    if (!this.identity || !['created', 'updated'].includes(String(payload.change)) || !isWork(payload.work)) return;
    const delivery = this.waiting.get('delivery');
    if (payload.work.origin === 'api' && delivery && delivery.id === undefined) {
      this.deferredWork.push(payload.work);
      return;
    }
    this.upsert(payload.work);
  }
  private flushDeferred() {
    for (const work of this.deferredWork.splice(0)) this.upsert(work);
  }
  private consume(result: FeatureResult) {
    if (result.feature !== 'work' || !settled(result)) return;
    const request = this.requests.get(result.id);
    if (request?.operation === 'work.list') { this.consumePage(result, request); return; }
    if (request?.operation === 'work.observe') { this.consumeObservation(result, request.observation_id); return; }
    const original = result.operation === 'work.submit' ? result.id
      : request?.operation === 'work.status' ? request.submission_request_id : undefined;
    if (original === undefined) return;
    const attempt = this.attempts.find(a => a.submissionId === original && same(a.identity, this.identity));
    if (!attempt) return;
    if (same(this.seen.get(result.id), result)) return;
    this.seen.set(result.id, copy(result));
    if (result.operation === 'work.submit') attempt.submission = copy(result);
    else attempt.status = copy(result);
    if (result.operation === 'work.submit' && (result.state === 'not-sent' || rejectedBeforeWork(result))) {
      attempt.notSent = result.state === 'not-sent'; attempt.uncertain = false; return;
    }
    const reply = result.reply;
    if (result.phase !== 'completed' || !record(reply) || !isWork(reply.work, original!)) {
      if (!attempt.work?.terminal) attempt.uncertain = result.operation !== 'work.submit' || !rejectedBeforeWork(result);
      return;
    }
    const work = reply.work;
    if (result.operation === 'work.submit' && result.state === 'accepted' && reply.receipt !== 'dispatch_received') {
      attempt.uncertain = true; return;
    }
    this.upsert(work, attempt);
    if (request?.operation === 'work.status') { this.requests.delete(result.id); this.seen.delete(result.id); }
  }
  private consumePage(result: FeatureResult, request: Extract<WorkRequest, { operation: 'work.list' }>) {
    if (result.phase === 'completed') this.requests.delete(result.id);
    const reply = result.reply;
    if (result.state !== 'accepted' || result.phase !== 'completed' || !isPage(reply, request.after_event_id, request.limit)) {
      this.discoveryFailed = true;
      if (['WORK_CURSOR_AHEAD', 'UNSUPPORTED_FEATURE', 'UNSUPPORTED_OPERATION', 'UNKNOWN_OPERATION'].includes(result.code ?? ''))
        this.discoveryDisabled = true;
      return;
    }
    if (request.after_event_id !== this.afterEventId) return;
    // Use the first page watermark across later pages and subscription refreshes.
    this.initialInventoryEnd ??= reply.latest_event_id;
    for (const work of reply.works) if (isWork(work))
      this.upsert(work, undefined, work.event_id > this.initialInventoryEnd ? 'inventory' : 'baseline');
    this.afterEventId = reply.next_after_event_id;
    this.more = reply.has_more; this.discoveryFailed = false;
  }
  private consumeObservation(result: FeatureResult, key: string) {
    if (result.phase === 'completed') this.requests.delete(result.id);
    const attempt = this.attempts.find(a => a.observationId === key && same(a.identity, this.identity));
    if (!attempt) return;
    attempt.status = copy(result);
    const reply = result.reply;
    if (result.state !== 'accepted' || result.phase !== 'completed' || !record(reply)
      || !isWork(reply.work) || reply.work.observation_id !== key) {
      if (!attempt.work?.terminal) attempt.uncertain = true;
      return;
    }
    this.upsert(reply.work, attempt);
  }
  private upsert(observation: WorkObservation, attempt?: WorkAttempt, source: WorkSource = 'live') {
    const live = source !== 'baseline';
    const key = observation.observation_id;
    const work = copy(observation);
    attempt ??= this.attempts.find(a => same(a.identity, this.identity) && (a.observationId === key
      || work.origin === 'api' && a.submissionId === work.submission_request_id));
    if (!attempt) {
      attempt = { identity: copy(this.identity!), observationId: key, uncertain: false, notSent: false,
        submissionId: work.submission_request_id ?? undefined };
      this.attempts.push(attempt);
    }
    const previous = attempt.work;
    if (previous && work.event_id < previous.event_id) return;
    if (attempt.scopedDestination && (work.run_mode !== 'direct-run'
      || work.execution_id && work.execution_id !== attempt.scopedDestination.exec_run_id)) {
      attempt.uncertain = true;
      return;
    }
    const bindingSubagent = previous?.run_mode === work.run_mode
      && bindsSubagent(provisionalSubagentInvocation(previous), work);
    if (previous && (previous.run_mode !== work.run_mode || previous.observation_id !== key)) return;
    if (previous?.discussion) {
      const next = work.discussion, prior = previous.discussion;
      if (!next || !same(prior.target, next.target) || prior.domain !== next.domain || prior.concept_id !== next.concept_id
        || prior.operation !== next.operation || prior.state !== 'pending' && !same(prior, next)) return;
      if (previous.terminal && (previous.state !== work.state || !work.terminal
        || previous.outcome !== work.outcome || previous.execution_id !== work.execution_id
        || !same(previous.result, work.result))) return;
    }
    if (previous && !same(work.presentation_disposition, previous.presentation_disposition)) {
      const { event_id, presentation_disposition, ...outcome } = work;
      const { event_id: priorEvent, presentation_disposition: priorPresentation, ...priorOutcome } = previous;
      if (same(outcome, priorOutcome)) {
        attempt.work = work;
        return;
      }
    }
    if (previous && (previous.started_event_id > 0 && work.started_event_id !== previous.started_event_id
      || previous.admission === 'admitted' && work.admission !== 'admitted' || work.owner_revision < previous.owner_revision
      || previous.work_id && !same(previous.work_id, work.work_id) && !bindingSubagent
      || previous.work_id?.kind === 'issue_input' && work.owner_revision !== previous.owner_revision
      || isInputDelivery(previous) && previous.terminal && previous.state !== work.state
      || work.event_id === previous.event_id && !same(work, previous))) {
      this.confirmedStarts.delete(attempt); attempt.uncertain = true; return;
    }
    if (previous && same(work, previous) && !attempt.uncertain) return;
    attempt.observationId = key; attempt.work = work; attempt.notSent = false;
    if (work.event_id !== previous?.event_id) {
      if (live) this.liveObservations.add(attempt);
      else this.liveObservations.delete(attempt);
    }
    // A verified start remains evidence even when its completion outcome is unknown.
    if (work.started_event_id > 0) this.confirmedStarts.add(attempt);
    else this.confirmedStarts.delete(attempt);
    attempt.uncertain = work.outcome === 'unknown' || work.admission === 'unknown';
    if (!isInputAttempt(attempt) && work.terminal && !attempt.notified
      && !(work.run_mode === 'issue-run' && work.outcome === 'incomplete'
        && this.notifiedCompletions.has(workKey(attempt, work)))
      && ['failed', 'interrupted', 'incomplete', 'rejected'].includes(work.outcome)) {
      attempt.notified = true;
      this.unread ||= !this.viewed && this.isPresented(attempt);
    }
    if (work.event_id !== previous?.event_id && this.isPresented(attempt)) {
      // Only an observation from this PTY and authenticated generation can
      // turn an initial inventory entry into a missed transition.
      const { session, generation } = attempt.identity;
      const slot = 'pendingWork:' + JSON.stringify([session, generation, key]);
      const pending = retained<{ id?: string; event: number; start: number }>(slot);
      const missed = source === 'baseline' && pending && work.event_id > pending.event
        && (!pending.start || pending.start === work.started_event_id)
        && (!pending.id || pending.id === workKey(attempt, work));
      // A first page can race a live update. Reconcile only newer evidence for
      // the same observation, including another stop while one is still active.
      const trackedStop = source === 'baseline' && work.outcome === 'interrupted'
        && work.interruption_event_id !== undefined && (previous || missed);
      if (trackedStop) attempt.historicalInterruption = Math.max(previous?.event_id ?? 0, missed ? pending.event : 0);
      const completion = this.classifyCompletion(attempt, work, previous, missed ? 'inventory' : source);
      // The initial inventory can race a submission or a live Resume.
      const trackedPreparation = (attempt.instruction || previous?.admission === 'admitted')
        && (taskPreparationFailed(work) || previous && taskPreparationFailed(previous));
      if (live || missed || completion || trackedPreparation || trackedStop) this.observationApplied?.(attempt, completion);
      else attempt.historicalInterruption = work.event_id;
      if (!work.terminal && !publishedRevision(work) && work.admission === 'admitted'
        && (work.outcome === 'pending' || work.outcome === 'interrupted' && work.interruption_event_id !== undefined)) {
        void checkpoint(slot, { id: work.work_id && work.started_event_id ? workKey(attempt, work) : undefined,
          event: work.event_id, start: work.started_event_id });
      } else if ((work.terminal || publishedRevision(work)) && pending) void checkpoint(slot, undefined);
    }
    this.changed();
  }
  private classifyCompletion(attempt: WorkAttempt, work: WorkObservation, previous: WorkObservation | undefined,
    source: WorkSource): WorkCompletion | undefined {
    if (work.run_mode === 'language-run') return;
    // Surveyor and Artist turns belong to one inspection, including retries.
    if (work.run_mode === 'art-run' && work.work_id?.role_id !== 'design_advisor') return;
    const revision = publishedRevision(work);
    const partial = work.run_mode === 'issue-run' && work.owner === 'issue_lifecycle'
      && work.admission === 'admitted' && work.work_id?.kind === 'issue'
      && work.terminal && work.state === 'incomplete' && work.outcome === 'incomplete';
    if (work.run_mode === 'task-run' ? !revision : attempt.uncertain || !(partial || successfulWork(work))) return;

    const workId = workKey(attempt, work);
    // The first page can already include a result newer than the pending event we received.
    const tracked = previous && !previous.terminal && previous.admission === 'admitted'
      && (partial || previous.outcome === 'pending') && previous.work_id && same(previous.work_id, work.work_id);
    if (source === 'baseline' && !tracked && !attempt.instruction) {
      this.notifiedCompletions.add(workId);
      if (!partial) attempt.completion = 'WORK_SUCCESS_HISTORICAL';
      return;
    }
    if (partial) return this.recordCompletion(workId) ? { workId, partial } : undefined;
    if (!this.recordCompletion(workId)) {
      attempt.completion = 'WORK_SUCCESS_DUPLICATE';
      return;
    }
    attempt.completion = source === 'live' ? 'WORK_SUCCESS_LIVE' : 'WORK_SUCCESS_RECONCILED';
    return revision === undefined ? { workId } : { workId, revision };
  }

  observeCompletion(workId: string) {
    if (!this.recordCompletion(workId)) return false;
    this.changed();
    return true;
  }

  private recordCompletion(workId: string) {
    if (this.notifiedCompletions.has(workId)) return false;
    this.notifiedCompletions.add(workId);
    this.unread ||= !this.viewed;
    return true;
  }

  private request(request: WorkRequest, attempt?: WorkAttempt, attachmentLease?: symbol, ticket?: string): Promise<FeatureResult> {
    const identity = this.transport.identity();
    const mode = request.operation === 'work.submit' && this.runMode !== 'design-run' && this.runMode !== 'art-run' && this.runMode !== 'language-run' ? null
      : request.operation === 'work.history' ? request.page.run_mode : this.runMode;
    const slot = request.operation === 'work.submit' ? 'delivery' : request.operation === 'work.history' ? 'history' : 'query';
    if (!this.supports(request.operation, mode) || !identity || !same(identity, this.identity)
      || !this.transport.available(request.operation, attachmentLease) || this.waiting.has(slot)
      || request.operation === 'work.list' && !this.discoverySupported)
      throw new HubError(msg('work.unavailable'));
    return new Promise(resolve => {
      const unknown = (id = wait.id ?? 0): FeatureResult => ({ id, feature: 'work', operation: request.operation,
        state: 'outcome-unknown', admission: 'unconfirmed', code: 'WORK_RECEIPT_UNAVAILABLE' });
      const finish = (result: FeatureResult) => {
        if (this.waiting.get(slot) !== wait) return;
        clearTimeout(wait.timer);
        this.waiting.delete(slot);
        if (slot === 'history') { resolve(result); return; }
        if (slot === 'delivery' || !this.writing) this.progress = result;
        this.consume(result);
        if (slot === 'delivery') this.flushDeferred();
        this.changed();
        resolve(result);
      };
      const wait: { id?: number; request: WorkRequest; finish: typeof finish; timer: ReturnType<typeof setTimeout> } =
        { request, finish, timer: setTimeout(() => finish(unknown()), deliveryTimeoutMs) };
      this.waiting.set(slot, wait);
      if (slot !== 'history') {
        if (slot === 'delivery' || !this.writing) this.progress = { ...unknown(), state: 'sending' };
        this.changed();
      }
      void this.transport.submit(identity.session, request, ticket).then(admission => {
        if (this.waiting.get(slot) !== wait) return;
        if (admission.state !== 'submitted') {
          finish({ ...unknown(), state: admission.state, admission: admission.state === 'not-sent' ? 'not-sent' : 'unconfirmed', code: admission.detail });
          return;
        }
        if (request.operation === 'work.submit') {
          attempt!.submissionId = admission.id;
          attempt!.notSent = false;
        }
        wait.id = admission.id;
        if (!same(identity, this.transport.identity()) || admission.generation !== identity.generation) {
          finish(unknown(admission.id)); return;
        }
        if (slot === 'query') this.requests.set(admission.id, copy(request));
        if (slot === 'delivery') this.flushDeferred();
        // A snapshot can arrive before the native admission promise resolves.
        this.observe(identity.session, 'ready', this.snapshot);
      }, reason => finish({ ...unknown(), code: transportDetail(request.operation, reason) }));
    });
  }
  async submit(instruction: string, attachmentLease?: symbol, ticket?: string, checkpoint?: string,
    ids: string[] = [], scoped_destination?: ScopedDestination) {
    if ((this.runMode === 'language-run') !== !!checkpoint) throw new HubError(msg('work.unavailable'));
    const identity = this.transport.identity();
    if (!identity) throw new HubError(msg('work.unavailable'));
    const parent = this.current?.work;
    const issueFollowup = this.runMode === 'issue-run' && parent?.work_id?.kind === 'issue' && !parent.terminal;
    const referenceIds = scoped_destination || explicitReferences(this.runMode) ? [...ids] : undefined;
    const attempt: WorkAttempt = { identity: copy(identity), instruction, issueFollowup, uncertain: false, notSent: true,
      scopedDestination: scoped_destination, referenceIds };
    this.attempts.push(attempt);
    try {
      const result = await this.request({ operation: 'work.submit', api_version: 1, instruction,
        ...(scoped_destination && { scoped_destination }),
        ...(referenceIds && { reference_ids: referenceIds }),
        ...(checkpoint && { checkpoint }) }, attempt, attachmentLease, ticket);
      attempt.submission = copy(result);
      if (result.state === 'not-sent') { attempt.notSent = true; return attempt; }
      attempt.notSent = false;
      if (rejectedBeforeWork(result)) return attempt;
      if (!attempt.submissionId || !attempt.work) attempt.uncertain = true;
      this.pendingDelivery.set(attempt, this.coverage && !attempt.uncertain ? this.coverageRevision : undefined);
      this.changed();
      return attempt;
    } catch (reason) {
      if (attempt.submissionId || !attempt.notSent) attempt.uncertain = true;
      throw reason;
    }
  }
  async refreshStatus() {
    const attempt = this.current;
    if (attempt) await this.refresh(attempt, this.refreshRequest(attempt));
  }
  get refreshSupported() {
    return !!this.refreshRequest(this.current);
  }
  private refreshRequest(attempt?: WorkAttempt): WorkRequest | undefined {
    if (!attempt || attempt.notSent || this.closed
      || attempt.work?.terminal && attempt.work.discussion?.state !== 'pending'
        && !(isInputDelivery(attempt.work) && this.delivery(attempt) === 'unknown')) return;
    if (!same(attempt.identity, this.transport.identity()) || !same(attempt.identity, this.identity)) return;
    if (this.supports('work.observe') && attempt.observationId)
      return { operation: 'work.observe', api_version: 1, observation_id: attempt.observationId };
    if (this.supports('work.status') && attempt.submissionId)
      return { operation: 'work.status', api_version: 1, submission_request_id: attempt.submissionId };
  }
  syncSubmission() {
    for (const [attempt, checked] of this.pendingDelivery) {
      const state = this.delivery(attempt);
      const pendingDiscussion = attempt.work?.discussion?.state === 'pending' && this.capability?.product_discussion;
      if (state === 'rejected' || state === 'delivered' && !pendingDiscussion) {
        this.pendingDelivery.delete(attempt);
        continue;
      }
      if (checked === this.coverageRevision || this.busy || this.refreshing) continue;
      const request = this.refreshRequest(attempt);
      if (!request || !this.transport.available(request.operation)) continue;
      this.pendingDelivery.set(attempt, this.coverageRevision);
      return this.refresh(attempt, request);
    }
  }
  private refresh(attempt: WorkAttempt, request?: WorkRequest) {
    if (!request) return;
    if (this.refreshing) return this.refreshing.attempt === attempt ? this.refreshing.result : undefined;
    if (this.busy) return;
    const result = this.request(request).finally(() => {
      this.refreshing = undefined;
      this.changed();
    });
    this.refreshing = { attempt, result };
    return result;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.capability = undefined;
    for (const wait of this.waiting.values()) wait.finish({ id: wait.id ?? 0, feature: 'work', operation: wait.request.operation,
      state: 'outcome-unknown', admission: 'unconfirmed', code: 'WORK_CONTROL_UNAVAILABLE' });
    for (const attempt of this.attempts) {
      if (!attempt.notSent && !rejectedBeforeWork(attempt.submission) && !attempt.work?.terminal)
        attempt.uncertain = true;
    }
    this.changed();
  }
}
