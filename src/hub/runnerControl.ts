import { msg, HubError, type HubText } from './i18n';
import { sessionInvoke as invoke } from './hubAttachment';
import type { ReferenceSnapshot } from './referenceSelection';
import { RunnerImages } from './runnerImages';
import { RunnerConfigService } from './RunnerConfigService';
import type { CatalogDestination } from './RunnerOptionCatalogs';
import { issueUserAction, RunnerWork, stoppedTaskRecovery, TaskOperations, type TaskOperation, type WorkObservationListener } from './runnerWork';
import { RunnerBrief } from './RunnerBrief';
import { RunnerTypedRun } from './RunnerTypedRun';
import { isDesignMode, productCheckpoint, type RunRequest } from './runnerRunContract';
import { RunnerRecovery } from './RunnerRecovery';
import { currentProductReference } from './workloadManagement';
import { executionActive } from './RunnerRestarts';
import { deliveryDiagnostic } from './runnerSubmission';
import { same, type FeatureSnapshot, type ObservedConfig, type QualifiedModel } from './runnerConfigContract';
import { controlUpdate, type RunnerNotification } from './RunnerEvents';
import { RunnerCommands } from './RunnerCommands';
import { RunnerLanguage } from './RunnerLanguage';
import { RunnerInteraction } from './RunnerInteraction';
import { RunnerAccountUsage } from './RunnerAccountUsage';
import { RunnerAttachments } from './RunnerAttachments';
export type ScopedDestination = { session_id: string; generation_id: string; exec_run_id: string };
import { RunnerDetach } from './RunnerDetach';
import { controlTiming, submitRunnerFeature, type AuthenticatedRunnerConnection, type RunnerControlConnection } from './runnerControlTransport';

export type RunnerCommand = {
  id: string; text: string; aliases: string[]; parent_id: string | null;
  visible: boolean; enabled: boolean; disabled_reason: string; description: string; children: RunnerCommand[];
};
export type DirectUserAction = {
  kind: 'browser_authentication'; request_id: string; waiting_since: string;
  state: 'waiting' | 'responded' | 'cancelled';
};
export type IssueRunUserAction = {
  schema_version: 'issue-run-user-action-v1'; status: 'required' | 'not_required' | 'unknown';
  issue_run_id: string; state_revision: number | null;
  requirements: { kind: 'clarification' | 'approval' | 'discussion' | 'dialogue' | 'human_request'; request_key: string; request_version: string;
    work_group_id: string; waiting_since: string }[];
};
export type IssueRunExecutionOwnership = {
  schema_version: 'issue-run-execution-ownership-v1'; issue_run_id: string;
  state_revision: number | null; status: 'present' | 'absent' | 'unknown';
};
export type IssueRunActivityGroups = { active: number; suspended: number };
export type RunnerObservation = {
  task_operations?: TaskOperation[];
  account_exhaustion?: boolean | null;
  auto_resume?: { enabled?: boolean | null; phase?: string | null; mode?: string | null } | null;
  session_config?: ObservedConfig;
  brief_staging?: { revision: number; count: number };
  configured_startup_agent_id?: 'codex' | 'claude' | 'none' | null;
  direct_user_action?: DirectUserAction | null;
  issue_run_user_action?: IssueRunUserAction | null;
  issue_run_execution_ownership?: IssueRunExecutionOwnership;
  issue_run_pause_status?: 'inactive' | 'pending' | 'paused' | 'contained';
  issue_run_activity_groups?: IssueRunActivityGroups;
  issue_run_group_resume?: import('./GroupResumes').GroupObservation;
  subagent_run?: { session_state: string; subagent_run_id: string;
    selection?: { profile: string; model: string; reasoning_effort: string; service_tier: string;
      target: { owner: string; project: string } | null; source: string } | null;
    input_ready?: boolean; active?: boolean;
    invocation_id: string; role_id?: string; workload_name?: string; runner_session_id?: string };
  issue_run_execution?: {
    schema_version: 'issue-run-execution-v1'; status: 'running' | 'idle' | 'unknown' | 'unsupported';
    issue_run_id: string; state_revision: number | null;
    interpreter: { invocation_id: string; launch_generation: number; thread_id: string;
      turn_id: string; instance_id: string } | null;
  };
  design_run?: import('./runnerRunContract').DesignObservation | null;
  language_run?: import('./languageRun').LanguageView | null;
  art_run?: import('./runnerRunContract').ArtObservation | null;
  run_mode: string;
  target: { binding_state: string; owner: string; project: string };
  context_location?: { kind: 'direct_root'; path: string }
    | ({ kind: 'target'; label: string } & RunnerObservation['target']) | { kind: 'unbound' };
  selection: { agent_id?: string; model_selection?: QualifiedModel; account: string; model: string; reasoning_effort: string; service_tier: string; source: string;
    next_model: string; next_reasoning_effort: string; next_service_tier: string };
  scoped_direct?: { scoped_destination: ScopedDestination | null; active_text_input: boolean;
    active_reference_input: boolean; allowed_commands: string[] };
  execution: { lifecycle_state: string; owned_execution_alive: boolean; workflow_kind: string;
    active_text_input?: boolean; active_reference_input?: boolean;
    task_phase_active?: boolean; recovery_supervision_active?: boolean; task_authority_retained?: boolean;
    fresh_work_eligible?: boolean; work_disposition?: string; work_blocker?: string;
    work_blocking_reason?: string; work_next_command?: string };
  attention: { foreground_interaction_active: boolean; restart_confirmation_required: boolean;
    termination_confirmation_active: boolean; account_setup_required: boolean; awaiting_user_command_reason: string;
    suspension_status: string; suspension_reason: string };
  commands: RunnerCommand[];
};
export type ControlResult = {
  concepts?: Record<string, Record<string, import('./runnerRunContract').Applicability>>;
  domains?: string[]; subjects?: { id: string; label?: string; registered: boolean }[];
  stage?: string; availability?: { id: string; code: string; reason: string }[];
  art?: import('./runnerRunContract').ArtObservation;
  publicationRevision?: string; outcome?: string; userInputRequired?: boolean;
  task_operation?: TaskOperation; id: number; command: string; presentation_disposition?: unknown;
  diagnostics?: string[];
  phase?: string | null;
  ticket?: string;
  userPauseStatus?: 'pending';
  executionCompleted?: boolean;
  executionOutcome?: string;
  acceptedWorkGroupIds?: string[];
  groupResults?: import('./GroupResumes').GroupResult[];
  issueRunId?: string;
  reportId?: string;
  state: 'sending' | 'queued' | 'pending-interaction' | 'accepted' | 'rejected' | 'failure' | 'not-sent' | 'outcome-unknown'; code?: string;
  ownerStatus?: string | null; changed?: boolean | number | null; settingsChangeCount?: boolean | number | null };
type TaskTabAction = { settlement?: AuthenticatedRunnerConnection; requestId?: number };
export type RunnerActivity = 'idle' | 'running' | 'attention' | 'suspended' | 'mixed' | 'unknown';

export type ControlSnapshot = { task_operations?: TaskOperation[]; state: 'connecting' | 'ready' | 'disconnected';
  activity?: RunnerActivity;
  activityCurrent?: boolean; deliverySerial?: number;
  observation?: RunnerObservation; results: ControlResult[]; detail?: HubText;
  runnerSessionId?: string | null;
  observationFailure?: { decodeError?: string; requestId: number; status: string; phase: string | null; code: string | null } | null;
  observationSerial?: number; observationAgeMs?: number | null; references?: ReferenceSnapshot; clipboardStaging?: boolean;
  observationCurrent?: boolean; coverage?: string[]; subscription?: number | null;
  deliveryIncomplete?: boolean; controlFailure?: string | null;
  structuredActivity?: import('./runnerStructuredActivity').ActivityCapability;
  activityPresentationSeconds?: number;
  generatedImageInventory?: { retainedWorkPage: boolean };
  generatedImagesSupported?: boolean; presentationContent?: boolean; presentationSupported?: boolean; presentationGeneration?: number;
  generatedImageFiles?: { retainedWorkPage: boolean };
  terminalGeometrySupported?: boolean; terminalGeometryRecoverySupported?: boolean; features?: FeatureSnapshot };

export class RunnerControl {
  readonly images: RunnerImages;
  readonly config: RunnerConfigService;
  readonly work: RunnerWork;
  readonly operations = new TaskOperations();
  readonly brief: RunnerBrief;
  readonly typedRun: RunnerTypedRun;
  readonly recovery: RunnerRecovery;
  snapshot: ControlSnapshot = { state: 'connecting', results: [] };
  get activityCurrent() {
    const s = this.snapshot;
    return s.state === 'ready' && !s.deliveryIncomplete && this.covers('runner.observation.changed')
      && (s.activityCurrent ?? (s.observationCurrent || !s.observation));
  }
  get activityPresentation() {
    const { activity, observation } = this.snapshot;
    if (!this.activityCurrent) return { activity: 'unknown' as const, observation: undefined };
    if (activity !== 'attention' && activity !== 'mixed' && this.operations.executing)
      return { activity: 'running' as const, observation };
    if (activity === 'idle' && observation && (executionActive(observation)
      || observation.run_mode === 'issue-run' && observation.issue_run_execution_ownership?.status === 'present'))
      return { activity: 'unknown' as const, observation: undefined };
    if (observation?.run_mode === 'issue-run') {
      const { issue_run_user_action: action, issue_run_execution: interpreter,
        issue_run_execution_ownership: owner } = observation;
      const signals = [action, interpreter, owner].filter(signal => signal?.issue_run_id);
      if (signals.some(signal => signal?.issue_run_id !== signals[0]?.issue_run_id
        || signal?.state_revision != null && signals[0]?.state_revision != null
          && signal.state_revision !== signals[0].state_revision))
        return { activity: 'unknown' as const, observation: undefined };
      // Work can reach the Hub before the matching Activity. Command readiness
      // cannot resolve an interruption at the same or an earlier Issue revision.
      if (activity === 'idle') {
        const stop = this.work.interruptedIssue;
        if (stop?.interruption_event_id && stop.started_event_id && signals.every(signal =>
          signal?.issue_run_id === stop.work_id?.id && (signal?.state_revision ?? 0) <= stop.owner_revision))
          return { activity: 'suspended' as const, observation };
      }
    }
    return { activity, observation };
  }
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
  private refreshDiagnostic: HubText = '';
  get observationDiagnostic(): HubText {
    const failure = this.snapshot.observationFailure;
    if (failure?.decodeError) return failure.decodeError;
    return failure ? msg(failure.status === 'timeout' ? 'runtime.entry.observeTimeout' : 'runtime.entry.observeFailed', {
      request: failure.requestId, code: failure.code ?? failure.status,
    }) : this.refreshDiagnostic;
  }
  get observationNotice() {
    const { state, presentationGeneration, runnerSessionId, features, observationFailure } = this.snapshot;
    const text = this.observationDiagnostic;
    if (!text || state !== 'ready') return;
    return { text, key: JSON.stringify([presentationGeneration, runnerSessionId, features?.generation,
      observationFailure?.requestId]), tone: observationFailure?.status === 'timeout' ? 'warning' as const : 'error' as const };
  }
  get communicationDiagnostic(): HubText {
    const { state, detail } = this.snapshot;
    if (state === 'disconnected') return detail || msg('runtime.control.unavailable');
    const command = this.commands.diagnostic;
    if (command !== undefined) return command;
    if (this.observationDiagnostic) return this.observationDiagnostic;
    const run = this.typedRun.settlement;
    if (run?.state === 'not-sent' || run?.state === 'unknown') return run.detail;
    const work = this.work.progress;
    if (work?.state === 'not-sent') return msg('runtime.entry.unsent', { reason: deliveryDiagnostic(work) || msg('work.unavailable') });
    if (work?.state === 'outcome-unknown') return msg('runtime.session.deliveryFailure', { diagnostic: deliveryDiagnostic(work) || '' });
    return '';
  }
  private id?: string;
  private reading?: Promise<ControlSnapshot>;
  private syncing = false;
  private readonly listeners = new Set<() => void>();
  private stopped = false;
  private taskTabAction?: TaskTabAction;
  get taskTabActionPending() { return !!this.taskTabAction; }
  get settlementActivity() {
    const action = this.taskTabAction;
    if (!action?.settlement || !same(action.settlement, this.authenticatedConnection)) return;
    if (action.requestId === undefined) return 'preparing';
    const { activity, features } = this.snapshot;
    const receipt = features?.results.find(r => r.id === action.requestId
      && r.feature === 'workload_actions' && r.operation === 'workload.settle');
    if (receipt && !['sending', 'queued', 'pending-interaction'].includes(receipt.state)) return;
    if (activity === 'attention' || receipt?.state === 'pending-interaction') return 'attention';
    if (activity === 'running' || receipt?.state === 'queued') return 'submitted';
    return 'sending';
  }
  beginTaskTabAction(settlement?: AuthenticatedRunnerConnection) {
    if (this.taskTabAction) return;
    const action: TaskTabAction = { settlement };
    this.taskTabAction = action;
    this.changed();
    return Object.assign(() => {
      if (this.taskTabAction !== action) return;
      this.taskTabAction = undefined;
      this.changed();
    }, { submitted: (requestId: number) => {
      if (this.taskTabAction !== action) return;
      action.requestId = requestId;
      this.changed();
    } });
  }
  readonly commands: RunnerCommands;
  readonly interactions: RunnerInteraction;
  readonly language: RunnerLanguage;
  readonly detachments: RunnerDetach;
  readonly accountUsage: RunnerAccountUsage;
  readonly attachments: RunnerAttachments;

  get sessionId() { return this.id; }

  constructor(private readonly emit: () => boolean | void, catalogs?: CatalogDestination,
    observeAccountUsage?: (payload: unknown) => void,
    observationApplied?: WorkObservationListener,
    private readonly ownsAssignment: (token: symbol) => boolean = () => false) {
    const changed = this.changed;
    const control = this;
    const connection: RunnerControlConnection = {
      get snapshot() { return control.snapshot; },
      get sessionId() { return control.id; },
      get availableSession() {
        return !control.stopped && !control.tabClosing && control.snapshot.state === 'ready' ? control.id : undefined;
      },
      get authenticated() { return control.authenticatedConnection; },
      get stopped() { return control.stopped; },
      get tabClosing() { return control.tabClosing; },
      get assignmentLocked() { return control.assignmentLocked; },
      subscribe: listener => {
        this.listeners.add(listener);
        return () => { this.listeners.delete(listener); };
      },
      when: (read, timeout) => this.when(read, timeout),
    };
    this.attachments = new RunnerAttachments(connection, changed);
    this.interactions = new RunnerInteraction(connection);
    this.language = new RunnerLanguage(connection, this.interactions, () => this.fresh(false, controlTiming.completionMs), changed);
    this.accountUsage = new RunnerAccountUsage(connection, observeAccountUsage);
    const run = (id: string, request: RunRequest, ticket?: string) =>
      submitRunnerFeature(id, 'run', request, ticket);
    this.typedRun = new RunnerTypedRun(() => ({ session: this.id, snapshot: this.snapshot, closing: this.tabClosing }),
      run, controlTiming.completionMs, changed);
    this.recovery = new RunnerRecovery(undefined, false, {
      completionMs: controlTiming.completionMs,
      matchesAdmittedWork: (mode, reference) => this.work.matchesAdmittedWork(mode, reference),
      submit: request => submitRunnerFeature(this.id, 'recovery', request),
      refreshProduct: reference => currentProductReference(reference, this.snapshot.features?.runnerRoot ?? undefined),
    }, changed);
    this.commands = new RunnerCommands(connection, this.typedRun, changed, () => this.fresh(), () => {
      const ref = this.recovery.connectedReference;
      return ref?.family === 'task-run' ? ref.task_number : undefined;
    });
    this.detachments = new RunnerDetach(connection, this.recovery, () =>
      !this.observationFresh || this.taskTabActionPending || this.operations.processing || this.otherControlBusyWithoutRecovery()
      || this.assignmentLocked || this.config.busy || this.work.writing || this.brief.busy
      || this.snapshot.observation?.attention.termination_confirmation_active === true, changed);
    this.brief = new RunnerBrief({
      identity: () => this.id && this.snapshot.features
        ? { session: this.id, generation: this.snapshot.features.generation,
          connection: this.snapshot.presentationGeneration } : undefined,
      available: (lease, statusOnly) => !this.stopped && !this.tabClosing && this.snapshot.state === 'ready'
        && (statusOnly || !this.assignmentLocked)
        && (!this.attachments.lease || this.attachments.lease === lease),
      stage: (id, body, ticket) => submitRunnerFeature(id, 'brief', { operation: 'brief.stage', api_version: 1, body }, ticket),
      run,
      completionMs: controlTiming.completionMs,
      runCoverage: () => this.covers('run.changed') ? this.snapshot.subscription ?? undefined : undefined,
      observation: id => this.typedRun.observation(id),
      when: (read, timeout) => this.when(read, timeout),
    }, changed);
    this.images = new RunnerImages(() => this.scheduleViews());
    this.config = new RunnerConfigService({
      connection: () => JSON.stringify([this.snapshot.runnerSessionId, this.snapshot.presentationGeneration]),
      identity: () => this.id && this.snapshot.features
        ? { session: this.id, generation: this.snapshot.features.generation } : undefined,
      available: () => !this.stopped && !this.tabClosing && this.snapshot.state === 'ready',
      backgroundAvailable: () => this.observationFresh && !this.busy && !this.work.busy
        && !this.brief.blocked && !this.images.busy
        && !this.snapshot.features?.results.some(result => result.feature !== 'account_usage'
          && ['sending', 'queued', 'pending-interaction'].includes(result.state)),
      submit: (id, request) => submitRunnerFeature(id, 'session_config', request),
    }, changed, catalogs);
    this.work = new RunnerWork({
      whenAvailable: (ready, timeout) => this.when(ready, timeout),
      supervisedTask: () => this.observationFresh && !this.snapshot.deliveryIncomplete && stoppedTaskRecovery(this.snapshot)
        ? this.recovery.connectedReference : undefined,
      identity: () => this.id && this.snapshot.features
        ? { session: this.id, generation: this.snapshot.features.generation } : undefined,
      available: (operation, lease) => !this.stopped && (!this.tabClosing || operation === 'work.list') && this.snapshot.state === 'ready'
        && (operation === 'work.submit' ? !this.attachments.lease || this.attachments.owns(lease)
          : !this.recovery.busy && !this.config.busy && (!this.images.busy || this.tabClosing && operation === 'work.list')
            && (operation !== 'work.list' || !this.otherControlBusy && !this.assignmentLocked
              && this.snapshot.observation?.selection.agent_id !== 'none')),
      submit: (id, request, ticket) => submitRunnerFeature(id, 'work', request, ticket),
    }, changed, observationApplied);
  }
  start(id: string) {
    this.id = id;
    this.images.start(id);
  }
  covers(topic: string) { return !!this.snapshot.coverage?.includes(topic); }
  fresh(reuseCurrent = false, timeout: number = controlTiming.refreshMs): Promise<ControlSnapshot> {
    if (reuseCurrent && this.observationFresh && !this.work.busy && !this.config.busy) return Promise.resolve(this.snapshot);
    return this.reading ??= this.readObservation(reuseCurrent, timeout).finally(() => { this.reading = undefined; });
  }
  private async readObservation(reuseCurrent: boolean, timeout: number) {
    if (this.snapshot.state === 'connecting')
      await this.when(() => this.tabClosing || this.observationFailed || this.snapshot.state !== 'connecting' ? true : undefined);
    const available = () => this.snapshot.state === 'ready' && !this.work.busy && !this.config.busy;
    if (reuseCurrent && this.observationFresh && available()) return this.snapshot;
    const after = this.snapshot.observationSerial ?? 0, failed = this.snapshot.observationFailure?.requestId;
    const binding = this.authenticatedConnection;
    const current = () => same(binding, this.authenticatedConnection);
    const recovered = () => this.snapshot.observationCurrent && (this.snapshot.observationSerial ?? 0) > after;
    if (this.snapshot.state === 'ready' && this.id) {
      try { await invoke('runner_refresh_observation', { id: this.id }); }
      catch (reason) {
        if (current() && !recovered()) { this.refreshDiagnostic = String(reason); this.changed(); }
        throw reason;
      }
      const snapshot = await this.when(() => !current() || this.snapshot.state === 'disconnected'
        || this.snapshot.observationFailure && this.snapshot.observationFailure.requestId !== failed
        ? false : available() && recovered() ? this.snapshot : undefined, timeout);
      if (snapshot) return snapshot;
      if (snapshot === undefined && current() && !recovered()) {
        this.refreshDiagnostic = msg('runtime.control.freshUnavailable');
        this.changed();
      }
    }
    throw new HubError(this.snapshot.detail || this.observationDiagnostic || msg('runtime.control.freshUnavailable'));
  }
  get observationFresh() {
    return this.snapshot.state === 'ready' && !this.snapshot.deliveryIncomplete && this.snapshot.observationCurrent === true
      && this.covers('runner.observation.changed');
  }
  get recoveryExecutingMode() {
    const { observation, activity, deliveryIncomplete } = this.snapshot;
    if (!this.observationFresh || deliveryIncomplete || !observation) return;
    const mode = observation.run_mode;
    if (this.work.hasExecution(mode) || executionActive(observation, activity)) return mode;
  }
  get freshWork() {
    const execution = this.observationFresh && !this.snapshot.deliveryIncomplete
      ? this.snapshot.observation?.execution : undefined;
    if (execution?.fresh_work_eligible === true) return { state: 'available' } as const;
    if (execution?.fresh_work_eligible !== false) return { state: 'unverified' } as const;
    const reason = [execution.work_blocking_reason || execution.work_blocker, execution.work_next_command]
      .filter(Boolean).join('\n');
    return { state: 'blocked', reason } as const;
  }
  get authenticatedConnection(): AuthenticatedRunnerConnection | undefined {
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
      && !this.assignmentLocked && !this.attachments.locked && !this.config.busy && !this.work.writing && !this.brief.busy;
  }
  get connectionFailed() { return this.snapshot.state === 'disconnected'; }
  private readonly disconnectNotice = {};

  connectionNotice(active: boolean, installationRoot: string) {
    if (!active || !this.connectionFailed) return;
    return { source: this.disconnectNotice,
      text: msg('lifecycle.connection', { diagnostic: this.snapshot.detail, location: installationRoot }) };
  }

  get observationFailed() { return !this.snapshot.observationCurrent && !!this.snapshot.observationFailure; }
  activityChanged?: (event: import('./runnerStructuredActivity').ActivityWake) => void;
  receive(message: unknown) {
    if (this.stopped || !this.id) return;
    const update = controlUpdate(message);
    if (!update) return;
    if (update.kind === 'activityChanged') {
      if (update.generation === this.snapshot.presentationGeneration) this.activityChanged?.(update);
      return;
    }
    if (update.kind === 'notification') {
      this.receiveEvent(update.notification);
      return;
    }
    const { snapshot } = update;
    const previous = this.snapshot;
    // A successor hello rotates presentationGeneration even when feature
    // receipts survive. Equal serials still carry independent control updates.
    const generation = snapshot.presentationGeneration ?? 0;
    const current = previous.presentationGeneration ?? 0;
    if (generation < current || generation === current && (
      snapshot.deliverySerial !== undefined && previous.deliverySerial !== undefined
        && snapshot.deliverySerial < previous.deliverySerial ||
      snapshot.runnerSessionId && previous.runnerSessionId && snapshot.runnerSessionId !== previous.runnerSessionId
      || (snapshot.observationSerial ?? 0) < (previous.observationSerial ?? 0)
    )) return;
    const lost = snapshot.state === 'disconnected';
    const rotated = generation !== current || previous.runnerSessionId !== snapshot.runnerSessionId;
    if (rotated) this.refreshDiagnostic = '';
    if (lost) {
      this.stop(snapshot.detail ?? msg('runtime.control.unavailable'), snapshot);
      return;
    }
    const before = previous.observation?.issue_run_user_action;
    const next = snapshot.observation?.issue_run_user_action;
    const regressedWait = generation === current && snapshot.runnerSessionId === previous.runnerSessionId
      && previous.observation && snapshot.observation?.run_mode === 'issue-run'
      && before?.issue_run_id && before.issue_run_id === next?.issue_run_id
      && before.state_revision !== null && next.state_revision !== null && next.state_revision < before.state_revision
      && issueUserAction(undefined, previous.observation) !== 'unknown';
    // Feature receipts can repeat a native snapshot. Only a new observation may
    // establish absence after the binding, wait or delivery coverage changes.
    const ownership = snapshot.observation?.issue_run_execution_ownership;
    if (snapshot.observation && ownership?.status === 'absent' && (
      regressedWait || snapshot.state !== 'ready' || !snapshot.runnerSessionId || !snapshot.features
      || !snapshot.observationCurrent || snapshot.deliveryIncomplete || snapshot.observationFailure
      || !snapshot.coverage?.includes('runner.observation.changed') || !snapshot.coverage.includes('work.changed')
      || snapshot.observationSerial === previous.observationSerial && (
        generation !== current || snapshot.runnerSessionId !== previous.runnerSessionId
        || snapshot.features?.generation !== previous.features?.generation
        || snapshot.subscription !== previous.subscription || !same(before, next)
        || !same(previous.observation?.issue_run_execution, snapshot.observation.issue_run_execution)
        || !same(previous.observation?.issue_run_execution_ownership, ownership)
      )
    )) snapshot.observation = { ...snapshot.observation, issue_run_execution_ownership: undefined };
    if (regressedWait) {
      // Retain the accepted sample as a unit. Never splice old actions into new ownership.
      snapshot.observation = previous.observation?.issue_run_execution_ownership?.status === 'absent'
        ? { ...previous.observation, issue_run_execution_ownership: undefined } : previous.observation;
      snapshot.activity = previous.activity;
      snapshot.activityCurrent = this.activityCurrent && snapshot.subscription === previous.subscription
        && snapshot.features?.generation === previous.features?.generation;
      snapshot.observationCurrent = false;
    }
    this.snapshot = snapshot;
    if (this.taskTabAction?.settlement && !same(this.taskTabAction.settlement, this.authenticatedConnection))
      this.taskTabAction = undefined;
    this.operations.observe(this.id, snapshot);
    const changedScope = (rows: { id: number; code?: string | null }[] = [],
      before: { id: number; code?: string | null }[] = []) => rows.some(row =>
        row.code === 'SCOPED_DESTINATION_CHANGED' && !before.some(old => old.id === row.id && old.code === row.code));
    if (!rotated && (changedScope(snapshot.references?.results, previous.references?.results)
      || changedScope(snapshot.features?.results, previous.features?.results)))
      void this.fresh().catch(() => this.changed());
    if (this.observationFresh && snapshot.observationSerial !== previous.observationSerial)
      this.refreshDiagnostic = '';
    const subscriptionChanged = (snapshot.subscription ?? null) !== (previous.subscription ?? null);
    if (subscriptionChanged || this.covers('recovery.changed') !== !!previous.coverage?.includes('recovery.changed')
      || snapshot.features?.generation !== previous.features?.generation
      || snapshot.presentationGeneration !== previous.presentationGeneration
      || snapshot.runnerSessionId !== previous.runnerSessionId) this.recovery.invalidate();
    const workCovered = !snapshot.deliveryIncomplete && this.covers('work.changed');
    if (rotated || subscriptionChanged || workCovered !== (!previous.deliveryIncomplete && !!previous.coverage?.includes('work.changed')))
      this.work.coverageChanged(workCovered);
    const disconnected = snapshot.state === 'disconnected' && previous.state !== 'disconnected';
    const replaced = !!previous.runnerSessionId && snapshot.runnerSessionId !== previous.runnerSessionId ||
      !!previous.presentationGeneration && snapshot.presentationGeneration !== previous.presentationGeneration;
    if (disconnected || subscriptionChanged || snapshot.runnerSessionId !== previous.runnerSessionId ||
      snapshot.presentationGeneration !== previous.presentationGeneration) {
      if (!disconnected && !replaced && snapshot.generatedImageInventory) this.images.renewCoverage();
      else this.images.invalidate(this.tabClosing || disconnected || replaced);
    }
    this.language.observe();
    this.commands.observe();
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
    const turn = isDesignMode(observation?.run_mode)
      ? this.work.attempts.filter(({ work }) => work?.discussion?.state === 'incorporated').at(-1)?.work : undefined;
    if (turn) this.recovery.productTurnSettled(turn.observation_id + ':' + turn.event_id);
    this.observeReleasedCheckpoint();
    this.recovery.observe(snapshot.features, this.observationFresh && !this.tabClosing,
      !this.assignmentLocked && !this.attachments.locked && !this.otherControlBusyWithoutRecovery()
        && !observation?.attention.foreground_interaction_active && !this.config.busy && !this.work.busy && !this.brief.busy,
      observation?.execution.lifecycle_state === 'INTERACTIVE_READY',
      observation?.attention.foreground_interaction_active === true, observation?.run_mode,
      this.recoveryExecutingMode, !snapshot.deliveryIncomplete);
    void this.work.syncSubmission();
    const brief = this.brief.result;
    if (brief?.status === 'unknown') void this.brief.reconcile(brief, this.attachments.lease);
    this.detachments.observe();
    if (!snapshot.deliveryIncomplete) this.work.syncInventory();
    const inventory = snapshot.generatedImageInventory;
    this.images.observe(snapshot.generatedImagesSupported === true,
      snapshot.state === 'ready' && !snapshot.deliveryIncomplete && (!inventory || this.covers('generated_images.inventory_changed')),
      this.busy || !!observation?.attention.foreground_interaction_active, snapshot.generatedImageFiles?.retainedWorkPage,
      !!inventory, inventory?.retainedWorkPage && snapshot.generatedImageFiles?.retainedWorkPage);
    this.config.prepareOptions();
  }
  private designCheckpoint?: string;
  // A registration that finishes without an Advisor turn publishes no recovery event.
  // The idle conversation losing its checkpoint requires one read of what replaced it.
  private observeReleasedCheckpoint() {
    const { observation, activity, deliveryIncomplete, features } = this.snapshot;
    if (!this.observationFresh || deliveryIncomplete || activity !== 'idle' || observation?.run_mode !== 'design-run'
      || features?.work?.discussion_run_id !== true
      // A Hub turn that is still settling restores its own checkpoint and requests its own read.
      || this.work.attempts.some(({ work }) => work?.discussion?.state === 'pending')) return;
    const released = this.designCheckpoint;
    this.designCheckpoint = productCheckpoint(observation);
    if (released && !this.designCheckpoint && (this.recovery.connectedProduct?.id ?? released) === released)
      this.recovery.productCheckpointReleased();
  }
  private receiveEvent({ topic, payload }: RunnerNotification) {
    if (this.snapshot.deliveryIncomplete || !this.covers(topic)) return;
    switch (topic) {
      case 'account.usage.changed': this.accountUsage.receive(payload); return;
      case 'work.changed': this.work.receive(payload); break;
      case 'work.operation.changed': this.operations.receive(payload.operation); break;
      case 'recovery.changed': this.recovery.receive(payload); break;
      case 'generated_images.inventory_changed': this.images.inventoryChanged(payload.revision); break;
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
    return this.language.busy || this.otherControlBusy || this.config.busy || this.work.writing || this.brief.busy;
  }
  get pending() { return this.assignmentLocked || this.pendingExceptAssignment; }
  get busy() { return this.tabClosing || this.pending; }
  get busyExceptAssignment() { return this.tabClosing || this.pendingExceptAssignment; }
  tabCommand(text: string, assignment?: symbol, attachmentLease?: symbol) {
    if (!this.observationFresh || this.snapshot.deliveryIncomplete) return { state: 'unverified' } as const;
    const command = this.commands.tabCommand(text);
    if (this.stopped || !this.id || this.tabClosing || !command) return { state: 'unavailable' } as const;
    if (!command.enabled) return { state: 'blocked', reason: command.disabled_reason } as const;
    if ((assignment === undefined ? this.assignmentLocked : !this.ownsAssignment(assignment))
      || this.attachments.locked && !this.attachments.owns(attachmentLease) || this.recovery.busy || this.config.busy
      || this.work.writing || this.brief.busy || this.otherControlBusyWithoutRecovery(text))
      return { state: 'pending' } as const;
    return { state: 'available' } as const;
  }
  canResumeGroup(command: string) {
    return !!this.authenticatedConnection && this.observationFresh && !this.assignmentLocked
      && !this.attachments.locked && !this.recovery.busy && !this.config.busy
      && !this.work.writing && !this.brief.busy && !this.otherControlBusyWithoutRecovery(command);
  }
  private get otherControlBusy() {
    return this.attachments.locked || this.otherControlBusyExceptAttachments;
  }
  private get otherControlBusyExceptAttachments() {
    return this.recovery.busy || this.otherControlBusyWithoutRecovery();
  }
  private otherControlBusyWithoutRecovery(tabCommand?: string) {
    return this.observationFresh && !!this.snapshot.observation?.attention.foreground_interaction_active
      || this.commands.sending || this.commands.blocks(tabCommand) || this.typedRun.pending || this.typedRun.deliveryBlocked
      || this.attachments.busy
      || this.snapshot.results.some(result => result.state === 'sending' || result.state === 'pending-interaction'
        || (result.state === 'queued' && (tabCommand === undefined || result.command === tabCommand)));
  }
  stop(detail: HubText, finalSnapshot?: ControlSnapshot, ownerEnded = false) {
    this.stopped = true;
    this.taskTabAction = undefined;
    this.images.stop(ownerEnded);
    this.commands.stopSending();
    const final = finalSnapshot ?? this.snapshot;
    this.snapshot = { ...final, state: 'disconnected', detail: final.detail ?? detail, observationCurrent: false,
      references: final.references && { ...final.references,
        results: final.references.results.map(result => ['sending', 'queued', 'pending-interaction'].includes(result.state)
          ? { ...result, state: 'outcome-unknown' } : result) },
      results: final.results.map(result => ['sending', 'queued', 'pending-interaction'].includes(result.state)
        ? { ...result, state: 'outcome-unknown' } : result) };
    this.language.observe();
    this.commands.observe();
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

export function autoResumeOff(observation?: RunnerObservation) {
  return observation?.auto_resume?.enabled === false && observation.auto_resume.phase === 'off';
}
