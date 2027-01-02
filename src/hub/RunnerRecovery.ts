import { copy, record, same, type DetachSelection, type FeatureAdmission, type FeatureResult, type FeatureSnapshot } from './runnerConfigContract';
import { msg, type HubText } from './i18n';
import { presentHistory, replayStatus, type ReplayOptions, type HistoryStatus } from './runnerHistoryFeedback';
import type { RunnerStatusNotifications, StatusIncident } from './RunnerStatusNotifications';
import { matchesDetachedSettlement, type Candidate, type ExportSelection, type Target } from './workloadManagement';

const connectedModes = ['pure-direct-run', 'direct-run', 'task-run', 'issue-run',
  'subagent-run', 'language-run', 'design-run', 'art-run'] as const;
export type ConnectedRunMode = typeof connectedModes[number];
const isConnectedMode = (value: unknown): value is ConnectedRunMode =>
  connectedModes.some(mode => mode === value);
// Language is a mode without a family. Its reference addresses the connected Advisor allocation.
const familyFor = (mode: ConnectedRunMode) => mode === 'pure-direct-run' ? 'direct-run'
  : mode === 'language-run' ? 'subagent-run' : mode;
const modeOwns = (mode: ConnectedRunMode, reference: RecoveryReference) => familyFor(mode) === reference.family
  && (mode !== 'language-run' || 'role_id' in reference && reference.role_id === 'language_advisor');
// Earlier Runners keep these modes outside connected recovery. Only an advertised mode is observed or restored into.
const specialistModes: readonly string[] = ['subagent-run', 'language-run', 'design-run', 'art-run'];
const unsupportedMode = 'RECOVERY_MODE_UNSUPPORTED';
const continuationCode = 'DIRECT_CONTINUATION_UNVERIFIED';
const evidenceChangedCode = 'RECOVERY_EVIDENCE_CHANGED';
type ObservationNotice = { code: typeof continuationCode | typeof evidenceChangedCode;
  mode: ConnectedRunMode | null; target?: string; recheck: 'waiting' | 'due' | 'used' };

function obsoleteObservation(incident: StatusIncident, code: ObservationNotice['code']) {
  const { text } = incident;
  if (incident.kind !== 'recovery' || incident.recoveryTarget !== undefined
    || typeof text === 'string' || text.key !== 'lifecycle.recovery') return false;
  const cause = text.values?.cause;
  return text.values?.code === code && typeof cause === 'object'
    && cause.key === 'lifecycle.recoveryOutcome.unverified';
}

export type RecoveryReference = { version: 1; family: 'direct-run'; session_id: string; generation_id: string;
  thread_id: string; resume_id: string; source_exec_run_id: string }
  | { version: 1; family: 'task-run'; repository_namespace: string; task_number: string; task_workload_id: string }
  | { version: 1; family: 'issue-run'; issue_run_id: string; created_by_runner_session_id: string; creation_provenance_digest: string }
  | { version: 1; family: 'subagent-run'; role_id: string; workload_name: string; subagent_run_id: string;
    original_session_id: string }
  | ProductReference;
export type ProductReference = { version: 1; family: 'design-run' | 'art-run'; run_id: string; digest: string };
// Specialist lifecycles describe a retained conversation, not execution of its Work.
export type WorkReference = Exclude<RecoveryReference, { family: 'subagent-run' | 'design-run' | 'art-run' }>;
export function workReference(reference?: RecoveryReference): WorkReference | undefined {
  if (reference?.family === 'direct-run' || reference?.family === 'task-run' || reference?.family === 'issue-run')
    return reference;
}
const isProduct = (reference?: RecoveryReference): reference is ProductReference =>
  reference?.family === 'design-run' || reference?.family === 'art-run';
// Continuing a Product conversation replaces its checkpoint digest under the same run ID.
const sameWorkload = (left?: RecoveryReference, right?: RecoveryReference) =>
  isProduct(left) && isProduct(right) ? left.family === right.family && left.run_id === right.run_id : same(left, right);
const connectedDispositions = ['completed', 'discarded', 'suspended', 'incomplete', 'in_use'] as const;
type ConnectedLifecycle<Reference = RecoveryReference> = Readonly<{
  reference: Readonly<Reference>;
  disposition: typeof connectedDispositions[number];
  idleConversation?: boolean;
  terminal: boolean;
  eligibility: 'eligible' | 'ineligible';
}>;
const eligibleForAdoption = (lifecycle?: ConnectedLifecycle) =>
  lifecycle?.eligibility === 'eligible'
  // recovery.current reports only the specialist conversation bound to this Runner, which holds its own claim.
  && (lifecycle.disposition !== 'in_use' || !workReference(lifecycle.reference));
export const recoveryOutcomes = ['recovered', 'absent', 'blocked', 'identity_conflict', 'interaction_required', 'unverified', 'partial'] as const;
export type RecoveryOutcome = typeof recoveryOutcomes[number];
export type RecoveryRecord = { reference?: RecoveryReference; runMode?: ConnectedRunMode;
  state: 'eligible' | 'attempting' | RecoveryOutcome; code?: string };
// The Language owner restores its plan by Product. The Advisor reference alone cannot continue that plan.
export const recoveryTarget = (record?: RecoveryRecord) =>
  record?.runMode === 'language-run' ? undefined : record?.reference;
// Runner asks the user to confirm every Product recovery. An automatic start restores the Product selection instead
// unless an explicit recovery is still unresolved.
export function automaticRecovery(record?: RecoveryRecord): RecoveryRecord | undefined {
  if (record?.state !== 'eligible' || !isProduct(record.reference)) return record;
  const { reference: _confirmed, ...context } = record;
  return context;
}
type WorkloadReference = Exclude<WorkReference, { family: 'direct-run' }>;
export type DetachedRecovery = Readonly<{ reference: WorkloadReference; state: 'detaching' | 'detached' | 'recovering'; project?: Target }>;
type ReleaseOutcome = 'detached' | 'rejected' | 'unknown';
type ReleaseReceipt = (results: readonly FeatureResult[]) => ReleaseOutcome | undefined;

export function detachedRecovery(value: unknown): DetachedRecovery | undefined {
  const reference = record(value) && isRecoveryReference(value.reference) ? workReference(value.reference) : undefined;
  if (record(value) && reference && reference.family !== 'direct-run'
    && (value.state === 'detaching' || value.state === 'detached' || value.state === 'recovering'))
    return { reference: copy(reference), state: value.state,
      ...(reference.family === 'task-run' && record(value.project)
        && typeof value.project.project === 'string' && value.project.project.trim()
        && (value.project.owner === 'Project'
          || value.project.owner === 'Workspace' && value.project.project === 'agent-workspace')
        ? { project: { owner: value.project.owner, project: value.project.project } } : {}) };
}
export type RecoveryCapability = { version: 1; operations: string[]; lifecycle_version?: number | null;
  replay_history?: boolean; direct_turn_id?: boolean;
  connected_version?: number | null; eligibility_version?: number | null;
  connected_run_modes?: string[] | null; families?: string[] };
export type RecoveryRequest = { operation: 'recovery.reference'; api_version: 1; observation_id: string }
  | { operation: 'recovery.current'; api_version: 1 }
  | ReplayOptions & { operation: 'recovery.adopt'; api_version: 1; reference: WorkloadReference;
    project: Target; connection_generation: number }
  | { operation: 'recovery.adopt'; api_version: 1; reference: ProductReference }
  | { operation: 'recovery.observe'; api_version: 1; reference: RecoveryReference }
  | ReplayOptions & { operation: 'recovery.recover'; api_version: 1; reference: RecoveryReference; connection_generation?: number };
const fields = {
  'direct-run': ['session_id', 'generation_id', 'thread_id', 'resume_id', 'source_exec_run_id'],
  'task-run': ['repository_namespace', 'task_number', 'task_workload_id'],
  'issue-run': ['issue_run_id', 'created_by_runner_session_id', 'creation_provenance_digest'],
  'subagent-run': ['role_id', 'workload_name', 'subagent_run_id', 'original_session_id'],
  'design-run': ['run_id', 'digest'],
  'art-run': ['run_id', 'digest'],
};
function referenceKey(reference?: RecoveryReference): string | undefined {
  if (!reference) return;
  if (isProduct(reference)) return [reference.family, reference.run_id].join(':');
  const values = reference as unknown as Record<string, string>;
  return [reference.family, ...fields[reference.family].map(field => values[field])].join(':');
}
export function isRecoveryReference(v: unknown): v is RecoveryReference {
  if (!record(v) || v.version !== 1 || !Object.hasOwn(fields, String(v.family))) return false;
  const keys = fields[v.family as keyof typeof fields];
  return Object.keys(v).length === keys.length + 2 && keys.every(key => {
    const s = v[key];
    if (['thread_id', 'resume_id'].includes(key) && s === '') return true;
    return typeof s === 'string' && /^[a-z0-9][a-z0-9_.-]{0,254}$/i.test(s) && !s.endsWith('.')
      && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s);
  }) && (v.family !== 'direct-run' || !!v.thread_id || !!v.resume_id)
    && (!('digest' in v) || /^[a-f0-9]{32}$/.test(String(v.run_id)) && /^[a-f0-9]{64}$/.test(String(v.digest)));
}
export function recoveryRecord(v: unknown): RecoveryRecord | undefined {
  if (!record(v) || !['eligible', 'attempting', ...recoveryOutcomes].includes(String(v.state))
    || v.reference !== undefined && !isRecoveryReference(v.reference)
    || ['eligible', 'attempting'].includes(String(v.state)) && !v.reference && !isConnectedMode(v.runMode)
    || v.code !== undefined && (typeof v.code !== 'string' || !/^[A-Z0-9_]{0,100}$/.test(v.code))) return;
  return { state: v.state as RecoveryRecord['state'],
    ...(v.reference ? { reference: copy(v.reference as RecoveryReference) } : {}),
    ...(isConnectedMode(v.runMode) && (!v.reference || modeOwns(v.runMode, v.reference as RecoveryReference))
      ? { runMode: v.runMode } : {}),
    ...(v.code ? { code: v.code as string } : {}) };
}
interface RecoveryTransport {
  submit(request: RecoveryRequest): Promise<FeatureAdmission>;
  completionMs: number;
  matchesAdmittedWork?(mode: ConnectedRunMode, reference: RecoveryReference): boolean;
  refreshProduct?(reference: ProductReference): Promise<ProductReference | undefined>;
}
const recoveryMessages = {
  absent: 'lifecycle.recoveryOutcome.absent',
  blocked: 'lifecycle.recoveryOutcome.blocked',
  identity_conflict: 'lifecycle.recoveryOutcome.identity_conflict',
  interaction_required: 'lifecycle.recoveryOutcome.interaction_required',
  unverified: 'lifecycle.recoveryOutcome.unverified',
  partial: 'lifecycle.recoveryOutcome.partial',
} as const satisfies Record<Exclude<RecoveryOutcome, 'recovered'>, string>;

function recoveryDiagnostics(result?: FeatureResult) {
  const reply = record(result?.reply) ? result.reply : {};
  return [...new Set([result?.decodeError, ...result?.diagnostics ?? [], reply.message,
    reply.actual_result, reply.recommended_next_action].filter(line => typeof line === 'string' && line))].join('\n');
}

export function recoveryDetail(failure: RunnerRecovery['failure']): HubText | undefined {
  if (!failure) return;
  const cause = failure.code === 'RECOVERY_DISCOVERY_INCOMPLETE' ? 'lifecycle.recoveryDiscoveryIncomplete'
    : failure.code === 'RECOVERY_IN_USE' ? 'lifecycle.recoveryInUse' : recoveryMessages[failure.outcome];
  const code = failure.detail ? [failure.code, failure.detail].join('\n') : failure.code;
  return msg('lifecycle.recovery', {
    cause: msg(cause),
    code: failure.evidenceCode ? msg('lifecycle.recoveryEvidence', {
      code, evidence: failure.evidenceCode,
    }) : code,
  });
}

export class RunnerRecovery {
  saved?: RecoveryRecord;
  private detached?: DetachedRecovery;
  get lastDetached() { return this.detached; }
  private explicitOperation?: object;
  private lateReceipt?: (snapshot: FeatureSnapshot) => void;
  get awaitingReceipt() { return !!this.lateReceipt && !this.adoptionUnresolved; }
  private lastInspection?: { reference: RecoveryReference; result: ReturnType<RunnerRecovery['readExact']> };
  outcome?: RecoveryOutcome | 'waiting' | 'recovering';
  private pending: boolean;
  private restoring = false;
  private closed = false;
  private epoch = 0;
  private snapshot?: FeatureSnapshot;
  private currentMode?: string;
  private capturing?: Promise<void>;
  private verifiedContext?: RecoveryRecord;
  private verifiedLifecycle?: ConnectedLifecycle;
  private verifiedProduct?: ReturnType<RunnerRecovery['connectedResult']>['product'];
  private revision = 0;
  private dirty = true;
  private deferred?: Record<string, unknown>;
  private unmatchedConnected?: ReturnType<RunnerRecovery['connectedResult']>;
  private protectRetainedReference = false;
  code?: string;
  failure?: Readonly<{ outcome: Exclude<RecoveryOutcome, 'recovered'>; code: string; evidenceCode?: string; detail?: string }>;
  private restorationFailed = false;
  restorationResult?: 'recovered' | NonNullable<RunnerRecovery['failure']>;
  readonly retiredTargets = new Set<string>();
  private failureTarget?: string;
  private migratedFailure?: RunnerRecovery['failure'];
  private migratedIncident?: string;
  private failureIncident?: string;
  private startupTarget?: string;
  private startupEligible = false;
  restorationRetired = false;
  get restoredTargetReplaced() {
    return !this.startupTarget || this.startupTarget !== referenceKey(this.saved?.reference);
  }
  private replay?: { reference: RecoveryReference; status: HistoryStatus; target: string; reason?: string; presented?: boolean };
  pageReplay?: (reference: RecoveryReference, existing?: boolean) => { intact?: boolean; turn?: string; unscoped?: boolean };

  replayOptions(reference: RecoveryReference, cap?: RecoveryCapability | null, existing = false): ReplayOptions {
    this.replay = undefined;
    // Specialist adoption has no history replay contract.
    if (!workReference(reference)) return {};
    const retained = this.pageReplay?.(reference, existing);
    if (cap?.replay_history !== true) return {};
    if (retained?.intact || retained?.unscoped) return { replay_history: false };
    if (retained?.turn) return cap.direct_turn_id === true
      ? { replay_history: true, direct_turn_id: retained.turn } : { replay_history: false };
    return { replay_history: true };
  }
  get history() { return this.replay?.status; }
  get replayReference() { return this.replay?.reference; }

  replayReceipt(reference: RecoveryReference, options: ReplayOptions, value: unknown) {
    if (!workReference(reference)) return;
    this.replay = { reference, status: replayStatus(reference, options, value),
      reason: record(value) && typeof value.reason === 'string' ? value.reason : undefined,
      target: referenceKey(reference) + ':' + (options.direct_turn_id ?? '') };
  }

  private observationNotice?: ObservationNotice;
  private notifications?: RunnerStatusNotifications;

  private resolve(reference: RecoveryReference, ...kinds: NonNullable<StatusIncident['uncertainty']>[]) {
    const target = referenceKey(reference);
    this.notifications?.reconcilePresentation(entry => !!entry.uncertainty
      && kinds.includes(entry.uncertainty) && entry.workloadTarget === target);
  }

  reportDetach(intent: DetachedRecovery, text: HubText) {
    if (intent !== this.detached || intent.state !== 'detaching') return;
    this.notifications?.publish(intent, { tone: 'warning', text, uncertainty: 'detach', workloadTarget: referenceKey(intent.reference) });
    this.changed();
  }

  presentNotices(notifications: RunnerStatusNotifications, connected: boolean, executingMode?: string) {
    this.notifications = notifications;
    const pending = this.observationNotice;
    const captured = this.contextReconciled;
    notifications.reconcilePresentation(incident =>
      (this.connectedRunMode === 'pure-direct-run' || pending?.code === continuationCode)
        && obsoleteObservation(incident, continuationCode)
      || (captured || pending?.code === evidenceChangedCode) && obsoleteObservation(incident, evidenceChangedCode));
    const checking = pending?.code === evidenceChangedCode && (pending.recheck === 'waiting' || !!this.capturing);
    const executing = executingMode && (pending?.mode === null || pending?.mode === executingMode);
    if (pending && connected && !executing && !checking) {
      notifications.publish(pending, {
        text: msg(pending.code === continuationCode ? 'lifecycle.continuationUnverified'
          : 'lifecycle.recoveryEvidenceUnverified', { code: pending.code }), tone: 'warning',
      }, true, () => pending !== this.observationNotice);
    } else if (pending) notifications.remove(pending);
    const detail = recoveryDetail(this.failure);
    if (this.failure && detail && (connected || this.failure === this.migratedFailure)) {
      const target = this.failureTarget;
      const prior = target && this.failure === this.migratedFailure
        ? notifications.entries.reverse().find(entry => entry.recoveryTarget === target
          && (entry.uncertainty === 'adoption' || same(entry.text, detail))) : undefined;
      const uncertain = this.failure.code !== 'RECOVERY_SAVE_FAILED'
        && (this.failure.outcome === 'partial' || this.failure.outcome === 'unverified');
      const workloadTarget = target ?? referenceKey(this.saved?.reference) ?? 'no-reference';
      const notice = {
        tone: uncertain ? 'warning' : 'error', kind: 'recovery', recoveryTarget: target, text: detail,
        ...(uncertain ? { uncertainty: target ? 'adoption' as const : 'current' as const, workloadTarget } : {}),
      } as const;
      const migrated = this.migratedFailure;
      const refinable = target && this.restorationResult === this.failure
        && migrated?.code === this.failure.code && migrated.outcome === this.failure.outcome
        && notifications.entries.some(entry => entry.id === this.migratedIncident && entry.recoveryTarget === target);
      if (!prior && refinable && this.migratedIncident) {
        notifications.update(this.migratedIncident, notice);
        this.failureIncident = this.migratedIncident;
      } else {
        this.failureIncident = prior?.id ?? notifications.publish(this.failure, notice);
        if (this.failure === migrated) {
          this.migratedIncident = this.failureIncident;
          if (prior && !prior.uncertainty && same(prior.text, detail)) notifications.update(prior.id, notice);
        }
      }
    }
    const history = this.replay;
    if (history && !history.presented) {
      history.presented = true;
      presentHistory(notifications, history, history.status, history.target);
    }
  }

  retire(incident: StatusIncident, save: () => boolean): boolean {
    const target = incident.recoveryTarget;
    const prior = this.saved;
    const historical = this.failureTarget === target && !!this.failure && !!this.failureIncident
      && this.failureIncident !== incident.id;
    const matches = !historical && !!target && !!prior && (referenceKey(prior.reference) === target
      || target === 'no-reference' && incident.id === this.failureIncident && !prior.reference && prior.state !== 'eligible');
    const current = matches && (prior?.state === 'eligible' && !this.protectRetainedReference
      || this.startupEligible && this.busy && !this.failure && this.startupTarget === target);
    const retireReference = !historical && target && target !== 'no-reference' && !current;
    const alreadyRetired = retireReference && this.retiredTargets.has(target);
    if (retireReference) this.retiredTargets.add(target);
    if (matches && !current) this.saved = undefined;
    if (!save()) {
      this.saved = prior;
      if (retireReference && !alreadyRetired) this.retiredTargets.delete(target);
      return false;
    }
    if (matches && !current) {
      this.epoch++;
      this.waiting?.finish();
      this.capturing = undefined;
      this.pending = this.restoring = this.protectRetainedReference = false;
      this.outcome = undefined;
      this.deferred = this.unmatchedConnected = undefined;
    }
    if (retireReference && this.startupTarget === target) {
      this.startupTarget = undefined;
      this.restorationRetired = true;
    }
    if (this.failureIncident === incident.id) {
      this.failure = this.migratedFailure = this.code = this.failureTarget = undefined;
      if (this.restorationResult !== 'recovered') this.restorationResult = undefined;
      this.restorationFailed = false;
    }
    return true;
  }

  private waiting?: { id?: number; generation: number; operation: RecoveryRequest['operation'];
    finish: (r?: FeatureResult) => void; timer: ReturnType<typeof setTimeout> };

  constructor(saved: RecoveryRecord | undefined, restore: boolean, private transport: RecoveryTransport,
    private changed: () => boolean | void) {
    this.pending = false;
    this.restore(saved, restore);
  }
  get explicitBusy() { return !!this.explicitOperation; }
  get busy() { return this.pending || this.restoring || this.explicitBusy; }
  get adoptionUnresolved() {
    return !this.contextReconciled && !!this.saved?.reference
      && (this.saved.state === 'attempting' || this.saved.state === 'partial');
  }
  get connectedReference() {
    const reference = workReference(this.verifiedContext?.reference);
    return !this.dirty && same(reference, this.saved?.reference) ? reference : undefined;
  }
  /** The Product workload Runner last verified on this connection. Each verification supplies a new object. */
  get connectedProduct() { return this.dirty ? undefined : this.verifiedProduct; }
  get connectedRunMode() {
    return this.connectedReference ? this.verifiedContext?.runMode : undefined;
  }
  get connectedLifecycle(): ConnectedLifecycle<WorkReference> | undefined {
    const lifecycle = this.verifiedLifecycle, reference = this.connectedReference;
    return lifecycle && reference && same(lifecycle.reference, reference) ? { ...lifecycle, reference } : undefined;
  }
  get contextReconciled() {
    return !this.dirty && !this.protectRetainedReference
      && !!this.verifiedContext && same(this.verifiedContext, this.saved);
  }
  restore(saved: RecoveryRecord | undefined, restore: boolean, retired: readonly string[] = [], detached?: DetachedRecovery) {
    this.close();
    this.closed = false;
    this.retiredTargets.clear();
    for (const key of retired) this.retiredTargets.add(key);
    if (saved && this.retiredTargets.has(referenceKey(saved.reference) ?? '')) saved = undefined;
    this.saved = saved && copy(saved);
    this.detached = detached && copy(detached);
    this.startupTarget = referenceKey(saved?.reference);
    this.startupEligible = saved?.state === 'eligible';
    this.restorationRetired = false;
    this.pending = restore && !!recoveryTarget(saved) && !same(saved?.reference, detached?.reference);
    this.outcome = this.pending ? 'waiting' : undefined;
    this.code = this.replay = undefined;
    this.protectRetainedReference = false;
    this.failure = undefined;
    this.restorationFailed = false;
    this.restorationResult = undefined;
    this.currentMode = undefined;
    this.failureTarget = undefined;
    this.migratedFailure = undefined;
    this.migratedIncident = this.failureIncident = undefined;
    const failed = recoveryOutcomes.find(outcome => outcome !== 'recovered' && outcome === saved?.state);
    if (failed && failed !== 'recovered' && saved?.code) {
      this.failureTarget = referenceKey(saved.reference) ?? 'no-reference';
      this.failure = this.migratedFailure = { outcome: failed, code: saved.code };
    }
    this.invalidate();
  }
  invalidate() {
    this.revision++;
    this.dirty = true;
    this.verifiedLifecycle = this.verifiedProduct = undefined;
    this.lastInspection = undefined;
    this.lateReceipt = undefined;
    this.deferred = this.unmatchedConnected = undefined;
  }
  receive(reply: Record<string, unknown>) {
    if (this.closed) return;
    this.revision++;
    this.verifiedLifecycle = this.verifiedProduct = undefined;
    if (this.busy) this.deferred = reply;
    else this.applyConnected(this.connectedResult(reply));
  }
  private checkpoint?: string;
  // Runner announces a Product turn before it writes that turn's retained checkpoint.
  // The settled discussion follows the write, so its first observation requires one fresh read.
  productTurnSettled(turn: string) {
    if (this.closed || turn === this.checkpoint) return;
    this.checkpoint = turn;
    this.revision++;
    this.dirty = true;
  }
  /** A Product checkpoint ended without an event naming what replaced it. A read already in flight can predate that. */
  productCheckpointReleased() {
    if (this.closed) return;
    this.revision++;
    this.dirty = true;
  }
  legacy() {
    this.restorationFailed = true;
    this.fail('unverified', 'RECOVERY_MODE_UNVERIFIED', undefined, 'legacy');
    this.migratedFailure = this.failure;
  }
  observe(snapshot: FeatureSnapshot | undefined, ready: boolean, available: boolean, startupReady = ready,
    interactionRequired = false, runMode?: string, executingMode?: string, deliveryComplete = true) {
    if (this.snapshot && this.snapshot.generation !== snapshot?.generation) this.invalidate();
    this.snapshot = snapshot;
    this.currentMode = ready ? runMode : undefined;
    this.settleRequest();
    if (this.closed || !ready || !snapshot || this.waiting || this.restoring || this.explicitOperation) return;
    this.lateReceipt?.(snapshot);
    if (this.pending) {
      if (this.saved?.state !== 'eligible' && runMode && !this.connects(runMode)) {
        this.protectRetainedReference = true;
        const saved = this.saved!;
        const outcome = recoveryOutcomes.find(value => value === saved.state);
        this.fail(saved.code && outcome && outcome !== 'recovered' ? outcome : 'unverified', saved.code ?? unsupportedMode);
        this.pending = false;
        this.changed();
        return;
      }
      if (interactionRequired) {
        this.pending = false;
        this.protectRetainedReference = true;
        this.failRestoration('interaction_required', 'RECOVERY_STARTUP_INTERACTION_REQUIRED',
          this.saved?.state === 'attempting' || this.saved?.state === 'partial');
        return;
      }
      if (!available || !startupReady) return;
      this.pending = false;
      this.restoring = true;
      this.outcome = 'recovering';
      this.protectRetainedReference = true;
      const epoch = this.epoch;
      void this.restoreConnected(snapshot, epoch).catch(() => {
        if (this.epoch === epoch) this.fail('unverified', 'RECOVERY_RECEIPT_UNVERIFIED');
      }).finally(() => {
        if (this.epoch !== epoch) return;
        if (this.outcome === 'recovering') this.fail('unverified', 'RECOVERY_OWNER_CHANGED');
        this.restoring = false;
        if (this.snapshot) this.lateReceipt?.(this.snapshot);
        this.changed();
      });
      return;
    }
    if (this.deferred) {
      const reply = this.deferred;
      this.deferred = undefined;
      this.applyConnected(this.connectedResult(reply));
    }
    const unmatched = this.unmatchedConnected;
    if (unmatched?.context?.reference
      && this.transport.matchesAdmittedWork?.(unmatched.context.runMode, unmatched.context.reference))
      this.applyConnected(unmatched);
    const pending = this.observationNotice;
    const recheck = pending?.code === evidenceChangedCode && pending.recheck !== 'used'
      && deliveryComplete && !executingMode && (pending.mode === null || runMode === pending.mode);
    if (available && this.supportsCurrent(snapshot) && (this.dirty || recheck)) {
      if (recheck) pending.recheck = 'used';
      void this.refreshConnected();
    } else if (recheck && pending.recheck === 'waiting') {
      pending.recheck = 'due';
      this.changed();
    }
  }
  private connects(mode: string) {
    return isConnectedMode(mode) && (!specialistModes.includes(mode)
      || !!this.snapshot?.recovery?.connected_run_modes?.includes(mode));
  }
  private supportsCurrent(snapshot: FeatureSnapshot) {
    const cap = snapshot.recovery;
    return !!cap && cap.connected_version === 1 && cap.eligibility_version === 1
      && cap.operations.includes('recovery.current') && !!cap.connected_run_modes?.length;
  }
  get pendingInteraction() {
    const wait = this.waiting;
    if (wait?.operation === 'recovery.adopt' && this.snapshot?.generation === wait.generation
      && this.snapshot.results.some(r => r.id === wait.id && r.operation === wait.operation
        && r.feature === 'recovery' && r.state === 'pending-interaction')) return wait.id;
  }
  private settleRequest() {
    const snapshot = this.snapshot, wait = this.waiting;
    if (!wait || !snapshot) return;
    if (snapshot.generation !== wait.generation) { wait.finish(); return; }
    const result = snapshot.results.find(r => r.id === wait.id && r.feature === 'recovery' && r.operation === wait.operation);
    if (this.pendingInteraction !== undefined) clearTimeout(wait.timer);
    if (result && ['accepted', 'rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(result.state)) wait.finish(result);
  }
  private async readConnected(generation: number) {
    const result = await this.request({ operation: 'recovery.current', api_version: 1 }, generation);
    return this.connectedResult(this.accepted(result));
  }
  private connectedResult(reply?: Record<string, unknown>) {
    if (reply?.connected_version !== 1 || !isConnectedMode(reply.run_mode)) return { reply };
    const runMode = reply.run_mode;
    if (reply.reference_status === 'absent' && !reply.code && reply.reference == null && reply.lifecycle == null)
      return { reply, context: { runMode, state: 'eligible' } satisfies RecoveryRecord };
    if (reply.reference_status === 'present' && isRecoveryReference(reply.reference)
      && modeOwns(runMode, reply.reference) && record(reply.lifecycle)
      && reply.lifecycle.lifecycle_version === 1 && reply.lifecycle.authoritative === true
      && reply.lifecycle.run_mode === (runMode === 'language-run' ? reply.reference.family : runMode) && same(reply.lifecycle.reference, reply.reference)
      && ['eligible', 'ineligible'].includes(String(reply.lifecycle.eligibility))) {
      const { terminal, ownership, eligibility, disposition: reported } = reply.lifecycle;
      const disposition = connectedDispositions.find(value => value === reported);
      const evidence = reply.lifecycle.evidence;
      const idleConversation = disposition === 'in_use' && reply.reference.family === 'direct-run'
        && eligibility === 'eligible' && record(evidence) && evidence.owner === 'direct_generation'
        && evidence.state === 'completed' && evidence.phase === 'exited' && evidence.sealed === false;
      const lifecycle = disposition && terminal === (disposition === 'completed' || disposition === 'discarded')
        && ownership === (disposition === 'in_use' ? 'in_use' : 'available')
        && (eligibility === 'eligible' || eligibility === 'ineligible')
        ? Object.freeze({ reference: Object.freeze(copy(reply.reference)), disposition, terminal, eligibility,
          ...(idleConversation ? { idleConversation } : {}) })
        : undefined;
      // Runner reports a registration under its own run ID. Only a finished execution is ineligible, never a discussion.
      const product = lifecycle && isProduct(reply.reference) ? Object.freeze({ runMode, id: reply.reference.run_id,
        completed: eligibility === 'ineligible' }) : undefined;
      // A settled specialist conversation cannot be adopted again. Its mode and Product remain restorable.
      if (lifecycle?.terminal && eligibility === 'ineligible' && !workReference(reply.reference))
        return { reply, product, context: { runMode, state: 'eligible' } satisfies RecoveryRecord };
      return { reply, product, lifecycle, context: { runMode, reference: reply.reference, state: 'eligible' } satisfies RecoveryRecord };
    }
    return { reply };
  }
  private accepted(result?: FeatureResult) {
    return result?.state === 'accepted' && result.phase === 'completed' && record(result.reply) ? result.reply : undefined;
  }
  private failureCode(reply: Record<string, unknown> | undefined, fallback: string) {
    return typeof reply?.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(reply.code) ? reply.code : fallback;
  }
  private valid(epoch: number, generation: number) {
    return !this.closed && this.epoch === epoch && this.snapshot?.generation === generation;
  }
  refreshConnected(): Promise<void> {
    if (this.currentMode && !this.connects(this.currentMode)) return Promise.resolve();
    if (this.capturing) return this.capturing;
    const capture = this.captureConnected().finally(() => {
      if (this.capturing === capture) {
        this.capturing = undefined;
        this.changed();
      }
    });
    return this.capturing = capture;
  }
  async inspectOwnership(reference: RecoveryReference) {
    if (this.busy) return;
    const reply = await this.observeExact(reference);
    if (reply?.authoritative === true && (reply.ownership === 'available' || reply.ownership === 'in_use'))
      return reply.ownership;
  }
  private observeExact(reference: RecoveryReference) {
    const pending = this.lastInspection;
    if (pending && same(pending.reference, reference)) return pending.result;
    const result: ReturnType<RunnerRecovery['readExact']> = this.readExact(reference)
      .then(reply => this.lastInspection?.result === result ? reply : undefined)
      .finally(() => { if (this.lastInspection?.result === result) this.lastInspection = undefined; });
    this.lastInspection = { reference, result };
    return result;
  }
  private async readExact(reference: RecoveryReference) {
    const { snapshot, epoch } = this;
    const cap = snapshot?.recovery;
    if (this.closed || this.waiting || !snapshot || cap?.lifecycle_version !== 1
      || !cap.operations.includes('recovery.observe') || !cap.families?.includes(reference.family)) return;
    const result = await this.request({ operation: 'recovery.observe', api_version: 1, reference }, snapshot.generation);
    if (!this.valid(epoch, snapshot.generation)) return;
    const reply = this.accepted(result);
    if (reply?.lifecycle_version === 1 && same(reply.reference, reference)) return reply;
  }
  private manualOperation(candidate: DetachedRecovery, snapshot: FeatureSnapshot) {
    return candidate.project && candidate.reference.family === 'task-run' && snapshot.interaction
      && snapshot.recovery?.operations.includes('recovery.adopt') ? 'recovery.adopt' : 'recovery.recover';
  }
  get recoverableLast() {
    const candidate = this.detached, cap = this.snapshot?.recovery;
    if (!this.closed && !this.busy && !this.awaitingReceipt && !this.saved?.reference && candidate
      && (candidate.state === 'detached' || candidate.state === 'recovering' && this.contextReconciled)
      && cap?.version === 1 && cap.families?.includes(candidate.reference.family)
      && this.snapshot && cap.operations.includes(this.manualOperation(candidate, this.snapshot))) return candidate;
  }
  get lastDetachedTask() {
    const candidate = this.detached;
    if (!this.closed && !this.busy && candidate?.state === 'detached' && candidate.reference.family === 'task-run')
      return candidate;
  }
  retireSettled(candidate: Candidate) {
    const { detached, saved } = this;
    if (this.closed || !detached || !matchesDetachedSettlement(candidate, detached)) return;
    const retained = same(saved?.reference, detached.reference)
      ? saved?.runMode && { runMode: saved.runMode, state: 'eligible' as const } : saved;
    this.resolve(detached.reference, 'detach');
    this.commit(retained, null, true);
  }
  async release(selection: DetachSelection, current: () => boolean,
    detach: () => Promise<ReleaseOutcome | ReleaseReceipt>, recent?: ExportSelection, reconcile = false) {
    if (!this.connectedReference) await this.refreshConnected();
    const reference = this.connectedReference ?? (reconcile ? this.detached?.reference : undefined);
    const snapshot = this.snapshot, epoch = this.epoch;
    if (!current() || this.busy || this.waiting || !snapshot || !reference || reference.family !== selection.run_mode
      || (reference.family === 'task-run' ? reference.task_workload_id : reference.issue_run_id) !== selection.workload_id)
      return false;
    const operation = this.explicitOperation = {};
    const prior = this.detached;
    const project = reference.family === 'task-run' && recent && 'taskNumber' in recent
      && recent.taskNumber === reference.task_number && recent.repositoryNamespace === reference.repository_namespace
      && recent.workloadId === reference.task_workload_id ? recent.scope.project
      : same(prior?.reference, reference) ? prior?.project : undefined;
    try {
      if (!this.commit(this.saved, { reference, state: 'detaching', ...(project ? { project } : {}) })) return false;
      const intent = this.detached;
      const result = current() ? await detach() : 'rejected';
      const settle = (outcome: ReleaseOutcome) => {
        if (this.detached !== intent || !this.valid(epoch, snapshot.generation)) return;
        if (outcome === 'rejected') {
          if (typeof result === 'function' && intent)
            this.notifications?.publish(intent, { tone: 'error', text: msg('tabMenu.detachFailed') });
          this.commit(this.saved, prior ?? null, true);
        }
        else if (outcome === 'detached') this.confirmRelease(reference);
      };
      if (!this.valid(epoch, snapshot.generation) || !current() && result !== 'rejected') return true;
      if (typeof result === 'string' && result !== 'unknown') settle(result);
      else {
        const deferred = this.connectedResult(this.deferred);
        const connected = deferred.context && !deferred.context.reference
          ? deferred : await this.reconcileCurrent(snapshot, epoch);
        if (this.valid(epoch, snapshot.generation) && current() && connected?.context && !connected.context.reference)
          this.confirmRelease(reference, connected.context);
        else if (typeof result === 'function' && this.detached === intent) {
          this.lateReceipt = next => {
            const outcome = result(next.results);
            if (outcome === undefined && current() && this.detached === intent) return;
            this.lateReceipt = undefined;
            if (outcome && current()) settle(outcome);
            this.changed();
          };
        }
      }
      return true;
    } finally { this.finishExplicit(operation); }
  }
  private confirmRelease(reference: WorkloadReference, context?: RecoveryRecord) {
    const candidate = this.detached;
    if (!candidate || !same(candidate.reference, reference)) return;
    const deferred = this.connectedResult(this.deferred).context;
    // Exact release clears only the selected binding. Preserve a newer connected slot.
    if (deferred && !same(deferred.reference, reference)) context = deferred;
    context ??= { runMode: reference.family, state: 'eligible' };
    if (!deferred?.reference || same(deferred.reference, reference)) this.deferred = undefined;
    const { project } = candidate;
    this.resolve(reference, 'detach', 'current');
    this.commit(context, { reference, state: 'detached', ...(project ? { project } : {}) }, true);
    if (this.code !== 'RECOVERY_SAVE_FAILED') this.outcome = this.failure = undefined;
    this.verifiedContext = context;
    this.verifiedLifecycle = undefined;
    this.dirty = false;
    this.protectRetainedReference = false;
  }
  async recoverLast(candidate: DetachedRecovery, connectionGeneration: number,
    current: () => boolean, idle: () => boolean): Promise<HubText> {
    const snapshot = this.snapshot, epoch = this.epoch, { reference } = candidate;
    if (!snapshot || !current() || this.recoverableLast !== candidate)
      return msg('tabMenu.recoverLastUnavailable');
    const operation = this.explicitOperation = {};
    this.changed();
    try {
      // Reads already using this connection own the outstanding receipt until they settle.
      const read = this.capturing ?? this.lastInspection?.result;
      if (read) await read;
      if (!current() || !idle() || this.waiting || !this.valid(epoch, snapshot.generation)
        || this.detached !== candidate || this.saved?.reference
        || this.deferred && this.connectedResult(this.deferred).context?.reference)
        return msg('tabMenu.recoverLastUnavailable');
      if (!this.commit(this.saved, { ...candidate, state: 'recovering' })) return '';
      return await this.recoverDetached(reference, snapshot, epoch, connectionGeneration, current);
    } finally { this.finishExplicit(operation); }
  }
  private finishExplicit(operation: object) {
    if (this.explicitOperation !== operation) return;
    this.explicitOperation = undefined;
    if (this.snapshot) this.lateReceipt?.(this.snapshot);
    this.changed();
  }
  private async recoverDetached(reference: WorkloadReference, snapshot: FeatureSnapshot, epoch: number,
    connectionGeneration: number, current: () => boolean) {
    const { generation } = snapshot;
    const options = this.replayOptions(reference, snapshot.recovery);
    const intent = this.detached!;
    let requestId: number | undefined;
    const project = this.detached?.project;
    const fields = { api_version: 1, reference, ...options, connection_generation: connectionGeneration } as const;
    const request: RecoveryRequest = project && this.manualOperation(intent, snapshot) === 'recovery.adopt'
      ? { ...fields, operation: 'recovery.adopt', project }
      : { ...fields, operation: 'recovery.recover' };
    const result = await this.request(request, generation, id => { requestId = id; });
    if (!current() || !this.valid(epoch, generation)) return msg('tabMenu.recoverLastUnknown');
    const settled = this.settleManual(reference, options, result);
    if (settled !== undefined) return settled;
    if (requestId !== undefined && result?.phase !== 'completed') {
      this.lateReceipt = next => {
        if (!current() || this.detached !== intent || !this.valid(epoch, generation)) {
          this.lateReceipt = undefined;
          return;
        }
        const late = next.results.find(r => r.feature === 'recovery' && r.id === requestId
          && r.operation === request.operation);
        if (late?.phase !== 'completed' && late?.admission !== 'rejected') return;
        this.lateReceipt = undefined;
        const detail = this.settleManual(reference, options, late);
        if (detail) this.notifications?.publish(intent, { tone: 'error', text: detail });
        else if (detail === '') this.notifications?.remove(intent);
        this.changed();
      };
    }
    if (this.confirmManualFromCurrent(this.connectedResult(this.deferred))) return '';
    const connected = await this.reconcileCurrent(snapshot, epoch);
    if (!current() || !this.valid(epoch, generation)) return msg('tabMenu.recoverLastUnknown');
    if (this.confirmManualFromCurrent(connected)) return '';
    if (intent === this.detached) {
      const reply = this.exactRecoveryReply(result, reference);
      const diagnostic = [this.failureCode(reply, result?.code || ''), reply?.evidence_code,
        recoveryDiagnostics(result)].filter(Boolean).join('\n');
      const message = msg('tabMenu.recoverLastUnknown');
      this.notifications?.publish(intent, {
        tone: 'warning', text: diagnostic ? msg('runtime.withDiagnostic', { message, diagnostic }) : message,
        uncertainty: 'manual', workloadTarget: referenceKey(reference),
      });
    }
    return '';
  }
  private settleManual(reference: WorkloadReference, options: ReplayOptions, result?: FeatureResult) {
    const reply = this.exactRecoveryReply(result, reference);
    if (this.recovered(result, reply, reference)) {
      this.replayReceipt(reference, options, reply.historical_replay);
      const connected = this.connectedResult(this.deferred);
      this.confirmAdoption({ reference, runMode: reference.family, state: 'eligible' },
        same(connected.context?.reference, reference) ? connected.lifecycle : undefined, true);
      return '';
    }
    if (reply?.outcome_unknown === false && reply.recovery_status !== 'partial'
      || result?.state === 'not-sent' || result?.admission === 'rejected' && result.state === 'rejected') {
      if (same(this.detached?.reference, reference))
        this.commit(this.saved, { ...this.detached, reference, state: 'detached' }, true);
      if (reply?.recovery_status === 'cancelled') return '';
      const code = this.failureCode(reply, result?.code || 'RECOVERY_UNAVAILABLE');
      return msg('tabMenu.recoverLastFailed', {
        code: [code, reply?.evidence_code, recoveryDiagnostics(result)].filter(Boolean).join('\n'),
      });
    }
  }
  private confirmManualFromCurrent(connected?: ReturnType<RunnerRecovery['connectedResult']>) {
    const { context, lifecycle } = connected ?? {};
    if (this.detached?.state !== 'recovering' || !context?.reference || !same(context.reference, this.detached.reference)
      || !eligibleForAdoption(lifecycle)) return false;
    this.confirmAdoption(context, lifecycle, true);
    return true;
  }
  private async captureConnected() {
    const snapshot = this.snapshot;
    if (this.closed || this.busy || this.waiting || !snapshot || !this.supportsCurrent(snapshot)) return;
    const { generation } = snapshot, epoch = this.epoch;
    const revision = this.revision;
    this.dirty = false;
    this.verifiedContext = this.unmatchedConnected = undefined;
    this.verifiedLifecycle = this.verifiedProduct = undefined;
    const connected = await this.readConnected(generation);
    if (!this.valid(epoch, generation) || revision !== this.revision) return;
    this.applyConnected(connected);
  }
  private applyConnected(connected: ReturnType<RunnerRecovery['connectedResult']>) {
    const { context, reply } = connected;
    this.dirty = false;
    this.unmatchedConnected = undefined;
    const priorAttempt = this.saved?.state === 'attempting' || this.saved?.state === 'partial';
    const retained = this.saved?.reference;
    const detached = this.detached;
    if (detached && context) {
      if (this.confirmManualFromCurrent(connected)) { this.changed(); return; }
      if (same(context.reference, detached.reference) && detached.state !== 'detaching') {
        // A pre-release connected event cannot turn a detached candidate into a startup target.
        this.verifiedContext = undefined;
        return;
      }
      if (!context.reference && detached.state === 'detaching') {
        this.confirmRelease(detached.reference, context);
        this.changed();
        return;
      }
    }
    const key = referenceKey(context?.reference);
    if (key && this.retiredTargets.has(key)) {
      if (!context?.reference || !this.transport.matchesAdmittedWork?.(context.runMode, context.reference)) {
        this.unmatchedConnected = connected;
        return;
      }
      this.retiredTargets.delete(key);
      if (!this.commit(context)) {
        this.retiredTargets.add(key);
        return;
      }
    }
    const unresolvedReference = retained && (this.protectRetainedReference
      || !this.saved?.runMode || priorAttempt);
    this.verifiedContext = undefined;
    this.verifiedLifecycle = undefined;
    this.verifiedProduct = connected.product;
    // An unresolved restoration target requires a verified connected reference to replace it.
    if (unresolvedReference && (!context || !('reference' in context))) return;
    if (unresolvedReference && context?.reference) {
      const reference = context.reference;
      if (sameWorkload(reference, retained)) {
        if (!eligibleForAdoption(connected.lifecycle)) return;
        if (priorAttempt) {
          this.confirmAdoption(context, connected.lifecycle);
          this.changed();
          return;
        }
      } else if (!this.transport.matchesAdmittedWork?.(context.runMode, reference)) {
        // Work admission and the connected reference can arrive independently.
        this.unmatchedConnected = connected;
        return;
      }
    }
    if (!context) {
      const mode = reply?.run_mode;
      if (reply?.connected_version === 1
        && reply.reference_status === 'unverified'
        && (reply.code === continuationCode && mode === 'pure-direct-run'
          || reply.code === evidenceChangedCode && (mode == null
            || isConnectedMode(mode) && (!this.currentMode || mode === this.currentMode)))
        && reply.reference == null && reply.lifecycle == null) {
        const pending = this.observationNotice;
        const target = referenceKey(retained);
        // A missing qualifier must not reset dismissal or the settlement recheck.
        if (pending?.code !== reply.code || pending.target !== target
          || pending.mode && mode && pending.mode !== mode)
          this.observationNotice = { code: reply.code, mode: mode ?? null, target, recheck: 'waiting' };
        else pending.mode = mode ?? null;
        this.changed();
        return;
      }
      // A failed recheck can leave the same observational uncertainty unresolved.
      if (reply) this.observationNotice = undefined;
      else if (this.observationNotice?.code === evidenceChangedCode) return;
      if (!this.saved || this.protectRetainedReference || this.outcome === 'recovered') return;
      if (reply?.reference_status === 'unsupported' && typeof reply.run_mode === 'string'
        && reply.run_mode && !this.connects(reply.run_mode)) return;
      this.fail(reply?.reference_status === 'identity_conflict' ? 'identity_conflict' : 'unverified',
        this.failureCode(reply, 'RECOVERY_CURRENT_UNVERIFIED'));
    } else {
      if (!same(context, this.saved) && this.outcome === 'recovered') this.outcome = undefined;
      if (context.reference) this.resolve(context.reference, 'current');
      else this.notifications?.reconcilePresentation(entry =>
        entry.uncertainty === 'current' && entry.workloadTarget === 'no-reference');
      if (this.commit(context)) {
        this.observationNotice = undefined;
        this.verifiedContext = context;
        this.verifiedLifecycle = connected.lifecycle;
        this.protectRetainedReference = false;
        if (!this.restorationFailed) {
          if (this.outcome !== 'recovered') this.outcome = undefined;
          this.failure = undefined;
        }
        this.code = undefined;
      }
    }
    this.changed();
  }
  private commit(saved: RecoveryRecord | undefined, candidate: DetachedRecovery | null | undefined = this.detached, settled = false) {
    const detached = candidate ?? undefined;
    if (same(this.saved, saved) && same(this.detached, detached)) return true;
    const prior = this.saved, priorDetached = this.detached;
    this.saved = saved;
    this.detached = detached;
    if (priorDetached !== detached || saved?.reference && !same(saved.reference, detached?.reference))
      this.lateReceipt = undefined;
    if (this.changed() !== false) return true;
    if (!settled) {
      this.saved = prior;
      this.detached = priorDetached;
    }
    this.fail('unverified', 'RECOVERY_SAVE_FAILED');
    return false;
  }
  private async restoreConnected(snapshot: FeatureSnapshot, epoch: number) {
    const { generation, recovery: cap } = snapshot;
    const { reference, state, code } = this.saved!;
    if (!reference) return;
    if (state === 'attempting' || state === 'partial') {
      const current = await this.reconcileCurrent(snapshot, epoch);
      if (!this.valid(epoch, generation)) return;
      const { context, reply, lifecycle } = current ?? {};
      if (context && sameWorkload(context.reference, reference) && eligibleForAdoption(lifecycle)) {
        this.confirmAdoption(context, lifecycle);
        return;
      }
      if (!context || context.reference) {
        this.failRestoration('partial', this.failureCode(reply, code || 'RECOVERY_PRIOR_ATTEMPT_UNCERTAIN'), true);
        return;
      }
    }
    const product = isProduct(reference);
    if (cap?.version !== 1 || !cap.operations.includes(product ? 'recovery.adopt' : 'recovery.recover')
      || product && !snapshot.interaction) {
      this.failRestoration('unverified', 'RECOVERY_UNSUPPORTED', state === 'attempting' || state === 'partial');
      return;
    }
    if (!cap.families?.includes(reference.family)) {
      this.failRestoration('unverified', 'RECOVERY_FAMILY_UNSUPPORTED', state === 'attempting' || state === 'partial');
      return;
    }
    await this.adopt(reference, snapshot, epoch);
  }
  private async reconcileCurrent(snapshot: FeatureSnapshot, epoch: number) {
    if (!this.supportsCurrent(snapshot)) return;
    const revision = this.revision;
    const current = await this.readConnected(snapshot.generation);
    if (!this.valid(epoch, snapshot.generation)) return;
    if (revision !== this.revision) return this.connectedResult(this.deferred);
    this.dirty = false;
    return current;
  }
  private fail(outcome: Exclude<RecoveryOutcome, 'recovered'>, code: string, evidenceCode?: string,
    target = this.busy || this.protectRetainedReference ? referenceKey(this.saved?.reference) : undefined, detail?: string) {
    this.outcome = outcome;
    this.code = code;
    this.restorationFailed ||= this.pending || this.restoring || this.protectRetainedReference;
    if (this.failure?.outcome !== outcome || this.failure.code !== code
      || this.failure.evidenceCode !== evidenceCode || this.failureTarget !== target || this.failure.detail !== detail)
      this.failure = { outcome, code, ...(evidenceCode ? { evidenceCode } : {}), ...(detail ? { detail } : {}) };
    this.failureTarget = target;
    if ((this.pending || this.restoring || this.protectRetainedReference) && !this.restorationResult)
      this.restorationResult = this.failure;
  }
  private failRestoration(outcome: Exclude<RecoveryOutcome, 'recovered'>, code: string, uncertain = false, evidenceCode?: string, detail?: string) {
    if (this.commit({ ...this.saved, state: uncertain ? 'partial' : outcome, code }))
      this.fail(outcome, code, evidenceCode, undefined, detail);
  }
  private async adopt(reference: RecoveryReference, snapshot: FeatureSnapshot, epoch: number, refreshed = false): Promise<void> {
    const { generation } = snapshot;
    const { code: _code, ...saved } = this.saved!;
    if (!this.commit({ ...saved, reference, state: 'attempting' }) || !this.valid(epoch, generation)) return;
    const options = this.replayOptions(reference, snapshot.recovery);
    let requestId: number | undefined;
    // Runner accepts a Product conversation only through adopt, which presents its own confirmation.
    const request: RecoveryRequest = isProduct(reference)
      ? { operation: 'recovery.adopt', api_version: 1, reference }
      : { operation: 'recovery.recover', api_version: 1, reference, ...options };
    const result = await this.request(request, generation, id => { requestId = id; });
    if (!this.valid(epoch, generation)) return;
    const refusal = this.exactRecoveryReply(result, reference);
    if (!refreshed && isProduct(reference) && refusal?.outcome_unknown === false
      && refusal.code === 'RECOVERY_IDENTITY_MISMATCH') {
      // Runner refused the checkpoint before adoption. Only the same run can supply its replacement.
      const current = await this.transport.refreshProduct?.(reference).catch(() => undefined);
      if (!this.valid(epoch, generation)) return;
      if (current && sameWorkload(current, reference) && !same(current, reference))
        return this.adopt(current, snapshot, epoch, true);
    }
    await this.settleAdoption(reference, snapshot, epoch, options, result);
    if (requestId === undefined || result?.phase === 'completed' || !this.valid(epoch, generation)
      || this.saved?.state !== 'partial' || !same(this.saved.reference, reference)) return;
    const attempt = this.saved;
    this.lateReceipt = next => {
      if (!this.valid(epoch, generation) || this.saved !== attempt) {
        this.lateReceipt = undefined;
        return;
      }
      const late = next.results.find(r => r.feature === 'recovery' && r.operation === request.operation
        && r.id === requestId && r.phase === 'completed');
      if (!late) return;
      this.lateReceipt = undefined;
      void this.settleAdoption(reference, snapshot, epoch, options, late, true).then(() => this.changed());
    };
  }
  private async settleAdoption(reference: RecoveryReference, snapshot: FeatureSnapshot, epoch: number,
    options: ReplayOptions, result?: FeatureResult, late = false) {
    const { generation } = snapshot;
    const reply = this.exactRecoveryReply(result, reference);
    // A declined confirmation leaves the same target waiting for the user.
    const outcome = (reply?.recovery_status === 'cancelled' ? 'interaction_required' : reply?.recovery_status) as RecoveryOutcome;
    if (this.recovered(result, reply, reference)) {
      this.replayReceipt(reference, options, reply.historical_replay);
      const connected = this.connectedResult(this.deferred);
      const context: RecoveryRecord = { reference, runMode: reply.run_mode, state: 'eligible' };
      const latest = connected.context && sameWorkload(connected.context.reference, reference)
        && connected.context.runMode === context.runMode ? connected : undefined;
      this.confirmAdoption(latest?.context ?? context, latest?.lifecycle);
      return;
    }
    const code = this.failureCode(reply, result?.code || 'RECOVERY_RECEIPT_UNVERIFIED');
    const evidenceCode = typeof reply?.evidence_code === 'string' && /^[A-Z0-9_]{1,100}$/.test(reply.evidence_code)
      ? reply.evidence_code : undefined;
    if (late) {
      if (!reply || reply.outcome_unknown !== false || outcome === 'partial') return;
      this.resolve(reference, 'adoption');
    } else if (outcome === 'absent' && reply?.outcome_unknown === false || !reply || outcome === 'partial' || reply.outcome_unknown === true) {
      const current = await this.reconcileCurrent(snapshot, epoch);
      if (!this.valid(epoch, generation)) return;
      if (current?.context && sameWorkload(current.context.reference, reference) && eligibleForAdoption(current.lifecycle)) {
        this.confirmAdoption(current.context, current.lifecycle);
        return;
      }
      if (outcome === 'absent' && current?.context && !same(current.context.reference, reference)) {
        if (!this.commit(current.context)) return;
        this.fail('absent', code, evidenceCode, referenceKey(reference), recoveryDiagnostics(result));
        this.protectRetainedReference = false;
        this.deferred = undefined;
        this.applyConnected(current);
        this.code = code;
        return;
      }
    }
    const failure = outcome !== 'recovered' && recoveryOutcomes.includes(outcome) ? outcome : 'partial';
    // Runner's exact-selection reply precedes adoption. A missing or ambiguous receipt still leaves the effect open.
    const discoveryOnly = result?.state === 'outcome-unknown' && outcome === 'unverified'
      && reply?.owner_status === '' && reply.outcome_unknown === true && reply.code === 'RECOVERY_DISCOVERY_INCOMPLETE';
    this.failRestoration(failure, code, !discoveryOnly && (reply?.outcome_unknown !== false || failure === 'partial'),
      evidenceCode, recoveryDiagnostics(result));
  }
  private exactRecoveryReply(result: FeatureResult | undefined, reference: RecoveryReference) {
    return result?.phase === 'completed' && ['accepted', 'rejected', 'outcome-unknown'].includes(result.state)
      && record(result.reply) && same(result.reply.reference, reference) ? result.reply : undefined;
  }
  private recovered(result: FeatureResult | undefined, reply: Record<string, unknown> | undefined,
    reference: RecoveryReference): reply is Record<string, unknown> & {
      recovery_status: 'recovered'; outcome_unknown: false; run_mode: ConnectedRunMode;
    } {
    return reply?.recovery_status === 'recovered' && result?.state === 'accepted' && reply.outcome_unknown === false
      && isConnectedMode(reply.run_mode) && modeOwns(reply.run_mode, reference);
  }
  private confirmAdoption(connected: RecoveryRecord, lifecycle?: ConnectedLifecycle, manual = false) {
    const persisted = this.commit(connected, manual ? null : this.detached, manual);
    if (persisted || manual) {
      if (!manual) this.restorationResult = 'recovered';
      if (connected.reference && !same(this.replayReference, connected.reference))
        this.replayReceipt(connected.reference, {}, undefined);
      this.outcome = 'recovered';
      this.observationNotice = undefined;
      this.restorationFailed = false;
      if (persisted) this.failure = this.code = undefined;
      if (connected.reference) this.resolve(connected.reference, 'manual', 'adoption', 'current');
      this.verifiedContext = connected;
      this.verifiedLifecycle = lifecycle;
      this.deferred = undefined;
      this.dirty = false;
      this.protectRetainedReference = false;
    }
  }
  discard() { this.close(); this.saved = this.detached = undefined; this.outcome = this.code = this.replay = this.failure = undefined; }
  close() {
    if (this.explicitOperation && this.detached && this.detached.state !== 'detached') {
      const release = this.detached.state === 'detaching';
      this.notifications?.publish(this.detached, {
        tone: 'warning', text: msg(release ? 'tabMenu.detachUnknown' : 'tabMenu.recoverLastUnknown'),
        uncertainty: release ? 'detach' : 'manual', workloadTarget: referenceKey(this.detached.reference),
      });
    } else if (this.pending || this.restoring)
      this.fail(this.restoring ? 'partial' : 'unverified', 'RECOVERY_CONNECTION_ENDED');
    this.epoch++;
    this.closed = true;
    this.lateReceipt = undefined;
    this.observationNotice = undefined;
    this.explicitOperation = undefined;
    this.deferred = this.unmatchedConnected = undefined;
    this.verifiedContext = undefined;
    this.verifiedLifecycle = undefined;
    this.capturing = undefined;
    this.pending = this.restoring = false;
    this.waiting?.finish();
  }
  private request(request: RecoveryRequest, generation: number,
    admitted?: (id: number) => void): Promise<FeatureResult | undefined> {
    return new Promise(resolve => {
      const finish = (result?: FeatureResult) => {
        if (this.waiting?.finish !== finish) return;
        clearTimeout(this.waiting.timer); this.waiting = undefined; resolve(result);
      };
      this.waiting = { generation, operation: request.operation, finish,
        timer: setTimeout(() => finish(), this.transport.completionMs) };
      void this.transport.submit(request).then(admission => {
        if (this.waiting?.finish !== finish) return;
        if (admission.state !== 'submitted') {
          finish({ id: 0, feature: 'recovery', operation: request.operation, state: admission.state,
            admission: admission.state === 'not-sent' ? 'not-sent' : 'unconfirmed', diagnostics: [admission.detail] });
          return;
        }
        if (admission.generation !== generation) finish();
        else {
          this.waiting.id = admission.id;
          admitted?.(admission.id);
          this.settleRequest();
          if (this.pendingInteraction !== undefined) this.changed();
        }
      }, () => finish());
    });
  }
}
