import { checkpoint, retained } from './hubAttachment';
import { record } from './runnerConfigContract';
import { requestLabel, type RequestKind } from './runModeLabel';
import type { RunnerObservation } from './runnerControl';
import type { RunnerSession } from './RunnerSession';
import type { ChangedTabs, RunnerSessions } from './RunnerSessions';
import {
  bindsSubagent, browserAuthentication, issueUserAction, provisionalSubagentInvocation, taskPreparationFailed, workKey,
  type TaskOperation, type WorkAttempt, type WorkObservation, type WorkCompletion,
} from './runnerWork';
import type { DesktopNotification } from './desktopNotifications';
import type { DispatchNotification } from './notificationDispatch';

type Outcome = 'workCompleted' | 'workInterrupted';
type Request = { scope: string; keys: string[]; revision?: number; workId?: string };
type WorkProgress = {
  event: number; owner: number; start: number; workId?: string; execution?: string;
  provisionalInvocation?: string; incident?: number; slot?: string;
  groupSlots?: string[];
};
type RequestCard = { id: string; keys: string[]; scope?: string; slot?: string };
type TabState = { completed: Set<string>; interruptions: Set<string>; nextCard: number;
  progress: Record<string, WorkProgress>; order: number;
  runnerSessionId?: string; attention?: string[]; request?: Request; cards?: RequestCard[] };

export type RunnerNotice = {
  tabId: string;
  eventId: string | number;
  replacement?: DesktopNotification['replacement'];
  category: Outcome | 'userRequest';
  partial?: boolean;
  requestContext?: () => string;
  requestActive?: () => boolean;
  runnerSessionId?: string;
  tabName: string;
  runMode: string;
  project?: string;
  revision?: string;
  operation?: TaskOperation;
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
    && observation.issue_run_user_action?.status !== 'required' && !browserAuthentication(observation)
    && observation.subagent_run?.session_state !== 'output_correction_required') keys.push('foreground');
  return keys;
}

function workRequest(attempt: WorkAttempt | undefined, observation: RunnerObservation): Request | undefined {
  const work = attempt?.work;
  const authentication = browserAuthentication(observation);
  if (authentication) return { scope: observation.run_mode, keys: [authentication.request_id] };
  if (observation.run_mode === 'issue-run') {
    const signal = observation.issue_run_user_action;
    const bound = work?.run_mode === 'issue-run' && (!work.terminal || work.work_id?.id === signal?.issue_run_id);
    const status = issueUserAction(bound ? attempt : undefined, observation);
    if (status === 'unknown' || !signal) return;
    const workId = JSON.stringify(['issue', signal.issue_run_id, '']);
    if (bound && work.terminal && work.owner_revision >= Number(signal.state_revision))
      return { scope: 'issue:' + signal.issue_run_id, workId, keys: [], revision: work.owner_revision };
    return { scope: 'issue:' + signal.issue_run_id, workId, revision: signal.state_revision ?? undefined,
      keys: status === 'required' ? signal.requirements.map(r => JSON.stringify([r.kind, r.work_group_id, r.request_key, r.request_version])) : [] };
  }

  const signal = observation.subagent_run;
  if (attempt && !attempt.uncertain && work?.run_mode === 'subagent-run' && observation.run_mode === work.run_mode
    && work.work_id?.kind === 'subagent_turn' && signal && signal.session_state !== 'unverified'
    && signal.subagent_run_id === work.work_id.id && signal.invocation_id === work.execution_id)
    return { scope: workKey(attempt, work), workId: workKey(attempt, work),
      keys: signal.session_state === 'output_correction_required' ? ['output_correction_required'] : [] };
}

function interruptions(work: WorkObservation, after: number) {
  const latest = work.interruption_event_id;
  const events = new Map<number, string>();
  if (!latest || latest <= after || work.outcome !== 'interrupted') return events;
  if (work.run_mode === 'issue-run' && record(work.result) && Array.isArray(work.result.interruptions)) {
    for (const item of work.result.interruptions) {
      if (!record(item) || typeof item.work_group_id !== 'string') continue;
      const id = item.interruption_event_id;
      if (typeof id === 'number' && Number.isSafeInteger(id) && id > after && id <= latest)
        events.set(id, item.work_group_id);
    }
  }
  // The row also represents the newest remaining scope, including unscoped pauses.
  if (!events.has(latest)) events.set(latest, '');
  return events;
}

function progressFor(state: TabState, attempt: WorkAttempt) {
  const work = attempt.work;
  if (!work) return;
  const { event_id: event, owner_revision: owner, started_event_id: start, execution_id: execution } = work;
  const occurrence = JSON.stringify([attempt.identity?.session, attempt.identity?.generation, work.run_mode, work.observation_id]);
  let progress = state.progress[occurrence];
  if (progress && (event < progress.event || owner < progress.owner || progress.start && start !== progress.start)) return;
  const workId = work.work_id ? workKey(attempt, work) : undefined;
  if (!progress || progress.execution && execution && progress.execution !== execution) {
    progress = state.progress[occurrence] = { event, owner, start, workId, execution };
  }
  if (progress.workId && progress.workId !== workId) {
    // The Run may bind before the invocation appears in execution_id.
    const fillsExecution = !progress.execution && execution && work.work_id?.kind === 'subagent_turn'
      && progress.workId === workKey(attempt, { ...work, execution_id: '' });
    if (event === progress.event || !fillsExecution && !bindsSubagent(progress.provisionalInvocation, work)) return;
  }
  progress.provisionalInvocation = provisionalSubagentInvocation(work);
  Object.assign(progress, { event, owner, start, workId });
  if (execution) progress.execution = execution;
  // Allocation can supply the Task ID and execution after a preparation failure.
  const slot = JSON.stringify([occurrence, workId, start, execution]);
  return { progress, slot };
}

export class HubWorkNotifications {
  private readonly tabs = new Map<string, TabState>();
  // A later publication for any tab retries these checkpoints.
  private readonly unsaved = new Set<string>();

  constructor(private readonly dispatch: DispatchNotification,
    private readonly card: (notice: RunnerNotice) => DesktopNotification,
    private readonly dismiss: (matches: (notice: DesktopNotification) => boolean) => void) {}

  subscribe(sessions: Pick<RunnerSessions, 'subscribe' | 'subscribeWork' | 'getSnapshot' | 'get'>) {
    const unsubscribeWork = sessions.subscribeWork((session, attempt, success) => this.observeWork(session, attempt, success));
    const observe = (changed?: ChangedTabs) => {
      const visible = new Set<string>();
      for (const view of sessions.getSnapshot()) {
        if (changed && !changed.has(view.id)) continue;
        const session = sessions.get(view.id);
        if (!session) continue;
        visible.add(view.id);
        if (view.closing || session.control.tabClosing) continue;
        const { work, observationFresh, snapshot } = session.control;
        const observation = view.status === 'running' && observationFresh ? snapshot.observation : undefined;
        const current = work.current;
        for (const { key, item, completion } of session.control.operations.takeOutcomes()) {
          if (completion) {
            this.complete(session, 'task-run', key, { revision: item.published_revision, operation: item });
            work.observeCompletion(key);
          } else if (['failed', 'retained', 'rejected'].includes(item.outcome)
            || item.published_revision && item.outcome === 'unknown')
            this.interrupt(session, 'task-run', key, { operation: item });
        }
        // Typed /run owns a separate committed lifecycle receipt, even when there is no Work entry.
        for (const run of session.control.typedRun.observedRuns) {
          if (!run.lifecycle_terminal || run.initiation_status !== 'started') continue;
          const key = JSON.stringify(['issue', run.issue_run_id, '']);
          const matched = current?.work && workKey(current, current.work) === key;
          const transition = matched ? progressFor(this.tabState(view.id), current) : undefined;
          if (transition && run.state_revision < transition.progress.owner) continue;
          const partial = run.terminal_reason === 'issue_run_partial' && !run.outcome_unknown;
          if (run.lifecycle_status === 'finalized' && (partial || run.terminal_reason === 'issue_run_finalized')) {
            if (partial && !work.observeCompletion(key)) continue;
            this.complete(session, 'issue-run', key, { progress: transition?.progress, partial, owner: run.state_revision });
            if (!partial) work.observeCompletion(key);
          } else if (run.lifecycle_status === 'aborted' && !snapshot.observation?.task_operations) {
            this.interrupt(session, 'issue-run', key, { transition });
          }
        }
        if (observation) this.observeRequests(session, current, observation);
        else if (view.status === 'failed' || view.status === 'exited') this.retire(view.id, []);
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
        if (interrupted || abnormalExit && ['execution_started', 'active'].includes(evidence.state) && evidence.outcome === 'pending') {
          const transition = progressFor(this.tabState(view.id), current);
          if (transition) this.interrupt(session, evidence.run_mode, workKey(current, evidence), { transition });
        }
      }
      if (changed) {
        for (const id of new Set([...changed, ...this.unsaved])) {
          const state = this.tabs.get(id);
          if (state) void this.save(id, state);
        }
        return;
      }
      for (const [id, state] of this.tabs) {
        if (visible.has(id)) void this.save(id, state);
        else {
          this.tabs.delete(id);
          this.unsaved.delete(id);
          void checkpoint('notices:' + id, undefined);
        }
      }
    };
    const unsubscribe = sessions.subscribe(observe);
    observe();
    return () => { unsubscribeWork(); unsubscribe(); };
  }

  private observeWork(session: RunnerSession, attempt: WorkAttempt, completion?: WorkCompletion) {
    const { view, control } = session;
    const work = attempt.work;
    if (!work || view.closing || control.tabClosing) return;
    const key = workKey(attempt, work);
    const state = this.tabState(view.id);
    const transition = progressFor(state, attempt);
    if (!transition) return;
    const { progress } = transition;
    // A delayed incident cannot predate an already observed Resume.
    if (work.outcome === 'pending' && ['active', 'execution_started'].includes(work.state))
      progress.incident = Math.max(progress.incident ?? 0, work.event_id);
    if (completion) this.complete(session, work.run_mode, completion.workId, {
      revision: completion.revision, partial: completion.partial, progress, owner: progress.owner,
    });
    if (state.completed.has(key)) return;
    if (attempt.uncertain) return;
    if (work.run_mode === 'task-run' && work.admission === 'admitted' && !work.started_event_id) {
      // The observation survives allocation even when the Task identity changes from null.
      const preparationKey = JSON.stringify(['preparation', attempt.identity, work.observation_id]);
      if (taskPreparationFailed(work)) {
        this.interrupt(session, work.run_mode, preparationKey, {
          preparation: { resumable: !work.terminal, code: work.code }, transition,
        });
      } else if (work.outcome === 'pending' && work.state === 'instruction_admitted' && !work.result) {
        this.tabs.get(view.id)?.interruptions.delete(preparationKey);
      }
      return;
    }
    // A requested IssueRun pause can also carry a positive interruption event.
    if (!control.work.hasConfirmedStart(attempt) || work.termination_action || work.operation_id
      || work.owner === 'issue_user_pause') return;
    if (work.interruption_event_id !== undefined) {
      const after = Math.max(progress.incident ?? 0, work.started_event_id, attempt.historicalInterruption ?? 0);
      for (const [id, group] of [...interruptions(work, after)].sort(([a], [b]) => a - b)) {
        progress.incident = id;
        const slot = group ? JSON.stringify([transition.slot, group]) : transition.slot;
        if (work.run_mode === 'issue-run') {
          const slots = progress.groupSlots ??= [];
          if (!slots.includes(slot)) slots.push(slot);
          progress.slot = slot;
        }
        this.interrupt(session, work.run_mode, JSON.stringify(['interrupt', attempt.identity,
          control.snapshot.runnerSessionId, work.observation_id, id]), { transition });
      }
      if (work.outcome === 'interrupted') return;
    }
    if (work.run_mode === 'subagent-run' && !work.terminal) return;
    const typedIssue = work.work_id?.kind === 'issue' ? control.typedRun.startedIssue(work.work_id.id) : undefined;
    if (work.outcome === 'pending' && ['execution_started', 'active'].includes(work.state) && !typedIssue?.lifecycle_terminal)
      this.tabs.get(view.id)?.interruptions.delete(key);
    if (work.state === 'failed' && work.outcome === 'failed' && (work.terminal || work.owner === 'task_lifecycle')
      || work.outcome === 'interrupted' && (work.terminal && work.state === 'interrupted'
        || work.state === 'suspended' && work.owner === 'task_suspension'))
      this.interrupt(session, work.run_mode, key, { transition });
  }

  private save(id: string, state: TabState) {
    const saving = checkpoint('notices:' + id, { ...state, completed: [...state.completed],
      interruptions: [...state.interruptions] });
    void saving.then(() => this.unsaved.delete(id), () => { if (this.tabs.has(id)) this.unsaved.add(id); });
    return saving;
  }

  private tabState(id: string) {
    let state = this.tabs.get(id);
    if (!state) {
      const saved = retained<Omit<TabState, 'completed' | 'interruptions'> & {
        completed: string[]; interruptions: string[];
      }>('notices:' + id);
      state = { nextCard: saved?.nextCard ?? 0, attention: saved?.attention, request: saved?.request,
        progress: saved?.progress ?? {}, order: saved?.order ?? 0,
        runnerSessionId: saved?.runnerSessionId,
        cards: saved?.cards, completed: new Set(saved?.completed), interruptions: new Set(saved?.interruptions) };
      this.tabs.set(id, state);
    }
    return state;
  }

  private complete(session: RunnerSession, runMode: string, key: string,
    { revision, partial, operation, progress, owner }: Pick<RunnerNotice, 'partial' | 'revision' | 'operation'> & {
      progress?: WorkProgress; owner?: number;
    }) {
    const state = this.tabState(session.view.id);
    if (state.completed.has(key)) return;
    state.completed.add(key);
    const request = state.request;
    const resolves = !operation && request?.workId === key
      && state.runnerSessionId === session.control.snapshot.runnerSessionId
      && (request.revision === undefined || owner !== undefined && owner >= request.revision);
    const matching = resolves ? state.cards?.filter(card => card.scope === key) : undefined;
    // Keep the predecessor in the queue until show() can replace it. The others resolve normally.
    const slot = progress?.slot ?? matching?.at(-1)?.slot;
    const siblings = progress?.groupSlots?.filter(other => other !== slot)
      .map(other => JSON.stringify(['runner-work', session.view.id, other]));
    if (siblings?.length) this.dismiss(notice => !!notice.replacement && siblings.includes(notice.replacement.key));
    if (matching?.length) {
      for (const card of matching) card.keys = [];
      state.cards = state.cards?.filter(card => !matching.includes(card));
    }
    this.deliver(session, runMode, 'workCompleted', { completionKey: key, revision, partial, operation,
      slot, resolved: matching });
  }

  private interrupt(session: RunnerSession, runMode: string, key: string,
    { preparation, operation, transition }: Pick<RunnerNotice, 'preparation' | 'operation'> & {
      transition?: ReturnType<typeof progressFor>;
    } = {}) {
    const { interruptions, completed } = this.tabState(session.view.id);
    if (interruptions.has(key) || !operation && completed.has(transition?.progress.workId ?? key)) return;
    interruptions.add(key);
    if (transition) transition.progress.slot ??= transition.slot;
    this.deliver(session, runMode, 'workInterrupted', { preparation, operation, slot: transition?.progress.slot });
  }

  private deliver({ view, control }: RunnerSession, runMode: string, category: RunnerNotice['category'],
    { completionKey, revision, partial, preparation, operation, keys, contexts, scope, slot, resolved }:
      Pick<RunnerNotice, 'partial' | 'revision' | 'preparation' | 'operation'> & {
        completionKey?: string; keys?: string[]; contexts?: Map<string, RequestKind>;
        scope?: string; slot?: string; resolved?: RequestCard[];
      }) {
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const target = observation?.run_mode === runMode ? observation.target : undefined;
    const state = this.tabState(view.id);
    const eventId = completionKey ?? ++state.nextCard;
    if (scope) slot = JSON.stringify(['request', scope, eventId]);
    const card = keys && { id: '', keys, scope, slot };
    const replacement = slot ? { key: JSON.stringify(['runner-work', view.id, slot]), revision: ++state.order } : undefined;
    const popup = this.card({ tabId: view.id, eventId, tabName: view.name, runMode, category, replacement,
      project: target?.binding_state === 'bound' ? target.project || undefined : undefined,
      runnerSessionId: control.snapshot.runnerSessionId ?? undefined,
      requestActive: card ? () => card.keys.length > 0 : undefined,
      requestContext: card && contexts ? () => requestLabel(card.keys.flatMap(key => contexts.get(key) ?? [])) : undefined,
      revision, partial, preparation, operation });
    if (card) {
      card.id = popup.id;
      (state.cards ??= []).push(card);
    }
    void this.save(view.id, state).then(() => {
      if (this.tabs.get(view.id) === state && (!keys || state.cards?.some(item => item.id === popup.id)))
        this.dispatch({ popup, sound: category });
    }).finally(() => {
      // Also retire resolved requests when preferences or a failed checkpoint suppress delivery.
      if (resolved?.length) this.dismiss(notice => resolved.some(card => card.id === notice.id));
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
    const owner = session.control.snapshot.runnerSessionId;
    if (owner && state.runnerSessionId && owner !== state.runnerSessionId) {
      this.retire(session.view.id, []);
      state.request = state.attention = undefined;
    }
    if (owner) state.runnerSessionId = owner;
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
      || previous?.scope === 'direct-run' || previous?.scope === 'pure-direct-run'
      || !['issue-run', 'subagent-run'].includes(observation.run_mode)
      || previous?.scope.startsWith('issue:') !== (observation.run_mode === 'issue-run')) state.request = undefined;
    state.attention = attention;
    const active = keys(attention, state.request);
    const added = active.filter(key => !old.includes(key));
    this.retire(session.view.id, active);
    if (!added.length) return;
    const contexts = new Map<string, RequestKind>();
    const authentication = browserAuthentication(observation);
    keys([], request).forEach((key, index) => {
      const kind = authentication?.kind ?? (observation.run_mode === 'issue-run'
        ? observation.issue_run_user_action?.requirements[index].kind : undefined);
      if (kind) contexts.set(key, kind);
    });
    const scope = added.some(key => attention.includes(key)) ? undefined : state.request?.workId;
    if (scope && state.completed.has(scope)) return;
    this.deliver(session, observation.run_mode, 'userRequest', { keys: added, contexts, scope });
  }
}
