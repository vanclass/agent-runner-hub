import type { RunnerControl, RunnerObservation } from './runnerControl';
import type { RecoveryReference } from './RunnerRecovery';
import { same } from './runnerConfigContract';
import { isInputAttempt, workKey, type WorkAttempt, type WorkObservation } from './runnerWork';
import type { ExportSelection, Target } from './workloadManagement';

type WorkEvidence = Pick<RunnerControl, 'work' | 'snapshot' | 'observationFresh' | 'recovery' | 'sessionId' | 'typedRun'>;
type Recent = {
  root: string;
  key: string;
  identified: boolean;
  observation?: string;
  runInvocation?: number;
  session: string;
  generation: number;
  start: number;
  event: number;
  mode: string;
  target?: Target;
  selection?: ExportSelection;
  conflicted: boolean;
};

function boundTarget(observation?: RunnerObservation): Target | undefined {
  const target = observation?.target;
  if (target?.binding_state !== 'bound') return;
  if (target.owner === 'Workspace' && target.project === 'agent-workspace') return { owner: 'Workspace', project: target.project };
  if (target.owner === 'Project' && target.project.trim()) return { owner: 'Project', project: target.project };
}

function issueSelection(id: string): ExportSelection | undefined {
  if (/^ir-[1-9][0-9]*$/.test(id)) return { selector: { scope: { kind: 'issue_runs' },
    workload: { kind: 'issue_runs', identity: id, target_folder: '', role_id: '', run_id: '' } } };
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
      const identity = original?.trim() ? original : verified ?? runnerSessionId;
      if (identity?.trim()) return { selector: { scope: { kind: 'direct-run' },
        workload: { kind: 'direct-run', identity, target_folder: '', role_id: '', run_id: '' } } };
      return;
    }
    case 'issue-run':
      return id.kind === 'issue' ? issueSelection(id.id) : undefined;
    case 'subagent-run':
      if (id.kind === 'subagent_turn' && id.role_id?.trim() && id.workload_name?.trim())
        return { selector: { scope: { kind: 'subagent-run', role_id: id.role_id },
          workload: { kind: 'subagent-run', identity: id.workload_name, target_folder: '', role_id: id.role_id, run_id: id.id } } };
      return;
  }
}

export class RecentRunnerWork {
  private readonly tabs = new Map<string, Recent>();

  observe(tab: string, attempt: WorkAttempt, control: WorkEvidence, root: string) {
    const work = attempt.work;
    if (!work || attempt.notSent || attempt.issueFollowup || isInputAttempt(attempt)) return;
    const { session, generation } = attempt.identity;
    if (session !== control.sessionId || generation !== control.snapshot.features?.generation) return;
    const previous = this.tabs.get(tab);
    const sameConnection = previous?.session === session && previous.generation === generation;
    const key = workKey(attempt, work);
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const started = control.work.hasConfirmedStart(attempt)
      || !!observation && control.work.hasIssueExecutionStart(attempt, observation);
    const reference = control.recovery.connectedReference;
    const sameWork = sameConnection
      ? previous.observation === work.observation_id && (previous.key === key || !previous.identified)
      : started && !!previous?.identified && previous.key === key && previous.mode === work.run_mode;
    const retained = sameWork ? previous : undefined;
    if (!retained && !started) return;
    const start = work.started_event_id || work.event_id;
    if (sameConnection && (sameWork ? work.event_id < previous.event : start <= previous.start)) return;

    const mode = retained?.mode ?? work.run_mode;
    const target = retained?.target ?? (observation?.run_mode === mode ? boundTarget(observation) : undefined);
    const selection = retained?.selection;
    // An exact retained Direct selector already supplies the session identity.
    const resolved = exportSelection(work, target, reference,
      selection ? undefined : control.snapshot.runnerSessionId);
    const conflicted = retained?.conflicted === true || mode !== work.run_mode || resolved === 'conflict'
      || !!(selection && resolved && !same(selection, resolved));
    this.tabs.set(tab, { root, key, identified: work.work_id !== null, observation: work.observation_id, session, generation,
      runInvocation: sameConnection ? previous.runInvocation : undefined,
      start: sameConnection && sameWork ? previous.start : start, event: work.event_id, mode, target, conflicted,
      selection: conflicted ? undefined : selection ?? resolved });
  }

  reconcile(tab: string, control: WorkEvidence, root: string) {
    const recent = this.tabs.get(tab);
    // Inventory observations and identity evidence can arrive after the original Work event.
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    let latest: WorkAttempt | undefined;
    let latestStart = 0;
    for (const attempt of control.work.presentedAttempts) {
      const work = attempt.work;
      if (!work || attempt.notSent || attempt.issueFollowup) continue;
      const start = work.started_event_id || work.event_id;
      if (start > latestStart && (control.work.hasConfirmedStart(attempt)
        || observation && control.work.hasIssueExecutionStart(attempt, observation))) {
        latest = attempt;
        latestStart = start;
      }
    }
    if (latest) this.observe(tab, latest, control, root);
    if (recent && recent.session === control.sessionId && recent.generation === control.snapshot.features?.generation) {
      const retained = control.work.attempts.find(item => item.work?.observation_id === recent.observation);
      if (retained && retained !== latest) this.observe(tab, retained, control, root);
    }
    const execution = observation?.run_mode === 'issue-run' ? observation.issue_run_execution : undefined;
    if (execution?.schema_version === 'issue-run-execution-v1' && execution.issue_run_id)
      this.observeIssueRun(tab, control, execution, root);
  }

  private observeIssueRun(tab: string, control: WorkEvidence,
    execution: NonNullable<RunnerObservation['issue_run_execution']>, root: string) {
    // Run/Brief has an initiation receipt of its own, independent of Work submission.
    const run = control.typedRun?.startedIssue(execution.issue_run_id);
    const session = control.sessionId, generation = control.snapshot.features?.generation;
    if (!run || !session || generation === undefined || Number(execution.state_revision) < run.state_revision) return;
    const selection = issueSelection(run.issue_run_id);
    if (!selection) return;
    const current = this.tabs.get(tab);
    const sameConnection = current?.session === session && current.generation === generation;
    if (sameConnection) {
      if ((current.runInvocation ?? 0) >= run.invocation_request_id) return;
      current.runInvocation = run.invocation_request_id;
      if (!current.selection || same(current.selection, selection)) return;
    }
    const start = sameConnection ? current.start : 0;
    this.tabs.set(tab, { root, session, generation, key: '', identified: true, mode: 'issue-run',
      start, event: start, conflicted: false, selection, runInvocation: run.invocation_request_id });
  }

  eligible(tab: string) {
    const recent = this.tabs.get(tab);
    if (recent?.selection) return recent;
  }

  forget(tab: string) { this.tabs.delete(tab); }
  clear() { this.tabs.clear(); }
}
