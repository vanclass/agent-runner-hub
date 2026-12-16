import { controlTiming } from './runnerControlTransport';
import type { CommandAttempt } from './RunnerCommands';
import type { QuickConfigFeedback, QuickConfigSession, QuickConfigSelections } from './RunnerQuickConfig';
import { runnerOwnsPresentation } from './runnerSubmission';
import { errorText, HubError, msg, type HubText } from './i18n';
import { record, type InteractionAction } from './runnerConfigContract';
import { isUnboundTarget } from './runnerConfigDefaults';

type Choice = { choice_id: string; label: string; description: string; enabled: boolean; disabled_reason: string };
export type Interaction = { interaction_id: string; state: 'active'; prompt: string; context: string;
  actions: InteractionAction['action'][]; choices: Choice[]; consequences?: { text: string; role: string; details: string[] }[] };

export class RunnerConfigConfirmation {
  confirmations: string[] = [];
  interaction?: Interaction;
  interactionBusy = false;
  private interactionUnknown = false;
  unsupportedCode?: string;
  private accountReservationConfirmation = false;
  private deferredConfirmation = false;
  private continuation?: { command: string; attempt: CommandAttempt; provider: string | undefined; promptRead?: boolean };
  private configInteractionRequest?: number;

  constructor(private readonly control: Pick<QuickConfigSession, 'snapshot' | 'config' | 'commands' | 'interactions'
    | 'observationFresh' | 'fresh' | 'when' | 'recoveryInteraction'>, private readonly selections: QuickConfigSelections,
    private readonly feedback: QuickConfigFeedback,
    private readonly selectionBlocked: (target?: boolean) => HubText, private readonly finishRestoration: () => void,
    private readonly rejectBeforeDispatch: (detail: HubText) => void) {}

  get hasContinuation() { return !!this.continuation; }
  get handoffPending() {
    return this.continuation?.command === '/handoff' && this.continuation.attempt.state !== 'completed';
  }
  get blockingContinuation() { return this.continuation?.attempt.state === 'pending' && !!this.interaction; }

  clearRequirements() { this.confirmations = []; }
  clearDeferred() { this.deferredConfirmation = false; }
  setRequirements(requirements: string[], accountReservation?: boolean, deferred?: boolean) {
    this.confirmations = requirements;
    if (accountReservation !== undefined) this.accountReservationConfirmation = accountReservation;
    if (deferred !== undefined) this.deferredConfirmation = deferred;
  }

  get continuationCommand() {
    if (this.deferredConfirmation) return;
    const requirement = this.confirmations[0];
    if (requirement === 'release_provider_context_in_runner_terminal' || requirement === 'install_provider_in_runner_terminal') return '/provider';
    if (requirement === 'release_context_in_runner_terminal' && this.accountReservationConfirmation) return '/queue';
    if (requirement === 'release_context_in_runner_terminal' || requirement === 'release_direct_context_in_runner_terminal') return '/clear';
    if (requirement === 'discard_staged_briefs_in_runner_terminal') return '/run-mode';
  }

  get continuationEnabled() {
    return !!this.continuationCommand && !this.control.config.busy && !this.interactionBlocked();
  }

  private interactionBlocked(): HubText {
    const blocked = this.selectionBlocked();
    if (blocked) return blocked;
    if (this.interactionBusy || this.pendingConfigInteraction !== undefined) return msg('quick.interactionPending');
    if (!this.control.snapshot.features?.interaction) return msg('quick.unsupportedInteraction');
    return '';
  }

  get targetUnset() {
    return this.control.observationFresh && isUnboundTarget(this.control.snapshot.observation?.target);
  }

  get releaseTargetBlocked(): HubText {
    return this.targetUnset ? '' : this.selectionBlocked(true) || this.interactionBlocked();
  }

  async releaseTarget() {
    if (this.targetUnset || this.releaseTargetBlocked) return;
    this.finishRestoration();
    await this.control.config.serializeSelection(async () => {
      if (this.targetUnset) return;
      const blocked = this.releaseTargetBlocked;
      if (blocked) {
        this.feedback.showCommandDetail(blocked);
        return;
      }
      this.confirmations = [];
      await this.openCommand('/clear');
    }, () => this.rejectBeforeDispatch(this.feedback.unavailableReason || msg('config.identityChanged')));
  }

  async openContinuation() {
    const command = this.continuationCommand;
    if (!this.continuationEnabled || !command) {
      this.feedback.showCommandDetail(this.feedback.unavailableReason || msg('quick.unsupportedInteraction'));
      return;
    }
    await this.openCommand(command);
  }

  private get commandInteractionAvailable() {
    return !this.interactionBusy && !this.continuation && !!this.control.snapshot.features?.interaction;
  }
  get autoResumeInteractionAvailable() { return this.commandInteractionAvailable; }
  async configureAutoResume() {
    if (this.autoResumeInteractionAvailable) await this.openCommand('/auto-resume');
  }
  async handoff(stillAvailable: () => boolean) {
    if (this.commandInteractionAvailable && stillAvailable()) return this.openCommand('/handoff', stillAvailable);
    return false;
  }
  private async openCommand(command: string, stillAvailable?: () => boolean) {
    const provider = this.control.config.observedAgentId;
    this.interactionBusy = true; this.interactionUnknown = false; this.feedback.changed();
    try {
      const attempt = await this.control.commands.command(command, stillAvailable);
      if (attempt.admission.state !== 'submitted') throw new HubError(attempt.admission.state === 'not-sent'
        ? msg('runtime.entry.unsent', { reason: attempt.admission.detail }) : msg('config.receiptUnknown'));
      this.continuation = { command, attempt, provider };
      await this.readInteraction();
      return !!this.interaction;
    } catch (reason) { this.feedback.report(errorText(reason)); }
    finally { this.interactionBusy = false; this.feedback.changed(); }
  }

  async respond(action: InteractionAction) {
    if (this.interactionBusy || this.interactionUnknown) return;
    if (!this.interaction?.actions.includes(action.action) || this.continuation?.attempt.state !== 'pending'
      && !this.pendingConfigInteraction) {
      if (this.continuation) await this.refreshInteraction();
      else this.feedback.showCommandDetail(msg('quick.reviewAgain'));
      return;
    }
    if ('choice_id' in action && !this.interaction.choices.some(choice => choice.enabled && choice.choice_id === action.choice_id)) return;
    const interaction_id = this.interaction.interaction_id;
    this.interaction = undefined;
    this.interactionBusy = true; this.feedback.changed();
    try {
      const receipt = await this.control.interactions.request({ operation: 'interaction.respond', interaction_id, ...action });
      if (receipt.state === 'outcome-unknown' || (record(receipt.reply) && receipt.reply.outcome_unknown)) {
        this.interactionUnknown = true;
        throw new HubError(msg('config.receiptUnknown'));
      }
      if (receipt.state === 'not-sent') this.feedback.report(msg('config.notSent'), receipt);
      else if (receipt.state !== 'accepted') this.feedback.report(msg('config.requestFailed', { code: receipt.code ?? 'INTERACTION_REJECTED' }),
        receipt, () => 'presentation_disposition' in receipt && runnerOwnsPresentation(receipt.presentation_disposition));
      await this.readInteraction();
    } catch (reason) { this.feedback.report(errorText(reason)); }
    finally { this.interactionBusy = false; this.feedback.changed(); }
  }

  private async readInteraction() {
    const continuation = this.continuation;
    this.unsupportedCode = undefined;
    if (!continuation) {
      const id = this.pendingConfigInteraction;
      if (id === undefined) return;
      const receipt = await this.control.interactions.request({ operation: 'interaction.observe' });
      if (id !== this.pendingConfigInteraction) return;
      const view = record(receipt.reply) ? receipt.reply.interaction : undefined;
      if (record(view) && view.state === 'active') this.interaction = view as Interaction;
      else if (receipt.state !== 'accepted') this.feedback.report(msg('quick.unsupportedInteraction'), receipt);
      return;
    }
    const ready = await this.control.when(() => continuation.attempt.state !== 'pending'
      || continuation.command !== '/handoff' && this.control.snapshot.observation?.attention.foreground_interaction_active
      || continuation.attempt.result?.state === 'pending-interaction' ? true : undefined,
      continuation.command === '/handoff' ? controlTiming.completionMs : controlTiming.refreshMs);
    if (ready && continuation.attempt.state === 'pending') {
        continuation.promptRead = true;
        const receipt = await this.control.interactions.request({ operation: 'interaction.observe' });
        const view = record(receipt.reply) ? receipt.reply.interaction : undefined;
        if (record(view) && view.state === 'active') { this.interaction = view as Interaction; return; }
        if (receipt.state !== 'accepted' || (record(view) && view.state === 'unsupported')) {
          if (continuation.command === '/handoff' && record(view) && typeof view.code === 'string')
            this.unsupportedCode = view.code;
          this.feedback.report(msg('quick.unsupportedInteraction'), receipt);
          return;
        }
    }
    if (continuation.attempt.state === 'pending') return;
    this.continuation = undefined;
    this.interaction = undefined;
    if (continuation.attempt.state === 'unknown') throw new HubError(msg('config.receiptUnknown'));
    const result = continuation.attempt.result;
    if (result?.state !== 'accepted' || result.ownerStatus === 'CANCELLED') {
      this.feedback.report(continuation.attempt.state === 'not-sent' ? msg('config.notSent')
        : msg('config.requestFailed', { code: result?.code ?? result?.ownerStatus ?? 'INTERACTION_CANCELLED' }),
      continuation.attempt, () => continuation.attempt.state !== 'not-sent'
        && runnerOwnsPresentation(continuation.attempt.result?.presentation_disposition));
      return;
    }
    if (!this.control.snapshot.observation || continuation.command === '/clear' && !this.control.observationFresh)
      await this.control.fresh(true);
    if (continuation.provider !== this.control.config.observedAgentId)
      this.selections()?.synchronizeProvider(this.control.config);
    else if (continuation.command === '/clear' && this.targetUnset)
      this.selections()?.synchronizeConfirmed(this.control.config, { target: '' });
    this.confirmations = [];
  }

  async refreshInteraction() {
    if (this.interactionBusy || this.interactionUnknown || !this.continuation && !this.pendingConfigInteraction) return;
    this.interactionBusy = true; this.feedback.changed();
    try { await this.readInteraction(); }
    catch (reason) { this.feedback.report(errorText(reason)); }
    finally { this.interactionBusy = false; this.feedback.changed(); }
  }

  get pendingConfigInteraction() {
    const { progress } = this.control.config;
    if (progress?.state === 'pending-interaction') return progress.id;
    return this.control.recoveryInteraction;
  }

  observeConfigInteraction() {
    const handoff = this.continuation?.command === '/handoff' ? this.continuation : undefined;
    if (handoff && !this.interactionBusy && !handoff.promptRead && handoff.attempt.state === 'pending'
      && handoff.attempt.result?.state === 'pending-interaction') {
      void this.refreshInteraction();
      return;
    }
    if (handoff && !this.interactionBusy && handoff.attempt.state === 'completed') {
      this.interactionUnknown = false;
      this.interaction = undefined;
      void this.refreshInteraction();
      return;
    }
    const id = this.pendingConfigInteraction;
    if (id === this.configInteractionRequest) return;
    this.configInteractionRequest = id;
    if (id === undefined) {
      if (!this.continuation) this.interaction = undefined;
    } else {
      this.interactionUnknown = false;
      void this.refreshInteraction();
    }
  }

  get canRefreshInteraction() {
    return !!(this.continuation || this.pendingConfigInteraction) && !this.interaction && !this.interactionUnknown;
  }
}
