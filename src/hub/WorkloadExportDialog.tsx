import { useId, useState, type ReactNode } from 'react';
import { HubModal } from './HubModal';
import { useHubTranslation } from './i18n';
import type { ExportDecision, ExportStrategy } from './useWorkloadExport';
import { workloadTarget } from './WorkloadOperationPresentation';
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

export function WorkloadBatchExportDialog({ batch, close, submit }: {
  batch: ExportDecision[]; close: () => void;
  submit: (strategies: ReadonlyMap<ExportDecision, ExportStrategy>) => void;
}) {
  const { t } = useHubTranslation();
  const collisions = batch.filter(item => item.plan.collision || item.sharedDestination);
  const permits = (item: ExportDecision, strategy: ExportStrategy) =>
    item.sharedDestination ? strategy === 'numbered' : item.plan.strategies.includes(strategy);
  const available = (strategy: ExportStrategy) => collisions.every(item => permits(item, strategy));
  const [mode, setMode] = useState<ExportStrategy | 'individual'>(() => available('numbered') ? 'numbered' : 'individual');
  const [individual, setIndividual] = useState(new Map<ExportDecision, ExportStrategy>());
  const strategies = new Map<ExportDecision, ExportStrategy>();
  for (const item of collisions) {
    const value = mode === 'individual' ? individual.get(item) : mode;
    if (value && permits(item, value)) strategies.set(item, value);
  }
  return <WorkloadDecisionDialog title={t('workloads.exportZip')} close={close} focusHeading>
    <p>{t('workloads.exportConsequence')}</p>
    {!!collisions.length && <label className="workload-tag-input">{t('workloads.collisionStrategy')}
      <select value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
        <option value="numbered" disabled={!available('numbered')}>{t('workloads.numbered')}</option>
        <option value="overwrite" disabled={!available('overwrite')}>{t('workloads.overwrite')}</option>
        <option value="individual">{t('workloads.individualCollisions')}</option>
      </select>
    </label>}
    <ol className="workload-batch-targets">
      {batch.map(item => <li key={item.requestId}>
        <strong>{item.label}</strong>
        <div className="workload-path">{workloadTarget(item.target)}</div>
        <div className="workload-path">{item.plan.base_archive}</div>
        {(item.plan.collision || item.sharedDestination) && <div className="workload-collision">
          {t(item.sharedDestination ? 'workloads.sharedArchivePath' : 'workloads.collision')}
          {mode === 'individual' && <select aria-label={`${t('workloads.collisionStrategy')} · ${workloadTarget(item.target)}`}
            value={individual.get(item) ?? ''} onChange={event => {
              const value = event.target.value as ExportStrategy;
              setIndividual(previous => new Map(previous).set(item, value));
            }}>
            <option value="" disabled>{t('workloads.collisionStrategy')}</option>
            {permits(item, 'numbered') && <option value="numbered">{t('workloads.numbered')}</option>}
            {permits(item, 'overwrite') && <option value="overwrite">{t('workloads.overwrite')}</option>}
          </select>}
        </div>}
      </li>)}
    </ol>
    <div className="workload-dialog-buttons">
      <button type="button" onClick={close}>{t('workloads.cancel')}</button>
      <button type="button" className={[...strategies.values()].includes('overwrite') ? 'workload-danger' : 'workload-primary'}
        disabled={strategies.size !== collisions.length} onClick={() => submit(strategies)}>{t('workloads.exportZip')}</button>
    </div>
  </WorkloadDecisionDialog>;
}

export function WorkloadExportDialog({ decision, close, choose }: {
  decision: ExportDecision; close: () => void; choose: (strategy?: ExportStrategy) => void;
}) {
  const { t } = useHubTranslation();
  const { plan, label } = decision;
  const target = workloadTarget(decision.target);
  return <WorkloadDecisionDialog title={t('workloads.exportZip')} close={close} focusHeading>
    <p className="workload-decision-label">{label}</p>
    {target && target !== label && <div className="workload-path">{target}</div>}
    <p className={plan.collision ? 'workload-collision' : undefined}>
      {t(plan.collision ? 'workloads.collision' : 'workloads.exportConsequence')}
    </p>
    <p className="workload-path">{plan.base_archive}</p>
    <div className="workload-dialog-buttons">
      {plan.collision ? plan.strategies.filter(value => value === 'overwrite' || value === 'numbered')
        .map(value => <button key={value} className={value === 'numbered' ? 'workload-primary' : 'workload-danger'}
          onClick={() => choose(value)}>{t(value === 'numbered' ? 'workloads.numbered' : 'workloads.overwrite')}</button>)
        : <button className="workload-primary" onClick={() => choose()}>{t('workloads.exportZip')}</button>}
    </div>
  </WorkloadDecisionDialog>;
}
