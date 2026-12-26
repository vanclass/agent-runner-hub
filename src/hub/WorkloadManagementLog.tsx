import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HubContextMenu, type ContextMenuAnchor } from './HubContextMenu';
import { t, useHubTranslation } from './i18n';
import { DiagnosticDetails, Review } from './ProjectDiagnostic';
import { formatHubTimestamp } from './HubLog';
import { activeActivity, effectDetails, workloadCancelToken, type Activity } from './useWorkloadOperations';
import { residualText } from './WorkloadDeletion';
import { methodLabels, statusLabels, type Effect } from './workloadManagement';
import type { Json } from './projectManagement';
import { attention, groupText, historyRows, type Submission } from './WorkloadLogHistory';
import type { WorkloadGroup } from './WorkloadManagementPresentation';
import { workloadTarget } from './WorkloadOperationPresentation';

export function WorkloadStatus({ status, remaining }: { status: string; remaining?: number }) {
  const { t } = useHubTranslation();
  return <span className="workload-status" data-status={status}>{status === 'deletion_incomplete' && remaining != null
    ? t('workloads.remainingDeletion', { count: remaining }) : statusLabels[status] ? t(statusLabels[status]) : status}</span>;
}

function EffectResult({ effect, outcome }: { effect: Effect; outcome?: string }) {
  const { t } = useHubTranslation();
  const cleanup = effect.primary_removed !== undefined || effect.secondary_outcomes !== undefined;
  const primary = effect.primary_removed || (cleanup && (effect.category == null || effect.category === 'workload'));
  const details = cleanup || effect.outcome === 'deletion_incomplete' ? effect as Json : effectDetails(effect);
  return <div className="workload-effect">
    {!outcome && <strong>{effect.workload?.identity}</strong>}
    {!outcome && effect.outcome && effect.outcome !== effect.status &&
      <WorkloadStatus status={effect.outcome} remaining={effect.remaining_count} />}
    {(primary || effect.status !== outcome) && <div className="workload-effect-status">
      {primary && <strong>{t('workloads.primaryWorkload')}</strong>}
      <WorkloadStatus status={effect.primary_removed ? 'removed' : effect.status} />
    </div>}
    {effect.outcome === 'deletion_incomplete' && <div className="workload-residuals">{residualText(effect)}</div>}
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
    {effect.failure_code && <DiagnosticDetails diagnostic={{ failure_code: effect.failure_code,
      recommended_next_action: effect.recommended_action, details: effect.diagnostic ?? effect.details }} />}
    <details><summary>{t('workloads.resultDetails')}</summary><Review value={details} /></details>
  </div>;
}

function timestamp(time?: number) {
  if (time == null) return '—';
  const full = formatHubTimestamp(time);
  return <time dateTime={new Date(time).toISOString()} title={full}>
    {new Date(time).toDateString() === new Date().toDateString() ? full.slice(11) : full}
  </time>;
}

function action(item: Activity) {
  if (item.method === 'export.prepare') return t('workloads.prepareExport');
  return methodLabels[item.method] ? t(methodLabels[item.method]) : item.method;
}

function summary(item: Activity) {
  const op = item.operation;
  const reason = item.diagnostic?.failure_code ?? op?.result?.failure_code;
  return [
    item.awaitingReceipt ? t('workloads.unresolvedResult') : reason,
    op?.position != null && t('workloads.position', { position: op.position }),
    op?.total != null && (op.completed == null ? t('workloads.total', { total: op.total })
      : t('workloads.progress', { completed: op.completed, total: op.total })),
    op?.discovery_complete === false && t('workloads.incomplete'),
    op?.result?.archive?.split(/[\\/]/).pop() ?? item.displayTarget,
  ].filter(value => value && value !== item.identity).join(' · ');
}

function ActivityDetails({ item }: { item: Activity }) {
  const identity = item.target ? workloadTarget(item.target) : item.identity;
  return <tr><td colSpan={5} className="workload-log-detail">
    {identity && identity !== item.identity && <div className="workload-meta">{identity}</div>}
    {item.outcome === 'outcome_unknown' &&
      <p>{t(item.awaitingReceipt ? 'workloads.awaitingFinalReceipt' : 'workloads.uncertain')}</p>}
    {item.diagnostic && <DiagnosticDetails diagnostic={item.diagnostic} />}
    {item.operation?.result && <EffectResult effect={item.operation.result} outcome={item.outcome} />}
    {item.operation?.results?.map((effect, index) => <EffectResult key={index} effect={effect} />)}
    {item.operation && <details><summary>{t('workloads.operationDetails')}</summary>
      <Review value={Object.fromEntries(Object.entries(item.operation).filter(([key]) => key !== 'result' && key !== 'results')) as Json} />
    </details>}
    {!item.operation && item.data != null && <details><summary>{t('workloads.resultDetails')}</summary>
      <Review value={item.data} />
    </details>}
  </td></tr>;
}

export function WorkloadManagementLog({ log, groups, detailRequest, cancel, openArchiveFolder }: {
  log: Activity[]; groups: readonly WorkloadGroup[]; detailRequest?: { id: number };
  cancel: (item: Activity) => void; openArchiveFolder: (archive: string) => void;
}) {
  const { tr } = useHubTranslation();
  const [shown, setShown] = useState(false);
  const [expanded, setExpanded] = useState(new Set<number | string>());
  const [menu, setMenu] = useState<{ anchor: ContextMenuAnchor; archive: string }>();
  const [height, setHeight] = useState<number>();
  const drag = useRef<{ y: number; height: number }>();
  const { rows, membership } = useMemo(() => historyRows(log, groups), [log, groups]);
  const active = log.filter(activeActivity);
  const cancellable = active.filter(item => workloadCancelToken(item) !== undefined);
  const [latestId, setLatestId] = useState<number>();
  const current = active[0] ?? log.find(item => item.id === latestId) ?? log[0];
  const newest = rows[0];
  const batch = !active.length && newest && 'group' in newest && newest.time == null ? newest
    : current?.requestId ? membership.get(current.requestId) : undefined;
  const previous = useRef<readonly Activity[]>([]);
  useLayoutEffect(() => {
    const prior = new Map(previous.current.map(item => [item.id, item]));
    const changed = log.filter(item => {
      const before = prior.get(item.id);
      return before?.outcome !== item.outcome || before.awaitingReceipt !== item.awaitingReceipt;
    });
    if (changed.length) setLatestId(changed[0].id);
    if (changed.some(attention)) setShown(true);
    previous.current = log;
  }, [log]);

  const revealed = useRef<typeof detailRequest>();
  useLayoutEffect(() => {
    if (!detailRequest || revealed.current === detailRequest) return;
    const entry = log.find(item => item.id === detailRequest.id);
    if (!entry) return;
    const parent = entry.requestId && membership.get(entry.requestId);
    const button = document.getElementById('workload-activity-' + entry.id);
    if (!button || !expanded.has(entry.id)) {
      setShown(true);
      setExpanded(old => {
        const next = new Set(old).add(entry.id);
        if (parent) next.add(parent.group.id);
        return next;
      });
      return;
    }
    revealed.current = detailRequest;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'start' });
  }, [detailRequest, log, membership, expanded, shown]);

  function toggle(id: string | number, row: HTMLTableRowElement) {
    if (!expanded.has(id)) {
      requestAnimationFrame(() => {
        const body = row.closest('.workload-log-body');
        const detail = row.nextElementSibling;
        if (body && detail && detail.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom)
          row.scrollIntoView({ block: 'start' });
      });
    }
    setExpanded(old => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function activityRow(item: Activity, parent?: Submission) {
    const open = expanded.has(item.id);
    const archive = item.operation?.result?.archive;
    const label = action(item);
    const info = summary(item);
    return <Fragment key={item.id}>
      <tr className="workload-log-row" data-child={!!parent} data-open={open} data-method={item.method}
        onClick={event => toggle(item.id, event.currentTarget)} onContextMenu={event => {
          if (!archive) return;
          event.preventDefault();
          setMenu({ archive, anchor: { invoker: event.currentTarget.querySelector('button')!, x: event.clientX, y: event.clientY } });
        }}>
        <td><button type="button" id={'workload-activity-' + item.id} title={item.identity}
          aria-expanded={open} aria-label={item.identity + ' ' + label} aria-haspopup={archive ? 'menu' : undefined}
          onKeyDown={event => {
            if (!archive || !(event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) return;
            event.preventDefault();
            const { left, bottom } = event.currentTarget.getBoundingClientRect();
            setMenu({ archive, anchor: { invoker: event.currentTarget, x: left, y: bottom } });
          }}>{open ? '▾' : '▸'} {timestamp(item.time)}</button></td>
        <td>{parent?.group.method !== item.method && label}</td>
        <td className="workload-log-identity" title={item.identity}>{item.identity}</td>
        <td><WorkloadStatus status={item.outcome} remaining={item.operation?.result?.remaining_count} /></td>
        <td title={archive ?? info}>{info}</td>
      </tr>
      {open && <ActivityDetails item={item} />}
    </Fragment>;
  }

  function groupRow(row: Submission) {
    const open = expanded.has(row.group.id);
    const { result, details } = groupText(row);
    return <Fragment key={row.group.id}>
      <tr className="workload-log-row workload-history-group" data-operation-id={row.group.id}
        data-open={open} data-problem={row.problem} onClick={event => toggle(row.group.id, event.currentTarget)}>
        <td><button type="button" aria-expanded={open} aria-label={tr(row.group.name)}>
          {open ? '▾' : '▸'} {timestamp(row.time)}
        </button></td>
        <td>{tr(row.group.name)}</td>
        <td>{t('workloads.logTargets', { count: row.total })}</td>
        <td>{result}</td><td>{details}</td>
      </tr>
      {open && row.members.map(({ member, activity, row: child }) => activity.length
        ? activity.map(entry => activityRow(entry, row))
        : <tr key={member.requestId} data-child="true">
          <td /><td /><td>{member.target.workload?.identity ?? member.label}</td>
          <td>{child.status === 'decision' ? t('workloads.decisionRequired') : tr(child.label)}</td>
          <td>{member.target.workload?.identity && member.label}</td>
        </tr>)}
    </Fragment>;
  }

  const aggregate = batch && groupText(batch);
  const [viewport, setViewport] = useState(window.innerHeight);
  useLayoutEffect(() => {
    const update = () => setViewport(window.innerHeight);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  const minHeight = 116 + (cancellable.length ? 44 : 0);
  const maxHeight = Math.max(minHeight, Math.min(viewport * .7, viewport - 204));
  const size = Math.round(Math.max(minHeight, Math.min(maxHeight, height ?? Math.max(180, viewport / 4))));
  function resize(value: number) { setHeight(Math.max(minHeight, Math.min(value, maxHeight))); }
  return <section className="management-log workload-log" aria-label={t('workloads.log')}
    style={shown ? { height: size } : undefined}>
    {shown && <div className="management-log-resize" role="separator" tabIndex={0} aria-orientation="horizontal"
      aria-label={t('project.resizeLog')} aria-valuemin={minHeight} aria-valuemax={Math.round(maxHeight)} aria-valuenow={size}
      onPointerDown={event => {
        if (event.button !== 0) return;
        drag.current = { y: event.clientY, height: event.currentTarget.parentElement!.offsetHeight };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId))
          resize(drag.current.height + drag.current.y - event.clientY);
      }}
      onLostPointerCapture={() => { drag.current = undefined; }}
      onKeyDown={event => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault();
          resize(size + (event.key === 'ArrowUp' ? 24 : -24));
        }
      }} />}
    <div className="workload-log-bar">
      <button type="button" onClick={() => setShown(!shown)} aria-expanded={shown} aria-controls="workload-log-body">
        <span aria-hidden="true">{shown ? '▾' : '▸'}</span> {t('workloads.log')}
      </button>
      {batch && aggregate ? <span className="workload-latest" data-problem={batch.problem}>
        <span>{tr(batch.group.name)}</span> {[aggregate.result, aggregate.details].filter(Boolean).join(' · ')}
      </span> : current && <span className="workload-latest" title={current.identity}>
        <span>{current.identity} · {action(current)}</span>
        <WorkloadStatus status={current.outcome} remaining={current.operation?.result?.remaining_count} />
        {current.operation?.total != null && <span>{current.operation.completed == null
          ? t('workloads.total', { total: current.operation.total })
          : t('workloads.progress', { completed: current.operation.completed, total: current.operation.total })}</span>}
      </span>}
      {active.length > 0 && <span className="workload-active-count">{t('workloads.activeCount', { count: active.length })}</span>}
    </div>
    {cancellable.length > 0 && <div className="workload-active-controls">
      {cancellable.map(entry => <button key={entry.id} type="button" title={entry.identity} onClick={() => cancel(entry)}>
        {t(entry.method.startsWith('export.') ? 'workloads.cancelExport'
          : entry.method === 'cleanup.start' ? 'workloads.cancelWaiting' : 'workloads.cancel')}
        {' · ' + entry.identity}
      </button>)}
    </div>}
    {shown && <div id="workload-log-body" className="workload-log-body">
      {!rows.length ? <p>{t('workloads.noActivity')}</p> :
        <table className="workload-log-list" aria-label={t('workloads.log')}>
          <thead><tr>
            <th scope="col">{t('workloads.logTime')}</th><th scope="col">{t('workloads.logAction')}</th><th scope="col">{t('workloads.logTarget')}</th>
            <th scope="col">{t('workloads.logResult')}</th><th scope="col">{t('workloads.logDetails')}</th>
          </tr></thead>
          <tbody>{rows.map(row => 'group' in row ? groupRow(row) : activityRow(row))}</tbody>
        </table>}
    </div>}
    {shown && menu && <HubContextMenu anchor={menu.anchor} label={t('workloads.additionalActions')}
      onDismiss={() => setMenu(undefined)} groups={[[{ id: 'archive', label: t('workloads.exportFolder'),
        select: () => openArchiveFolder(menu.archive) }]]} />}
  </section>;
}
