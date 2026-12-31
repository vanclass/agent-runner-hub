import type { ReviseHubOperation } from './HubOperations';
import { WorkloadExportDialog } from './WorkloadExportDialog';
import { workloadExportPresentation } from './WorkloadExportPresentation';
import { useWorkloadExport } from './useWorkloadExport';
import { useWorkloadOperations, type Activity } from './useWorkloadOperations';
import { exportSelectionLabel, type ExportRequest, type ExportSelection } from './workloadManagement';

export function useHubWorkloadExport(revise: ReviseHubOperation,
  onAbsent: (root: string, selection: ExportSelection) => void) {
  const presentation = workloadExportPresentation('runner-tab', revise);
  const operations = useWorkloadOperations(undefined, observe, presentation.bind);
  const exports = useWorkloadExport(operations, presentation.bind, onAbsent);

  function observe(item: Activity) {
    presentation.observe(item, operations.cancelExternal);
  }

  async function exportRecent(root: string, { selection, ...source }: ExportRequest) {
    presentation.register(source.id, selection, source.sourceTabName);
    try {
      await exports.prepare({ selection, source, label: exportSelectionLabel(selection), root });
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
