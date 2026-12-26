import { useHubTranslation } from './i18n';
import { DiagnosticDetails, Review } from './ProjectDiagnostic';
import { formatHubTimestamp } from './HubLog';
import { activeActivity, effectDetails, workloadCancelToken, type Activity } from './useWorkloadOperations';
import { residualText } from './WorkloadDeletion';
import { methodLabels, statusLabels, type Effect } from './workloadManagement';
import type { Json } from './projectManagement';
import { OperationGroupSummary } from './HubOperationPanel';
import { summarizeOperationGroup } from './HubOperations';
import { workloadRow, type WorkloadGroup } from './WorkloadManagementPresentation';
import { projectWorkloadActivity } from './WorkloadOperationPresentation';

export function WorkloadStatus({ status, remaining }: { status: string; remaining?: number }) {
  const { t } = useHubTranslation();
  return <span className="workload-status" data-status={status}>{status === 'deletion_incomplete' && remaining != null
    ? t('workloads.remainingDeletion', { count: remaining }) : statusLabels[status] ? t(statusLabels[status]) : status}</span>;
}

function EffectResult({ effect }: { effect: Effect }) {
  const { t } = useHubTranslation();
  if (effect.outcome === 'deletion_incomplete') return <div className="workload-effect">
    <strong>{effect.workload?.identity}</strong>
    <div className="workload-residuals">{residualText(effect)}</div>
    <details><summary>{t('workloads.resultDetails')}</summary><Review value={effect as Json} /></details>
  </div>;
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

function WorkloadHistoryGroup({ definition, byRequest, entryButton }: {
  definition: WorkloadGroup; byRequest: ReadonlyMap<string, Activity[]>; entryButton: (entry: Activity) => React.ReactNode;
}) {
  const { t, tr } = useHubTranslation();
  const members = definition.members.flatMap(({ requestId, target, label }) => {
    const row = workloadRow(requestId, definition.method, label, target);
    if (!row) return [];
    const activity = byRequest.get(requestId) ?? [];
    const current = activity.find(item => !(item.presentationMethod && item.method.endsWith('.cancel')));
    const decision = current ? ['export.prepare', 'actions.resolve'].includes(current.method) && current.outcome === 'success'
      : definition.decision;
    const projected = current ? projectWorkloadActivity(row, current) : row;
    return [{ activity, row: decision ? { ...projected, status: 'decision' as const } : projected }];
  });
  const group = { ...definition, children: members.map(({ row }) => ({ ...row, cancel: undefined })) };
  const { completed, total } = summarizeOperationGroup(group);
  return <details className="workload-history-group" data-operation-id={group.id}>
    <summary>{tr(group.name)} · {t('operations.progress', { completed, total })}</summary>
    <OperationGroupSummary group={group} />
    {members.map(({ row, activity }) => <div key={row.id} className="workload-history-member">
      {activity.length ? activity.map(entryButton) : <span>{tr(row.target)}</span>}
    </div>)}
  </details>;
}

export function WorkloadManagementLog({ log, groups = [], shown, selected, toggle, select, cancel, openArchiveFolder }: {
  log: Activity[]; groups?: readonly WorkloadGroup[]; shown: boolean; selected?: number;
  toggle: () => void; select: (id: number) => void;
  cancel: (item: Activity) => void; openArchiveFolder: (archive: string) => void;
}) {
  const { t } = useHubTranslation();
  const action = (item: Activity) => methodLabels[item.method] ? t(methodLabels[item.method]) : item.method;
  const active = log.filter(activeActivity);
  const item = log.find(entry => entry.id === selected) ?? log[0];
  const grouped = new Set(groups.flatMap(group => group.members.map(member => member.requestId)));
  const byRequest = new Map<string, Activity[]>();
  if (shown) for (const entry of log) {
    if (!entry.requestId || !grouped.has(entry.requestId)) continue;
    const matching = byRequest.get(entry.requestId);
    if (matching) matching.push(entry);
    else byRequest.set(entry.requestId, [entry]);
  }
  const canCancel = (item: Activity) => workloadCancelToken(item) !== undefined;
  const entryButton = (entry: Activity) => <button key={entry.id} type="button" aria-current={item?.id === entry.id}
    onClick={() => select(entry.id)} title={entry.identity}>
    <span className="workload-log-identity" title={entry.identity}>{entry.identity}</span>
    <span>{action(entry)}</span><WorkloadStatus status={entry.outcome} />
    <time dateTime={new Date(entry.time).toISOString()}>{formatHubTimestamp(entry.time)}</time>
  </button>;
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
      {!item && !groups.length ? <p>{t('workloads.noActivity')}</p> : <>
        <nav aria-label={t('workloads.log')} className="workload-log-list">
          {groups.map(group => <WorkloadHistoryGroup key={group.id} definition={group} byRequest={byRequest} entryButton={entryButton} />)}
          {log.filter(entry => !entry.requestId || !grouped.has(entry.requestId)).map(entryButton)}
        </nav>
        {item && <div className="workload-log-detail">
          <h3>{action(item)} <WorkloadStatus status={item.outcome} remaining={item.operation?.result?.remaining_count} /></h3>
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
        </div>}
      </>}
    </div>}
  </section>;
}
