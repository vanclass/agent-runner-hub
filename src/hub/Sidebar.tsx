import { useHubTranslation, t } from './i18n';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { SidebarGroupContainer, type SidebarGroupRegistration } from './SidebarGroup';
import type { DomainCapture, RunMode, RunnerDomain, RunnerDrop } from './RunnerNavigation';
import { runModeLabel } from './runModeLabel';
import type { RunnerView, SidebarActivity } from './model';
import type { IssueRunActivityGroups } from './runnerControl';
import { RunnerTabRemoval } from './RunnerTabRemoval';
import { RunnerTabMenu, type RunnerTabControls } from './RunnerTabMenu';
import type { ExportRequest } from './workloadManagement';
import type { ContextMenuAnchor } from './HubContextMenu';

const statusLabel = (state: Exclude<SidebarActivity, 'mixed'>) => t(({ idle: 'tabs.states.idle', running: 'tabs.states.running',
  attention: 'tabs.states.attention', failed: 'tabs.states.failed', starting: 'status.starting',
  suspended: 'tabs.states.suspended', unknown: 'tabs.states.unknown' } as const)[state]);
export function StatusMarker({ state: activity, label, groups, tooltip = false }: {
  state: SidebarActivity; label?: string; groups?: IssueRunActivityGroups; tooltip?: boolean;
}) {
  const mixedGroups = activity === 'mixed' ? groups : undefined;
  const state = activity === 'mixed' && !mixedGroups ? 'unknown' : activity;
  const name = activity === 'mixed'
    ? mixedGroups ? t('tabs.states.mixed', { active: mixedGroups.active, suspended: mixedGroups.suspended })
      : statusLabel('unknown')
    : label ?? statusLabel(activity);
  return <span className={`status-dot ${state}`} role="img" aria-label={name} title={tooltip || mixedGroups ? name : undefined}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      {state === 'idle' && <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />}
      {state === 'running' && <path d="m10 8 6 4-6 4Z" />}
      {state === 'attention' && <path d="M12 7v6m0 4h.01" />}
      {state === 'suspended' && <path d="M10 8v8m4-8v8" />}
      {state === 'mixed' && <path d="m7 9 5 3-5 3Z M14.5 9v6m2.5-6v6" />}
      {state === 'failed' && <path d="m9 9 6 6m0-6-6 6" />}
      {state === 'unknown' && <path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 4h.01" />}
      {state === 'starting' && <g className="starting-dots" fill="currentColor" stroke="none">
        <circle cx="7" cy="12" r="1.25" />
        <circle cx="12" cy="12" r="1.25" />
        <circle cx="17" cy="12" r="1.25" />
      </g>}
    </svg>
  </span>;
}

type SidebarProps = {
  tabControls: RunnerTabControls;
  onExport: (root: string, request: ExportRequest) => void;
  managementGroups: readonly (SidebarGroupRegistration | null)[];
  domains: readonly RunnerDomain[];
  runners: readonly RunnerView[];
  canDropRunner: (id: string, source: RunnerDomain['id'], destination: RunnerDomain['id']) => boolean;
  onDropRunner: (drop: RunnerDrop) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  confirmRemoval: boolean;
  failures: readonly RunnerView[];
  onAdd: (mode?: RunMode) => void;
  addDisabled: boolean;
};

function RunnerTabMarker({ runner }: { runner: RunnerView }) {
  return <StatusMarker state={runner.activity ?? 'unknown'} groups={runner.issueRunActivityGroups}
    label={runner.issueUserActionRequired ? t('tabs.states.userAction') : undefined} />;
}

function RunnerTabContent({ runner }: { runner: RunnerView }) {
  return <>
    <RunnerTabMarker runner={runner} />
    <span className="runner-name">{runner.name}</span>
    {runner.unreadCompletion && <span className="unread-completion" role="img" aria-label={t('tabs.unread')}>●</span>}
  </>;
}

function RunnerRow({ runner, active, tabControls, onSelect, onRename, onRemove, onExport, origin, offset }: {
  runner: RunnerView; active: boolean; onSelect: () => void; onRename: (name: string) => void;
  onRemove: (invoker: HTMLElement) => void; tabControls: RunnerTabControls;
  onExport: SidebarProps['onExport'];
  origin: boolean; offset: number;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(runner.name);
  const [menu, setMenu] = useState<ContextMenuAnchor>();
  const rowButton = useRef<HTMLButtonElement>(null);
  function startRename() {
    setMenu(undefined);
    onSelect();
    setDraft(runner.name);
    setEditing(true);
  }
  function finish(save: boolean, restoreFocus = false) {
    if (save && draft.trim()) onRename(draft);
    setEditing(false);
    if (restoreFocus) requestAnimationFrame(() => rowButton.current?.focus());
  }
  return <li className={`runner-row ${active ? 'active' : ''}`} data-runner-id={runner.id}
    data-drag-origin={origin || undefined} style={offset ? { transform: `translateY(${offset}px)` } : undefined}
    onContextMenu={event => {
      event.preventDefault();
      if (!editing && rowButton.current) setMenu({ x: event.clientX, y: event.clientY, invoker: rowButton.current });
    }}
    onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
    onAuxClick={event => {
      if (event.button !== 1) return;
      event.preventDefault(); event.stopPropagation();
      if (!editing && rowButton.current) onRemove(rowButton.current);
    }}>
    <button ref={rowButton} className="nav-row" hidden={editing} type="button" autoFocus={active}
      aria-current={active ? 'page' : undefined} onClick={event => { if (event.button === 0) onSelect(); }}
      onDoubleClick={event => { if (event.button === 0) startRename(); }}
      aria-haspopup="menu" aria-expanded={!!menu}
      onKeyDown={event => {
        if (event.key === 'F2') { event.preventDefault(); startRename(); }
        if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu({ x: rect.left, y: rect.bottom, invoker: event.currentTarget });
        }
      }}
      title={runner.name}>
      <RunnerTabContent runner={runner} />
    </button>
    {editing && <div className="rename-row">
      <RunnerTabMarker runner={runner} />
      <input aria-label={t('sidebar.runnerName')} value={draft} autoFocus onFocus={event => event.currentTarget.select()}
        onChange={event => setDraft(event.target.value)} onBlur={() => finish(true)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); finish(true, true); }
          if (event.key === 'Escape') { event.preventDefault(); finish(false, true); }
        }} />
    </div>}
    <RunnerTabMenu id={runner.id} name={runner.name} anchor={menu} controls={tabControls}
      onDismiss={() => setMenu(undefined)} onRename={startRename} onSelect={onSelect} onRemove={onRemove} onExport={onExport} />
  </li>;
}

type DragList = {
  capture: DomainCapture;
  element: HTMLUListElement;
  bounds: DOMRect;
  rows: { id: string; bounds: DOMRect; margin: number }[];
};
type TabGeometry = {
  lists: DragList[];
  sourceIndex: number; bounds: DOMRect; pitch: number; grabX: number; grabY: number;
};
type TabPress = {
  pointerId: number; button: HTMLButtonElement; x: number; y: number; geometry?: TabGeometry;
  id: string; source: DomainCapture; domains: DomainCapture[]; signature: string;
};
type TabDrag = { id: string; x: number; y: number; geometry: TabGeometry; drop: RunnerDrop | null };

function listDisplacement(geometry: TabGeometry | undefined, placement: RunnerDrop | undefined, list: DragList | undefined) {
  if (!geometry || !list || placement?.destination !== list.capture) return;
  const { sourceIndex, pitch, bounds } = geometry;
  const index = placement.before === null ? list.rows.length : list.capture.ids.indexOf(placement.before);
  const sameList = placement.source === placement.destination;
  const slotIndex = sameList && index > sourceIndex ? index - 1 : index;
  const anchor = list.rows[index];
  const last = list.rows.at(-1);
  const baseline = anchor?.bounds.top ?? (last ? last.bounds.bottom + last.margin : list.bounds.top);
  return {
    top: baseline - list.bounds.top - (slotIndex < index ? pitch : 0),
    height: bounds.height,
    extraSpace: sameList ? 0 : pitch,
    offset: (row: number) => {
      if (!sameList) return row >= index ? pitch : 0;
      if (row >= slotIndex && row < sourceIndex) return pitch;
      return row > sourceIndex && row <= slotIndex ? -pitch : 0;
    },
  };
}

const dropSettlement = 'runner-drop-settlement';

function settleSameListDrop(list: HTMLUListElement, commit: () => void) {
  const rows = [...list.querySelectorAll<HTMLElement>('.runner-row:not([data-drag-origin])')];
  if (!rows.length) { commit(); return; }
  const style = getComputedStyle(rows[0]);
  const duration = parseFloat(style.transitionDuration) * 1000;
  const easing = style.transitionTimingFunction;
  if (!duration) { commit(); return; }
  const before = rows.map(row => row.getBoundingClientRect().top);

  // Commit the new order and clear the drag transforms in the same render.
  flushSync(commit);

  // A transition already in flight can still contribute its old transform after the reorder.
  for (const row of rows) {
    for (const animation of row.getAnimations()) {
      if (animation instanceof CSSTransition && animation.transitionProperty === 'transform') animation.cancel();
    }
  }

  // Resume from the visible peer positions, even if the drag transition was still running.
  const offsets = rows.map((row, index) => before[index] - row.getBoundingClientRect().top);
  rows.forEach((row, index) => {
    if (offsets[index] && row.isConnected) {
      row.animate([{ transform: `translateY(${offsets[index]}px)` }, { transform: 'none' }],
        { id: dropSettlement, duration, easing });
    }
  });
}

// Mouse motion below this distance in CSS pixels remains a normal tab press.
const tabDragThreshold = 6;

export function Sidebar({ managementGroups, domains, runners, tabControls, canDropRunner, onDropRunner, selectedId, onSelect, onRename, onRemove, onExport, confirmRemoval, failures, onAdd, addDisabled }: SidebarProps) {
  useHubTranslation();
  const singleEntry = useRef<HTMLButtonElement>(null);
  const dragging = useRef<TabPress>();
  const skipClick = useRef(false);
  const skipDoubleClick = useRef(false);
  const [drag, setDrag] = useState<TabDrag>();
  const eligible = (drop: RunnerDrop) => canDropRunner(drop.id, drop.source.domain, drop.destination.domain);
  const placement = drag?.drop && eligible(drag.drop) ? drag.drop : undefined;
  const preview = drag && runners.find(runner => runner.id === drag.id);
  const clearDrag = useCallback(() => {
    const current = dragging.current;
    if (!current) return;
    dragging.current = undefined;
    setDrag(undefined);
    if (current.button.hasPointerCapture(current.pointerId)) current.button.releasePointerCapture(current.pointerId);
  }, []);
  const cancelDrag = useCallback(() => {
    if (!dragging.current) return;
    skipClick.current = true;
    clearDrag();
  }, [clearDrag]);
  const captures = domains.map(d => ({ domain: d.id, ids: d.runners.map(r => r.id) }));
  const signature = JSON.stringify(captures);
  useLayoutEffect(cancelDrag, [signature, cancelDrag]);
  const [removing, setRemoving] = useState<{ runner: RunnerView; invoker: HTMLElement }>();
  useEffect(() => {
    const resetClick = (event: globalThis.PointerEvent) => {
      if (event.isPrimary && event.button === 0) skipClick.current = false;
    };
    const suppressClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.detail === 0) return;
      const double = event.type === 'dblclick';
      if (!double && event.detail === 1) skipDoubleClick.current = false;
      // A drag's discarded click can still count toward the browser's next double-click.
      if (!skipClick.current && !(double && skipDoubleClick.current)) return;
      skipDoubleClick.current = !double;
      event.preventDefault();
      event.stopPropagation();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !dragging.current) return;
      event.preventDefault();
      event.stopPropagation();
      cancelDrag();
    };
    window.addEventListener('pointerdown', resetClick, true);
    window.addEventListener('click', suppressClick, true);
    window.addEventListener('dblclick', suppressClick, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', cancelDrag);
    window.addEventListener('resize', cancelDrag);
    return () => {
      window.removeEventListener('pointerdown', resetClick, true);
      window.removeEventListener('click', suppressClick, true);
      window.removeEventListener('dblclick', suppressClick, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancelDrag);
      window.removeEventListener('resize', cancelDrag);
    };
  }, [cancelDrag]);
  function pressTab(event: PointerEvent<HTMLDivElement>) {
    if (dragging.current || event.pointerType !== 'mouse' || !event.isPrimary || event.button !== 0) return;
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>('.runner-row .nav-row');
    const id = button?.closest<HTMLElement>('.runner-row')?.dataset.runnerId;
    const domain = button?.closest<HTMLElement>('.runner-domain')?.dataset.domain;
    const source = captures.find(capture => capture.domain === domain);
    if (!button || !id || !source) return;
    button.setPointerCapture(event.pointerId);
    dragging.current = { pointerId: event.pointerId, button, id, source, domains: captures, signature,
      x: event.clientX, y: event.clientY };
  }
  function measureTabs(container: HTMLElement, current: TabPress): TabGeometry {
    // A new drag measures the committed slots, even if a previous drop is settling.
    for (const animation of container.getAnimations({ subtree: true })) {
      if (animation.id === dropSettlement) animation.cancel();
    }
    const lists = [...container.querySelectorAll<HTMLUListElement>('.runner-list')].map((list, index) => ({
      capture: current.domains[index], element: list, bounds: list.getBoundingClientRect(),
      rows: [...list.querySelectorAll<HTMLElement>('.runner-row')].map(row => ({
        id: row.dataset.runnerId!, bounds: row.getBoundingClientRect(), margin: parseFloat(getComputedStyle(row).marginBottom),
      })),
    }));
    const sourceIndex = current.source.ids.indexOf(current.id);
    const row = lists.find(list => list.capture === current.source)!.rows[sourceIndex];
    return { lists,
      sourceIndex, bounds: row.bounds, pitch: row.bounds.height + row.margin,
      grabX: current.x - row.bounds.left, grabY: current.y - row.bounds.top };
  }
  function hitDrop(container: HTMLElement, current: TabPress, x: number, y: number): RunnerDrop | null {
    const geometry = current.geometry;
    if (!geometry || current.signature !== signature) return null;
    const element = document.elementFromPoint(x, y)?.closest('.runner-list');
    if (!element || !container.contains(element)) return null;
    const list = geometry.lists.find(list => list.element === element);
    if (!list) return null;
    const bounds = list.element.getBoundingClientRect();
    if (x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom) return null;
    const baselineY = y - bounds.top + list.bounds.top;
    if (list.capture === current.source) {
      const { sourceIndex, pitch, grabY } = geometry;
      const center = baselineY - grabY + geometry.bounds.height / 2;
      // Compact the captured rows around the removed source. The boundary between
      // adjacent slots is half a pitch below each compacted row's center.
      const anchor = list.rows.find(({ bounds }, index) => index !== sourceIndex
        && center < bounds.top + bounds.height / 2 + (index < sourceIndex ? pitch / 2 : -pitch / 2));
      return { id: current.id, source: current.source, destination: list.capture, before: anchor?.id ?? null };
    }
    // Use settled cross-domain offsets so the open space keeps its anchor during row transitions.
    const slot = listDisplacement(geometry, placement, list);
    const anchor = list.rows.find(({ bounds }, index) => baselineY < bounds.top + bounds.height / 2
      + (slot?.extraSpace ? slot.offset(index) : 0));
    return { id: current.id, source: current.source, destination: list.capture, before: anchor?.id ?? null };
  }
  function moveTab(event: PointerEvent<HTMLDivElement>) {
    const current = dragging.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) { cancelDrag(); return; }
    if (!current.geometry) {
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < tabDragThreshold) return;
      current.geometry = measureTabs(event.currentTarget, current);
      skipClick.current = true;
    }
    const { clientX: x, clientY: y } = event;
    setDrag({ id: current.id, x, y, geometry: current.geometry,
      drop: hitDrop(event.currentTarget, current, x, y) });
  }
  function releaseTab(event: PointerEvent<HTMLDivElement>) {
    const current = dragging.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    // At the last resolved point, commit the indicated slot even if opening or closing it moved the lists.
    const intent = current.signature === signature && drag?.geometry === current.geometry
      && drag?.x === event.clientX && drag?.y === event.clientY
      ? drag.drop : hitDrop(event.currentTarget, current, event.clientX, event.clientY);
    if (!current.button.contains(hit)) skipClick.current = true;
    const drop = event.button === 0 ? intent : null;
    const commit = () => {
      clearDrag();
      if (drop) onDropRunner(drop);
    };
    if (drop && drop.source === drop.destination) {
      const next = drop.source.ids[drop.source.ids.indexOf(drop.id) + 1] ?? null;
      const list = current.geometry?.lists.find(list => list.capture === drop.source);
      if (list && drop.before !== next) {
        settleSameListDrop(list.element, commit);
        return;
      }
    }
    commit();
  }
  function cancelPointer(event: PointerEvent<HTMLDivElement>) {
    if (dragging.current?.pointerId === event.pointerId) cancelDrag();
  }
  function remove(runner: RunnerView, invoker: HTMLElement) {
    if (confirmRemoval || runner.removalRisk !== 'settled') setRemoving({ runner, invoker });
    else onRemove(runner.id);
  }
  return <aside className="sidebar" data-tab-drag={drag ? placement ? 'move' : 'not-allowed' : undefined}>
    <nav aria-label={t('sidebar.navigation')} onKeyDown={event => {
      if (!(event.target instanceof HTMLButtonElement) || !event.target.matches('.nav-row')) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.nav-row:not([hidden]):not(:disabled)')];
      const index = buttons.indexOf(event.target);
      const next = event.key === 'ArrowDown' ? Math.min(index + 1, buttons.length - 1)
        : event.key === 'ArrowUp' ? Math.max(index - 1, 0)
        : event.key === 'End' ? buttons.length - 1 : -1;
      if (next >= 0) { event.preventDefault(); buttons[next]?.focus(); }
    }}>
      <button ref={singleEntry} className={`nav-row single-entry ${selectedId === null ? 'active' : ''}`} type="button"
        aria-current={selectedId === null ? 'page' : undefined} onClick={() => onSelect(null)}>
        <span className="entry-icon" aria-hidden="true">⌘</span><span>{t('common.singleEntry')}</span>
      </button>
      <div className="runner-domains" onPointerDown={pressTab} onPointerMove={moveTab} onPointerUp={releaseTab}
        onScroll={event => {
          const current = dragging.current;
          if (drag && current?.geometry === drag.geometry) {
            setDrag({ ...drag, drop: hitDrop(event.currentTarget, current, drag.x, drag.y) });
          }
        }}
        onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}>
        {domains.map(domain => {
          const list = drag?.geometry.lists.find(list => list.capture.domain === domain.id);
          const slot = listDisplacement(drag?.geometry, placement, list);
          const sameList = placement?.source.domain === domain.id && placement.destination.domain === domain.id;
          return <section className="runner-domain" key={domain.id} data-domain={domain.id}>
            <p className="sidebar-label">{domain.id === 'runner' ? t('sidebar.runners') : runModeLabel(domain.id)}</p>
            <ul className="runner-list" style={slot?.extraSpace ? { paddingBottom: `calc(var(--runner-list-padding) + ${slot.extraSpace}px)` } : undefined}>
              {domain.runners.map((runner, index) => <RunnerRow key={runner.id} runner={runner} tabControls={tabControls}
                origin={drag?.id === runner.id} offset={slot?.offset(index) ?? 0}
                active={selectedId === runner.id} onSelect={() => onSelect(runner.id)} onRename={name => onRename(runner.id, name)}
                onRemove={invoker => remove(runner, invoker)} onExport={onExport} />)}
              {slot && <li className="runner-drop-space" aria-hidden="true" data-before={placement?.before ?? ''}
                data-same-list={sameList || undefined} style={{ top: slot.top, height: slot.height }} />}
            </ul>
            <button type="button" className="add-runner nav-row" aria-label={t('hub.newRunner')}
              title={t(addDisabled ? 'hub.verifyFirst' : 'hub.newRunner')}
              disabled={addDisabled} onClick={() => onAdd(domain.id === 'runner' ? undefined : domain.id)}>+</button>
          </section>;
        })}
      </div>
      {failures.length > 0 && <section className="termination-failures" aria-label={t('tabs.failures')}>
        <p className="sidebar-label">{t('tabs.failures')}</p>
        <ul>{failures.map(runner => <li key={runner.id}><button type="button" className="nav-row"
          aria-current={selectedId === runner.id ? 'page' : undefined} onClick={() => onSelect(runner.id)}>
          <StatusMarker state="failed" tooltip /><span className="runner-name">{runner.name}</span>
        </button></li>)}</ul>
      </section>}
    </nav>
    {drag && preview && <div className="runner-drag-preview nav-row" aria-hidden="true" style={{
      width: drag.geometry.bounds.width, height: drag.geometry.bounds.height,
      transform: `translate(${drag.x - drag.geometry.grabX}px, ${drag.y - drag.geometry.grabY}px)`,
    }}><RunnerTabContent runner={preview} /></div>}
    <SidebarGroupContainer groups={managementGroups} focusNavigation={() => singleEntry.current?.focus()} />
    {removing && <RunnerTabRemoval name={removing.runner.name} invoker={removing.invoker}
      risk={runners.find(runner => runner.id === removing.runner.id)?.removalRisk ?? 'unknown'}
      onCancel={() => setRemoving(undefined)}
      onRemove={() => { onRemove(removing.runner.id); setRemoving(undefined); }} />}
  </aside>;
}
