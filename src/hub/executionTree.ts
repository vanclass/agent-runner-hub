import { activityOrder, needsActivityPresentation, type ActivitySample } from './runnerStructuredActivity';

export type Branch = {
  sample: ActivitySample;
  children: Branch[];
  unresolved: boolean;
  ancestorTask?: string;
  ancestorGroup?: string;
  ancestorIssue?: string;
};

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
