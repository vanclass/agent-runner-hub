
import type { CommandAttempt } from './RunnerCommands';
import { featureDetail } from './runnerConfigContract';
import type { QuickConfigFeedback, QuickConfigSession, QuickConfigSelections } from './RunnerQuickConfig';
import { runnerOwnsPresentation } from './runnerSubmission';
import { errorText, HubError, msg, type HubText } from './i18n';
import { isUnboundTarget } from './runnerConfigDefaults';

export class RunnerConfigConfirmation {
  interactionBusy = false;
  private readonly unconfirmed = new Set<CommandAttempt>();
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
      if (attempt.admission.state !== 'submitted') {
        const unsent = attempt.admission.state === 'not-sent';
        this.feedback.report(unsent ? msg('runtime.entry.unsent', { reason: attempt.admission.detail })
          : msg('quick.outcome', { status: msg('config.receiptUnknown'), code: attempt.admission.detail }),
        unsent ? 'error' : 'warning', attempt);
        return;
      }
      this.continuation = { command, attempt, provider };
      this.observeConfigInteraction();
      return attempt.state === 'pending' || attempt.result?.state === 'accepted';
    } catch (reason) { this.feedback.report(errorText(reason), 'error'); }
    finally { this.interactionBusy = false; this.feedback.changed(); }
  }

  observeConfigInteraction() {
    for (const attempt of this.unconfirmed) {
      if (attempt.state === 'unknown' || attempt.state === 'pending') continue;
      this.unconfirmed.delete(attempt);
      this.presentResult(attempt);
    }
    const continuation = this.continuation;
    if (!continuation || continuation.attempt.state === 'pending') return;
    this.continuation = undefined;
    if (continuation.attempt.state === 'unknown') this.unconfirmed.add(continuation.attempt);
    if (!this.presentResult(continuation.attempt)) return;
    this.confirmSelection(continuation);
  }

  private presentResult(attempt: CommandAttempt) {
    const result = attempt.result;
    const detail = featureDetail(result);
    if (attempt.state === 'unknown') {
      this.feedback.report(detail && !runnerOwnsPresentation(result?.presentation_disposition)
        ? msg('quick.outcome', { status: msg('config.receiptUnknown'), code: detail }) : msg('config.receiptUnknown'), 'warning', attempt);
      return;
    }
    if (result?.state !== 'accepted' || result.ownerStatus === 'CANCELLED') {
      this.feedback.report(attempt.state === 'not-sent'
        ? detail ? msg('runtime.entry.unsent', { reason: detail }) : msg('config.notSent')
        : result?.ownerStatus === 'CANCELLED'
          ? detail ? msg('quick.outcome', { status: msg('quick.cancelled'), code: detail }) : msg('quick.cancelled')
          : msg('config.requestFailed', { code: detail || result?.ownerStatus || 'INTERACTION_CANCELLED' }),
      result?.ownerStatus === 'CANCELLED' ? 'result' : 'error',
      attempt, () => attempt.state !== 'not-sent'
        && runnerOwnsPresentation(attempt.result?.presentation_disposition));
      return;
    }
    this.feedback.report('', 'result', attempt);
    return true;
  }

  private confirmSelection(continuation: NonNullable<RunnerConfigConfirmation['continuation']>) {
    if (continuation.provider !== this.control.config.observedAgentId)
      this.selections()?.synchronizeProvider(this.control.config);
    else if (continuation.command === '/clear') {
      const update = () => {
        if (this.targetUnset) this.selections()?.synchronizeConfirmed(this.control.config, { target: '' });
      };
      if (this.control.observationFresh) update();
      else void this.control.fresh(true).then(update, reason => this.feedback.report(errorText(reason), 'error'));
    }
  }

  get pendingConfigInteraction() {
    const { progress } = this.control.config;
    if (progress?.state === 'pending-interaction') return progress.id;
    return this.control.recoveryInteraction;
  }
}
