import { useRef, useState } from 'react';
import { useHubTranslation } from './i18n';
import { DiagnosticDetails } from './ProjectDiagnostic';
import type { Diagnostic } from './projectManagement';
import { WorkloadExportDialog } from './WorkloadExportDialog';
import { activeActivity, WorkloadStatus } from './WorkloadManagementLog';
import { useWorkloadExport } from './useWorkloadExport';
import { useWorkloadOperations } from './useWorkloadOperations';
import { connectWorkloadExport, workloadDiagnostic, type ExportRequest, type WorkloadLink } from './workloadManagement';

export function useHubWorkloadExport() {
  const { t } = useHubTranslation();
  const [link, setLink] = useState<WorkloadLink>();
  const origin = useRef<WorkloadLink>();
  const operations = useWorkloadOperations(link);
  const exports = useWorkloadExport(operations, () => origin.current);
  const [requestId, setRequestId] = useState<string>();
  const [diagnostic, setDiagnostic] = useState<Diagnostic>();
  const [cancelling, setCancelling] = useState(false);

  async function exportRecent(root: string, { selection, ...source }: ExportRequest) {
    try {
      await exports.prepare({ selection, source }, async () => {
        setRequestId(source.id);
        setDiagnostic(undefined);
        const next = await connectWorkloadExport(root);
        origin.current = next;
        setLink(next);
        return next;
      });
    } catch (error) { setDiagnostic(workloadDiagnostic(error)); }
  }

  const item = operations.log.find(entry => entry.method === 'export.start' && entry.requestId === requestId);
  const active = item && activeActivity(item);
  const result = item?.operation?.result;
  const failure = diagnostic ?? item?.diagnostic ?? (result?.failure_code ? {
    failure_code: result.failure_code, recommended_next_action: result.recommended_action, details: result.diagnostic,
  } : undefined);
  const status = exports.preparing ? 'pending' : item?.outcome;
  const presentation = <>
    {(exports.preparing || active || failure) && <section className="workload-export-status" aria-label={t('workloads.export')}>
      <span role={failure ? 'alert' : 'status'}>{t('workloads.exportZip')} · <WorkloadStatus status={status ?? 'failure'} />
        {item?.operation?.completed != null && item.operation.total != null
          && ' · ' + t('workloads.progress', { completed: item.operation.completed, total: item.operation.total })}
      </span>
      {active && item.operation?.can_cancel && <button type="button" disabled={cancelling} onClick={() => {
        setCancelling(true);
        void exports.cancel(item).catch(error => setDiagnostic(workloadDiagnostic(error))).finally(() => setCancelling(false));
      }}>{t('workloads.cancelExport')}</button>}
      {failure && <DiagnosticDetails diagnostic={failure} />}
      {failure && <button type="button" onClick={() => {
        setDiagnostic(undefined);
        if (!active) setRequestId(undefined);
      }}>{t('workloads.close')}</button>}
    </section>}
    {exports.decision && <WorkloadExportDialog decision={exports.decision} close={exports.dismiss} choose={strategy => {
      void exports.choose(exports.decision!, strategy).catch(error => setDiagnostic(workloadDiagnostic(error)));
    }} />}
  </>;

  return { exportRecent, presentation };
}
