import { RunnerReports } from './RunnerReports';
import { t, tr, msg, errorText, HubError, type HubText } from './i18n';
import { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { PtyExit } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { RunnerProcess, processExitDetail } from './RunnerProcess';
import { RunnerProcessOutput, startupProgress } from './runnerStartupOutput';
import { RunnerTabRestoration } from './RunnerTabRestoration';
import { RunnerInput } from './runnerInput';
import { RunnerGeometry } from './runnerGeometry';
import { RunnerControl, type ControlSnapshot } from './runnerControl';
import { RunnerReferenceSelection } from './referenceSelection';
import type { RunnerRemovalRisk, RunnerView } from './model';
import { runnerExitRisk } from './runnerExit';
import { idleReason } from './singleEntry';
import type { WorkCompletionUrl } from './workCompletionUrl';
import { presentWorkFailure, type SubmissionReceipt } from './runnerSubmission';
import { instructionRoute } from './instructionRoute';
import { RunnerTabSubmission } from './RunnerTabSubmission';
import type { RunnerTabRecord } from './RunnerWorkspace';
import type { StatusIncident } from './RunnerStatusNotifications';
import { recoveryDetail, recoveryTarget } from './RunnerRecovery';
import { projectTabWork } from './runnerTabWork';
import { restartDecision, type RestartDecision, type RestartProblem } from './RunnerRestarts';
import type { RunnerInstallation } from './runnerInstallation';
import { same } from './runnerConfigContract';
import { RunnerTabIdentity } from './RunnerTabIdentity';
import type { CatalogDestination } from './RunnerOptionCatalogs';
import { defaultsFor } from './startupDefaults';
import { supportsRunMode, browserAuthentication, issueUserAction, stoppedTaskRecovery, type WorkObservationListener } from './runnerWork';
import type { HubSelections } from './HubSelections';
import { RunnerRoleSelection } from './RunnerRoleSelection';
import { RunnerQuickConfig } from './RunnerQuickConfig';
import type { TerminalTheme } from './terminalTheme';

import { checkpoint, retained, sessionInvoke, type Member } from './hubAttachment';

import { GroupResumes } from './GroupResumes';

let nextPresentationKey = 0;

export class RunnerSession {
  readonly groupResumes: GroupResumes;
  // Replacement keeps the logical tab ID, and can inherit its xterm.
  readonly presentationKey = ++nextPresentationKey;
  readonly presentation: RunnerTerminalPresentation;
  get terminal() { return this.presentation.terminal; }
  get logViewport() { return this.presentation.pages.viewer?.logViewport ?? this.presentation.logViewport; }
  hubSelections?: HubSelections;
  get pendingProduct() { return this.tabRecord?.productRun; }
  get supportsActivityPanel() {
    return !this.disposed && !this.presentationTransferred;
  }
  get initializingMode() {
    const mode = this.tabRecord?.initializingMode;
    return supportsRunMode(mode) ? mode : undefined;
  }
  finishModeInitialization() {
    if (this.tabRecord) {
      delete this.tabRecord.initializingMode;
      delete this.tabRecord.productRun;
    }
  }
  get requestedRunMode() {
    if (this.control.observationFresh) return this.control.snapshot.observation?.run_mode;
    if (this.stopped) return this.tabRecord?.stopped?.defaults.runMode ?? this.tabRecord?.lastVerified?.runMode;
    if (this.showRecover) return this.control.recovery.saved?.runMode
      ?? this.tabRecord?.lastVerified?.runMode ?? this.tabRecord?.recoveryHint?.runMode;
  }
  private readonly submission: RunnerTabSubmission;
  get instructionHistory() { return this.submission.instructionHistory; }
  get composerCompact() { return this.submission.composerCompact; }

  readonly input: RunnerInput;
  private readonly parsed: { dispose(): void };
  readonly control: RunnerControl;
  readonly reports: RunnerReports;
  readonly quick: RunnerQuickConfig;
  readonly roles: RunnerRoleSelection;
  get references() { return this.submission.references; }
  private readonly process: RunnerProcess;
  private readonly output: RunnerProcessOutput;
  get startupCacheWait() { return this.output.startupCacheWait; }
  private readonly restoration: RunnerTabRestoration;
  private readonly tabIdentity = new RunnerTabIdentity();
  private get pty() { return this.process.pty; }
  private cleanup?: Promise<void>;
  private presentationTransferred = false;
  private readonly geometry: RunnerGeometry;
  private disposed = false;
  recoveringCrash = false;
  private reservation?: { token: symbol; restoring: boolean };
  get terminationIssue() { return this.process.terminationIssue; }
  terminationInformation(id: string, name: string) {
    const diagnostic = tr(this.terminationIssue);
    const url = this.workCompletionUrl?.url;
    const detail = url ? diagnostic.replaceAll(url, '…') : diagnostic;
    return [name, this.retiredTab && id, this.pty?.id, detail].filter(Boolean).join('\n');
  }
  get restartCleanupProblem() { return this.process.restartCleanupProblem; }
  get replacementProblem(): RestartProblem | undefined {
    const problem = this.process.replacementProblem;
    if (problem) return problem;
    if (this.control.connectionFailed)
      return { state: 'unconfirmed', detail: this.connectionDiagnostic?.text ?? msg('restart.launchFailed') };
  }
  get replacementReady() {
    const { observation, deliveryIncomplete } = this.control.snapshot;
    return this.process.running && !!this.control.authenticatedConnection && this.control.observationFresh
      && !deliveryIncomplete && !!observation && observation.execution.lifecycle_state !== 'INTERACTIVE_STARTING';
  }
  private connected = false;
  readonly installationRoot: string;
  get terminationSettled() { return this.process.settled; }
  get canConfirmRestoration() {
    return this.process.running && this.view.status === 'running' && !this.view.closing && !this.control.connectionFailed;
  }
  get canRetryTermination() { return this.process.canRetryTermination; }
  get canRecover() { return this.actions.recover; }
  private get recoveryAvailable() {
    return (this.showRecover || this.controlLost) && (this.terminationSettled || !!this.pty)
      && !this.recoveringCrash && !this.restoration.capturingFailure && (!this.view.closing || !!this.terminationIssue);
  }
  get showRecover() {
    return !!this.tabRecord && this.view.status === 'failed' && !this.process.running;
  }
  // The process can outlive an established control connection. Startup and stale observations never qualify.
  private get controlLost() {
    return !!this.tabRecord && this.process.running && this.view.status === 'running' && this.control.connectionFailed
      && (this.connected || !!this.tabRecord.manualRecoveryRequired)
      && !!(recoveryTarget(this.control.recovery.saved) || this.retainedLanguage || this.tabRecord.productRun);
  }
  private get retainedLanguage() {
    const { saved } = this.control.recovery;
    // The connected-mode hint can lag Language entry. A verified departure retires its plan.
    return !recoveryTarget(saved) && (!saved || this.tabRecord?.lastVerified?.runMode === 'language-run')
      ? this.control.language.restoreProduct : undefined;
  }
  get canCompose() { return this.actions.compose; }
  beginCrashRecovery() {
    const prior = this.tabRecord;
    if (!prior || !this.canRecover) return false;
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
    this.tabRecord = this.restoration.confirmed(this.tabRecord);
  }
  get recoveryFailureDetail() {
    return recoveryDetail(this.control.recovery.failure);
  }
  private observationNotice?: { key: string };
  private get connectionDiagnostic() {
    return this.control.connectionNotice(this.view.status === 'running' && !this.view.closing, this.installationRoot);
  }
  private refreshNotifications() {
    if (this.presentationTransferred) return;
    const notifications = this.presentation.notifications;
    if (!this.view.id) return this.process.presentTerminationIssue(notifications);
    const connection = this.connectionDiagnostic;
    if (connection) notifications.publish(connection.source, { tone: 'error', text: connection.text });
    else if (this.replacementReady) notifications.reconcilePresentation(entry =>
      entry.kind === 'replacement' || typeof entry.text === 'object' && entry.text.key === 'lifecycle.connection');
    const observation = !connection && this.view.status === 'running' && !this.view.closing
      && this.control.observationNotice;
    if (this.observationNotice && (!observation || this.observationNotice.key !== observation.key)) {
      notifications.remove(this.observationNotice);
      this.observationNotice = undefined;
    }
    if (observation) notifications.publish(this.observationNotice ??= { key: observation.key },
      { text: observation.text, tone: observation.tone }, true);
    this.groupResumes.observe();
    this.control.typedRun.presentInitiations(notifications);
    this.control.recovery.presentNotices(notifications, this.connected && !this.view.closing,
      this.control.recoveryExecutingMode);
    this.process.presentTerminationIssue(notifications);
    this.geometry.presentSuspension(notifications, this.view.status === 'running');
  }

  get hubProgress() {
    if (this.disposed || this.presentationTransferred || this.view.closing) return;
    const { recovery, snapshot, settlementActivity } = this.control;
    if (settlementActivity === 'preparing') return msg('activity.preparingSettlement');
    if (settlementActivity === 'sending') return msg('activity.sendingSettlement');
    if (recovery.pendingInteraction === undefined && (this.recoveringCrash || recovery.busy && snapshot.state === 'ready'))
      return msg('lifecycle.recovering');
    return startupProgress(this.startupCacheWait, this.view.status, snapshot.state === 'connecting')
      ?? this.submission.progress;
  }

  private changed() {
    this.refreshNotifications();
    return this.onChanged();
  }
  private dismissIncident(incident: StatusIncident) {
    if (this.disposed || this.presentationTransferred) return false;
    if (!this.tabRecord) return incident.kind === 'termination' || !!this.retiredTab;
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
  restoredAssignment = false;
  get submissionUncertain() { return this.restoredAssignment || this.submission.uncertain; }
  view: RunnerView;
  private tabRecord?: RunnerTabRecord;
  get hasWorkspaceTab() { return !!this.tabRecord; }
  retiredTab?: ReturnType<typeof import('./RunnerSelectionCopy').captureRetiredTab>;
  get workCompletionUrl() { return this.tabRecord?.workCompletionUrl ?? this.retiredTab?.workCompletionUrl; }
  setWorkCompletionUrl(workCompletionUrl: WorkCompletionUrl) {
    if (!this.tabRecord || this.disposed || this.view.closing) return;
    this.tabRecord = { ...this.tabRecord, workCompletionUrl };
    this.changed();
  }
  get tab() {
    if (!this.tabRecord) throw new Error('Hidden Runner has no workspace tab');
    const { recovery: _prior, detachedRecovery: _detached, failure, incidents, retiredRecoveryTargets, ...tab } = this.tabRecord;
    const { saved, lastDetached, retiredTargets } = this.control.recovery;
    const language = this.retainedLanguage;
    return { ...tab, lastPage: this.presentation.pages.latest, workPages: this.presentation.pages.savedWorkPages,
      pageImages: this.presentation.pages.savedImages,
      reportMarks: this.reports.saved,
      ...(language && { initializingMode: language.mode, productRun: language }),
      incidents: this.presentation.notifications.retained,
      retiredRecoveryTargets: [...retiredTargets],
      ...(saved ? { recovery: saved } : {}), ...(lastDetached ? { detachedRecovery: lastDetached } : {}) };
  }
  get reusableIdle() { return !this.view.closing && this.idleForClose; }
  get stopped() { return !!this.tabRecord?.stopped; }
  get canStop() {
    const { control, view } = this;
    return view.status === 'running' && !view.closing && this.process.running
      && control.snapshot.activity === 'idle' && this.actions.restart === 'available'
      && control.snapshot.observation?.execution.owned_execution_alive === false
      && !control.pending && !this.assignmentReserved && !view.submitting && !this.submission.hasPendingWork
      && !this.submissionUncertain && !control.config.reservationPending && !this.quick.restoration.active
      && !this.roles.pending && this.references.available;
  }
  get actions() {
    const session = this, { control, quick } = this;
    return {
      get restart() { return session.restartDecision(false); },
      get reservedRestart() { return session.restartDecision(true); },
      get recover() { return session.recoveryAvailable; },
      get recoveryIdle() {
        return !session.disposed && session.view.status === 'running' && !session.view.closing
          && !session.view.submitting && !session.assignmentReserved && !control.config.uncertain
          && !control.detachments.unsettled && !control.work.blocked && control.recoveryIdle;
      },
      get assignment() { return session.assignmentDecision; },
      get freshWork() { return control.freshWork; },
      reuse(command: boolean) {
        if (session.assignmentDecision !== 'available' || !control.observationFresh || session.foregroundInteraction)
          return false;
        return command ? control.snapshot.activity === 'idle' : control.freshWork.state === 'available';
      },
      get compose() {
        return (!session.pendingProduct || session.pendingProduct.mode === 'language-run'
          && (session.control.config.progress?.state === 'pending-interaction' || session.foregroundInteraction))
          && !control.language.confirming
          && session.submission.canCompose;
      },
      get brief() {
        return this.compose && (control.snapshot.observation?.run_mode ?? session.requestedRunMode) === 'issue-run';
      },
      delivery(instruction: boolean) {
        if (session.initializingMode) return 'blocked' as const;
        if (session.roles.pending) return 'blocked' as const;
        if (!session.canCompose || control.snapshot.state === 'disconnected') return 'unavailable' as const;
        if (session.foregroundInteraction || instruction && (session.assignmentReserved
          || session.submission.inputs.blocksInstruction || control.config.uncertain))
          return 'blocked' as const;
        if (session.view.status !== 'running' || !control.sessionId || control.snapshot.state !== 'ready'
          || instruction && control.assignmentLocked) return 'pending' as const;
        return 'available' as const;
      },
      get quickSettings() { return quick.available; },
      setting: (key: import('./runnerConfigContract').SettingKey) => quick.setting(key),
      command: (text: string) => control.tabCommand(text),
      get work() {
        if (session.disposed || session.view.status !== 'running' || session.view.closing) return;
        return projectTabWork(control, this.command, !!session.view.submitting, this.recoveryIdle,
          quick.confirmation.autoResumeInteractionAvailable);
      },
      get detachConnection() { return control.detachments.detachConnection; },
      canDetach: (inspection: import('./RunnerDetach').DetachInspection) => control.detachments.canDetachInspected(inspection),
    } as const;
  }
  private restartDecision(reserved: boolean): RestartDecision {
    if (this.disposed || this.stopped || this.recoveringCrash || this.view.closing && !this.terminationIssue) return 'unavailable';
    if (this.terminationSettled) return 'available';
    const decision = restartDecision(this.control, reserved);
    if (decision === 'deferred') return decision;
    return this.control.detachments.unsettled ? 'unverified' : decision;
  }
  get restartReady() { return this.actions.restart === 'available'; }
  get restartObservation() {
    const { snapshot, work } = this.control;
    return JSON.stringify([this.actions.reservedRestart, snapshot.subscription, snapshot.runnerSessionId,
      snapshot.observation?.execution, snapshot.observation?.issue_run_execution_ownership, work.restartEvidence,
      this.control.operations.pendingOperations, this.control.activityCurrent, snapshot.activity,
      snapshot.observation?.commands.find(command => command.id === 'restart')]);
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
    this.update({ closing: true, canSubmit: false });
  }
  async refreshExecutionEvidence() {
    const observation = this.control.snapshot.observation;
    const verifyAbsence = observation?.run_mode === 'issue-run'
      && observation.issue_run_execution_ownership?.status === 'absent';
    await this.control.fresh(!verifyAbsence);
    if (this.control.authenticatedConnection) await this.control.work.refreshInventory();
  }
  async verifyRestart(blocked?: () => void, scheduled = false) {
    if (this.terminationSettled) return true;
    if (!this.control.authenticatedConnection) return false;
    await this.refreshExecutionEvidence();
    const state = scheduled ? this.actions.reservedRestart : this.actions.restart;
    if (state === 'deferred') blocked?.();
    return state === 'available';
  }
  async verifyReusable(blocked?: () => void) {
    const checkIdle = () => {
      const idle = this.safeIdle();
      if (!idle) blocked?.();
      return idle;
    };
    await this.control.fresh(true);
    if (!checkIdle()) return false;
    await this.references.verifyAssignment();
    return checkIdle();
  }
  constructor(tab: RunnerTabRecord | Pick<RunnerTabRecord, 'installationRoot'>,
    private onChanged: () => boolean | void, restored = false, catalogs?: CatalogDestination,
    observeAccountUsage?: (payload: unknown) => void, readonly verifiedInstallation?: Readonly<RunnerInstallation>,
    observationApplied?: WorkObservationListener,
    retainedPresentation?: RunnerTerminalPresentation, startupWaitChanged?: () => void) {
    this.presentation = retainedPresentation ?? new RunnerTerminalPresentation();
    this.output = new RunnerProcessOutput(this.presentation, !!retainedPresentation,
      () => this.disposed || this.presentationTransferred, () => this.geometry?.parsedBatch(), () => startupWaitChanged?.());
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
      name: this.tabRecord?.name ?? '', status: this.stopped ? 'exited' : this.tabRecord?.launchOnOpen === false
        ? (this.tabRecord.manualRecoveryRequired ? 'failed' : 'exited') : 'starting',
      canSubmit: false, draft: '', submitting: false, exitCode: record?.failure?.exitCode };
    let previous: RunnerControl['snapshot'] | undefined;
    this.control = new RunnerControl(() => {
      if (!this.disposed) {
        const snapshot = this.control.snapshot;
        const prior = previous;
        previous = snapshot;
        if (prior && this.control.authenticatedConnection && snapshot.features?.startupDefaults)
          defaultsFor(snapshot.features.runnerRoot || this.installationRoot).observe(prior, snapshot);
        this.tabIdentity.observe(this.tabRecord?.id, this.installationRoot, this.control.snapshot);
        if (this.control.snapshot.state !== 'connecting') this.output.retireWait();
        this.connected ||= this.control.observationFresh;
        if (this.control.observationFresh) this.hubSelections?.observeTarget(this.control.config.settings?.target);
        if (this.connected && this.control.snapshot.state !== 'ready') this.quick.restoration.finish();
        this.quick.reservations.observe();
        this.quick.observeApplications();
        this.quick.confirmation.observeConfigInteraction();
        this.restoration.observe(this.control, this.tabRecord, this.canConfirmRestoration, this.recoveringCrash,
          tab => { this.tabRecord = tab; }, this.quick.restoration);
        this.captureVerified();
        this.submission.syncDraft();
        this.references.observe();
        this.submission.observe();
        this.geometry.observe();
        this.presentation.pages.observe(this.control);
        this.reports.observe();
        if (!this.supportsActivityPanel) this.presentation.pages.activity.unavailable();
        return this.changed();
      }
    }, catalogs, observeAccountUsage, (attempt, success) => {
      presentWorkFailure(notifications, this.control, attempt);
      observationApplied?.(attempt, success);
    }, token => this.ownsAssignment(token));
    this.groupResumes = new GroupResumes(this.control, this.control.commands, notifications,
      this.presentation.pages.activity, () => this.changed());
    this.process = new RunnerProcess(this.control, event => {
      if (this.disposed) return;
      if (event.kind === 'exit') this.processExited(event.exit);
      else if (event.kind === 'draining' || event.kind === 'close-complete') this.changed();
      else if (event.kind === 'started') {
        this.restoration.markPrevious(notifications);
        this.update({ status: 'running', exitCode: undefined });
      }
      else this.processLaunchFailed(event.detail);
    }, (bytes, consumed, provenance) => this.output.receive(bytes, consumed, provenance), {
      resize: (cols, rows) => this.presentation.resize(cols, rows),
      gap: (first, last) => {
        this.presentation.pages.missingPrefix();
        this.terminal.reset();
        notifications.publish({}, { text: msg('lifecycle.outputGap', { first, last }), tone: 'warning' }, true);
      },
    }, reason => this.error(reason));
    const control = this.control;
    this.quick = new RunnerQuickConfig({
      get snapshot() { return control.snapshot; },
      get authenticated() { return control.authenticatedConnection; },
      get assignmentLocked() { return control.assignmentLocked; },
      set assignmentLocked(value) { control.assignmentLocked = value; },
      get busyExceptAssignment() { return control.busyExceptAssignment; },
      get observationFresh() { return control.observationFresh; },
      get workWriting() { return control.work.writing; },
      get recoveryInteraction() { return control.recovery.pendingInteraction; },
      config: control.config,
      commands: control.commands,
      fresh: reuseCurrent => control.fresh(reuseCurrent),
    }, () => this.hubSelections,
      () => !this.disposed && !this.reservation && !this.view.closing && this.view.status === 'running'
        && !this.recoveringCrash,
      () => {
        if (!this.disposed) { this.captureVerified(); this.changed(); }
      }, () => this.canRestoreSelections(), token => this.ownsAssignment(token), notifications);
    this.roles = new RunnerRoleSelection(control, this.quick);
    this.reports = new RunnerReports(this.control, this.presentation.pages, () => this.changed(), record?.reportMarks);
    this.presentation.pages.bind(this.control, record?.lastPage, restored && !!record?.launchOnOpen && !retainedPresentation,
      () => { if (!this.disposed && this.tabRecord && !this.presentationTransferred) this.changed(); },
      !retainedPresentation ? record?.pageImages : undefined, !retainedPresentation ? record?.workPages : undefined);
    this.restoration.initialize(this.control.recovery, record);
    const references = new RunnerReferenceSelection(this.control.attachments, () => { if (!this.disposed) this.changed(); },
      detail => this.showDiagnostic(detail));
    this.geometry = new RunnerGeometry(this.presentation, this.control,
      () => ({ disposed: this.disposed, closing: this.view.closing, running: this.view.status === 'running', pty: this.pty }),
      () => this.changed(), reason => this.error(reason));
    this.input = new RunnerInput(this.terminal, bytes => this.process.write(bytes),
      () => this.protocolChanged(), reason => this.error(reason));
    this.parsed = this.terminal.onWriteParsed(() => this.protocolChanged());
    this.submission = new RunnerTabSubmission(this.control, references, this.input, this.presentation,
      this.process, this.quick.restoration, {
        fitBeforeInstruction: () => this.geometry.fitBeforeInstruction(),
        checkpoint: () => this.checkpoint(),
        delivery: instruction => this.actions.delivery(instruction),
        read: () => ({
          view: this.view, disposed: this.disposed, connected: this.connected,
          presentationTransferred: this.presentationTransferred,
        }),
        patch: change => { this.view = { ...this.view, ...change }; },
        changed: () => this.changed(),
      });
    this.refreshNotifications();
  }
  private update(change: Partial<RunnerView>) { this.view = { ...this.view, ...change }; this.changed(); }
  private captureVerified() { this.tabRecord = this.restoration.captureVerified(this.tabRecord, this.control); }
  private protocolChanged() {
    const canSubmit = !this.view.closing && !this.process.exited && this.view.status !== 'failed' && !!this.input?.canSubmit;
    if (this.view.canSubmit !== canSubmit) this.update({ canSubmit });
  }
  private error(reason: unknown) {
    if (!this.disposed && !this.process.exited && !this.view.closing) this.update({ detail: errorText(reason) });
  }
  get foregroundInteraction() { return this.submission.foregroundInteraction; }
  respondForeground(text: string) { return this.submission.respondForeground(text); }
  get assignmentAvailable() { return this.actions.assignment === 'available'; }
  private get assignmentDecision() {
    const { control, view } = this;
    if (this.disposed || view.closing || this.recoveringCrash
      || view.status !== 'running' && view.status !== 'starting') return 'unavailable';
    if (this.initializingMode || this.reservation || control.assignmentLocked || this.quick.restoration.active || this.roles.pending
      || control.config.busy || control.config.reservationPending || this.quick.confirmation.interactionBusy || control.recovery.busy
      || control.work.busy || control.commands.sending || control.brief.busy || view.submitting
      || control.snapshot.results.some(result => ['sending', 'queued', 'pending-interaction'].includes(result.state))) return 'pending';
    if (control.config.uncertain || control.recovery.adoptionUnresolved || control.detachments.unsettled
      || control.snapshot.deliveryIncomplete || this.submissionUncertain
      || control.snapshot.results.some(result => result.state === 'outcome-unknown')) return 'unverified';
    if (control.attachments.scope || view.draft || this.references.prepared || control.work.blocked) return 'blocked';
    return view.status === 'starting' ? 'starting' : 'available';
  }
  get assignmentReserved() { return this.restoredAssignment || !!this.reservation; }
  private canRestoreSelections() {
    const { control } = this;
    // Retained work and its exact recovery reference belong to Runner recovery.
    return !this.disposed && !this.reservation && !this.view.closing && this.view.status === 'running'
      && !this.view.submitting && !this.submissionUncertain && !control.tabClosing && !control.attachments.locked
      && !control.snapshot.deliveryIncomplete && !control.work.busy && !control.work.blocked
      && !control.recovery.busy && !recoveryTarget(control.recovery.saved) && !idleReason(this);
  }
  private get idleForClose() { return this.safeIdle(); }
  private safeIdle() {
    const control = this.control;
    if (this.disposed || this.recoveringCrash || !this.process.running || !this.pty || !this.input.canSubmit
      || this.view.status !== 'running' || !control.observationFresh || !control.snapshot.observation
      || this.reservation || this.submissionUncertain || this.view.submitting
      || this.view.draft
      || control.pending || control.config.busy || control.config.uncertain || control.config.reservationPending || control.work.busy
      || control.work.blocked || !this.references.capable || this.references.prepared) return false;
    return !this.restartConfigurationUnsettled && !idleReason(this);
  }
  exitRisk(durable: boolean) {
    if (this.stopped) return;
    const { control, submission } = this;
    if (this.disposed || this.terminationIssue || !this.process.running || !this.pty
      || this.view.status !== 'running' || this.recoveringCrash || control.detachments.unsettled) return 'unknown';
    return runnerExitRisk(control, durable && !!this.tabRecord?.launchOnOpen,
      submission.hasPendingWork || submission.inputs.uncertain || this.restoredAssignment
      || control.commands.workUnresolved || control.brief.busy || control.brief.blocked
      || control.typedRun.pending || control.typedRun.uncertain);
  }
  get removalRisk(): RunnerRemovalRisk {
    if (this.stopped) return 'settled';
    const { control } = this;
    const { activity, observation, deliveryIncomplete } = control.snapshot;
    if (this.disposed || this.terminationIssue || !this.process.running || !this.pty
      || this.view.status !== 'running' || !control.observationFresh || !observation || deliveryIncomplete
      || control.detachments.unsettled || activity === 'unknown' || !activity) return 'unknown';
    if (activity !== 'idle' || control.language.busy) return 'active';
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
      || this.submission.hasPendingWork || control.commands.workUnresolved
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
    const { state, deliveryIncomplete } = this.control.snapshot;
    const { activity: observedActivity, observation } = this.control.activityPresentation;
    const { settlementActivity } = this.control;
    if (this.terminationIssue || this.view.status === 'failed' || this.view.status === 'exited'
      && (!!this.view.detail || typeof this.view.exitCode === 'number' && this.view.exitCode !== 0)) activity = 'failed';
    else if (this.view.status === 'exited') activity = this.stopped ? 'stopped' : 'unknown';
    else if (this.control.recovery.pendingInteraction !== undefined) activity = 'attention';
    else if (this.view.status === 'starting' || state === 'connecting' && !deliveryIncomplete
      || this.control.recovery.busy || this.reservation?.restoring) activity = 'starting';
    else if (settlementActivity === 'attention') activity = 'attention';
    else if (observedActivity === 'idle' && settlementActivity) activity = 'starting';
    else if (observedActivity === 'suspended' && stoppedTaskRecovery(this.control.snapshot)) activity = 'recovery';
    else activity = observedActivity ?? 'unknown';
    const groups = activity === 'mixed' ? observation?.issue_run_activity_groups : undefined;
    const issueRunActivityGroups = groups && Number.isSafeInteger(groups.active) && groups.active > 0
      && Number.isSafeInteger(groups.suspended) && groups.suspended > 0 ? groups : undefined;
    const authentication = this.control.observationFresh && browserAuthentication(observation);
    const requestKinds = activity !== 'attention' ? undefined : authentication ? [authentication.kind]
      : observation && issueUserAction(undefined, observation) === 'required'
        ? observation.issue_run_user_action?.requirements.map(item => item.kind) : undefined;
    const synchronizing = activity === 'unknown' && this.view.status === 'running'
      && state !== 'disconnected' && deliveryIncomplete === true;
    if (this.pendingProduct && activity !== 'failed') activity = this.quick.initializationFailed
      || state === 'disconnected' || this.view.status === 'exited' ? 'failed' : 'starting';
    const phase = activity === 'running' && observation === this.control.snapshot.observation
      ? instructionRoute(this.control)?.phase : undefined;
    const stage = phase === 'admission' || phase === 'preparation' && observation?.execution.lifecycle_state === 'TASK_STARTING'
      ? t('runtime.session.preparingWork') : phase === 'execution' && observation?.execution.work_blocker === 'execution'
        ? t('runtime.session.executingWork') : undefined;
    const freshWorkBlock = this.stopped ? '' : [stage, this.actions.freshWork.reason].filter(Boolean).join('\n');
    const identity = this.tabIdentity.display;
    return { ...this.view, ...identity, provider: identity.provider ?? this.tabRecord?.stopped?.defaults.provider,
      activity, synchronizing, freshWorkBlock,
      productLabel: this.pendingProduct?.product ?? this.tabIdentity.display.productLabel,
      issueRunActivityGroups, requestKinds, removalRisk: this.removalRisk,
      unreadCompletion: this.control.work.unread };
  }
  reserve(token: symbol) {
    const state = this.actions.assignment;
    if (state !== 'available' && state !== 'starting') return false;
    this.holdAssignment(token, false);
    return true;
  }
  reserveRestoration() {
    if (this.view.status !== 'starting' || this.reservation || this.disposed || this.view.closing)
      throw new HubError(msg('runtime.session.reservationFailed'));
    const token = Symbol('restore selections');
    this.holdAssignment(token, true);
    return token;
  }
  private holdAssignment(token: symbol, restoring: boolean) {
    this.reservation = { token, restoring };
    this.control.assignmentLocked = true;
    this.changed();
  }
  release(token: symbol) {
    if (this.reservation?.token !== token) return;
    this.reservation = undefined;
    this.control.assignmentLocked = false;
    this.changed();
  }
  ownsAssignment(token: symbol, attachmentLease?: symbol) {
    return this.reservation?.token === token && !this.disposed && !this.view.closing
      && (this.control.attachments.owns(attachmentLease) || !this.control.attachments.locked) && this.view.status === 'running';
  }
  private edits() {
    return { inputs: this.submission.inputs.checkpoint(), draft: this.view.draft,
      references: this.references.checkpoint(), drafts: this.submission.checkpointDrafts(),
      reservations: this.quick.reservations.checkpoint(),
      settings: this.control.config.draft, connection: this.control.authenticatedConnection };
  }
  checkpoint() {
    return this.view.id && !this.view.closing ? checkpoint('tab:' + this.view.id, this.edits()) : Promise.resolve();
  }
  async adopt(member: Member) {
    const saved = retained<ReturnType<RunnerSession['edits']>>('tab:' + this.view.id);
    if (saved?.connection?.id === member.id && saved.reservations)
      this.quick.reservations.restore(saved.reservations);
    await this.open(this.installationRoot, member);
    if (!saved || !saved.inputs) return;
    this.submission.inputs.hydrate(saved.inputs);
    if (!saved.connection || same(saved.connection, this.control.authenticatedConnection)) {
      this.submission.restoreDraft(saved.drafts?.key ?? '', saved.draft ?? '', saved.references);
      for (const item of saved.drafts?.parked ?? [])
        this.submission.restoreDraft(item.key, item.draft, item.references);
      if (Object.keys(saved.settings).length) this.control.config.setDraft(saved.settings);
    } else if (!saved.drafts?.key) this.submission.restoreDraft('', saved.draft ?? '', []);
    this.submission.observe();
  }
  private standby?: string;
  open(location: string, existing?: Member, standby?: string) {
    this.standby = standby;
    if (this.disposed || this.view.closing) return Promise.resolve();
    return this.geometry.duringOpen(() =>
      this.process.open({ runnerLocation: location, cols: this.terminal.cols, rows: this.terminal.rows },
        { tab: this.view.id || undefined, standby }, existing));
  }
  private processLaunchFailed(detail: HubText) {
    this.output.retireWait(true);
    this.quick.restoration.finish();
    const uncertain = this.process.launchIssue?.definitive === false;
    if (this.tabRecord && !this.view.closing) {
      this.tabRecord = this.restoration.failed(this.tabRecord, this.control.recovery.busy, this.connected);
      if (this.hubSelections?.resume) this.tabRecord.launchOnOpen = false;
      this.restoration.launchFailed(this.presentation.notifications, detail, uncertain);
    } else if (this.view.id) this.presentation.notifications.publish({}, { tone: uncertain ? 'warning' : 'error', text: detail });
    this.control.stop(msg('runtime.control.launchFailed'));
    this.update({ status: 'failed', detail });
  }
  private processExited(event: PtyExit & { control?: ControlSnapshot }) {
    this.presentation.pages.finishOutput();
    this.output.retireWait(true);
    const closing = this.view.closing || this.control.tabClosing;
    const unexpected = !closing && (event.code !== 0 || !event.settled || !!event.error);
    const detail = processExitDetail(event);
    if (this.tabRecord && unexpected) {
      const recovery = this.control.recovery;
      const tab = this.restoration.failed(this.tabRecord,
        recovery.busy || recovery.code === 'RECOVERY_CONNECTION_ENDED', this.connected);
      const diagnostic = { source: typeof detail === 'object' ? detail : this.process,
        text: detail ?? msg('lifecycle.normalExit') };
      this.tabRecord = tab;
      this.restoration.captureExit(this.presentation, event, diagnostic, () => this.output.startLine,
        () => !this.disposed && !!this.tabRecord, () => this.changed());
    } else if (this.tabRecord && !closing) this.tabRecord = { ...this.tabRecord, launchOnOpen: false };
    if (this.view.id && !unexpected && !detail && event.code === 0 && !closing)
      this.presentation.notifications.publish({}, { text: msg('lifecycle.normalExit'), tone: 'result' });
    else if (this.view.id && detail && !closing && !this.tabRecord)
      this.presentation.notifications.publish({}, { tone: 'error', text: detail });
    const status = unexpected ? 'failed' : 'exited';
    this.view = { ...this.view, status, canSubmit: false, exitCode: event.code, detail };
    this.control.stop(msg('runtime.control.processExited'), event.control, event.settled);
    this.quick.restoration.finish();
    this.submission.disposeDrafts();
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
    return sessionInvoke<void>('pty_promote', { id: this.pty?.id, standby: this.standby, tab: tab.id })
      .catch(reason => { this.error(reason); throw reason; });
  }
  rename(name: string) { this.tabRecord = { ...this.tab, name }; this.update({ name }); }
  recoverSubmission(text: string, selection: RunnerReferenceSelection) {
    this.submission.recover(text, selection);
  }
  setDraft(draft: string) { this.submission.setDraft(draft); }
  presentSubmission(receipt: SubmissionReceipt) { this.submission.presentSubmission(receipt); }
  submit(briefRun = false) {
    if (this.reservation?.restoring) return Promise.resolve();
    const foreground = this.foregroundInteraction;
    if (this.initializingMode && !foreground) {
      this.quick.retryMode();
      return Promise.resolve();
    }
    if (foreground && briefRun) return Promise.resolve();
    if (!foreground && (this.roles.pending || this.quick.confirmation.handoffPending)) return Promise.resolve();
    if (briefRun) {
      const actions = this.actions;
      if (!actions.brief && !(actions.compose && this.control.commands.productReady
        && actions.work?.run && !this.submission.uncertain)) return Promise.resolve();
    }
    return this.submission.submit(briefRun, foreground);
  }

  showDiagnostic(text: HubText, tone: 'error' | 'warning' = 'error') {
    if (text && !this.disposed && !this.presentationTransferred) {
      this.presentation.notifications.publish({}, { text, tone });
      this.changed();
    }
  }

  closeTab(observeOnly = false) {
    if (!this.disposed) {
      this.output.retireWait(true);
      this.control.tabClosing = true;
      this.update({ closing: true });
    }
    return this.process.close(observeOnly);
  }
  closeFailure(reason: unknown) {
    const detail = errorText(reason);
    if (['failed', 'exited'].includes(this.view.status) && detail)
      this.presentation.notifications.publish({}, { tone: 'error', text: detail });
    this.update({ detail });
  }
  showCrashRecoveryFailure(detail: ReturnType<typeof errorText>, uncertain = false) {
    if (!this.connectionDiagnostic && !this.process.launchIssue)
      this.restoration.launchFailed(this.presentation.notifications, detail, uncertain);
    this.changed();
  }
  attach(container: HTMLElement) { return this.geometry.attach(container); }
  setTheme(theme: TerminalTheme) { this.presentation.setTheme(theme); }
  transferPresentation(tab: RunnerTabRecord) {
    if (!this.terminationSettled || this.disposed || this.presentationTransferred)
      throw new HubError(msg('restart.cleanupFailed'));
    this.releaseTerminalBindings();
    this.groupResumes.dispose();
    if (this.observationNotice) this.presentation.notifications.remove(this.observationNotice);
    this.presentationTransferred = true;
    this.reports.dispose();
    this.presentation.retireStream();
    this.presentation.pages.replace(tab.recovery, this.stopped || !!tab.stopped);
    return this.presentation;
  }
  private releaseTerminalBindings() {
    this.geometry.cancelScheduledFit();
    this.input.dispose();
    this.geometry.dispose();
    this.parsed.dispose();
    this.output.dispose();
  }
  dispose() {
    if (this.disposed) return this.cleanup ?? Promise.resolve();
    const closing = this.closeTab();
    this.disposed = true;
    this.retiredTab = undefined;
    this.reports.dispose();
    this.control.recovery.discard();
    this.control.stop(msg('runtime.control.workspaceClosed'));
    this.groupResumes.dispose();
    this.submission.dispose();
    this.submission.disposeDrafts();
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
