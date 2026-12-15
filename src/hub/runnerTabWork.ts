import { errorText, msg } from './i18n';
import { autoResumeOff } from './runnerControl';
import { controlTiming, type AuthenticatedRunnerConnection } from './runnerControlTransport';
import { detachOutcome, type DetachInspection } from './RunnerDetach';
import { record, same } from './runnerConfigContract';
import type { RunnerSession } from './RunnerSession';
import { runnerOwnsPresentation, submissionOutcome } from './runnerSubmission';
import type { WorkloadActionResult } from './RunnerWorkloadAction';
import { settlementCandidate, type ExportSelection } from './workloadManagement';

const commands = {
  run: '/run',
  interrupt: '/interrupt',
  resume: '/resume',
  finalize: '/finalize',
  configure: '/auto-resume',
  cancel: '/auto-resume off',
} as const;
export type TabWorkAction = keyof typeof commands;

export async function detachTabWork(session: RunnerSession, inspection: DetachInspection, recent?: ExportSelection) {
  const { control, quick } = session;
  const { selection, connection } = inspection;
  const reference = control.recovery.connectedReference ?? control.recovery.saved?.reference;
  const exact = reference?.family === 'task-run' && selection.run_mode === reference.family
    ? reference.task_workload_id === selection.workload_id
    : reference?.family === 'issue-run' && selection.run_mode === reference.family
      && reference.issue_run_id === selection.workload_id;
  const serial = control.snapshot.observationSerial;
  const delivery = await control.detachments.detach(inspection, recent);
  const sameConnection = () => control.sessionId === connection.id
    && control.snapshot.features?.generation === connection.generation
    && control.snapshot.runnerSessionId === connection.runnerSessionId
    && control.snapshot.presentationGeneration === connection.connectionGeneration;
  const result = 'result' in delivery ? delivery.result : undefined;
  const reply = record(result?.reply) ? result.reply : undefined;
  const detail = [result?.code || reply?.owner_status || (!('result' in delivery) ? delivery.detail : undefined),
    reply?.failed_step ?? reply?.step, reply?.actual_result, reply?.recommended_next_action]
    .filter((value): value is string => typeof value === 'string' && !!value).join(' · ');
  const outcome = detachOutcome(delivery, selection);
  if (outcome === 'detached') {
    const detached = control.recovery.lastDetachedTask;
    if (detached?.project && same(detached.reference, reference) && same(connection, control.authenticatedConnection)
      && control.snapshot.features?.workloadActions?.operations.includes('workload.settle'))
      void settlementCandidate(detached, connection, session.installationRoot);
    return;
  }
  if ('recoveryFailure' in delivery && delivery.recoveryFailure) return;
  const notSent = !('result' in delivery) && delivery.state === 'not-sent';
  if (outcome === 'rejected') {
    return quick.feedback.showCommandDetail(detail ? msg('tabMenu.detachFailedDetail', { detail })
      : (notSent && delivery.detail) || msg('tabMenu.detachFailed'));
  }
  const notice = result ?? delivery;
  quick.feedback.showCommandDetail(detail ? msg('tabMenu.detachUnknownDetail', { detail }) : msg('tabMenu.detachUnknown'), notice);
  if (!sameConnection() || control.snapshot.state !== 'ready') return;
  if (!control.observationFresh || serial === control.snapshot.observationSerial)
    await control.fresh().catch(() => {});
  if (!sameConnection()) return;
  await control.recovery.refreshConnected();
  if (!sameConnection() || !exact || !reference) return;
  const ownership = await control.recovery.inspectOwnership(reference);
  if (!sameConnection() || !ownership) return;
  if (ownership === 'in_use' && same(reference, control.recovery.connectedReference))
    control.detachments.restoreDetachInspection(inspection);
  quick.feedback.showCommandDetail(msg('tabMenu.detachOwnership', {
    result: detail ? msg('tabMenu.detachUnknownDetail', { detail }) : msg('tabMenu.detachUnknown'),
    ownership: msg(ownership === 'available' ? 'tabMenu.detachRecoveryAvailable' : 'tabMenu.detachRecoveryInUse'),
  }), notice);
}

export function projectTabWork(control: Pick<RunnerSession['control'], 'snapshot' | 'authenticatedConnection'
  | 'commands' | 'taskTabActionPending' | 'recovery'>,
  command: RunnerSession['control']['tabCommand'], submitting: boolean, recoveryIdle: boolean, autoResumeInteraction: boolean) {
  const { observation } = control.snapshot;
  const enabled = (action: TabWorkAction) => command(commands[action]).state === 'available';
  const taskFree = !control.taskTabActionPending && !submitting;
  return {
    run: !!control.authenticatedConnection && control.commands.canRunTyped && enabled('run'),
    interrupt: enabled('interrupt'),
    resume: enabled('resume'),
    finalize: !!control.authenticatedConnection && taskFree && enabled('finalize'),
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
  if (result.outcome === 'settled' || result.outcome === 'cancelled' || result.outcome === 'retained') {
    presentation.notifications.remove(source);
    return quick.feedback.showCommandDetail('');
  }
  const code = result.diagnostic?.failure_code ?? result.diagnostic?.actual_result;
  if (result.outcome === 'outcome_unknown' && code === 'CONTROL_COMPLETION_TIMEOUT')
    return quick.feedback.showCommandDetail(msg('runtime.session.deliveryFailure', { diagnostic: code }), source);
  quick.feedback.showCommandDetail(typeof code === 'string' ? msg('config.requestFailed', { code }) : msg('config.receiptUnknown'), source);
}

export async function runTabFinalize(session: RunnerSession, connection: AuthenticatedRunnerConnection, ownsTab: () => boolean) {
  const { control } = session;
  if (!ownsTab() || !same(connection, control.authenticatedConnection) || !session.actions.work?.finalize) return;
  const finish = control.beginTaskTabAction();
  if (!finish) return;
  try {
    await runTabWork(session, 'finalize');
  } finally { finish(); }
}

export async function runTabWork(session: RunnerSession, action: TabWorkAction) {
  if (action !== 'finalize' && !session.actions.work?.[action]) return;
  session.presentation.pages.follow();
  if (action === 'configure') return session.quick.confirmation.configureAutoResume();
  const { control, quick } = session;
  const generation = control.snapshot.features?.generation;
  try {
    if (action === 'run') {
      const pending = control.commands.runTyped('');
      const attempt = await pending;
      await control.when(() => attempt.settlement);
      session.presentSubmission(attempt);
      return quick.feedback.showCommandDetail('');
    }
    const origin = control.authenticatedConnection;
    const attempt = await control.commands.command(commands[action], () => action === 'finalize'
      ? session.actions.command(commands.finalize).state === 'available' : !!session.actions.work?.[action]);
    if (attempt.state === 'pending') {
      const timeout = action === 'finalize' ? undefined : controlTiming.completionMs;
      await control.when(() => attempt.state !== 'pending' || undefined, timeout);
    }
    if (attempt.state === 'pending') return quick.feedback.showCommandDetail(msg('config.receiptUnknown'));
    const outcome = submissionOutcome(control, attempt, session.view.name);
    if (outcome.state !== 'delivered') {
      const present = () => {
        const result = attempt.result;
        if (action === 'finalize' && result?.phase === 'completed' && result.ownerStatus === 'CANCELLED'
          && result.task_operation?.kind === 'finalize' && result.task_operation.outcome === 'cancelled') {
          session.presentation.notifications.remove(attempt);
          // The cancellation receipt can precede Runner clearing its confirmation flag.
          const attention = control.snapshot.observation?.attention;
          if (origin && same(origin, control.authenticatedConnection)
            && attention?.termination_confirmation_active && !attention.foreground_interaction_active)
            void control.fresh().catch(() => {});
          return;
        }
        session.presentSubmission(attempt);
      };
      present();
      if (attempt.state === 'unknown' && attempt.result?.code === 'CONTROL_COMPLETION_TIMEOUT') {
        void control.when(() => attempt.state !== 'unknown' ? true
          : control.snapshot.state === 'disconnected' || control.snapshot.features?.generation !== generation
            ? false : undefined).then(settled => {
          if (settled) present();
        });
      }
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
    quick.feedback.showCommandDetail(confirmed ? '' : msg('tabMenu.autoResumeUnconfirmed'));
  } catch (reason) { quick.feedback.showCommandDetail(errorText(reason)); }
}
