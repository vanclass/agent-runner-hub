import { useCallback, useState } from 'react';
import type { HubText } from './i18n';

export type HubOperation = {
  id: string; name: HubText; target: HubText; label: HubText;
  status: 'pending' | 'running' | 'decision' | 'problem';
  fullTarget?: string;
  progress?: { completed?: number; total?: number };
  facts?: readonly HubText[];
  cancel?: { label: HubText; run: () => void };
  detail?: HubText;
};
export type HubOperationUpdate = HubOperation | { id: string; status: 'settled' };
export type ReviseHubOperation = (id: string, project: (row?: HubOperation) => HubOperation | undefined) => void;

export function useHubOperations() {
  const [rows, setRows] = useState<ReadonlyMap<string, HubOperation>>(() => new Map());
  const update = useCallback((changes: readonly HubOperationUpdate[]) => {
    setRows(previous => {
      const next = new Map(previous);
      for (const change of changes) {
        if (change.status === 'settled') next.delete(change.id);
        else next.set(change.id, change);
      }
      return next;
    });
  }, []);
  const revise = useCallback<ReviseHubOperation>((id, project) => {
    setRows(previous => {
      const current = previous.get(id);
      const row = project(current);
      if (row === current) return previous;
      const next = new Map(previous);
      if (row) next.set(id, row);
      else next.delete(id);
      return next;
    });
  }, []);
  const dismiss = useCallback((id: string) => revise(id, () => undefined), [revise]);
  return { rows, update, revise, dismiss };
}
