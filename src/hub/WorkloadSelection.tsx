import { useState } from 'react';
import { useHubTranslation, type MessageKey } from './i18n';
import { Review } from './ProjectDiagnostic';
import { WorkloadDecisionDialog } from './WorkloadExportDialog';
import { WorkloadBadges, type PresentedWorkload } from './WorkloadInventoryList';
import type { Candidate, InventoryRow, Scope } from './workloadManagement';

export type WorkloadControl = { label: MessageKey; run: () => void; disabled?: boolean };

function Control({ control, primary }: { control: WorkloadControl; primary?: boolean }) {
  const { t } = useHubTranslation();
  return <button type="button" className={primary ? 'workload-primary' : undefined}
    disabled={control.disabled} onClick={control.run}>{t(control.label)}</button>;
}

function WorkloadActionMenu({ label, controls }: { label: MessageKey; controls: WorkloadControl[] }) {
  const { t } = useHubTranslation();
  const [open, setOpen] = useState(false);
  if (!controls.length) return null;
  return <div className="workload-action-menu" onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setOpen(false);
      event.currentTarget.querySelector('button')?.focus();
    }
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{t(label)} <span aria-hidden="true">▾</span></button>
    {open && <div className="workload-menu-items" role="group" aria-label={t(label)}>
      {controls.map(control => <Control key={control.label} control={{ ...control, run: () => {
        setOpen(false);
        control.run();
      } }} />)}
    </div>}
  </div>;
}

export function WorkloadCleanup({ scope, bulk, cancel, onCleanup, onCancel }: {
  scope: Scope; bulk: boolean; cancel: boolean;
  onCleanup: (policy: 'default' | 'extended') => void; onCancel: () => void;
}) {
  const controls: WorkloadControl[] = bulk ? [
    { label: 'workloads.cleanScope', run: () => onCleanup('default') },
    { label: 'workloads.cleanExtended', run: () => onCleanup('extended') },
  ] : [];
  if (cancel && scope.project) controls.push({ label: 'workloads.cancelProject', run: onCancel });
  return <WorkloadActionMenu label="workloads.cleanupMenu" controls={controls} />;
}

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

export function WorkloadSelection({ row, action, primary, additional }: {
  row: PresentedWorkload; action?: WorkloadControl; primary: WorkloadControl[]; additional: WorkloadControl[];
}) {
  const { t } = useHubTranslation();
  const [details, setDetails] = useState(false);
  const title = row.title || t('workloads.unavailable');
  const unavailable = row.candidate?.unavailable;
  return <section className="workload-selection" aria-label={t('workloads.selection')}>
    <div className="workload-selected-title"><strong title={title}>{title}</strong>
      <WorkloadBadges row={row} />
      {row.reservation?.position != null && <small>{t('workloads.position', { position: row.reservation.position })}</small>}
    </div>
    {row.identity && row.identity !== title &&
      <div className="workload-identity workload-selection-id" title={row.identity}>{row.identity}</div>}
    {unavailable && <div className="workload-path">{[unavailable.code, unavailable.reason].filter(Boolean).join(' · ')}</div>}
    <div className="management-buttons">
      {action && <Control control={action} primary />}
      {primary.map(control => <Control key={control.label} control={control} primary={!action && control.label === 'workloads.exportZip'} />)}
      <button type="button" onClick={() => setDetails(true)}>{t('workloads.details')}</button>
      <WorkloadActionMenu label="workloads.additionalActions" controls={additional} />
    </div>
    {details && <WorkloadDecisionDialog title={t('workloads.details')} close={() => setDetails(false)}>
      <p className="workload-decision-label">{title}</p>
      {row.inventory && <InventoryEvidence row={row.inventory} />}
      {row.candidate && <CandidateEvidence candidate={row.candidate} />}
      <div className="workload-dialog-buttons"><button type="button" onClick={() => setDetails(false)}>{t('workloads.close')}</button></div>
    </WorkloadDecisionDialog>}
  </section>;
}
