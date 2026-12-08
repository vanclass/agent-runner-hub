import { useRef, useState } from 'react';
import type { useWorkloadOperations } from './useWorkloadOperations';
import { same } from './runnerConfigContract';
import {
  workloadResult, WorkloadRequestError, type ExportPlan, type ExportSelection, type Inventory,
  type Selector, type Identity,
} from './workloadManagement';

type ExactSelector = Selector & { workload: Identity };
type Source = { id: string; sourceTabName: string };
type ExportInput = { selection: ExportSelection; label?: string; source?: Source; requestId?: string; root?: string };
export type ExportDecision = {
  root?: string; plan: ExportPlan; target: ExactSelector; label: string; source?: Source; requestId?: string;
};
export type ExportStrategy = 'numbered' | 'overwrite';
type Operations = Pick<ReturnType<typeof useWorkloadOperations>, 'run' | 'local'>;

function resolveTask(inventory: Inventory, { scope, taskNumber }: Extract<ExportSelection, { taskNumber: string }>): ExactSelector {
  const matches = inventory.rows.filter(({ workload, origin: target }) => same(target, scope.project) && workload.kind === 'task-run'
    && workload.identity === taskNumber && typeof workload.target_folder === 'string' && workload.target_folder.trim());
  if (matches.length !== 1) throw unavailable('WORKLOAD_SELECTION_UNAVAILABLE');
  return { scope, workload: matches[0].workload };
}

function unavailable(code: string) {
  return new WorkloadRequestError('not_sent', { failure_code: code });
}

export function useWorkloadExport({ run, local }: Operations) {
  const [decisions, setDecisions] = useState<ExportDecision[]>([]);
  const pending = useRef(new Set<ExportDecision>());
  const taskSelectors = useRef(new Map<string, Promise<ExactSelector>>());
  const pendingInventories = useRef(new Map<string, Promise<Inventory>>());

  function exactSelection(selection: ExportSelection, root?: string) {
    if ('selector' in selection) return Promise.resolve(selection.selector);
    const key = JSON.stringify([root, selection]);
    let exact = taskSelectors.current.get(key);
    if (!exact) {
      const scope = JSON.stringify([root, selection.scope]);
      let inventory = pendingInventories.current.get(scope);
      if (!inventory) {
        inventory = workloadResult<Inventory>('inventory', { scope: selection.scope, view: 'export' }, root)
          .finally(() => pendingInventories.current.delete(scope));
        pendingInventories.current.set(scope, inventory);
      }
      exact = inventory.then(value => resolveTask(value, selection)).catch(error => {
        taskSelectors.current.delete(key);
        throw error;
      });
      taskSelectors.current.set(key, exact);
    }
    return exact;
  }

  function publishDecision(value: ExportDecision) {
    pending.current.add(value);
    setDecisions(previous => [...previous, value]);
  }

  async function start(item: Omit<ExportDecision, 'plan'>, strategy?: ExportStrategy) {
    const response = await run<ExportPlan>({
      method: 'export.start', target: item.target, identity: item.label,
      requestId: item.requestId, sourceTabName: item.source?.sourceTabName, root: item.root,
      params: { ...item.target, ...(strategy ? { strategy } : {}) },
    }, true);
    if (!response) return false;
    if (response.outcome !== 'decision_required') return true;
    if (!response.result?.collision) {
      const error = unavailable('WORKLOAD_EXPORT_UNAVAILABLE');
      local('export.start', item.label, error, item.requestId);
      throw error;
    }
    publishDecision({ ...item, plan: response.result });
    return false;
  }

  async function prepare(input: ExportInput) {
    const label = input.label ?? input.source?.sourceTabName ?? '';
    const requestId = input.source?.id ?? input.requestId;
    function fail(error: unknown): never {
      local('export.prepare', label, error, requestId);
      throw error;
    }
    const target = await exactSelection(input.selection, input.root).catch(fail);
    const item = { root: input.root, target, label: input.label ?? target.workload.identity, source: input.source, requestId };
    if (input.source) return start(item);
    const response = await run<ExportPlan>({
      method: 'export.prepare', identity: item.label, params: target, target, requestId,
    });
    if (!response) return false;
    if (!response.result) return fail(unavailable('WORKLOAD_EXPORT_UNAVAILABLE'));
    publishDecision({ ...item, plan: response.result });
    return false;
  }

  async function choose(item: ExportDecision, strategy?: ExportStrategy) {
    if (!dismiss(item)) return false;
    return start(item, strategy);
  }

  function dismiss(item: ExportDecision) {
    if (!pending.current.delete(item)) return false;
    setDecisions(previous => previous.filter(decision => decision !== item));
    return true;
  }

  return { decision: decisions[0], prepare, choose, dismiss };
}
