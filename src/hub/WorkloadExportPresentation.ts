import type { ReviseHubOperation } from './HubOperations';
import { msg } from './i18n';
import { evidenceText } from './ProjectDiagnostic';
import type { Json } from './projectManagement';
import { activeActivity, type Activity } from './useWorkloadOperations';
import { statusLabels, type ExportSelection, type Selector } from './workloadManagement';

function fullTarget({ scope, workload }: Selector, identity = workload?.identity) {
  const folder = workload?.target_folder;
  const runId = workload?.run_id;
  return [scope.project?.project ?? scope.project?.owner, scope.role_id, identity, typeof runId === 'string' ? runId : undefined,
    typeof folder === 'string' ? folder : undefined].filter(Boolean).join(' · ');
}

function describe(item: Activity) {
  const result = item.operation?.result;
  const diagnostic = item.diagnostic ?? (result && {
    failure_code: result.failure_code,
    recommended_next_action: result.recommended_action,
    details: result.diagnostic,
  });
  const detail = diagnostic && evidenceText(diagnostic as Json);
  const key = statusLabels[item.outcome];
  return { label: key ? msg(key) : item.outcome, detail: detail || undefined };
}

export function workloadExportPresentation(producer: string, revise: ReviseHubOperation) {
  const rowId = (requestId: string) => `workload-export:${producer}:${requestId}`;

  function register(requestId: string, selection: ExportSelection, label?: string) {
    const id = rowId(requestId);
    const selector = 'selector' in selection ? selection.selector : selection;
    const identity = 'selector' in selection ? selection.selector.workload.identity : selection.taskNumber;
    revise(id, () => ({
      id, name: msg('workloads.exportZip'), target: label || identity,
      fullTarget: fullTarget(selector, identity), status: 'pending', label: msg('operations.preparing'),
    }));
  }

  function observe(item: Activity, cancel: (item: Activity) => Promise<void>) {
    if (!item.requestId) return;
    const id = rowId(item.requestId);
    if (item.method === 'export.cancel') {
      if (!activeActivity(item) && item.outcome !== 'success' && item.outcome !== 'cancelled') {
        const { label, detail } = describe(item);
        revise(id, row => row && { ...row, detail: msg('workloads.exportCancelResult', { status: label, detail }) });
      }
      return;
    }
    if (item.method !== 'export.start' && item.method !== 'export.prepare') return;
    const { label, detail } = describe(item);
    const active = activeActivity(item);
    const pending = active || item.outcome === 'decision_required';
    const operation = item.operation;
    revise(id, row => {
      if (!row || item.outcome === 'success' || item.outcome === 'cancelled') return undefined;
      return {
        ...row,
        fullTarget: item.target ? fullTarget(item.target) : row.fullTarget,
        label,
        status: pending ? item.outcome === 'running' ? 'running' : 'pending' : 'problem',
        progress: operation && { completed: operation.completed, total: operation.total },
        cancel: active && operation?.can_cancel
          ? { label: msg('workloads.cancelExport'), run: () => { void cancel(item).catch(() => {}); } }
          : undefined,
        detail: detail ?? row.detail,
      };
    });
  }

  return { register, observe, abandon: (requestId: string) => revise(rowId(requestId), () => undefined) };
}
