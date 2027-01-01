import { HubError, msg, type HubText } from './i18n';
import type { RunnerStatusNotifications } from './RunnerStatusNotifications';
import { explicitReferences, failedBeforeExecution, isInputDelivery, matchesWorkReference, operationFailed, type WorkAttempt } from './runnerWork';
import type { RunnerControl, RunnerObservation } from './runnerControl';
import type { CommandAttempt } from './RunnerCommands';
import type { BriefResult } from './RunnerBrief';
import type { RunnerTypedRun } from './RunnerTypedRun';
import type { RunnerReferenceSelection } from './referenceSelection';
import { featureDetail, record, same, workloadDetail, type FeatureResult } from './runnerConfigContract';


export type SubmissionReceipt = WorkAttempt | BriefResult | CommandAttempt
  | Awaited<ReturnType<RunnerTypedRun['submit']>>;

export function takeSubmissionDraft(command: boolean, references: RunnerReferenceSelection) {
  return command ? undefined : references.takeDraft();
}

export async function withPreparedReferences<T extends SubmissionReceipt | void>(
  selection: RunnerReferenceSelection, preparation: 'assignment' | 'draft' | 'art' | 'fresh' | 'none',
  verify: () => void, deliver: () => Promise<T>,
): Promise<T> {
  verify();
  if (preparation !== 'none') {
    await selection.preflight(preparation, verify);
    verify();
  }
  return deliver();
}

export async function submitInstruction(control: Pick<RunnerControl, 'snapshot' | 'language' | 'work' | 'brief'>,
  text: string, brief: boolean, selection: RunnerReferenceSelection, ticket: string) {
  const lease = selection.preparationLease;
  const mode = control.snapshot.observation?.run_mode;
  const language = mode === 'language-run' ? control.language : undefined;
  const scope = control.snapshot.observation?.scoped_direct;
  if (scope && (brief || !scope.scoped_destination)) throw new HubError(msg('work.scopeUnavailable'));
  const explicit = !brief && (!!scope || explicitReferences(mode));
  const receipt = brief ? await control.brief.submit(text, lease, undefined, ticket)
    : language ? await language.consult(checkpoint => control.work.submit(text, lease, ticket, checkpoint))
    : await control.work.submit(text, lease, ticket, undefined,
      explicit ? selection.ids : undefined, scope?.scoped_destination ?? undefined);
  if (!selection.ownsPendingReferences || explicit) selection.finishSubmission();
  return receipt;
}


export function runnerOwnsPresentation(disposition: unknown) {
  return disposition === 'runner_published' || disposition === 'silent';
}

export function deliveryDiagnostic(result?: Pick<FeatureResult, 'code' | 'diagnostics' | 'decodeError' | 'presentation_disposition'>) {
  return runnerOwnsPresentation(result?.presentation_disposition) ? result?.decodeError : featureDetail(result);
}

export function awaitingAdmission(receipt: SubmissionReceipt) {
  return 'notSent' in receipt && !receipt.notSent && !receipt.uncertain
    && (!receipt.work || receipt.work.admission === 'pending');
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
    ? receipt.work.presentation_disposition ?? receipt.submission?.presentation_disposition : receipt.submission?.presentation_disposition;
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
    if (receipt.staged && (admission?.state === 'not-sent' || !receipt.runRequest && receipt.status === 'rejected'))
      return { state: 'rejected' as const, detail: admission?.state === 'not-sent'
        ? msg('quick.outcome', { status: msg('brief.runNotSent'), code: admission.detail }) : msg('brief.runNotSent') };
    if (admission?.state === 'not-sent') return {
      state: 'not-sent' as const, detail: msg('runtime.entry.unsent', { reason: admission.detail }),
    };
    return { state: receipt.status === 'completed' ? 'delivered' as const : receipt.status,
      detail: receipt.code && receipt.status !== 'completed'
        && !(typeof control.brief.detail === 'object' && control.brief.detail.key === 'brief.pending')
        ? msg('quick.outcome', { status: control.brief.detail, code: receipt.code }) : control.brief.detail };
  }
  if ('notSent' in receipt) {
    if (receipt.notSent) return { state: 'not-sent' as const,
      detail: msg('runtime.entry.unsent', { reason: featureDetail(receipt.submission) || msg('work.unavailable') }) };
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const state = control.work.delivery(receipt, observation);
    if (state === 'delivered' && receipt.work?.outcome === 'failed')
      return { state, detail: admittedFailure(control, receipt.work) };
    if (state === 'rejected' && receipt.work && failedBeforeExecution(receipt.work))
      return { state, detail: admittedFailure(control, receipt.work) };
    const result = receipt.work?.result;
    if (state === 'pending' && receipt.work?.state === 'delivered' && isInputDelivery(receipt.work))
      return { state, detail: msg(record(result) && result.submission_only ? 'work.written' : 'work.acknowledged') };
    const reason = record(result) && typeof result.reason === 'string' ? result.reason : '';
    const code = state === 'rejected' ? [...new Set([
      featureDetail(receipt.submission), workloadDetail({ code: receipt.work?.code, reply: result }), reason,
    ].filter(Boolean))].join('\n') : '';
    if (isInputDelivery(receipt.work) && (state === 'delivered' || state === 'rejected')) {
      return { state, detail: state === 'delivered' ? msg('work.inputDelivered') : msg('work.inputRejected', { code }) };
    }
    return { state, detail: state === 'rejected'
      ? msg('work.rejected', { code })
      : state === 'delivered' ? receipt.work?.started_event_id
        ? msg('work.started', { name, event: receipt.work.started_event_id })
        : observation && control.work.hasLiveIssueStart(receipt, observation) ? msg('work.liveStarted', { name })
          : msg('work.accepted', { name, state: receipt.work?.state })
        : msg('work.retained', { state: state === 'unknown' ? state : receipt.work?.state || 'pending' }) };
  }
  if ('state' in receipt) {
    if (receipt.retired) return { state: receipt.issue ? 'retired' as const : 'delivered' as const, detail: '' };
    if (receipt.issue && receipt.state === 'completed' && receipt.issue.acknowledgedAt !== undefined) {
      return { state: receipt.issue.observed ? 'delivered' as const : 'pending' as const,
        detail: receipt.issue.observed ? ''
          : msg(receipt.result?.userPauseStatus === 'pending' ? 'interaction.issuePausePending' : 'interaction.issueResumeAccepted') };
    }
    const rejected = receipt.state === 'completed' && (receipt.result?.state !== 'accepted'
      || operationFailed(receipt.result.task_operation));
    const guidance = receipt.result?.code === 'LANGUAGE_TYPED_REQUEST_REQUIRED' ? msg('language.input')
      : receipt.result?.code === 'DESIGN_SUBJECT_REQUIRED' ? msg('quick.designDraft') : undefined;
    const task = receipt.result?.task_operation?.task_number ?? receipt.taskNumber;
    if (rejected && guidance) return { state: 'rejected' as const,
      detail: msg('runtime.withDiagnostic', { message: guidance, diagnostic: featureDetail(receipt.result) }) };
    return { state: rejected ? 'rejected' as const
      : receipt.state === 'completed' ? 'delivered' as const : receipt.state,
    detail: rejected ? msg('config.requestFailed', { code: [receipt.result?.command.trimStart().split(/\s+/)[0],
      task && 'Task ' + task, receipt.result?.code, ...receipt.result?.diagnostics ?? [],
      receipt.result?.task_operation?.failure_code !== receipt.result?.code && receipt.result?.task_operation?.failure_code,
      !receipt.result?.code && !receipt.result?.task_operation?.failure_code && receipt.result?.ownerStatus,
      receipt.result?.task_operation?.first_unproven_effect].filter(Boolean).join(' · ') })
      : receipt.admission.state === 'not-sent' ? receipt.admission.detail
        : receipt.state === 'not-sent' ? msg('runtime.entry.unsent', { reason: featureDetail(receipt.result) })
        : receipt.state === 'unknown' ? msg('runtime.session.deliveryFailure', {
          diagnostic: deliveryDiagnostic(receipt.result) || (receipt.admission.state === 'outcome-unknown' ? receipt.admission.detail : ''),
        }) : msg('interaction.commandSubmitted') };
  }
  if (receipt.design?.retired) return { state: 'delivered' as const, detail: '' };
  const result = receipt.settlement;
  return { state: !result ? 'pending' as const : result.state === 'accepted' ? 'delivered' as const : result.state,
  detail: !result ? msg('brief.runRequesting') : result.state === 'accepted'
    ? msg('interaction.runDelivered') : result.detail };
}

function admittedFailure(control: RunnerControl, work: NonNullable<WorkAttempt['work']>) {
  const result = record(work.result) ? work.result : {};
  const details = workloadDetail({ code: work.code, reply: result });
  const reference = control.recovery.connectedReference;
  const matched = reference && matchesWorkReference(work, reference);
  const task = matched && reference.family === 'task-run' ? 'Task ' + reference.task_number : undefined;
  const next = matched && control.observationFresh && control.snapshot.observation?.execution.work_next_command;
  const code = [task ?? work.work_id?.kind, work.work_id?.id, work.owner, details,
    !result.recommended_next_action && next].filter(Boolean).join(' · ');
  return msg(result.execution_outcome === 'not_started' ? 'work.failedBeforeExecution' : 'work.admittedFailure', { code });
}

const failureSources = new WeakMap<WorkAttempt, { outcome: ReturnType<typeof workOutcome> }>();

export function presentWorkFailure(notifications: RunnerStatusNotifications, control: RunnerControl, attempt: WorkAttempt) {
  const { work } = attempt;
  if (!work || work.admission !== 'admitted' || work.outcome !== 'failed' || work.operation_id
    || work.termination_action || isInputDelivery(work) || attempt.uncertain) return;
  const redundant = () => same(workOutcome(work), workOutcome(attempt.work))
    && runnerOwnsPresentation(attempt.work?.presentation_disposition);
  const outcome = workOutcome(work);
  let source = failureSources.get(attempt);
  if (!source || !same(outcome, source.outcome)) {
    source = { outcome };
    failureSources.set(attempt, source);
  }
  if (!redundant()) notifications.publish(source, { tone: 'error', text: admittedFailure(control, work) }, undefined, redundant);
}

function workOutcome(work: WorkAttempt['work']) {
  if (!work) return;
  const { event_id, presentation_disposition, ...outcome } = work;
  return outcome;
}

export function presentSubmission(notifications: RunnerStatusNotifications, control: RunnerControl,
  receipt: SubmissionReceipt, name: string) {
  const { state, detail } = submissionOutcome(control, receipt, name);
  const command = 'state' in receipt && receipt.state === 'completed' && receipt.result?.command.trim().split(/\s+/)[0];
  const target = 'state' in receipt && receipt.issue?.issueId
    ? JSON.stringify([receipt.issue.connection, receipt.issue.issueId])
    : command && 'taskNumber' in receipt && receipt.taskNumber && control.authenticatedConnection
      ? JSON.stringify([control.authenticatedConnection, receipt.taskNumber]) : undefined;
  if (target && (command === '/resume' || command === '/finalize')) notifications.supersedeResume(target);
  if ('brief' in receipt && typeof detail === 'object' && detail.key === 'brief.pending') {
    notifications.remove(receipt);
  } else if (state === 'rejected') {
    const decodeError = 'notSent' in receipt ? receipt.submission?.decodeError || receipt.status?.decodeError
      : 'settlement' in receipt && receipt.admission?.state === 'submitted'
        && receipt.admission.generation === control.snapshot.features?.generation
        ? control.snapshot.features?.results.find(item => item.id === receipt.admission?.id)?.decodeError : undefined;
    const original = 'notSent' in receipt ? workOutcome(receipt.work) : undefined;
    const redundant = () => (!('notSent' in receipt) || same(original, workOutcome(receipt.work)))
      && runnerOwnsPresentation(submissionDisposition(control, receipt));
    const cancelled = 'state' in receipt && receipt.result?.ownerStatus === 'CANCELLED'
      && !operationFailed(receipt.result.task_operation);
    if (redundant()) {
      if (decodeError) notifications.publish(receipt, { text: decodeError, tone: 'error' });
      else notifications.remove(receipt);
    } else if (cancelled) {
      notifications.publish(receipt, {
        tone: 'result', text: msg('interaction.commandCancelled', { command: command || '' }),
        status: featureDetail(receipt.result),
      }, undefined, redundant);
    } else notifications.publish(receipt, {
      tone: 'error',
      resumeTarget: command === '/resume' ? target : undefined,
      text: 'notSent' in receipt && typeof detail === 'object' && detail.key === 'work.rejected'
        ? msg('lifecycle.submissionRejected', { code: detail.values?.code }) : msg('lifecycle.submissionResult', { detail }),
    }, undefined, redundant);
  } else if (state === 'not-sent') {
    const reason = 'notSent' in receipt ? featureDetail(receipt.submission) || msg('runtime.session.inputUnavailable') : detail;
    notifications.publish(receipt, { tone: 'error', text: 'notSent' in receipt
      ? msg('lifecycle.submissionBlocked', { reason }) : msg('lifecycle.submissionResult', { detail }) });
  } else if (state === 'unknown') {
    if (runnerOwnsPresentation(submissionDisposition(control, receipt))
      && !('state' in receipt && receipt.admission.state === 'outcome-unknown')
      && !('notSent' in receipt && (deliveryDiagnostic(receipt.status) || receipt.submission?.decodeError))) {
      notifications.remove(receipt);
      return;
    }
    const code = 'notSent' in receipt ? [...new Set([
      !runnerOwnsPresentation(submissionDisposition(control, receipt)) && receipt.work
        && workloadDetail({ code: receipt.work.code, reply: receipt.work.result }),
      deliveryDiagnostic(receipt.status), deliveryDiagnostic(receipt.submission),
    ].filter(Boolean))].join('\n') : undefined;
    notifications.publish(receipt, {
      text: 'notSent' in receipt ? msg('lifecycle.submissionUnverified') : msg('lifecycle.submissionResult', { detail }),
      status: code || undefined,
      tone: 'warning',
    }, true, 'state' in receipt && receipt.issue ? () => control.snapshot.state === 'disconnected' : undefined);
  } else notifications.remove(receipt);
}

export function verifyConnection(control: Pick<RunnerControl, 'authenticatedConnection' | 'snapshot'>,
  expected: RunnerControl['authenticatedConnection'], foreground: boolean) {
  const actual = control.authenticatedConnection;
  if (!actual) throw new HubError(control.snapshot.detail || msg('runtime.control.unavailable'));
  if (expected) {
    if (expected.id !== actual.id || expected.runnerSessionId !== actual.runnerSessionId)
      throw new HubError(msg('runtime.session.sessionChanged', {
        expected: expected.id + '/' + expected.runnerSessionId, actual: actual.id + '/' + actual.runnerSessionId,
      }));
    if (expected.generation !== actual.generation || expected.connectionGeneration !== actual.connectionGeneration)
      throw new HubError(msg('runtime.session.connectionChanged', {
        expected: expected.generation + '/' + expected.connectionGeneration,
        actual: actual.generation + '/' + actual.connectionGeneration,
      }));
  }
  if (foreground) throw new HubError(msg('runtime.session.foregroundConflict'));
  return actual;
}

export async function deliveryReady(control: RunnerControl, instruction: boolean,
  availability: () => 'available' | 'pending' | 'blocked' | 'unavailable' | 'foreground') {
  const ready = await control.when(() => {
    const state = availability();
    if (state === 'foreground') return 'foreground' as const;
    if (state === 'blocked' || state === 'unavailable' || control.tabClosing
      || control.snapshot.state === 'disconnected' || instruction && control.observationFailed) return false;
    if (state === 'available' && control.authenticatedConnection
      && (!instruction || control.observationFresh)) return true;
  });
  if (ready === 'foreground') throw new HubError(msg('runtime.session.foregroundConflict'));
  if (!ready) throw new HubError(control.snapshot.detail || instruction && control.observationDiagnostic
    || msg('runtime.session.inputUnavailable'));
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
