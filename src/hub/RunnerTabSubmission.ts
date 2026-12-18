import { PendingInputs } from './pendingInputs';
import { errorText, HubError, msg } from './i18n';
import type { RunnerControl } from './runnerControl';
import { controlTiming } from './runnerControlTransport';
import { exactRunArgument, isRunnerCommand, isWorkDeliveryCommand, runnerCommandName } from './RunnerCommands';
import { instructionRoute, RouteError, submissionDestination, verifyRoute, type InstructionRoute } from './instructionRoute';
import { isInputDelivery } from './runnerWork';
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

import { isDesignMode, selectedArt } from './runnerRunContract';

type SubmissionDestination = ReturnType<typeof submissionDestination>;

type SubmissionView = Pick<RunnerView, 'status' | 'closing' | 'draft' | 'submitting' | 'detail' | 'name'>;

type SubmissionHost = {
  checkpoint(): Promise<void>;
  delivery(instruction: boolean): 'available' | 'pending' | 'blocked' | 'unavailable';
  read(): { view: SubmissionView; disposed: boolean; connected: boolean; presentationTransferred: boolean };
  patch(change: Partial<Pick<SubmissionView, 'draft' | 'submitting' | 'detail'>>): void;
  changed(): void;
};


export class RunnerTabSubmission {
  readonly inputs = new PendingInputs();
  readonly instructionHistory = new InstructionHistory();
  readonly failedDrafts = new FailedSubmissionDrafts();
  composerCompact = false;
  private readonly submissions = new SubmissionQueue();
  private workSubmissionsPending = 0;
  private executingProduct = false;
  private readonly receipts = new Map<SubmissionReceipt, { input: ReturnType<PendingInputs['begin']>; selection?: RunnerReferenceSelection;
    inline?: boolean; restore: (staged?: boolean, retainText?: boolean, receipt?: SubmissionReceipt) => void; detail: RunnerView['detail'] }>();
  private draftRevision = 0;
  private latestTicket?: string;

  constructor(private readonly control: RunnerControl,
    private readonly references: RunnerReferenceSelection,
    private readonly input: Pick<RunnerInput, 'submitForeground'>,
    private readonly presentation: Pick<RunnerTerminalPresentation, 'pages' | 'logViewport' | 'notifications'>,
    private readonly process: Pick<RunnerProcess, 'exited'>,
    private readonly startupSelections: Pick<RunnerConfigRestoration, 'finish'>,
    private readonly host: SubmissionHost) {}

  get hasPendingWork() { return this.workSubmissionsPending > 0; }
  get progress() {
    if (this.hasPendingWork) return msg('runtime.session.deliveryPending');
    for (const receipt of this.receipts.keys()) {
      if (!('notSent' in receipt) || receipt.uncertain) continue;
      return msg(receipt.work?.admission === 'admitted' && !isInputDelivery(receipt.work)
        ? 'runtime.session.preparingWork' : 'runtime.session.deliveryPending');
    }
  }
  get canCompose() {
    const { disposed, view: { closing, status } } = this.host.read();
    return !disposed && !closing && (status === 'starting' || status === 'running');
  }
  get uncertain() {
    return this.inputs.uncertain || this.control.commands.unresolved || this.control.brief.blocked || this.control.typedRun.uncertain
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

  private submissionBlocked(reason: unknown, input?: ReturnType<PendingInputs['begin']>) {
    const { disposed, view } = this.host.read();
    if (!disposed && !this.process.exited && !view.closing && view.status !== 'failed') {
      const detail = msg('lifecycle.submissionBlocked', { reason: errorText(reason) });
      this.presentation.notifications.publish(input ?? {}, { text: detail });
      if (!input) this.latestTicket = undefined;
      if (input?.ticket === this.latestTicket) this.update({ detail });
      else this.host.changed();
    }
  }
  respondForeground(text: string) {
    if (!this.canCompose || !this.foregroundInteraction) return;
    try {
      this.input.submitForeground(text);
      this.presentation.pages.follow();
      return true;
    } catch (reason) { this.submissionBlocked(reason); }
  }
  observe() {
    if (this.inputs.uncertain) {
      this.inputs.reconcile(this.failedDrafts, this.references, () => this.control);
      if (this.inputs.uncertain) this.presentation.notifications.publish(this.inputs,
        { text: msg('lifecycle.submissionUnverified'), tone: 'warning' }, true);
      else this.presentation.notifications.remove(this.inputs);
    }
    for (const [receipt, submission] of this.receipts) {
      const { selection, restore } = submission;
      const { state, detail } = submissionOutcome(this.control, receipt, this.host.read().view.name);
      this.presentSubmission(receipt);
      if (state === 'pending' || state === 'unknown') {
        if (this.latestTicket === submission.input.ticket && this.host.read().view.detail === submission.detail
          && !same(detail, submission.detail)) {
          submission.detail = detail;
          this.host.patch({ detail });
        }
        continue;
      }
      if (this.control.typedRun.holdsDesign(submission.input.ticket)) continue;
      this.inputs.finish(submission.input);
      this.receipts.delete(receipt);
      if (this.latestTicket === submission.input.ticket) this.host.patch({ detail });
      const run = submission.inline && 'design' in receipt && receipt.design?.ticket === submission.input.ticket
        && !receipt.design.retired && this.control.typedRun.designRun;
      const refused = run && run.initiation_status === 'not_started' && !run.user_input_required && !run.outcome_unknown;
      selection?.finishSubmission(state === 'delivered' && !refused);
      if (refused || state === 'rejected' || state === 'not-sent') restore('brief' in receipt && receipt.staged,
        !!submission.inline || state === 'not-sent' || retainsRejectedDraft(receipt), receipt);
      else selection?.dispose();
    }
  }

  private async deliveryReady(instruction: boolean) {
    const { control } = this;
    const ready = await control.when(() => {
      const state = this.host.delivery(instruction);
      if (state !== 'pending') return state === 'available';
    });
    if (ready) return;
    throw new HubError(control.snapshot.detail || msg('runtime.session.inputUnavailable'));
  }

  async submit(briefRun = false) {
    const text = this.host.read().view.draft ?? '';
    if (!this.canCompose) { this.submissionBlocked(new HubError(msg('runtime.session.inputUnavailable'))); return; }
    const foreground = this.foregroundInteraction;
    if (!foreground && this.executingProduct) return;
    if (!briefRun && !foreground && !text && this.references.hasUncertainMutation) {
      this.submissionBlocked(new HubError(msg('runtime.references.unresolved')));
      return;
    }
    if (!foreground && !text && (this.control.typedRun.pending || this.uncertain
      || this.control.snapshot.state === 'disconnected')) return;
    if (!briefRun && (foreground || !text)) {
      try {
        this.input.submitForeground(text);
        this.presentation.pages.follow();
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
    const productRun = briefRun && isDesignMode(this.control.snapshot.observation?.run_mode);
    if (productRun && (!text.trim() || !this.control.authenticatedConnection || this.hasPendingWork
      || !this.control.commands.productReady || !this.control.commands.canRunTyped)) return;
    const { observation, presentationGeneration, features } = this.control.snapshot;
    if (!command && this.control.snapshot.state === 'ready'
      && (!observation || this.host.read().connected && !this.control.observationFresh)) {
      this.submissionBlocked(new HubError(msg('runtime.control.freshUnavailable')));
      return;
    }
    const error = command && this.control.commands.artCommandError(text);
    if (error) {
      this.submissionBlocked(new HubError(error));
      return;
    }
    if (!command && (observation?.run_mode === 'design-run' && !observation.design_run?.domain
      || observation?.run_mode === 'art-run' && !selectedArt(observation)?.operation)) {
      this.submissionBlocked(new HubError(msg(observation.run_mode === 'art-run' ? 'quick.artDraft' : 'quick.designDraft')));
      return;
    }
    if (isDesignMode(observation?.run_mode) && isWorkDeliveryCommand(text)
      && (this.hasPendingWork || this.control.commands.designCommandPending || this.control.commands.designWorkPending
        || runnerCommandName(text) !== '/resume' && (this.control.typedRun.designBlocked || this.control.commands.workUnresolved))) {
      const { typedRun, commands } = this.control;
      if (runnerCommandName(text) === '/run' && typedRun.designBlocked) void typedRun.checkDesign();
      this.submissionBlocked(new HubError(typedRun.designDiagnostic || commands.diagnostic || msg(observation?.run_mode === 'art-run' ? 'quick.artPending' : 'quick.registering')));
      return;
    }
    const captured = command ? undefined : instructionRoute(this.control);
    const destination = observation && (!command && !captured || command && isDesignMode(observation.run_mode))
      ? copy(submissionDestination(observation)) : undefined;
    const generation = features?.generation || undefined;
    const connection = this.control.authenticatedConnection;
    const startup = !this.host.read().connected;
    if (!command && (!startup || captured)) {
      try { verifyRoute(captured); }
      catch (reason) { this.submissionBlocked(reason); return; }
    }
    this.startupSelections.finish();
    let selection: RunnerReferenceSelection | undefined;
    try {
      if (!command) selection = !briefRun && captured?.followup
        ? new RunnerReferenceSelection(this.control.attachments, () => {}) : this.references.takeDraft();
    } catch (reason) {
      this.submissionBlocked(reason);
      return;
    }
    this.presentation.pages.follow();
    const input = this.inputs.begin(text, selection);
    this.latestTicket = input.ticket;
    this.clearSubmittedDraft(text);
    const revision = this.draftRevision;
    const restore = (staged = false, retainText = false, receipt?: SubmissionReceipt) => {
      const { disposed, view } = this.host.read();
      if (disposed || view.closing || this.control.tabClosing || !selection && !retainText) {
        selection?.dispose();
        return;
      }
      if (!retainText && !staged && this.references.available
        && this.draftRevision === revision && !this.references.hasDraft) {
        if (selection) {
          this.references.takeFrom(selection);
          this.failedDrafts.retain(text);
        }
        selection?.dispose();
      } else this.failedDrafts.retain(text, selection, this.references, receipt);
    };
    const deliversWork = !command || isWorkDeliveryCommand(text);
    if (productRun) this.executingProduct = true;
    if (deliversWork) this.workSubmissionsPending++;
    const deliver = async () => {
      let checkpointing = false;
      try {
        await this.deliveryReady(!command);
        if (connection && !same(connection, this.control.authenticatedConnection)
          || generation !== undefined && generation !== this.control.snapshot.features?.generation
          || presentationGeneration && presentationGeneration !== this.control.snapshot.presentationGeneration
          || this.foregroundInteraction)
          throw new HubError(msg('runtime.session.ownershipChanged'));
        input.connection = this.control.authenticatedConnection;
        if (productRun || command && runnerCommandName(text) === '/run')
          input.designBinding = this.control.typedRun.currentDesignBinding;
        checkpointing = true;
        await this.host.checkpoint();
        checkpointing = false;
        if (this.host.delivery(!command) !== 'available' || !same(input.connection, this.control.authenticatedConnection))
          throw new HubError(msg('runtime.session.ownershipChanged'));
        await this.deliverSubmission(text, briefRun, destination, captured, selection, restore, input);
      } catch (reason) {
        selection?.finishSubmission(false);
        this.inputs.finish(input);
        restore(false, checkpointing || startup || reason instanceof RouteError);
        this.submissionBlocked(reason, input);
      }
    };
    const submitted = command ? deliver() : this.submissions.enqueue(deliver);
    this.update({ submitting: true });
    try { await submitted; }
    finally {
      if (productRun) this.executingProduct = false;
      if (deliversWork) this.workSubmissionsPending--;
      this.update({ submitting: this.submissions.pending });
    }
  }

  private async deliverSubmission(text: string, brief: boolean,
    destination: SubmissionDestination | undefined, captured: InstructionRoute | undefined,
    selection: RunnerReferenceSelection | undefined,
    restore: (staged?: boolean, retainText?: boolean, receipt?: SubmissionReceipt) => void, input: ReturnType<PendingInputs['begin']>) {
    const { control } = this;
    let receipt: SubmissionReceipt;
    if (!selection) {
      const latest = control.snapshot.observation;
      if (destination && (!latest || !same(destination, submissionDestination(latest))))
        throw new HubError(msg('runtime.session.ownershipChanged'));
      if (latest?.run_mode === 'issue-run' && runnerCommandName(text) === '/run'
        && (control.brief.blocked || control.typedRun.deliveryBlocked))
        throw new HubError(msg('runtime.control.finishPending'));
      receipt = await control.commands.submitCommand(text, input.ticket);
    } else {
      const context = verifyRoute(instructionRoute(control), captured);
      if (!captured && (context.followup || context.owner || context.response != null)
        || destination && !same(destination, context.destination))
        throw new HubError(msg('runtime.session.ownershipChanged'));
      const prepare = brief || !context.followup;
      const product = brief && isDesignMode(context.destination.run_mode);
      const binding = input.designBinding;
      const verify = () => {
        if (this.host.delivery(true) !== 'available' || !input.connection
          || !same(input.connection, control.authenticatedConnection))
          throw new HubError(msg('runtime.session.ownershipChanged'));
        verifyRoute(instructionRoute(control), context);
        if (this.references.hasUncertainMutation)
          throw new HubError(msg('runtime.references.unresolved'));
        if (product && (!control.commands.productReady || !control.commands.canRunTyped
          || binding !== control.typedRun.currentDesignBinding
          || control.tabCommand('/run', undefined, selection.preparationLease).state !== 'available'))
          throw new HubError(msg('runtime.control.finishPending'));
      };
      if (product) {
        verify();
        await selection.preflight(false, verify);
        selection.assertReadyForDelivery();
        verify();
        // Design accepts confirmation references inline. Art only binds references during discussion.
        const discussion = !exactRunArgument(text)
          || context.destination.run_mode === 'art-run' && selection.ownsPendingReferences;
        if (discussion) {
          input.designBinding = undefined;
          await this.host.checkpoint();
          verify();
          const attempt = await control.work.submit(text, selection.deliveryLease, input.ticket);
          receipt = attempt;
          if (!selection.ownsPendingReferences) selection.finishSubmission(false);
          if (await this.discussionSucceeded(attempt, context, input)) {
            selection.finishSubmission(true);
            selection.dispose();
            this.inputs.finish(input);
            return this.runAfterDiscussion(context, input);
          }
        } else {
          receipt = await control.commands.runTyped(text, input.ticket);
          if (!selection.ownsPendingReferences) selection.finishSubmission(false);
        }
      } else receipt = await submitInstruction(control, text, brief, selection, prepare, verify, undefined, input.ticket);
    }
    const { detail } = submissionOutcome(this.control, receipt, this.host.read().view.name);
    this.receipts.set(receipt, { input, selection, restore, detail, inline: brief && !!input.designBinding });
    if (this.latestTicket === input.ticket) this.update({ detail });
    this.observe();
    this.host.changed();
  }

  private async discussionSucceeded(attempt: import('./runnerWork').WorkAttempt,
    context: InstructionRoute, input: ReturnType<PendingInputs['begin']>) {
    const { control } = this;
    const success = await control.when(() => {
      const work = attempt.work;
      if (!this.canCompose || this.foregroundInteraction || !same(input.connection, control.authenticatedConnection)
        || attempt.notSent || attempt.uncertain || !work || work.run_mode !== context.destination.run_mode
        || work.origin !== 'api' || work.submission_request_id !== attempt.submissionId
        || attempt.submission?.state !== 'accepted' || attempt.submission.phase !== 'completed'
        || work.admission === 'rejected' || control.snapshot.deliveryIncomplete) return false;
      if (control.observationFresh && !same(context.destination, instructionRoute(control)?.destination)) return false;
      if (!work.terminal) return work.outcome === 'pending' && work.state !== 'unknown' ? undefined : false;
      return work.admission === 'admitted' && work.work_id?.kind === 'subagent_turn'
        && work.work_id.role_id === 'design_advisor' && work.started_event_id > 0
        && work.state === 'succeeded' && work.outcome === 'succeeded';
    }, controlTiming.completionMs);
    if (!success && this.canCompose) this.submissionBlocked(new HubError(msg('runtime.session.discussionUnconfirmed')));
    return success;
  }

  private async runAfterDiscussion(context: InstructionRoute, delivered: ReturnType<PendingInputs['begin']>) {
    const { control } = this;
    this.presentation.notifications.publish(delivered, { text: msg('runtime.session.discussionDelivered') });
    const input = this.inputs.begin('');
    input.connection = delivered.connection;
    input.designBinding = control.typedRun.currentDesignBinding;
    try {
      await this.host.checkpoint();
      verifyRoute(instructionRoute(control), context);
      if (!this.canCompose || this.host.delivery(true) !== 'available' || !input.connection
        || !same(input.connection, control.authenticatedConnection) || !control.commands.productReady
        || control.work.hasUnresolvedAttempts || control.tabCommand('/run').state !== 'available')
        throw new HubError(msg('runtime.session.ownershipChanged'));
      const receipt = await control.commands.runTyped('', input.ticket);
      this.receipts.set(receipt, { input, restore: () => {}, detail: undefined });
      this.observe();
    } catch (reason) {
      this.inputs.finish(input);
      this.submissionBlocked(reason);
    }
  }

  dispose() {
    for (const { selection } of this.receipts.values()) selection?.dispose();
    this.receipts.clear();
    this.failedDrafts.dispose();
  }
}
