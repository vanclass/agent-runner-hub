import { errorText, msg } from './i18n';
import { autoResumeOff, controlTiming, detachOutcome, type DetachConnection, type DetachInspection } from './runnerControl';
import { record, same } from './runnerConfigContract';
import { publishedAutoResumeResult } from './RunnerQuickConfig';
import type { RunnerSession } from './RunnerSessions';
import { submissionOutcome } from './runnerSubmission';
import { RunnerWorkloadAction, type WorkloadActionResult } from './RunnerWorkloadAction';
import { actionDelivery, workloadResult, type Candidates, type ExportSelection } from './workloadManagement';
import type { DetachedRecovery } from './RunnerRecovery';

const commands = {
  run: '/run',
  interrupt: '/interrupt',
  resume: '/resume',
  finalize: '/finalize',
  settle: '/settle',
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
  quick.showCommandDetail(msg('tabMenu.detaching'));
  const delivery = await control.detach(inspection, recent);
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
    finalize: !!control.authenticatedConnection && !control.taskTabActionPending && !session.view.submitting
      && observation?.run_mode === 'task-run' && control.snapshot.activity === 'suspended'
      && control.canRunTabCommand(commands.finalize),
    settle: !control.taskTabActionPending && !session.view.submitting && control.recoveryIdle
      ? control.recovery.lastDetachedTask : undefined,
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

async function settlementCandidate(session: RunnerSession, { project, reference }: DetachedRecovery) {
  if (!project || reference.family !== 'task-run'
    || !session.control.snapshot.features?.workloadActions?.operations.includes('workload.settle')) return;
  const { rows } = await workloadResult<Candidates>('actions.discover',
    { scope: { kind: 'task-run', project }, action: 'settle' }, session.installationRoot);
  const matches = rows.filter(row => {
    const fields = actionDelivery('settle', row)?.fields;
    const selection = fields?.selection;
    // Runner's candidate ID is the workspace path followed by @ and the workload ID.
    return row.workload?.kind === 'task-run' && row.workload.identity === reference.task_number
      && same(row.origin, project) && same(fields?.project, project) && record(selection)
      && typeof selection.candidate_id === 'string' && selection.candidate_id.endsWith('@' + reference.task_workload_id)
      && typeof selection.evidence === 'string' && /^[0-9a-f]{64}$/.test(selection.evidence);
  });
  if (matches.length === 1) return matches[0];
}

function presentSettlement(session: RunnerSession, detached: DetachedRecovery, result: WorkloadActionResult) {
  const { control, quick } = session;
  if (result.outcome === 'settled') {
    control.recovery.retireSettled(detached);
    return quick.showCommandDetail('');
  }
  if (result.outcome === 'cancelled' || result.outcome === 'retained') return quick.showCommandDetail('');
  const code = result.diagnostic?.failure_code ?? result.diagnostic?.actual_result;
  quick.showCommandDetail(typeof code === 'string' ? msg('config.requestFailed', { code }) : msg('config.receiptUnknown'));
}

export async function runTabTaskAction(session: RunnerSession, action: 'finalize' | 'settle',
  connection: DetachConnection, ownsTab: () => boolean, detached?: DetachedRecovery) {
  const { control, quick } = session;
  const current = () => ownsTab() && same(connection, control.authenticatedConnection);
  const work = tabWorkActions(session);
  if (!current() || (action === 'finalize' ? !work?.finalize : !detached || work?.settle !== detached)) return;
  const finish = control.beginTaskTabAction();
  if (!finish) return;
  try {
    if (!detached) return await runTabWork(session, action);
    quick.showCommandDetail(msg('tabMenu.findingSettlement'));
    const candidate = await settlementCandidate(session, detached).catch(() => undefined);
    if (!current() || control.recovery.lastDetachedTask !== detached || !control.recoveryIdle || session.view.submitting) {
      if (ownsTab()) quick.showCommandDetail(msg('runtime.session.ownershipChanged'));
      return;
    }
    if (!candidate) {
      quick.showCommandDetail('');
      return await runTabWork(session, action);
    }
    const delivery = new RunnerWorkloadAction({ id: crypto.randomUUID(), action: 'settle', candidate },
      () => quick.showCommandDetail(''));
    const result = await delivery.execute(control, current, () => {}, 'terminal');
    if (ownsTab()) presentSettlement(session, detached, result);
    const late = await delivery.finalReceipt;
    if (late && current() && control.recovery.lastDetached === detached) presentSettlement(session, detached, late);
  } catch (reason) {
    if (ownsTab()) quick.showCommandDetail(errorText(reason));
  } finally { finish(); }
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
      const timeout = action === 'finalize' || action === 'settle' ? undefined : controlTiming.completionMs;
      await control.when(() => attempt.state !== 'pending' || undefined, timeout);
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
