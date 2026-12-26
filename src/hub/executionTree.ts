import { activityOrder, type ActivitySample } from './runnerStructuredActivity';

export type Branch = {
  sample: ActivitySample;
  children: Branch[];
  unresolved: boolean;
  active: number;
};

const activeStates = new Set(['running', 'starting', 'pending', 'waiting', 'waiting_for_input',
  'interrupt_pending', 'paused', 'suspended', 'unsettled']);

function active(item: ActivitySample) {
  return item.settlement !== 'settled' && activeStates.has(item.status);
}

export function executionTree(records: ReadonlyMap<string, ActivitySample>) {
  const nodes = new Map<string, Branch>();
  const roots: Branch[] = [];
  for (const sample of [...records.values()].sort(activityOrder)) {
    nodes.set(sample.activity_id, { sample, children: [], unresolved: false, active: 0 });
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
  function count(branch: Branch): number {
    visited.add(branch);
    branch.children = branch.children.filter(child => !visited.has(child));
    branch.active = branch.children.reduce((sum, child) => sum + count(child), 0);
    return branch.active + Number(active(branch.sample));
  }
  roots.forEach(count);
  // A cycle has no entry point. Surface the broken link without duplicating its subtree.
  for (const branch of nodes.values()) {
    if (visited.has(branch)) continue;
    branch.unresolved = true;
    roots.push(branch);
    count(branch);
  }

  const candidates = roots.filter(root => !root.unresolved && active(root.sample));
  const primary = candidates.find(({ sample }) => sample.kind === 'issue' || sample.kind === 'task')
    ?? candidates[0] ?? roots.find(root => !root.unresolved) ?? roots[0];
  const separate = roots.filter(root => root !== primary && root.sample.status === 'running');
  return { primary, roots, separate };
}
