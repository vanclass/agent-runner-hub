import type { WorkObservation } from './runnerWork';
import { record } from './runnerConfigContract';
import { activityOrder, needsActivityPresentation, type ActivitySample } from './runnerStructuredActivity';

export type Branch = {
  sample: ActivitySample;
  children: Branch[];
  unresolved: boolean;
  ancestorTask?: string;
  ancestorGroup?: string;
  ancestorIssue?: string;
};

// Work explains a stopped record. Never create a row or override a running sample.
function disposition(sample: ActivitySample, work?: WorkObservation): ActivitySample {
  const { kind, associations: a, status } = sample;
  if (work?.outcome !== 'interrupted' || !a.run_id || a.run_id !== work.work_id?.id || sample.elapsed?.running ||
      (a.run_mode && a.run_mode !== work.run_mode) || sample.settlement === 'settled' ||
      (kind !== 'issue' && kind !== 'work_group') || a.operation_category === 'auto_resume' ||
      !['failed', 'interrupted', 'blocked', 'suspended', 'pending'].includes(status) ||
      !record(work.result) || !Array.isArray(work.result.interruptions)) return sample;
  const scopes = work.result.interruptions.filter(record).filter(item =>
    typeof item.work_group_id === 'string' && Number.isSafeInteger(item.interruption_event_id)
    && Number(item.interruption_event_id) >= 0 && Number(item.interruption_event_id) <= work.event_id);
  if (!scopes.some(item => item.interruption_event_id === work.interruption_event_id)) return sample;
  if (kind === 'work_group') {
    if (!scopes.some(item => item.work_group_id === a.work_group_id
      && String(item.candidate_generation) === a.candidate_generation_id)) return sample;
    return { ...sample, status: 'interrupted', detail: '' };
  }
  if (status === 'pending') return sample;
  const detail = scopes.map(item => item.work_group_id).filter(Boolean).join(', ');
  return { ...sample, status: 'interrupted', detail };
}

type Presentation = import('./runnerControl').RunnerControl['activityPresentation'];

function rootStatus(sample: ActivitySample, view?: Presentation): ActivitySample {
  const { activity, observation, stop } = view ?? {};
  const id = sample.associations.run_id;
  if (!id || sample.parentage !== 'root' || sample.kind !== 'issue' || observation?.run_mode !== 'issue-run'
    || id !== (observation.issue_run_user_action?.issue_run_id || observation.issue_run_execution?.issue_run_id
      || observation.issue_run_execution_ownership?.issue_run_id)
    || sample.associations.operation_category === 'auto_resume' || sample.settlement === 'settled'
    || !['pending', 'waiting', 'running', 'suspended', 'blocked', 'interrupted'].includes(sample.status)) return sample;
  const { work_blocking_reason, work_next_command } = observation.execution;
  if (activity !== 'attention' && activity !== 'suspended') return sample;
  let status = sample.status;
  if (['pending', 'waiting', 'running'].includes(status)) {
    status = activity === 'attention' ? 'waiting_for_input' : stop?.outcome === 'interrupted'
      ? 'interrupted' : work_blocking_reason ? 'blocked' : 'suspended';
  }
  const detail = [...new Set([sample.detail, work_blocking_reason, work_next_command].filter(Boolean))].join(' · ');
  return { ...sample, status, detail, elapsed: sample.elapsed && { ...sample.elapsed, running: false } };
}

export function executionTree(records: ReadonlyMap<string, ActivitySample>, view?: Presentation) {
  const nodes = new Map<string, Branch>();
  const roots: Branch[] = [];
  for (const sample of [...records.values()].sort(activityOrder)) {
    nodes.set(sample.activity_id, { sample: rootStatus(disposition(sample, sample.kind === 'work_group' || view?.activity === 'suspended'
      ? view?.stop : undefined), view), children: [], unresolved: false });
  }
  for (const branch of nodes.values()) {
    const { parentage, parent_id } = branch.sample;
    const parent = parentage === 'known' && parent_id !== null && nodes.get(parent_id);
    if (parent) parent.children.push(branch);
    else {
      branch.unresolved = parentage !== 'root';
      roots.push(branch);
    }
  }

  const visited = new Set<Branch>();
  let maxDepth = 0;
  function visit(branch: Branch, depth: number) {
    maxDepth = Math.max(maxDepth, depth);
    visited.add(branch);
    branch.children = branch.children.filter(child => !visited.has(child));
    const { associations } = branch.sample;
    for (const child of branch.children) {
      child.ancestorTask = associations.task_number || branch.ancestorTask;
      child.ancestorGroup = associations.work_group_id || branch.ancestorGroup;
      child.ancestorIssue = branch.sample.kind === 'issue' ? associations.run_id : branch.ancestorIssue;
      visit(child, depth + 1);
    }
  }
  roots.forEach(root => visit(root, 0));
  // A cycle has no entry point. Surface the broken link without duplicating its subtree.
  for (const branch of nodes.values()) {
    if (visited.has(branch)) continue;
    branch.unresolved = true;
    roots.push(branch);
    visit(branch, 0);
  }

  const candidates = roots.filter(root => !root.unresolved && needsActivityPresentation(root.sample));
  const primary = candidates.find(({ sample }) => sample.kind === 'issue' || sample.kind === 'task')
    ?? candidates[0] ?? roots.find(root => !root.unresolved) ?? roots[0];
  const others = roots.filter(root => root !== primary);
  const separate = candidates.filter(root => root !== primary);
  return { primary, others, separate, maxDepth };
}
