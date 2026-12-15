import { msg, type HubText } from './i18n';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { failedBeforeExecution, isInputDelivery, type WorkAttempt } from './runnerWork';
import type { RunnerControl, RunnerObservation } from './runnerControl';
import type { CommandAttempt } from './RunnerCommands';
import type { BriefResult } from './RunnerBrief';
import type { RunnerTypedRun } from './RunnerTypedRun';
import type { RunnerReferenceSelection } from './referenceSelection';
import { same } from './runnerConfigContract';


export type SubmissionReceipt = WorkAttempt | BriefResult | CommandAttempt
  | Awaited<ReturnType<RunnerTypedRun['submit']>>;

export async function submitInstruction(control: RunnerControl, text: string, brief: boolean,
  selection: RunnerReferenceSelection, prepare: boolean, assertDestination: () => void,
  assignment?: { beforeDelivery: () => void }, ticket?: string) {
  assertDestination();
  if (prepare) {
    await selection.preflight(!!assignment);
    selection.assertReadyForDelivery();
    assertDestination();
  }
  assignment?.beforeDelivery();
  const lease = selection.deliveryLease;
  const receipt = brief ? await control.brief.submit(text, lease, undefined, ticket) : await control.work.submit(text, lease, ticket);
  if (!selection.ownsPendingReferences) selection.finishSubmission(false);
  return receipt;
}


export function runnerOwnsPresentation(disposition: unknown) {
  return disposition === 'runner_published' || disposition === 'silent';
}

// Draft retention is independent of where the rejection is presented.
export function retainsRejectedDraft(receipt: SubmissionReceipt) {
  if (!('notSent' in receipt) || receipt.notSent || receipt.uncertain) return false;
  const { submission, work } = receipt;
  return submission?.phase === 'completed' && submission.state === 'accepted'
    && work?.origin === 'api' && work.submission_request_id === submission.id
    && work.owner === 'input_admission' && work.admission === 'rejected' && work.state === 'rejected'
    && work.terminal && work.run_mode === 'task-run' && work.work_id === null
    && work.started_event_id === 0 && work.code === 'TARGET_BINDING_MISMATCH';
}

function submissionDisposition(control: RunnerControl, receipt: SubmissionReceipt) {
  if ('brief' in receipt) {
    const request = receipt.runRequest ?? receipt.stagingRequest;
    if (request?.state !== 'submitted' || request.generation !== control.snapshot.features?.generation) return;
    const original = receipt.initiation;
    const latest = control.typedRun.observation(request.id);
    if (original) return latest && latest.initiation_status === original.initiation_status
      && latest.owner_status === original.owner_status && latest.code === original.code
      ? latest.presentation_disposition : original.presentation_disposition;
    return control.snapshot.features?.results.find(result => result.id === request.id)?.presentation_disposition;
  }
  if ('notSent' in receipt) return receipt.work
    ? receipt.work.presentation_disposition : receipt.submission?.presentation_disposition;
  if ('state' in receipt) {
    const { admission: request, result: original } = receipt;
    if (original && request.state === 'submitted' && request.generation === control.snapshot.features?.generation) {
      const latest = control.snapshot.results.find(result => result.id === request.id);
      if (latest?.state === original.state && latest.phase === original.phase
        && latest.code === original.code && latest.ownerStatus === original.ownerStatus)
        return latest.presentation_disposition;
    }
    return original?.presentation_disposition;
  }
  const request = receipt.admission;
  if (request?.state === 'submitted' && request.generation === control.snapshot.features?.generation
    && receipt.settlement?.state === 'rejected') {
    const latest = control.snapshot.features?.results.find(result => result.id === request.id
      && result.feature === 'run' && result.operation === 'run.invoke');
    if (latest?.state === 'rejected' || latest?.state === 'failure') return latest.presentation_disposition;
  }
  return receipt.presentationDisposition;
}

export function submissionOutcome(control: RunnerControl, receipt: SubmissionReceipt, name: string) {
  if ('brief' in receipt) {
    const admission = receipt.runRequest ?? receipt.stagingRequest;
    if (admission?.state === 'not-sent') return {
      state: 'not-sent' as const, detail: msg('runtime.entry.unsent', { reason: admission.detail }),
    };
    return { state: receipt.status === 'completed' ? 'delivered' as const : receipt.status,
      detail: control.brief.detail };
  }
  if ('notSent' in receipt) {
    if (receipt.notSent) return { state: 'not-sent' as const,
      detail: msg('runtime.entry.unsent', { reason: receipt.submission?.code || msg('work.unavailable') }) };
    const state = control.work.delivery(receipt, control.observationFresh ? control.snapshot.observation : undefined);
    if (state === 'rejected' && failedBeforeExecution(receipt.work))
      return { state, detail: msg('work.failedBeforeExecution', { code: receipt.work?.code }) };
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
    if (receipt.retired) return { state: 'delivered' as const, detail: '' };
    const rejected = receipt.state === 'completed' && receipt.result?.state !== 'accepted';
    return { state: rejected ? 'rejected' as const
      : receipt.state === 'completed' ? 'delivered' as const : receipt.state,
    detail: rejected ? msg('work.rejected', { code: receipt.result?.code || '' })
      : receipt.admission.state === 'not-sent' ? receipt.admission.detail
        : receipt.state === 'not-sent' ? msg('runtime.entry.unsent', { reason: receipt.result?.code || '' })
        : receipt.state === 'unknown' ? msg('runtime.session.deliveryFailure', {
          diagnostic: receipt.result?.code || (receipt.admission.state === 'outcome-unknown' ? receipt.admission.detail : ''),
        }) : msg('interaction.commandSubmitted') };
  }
  if (receipt.design?.retired) return { state: 'delivered' as const, detail: '' };
  const result = receipt.settlement;
  return { state: !result ? 'pending' as const : result.state === 'accepted' ? 'delivered' as const : result.state,
  detail: !result ? msg('brief.runRequesting') : result.state === 'accepted'
    ? msg('interaction.runDelivered') : result.detail };
}

function workOutcome(work: WorkAttempt['work']) {
  if (!work) return;
  const { event_id, presentation_disposition, ...outcome } = work;
  return outcome;
}

export function presentSubmission(notifications: RunnerStatusNotifications, control: RunnerControl,
  receipt: SubmissionReceipt, name: string) {
  const { state, detail } = submissionOutcome(control, receipt, name);
  if (state === 'rejected') {
    const original = 'notSent' in receipt ? workOutcome(receipt.work) : undefined;
    const redundant = () => (!('notSent' in receipt) || same(original, workOutcome(receipt.work)))
      && runnerOwnsPresentation(submissionDisposition(control, receipt));
    if (redundant()) notifications.remove(receipt);
    else notifications.publish(receipt, {
      text: ('notSent' in receipt || 'state' in receipt) && typeof detail === 'object' && detail.key === 'work.rejected'
        ? msg('lifecycle.submissionRejected', { code: detail.values?.code }) : msg('lifecycle.submissionResult', { detail }),
    }, undefined, redundant);
  } else if (state === 'not-sent') {
    const reason = 'notSent' in receipt ? receipt.submission?.code || msg('runtime.session.inputUnavailable') : detail;
    notifications.publish(receipt, { text: 'notSent' in receipt
      ? msg('lifecycle.submissionBlocked', { reason }) : msg('lifecycle.submissionResult', { detail }) });
  } else if (state === 'unknown') {
    const code = 'notSent' in receipt && !runnerOwnsPresentation(submissionDisposition(control, receipt))
      ? receipt.work?.code || receipt.status?.code || receipt.submission?.code : undefined;
    notifications.publish(receipt, {
      text: 'notSent' in receipt ? msg('lifecycle.submissionUnverified') : msg('lifecycle.submissionResult', { detail }),
      status: code || undefined,
      tone: 'warning',
    }, true);
  } else notifications.remove(receipt);
}

/** One FIFO per composer owner. Items can settle later in their feature owners. */

export class SubmissionQueue {
  private tail?: Promise<void>;
  get pending() { return !!this.tail; }

  enqueue<T>(deliver: () => Promise<T>) {
    const previous = this.tail ?? Promise.resolve();
    // Retire the tail before callers awaiting this delivery resume, so `pending` is current for them.
    const result = previous.then(deliver).finally(() => {
      if (this.tail === next) this.tail = undefined;
    });
    const next: Promise<void> = result.then(() => {}, () => {});
    this.tail = next;
    return result;
  }
}

export class FailedSubmissionDrafts {
  private readonly drafts: { text: string; selection?: RunnerReferenceSelection }[] = [];
  get pending() { return this.drafts.length > 0; }
  checkpoint() {
    return this.drafts.map(({ text, selection }) => ({ text, items: selection?.checkpoint() }));
  }
  hydrate(drafts: ReturnType<FailedSubmissionDrafts['checkpoint']>, origin: RunnerReferenceSelection) {
    for (const { text, items } of drafts) {
      const selection = items && origin.restoredDraft(items);
      this.drafts.push({ text, selection });
    }
  }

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
