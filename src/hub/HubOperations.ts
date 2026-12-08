import { useCallback, useMemo, useState } from 'react';
import type { HubText } from './i18n';

export type HubOperation = {
  id: string; name: HubText; target: HubText; label: HubText;
  status: 'pending' | 'running' | 'decision' | 'problem' | 'success' | 'cancelled';
  fullTarget?: string;
  progress?: { completed?: number; total?: number };
  facts?: readonly HubText[];
  cancel?: { label: HubText; run: () => void };
  detail?: HubText;
  awaitingReceipt?: boolean;
};
export type HubOperationGroup = {
  id: string; name: HubText; children: readonly HubOperation[]; dismissed?: boolean;
};
export type HubOperationEntry = HubOperation | HubOperationGroup;
export type UpdateHubOperations = (changes: readonly HubOperation[], groups?: readonly HubOperationGroup[]) => void;
export type ReviseHubOperation = (id: string, project: (row?: HubOperation) => HubOperation | undefined) => void;

const normal = (row: HubOperation) => row.status === 'success' || row.status === 'cancelled';
const active = (row: HubOperation) => row.status === 'pending' || row.status === 'running' || row.status === 'decision';
export const operationHasProblem = (row: HubOperation) => row.status === 'problem' || !!row.detail && !normal(row);

export function summarizeOperationGroup({ children }: HubOperationGroup) {
  const completed = children.filter(child => !active(child) && !child.awaitingReceipt).length;
  const problem = children.some(operationHasProblem);
  const status = children.some(child => child.status === 'decision') ? 'decision'
    : children.some(child => child.status === 'running') ? 'running'
    : children.some(child => child.status === 'pending') ? 'pending' : 'problem';
  return { completed, total: children.length, problem, status,
    dismissible: problem && !children.some(active) };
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
    if (children.every(normal) || entry.dismissed && children.every(member => !active(member) && !member.awaitingReceipt))
      entries.delete(entry.id);
    else entries.set(entry.id, { ...entry, children });
    return;
  }
  const current = entries.get(id);
  const row = project(current && !('children' in current) ? current : undefined);
  if (row && !normal(row)) entries.set(id, row);
  else entries.delete(id);
}

export function useHubOperations() {
  const [entries, setEntries] = useState(() => new Map<string, HubOperationEntry>());
  const update = useCallback<UpdateHubOperations>((changes, groups = []) => {
    setEntries(previous => {
      const next = new Map(previous);
      for (const group of groups) if (!group.children.every(normal)) next.set(group.id, group);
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
  const rows = useMemo(() => new Map(Array.from(entries).filter(([, entry]) =>
    !('children' in entry && entry.dismissed))), [entries]);
  return { rows, update, revise, dismiss };
}
