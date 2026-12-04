import type { RunnerControl, RunnerObservation } from './runnerControl';
import type { RecoveryReference } from './RunnerRecovery';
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
  eligible: boolean;
  conflicted: boolean;
};

function boundTarget(observation?: RunnerObservation): Target | undefined {
  const target = observation?.target;
  if (target?.binding_state !== 'bound') return;
  if (target.owner === 'Workspace' && target.project === 'agent-workspace') return { owner: 'Workspace', project: target.project };
  if (target.owner === 'Project' && target.project.trim()) return { owner: 'Project', project: target.project };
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
    const sameWork = sameConnection
      ? previous.observation === work.observation_id && (previous.key === key || !previous.identified)
      : started && !!previous?.selection && previous.key === key && previous.mode === work.run_mode;
    const retained = sameWork ? previous : undefined;
    if (!retained && !started) return;
    const start = work.started_event_id || work.event_id;
    if (sameConnection && (sameWork ? work.event_id < previous.event : start <= previous.start)) return;

    const mode = retained?.mode ?? work.run_mode;
    const target = retained ? retained.target : observation?.run_mode === mode ? boundTarget(observation) : undefined;
    const selection = retained?.selection;
    // An exact retained Direct selector already supplies the session identity.
    const resolved = exportSelection(work, target, control.recovery.connectedReference,
      selection ? undefined : control.snapshot.runnerSessionId);
    const conflicted = retained?.conflicted === true || mode !== work.run_mode || resolved === 'conflict'
      || !!(selection && resolved && JSON.stringify(selection) !== JSON.stringify(resolved));
    const eligible = !attempt.uncertain && work.admission === 'admitted' && (work.terminal
      ? work.state === work.outcome && ['succeeded', 'failed', 'interrupted'].includes(work.outcome)
      : work.state === 'suspended' && ['pending', 'interrupted', 'incomplete'].includes(work.outcome));
    this.tabs.set(tab, { key, identified: work.work_id !== null, observation: work.observation_id, session, generation,
      start: sameConnection && sameWork ? previous.start : start, event: work.event_id, mode, target, conflicted, eligible,
      selection: conflicted ? undefined : selection ?? resolved });
  }

  reconcile(tab: string, control: WorkEvidence) {
    // Work and its bound recovery reference or live Issue evidence can arrive separately.
    // Disconnect marks unfinished attempts uncertain locally. Preserve the last observed Work state.
    if (control.snapshot.state !== 'ready') return;
    const recent = this.tabs.get(tab);
    if (recent) {
      const sameConnection = recent.session === control.sessionId && recent.generation === control.snapshot.features?.generation;
      const attempt = control.work.attempts.find(item => item.work && (sameConnection
        ? item.work.observation_id === recent.observation
        : !!recent.selection && item.work.run_mode === recent.mode && workKey(item, item.work) === recent.key
          && control.work.hasConfirmedStart(item)));
      if (attempt) this.observe(tab, attempt, control);
    }
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    if (observation?.run_mode !== 'issue-run') return;
    const current = control.work.current;
    if (current && control.work.isPresented(current) && control.work.hasLiveIssueStart(current, observation))
      this.observe(tab, current, control);
  }

  eligible(tab: string) {
    const recent = this.tabs.get(tab);
    if (recent?.eligible && recent.selection) return recent;
  }

  forget(tab: string) { this.tabs.delete(tab); }
  clear() { this.tabs.clear(); }
}
