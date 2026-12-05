import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useHubTranslation } from './i18n';
import type { ExportDecision, ExportStrategy } from './useWorkloadExport';
import './workloadManagement.css';

export function WorkloadDecisionDialog({ title, close, children }: {
  title: string; close: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="workload-dialog" onCancel={event => { event.preventDefault(); close(); }}
    aria-labelledby={titleId}>
    <h2 id={titleId}>{title}</h2>{children}
  </dialog>;
}

export function WorkloadExportDialog({ decision, close, choose }: {
  decision: ExportDecision; close: () => void; choose: (strategy?: ExportStrategy) => void;
}) {
  const { t } = useHubTranslation();
  const { plan, label } = decision;
  return <WorkloadDecisionDialog title={t('workloads.exportZip')} close={close}>
    <p className="workload-decision-label">{label}</p>
    <p>{t(plan.collision ? 'workloads.collision' : 'workloads.exportConsequence')}</p>
    <p className="workload-path">{plan.base_archive}</p>
    <div className="workload-dialog-buttons">
      <button onClick={close}>{t('workloads.cancel')}</button>
      {plan.collision ? plan.strategies.filter(value => value === 'overwrite' || value === 'numbered')
        .map(value => <button key={value} className={value === 'numbered' ? 'workload-primary' : 'workload-danger'}
          onClick={() => choose(value)}>{t(value === 'numbered' ? 'workloads.numbered' : 'workloads.overwrite')}</button>)
        : <button className="workload-primary" onClick={() => choose()}>{t('workloads.exportZip')}</button>}
    </div>
  </WorkloadDecisionDialog>;
}
