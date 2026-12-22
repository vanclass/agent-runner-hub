import type { RunnerControl, RunnerObservation } from './runnerControl';
import type { RecoveryReference } from './RunnerRecovery';
import { record, same } from './runnerConfigContract';
import { conceptIdentity, isDesignMode, productCheckpoint } from './runnerRunContract';
import { allocatedWork, isInputAttempt, workKey, workStartOrder, type WorkAttempt, type WorkObservation } from './runnerWork';
import { projectNamespace, type ExportSelection, type Target } from './workloadManagement';

type WorkEvidence = Pick<RunnerControl, 'work' | 'snapshot' | 'observationFresh' | 'recovery' | 'sessionId' | 'typedRun'>;
type Recent = {
  root: string;
  key: string;
  identified: boolean;
  observation?: string;
  runInvocation?: number;
  supersededDiscussion?: string;
  productScope?: string;
  session: string;
  generation: number;
  start: number;
  event: number;
  terminal?: boolean;
  connectedKey?: string;
  connectedDetached?: boolean;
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

function taskSelection(target: Target, reference: Extract<RecoveryReference, { family: 'task-run' }>): ExportSelection | undefined {
  if (/^[1-9][0-9]*$/.test(reference.task_number) && reference.repository_namespace)
    return { scope: { kind: 'task-run', project: target }, taskNumber: reference.task_number,
      repositoryNamespace: reference.repository_namespace, workloadId: reference.task_workload_id };
}

function directSelection(identity: string): ExportSelection {
  return { selector: { scope: { kind: 'direct-run' },
    workload: { kind: 'direct-run', identity, target_folder: '', role_id: '', run_id: '' } } };
}

function subagentSelection(role: string, name: string, run: string): ExportSelection {
  return { selector: { scope: { kind: 'subagent-run', role_id: role },
    workload: { kind: 'subagent-run', identity: name, target_folder: '', role_id: role, run_id: run } } };
}

function exportSelection(work: WorkObservation, reference?: RecoveryReference,
  runnerSessionId?: string | null): ExportSelection | 'conflict' | undefined {
  const id = work.work_id;
  if (!id?.id.trim()) return;
  switch (work.run_mode) {
    case 'pure-direct-run':
    case 'direct-run': {
      if (id.kind !== 'direct_turn') return;
      const verified = reference?.family === 'direct-run' && reference.source_exec_run_id === (work.execution_id || id.id)
        ? reference.session_id : undefined;
      const original = id.original_session_id;
      if (original?.trim() && verified && original !== verified) return 'conflict';
      const identity = original?.trim() ? original : verified ?? runnerSessionId;
      if (identity?.trim()) return directSelection(identity);
      return;
    }
    case 'issue-run':
      return id.kind === 'issue' ? issueSelection(id.id) : undefined;
    case 'subagent-run':
      if (id.kind === 'subagent_turn' && id.role_id?.trim() && id.workload_name?.trim())
        return subagentSelection(id.role_id, id.workload_name, id.id);
      return;
  }
}

export class RecentRunnerWork {
  private readonly tabs = new Map<string, Recent>();
  private readonly allocationOrder = new WeakMap<WorkAttempt, number>();
  private readonly namespaces = new Map<string, string | Set<string> | undefined>();

  constructor(private readonly changed: (tabs: ReadonlySet<string>) => void = () => {}) {}

  private taskTargetMatches(tab: string, target: Target, namespace: string) {
    // Historical connected references can carry an older storage namespace.
    if (target.owner === 'Workspace') return namespace === 'workspace-agent-workspace';
    if (!/^project-[0-9a-f]{24}$/.test(namespace)) return true;
    const project = target.project!;
    let known = this.namespaces.get(project);
    if (!this.namespaces.has(project)) {
      const waiting = new Set<string>();
      this.namespaces.set(project, known = waiting);
      void projectNamespace(project).then(namespace => {
        if (this.namespaces.get(project) !== waiting) return;
        this.namespaces.set(project, namespace);
        this.changed(waiting);
      }).catch(() => { if (this.namespaces.get(project) === waiting) this.namespaces.set(project, undefined); });
    }
    if (typeof known === 'string') return known === namespace;
    known?.add(tab);
    return false;
  }

  private order(attempt: WorkAttempt, control: WorkEvidence, work: WorkObservation) {
    if (attempt.notSent || isInputAttempt(attempt)
      || attempt.identity.session !== control.sessionId
      || attempt.identity.generation !== control.snapshot.features?.generation) return 0;
    if (!allocatedWork(work) && !control.work.hasConfirmedStart(attempt)) return 0;
    // Updates and later starts keep the allocation's original place in this connection.
    const order = this.allocationOrder.get(attempt) ?? workStartOrder(work);
    this.allocationOrder.set(attempt, order);
    return order;
  }

  observe(tab: string, attempt: WorkAttempt, control: WorkEvidence, root: string) {
    const work = attempt.work;
    const start = work && this.order(attempt, control, work);
    if (!work || !start) return;
    const { session, generation } = attempt.identity;
    const previous = this.tabs.get(tab);
    const sameConnection = previous?.root === root && previous.session === session && previous.generation === generation;
    const key = workKey(attempt, work);
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    const reference = control.recovery.connectedReference;
    const sameWork = previous?.root === root && previous.mode === work.run_mode && (
      sameConnection && previous.observation === work.observation_id && (previous.key === key || !previous.identified)
      || previous.key === key && previous.identified && (!sameConnection || previous.observation === undefined));
    const retained = sameWork ? previous : undefined;
    if (sameConnection && (sameWork ? work.event_id < previous.event : start <= previous.start)) return;

    const mode = retained?.mode ?? work.run_mode;
    const liveTarget = observation?.run_mode === mode ? boundTarget(observation) : undefined;
    let target = retained?.target ?? liveTarget;
    const selection = retained?.selection;
    const task = work.work_id?.kind === 'task' && reference?.family === 'task-run'
      && reference.task_workload_id === work.work_id.id ? reference : undefined;
    if (task && !selection && liveTarget && this.taskTargetMatches(tab, liveTarget, task.repository_namespace)
      && (!target || !this.taskTargetMatches(tab, target, task.repository_namespace))) target = liveTarget;
    // An exact retained Direct selector already supplies the session identity.
    const resolved = mode === 'task-run'
      ? task && target && this.taskTargetMatches(tab, target, task.repository_namespace) ? taskSelection(target, task) : undefined
      : exportSelection(work, reference, selection ? undefined : control.snapshot.runnerSessionId);
    const conflicted = retained?.conflicted === true || mode !== work.run_mode || resolved === 'conflict'
      || !!(selection && resolved && !same(selection, resolved));
    this.tabs.set(tab, { root, key, identified: work.work_id !== null, observation: work.observation_id, session, generation,
      terminal: work.terminal,
      connectedKey: sameConnection ? previous.connectedKey : undefined,
      connectedDetached: sameConnection ? retained?.connectedDetached : undefined,
      runInvocation: sameConnection ? previous.runInvocation : undefined,
      start: sameConnection && sameWork ? Math.max(previous.start, start) : start, event: work.event_id, mode, target, conflicted,
      selection: conflicted ? undefined : selection ?? resolved });
  }

  reconcile(tab: string, control: WorkEvidence, root: string) {
    // Inventory observations and identity evidence can arrive after the original Work event.
    const observation = control.observationFresh ? control.snapshot.observation : undefined;
    let latest: WorkAttempt | undefined;
    let latestStart = 0;
    for (const attempt of control.work.presentedAttempts) {
      const work = attempt.work;
      const start = work && this.order(attempt, control, work);
      if (start && start > latestStart) {
        latest = attempt;
        latestStart = start;
      }
    }
    if (latest) this.observe(tab, latest, control, root);
    const retained = this.tabs.get(tab);
    const discussion = observation && control.sessionId && control.snapshot.runnerSessionId
      && control.snapshot.presentationGeneration !== undefined && !control.snapshot.deliveryIncomplete
      && control.snapshot.features?.work?.discussion_run_id === true ? productCheckpoint(observation) : undefined;
    if (retained?.selection && 'discussionId' in retained.selection && (!discussion
      || retained.root !== root || retained.mode !== observation?.run_mode || retained.key !== discussion
      || retained.session !== control.sessionId || retained.generation !== control.snapshot.features?.generation)) {
      // Preserve the invocation watermark so a prior receipt cannot resurrect a retired checkpoint.
      retained.selection = undefined;
    }
    if (observation && isDesignMode(observation.run_mode)) {
      const mode = observation.run_mode;
      const run = control.typedRun?.designRun;
      const session = control.sessionId, generation = control.snapshot.features?.generation;
      const subject = mode === 'art-run' ? observation.art_run : observation.design_run;
      const productScope = JSON.stringify([root, session, generation, control.snapshot.runnerSessionId,
        control.snapshot.presentationGeneration, mode, observation.target, subject?.target, subject?.domain,
        conceptIdentity(subject), subject?.inheritance_source, mode === 'art-run' && subject?.operation]);
      if (retained?.productScope && retained.productScope !== productScope) {
        retained.selection = undefined;
        retained.supersededDiscussion = undefined;
      }
      const execution = run?.repository_execution;
      const liveArt = mode === 'art-run' ? observation.art_run?.workload_id : undefined;
      const artId = liveArt ?? (mode === 'art-run' && !discussion ? run?.art?.workload_id : undefined);
      const current = this.tabs.get(tab);
      const prior = current?.root === root && current.session === session && current.generation === generation
        ? current.runInvocation ?? 0 : 0;
      let invocation = run?.invocation_request_id ?? 0;
      const allocated = execution?.requested === true && run?.initiation_status === 'started'
        && (mode === 'art-run' ? run.art : run.design) ? execution.execution_id : undefined;
      let executionId = artId ?? allocated;
      if (artId && (allocated && artId !== allocated || run?.art?.workload_id && run.art.workload_id !== artId))
        executionId = undefined;
      for (const { feature, operation, state, phase, reply, id } of control.snapshot.features?.results ?? []) {
        if (feature !== 'recovery' || operation !== 'recovery.adopt' || id <= Math.max(prior, invocation)
          || state !== 'accepted' || phase !== 'completed' || !record(reply) || reply.outcome_unknown !== false
          || reply.run_mode != null && reply.run_mode !== mode
          || reply.recovery_status !== 'recovered' || !record(reply.reference) || reply.reference.family !== mode
          || typeof reply.reference.run_id !== 'string') continue;
        invocation = id;
        executionId = reply.reference.run_id;
      }
      const takeover = !!liveArt || !!allocated && invocation > prior && executionId === allocated;
      const superseded = current?.session === session && current?.generation === generation
        && current?.root === root && current.mode === mode && current.supersededDiscussion === discussion;
      if (current && !discussion) current.supersededDiscussion = undefined;
      if (session && generation !== undefined && discussion && !takeover && !superseded) {
        this.tabs.set(tab, { root, session, generation, mode, productScope, key: discussion, identified: true, conflicted: false,
          start: latestStart, event: latestStart, runInvocation: Math.max(invocation, prior),
          selection: { scope: { kind: mode }, discussionId: discussion } });
      } else if (session && generation !== undefined && executionId && /^[a-f0-9]{32}$/.test(executionId)
        && (invocation > prior || mode === 'art-run' && artId === executionId && (!prior
          || liveArt && current?.selection && 'discussionId' in current.selection)))
        this.tabs.set(tab, { root, session, generation, mode, productScope, key: executionId, identified: true, conflicted: false,
          start: latestStart, event: latestStart, runInvocation: Math.max(invocation, prior),
          supersededDiscussion: discussion, selection: { scope: { kind: mode }, executionId } });
    } else if (observation?.run_mode === 'subagent-run') this.observeSubagent(tab, control, observation.subagent_run, root, latestStart);
    else if (observation) this.observeConnected(tab, control, observation, root, latestStart);
    const execution = observation?.run_mode === 'issue-run' ? observation.issue_run_execution : undefined;
    if (execution?.schema_version === 'issue-run-execution-v1' && execution.issue_run_id)
      this.observeIssueRun(tab, control, execution, root);
  }

  private observeSubagent(tab: string, control: WorkEvidence, live: RunnerObservation['subagent_run'], root: string, start: number) {
    const session = control.sessionId, generation = control.snapshot.features?.generation;
    if (!session || generation === undefined || !live?.runner_session_id || live.runner_session_id !== control.snapshot.runnerSessionId
      || !live.role_id?.trim() || !live.workload_name?.trim() || !live.subagent_run_id.trim() || !live.invocation_id.trim()) return;
    const key = JSON.stringify(['subagent_turn', live.subagent_run_id, live.invocation_id]);
    const selection = subagentSelection(live.role_id, live.workload_name, live.subagent_run_id);
    const current = this.tabs.get(tab);
    const sameConnection = current?.root === root && current.session === session && current.generation === generation;
    if (current?.root === root && same(current.selection, selection)) return;
    const connectedKey = JSON.stringify(['subagent_turn', live.subagent_run_id, '']);
    if (sameConnection && current.observation && (current.connectedKey === connectedKey || !current.selection
      || current.mode !== 'subagent-run' && !current.terminal
      || control.work.presentedAttempts.some(attempt => attempt.work?.work_id?.kind === 'subagent_turn'
        && attempt.work.work_id.id === live.subagent_run_id))) return;
    this.tabs.set(tab, { root, key, mode: 'subagent-run', session, generation, identified: true,
      start, event: 0, connectedKey, conflicted: false, selection });
  }

  private observeConnected(tab: string, control: WorkEvidence, observation: RunnerObservation, root: string, start: number) {
    const { connectedReference: reference, connectedLifecycle: lifecycle, connectedRunMode, outcome } = control.recovery;
    const session = control.sessionId, generation = control.snapshot.features?.generation;
    const mode = observation.run_mode;
    const current = this.tabs.get(tab);
    const sameConnection = current?.root === root && current.session === session && current.generation === generation;
    if (sameConnection && current.mode === mode && current.selection && current.connectedKey === current.key
      && control.recovery.contextReconciled && control.recovery.saved?.runMode === mode && !control.recovery.saved.reference) {
      // Runner verified the connected slot is empty. Retain the last export while idle.
      current.connectedDetached = true;
    }
    if (!session || generation === undefined || !reference || (lifecycle?.terminal && outcome !== 'recovered')
      || (!lifecycle && outcome !== 'recovered')) return;
    if (connectedRunMode !== mode) return;
    const target = mode === 'task-run' ? boundTarget(observation) : undefined;
    const selection = reference.family === 'task-run' && target && this.taskTargetMatches(tab, target, reference.repository_namespace)
      ? taskSelection(target, reference)
      : reference.family === 'issue-run' && mode === 'issue-run' ? issueSelection(reference.issue_run_id)
      : reference.family === 'direct-run' && (mode === 'direct-run' || mode === 'pure-direct-run')
        ? directSelection(reference.session_id) : undefined;
    if (!selection && !(reference.family === 'task-run' && target)) return;
    const key = reference.family === 'task-run' ? JSON.stringify(['task', reference.task_workload_id, ''])
      : reference.family === 'issue-run' ? JSON.stringify(['issue', reference.issue_run_id, ''])
      : JSON.stringify(['direct_turn', reference.source_exec_run_id, '']);
    if (sameConnection && current.key !== key) {
      if (current.connectedKey === key) return;
      const recoveredAfterDetach = current.connectedDetached && current.selection && lifecycle && selection;
      if (outcome !== 'recovered' && !recoveredAfterDetach && (!current.terminal || !current.selection
        || control.work.presentedAttempts.some(attempt => attempt.work && workKey(attempt, attempt.work) === key))) return;
    }
    if (current?.root === root && current.key === key && current.selection) {
      if (!same(current.selection, selection)) return;
      if (sameConnection) {
        current.connectedKey = key;
        current.connectedDetached = false;
        return;
      }
    }
    if (sameConnection && current.key === key && current.observation) return;
    this.tabs.set(tab, { root, key, mode, target, session, generation, identified: true,
      start: sameConnection ? Math.max(current.start, start) : start, event: 0, connectedKey: key, conflicted: false, selection,
      runInvocation: sameConnection ? current.runInvocation : undefined });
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
    const sameConnection = current?.root === root && current.session === session && current.generation === generation;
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
  clear() {
    this.tabs.clear();
    this.namespaces.clear();
  }
}
