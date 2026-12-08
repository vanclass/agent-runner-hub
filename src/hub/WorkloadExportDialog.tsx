import { useId, type ReactNode } from 'react';
import { HubModal } from './HubModal';
import { useHubTranslation } from './i18n';
import type { ExportDecision, ExportStrategy } from './useWorkloadExport';
import './workloadManagement.css';

export function WorkloadDecisionDialog({ title, close, children, focusHeading = false }: {
  title: string; close: () => void; children: ReactNode; focusHeading?: boolean;
}) {
  const titleId = useId();
  return <HubModal className="workload-dialog" onDismiss={close} aria-labelledby={titleId}
    initialFocus={focusHeading ? dialog => dialog.querySelector('h2')?.focus() : undefined}>
    <h2 id={titleId} tabIndex={focusHeading ? -1 : undefined}>{title}</h2>{children}
  </HubModal>;
}

export function WorkloadExportDialog({ decision, close, choose }: {
  decision: ExportDecision; close: () => void; choose: (strategy?: ExportStrategy) => void;
}) {
  const { t } = useHubTranslation();
  const { plan, label } = decision;
  return <WorkloadDecisionDialog title={t('workloads.exportZip')} close={close} focusHeading>
    <p className="workload-decision-label">{label}</p>
    <p>{t(plan.collision ? 'workloads.collision' : 'workloads.exportConsequence')}</p>
    <p className="workload-path">{plan.base_archive}</p>
    <div className="workload-dialog-buttons">
      {plan.collision ? plan.strategies.filter(value => value === 'overwrite' || value === 'numbered')
        .map(value => <button key={value} className={value === 'numbered' ? 'workload-primary' : 'workload-danger'}
          onClick={() => choose(value)}>{t(value === 'numbered' ? 'workloads.numbered' : 'workloads.overwrite')}</button>)
        : <button className="workload-primary" onClick={() => choose()}>{t('workloads.exportZip')}</button>}
    </div>
  </WorkloadDecisionDialog>;
}
