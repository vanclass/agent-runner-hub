import { checkpoint, retained } from './hubAttachment';
import type { RunnerObservation, TaskUserAction } from './runnerControl';
import type { WorkObservation } from './runnerWork';
import type { RunnerSession } from './RunnerSession';
import type { RunnerSessions } from './RunnerSessions';
import { issueUserAction, taskPreparationFailed, workKey, type TaskOperation, type WorkAttempt, type WorkSuccess } from './runnerWork';
import type { DesktopNotification } from './desktopNotifications';
import type { DispatchNotification } from './notificationDispatch';

type Outcome = 'workCompleted' | 'workInterrupted';
type Request = { scope: string; keys: string[]; revision?: number };
type PendingSuspension = {
  key: string; workload: string; execution: string; observationId: string;
  runner?: string | null; generation?: number; serial: number;
};
type TabState = { completed: Set<string>; interruptions: Set<string>; nextCard: number;
  pendingSuspensions?: PendingSuspension[];
  attention?: string[]; request?: Request; taskActions?: string[]; cards?: { id: string; keys: string[] }[] };

function actionKey(workload: string, execution: string) {
  return JSON.stringify(['task-action', workload, execution]);
}

export type RunnerNotice = {
  tabId: string;
  eventId: string | number;
  category: Outcome | 'userRequest';
  tabName: string;
  runMode: string;
  project?: string;
  revision?: string;
  operation?: TaskOperation;
  action?: TaskUserAction;
  preparation?: { resumable: boolean; code: string };
};

function interruptionReason(reason?: string) {
  return reason === 'interrupt_exec_run_exited' || reason === 'interrupt_exec_run_survived';
}

function attentionRequests(observation: RunnerObservation, control: RunnerSession['control']): string[] {
  const { attention, execution } = observation;
  const reason = attention.awaiting_user_command_reason;
  const keys: string[] = [];
  if (attention.account_setup_required) keys.push('account_setup');
  const response = control.snapshot.activity === 'attention';
  const processing = control.operations.processing || control.snapshot.results.some(result =>
    ['/finalize', '/settle'].includes(result.command) && result.phase !== 'completed'
    && ['queued', 'sending', 'outcome-unknown'].includes(result.state));
  if (attention.termination_confirmation_active && (!processing || response)) keys.push('termination_confirmation');
  if (!response && (processing || observation.task_operations && control.snapshot.activity === 'running')) return keys;
  if ((attention.restart_confirmation_required || execution.lifecycle_state === 'AWAITING_RESTART_CONFIRMATION')
    && !interruptionReason(reason)) keys.push('restart_confirmation');
  if (execution.lifecycle_state === 'AWAITING_USER_COMMAND'
    && ['authentication_recovery', 'model_recovery', 'capacity_exhausted'].includes(reason)) keys.push(reason);
  if (response && attention.foreground_interaction_active && !keys.length
    && !control.taskUserAction && observation.issue_run_user_action?.status !== 'required'
    && observation.subagent_run?.session_state !== 'output_correction_required') keys.push('foreground');
  return keys;
}

function workRequest(attempt: WorkAttempt | undefined, observation: RunnerObservation): Request | undefined {
  const work = attempt?.work;
  if (observation.run_mode === 'issue-run') {
    const signal = observation.issue_run_user_action;
    const bound = work?.run_mode === 'issue-run' && (!work.terminal || work.work_id?.id === signal?.issue_run_id);
    const status = issueUserAction(bound ? attempt : undefined, observation);
    if (status === 'unknown' || !signal) return;
    if (bound && work.terminal) return { scope: 'issue:' + signal.issue_run_id, keys: [] };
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
    private readonly card: (notice: RunnerNotice) => DesktopNotification,
    private readonly dismiss: (matches: (notice: DesktopNotification) => boolean) => void) {}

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
        for (const [key, item] of session.control.operations.takeOutcomes()) {
          if (item.outcome === 'succeeded') {
            const revision = typeof item.published_revision === 'string' && item.published_revision.trim()
              ? item.published_revision : undefined;
            this.complete(session, 'task-run', key, revision, item);
          } else if (['failed', 'retained', 'rejected'].includes(item.outcome))
            this.interrupt(session, 'task-run', key, undefined, item);
        }
        if (observation) this.observeRequests(session, current, observation);
        else if (view.status === 'failed' || view.status === 'exited') this.retire(view.id, []);
        // Typed /run owns a separate committed lifecycle receipt, even when there is no Work entry.
        for (const run of session.control.typedRun.observedRuns) {
          if (!run.lifecycle_terminal || run.initiation_status !== 'started') continue;
          const key = JSON.stringify(['issue', run.issue_run_id, '']);
          if (run.lifecycle_status === 'finalized' && run.terminal_reason === 'issue_run_finalized') {
            this.complete(session, 'issue-run', key);
            work.observeIssueSuccess(key);
          } else if (run.lifecycle_status === 'aborted' && !snapshot.observation?.task_operations) this.interrupt(session, 'issue-run', key);
        }
        const evidence = current?.work;
        if (!current || !evidence || evidence.terminal || !work.isPresented(current)
          || !work.hasLiveObservation(current) || !work.hasConfirmedStart(current)) continue;
        const reason = observation?.attention.awaiting_user_command_reason;
        const interrupted = evidence.interruption_event_id === undefined && !evidence.termination_action
          && evidence.run_mode !== 'subagent-run' && !current.uncertain
          && ['incomplete', 'suspended'].includes(evidence.state)
          && evidence.outcome === 'incomplete' && evidence.run_mode === observation?.run_mode
          && interruptionReason(reason);
        const abnormalExit = (view.status === 'failed' || view.status === 'exited')
          && typeof view.exitCode === 'number' && view.exitCode !== 0;
        // Abnormal exit can justify a notification while authoritative Work is still pending.
        if (interrupted || abnormalExit && ['execution_started', 'active'].includes(evidence.state) && evidence.outcome === 'pending')
          this.interruptWork(session, evidence, workKey(current, evidence));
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
    if (work.run_mode === 'task-run') {
      const state = this.tabState(view.id);
      // A resumed or replaced attempt cannot be resolved by a later execution's suspension.
      if (state.pendingSuspensions?.length) {
        state.pendingSuspensions = state.pendingSuspensions.filter(item => {
          if (item.observationId !== work.observation_id) return true;
          return !work.terminal && !work.termination_action && item.execution === work.execution_id
            && ['suspended', 'incomplete'].includes(work.state);
        });
      }
    }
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
    if (!control.work.hasConfirmedStart(attempt) || work.termination_action || work.operation_id) return;
    if (work.interruption_event_id !== undefined) {
      if (work.interruption_event_id > work.started_event_id && work.outcome === 'interrupted')
        this.interruptWork(session, work, JSON.stringify(['interrupt', attempt.identity,
          control.snapshot.runnerSessionId, work.observation_id, work.interruption_event_id]));
      if (work.outcome === 'interrupted') return;
    }
    if (work.run_mode === 'subagent-run' && !work.terminal) return;
    const typedIssue = work.work_id?.kind === 'issue' ? control.typedRun.startedIssue(work.work_id.id) : undefined;
    if (work.outcome === 'pending' && ['execution_started', 'active'].includes(work.state) && !typedIssue?.lifecycle_terminal)
      this.tabs.get(view.id)?.interruptions.delete(key);
    if (work.state === 'failed' && work.outcome === 'failed' && (work.terminal || work.owner === 'task_lifecycle')
      || work.outcome === 'interrupted' && (work.terminal && work.state === 'interrupted'
        || work.state === 'suspended' && ['task_suspension', 'issue_user_pause'].includes(work.owner)))
      this.interruptWork(session, work, key);
  }

  private interruptWork(session: RunnerSession, work: WorkObservation, key: string) {
    if (work.run_mode !== 'task-run' || work.work_id?.kind !== 'task'
      || !['suspended', 'incomplete'].includes(work.state)) return this.interrupt(session, work.run_mode, key);

    const { control, view } = session;
    const state = this.tabState(view.id);
    if (state.interruptions.has(key) || state.pendingSuspensions?.some(item => item.key === key)) return;
    const { runnerSessionId, presentationGeneration, observationSerial } = control.snapshot;
    const item = { key, workload: work.work_id.id, execution: work.execution_id, observationId: work.observation_id,
      runner: runnerSessionId, generation: presentationGeneration, serial: observationSerial ?? 0 };
    if (this.matchesAction(item, state, control.taskUserAction)) {
      state.interruptions.add(key);
      return;
    }
    (state.pendingSuspensions ??= []).push(item);
    void this.save(view.id, state);
    // Only observed evidence resolves the incident. A failed read leaves it pending for the next update.
    void control.fresh().catch(() => {});
  }

  private matchesAction(item: PendingSuspension, state: TabState, action?: TaskUserAction) {
    return action?.task_workload_id === item.workload && (!item.execution || item.execution === action.exec_run_id)
      || !!item.execution && state.taskActions?.includes(actionKey(item.workload, item.execution));
  }

  private reconcileSuspensions(session: RunnerSession, state: TabState, observation: RunnerObservation) {
    const { snapshot, taskUserAction } = session.control;
    if (!state.pendingSuspensions?.length || snapshot.deliveryIncomplete || !snapshot.runnerSessionId) return;
    const { attention } = observation;
    const ordinary = !snapshot.observationFailure && observation.run_mode === 'task-run'
      && attention.task_user_action === null && (attention.suspension_status === 'active'
        || interruptionReason(attention.awaiting_user_command_reason));
    const ready: string[] = [];
    state.pendingSuspensions = state.pendingSuspensions.filter(item => {
      if (item.runner && item.runner !== snapshot.runnerSessionId) return false;
      if (this.matchesAction(item, state, taskUserAction)) state.interruptions.add(item.key);
      else if (ordinary && ((snapshot.presentationGeneration ?? 0) > (item.generation ?? 0)
        || (snapshot.observationSerial ?? 0) > item.serial)) ready.push(item.key);
      else return true;
      return false;
    });
    for (const key of ready) this.interrupt(session, 'task-run', key);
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

  private complete(session: RunnerSession, runMode: string, key: string, revision?: string, operation?: TaskOperation) {
    const { completed } = this.tabState(session.view.id);
    if (completed.has(key)) return;
    completed.add(key);
    this.deliver(session, runMode, 'workCompleted', { completionKey: key, revision, operation });
  }

  private claimInterruption(tab: string, key: string) {
    const state = this.tabState(tab);
    if (state.interruptions.has(key)) return;
    state.interruptions.add(key);
    return state;
  }

  private interrupt(session: RunnerSession, runMode: string, key: string, preparation?: RunnerNotice['preparation'], operation?: TaskOperation) {
    if (this.claimInterruption(session.view.id, key))
      this.deliver(session, runMode, 'workInterrupted', { preparation, operation });
  }

  private deliver({ view, control }: RunnerSession, runMode: string, category: RunnerNotice['category'],
    { completionKey, revision, preparation, operation, keys, action }: Pick<RunnerNotice, 'revision' | 'preparation' | 'operation' | 'action'>
      & { completionKey?: string; keys?: string[] } = {}) {
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const target = observation?.run_mode === runMode ? observation.target : undefined;
    const eventId = completionKey ?? ++this.tabState(view.id).nextCard;
    const popup = this.card({ tabId: view.id, eventId, tabName: view.name, runMode, category,
      project: target?.binding_state === 'bound' ? target.project || undefined : undefined,
      revision, preparation, operation, action });
    const state = this.tabState(view.id);
    if (keys) (state.cards ??= []).push({ id: popup.id, keys });
    void this.save(view.id, state).then(() => {
      if (this.tabs.get(view.id) === state && (!keys || state.cards?.some(item => item.id === popup.id)))
        this.dispatch({ popup, sound: category });
    }).catch(console.error);
  }

  private retire(id: string, active: string[]) {
    const state = this.tabs.get(id);
    if (!state?.cards) return;
    state.cards = state.cards.filter(card => {
      card.keys = card.keys.filter(key => active.includes(key));
      if (card.keys.length) return true;
      this.dismiss(notice => notice.id === card.id);
      return false;
    });
  }

  private observeRequests(session: RunnerSession, attempt: WorkAttempt | undefined, observation: RunnerObservation) {
    const state = this.tabState(session.view.id);
    this.reconcileSuspensions(session, state, observation);
    const attention = attentionRequests(observation, session.control);
    const request = workRequest(attempt, observation);
    const previous = state.request;
    const keys = (attention: string[], request?: Request) => [...attention,
      ...(request?.keys.map(key => JSON.stringify([request.scope, key])) ?? [])];
    const old = keys(state.attention ?? [], previous);
    if (request) {
      if (request.scope !== previous?.scope || previous.revision === undefined
        || request.revision === undefined || request.revision >= previous.revision) state.request = request;
    } else if (attempt?.work?.terminal && (previous?.scope === 'issue:' + attempt.work.work_id?.id
        || previous?.scope === workKey(attempt, attempt.work))
      || !['issue-run', 'subagent-run'].includes(observation.run_mode)
      || previous?.scope.startsWith('issue:') !== (observation.run_mode === 'issue-run')) state.request = undefined;
    state.attention = attention;
    const active = keys(attention, state.request);
    const added = active.filter(key => !old.includes(key));
    const action = session.control.taskUserAction;
    if (action) {
      const key = actionKey(action.task_workload_id, action.exec_run_id);
      active.push(key);
      const seen = state.taskActions ??= [];
      if (!seen.includes(key)) {
        seen.push(key);
        this.deliver(session, observation.run_mode, 'userRequest', { keys: [key], action });
      }
    }
    this.retire(session.view.id, active);
    if (added.length) this.deliver(session, observation.run_mode, 'userRequest', { keys: added });
  }
}
