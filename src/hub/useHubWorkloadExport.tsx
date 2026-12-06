import { useState } from 'react';
import { useHubTranslation } from './i18n';
import { DiagnosticDetails } from './ProjectDiagnostic';
import { WorkloadExportDialog } from './WorkloadExportDialog';
import { WorkloadStatus } from './WorkloadManagementLog';
import { useWorkloadExport } from './useWorkloadExport';
import { activeActivity, useWorkloadOperations } from './useWorkloadOperations';
import { connectWorkloadExport, type ExportRequest } from './workloadManagement';

export function useHubWorkloadExport() {
  const { t } = useHubTranslation();
  const operations = useWorkloadOperations();
  const exports = useWorkloadExport(operations);
  const [pending, setPending] = useState<Omit<ExportRequest, 'selection'>[]>([]);

  async function exportRecent(root: string, { selection, ...source }: ExportRequest) {
    setPending(previous => [...previous, source]);
    try {
      await exports.prepare({ selection, source }, () => connectWorkloadExport(root));
    } catch { /* The export owner records request failures. */ }
    finally { setPending(previous => previous.filter(item => item.id !== source.id)); }
  }

  const presentation = <>
    {pending.filter(source => !operations.log.some(item => item.requestId === source.id)).map(source =>
      <section key={source.id} className="workload-export-status" aria-label={t('workloads.export')}>
        <span role="status">{t('workloads.exportZip')} · {source.sourceTabName} · <WorkloadStatus status="pending" /></span>
      </section>)}
    {operations.log.map(item => {
      const active = item.method === 'export.start' && activeActivity(item);
      const result = item.operation?.result;
      const failure = item.diagnostic ?? (result?.failure_code ? {
        failure_code: result.failure_code, recommended_next_action: result.recommended_action, details: result.diagnostic,
      } : undefined);
      if (!active && !failure) return null;
      return <section key={item.id} className="workload-export-status" aria-label={t('workloads.export')}>
      <span role={failure ? 'alert' : 'status'}>{t('workloads.exportZip')} · {item.sourceTabName || item.identity} · <WorkloadStatus status={item.outcome} />
        {item.operation?.completed != null && item.operation.total != null
          && ' · ' + t('workloads.progress', { completed: item.operation.completed, total: item.operation.total })}
      </span>
      {active && item.operation?.can_cancel && <button type="button" onClick={() =>
        void exports.cancel(item).catch(() => {})}>{t('workloads.cancelExport')}</button>}
      {failure && <DiagnosticDetails diagnostic={failure} />}
      {failure && <button type="button" onClick={() => operations.dismiss(item.id)}>
        {t('workloads.close')}</button>}
    </section>})}
    {exports.decision && <WorkloadExportDialog decision={exports.decision} close={() => exports.dismiss(exports.decision!)} choose={strategy => {
      void exports.choose(exports.decision!, strategy).catch(() => {});
    }} />}
  </>;

  return { exportRecent, presentation };
}
