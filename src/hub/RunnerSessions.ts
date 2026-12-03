import { msg, errorText, HubError } from './i18n';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { openPty, type Pty } from '../../.project-config/managed/web-app-desktop/terminal/bridge';
import { RunnerInput } from './runnerInput';
import { RunnerGeometry } from './runnerGeometry';
import { RunnerControl, commandNamed, controlTiming, isRunnerCommand, typedRunArguments, type ControlSnapshot, type RunnerObservation } from './runnerControl';
import { RunnerReferenceSelection } from './referenceSelection';
import type { RunnerRemovalRisk, RunnerRemovalTarget, RunnerView } from './model';
import { SingleEntry, idleReason, type EntryDefaults } from './singleEntry';
import { FailedSubmissionDrafts, prepareTaskRunInstruction, SubmissionQueue, submissionOutcome, type SubmissionReceipt } from './runnerSubmission';
import { RunnerWorkspace, type RunnerTabRecord } from './RunnerWorkspace';
import type { RecoveryOutcome } from './RunnerRecovery';
import { RunnerNavigation, type DomainDisplay, type RunnerDrop, type RunMode } from './RunnerNavigation';
import { RunnerSpare, type SpareEvent } from './RunnerSpare';
import { RunnerRestarts, type RestartTarget, type RestartOutcome } from './RunnerRestarts';
import { launchFailure, type RunnerInstallation } from './runnerInstallation';
import { copy, isDirectRunMode, same } from './runnerConfigContract';
import { RunnerOptionCatalogs } from './RunnerOptionCatalogs';
import { isIssueInputAttempt, issueUserAction, runModes, type WorkAttempt } from './runnerWork';
import { HubSelections, restoredTabDefaults } from './HubSelections';
import { projectEntryDefaults } from './preferences';
import { RunnerQuickConfig, modeAssignmentCode, modeAssignmentMessages, type ModeAssignmentFailure } from './RunnerQuickConfig';
import { InstructionHistory } from './instructionHistory';
import { terminalPalettes, type TerminalTheme } from './terminalTheme';
import { runModeLabel } from './runModeLabel';
import '@xterm/xterm/css/xterm.css';

export type PickRunRoot = (runner: RunnerView, mode: RunMode, root: string) => Promise<string | undefined>;
type AllocationRequest = {
  location: string;
  token?: symbol;
  provider?: string;
  placement?: { kind: 'manual' | 'entry'; mode: RunMode };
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
  private readonly usesConPty = /\bWindows\b/.test(navigator.userAgent);
  readonly instructionHistory = new InstructionHistory();
  readonly terminal = new Terminal({ cursorBlink: false, scrollback: 10000,
    // Keep rows in scrollback when the Windows viewport grows.
    windowsPty: this.usesConPty ? { backend: 'conpty' } : undefined,
    fontFamily: 'Consolas, "Malgun Gothic", Menlo, monospace',
    minimumContrastRatio: 4.5, theme: terminalPalettes.light });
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

  private readonly fit = new FitAddon();
  readonly input: RunnerInput;
  readonly control: RunnerControl;
  readonly quick: RunnerQuickConfig;
  modeAssignment?: { mode: RunMode; state: 'pending' } | { mode: RunMode; state: 'unresolved'; failure: ModeAssignmentFailure };
  get assignmentDiagnostic() {
    const assignment = this.modeAssignment;
    if (!assignment) return;
    if (assignment.state === 'unresolved')
      return msg('assignment.unresolved', { mode: runModeLabel(assignment.mode), status: msg(modeAssignmentMessages[assignment.failure.status]),
        code: modeAssignmentCode(assignment.failure.status) });
  }
  readonly references: RunnerReferenceSelection;
  private pty?: Pty;
  private opening?: Promise<void>;
  private cleanup?: Promise<void>;
  private closing?: Promise<boolean>;
  private pending: Uint8Array[] = [];
  private terminalHost?: HTMLElement;
  private openingGeometry = false;
  private fitting = false;
  private geometry?: RunnerGeometry;
  private deferredGeometry = false;
  private geometrySuspended = false;
  private geometryObservation?: string;
  private disposed = false;
  crashTerminal?: RunnerSession;
  recoveringCrash = false;
  private crashed = false;
  private crashRecoveryFailure?: ReturnType<typeof errorText>;
  private readonly observedAdmissions = new WeakSet<WorkAttempt>();
  private subsequentWorkAdmitted = false;
  private reservation?: symbol;
  private nativeState: 'not-created' | 'opening' | 'unknown' | 'open' | 'closing' | 'settled' | 'failed' = 'not-created';
  private nativeFailure?: string;
  private terminationIssue?: ReturnType<typeof errorText>;
  private connected = false;
  private readonly installationRoot: string;
  private get nativeSettled() { return this.nativeState === 'settled' || this.nativeState === 'not-created'; }
  get terminationSettled() { return this.nativeSettled; }
  get canRetryTermination() { return !!this.pty && !this.nativeSettled; }
  private get exitObserved() { return this.nativeState === 'settled' || this.nativeState === 'failed'; }
  get canRecover() {
    return this.showRecover && this.nativeSettled && !this.recoveringCrash && !this.view.closing;
  }
  get showRecover() { return this.tabRecord?.manualRecoveryRequired === true && this.view.status === 'failed'; }
  takeCrashEvidence() {
    const evidence = this.crashed ? this : this.crashTerminal;
    this.crashTerminal = undefined;
    return evidence;
  }
  private releaseCrashTerminal() {
    const superseded = this.crashTerminal;
    this.crashTerminal = undefined;
    void superseded?.dispose();
  }
  confirmCrashRecovery() {
    if (!this.tabRecord) return;
    const { manualRecoveryRequired: _manual, ...tab } = this.tabRecord;
    this.tabRecord = { ...tab, launchOnOpen: true };
    this.releaseCrashTerminal();
  }
  get recoveryDiagnostic() {
    return this.connected && !this.view.closing && this.control.recovery.warning ? this.recoveryFailureDetail : undefined;
  }
  get recoveryFailureDetail() {
    const failure = this.control.recovery.failure;
    if (!failure) return;
    return msg('lifecycle.recovery', {
      cause: msg(recoveryMessages[failure.outcome]), code: failure.code,
    });
  }
  get communicationDiagnostic() {
    if (this.view.status !== 'running' || this.view.closing) return;
    const detail = this.control.communicationDiagnostic;
    return this.control.snapshot.state === 'disconnected'
      ? msg('lifecycle.connection', { location: this.installationRoot, diagnostic: detail }) : detail;
  }
  get diagnostics() {
    const recovery = this.control.recovery;
    const detail = this.view.detail;
    const uncertainInput = typeof detail === 'object' && detail.key === 'work.retained' && detail.values?.state === 'unknown'
      && [...this.receipts].some(([receipt, submission]) => submission.detail === detail
        && 'notSent' in receipt && isIssueInputAttempt(receipt));
    return [
      uncertainInput || ['failed', 'exited'].includes(this.view.status) || typeof detail === 'object' && detail.key === 'lifecycle.initialization'
        ? detail : undefined,
      this.recoveryDiagnostic,
      this.crashRecoveryFailure,
      recovery.historyWarning === 'incomplete' ? msg('lifecycle.historyIncomplete')
        : recovery.historyWarning === 'unverified' ? msg('lifecycle.historyUnverified') : undefined,
      this.terminationIssue,
      this.assignmentDiagnostic,
      this.geometrySuspended ? msg('lifecycle.geometrySuspended') : undefined,
    ].filter(Boolean);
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
    return { ...tab, launchOnOpen: !tab.manualRecoveryRequired && tab.launchOnOpen,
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
  retireTab() {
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
    observeAccountUsage?: (payload: unknown) => void) {
    this.tabRecord = 'id' in tab ? tab : undefined;
    this.installationRoot = tab.installationRoot;
    // Empty display fields remain private until the workspace assigns a tab at promotion.
    this.view = { id: this.tabRecord?.id ?? '', createdOrder: this.tabRecord?.createdOrder ?? 0,
      name: this.tabRecord?.name ?? '', status: this.tabRecord?.launchOnOpen === false
        ? (this.tabRecord.manualRecoveryRequired ? 'failed' : 'exited') : 'starting',
      canSubmit: false, draft: '', submitting: false };
    this.control = new RunnerControl(() => {
      if (!this.disposed) {
        this.connected ||= this.control.snapshot.state === 'ready';
        this.observeRestoration();
        this.captureVerified(); this.observeSubmission(); this.syncTerminalCursor();
        const { state, terminalGeometrySupported, presentationGeneration, observationSerial } = this.control.snapshot;
        const geometryObservation = `${state}:${terminalGeometrySupported}:${presentationGeneration}:${observationSerial}`;
        if (this.geometryObservation !== geometryObservation) {
          this.geometryObservation = geometryObservation;
          if (this.deferredGeometry) this.fitAttached();
        }
        return this.changed();
      }
    }, catalogs, observeAccountUsage);
    this.quick = new RunnerQuickConfig(this.control, () => this.hubSelections,
      () => !this.disposed && !this.reservation && !this.view.closing && this.view.status === 'running'
        && !this.recoveringCrash && !this.view.submitting && !this.submissionUncertain,
      () => {
        if (!this.disposed) { this.captureVerified(); this.changed(); }
      }, () => this.canRestoreSelections());
    const historicalModes = [this.tabRecord?.recoveryHint?.runMode, this.tabRecord?.lastVerified?.runMode]
      .filter((mode): mode is string => !!mode);
    this.control.recovery.restore(this.tabRecord?.recovery, restored && this.tabRecord?.launchOnOpen === true, historicalModes);
    if (restored && this.tabRecord?.launchOnOpen && !this.tabRecord.recovery && this.tabRecord.recoveryHint)
      this.control.recovery.legacy();
    this.references = new RunnerReferenceSelection(this.control, () => { if (!this.disposed) this.changed(); });
    this.terminal.loadAddon(this.fit);
    if (this.usesConPty) this.geometry = new RunnerGeometry(this.terminal);
    this.input = new RunnerInput(this.terminal, text => this.queue(new TextEncoder().encode(text)),
      () => this.protocolChanged());
    this.terminal.onWriteParsed(() => this.protocolChanged());
  }
  private update(change: Partial<RunnerView>) { this.view = { ...this.view, ...change }; this.changed(); }
  private observeRestoration() {
    const { recovery, work } = this.control;
    let admitted = false;
    if (!this.subsequentWorkAdmitted) for (const attempt of work.attempts) {
      if (attempt.work?.admission !== 'admitted' || this.observedAdmissions.has(attempt)) continue;
      this.observedAdmissions.add(attempt);
      admitted ||= work.hasLiveObservation(attempt) || !!attempt.instruction;
    }
    if (recovery.busy) return;
    if (this.control.observationFresh && recovery.restorationFailed && recovery.saved?.reference)
      this.quick.finishRestoration();
    if (this.view.status !== 'running' || this.view.closing || this.recoveringCrash) return;
    if (admitted) {
      this.subsequentWorkAdmitted = true;
      recovery.acceptSubsequentWork();
      this.crashRecoveryFailure = undefined;
      this.quick.finishRestoration();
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
    const canSubmit = !this.exitObserved && !!this.input?.canSubmit;
    if (this.view.canSubmit !== canSubmit) this.update({ canSubmit });
  }
  private error(reason: unknown) {
    if (!this.disposed && !this.exitObserved && !this.view.closing) this.update({ detail: errorText(reason) });
  }
  get foregroundInteraction() {
    return this.control.observationFresh && !!this.control.snapshot.observation?.attention.foreground_interaction_active
      || this.control.config.progress?.state === 'pending-interaction'
      || this.control.work.progress?.state === 'pending-interaction'
      || this.control.snapshot.results.some(r => r.state === 'pending-interaction')
      || this.references.results.some(r => r.state === 'pending-interaction');
  }
  private syncTerminalCursor() {
    this.terminal.options.cursorBlink = false;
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
    if (this.disposed || this.recoveringCrash || this.nativeState !== 'open' || !this.pty || !this.input.canSubmit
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
    if (this.disposed || this.terminationIssue || this.nativeState !== 'open' || !this.pty
      || this.view.status !== 'running' || !control.observationFresh || !observation || deliveryIncomplete
      || activity === 'unknown' || !activity || work === 'unknown') return 'unknown';
    if (this.view.submitting || this.submissionUncertain || control.config.uncertain || this.references.hasUncertainMutation
      || results.some(result => result.state === 'outcome-unknown')) return 'unknown';
    if (activity === 'running' || activity === 'attention' || activity === 'suspended') return 'active';
    const { execution, attention, issue_run_execution: issue, issue_run_user_action: userAction } = observation;
    if (work === 'running' || execution.lifecycle_state !== 'INTERACTIVE_READY' || execution.owned_execution_alive !== false
      || execution.workflow_kind !== '' || attention.foreground_interaction_active || attention.account_setup_required
      || attention.restart_confirmation_required || attention.termination_confirmation_active
      || attention.awaiting_user_command_reason || attention.suspension_status !== 'inactive'
      || observation.run_mode === 'issue-run' && (issue && issue.status !== 'idle' || userAction && userAction.status !== 'not_required'))
      return 'unknown';
    if (work === 'attention' || this.recoveringCrash || control.recovery.busy || control.recovery.saved?.reference
      || this.tabRecord?.manualRecoveryRequired) return 'active';
    if (!control.work.inventoryCurrent || control.work.blocked || control.work.busy || control.pending
      || control.recovery.restorationFailed && !control.recovery.contextReconciled) return 'unknown';
    return 'settled';
  }
  get tabView(): RunnerView {
    let activity: NonNullable<RunnerView['activity']>;
    const { state, observation, activity: observedActivity } = this.control.snapshot;
    if (this.terminationIssue || this.view.status === 'failed' || this.view.status === 'exited'
      && (!!this.view.detail || typeof this.view.exitCode === 'number' && this.view.exitCode !== 0)) activity = 'failed';
    else if (this.view.status === 'exited') activity = 'unknown';
    else if (state === 'disconnected') activity = 'unknown';
    else if (this.view.status === 'starting' || state === 'connecting' || this.control.recovery.busy) activity = 'starting';
    else activity = observedActivity ?? 'unknown';
    const issueUserActionRequired = activity === 'attention' && !!observation
      && issueUserAction(undefined, observation) === 'required';
    return { ...this.view, activity, issueUserActionRequired, removalRisk: this.removalRisk,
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
    if (!this.pty) { this.pending.push(bytes); return; }
    void this.pty.write(bytes).catch(reason => this.error(reason));
  }
  open(location: string) {
    if (this.disposed || this.view.closing) return Promise.resolve();
    return this.opening ??= this.launch(location);
  }
  private async launch(location: string) {
    this.nativeState = 'opening';
    this.openingGeometry = true;
    try {
      const earlyControl: { id: string; update: unknown }[] = [];
      const request = { runnerLocation: location, cols: this.terminal.cols, rows: this.terminal.rows };
      const pty = await openPty(request, (bytes, consumed) => {
        if (this.disposed) consumed(); else this.terminal.write(bytes, () => {
          consumed();
          this.geometry?.parsedBatch();
        });
      }, event => {
        if (this.pty && event.id !== this.pty.id) return;
        this.nativeState = event.settled ? 'settled' : 'failed';
        this.nativeFailure = event.terminationError;
        this.pending = [];
        if (this.disposed) return;
        this.terminationIssue = event.settled ? undefined : this.terminationDiagnostic();
        const closing = this.view.closing || this.control.tabClosing;
        const unexpected = !closing && (event.code !== 0 || !event.settled || !!event.error);
        if (unexpected && this.tabRecord) {
          this.crashed = true;
          this.tabRecord = { ...this.tabRecord, manualRecoveryRequired: true, launchOnOpen: false };
          this.releaseCrashTerminal();
        } else if (this.tabRecord && !closing) this.tabRecord = { ...this.tabRecord, launchOnOpen: false };
        const status = unexpected ? 'failed' : 'exited';
        const detail = event.code === 0 && !event.error ? undefined : msg('lifecycle.exit', {
          code: event.code ?? msg('lifecycle.exitUnknown'), diagnostic: event.error ?? '',
        });
        this.view = { ...this.view, status, canSubmit: false, exitCode: event.code, detail };
        const final = (event as typeof event & { control?: ControlSnapshot }).control;
        this.control.stop(msg('runtime.control.processExited'), final);
        this.quick.finishRestoration();
        this.references.dispose();
        this.update({ status, exitCode: event.code, detail });
      }, reason => this.error(reason), (id, update) => {
        if (!this.pty) earlyControl.push({ id, update });
        else if (this.pty.id === id) this.control.receive(update);
      });
      this.pty = pty;
      if (this.exitObserved) return;
      this.nativeState = 'open';
      if (this.disposed || this.view.closing) { this.pending = []; return; }
      for (const bytes of this.pending.splice(0)) this.queue(bytes);
      this.update({ status: 'running' });
      this.control.start(pty.id);
      for (const { id, update } of earlyControl) if (id === pty.id) this.control.receive(update);
    } catch (reason) {
      if (this.pty) {
        if (!this.disposed && !this.exitObserved && !this.view.closing)
          this.update({ detail: msg('lifecycle.initialization', { location, diagnostic: errorText(reason) }) });
        return;
      }
      const failure = launchFailure(location, reason);
      this.nativeState = failure.notCreated ? 'not-created' : 'unknown';
      this.pending = [];
      if (this.disposed) return;
      this.control.stop(msg('runtime.control.launchFailed'));
      this.update({ status: 'failed', detail: failure.detail });
    } finally {
      this.openingGeometry = false;
      this.fitAttached();
    }
  }
  promote(tab: RunnerTabRecord, changed: () => void) {
    this.observedSettings = undefined;
    this.modeAssignment = undefined;
    if (this.disposed || this.tabRecord) throw new HubError(msg('spare.unavailable', { reason: msg('spare.changed') }));
    this.instructionHistory.reset();
    if (this.presentationRetired) {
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
    if (text !== undefined) this.setDraft(text);
  }
  private clearDraft() {
    this.draftRevision++;
    this.instructionHistory.reset();
    this.view = { ...this.view, draft: '' };
  }
  private observeSubmission() {
    for (const [receipt, submission] of this.receipts) {
      const { selection, restore } = submission;
      const { state, detail } = submissionOutcome(this.control, receipt, this.view.name);
      if (state === 'pending' || state === 'unknown') {
        if (state === 'unknown' && 'notSent' in receipt && isIssueInputAttempt(receipt)
          && this.view.detail === submission.detail && !same(detail, submission.detail)) {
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

  private async deliveryReady(command: boolean, brief: boolean) {
    const { control } = this;
    const ready = await control.when(() => {
      if (this.disposed || this.view.closing || this.view.status !== 'running'
        || control.snapshot.state === 'disconnected') return false;
      if (control.snapshot.state === 'ready' && !this.reservation && !control.assignmentLocked
        && !control.recovery.busy && !this.foregroundInteraction && !control.attachmentLocked
        && !control.sending && (command || !control.config.busy && !control.work.busy)
        && (!brief || !control.brief.busy && !control.brief.blocked)) return true;
    }, controlTiming.completionMs);
    if (!ready) throw new HubError(msg('runtime.session.inputUnavailable'));
  }

  async submit(briefRun = false) {
    const text = this.view.draft ?? '';
    if (!text.trim() || this.view.closing || this.recoveringCrash || this.view.status !== 'running') return;
    const command = !briefRun && isRunnerCommand(text);
    const { observation, features } = this.control.snapshot;
    const destination = this.control.observationFresh && observation
      && !this.control.assignmentLocked && !this.control.config.busy
      ? copy(submissionDestination(observation)) : undefined;
    if (briefRun && destination && destination.run_mode !== 'issue-run') return;
    const generation = features?.generation;
    const run = command && destination?.run_mode === 'issue-run' ? typedRunArguments(text) : undefined;
    let selection: RunnerReferenceSelection | undefined;
    try {
      if (!command) selection = this.references.takeDraft();
    } catch (reason) { this.error(reason); return; }
    this.composerCompact = true; this.clearDraft();
    const revision = this.draftRevision;
    const restore = (staged = false) => {
      if (this.disposed) { selection?.dispose(); return; }
      if (!staged && !this.view.closing && this.references.available
        && this.draftRevision === revision && (!selection || !this.references.hasDraft)) {
        this.view = { ...this.view, draft: text };
        if (selection) this.references.takeFrom(selection);
        selection?.dispose();
      } else this.failedDrafts.retain(text, selection, this.references);
    };
    const submitted = this.submissions.enqueue(async () => {
      try {
        await this.deliveryReady(command, briefRun || run !== undefined);
        if (generation !== undefined && generation !== this.control.snapshot.features?.generation)
          throw new HubError(msg('runtime.session.ownershipChanged'));
        await this.deliverSubmission(text, run, briefRun, destination, selection, restore);
      } catch (reason) {
        selection?.finishSubmission(false);
        restore();
        this.error(reason);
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
      receipt = run !== undefined ? await control.runTyped(text, run) : await control.command(text, true);
    } else {
      const prepared = await this.prepareInstruction(text, brief, destination, selection);
      const lease = selection.deliveryLease;
      receipt = brief ? await control.brief.submit(text, lease) : await control.work.submit(prepared, lease);
      if (!selection.ownsPendingReferences) selection.finishSubmission(false);
    }
    const { detail } = submissionOutcome(control, receipt, this.view.name);
    this.receipts.set(receipt, { selection, restore, detail });
    this.update({ detail });
    this.observeSubmission();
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
    const prepared = current.run_mode === 'task-run' && !brief ? prepareTaskRunInstruction(text, current.target) : text;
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

  closeTab() {
    return this.closing ??= Promise.resolve().then(() => this.settleClose())
      .finally(() => { this.closing = undefined; });
  }
  private terminationDiagnostic(reason?: unknown) {
    const diagnostic = reason ? errorText(reason) : this.nativeFailure;
    const code = reason && typeof reason === 'object' && 'code' in reason && typeof reason.code === 'string' ? reason.code : '';
    if (this.nativeFailure || code === 'termination-failed')
      return msg('lifecycle.terminationFailed', { code: code || 'termination-failed', diagnostic });
    return diagnostic ? msg('lifecycle.terminationUnknownDetail', { code, diagnostic }) : msg('lifecycle.terminationUnknown');
  }
  private async settleClose() {
    if (!this.disposed) {
      this.control.tabClosing = true;
      this.update({ closing: true });
    }
    try {
      await this.opening;
      if (!this.nativeSettled) {
        if (!this.pty) { this.terminationIssue = this.terminationDiagnostic(); return false; }
        if (!this.exitObserved) this.nativeState = 'closing';
        if (await this.pty.close()) this.nativeState = 'settled';
        const deadline = performance.now() + 10000;
        while (!this.exitObserved && performance.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 50));
        if (!this.nativeSettled) {
          this.terminationIssue = this.terminationDiagnostic();
          return false;
        }
      }
      this.terminationIssue = undefined;
      return true;
    } catch (reason) {
      if (this.nativeSettled) return true;
      this.terminationIssue = this.pty ? this.terminationDiagnostic(reason) : this.terminationDiagnostic();
      return false;
    }
    finally { if (!this.disposed) this.update({ closing: true }); }
  }
  closeFailure(reason: unknown) { this.update({ detail: errorText(reason) }); }
  showCrashRecoveryFailure(detail: ReturnType<typeof errorText>) {
    this.crashRecoveryFailure = detail;
    this.changed();
  }
  private measuredGeometry() {
    const host = this.terminalHost;
    if (!host?.clientWidth || !host.clientHeight || !host.isConnected) return;
    const size = this.fit.proposeDimensions();
    if (!size || !Number.isInteger(size.cols) || !Number.isInteger(size.rows)
      || size.cols === this.terminal.cols && size.rows === this.terminal.rows) return;
    return size;
  }
  private fitAttached(attemptedSize?: ReturnType<RunnerSession['measuredGeometry']>) {
    if (this.disposed || this.view.closing || this.openingGeometry || this.fitting) return;
    const size = this.measuredGeometry();
    if (!size || size.cols === attemptedSize?.cols && size.rows === attemptedSize.rows) return;
    const pty = this.view.status === 'running' ? this.pty : undefined;
    if (!pty) { this.terminal.resize(size.cols, size.rows); return; }
    if (this.geometry) {
      if (this.geometrySuspended) return;
      const { state, terminalGeometrySupported, presentationGeneration } = this.control.snapshot;
      this.deferredGeometry = true;
      if (state !== 'ready' || !terminalGeometrySupported || !presentationGeneration) return;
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
    const result = await this.geometry!.fit(pty.id, generation, size, live);
    this.fitting = false;
    this.geometrySuspended = result === 'suspended';
    this.deferredGeometry = result === 'deferred';
    if (this.geometrySuspended) this.changed();
    else this.fitAttached(this.deferredGeometry && observation === this.geometryObservation ? size : undefined);
  }
  private async resizeAttached(pty: Pty) {
    let size: ReturnType<RunnerSession['measuredGeometry']>;
    try {
      if (this.disposed || this.view.closing || this.view.status !== 'running' || this.pty !== pty) return;
      size = this.measuredGeometry();
      if (!size) return;
      await pty.resize(size.cols, size.rows);
      if (this.disposed || this.view.closing || this.pty !== pty) return;
      const { cols, rows } = size;
      // Keep legacy platform fits ordered against local parser writes.
      await new Promise<void>((resolve, reject) => this.terminal.write('', () => {
        try {
          if (!this.disposed && !this.view.closing && this.pty === pty)
            this.terminal.resize(cols, rows);
          resolve();
        } catch (reason) { reject(reason); }
      }));
    } catch (reason) {
      this.error(reason);
    } finally {
      this.fitting = false;
      this.fitAttached(size);
    }
  }
  attach(container: HTMLElement) {
    if (this.terminal.element) container.appendChild(this.terminal.element);
    else {
      this.terminal.open(container);
      this.input.bindTextarea();
    }
    this.syncTerminalCursor();
    this.syncTerminalBackground();
    this.terminalHost = container;
    const observer = new ResizeObserver(() => this.fitAttached());
    observer.observe(container);
    this.fitAttached();
    return () => {
      observer.disconnect();
      if (this.terminalHost === container) this.terminalHost = undefined;
      if (this.terminal.element?.parentElement === container) this.terminal.element.remove();
    };
  }
  setTheme(theme: TerminalTheme) {
    this.terminal.options.theme = terminalPalettes[theme];
    this.syncTerminalBackground();
    this.crashTerminal?.setTheme(theme);
  }
  private syncTerminalBackground() {
    this.terminal.element?.style.setProperty('background-color', this.terminal.options.theme!.background!);
  }
  dispose(leaveNativeCleanup = false) {
    if (this.disposed) return this.cleanup ?? Promise.resolve();
    const closing = leaveNativeCleanup ? undefined : this.closeTab();
    this.disposed = true;
    this.control.recovery.discard();
    this.control.stop(msg('runtime.control.workspaceClosed'));
    for (const { selection } of this.receipts.values()) selection?.dispose();
    this.receipts.clear();
    this.failedDrafts.dispose();
    this.references.dispose();
    this.terminalHost = undefined;
    this.pending = [];
    this.releaseCrashTerminal();
    this.input.dispose();
    this.terminal.dispose();
    this.cleanup = Promise.resolve(closing).then(settled => {
      if (settled === false && !this.nativeSettled) throw new HubError(this.terminationIssue || this.terminationDiagnostic());
    });
    return this.cleanup;
  }
}

export type RunnerLifecycleEvent = {
  operation: SpareEvent['operation'] | 'spare-promoted' | 'runner-restarted' | 'runner-shutdown'
    | 'runner-restart-failed' | 'runner-recovered' | 'runner-recovery-failed';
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
  private readonly sessions = new Map<string, RunnerSession>();
  private readonly retired = new Map<string, { session: RunnerSession; root: string;
    state: 'checking' | 'idle' | 'restart-pending' | 'restarting' | 'restart-failed' | 'terminating' | 'retrying' | 'failed' }>();
  private readonly listeners = new Set<() => void>();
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
  private readonly spare = new RunnerSpare(
    (installationRoot, changed) => {
      const session = new RunnerSession({ installationRoot }, () => {
        this.navigation.observe(undefined, session.control.work);
        changed();
      }, false, this.optionCatalogs, this.observeAccountUsage);
      return session;
    }, () => this.changed(),
    (session, root) => this.retainRestartFailure(session, root), event => this.lifecycle(event));
  get spareSnapshot() { return this.spare.snapshot; }
  setTerminalTheme(theme: TerminalTheme) {
    if (this.terminalTheme === theme) return;
    this.terminalTheme = theme;
    for (const session of this.sessions.values()) session.setTheme(theme);
    for (const { session } of this.retired.values()) session.setTheme(theme);
  }
  setInstallation(installation: RunnerInstallation | null) {
    if (this.disposed) return;
    if (installation) {
      this.prepareSavedOptions(installation.root, this.entry.defaults);
      this.restore();
    }
    this.spare.setInstallation(installation);
  }
  readonly entry: SingleEntry;
  private readonly selections = new Map<string, HubSelections>();
  private readonly savedSelections: Record<string, EntryDefaults>;
  constructor(defaults: EntryDefaults = {}, saveDefaults: (value: EntryDefaults) => void = () => {},
    savedSelections: Record<string, EntryDefaults> = {},
    private readonly saveSelections: (id: string, value: EntryDefaults) => void = () => {},
    private readonly forgetSelection: (id: string) => void = () => {},
    private readonly observeAccountUsage?: (payload: unknown) => void) {
    this.savedSelections = { ...savedSelections };
    this.entry = new SingleEntry(() => [...this.sessions.values()],
      (location, token, provider, mode) => {
        const allocated = this.allocate({ location, token, provider, placement: mode ? { kind: 'entry', mode } : undefined });
        const { session } = allocated;
        const id = session.view.id;
        return { ...allocated, settlePlacement: (verifiedMode?: string) => {
          const current = this.sessions.get(id);
          if (mode && current)
            this.navigation.settlePlacement(id, current.control.work,
              (current === session ? verifiedMode : undefined) ?? current.requestedRunMode ?? current.tab.lastVerified?.runMode);
        } };
      }, () => this.changed(), defaults, saveDefaults,
      () => this.spare.optionsSource ?? [...this.sessions.values()].find(s => this.entryCatalogSession(s)),
      id => this.navigation.snapshot.affinities[id], {
        matching: (provider, source) => {
          const spare = this.spare.optionsSource;
          if (spare?.control.config.observedAgentId === provider && spare.control.observationFresh)
            return spare.control.config;
          return [...this.sessions.values()].find(s => this.entryCatalogSession(s) && !s.control.busy
            && s.control.config.sharesOptionsWith(source) && s.control.config.observedAgentId === provider)?.control.config;
        },
        loadSpare: (provider, account) => this.spare.loadCatalog(provider, account),
      });
  }
  private entryCatalogSession(session: RunnerSession) {
    const root = this.spare.snapshot.installation?.root;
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
      if (session.modeAssignment?.state === 'unresolved') session.modeAssignment = undefined;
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
    for (const [id, item] of this.retired) {
      if (item.state === 'idle' && !item.session.reusableIdle) void this.terminateRemoved(id);
      if (item.state === 'failed' && item.session.terminationSettled) {
        this.retired.delete(id);
        void item.session.dispose();
      }
    }
    this.entry?.observe();
    this.restarts.observe();
    if (this.spare.snapshot.installation) {
      this.entry?.selections.initialize();
      this.selections.forEach(selections => selections.initialize());
    }
    for (const [id, session] of this.sessions) this.navigation.observe(id, session.control.work,
      this.selections.get(id)?.defaults.runMode ?? session.tab.lastVerified?.runMode);
    for (const item of this.retired.values()) this.navigation.observe(undefined, item.session.control.work);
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
    return source === destination || !!(session && destination !== 'runner' && this.canChangeMode(session, destination));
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
    if (commitOrder) await this.changeMode(session, destination.domain, pickRoot,
      () => commitOrder([...fixtures, ...this.snapshot]), () => !!prepare());
  }
  private canChangeMode(session: RunnerSession, mode: RunMode) {
    return !session.quick.restorationActive && session.quick.available && this.supportsMode(session, mode);
  }
  private supportsMode({ control: { config } }: RunnerSession, mode: RunMode) {
    const modes = config.currentCatalog?.options.run_modes;
    return config.inspectionApplicable
      && config.supports('plan') && config.supports('apply')
      && config.availability?.run_mode === true && (!modes || modes.includes(mode));
  }
  private async changeMode(session: RunnerSession, mode: RunMode, pickRoot?: PickRunRoot,
    confirmed?: () => void, current = () => true) {
    const id = session.view.id;
    const eligible = () => this.get(id) === session && this.canChangeMode(session, mode) && current();
    if (!eligible()) return;
    const { control } = session;
    const observation = control.snapshot.observation;
    if (!observation) return;
    let root: string | undefined;
    if (isDirectRunMode(mode) && mode !== observation.run_mode) {
      const location = observation.context_location;
      const nativeId = control.sessionId;
      root = await pickRoot?.(session.view, mode, location?.kind === 'direct_root' ? location.path : '');
      if (!root?.trim() || nativeId !== control.sessionId || !eligible()) return;
    }
    await session.quick.change({ run_mode: mode, ...(root !== undefined && { root }) }, undefined, confirmed);
  }
  restartAll() {
    if (this.disposed) return false;
    if (this.restarts.pending) return this.restarts.retryPending();
    const targets = [...this.sessions].map(([id, session]) => this.restartTarget(id, session));
    for (const [id, item] of this.retired) {
      if (item.state === 'idle' || item.state === 'restarting') {
        targets.push(this.restartTarget(id, item.session, true));
        item.state = 'restart-pending';
      }
    }
    const spare = this.spare.restartTarget();
    if (spare) targets.push(spare);
    return this.restarts.request(targets);
  }
  private retainRestartFailure(session: RunnerSession, root: string) {
    if (this.disposed) { void session.dispose(true); return; }
    session.setTheme(this.terminalTheme);
    this.retired.set(crypto.randomUUID(), { session, root, state: 'restart-failed' });
    this.changed();
  }
  private restartTarget(id: string, session: RunnerSession, hidden = false): RestartTarget {
    const owns = () => !this.disposed && (hidden ? this.retired.get(id)?.session : this.sessions.get(id)) === session;
    const unavailable = () => ['failed', 'exited'].includes(session.view.status)
      || session.control.snapshot.state === 'disconnected';
    return { name: session.view.name || 'Runner',
      ready: () => !owns() || session.restartReady || unavailable(),
      revalidation: () => JSON.stringify([owns(), session.restartObservation]),
      restart: async () => {
        if (!owns()) return 'removed';
        if (unavailable()) throw new HubError(msg('restart.unavailable'));
        try { if (!await session.verifyRestart() || !session.restartReady) return 'pending'; }
        catch { return 'pending'; }
        if (!hidden) await session.control.recovery.refreshConnected();
        if (!owns()) return 'removed';
        if (!session.restartReady || session.control.recovery.code === 'RECOVERY_SAVE_FAILED') return 'pending';
        return this.replaceForRestart(id, session, hidden);
      } };
  }
  getFailure(id?: string) { return id && ['failed', 'restart-failed', 'retrying'].includes(this.retired.get(id)?.state ?? '') ? this.retired.get(id)?.session : undefined; }
  get failures() { return [...this.retired.entries()].filter(([id]) => this.getFailure(id))
    .map(([id, item]) => ({ ...item.session.view, id, name: item.session.view.name || 'Runner' })); }
  retryFailure(id: string) {
    if (!this.disposed && this.getFailure(id)?.canRetryTermination) void this.terminateRemoved(id, true);
  }
  dismissFailure(id: string) {
    const session = this.getFailure(id);
    if (this.disposed || !session) return;
    this.retired.delete(id);
    // A retained native session is still owned by the window registry.
    void session.dispose(true);
    this.changed();
  }
  view(id: string | null) {
    for (const session of this.sessions.values()) session.control.work.setViewed(session.view.id === id);
  }
  recover(id: string) {
    const session = this.sessions.get(id);
    if (this.disposed || !session?.canRecover) return;
    session.recoveringCrash = true;
    this.changed();
    void this.replaceForRestart(id, session, false, true).catch(reason => {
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
          || session.control.snapshot.state === 'disconnected') {
          unsubscribe(); reject(new HubError(session.view.detail || session.control.snapshot.detail || msg('restart.launchFailed')));
          return;
        }
        const { busy, outcome } = session.control.recovery;
        if (!restore || !outcome) {
          if (manual && restore && !busy && session.control.observationFresh) {
            unsubscribe(); resolve({ state: 'restoration-failed', detail: msg('restart.restorationFailed', {
              detail: session.control.recovery.saved?.code ?? 'RECOVERY_RECEIPT_UNVERIFIED',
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
  private async replaceForRestart(id: string, session: RunnerSession, hidden: boolean, manual = false): Promise<RestartOutcome> {
    const root = hidden ? this.retired.get(id)!.root : session.tab.installationRoot;
    const owns = () => !this.disposed && (hidden ? this.retired.get(id)?.session : this.sessions.get(id)) === session;
    const tab = hidden ? { installationRoot: root } : { ...session.tab, launchOnOpen: true };
    const defaults = hidden ? undefined : copy(this.selections.get(id)?.defaults ?? {});
    if (hidden) this.retired.get(id)!.state = 'checking';
    if (!await session.closeTab()) {
      if (!owns()) return 'removed';
      if (hidden) { this.retired.get(id)!.state = 'failed'; this.changed(); }
      this.lifecycle({ operation: 'runner-restart-failed', runner: session.view.name, detail: msg('restart.cleanupFailed') });
      throw new HubError(msg('restart.cleanupFailed'));
    }
    if (!owns()) return 'removed';
    const replacement = new RunnerSession(tab, this.changed, !hidden, this.optionCatalogs, this.observeAccountUsage);
    replacement.setTheme(this.terminalTheme);
    replacement.setDraft(session.view.draft ?? '');
    session.failedDrafts.transferTo(replacement.failedDrafts);
    if (manual) {
      replacement.recoveringCrash = true;
      replacement.crashTerminal = session.takeCrashEvidence();
    } else if (session.crashTerminal) replacement.crashTerminal = session.takeCrashEvidence();
    if (hidden) {
      this.retired.set(id, { session: replacement, root, state: 'restarting' });
      replacement.retireTab(); replacement.hide();
    }
    else { this.sessions.set(id, replacement); this.bindSelections(replacement, defaults, true); }
    this.changed();
    const replacementOwned = () => !this.disposed
      && (hidden ? this.retired.get(id)?.session : this.sessions.get(id)) === replacement;
    let outcome: RestartOutcome = 'restarted';
    try {
      await replacement.open(root);
      outcome = await this.waitForReplacement(replacement, replacementOwned, 'recovery' in tab && !!tab.recovery, manual);
    } catch (reason) {
      if (!replacementOwned()) {
        if (replacement.crashTerminal !== session) await session.dispose();
        return 'removed';
      }
      if (manual) {
        replacement.recoveringCrash = false;
        replacement.quick.finishRestoration();
        this.lifecycle({ operation: 'runner-recovery-failed', runner: replacement.view.name, detail: errorText(reason) });
        if (replacement.crashTerminal !== session) await session.dispose();
        if (replacement.view.status === 'running') replacement.showCrashRecoveryFailure(errorText(reason));
        else this.changed();
        return { state: 'restoration-failed', detail: errorText(reason) };
      }
      this.retainRestartFailure(session, root);
      this.lifecycle({ operation: 'runner-restart-failed', runner: session.view.name, detail: errorText(reason) });
      replacement.closeFailure(reason);
      if (hidden && replacementOwned()) this.retired.get(id)!.state = 'restart-failed';
      throw reason;
    }
    if (!replacementOwned()) {
      if (replacement.crashTerminal !== session) await session.dispose();
      return 'removed';
    }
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
      if (replacement.crashTerminal !== session) await session.dispose();
      this.changed();
      return outcome;
    }
    if (hidden) this.retired.get(id)!.state = 'idle';
    else if (typeof outcome !== 'object' && replacement.tab.manualRecoveryRequired) {
      replacement.confirmCrashRecovery();
      this.changed();
    }
    await session.dispose();
    if (!replacementOwned()) return 'removed';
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
    this.retired.set(id, { session, root: session.tab.installationRoot, state: 'checking' });
    this.sessions.delete(id);
    this.selections.delete(id);
    delete this.savedSelections[id];
    this.forgetSelection(id);
    this.navigation.forget(id, session.control.work);
    session.retireTab();
    this.changed();
    if (terminate) void this.terminateRemoved(id);
    else void this.settleRemoved(id);
    return true;
  }
  private async settleRemoved(id: string) {
    const item = this.retired.get(id);
    if (!item) return;
    let reusable = false;
    try { reusable = await item.session.verifyReusable(); } catch { /* Terminate uncertain sessions. */ }
    if (this.disposed || this.retired.get(id) !== item) return;
    if (reusable) {
      item.state = 'idle';
      item.session.hide();
    } else await this.terminateRemoved(id);
  }
  private async terminateRemoved(id: string, retry = false) {
    const item = this.retired.get(id);
    if (!item || item.state === 'terminating' || item.state === 'retrying') return;
    item.state = retry ? 'retrying' : 'terminating';
    item.session.retireTab();
    const settled = await item.session.closeTab();
    if (this.disposed || this.retired.get(id) !== item) return;
    if (settled) {
      this.lifecycle({ operation: 'runner-shutdown', runner: item.session.view.name });
      await item.session.dispose();
      if (this.retired.get(id) === item) this.retired.delete(id);
    } else item.state = 'failed';
    this.changed();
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
      const session = new RunnerSession(tab, this.changed, true, this.optionCatalogs, this.observeAccountUsage);
      session.setTheme(this.terminalTheme);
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
    if (placement?.kind === 'entry') this.navigation.beginPlacement(id, placement.mode);
    if (placement?.kind === 'manual') {
      this.navigation.requestPlacement(id, placement.mode);
      session.modeAssignment = { mode: placement.mode, state: 'pending' };
      session.control.assignmentLocked = true;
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
    const allocated = this.allocate({ location, placement: mode ? { kind: 'manual', mode } : undefined });
    if (!mode) return allocated;
    return { ...allocated, launched: this.configureNewMode(allocated.session, allocated.launched, mode, pickRoot) };
  }
  private createSession({ location, token, placement }: AllocationRequest) {
    if (this.disposed) throw new HubError(msg('spare.closed'));
    this.restore();
    const order = ++this.order;
    const session = new RunnerSession({ id: crypto.randomUUID(), createdOrder: order, name: `Runner ${order}`,
      installationRoot: location, launchOnOpen: true }, this.changed, false, this.optionCatalogs, this.observeAccountUsage);
    session.setTheme(this.terminalTheme);
    if (token && !session.reserve(token)) throw new HubError(msg('runtime.session.reservationFailed'));
    this.addSession(session, placement);
    this.changed();
    return { session, launched: session.open(location) };
  }
  allocate(request: AllocationRequest | string, reservation?: symbol) {
    const { location, token, provider, placement } = typeof request === 'string'
      ? { location: request, token: reservation, provider: undefined, placement: undefined } : request;
    if (this.disposed) throw new HubError(msg('spare.closed'));
    for (const [id, item] of this.retired) {
      if (item.state !== 'idle' || item.root !== location || !item.session.reusableIdle) continue;
      const session = item.session;
      if (provider && session.control.config.observedAgentId !== provider) continue;
      item.state = 'checking';
      if (token && !session.reserve(token)) { item.state = 'idle'; continue; }
      this.retired.delete(id);
      session.terminal.clear();
      session.terminal.write('\x1b[2J\x1b[3J\x1b[H');
      const order = ++this.order;
      session.promote({ id: crypto.randomUUID(), createdOrder: order, name: `Runner ${order}`,
        installationRoot: location, launchOnOpen: true }, this.changed);
      this.addSession(session, placement);
      this.changed();
      return { session, launched: Promise.resolve() };
    }
    if (this.spare.snapshot.state === 'ready' && this.spare.snapshot.installation?.root === location
      && (!provider || this.spare.optionsSource?.control.config.observedAgentId === provider)) {
      const session = this.promoteSpare(token, placement);
      return { session, launched: Promise.resolve(), promoted: true };
    }
    return this.createSession({ location, token, placement });
  }
  promoteSpare(token?: symbol, placement?: AllocationRequest['placement']) {
    if (this.disposed) throw new HubError(msg('spare.closed'));
    const installationRoot = this.spare.snapshot.installation?.root;
    if (!installationRoot) throw new HubError(msg('spare.verify'));
    const session = this.spare.take();
    session.setTheme(this.terminalTheme);
    if (token && !session.reserve(token)) throw new HubError(msg('runtime.session.reservationFailed'));
    const order = ++this.order;
    const tab = { id: crypto.randomUUID(), createdOrder: order, name: `Runner ${order}`,
      installationRoot, launchOnOpen: true };
    session.promote(tab, this.changed);
    this.addSession(session, placement);
    this.lifecycle({ operation: 'spare-promoted', runner: tab.name });
    this.changed();
    this.spare.replenish();
    return session;
  }
  private async configureNewMode(session: RunnerSession, launched: Promise<void>, mode: RunMode, pickRoot?: PickRunRoot) {
    const id = session.view.id;
    const { control } = session;
    const current = () => this.get(id) === session && !session.view.closing && !control.tabClosing;
    let failure: ModeAssignmentFailure | undefined;
    try {
      failure = await this.applyRequestedMode(session, launched, mode, current, pickRoot);
    } catch {
      failure = { status: 'failed' };
    } finally {
      if (current()) {
        if (!failure) this.navigation.confirmMode(id, control.work, mode);
        session.modeAssignment = failure ? { mode, state: 'unresolved', failure } : undefined;
      }
      if (session.view.id === id) control.assignmentLocked = false;
      if (current()) this.changed();
    }
  }
  private async applyRequestedMode(session: RunnerSession, launched: Promise<void>, mode: RunMode,
    current: () => boolean, pickRoot?: PickRunRoot): Promise<ModeAssignmentFailure | undefined> {
    const { control } = session;
    await launched;
    if (!current() || session.view.status !== 'running') return { status: 'unavailable' };
    const observation = await control.when(() => control.observationFresh ? control.snapshot.observation : undefined,
      controlTiming.connectMs);
    if (!current() || !observation) return { status: 'unavailable' };
    if (observation.run_mode === mode) return;
    if (!this.supportsMode(session, mode)) return { status: 'unsupported' };
    control.assignmentLocked = false;
    if (!this.canChangeMode(session, mode)) return { status: 'unavailable' };
    let root: string | undefined;
    if (isDirectRunMode(mode)) {
      if (!pickRoot) return { status: 'unavailable' };
      const nativeId = control.sessionId;
      const location = observation.context_location;
      control.assignmentLocked = true;
      root = await pickRoot(session.view, mode, location?.kind === 'direct_root' ? location.path : '');
      if (!current() || nativeId !== control.sessionId) return { status: 'unavailable' };
      if (!root?.trim()) return { status: 'cancelled' };
      control.assignmentLocked = false;
      if (!this.canChangeMode(session, mode)) return { status: 'unavailable' };
    }
    return session.quick.assignMode(mode, root);
  }
  intentionalShutdown() {
    if (this.disposed) return;
    for (const session of this.sessions.values()) {
      session.control.tabClosing = true;
      session.control.recovery.close();
    }
    if (this.restored) this.workspace.save([...this.sessions.values()].map(session => session.tab), this.navigation.snapshot);
  }
  dispose() {
    if (this.disposal) return this.disposal;
    this.intentionalShutdown();
    this.disposed = true;
    this.listeners.forEach(listener => listener());
    this.restarts.dispose();
    this.entry.attachments.dispose();
    this.disposal = Promise.all([this.spare.dispose(), ...[...this.sessions.values(),
      ...[...this.retired.values()].map(item => item.session)].map(session => session.dispose())]);
    this.sessions.clear();
    this.retired.clear();
    this.selections.clear();
    this.listeners.clear();
    this.lifecycleListeners.clear();
    return this.disposal;
  }
}
