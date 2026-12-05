import { useRef, useState } from 'react';
import type { Activity, useWorkloadOperations } from './useWorkloadOperations';
import {
  workloadResult, WorkloadRequestError, type ExportPlan, type ExportSelection, type Inventory,
  type WorkloadLink, type Selector, type Identity,
} from './workloadManagement';

type ExactSelector = Selector & { workload: Identity };
type Source = { id: string; sourceTabName: string };
type ExportInput = { selection: ExportSelection; label?: string; source?: Source };
export type ExportDecision = {
  origin: WorkloadLink; plan: ExportPlan; target: ExactSelector; label: string; source?: Source;
};
export type ExportStrategy = 'numbered' | 'overwrite';
type Operations = Pick<ReturnType<typeof useWorkloadOperations>, 'run' | 'local' | 'exportBusy'>;

async function resolveSelection(origin: WorkloadLink, selection: ExportSelection): Promise<ExactSelector> {
  if ('selector' in selection) return selection.selector;
  const { scope, taskNumber } = selection;
  const inventory = await workloadResult<Inventory>(origin.id, 'inventory', { scope, view: 'export' });
  const matches = inventory.rows.filter(({ workload }) => workload.kind === 'task-run'
    && workload.identity === taskNumber && typeof workload.target_folder === 'string' && workload.target_folder.trim());
  if (matches.length !== 1) throw unavailable('WORKLOAD_SELECTION_UNAVAILABLE');
  return { scope, workload: matches[0].workload };
}

function unavailable(code: string) {
  return new WorkloadRequestError('not_sent', { failure_code: code });
}

export function useWorkloadExport({ run, local, exportBusy }: Operations, currentLink: () => WorkloadLink | undefined) {
  const [decision, setDecision] = useState<ExportDecision>();
  const pendingDecision = useRef<ExportDecision>();
  const busy = useRef(false);
  const [preparing, setPreparing] = useState(false);

  function publishDecision(value?: ExportDecision) {
    pendingDecision.current = value;
    setDecision(value);
  }

  async function start(item: ExportDecision, strategy?: ExportStrategy) {
    if (item.origin.id !== currentLink()?.id) {
      const error = unavailable('WORKLOAD_EXPORT_CONNECTION_UNAVAILABLE');
      local('export.start', item.label, error);
      throw error;
    }
    const response = await run<ExportPlan>(item.origin, {
      method: 'export.start', target: item.target, identity: item.label,
      requestId: item.source?.id, sourceTabName: item.source?.sourceTabName,
      params: { ...item.target, ...(strategy ? { strategy } : {}) },
    }, true);
    if (response.outcome !== 'decision_required') return true;
    if (!response.result?.collision) {
      const error = unavailable('WORKLOAD_EXPORT_UNAVAILABLE');
      local('export.start', item.label, error);
      throw error;
    }
    publishDecision({ ...item, plan: response.result });
    return false;
  }

  async function prepare(input: ExportInput, connect: () => WorkloadLink | Promise<WorkloadLink>) {
    const label = input.label ?? input.source?.sourceTabName ?? '';
    function fail(error: unknown): never {
      local('export.prepare', label, error);
      throw error;
    }
    if (busy.current || pendingDecision.current || exportBusy()) fail(unavailable('WORKLOAD_EXPORT_BUSY'));
    busy.current = true;
    setPreparing(true);
    try {
      const origin = await Promise.resolve().then(connect).catch(fail);
      if (!origin.methods.includes('export.prepare') || !origin.methods.includes('export.start'))
        return fail(unavailable('WORKLOAD_EXPORT_UNAVAILABLE'));
      const target = await resolveSelection(origin, input.selection).catch(fail);
      const itemLabel = input.label ?? target.workload.identity;
      const response = await run<ExportPlan>(origin, { method: 'export.prepare', identity: itemLabel, params: target });
      if (!response.result) return fail(unavailable('WORKLOAD_EXPORT_UNAVAILABLE'));
      if (origin.id !== currentLink()?.id) return fail(unavailable('WORKLOAD_EXPORT_CONNECTION_UNAVAILABLE'));
      const item = { origin, plan: response.result, target, label: itemLabel, source: input.source };
      if (input.source && !item.plan.collision) return await start(item);
      publishDecision(item);
      return false;
    } finally {
      busy.current = false;
      setPreparing(false);
    }
  }

  async function choose(item: ExportDecision, strategy?: ExportStrategy) {
    if (pendingDecision.current !== item || busy.current) return false;
    busy.current = true;
    publishDecision();
    setPreparing(true);
    try {
      return await start(item, strategy);
    } finally {
      busy.current = false;
      setPreparing(false);
    }
  }

  function dismiss() { publishDecision(); }

  async function cancel(item: Activity) {
    const link = currentLink();
    if (!link || link.id !== item.connectionId || !item.operation?.can_cancel) return;
    await run(link, { method: 'export.cancel', identity: item.identity, requestId: item.requestId,
      sourceTabName: item.sourceTabName, params: { operation_id: item.operation.operation_id } }, true);
  }

  return { decision, preparing, prepare, choose, dismiss, cancel };
}
