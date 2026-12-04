import type { RunnerControl, RunnerObservation } from './runnerControl';
import type { RecoveryReference } from './RunnerRecovery';
import { same } from './runnerConfigContract';
import { isInputAttempt, workKey, type WorkAttempt, type WorkObservation } from './runnerWork';
import type { ExportSelection, Target } from './workloadManagement';

type WorkEvidence = Pick<RunnerControl, 'work' | 'snapshot' | 'observationFresh' | 'recovery' | 'sessionId'>;
type Recent = {
  key: string;
  identified: boolean;
  observation: string;
  session: string;
  generation: number;
  start: number;
  event: number;
  mode: string;
  target?: Target;
  selection?: ExportSelection;
  reference?: RecoveryReference;
  sourceExecRunId?: string;
  state: 'terminal' | 'suspended' | 'unavailable';
  replacementEligible?: boolean;
  conflicted: boolean;
};

function boundTarget(observation?: RunnerObservation): Target | undefined {
  const target = observation?.target;
  if (target?.binding_state !== 'bound') return;
  if (target.owner === 'Workspace' && target.project === 'agent-workspace') return { owner: 'Workspace', project: target.project };
  if (target.owner === 'Project' && target.project.trim()) return { owner: 'Project', project: target.project };
}

function workReference(work: WorkObservation, reference?: RecoveryReference) {
  const id = work.work_id;
  if (reference?.family === 'task-run' && work.run_mode === 'task-run'
    && id?.kind === 'task' && id.id === reference.task_workload_id) return reference;
  if (reference?.family === 'issue-run' && work.run_mode === 'issue-run'
    && id?.kind === 'issue' && id.id === reference.issue_run_id) return reference;
}

function matchesReference(recent: Recent, reference: Readonly<RecoveryReference>, observation?: RunnerObservation) {
  if (reference.family === 'direct-run') {
    return recent.sourceExecRunId === reference.source_exec_run_id && recent.selection
      && 'selector' in recent.selection && recent.selection.selector.workload.identity === reference.session_id;
  }
  return same(reference, recent.reference) && (reference.family !== 'task-run'
    || observation?.run_mode === 'task-run' && !!recent.target && same(boundTarget(observation), recent.target));
}

function exportSelection(work: WorkObservation, target?: Target, reference?: RecoveryReference,
  runnerSessionId?: string | null): ExportSelection | 'conflict' | undefined {
  const id = work.work_id;
  if (!id?.id.trim()) return;
  switch (work.run_mode) {
    case 'task-run':
      if (id.kind === 'task' && target && reference?.family === 'task-run' && reference.task_workload_id === id.id
        && /^[1-9][0-9]*$/.test(reference.task_number))
        return { scope: { kind: 'task-run', project: target }, taskNumber: reference.task_number };
      return;
    case 'pure-direct-run':
    case 'direct-run': {
      if (id.kind !== 'direct_turn') return;
      const verified = reference?.family === 'direct-run' && reference.source_exec_run_id === (work.execution_id || id.id)
        ? reference.session_id : undefined;
      const original = id.original_session_id;
      if (original?.trim() && verified && original !== verified) return 'conflict';
      if (verified && runnerSessionId && verified !== runnerSessionId) return 'conflict';
      const identity = original?.trim() ? original : verified ?? runnerSessionId;
      if (identity?.trim()) return { selector: { scope: { kind: 'direct-run' },
        workload: { kind: 'direct-run', identity, target_folder: '', role_id: '', run_id: '' } } };
      return;
    }
    case 'issue-run':
      if (id.kind === 'issue' && /^ir-[1-9][0-9]*$/.test(id.id)) return { selector: { scope: { kind: 'issue_runs' },
        workload: { kind: 'issue_runs', identity: id.id, target_folder: '', role_id: '', run_id: '' } } };
      return;
    case 'subagent-run':
      if (id.kind === 'subagent_turn' && id.role_id?.trim() && id.workload_name?.trim())
        return { selector: { scope: { kind: 'subagent-run', role_id: id.role_id },
          workload: { kind: 'subagent-run', identity: id.workload_name, target_folder: '', role_id: id.role_id, run_id: id.id } } };
      return;
  }
}

export class RecentRunnerWork {
  private readonly tabs = new Map<string, Recent>();

  observe(tab: string, attempt: WorkAttempt, control: WorkEvidence) {
    const work = attempt.work;
    if (!work || attempt.notSent || attempt.issueFollowup || isInputAttempt(attempt)) return;
    const { session, generation } = attempt.identity;
    if (session !== control.sessionId || generation !== control.snapshot.features?.generation) return;
    const previous = this.tabs.get(tab);
    const sameConnection = previous?.session === session && previous.generation === generation;
    const key = workKey(attempt, work);
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const started = control.work.hasConfirmedStart(attempt)
      || !!observation && control.work.hasLiveIssueStart(attempt, observation);
    const reference = control.recovery.connectedReference;
    const sameWork = sameConnection
      ? previous.observation === work.observation_id && (previous.key === key || !previous.identified)
      : started && !!previous && previous.key === key && previous.mode === work.run_mode;
    const retained = sameWork ? previous : undefined;
    if (!retained && !started) return;
    const start = work.started_event_id || work.event_id;
    if (sameConnection && (sameWork ? work.event_id < previous.event : start <= previous.start)) return;

    const mode = retained?.mode ?? work.run_mode;
    const target = retained ? retained.target : observation?.run_mode === mode ? boundTarget(observation) : undefined;
    const selection = retained?.selection;
    // An exact retained Direct selector already supplies the session identity.
    const resolved = exportSelection(work, target, reference,
      selection ? undefined : control.snapshot.runnerSessionId);
    const sourceExecRunId = work.work_id?.kind === 'direct_turn' ? work.execution_id || work.work_id.id : undefined;
    if (retained && !sameConnection) {
      const exact = retained.sourceExecRunId
        ? sourceExecRunId === retained.sourceExecRunId
          && (work.work_id?.original_session_id ? same(resolved, selection)
            : !!reference && matchesReference(retained, reference, observation))
        : retained.mode === 'subagent-run' ? same(resolved, selection)
          : reference && matchesReference(retained, reference, observation);
      if (!exact) return;
    }
    const conflicted = retained?.conflicted === true || mode !== work.run_mode || resolved === 'conflict'
      || !!(selection && resolved && JSON.stringify(selection) !== JSON.stringify(resolved));
    let state: Recent['state'] = 'unavailable';
    if (!attempt.uncertain && work.admission === 'admitted') {
      if (work.terminal && work.state === work.outcome && ['succeeded', 'failed', 'interrupted'].includes(work.outcome))
        state = 'terminal';
      else if (!work.terminal && work.state === 'suspended' && ['pending', 'interrupted', 'incomplete'].includes(work.outcome))
        state = 'suspended';
    }
    this.tabs.set(tab, { key, identified: work.work_id !== null, observation: work.observation_id, session, generation,
      start: sameConnection && sameWork ? previous.start : start, event: work.event_id, mode, target, conflicted, state,
      sourceExecRunId: retained?.sourceExecRunId ?? sourceExecRunId,
      reference: retained?.reference ?? workReference(work, reference),
      selection: conflicted ? undefined : selection ?? resolved });
  }

  reconcile(tab: string, control: WorkEvidence) {
    // Work and its bound recovery reference or live Issue evidence can arrive separately.
    // Disconnect marks unfinished attempts uncertain locally. Preserve the last observed Work state.
    const recent = this.tabs.get(tab);
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    if (recent) {
      const sameConnection = recent.session === control.sessionId && recent.generation === control.snapshot.features?.generation;
      if (control.snapshot.state !== 'ready') {
        recent.replacementEligible = false;
        return;
      }
      const lifecycle = control.recovery.connectedLifecycle;
      const execution = observation?.execution;
      // A retained Task claim can outlive active execution.
      const suspended = lifecycle?.reference.family === 'task-run'
        ? lifecycle.eligibility === 'eligible'
          && (lifecycle.disposition === 'suspended' || lifecycle.disposition === 'in_use')
          && execution?.lifecycle_state === 'TASK_SUSPENDED' && execution.owned_execution_alive === false
        : lifecycle?.disposition === 'suspended';
      recent.replacementEligible = sameConnection ? undefined : !!lifecycle
        && (lifecycle.terminal || suspended)
        && !!matchesReference(recent, lifecycle.reference, observation);
      const attempt = control.work.attempts.find(item => item.work && (sameConnection
        ? item.work.observation_id === recent.observation
        : !!recent.selection && item.work.run_mode === recent.mode && workKey(item, item.work) === recent.key
          && control.work.hasConfirmedStart(item)));
      if (attempt) this.observe(tab, attempt, control);
    }
    if (observation?.run_mode !== 'issue-run') return;
    const current = control.work.current;
    if (current && control.work.isPresented(current) && control.work.hasLiveIssueStart(current, observation))
      this.observe(tab, current, control);
  }

  eligible(tab: string) {
    const recent = this.tabs.get(tab);
    if (recent?.selection && (recent.state === 'terminal'
      || (recent.replacementEligible ?? recent.state === 'suspended'))) return recent;
  }

  forget(tab: string) { this.tabs.delete(tab); }
  clear() { this.tabs.clear(); }
}
