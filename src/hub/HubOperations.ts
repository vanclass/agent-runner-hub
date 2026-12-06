import { useCallback, useState } from 'react';
import type { HubText } from './i18n';

type OperationRow = { id: string; name: HubText; target: string; label: HubText };
export type HubOperation = OperationRow & (
  { status: 'pending' | 'running' } | { status: 'problem'; detail?: HubText }
);
export type HubOperationUpdate = HubOperation | { id: string; status: 'settled' };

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
  const dismiss = useCallback((id: string) => {
    setRows(previous => {
      const next = new Map(previous);
      next.delete(id);
      return next;
    });
  }, []);
  return { rows, update, dismiss };
}
