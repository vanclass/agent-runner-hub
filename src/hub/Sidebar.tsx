import { useHubTranslation, t, type MessageKey } from './i18n';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type PointerEvent } from 'react';
import { useHubDragCursor } from './useHubDragCursor';
import { dropSettlement, navigationDragThreshold, settleNavigationDrop } from './sidebarDrag';
import { SidebarGroupContainer, type SidebarGroupRegistration } from './SidebarGroup';
import type { DomainCapture, RunnerDomain, RunnerDrop, RunnerMove, RunnerPlacement } from './RunnerNavigation';
import { domainPlacement, InlineNavigationName, RunnerDomainHeading, type DomainManagement } from './RunnerDomainHeading';
import { selectableMode } from './runnerWork';
import type { RunnerView } from './model';
import type { RunnerSessions } from './RunnerSessions';
import { AccountAvatar, EditAccountAvatarButton } from './AccountAvatar';
import { ProviderIcon } from './ProviderIcon';
import { RunnerTabContent, RunnerTabMarker, StatusMarker } from './RunnerTabAppearance';
import { RunnerTabRemoval } from './RunnerTabRemoval';
import { useContext, useImperativeHandle } from 'react';
import { ShortcutContext } from './shortcuts';
import { duplicateTab, RetainedTabMenu, RunnerTabMenu, type RunnerTabControls, type TabMenuAnchor } from './RunnerTabMenu';
import { runModeLabel } from './runModeLabel';
import type { ExportRequest, SettlementSource } from './workloadManagement';
import type { ContextMenuAnchor } from './HubContextMenu';
import { domainInsertion, hitDomain, measureDomains, releasedDomainIntent, type DomainDrag } from './runnerDomainDrag';


type SidebarProps = {
  tabControls: RunnerTabControls;
  onExport: (root: string, request: ExportRequest) => void;
  onSettle: (source: SettlementSource) => void;
  managementGroups: readonly (SidebarGroupRegistration | null)[];
  domains: readonly RunnerDomain[];
  domainManagement: DomainManagement;
  domainDeletionReason: (id: string) => MessageKey | undefined;
  onDeleteDomain: (id: string, tabs: readonly string[]) => void;
  runners: readonly RunnerView[];
  canDropRunner: (id: string, source: RunnerDomain['id'], destination: RunnerDomain['id']) => boolean;
  onDropRunner: (move: RunnerMove) => string | undefined;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  confirmRemoval: boolean;
  failures: RunnerSessions['failures'];
  onAdd: (placement?: RunnerPlacement) => void;
  addDisabled: boolean;
};

type RowActions = Pick<SidebarProps, 'onSelect' | 'onRename' | 'onExport' | 'onSettle' | 'onDropRunner'> & {
  destinations: (id: string) => TabMenuAnchor['destinations'];
  onRemove: (runner: RunnerView, invoker: HTMLElement) => void;
};

function FailureRow({ runner, selectedId, tabControls, onSelect, onExport }: Pick<SidebarProps,
  'selectedId' | 'tabControls' | 'onSelect' | 'onExport'> & { runner: SidebarProps['failures'][number] }) {
  const [menu, setMenu] = useState<ContextMenuAnchor>();
  const session = tabControls.getFailure(runner.id);
  const rowButton = useRef<HTMLButtonElement>(null);
  const shortcuts = useContext(ShortcutContext);
  useImperativeHandle(selectedId === runner.id && session ? shortcuts?.tab : null, () => ({
    id: runner.id,
    duplicate: session?.retiredTab ? () => duplicateTab(tabControls, runner.id, onSelect, session) : undefined,
    menu(invoker: HTMLElement) {
      const rect = rowButton.current!.getBoundingClientRect();
      setMenu({ x: rect.left, y: rect.bottom, invoker });
    },
  }));
  if (!session) return null;
  return <li onContextMenu={event => {
    event.preventDefault();
    if (rowButton.current) setMenu({ x: event.clientX, y: event.clientY, invoker: rowButton.current });
  }}>
    <button ref={rowButton} type="button" className="nav-row" aria-current={selectedId === runner.id ? 'page' : undefined}
      aria-haspopup="menu" aria-expanded={!!menu} title={runner.name}
      onClick={() => onSelect(runner.id)}
      onKeyDown={event => {
        if (!(event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        setMenu({ x: rect.left, y: rect.bottom, invoker: event.currentTarget });
      }}>
      <StatusMarker state={runner.retrying ? 'synchronizing' : 'failed'} tooltip />
      <span className="runner-name">{runner.name}</span>
    </button>
    {runner.retrying && <span role="status">{t('lifecycle.retryingTermination')}</span>}
    <RetainedTabMenu runner={runner} session={session} controls={tabControls}
      anchor={menu} onDismiss={() => setMenu(undefined)} onSelect={onSelect} onExport={onExport} />
  </li>;
}

const RunnerRow = memo(function RunnerRow({ runner, active, editingDomain, tabControls, actions, origin, offset }: {
  runner: RunnerView; active: boolean; editingDomain: boolean; tabControls: RunnerTabControls;
  actions: MutableRefObject<RowActions | undefined>;
  origin: boolean; offset: number;
}) {
  useHubTranslation();
  const onSelect = (id = runner.id) => actions.current!.onSelect(id);
  const onRename = (name: string) => actions.current!.onRename(runner.id, name);
  const onRemove = (invoker: HTMLElement) => actions.current!.onRemove(runner, invoker);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState<TabMenuAnchor>();
  const openMenu = (anchor: ContextMenuAnchor) =>
    setMenu({ ...anchor, destinations: actions.current!.destinations(runner.id) });
  const rowButton = useRef<HTMLButtonElement>(null);
  const shortcuts = useContext(ShortcutContext);
  useImperativeHandle(active && !editing ? shortcuts?.tab : null, () => ({
    id: runner.id,
    duplicate: () => duplicateTab(tabControls, runner.id, onSelect),
    menu(invoker: HTMLElement) {
      const rect = rowButton.current!.getBoundingClientRect();
      openMenu({ x: rect.left, y: rect.bottom, invoker });
    },
  }));
  function startRename() {
    setMenu(undefined);
    onSelect();
    setEditing(true);
  }
  function finish(value: string | undefined, restoreFocus: boolean) {
    if (value !== undefined) onRename(value);
    setEditing(false);
    if (restoreFocus) requestAnimationFrame(() => rowButton.current?.focus());
  }
  return <li className={`runner-row ${active ? 'active' : ''}`} data-runner-id={runner.id}
    data-drag-origin={origin || undefined} style={offset ? { transform: `translateY(${offset}px)` } : undefined}
    onContextMenu={event => {
      event.preventDefault();
      if (!editing && rowButton.current) openMenu({ x: event.clientX, y: event.clientY, invoker: rowButton.current });
    }}
    onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
    onAuxClick={event => {
      if (event.button !== 1) return;
      event.preventDefault(); event.stopPropagation();
      if (!editing && rowButton.current) onRemove(rowButton.current);
    }}>
    <button ref={rowButton} className="nav-row" hidden={editing} type="button" autoFocus={active && !editingDomain}
      aria-current={active ? 'page' : undefined} onClick={event => { if (event.button === 0) onSelect(); }}
      onDoubleClick={event => { if (event.button === 0) startRename(); }}
      aria-haspopup="menu" aria-expanded={!!menu}
      onKeyDown={event => {
        if (event.key === 'F2') { event.preventDefault(); startRename(); }
        if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          openMenu({ x: rect.left, y: rect.bottom, invoker: event.currentTarget });
        }
      }}
      title={[runner.name, runner.productLabel].filter(Boolean).join('\n')}>
      <RunnerTabContent runner={runner}
        avatar={runner.accountIdentity && <span className="runner-avatar-slot" aria-hidden="true" />} />
    </button>
    {!editing && runner.accountIdentity && <EditAccountAvatarButton className="runner-avatar-button"
      identity={runner.accountIdentity} preview={runner} fallback={rowButton.current} />}
    {editing && <div className="rename-row">
      <ProviderIcon provider={runner.provider} />
      {runner.accountIdentity && <AccountAvatar identity={runner.accountIdentity} />}
      <RunnerTabMarker runner={runner} />
      <InlineNavigationName name={runner.name} label={t('sidebar.runnerName')} finish={finish} />
    </div>}
    <RunnerTabMenu id={runner.id} name={runner.name} anchor={menu} controls={tabControls}
      onDismiss={() => setMenu(undefined)} onRename={startRename} onSelect={onSelect} onRemove={onRemove}
      onExport={(root, request) => actions.current!.onExport(root, request)} onSettle={source => actions.current!.onSettle(source)} />
  </li>;
});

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
type NavigationPress = {
  pointerId: number; button: HTMLButtonElement; x: number; y: number; id: string; signature: string;
};
type TabPress = NavigationPress & {
  kind: 'tab'; geometry?: TabGeometry; source: DomainCapture; domains: DomainCapture[];
};
type DomainPress = NavigationPress & { kind: 'domain'; drag?: DomainDrag };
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

export function Sidebar({ managementGroups, domains, domainManagement, runners, tabControls, canDropRunner, onDropRunner,
  selectedId, onSelect, onRename, onRemove, onExport, onSettle, confirmRemoval, failures, onAdd, addDisabled,
  domainDeletionReason, onDeleteDomain }: SidebarProps) {
  useHubTranslation();
  const singleEntry = useRef<HTMLButtonElement>(null);
  const dragging = useRef<TabPress | DomainPress>();
  const skipClick = useRef(false);
  const skipDoubleClick = useRef(false);
  const [drag, setDrag] = useState<TabDrag>();
  const [domainDrag, setDomainDrag] = useState<DomainDrag>();
  const domainSlot = domainInsertion(domainDrag);
  const domainIntent = domainDrag?.intent;
  const domainOrigin = domainDrag && domains[domainDrag.geometry.sourceIndex];
  const [editingDomain, editDomain] = useState<string>();
  const eligible = (drop: RunnerDrop) => canDropRunner(drop.id, drop.source.domain, drop.destination.domain);
  const placement = drag?.drop && eligible(drag.drop) ? drag.drop : undefined;
  const preview = drag && runners.find(runner => runner.id === drag.id);
  const clearDrag = useCallback(() => {
    const current = dragging.current;
    if (!current) return;
    dragging.current = undefined;
    setDrag(undefined);
    setDomainDrag(undefined);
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
  function pressNavigation(event: PointerEvent<HTMLDivElement>) {
    if (dragging.current || event.pointerType !== 'mouse' || !event.isPrimary || event.button !== 0) return;
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLButtonElement>('.runner-row .nav-row, .custom-domain-label');
    const domain = button?.closest<HTMLElement>('.runner-domain')?.dataset.domain;
    const source = captures.find(capture => capture.domain === domain);
    if (!button || !source) return;
    const press = { pointerId: event.pointerId, button, signature, x: event.clientX, y: event.clientY };
    if (button.matches('.custom-domain-label')) {
      if (domains.length < 2) return;
      dragging.current = { ...press, kind: 'domain', id: source.domain };
    } else {
      const id = button.closest<HTMLElement>('.runner-row')!.dataset.runnerId!;
      dragging.current = { ...press, kind: 'tab', id, source, domains: captures };
    }
    button.setPointerCapture(event.pointerId);
  }
  function measureTabs(container: HTMLElement, current: TabPress): TabGeometry {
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
    const hit = document.elementFromPoint(x, y);
    const empty = hit?.closest('[data-empty-custom-domain]');
    const element = hit?.closest('.runner-list') ?? empty?.querySelector('.runner-list');
    if (!element || !container.contains(element)) return null;
    const list = geometry.lists.find(list => list.element === element);
    if (!list) return null;
    const bounds = list.element.getBoundingClientRect();
    if (!empty && (x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom)) return null;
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
  function moveNavigation(event: PointerEvent<HTMLDivElement>) {
    const current = dragging.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) { cancelDrag(); return; }
    const { currentTarget: container, clientX: x, clientY: y } = event;
    const started = current.kind === 'tab' ? current.geometry : current.drag;
    if (!started) {
      if (Math.hypot(x - current.x, y - current.y) < navigationDragThreshold) return;
      for (const animation of container.getAnimations({ subtree: true })) {
        if (animation.id === dropSettlement) animation.cancel();
      }
      skipClick.current = true;
    }
    if (current.kind === 'domain') {
      const geometry = current.drag?.geometry ?? measureDomains(container, current.id, current.x, current.y);
      const intent = hitDomain(container, current.drag ?? { geometry, x, y }, x, y);
      current.drag = { geometry, x, y, intent };
      setDomainDrag(current.drag);
      return;
    }
    current.geometry ??= measureTabs(container, current);
    setDrag({ id: current.id, x, y, geometry: current.geometry,
      drop: hitDrop(event.currentTarget, current, x, y) });
  }
  function releaseNavigation(event: PointerEvent<HTMLDivElement>) {
    const current = dragging.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    if (current.kind === 'domain') {
      const last = current.drag;
      const intent = event.button === 0 && current.signature === signature && last
        ? releasedDomainIntent(event.currentTarget, last, event.clientX, event.clientY)
        : undefined;
      const commit = () => {
        clearDrag();
        if (intent?.kind === 'move') domainManagement.moveDomain(current.id, intent.position);
        if (intent?.kind === 'merge') domainManagement.mergeDomain(current.id, intent.destination);
      };
      if (intent?.kind === 'move' && intent.index !== last?.geometry.sourceIndex) {
        settleNavigationDrop(event.currentTarget, '.runner-domain:not([data-domain-drag-origin])', commit);
      } else commit();
      return;
    }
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
        settleNavigationDrop(list.element, '.runner-row:not([data-drag-origin])', commit);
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
  // Rows keep one stable reference, so a new handler does not render every row.
  const rowActions = useRef<RowActions>();
  useLayoutEffect(() => {
    rowActions.current = {
      onSelect, onRename, onRemove: remove, onExport, onSettle, onDropRunner,
      destinations(id) {
        const source = captures.find(capture => capture.ids.includes(id));
        if (!source || domains[0].kind === 'unified') return;
        const destinations: NonNullable<TabMenuAnchor['destinations']> = domains.flatMap((domain, index) => {
          const destination = captures[index];
          if (domain.kind === 'unified' || destination === source || !canDropRunner(id, source.domain, domain.id)) return [];
          return [{
            id: domain.id,
            label: domain.kind === 'custom' ? domain.name : runModeLabel(domain.id),
            select: () => rowActions.current!.onDropRunner({ id, source, destination, before: null }),
          }];
        });
        if (domains[0].kind === 'custom') destinations.push({
          id: 'move-new-domain', label: t('tabMenu.moveNewDomain'), icon: '+', separatorBefore: true,
          select: () => {
            const created = rowActions.current!.onDropRunner({ id, source, newDomain: t('sidebar.newDomain') });
            if (created) editDomain(created);
          },
        });
        return destinations;
      },
    };
  });
  const cursor = drag ? (placement ? 'move' : 'not-allowed')
    : domainDrag ? (domainIntent ? 'move' : 'not-allowed') : undefined;
  const sidebar = useHubDragCursor<HTMLElement>('data-navigation-cursor', cursor);
  return <aside ref={sidebar} className="sidebar" data-tab-drag={drag ? placement ? 'move' : 'not-allowed' : undefined}
    data-domain-drag={domainDrag ? domainIntent?.kind ?? 'not-allowed' : undefined}>
    <nav aria-label={t('sidebar.navigation')} onKeyDown={event => {
      if (!(event.target instanceof HTMLButtonElement) || !event.target.matches('.nav-row')) return;
      const runnerTab = '.runner-row > .nav-row';
      const unmodified = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      if (unmodified && event.target.matches(runnerTab) && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        if (event.defaultPrevented) return;
        const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(`${runnerTab}:not([hidden]):not(:disabled)`)];
        const adjacent = tabs[tabs.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1)];
        event.preventDefault();
        adjacent?.focus();
        adjacent?.click();
        return;
      }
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
      <div className="runner-domains" onPointerDown={pressNavigation} onPointerMove={moveNavigation} onPointerUp={releaseNavigation}
        onScroll={event => {
          const current = dragging.current;
          if (drag && current?.kind === 'tab' && current.geometry === drag.geometry) {
            setDrag({ ...drag, drop: hitDrop(event.currentTarget, current, drag.x, drag.y) });
          }
          if (current?.kind === 'domain' && current.drag) {
            const { x, y } = current.drag;
            current.drag = { ...current.drag, intent: hitDomain(event.currentTarget, current.drag, x, y) };
            setDomainDrag(current.drag);
          }
        }}
        onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}>
        {domains.map(domain => {
          const list = drag?.geometry.lists.find(list => list.capture.domain === domain.id);
          const slot = listDisplacement(drag?.geometry, placement, list);
          const sameList = placement?.source.domain === domain.id && placement.destination.domain === domain.id;
          const mergeTarget = domainIntent?.kind === 'merge' && domainIntent.destination === domain.id;
          const offset = domainSlot?.offset(domain.id);
          return <section className="runner-domain" key={domain.id} data-domain={domain.id}
            data-custom-domain={domain.kind === 'custom' || undefined}
            data-domain-drag-origin={domainOrigin?.id === domain.id || undefined}
            data-domain-merge-target={mergeTarget || undefined}
            style={offset ? { transform: `translateY(${offset}px)` } : undefined}
            data-empty-custom-domain={domain.kind === 'custom' && !domain.runners.length || undefined}>
            <RunnerDomainHeading domain={domain} domains={domains} management={domainManagement}
              deleteBlocked={domain.kind === 'custom' ? domainDeletionReason(domain.id) : undefined} onDelete={onDeleteDomain}
              mergeTarget={mergeTarget} editing={editingDomain === domain.id} edit={editDomain} />
            <ul className="runner-list" style={slot?.extraSpace ? { paddingBottom: `calc(var(--runner-list-padding) + ${slot.extraSpace}px)` } : undefined}>
              {domain.runners.map((runner, index) => <RunnerRow key={runner.id} runner={runner} tabControls={tabControls}
                origin={drag?.id === runner.id} offset={slot?.offset(index) ?? 0}
                active={selectedId === runner.id} editingDomain={editingDomain === domain.id} actions={rowActions} />)}
              {slot && <li className="runner-drop-space" aria-hidden="true" data-before={placement?.before ?? ''}
                data-same-list={sameList || undefined} style={{ top: slot.top, height: slot.height }} />}
            </ul>
            {(domain.kind !== 'run-mode' || selectableMode(domain.id)) &&
              <button type="button" className="add-runner nav-row" aria-label={t('hub.newRunner')}
                title={t(addDisabled ? 'hub.verifyFirst' : 'hub.newRunner')}
                disabled={addDisabled} onClick={() => onAdd(domainPlacement(domain))}>+</button>}
          </section>;
        })}
        {domainSlot && <div className="runner-drop-space domain-drop-space" aria-hidden="true" data-same-list
          style={{ top: domainSlot.top, height: domainSlot.height }} />}
      </div>
      {failures.length > 0 && <section className="termination-failures" aria-label={t('tabs.failures')}>
        <p className="sidebar-label">{t('tabs.failures')}</p>
        <ul>{failures.map(runner => <FailureRow key={tabControls.getFailure(runner.id)?.presentationKey ?? runner.id}
          runner={runner} tabControls={tabControls} selectedId={selectedId} onSelect={onSelect} onExport={onExport} />)}</ul>
      </section>}
    </nav>
    {drag && preview && <div className="runner-drag-preview nav-row" aria-hidden="true" style={{
      width: drag.geometry.bounds.width, height: drag.geometry.bounds.height,
      transform: `translate(${drag.x - drag.geometry.grabX}px, ${drag.y - drag.geometry.grabY}px)`,
    }}><RunnerTabContent runner={preview}
      avatar={preview.accountIdentity && <AccountAvatar identity={preview.accountIdentity} />} /></div>}
    {domainDrag && domainOrigin?.kind === 'custom' && <div className="runner-drag-preview nav-row domain-drag-preview"
      aria-hidden="true" style={{ width: domainDrag.geometry.bounds.width,
        transform: `translate(${domainDrag.x - domainDrag.geometry.grabX}px, ${domainDrag.y - domainDrag.geometry.grabY}px)` }}>
      {domainOrigin.name}
    </div>}
    <SidebarGroupContainer groups={managementGroups} focusNavigation={() => singleEntry.current?.focus()} />
    {removing && <RunnerTabRemoval name={removing.runner.name} invoker={removing.invoker}
      risk={runners.find(runner => runner.id === removing.runner.id)?.removalRisk ?? 'unknown'}
      onCancel={() => setRemoving(undefined)}
      onRemove={() => { onRemove(removing.runner.id); setRemoving(undefined); }} />}
  </aside>;
}
