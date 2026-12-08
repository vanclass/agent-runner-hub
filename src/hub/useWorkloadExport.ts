import { useRef, useState } from 'react';
import type { Activity, useWorkloadOperations } from './useWorkloadOperations';
import { same } from './runnerConfigContract';
import {
  workloadResult, WorkloadRequestError, type ExportPlan, type ExportSelection, type Inventory,
  type WorkloadLink, type Selector, type Identity,
} from './workloadManagement';

type ExactSelector = Selector & { workload: Identity };
type Source = { id: string; sourceTabName: string };
type ExportInput = { selection: ExportSelection; label?: string; source?: Source; requestId?: string };
export type ExportDecision = {
  origin: WorkloadLink; plan: ExportPlan; target: ExactSelector; label: string; source?: Source; requestId?: string;
};
export type ExportStrategy = 'numbered' | 'overwrite';
type Operations = Pick<ReturnType<typeof useWorkloadOperations>, 'run' | 'local'>;

async function resolveTask(origin: WorkloadLink, { scope, taskNumber }: Extract<ExportSelection, { taskNumber: string }>): Promise<ExactSelector> {
  const inventory = await workloadResult<Inventory>(origin.id, 'inventory', { scope, view: 'export' });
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

  function exactSelection(origin: WorkloadLink, selection: ExportSelection) {
    if ('selector' in selection) return Promise.resolve(selection.selector);
    const key = JSON.stringify([origin.id, selection]);
    let exact = taskSelectors.current.get(key);
    if (!exact) {
      exact = resolveTask(origin, selection).catch(error => {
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
    const response = await run<ExportPlan>(item.origin, {
      method: 'export.start', target: item.target, identity: item.label,
      requestId: item.requestId, sourceTabName: item.source?.sourceTabName,
      params: { ...item.target, ...(strategy ? { strategy } : {}) },
    }, true);
    if (response.outcome !== 'decision_required') return true;
    if (!response.result?.collision) {
      const error = unavailable('WORKLOAD_EXPORT_UNAVAILABLE');
      local('export.start', item.label, error, item.requestId);
      throw error;
    }
    publishDecision({ ...item, plan: response.result });
    return false;
  }

  async function prepare(input: ExportInput, connect: () => WorkloadLink | Promise<WorkloadLink>) {
    const label = input.label ?? input.source?.sourceTabName ?? '';
    const requestId = input.source?.id ?? input.requestId;
    function fail(error: unknown): never {
      local('export.prepare', label, error, requestId);
      throw error;
    }
    const origin = await Promise.resolve().then(connect).catch(fail);
    const target = await exactSelection(origin, input.selection).catch(fail);
    const item = { origin, target, label: input.label ?? target.workload.identity, source: input.source, requestId };
    if (input.source) return start(item);
    const response = await run<ExportPlan>(origin, {
      method: 'export.prepare', identity: item.label, params: target, target, requestId,
    });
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

  async function cancel(item: Activity) {
    if (!item.origin || !item.operation) return;
    await run(item.origin, { method: 'export.cancel', identity: item.identity, requestId: item.requestId,
      sourceTabName: item.sourceTabName, params: { operation_id: item.operation.operation_id } }, true);
  }

  return { decision: decisions[0], prepare, choose, dismiss, cancel };
}
