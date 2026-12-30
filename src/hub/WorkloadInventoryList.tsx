import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './HubContextMenu';
import { useHubTranslation, type MessageKey } from './i18n';
import { record as isRecord } from './runnerConfigContract';
import en from './locales/en.json';
import { designOperation } from './subjectLabels';
import { WorkloadStatus } from './WorkloadManagementLog';
import { candidateKey, candidateStatus, discarded, identityKey,
  type Candidate, type InventoryRow, type Reservation, type Scope } from './workloadManagement';

export type WorkloadRow = InventoryRow | Candidate;

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

export function archived(row: WorkloadRow) {
  return isRecord(row.display) && row.display.archived === true;
}

export function recentUse(row: WorkloadRow, cached?: InventoryRow) {
  if (discarded('eligible' in row ? cached : row)) return;
  if (row.last_used !== undefined) return text(row.last_used);
  const display = isRecord(row.display) ? row.display : {};
  if (display.last_used !== undefined) return text(display.last_used);
  if (display.last_activity !== undefined) return text(display.last_activity);
  if (archived(row) || display.execution_id && isRecord(cached?.display)
    && display.execution_id !== cached.display.execution_id) return;
  return text(cached?.last_used);
}

export function RecentTime({ value }: { value?: string }) {
  const date = value && new Date(value);
  if (!date || !Number.isFinite(date.getTime())) return <span className="workload-time">—</span>;
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = [String(date.getFullYear()).padStart(4, '0'), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
  const minutes = day + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  const zone = date.toTimeString().slice(9);
  return <time className="workload-time" dateTime={value}
    title={minutes + ':' + pad(date.getSeconds()) + ' ' + zone}>{minutes}</time>;
}
type Records = { history: ReadonlyMap<string, InventoryRow>; cleanup: ReadonlyMap<string, InventoryRow> };

export function productFacts(row: WorkloadRow, cached?: InventoryRow) {
  const current = isRecord(row.display) ? row.display : {};
  const prior = isRecord(cached?.display) ? cached.display : {};
  const display = row.display === null || current.archived || current.concept_ids !== undefined
    || current.execution_id && current.execution_id !== prior.execution_id ? current : { ...prior, ...current };
  const project = text(display.project);
  const product = text(display.product);
  const ids = Array.isArray(display.concept_ids) ? display.concept_ids.map(text) : undefined;
  const concepts = ids?.filter(Boolean).join(', ') || '';
  const domain = text(display.domain);
  const operation = text(display.operation);
  const stage = text(display.stage);
  const execution = text(display.execution_id);
  return { project, product: product === project ? undefined : product, concepts, domain, operation, stage, execution,
    structured: !!(ids?.every(Boolean) && (concepts || domain) && operation && stage && (execution || row.workload?.identity)) };
}

export function productLabel(value: string | undefined, t: ReturnType<typeof useHubTranslation>['t']) {
  if (!value) return;
  const key = value.toLowerCase();
  return designOperation(key) ?? (Object.hasOwn(en.workloads.stages, key)
    ? t(`workloads.stages.${key as keyof typeof en.workloads.stages}`) : value);
}

export function presentWorkload(row: WorkloadRow, records: Records, reservations: ReadonlyMap<string, Reservation>) {
  const candidate = 'eligible' in row ? row : undefined;
  const identity = row.workload?.identity;
  const id = row.workload && identityKey(row.workload);
  const history = id ? records.history.get(id) : undefined;
  const recorded = 'eligible' in row ? undefined : row;
  const cleanup = id ? records.cleanup.get(id) : undefined;
  const inventory = discarded(recorded) ? recorded : history ?? cleanup ?? recorded;
  const observed = recorded ?? inventory;
  const otherView = recorded === history ? cleanup : history;
  const cached = archived(row) || discarded(observed) ? undefined : recorded ? otherView : inventory;
  const facts = productFacts(row, cached);
  const addressable = candidate && (candidate.workload || candidate.reference || candidate.selection || candidate.delivery);

  return {
    key: candidate ? (addressable ? candidateKey(candidate)
      : JSON.stringify([candidateKey(candidate), candidate.title, candidate.display])) : id!,
    title: recorded?.title || cached?.title || row.title || undefined,
    origin: row.origin === undefined ? cached?.origin : row.origin,
    facts,
    identity,
    history: discarded(observed) ? undefined : history,
    inventory: observed,
    classification: discarded(observed) ? 'deletion_incomplete' : observed?.classification,
    eligibility: candidate && candidateStatus(candidate),
    reservation: (id && reservations.get(id)) || (observed?.reservation ? {
      workload: observed.workload, state: observed.reservation, can_cancel: observed.actions.includes('cleanup.cancel'),
    } : undefined),
    lastUsed: recentUse(row, cached),
    tag: discarded(observed) ? undefined : history?.tag ?? observed?.tag,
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

const headings: Record<Scope['kind'], MessageKey[]> = {
  'direct-run': ['workloads.sessionId', 'workloads.tag'],
  'task-run': ['workloads.number', 'workloads.rowTitle'],
  issue_runs: ['workloads.issueId', 'workloads.originalProject'],
  'subagent-run': ['workloads.workloadId'],
  'runner-session': ['workloads.sessionId'],
  'design-run': ['workloads.projectProduct', 'workloads.designSubject', 'workloads.operationStage'],
  'art-run': ['workloads.projectProduct', 'workloads.inspectionSubject', 'workloads.operationStage'],
};

export function shortExecution(id: string) {
  return id.length > 14 ? id.slice(0, 6) + '…' + id.slice(-6) : id;
}

function ProductCells({ row, origin }: { row: PresentedWorkload; origin?: string }) {
  const { t } = useHubTranslation();
  const { project, product, concepts, domain, operation, stage, execution, structured } = row.facts;
  const owner = project || origin;
  const candidateTitle = text(row.candidate?.title);
  const fallback = candidateTitle && candidateTitle !== row.identity ? candidateTitle : row.title;
  const subject = (!structured && fallback) || concepts || domain || t('workloads.noTitle');
  const detail = [concepts, domain].filter(value => value && value !== subject).join(' · ');
  const action = productLabel(operation, t);
  const phase = productLabel(stage, t);
  const showPhase = phase && phase !== action && !(operation === 'inspect' && stage === 'inspection')
    && !(action && stage?.toLowerCase() === row.classification?.toLowerCase());
  const progress = [action, showPhase && phase].filter(Boolean).join(' · ');
  const fullProgress = [action, phase && phase !== action && phase].filter(Boolean).join(' · ');
  const id = execution || row.identity;
  const shortId = id && shortExecution(id);
  return <>
    <span className="workload-cell">
      <span title={owner || product}>{owner || product || '—'}</span>
      {owner && product && product !== owner && <small title={product}>{product}</small>}
    </span>
    <span className="workload-cell">
      <span className="workload-row-title" title={subject}>{subject}</span>
      {detail && <small title={detail}>{detail}</small>}
    </span>
    <span className="workload-cell">
      <span title={fullProgress}>{progress || '—'}</span>
      {id && id !== subject && <small className="workload-execution" title={id}>{shortId}</small>}
    </span>
  </>;
}

type ListProps = {
  observationKey?: string;
  rows: PresentedWorkload[];
  scope?: Scope;
  actions: (rows: PresentedWorkload[]) => (ContextMenuItem[] | { heading: string; items: ContextMenuItem[] })[];
  kind: Scope['kind'];
  children?: React.ReactNode;
};

export function WorkloadInventoryList({ observationKey, kind, scope, rows, actions, children }: ListProps) {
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
  const product = kind === 'design-run' || kind === 'art-run';
  const session = kind === 'runner-session';
  const project = scope?.project;
  return <><div ref={list} className="workload-list" data-kind={kind} role="region" aria-label={t('workloads.inventory')}
    onScroll={event => { if (observationKey) scrollPositions.current.set(observationKey, event.currentTarget.scrollTop); }}>
    <div className="workload-columns">
      {headings[kind].map(key => <span key={key}>{t(key)}</span>)}
      {!session && <span>{t('workloads.status')}</span>}
      <span>{t('workloads.lastUsed')}</span>
    </div>
    {children ?? rows.map(row => {
      const title = row.title || t('workloads.noTitle');
      const sameOrigin = project && row.origin?.owner === project.owner && row.origin.project === project.project;
      const origin = !sameOrigin && row.origin
        ? row.origin.owner === 'Workspace' ? t('project.workspace') : row.origin.project ?? undefined
        : undefined;
      const issue = kind === 'issue_runs';
      const direct = kind === 'direct-run';
      const task = kind === 'task-run';
      const legacy = !task && !session && row.title && row.title !== row.identity && row.title !== origin
        && row.title !== scope?.role_id && row.title !== row.tag && (direct || (issue && !origin) || !row.identity || discarded(row.inventory));
      const secondaryOrigin = !product && !issue && origin;
      const archive = row.candidate && archived(row.candidate);
      const folder = task && text((row.candidate?.workload ?? row.inventory?.workload)?.target_folder);
      const historical = folder && folder !== project?.project && folder !== origin && project?.owner === 'Project';
      const extraTag = !direct && row.tag;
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
          {product ? <ProductCells row={row} origin={origin} /> : <>
            <span className="workload-identity" title={row.identity}>{row.identity ?? '—'}
              {legacy && <small title={title}> · {title}</small>}
            </span>
            {direct && <span className="workload-tag" title={row.tag || undefined}>{row.tag || '—'}</span>}
            {task && <span className="workload-row-title" title={title}>{title}</span>}
            {issue && <span className="workload-row-title" title={origin || undefined}>{origin || '—'}</span>}
          </>}
          {!session && <WorkloadBadges row={row} />}
          <RecentTime value={row.lastUsed} />
          {session && (row.classification || row.reservation) && <WorkloadBadges row={row} />}
          {(secondaryOrigin || historical || archive || extraTag || reason) && <span className="workload-row-meta">
            {archive && <span>{t('workloads.archivedSource')}</span>}
            {historical && <span title={folder}>{folder}</span>}
            {secondaryOrigin && <span title={secondaryOrigin}>{secondaryOrigin}</span>}
            {extraTag && <span className="workload-tag" title={extraTag}>{extraTag}</span>}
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
