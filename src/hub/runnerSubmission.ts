import { msg } from './i18n';
import { isInputDelivery, type WorkAttempt } from './runnerWork';
import type { RunnerControl, RunnerObservation, CommandAttempt } from './runnerControl';
import type { BriefResult } from './RunnerBrief';
import type { RunnerTypedRun } from './RunnerTypedRun';
import type { RunnerReferenceSelection } from './referenceSelection';


export type SubmissionReceipt = WorkAttempt | BriefResult | CommandAttempt
  | Awaited<ReturnType<RunnerTypedRun['submit']>>;

export function targetRejectionCode(receipt: SubmissionReceipt) {
  if (!('notSent' in receipt) || receipt.notSent || receipt.uncertain) return;
  const { submission, work } = receipt;
  if (submission?.phase === 'completed' && submission.state === 'accepted'
    && work?.origin === 'api' && work.submission_request_id === submission.id
    && work.run_mode === 'task-run' && work.owner === 'input_admission'
    && work.admission === 'rejected' && work.state === 'rejected' && work.terminal
    && work.work_id === null && work.started_event_id === 0
    && (work.code === 'TARGET_BINDING_MISMATCH' || work.code === 'TARGET_REQUIRED')) return work.code;
}

export const instructionCardKey = (instruction: string) => instruction.replace(/\s/g, '');

export function hasTargetRejectionDiagnostic(output: string, card: string, code: NonNullable<ReturnType<typeof targetRejectionCode>>) {
  const normalized = instructionCardKey(output);
  const cardStart = normalized.indexOf(card);
  if (!card || cardStart < 0 || normalized.indexOf(card, cardStart + 1) >= 0) return false;
  const blocks = normalized.slice(cardStart + card.length).split('\u2022').slice(1);
  const rejection = blocks.find(block => /\u251c[^:\u251c\u2514]+:TARGET_(?:BINDING_MISMATCH|REQUIRED)\u251c/.test(block));
  if (!rejection) return false;
  return code === 'TARGET_REQUIRED'
    ? /\u251c[^:\u251c\u2514]+:TARGET_REQUIRED\u251c/.test(rejection)
      && /\u251c[^:\u251c\u2514]+:resolve_prompt_target[\u251c\u2514]/.test(rejection)
      && /\u2514[^:\u251c\u2514]+:[^\u251c\u2514]*Target[^\u251c\u2514]*[.。]/.test(rejection)
    : /\u251c[^:\u251c\u2514]+:TARGET_BINDING_MISMATCH\u251c/.test(rejection)
    && /\u251c[^:\u251c\u2514]+:validate_target_binding[\u251c\u2514]/.test(rejection)
    && /\u2514[^:\u251c\u2514]+:[^\u251c\u2514]*\/target[^\u251c\u2514]*\/clear/.test(rejection);
}

export function submissionOutcome(control: RunnerControl, receipt: SubmissionReceipt, name: string) {
  if ('brief' in receipt) {
    return { state: receipt.status === 'completed' ? 'delivered' as const : receipt.status,
      detail: control.brief.detail };
  }
  if ('notSent' in receipt) {
    const state = control.work.delivery(receipt, control.observationFresh ? control.snapshot.observation : undefined);
    if (isInputDelivery(receipt.work) && (state === 'delivered' || state === 'rejected')) {
      const result = receipt.work?.result;
      const reason = result && typeof result === 'object' && 'reason' in result && typeof result.reason === 'string' ? result.reason : '';
      const code = reason || (receipt.work?.work_id?.kind === 'issue_input' ? receipt.work.code : '');
      return { state, detail: state === 'delivered' ? msg('work.inputDelivered') : msg('work.inputRejected', { code }) };
    }
    return { state, detail: state === 'rejected'
      ? msg('work.rejected', { code: receipt.work?.code || receipt.submission?.code || '' })
      : state === 'delivered' ? receipt.work?.started_event_id
        ? msg('work.started', { name, event: receipt.work.started_event_id })
        : receipt.work?.state === 'delivered' ? '' : msg('work.liveStarted', { name })
        : msg('work.retained', { state: state === 'unknown' ? state : receipt.work?.state || 'pending' }) };
  }
  if ('state' in receipt) {
    const rejected = receipt.state === 'completed' && receipt.result?.state !== 'accepted';
    return { state: receipt.state === 'not-sent' || rejected ? 'rejected' as const
      : receipt.state === 'completed' ? 'delivered' as const : receipt.state,
    detail: rejected ? msg('work.rejected', { code: receipt.result?.code || '' })
      : receipt.admission.state === 'not-sent' ? receipt.admission.detail
        : receipt.state === 'unknown' ? msg('runtime.session.deliveryFailure', {
          diagnostic: receipt.result?.code || (receipt.admission.state === 'outcome-unknown' ? receipt.admission.detail : ''),
        }) : msg('interaction.commandSubmitted') };
  }
  const result = receipt.settlement;
  return { state: !result ? 'pending' as const : result.state === 'accepted' ? 'delivered' as const
    : result.state === 'not-sent' ? 'rejected' as const : result.state,
  detail: !result ? msg('brief.runRequesting') : result.state === 'accepted'
    ? msg('interaction.runDelivered') : result.detail };
}

/** One FIFO per composer owner. Items can settle later in their feature owners. */
export class SubmissionQueue {
  private tail?: Promise<void>;
  get pending() { return !!this.tail; }

  enqueue(deliver: () => Promise<void>) {
    const previous = this.tail ?? Promise.resolve();
    const next = previous.then(deliver, deliver).finally(() => {
      if (this.tail === next) this.tail = undefined;
    });
    this.tail = next;
    return next;
  }
}

export class FailedSubmissionDrafts {
  private readonly drafts: { text: string; selection?: RunnerReferenceSelection }[] = [];
  get pending() { return this.drafts.length > 0; }

  retain(text: string, selection?: RunnerReferenceSelection, origin?: RunnerReferenceSelection) {
    if (selection && !selection.unbind()) {
      origin?.retainFailed(selection);
      selection.unbind();
    }
    this.drafts.push({ text, selection });
  }

  restore(into: RunnerReferenceSelection) {
    if (into.hasDraft || !into.available) return;
    const draft = this.drafts[0];
    if (draft?.selection) {
      into.takeFrom(draft.selection);
      draft.selection.dispose();
    }
    this.drafts.shift();
    return draft?.text;
  }

  transferTo(destination: FailedSubmissionDrafts) {
    destination.drafts.push(...this.drafts.splice(0));
  }

  dispose() { for (const draft of this.drafts.splice(0)) draft.selection?.dispose(); }
}
