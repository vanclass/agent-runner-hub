import { useCallback, useEffect, useRef } from 'react';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { ReviseHubOperation } from './HubOperations';
import { msg, type HubText, type MessageKey } from './i18n';
import { projectManagementAvailable } from './projectManagement';
import { useWorkloadBatchPresentation } from './WorkloadBatchPresentation';
import { activeActivity, type Activity } from './useWorkloadOperations';
import {
  projectWorkloadActivity, workloadDiagnosticText, workloadStatus, workloadTarget, type WorkloadRow,
} from './WorkloadOperationPresentation';
import { mainWindow, workloadActionWindow, type Selector } from './workloadManagement';

const updateEvent = 'workload-management-operation';
const cancelEvent = 'workload-management-operation-cancel';

const categories = new Map<string, MessageKey>([
  ['export.prepare', 'workloads.exportZip'], ['export.start', 'workloads.exportZip'],
  ['cleanup.start', 'workloads.cleanSelected'], ['cleanup.bulk', 'workloads.cleanScope'],
  ['cleanup.cancel', 'workloads.cancelWaiting'], ['tag.write', 'workloads.saveTag'],
  ['recovery.adopt', 'workloads.recover'], ['workload.reissue', 'workloads.reissue'], ['workload.settle', 'workloads.settle'],
]);

type Cancel = { requestId: string; token: string };
type Update = { requestId: string } & ({ row?: WorkloadRow } | { cancelProblem: HubText });
type Decision = { requestId: string; label: string; target: Selector };

function rowFor(requestId: string, method: string, target: string, selector?: Selector): WorkloadRow | undefined {
  const category = categories.get(method);
  if (!category) return;
  return {
    id: 'workload-management:' + requestId, name: msg(category), target,
    fullTarget: selector && workloadTarget(selector), status: 'pending', label: msg('operations.preparing'),
  };
}

export function useWorkloadManagementPresentation(cancel: (requestId: string, token: string) => void) {
  const sendTail = useRef(Promise.resolve());
  const cancelLatest = useRef(cancel);
  cancelLatest.current = cancel;
  useEffect(() => {
    let live = true;
    const subscription = listen<Cancel>(cancelEvent, ({ payload }) => {
      if (live) cancelLatest.current(payload.requestId, payload.token);
    }, { target: workloadActionWindow });
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, []);

  const send = useCallback((update: Update) => {
    sendTail.current = sendTail.current.then(() => emitTo(mainWindow, updateEvent, update)).catch(() => {});
  }, []);
  const sendBatch = useCallback((id: string, row?: WorkloadRow) => send({
    requestId: 'batch:' + id, row: row && { ...row, id: 'workload-management:batch:' + id },
  }), [send]);
  const batches = useWorkloadBatchPresentation(sendBatch);

  function observe(item: Activity, terminal: boolean) {
    batches.observe(item, terminal);
    const { requestId } = item;
    if (!requestId) return;
    if (item.presentationMethod && item.method.endsWith('.cancel')) {
      if (!activeActivity(item) && !['success', 'cancelled'].includes(item.outcome)) {
        const message = item.method === 'export.cancel' ? 'workloads.exportCancelResult'
          : item.method === 'cleanup.cancel' ? 'workloads.cleanupCancelResult' : 'workloads.queueCancelResult';
        send({ requestId, cancelProblem: msg(message, { status: workloadStatus(item.outcome), detail: workloadDiagnosticText(item) }) });
      }
      return;
    }
    const row = rowFor(requestId, item.presentationMethod ?? item.method, item.displayTarget ?? item.identity, item.target);
    if (!row) return;
    const decision = (item.method === 'export.prepare' || item.method === 'actions.resolve') && item.outcome === 'success';
    send({ requestId, row: projectWorkloadActivity(row, decision ? { ...item, outcome: 'decision_required' } : item) });
  }

  function decide(method: string, { requestId, label, target }: Decision) {
    const row = rowFor(requestId, method, label, target);
    if (row) send({ requestId, row: { ...row, status: 'decision', label: msg('workloads.decisionRequired') } });
  }

  function prepareExport({ requestId, label, target }: Decision) {
    send({ requestId, row: rowFor(requestId, 'export.prepare', label, target) });
  }

  return { observe, decide, prepareExport, batches: batches.batches, registerBatch: batches.register,
    settleResolution: batches.settleResolution, abandon: (requestId: string) => send({ requestId }) };
}

export function useWorkloadManagementFeed(revise: ReviseHubOperation) {
  useEffect(() => {
    if (!projectManagementAvailable()) return;
    let live = true;
    const subscription = listen<Update>(updateEvent, ({ payload }) => {
      if (!live) return;
      const { requestId } = payload;
      revise('workload-management:' + requestId, previous => {
        if ('cancelProblem' in payload) return previous && previous.status !== 'problem'
          ? { ...previous, detail: payload.cancelProblem } : previous;
        const row = payload.row;
        if (!row) return;
        const action = row.cancel;
        const cancel = action && {
          label: action.label,
          run: () => { void emitTo(workloadActionWindow, cancelEvent, {
            requestId, token: action.token,
          } satisfies Cancel).catch(() => {}); },
        };
        return { ...row, cancel, detail: row.detail ?? (row.status !== 'problem' ? previous?.detail : undefined) };
      });
    }, { target: mainWindow });
    return () => { live = false; void subscription.then(stop => stop()).catch(() => {}); };
  }, [revise]);
}
