import { PendingInputs } from './pendingInputs';
import { errorText, HubError, msg } from './i18n';
import type { RunnerControl } from './runnerControl';
import { controlTiming } from './runnerControlTransport';
import { exactRunArgument, submissionIntent } from './instructionInput';
import { instructionRoute, submissionDestination, usesDraftReferences, verifyDestination, verifyFreshInput, verifyTarget, verifyRoute, type InstructionRoute } from './instructionRoute';
import { explicitReferences, isWork, type WorkAttempt } from './runnerWork';
import { PublishedReferenceError } from './RunnerAttachments';
import { RunnerReferenceSelection } from './referenceSelection';
import { copy, record, same } from './runnerConfigContract';
import { foregroundInteraction, type RunnerInput } from './runnerInput';
import { InstructionHistory } from './instructionHistory';
import type { RunnerProcess } from './RunnerProcess';
import type { RunnerConfigRestoration } from './RunnerConfigRestoration';
import type { RunnerTerminalPresentation } from './RunnerTerminalPresentation';
import type { RunnerView } from './model';
import { awaitingAdmission, deliveryReady, verifyConnection, presentSubmission, SubmissionQueue, submitInstruction,
  submissionOutcome, takeSubmissionDraft, withPreparedReferences, type SubmissionReceipt } from './runnerSubmission';

import { isDesignMode, productCheckpoint } from './runnerRunContract';

type SubmissionDestination = ReturnType<typeof submissionDestination>;

type SubmissionView = Pick<RunnerView, 'status' | 'closing' | 'draft' | 'submitting' | 'detail' | 'name'>;

type SubmissionHost = {
  fitBeforeInstruction(): Promise<void>;
  checkpoint(): Promise<void>;
  delivery(instruction: boolean): 'available' | 'pending' | 'blocked' | 'unavailable';
  read(): { view: SubmissionView; disposed: boolean; connected: boolean; presentationTransferred: boolean };
  patch(change: Partial<Pick<SubmissionView, 'draft' | 'submitting' | 'detail'>>): void;
  changed(): void;
};


export class RunnerTabSubmission {
  readonly inputs = new PendingInputs();
  instructionHistory = new InstructionHistory();
  private draftKey = '';
  private readonly parked = new Map<string, { references: RunnerReferenceSelection; draft: string;
    history: InstructionHistory }>();

  syncDraft() {
    if (!this.control.observationFresh) return;
    const key = this.control.attachments.draftKey;
    if (key === this.draftKey) return;
    this.parked.set(this.draftKey, { references: this.references, draft: this.host.read().view.draft ?? '',
      history: this.instructionHistory });
    const next = this.parked.get(key);
    this.parked.delete(key);
    this.draftKey = key;
    this.references = next?.references ?? this.references.fork();
    this.instructionHistory = next?.history ?? new InstructionHistory();
    this.draftRevision++;
    this.host.patch({ draft: next?.draft ?? '' });
    this.restoreFailed();
  }
  composerCompact = false;
  private readonly submissions = new SubmissionQueue();
  private workSubmissionsPending = 0;
  private executingProduct: boolean | WorkAttempt = false;
  private readonly receipts = new Map<SubmissionReceipt, { input: ReturnType<PendingInputs['begin']>; selection?: RunnerReferenceSelection;
    detail: RunnerView['detail']; restoreText?: boolean }>();
  private readonly origins = new WeakMap<RunnerReferenceSelection, RunnerReferenceSelection>();
  private draftRevision = 0;
  private latestTicket?: string;

  constructor(private readonly control: RunnerControl,
    public references: RunnerReferenceSelection,
    private readonly input: Pick<RunnerInput, 'submitForeground'>,
    private readonly presentation: Pick<RunnerTerminalPresentation, 'pages' | 'logViewport' | 'notifications'>,
    private readonly process: Pick<RunnerProcess, 'exited'>,
    private readonly startupSelections: Pick<RunnerConfigRestoration, 'finish'>,
    private readonly host: SubmissionHost) {}

  checkpointDrafts() {
    return { key: this.draftKey, parked: Array.from(this.parked, ([key, item]) =>
      ({ key, draft: item.draft, references: item.references.checkpoint() })) };
  }
  restoreDraft(key: string, draft: string, items: ReturnType<RunnerReferenceSelection['checkpoint']>) {
    if (key === this.draftKey) {
      this.references.restore(items);
      this.setDraft(draft);
    } else {
      const references = this.parked.get(key)?.references ?? this.references.fork();
      references.restore(items);
      this.parked.set(key, { references, draft, history: new InstructionHistory() });
    }
  }
  disposeDrafts() {
    this.references.dispose();
    for (const { references } of this.parked.values()) references.dispose();
    this.parked.clear();
  }
  get hasPendingWork() { return this.workSubmissionsPending > 0; }
  get progress() {
    const discussion = typeof this.executingProduct === 'object' && this.executingProduct;
    if (this.hasPendingWork && (!discussion || awaitingAdmission(discussion)))
      return msg('runtime.session.deliveryPending');
    for (const receipt of this.receipts.keys()) {
      if (awaitingAdmission(receipt)) return msg('runtime.session.deliveryPending');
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
  private clearSubmittedDraft(text: string) {
    this.instructionHistory.recordSubmission(text);
    this.composerCompact = true;
    this.draftRevision++;
    this.host.patch({ draft: '' });
  }
  presentSubmission(receipt: SubmissionReceipt) {
    const { disposed, presentationTransferred, view } = this.host.read();
    if (!disposed && !presentationTransferred)
      presentSubmission(this.presentation.notifications, this.control, receipt, view.name);
  }

  private readonly blocked = new Map<string, { resolved: () => boolean }>();

  private unavailable(operation: string, reason: HubError, resolved: () => boolean) {
    const condition = this.blocked.get(operation) ?? { resolved };
    this.blocked.set(operation, condition);
    this.presentation.notifications.publish(condition,
      { tone: 'warning', text: msg('lifecycle.submissionBlocked', { reason: reason.text }) }, true);
    this.host.changed();
  }

  private submissionBlocked(reason: unknown, input?: ReturnType<PendingInputs['begin']>) {
    const { disposed, view } = this.host.read();
    if (!disposed && !this.process.exited && !view.closing && view.status !== 'failed') {
      const detail = msg('lifecycle.submissionBlocked', { reason: errorText(reason) });
      this.presentation.notifications.publish(input ?? {}, { tone: 'error', text: detail });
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
    for (const [key, condition] of this.blocked) {
      if (!condition.resolved()) continue;
      this.presentation.notifications.remove(condition);
      this.blocked.delete(key);
    }
    if (this.inputs.uncertain) {
      this.inputs.reconcile(() => this.control, ({ key, text, references }) => {
        const origin = key === this.draftKey ? this.references : this.parked.get(key)?.references;
        if (!origin) { this.restoreDraft(key, text, references); return; }
        const selection = origin.fork();
        selection.restore(references);
        origin.recover(text, selection);
        if (origin === this.references) this.restoreFailed();
      });
      if (this.inputs.uncertain) this.presentation.notifications.publish(this.inputs,
        { text: msg('lifecycle.submissionUnverified'), tone: 'warning' }, true);
      else this.presentation.notifications.remove(this.inputs);
    }
    for (const [receipt, submission] of this.receipts) {
      const { selection } = submission;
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
      if (this.latestTicket === submission.input.ticket && (state === 'not-sent' || state === 'rejected'))
        this.presentation.pages.cancelStartFollow();
      if ('notSent' in receipt && receipt.work?.code === 'SCOPED_DESTINATION_CHANGED')
        void this.control.fresh().catch(reason => this.submissionBlocked(reason));
      if (selection && 'notSent' in receipt && receipt.instruction && (selection.hasDraft || submission.restoreText)
        && (state === 'not-sent' || state === 'rejected')) {
        selection.finishSubmission();
        this.recover(receipt.instruction, selection);
        if (this.latestTicket === submission.input.ticket) this.host.patch({ detail });
        continue;
      }
      if (this.latestTicket === submission.input.ticket) this.host.patch({ detail });
      selection?.finishSubmission();
      selection?.dispose();
    }
  }

  recover(text: string, selection: RunnerReferenceSelection) {
    // Assigned Single Entry drafts always belong to the caller.
    const origin = this.origins.get(selection) ?? this.parked.get('')?.references ?? this.references;
    origin.recover(text, selection);
    if (origin === this.references) this.restoreFailed();
  }

  private restoreFailed() {
    if (this.host.read().view.draft) return;
    const text = this.references.restoreFailed();
    if (text !== undefined) this.setDraft(text);
  }

  async submit(briefRun: boolean, foreground: boolean) {
    const intent = submissionIntent(this.host.read().view.draft ?? '', briefRun);
    const { text, command, name, workCommand } = intent;
    const empty = intent.kind === 'empty';
    if (!foreground && (briefRun && this.control.attachments.scope
      || this.draftKey !== this.control.attachments.draftKey)) {
      this.submissionBlocked(new HubError(msg('work.scopeUnavailable')));
      return;
    }
    if (!this.canCompose) { this.submissionBlocked(new HubError(msg('runtime.session.inputUnavailable'))); return; }
    const mode = this.control.snapshot.observation?.run_mode;
    if (!foreground && mode === 'language-run') {
      if (this.control.language.confirming || briefRun || empty || intent.kind === 'whitespace') return;
      if (!command && !this.control.language.canConsult) return 'product' as const;
    }
    if (!foreground && !command && !empty && isDesignMode(mode) && this.control.observationFresh
      && this.control.snapshot.observation?.execution.work_disposition !== 'dialogue_input'
      && !this.control.commands.productReady) {
      return 'design' as const;
    }
    if (!briefRun && !foreground && empty && this.references.hasUncertainMutation) {
      this.unavailable('references', new HubError(msg('runtime.references.unresolved')),
        () => !this.references.hasUncertainMutation);
      return;
    }
    if (!foreground && empty && (this.executingProduct || this.control.typedRun.pending || this.uncertain
      || this.control.snapshot.state === 'disconnected')) return;
    if (!briefRun && (foreground || empty)) {
      try {
        this.input.submitForeground(text);
        this.presentation.pages.follow();
        if (!empty) this.clearSubmittedDraft(text);
        this.host.changed();
      } catch (reason) { this.submissionBlocked(reason); }
      return;
    }
    if (this.control.snapshot.state === 'disconnected') {
      this.unavailable('connection', new HubError(this.control.snapshot.detail || msg('runtime.control.unavailable')),
        () => this.control.snapshot.state !== 'disconnected');
      return;
    }
    if (briefRun && empty) return;
    const productRun = briefRun && isDesignMode(this.control.snapshot.observation?.run_mode);
    if (productRun && (intent.kind === 'whitespace' || this.hasPendingWork)) return;
    const { observation } = this.control.snapshot;
    if (!command && this.host.read().connected && this.control.snapshot.state === 'ready'
      && (!observation || !this.control.observationFresh)) {
      this.unavailable('observation', new HubError(this.control.observationDiagnostic || msg('runtime.control.freshUnavailable')),
        () => this.control.observationFresh || this.control.snapshot.state === 'disconnected');
      return;
    }
    const error = command && this.control.commands.artCommandError(text);
    if (error) {
      this.submissionBlocked(new HubError(error));
      return;
    }
    if (isDesignMode(observation?.run_mode) && workCommand
      && (this.hasPendingWork || this.control.commands.designCommandPending || this.control.commands.designWorkPending
        || name !== '/resume' && (this.control.typedRun.designBlocked || this.control.commands.workUnresolved))) {
      const { typedRun, commands } = this.control;
      if (name === '/run' && typedRun.designBlocked) void typedRun.checkDesign();
      this.submissionBlocked(new HubError(typedRun.designDiagnostic || commands.diagnostic || msg(observation?.run_mode === 'art-run' ? 'quick.artPending' : 'quick.registering')));
      return;
    }
    const captured = command ? undefined : instructionRoute(this.control);
    const destination = observation && (!command && !captured || command)
      ? copy(submissionDestination(observation)) : undefined;
    const connection = this.control.authenticatedConnection;
    const startup = !this.host.read().connected;
    if (!connection && !startup) {
      this.submissionBlocked(new HubError(this.control.snapshot.detail || msg('runtime.control.unavailable')));
      return;
    }
    if (!command && (!startup || captured)) {
      try { verifyDestination(captured); }
      catch (reason) { this.submissionBlocked(reason); return; }
    }
    this.startupSelections.finish();
    let selection: RunnerReferenceSelection | undefined;
    try {
      selection = command || usesDraftReferences(briefRun, captured)
        ? takeSubmissionDraft(command, this.references)
        : new RunnerReferenceSelection(this.control.attachments, () => {});
    } catch (reason) {
      this.submissionBlocked(reason);
      return;
    }
    this.presentation.pages.follow(!command && !captured?.followup);
    const input = this.inputs.begin();
    this.latestTicket = input.ticket;
    this.clearSubmittedDraft(text);
    const revision = this.draftRevision;
    // Plain text is already in Undo. Only park a separate draft when it carries selection state.
    if (selection) {
      this.origins.set(selection, this.references);
      if (!briefRun) this.inputs.capture(input, this.draftKey, text, selection);
    }
    const restoreText = !briefRun && (!!captured?.destination.scoped_destination || mode === 'language-run' || isDesignMode(mode));
    if (!command) this.restoreFailed();
    const deliversWork = !command || workCommand;
    if (productRun) this.executingProduct = true;
    if (deliversWork) this.workSubmissionsPending++;
    const deliver = async () => {
      try {
        await deliveryReady(this.control, !command, () =>
          this.foregroundInteraction ? 'foreground' : this.host.delivery(!command));
        input.connection = verifyConnection(this.control, connection, this.foregroundInteraction);
        if (productRun || command && name === '/run')
          input.designBinding = this.control.typedRun.currentDesignBinding;
        await this.host.checkpoint();
        if (!command && revision === this.draftRevision) await this.host.fitBeforeInstruction();
        await this.deliverSubmission(intent, destination, captured, selection, input, restoreText);
      } catch (reason) {
        if (this.latestTicket === input.ticket) this.presentation.pages.cancelStartFollow();
        selection?.finishSubmission();
        this.inputs.finish(input);
        if (selection && (selection.hasDraft || restoreText)) this.recover(text, selection);
        else selection?.dispose();
        if (!(reason instanceof PublishedReferenceError)) this.submissionBlocked(reason, input);
      }
    };
    const submitted = this.submissions.enqueue(deliver);
    this.update({ submitting: true });
    try { await submitted; }
    finally {
      if (productRun) this.executingProduct = false;
      if (deliversWork) this.workSubmissionsPending--;
      this.update({ submitting: this.submissions.pending });
    }
  }

  private async deliverSubmission(intent: ReturnType<typeof submissionIntent>,
    destination: SubmissionDestination | undefined, captured: InstructionRoute | undefined,
    selection: RunnerReferenceSelection | undefined,
    input: ReturnType<PendingInputs['begin']>, restoreText: boolean) {
    const { control } = this;
    const { text, run: brief } = intent;
    const verifyDelivery = () => {
      verifyConnection(control, input.connection, this.foregroundInteraction);
      if (this.host.delivery(!!selection) !== 'available')
        throw new HubError(control.snapshot.detail || msg('runtime.session.inputUnavailable'));
    };
    let receipt: SubmissionReceipt;
    if (!selection) {
      verifyDelivery();
      const latest = control.snapshot.observation;
      if (destination) verifyTarget(destination, latest && submissionDestination(latest));
      if (latest?.run_mode === 'issue-run' && !latest.scoped_direct && intent.name === '/run'
        && (control.brief.blocked || control.typedRun.deliveryBlocked))
        throw new HubError(msg('runtime.control.finishPending'));
      receipt = await control.commands.submitCommand(text, input.ticket);
    } else {
      const context = verifyDestination(instructionRoute(control), captured);
      if (!captured) verifyFreshInput(context);
      if (destination) verifyTarget(destination, context.destination);
      const product = brief && isDesignMode(context.destination.run_mode);
      const binding = input.designBinding;
      const verify = () => {
        verifyDelivery();
        verifyDestination(instructionRoute(control), context);
        if (!context.destination.scoped_destination && this.references.hasUncertainMutation && !explicitReferences(context.destination.run_mode))
          throw new HubError(msg('runtime.references.unresolved'));
        if (product && (!control.commands.productReady || !control.commands.canRunTyped
          || binding !== control.typedRun.currentDesignBinding
          || control.tabCommand('/run', undefined, selection.preparationLease).state !== 'available'))
          throw new HubError(msg('runtime.control.finishPending'));
      };
      const preparation = !usesDraftReferences(brief, context) ? 'none'
        : !brief && explicitReferences(context.destination.run_mode) && (!context.followup || context.phase === 'suspended')
          && context.phase !== 'admission' ? 'fresh'
        : product && context.destination.run_mode === 'art-run' && exactRunArgument(text) ? 'art' : 'draft';
      const result = await withPreparedReferences(selection, preparation, verify, async () => {
        if (!product) {
          if (!brief && selection.hasDraft) {
            await this.host.checkpoint();
            verify();
          }
          return submitInstruction(control, text, brief, selection, input.ticket);
        }
        // Design accepts confirmation references inline. Art only binds references during discussion.
        const discussion = !exactRunArgument(text)
          || context.destination.run_mode === 'art-run' && selection.ownsPendingReferences;
        if (discussion) {
          input.designBinding = undefined;
          await this.host.checkpoint();
          verify();
          const attempt = await control.work.submit(text, selection.preparationLease, input.ticket);
          if (!selection.ownsPendingReferences) selection.finishSubmission();
          this.executingProduct = attempt;
          this.host.changed();
          if (await this.discussionSucceeded(attempt, context, input)) {
            selection.finishSubmission();
            selection.dispose();
            this.inputs.finish(input);
            this.executingProduct = true;
            return this.runAfterDiscussion(context, input, attempt);
          }
          return attempt;
        }
        const run = await control.commands.runTyped(text, input.ticket);
        if (!selection.ownsPendingReferences) selection.finishSubmission();
        return run;
      });
      if (!result) return;
      receipt = result;
    }
    const { detail } = submissionOutcome(this.control, receipt, this.host.read().view.name);
    this.receipts.set(receipt, { input, selection, detail, restoreText });
    if (this.latestTicket === input.ticket) this.update({ detail });
    this.observe();
    this.host.changed();
  }

  private async discussionSucceeded(attempt: WorkAttempt,
    context: InstructionRoute, input: ReturnType<PendingInputs['begin']>) {
    const { control } = this;
    const confirmed = await control.when(() => this.discussionResult(attempt, context, input),
      controlTiming.completionMs);
    if (confirmed && !this.currentCheckpoint(attempt)) {
      // The Work event can precede the observation that exposes the retained checkpoint.
      try { await control.fresh(); } catch { return false; }
    }
    const success = confirmed && this.discussionResult(attempt, context, input) && this.currentCheckpoint(attempt);
    if (!success && this.canCompose) this.submissionBlocked(new HubError(msg('runtime.session.discussionUnconfirmed')));
    return success;
  }

  private discussionResult(attempt: WorkAttempt, context: InstructionRoute,
    input: ReturnType<PendingInputs['begin']>) {
    const { control } = this;
    const { work, submission, submissionId, identity } = attempt;
    const connection = input.connection, cap = control.work.capability;
    const subject = context.destination, discussion = work?.discussion;
    if (!this.canCompose || this.foregroundInteraction || !connection || !same(connection, control.authenticatedConnection)
      || identity.session !== connection.id || identity.generation !== connection.generation
      || cap?.product_discussion !== true || cap.discussion_run_id !== true || control.snapshot.deliveryIncomplete
      || attempt.notSent || attempt.uncertain || !submissionId || submission?.id !== submissionId
      || submission.operation !== 'work.submit' || submission.state !== 'accepted' || submission.phase !== 'completed'
      || !record(submission.reply) || submission.reply.receipt !== 'dispatch_received'
      || !isWork(submission.reply.work, submissionId) || submission.reply.work.run_mode !== subject.run_mode
      || work?.origin !== 'api' || work.submission_request_id !== submissionId || work.observation_id !== `api:${submissionId}`
      || work.run_mode !== subject.run_mode || !discussion || !same(subject.binding, discussion.target)
      || subject.concept_id !== discussion.concept_id || subject.domain !== discussion.domain || subject.operation !== discussion.operation
      || work.admission === 'rejected' || !['pending', 'succeeded'].includes(work.outcome)) return false;
    if (control.observationFresh && !same(subject, instructionRoute(control)?.destination)) return false;
    if (discussion.state === 'pending') return undefined;
    return discussion.state === 'incorporated' && work.admission === 'admitted';
  }

  private currentCheckpoint(attempt: WorkAttempt) {
    const view = this.control.snapshot.observation;
    const id = attempt.work?.discussion?.discussion_run_id;
    return !!id && this.control.observationFresh && !!view && productCheckpoint(view) === id;
  }

  private async runAfterDiscussion(context: InstructionRoute, delivered: ReturnType<PendingInputs['begin']>,
    attempt: WorkAttempt) {
    const { control } = this;
    const input = this.inputs.begin();
    input.connection = delivered.connection;
    input.designBinding = control.typedRun.currentDesignBinding;
    try {
      await this.host.checkpoint();
      verifyConnection(control, input.connection, this.foregroundInteraction);
      verifyRoute(instructionRoute(control), context);
      if (!this.discussionResult(attempt, context, delivered) || !this.currentCheckpoint(attempt)
        || !control.commands.canRunTyped || input.designBinding !== control.typedRun.currentDesignBinding
        || !this.canCompose || this.host.delivery(true) !== 'available' || !control.commands.productReady
        || control.work.hasUnresolvedAttempts || control.tabCommand('/run').state !== 'available')
        throw new HubError(control.typedRun.designDiagnostic || control.commands.diagnostic
          || msg('runtime.session.discussionUnconfirmed'));
      const receipt = await control.commands.runTyped('', input.ticket);
      this.receipts.set(receipt, { input, detail: undefined });
      this.observe();
    } catch (reason) {
      this.inputs.finish(input);
      this.submissionBlocked(reason);
    }
  }

  dispose() {
    for (const { selection } of this.receipts.values()) selection?.dispose();
    this.receipts.clear();
  }
}
