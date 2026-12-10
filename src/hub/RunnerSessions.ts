import { msg, errorText, HubError, type HubText } from './i18n';
import type { IMarker } from '@xterm/xterm';
import { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { Pty, PtyExit, PtyProvenance } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { RunnerProcess } from './RunnerProcess';
import { RunnerStartupOutput, startupProgress } from './runnerStartupOutput';
import { RunnerTabRestoration } from './RunnerTabRestoration';
import { RunnerInput } from './runnerInput';
import { RunnerGeometry } from './runnerGeometry';
import { RunnerControl, commandNamed, isRunnerCommand, isWorkDeliveryCommand, type ControlSnapshot, type RunnerObservation } from './runnerControl';
import { RunnerReferenceSelection } from './referenceSelection';
import type { RunnerRemovalRisk, RunnerRemovalTarget, RunnerView } from './model';
import { SingleEntry, idleReason, type EntryCompletionUrlSettings, type EntryDefaults, type SingleEntryDefaults } from './singleEntry';
import type { WorkCompletionUrl } from './workCompletionUrl';
import { FailedSubmissionDrafts, presentSubmission, retainsRejectedDraft, SubmissionQueue, submitInstruction, submissionOutcome,
  type SubmissionReceipt } from './runnerSubmission';
import { RunnerWorkspace, type RunnerTabRecord } from './RunnerWorkspace';
import type { StatusIncident } from './RunnerStatusNotifications';
import { recoveryDetail } from './RunnerRecovery';
import { RunnerNavigation, type RunnerPlacement, type RunMode } from './RunnerNavigation';
import { RunnerPool, type PoolEvent } from './RunnerPool';
import { RunnerRestarts, type RestartTarget, type RestartOutcome, type RestartProblem } from './RunnerRestarts';
import type { RunnerInstallation } from './runnerInstallation';
import { copy, same, sameInstallation } from './runnerConfigContract';
import type { AccountIdentity, UsageOperation } from './accountUsageContract';
import { RunnerTabIdentity } from './RunnerTabIdentity';
import { RunnerOptionCatalogs } from './RunnerOptionCatalogs';
import { issueUserAction, type WorkAttempt, type WorkSuccess,
  type WorkObservationListener } from './runnerWork';
import { HubSelections } from './HubSelections';
import { RunnerQuickConfig } from './RunnerQuickConfig';
import { InstructionHistory } from './instructionHistory';
import type { TerminalTheme } from './terminalTheme';
import { actionError, RunnerWorkloadAction, waitForActionDestination, type WorkloadActionResult } from './RunnerWorkloadAction';
import { actionDelivery, discoverWorkloadActions, matchesDetachedSettlement, showWorkloadManagement,
  type SettlementSource, type WorkloadActionStart, type WorkloadActionUpdate } from './workloadManagement';
import { presentTabSettlement, tabWorkActions } from './runnerTabWork';
import type { Appearance } from './projectManagement';
import { RecentRunnerWork } from './RecentRunnerWork';

type AllocationRequest = {
  location: string;
  token?: symbol;
  provider?: string;
  eligible?: (session: RunnerSession) => boolean;
  placement?: RunnerPlacement;
};
function submissionDestination({ run_mode, target, context_location }: RunnerObservation) {
  return { run_mode, target, root: context_location?.kind === 'direct_root' ? context_location.path : undefined };
}
type SubmissionDestination = ReturnType<typeof submissionDestination>;

function processExitDetail(event: PtyExit) {
  return event.code === 0 && !event.error && event.settled ? undefined
    : msg(event.code !== null ? 'lifecycle.exit' : event.settled ? 'lifecycle.exitUnknown' : 'lifecycle.streamEnded',
      { code: event.code ?? undefined, diagnostic: event.error ?? '' });
}

export class RunnerSession {
  readonly instructionHistory = new InstructionHistory();
  readonly presentation: RunnerTerminalPresentation;
  get terminal() { return this.presentation.terminal; }
  get logViewport() { return this.presentation.logViewport; }
  hubSelections?: HubSelections;
  get requestedRunMode() {
    if (this.control.observationFresh) return this.control.snapshot.observation?.run_mode;
    if (this.showRecover) return this.control.recovery.saved?.runMode
      ?? this.tabRecord?.lastVerified?.runMode ?? this.tabRecord?.recoveryHint?.runMode;
  }
  private readonly submissions = new SubmissionQueue();
  private workSubmissionsPending = 0;
  readonly failedDrafts = new FailedSubmissionDrafts();
  private readonly receipts = new Map<SubmissionReceipt, { selection?: RunnerReferenceSelection;
    restore: (staged?: boolean, retainText?: boolean) => void; detail: RunnerView['detail'] }>();
  private draftRevision = 0;

  readonly input: RunnerInput;
  private readonly parsed: { dispose(): void };
  readonly control: RunnerControl;
  readonly quick: RunnerQuickConfig;
  readonly references: RunnerReferenceSelection;
  private readonly process: RunnerProcess;
  private readonly startupOutput = new RunnerStartupOutput();
  private startupWaitRetired = false;
  private cacheWait?: { elapsedMs?: number };
  get startupCacheWait() { return this.cacheWait; }
  private readonly restoration: RunnerTabRestoration;
  private readonly tabIdentity = new RunnerTabIdentity();
  private get pty() { return this.process.pty; }
  private cleanup?: Promise<void>;
  private replacementOutputPending: boolean;
  private pendingPtyProvenance?: PtyProvenance;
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
  private crashRecoveryActive = false;
  get recoveringCrash() { return this.crashRecoveryActive; }
  set recoveringCrash(active: boolean) {
    this.crashRecoveryActive = active;
    this.refreshProgress();
  }
  private failureCapture?: Promise<void>;
  private readonly observedAdmissions = new WeakSet<WorkAttempt>();
  private subsequentWorkAdmitted = false;
  private reservation?: symbol;
  get terminationIssue() { return this.process.terminationIssue; }
  get restartCleanupProblem(): RestartProblem {
    return { state: this.process.terminationFailed ? 'failed' : 'unconfirmed', detail: msg('restart.cleanupFailed') };
  }
  get replacementProblem(): RestartProblem | undefined {
    const { launchIssue, exit } = this.process;
    if (exit) return { state: exit.settled || this.process.terminationFailed ? 'failed' : 'unconfirmed',
      detail: processExitDetail(exit) ?? msg('restart.launchFailed') };
    if (launchIssue) return { state: launchIssue.definitive ? 'failed' : 'unconfirmed', detail: launchIssue.detail };
    if (this.control.connectionFailed)
      return { state: 'unconfirmed', detail: this.connectionDiagnostic?.text ?? msg('restart.launchFailed') };
  }
  get replacementReady() {
    const { observation, deliveryIncomplete } = this.control.snapshot;
    return this.process.running && !this.view.closing && this.control.observationFresh
      && !deliveryIncomplete && !!observation && observation.execution.lifecycle_state !== 'INTERACTIVE_STARTING';
  }
  private connected = false;
  readonly installationRoot: string;
  get terminationSettled() { return this.process.settled; }
  get canConfirmRestoration() {
    return this.process.running && this.view.status === 'running' && !this.view.closing && !this.control.connectionFailed;
  }
  get canRetryTermination() { return !!this.pty && !this.terminationSettled; }
  get canRecover() {
    return this.showRecover && (this.terminationSettled || !!this.pty)
      && !this.recoveringCrash && !this.failureCapture && (!this.view.closing || !!this.terminationIssue);
  }
  get showRecover() {
    return !!this.tabRecord && (this.view.status === 'failed' ||
      this.view.status === 'running' && this.control.connectionFailed);
  }
  get canCompose() {
    return !this.disposed && !this.view.closing
      && (this.view.status === 'starting' || this.view.status === 'running');
  }
  private retainConnectionFailure() {
    if (!this.tabRecord || !this.control.connectionFailed || this.view.status !== 'running') return;
    const notifications = this.presentation.notifications;
    const diagnostic = this.connectionDiagnostic;
    if (!diagnostic) return;
    const id = this.restoration.capture(notifications, this.terminal, null, diagnostic, this.processOutputStart?.line);
    notifications.collapse(id);
  }
  beginCrashRecovery() {
    const prior = this.tabRecord;
    if (!prior) return false;
    this.retainConnectionFailure();
    const notifications = this.presentation.notifications;
    for (const entry of notifications.entries) {
      if (entry.kind === 'termination') notifications.collapse(entry.id);
    }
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
    const { manualRecoveryRequired: _manual, ...tab } = this.tabRecord;
    this.tabRecord = { ...tab, launchOnOpen: true };
  }
  get recoveryFailureDetail() {
    return recoveryDetail(this.control.recovery.failure);
  }
  private readonly communicationNotice = {};
  private get connectionDiagnostic() {
    return this.control.connectionNotice(this.view.status === 'running' && !this.view.closing, this.installationRoot);
  }
  private refreshNotifications() {
    if (!this.view.id || this.presentationTransferred) return;
    const notifications = this.presentation.notifications;
    const connection = this.connectionDiagnostic;
    if (connection) notifications.publish(connection.source, { text: connection.text });
    const communication = this.view.status === 'running' && !this.view.closing && !connection
      && this.control.observationDiagnostic;
    if (communication) notifications.publish(this.communicationNotice, { text: communication }, true);
    else notifications.remove(this.communicationNotice);
    this.control.typedRun.presentInitiations(notifications);
    notifications.reconcilePresentation();
    this.control.recovery.presentNotices(notifications, this.connected && !this.view.closing);
    this.process.presentTerminationIssue(notifications);
    this.geometry?.presentSuspension(notifications, this.view.status === 'running');
    this.refreshProgress();
  }

  private refreshProgress() {
    if (!this.view.id || this.presentationTransferred) return;
    const { recovery, snapshot } = this.control;
    this.presentation.notifications.setProgress(this.recoveringCrash || recovery.busy && snapshot.state === 'ready'
      ? msg('lifecycle.recovering') : startupProgress(this.cacheWait, this.view.status, snapshot.state === 'connecting'));
  }

  private changed() {
    this.refreshNotifications();
    return this.onChanged();
  }
  private dismissIncident(incident: StatusIncident) {
    if (this.disposed || this.presentationTransferred || !this.tabRecord) return false;
    const prior = this.tabRecord;
    const recovery = this.control.recovery;
    const save = () => {
      if (incident.recoveryTarget === 'legacy' || incident.recoveryTarget && !recovery.saved) {
        const { recoveryHint, ...tab } = prior;
        this.tabRecord = tab;
      }
      if (this.onChanged() !== false) return true;
      this.tabRecord = prior;
      return false;
    };
    if (incident.kind !== 'recovery') return save();
    if (!recovery.retire(incident, save)) return false;
    this.changed();
    return true;
  }
  get submissionUncertain() {
    return this.control.commandUnresolved || this.control.brief.blocked || this.control.typedRun.uncertain
      || this.control.attachmentLocked;
  }
  view: RunnerView;
  composerCompact = false;
  private tabRecord?: RunnerTabRecord;
  get workCompletionUrl() { return this.tabRecord?.workCompletionUrl; }
  setWorkCompletionUrl(workCompletionUrl: WorkCompletionUrl) {
    if (!this.tabRecord || this.disposed || this.view.closing) return;
    this.tabRecord = { ...this.tabRecord, workCompletionUrl };
    this.changed();
  }
  get tab() {
    if (!this.tabRecord) throw new Error('Hidden Runner has no workspace tab');
    const { recovery: _prior, detachedRecovery: _detached, failure, incidents, retiredRecoveryTargets, ...tab } = this.tabRecord;
    const { saved, lastDetached, retiredTargets } = this.control.recovery;
    return { ...tab,
      incidents: this.presentation.notifications.retained,
      retiredRecoveryTargets: [...retiredTargets],
      ...(saved ? { recovery: saved } : {}), ...(lastDetached ? { detachedRecovery: lastDetached } : {}) };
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
    const { control } = this, { snapshot, work, recovery, config } = control;
    const { observation } = snapshot;
    // Compare eligibility facts rather than observation serials or verification receipt IDs.
    return JSON.stringify([this.view.status, this.view.closing, snapshot.state, snapshot.subscription,
      snapshot.runnerSessionId, control.observationFresh, observation?.execution, observation?.attention,
      observation?.run_mode, observation?.target, this.retainedWorkloadSettled,
      this.input.canSubmit, this.submissionUncertain, control.pending, idleReason(this),
      work.activity, work.blocked, this.restartInventoryUnresolved,
      config.uncertain, this.restartConfigurationUnsettled,
      recovery.connectedReference, recovery.code === 'RECOVERY_SAVE_FAILED',
      this.references.capable, this.references.prepared]);
  }
  private get restartConfigurationUnsettled() {
    const { config } = this.control;
    return !!config.plan || Object.entries(config.draft).some(([key, value]) =>
      !same(value, config.settings?.[key as keyof typeof config.draft]));
  }
  retireTab(changed: () => void) {
    this.onChanged = changed;
    this.control.tabClosing = true;
    this.control.recovery.discard();
    this.control.work.suspendDiscovery();
    this.hubSelections = undefined;
    this.tabRecord = undefined;
    this.tabIdentity.observe(undefined, this.installationRoot, this.control.snapshot);
    this.update({ closing: true });
  }
  verifyReusable(blocked?: () => void) { return this.verifyIdle(false, blocked); }
  verifyRestart(blocked?: () => void) { return this.verifyIdle(true, blocked); }
  private async verifyIdle(preserveDraft: boolean, blocked?: () => void) {
    const checkIdle = () => {
      const idle = this.safeIdle(preserveDraft);
      if (!idle) blocked?.();
      return idle;
    };
    await this.control.fresh(true);
    if (!checkIdle()) return false;
    if (preserveDraft) await this.control.work.refreshInventory();
    if (!checkIdle()) return false;
    const retainedWithoutFileAccess = preserveDraft && this.retainedWorkloadSettled
      && commandNamed(this.control.snapshot, '/files')?.enabled === false;
    if (!retainedWithoutFileAccess) await this.references.verifyAssignment();
    return checkIdle();
  }
  constructor(tab: RunnerTabRecord | Pick<RunnerTabRecord, 'installationRoot'>,
    private onChanged: () => boolean | void, restored = false, catalogs?: RunnerOptionCatalogs,
    observeAccountUsage?: (payload: unknown) => void, readonly verifiedInstallation?: Readonly<RunnerInstallation>,
    observationApplied?: WorkObservationListener,
    retainedPresentation?: RunnerTerminalPresentation, private readonly startupWaitChanged?: () => void) {
    this.presentation = retainedPresentation ?? new RunnerTerminalPresentation();
    this.replacementOutputPending = !!retainedPresentation;
    const record = 'id' in tab ? tab : undefined;
    if (record) {
      const { recovery, detachedRecovery, failure, incidents, retiredRecoveryTargets, ...metadata } = record;
      this.tabRecord = metadata;
    }
    this.restoration = new RunnerTabRestoration(restored);
    const notifications = this.presentation.notifications;
    if (!retainedPresentation) {
      notifications.restore(record?.incidents ?? []);
      if (record?.failure) this.restoration.migrate(notifications, record.failure);
    }
    notifications.bindDismissal(incident => this.dismissIncident(incident));
    this.installationRoot = tab.installationRoot;
    // Empty display fields remain private until the workspace assigns a tab at promotion.
    this.view = { id: this.tabRecord?.id ?? '', createdOrder: this.tabRecord?.createdOrder ?? 0,
      name: this.tabRecord?.name ?? '', status: this.tabRecord?.launchOnOpen === false
        ? (this.tabRecord.manualRecoveryRequired ? 'failed' : 'exited') : 'starting',
      canSubmit: false, draft: '', submitting: false, exitCode: record?.failure?.exitCode };
    this.control = new RunnerControl(() => {
      if (!this.disposed) {
        this.tabIdentity.observe(this.tabRecord?.id, this.installationRoot, this.control.snapshot);
        if (this.control.snapshot.state !== 'connecting') this.retireStartupWait();
        this.connected ||= this.control.observationFresh;
        if (this.connected && this.control.snapshot.state !== 'ready') this.quick.finishRestoration();
        this.quick.observeSettlements();
        this.quick.observeConfigInteraction();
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
      else if (event.kind === 'started') {
        this.restoration.markPrevious(notifications);
        this.update({ status: 'running', exitCode: undefined });
      }
      else this.processLaunchFailed(event.detail);
    }, (bytes, consumed, provenance) => {
      if (this.disposed) { consumed(); return; }
      // Native binds the stream on the first chunk, even if the parser consumes it.
      if (provenance) this.pendingPtyProvenance = provenance;
      const { output, wait } = this.startupOutput.push(bytes);
      if (output.length) this.writeProcessOutput(output, consumed);
      // The native reader waits for this acknowledgment before sending the next chunk.
      else consumed();
      if (wait && !this.startupWaitRetired && (!this.cacheWait || this.cacheWait.elapsedMs !== wait.elapsedMs)) {
        this.cacheWait = wait;
        this.refreshProgress();
        this.startupWaitChanged?.();
      }
    }, reason => this.error(reason));
    this.quick = new RunnerQuickConfig(this.control, () => this.hubSelections,
      () => !this.disposed && !this.reservation && !this.view.closing && this.view.status === 'running'
        && !this.recoveringCrash,
      () => {
        if (!this.disposed) { this.captureVerified(); this.changed(); }
      }, () => this.canRestoreSelections(), token => this.ownsAssignment(token), notifications);
    this.restoration.initialize(this.control.recovery, record);
    this.references = new RunnerReferenceSelection(this.control, () => { if (!this.disposed) this.changed(); });
    if (this.presentation.usesConPty) this.geometry = new RunnerGeometry(this.terminal,
      (cols, rows) => this.presentation.resize(cols, rows));
    this.input = new RunnerInput(this.terminal, text => this.process.write(new TextEncoder().encode(text)),
      () => this.protocolChanged(),
      reason => this.error(reason));
    this.parsed = this.terminal.onWriteParsed(() => this.protocolChanged());
    this.refreshNotifications();
  }
  private writeProcessOutput(bytes: Uint8Array, consumed?: () => void) {
    if (this.replacementOutputPending) {
      this.replacementOutputPending = false;
      this.presentation.beginReplacementOutput(() => {
        if (!this.disposed) this.processOutputStart = this.terminal.registerMarker(0);
      });
    }
    const provenance = this.pendingPtyProvenance;
    this.pendingPtyProvenance = undefined;
    this.presentation.write(bytes, () => { this.geometry?.parsedBatch(); consumed?.(); }, provenance);
  }
  private retireStartupWait(flush = false) {
    this.startupWaitRetired = true;
    this.cacheWait = undefined;
    if (flush) {
      const pending = this.startupOutput.flush();
      if (pending.length) this.writeProcessOutput(pending);
    }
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
    if (recovery.busy || !this.canConfirmRestoration) return;
    if (recovery.outcome === 'recovered' && this.tabRecord?.manualRecoveryRequired)
      this.confirmCrashRecovery();
    if (this.recoveringCrash) return;
    if (admitted) {
      if (!this.subsequentWorkAdmitted) {
        this.subsequentWorkAdmitted = true;
        this.quick.finishRestoration();
      }
    }
    if (this.tabRecord?.manualRecoveryRequired && this.subsequentWorkAdmitted
      && this.control.observationFresh && recovery.contextReconciled
      && recovery.restoredTargetReplaced) this.confirmCrashRecovery();
  }
  private captureVerified() {
    const { observation } = this.control.snapshot;
    const recovery = this.control.recovery;
    if (!this.tabRecord || !observation || !this.control.observationFresh || recovery.busy
      || recovery.saved?.reference && !recovery.saved.runMode) return;
    // Fresh settings do not confirm historical work recovery or retire its retained hint.
    this.tabRecord = { ...this.tabRecord, lastVerified: {
      target: { ...observation.target }, runMode: observation.run_mode,
      workflowKind: observation.execution.workflow_kind,
    } };
  }
  private protocolChanged() {
    const canSubmit = !this.process.exited && this.view.status !== 'failed' && !!this.input?.canSubmit;
    if (this.view.canSubmit !== canSubmit) this.update({ canSubmit });
  }
  private error(reason: unknown) {
    if (!this.disposed && !this.process.exited && !this.view.closing) this.update({ detail: errorText(reason) });
  }
  private submissionBlocked(reason: unknown) {
    if (!this.disposed && !this.process.exited && !this.view.closing && this.view.status !== 'failed') {
      const detail = msg('lifecycle.submissionBlocked', { reason: errorText(reason) });
      this.presentation.notifications.publish({}, { text: detail });
      this.update({ detail });
    }
  }
  get foregroundInteraction() {
    return this.control.observationFresh && !!this.control.snapshot.observation?.attention.foreground_interaction_active
      || this.control.config.progress?.state === 'pending-interaction'
      || this.control.work.progress?.state === 'pending-interaction'
      || this.control.snapshot.results.some(r => r.state === 'pending-interaction')
      || this.control.taskTabActionPending && this.control.snapshot.features?.results.some(r =>
        r.operation === 'workload.settle' && r.state === 'pending-interaction')
      || this.references.results.some(r => r.state === 'pending-interaction');
  }
  respondToTabTask(text: string) {
    if (!this.canCompose || !this.control.taskTabActionPending || !this.foregroundInteraction) return;
    try {
      this.input.submitForeground(text);
      this.logViewport.jumpToLatest();
    } catch (reason) { this.submissionBlocked(reason); }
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
      || this.view.status !== 'running' || !control.observationFresh || !observation
      || this.reservation || this.submissionUncertain || this.view.submitting
      || !preserveDraft && (this.view.draft || this.failedDrafts.pending)
      || control.pending || control.config.busy || control.config.uncertain || control.work.busy
      || control.work.blocked && !(retained && control.work.activity === 'attention')
      || !this.references.capable || this.references.prepared) return false;
    if (this.restartConfigurationUnsettled) return false;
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
    const { activity, observation, deliveryIncomplete } = control.snapshot;
    if (this.disposed || this.terminationIssue || !this.process.running || !this.pty
      || this.view.status !== 'running' || !control.observationFresh || !observation || deliveryIncomplete
      || activity === 'unknown' || !activity) return 'unknown';
    if (activity !== 'idle') return 'active';
    const connected = control.recovery.connectedLifecycle;
    if (connected && !connected.terminal)
      return control.recovery.saved?.runMode === observation.run_mode ? 'active' : 'unknown';
    const { execution, attention, issue_run_execution: issue, issue_run_user_action: userAction } = observation;
    if (execution.lifecycle_state !== 'INTERACTIVE_READY' || execution.owned_execution_alive !== false
      || execution.workflow_kind !== '' || attention.foreground_interaction_active || attention.account_setup_required
      || attention.restart_confirmation_required || attention.termination_confirmation_active
      || attention.awaiting_user_command_reason || attention.suspension_status !== 'inactive'
      || observation.run_mode === 'issue-run' && (issue && issue.status !== 'idle' || userAction && userAction.status !== 'not_required'))
      return 'unknown';
    const work = control.work.observedActivity;
    if (work === 'attention') return 'active';
    if (work === 'running' || work === 'unknown' || control.work.hasUnresolvedAttempts || control.work.writing
      || this.workSubmissionsPending || control.workCommandUnresolved
      || control.brief.busy || control.brief.blocked || control.typedRun.pending || control.typedRun.uncertain
      || this.recoveringCrash || control.recovery.busy || control.recovery.adoptionUnresolved) return 'unknown';
    return 'settled';
  }
  get hasActiveWork() {
    const { activity } = this.control.snapshot;
    return this.removalRisk === 'active' || this.process.running && (
      activity !== undefined && activity !== 'idle' && activity !== 'unknown'
      || this.control.work.activity === 'running');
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
    const synchronizing = activity === 'unknown' && this.view.status === 'running' && deliveryIncomplete === true;
    return { ...this.view, ...this.tabIdentity.display, activity, synchronizing,
      issueRunActivityGroups, issueUserActionRequired, removalRisk: this.removalRisk,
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
  ownsAssignment(token: symbol, attachmentLease?: symbol) {
    return this.reservation === token && !this.disposed && !this.view.closing
      && (this.control.ownsAttachments(attachmentLease) || !this.control.attachmentLocked) && this.view.status === 'running';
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
    this.retireStartupWait(true);
    this.quick.finishRestoration();
    if (this.tabRecord && !this.view.closing) {
      this.tabRecord = this.restoration.failed(this.tabRecord, this.control.recovery.busy, this.connected);
      this.restoration.launchFailed(this.presentation.notifications, detail);
    } else if (this.view.id) this.presentation.notifications.publish({}, { text: detail });
    this.control.stop(msg('runtime.control.launchFailed'));
    this.update({ status: 'failed', detail });
  }
  private processExited(event: PtyExit & { control?: ControlSnapshot }) {
    this.retireStartupWait(true);
    const closing = this.view.closing || this.control.tabClosing;
    const unexpected = !closing && (event.code !== 0 || !event.settled || !!event.error);
    const detail = processExitDetail(event);
    if (this.tabRecord && unexpected) {
      const recovery = this.control.recovery;
      const tab = this.restoration.failed(this.tabRecord,
        recovery.busy || recovery.code === 'RECOVERY_CONNECTION_ENDED', this.connected);
      const diagnostic = { source: typeof detail === 'object' ? detail : this.process,
        text: detail ?? msg('lifecycle.normalExit') };
      const retained = !event.error && event.terminationError && typeof detail === 'object'
        ? { ...diagnostic, text: { ...detail, values: { ...detail.values, diagnostic: event.terminationError } } }
        : diagnostic;
      this.tabRecord = tab;
      const notifications = this.presentation.notifications;
      const truncation = {};
      const capture = () => this.restoration.capture(notifications, this.terminal, event.code, retained,
        this.processOutputStart?.line, truncation);
      capture();
      this.failureCapture = this.presentation.drained().then(() => {
        this.failureCapture = undefined;
        if (this.disposed || !this.tabRecord) return;
        capture();
        this.changed();
      });
    } else if (this.tabRecord && !closing) this.tabRecord = { ...this.tabRecord, launchOnOpen: false };
    if (this.view.id && !unexpected && !detail && event.code === 0 && !closing)
      this.presentation.notifications.publish({}, { text: msg('lifecycle.normalExit'), tone: 'result' });
    else if (this.view.id && detail && !closing && !this.tabRecord)
      this.presentation.notifications.publish({}, { text: detail });
    const status = unexpected ? 'failed' : 'exited';
    this.view = { ...this.view, status, canSubmit: false, exitCode: event.code, detail };
    this.control.stop(msg('runtime.control.processExited'), event.control);
    this.quick.finishRestoration();
    this.references.dispose();
    this.changed();
  }
  promote(tab: RunnerTabRecord, changed: () => void) {
    if (this.disposed || this.tabRecord) throw new HubError(msg('spare.unavailable', { reason: msg('spare.changed') }));
    this.tabRecord = tab;
    const snapshot = this.control.snapshot;
    this.tabIdentity.observe(tab.id, this.installationRoot,
      this.control.observationFresh ? snapshot : { ...snapshot, observation: undefined });
    this.onChanged = changed;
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
  presentSubmission(receipt: SubmissionReceipt) {
    if (!this.disposed && !this.presentationTransferred)
      presentSubmission(this.presentation.notifications, this.control, receipt, this.view.name);
  }

  showDiagnostic(text: HubText) {
    if (text && !this.disposed && !this.presentationTransferred) {
      this.presentation.notifications.publish({}, { text });
      this.changed();
    }
  }

  private observeSubmission() {
    for (const [receipt, submission] of this.receipts) {
      const { selection, restore } = submission;
      const { state, detail } = this.submissionResult(receipt);
      this.presentSubmission(receipt);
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
      if (state === 'rejected' || state === 'not-sent') restore('brief' in receipt && receipt.staged,
        retainsRejectedDraft(receipt));
      else selection?.dispose();
    }
  }

  private async deliveryReady(instruction: boolean) {
    const { control } = this;
    const ready = await control.when(() => {
      if (!this.canCompose || control.snapshot.state === 'disconnected' || this.foregroundInteraction) return false;
      if (this.view.status === 'running' && control.sessionId && control.snapshot.state === 'ready'
        && (!instruction || !control.assignmentLocked)) return true;
    });
    if (ready) return;
    throw new HubError(control.snapshot.detail || msg('runtime.session.inputUnavailable'));
  }

  async submit(briefRun = false) {
    const text = this.view.draft ?? '';
    if (!this.canCompose) { this.submissionBlocked(new HubError(msg('runtime.session.inputUnavailable'))); return; }
    const foreground = this.foregroundInteraction;
    if (!briefRun && (foreground || !text)) {
      try {
        this.input.submitForeground(text);
        this.logViewport.jumpToLatest();
        if (text) this.clearSubmittedDraft(text);
        this.changed();
      } catch (reason) { this.submissionBlocked(reason); }
      return;
    }
    if (this.control.snapshot.state === 'disconnected') {
      this.submissionBlocked(new HubError(this.control.snapshot.detail || msg('runtime.control.unavailable')));
      return;
    }
    if (briefRun && !text) return;
    const command = !briefRun && isRunnerCommand(text);
    const { observation, presentationGeneration, features } = this.control.snapshot;
    const destination = observation && !command
      ? copy(submissionDestination(observation)) : undefined;
    const generation = features?.generation || undefined;
    const duringStartup = !this.connected;
    this.quick.finishRestoration();
    let selection: RunnerReferenceSelection | undefined;
    try {
      if (!command) selection = !briefRun && this.deliversFollowup(observation)
        ? new RunnerReferenceSelection(this.control, () => {}) : this.references.takeDraft();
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
    const deliversWork = !command || isWorkDeliveryCommand(text);
    if (deliversWork) this.workSubmissionsPending++;
    const deliver = async () => {
      try {
        await this.deliveryReady(!command);
        if (generation !== undefined && generation !== this.control.snapshot.features?.generation
          || presentationGeneration && presentationGeneration !== this.control.snapshot.presentationGeneration
          || this.foregroundInteraction)
          throw new HubError(msg('runtime.session.ownershipChanged'));
        await this.deliverSubmission(text, briefRun, destination, selection, restore);
      } catch (reason) {
        selection?.finishSubmission(false);
        restore(false, duringStartup);
        this.submissionBlocked(reason);
      }
    };
    const submitted = command ? deliver() : this.submissions.enqueue(deliver);
    this.update({ submitting: true });
    try { await submitted; }
    finally {
      if (deliversWork) this.workSubmissionsPending--;
      this.update({ submitting: this.submissions.pending });
    }
  }

  private async deliverSubmission(text: string, brief: boolean,
    destination: SubmissionDestination | undefined, selection: RunnerReferenceSelection | undefined,
    restore: (staged?: boolean, retainText?: boolean) => void) {
    const { control } = this;
    let receipt: SubmissionReceipt;
    if (!selection) {
      receipt = await control.submitCommand(text);
    } else {
      const { observation, presentationGeneration } = control.snapshot;
      const context = destination ?? (observation && submissionDestination(observation));
      const prepare = brief || !this.deliversFollowup(observation) || selection.hasDraft;
      const deliver = () => submitInstruction(control, text, brief, selection, prepare, () => {
        const latest = control.snapshot.observation;
        if (!this.canCompose || this.foregroundInteraction || control.assignmentLocked
          || control.snapshot.presentationGeneration !== presentationGeneration
          || context && (!latest || !same(context, submissionDestination(latest))))
          throw new HubError(msg('runtime.session.ownershipChanged'));
        if (prepare && this.references.hasUncertainMutation)
          throw new HubError(msg('runtime.references.unresolved'));
      });
      receipt = await deliver();
    }
    const { detail } = this.submissionResult(receipt);
    this.receipts.set(receipt, { selection, restore, detail });
    this.update({ detail });
    this.observeSubmission();
    this.changed();
  }

  private submissionResult(receipt: SubmissionReceipt) {
    const { state, detail } = submissionOutcome(this.control, receipt, this.view.name);
    if (state === 'not-sent')
      return { state, detail: msg('lifecycle.submissionBlocked', { reason: 'notSent' in receipt
        ? receipt.submission?.code || msg('runtime.session.inputUnavailable') : detail }) };
    if (typeof detail === 'object' && (state === 'rejected' || state === 'unknown')
      && !['work.rejected', 'work.inputRejected', 'work.retained', 'runtime.session.deliveryFailure'].includes(detail.key))
      return { state, detail: msg('lifecycle.submissionResult', { detail }) };
    return { state, detail };
  }

  private deliversFollowup(observation?: RunnerObservation) {
    return !!observation && ['pure-direct-run', 'direct-run', 'task-run'].includes(observation.run_mode)
      && (observation.execution.owned_execution_alive || this.control.work.hasExecution(observation.run_mode));
  }

  async closeTab() {
    if (!this.disposed) {
      this.retireStartupWait(true);
      this.control.tabClosing = true;
      this.update({ closing: true });
    }
    const settled = await this.process.close();
    if (!this.disposed) this.changed();
    return settled;
  }
  closeFailure(reason: unknown) {
    const detail = errorText(reason);
    if (['failed', 'exited'].includes(this.view.status) && detail)
      this.presentation.notifications.publish({}, { text: detail });
    this.update({ detail });
  }
  showCrashRecoveryFailure(detail: ReturnType<typeof errorText>) {
    const connection = this.connectionDiagnostic;
    this.restoration.launchFailed(this.presentation.notifications, connection?.text ?? detail);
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
  operation: PoolEvent['operation'] | 'spare-promoted' | 'runner-restarted' | 'runner-restart-failed'
    | 'runner-recovered' | 'runner-recovery-failed' | 'runner-restart-unconfirmed'
    | 'runner-recovery-unconfirmed';
  actual?: 'succeeded' | 'failed' | 'unknown';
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
  readonly navigation = new RunnerNavigation(() => this.saveAndPublish());
  readonly recentWork = new RecentRunnerWork(() => this.changed());
  private readonly sessions = new Map<string, RunnerSession>();
  private readonly listeners = new Set<() => void>();
  private readonly workListeners = new Set<(session: RunnerSession, attempt: WorkAttempt, settledSuccess: boolean, success?: WorkSuccess) => void>();
  readonly subscribeWork = (listener: (session: RunnerSession, attempt: WorkAttempt, settledSuccess: boolean, success?: WorkSuccess) => void) => {
    this.workListeners.add(listener);
    return () => { this.workListeners.delete(listener); };
  };
  private snapshot: readonly RunnerView[] = [];
  private order = 0;
  private nextAutomaticNameNumber = 1;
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
    const session = new RunnerSession(tab, changed, restored, this.optionCatalogs,
      payload => this.observeAccountUsage?.(payload, tab.installationRoot), installation,
      (attempt, settledSuccess, success) => {
        if (!this.disposed && this.sessions.get(session.view.id) === session)
          this.workListeners.forEach(listener => listener(session, attempt, settledSuccess, success));
      }, retainedPresentation, () => {
        if (!this.disposed && this.sessions.get(session.view.id) === session) this.publish();
      });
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
    this.pool.setInstallation(installation);
    if (installation) this.restore();
    this.changed();
  }
  readonly entry: SingleEntry;
  private readonly selections = new Map<string, HubSelections>();
  private readonly savedSelections: Record<string, EntryDefaults>;
  constructor(defaults: SingleEntryDefaults = {}, saveDefaults: (value: SingleEntryDefaults) => void = () => {},
    savedSelections: Record<string, EntryDefaults> = {},
    private readonly saveSelections: (id: string, value: EntryDefaults) => void = () => {},
    private readonly forgetSelection: (id: string) => void = () => {},
    private readonly observeAccountUsage?: (payload: unknown, installationRoot: string) => void,
    completionUrlSettings?: EntryCompletionUrlSettings) {
    this.subscribeWork((session, attempt) => this.recentWork.observe(session.view.id, attempt, session.control, session.installationRoot));
    this.savedSelections = { ...savedSelections };
    this.entry = new SingleEntry(() => [...this.sessions.values()],
      (location, token, provider, mode, executionMode) => {
        const allocated = this.allocate({ location, token, provider, placement: mode ? { kind: 'provisional', mode } : undefined,
          eligible: executionMode ? session => session.control.snapshot.observation?.run_mode === executionMode : undefined });
        const { session } = allocated;
        const id = session.view.id;
        return { ...allocated, settlePlacement: (verifiedMode?: string) => {
          const current = this.sessions.get(id);
          if (mode && current)
            this.navigation.settlePlacement(id, current.control.work,
              (current === session ? verifiedMode : undefined) ?? current.requestedRunMode ?? current.tab.lastVerified?.runMode);
        } };
      }, () => this.changed(), defaults, saveDefaults,
      () => this.optionCatalogs.quickSettings(this.pool.installation?.root),
      id => this.navigation.snapshot.affinities[id], completionUrlSettings);
  }
  getSelections(id?: string) { return id ? this.selections.get(id) : undefined; }
  private prepareSavedOptions(root: string, defaults: EntryDefaults) {
    this.optionCatalogs.prepare(root, [defaults.accountIdentity, defaults.providerPreferences?.codex?.accountIdentity,
      defaults.providerPreferences?.claude?.accountIdentity]);
  }
  private bindSelections(session: RunnerSession, retained?: EntryDefaults, restore = false) {
    const id = session.view.id, saved = this.savedSelections[id];
    if (saved) this.prepareSavedOptions(session.tab.installationRoot, saved);
    const selections = new HubSelections(retained ?? saved ?? {}, value => {
      if (this.sessions.get(id) !== session) return;
      this.saveSelections(id, value);
      this.savedSelections[id] = value;
    }, mode => {
      if (this.get(id) === session) this.navigation.confirmMode(id, session.control.work, mode);
    }, restore && !!saved && !session.tab.recovery?.reference);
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
    for (const [id, session] of this.sessions) {
      this.recentWork.reconcile(id, session.control, session.installationRoot);
      this.navigation.observe(id, session.control.work, session.tab.lastVerified?.runMode);
    }
    this.pool.forEachSession(session => this.navigation.observe(undefined, session.control.work));
    this.scheduleSelectionRestoration();
    return this.saveAndPublish();
  };
  private saveAndPublish() {
    const saved = !this.restored || this.workspace.save([...this.sessions.values()].map(session => session.tab), this.navigation.snapshot);
    this.publish();
    return saved;
  }
  private publish() {
    this.snapshot = [...this.sessions.values()].map(session => session.tabView);
    this.listeners.forEach(listener => listener());
  }
  get(id?: string) { return id ? this.sessions.get(id) : undefined; }
  readonly accountUsageConnections = (root: string, account: AccountIdentity, ...operations: UsageOperation[]) => {
    const candidates: RunnerControl[] = [];
    const consider = (session: RunnerSession) => {
      if (sameInstallation(session.installationRoot, root) && session.control.supportsAccountUsage(root, account, ...operations))
        candidates.push(session.control);
    };
    for (const session of this.sessions.values()) consider(session);
    this.pool.forEachSession(consider);
    return candidates;
  };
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
    return session.restartReady ? 'ready' : 'deferred';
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
      restart: async blocked => {
        const unconfirmed: RestartProblem = { state: 'unconfirmed', detail: msg('restart.unavailable') };
        if (!owns()) return 'removed';
        if (unavailable()) return unconfirmed;
        let verified = false;
        try { verified = await session.verifyRestart(blocked); } catch { /* Uncertain release defers an owned restart. */ }
        if (!owns()) return 'removed';
        if (unavailable()) return unconfirmed;
        if (!verified) return 'pending';
        if (!session.restartReady) { blocked(); return 'pending'; }
        await session.control.recovery.refreshConnected();
        if (!owns()) return 'removed';
        if (unavailable()) return unconfirmed;
        if (!session.restartReady || session.control.recovery.code === 'RECOVERY_SAVE_FAILED') {
          blocked();
          return 'pending';
        }
        return this.replaceForRestart(id, session);
      } };
  }
  getFailure(id?: string) { return id ? this.pool.getFailure(id) : undefined; }
  get failures() { return this.pool.failures; }
  retryFailure(id: string) { this.pool.retryFailure(id); }
  canDismissFailure(id: string) { return this.pool.canDismissFailure(id); }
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
  private waitForReplacement(session: RunnerSession, owns: () => boolean, restore: boolean) {
    return new Promise<RestartOutcome>(resolve => {
      const check = () => {
        const outcome = owns() ? this.assessReplacement(session, restore) : 'removed';
        if (!outcome) return;
        unsubscribe();
        resolve(outcome);
      };
      const unsubscribe = this.subscribe(check);
      check();
    });
  }
  private assessReplacement(session: RunnerSession, restore: boolean): RestartOutcome | undefined {
    const problem = session.replacementProblem;
    if (problem) return problem;
    if (!session.replacementReady) return;
    if (!restore || session.control.recovery.restorationRetired) return 'restarted';
    const { busy, restorationResult } = session.control.recovery;
    if (busy) return;
    if (restorationResult === 'recovered') return 'context-restored';
    const uncertain = !restorationResult || ['partial', 'unverified'].includes(restorationResult.outcome);
    const detail = recoveryDetail(restorationResult) ?? msg('lifecycle.recovery', {
      cause: msg('lifecycle.recoveryOutcome.unverified'), code: 'RECOVERY_RECEIPT_UNVERIFIED',
    });
    return { state: uncertain ? 'restoration-uncertain' : 'restoration-failed',
      detail: msg(uncertain ? 'restart.restorationUncertain' : 'restart.restorationFailed', { detail }) };
  }
  private async replaceForRestart(id: string, session: RunnerSession, manual = false): Promise<RestartOutcome> {
    const root = session.installationRoot;
    const owns = () => !this.disposed && this.sessions.get(id) === session;
    const defaults = copy(this.selections.get(id)?.defaults ?? {});
    if (!await session.closeTab()) {
      if (!owns()) return 'removed';
      const problem = session.restartCleanupProblem;
      if (manual) {
        session.recoveringCrash = false;
        session.showCrashRecoveryFailure(problem.detail);
      }
      this.reportReplacement(session, problem, manual);
      return problem;
    }
    if (!owns()) return 'removed';
    await session.presentation.drained();
    if (!owns()) return 'removed';
    const tab = { ...session.tab, launchOnOpen: true };
    const replacement = this.newSession(tab, true, this.changed, undefined, session.transferPresentation());
    replacement.setDraft(session.view.draft ?? '');
    session.failedDrafts.transferTo(replacement.failedDrafts);
    if (manual) replacement.recoveringCrash = true;
    this.sessions.set(id, replacement);
    this.bindSelections(replacement, defaults);
    await session.dispose();
    this.changed();
    const replacementOwned = () => !this.disposed && this.sessions.get(id) === replacement;
    if (!replacementOwned()) return 'removed';
    let outcome: RestartOutcome;
    try {
      await replacement.open(root);
      outcome = await this.waitForReplacement(replacement, replacementOwned, !!tab.recovery?.reference);
    } catch (reason) {
      outcome = replacement.replacementProblem ?? { state: 'unconfirmed', detail: errorText(reason) };
    }
    if (!replacementOwned()) return 'removed';
    if (manual) {
      replacement.recoveringCrash = false;
      if (typeof outcome === 'object') {
        replacement.quick.finishRestoration();
        if (replacement.view.status === 'running' && !replacement.recoveryFailureDetail)
          replacement.showCrashRecoveryFailure(outcome.detail);
      } else replacement.confirmCrashRecovery();
      this.changed();
    } else if (typeof outcome !== 'object' && replacement.tab.manualRecoveryRequired) {
      replacement.confirmCrashRecovery();
      this.changed();
    }
    this.reportReplacement(replacement, outcome, manual);
    return outcome;
  }
  private reportReplacement(session: RunnerSession, outcome: RestartOutcome, manual: boolean) {
    const runner = session.view.name;
    if (outcome === 'removed' || outcome === 'pending') return;
    if (typeof outcome === 'string' || outcome.state.startsWith('restoration-')) {
      if (!manual || typeof outcome === 'string')
        this.lifecycle({ operation: manual ? 'runner-recovered' : 'runner-restarted', runner });
      // RunnerRecovery publishes the context outcome through its existing log consumer.
      return;
    }
    const unknown = outcome.state === 'unconfirmed';
    const operation = manual ? (unknown ? 'runner-recovery-unconfirmed' : 'runner-recovery-failed')
      : (unknown ? 'runner-restart-unconfirmed' : 'runner-restart-failed');
    this.lifecycle({ operation, runner, actual: unknown ? 'unknown' : 'failed', detail: outcome.detail });
  }
  private domainDeletion(id: string) {
    const tabs = this.navigation.deletableDomainTabs(id);
    if (!tabs) return { reason: 'sidebar.domainDeleteLast' } as const;
    if (tabs.some(tab => this.sessions.get(tab)?.hasActiveWork))
      return { reason: 'sidebar.domainDeleteActive' } as const;
    const reason = this.pool.domainTerminationBlock(id);
    return reason ? { reason } : { tabs };
  }
  domainDeletionReason(id: string) { return this.domainDeletion(id).reason; }
  deleteDomain(id: string, confirmedTabs: readonly string[]) {
    const { tabs } = this.domainDeletion(id);
    if (this.disposed || !tabs || tabs.some(tab => !confirmedTabs.includes(tab))) return [];
    const accepted: string[] = [];
    const settlements = tabs.flatMap(tab => {
      const settlement = this.requestClose(tab, id);
      if (!settlement) return [];
      accepted.push(tab);
      return settlement;
    });
    if (!tabs.length) this.navigation.deleteEmptyDomain(id);
    else void Promise.allSettled(settlements).then(results => {
      if (!this.disposed && results.every(result => result.status === 'fulfilled' && result.value))
        this.navigation.deleteEmptyDomain(id);
    });
    return accepted;
  }
  close(id: string) { return !!this.requestClose(id); }
  private requestClose(id: string, deletingDomain?: string) {
    const session = this.sessions.get(id);
    if (!session || this.disposed) return;
    const remaining = [...this.sessions.values()].filter(candidate => candidate !== session);
    if (!this.workspace.save(remaining.map(candidate => candidate.tab))) {
      this.publish();
      return;
    }
    this.sessions.delete(id);
    this.recentWork.forget(id);
    this.selections.delete(id);
    delete this.savedSelections[id];
    this.forgetSelection(id);
    this.navigation.forget(id, session.control.work);
    const settlement = this.pool.terminateSession(id, session, deletingDomain);
    this.changed();
    return settlement;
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
    this.navigation.restore(this.workspace.presentation, tabs);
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
    this.navigation.placeNewTab(id, placement);
    this.sessions.set(id, session);
    this.bindSelections(session);
  }
  create(location: string, token?: symbol, mode?: RunMode) {
    return this.createSession({ location, token, placement: mode ? { kind: 'manual', mode } : undefined });
  }
  add(location: string, placement?: RunnerPlacement) {
    return this.allocate({ location, placement });
  }
  private createTabRecord(location: string): RunnerTabRecord {
    const occupiedNames = new Set(Array.from(this.sessions.values(), session => session.tab.name));
    let name: string;
    do {
      name = `Runner ${this.nextAutomaticNameNumber++}`;
    } while (occupiedNames.has(name));
    return { id: crypto.randomUUID(), createdOrder: ++this.order, name,
      installationRoot: location, launchOnOpen: true };
  }
  private createSession({ location, token, placement }: AllocationRequest) {
    if (this.disposed) throw new HubError(msg('spare.closed'));
    this.restore();
    const session = this.newSession(this.createTabRecord(location));
    if (token && !session.reserve(token)) throw new HubError(msg('runtime.session.reservationFailed'));
    this.addSession(session, placement);
    this.changed();
    return { session, launched: session.open(location) };
  }
  private settlementTab(source: SettlementSource) {
    const session = this.get(source.tab);
    if (session && same(source.connection, session.control.authenticatedConnection)
      && same(source.detached, tabWorkActions(session)?.settle)) return session;
  }
  async settleDetachedTask(source: SettlementSource, appearance: Appearance) {
    const session = this.settlementTab(source);
    if (!session) return;
    const { control, quick } = session, { detached } = source;
    const finish = control.beginTaskTabAction();
    if (!finish) return;
    try {
      if (!control.snapshot.features?.workloadActions?.operations.includes('workload.settle'))
        throw new HubError(msg('workloads.actionUnavailable'));
      const { project } = detached;
      const discovery = project && await discoverWorkloadActions({ kind: 'task-run', project }, 'settle', session.installationRoot)
        .catch(() => undefined);
      const matches = discovery?.rows.filter(candidate => matchesDetachedSettlement(candidate, detached));
      finish();
      if (this.settlementTab(source) !== session)
        throw new HubError(msg('runtime.session.ownershipChanged'));
      if (matches?.length !== 1)
        return await showWorkloadManagement({ root: session.installationRoot }, appearance, { page: 'settle', settlementSource: source });
      const start: WorkloadActionStart = { id: crypto.randomUUID(), action: 'settle', candidate: matches[0], settlementSource: source };
      await this.deliverWorkloadAction(start, new RunnerWorkloadAction(start, () => {}), () => {});
    } catch (error) {
      if (this.get(source.tab) === session) quick.showCommandDetail(errorText(error));
    } finally { finish(); }
  }
  async deliverWorkloadAction(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void): Promise<WorkloadActionResult & { tab?: string }> {
    const { settlementSource } = start;
    const session = settlementSource && this.settlementTab(settlementSource);
    const root = settlementSource ? session?.installationRoot : this.poolSnapshot.installation?.root;
    const result = settlementSource
      ? await this.deliverTabSettlement(start, flow, publish, settlementSource, session)
      : await this.deliverAllocatedWorkloadAction(start, flow, publish);
    if (start.action === 'settle' && root) {
      const retire = (receipt?: { outcome?: string }) => {
        if (receipt?.outcome !== 'settled') return;
        for (const tab of this.sessions.values())
          if (sameInstallation(tab.installationRoot, root)) tab.control.recovery.retireSettled(start.candidate);
      };
      retire(result);
      void flow.finalReceipt?.then(retire);
    }
    return result;
  }
  private async deliverTabSettlement(start: WorkloadActionStart, flow: RunnerWorkloadAction,
    publish: (update: Omit<WorkloadActionUpdate, 'id'>) => void, source: SettlementSource, session?: RunnerSession) {
    if (!session || start.action !== 'settle' || !matchesDetachedSettlement(start.candidate, source.detached))
      return actionError(new HubError(msg('workloads.actionUnavailable')));
    const { control } = session;
    const finish = control.beginTaskTabAction();
    if (!finish) return actionError(new HubError(msg('workloads.actionUnavailable')));
    const ownsTab = () => this.get(source.tab) === session;
    const current = () => ownsTab() && same(source.connection, control.authenticatedConnection);
    try {
      publish({ stage: 'allocating', runner: session.view.name });
      const result = await flow.execute(control, current, () => {}, 'terminal').catch(actionError);
      if (ownsTab()) presentTabSettlement(session, flow, result);
      void flow.finalReceipt?.then(late => {
        if (late && current() && same(control.recovery.lastDetached, source.detached)) presentTabSettlement(session, flow, late);
      }).finally(finish);
      return result;
    } finally {
      if (!flow.finalReceipt) finish();
    }
  }
  private async deliverAllocatedWorkloadAction(start: WorkloadActionStart, flow: RunnerWorkloadAction,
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
    const session = this.pool.acquire(location, token, provider, eligible);
    if (!session) return this.createSession({ location, token, placement });
    const tab = this.createTabRecord(location);
    try {
      session.promote(tab, this.changed);
    } catch (reason) {
      this.pool.terminateSession(tab.id, session);
      throw reason;
    }
    this.addSession(session, placement);
    this.lifecycle({ operation: 'spare-promoted', runner: tab.name });
    this.changed();
    return { session, launched: Promise.resolve() };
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
