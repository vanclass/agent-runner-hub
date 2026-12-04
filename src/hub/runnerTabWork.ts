import { errorText, msg } from './i18n';
import { autoResumeOff, commandNamed, controlTiming, flattenCommands } from './runnerControl';
import type { RunnerSession } from './RunnerSessions';
import { submissionOutcome } from './runnerSubmission';

const commands = {
  interrupt: '/interrupt',
  resume: '/resume',
  configure: '/auto-resume',
  cancel: '/auto-resume off',
} as const;
export type TabWorkAction = keyof typeof commands;

export function tabWorkActions(session?: RunnerSession) {
  const control = session?.control;
  if (!session || !control?.tabCommandsAvailable || session.view.status !== 'running' || session.view.closing) return;
  const { snapshot } = control;
  const observation = snapshot.observation;
  const autoResume = flattenCommands(observation?.commands ?? [])
    .some(command => command.id === 'auto_resume' && command.visible && command.enabled);
  return {
    interrupt: commandNamed(snapshot, commands.interrupt)?.enabled === true,
    resume: commandNamed(snapshot, commands.resume)?.enabled === true,
    configure: autoResume && observation?.account_exhaustion === true && autoResumeOff(observation)
      && session.quick.autoResumeInteractionAvailable,
    cancel: autoResume && observation?.auto_resume?.enabled === true,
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
  if (!tabWorkActions(session)?.[action]) return;
  if (action === 'configure') return session.quick.configureAutoResume();
  const { control, quick } = session;
  const generation = control.snapshot.features?.generation;
  try {
    const attempt = await control.command(commands[action]);
    if (attempt.state === 'pending') {
      await control.when(() => attempt.state !== 'pending' || undefined, controlTiming.completionMs);
    }
    if (attempt.state === 'pending') return quick.showCommandDetail(msg('config.receiptUnknown'));
    const outcome = submissionOutcome(control, attempt, session.view.name);
    if (action !== 'cancel' || outcome.state !== 'delivered') return quick.showCommandDetail(outcome.detail);
    if (attempt.result?.ownerStatus !== 'SUCCESS') {
      const code = attempt.result?.code || attempt.result?.ownerStatus;
      return quick.showCommandDetail(code ? msg('config.requestFailed', { code }) : msg('config.receiptUnknown'));
    }
    const confirmed = await control.when(() => control.snapshot.state === 'disconnected'
      || control.snapshot.features?.generation !== generation ? false
      : control.observationFresh && autoResumeOff(control.snapshot.observation) ? true : undefined, controlTiming.refreshMs);
    quick.showCommandDetail(msg(confirmed ? 'tabMenu.autoResumeCancelled' : 'tabMenu.autoResumeUnconfirmed'));
  } catch (reason) { quick.showCommandDetail(errorText(reason)); }
}
