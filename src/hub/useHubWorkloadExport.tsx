import type { ReviseHubOperation } from './HubOperations';
import { WorkloadExportDialog } from './WorkloadExportDialog';
import { workloadExportPresentation } from './WorkloadExportPresentation';
import { useWorkloadExport } from './useWorkloadExport';
import { useWorkloadOperations, type Activity } from './useWorkloadOperations';
import { connectWorkloadExport, exportSelectionLabel, type ExportRequest } from './workloadManagement';

export function useHubWorkloadExport(revise: ReviseHubOperation) {
  const presentation = workloadExportPresentation('runner-tab', revise);
  const operations = useWorkloadOperations(undefined, undefined, observe);
  const exports = useWorkloadExport(operations);

  function observe(item: Activity) {
    presentation.observe(item, exports.cancel);
  }

  async function exportRecent(root: string, { selection, ...source }: ExportRequest) {
    presentation.register(source.id, selection, source.sourceTabName);
    try {
      await exports.prepare({ selection, source, label: exportSelectionLabel(selection) }, () => connectWorkloadExport(root));
    } catch { /* The export owner records request failures. */ }
  }

  const decision = exports.decision;
  const dialog = decision && <WorkloadExportDialog key={decision.requestId} decision={decision} close={() => {
    if (exports.dismiss(decision) && decision.source) presentation.abandon(decision.source.id);
  }} choose={strategy => {
    void exports.choose(decision, strategy).catch(() => {});
  }} />;

  return { exportRecent, dialog };
}
