import type { RunnerObservation } from './runnerControl';
import type { RunnerSession, RunnerSessions } from './RunnerSessions';
import { issueUserAction, workKey, type WorkAttempt, type WorkSuccess } from './runnerWork';
import type { DesktopNotification } from './desktopNotifications';
import type { DispatchNotification } from './notificationDispatch';

type Outcome = 'workCompleted' | 'workInterrupted';
type Request = { scope: string; keys: string[]; revision?: number };
type TabState = { completed: Set<string>; interruptions: Set<string>; nextCard: number; request?: Request };

export type RunnerNotice = {
  tabId: string;
  eventId: string | number;
  category: Outcome | 'userRequest';
  tabName: string;
  runMode: string;
  project?: string;
  revision?: string;
};

function userRequest(attempt: WorkAttempt | undefined, observation: RunnerObservation): Request | undefined {
  const work = attempt?.work;
  const { attention, execution } = observation;
  if (attention.account_setup_required) return { scope: 'account', keys: ['account_setup'] };
  if (observation.run_mode === 'issue-run') {
    const signal = observation.issue_run_user_action;
    const bound = work?.run_mode === 'issue-run' && (!work.terminal || work.work_id?.id === signal?.issue_run_id);
    const status = issueUserAction(bound ? attempt : undefined, observation);
    if (status === 'unknown' || !signal) return;
    if (status === 'required' && bound && work.terminal) return;
    return { scope: 'issue:' + signal.issue_run_id, revision: signal.state_revision ?? undefined,
      keys: status === 'required' ? signal.requirements.map(r => JSON.stringify([r.kind, r.request_key, r.request_version])) : [] };
  }

  const reason = attention.awaiting_user_command_reason;
  if (attempt && work && !attempt.uncertain && subagentOutputCorrectionRequired(work, observation))
    return { scope: workKey(attempt, work), keys: ['output_correction_required'] };
  // These exact recovery signals can require intervention before any Work has started.
  const scope = observation.run_mode;
  if (attention.restart_confirmation_required && reason !== 'interrupt_exec_run_exited')
    return { scope, keys: ['restart_confirmation'] };
  if (execution.lifecycle_state === 'AWAITING_USER_COMMAND'
    && ['authentication_recovery', 'model_recovery', 'capacity_exhausted'].includes(reason)) return { scope, keys: [reason] };
  if (scope === 'task-run' && ['REPAIR_EXHAUSTED', 'MERGE_REQUIRED'].includes(execution.lifecycle_state))
    return { scope, keys: [execution.lifecycle_state] };
  if (!reason && !attention.foreground_interaction_active && attention.suspension_status === 'inactive') return { scope, keys: [] };
}

function subagentOutputCorrectionRequired(work: NonNullable<WorkAttempt['work']>, observation: RunnerObservation) {
  const signal = observation.subagent_run;
  return work.run_mode === 'subagent-run' && observation.run_mode === work.run_mode && work.work_id?.kind === 'subagent_turn'
    && signal?.session_state === 'output_correction_required' && signal.subagent_run_id === work.work_id.id
    && signal.invocation_id === work.execution_id;
}

export class HubWorkNotifications {
  private readonly tabs = new Map<string, TabState>();

  constructor(private readonly dispatch: DispatchNotification,
    private readonly card: (notice: RunnerNotice) => DesktopNotification) {}

  subscribe(sessions: Pick<RunnerSessions, 'subscribe' | 'subscribeWork' | 'getSnapshot' | 'get'>) {
    const unsubscribeWork = sessions.subscribeWork((session, attempt, settledSuccess, success) =>
      this.observeWork(session, attempt, settledSuccess, success));
    const observe = () => {
      const visible = new Set<string>();
      for (const view of sessions.getSnapshot()) {
        const session = sessions.get(view.id);
        if (!session) continue;
        visible.add(view.id);
        if (view.closing || session.control.tabClosing) continue;
        const { work, observationFresh, snapshot } = session.control;
        const observation = view.status === 'running' && observationFresh ? snapshot.observation : undefined;
        const current = work.current;
        if (observation) {
          const request = userRequest(current, observation);
          if (request) this.observeRequest(session, observation.run_mode, request);
        }
        // Typed /run owns a separate committed lifecycle receipt, even when there is no Work entry.
        for (const run of session.control.typedRun.observedRuns) {
          if (!run.lifecycle_terminal || run.initiation_status !== 'started') continue;
          const key = JSON.stringify(['issue', run.issue_run_id, '']);
          if (run.lifecycle_status === 'finalized' && run.terminal_reason === 'issue_run_finalized') {
            this.complete(session, 'issue-run', key);
            work.observeIssueSuccess(key);
          } else if (run.lifecycle_status === 'aborted') this.interrupt(session, 'issue-run', key);
        }
        const evidence = current?.work;
        if (!current || !evidence || evidence.terminal || !work.isPresented(current)
          || !work.hasLiveObservation(current) || !work.hasConfirmedStart(current)) continue;
        const reason = observation?.attention.awaiting_user_command_reason;
        const interrupted = evidence.run_mode !== 'subagent-run' && !current.uncertain
          && ['incomplete', 'suspended'].includes(evidence.state)
          && evidence.outcome === 'incomplete' && evidence.run_mode === observation?.run_mode
          && (reason === 'interrupt_exec_run_exited' || reason === 'interrupt_exec_run_survived');
        const abnormalExit = (view.status === 'failed' || view.status === 'exited')
          && typeof view.exitCode === 'number' && view.exitCode !== 0;
        // Abnormal exit can justify a notification while authoritative Work is still pending.
        if (interrupted || abnormalExit && ['execution_started', 'active'].includes(evidence.state) && evidence.outcome === 'pending')
          this.interrupt(session, evidence.run_mode, workKey(current, evidence));
      }
      for (const id of this.tabs.keys()) if (!visible.has(id)) this.tabs.delete(id);
    };
    const unsubscribe = sessions.subscribe(observe);
    observe();
    return () => { unsubscribeWork(); unsubscribe(); };
  }

  private observeWork(session: RunnerSession, attempt: WorkAttempt, settledSuccess: boolean, success?: WorkSuccess) {
    const { view, control } = session;
    const work = attempt.work;
    if (!work || view.closing || control.tabClosing) return;
    const key = workKey(attempt, work);
    if (work.run_mode === 'task-run') {
      if (success) this.deliver(session, work.run_mode, 'workCompleted', false, success.workId, success.revision);
      if (settledSuccess) this.complete(session, work.run_mode, key);
    } else if (success) this.complete(session, work.run_mode, key);
    if (attempt.uncertain) return;
    if (!control.work.hasConfirmedStart(attempt) || work.run_mode === 'subagent-run' && !work.terminal) return;
    if (work.outcome === 'pending' && ['execution_started', 'active'].includes(work.state))
      this.tabs.get(view.id)?.interruptions.delete(key);
    if (work.state === 'failed' && work.outcome === 'failed' && (work.terminal || work.owner === 'task_lifecycle')
      || work.outcome === 'interrupted' && (work.terminal && work.state === 'interrupted'
        || work.state === 'suspended' && ['task_suspension', 'issue_user_pause'].includes(work.owner)))
      this.interrupt(session, work.run_mode, key);
  }

  private tabState(id: string) {
    let state = this.tabs.get(id);
    if (!state) { state = { completed: new Set(), interruptions: new Set(), nextCard: 0 }; this.tabs.set(id, state); }
    return state;
  }

  private complete(session: RunnerSession, runMode: string, key: string) {
    const { completed } = this.tabState(session.view.id);
    if (completed.has(key)) return;
    completed.add(key);
    if (runMode === 'task-run') this.dispatch({ sound: 'workCompleted' });
    else this.deliver(session, runMode, 'workCompleted', true, key);
  }

  private interrupt(session: RunnerSession, runMode: string, key: string) {
    const { interruptions } = this.tabState(session.view.id);
    if (interruptions.has(key)) return;
    interruptions.add(key);
    this.deliver(session, runMode, 'workInterrupted');
  }

  private deliver({ view, control }: RunnerSession, runMode: string, category: RunnerNotice['category'],
    withSound = true, completionKey?: string, revision?: string) {
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const target = observation?.run_mode === runMode ? observation.target : undefined;
    const eventId = completionKey ?? ++this.tabState(view.id).nextCard;
    const popup = this.card({ tabId: view.id, eventId, tabName: view.name, runMode, category,
      project: target?.binding_state === 'bound' ? target.project || undefined : undefined,
      revision });
    this.dispatch({ popup, sound: withSound ? category : undefined });
  }

  private observeRequest(session: RunnerSession, runMode: string, request: Request) {
    const state = this.tabState(session.view.id);
    const previous = state.request?.scope === request.scope ? state.request : undefined;
    if (previous?.revision !== undefined && request.revision !== undefined && request.revision < previous.revision) return;
    state.request = request;
    if (request.keys.some(key => !previous?.keys.includes(key))) this.deliver(session, runMode, 'userRequest');
  }
}
