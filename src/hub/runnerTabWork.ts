import { errorText, msg } from './i18n';
import { autoResumeOff, controlTiming, detachOutcome, type DetachInspection } from './runnerControl';
import { record, same } from './runnerConfigContract';
import { publishedAutoResumeResult } from './RunnerQuickConfig';
import type { RunnerSession } from './RunnerSessions';
import { submissionOutcome } from './runnerSubmission';

const commands = {
  run: '/run',
  interrupt: '/interrupt',
  resume: '/resume',
  configure: '/auto-resume',
  cancel: '/auto-resume off',
} as const;
export type TabWorkAction = keyof typeof commands;

export async function detachTabWork(session: RunnerSession, inspection: DetachInspection) {
  const { control, quick } = session;
  const { selection, connection } = inspection;
  const reference = control.recovery.connectedReference ?? control.recovery.saved?.reference;
  const exact = reference?.family === 'task-run' && selection.run_mode === reference.family
    ? reference.task_workload_id === selection.workload_id
    : reference?.family === 'issue-run' && selection.run_mode === reference.family
      && reference.issue_run_id === selection.workload_id;
  const serial = control.snapshot.observationSerial;
  quick.showCommandDetail(msg('tabMenu.detaching'));
  const delivery = await control.detach(inspection);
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
  if (outcome === 'detached' && control.recovery.code === 'RECOVERY_SAVE_FAILED')
    return quick.showCommandDetail(session.recoveryFailureDetail ?? msg('tabMenu.detachUnknown'));
  if (outcome === 'detached')
    return quick.showCommandDetail(msg('tabMenu.detached'));
  const notSent = !('result' in delivery) && delivery.state === 'not-sent';
  if (outcome === 'rejected') {
    return quick.showCommandDetail(detail ? msg('tabMenu.detachFailedDetail', { detail })
      : (notSent && delivery.detail) || msg('tabMenu.detachFailed'));
  }
  quick.showCommandDetail(detail ? msg('tabMenu.detachUnknownDetail', { detail }) : msg('tabMenu.detachUnknown'));
  if (!sameConnection() || control.snapshot.state !== 'ready') return;
  if (!control.observationFresh || serial === control.snapshot.observationSerial)
    await control.fresh().catch(() => {});
  if (!sameConnection()) return;
  await control.recovery.refreshConnected();
  if (!sameConnection() || !exact || !reference) return;
  const ownership = await control.recovery.inspectOwnership(reference);
  if (!sameConnection() || !ownership) return;
  if (ownership === 'in_use' && same(reference, control.recovery.connectedReference))
    control.restoreDetachInspection(inspection);
  quick.showCommandDetail(msg('tabMenu.detachOwnership', {
    result: detail ? msg('tabMenu.detachUnknownDetail', { detail }) : msg('tabMenu.detachUnknown'),
    ownership: msg(ownership === 'available' ? 'tabMenu.detachRecoveryAvailable' : 'tabMenu.detachRecoveryInUse'),
  }));
}

export function tabWorkActions(session?: RunnerSession) {
  if (!session || session.view.status !== 'running' || session.view.closing) return;
  const { control } = session;
  const { observation } = control.snapshot;
  return {
    run: observation?.run_mode === 'issue-run' && !!control.authenticatedConnection
      && control.canRunTyped && control.canRunTabCommand(commands.run),
    interrupt: control.canRunTabCommand(commands.interrupt),
    resume: control.canRunTabCommand(commands.resume),
    configure: control.canRunTabCommand(commands.configure) && observation?.account_exhaustion === true && autoResumeOff(observation)
      && session.quick.autoResumeInteractionAvailable,
    cancel: control.canRunTabCommand(commands.cancel) && observation?.auto_resume?.enabled === true,
  };
}

export function interruptContext(session: RunnerSession) {
  const { control } = session, { snapshot } = control;
  const work = control.work.current?.work;
  const identity = work && !work.terminal && work.work_id
    ? [work.run_mode, work.work_id, work.execution_id] : undefined;
  const interpreter = snapshot.observation?.issue_run_execution?.interpreter;
  return JSON.stringify([control.sessionId, snapshot.features?.generation, snapshot.subscription,
    snapshot.observation?.run_mode, snapshot.observation?.execution,
    identity ?? interpreter ?? snapshot.observationSerial]);
}

export async function runTabWork(session: RunnerSession, action: TabWorkAction) {
  if (action === 'configure') return session.quick.configureAutoResume();
  const { control, quick } = session;
  const generation = control.snapshot.features?.generation;
  try {
    if (action === 'run') {
      if (!tabWorkActions(session)?.run) return;
      const pending = control.runTyped('');
      quick.showCommandDetail(msg('brief.runRequesting'));
      const attempt = await pending;
      await control.when(() => attempt.settlement);
      return quick.showCommandDetail(submissionOutcome(control, attempt, session.view.name).detail);
    }
    const attempt = await control.command(commands[action]);
    if (attempt.state === 'pending') {
      await control.when(() => attempt.state !== 'pending' || undefined, controlTiming.completionMs);
    }
    if (attempt.state === 'pending') return quick.showCommandDetail(msg('config.receiptUnknown'));
    const outcome = submissionOutcome(control, attempt, session.view.name);
    if (outcome.state !== 'delivered') {
      const published = action === 'cancel' && attempt.state === 'completed' && publishedAutoResumeResult(attempt.result);
      return quick.showCommandDetail(published ? '' : outcome.detail);
    }
    if (action !== 'cancel') return quick.showCommandDetail('');
    if (attempt.result?.ownerStatus !== 'SUCCESS') {
      const code = attempt.result?.code || attempt.result?.ownerStatus;
      return quick.showCommandDetail(code ? msg('config.requestFailed', { code }) : msg('config.receiptUnknown'));
    }
    const confirmed = await control.when(() => control.snapshot.state === 'disconnected'
      || control.snapshot.features?.generation !== generation ? false
      : control.observationFresh && autoResumeOff(control.snapshot.observation) ? true : undefined, controlTiming.refreshMs);
    quick.showCommandDetail(confirmed ? '' : msg('tabMenu.autoResumeUnconfirmed'));
  } catch (reason) { quick.showCommandDetail(errorText(reason)); }
}
