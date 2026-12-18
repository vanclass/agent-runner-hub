import type { ReviseHubOperation } from './HubOperations';
import { msg } from './i18n';
import { activeActivity, type Activity } from './useWorkloadOperations';
import { type ExportSelection } from './workloadManagement';
import { projectWorkloadActivity, workloadDiagnosticText, workloadStatus, workloadTarget } from './WorkloadOperationPresentation';


export function workloadExportPresentation(producer: string, revise: ReviseHubOperation) {
  const rowId = (requestId: string) => `workload-export:${producer}:${requestId}`;

  function register(requestId: string, selection: ExportSelection, label?: string) {
    const id = rowId(requestId);
    const selector = 'selector' in selection ? selection.selector : selection;
    const identity = 'selector' in selection ? selection.selector.workload.identity
      : 'executionId' in selection ? selection.executionId : 'discussionId' in selection ? selection.discussionId : selection.taskNumber;
    revise(id, () => ({
      id, name: msg('workloads.exportZip'), target: label || identity,
      fullTarget: workloadTarget(selector, identity), status: 'pending', label: msg('operations.preparing'),
    }));
  }

  function observe(item: Activity, cancel: (item: Activity) => Promise<void>) {
    if (!item.requestId) return;
    const id = rowId(item.requestId);
    if (item.method === 'export.cancel') {
      if (!activeActivity(item) && item.outcome !== 'success' && item.outcome !== 'cancelled') {
        revise(id, row => row && { ...row, detail: msg('workloads.exportCancelResult',
          { status: workloadStatus(item.outcome), detail: workloadDiagnosticText(item) }) });
      }
      return;
    }
    if (item.method !== 'export.start' && item.method !== 'export.prepare') return;
    revise(id, row => {
      if (!row) return;
      const next = projectWorkloadActivity({ ...row, cancel: undefined }, item);
      return {
        ...next,
        cancel: next.cancel
          ? { label: next.cancel.label, run: () => { void cancel(item).catch(() => {}); } }
          : undefined,
        detail: next.detail ?? row.detail,
      };
    });
  }

  return { register, observe, bind: (requestId: string) => ({ operationId: rowId(requestId) }),
    abandon: (requestId: string) => revise(rowId(requestId), () => undefined) };
}
