import { useHubTranslation } from './i18n';
import { DiagnosticDetails, Review } from './ProjectDiagnostic';
import { formatHubTimestamp } from './HubLog';
import { activeActivity, effectDetails, workloadCancelToken, type Activity } from './useWorkloadOperations';
import { batchMemberStatus, batchProgress, type WorkloadBatch } from './WorkloadBatchPresentation';
import { workloadTarget } from './WorkloadOperationPresentation';
import { methodLabels, statusLabels, type Effect } from './workloadManagement';
import type { Json } from './projectManagement';

export function WorkloadStatus({ status }: { status: string }) {
  const { t } = useHubTranslation();
  return <span className="workload-status" data-status={status}>{statusLabels[status] ? t(statusLabels[status]) : status}</span>;
}

function EffectResult({ effect }: { effect: Effect }) {
  const { t } = useHubTranslation();
  const cleanup = effect.primary_removed !== undefined || effect.secondary_outcomes !== undefined;
  const primary = effect.primary_removed || (cleanup && (effect.category == null || effect.category === 'workload'));
  const details = cleanup ? effect as Json : effectDetails(effect);
  return <div className="workload-effect">
    <div className="workload-effect-status">
      {primary && <strong>{t('workloads.primaryWorkload')}</strong>}
      <WorkloadStatus status={effect.primary_removed ? 'removed' : effect.status} />
    </div>
    {!!effect.secondary_outcomes?.length && <ul className="workload-source-results">
      {effect.secondary_outcomes.map(({ resource, status }, index) => <li key={index}>
        <div className="workload-effect-status">
          <strong>{t(resource === 'discussion' ? 'workloads.discussionSource' : 'workloads.gitSource')}</strong>
          <WorkloadStatus status={status} />
          {status === 'retained' && <span className="workload-meta">{t('workloads.sourceReferenced')}</span>}
          {status === 'not_evaluated' && <span className="workload-meta">{t('workloads.sourceUnverified')}</span>}
        </div>
      </li>)}
    </ul>}
    {effect.archive && <div className="workload-path">{effect.archive}</div>}
    {effect.archive && effect.included_count != null && effect.skipped_count != null &&
      <div className="workload-meta">{t('workloads.archiveCounts', { included: effect.included_count, skipped: effect.skipped_count })}</div>}
    {!cleanup && effect.failure_code && <DiagnosticDetails diagnostic={{ failure_code: effect.failure_code,
      recommended_next_action: effect.recommended_action, details: effect.diagnostic ?? effect.details }} />}
    <details><summary>{t('workloads.resultDetails')}</summary><Review value={details} /></details>
  </div>;
}

function BatchLogEntry({ batch, select }: { batch: WorkloadBatch; select: (id: number) => void }) {
  const { t } = useHubTranslation();
  const { completed, total, active, waiting } = batchProgress(batch);
  return <details className="workload-log-batch" data-batch-id={batch.id}>
    <summary>{t('workloads.batchAction', { action: t(methodLabels[batch.method]) })}
      {' · '}{t('workloads.batchSettled', { completed, total })}</summary>
    <div className="workload-meta">{t('workloads.batchCounts', { active, waiting })}</div>
    <ul>{batch.members.map(member => <li key={member.requestId} title={workloadTarget(member.target)}>
      {member.activity
        ? <button type="button" onClick={() => select(member.activity!.id)}>
          <span>{member.label}</span><WorkloadStatus status={batchMemberStatus(member)} />
        </button>
        : <>{member.label} · <WorkloadStatus status={batchMemberStatus(member)} /></>}
    </li>)}</ul>
  </details>;
}

export function WorkloadManagementLog({ log, batches, shown, selected, toggle, select, cancel, openArchiveFolder }: {
  log: Activity[]; batches: readonly WorkloadBatch[]; shown: boolean; selected?: number;
  toggle: () => void; select: (id: number) => void;
  cancel: (item: Activity) => void; openArchiveFolder: (archive: string) => void;
}) {
  const { t } = useHubTranslation();
  const action = (item: Activity) => methodLabels[item.method] ? t(methodLabels[item.method]) : item.method;
  const active = log.filter(activeActivity);
  const item = log.find(entry => entry.id === selected) ?? log[0];
  const canCancel = (item: Activity) => workloadCancelToken(item) !== undefined;
  return <section className="management-log workload-log" aria-label={t('workloads.log')}>
    <div className="workload-log-bar">
      <button type="button" onClick={toggle} aria-expanded={shown} aria-controls="workload-log-body">
          <span aria-hidden="true">{shown ? '▾' : '▸'}</span> {t('workloads.log')}
      </button>
      {log[0] && <span className="workload-latest" title={log[0].identity}>
        <span>{log[0].identity} · {action(log[0])}</span> <WorkloadStatus status={log[0].outcome} />
      </span>}
      {active.length > 0 && <span className="workload-active-count">{t('workloads.activeCount', { count: active.length })}</span>}
    </div>
    {active.some(canCancel) && <div className="workload-active-controls">
      {active.filter(canCancel).map(entry => <button key={entry.id} type="button" title={entry.identity} onClick={() => cancel(entry)}>
        {t(entry.method.startsWith('export.') ? 'workloads.cancelExport'
          : entry.method === 'cleanup.start' ? 'workloads.cancelWaiting' : 'workloads.cancel')}
        {' · ' + entry.identity}
      </button>)}
    </div>}
    {shown && <div id="workload-log-body" className="workload-log-body">
      {!item ? <p>{t('workloads.noActivity')}</p> : <>
        <nav aria-label={t('workloads.log')} className="workload-log-list">
          {[...batches].reverse().map(batch => <BatchLogEntry key={batch.id} batch={batch} select={select} />)}
          {log.map(entry => <button key={entry.id} type="button" aria-current={item.id === entry.id}
            onClick={() => select(entry.id)} title={entry.identity}>
            <span className="workload-log-identity" title={entry.identity}>{entry.identity}</span>
            <span>{action(entry)}</span><WorkloadStatus status={entry.outcome} />
            <time dateTime={new Date(entry.time).toISOString()}>{formatHubTimestamp(entry.time)}</time>
          </button>)}
        </nav>
        <div className="workload-log-detail">
          <h3>{action(item)} <WorkloadStatus status={item.outcome} /></h3>
          <div className="workload-meta"><time>{formatHubTimestamp(item.time)}</time> · {item.identity}</div>
          {item.outcome === 'outcome_unknown' &&
            <p>{t(item.awaitingReceipt ? 'workloads.awaitingFinalReceipt' : 'workloads.uncertain')}</p>}
          {item.diagnostic && <DiagnosticDetails diagnostic={item.diagnostic} />}
          {item.operation?.position != null && <p>{t('workloads.position', { position: item.operation.position })}</p>}
          {item.operation?.total != null && <p>{item.operation.completed == null
            ? t('workloads.total', { total: item.operation.total })
            : t('workloads.progress', { completed: item.operation.completed, total: item.operation.total })}</p>}
          {item.operation?.result && <EffectResult effect={item.operation.result} />}
          {item.operation?.result?.archive &&
            <button onClick={() => openArchiveFolder(item.operation!.result!.archive!)}>{t('workloads.exportFolder')}</button>}
          {item.operation?.results?.map((effect, index) => <EffectResult key={index} effect={effect} />)}
          {item.operation && <details><summary>{t('workloads.operationDetails')}</summary>
            <Review value={Object.fromEntries(Object.entries(item.operation).filter(([key]) => key !== 'result' && key !== 'results')) as Json} />
          </details>}
          {!item.operation && item.data != null && <details><summary>{t('workloads.resultDetails')}</summary>
            <Review value={item.data} />
          </details>}
        </div>
      </>}
    </div>}
  </section>;
}
