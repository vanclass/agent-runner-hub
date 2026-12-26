import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './HubContextMenu';
import { useHubTranslation } from './i18n';
import { WorkloadStatus } from './WorkloadManagementLog';
import { candidateKey, candidateStatus, discarded, identityKey,
  type Candidate, type InventoryRow, type Reservation, type Scope } from './workloadManagement';

export type WorkloadRow = InventoryRow | Candidate;
type Records = { history: ReadonlyMap<string, InventoryRow>; cleanup: ReadonlyMap<string, InventoryRow> };

export function presentWorkload(row: WorkloadRow, records: Records, reservations: ReadonlyMap<string, Reservation>) {
  const candidate = 'eligible' in row ? row : undefined;
  const identity = row.workload?.identity;
  const id = row.workload && identityKey(row.workload);
  const history = id ? records.history.get(id) : undefined;
  const recorded = 'eligible' in row ? undefined : row;
  const cleanup = id ? records.cleanup.get(id) : undefined;
  const inventory = discarded(recorded) ? recorded : history ?? cleanup ?? recorded;
  const observed = recorded ?? inventory;
  const display = candidate?.display;
  const candidateMetadata = display && typeof display === 'object' && !Array.isArray(display) ? display : undefined;
  const addressable = candidate && (candidate.workload || candidate.reference || candidate.selection || candidate.delivery);

  return {
    key: candidate ? (addressable ? candidateKey(candidate)
      : JSON.stringify([candidateKey(candidate), candidate.title, candidate.display])) : id!,
    title: inventory?.title || row.title || undefined,
    origin: inventory?.origin ?? row.origin,
    identity,
    history: discarded(observed) ? undefined : history,
    inventory: observed,
    classification: discarded(observed) ? 'deletion_incomplete' : observed?.classification,
    eligibility: candidate && candidateStatus(candidate),
    reservation: (id && reservations.get(id)) || (observed?.reservation ? {
      workload: observed.workload, state: observed.reservation, can_cancel: observed.actions.includes('cleanup.cancel'),
    } : undefined),
    lastUsed: inventory?.last_used ?? (typeof candidateMetadata?.last_used === 'string' ? candidateMetadata.last_used : undefined),
    tag: inventory?.tag,
    candidate,
  };
}

export type PresentedWorkload = ReturnType<typeof presentWorkload>;

export function WorkloadBadges({ row }: { row: PresentedWorkload }) {
  return <span className="workload-badges">
    {row.classification && <WorkloadStatus status={row.classification} remaining={row.inventory?.remaining_count} />}
    {row.eligibility && <WorkloadStatus status={row.eligibility} />}
    {row.reservation && <WorkloadStatus status={row.reservation.state} />}
  </span>;
}

type ListProps = {
  observationKey?: string;
  rows: PresentedWorkload[];
  scope?: Scope;
  actions: (rows: PresentedWorkload[]) => (ContextMenuItem[] | { heading: string; items: ContextMenuItem[] })[];
  language: string;
  children?: React.ReactNode;
};

export function WorkloadInventoryList({ observationKey, scope, rows, actions, language, children }: ListProps) {
  const { t } = useHubTranslation();
  const list = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const [selection, setSelection] = useState<{ scope?: string; keys: string[]; anchor?: string }>({ keys: [] });
  const [menu, setMenu] = useState<{ anchor: ContextMenuAnchor; scope?: string; keys: string[] }>();
  const visible = new Map(rows.map(row => [row.key, row]));
  const selected = selection.scope === observationKey ? selection.keys.filter(key => visible.has(key)) : [];
  const selectedKeys = new Set(selected);
  const anchorKey = selection.scope === observationKey && selection.anchor && visible.has(selection.anchor)
    ? selection.anchor : undefined;
  const menuRows = menu?.scope === observationKey ? menu?.keys.map(key => visible.get(key)) : undefined;
  const groups = menuRows?.every((row): row is PresentedWorkload => !!row) ? actions(menuRows) : undefined;
  const menuOpen = groups?.some(group => ('items' in group ? group.items : group).length);

  useLayoutEffect(() => {
    if (selection.scope !== observationKey || selected.length !== selection.keys.length || selection.anchor !== anchorKey) {
      setSelection({ scope: observationKey, keys: selected, anchor: anchorKey });
    }
    if (menu && !menuOpen) setMenu(undefined);
  });

  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;
      if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'a' && rows.length) {
        event.preventDefault();
        setMenu(undefined);
        setSelection({ scope: observationKey, keys: [...visible.keys()], anchor: anchorKey ?? rows[0].key });
      } else if (event.key === 'Escape' && selected.length) {
        event.preventDefault();
        setSelection({ scope: observationKey, keys: [] });
      }
    }
    document.addEventListener('keydown', shortcuts);
    return () => document.removeEventListener('keydown', shortcuts);
  });

  function select(row: PresentedWorkload, event: MouseEvent) {
    const range = event.shiftKey && anchorKey;
    if (range) {
      const start = rows.findIndex(item => item.key === range);
      const end = rows.indexOf(row);
      const keys = rows.slice(Math.min(start, end), Math.max(start, end) + 1).map(item => item.key);
      setSelection({ scope: observationKey, keys: [...new Set([...(event.ctrlKey ? selected : []), ...keys])], anchor: range });
    } else {
      const keys = event.ctrlKey ? (selectedKeys.has(row.key) ? selected.filter(key => key !== row.key) : [...selected, row.key]) : [row.key];
      setSelection({ scope: observationKey, keys, anchor: row.key });
    }
  }

  function openMenu(row: PresentedWorkload, anchor: ContextMenuAnchor) {
    const keys = selectedKeys.has(row.key) ? selected : [row.key];
    if (!selectedKeys.has(row.key)) setSelection({ scope: observationKey, keys, anchor: row.key });
    setMenu({ anchor, scope: observationKey, keys });
  }

  function anchoredMenu(row: PresentedWorkload, invoker: HTMLElement) {
    const bounds = invoker.getBoundingClientRect();
    openMenu(row, { invoker, x: bounds.left, y: bounds.bottom });
  }

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = observationKey ? scrollPositions.current.get(observationKey) ?? 0 : 0;
  }, [observationKey]);

  const occurrences = new Map<string, number>();
  const showTime = rows.some(row => row.lastUsed);
  const project = scope?.project;
  return <><div ref={list} className="workload-list" data-time={showTime} role="region" aria-label={t('workloads.inventory')}
    onScroll={event => { if (observationKey) scrollPositions.current.set(observationKey, event.currentTarget.scrollTop); }}>
    <div className="workload-columns">
      <span>{t(scope?.kind === 'task-run' ? 'workloads.number' : 'workloads.identifier')}</span>
      <span>{t('workloads.rowTitle')}</span>
      <span>{t('workloads.status')}</span>
      {showTime && <span>{t('workloads.lastUsed')}</span>}
    </div>
    {children ?? rows.map(row => {
      const title = row.title || t('workloads.noTitle');
      const sameOrigin = project && row.origin?.owner === project.owner && row.origin.project === project.project;
      const origin = !sameOrigin && row.origin
        ? row.origin.owner === 'Workspace' ? t('project.workspace') : row.origin.project
        : undefined;
      const date = row.lastUsed && new Date(row.lastUsed);
      const used = date && !Number.isNaN(date.valueOf())
        ? date.toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) : row.lastUsed;
      const reason = row.candidate?.unavailable?.reason || row.candidate?.unavailable?.code;
      const pressed = selectedKeys.has(row.key);
      const occurrence = occurrences.get(row.key) ?? 0;
      occurrences.set(row.key, occurrence + 1);
      return <div className="workload-line" key={row.key + ':' + occurrence} data-selected={pressed} onContextMenu={event => {
        event.preventDefault();
        const invoker = event.currentTarget.querySelector('button')!;
        openMenu(row, { invoker, x: event.clientX, y: event.clientY });
      }}>
        <button type="button" className="workload-row" data-workload-id={row.identity}
          aria-pressed={pressed} aria-haspopup="menu" onClick={event => select(row, event)} onKeyDown={event => {
            if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
              event.preventDefault();
              anchoredMenu(row, event.currentTarget);
            }
          }}>
          <span className="workload-identity" title={row.identity}>{row.identity ?? '—'}</span>
          <span className="workload-row-title" title={title}>{title}</span>
          <WorkloadBadges row={row} />
          {showTime && <time dateTime={row.lastUsed} title={row.lastUsed}>{used}</time>}
          {(origin || row.tag || reason) && <span className="workload-row-meta">
            {origin && <span title={origin}>{origin}</span>}
            {row.tag && <span className="workload-tag" title={row.tag}>{row.tag}</span>}
            {reason && <span className="workload-reason" title={reason}>{reason}</span>}
          </span>}
        </button>
      </div>;
    })}
  </div>
    <div className="workload-footer" role="status">
      <span>{t('workloads.shownCount', { count: rows.length })}</span>
      <span className="workload-selection-count">{t('workloads.selectedCount', { count: selected.length })}</span>
    </div>
    {menu && menuOpen && groups && <HubContextMenu anchor={menu.anchor} groups={groups}
      label={t('workloads.additionalActions')} onDismiss={() => setMenu(undefined)} />}
  </>;
}
