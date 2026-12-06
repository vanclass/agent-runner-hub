import { useLayoutEffect, useRef } from 'react';
import { useHubTranslation } from './i18n';
import { WorkloadStatus } from './WorkloadManagementLog';
import { candidateKey, candidateStatus, identityKey,
  type Candidate, type InventoryRow, type Reservation } from './workloadManagement';

export type WorkloadRow = InventoryRow | Candidate;
type Records = { history: ReadonlyMap<string, InventoryRow>; cleanup: ReadonlyMap<string, InventoryRow> };

export function presentWorkload(row: WorkloadRow, records: Records, reservations: ReadonlyMap<string, Reservation>) {
  const candidate = 'eligible' in row ? row : undefined;
  const identity = row.workload?.identity;
  const id = row.workload && identityKey(row.workload);
  const history = id ? records.history.get(id) : undefined;
  const recorded = 'eligible' in row ? undefined : row;
  const inventory = history ?? (id ? records.cleanup.get(id) : undefined) ?? recorded;
  const observed = recorded ?? inventory;
  const display = candidate?.display;
  const candidateMetadata = display && typeof display === 'object' && !Array.isArray(display) ? display : undefined;

  return {
    key: candidate ? JSON.stringify([candidateKey(candidate), candidate.title, candidate.display]) : id!,
    title: inventory?.title || row.title || identity,
    origin: inventory?.origin ?? row.origin,
    identity,
    history,
    inventory: observed,
    classification: observed?.classification,
    eligibility: candidate && candidateStatus(candidate),
    reservation: (id && reservations.get(id)) || undefined,
    lastUsed: inventory?.last_used ?? (typeof candidateMetadata?.last_used === 'string' ? candidateMetadata.last_used : undefined),
    tag: inventory?.tag,
    candidate,
  };
}

export type PresentedWorkload = ReturnType<typeof presentWorkload>;

export function WorkloadBadges({ row }: { row: PresentedWorkload }) {
  return <span className="workload-badges">
    {row.classification && <WorkloadStatus status={row.classification} />}
    {row.eligibility && <WorkloadStatus status={row.eligibility} />}
    {row.reservation && <WorkloadStatus status={row.reservation.state} />}
  </span>;
}

type ListProps = {
  observationKey?: string;
  rows: PresentedWorkload[];
  selected?: PresentedWorkload;
  select: (row: PresentedWorkload) => void;
  language: string;
  children?: React.ReactNode;
};

export function WorkloadInventoryList({ observationKey, rows, selected, select, language, children }: ListProps) {
  const { t } = useHubTranslation();
  const list = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = observationKey ? scrollPositions.current.get(observationKey) ?? 0 : 0;
  }, [observationKey]);

  return <div ref={list} className="workload-list" aria-label={t('workloads.inventory')}
    onScroll={event => { if (observationKey) scrollPositions.current.set(observationKey, event.currentTarget.scrollTop); }}>
    {children ?? rows.map((row, index) => {
      const title = row.title || t('workloads.unavailable');
      const date = row.lastUsed && new Date(row.lastUsed);
      const used = date && !Number.isNaN(date.valueOf())
        ? date.toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) : row.lastUsed;
      const reason = row.candidate?.unavailable?.reason || row.candidate?.unavailable?.code;
      return <button type="button" className="workload-row" key={row.key + ':' + index} data-workload-id={row.identity}
        aria-pressed={row === selected} onClick={() => select(row)}>
        <span className="workload-row-title" title={title}>{title}</span>
        <WorkloadBadges row={row} />
        <span className="workload-row-meta">
          {row.identity && row.identity !== title && <span className="workload-identity" title={row.identity}>{row.identity}</span>}
          {row.origin && <span>{row.origin.owner === 'Workspace' ? t('project.workspace') : row.origin.project}</span>}
          {used && <time dateTime={row.lastUsed}>{used}</time>}
          {row.tag && <span className="workload-tag" title={row.tag}>{row.tag}</span>}
          {reason && <span title={reason}>{reason}</span>}
        </span>
      </button>;
    })}
  </div>;
}
