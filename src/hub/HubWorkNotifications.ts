import { checkpoint, retained } from './hubAttachment';
import type { RunnerObservation } from './runnerControl';
import type { RunnerSession } from './RunnerSession';
import type { RunnerSessions } from './RunnerSessions';
import { issueUserAction, taskPreparationFailed, workKey, type WorkAttempt, type WorkSuccess } from './runnerWork';
import type { DesktopNotification } from './desktopNotifications';
import type { DispatchNotification } from './notificationDispatch';

type Outcome = 'workCompleted' | 'workInterrupted';
type Request = { scope: string; keys: string[]; revision?: number };
type TabState = { completed: Set<string>; interruptions: Set<string>; nextCard: number;
  attention?: string[]; request?: Request };

export type RunnerNotice = {
  tabId: string;
  eventId: string | number;
  category: Outcome | 'userRequest';
  tabName: string;
  runMode: string;
  project?: string;
  revision?: string;
  preparation?: { resumable: boolean; code: string };
};

function attentionRequests(observation: RunnerObservation): string[] {
  const { attention, execution } = observation;
  const reason = attention.awaiting_user_command_reason;
  const keys: string[] = [];
  if (attention.account_setup_required) keys.push('account_setup');
  if (attention.termination_confirmation_active) keys.push('termination_confirmation');
  if ((attention.restart_confirmation_required || execution.lifecycle_state === 'AWAITING_RESTART_CONFIRMATION')
    && reason !== 'interrupt_exec_run_exited' && reason !== 'interrupt_exec_run_survived') keys.push('restart_confirmation');
  if (execution.lifecycle_state === 'AWAITING_USER_COMMAND'
    && ['authentication_recovery', 'model_recovery', 'capacity_exhausted'].includes(reason)) keys.push(reason);
  return keys;
}

function workRequest(attempt: WorkAttempt | undefined, observation: RunnerObservation): Request | undefined {
  const work = attempt?.work;
  if (observation.run_mode === 'issue-run') {
    const signal = observation.issue_run_user_action;
    const bound = work?.run_mode === 'issue-run' && (!work.terminal || work.work_id?.id === signal?.issue_run_id);
    const status = issueUserAction(bound ? attempt : undefined, observation);
    if (status === 'unknown' || !signal) return;
    if (status === 'required' && bound && work.terminal) return;
    return { scope: 'issue:' + signal.issue_run_id, revision: signal.state_revision ?? undefined,
      keys: status === 'required' ? signal.requirements.map(r => JSON.stringify([r.kind, r.request_key, r.request_version])) : [] };
  }

  const signal = observation.subagent_run;
  if (attempt && !attempt.uncertain && work?.run_mode === 'subagent-run' && observation.run_mode === work.run_mode
    && work.work_id?.kind === 'subagent_turn' && signal && signal.session_state !== 'unverified'
    && signal.subagent_run_id === work.work_id.id && signal.invocation_id === work.execution_id)
    return { scope: workKey(attempt, work),
      keys: signal.session_state === 'output_correction_required' ? ['output_correction_required'] : [] };
}

export class HubWorkNotifications {
  private readonly tabs = new Map<string, TabState>();

  constructor(private readonly dispatch: DispatchNotification,
    private readonly card: (notice: RunnerNotice) => DesktopNotification) {}

  subscribe(sessions: Pick<RunnerSessions, 'subscribe' | 'subscribeWork' | 'getSnapshot' | 'get'>) {
    const unsubscribeWork = sessions.subscribeWork((session, attempt, success) => this.observeWork(session, attempt, success));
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
        if (observation) this.observeRequests(session, current, observation);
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
      for (const [id, state] of this.tabs) {
        if (visible.has(id)) this.save(id, state);
        else {
          this.tabs.delete(id);
          void checkpoint('notices:' + id, undefined);
        }
      }
    };
    const unsubscribe = sessions.subscribe(observe);
    observe();
    return () => { unsubscribeWork(); unsubscribe(); };
  }

  private observeWork(session: RunnerSession, attempt: WorkAttempt, success?: WorkSuccess) {
    const { view, control } = session;
    const work = attempt.work;
    if (!work || view.closing || control.tabClosing) return;
    const key = workKey(attempt, work);
    if (success) this.complete(session, work.run_mode, success.workId, success.revision);
    if (attempt.uncertain) return;
    if (work.run_mode === 'task-run' && work.admission === 'admitted' && !work.started_event_id) {
      // The observation survives allocation even when the Task identity changes from null.
      const preparationKey = JSON.stringify(['preparation', attempt.identity, work.observation_id]);
      if (taskPreparationFailed(work)) {
        this.interrupt(session, work.run_mode, preparationKey, { resumable: !work.terminal, code: work.code });
      } else if (work.outcome === 'pending' && work.state === 'instruction_admitted' && !work.result) {
        this.tabs.get(view.id)?.interruptions.delete(preparationKey);
      }
      return;
    }
    if (!control.work.hasConfirmedStart(attempt) || work.run_mode === 'subagent-run' && !work.terminal) return;
    const typedIssue = work.work_id?.kind === 'issue' ? control.typedRun.startedIssue(work.work_id.id) : undefined;
    if (work.outcome === 'pending' && ['execution_started', 'active'].includes(work.state) && !typedIssue?.lifecycle_terminal)
      this.tabs.get(view.id)?.interruptions.delete(key);
    if (work.state === 'failed' && work.outcome === 'failed' && (work.terminal || work.owner === 'task_lifecycle')
      || work.outcome === 'interrupted' && (work.terminal && work.state === 'interrupted'
        || work.state === 'suspended' && ['task_suspension', 'issue_user_pause'].includes(work.owner)))
      this.interrupt(session, work.run_mode, key);
  }

  private save(id: string, state: TabState) {
    return checkpoint('notices:' + id, { ...state, completed: [...state.completed],
      interruptions: [...state.interruptions] });
  }

  private tabState(id: string) {
    let state = this.tabs.get(id);
    if (!state) {
      const saved = retained<Omit<TabState, 'completed' | 'interruptions'> & {
        completed: string[]; interruptions: string[];
      }>('notices:' + id);
      state = { nextCard: 0, ...saved, completed: new Set(saved?.completed), interruptions: new Set(saved?.interruptions) };
      this.tabs.set(id, state);
    }
    return state;
  }

  private complete(session: RunnerSession, runMode: string, key: string, revision?: string) {
    const { completed } = this.tabState(session.view.id);
    if (completed.has(key)) return;
    completed.add(key);
    this.deliver(session, runMode, 'workCompleted', { completionKey: key, revision });
  }

  private interrupt(session: RunnerSession, runMode: string, key: string, preparation?: RunnerNotice['preparation']) {
    const { interruptions } = this.tabState(session.view.id);
    if (interruptions.has(key)) return;
    interruptions.add(key);
    this.deliver(session, runMode, 'workInterrupted', { preparation });
  }

  private deliver({ view, control }: RunnerSession, runMode: string, category: RunnerNotice['category'],
    { completionKey, revision, preparation }: Pick<RunnerNotice, 'revision' | 'preparation'> & { completionKey?: string } = {}) {
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const target = observation?.run_mode === runMode ? observation.target : undefined;
    const eventId = completionKey ?? ++this.tabState(view.id).nextCard;
    const popup = this.card({ tabId: view.id, eventId, tabName: view.name, runMode, category,
      project: target?.binding_state === 'bound' ? target.project || undefined : undefined,
      revision, preparation });
    void this.save(view.id, this.tabState(view.id)).then(() => this.dispatch({ popup, sound: category })).catch(console.error);
  }

  private observeRequests(session: RunnerSession, attempt: WorkAttempt | undefined, observation: RunnerObservation) {
    const state = this.tabState(session.view.id);
    const attention = attentionRequests(observation);
    const newAttention = attention.some(key => !state.attention?.includes(key));
    state.attention = attention;

    const request = workRequest(attempt, observation);
    const previous = request?.scope === state.request?.scope ? state.request : undefined;
    let newRequest = false;
    if (request && !(previous?.revision !== undefined && request.revision !== undefined && request.revision < previous.revision)) {
      state.request = request;
      newRequest = request.keys.some(key => !previous?.keys.includes(key));
    }
    if (newAttention || newRequest) this.deliver(session, observation.run_mode, 'userRequest');
  }
}
