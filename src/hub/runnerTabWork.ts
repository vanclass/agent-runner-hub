import { errorText, msg } from './i18n';
import { autoResumeOff } from './runnerControl';
import { controlTiming, submitRunnerFeature, type AuthenticatedRunnerConnection } from './runnerControlTransport';
import type { FeatureResult, FinalizeRequest } from './runnerConfigContract';
import { operationFailed } from './runnerWork';
import type { DetachInspection } from './RunnerDetach';
import { record, same, workloadDetail } from './runnerConfigContract';
import type { RunnerSession } from './RunnerSession';
import { runnerOwnsPresentation, submissionOutcome } from './runnerSubmission';
import type { WorkloadActionResult } from './RunnerWorkloadAction';
import { settlementCandidate, type ExportSelection } from './workloadManagement';

const commands = {
  run: '/run',
  interrupt: '/interrupt',
  resume: '/resume',
  report: '/report',
  finalize: '/finalize',
  configure: '/auto-resume',
  cancel: '/auto-resume off',
} as const;
export type TabWorkAction = keyof typeof commands;

export async function detachTabWork(session: RunnerSession, inspection: DetachInspection, recent?: ExportSelection) {
  const { control, quick } = session;
  const { connection } = inspection;
  const reference = control.detachments.reference;
  const serial = control.snapshot.observationSerial;
  const { delivery, outcome } = await control.detachments.detach(inspection, recent);
  const sameConnection = () => same(connection, control.authenticatedConnection);
  if (!sameConnection()) {
    if ('state' in delivery && delivery.state === 'not-sent' && !delivery.recoveryFailure)
      session.showDiagnostic(delivery.detail || msg('tabMenu.detachStale'), 'warning');
    return;
  }
  const result = 'result' in delivery ? delivery.result : undefined;
  const detail = result ? workloadDetail(result) : 'detail' in delivery ? delivery.detail : undefined;
  if (outcome === 'detached') {
    quick.feedback.showCommandDetail('');
    const detached = control.recovery.lastDetachedTask;
    if (detached?.project && same(detached.reference, reference)
      && control.snapshot.features?.workloadActions?.operations.includes('workload.settle'))
      void settlementCandidate(detached, connection, session.installationRoot);
    // The release receipt proves ownership, but carries no resulting configuration.
    const { observation } = control.snapshot;
    const stillBound = inspection.selection.run_mode === 'issue-run'
      && observation?.issue_run_execution?.issue_run_id === inspection.selection.workload_id;
    if (!control.observationFresh || serial === control.snapshot.observationSerial || stillBound
      || control.config.pendingSettings.run_mode != null)
      await control.fresh().catch(reason => {
        if (sameConnection()) quick.feedback.showCommandDetail(errorText(reason), undefined, 'warning');
      });
    return;
  }
  if ('recoveryFailure' in delivery && delivery.recoveryFailure) return;
  const notSent = !('result' in delivery) && delivery.state === 'not-sent';
  if (outcome === 'rejected') {
    return quick.feedback.showCommandDetail(detail ? msg('tabMenu.detachFailedDetail', { detail })
      : (notSent && delivery.detail) || msg('tabMenu.detachFailed'));
  }
  const intent = control.recovery.lastDetached;
  if (intent?.state !== 'detaching' || !same(intent.reference, reference)) return;
  const message = detail ? msg('tabMenu.detachUnknownDetail', { detail }) : msg('tabMenu.detachUnknown');
  control.recovery.reportDetach(intent, message);
  if (!control.observationFresh || serial === control.snapshot.observationSerial)
    await control.fresh().catch(() => {});
  if (!sameConnection() || control.recovery.lastDetached !== intent) return;
  const ownership = await control.recovery.inspectOwnership(intent.reference);
  if (!sameConnection() || !ownership) return;
  control.recovery.reportDetach(intent, msg('tabMenu.detachOwnership', {
    result: message,
    ownership: msg(ownership === 'available' ? 'tabMenu.detachRecoveryAvailable' : 'tabMenu.detachRecoveryInUse'),
  }));
}

function approvalAvailable(control: Pick<RunnerSession['control'], 'snapshot' | 'recovery'>) {
  const capability = control.snapshot.features?.workloadActions;
  return capability?.version === 1 && capability.operations.includes('workload.finalize.inspect')
    && capability.operations.includes('workload.finalize')
    && control.snapshot.coverage?.includes('work.operation.changed')
    && control.recovery.connectedReference?.family === 'task-run';
}

export function projectTabWork(control: Pick<RunnerSession['control'], 'snapshot' | 'authenticatedConnection'
  | 'commands' | 'taskTabActionPending' | 'recovery' | 'operations' | 'work'>,
  command: RunnerSession['control']['tabCommand'], submitting: boolean, recoveryIdle: boolean, autoResumeInteraction: boolean) {
  const { observation } = control.snapshot;
  const enabled = (action: TabWorkAction) => command(commands[action]).state === 'available';
  const designBusy = (observation?.run_mode === 'design-run' || observation?.run_mode === 'art-run')
    && (submitting || control.commands.designCommandPending || control.commands.designWorkPending);
  const taskFree = !control.taskTabActionPending && !control.operations.processing && !submitting;
  return {
    run: observation?.run_mode !== 'language-run' && !designBusy && !!control.authenticatedConnection && control.commands.canRunTyped && enabled('run')
      && (observation?.run_mode !== 'design-run' && observation?.run_mode !== 'art-run'
        || control.commands.productReady && !control.work.hasUnresolvedAttempts),
    interrupt: enabled('interrupt'),
    resume: observation?.run_mode !== 'language-run' && !designBusy && (observation?.run_mode !== 'task-run' || taskFree)
      && (observation?.run_mode !== 'design-run' || !!observation.design_run?.domain)
      && (observation?.run_mode !== 'art-run' || !!observation.art_run?.operation) && enabled('resume'),
    report: observation?.run_mode === 'issue-run' && !!control.authenticatedConnection && taskFree && enabled('report')
      && (observation.issue_run_execution_ownership ?? observation.issue_run_execution)?.issue_run_id || undefined,
    finalize: !!control.authenticatedConnection && taskFree && enabled('finalize') && approvalAvailable(control),
    settle: taskFree && recoveryIdle && control.snapshot.features?.workloadActions?.operations.includes('workload.settle')
      ? control.recovery.lastDetachedTask : undefined,
    configure: enabled('configure') && observation?.account_exhaustion === true && autoResumeOff(observation)
      && autoResumeInteraction,
    cancel: enabled('cancel') && observation?.auto_resume?.enabled === true,
  };
}

export function interruptContext(session: RunnerSession) {
  const { control } = session, { snapshot } = control;
  const work = control.work.current?.work;
  const identity = work && !work.terminal && work.work_id
    ? [work.run_mode, work.work_id, work.execution_id] : undefined;
  const interpreter = snapshot.observation?.issue_run_execution?.interpreter;
  return JSON.stringify([control.sessionId, snapshot.features?.generation, snapshot.subscription, control.authenticatedConnection,
    snapshot.observation?.run_mode, snapshot.observation?.execution,
    identity ?? interpreter ?? snapshot.observationSerial]);
}

export function presentTabSettlement({ presentation, quick }: RunnerSession, source: object, result: WorkloadActionResult) {
  if (result.outcome === 'settled' || result.outcome === 'cancelled') {
    presentation.notifications.remove(source);
    return quick.feedback.showCommandDetail('');
  }
  const code = result.diagnostic?.failure_code ?? result.diagnostic?.actual_result;
  const detail = [...new Set(['workload.settle', result.outcome, code, result.diagnostic?.actual_result,
    result.diagnostic?.recommended_next_action].filter(Boolean))].join(' · ');
  if (result.outcome === 'outcome_unknown') {
    const diagnostic = [...new Set([code, result.diagnostic?.actual_result,
      result.diagnostic?.recommended_next_action].filter(Boolean))].join(' · ') || detail;
    return quick.feedback.showCommandDetail(msg('runtime.session.deliveryFailure', { diagnostic }), source, 'warning');
  }
  quick.feedback.showCommandDetail(msg('config.requestFailed', { code: detail }), source);
}

async function finalizeReceipt(control: RunnerSession['control'], connection: AuthenticatedRunnerConnection,
  request: FinalizeRequest, admitted?: () => void) {
  // The control stream is already subscribed. Its retained results include responses
  // that reached the renderer before the native admission promise resolved.
  const admission = await submitRunnerFeature(connection.id, 'workload_actions', request);
  if (admission.state !== 'submitted' || admission.generation !== connection.generation) return;
  if (same(connection, control.authenticatedConnection)) admitted?.();
  return control.when(() => {
    if (!same(connection, control.authenticatedConnection)) return false;
    const result = control.snapshot.features?.results.find(r => r.id === admission.id
      && r.feature === 'workload_actions' && r.operation === request.operation);
    if (result && !['sending', 'queued', 'pending-interaction'].includes(result.state)) return result;
  }, controlTiming.completionMs);
}

export async function runTabFinalize(session: RunnerSession, connection: AuthenticatedRunnerConnection, ownsTab: () => boolean) {
  const { control } = session;
  if (!ownsTab() || !same(connection, control.authenticatedConnection) || !session.actions.work?.finalize) return;
  const reference = control.recovery.connectedReference;
  if (reference?.family !== 'task-run') return;
  const current = () => ownsTab() && same(connection, control.authenticatedConnection);
  const finish = control.beginTaskTabAction();
  if (!finish) return;
  session.presentation.pages.follow();
  const fields = { api_version: 1, connection_generation: connection.connectionGeneration } as const;
  const feedback = session.quick.feedback;
  const failed = (result: FeatureResult) => result.state !== 'accepted'
    || record(result.reply) && operationFailed(result.reply.task_operation);
  const fail = (code?: string | null) => feedback.showCommandDetail(code
    ? msg('config.requestFailed', { code: 'Task ' + reference.task_number + ' · /finalize · ' + code })
    : msg('runtime.references.receiptUnknown'), undefined, code ? 'error' : 'warning');
  try {
    const inspection = await finalizeReceipt(control, connection, { ...fields, operation: 'workload.finalize.inspect' });
    if (!current()) return;
    if (!inspection) return fail();
    if (inspection.state !== 'accepted' || inspection.phase !== 'completed') return fail(workloadDetail(inspection));
    const selection = record(inspection.reply) && inspection.reply.selection;
    if (!record(selection) || Object.keys(selection).length !== 4 || selection.session_id !== connection.runnerSessionId
      || selection.task_number !== reference.task_number || selection.task_workload_id !== reference.task_workload_id
      || typeof selection.evidence !== 'string' || !selection.evidence.trim()
      || !same(reference, control.recovery.connectedReference) || !approvalAvailable(control)
      || control.operations.processing || session.view.submitting
      || session.actions.command(commands.finalize).state !== 'available') return fail('FINALIZE_SELECTION_CHANGED');
    const result = await finalizeReceipt(control, connection, { ...fields, operation: 'workload.finalize',
      approved: true, selection: { session_id: selection.session_id, task_number: selection.task_number,
        task_workload_id: selection.task_workload_id, evidence: selection.evidence } }, () => {
        if (!current()) return;
        session.presentation.notifications.supersedeResume(JSON.stringify([control.authenticatedConnection, reference.task_number]));
        feedback.showCommandDetail('');
      });
    if (!current()) return;
    if (!result || result.state === 'outcome-unknown') {
      // A local timeout can precede both publication and the final receipt. Keep
      // observing the original request without flagging confirmed work as unsent.
      const notice = {};
      if (!control.operations.observedPending)
        feedback.showCommandDetail(msg('runtime.references.receiptUnknown'), notice, 'warning');
      if (result && result.phase === 'queued') {
        void control.when(() => {
          if (!current()) return false;
          const late = control.snapshot.features?.results.find(r => r.id === result.id
            && r.feature === result.feature && r.operation === result.operation);
          if (!late) return false;
          if (late.phase === 'completed') return late;
        }).then(late => {
          if (!late || !current() || late.state === 'outcome-unknown') return;
          session.presentation.notifications.remove(notice);
          feedback.showCommandDetail('');
          if (failed(late)) fail(workloadDetail(late) || 'FINALIZE_REJECTED');
        });
      }
      await control.fresh().catch(() => {});
    } else if (failed(result)) fail(workloadDetail(result) || 'FINALIZE_REJECTED');
  } catch {
    if (current()) {
      fail();
      await control.fresh().catch(() => {});
    }
  } finally { finish(); }
}

export async function runTabWork(session: RunnerSession, action: Exclude<TabWorkAction, 'finalize'>) {
  if (!session.actions.work?.[action]) return;
  const target = session.actions.work[action];
  if (action !== 'report') session.presentation.pages.follow();
  if (action === 'configure') return session.quick.confirmation.configureAutoResume();
  const { control, quick } = session;
  const generation = control.snapshot.features?.generation;
  try {
    if (action === 'run') {
      const pending = control.commands.runTyped('');
      const attempt = await pending;
      await control.when(() => attempt.settlement);
      session.presentSubmission(attempt);
      if (attempt.settlement?.state === 'unknown') void control.when(() => {
        if (control.snapshot.features?.generation !== generation) return false;
        session.presentSubmission(attempt);
        if (attempt.settlement?.state !== 'unknown') return true;
      });
      return quick.feedback.showCommandDetail('');
    }
    const attempt = await control.commands.command(commands[action], () => session.actions.work?.[action] === target);
    if (attempt.issue) {
      // Reuse the same notice for the queue, timeout, acknowledgement and late receipt.
      void control.when(() => {
        session.presentSubmission(attempt);
        const { state } = submissionOutcome(control, attempt, session.view.name);
        if (state !== 'pending' && state !== 'unknown') return true;
      });
      return quick.feedback.showCommandDetail('');
    }
    if (attempt.state === 'pending') {
      await control.when(() => attempt.state !== 'pending' || undefined, controlTiming.completionMs);
    }
    const outcome = submissionOutcome(control, attempt, session.view.name);
    if (outcome.state !== 'delivered') {
      session.presentSubmission(attempt);
      if (attempt.state === 'unknown' || attempt.state === 'pending') void control.when(() => {
        if (control.snapshot.features?.generation !== generation) return false;
        session.presentSubmission(attempt);
        if (attempt.state !== 'unknown' && attempt.state !== 'pending') return true;
      });
      return quick.feedback.showCommandDetail('');
    }
    if (action !== 'cancel') return quick.feedback.showCommandDetail('');
    if (attempt.result?.ownerStatus !== 'SUCCESS') {
      const code = attempt.result?.code || attempt.result?.ownerStatus;
      if (!runnerOwnsPresentation(attempt.result?.presentation_disposition))
        return quick.feedback.showCommandDetail(code ? msg('config.requestFailed', { code }) : msg('config.receiptUnknown'));
      return;
    }
    const confirmed = await control.when(() => control.snapshot.state === 'disconnected'
      || control.snapshot.features?.generation !== generation ? false
      : control.observationFresh && autoResumeOff(control.snapshot.observation) ? true : undefined, controlTiming.refreshMs);
    quick.feedback.showCommandDetail(confirmed ? '' : msg('tabMenu.autoResumeUnconfirmed'), undefined, 'warning');
  } catch (reason) { quick.feedback.showCommandDetail(errorText(reason)); }
}
