import { msg, errorText, HubError, type HubText } from './i18n';
import type { IMarker } from '@xterm/xterm';
import { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { Pty, PtyExit } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { RunnerProcess } from './RunnerProcess';
import { RunnerTabRestoration } from './RunnerTabRestoration';
import type { RunnerHeaderMessage } from './RunnerHeaderMessages';
import { canConfigureNewTabMode, modeChangeBlock, configureNewTabMode, prepareNewTabMode } from './RunnerNewTabConfig';
import { RunnerInput } from './runnerInput';
import { RunnerGeometry } from './runnerGeometry';
import { RunnerControl, commandNamed, isRunnerCommand, typedRunArguments, type ControlSnapshot, type RunnerObservation } from './runnerControl';
import { RunnerReferenceSelection } from './referenceSelection';
import type { RunnerRemovalRisk, RunnerRemovalTarget, RunnerView } from './model';
import { SingleEntry, idleReason, type EntryDefaults } from './singleEntry';
import { FailedSubmissionDrafts, prepareTaskRunInstruction, SubmissionQueue, submissionOutcome, type SubmissionReceipt } from './runnerSubmission';
import { RunnerWorkspace, type RunnerTabRecord } from './RunnerWorkspace';
import type { RecoveryOutcome } from './RunnerRecovery';
import { RunnerNavigation, type DomainDisplay, type RunnerDrop, type RunMode } from './RunnerNavigation';
import { RunnerPool, type PoolEvent } from './RunnerPool';
import { RunnerRestarts, type RestartTarget, type RestartOutcome } from './RunnerRestarts';
import type { RunnerInstallation } from './runnerInstallation';
import { copy, isDirectRunMode, same } from './runnerConfigContract';
import { RunnerOptionCatalogs } from './RunnerOptionCatalogs';
import { issueUserAction, runModes, type WorkAttempt, type WorkSuccess,
  type WorkObservationListener } from './runnerWork';
import { HubSelections, restoredTabDefaults } from './HubSelections';
import { projectEntryDefaults } from './preferences';
import { RunnerQuickConfig, modeAssignmentCode, modeAssignmentMessages, type ModeAssignmentFailure } from './RunnerQuickConfig';
import { InstructionHistory } from './instructionHistory';
import type { TerminalTheme } from './terminalTheme';
import { runModeLabel } from './runModeLabel';
import { actionError, RunnerWorkloadAction, waitForActionDestination } from './RunnerWorkloadAction';
import { actionDelivery, type WorkloadActionStart, type WorkloadActionUpdate } from './workloadManagement';
import { RecentRunnerWork } from './RecentRunnerWork';

export type PickRunRoot = (runner: RunnerView, mode: RunMode, root: string) => Promise<string | undefined>;
type AllocationRequest = {
  location: string;
  token?: symbol;
  provider?: string;
  eligible?: (session: RunnerSession) => boolean;
  placement?: { kind: 'manual' | 'provisional'; mode: RunMode };
};
function submissionDestination({ run_mode, target, context_location }: RunnerObservation) {
  return { run_mode, target, root: context_location?.kind === 'direct_root' ? context_location.path : undefined };
}
type SubmissionDestination = ReturnType<typeof submissionDestination>;

const recoveryMessages = {
  absent: 'lifecycle.recoveryOutcome.absent',
  blocked: 'lifecycle.recoveryOutcome.blocked',
  identity_conflict: 'lifecycle.recoveryOutcome.identity_conflict',
  interaction_required: 'lifecycle.recoveryOutcome.interaction_required',
  unverified: 'lifecycle.recoveryOutcome.unverified',
  partial: 'lifecycle.recoveryOutcome.partial',
} as const satisfies Record<Exclude<RecoveryOutcome, 'recovered'>, string>;

export class RunnerSession {
  readonly instructionHistory = new InstructionHistory();
  readonly presentation: RunnerTerminalPresentation;
  get terminal() { return this.presentation.terminal; }
  get logViewport() { return this.presentation.logViewport; }
  hubSelections?: HubSelections;
  private observedSettings?: { generation: number; mode?: RunMode; target?: EntryDefaults['target'] | null };
  get requestedRunMode() {
    if (this.control.observationFresh) return this.control.snapshot.observation?.run_mode;
    if (this.showRecover) return this.control.recovery.saved?.runMode
      ?? this.tabRecord?.lastVerified?.runMode ?? this.tabRecord?.recoveryHint?.runMode;
  }
  private readonly submissions = new SubmissionQueue();
  readonly failedDrafts = new FailedSubmissionDrafts();
  private readonly receipts = new Map<SubmissionReceipt, { selection?: RunnerReferenceSelection;
    restore: (staged?: boolean) => void; detail: RunnerView['detail'] }>();
  private draftRevision = 0;

  readonly input: RunnerInput;
  private readonly parsed: { dispose(): void };
  readonly control: RunnerControl;
  readonly quick: RunnerQuickConfig;
  modeAssignment?: { mode: RunMode; state: 'pending' } | {
    mode: RunMode; state: 'unresolved'; failure: ModeAssignmentFailure;
    observationSerial?: number; observedMode?: string; feedback: string[];
  };
  retireModeAssignment() {
    const assignment = this.modeAssignment;
    if (assignment?.state !== 'unresolved') return;
    this.modeAssignment = undefined;
    if (this.quick.confirmations === assignment.feedback && !this.quick.changeActive) {
      this.quick.confirmations = [];
      this.quick.detail = '';
      this.control.config.beginPresentation();
    }
  }
  get assignmentDiagnostic() {
    const assignment = this.modeAssignment;
    if (!assignment) return;
    if (assignment.state === 'unresolved')
      return msg('assignment.unresolved', { mode: runModeLabel(assignment.mode), status: msg(modeAssignmentMessages[assignment.failure.status]),
        code: modeAssignmentCode(assignment.failure.status) });
  }
  readonly references: RunnerReferenceSelection;
  private readonly process: RunnerProcess;
  private readonly restoration: RunnerTabRestoration;
  private get pty() { return this.process.pty; }
  private cleanup?: Promise<void>;
  private replacementOutputPending: boolean;
  private processOutputStart?: IMarker;
  private presentationTransferred = false;
  private openingGeometry = false;
  private fitting = false;
  private fitTimer?: ReturnType<typeof setTimeout>;
  private fitPending = false;
  private geometry?: RunnerGeometry;
  private deferredGeometry = false;
  private geometryObservation?: number;
  private geometryReadiness?: string;
  private disposed = false;
  recoveringCrash = false;
  private crashRecoveryFailure?: RunnerHeaderMessage;
  private failureCapture?: Promise<void>;
  private readonly observedAdmissions = new WeakSet<WorkAttempt>();
  private subsequentWorkAdmitted = false;
  private reservation?: symbol;
  get terminationIssue() { return this.process.terminationIssue; }
  private connected = false;
  readonly installationRoot: string;
  get terminationSettled() { return this.process.settled; }
  get canRetryTermination() { return !!this.pty && !this.terminationSettled; }
  get canRecover() {
    return this.showRecover && (this.terminationSettled || !!this.pty)
      && !this.recoveringCrash && !this.failureCapture && (!this.view.closing || !!this.terminationIssue);
  }
  get showRecover() {
    return !!this.tabRecord && (this.view.status === 'failed' ||
      this.view.status === 'running' && this.control.connectionFailed);
  }
  get failure() { return this.tabRecord?.failure; }
  get canCompose() {
    return !this.disposed && !this.view.closing && !this.control.tabClosing && !this.recoveringCrash
      && (this.view.status === 'starting' || this.view.status === 'running');
  }
  private retainConnectionFailure() {
    if (!this.tabRecord || this.tabRecord.failure || !this.control.connectionFailed || this.view.status !== 'running') return;
    const diagnostic = this.connectionDiagnostic;
    if (!diagnostic) return;
    const failure = this.restoration.capture(this.terminal, null, diagnostic, this.processOutputStart?.line);
    this.tabRecord = { ...this.tabRecord, failure };
  }
  beginCrashRecovery() {
    const prior = this.tabRecord;
    if (!prior) return false;
    this.retainConnectionFailure();
    this.tabRecord = this.restoration.request(this.tab);
    this.recoveringCrash = true;
    if (this.changed() !== false) {
      this.control.recovery.close();
      return true;
    }
    this.tabRecord = prior;
    this.recoveringCrash = false;
    this.changed();
    return false;
  }
  confirmCrashRecovery() {
    if (!this.tabRecord) return;
    const { manualRecoveryRequired: _manual, failure: _failure, ...tab } = this.tabRecord;
    this.tabRecord = { ...tab, launchOnOpen: true };
  }
  get recoveryFailureDetail() {
    const failure = this.control.recovery.failure;
    if (!failure) return;
    const eligibilityUnverified = failure.code === 'RECOVERY_ELIGIBILITY_UNVERIFIED';
    return msg(eligibilityUnverified ? 'lifecycle.recoveryUnconfirmed' : 'lifecycle.recovery', {
      cause: msg(eligibilityUnverified ? 'lifecycle.recoveryEligibility'
        : failure.code === 'RECOVERY_IN_USE' ? 'lifecycle.recoveryInUse' : recoveryMessages[failure.outcome]),
      code: failure.code,
    });
  }
  get communicationDiagnostic() {
    if (this.view.status === 'running' && !this.view.closing && !this.control.connectionFailed)
      return this.control.communicationDiagnostic;
  }
  private get connectionDiagnostic(): RunnerHeaderMessage | undefined {
    if (this.view.status !== 'running' || this.view.closing || !this.control.connectionFailed) return;
    const { state, detail, observationFailure, features } = this.control.snapshot;
    const failure = state === 'ready' ? observationFailure : undefined;
    const source = failure ? this.presentation.headerDismissals.requestFailure(this.control,
      `${features?.generation}:${failure.requestId}`) : this.control;
    const diagnostic = failure
      ? msg('lifecycle.observationDiagnostic', { request: failure.requestId, code: failure.code ?? failure.status })
      : typeof detail === 'object' && detail.key === 'runtime.control.compatibility' ? detail.values?.detail : detail;
    return { source, text: msg('lifecycle.connection', { diagnostic, location: this.installationRoot }) };
  }
  get diagnostics(): RunnerHeaderMessage[] {
    const recovery = this.control.recovery;
    const detail = this.view.detail;
    const rejectedWork = typeof detail === 'object' && detail.key === 'work.rejected';
    const uncertainInput = typeof detail === 'object' && detail.key === 'work.retained' && detail.values?.state === 'unknown'
      && [...this.receipts].find(([receipt, submission]) => submission.detail === detail && 'notSent' in receipt);
    const messages: RunnerHeaderMessage[] = [];
    const add = (text: HubText | undefined, source: object) => { if (text) messages.push({ source, text }); };
    if (rejectedWork) add(msg('lifecycle.submissionRejected', { code: detail.values?.code }), detail);
    else if (typeof detail === 'object' && ['lifecycle.submissionBlocked', 'lifecycle.submissionResult',
      'work.inputRejected', 'runtime.session.deliveryFailure'].includes(detail.key)) add(detail, detail);
    else if (detail && ['failed', 'exited'].includes(this.view.status))
      add(detail, typeof detail === 'object' ? detail : this.process);
    if (uncertainInput) add(msg('lifecycle.submissionUnverified'), uncertainInput[0]);
    const connection = this.connectionDiagnostic;
    if (connection) messages.push(connection);
    if (this.connected && !this.view.closing && recovery.warning) add(this.recoveryFailureDetail, recovery.warning);
    if (this.crashRecoveryFailure) messages.push(this.crashRecoveryFailure);
    const history = recovery.historyWarning;
    add(history === 'incomplete' ? msg('lifecycle.historyIncomplete')
      : history === 'unverified' ? msg('lifecycle.historyUnverified') : undefined, recovery);
    const termination = this.terminationIssue;
    if (termination) add(termination, typeof termination === 'object' ? termination : this.process);
    if (this.modeAssignment) add(this.assignmentDiagnostic, this.modeAssignment);
    const suspension = this.view.status === 'running' && this.geometry?.suspension;
    if (suspension) add(msg('lifecycle.geometrySuspended', { stage: suspension.stage }), suspension);
    return messages;
  }
  get submissionUncertain() {
    return this.control.commandUnresolved || this.control.brief.blocked || this.control.typedRun.uncertain
      || this.control.attachmentLocked;
  }
  view: RunnerView;
  composerCompact = false;
  private tabRecord?: RunnerTabRecord;
  private presentationRetired = false;
  get tab() {
    if (!this.tabRecord) throw new Error('Hidden Runner has no workspace tab');
    const { recovery: _prior, ...tab } = this.tabRecord;
    return { ...tab,
      ...(this.control.recovery.saved ? { recovery: this.control.recovery.saved } : {}) };
  }
  get reusableIdle() { return !this.view.closing && this.idleForClose; }
  private get restartInventoryUnresolved() {
    const inventory = this.control.work.progress;
    return inventory?.operation === 'work.list' && inventory.state === 'outcome-unknown';
  }
  get restartReady() {
    const activity = this.control.work.activity;
    return !this.view.closing && activity !== 'unknown'
      && (activity !== 'attention' || this.retainedWorkloadSettled)
      && !this.restartInventoryUnresolved && this.safeIdle(true);
  }
  get restartObservation() {
    const { snapshot } = this.control;
    return JSON.stringify([this.view.status, this.view.closing, snapshot.state, snapshot.subscription,
      snapshot.observation, this.control.work.activity, this.restartInventoryUnresolved,
      this.control.recovery.connectedReference, this.references.prepared]);
  }
  retireTab(changed: () => void) {
    this.changed = changed;
    this.control.tabClosing = true;
    this.control.recovery.discard();
    this.control.work.suspendDiscovery();
    this.hubSelections = undefined;
    this.tabRecord = undefined;
    this.instructionHistory.reset();
    this.update({ closing: true });
  }
  async verifyReusable() {
    if (!await this.verifyIdle(false)) return false;
    return !this.control.tabClosing || await this.control.recovery.verifyReleased() && this.safeIdle();
  }
  verifyRestart() { return this.verifyIdle(true); }
  private async verifyIdle(preserveDraft: boolean) {
    await this.control.fresh(true);
    if (!this.safeIdle(preserveDraft)) return false;
    if (preserveDraft) await this.control.work.refreshInventory();
    if (!this.safeIdle(preserveDraft)) return false;
    const retainedWithoutFileAccess = preserveDraft && this.retainedWorkloadSettled
      && commandNamed(this.control.snapshot, '/files')?.enabled === false;
    if (!retainedWithoutFileAccess) await this.references.verifyAssignment();
    return this.safeIdle(preserveDraft);
  }
  hide() {
    this.presentationRetired = true;
    this.tabRecord = undefined;
    this.control.recovery.discard();
    this.control.tabClosing = false;
    this.update({ closing: false });
  }

  constructor(tab: RunnerTabRecord | Pick<RunnerTabRecord, 'installationRoot'>,
    private changed: () => boolean | void, restored = false, catalogs?: RunnerOptionCatalogs,
    observeAccountUsage?: (payload: unknown) => void, readonly verifiedInstallation?: Readonly<RunnerInstallation>,
    observationApplied?: WorkObservationListener,
    retainedPresentation?: RunnerTerminalPresentation) {
    this.presentation = retainedPresentation ?? new RunnerTerminalPresentation();
    this.replacementOutputPending = !!retainedPresentation;
    this.tabRecord = 'id' in tab ? tab : undefined;
    this.restoration = new RunnerTabRestoration(restored);
    this.installationRoot = tab.installationRoot;
    // Empty display fields remain private until the workspace assigns a tab at promotion.
    this.view = { id: this.tabRecord?.id ?? '', createdOrder: this.tabRecord?.createdOrder ?? 0,
      name: this.tabRecord?.name ?? '', status: this.tabRecord?.launchOnOpen === false
        ? (this.tabRecord.manualRecoveryRequired ? 'failed' : 'exited') : 'starting',
      canSubmit: false, draft: '', submitting: false, exitCode: this.tabRecord?.failure?.exitCode };
    this.control = new RunnerControl(() => {
      if (!this.disposed) {
        this.connected ||= this.control.observationFresh;
        this.observeRestoration();
        this.captureVerified(); this.observeSubmission();
        const { state, terminalGeometrySupported, terminalGeometryRecoverySupported, presentationGeneration,
          observationSerial } = this.control.snapshot;
        const readiness = `${state}:${terminalGeometrySupported}:${terminalGeometryRecoverySupported}:${presentationGeneration}`;
        const observationChanged = this.geometryObservation !== observationSerial;
        if (this.fitTimer === undefined
          && (readiness !== this.geometryReadiness || this.deferredGeometry && observationChanged)) this.scheduleFit();
        this.geometryReadiness = readiness;
        this.geometryObservation = observationSerial;
        return this.changed();
      }
    }, catalogs, observeAccountUsage, observationApplied);
    this.process = new RunnerProcess(this.control, event => {
      if (this.disposed) return;
      if (event.kind === 'exit') this.processExited(event.exit);
      else if (event.kind === 'started') this.update({ status: 'running', exitCode: undefined });
      else this.processLaunchFailed(event.detail);
    }, (bytes, consumed, provenance) => {
      if (this.disposed) { consumed(); return; }
      if (this.replacementOutputPending) {
        this.replacementOutputPending = false;
        this.presentation.beginReplacementOutput(() => {
          if (!this.disposed) this.processOutputStart = this.terminal.registerMarker(0);
        });
      }
      this.presentation.write(bytes, () => { this.geometry?.parsedBatch(); consumed(); }, provenance);
    }, reason => this.error(reason));
    this.quick = new RunnerQuickConfig(this.control, () => this.hubSelections,
      initialMode => !this.disposed && !this.reservation && !this.view.closing && this.view.status === 'running'
        && !this.recoveringCrash && (initialMode || !this.view.submitting) && !this.submissionUncertain,
      () => {
        if (!this.disposed) { this.captureVerified(); this.changed(); }
      }, () => this.canRestoreSelections());
    this.restoration.initialize(this.control.recovery, this.tabRecord);
    this.references = new RunnerReferenceSelection(this.control, () => { if (!this.disposed) this.changed(); });
    if (this.presentation.usesConPty) this.geometry = new RunnerGeometry(this.terminal,
      (cols, rows) => this.presentation.resize(cols, rows));
    this.input = new RunnerInput(this.terminal, text => this.queue(new TextEncoder().encode(text)),
      () => this.protocolChanged(), this.logViewport.handleKey);
    this.parsed = this.terminal.onWriteParsed(() => this.protocolChanged());
  }
  private update(change: Partial<RunnerView>) { this.view = { ...this.view, ...change }; this.changed(); }
  private observeRestoration() {
    const { recovery, work } = this.control;
    let admitted = false;
    for (const attempt of work.attempts) {
      if (attempt.work?.admission !== 'admitted' || this.observedAdmissions.has(attempt)) continue;
      this.observedAdmissions.add(attempt);
      admitted ||= work.hasLiveObservation(attempt) || !!attempt.instruction;
    }
    if (recovery.busy) return;
    if ((recovery.outcome === 'recovered' || recovery.outcome === 'mode-restored')
      && this.control.observationFresh && this.tabRecord?.failure && !this.view.closing)
      this.confirmCrashRecovery();
    if (this.control.observationFresh && recovery.restorationFailed && recovery.saved?.reference)
      this.quick.finishRestoration();
    if (this.view.status !== 'running' || this.view.closing || this.recoveringCrash) return;
    if (admitted) {
      recovery.acceptSubsequentWork();
      this.crashRecoveryFailure = undefined;
      if (!this.subsequentWorkAdmitted) {
        this.subsequentWorkAdmitted = true;
        this.quick.finishRestoration();
      }
    }
    const historical = this.tabRecord?.recovery?.reference;
    if (this.tabRecord?.manualRecoveryRequired && this.subsequentWorkAdmitted
      && this.control.observationFresh && recovery.contextReconciled
      && (!historical || !same(historical, recovery.saved?.reference))) this.confirmCrashRecovery();
  }
  private captureVerified() {
    const { observation, features } = this.control.snapshot;
    const recovery = this.control.recovery;
    if (!this.tabRecord || !observation || !this.control.observationFresh || recovery.busy
      || recovery.saved?.reference && !recovery.saved.runMode) return;
    if (features?.generation && this.hubSelections)
      this.reconcileObservedSettings(features.generation, observation.run_mode, observation.target);
    const target = this.quick.restorationPending && !recovery.saved?.reference
      ? this.tabRecord.lastVerified?.target ?? observation.target : observation.target;
    // Fresh settings do not confirm historical work recovery or retire its retained hint.
    this.tabRecord = { ...this.tabRecord, lastVerified: {
      target: { ...target }, runMode: observation.run_mode,
      workflowKind: observation.execution.workflow_kind,
    } };
  }
  private reconcileObservedSettings(generation: number, runMode: string, target: EntryDefaults['target']) {
    const restoring = this.quick.restorationActive || this.quick.restorationPending;
    // An explicit configuration operation owns its intermediate observations.
    if (this.control.assignmentLocked && !this.reservation && !restoring) return;
    const baseline = this.observedSettings?.generation === generation
      ? this.observedSettings : (this.observedSettings = { generation });
    const mode = runModes.find(mode => mode === runMode);
    const changedMode = baseline.mode !== undefined && mode !== baseline.mode ? mode : undefined;
    if (mode) baseline.mode = mode;

    const verified = target?.binding_state === 'unset' && target.owner === '' && target.project === '' ? null
      : target?.binding_state === 'bound' && (target.owner === 'Workspace' || target.owner === 'Project' && target.project)
        ? projectEntryDefaults({ target })?.target : undefined;
    const changedTarget = baseline.target !== undefined && !same(baseline.target, verified) ? verified : undefined;
    if (verified !== undefined) baseline.target = verified;
    // Restoration and Single Entry assignment update the baseline without adopting their intermediate settings.
    if (!this.reservation && !restoring) this.hubSelections?.reconcileObserved(changedMode, changedTarget);
  }
  private protocolChanged() {
    const canSubmit = !this.process.exited && this.view.status !== 'failed' && !!this.input?.canSubmit;
    if (this.view.canSubmit !== canSubmit) this.update({ canSubmit });
  }
  private error(reason: unknown) {
    if (!this.disposed && !this.process.exited && !this.view.closing) this.update({ detail: errorText(reason) });
  }
  private submissionBlocked(reason: unknown) {
    if (!this.disposed && !this.process.exited && !this.view.closing && this.view.status !== 'failed')
      this.update({ detail: msg('lifecycle.submissionBlocked', { reason: errorText(reason) }) });
  }
  get foregroundInteraction() {
    return this.control.observationFresh && !!this.control.snapshot.observation?.attention.foreground_interaction_active
      || this.control.config.progress?.state === 'pending-interaction'
      || this.control.work.progress?.state === 'pending-interaction'
      || this.control.snapshot.results.some(r => r.state === 'pending-interaction')
      || this.references.results.some(r => r.state === 'pending-interaction');
  }
  get assignmentAvailable() {
    return !this.disposed && !this.view.closing && !this.reservation && !this.quick.restorationActive && !this.control.assignmentLocked
      && !this.control.config.busy && !this.control.config.uncertain
      && !this.quick.interactionBusy
      && !this.control.recovery.busy
      && !this.control.work.blocked && !this.control.work.busy
      && !this.view.submitting && !this.references.prepared
      && !this.view.draft && this.view.status === 'running';
  }
  get assignmentReserved() { return !!this.reservation; }
  private canRestoreSelections() {
    const { control } = this;
    // Retained work and its exact recovery reference belong to Runner recovery.
    return !this.disposed && !this.reservation && !this.view.closing && this.view.status === 'running'
      && !this.view.submitting && !this.submissionUncertain && !control.tabClosing && !control.attachmentLocked
      && !control.snapshot.deliveryIncomplete && !control.work.busy && !control.work.blocked
      && !control.recovery.busy && !control.recovery.saved?.reference && !idleReason(this);
  }
  private get idleForClose() { return this.safeIdle(); }
  private get retainedWorkloadSettled() {
    if (!this.control.observationFresh) return false;
    const observation = this.control.snapshot.observation;
    const reference = this.control.recovery.connectedReference;
    if (!observation || !reference || observation.run_mode !== reference.family) return false;
    if (reference.family === 'task-run') return observation.execution.lifecycle_state === 'TASK_SUSPENDED';
    return reference.family === 'issue-run' && observation.issue_run_execution?.status === 'idle'
      && observation.issue_run_execution.issue_run_id === reference.issue_run_id;
  }
  private safeIdle(preserveDraft = false) {
    const control = this.control, snapshot = control.snapshot, observation = snapshot.observation;
    const retained = preserveDraft && this.retainedWorkloadSettled;
    if (this.disposed || this.recoveringCrash || !this.process.running || !this.pty || !this.input.canSubmit
      || this.modeAssignment?.state === 'pending'
      || this.view.status !== 'running' || !control.observationFresh || !observation
      || this.reservation || this.submissionUncertain || this.view.submitting
      || !preserveDraft && (this.view.draft || this.failedDrafts.pending)
      || control.pending || control.config.busy || control.config.uncertain || control.work.busy
      || control.work.blocked && !(retained && control.work.activity === 'attention')
      || !this.references.capable || this.references.prepared) return false;
    if (control.config.plan || Object.entries(control.config.draft).some(([key, value]) =>
      !same(value, control.config.settings?.[key as keyof typeof control.config.draft]))) return false;
    const { execution, attention } = observation;
    if (!retained) {
      if (preserveDraft && (execution.lifecycle_state !== 'INTERACTIVE_READY' || execution.owned_execution_alive
        || execution.workflow_kind || attention.suspension_status !== 'inactive'
        || attention.foreground_interaction_active || attention.restart_confirmation_required
        || attention.termination_confirmation_active)) return false;
      return !idleReason(this);
    }
    return !execution.owned_execution_alive && !attention.foreground_interaction_active
      && !attention.restart_confirmation_required && !attention.termination_confirmation_active && !attention.account_setup_required;
  }
  get removalRisk(): RunnerRemovalRisk {
    const { control } = this;
    const { activity, observation, deliveryIncomplete, results } = control.snapshot;
    const work = control.work.activity;
    if (this.disposed || this.terminationIssue || !this.process.running || !this.pty
      || this.view.status !== 'running' || !control.observationFresh || !observation || deliveryIncomplete
      || activity === 'unknown' || !activity || work === 'unknown') return 'unknown';
    if (this.view.submitting || this.submissionUncertain || control.config.uncertain || this.references.hasUncertainMutation
      || results.some(result => result.state === 'outcome-unknown')) return 'unknown';
    if (activity !== 'idle') return 'active';
    const connected = control.recovery.connectedLifecycle;
    if (connected && !connected.terminal)
      return control.recovery.saved?.runMode === observation.run_mode ? 'active' : 'unknown';
    const { execution, attention, issue_run_execution: issue, issue_run_user_action: userAction } = observation;
    if (work === 'running' || execution.lifecycle_state !== 'INTERACTIVE_READY' || execution.owned_execution_alive !== false
      || execution.workflow_kind !== '' || attention.foreground_interaction_active || attention.account_setup_required
      || attention.restart_confirmation_required || attention.termination_confirmation_active
      || attention.awaiting_user_command_reason || attention.suspension_status !== 'inactive'
      || observation.run_mode === 'issue-run' && (issue && issue.status !== 'idle' || userAction && userAction.status !== 'not_required'))
      return 'unknown';
    if (work === 'attention') return 'active';
    if (!control.work.inventoryCurrent || control.work.blocked || control.work.busy || control.pending
      || this.recoveringCrash || control.recovery.busy || control.recovery.adoptionUnresolved) return 'unknown';
    return 'settled';
  }
  get tabView(): RunnerView {
    let activity: NonNullable<RunnerView['activity']>;
    const { state, observation, deliveryIncomplete, activity: observedActivity } = this.control.snapshot;
    if (this.terminationIssue || this.view.status === 'failed' || this.view.status === 'exited'
      && (!!this.view.detail || typeof this.view.exitCode === 'number' && this.view.exitCode !== 0)) activity = 'failed';
    else if (this.view.status === 'exited') activity = 'unknown';
    else if (state === 'disconnected' || (this.control.connectionFailed && !deliveryIncomplete
      && !this.control.covers('runner.observation.changed') && (!observedActivity || observedActivity === 'unknown')))
      activity = 'failed';
    else if (this.view.status === 'starting' || state === 'connecting' || this.control.recovery.busy) activity = 'starting';
    else activity = observedActivity ?? 'unknown';
    const groups = activity === 'mixed' ? observation?.issue_run_activity_groups : undefined;
    const issueRunActivityGroups = groups && Number.isSafeInteger(groups.active) && groups.active > 0
      && Number.isSafeInteger(groups.suspended) && groups.suspended > 0 ? groups : undefined;
    const issueUserActionRequired = activity === 'attention' && !!observation
      && issueUserAction(undefined, observation) === 'required';
    return { ...this.view, activity, issueRunActivityGroups, issueUserActionRequired, removalRisk: this.removalRisk,
      unreadCompletion: this.control.work.unread };
  }
  reserve(token: symbol) {
    if (this.disposed || this.view.closing || this.reservation || this.quick.restorationActive || this.control.assignmentLocked
      || this.control.config.busy || this.control.config.uncertain || this.quick.interactionBusy
      || this.control.recovery.busy
      || this.control.work.blocked || this.control.work.busy
      || this.view.submitting || this.view.draft || this.references.prepared) return false;
    this.reservation = token;
    this.control.assignmentLocked = true;
    this.changed();
    return true;
  }
  release(token: symbol) {
    if (this.reservation !== token) return;
    this.reservation = undefined;
    this.control.assignmentLocked = false;
    this.changed();
  }
  async deliver(token: symbol, text: string) {
    if (this.reservation !== token || this.disposed || this.view.closing
      || this.view.status !== 'running' || !this.pty) {
      throw new HubError(msg('runtime.session.ownershipChanged'));
    }
    try {
      this.control.assignmentLocked = false;
      const attempt = await this.control.command(text, true);
      return { attempt, detail: attempt.admission.state === 'submitted' ? msg('interaction.commandSubmitted')
        : attempt.admission.state === 'not-sent' ? msg('runtime.entry.unsent', { reason: attempt.admission.detail })
        : msg('runtime.session.deliveryFailure', { diagnostic: attempt.admission.detail }) };
    } catch (reason) {
      return { detail: msg('runtime.entry.unsent', { reason: errorText(reason) }) };
    } finally {
      this.control.assignmentLocked = !!this.reservation;
    }
  }
  ownsAssignment(token: symbol, attachmentLease?: symbol) {
    return this.reservation === token && !this.disposed && !this.view.closing
      && (this.control.ownsAttachments(attachmentLease) || !this.control.attachmentLocked) && this.view.status === 'running';
  }
  private queue(bytes: Uint8Array) {
    if (this.disposed || this.view.closing || this.view.status === 'exited' || this.view.status === 'failed') return;
    this.process.write(bytes);
  }
  async open(location: string) {
    if (this.disposed || this.view.closing) return;
    this.openingGeometry = true;
    try {
      await this.process.open({ runnerLocation: location, cols: this.terminal.cols, rows: this.terminal.rows });
    } finally {
      this.openingGeometry = false;
      this.scheduleFit();
    }
  }
  private processLaunchFailed(detail: HubText) {
    if (this.tabRecord && !this.view.closing) {
      const tab = this.restoration.failed(this.tabRecord, this.control.recovery.busy, this.connected);
      this.tabRecord = { ...tab, failure: this.restoration.launchFailed(tab, detail,
        typeof detail === 'object' ? detail : this.process) };
    }
    this.control.stop(msg('runtime.control.launchFailed'));
    this.update({ status: 'failed', detail });
  }
  private processExited(event: PtyExit & { control?: ControlSnapshot }) {
    const closing = this.view.closing || this.control.tabClosing;
    const unexpected = !closing && (event.code !== 0 || !event.settled || !!event.error);
    const detail = event.code === 0 && !event.error && event.settled ? undefined
      : msg(event.code !== null ? 'lifecycle.exit' : event.settled ? 'lifecycle.exitUnknown' : 'lifecycle.streamEnded',
        { code: event.code ?? undefined, diagnostic: event.error ?? '' });
    if (this.tabRecord && unexpected) {
      const recovery = this.control.recovery;
      const tab = this.restoration.failed(this.tabRecord,
        recovery.busy || recovery.code === 'RECOVERY_CONNECTION_ENDED', this.connected);
      const diagnostic = { source: typeof detail === 'object' ? detail : this.process,
        text: detail ?? msg('lifecycle.normalExit') };
      const retained = !event.error && event.terminationError && typeof detail === 'object'
        ? { ...diagnostic, text: { ...detail, values: { ...detail.values, diagnostic: event.terminationError } } }
        : diagnostic;
      this.tabRecord = { ...tab, failure: this.restoration.capture(this.terminal, event.code, retained, this.processOutputStart?.line) };
      this.failureCapture = this.presentation.drained().then(() => {
        this.failureCapture = undefined;
        if (this.disposed || !this.tabRecord) return;
        const failure = this.restoration.capture(this.terminal, event.code, retained, this.processOutputStart?.line);
        this.tabRecord = { ...this.tabRecord, failure };
        this.changed();
      });
    } else if (this.tabRecord && !closing) this.tabRecord = { ...this.tabRecord, launchOnOpen: false };
    const status = unexpected ? 'failed' : 'exited';
    this.view = { ...this.view, status, canSubmit: false, exitCode: event.code, detail };
    this.control.stop(msg('runtime.control.processExited'), event.control);
    this.quick.finishRestoration();
    this.references.dispose();
    this.changed();
  }
  promote(tab: RunnerTabRecord, changed: () => void) {
    this.observedSettings = undefined;
    this.modeAssignment = undefined;
    if (this.disposed || this.tabRecord) throw new HubError(msg('spare.unavailable', { reason: msg('spare.changed') }));
    if (this.presentationRetired) {
      this.presentation.beginNewTab();
      this.presentationRetired = false;
      this.control.work.beginPresentation();
      this.control.config.beginPresentation();
      this.control.images.beginPresentation();
    }
    this.tabRecord = tab;
    this.changed = changed;
    this.control.recovery.restore(undefined, false);
    this.captureVerified();
    this.update({ id: tab.id, name: tab.name, createdOrder: tab.createdOrder, detail: undefined });
  }
  rename(name: string) { this.tabRecord = { ...this.tab, name }; this.update({ name }); }
  setDraft(draft: string) {
    if (this.disposed) return;
    if (this.view.draft !== draft) this.draftRevision++;
    this.composerCompact = false;
    this.update({ draft });
  }
  restoreFailedDraft() {
    if (this.view.draft || this.view.closing || this.disposed) return;
    const text = this.failedDrafts.restore(this.references);
    if (text !== undefined) {
      this.instructionHistory.record('', text);
      this.setDraft(text);
    }
  }
  private clearSubmittedDraft(text: string) {
    this.instructionHistory.finishComposition(text);
    this.instructionHistory.record(text, '');
    this.composerCompact = true;
    this.draftRevision++;
    this.view = { ...this.view, draft: '' };
  }
  private observeSubmission() {
    for (const [receipt, submission] of this.receipts) {
      const { selection, restore } = submission;
      const { state, detail } = this.submissionResult(receipt);
      if (state === 'pending' || state === 'unknown') {
        if (state === 'unknown' && this.view.detail === submission.detail && !same(detail, submission.detail)) {
          submission.detail = detail;
          this.view = { ...this.view, detail };
        }
        continue;
      }
      this.receipts.delete(receipt);
      this.view = { ...this.view, detail };
      selection?.finishSubmission(state === 'delivered');
      if (state === 'rejected') restore('brief' in receipt && receipt.staged);
      else selection?.dispose();
    }
  }

  private async deliveryReady(command: boolean, modeDependent: boolean) {
    const { control } = this;
    const ready = await control.when(() => {
      if (!this.canCompose || control.snapshot.state === 'disconnected') return false;
      if (this.view.status === 'running' && control.sessionId && control.snapshot.state === 'ready'
        && !this.reservation && !control.assignmentLocked && !control.recovery.busy
        && !control.attachmentLocked && !control.sending
        && (command || !this.foregroundInteraction && !control.config.busy && !control.work.busy)
        && (!modeDependent || !control.config.busy)) return true;
    });
    if (ready) return;
    if (!command && this.foregroundInteraction) throw new HubError(msg('lifecycle.submissionForeground'));
    if ((!command || modeDependent) && control.config.busy) throw new HubError(msg('lifecycle.submissionSettings'));
    throw new HubError(control.snapshot.detail || msg('runtime.session.inputUnavailable'));
  }

  async submit(briefRun = false) {
    const text = this.view.draft ?? '';
    if (!text.trim()) return;
    if (!this.canCompose) { this.submissionBlocked(new HubError(msg('runtime.session.inputUnavailable'))); return; }
    const command = !briefRun && isRunnerCommand(text);
    const { observation, features } = this.control.snapshot;
    const destination = this.control.observationFresh && observation
      && !this.control.assignmentLocked && !this.control.config.busy
      ? copy(submissionDestination(observation)) : undefined;
    const generation = features?.generation;
    const run = command ? typedRunArguments(text) : undefined;
    const modeDependent = !command || run !== undefined;
    const needsInitialMode = modeDependent && this.modeAssignment?.state === 'pending';
    const duringStartup = !this.connected || needsInitialMode;
    let selection: RunnerReferenceSelection | undefined;
    try {
      if (!command) selection = this.references.takeDraft();
    } catch (reason) {
      this.submissionBlocked(reason);
      return;
    }
    this.logViewport.jumpToLatest();
    this.clearSubmittedDraft(text);
    const revision = this.draftRevision;
    const restore = (staged = false, retainText = false) => {
      if (this.disposed || this.view.closing || this.control.tabClosing
        || !retainText && !staged && !selection?.hasDraft && !selection?.otherPending.length) {
        selection?.dispose();
        return;
      }
      if (!retainText && !staged && this.references.available
        && this.draftRevision === revision && !this.references.hasDraft) {
        if (selection) this.references.takeFrom(selection);
        selection?.dispose();
      } else this.failedDrafts.retain(text, selection, this.references);
    };
    const submitted = this.submissions.enqueue(async () => {
      try {
        await this.deliveryReady(command, modeDependent);
        if (generation !== undefined && generation !== this.control.snapshot.features?.generation
          || needsInitialMode && this.modeAssignment?.state === 'unresolved')
          throw new HubError(msg('runtime.session.ownershipChanged'));
        await this.deliverSubmission(text, run, briefRun, destination, selection, restore);
      } catch (reason) {
        selection?.finishSubmission(false);
        restore(false, duringStartup);
        this.submissionBlocked(reason);
      }
    });
    this.update({ submitting: true });
    await submitted;
    this.update({ submitting: this.submissions.pending });
  }

  private async deliverSubmission(text: string, run: string | undefined, brief: boolean,
    destination: SubmissionDestination | undefined, selection: RunnerReferenceSelection | undefined, restore: (staged?: boolean) => void) {
    const { control } = this;
    let receipt: SubmissionReceipt;
    if (!selection) {
      const current = run !== undefined ? (await control.fresh(true)).observation : undefined;
      if (run !== undefined && (!current || destination && !same(destination, submissionDestination(current))))
        throw new HubError(msg('runtime.session.ownershipChanged'));
      receipt = run !== undefined && current?.run_mode === 'issue-run'
        ? await control.runTyped(text, run) : await control.command(text, true);
    } else {
      const prepared = await this.prepareInstruction(text, brief, destination, selection);
      const lease = selection.deliveryLease;
      receipt = brief ? await control.brief.submit(text, lease) : await control.work.submit(prepared, lease);
      if (!selection.ownsPendingReferences) selection.finishSubmission(false);
    }
    const { detail } = this.submissionResult(receipt);
    this.receipts.set(receipt, { selection, restore, detail });
    this.update({ detail });
    this.observeSubmission();
  }

  private submissionResult(receipt: SubmissionReceipt) {
    const { state, detail } = submissionOutcome(this.control, receipt, this.view.name);
    const unsent = 'notSent' in receipt ? receipt.submission?.state === 'not-sent'
      : 'state' in receipt && receipt.state === 'not-sent';
    if (unsent) {
      const reason = 'notSent' in receipt ? receipt.submission?.code : detail;
      return { state, detail: msg('lifecycle.submissionBlocked', { reason: reason || msg('runtime.session.inputUnavailable') }) };
    }
    if (typeof detail === 'object' && (state === 'rejected' || state === 'unknown')
      && !['work.rejected', 'work.inputRejected', 'work.retained', 'runtime.session.deliveryFailure'].includes(detail.key))
      return { state, detail: msg('lifecycle.submissionResult', { detail }) };
    return { state, detail };
  }

  private async prepareInstruction(text: string, brief: boolean,
    destination: SubmissionDestination | undefined, selection: RunnerReferenceSelection) {
    const { control } = this;
    await control.fresh(true);
    const current = control.snapshot.observation;
    if (!current) throw new HubError(msg('runtime.control.freshUnavailable'));
    if (brief && current.run_mode !== 'issue-run') throw new HubError(msg('brief.unavailable'));
    const followup = () => ['pure-direct-run', 'direct-run', 'task-run'].includes(current.run_mode)
      && (control.snapshot.observation?.execution.owned_execution_alive || control.work.hasExecution(current.run_mode));
    if (followup() && !brief) {
      if (selection.hasDraft) throw new HubError(msg('attachments.instructionOnly'));
      return text;
    }
    if (destination && !same(destination, submissionDestination(current)))
      throw new HubError(msg('runtime.session.ownershipChanged'));
    if (control.config.uncertain) throw new HubError(msg('config.partial'));
    if (this.references.hasUncertainMutation) throw new HubError(msg('runtime.references.unresolved'));
    const prepared = current.run_mode === 'task-run' && !brief
      ? prepareTaskRunInstruction(text, current.target, 'forward') : text;
    await selection.preflight();
    selection.assertReadyForDelivery();
    const latest = control.snapshot.observation;
    if (this.disposed || this.view.closing || this.foregroundInteraction || !latest
      || !same(submissionDestination(current), submissionDestination(latest)))
      throw new HubError(msg('runtime.session.ownershipChanged'));
    if (followup() && !brief) {
      if (selection.ownsPendingReferences) throw new HubError(msg('attachments.instructionOnly'));
      selection.finishSubmission(false);
      return text;
    }
    return prepared;
  }

  async closeTab() {
    if (!this.disposed) {
      this.control.tabClosing = true;
      this.update({ closing: true });
    }
    const settled = await this.process.close();
    if (!this.disposed) this.changed();
    return settled;
  }
  closeFailure(reason: unknown) { this.update({ detail: errorText(reason) }); }
  showCrashRecoveryFailure(detail: ReturnType<typeof errorText>) {
    const connection = this.connectionDiagnostic;
    const diagnostic = connection ?? { source: {}, text: detail };
    this.crashRecoveryFailure = connection ? undefined : diagnostic;
    if (this.tabRecord) this.tabRecord = {
      ...this.tabRecord, failure: this.restoration.launchFailed(this.tabRecord, diagnostic.text, diagnostic.source),
    };
    this.changed();
  }
  private scheduleFit() {
    if (this.disposed || this.view.closing || this.openingGeometry) return;
    clearTimeout(this.fitTimer);
    this.fitTimer = setTimeout(() => {
      this.fitTimer = undefined;
      if (this.fitting) this.fitPending = true;
      else this.fitAttached();
    }, 60);
  }
  private fitAttached() {
    if (this.disposed || this.view.closing || this.openingGeometry || this.fitting) return;
    const size = this.presentation.measuredGeometry();
    if (!size) return;
    const sameSize = size.cols === this.terminal.cols && size.rows === this.terminal.rows;
    const pty = this.view.status === 'running' ? this.pty : undefined;
    if (!pty) {
      if (!sameSize) this.presentation.resize(size.cols, size.rows);
      return;
    }
    if (sameSize && !this.geometry?.suspension) { this.deferredGeometry = false; return; }
    if (this.geometry) {
      const { state, terminalGeometrySupported, presentationGeneration } = this.control.snapshot;
      if (state !== 'ready' || !terminalGeometrySupported || !presentationGeneration) {
        this.deferredGeometry = true;
        return;
      }
      this.deferredGeometry = false;
      this.fitting = true;
      void this.resizeCoordinated(pty, presentationGeneration, size);
      return;
    }
    this.fitting = true;
    // Finish writes already queued in xterm before changing its geometry.
    this.terminal.write('', () => { void this.resizeAttached(pty); });
  }
  private async resizeCoordinated(pty: Pty, generation: number, size: { cols: number; rows: number }) {
    const observation = this.geometryObservation;
    const live = () => !this.disposed && !this.view.closing && this.pty === pty && this.view.status === 'running'
      && this.control.snapshot.state === 'ready' && this.control.snapshot.presentationGeneration === generation;
    try {
      const result = await this.geometry!.fit(pty.id, generation, size, live,
        !!this.control.snapshot.terminalGeometryRecoverySupported, () => { if (!this.disposed) this.changed(); });
      this.deferredGeometry = result === 'deferred';
      this.fitPending ||= result === 'fitted' && (size.cols !== this.terminal.cols || size.rows !== this.terminal.rows)
        || this.deferredGeometry && observation !== this.geometryObservation;
    } finally {
      this.fitFinished();
    }
  }
  private fitFinished() {
    this.fitting = false;
    if (this.fitPending && this.fitTimer === undefined) this.scheduleFit();
    this.fitPending = false;
  }
  private async resizeAttached(pty: Pty) {
    let size: ReturnType<RunnerTerminalPresentation['measuredGeometry']>;
    try {
      if (this.disposed || this.view.closing || this.view.status !== 'running' || this.pty !== pty) return;
      size = this.presentation.measuredGeometry();
      if (!size || size.cols === this.terminal.cols && size.rows === this.terminal.rows) return;
      await pty.resize(size.cols, size.rows);
      if (this.disposed || this.view.closing || this.pty !== pty) return;
      const { cols, rows } = size;
      // Keep legacy platform fits ordered against local parser writes.
      await new Promise<void>((resolve, reject) => this.terminal.write('', () => {
        try {
          if (!this.disposed && !this.view.closing && this.pty === pty)
            this.presentation.resize(cols, rows);
          resolve();
        } catch (reason) { reject(reason); }
      }));
    } catch (reason) {
      this.error(reason);
    } finally {
      this.fitFinished();
    }
  }
  attach(container: HTMLElement) {
    const detach = this.presentation.attach(container, () => this.scheduleFit());
    this.input.bindTextarea();
    if (this.pty) this.scheduleFit();
    else this.fitAttached();
    return detach;
  }
  setTheme(theme: TerminalTheme) { this.presentation.setTheme(theme); }
  transferPresentation() {
    if (!this.terminationSettled || this.disposed || this.presentationTransferred)
      throw new HubError(msg('restart.cleanupFailed'));
    this.releaseTerminalBindings();
    this.presentationTransferred = true;
    return this.presentation;
  }
  private releaseTerminalBindings() {
    clearTimeout(this.fitTimer);
    this.input.dispose();
    this.geometry?.dispose();
    this.parsed.dispose();
    this.processOutputStart?.dispose();
  }
  dispose() {
    if (this.disposed) return this.cleanup ?? Promise.resolve();
    const closing = this.closeTab();
    this.disposed = true;
    this.control.recovery.discard();
    this.control.stop(msg('runtime.control.workspaceClosed'));
    for (const { selection } of this.receipts.values()) selection?.dispose();
    this.receipts.clear();
    this.failedDrafts.dispose();
    this.references.dispose();
    if (!this.presentationTransferred) {
      this.releaseTerminalBindings();
      this.presentation.dispose();
    }
    this.cleanup = closing.then(settled => {
      if (settled === false && !this.terminationSettled)
        throw new HubError(this.terminationIssue || msg('lifecycle.terminationUnknown'));
    });
    return this.cleanup;
  }
}

export type RunnerLifecycleEvent = {
  operation: PoolEvent['operation'] | 'spare-promoted' | 'runner-recovered' | 'runner-recovery-failed';
  runner?: string;
  detail?: import('./i18n').HubText;
};
export class RunnerSessions {
  private readonly lifecycleListeners = new Set<(event: RunnerLifecycleEvent) => void>();
  readonly subscribeLifecycle = (listener: (event: RunnerLifecycleEvent) => void) => {
    this.lifecycleListeners.add(listener);
    return () => { this.lifecycleListeners.delete(listener); };
  };
  private lifecycle(event: RunnerLifecycleEvent) { this.lifecycleListeners.forEach(listener => listener(event)); }
  readonly navigation = new RunnerNavigation(() => this.changed());
  readonly recentWork = new RecentRunnerWork();
  private readonly sessions = new Map<string, RunnerSession>();
  private readonly listeners = new Set<() => void>();
  private readonly workListeners = new Set<(session: RunnerSession, attempt: WorkAttempt, settledSuccess: boolean, success?: WorkSuccess) => void>();
  readonly subscribeWork = (listener: (session: RunnerSession, attempt: WorkAttempt, settledSuccess: boolean, success?: WorkSuccess) => void) => {
    this.workListeners.add(listener);
    return () => { this.workListeners.delete(listener); };
  };
  private snapshot: readonly RunnerView[] = [];
  private order = 0;
  private restored = false;
  private disposed = false;
  private disposal?: Promise<void[]>;
  readonly workspace = new RunnerWorkspace();
  readonly restarts = new RunnerRestarts(() => this.changed());
  private consumers = 0;
  private terminalTheme: TerminalTheme = 'light';
  private readonly optionCatalogs = new RunnerOptionCatalogs(() => this.changed());
  private newSession(tab: RunnerTabRecord | Pick<RunnerTabRecord, 'installationRoot'>,
    restored = false, changed: () => boolean | void = this.changed,
    installation: Readonly<RunnerInstallation> | undefined = this.pool.installationFor(tab.installationRoot),
    retainedPresentation?: RunnerTerminalPresentation): RunnerSession {
    const session = new RunnerSession(tab, changed, restored, this.optionCatalogs, this.observeAccountUsage, installation,
      (attempt, settledSuccess, success) => {
        if (!this.disposed && this.sessions.get(session.view.id) === session)
          this.workListeners.forEach(listener => listener(session, attempt, settledSuccess, success));
      }, retainedPresentation);
    session.setTheme(this.terminalTheme);
    return session;
  }
  private readonly pool = new RunnerPool(
    (installationRoot, changed, installation) => this.newSession({ installationRoot }, false, changed, installation),
    () => this.changed(), event => this.lifecycle(event));
  get poolSnapshot() { return this.pool.snapshot; }
  setTerminalTheme(theme: TerminalTheme) {
    if (this.terminalTheme === theme) return;
    this.terminalTheme = theme;
    for (const session of this.sessions.values()) session.setTheme(theme);
    this.pool.forEachSession(session => session.setTheme(theme));
  }
  setInstallation(installation: RunnerInstallation | null) {
    if (this.disposed) return;
    if (installation) this.prepareSavedOptions(installation.root, this.entry.defaults);
    this.pool.setInstallation(installation);
    if (installation) this.restore();
    this.changed();
  }
  readonly entry: SingleEntry;
  private readonly selections = new Map<string, HubSelections>();
  private readonly savedSelections: Record<string, EntryDefaults>;
  constructor(defaults: EntryDefaults = {}, saveDefaults: (value: EntryDefaults) => void = () => {},
    savedSelections: Record<string, EntryDefaults> = {},
    private readonly saveSelections: (id: string, value: EntryDefaults) => void = () => {},
    private readonly forgetSelection: (id: string) => void = () => {},
    private readonly observeAccountUsage?: (payload: unknown) => void) {
    this.subscribeWork((session, attempt) => this.recentWork.observe(session.view.id, attempt, session.control));
    this.savedSelections = { ...savedSelections };
    this.entry = new SingleEntry(() => [...this.sessions.values()],
      (location, token, provider, mode) => {
        const allocated = this.allocate({ location, token, provider, placement: mode ? { kind: 'provisional', mode } : undefined });
        const { session } = allocated;
        const id = session.view.id;
        return { ...allocated, settlePlacement: (verifiedMode?: string) => {
          const current = this.sessions.get(id);
          if (mode && current)
            this.navigation.settlePlacement(id, current.control.work,
              (current === session ? verifiedMode : undefined) ?? current.requestedRunMode ?? current.tab.lastVerified?.runMode);
        } };
      }, () => this.changed(), defaults, saveDefaults,
      () => this.pool.optionsSource ?? [...this.sessions.values()].find(s => this.entryCatalogSession(s)),
      id => this.navigation.snapshot.affinities[id], {
        matching: (provider, source) => {
          const pooled = this.pool.optionsSource;
          if (pooled?.control.config.observedAgentId === provider && pooled.control.observationFresh)
            return pooled.control.config;
          return [...this.sessions.values()].find(s => this.entryCatalogSession(s) && !s.control.busy
            && s.control.config.sharesOptionsWith(source) && s.control.config.observedAgentId === provider)?.control.config;
        },
        loadBackground: (provider, account) => this.pool.loadCatalog(provider, account),
      });
  }
  private entryCatalogSession(session: RunnerSession) {
    const root = this.pool.installation?.root;
    return !!root && RunnerOptionCatalogs.rootKey(session.tab.installationRoot) === RunnerOptionCatalogs.rootKey(root)
      && session.control.observationFresh && session.control.config.inspectionApplicable && !session.view.closing;
  }
  getSelections(id?: string) { return id ? this.selections.get(id) : undefined; }
  private prepareSavedOptions(root: string, defaults: EntryDefaults) {
    this.optionCatalogs.prepare(root, [defaults.accountIdentity, defaults.providerPreferences?.codex?.accountIdentity,
      defaults.providerPreferences?.claude?.accountIdentity]);
  }
  private bindSelections(session: RunnerSession, retained?: EntryDefaults, restore = false) {
    const id = session.view.id, saved = this.savedSelections[id];
    if (saved) this.prepareSavedOptions(session.tab.installationRoot, saved);
    const defaults = restoredTabDefaults(retained ?? saved ?? {}, session.tab.lastVerified?.target);
    const selections = new HubSelections(() => session.control.snapshot.state === 'ready'
      && !session.control.recovery.busy ? session.control.config : undefined,
    this.changed, defaults, (value, observed) => {
      if (this.sessions.get(id) !== session) return;
      this.saveSelections(id, value);
      this.savedSelections[id] = value;
      if (!observed) session.control.config.setDraft({});
    }, () => this.sessions.get(id) === session && session.view.status === 'running'
      && !session.control.recovery.busy && !session.control.assignmentLocked && !session.view.closing
      && !session.view.submitting && !session.submissionUncertain,
    () => session.control.observationFresh ? session.control.snapshot.observation : undefined,
    mode => {
      if (this.get(id) !== session) return;
      this.navigation.confirmMode(id, session.control.work, mode);
      session.retireModeAssignment();
    },
    restore && (!!saved || Object.keys(defaults).length > 0));
    this.selections.set(id, selections);
    session.hubSelections = selections;
  }
  readonly getSnapshot = () => this.snapshot;
  readonly getRemovalTargets = (): RunnerRemovalTarget[] => {
    const targets: RunnerRemovalTarget[] = [];
    for (const [id, session] of this.sessions) {
      const risk = session.removalRisk;
      if (risk !== 'settled') targets.push({ id, name: session.view.name, risk });
    }
    return targets;
  };
  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private restorationScheduled = false;
  private scheduleSelectionRestoration() {
    if (this.restorationScheduled || ![...this.sessions.values()].some(session => session.quick.restorationPending)) return;
    this.restorationScheduled = true;
    queueMicrotask(() => {
      this.restorationScheduled = false;
      if (this.disposed) return;
      for (const session of this.sessions.values()) {
        if (session.quick.restorationPending) void session.quick.restoreSaved();
      }
    });
  }
  private readonly changed = () => {
    if (this.disposed) return;
    this.entry?.observe();
    this.restarts.observe();
    if (this.pool.installation) {
      this.entry?.selections.initialize();
      this.selections.forEach(selections => selections.initialize());
    }
    for (const [id, session] of this.sessions) {
      this.recentWork.reconcile(id, session.control);
      const started = this.navigation.observe(id, session.control.work,
        this.selections.get(id)?.defaults.runMode ?? session.tab.lastVerified?.runMode);
      if (started) session.retireModeAssignment();
      const assignment = session.modeAssignment;
      if (assignment?.state !== 'unresolved' || session.control.assignmentLocked
        || !session.control.observationFresh) continue;
      const { observationSerial, observation } = session.control.snapshot;
      const mode = runModes.find(mode => mode === observation?.run_mode);
      if (mode && observationSerial !== assignment.observationSerial
        && (mode === assignment.mode || assignment.observedMode !== undefined && mode !== assignment.observedMode)) {
        this.navigation.confirmMode(id, session.control.work, mode);
        session.retireModeAssignment();
      }
    }
    this.pool.forEachSession(session => this.navigation.observe(undefined, session.control.work));
    this.scheduleSelectionRestoration();
    const saved = !this.restored || this.workspace.save([...this.sessions.values()].map(session => session.tab), this.navigation.snapshot);
    this.publish();
    return saved;
  };
  private publish() {
    this.snapshot = [...this.sessions.values()].map(session => session.tabView);
    this.listeners.forEach(listener => listener());
  }
  get(id?: string) { return id ? this.sessions.get(id) : undefined; }
  canDropRunner(id: string, source: RunnerDrop['source']['domain'], destination: RunnerDrop['destination']['domain']) {
    const session = this.get(id);
    return source === destination || !!(session && destination !== 'runner' && !modeChangeBlock(session, destination));
  }
  async dropRunner(fixtures: readonly RunnerView[], display: DomainDisplay, drop: RunnerDrop, pickRoot?: PickRunRoot) {
    const runners = [...fixtures, ...this.snapshot];
    const { id, source, destination } = drop;
    if (source.domain === destination.domain) {
      this.navigation.reorder(runners, display, drop);
      return;
    }
    const session = this.get(id);
    if (!session || display !== 'run-mode' || destination.domain === 'runner') return;
    const prepare = () => this.navigation.prepareDropOrder([...fixtures, ...this.snapshot], display, drop);
    const commitOrder = prepare();
    const mode = destination.domain;
    await this.changeMode(session, mode, pickRoot, () => {
      this.navigation.confirmMode(id, session.control.work, mode);
      commitOrder?.([...fixtures, ...this.snapshot]);
    }, () => !!prepare());
  }
  private async changeMode(session: RunnerSession, mode: RunMode, pickRoot?: PickRunRoot,
    confirmed?: () => void, current = () => true) {
    const id = session.view.id;
    const eligible = () => {
      if (this.get(id) !== session || session.view.closing) return false;
      const reason = current() ? modeChangeBlock(session, mode) : msg('quick.dropChanged');
      if (!reason) return true;
      session.quick.rejectBeforeDispatch(reason);
      return false;
    };
    if (!eligible()) return;
    const { control } = session;
    const observation = control.snapshot.observation;
    if (!observation) return;
    let root: string | undefined;
    if (isDirectRunMode(mode) && mode !== observation.run_mode) {
      const location = observation.context_location;
      const nativeId = control.sessionId;
      try {
        root = await pickRoot?.(session.view, mode, location?.kind === 'direct_root' ? location.path : '');
      } catch (reason) {
        if (this.get(id) === session && !session.view.closing) {
          session.quick.rejectBeforeDispatch(errorText(reason));
        }
        return;
      }
      if (!root?.trim()) return;
      if (nativeId !== control.sessionId || !eligible()) return;
    }
    await session.quick.change({ run_mode: mode, ...(root !== undefined && { root }) }, undefined, confirmed);
  }
  restartAll() {
    if (this.disposed) return false;
    const wasPending = this.restarts.pending;
    const targets = [...this.sessions].map(([id, session]) => this.restartTarget(id, session));
    targets.push(...this.pool.restartTargets());
    const added = this.restarts.request(targets, true);
    return wasPending ? this.restarts.retryPending() || added : added;
  }
  restartState(id: string) {
    const reserved = this.restarts.state(id);
    if (reserved === 'pending' || reserved === 'running') return reserved;
    const session = this.sessions.get(id);
    if (!session || session.view.closing || session.recoveringCrash || session.showRecover
      || !['starting', 'running'].includes(session.view.status)) return undefined;
    return session.restartReady && this.restarts.hasCapacity ? 'ready' : 'deferred';
  }
  restartRunner(id: string) {
    const session = this.sessions.get(id);
    const state = this.restartState(id);
    return !!session && (state === 'ready' || state === 'deferred')
      && this.restarts.request([this.restartTarget(id, session)]);
  }
  cancelRestart(id: string) { return this.restarts.cancel(id); }
  private restartTarget(id: string, session: RunnerSession): RestartTarget {
    const owns = () => !this.disposed && this.sessions.get(id) === session;
    const unavailable = () => ['failed', 'exited'].includes(session.view.status)
      || session.control.snapshot.state === 'disconnected';
    return { id, name: session.view.name || 'Runner',
      ready: () => !owns() || session.restartReady || unavailable(),
      revalidation: () => JSON.stringify([owns(), session.restartObservation]),
      restart: async () => {
        if (!owns()) return 'removed';
        if (unavailable()) throw new HubError(msg('restart.unavailable'));
        try { if (!await session.verifyRestart() || !session.restartReady) return 'pending'; }
        catch { return 'pending'; }
        await session.control.recovery.refreshConnected();
        if (!owns()) return 'removed';
        if (!session.restartReady || session.control.recovery.code === 'RECOVERY_SAVE_FAILED') return 'pending';
        return this.replaceForRestart(id, session);
      } };
  }
  getFailure(id?: string) { return id ? this.pool.getFailure(id) : undefined; }
  get failures() { return this.pool.failures; }
  retryFailure(id: string) { this.pool.retryFailure(id); }
  dismissFailure(id: string) { this.pool.dismissFailure(id); }
  view(id: string | null) {
    for (const session of this.sessions.values()) session.control.work.setViewed(session.view.id === id);
  }
  recover(id: string) {
    const session = this.sessions.get(id);
    if (this.disposed || !session?.canRecover || this.restartState(id) === 'running') return;
    if (!session.beginCrashRecovery()) return;
    void this.replaceForRestart(id, session, true).catch(reason => {
      if (this.sessions.get(id) !== session) return;
      session.recoveringCrash = false;
      session.showCrashRecoveryFailure(errorText(reason));
    });
  }
  private waitForReplacement(session: RunnerSession, owns: () => boolean, restore: boolean, manual: boolean) {
    return new Promise<RestartOutcome>((resolve, reject) => {
      const check = () => {
        if (!owns()) { unsubscribe(); resolve('removed'); return; }
        if (session.view.detail || ['failed', 'exited'].includes(session.view.status)
          || session.control.connectionFailed) {
          unsubscribe(); reject(new HubError(session.view.detail || session.control.communicationDiagnostic || msg('restart.launchFailed')));
          return;
        }
        const { busy, outcome } = session.control.recovery;
        if (!restore || !outcome) {
          if (manual && restore && !busy && session.control.observationFresh) {
            unsubscribe(); resolve({ state: 'restoration-uncertain', detail: msg('lifecycle.recovery', {
              cause: msg(recoveryMessages.unverified),
              code: session.control.recovery.saved?.code ?? 'RECOVERY_RECEIPT_UNVERIFIED',
            }) });
          } else if (manual ? session.control.observationFresh : session.restartReady) {
            unsubscribe(); resolve('restarted');
          }
          return;
        }
        if (busy || session.view.status !== 'running' || !session.control.observationFresh) return;
        if (outcome === 'recovered' || outcome === 'mode-restored') {
          if (!manual && !session.view.canSubmit) return;
          unsubscribe();
          resolve(outcome === 'recovered' ? 'context-restored' : outcome);
        } else {
          const detail = session.recoveryFailureDetail;
          if (!detail) return;
          const uncertain = outcome === 'partial' || outcome === 'unverified';
          unsubscribe();
          resolve({ state: uncertain ? 'restoration-uncertain' : 'restoration-failed', detail: msg(
            uncertain ? 'restart.restorationUncertain' : 'restart.restorationFailed', { detail },
          ) });
        }
      };
      const unsubscribe = this.subscribe(check);
      check();
    });
  }
  private async replaceForRestart(id: string, session: RunnerSession, manual = false): Promise<RestartOutcome> {
    const tab = { ...session.tab, launchOnOpen: true };
    const root = tab.installationRoot;
    const owns = () => !this.disposed && this.sessions.get(id) === session;
    const defaults = copy(this.selections.get(id)?.defaults ?? {});
    if (!await session.closeTab()) {
      if (!owns()) return 'removed';
      this.lifecycle({ operation: 'runner-restart-failed', runner: session.view.name, detail: msg('restart.cleanupFailed') });
      throw new HubError(msg('restart.cleanupFailed'));
    }
    if (!owns()) return 'removed';
    await session.presentation.drained();
    if (!owns()) return 'removed';
    const replacement = this.newSession(tab, true, this.changed, undefined, session.transferPresentation());
    replacement.setDraft(session.view.draft ?? '');
    session.failedDrafts.transferTo(replacement.failedDrafts);
    if (manual) replacement.recoveringCrash = true;
    this.sessions.set(id, replacement);
    this.bindSelections(replacement, defaults, true);
    await session.dispose();
    this.changed();
    const replacementOwned = () => !this.disposed && this.sessions.get(id) === replacement;
    if (!replacementOwned()) return 'removed';
    let outcome: RestartOutcome;
    try {
      await replacement.open(root);
      outcome = await this.waitForReplacement(replacement, replacementOwned, 'recovery' in tab && !!tab.recovery, manual);
    } catch (reason) {
      if (!replacementOwned()) return 'removed';
      if (manual) {
        replacement.recoveringCrash = false;
        replacement.quick.finishRestoration();
        this.lifecycle({ operation: 'runner-recovery-failed', runner: replacement.view.name, detail: errorText(reason) });
        if (replacement.view.status === 'running') replacement.showCrashRecoveryFailure(errorText(reason));
        else this.changed();
        return { state: 'restoration-failed', detail: errorText(reason) };
      }
      this.lifecycle({ operation: 'runner-restart-failed', runner: replacement.view.name, detail: errorText(reason) });
      replacement.closeFailure(reason);
      throw reason;
    }
    if (!replacementOwned()) return 'removed';
    if (manual) {
      replacement.recoveringCrash = false;
      if (typeof outcome !== 'object') {
        replacement.confirmCrashRecovery();
        this.lifecycle({ operation: 'runner-recovered', runner: replacement.view.name });
      } else {
        replacement.quick.finishRestoration();
        if (!replacement.recoveryFailureDetail) {
          replacement.showCrashRecoveryFailure(outcome.detail);
          this.lifecycle({ operation: 'runner-recovery-failed', runner: replacement.view.name, detail: outcome.detail });
        }
      }
      this.changed();
      return outcome;
    }
    if (typeof outcome !== 'object' && replacement.tab.manualRecoveryRequired) {
      replacement.confirmCrashRecovery();
      this.changed();
    }
    if (typeof outcome === 'object')
      this.lifecycle({ operation: 'runner-restart-failed', runner: replacement.view.name, detail: outcome.detail });
    else this.lifecycle({ operation: 'runner-restarted', runner: replacement.view.name });
    return outcome;
  }
  close(id: string) {
    const session = this.sessions.get(id);
    if (!session || this.disposed) return false;
    const remaining = [...this.sessions.values()].filter(candidate => candidate !== session);
    if (!this.workspace.save(remaining.map(candidate => candidate.tab))) {
      this.publish();
      return false;
    }
    const terminate = session.control.recovery.busy || !!session.control.recovery.saved?.reference;
    this.sessions.delete(id);
    this.recentWork.forget(id);
    this.selections.delete(id);
    delete this.savedSelections[id];
    this.forgetSelection(id);
    this.navigation.forget(id, session.control.work);
    this.pool.returnSession(id, session, terminate);
    this.changed();
    return true;
  }
  retain() {
    this.consumers++;
    return () => {
      this.consumers--;
      queueMicrotask(() => {
        if (!this.consumers) void this.dispose().catch(reason => console.error('Runner cleanup failed', reason));
      });
    };
  }
  private restore() {
    if (this.restored) return;
    this.restored = true;
    const tabs = this.workspace.load();
    if (!this.workspace.issue) {
      const ids = new Set(tabs.map(tab => tab.id));
      for (const id of Object.keys(this.savedSelections)) {
        if (ids.has(id)) continue;
        delete this.savedSelections[id];
        this.forgetSelection(id);
      }
    }
    this.navigation.restore(this.workspace.presentation);
    for (const tab of tabs) {
      const session = this.newSession(tab, true);
      this.sessions.set(tab.id, session);
      this.bindSelections(session, undefined, tab.launchOnOpen);
      this.order = Math.max(this.order, tab.createdOrder);
    }
    this.changed();
    for (const tab of tabs) {
      if (tab.launchOnOpen) void this.sessions.get(tab.id)?.open(tab.installationRoot);
    }
  }
  private addSession(session: RunnerSession, placement?: AllocationRequest['placement']) {
    const id = session.view.id;
    if (placement?.kind === 'provisional') this.navigation.beginPlacement(id, placement.mode);
    if (placement?.kind === 'manual') {
      this.navigation.requestPlacement(id, placement.mode);
      prepareNewTabMode(session, placement.mode);
    }
    this.sessions.set(id, session);
    this.bindSelections(session);
  }
  create(location: string, token?: symbol, mode?: RunMode) {
    const allocated = this.createSession({ location, token, placement: mode ? { kind: 'manual', mode } : undefined });
    if (!mode) return allocated;
    return { ...allocated, launched: this.configureNewMode(allocated.session, allocated.launched, mode) };
  }
  add(location: string, mode?: RunMode, pickRoot?: PickRunRoot) {
    const allocated = this.allocate({
      location,
      placement: mode ? { kind: 'manual', mode } : undefined,
      eligible: mode ? session => canConfigureNewTabMode(session, mode) : undefined,
    });
    if (!mode) return allocated;
    return { ...allocated, launched: this.configureNewMode(allocated.session, allocated.launched, mode, pickRoot) };
  }
  private createSession({ location, token, placement }: AllocationRequest) {
    if (this.disposed) throw new HubError(msg('spare.closed'));
    this.restore();
    const order = ++this.order;
    const session = this.newSession({ id: crypto.randomUUID(), createdOrder: order, name: `Runner ${order}`,
      installationRoot: location, launchOnOpen: true });
    if (token && !session.reserve(token)) throw new HubError(msg('runtime.session.reservationFailed'));
    this.addSession(session, placement);
    this.changed();
    return { session, launched: session.open(location) };
  }
  async deliverWorkloadAction(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void) {
    const installation = this.poolSnapshot.installation;
    if (!installation || !actionDelivery(start.action, start.candidate))
      return actionError(new HubError(msg('workloads.actionUnavailable')));
    const token = Symbol(start.action);
    const mode = flow.placementMode;
    const { session, launched } = this.allocate({
      location: installation.root, token, eligible: session => flow.supportedBy(session.control),
      placement: mode ? { kind: 'provisional', mode } : undefined,
    });
    const id = session.view.id;
    const ownsTab = () => !this.disposed && this.get(id) === session && session.ownsAssignment(token);
    try {
      publish({ stage: 'allocating', runner: session.view.name });
      await launched;
      await waitForActionDestination(session.control);
      const result = await flow.execute(session.control, ownsTab, verifiedMode => {
        if (mode) this.navigation.settlePlacement(id, session.control.work, verifiedMode);
        else this.navigation.confirmMode(id, session.control.work, verifiedMode);
      });
      return { ...result, tab: ownsTab() ? id : undefined };
    } finally {
      if (mode) this.navigation.settlePlacement(id, session.control.work);
      session.release(token);
    }
  }
  allocate(request: AllocationRequest | string, reservation?: symbol) {
    const { location, token, provider, placement, eligible } = typeof request === 'string'
      ? { location: request, token: reservation } as AllocationRequest : request;
    if (this.disposed) throw new HubError(msg('spare.closed'));
    const pooled = this.pool.acquire(location, token, provider, eligible);
    if (!pooled) return this.createSession({ location, token, placement });
    const { session, returned } = pooled;
    const order = ++this.order;
    const tab = { id: crypto.randomUUID(), createdOrder: order, name: `Runner ${order}`,
      installationRoot: location, launchOnOpen: true };
    try {
      session.promote(tab, this.changed);
    } catch (reason) {
      this.pool.returnSession(tab.id, session, true);
      throw reason;
    }
    this.addSession(session, placement);
    if (!returned) this.lifecycle({ operation: 'spare-promoted', runner: tab.name });
    this.changed();
    return { session, launched: Promise.resolve(), promoted: !returned };
  }
  private configureNewMode(session: RunnerSession, launched: Promise<void>, mode: RunMode, pickRoot?: PickRunRoot) {
    const id = session.view.id;
    return configureNewTabMode(session, launched, mode, () => this.get(id) === session, applied => {
      if (applied) this.navigation.confirmMode(id, session.control.work, mode);
      this.changed();
    }, pickRoot);
  }
  intentionalShutdown() {
    if (this.disposed) return;
    for (const session of this.sessions.values()) {
      session.control.tabClosing = true;
      session.control.recovery.close();
    }
    if (this.restored) this.workspace.save([...this.sessions.values()].map(session => session.tab), this.navigation.snapshot);
    return this.pool.suspendPreparation();
  }
  dispose() {
    if (this.disposal) return this.disposal;
    this.intentionalShutdown();
    this.disposed = true;
    this.listeners.forEach(listener => listener());
    this.restarts.dispose();
    this.entry.attachments.dispose();
    this.disposal = Promise.all([this.pool.dispose(), ...[...this.sessions.values()].map(session => session.dispose())]);
    this.sessions.clear();
    this.recentWork.clear();
    this.workListeners.clear();
    this.selections.clear();
    this.listeners.clear();
    this.lifecycleListeners.clear();
    return this.disposal;
  }
}
