import type { RunnerObservation } from './runnerControl';
import type { RunnerSession, RunnerSessions } from './RunnerSessions';
import { issueUserAction, workKey, type WorkAttempt, type WorkObservation, type WorkSuccess } from './runnerWork';
import { selectedNotificationSound, type NotificationCategory, type NotificationSound, type NotificationSoundSelections } from './notificationSounds';

type Outcome = 'workCompleted' | 'workInterrupted';
type Request = { scope: string; keys: string[]; revision?: number };
type TabState = { outcomes: Set<string>; request?: Request };

export type WorkCompletion = {
  tabId: string;
  workId: string;
  tabName: string;
  runMode: string;
  project?: string;
  revision?: string;
  completedAt: number;
};

function userRequest(attempt: WorkAttempt | undefined, observation: RunnerObservation): Request | undefined {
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

  const { attention, execution } = observation;
  if (!attempt || !work || work.run_mode !== observation.run_mode || !work.started_event_id || attempt.uncertain || work.terminal) {
    if (execution.lifecycle_state === 'INTERACTIVE_READY' && !execution.owned_execution_alive
      && !attention.awaiting_user_command_reason && !attention.restart_confirmation_required) return { scope: '', keys: [] };
    return;
  }
  const scope = workKey(attempt, work);
  if (attention.restart_confirmation_required) return { scope, keys: ['restart_confirmation'] };
  const reason = attention.awaiting_user_command_reason;
  if (execution.lifecycle_state === 'AWAITING_USER_COMMAND'
    && ['authentication_recovery', 'model_recovery', 'capacity_exhausted'].includes(reason)) return { scope, keys: [reason] };
  if (work.run_mode === 'task-run' && execution.lifecycle_state === 'REPAIR_EXHAUSTED') return { scope, keys: ['repair_exhausted'] };
  if (attention.account_setup_required) return { scope, keys: ['account_setup'] };
  if (!reason && !attention.foreground_interaction_active && attention.suspension_status === 'inactive') return { scope, keys: [] };
}

export class HubWorkNotifications {
  private readonly tabs = new Map<string, TabState>();

  constructor(private readonly selections: () => NotificationSoundSelections,
    private readonly play: (sound: NotificationSound) => Promise<boolean>,
    private readonly completed: (work: WorkCompletion) => void) {}

  notify(category: NotificationCategory) {
    const sound = selectedNotificationSound(this.selections(), category);
    if (sound !== null) void this.play(sound).catch(() => {});
  }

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
          if (request) this.observeRequest(this.tabState(view.id), request);
        }
        const abnormalExit = (view.status === 'failed' || view.status === 'exited')
          && typeof view.exitCode === 'number' && view.exitCode !== 0;
        const evidence = current?.work;
        if (!current || !evidence || evidence.terminal || !work.isPresented(current)
          || !work.hasLiveObservation(current) || !work.hasConfirmedStart(current)) continue;
        const interrupted = !current.uncertain && evidence.state === 'incomplete' && evidence.outcome === 'incomplete'
          && evidence.run_mode === observation?.run_mode && observation.attention.restart_confirmation_required
          && observation.attention.awaiting_user_command_reason === 'interrupt_exec_run_exited';
        // A process exit can settle a previously started Work without another Work observation.
        if (interrupted || abnormalExit && ['execution_started', 'active'].includes(evidence.state) && evidence.outcome === 'pending')
          this.notifyOutcome(view.id, 'workInterrupted', workKey(current, evidence));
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
    if (settledSuccess) this.notifyOutcome(view.id, 'workCompleted', workKey(attempt, work));
    if (success) this.showCompletion(session, work, success);
    if (attempt.uncertain) return;
    if ((work.state === 'failed' && work.outcome === 'failed' && (work.terminal || work.owner === 'task_lifecycle')
      || work.terminal && work.state === 'interrupted' && work.outcome === 'interrupted')
      && control.work.hasConfirmedStart(attempt))
      this.notifyOutcome(view.id, 'workInterrupted', workKey(attempt, work));
  }

  private tabState(id: string) {
    let state = this.tabs.get(id);
    if (!state) { state = { outcomes: new Set() }; this.tabs.set(id, state); }
    return state;
  }

  private notifyOutcome(tabId: string, category: Outcome, workId: string) {
    const { outcomes } = this.tabState(tabId);
    const key = category + ':' + workId;
    if (outcomes.has(key)) return;
    outcomes.add(key);
    this.notify(category);
  }

  private showCompletion({ view, control }: RunnerSession, work: WorkObservation, { workId, revision }: WorkSuccess) {
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const target = observation?.run_mode === work.run_mode ? observation.target : undefined;
    this.completed({ tabId: view.id, workId, tabName: view.name, runMode: work.run_mode,
      project: target?.binding_state === 'bound' ? target.project || undefined : undefined,
      ...(revision !== undefined ? { revision } : {}), completedAt: Date.now() });
  }

  private observeRequest(state: TabState, request: Request) {
    const previous = state.request?.scope === request.scope ? state.request : undefined;
    if (previous?.revision !== undefined && request.revision !== undefined && request.revision < previous.revision) return;
    state.request = request;
    if (request.keys.some(key => !previous?.keys.includes(key))) this.notify('userRequest');
  }
}
