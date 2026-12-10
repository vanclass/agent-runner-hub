import { msg, HubError, type HubText } from './i18n';
import { invoke } from '@tauri-apps/api/core';
import type { ReferenceAdmission, ReferenceRequest, ReferenceSnapshot } from './referenceSelection';
import { RunnerImages } from './runnerImages';
import { RunnerConfigService } from './RunnerConfigService';
import type { RunnerOptionCatalogs } from './RunnerOptionCatalogs';
import { RunnerWork, type WorkObservationListener } from './runnerWork';
import { RunnerBrief } from './RunnerBrief';
import { RunnerTypedRun } from './RunnerTypedRun';
import { supportsRun, type RunRequest } from './runnerRunContract';
import { recoveryDetail, RunnerRecovery } from './RunnerRecovery';
import type { FeatureSnapshot, FeatureAdmission, InteractionRequest, ObservedConfig } from './runnerConfigContract';
import { sameInstallation, same, record, type DetachRequest, type DetachSelection, type FeatureResult } from './runnerConfigContract';
import { refreshUsage, type AccountIdentity, type UsageOperation, type UsageReply, type UsageRequest } from './accountUsageContract';
import { controlUpdate, type RunnerNotification } from './RunnerEvents';
import { SubmissionQueue } from './runnerSubmission';
import type { ExportSelection } from './workloadManagement';

// Hub observation and delivery policy; native FIFO deadlines remain native-owned.
// Python str.isspace(), including its extra information separators and excluding BOM.
const runnerWhitespace = /[\t-\r \x1c-\x1f\x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/;
function runnerCommandCandidate(text: string) {
  let start = 0;
  while (start < text.length && runnerWhitespace.test(text[start])) start++;
  return text.slice(start);
}
export function isRunnerCommand(text: string) { return runnerCommandCandidate(text).startsWith('/'); }
function typedRunArguments(text: string) {
  const candidate = runnerCommandCandidate(text);
  // Match the canonical slash parser: consume one separator, preserve the full argument.
  if (candidate === '/run') return '';
  if (candidate.length > 4 && candidate.startsWith('/run') && runnerWhitespace.test(candidate[4])) return candidate.slice(5);
}
export function isWorkDeliveryCommand(text: string) {
  const candidate = runnerCommandCandidate(text);
  const separator = candidate.search(runnerWhitespace);
  const command = separator < 0 ? candidate : candidate.slice(0, separator);
  return command === '/run' || command === '/resume' || command === '/recover' || command === '/reissue';
}

export const controlTiming = Object.freeze({ refreshMs: 5000, completionMs: 65000 });
// Matches the native clipboard staging security ceiling, not image discovery capacity.
export const clipboardMaxBytes = 64 * 1024 * 1024;

export type RunnerCommand = {
  id: string; text: string; aliases: string[]; parent_id: string | null;
  visible: boolean; enabled: boolean; disabled_reason: string; description: string; children: RunnerCommand[];
};
export type IssueRunUserAction = {
  schema_version: 'issue-run-user-action-v1'; status: 'required' | 'not_required' | 'unknown';
  issue_run_id: string; state_revision: number | null;
  requirements: { kind: 'clarification' | 'approval' | 'discussion' | 'dialogue' | 'human_request'; request_key: string; request_version: string }[];
};
export type IssueRunActivityGroups = { active: number; suspended: number };
export type RunnerObservation = {
  account_exhaustion?: boolean | null;
  auto_resume?: { enabled?: boolean | null; phase?: string | null; mode?: string | null } | null;
  session_config?: ObservedConfig;
  brief_staging?: { revision: number; count: number };
  configured_startup_agent_id?: 'codex' | 'claude' | 'none' | null;
  issue_run_user_action?: IssueRunUserAction | null;
  issue_run_activity_groups?: IssueRunActivityGroups;
  subagent_run?: { session_state: string; subagent_run_id: string;
    invocation_id: string; role_id?: string; workload_name?: string; runner_session_id?: string };
  issue_run_execution?: {
    schema_version: 'issue-run-execution-v1'; status: 'running' | 'idle' | 'unknown' | 'unsupported';
    issue_run_id: string; state_revision: number | null;
    interpreter: { invocation_id: string; launch_generation: number; thread_id: string;
      turn_id: string; instance_id: string } | null;
  };
  run_mode: string;
  target: { binding_state: string; owner: string; project: string };
  context_location?: { kind: 'direct_root'; path: string }
    | ({ kind: 'target'; label: string } & RunnerObservation['target']) | { kind: 'unbound' };
  selection: { agent_id?: string; account: string; model: string; reasoning_effort: string; service_tier: string; source: string;
    next_model: string; next_reasoning_effort: string; next_service_tier: string };
  execution: { lifecycle_state: string; owned_execution_alive: boolean; workflow_kind: string };
  attention: { foreground_interaction_active: boolean; restart_confirmation_required: boolean;
    termination_confirmation_active: boolean; account_setup_required: boolean; awaiting_user_command_reason: string;
    suspension_status: string; suspension_reason: string };
  commands: RunnerCommand[];
};
export type ControlResult = { id: number; command: string; presentation_disposition?: unknown;
  phase?: string | null;
  state: 'sending' | 'queued' | 'pending-interaction' | 'accepted' | 'rejected' | 'failure' | 'not-sent' | 'outcome-unknown'; code?: string;
  ownerStatus?: string | null; changed?: boolean | number | null; settingsChangeCount?: boolean | number | null };
export type RunnerActivity = 'idle' | 'running' | 'attention' | 'suspended' | 'mixed' | 'unknown';

export type ControlSnapshot = { state: 'connecting' | 'ready' | 'disconnected';
  activity?: RunnerActivity;
  observation?: RunnerObservation; results: ControlResult[]; detail?: HubText;
  runnerSessionId?: string | null;
  observationFailure?: { requestId: number; status: string; phase: string | null; code: string | null } | null;
  observationSerial?: number; observationAgeMs?: number | null; references?: ReferenceSnapshot; clipboardStaging?: boolean;
  observationCurrent?: boolean; coverage?: string[]; subscription?: number | null;
  deliveryIncomplete?: boolean;
  generatedImagesSupported?: boolean; presentationSupported?: boolean; presentationGeneration?: number;
  terminalGeometrySupported?: boolean; terminalGeometryRecoverySupported?: boolean; features?: FeatureSnapshot };

export type CommandAttempt = { admission: FeatureAdmission; result?: ControlResult; workDelivery: boolean;
  state: 'pending' | 'completed' | 'not-sent' | 'unknown' };

export type DetachConnection = Readonly<{ id: string; generation: number; runnerSessionId: string; connectionGeneration: number }>;
export type DetachInspection = Readonly<{ connection: DetachConnection; selection: DetachSelection }>;
type DetachDelivery = { result: FeatureResult } | { state: 'not-sent' | 'unknown'; detail?: HubText; recoveryFailure?: true };
export function detachOutcome(delivery: DetachDelivery, selection: DetachSelection) {
  if (!('result' in delivery)) return delivery.state === 'not-sent' ? 'rejected' : 'unknown';
  const { result } = delivery;
  const reply = record(result.reply) ? result.reply : undefined;
  if (result.phase === 'completed' && reply?.outcome_unknown === false && same(reply.selection, selection)) {
    if (result.state === 'accepted' && reply.detach_status === 'detached' && reply.owner_status === 'SUCCESS')
      return 'detached';
    if (reply.detach_status === 'not_detached') return 'rejected';
  }
  return result.admission === 'rejected' || result.state === 'not-sent' ? 'rejected' : 'unknown';
}

export class RunnerControl {
  readonly images: RunnerImages;
  readonly config: RunnerConfigService;
  readonly work: RunnerWork;
  readonly brief: RunnerBrief;
  readonly typedRun: RunnerTypedRun;
  readonly recovery: RunnerRecovery;
  snapshot: ControlSnapshot = { state: 'connecting', results: [] };
  sending = false;
  private readonly commandAdmissions = new SubmissionQueue();
  private assignment = false;
  private closing = false;
  get assignmentLocked() { return this.assignment; }
  set assignmentLocked(value: boolean) {
    if (this.assignment !== value) { this.assignment = value; this.scheduleViews(); }
  }
  get tabClosing() { return this.closing; }
  set tabClosing(value: boolean) {
    if (this.closing !== value) { this.closing = value; this.scheduleViews(); }
  }
  private commandAttempt?: CommandAttempt;
  private readonly commandAttempts = new Map<number, CommandAttempt>();
  private unidentifiedCommand = false;
  private unidentifiedWorkCommand = false;
  private workCommandsSending = 0;
  private refreshDiagnostic: HubText = '';
  get observationDiagnostic(): HubText {
    const failure = this.snapshot.observationFailure;
    return failure ? msg('runtime.entry.observeFailed', {
      request: failure.requestId, code: failure.code ?? failure.status,
    }) : this.refreshDiagnostic;
  }
  get communicationDiagnostic(): HubText {
    const { state, detail } = this.snapshot;
    if (state === 'disconnected') return detail || msg('runtime.control.unavailable');
    const command = this.commandAttempt;
    if (command?.admission.state === 'not-sent') return command.admission.detail;
    if (command?.state === 'unknown') return msg('runtime.session.deliveryFailure', {
      diagnostic: command.result?.code || (command.admission.state === 'outcome-unknown' ? command.admission.detail : ''),
    });
    if (command?.result?.code === 'DISPATCH_FAILED') return msg('runtime.entry.commandFailed', { code: command.result.code });
    if (this.observationDiagnostic) return this.observationDiagnostic;
    const run = this.typedRun.settlement;
    if (run?.state === 'not-sent' || run?.state === 'unknown') return run.detail;
    const work = this.work.progress;
    if (work?.state === 'not-sent') return msg('runtime.entry.unsent', { reason: work.code ?? msg('work.unavailable') });
    if (work?.state === 'outcome-unknown') return msg('runtime.session.deliveryFailure', { diagnostic: work.code ?? '' });
    return '';
  }
  get commandUnresolved() {
    return this.unidentifiedCommand || this.commandAttempts.size > 0;
  }
  get workCommandUnresolved() {
    return this.workCommandsSending > 0 || this.unidentifiedWorkCommand
      || [...this.commandAttempts.values()].some(attempt => attempt.workDelivery)
      || this.snapshot.results.some(result => isWorkDeliveryCommand(result.command)
        && ['sending', 'queued', 'pending-interaction', 'outcome-unknown'].includes(result.state));
  }
  hidden = new Set<string>();
  order: string[] = [];
  private id?: string;
  private reading?: Promise<ControlSnapshot>;
  private syncing = false;
  private readonly listeners = new Set<() => void>();
  private stopped = false;
  private detachInspection?: { connection: DetachConnection; serial?: number; pending: boolean;
    read: Promise<DetachInspection | undefined> };
  private detachPending = false;
  private taskTabAction?: object;
  get taskTabActionPending() { return !!this.taskTabAction; }
  beginTaskTabAction() {
    if (this.taskTabAction) return;
    const action = this.taskTabAction = {};
    this.changed();
    return () => {
      if (this.taskTabAction !== action) return;
      this.taskTabAction = undefined;
      this.changed();
    };
  }
  private uncertainDetach?: DetachInspection;
  private referenceAdmissions = 0;
  private attachmentLease?: symbol;
  get sessionId() { return this.id; }
  get attachmentLocked() { return !!this.attachmentLease; }
  ownsAttachments(lease?: symbol) { return !!lease && lease === this.attachmentLease; }
  reserveAttachments() {
    if (this.stopped || this.tabClosing || this.snapshot.state !== 'ready'
      || this.assignmentLocked || this.attachmentLocked)
      throw new HubError(msg('runtime.control.finishAttachments'));
    this.attachmentLease = Symbol('attachment submission');
    this.changed();
    return this.attachmentLease;
  }
  releaseAttachments(lease: symbol) {
    if (this.attachmentLease === lease) { this.attachmentLease = undefined; this.changed(); }
  }
  constructor(private readonly emit: () => boolean | void, catalogs?: RunnerOptionCatalogs,
    private readonly observeAccountUsage?: (payload: unknown) => void,
    observationApplied?: WorkObservationListener) {
    const changed = this.changed;
    const run = (id: string, request: RunRequest) =>
      invoke<FeatureAdmission>('runner_feature', { id, request: { feature: 'run', request } });
    this.typedRun = new RunnerTypedRun(() => ({ session: this.id, snapshot: this.snapshot, closing: this.tabClosing }),
      run, controlTiming.completionMs, changed);
    this.recovery = new RunnerRecovery(undefined, false, {
      completionMs: controlTiming.completionMs,
      matchesAdmittedWork: (mode, reference) => this.work.matchesAdmittedWork(mode, reference),
      submit: request => invoke<FeatureAdmission>('runner_feature', { id: this.id, request: { feature: 'recovery', request } }),
    }, changed);
    this.brief = new RunnerBrief({
      identity: () => this.id && this.snapshot.features
        ? { session: this.id, generation: this.snapshot.features.generation,
          connection: this.snapshot.presentationGeneration } : undefined,
      available: (lease, statusOnly) => !this.stopped && !this.tabClosing && this.snapshot.state === 'ready'
        && (statusOnly || !this.assignmentLocked)
        && (!this.attachmentLease || this.attachmentLease === lease),
      stage: (id, body) => invoke<FeatureAdmission>('runner_feature', { id,
        request: { feature: 'brief', request: { operation: 'brief.stage', api_version: 1, body } } }),
      run,
      completionMs: controlTiming.completionMs,
      runCoverage: () => this.covers('run.changed') ? this.snapshot.subscription ?? undefined : undefined,
      observation: id => this.typedRun.observation(id),
      when: (read, timeout) => this.when(read, timeout),
    }, changed);
    this.images = new RunnerImages(changed);
    this.config = new RunnerConfigService({
      identity: () => this.id && this.snapshot.features
        ? { session: this.id, generation: this.snapshot.features.generation } : undefined,
      available: () => !this.stopped && !this.tabClosing && this.snapshot.state === 'ready',
      backgroundAvailable: () => this.observationFresh && !this.busy && !this.work.busy
        && !this.brief.blocked && !this.images.busy
        && !this.snapshot.features?.results.some(result => result.feature !== 'account_usage'
          && ['sending', 'queued', 'pending-interaction'].includes(result.state)),
      submit: (id, request) => invoke<FeatureAdmission>('runner_feature', { id, request: { feature: 'session_config', request } }),
    }, changed, catalogs);
    this.work = new RunnerWork({
      identity: () => this.id && this.snapshot.features
        ? { session: this.id, generation: this.snapshot.features.generation } : undefined,
      available: (operation, lease) => !this.stopped && (!this.tabClosing || operation === 'work.list') && this.snapshot.state === 'ready'
        && (operation === 'work.submit' ? !this.attachmentLease || this.ownsAttachments(lease)
          : !this.recovery.busy && !this.config.busy && (!this.images.busy || this.tabClosing && operation === 'work.list')
            && (operation !== 'work.list' || !this.otherControlBusy && !this.assignmentLocked
              && this.snapshot.observation?.selection.agent_id !== 'none')),
      submit: (id, request) => invoke<FeatureAdmission>('runner_feature', { id, request: { feature: 'work', request } }),
    }, changed, observationApplied);
  }
  start(id: string) {
    this.id = id;
    this.images.start(id);
  }
  covers(topic: string) { return !!this.snapshot.coverage?.includes(topic); }
  fresh(reuseCurrent = false): Promise<ControlSnapshot> {
    if (reuseCurrent && this.observationFresh && !this.work.busy && !this.config.busy) return Promise.resolve(this.snapshot);
    return this.reading ??= this.readObservation(reuseCurrent).finally(() => { this.reading = undefined; });
  }
  private async readObservation(reuseCurrent: boolean) {
    if (this.snapshot.state === 'connecting')
      await this.when(() => this.tabClosing || this.observationFailed || this.snapshot.state !== 'connecting' ? true : undefined);
    const available = () => this.snapshot.state === 'ready' && !this.work.busy && !this.config.busy;
    if (reuseCurrent && this.observationFresh && available()) return this.snapshot;
    const after = this.snapshot.observationSerial ?? 0, failed = this.snapshot.observationFailure?.requestId;
    if (this.snapshot.state === 'ready' && this.id) {
      try { await invoke('runner_refresh_observation', { id: this.id }); }
      catch (reason) { this.refreshDiagnostic = String(reason); this.changed(); throw reason; }
      const snapshot = await this.when(() => this.snapshot.state === 'disconnected'
        || this.snapshot.observationFailure && this.snapshot.observationFailure.requestId !== failed
        ? false : available() && this.snapshot.observationCurrent
          && (this.snapshot.observationSerial ?? 0) > after ? this.snapshot : undefined, controlTiming.refreshMs);
      if (snapshot) return snapshot;
      if (snapshot === undefined) {
        this.refreshDiagnostic = msg('runtime.control.freshUnavailable');
        this.changed();
      }
    }
    throw new HubError(this.snapshot.detail || this.observationDiagnostic || msg('runtime.control.freshUnavailable'));
  }
  get observationFresh() {
    return this.snapshot.state === 'ready' && this.snapshot.observationCurrent === true
      && this.covers('runner.observation.changed');
  }
  get authenticatedConnection(): DetachConnection | undefined {
    const { features, runnerSessionId, presentationGeneration: connectionGeneration, state } = this.snapshot;
    if (!this.id || this.stopped || this.tabClosing || state !== 'ready' || !runnerSessionId
      || connectionGeneration === undefined || !features) return;
    return { id: this.id, generation: features.generation, runnerSessionId, connectionGeneration };
  }
  get recoveryIdle() {
    const { observation, activity, deliveryIncomplete } = this.snapshot;
    return !!this.authenticatedConnection && this.observationFresh && activity === 'idle' && !deliveryIncomplete
      && observation?.execution.lifecycle_state === 'INTERACTIVE_READY' && !observation.execution.owned_execution_alive
      && !observation.execution.workflow_kind && observation.attention.suspension_status === 'inactive'
      && !observation.attention.foreground_interaction_active && !observation.attention.restart_confirmation_required
      && !observation.attention.termination_confirmation_active && !observation.attention.account_setup_required
      && !observation.attention.awaiting_user_command_reason && !this.otherControlBusyWithoutRecovery()
      && !this.assignmentLocked && !this.attachmentLocked && !this.config.busy && !this.work.writing && !this.brief.busy;
  }
  get detachConnection(): DetachConnection | undefined {
    const { features, observation } = this.snapshot;
    const capability = features?.workloadDetach;
    if (capability?.version !== 1
      || !capability.operations.includes('workload.detach.inspect') || !capability.operations.includes('workload.detach')
      || !capability.run_modes.some(mode => mode === observation?.run_mode
        && (mode === 'task-run' || mode === 'issue-run'))) return;
    return this.authenticatedConnection;
  }
  canDetachInspected(inspection: DetachInspection) {
    return !this.detachPending && !this.recovery.busy && same(this.detachConnection, inspection.connection)
      && this.snapshot.observation?.run_mode === inspection.selection.run_mode
      && !same(inspection, this.uncertainDetach);
  }
  inspectDetach(): Promise<DetachInspection | undefined> {
    const connection = this.detachConnection;
    if (!connection || this.detachPending) return Promise.resolve(undefined);
    const serial = this.snapshot.observationSerial, prior = this.detachInspection;
    if (prior && same(prior.connection, connection) && (prior.pending || prior.serial === serial)) return prior.read;
    const observation = this.snapshot.observation;
    const entry = { connection, serial, pending: true, read: this.readDetach(connection) };
    this.detachInspection = entry;
    void entry.read.finally(() => {
      entry.pending = false;
      if (same(observation, this.snapshot.observation)) entry.serial = this.snapshot.observationSerial;
    });
    return entry.read;
  }
  private async readDetach(connection: DetachConnection): Promise<DetachInspection | undefined> {
    const uncertain = this.uncertainDetach;
    const delivery = await this.sendDetachFeature(connection, { operation: 'workload.detach.inspect' });
    const result = 'result' in delivery ? delivery.result : undefined;
    if (result?.phase !== 'completed' || result.state !== 'accepted' || !record(result.reply)
      || result.reply.outcome_unknown !== false) {
      if (this.detachInspection?.connection === connection) this.detachInspection = undefined;
      return;
    }
    const selection = result.reply.selection;
    if (result.reply.available !== true || !record(selection)
      || !['task-run', 'issue-run'].includes(String(selection.run_mode))
      || selection.run_mode !== this.snapshot.observation?.run_mode
      || typeof selection.workload_id !== 'string' || !selection.workload_id
      || typeof selection.claim_id !== 'string' || !selection.claim_id
      || Object.keys(selection).length !== 3 || !same(this.detachConnection, connection)) return;
    const inspected = { connection, selection: Object.freeze(selection) as DetachSelection };
    if (!this.detachPending && this.uncertainDetach === uncertain && same(inspected, uncertain))
      this.uncertainDetach = undefined;
    if (this.canDetachInspected(inspected)) return inspected;
  }
  async detach(inspection: DetachInspection, recent?: ExportSelection): Promise<DetachDelivery> {
    if (!this.canDetachInspected(inspection)) return { state: 'not-sent', detail: msg('tabMenu.detachStale') };
    this.detachPending = true;
    this.detachInspection = undefined;
    try {
      const { connection, selection } = inspection;
      let delivery: DetachDelivery = { state: 'not-sent', detail: msg('tabMenu.detachStale') };
      const current = () => same(this.authenticatedConnection, connection);
      const started = await this.recovery.release(selection, current, async () => {
        if (!same(this.detachConnection, connection)) return 'rejected';
        delivery = await this.sendDetachFeature(connection, { operation: 'workload.detach', selection });
        const outcome = detachOutcome(delivery, selection);
        if (outcome === 'unknown') this.uncertainDetach = inspection;
        return outcome;
      }, recent);
      if (!started && this.recovery.code === 'RECOVERY_SAVE_FAILED')
        return { state: 'not-sent', detail: recoveryDetail(this.recovery.failure), recoveryFailure: true };
      return delivery;
    } finally { this.detachPending = false; }
  }
  private async sendDetachFeature(connection: DetachConnection, request: DetachRequest): Promise<DetachDelivery> {
    try {
      const admission = await invoke<FeatureAdmission>('runner_feature', { id: connection.id,
        request: { feature: 'workload_detach',
          request: { ...request, api_version: 1, connection_generation: connection.connectionGeneration } } });
      if (admission.state !== 'submitted')
        return { state: admission.state === 'not-sent' ? 'not-sent' : 'unknown', detail: admission.detail };
      if (admission.generation !== connection.generation) return { state: 'unknown' };
      const result = await this.when(() => {
        const { features, runnerSessionId, presentationGeneration } = this.snapshot;
        if (this.id !== connection.id || features?.generation !== connection.generation
          || runnerSessionId !== connection.runnerSessionId || presentationGeneration !== connection.connectionGeneration)
          return false as const;
        return features.results.find(r => r.id === admission.id && r.feature === 'workload_detach'
          && r.operation === request.operation && ['accepted', 'rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(r.state));
      }, controlTiming.completionMs);
      return result ? { result } : { state: 'unknown' };
    } catch { return { state: 'unknown' }; }
  }
  restoreDetachInspection(inspection: DetachInspection) {
    if (inspection === this.uncertainDetach) {
      this.uncertainDetach = undefined;
      this.detachInspection = undefined;
    }
  }
  get connectionFailed() {
    return this.snapshot.state === 'disconnected' || (this.snapshot.state === 'ready'
      && !this.snapshot.observation && !!this.snapshot.observationFailure);
  }
  private connectionOccurrence?: { key: string; source: object };

  connectionNotice(active: boolean, installationRoot: string) {
    if (!active || !this.connectionFailed) {
      this.connectionOccurrence = undefined;
      return;
    }
    const { state, detail, observationFailure, features } = this.snapshot;
    const failure = state === 'ready' ? observationFailure : undefined;
    const key = failure ? `${features?.generation}:${failure.requestId}` : 'disconnected';
    if (this.connectionOccurrence?.key !== key) this.connectionOccurrence = { key, source: {} };
    const diagnostic = failure
      ? msg('lifecycle.observationDiagnostic', { request: failure.requestId, code: failure.code ?? failure.status })
      : typeof detail === 'object' && detail.key === 'runtime.control.compatibility' ? detail.values?.detail : detail;
    return { source: this.connectionOccurrence.source,
      text: msg('lifecycle.connection', { diagnostic, location: installationRoot }) };
  }

  get observationFailed() { return !this.snapshot.observationCurrent && !!this.snapshot.observationFailure; }
  receive(message: unknown) {
    if (this.stopped || !this.id) return;
    const update = controlUpdate(message);
    if (!update) return;
    if (update.kind === 'notification') {
      this.receiveEvent(update.notification);
      return;
    }
    const { snapshot } = update;
    if (snapshot.state === 'disconnected') {
      this.stop(snapshot.detail, snapshot);
      return;
    }
    const previous = this.snapshot;
    this.snapshot = snapshot;
    if (snapshot.observationSerial !== previous.observationSerial) this.refreshDiagnostic = '';
    const subscriptionChanged = (snapshot.subscription ?? null) !== (previous.subscription ?? null);
    if (subscriptionChanged || this.covers('recovery.changed') !== !!previous.coverage?.includes('recovery.changed')
      || snapshot.features?.generation !== previous.features?.generation
      || snapshot.presentationGeneration !== previous.presentationGeneration
      || snapshot.runnerSessionId !== previous.runnerSessionId) this.recovery.invalidate();
    const workCovered = this.covers('work.changed');
    if (subscriptionChanged || workCovered !== !!previous.coverage?.includes('work.changed'))
      this.work.coverageChanged(workCovered);
    if (subscriptionChanged) {
      this.images.invalidate();
    }
    this.observeCommand();
    this.typedRun.observe();
    this.brief.observe(snapshot);
    const observation = snapshot.observation;
    this.config.observe(this.id, snapshot.state, snapshot.features, observation?.selection.agent_id,
      observation?.session_config?.current_account.profile_name ?? observation?.selection.account,
      observation && JSON.stringify([observation.selection, observation.run_mode,
        observation.target, observation.context_location, observation.attention.account_setup_required]),
      observation?.attention.account_setup_required, observation);
    this.work.observe(this.id, snapshot.state, snapshot.features, observation?.run_mode);
    this.changed();
  }
  private syncViews() {
    const snapshot = this.snapshot, observation = snapshot.observation;
    this.recovery.observeAllocation(this.work.latestLiveAllocation, snapshot.features?.generation);
    this.recovery.observe(snapshot.features, this.observationFresh && !this.tabClosing,
      !this.assignmentLocked && !this.attachmentLocked && !this.otherControlBusyWithoutRecovery()
        && !observation?.attention.foreground_interaction_active && !this.config.busy && !this.work.busy && !this.brief.busy,
      observation?.execution.lifecycle_state === 'INTERACTIVE_READY',
      observation?.attention.foreground_interaction_active === true, observation?.run_mode);
    void this.work.syncSubmission();
    const brief = this.brief.result;
    if (brief?.status === 'unknown') void this.brief.reconcile(brief, this.attachmentLease);
    if (!snapshot.deliveryIncomplete) this.work.syncInventory();
    this.images.observe(snapshot.generatedImagesSupported === true, snapshot.state === 'ready' && !snapshot.deliveryIncomplete,
      this.busy || !!observation?.attention.foreground_interaction_active);
    this.config.prepareOptions();
  }
  private receiveEvent({ topic, payload }: RunnerNotification) {
    if (!this.covers(topic)) return;
    switch (topic) {
      case 'account.usage.changed': this.observeAccountUsage?.(payload); return;
      case 'work.changed': this.work.receive(payload); break;
      case 'recovery.changed': this.recovery.receive(payload); break;
      case 'generated_images.changed': this.images.receive(payload); break;
      case 'brief.changed': this.brief.receiveBrief(payload); break;
      case 'run.changed': this.typedRun.receive(payload.run); this.brief.updateRun(); break;
      default: return;
    }
    this.changed();
  }
  private changed = () => {
    this.scheduleViews();
    for (const listener of this.listeners) listener();
    return this.emit();
  };
  private scheduleViews() {
    if (!this.syncing && !this.stopped) {
      this.syncing = true;
      queueMicrotask(() => {
        this.syncing = false;
        if (!this.stopped) {
          for (const listener of this.listeners) listener();
          this.syncViews();
        }
      });
    }
  }
  when<T>(read: () => T | undefined, timeout?: number): Promise<T | undefined> {
    return new Promise(resolve => {
      const finish = (value?: T) => { clearTimeout(timer); this.listeners.delete(wake); resolve(value); };
      const wake = () => { const value = read(); if (this.stopped || value !== undefined) finish(value); };
      const timer = timeout === undefined ? undefined : setTimeout(finish, timeout);
      this.listeners.add(wake);
      wake();
    });
  }
  private get pendingExceptAssignment() {
    return this.otherControlBusy || this.config.busy || this.work.writing || this.brief.busy;
  }
  get pending() { return this.assignmentLocked || this.pendingExceptAssignment; }
  get busy() { return this.tabClosing || this.pending; }
  get busyExceptAssignment() { return this.tabClosing || this.pendingExceptAssignment; }
  canRunTabCommand(text: string) {
    if (!this.observationFresh || this.stopped || !this.id || this.tabClosing
      || this.assignmentLocked || this.attachmentLocked || this.recovery.busy || this.config.busy
      || this.work.writing || this.brief.busy || this.otherControlBusyWithoutRecovery(text)) return false;
    if (text === '/auto-resume' || text === '/auto-resume off') {
      return flattenCommands(this.snapshot.observation?.commands ?? [])
        .some(command => command.id === 'auto_resume' && command.visible && command.enabled);
    }
    return commandNamed(this.snapshot, text)?.enabled === true;
  }
  private get otherControlBusy() {
    return this.attachmentLocked || this.otherControlBusyExceptAttachments;
  }
  private get otherControlBusyExceptAttachments() {
    return this.recovery.busy || this.otherControlBusyWithoutRecovery();
  }
  private otherControlBusyWithoutRecovery(tabCommand?: string) {
    const commandBlocked = tabCommand === undefined ? this.commandUnresolved
      : this.unidentifiedCommand || [...this.commandAttempts.values()].some(({ state, result }) => {
        if (!result || result.command === tabCommand) return true;
        // The native deadline retains the acknowledgement phase while final completion is unknown.
        const acknowledged = state === 'pending' && result.state === 'queued'
          || state === 'unknown' && result.state === 'outcome-unknown'
            && result.phase === 'queued' && result.code === 'CONTROL_COMPLETION_TIMEOUT';
        return !acknowledged;
      });
    return this.observationFresh && !!this.snapshot.observation?.attention.foreground_interaction_active
      || this.sending || commandBlocked || this.typedRun.pending || this.typedRun.uncertain || this.referenceAdmissions > 0
      || this.snapshot.results.some(result => result.state === 'sending' || result.state === 'pending-interaction'
        || (result.state === 'queued' && (tabCommand === undefined || result.command === tabCommand)))
      || (this.snapshot.references?.results.some(result => ['sending', 'queued', 'pending-interaction'].includes(result.state)) ?? false);
  }
  shortcuts() {
    const canonical = flattenCommands(this.snapshot.observation?.commands ?? [])
      .filter(command => command.visible && command.text.startsWith('/'));
    return [...this.order.map(text => canonical.find(command => command.text === text)).filter((item): item is RunnerCommand => !!item),
      ...canonical.filter(command => !this.order.includes(command.text))];
  }
  show(text: string, visible: boolean) {
    if (visible) this.hidden.delete(text); else this.hidden.add(text);
    this.changed();
  }
  move(text: string, offset: number) {
    const ordered = this.shortcuts().map(command => command.text);
    const index = ordered.indexOf(text), next = index + offset;
    if (index < 0 || next < 0 || next >= ordered.length) return;
    [ordered[index], ordered[next]] = [ordered[next], ordered[index]];
    this.order = ordered; this.changed();
  }
  private commandSession() {
    if (this.stopped || this.tabClosing || !this.id || this.snapshot.state !== 'ready')
      throw new HubError(msg('runtime.control.unavailable'));
    return this.id;
  }
  get canRunTyped() { return supportsRun(this.snapshot.features?.run); }
  submitCommand(text: string) {
    const run = typedRunArguments(text);
    return run !== undefined && this.snapshot.observation?.run_mode === 'issue-run' && this.canRunTyped
      ? this.runTyped(run) : this.command(text);
  }
  runTyped(text: string) {
    const session = this.commandSession();
    const features = this.snapshot.features;
    if (!features || !this.canRunTyped)
      throw new HubError(msg('runtime.control.unavailable'));
    // Runner applies the live Run gate, including its fresh IssueRun text admission.
    return this.typedRun.submit({ session, generation: features.generation }, text);
  }
  async command(text: string) {
    const id = this.commandSession();
    const generation = this.snapshot.features?.generation;
    const connection = this.snapshot.presentationGeneration;
    return this.commandAdmissions.enqueue(() => {
      if (this.commandSession() !== id || generation !== this.snapshot.features?.generation
        || connection !== this.snapshot.presentationGeneration)
        throw new HubError(msg('runtime.session.ownershipChanged'));
      return this.admitCommand(id, generation, text);
    });
  }
  private async admitCommand(id: string, generation: number | undefined, text: string) {
    const workDelivery = isWorkDeliveryCommand(text);
    if (workDelivery) this.workCommandsSending++;
    this.sending = true; this.changed();
    try {
      const admission = await invoke<FeatureAdmission>('runner_command', { id, command: text });
      const attempt: CommandAttempt = { admission, workDelivery, state: admission.state === 'submitted' ? 'pending'
        : admission.state === 'not-sent' ? 'not-sent' : 'unknown' };
      this.commandAttempt = attempt;
      this.sending = false;
      if (admission.state === 'submitted') {
        if (this.id === id && generation === admission.generation && generation === this.snapshot.features?.generation)
          this.commandAttempts.set(admission.id, attempt);
        else { attempt.state = 'unknown'; this.unidentifiedCommand = true; }
      } else if (admission.state === 'outcome-unknown') this.unidentifiedCommand = true;
      if (workDelivery && attempt.state === 'unknown') this.unidentifiedWorkCommand = true;
      this.observeCommand();
      return attempt;
    }
    catch (reason) {
      const attempt: CommandAttempt = { admission: { state: 'outcome-unknown', detail: String(reason) }, workDelivery, state: 'unknown' };
      this.commandAttempt = attempt;
      this.unidentifiedCommand = true;
      this.unidentifiedWorkCommand ||= workDelivery;
      this.sending = false;
      return attempt;
    } finally {
      if (workDelivery) this.workCommandsSending--;
      this.changed();
    }
  }
  async interaction(request: InteractionRequest) {
    const id = this.id, generation = this.snapshot.features?.generation;
    if (this.stopped || this.tabClosing || !id || !generation || !this.snapshot.features?.interaction)
      return { state: 'not-sent', code: 'INTERACTION_UNAVAILABLE', reply: undefined };
    const unavailable = { state: 'outcome-unknown' as const, detail: 'INTERACTION_RECEIPT_UNAVAILABLE' };
    const admission = await invoke<FeatureAdmission>('runner_feature', {
      id, request: { feature: 'interaction', request: { ...request, api_version: 1 } },
    }).catch(() => unavailable);
    if (admission.state !== 'submitted') return { state: admission.state, code: admission.detail, reply: undefined };
    if (admission.generation !== generation) return { state: unavailable.state, code: unavailable.detail, reply: undefined };
    const result = await this.when(() => {
      if (this.id !== id || this.snapshot.features?.generation !== generation) return false as const;
      const receipt = this.snapshot.features.results.find(r => r.id === admission.id
        && r.feature === 'interaction' && r.operation === request.operation);
      if (receipt && (receipt.phase === 'completed' || ['rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(receipt.state)))
        return receipt;
    }, controlTiming.completionMs);
    return result || { state: unavailable.state, code: unavailable.detail, reply: undefined };
  }
  supportsAccountUsage(root: string, account: AccountIdentity, ...operations: UsageOperation[]) {
    const { state, features } = this.snapshot;
    const capability = features?.accountUsage;
    return !this.stopped && !this.tabClosing && !!this.id && state === 'ready'
      && !!features?.runnerRoot && sameInstallation(features.runnerRoot, root) && capability?.version === 1
      && operations.every(operation => capability.operations.includes(operation)
        && (operation === refreshUsage ? capability.refresh_providers
          : account.agent_id === 'codex' ? capability.reset_credit_providers : []).includes(account.agent_id));
  }
  async accountUsage(request: UsageRequest, root: string): Promise<{
    state: FeatureResult['state']; reply?: UsageReply; code?: string | null;
  }> {
    if (!this.supportsAccountUsage(root, request.account, request.operation)) return { state: 'not-sent' };
    const id = this.id, generation = this.snapshot.features?.generation;
    const unknown = { state: 'outcome-unknown' } as const;
    const settled = new Map<number, FeatureResult>();
    const current = () => this.id === id && this.snapshot.features?.generation === generation;
    const capture = () => {
      if (!current()) return;
      for (const result of this.snapshot.features?.results ?? []) {
        if (result.feature === 'account_usage' && result.operation === request.operation
          && ['accepted', 'rejected', 'failure', 'outcome-unknown', 'not-sent'].includes(result.state))
          settled.set(result.id, result);
      }
    };
    this.listeners.add(capture);
    try {
      const admission = await invoke<FeatureAdmission>('runner_feature', {
        id, request: { feature: 'account_usage', request: { ...request, api_version: 1 } },
      });
      if (admission.state !== 'submitted') return { state: admission.state };
      if (admission.generation !== generation || !current()) return unknown;
      const result = await this.when(() => {
        capture();
        return settled.get(admission.id) ?? (!current() || this.snapshot.state === 'disconnected' ? false : undefined);
      }, controlTiming.completionMs);
      return result ? { state: result.state, code: result.code, reply: result.reply as UsageReply | undefined } : unknown;
    } catch {
      return unknown;
    } finally {
      this.listeners.delete(capture);
    }
  }
  private observeCommand() {
    for (const [id, attempt] of this.commandAttempts) {
      if (attempt.admission.state !== 'submitted' || attempt.admission.generation !== this.snapshot.features?.generation) {
        attempt.state = 'unknown';
        this.unidentifiedWorkCommand ||= attempt.workDelivery;
        this.commandAttempts.delete(id);
        continue;
      }
      const result = this.snapshot.results.find(result => result.id === id);
      if (result) attempt.result = result;
      if (result?.state === 'not-sent') {
        attempt.state = 'not-sent';
        this.commandAttempts.delete(id);
      } else if (result && (['rejected', 'failure'].includes(result.state)
        || result.state === 'accepted' && result.phase === 'completed')) {
        attempt.state = 'completed';
        this.commandAttempts.delete(id);
      } else if (result?.state === 'outcome-unknown' || this.snapshot.state === 'disconnected') attempt.state = 'unknown';
    }
  }
  async stageImage(blob: Blob, lease?: symbol) {
    const id = this.id;
    const blocked = () => this.tabClosing || this.assignmentLocked;
    if (this.stopped || !id || blocked()
      || this.attachmentLease !== lease || !this.snapshot.clipboardStaging || !this.snapshot.references?.capability)
      throw new HubError(msg('runtime.control.clipboardRequires'));
    if (blob.type !== 'image/png' || !blob.size || blob.size > clipboardMaxBytes)
      throw new HubError(msg('runtime.control.clipboardUnsupported'));
    const png = new Uint8Array(await blob.arrayBuffer());
    if (![137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => png[index] === byte))
      throw new HubError(msg('runtime.control.clipboardInvalid'));
    if (this.stopped || id !== this.id || blocked()
      || this.attachmentLease !== lease || this.snapshot.state !== 'ready')
      throw new HubError(msg('runtime.control.ownerUnavailable'));
    const path = await invoke<string>('runner_stage_clipboard', { id, png: Array.from(png) });
    return { path, sessionId: id };
  }
  async reference(request: ReferenceRequest, owningSession?: string, lease?: symbol): Promise<ReferenceAdmission> {
    const id = this.id;
    if (this.tabClosing && request.operation !== 'references.list')
      throw new HubError(msg('tabs.closing'));
    if (owningSession && owningSession !== id)
      return { state: 'failure', detail: msg('runtime.control.ownerChanged') };
    if (this.stopped || !id || this.snapshot.state !== 'ready' || !this.snapshot.references?.capability)
      throw new HubError(msg('runtime.control.referenceUnavailable'));
    if (this.assignmentLocked && request.operation !== 'references.list')
      throw new HubError(msg('runtime.control.entryHolds'));
    if (this.attachmentLease && this.attachmentLease !== lease)
      throw new HubError(msg('runtime.control.attachmentsLocked'));
    if (request.operation === 'references.remove' && !this.snapshot.references?.removalCapability)
      return { state: 'failure', detail: msg('runtime.control.manualRemoval') };
    this.referenceAdmissions++; this.changed();
    try { return await invoke<ReferenceAdmission>('runner_reference', { id, request }); }
    finally { this.referenceAdmissions--; this.changed(); }
  }
  stop(detail: HubText = msg('runtime.control.processExited'), finalSnapshot?: ControlSnapshot) {
    this.stopped = true;
    this.images.stop();
    this.sending = false;
    const final = finalSnapshot ?? this.snapshot;
    const message = final.detail ?? (final.observation ? detail
      : msg('runtime.control.compatibility', { detail }));
    this.snapshot = { ...final, state: 'disconnected', detail: message,
      references: final.references && { ...final.references,
        results: final.references.results.map(result => ['sending', 'queued', 'pending-interaction'].includes(result.state)
          ? { ...result, state: 'outcome-unknown' } : result) },
      results: final.results.map(result => ['sending', 'queued', 'pending-interaction'].includes(result.state)
        ? { ...result, state: 'outcome-unknown' } : result) };
    this.observeCommand();
    this.typedRun.observe();
    this.brief.observe(this.snapshot);
    if (this.id) this.config.observe(this.id, 'disconnected', this.snapshot.features);
    this.config.close();
    if (this.id) this.work.observe(this.id, 'disconnected', this.snapshot.features);
    this.recovery.close();
    this.work.close();
    this.changed();
  }
}

export function flattenCommands(commands: RunnerCommand[]): RunnerCommand[] {
  return commands.flatMap(command => [command, ...flattenCommands(command.children)]);
}
export function commandNamed(snapshot: ControlSnapshot, text: string) {
  return flattenCommands(snapshot.observation?.commands ?? []).find(command => command.text === text && command.visible);
}

export function autoResumeOff(observation?: RunnerObservation) {
  return observation?.auto_resume?.enabled === false && observation.auto_resume.phase === 'off';
}
