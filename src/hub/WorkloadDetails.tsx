import { useHubTranslation } from './i18n';
import { Review } from './ProjectDiagnostic';
import { WorkloadDecisionDialog } from './WorkloadExportDialog';
import type { PresentedWorkload } from './WorkloadInventoryList';
import type { Candidate, InventoryRow } from './workloadManagement';

export function CandidateEvidence({ candidate }: { candidate: Candidate }) {
  return <Review value={{ workload: candidate.workload, ...(candidate.reference ? { reference: candidate.reference } : {}),
    ...(candidate.selection ? { selection: candidate.selection } : {}), ...(candidate.display ? { details: candidate.display } : {}),
    ...(candidate.unavailable ? { unavailable: candidate.unavailable } : {}) }} />;
}

function InventoryEvidence({ row }: { row: InventoryRow }) {
  return <Review value={{ workload: row.workload, folder: row.folder, ...(row.origin ? { origin: row.origin } : {}),
    ...(row.classification ? { classification: row.classification } : {}),
    ...(row.classification_evidence ? { classification_evidence: row.classification_evidence } : {}),
    ...(row.last_used ? { last_used: row.last_used } : {}), ...(row.tag ? { tag: row.tag } : {}) }} />;
}

export function WorkloadDetails({ row, close }: {
  row: PresentedWorkload; close: () => void;
}) {
  const { t } = useHubTranslation();
  const title = row.title || t('workloads.unavailable');
  return <WorkloadDecisionDialog title={t('workloads.details')} close={close}>
      <p className="workload-decision-label">{title}</p>
      {row.reservation?.position != null && <small>{t('workloads.position', { position: row.reservation.position })}</small>}
      {row.inventory && <InventoryEvidence row={row.inventory} />}
      {row.candidate && <CandidateEvidence candidate={row.candidate} />}
      <div className="workload-dialog-buttons"><button type="button" onClick={close}>{t('workloads.close')}</button></div>
    </WorkloadDecisionDialog>;
}
