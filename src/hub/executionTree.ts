import type { MessageKey } from './i18n';
import { activityOrder, type ActivitySample } from './runnerStructuredActivity';

export type Branch = {
  sample: ActivitySample;
  children: Branch[];
  unresolved: boolean;
  ancestorTask?: string;
  ancestorGroup?: string;
  ancestorIssue?: string;
};

export const activeStates = new Map<string, MessageKey>([
  ['admitted', 'executionActivity.admitted'],
  ['starting', 'executionActivity.starting'],
  ['preparing', 'executionActivity.preparing'],
  ['running', 'executionActivity.running'],
  ['verified_live', 'executionActivity.verified_live'],
  ['pending', 'executionActivity.pending'],
  ['waiting', 'executionActivity.waiting'],
  ['waiting_for_input', 'executionActivity.waiting_for_input'],
  ['waiting_result', 'executionActivity.waiting_result'],
  ['checking', 'executionActivity.checking'],
  ['waiting_for_retry', 'executionActivity.waiting_for_retry'],
  ['resume_ready', 'executionActivity.resume_ready'],
  ['resuming', 'executionActivity.resuming'],
  ['interrupt_pending', 'executionActivity.interrupt_pending'],
  ['stopping', 'executionActivity.stopping'],
  ['paused', 'executionActivity.paused'],
  ['suspended', 'executionActivity.suspended'],
  ['blocked', 'executionActivity.blocked'],
  ['unverified', 'executionActivity.unverified'],
  ['unsettled', 'executionActivity.unsettled'],
  ['settling', 'executionActivity.settling'],
  ['terminated', 'executionActivity.terminated'],
]);

function active(item: ActivitySample) {
  return item.settlement !== 'settled' && activeStates.has(item.status);
}

export function executionTree(records: ReadonlyMap<string, ActivitySample>) {
  const nodes = new Map<string, Branch>();
  const roots: Branch[] = [];
  for (const sample of [...records.values()].sort(activityOrder)) {
    nodes.set(sample.activity_id, { sample, children: [], unresolved: false });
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
  function visit(branch: Branch) {
    visited.add(branch);
    branch.children = branch.children.filter(child => !visited.has(child));
    const { associations } = branch.sample;
    for (const child of branch.children) {
      child.ancestorTask = associations.task_number || branch.ancestorTask;
      child.ancestorGroup = associations.work_group_id || branch.ancestorGroup;
      child.ancestorIssue = branch.sample.kind === 'issue' ? associations.run_id : branch.ancestorIssue;
      visit(child);
    }
  }
  roots.forEach(visit);
  // A cycle has no entry point. Surface the broken link without duplicating its subtree.
  for (const branch of nodes.values()) {
    if (visited.has(branch)) continue;
    branch.unresolved = true;
    roots.push(branch);
    visit(branch);
  }

  const candidates = roots.filter(root => !root.unresolved && active(root.sample));
  const primary = candidates.find(({ sample }) => sample.kind === 'issue' || sample.kind === 'task')
    ?? candidates[0] ?? roots.find(root => !root.unresolved) ?? roots[0];
  const others = roots.filter(root => root !== primary);
  const separate = others.filter(root => !root.unresolved && active(root.sample));
  return { primary, others, separate };
}
