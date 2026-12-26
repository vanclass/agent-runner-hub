import { useCallback, useMemo, useState } from 'react';
import type { HubText } from './i18n';
import { ExternalWorkerRestarts } from './ExternalWorkerRestarts';
import { externalOperationId, useExternalWorkObservation, withExternalState,
  type ActiveExternalJob } from './ExternalWorkPresentation';

export type HubOperation = {
  id: string; name: HubText; target: HubText; label: HubText;
  status: 'pending' | 'running' | 'decision' | 'problem' | 'success' | 'cancelled';
  fullTarget?: string;
  inlineOutcome?: boolean;
  progress?: { completed?: number; total?: number };
  facts?: readonly HubText[];
  cancel?: { label: HubText; run: () => void };
  detail?: HubText;
  cleanupOutcome?: string;
  residuals?: import('./workloadManagement').Residual[];
  retryDeletion?: () => void;
  awaitingReceipt?: boolean;
  uncertain?: boolean;
  domainProgress?: boolean;
  cancelWhileQueued?: boolean;
  externalFailure?: boolean;
};
export type HubOperationGroup = {
  id: string; name: HubText; children: readonly HubOperation[]; dismissed?: boolean;
  collecting?: boolean;
};
export type HubOperationEntry = HubOperation | HubOperationGroup;
export type UpdateHubOperations = (changes: readonly HubOperation[], groups?: readonly HubOperationGroup[]) => void;
export type ReviseHubOperation = (id: string, project: (row?: HubOperation) => HubOperation | undefined) => void;

const normal = (row: HubOperation) => row.status === 'success' || row.status === 'cancelled';
const active = (row: HubOperation) => row.status === 'pending' || row.status === 'running' || row.status === 'decision';
export const operationHasProblem = (row: HubOperation) => row.status === 'problem' || !!row.detail && !normal(row);

export function summarizeOperationGroup({ children, collecting }: HubOperationGroup) {
  const completed = children.filter(child => !active(child) && !child.awaitingReceipt).length;
  const problem = children.some(operationHasProblem);
  const status = children.some(child => child.status === 'decision') ? 'decision'
    : children.some(child => child.status === 'running') ? 'running'
    : collecting || children.some(child => child.status === 'pending') ? 'pending'
    : problem ? 'problem' : children.every(child => child.status === 'cancelled') ? 'cancelled' : 'success';
  const counts = { running: 0, pending: 0, decision: 0, success: 0, cancelled: 0, problem: 0, deletionIncomplete: 0, uncertain: 0 };
  for (const child of children) counts[child.uncertain || child.awaitingReceipt ? 'uncertain' : child.cleanupOutcome === 'deletion_incomplete' ? 'deletionIncomplete' : child.status]++;
  return { completed, total: children.length, problem, status, counts,
    dismissible: problem && !collecting && !children.some(active) };
}

function reviseEntry(entries: Map<string, HubOperationEntry>, id: string, project: Parameters<ReviseHubOperation>[1]) {
  for (const entry of entries.values()) {
    if (!('children' in entry)) continue;
    const index = entry.children.findIndex(child => child.id === id);
    if (index === -1) continue;
    const child = entry.children[index];
    const row = project(child);
    if (!row || row === child) return;
    const children = entry.children.map((member, i) => i === index ? row : member);
    if (!entry.collecting && children.every(normal) || entry.dismissed && children.every(member => !active(member) && !member.awaitingReceipt))
      entries.delete(entry.id);
    else entries.set(entry.id, { ...entry, children });
    return;
  }
  const current = entries.get(id);
  const row = project(current && !('children' in current) ? current : undefined);
  if (row && !normal(row)) entries.set(id, row);
  else entries.delete(id);
}

function mergeExternalWork(entries: Map<string, HubOperationEntry>, jobs: ActiveExternalJob[]) {
  const activeJobs = new Map(jobs.map(job => [externalOperationId(job), job]));
  function merge(row: HubOperation) {
    const job = activeJobs.get(row.id);
    activeJobs.delete(row.id);
    if (job) return withExternalState(job, row);
    return row.cancelWhileQueued ? { ...row, cancel: undefined } : row;
  }
  const rows = new Map<string, HubOperationEntry>();
  for (const [id, entry] of entries) {
    if ('children' in entry) {
      const children = entry.children.map(merge);
      if (!entry.dismissed) rows.set(id, { ...entry, children });
    } else rows.set(id, merge(entry));
  }
  for (const job of activeJobs.values()) {
    const row = withExternalState(job);
    const groupId = job.presentation?.groupId;
    if (!groupId) rows.set(row.id, row);
    else {
      const group = rows.get(groupId);
      if (group && 'children' in group) rows.set(groupId, { ...group, children: [...group.children, row] });
      else if (!entries.has(groupId)) rows.set(groupId, { id: groupId, name: row.name, children: [row] });
    }
  }
  return rows;
}

export function useHubOperations() {
  const [entries, setEntries] = useState(() => new Map<string, HubOperationEntry>());
  const update = useCallback<UpdateHubOperations>((changes, groups = []) => {
    setEntries(previous => {
      const next = new Map(previous);
      for (const group of groups) {
        const children = group.children.map(child => {
          const earlier = next.get(child.id);
          next.delete(child.id);
          return earlier && !('children' in earlier) ? earlier : child;
        });
        if (group.collecting !== undefined) {
          const existing = next.get(group.id);
          if (existing && 'children' in existing) children.unshift(...existing.children);
          if (!group.collecting && children.every(normal)) next.delete(group.id);
        }
        if (children.length && (group.collecting || !children.every(normal))) next.set(group.id, { ...group, children });
      }
      for (const change of changes) reviseEntry(next, change.id, () => change);
      return next;
    });
  }, []);
  const revise = useCallback<ReviseHubOperation>((id, project) => {
    setEntries(previous => {
      const next = new Map(previous);
      reviseEntry(next, id, project);
      return next;
    });
  }, []);
  const dismiss = useCallback((id: string) => setEntries(previous => {
    const next = new Map(previous);
    const entry = next.get(id);
    // Keep routing a dismissed provisional result until its original observation closes.
    if (entry && 'children' in entry && entry.children.some(child => child.awaitingReceipt))
      next.set(id, { ...entry, dismissed: true });
    else next.delete(id);
    return next;
  }), []);
  const [workerRestarts] = useState(() => new ExternalWorkerRestarts(update));
  const externalUsage = useExternalWorkObservation(revise, workerRestarts);
  const rows = useMemo(() => mergeExternalWork(entries, externalUsage?.jobs ?? []), [entries, externalUsage]);
  return { rows, update, revise, dismiss, externalUsage, workerRestarts };
}
