import { errorText, HubError, msg } from './i18n';
import type { RunnerControl, RunnerObservation } from './runnerControl';
import { isRunnerCommand, isWorkDeliveryCommand } from './RunnerCommands';
import { RunnerReferenceSelection } from './referenceSelection';
import { copy, same } from './runnerConfigContract';
import { foregroundInteraction, type RunnerInput } from './runnerInput';
import { InstructionHistory } from './instructionHistory';
import type { RunnerProcess } from './RunnerProcess';
import type { RunnerConfigRestoration } from './RunnerConfigRestoration';
import type { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { RunnerView } from './model';
import { FailedSubmissionDrafts, presentSubmission, retainsRejectedDraft, SubmissionQueue, submitInstruction, submissionOutcome,
  type SubmissionReceipt } from './runnerSubmission';

function submissionDestination({ run_mode, target, context_location }: RunnerObservation) {
  return { run_mode, target, root: context_location?.kind === 'direct_root' ? context_location.path : undefined };
}
type SubmissionDestination = ReturnType<typeof submissionDestination>;

type SubmissionView = Pick<RunnerView, 'status' | 'closing' | 'draft' | 'submitting' | 'detail' | 'name'>;

type SubmissionHost = {
  read(): { view: SubmissionView; disposed: boolean; connected: boolean; presentationTransferred: boolean };
  patch(change: Partial<Pick<SubmissionView, 'draft' | 'submitting' | 'detail'>>): void;
  changed(): void;
};

export class RunnerTabSubmission {
  readonly instructionHistory = new InstructionHistory();
  readonly failedDrafts = new FailedSubmissionDrafts();
  composerCompact = false;
  private readonly submissions = new SubmissionQueue();
  private workSubmissionsPending = 0;
  private readonly receipts = new Map<SubmissionReceipt, { selection?: RunnerReferenceSelection;
    restore: (staged?: boolean, retainText?: boolean) => void; detail: RunnerView['detail'] }>();
  private draftRevision = 0;

  constructor(private readonly control: RunnerControl,
    private readonly references: RunnerReferenceSelection,
    private readonly input: Pick<RunnerInput, 'submitForeground'>,
    private readonly presentation: Pick<RunnerTerminalPresentation, 'logViewport' | 'notifications'>,
    private readonly process: Pick<RunnerProcess, 'exited'>,
    private readonly startupSelections: Pick<RunnerConfigRestoration, 'finish'>,
    private readonly host: SubmissionHost) {}

  get hasPendingWork() { return this.workSubmissionsPending > 0; }
  get canCompose() {
    const { disposed, view: { closing, status } } = this.host.read();
    return !disposed && !closing && (status === 'starting' || status === 'running');
  }
  get uncertain() {
    return this.control.commands.unresolved || this.control.brief.blocked || this.control.typedRun.uncertain
      || this.control.attachments.locked;
  }
  get foregroundInteraction() {
    return foregroundInteraction(this.control, this.references);
  }
  private update(change: Parameters<SubmissionHost['patch']>[0]) {
    this.host.patch(change);
    this.host.changed();
  }

  setDraft(draft: string) {
    const state = this.host.read();
    if (state.disposed) return;
    if (state.view.draft !== draft) this.draftRevision++;
    this.composerCompact = false;
    this.update({ draft });
  }
  restoreFailedDraft() {
    const { disposed, view } = this.host.read();
    if (view.draft || view.closing || disposed) return;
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
    this.host.patch({ draft: '' });
  }
  presentSubmission(receipt: SubmissionReceipt) {
    const { disposed, presentationTransferred, view } = this.host.read();
    if (!disposed && !presentationTransferred)
      presentSubmission(this.presentation.notifications, this.control, receipt, view.name);
  }

  private submissionBlocked(reason: unknown) {
    const { disposed, view } = this.host.read();
    if (!disposed && !this.process.exited && !view.closing && view.status !== 'failed') {
      const detail = msg('lifecycle.submissionBlocked', { reason: errorText(reason) });
      this.presentation.notifications.publish({}, { text: detail });
      this.update({ detail });
    }
  }
  respondToTabTask(text: string) {
    if (!this.canCompose || !this.control.taskTabActionPending || !this.foregroundInteraction) return;
    try {
      this.input.submitForeground(text);
      this.presentation.logViewport.jumpToLatest();
    } catch (reason) { this.submissionBlocked(reason); }
  }
  observe() {
    for (const [receipt, submission] of this.receipts) {
      const { selection, restore } = submission;
      const { state, detail } = this.submissionResult(receipt);
      this.presentSubmission(receipt);
      if (state === 'pending' || state === 'unknown') {
        if (state === 'unknown' && this.host.read().view.detail === submission.detail && !same(detail, submission.detail)) {
          submission.detail = detail;
          this.host.patch({ detail });
        }
        continue;
      }
      this.receipts.delete(receipt);
      this.host.patch({ detail });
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
      if (this.host.read().view.status === 'running' && control.sessionId && control.snapshot.state === 'ready'
        && (!instruction || !control.assignmentLocked)) return true;
    });
    if (ready) return;
    throw new HubError(control.snapshot.detail || msg('runtime.session.inputUnavailable'));
  }

  async submit(briefRun = false) {
    const text = this.host.read().view.draft ?? '';
    if (!this.canCompose) { this.submissionBlocked(new HubError(msg('runtime.session.inputUnavailable'))); return; }
    const foreground = this.foregroundInteraction;
    if (!briefRun && (foreground || !text)) {
      try {
        this.input.submitForeground(text);
        this.presentation.logViewport.jumpToLatest();
        if (text) this.clearSubmittedDraft(text);
        this.host.changed();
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
    const duringStartup = !this.host.read().connected;
    this.startupSelections.finish();
    let selection: RunnerReferenceSelection | undefined;
    try {
      if (!command) selection = !briefRun && this.deliversFollowup(observation)
        ? new RunnerReferenceSelection(this.control.attachments, () => {}) : this.references.takeDraft();
    } catch (reason) {
      this.submissionBlocked(reason);
      return;
    }
    this.presentation.logViewport.jumpToLatest();
    this.clearSubmittedDraft(text);
    const revision = this.draftRevision;
    const restore = (staged = false, retainText = false) => {
      const { disposed, view } = this.host.read();
      if (disposed || view.closing || this.control.tabClosing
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
      receipt = await control.commands.submitCommand(text);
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
    this.observe();
    this.host.changed();
  }

  private submissionResult(receipt: SubmissionReceipt) {
    const { state, detail } = submissionOutcome(this.control, receipt, this.host.read().view.name);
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

  dispose() {
    for (const { selection } of this.receipts.values()) selection?.dispose();
    this.receipts.clear();
    this.failedDrafts.dispose();
  }
}
