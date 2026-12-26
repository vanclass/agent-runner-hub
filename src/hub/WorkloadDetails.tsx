import { useHubTranslation } from './i18n';
import { residualText } from './WorkloadDeletion';
import { Review } from './ProjectDiagnostic';
import { WorkloadDecisionDialog } from './WorkloadExportDialog';
import { WorkloadBadges, type PresentedWorkload } from './WorkloadInventoryList';
import type { Candidate, InventoryRow } from './workloadManagement';

export function CandidateEvidence({ candidate }: { candidate: Candidate }) {
  return <Review value={{ workload: candidate.workload, ...(candidate.reference ? { reference: candidate.reference } : {}),
    ...(candidate.selection ? { selection: candidate.selection } : {}), ...(candidate.display ? { details: candidate.display } : {}),
    ...(candidate.unavailable ? { unavailable: candidate.unavailable } : {}) }} />;
}

function InventoryEvidence({ row }: { row: InventoryRow }) {
  const { t } = useHubTranslation();
  if (row.unresolved?.length) return <>
    <div className="workload-residuals">{residualText(row)}</div>
    <details><summary>{t('workloads.resultDetails')}</summary><Review value={{ workload: row.workload,
      last_deletion_attempt: row.last_deletion_attempt ?? null, unresolved: row.unresolved }} /></details>
  </>;
  return <Review value={{ workload: row.workload, folder: row.folder, ...(row.origin ? { origin: row.origin } : {}),
    ...(row.classification ? { classification: row.classification } : {}),
    ...(row.classification_evidence ? { classification_evidence: row.classification_evidence } : {}),
    ...(row.last_used ? { last_used: row.last_used } : {}), ...(row.tag ? { tag: row.tag } : {}) }} />;
}

export function WorkloadDetails({ row, close }: {
  row: PresentedWorkload; close: () => void;
}) {
  const { t } = useHubTranslation();
  const title = row.title || t('workloads.noTitle');
  return <WorkloadDecisionDialog title={t('workloads.details')} close={close}>
      <p className="workload-decision-label">
        {row.identity && row.identity !== title && <span className="workload-identity">{row.identity} · </span>}
        {title}
      </p>
      {row.inventory?.title && row.inventory.title !== title && <p>{row.inventory.title}</p>}
      {row.candidate?.title && row.candidate.title !== title && row.candidate.title !== row.inventory?.title &&
        <p>{row.candidate.title}</p>}
      <WorkloadBadges row={row} />
      {row.reservation?.position != null && <small>{t('workloads.position', { position: row.reservation.position })}</small>}
      {row.inventory && <InventoryEvidence row={row.inventory} />}
      {row.candidate && <CandidateEvidence candidate={row.candidate} />}
      <div className="workload-dialog-buttons"><button type="button" onClick={close}>{t('workloads.close')}</button></div>
    </WorkloadDecisionDialog>;
}
