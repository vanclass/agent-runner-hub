import { useRef, useState } from 'react';
import { submitWorkloadBatch, type useWorkloadOperations } from './useWorkloadOperations';
import { same } from './runnerConfigContract';
import {
  discarded, workloadResult, WorkloadRequestError, type ExportPlan, type ExportSelection, type ExternalWorkBinding, type Inventory,
  identityKey, type Scope, type Selector, type Identity,
} from './workloadManagement';

type ExactSelector = Selector & { workload: Identity };
type Source = { id: string; sourceTabName: string };
export type ExportInput = { selection: ExportSelection; label?: string; source?: Source; requestId?: string; root?: string };
export type ExportDecision = {
  root?: string; plan: ExportPlan; target: ExactSelector; label: string; source?: Source; requestId?: string;
  sharedDestination?: boolean;
};
export type ExportStrategy = 'numbered' | 'overwrite';
type Operations = Pick<ReturnType<typeof useWorkloadOperations>, 'run' | 'local'>;

function resolveTask(inventory: Inventory, { scope, taskNumber }: Extract<ExportSelection, { taskNumber: string }>): ExactSelector {
  const matches = inventory.rows.filter(row => !discarded(row) && same(row.origin, scope.project)
    && row.workload.kind === 'task-run' && row.workload.identity === taskNumber
    && typeof row.workload.target_folder === 'string' && row.workload.target_folder.trim());
  if (matches.length !== 1) throw unavailable(selectionUnavailable);
  return { scope, workload: matches[0].workload };
}

const selectionUnavailable = 'WORKLOAD_SELECTION_UNAVAILABLE';

// Only a complete inventory without a usable row for this identity proves removal.
function absent({ complete, rows }: Inventory, selection: ExportSelection) {
  if (complete !== true) return false;
  const exact = 'selector' in selection ? identityKey(selection.selector.workload) : undefined;
  return !rows.some(row => !discarded(row) && (exact ? identityKey(row.workload) === exact
    : 'taskNumber' in selection ? row.workload.kind === 'task-run' && row.workload.identity === selection.taskNumber
      : row.workload.run_id === ('discussionId' in selection ? selection.discussionId
        : 'executionId' in selection ? selection.executionId : undefined)));
}

function unavailable(code: string) {
  return new WorkloadRequestError('not_sent', { failure_code: code });
}

export function useWorkloadExport({ run, local }: Operations, bind?: (requestId: string) => ExternalWorkBinding,
  onAbsent?: (root: string, selection: ExportSelection) => void) {
  const [decisions, setDecisions] = useState<ExportDecision[]>([]);
  const [batches, setBatches] = useState<ExportDecision[][]>([]);
  const pendingBatches = useRef(new Set<ExportDecision[]>());
  const pending = useRef(new Set<ExportDecision>());
  const taskSelectors = useRef(new Map<string, Promise<ExactSelector>>());
  const pendingInventories = useRef(new Map<string, Promise<Inventory>>());

  function readInventory(scope: Scope, root?: string, requestId?: string) {
    const key = JSON.stringify([root, scope]);
    let inventory = pendingInventories.current.get(key);
    if (!inventory) {
      inventory = workloadResult<Inventory>('inventory', { scope, view: 'export' }, root,
        requestId ? bind?.(requestId) : undefined)
        .finally(() => pendingInventories.current.delete(key));
      pendingInventories.current.set(key, inventory);
    }
    return inventory;
  }

  function exactSelection(selection: ExportSelection, root?: string, requestId?: string) {
    if ('selector' in selection) return Promise.resolve(selection.selector);
    const key = JSON.stringify([root, selection]);
    let exact = taskSelectors.current.get(key);
    if (!exact) {
      exact = readInventory(selection.scope, root, requestId).then(value => {
        if (root && absent(value, selection)) onAbsent?.(root, selection);
        if ('taskNumber' in selection) return resolveTask(value, selection);
        const { scope } = selection;
        const discussion = 'discussionId' in selection;
        const id = discussion ? selection.discussionId : selection.executionId;
        const matches = value.rows.filter(row => !discarded(row)).filter(({ workload }) => workload.kind === scope.kind && workload.run_id === id
          && (discussion ? workload.identity === 'discussion-' + id : !workload.identity.startsWith('discussion-')));
        if (!value.complete || matches.length !== 1) throw unavailable(selectionUnavailable);
        return { scope, workload: matches[0].workload };
      }).catch(error => {
        taskSelectors.current.delete(key);
        throw error;
      });
      if (!('discussionId' in selection)) taskSelectors.current.set(key, exact);
    }
    return exact;
  }

  function publishDecision(value: ExportDecision) {
    pending.current.add(value);
    setDecisions(previous => [...previous, value]);
  }

  async function start(item: Omit<ExportDecision, 'plan'>, strategy?: ExportStrategy, registered?: () => void) {
    const response = await run<ExportPlan>({
      method: 'export.start', target: item.target, identity: item.source ? item.label : item.target.workload.identity,
      displayTarget: item.label,
      requestId: item.requestId, sourceTabName: item.source?.sourceTabName, root: item.root,
      params: { ...item.target, ...(strategy ? { strategy } : {}) },
    }, true, registered);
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

  async function readPlan(input: ExportInput) {
    const label = input.label ?? input.source?.sourceTabName ?? '';
    const requestId = input.source?.id ?? input.requestId;
    function fail(error: unknown): never {
      local('export.prepare', label, error, requestId);
      throw error;
    }
    const target = await exactSelection(input.selection, input.root, requestId).catch(fail);
    const item = { root: input.root, target, label: input.label ?? target.workload.identity, source: input.source, requestId };
    if (input.source) return { item };
    const response = await run<ExportPlan>({
      method: 'export.prepare', identity: target.workload.identity, displayTarget: item.label, params: target, target, requestId,
    });
    if (!response) return;
    if (!response.result) return fail(unavailable('WORKLOAD_EXPORT_UNAVAILABLE'));
    return { item, plan: response.result };
  }

  async function prepare(input: ExportInput) {
    const result = await readPlan(input);
    if (!result) return false;
    if (!result.plan) {
      try {
        return await start(result.item);
      } catch (error) {
        const { root, selection } = input;
        if (root && onAbsent && error instanceof WorkloadRequestError && error.diagnostic.failure_code === selectionUnavailable) {
          // Runner uses this code for incomplete discovery too. One inventory read separates removal from a failed lookup.
          taskSelectors.current.delete(JSON.stringify([root, selection]));
          const scope = 'selector' in selection ? selection.selector.scope : selection.scope;
          const inventory = await readInventory(scope, root, result.item.requestId).catch(() => undefined);
          if (inventory && absent(inventory, selection)) onAbsent(root, selection);
        }
        throw error;
      }
    }
    publishDecision({ ...result.item, plan: result.plan });
    return false;
  }

  async function prepareBatch(inputs: ExportInput[]) {
    const results = await Promise.allSettled(inputs.map(readPlan));
    const batch = results.flatMap(result => {
      if (result.status === 'fulfilled' && result.value?.plan) {
        return [{ ...result.value.item, plan: result.value.plan }];
      }
      return [];
    });
    if (batch.length) {
      const destinations = new Map<string, number>();
      const pathKey = (item: ExportDecision) => item.plan.base_archive.replaceAll('/', '\\').toLowerCase();
      for (const item of batch) {
        const destination = pathKey(item);
        destinations.set(destination, (destinations.get(destination) ?? 0) + 1);
      }
      const decisions = batch.map(item => ({ ...item, sharedDestination: (destinations.get(pathKey(item)) ?? 0) > 1 }));
      pendingBatches.current.add(decisions);
      setBatches(previous => [...previous, decisions]);
    }
    const failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  }

  function dismissBatch(batch: ExportDecision[]) {
    if (!pendingBatches.current.delete(batch)) return false;
    setBatches(previous => previous.filter(item => item !== batch));
    return true;
  }

  async function submitBatch(batch: ExportDecision[], strategies: ReadonlyMap<ExportDecision, ExportStrategy>) {
    if (!dismissBatch(batch)) return;
    await submitWorkloadBatch(batch, (item, registered) => start(item, strategies.get(item), registered));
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

  return { decision: decisions[0], batch: batches[0], prepare, choose, dismiss, prepareBatch, dismissBatch, submitBatch };
}
