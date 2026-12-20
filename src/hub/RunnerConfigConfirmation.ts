
import type { CommandAttempt } from './RunnerCommands';
import { featureDetail } from './runnerConfigContract';
import type { QuickConfigFeedback, QuickConfigSession, QuickConfigSelections } from './RunnerQuickConfig';
import { runnerOwnsPresentation } from './runnerSubmission';
import { errorText, HubError, msg, type HubText } from './i18n';
import { isUnboundTarget } from './runnerConfigDefaults';

export class RunnerConfigConfirmation {
  interactionBusy = false;
  private continuation?: { command: string; attempt: CommandAttempt; provider: string | undefined };

  constructor(private readonly control: Pick<QuickConfigSession, 'snapshot' | 'config' | 'commands'
    | 'observationFresh' | 'fresh' | 'recoveryInteraction'>, private readonly selections: QuickConfigSelections,
    private readonly feedback: QuickConfigFeedback,
    private readonly releaseBlocked: () => HubText, private readonly finishRestoration: () => void,
    private readonly rejectBeforeDispatch: (detail: HubText) => void) {}

  get hasContinuation() { return !!this.continuation; }
  get handoffPending() {
    return this.continuation?.command === '/handoff' && this.continuation.attempt.state !== 'completed';
  }
  get blockingContinuation() { return this.continuation?.attempt.state === 'pending'; }

  get targetUnset() {
    return this.control.observationFresh && isUnboundTarget(this.control.snapshot.observation?.target);
  }

  get releaseTargetBlocked(): HubText {
    return this.targetUnset ? '' : this.releaseBlocked();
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
      await this.openCommand('/clear');
    }, () => this.rejectBeforeDispatch(this.feedback.unavailableReason || msg('config.identityChanged')));
  }

  private get commandInteractionAvailable() {
    return !this.interactionBusy && !this.continuation;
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
    this.interactionBusy = true; this.feedback.changed();
    try {
      const attempt = await this.control.commands.command(command, stillAvailable);
      if (attempt.admission.state !== 'submitted') throw new HubError(attempt.admission.state === 'not-sent'
        ? msg('runtime.entry.unsent', { reason: attempt.admission.detail })
        : msg('quick.outcome', { status: msg('config.receiptUnknown'), code: attempt.admission.detail }));
      this.continuation = { command, attempt, provider };
      this.observeConfigInteraction();
      return attempt.state === 'pending' || attempt.result?.state === 'accepted';
    } catch (reason) { this.feedback.report(errorText(reason)); }
    finally { this.interactionBusy = false; this.feedback.changed(); }
  }

  observeConfigInteraction() {
    const continuation = this.continuation;
    if (!continuation || continuation.attempt.state === 'pending') return;
    this.continuation = undefined;
    const result = continuation.attempt.result;
    const detail = featureDetail(result);
    if (continuation.attempt.state === 'unknown') {
      this.feedback.report(detail && !runnerOwnsPresentation(result?.presentation_disposition)
        ? msg('quick.outcome', { status: msg('config.receiptUnknown'), code: detail }) : msg('config.receiptUnknown'));
      return;
    }
    if (result?.state !== 'accepted' || result.ownerStatus === 'CANCELLED') {
      this.feedback.report(continuation.attempt.state === 'not-sent'
        ? detail ? msg('runtime.entry.unsent', { reason: detail }) : msg('config.notSent')
        : msg('config.requestFailed', { code: detail || result?.ownerStatus || 'INTERACTION_CANCELLED' }),
      continuation.attempt, () => continuation.attempt.state !== 'not-sent'
        && runnerOwnsPresentation(continuation.attempt.result?.presentation_disposition));
      return;
    }
    if (continuation.provider !== this.control.config.observedAgentId)
      this.selections()?.synchronizeProvider(this.control.config);
    else if (continuation.command === '/clear') {
      const update = () => {
        if (this.targetUnset) this.selections()?.synchronizeConfirmed(this.control.config, { target: '' });
      };
      if (this.control.observationFresh) update();
      else void this.control.fresh(true).then(update, reason => this.feedback.report(errorText(reason)));
    }
  }

  get pendingConfigInteraction() {
    const { progress } = this.control.config;
    if (progress?.state === 'pending-interaction') return progress.id;
    return this.control.recoveryInteraction;
  }
}
