import { useHubTranslation, t, tr } from './i18n';
import type { RunnerRestarts } from './RunnerRestarts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { DomainCapture, DomainDisplay, RunMode, RunnerDomain, RunnerDrop } from './RunnerNavigation';
import { runModeLabel } from './runModeLabel';
import type { RunnerView, SidebarActivity } from './model';
import { RunnerTabRemoval } from './RunnerTabRemoval';

const statusLabel = (state: SidebarActivity) => t(({ idle: 'tabs.states.idle', running: 'tabs.states.running',
  attention: 'tabs.states.attention', failed: 'tabs.states.failed', starting: 'status.starting',
  suspended: 'tabs.states.suspended', unknown: 'tabs.states.unknown' } as const)[state]);
export function StatusMarker({ state, label = statusLabel(state), tooltip = false }: {
  state: SidebarActivity; label?: string; tooltip?: boolean;
}) {
  return <span className={`status-dot ${state}`} role="img" aria-label={label} title={tooltip ? label : undefined}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      {state === 'idle' && <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />}
      {state === 'running' && <path d="m10 8 6 4-6 4Z" />}
      {state === 'attention' && <path d="M12 7v6m0 4h.01" />}
      {state === 'suspended' && <path d="M10 8v8m4-8v8" />}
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
  accountUsage: ReactNode;
  domains: readonly RunnerDomain[];
  runners: readonly RunnerView[];
  domainDisplay: DomainDisplay;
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
  adding: boolean;
  restarts: RunnerRestarts;
  onRestart: () => void;
};

function RunnerRow({ runner, active, onSelect, onRename, onRemove, dropBefore }: {
  runner: RunnerView; active: boolean; onSelect: () => void; onRename: (name: string) => void; onRemove: () => void;
  dropBefore: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(runner.name);
  const rowButton = useRef<HTMLButtonElement>(null);
  function startRename() {
    onSelect();
    setDraft(runner.name);
    setEditing(true);
  }
  function finish(save: boolean, restoreFocus = false) {
    if (save && draft.trim()) onRename(draft);
    setEditing(false);
    if (restoreFocus) requestAnimationFrame(() => rowButton.current?.focus());
  }
  const state = runner.activity ?? 'unknown';
  const status = runner.issueUserActionRequired ? t('tabs.states.userAction') : statusLabel(state);
  return <li className={`runner-row ${active ? 'active' : ''} ${dropBefore ? 'drop-before' : ''}`} data-runner-id={runner.id}
    onMouseDown={event => { if (event.button === 1) event.preventDefault(); }}
    onAuxClick={event => {
      if (event.button !== 1) return;
      event.preventDefault(); event.stopPropagation();
      if (!editing) onRemove();
    }}>
    <button ref={rowButton} className="nav-row" hidden={editing} type="button" autoFocus={active}
      aria-current={active ? 'page' : undefined} onClick={event => { if (event.button === 0) onSelect(); }}
      onDoubleClick={event => { if (event.button === 0) startRename(); }}
      onKeyDown={event => { if (event.key === 'F2') { event.preventDefault(); startRename(); } }}
      title={runner.name}>
      <StatusMarker state={state} label={status} />
      <span className="runner-name">{runner.name}</span>
      {runner.unreadCompletion && <span className="unread-completion" role="img" aria-label={t('tabs.unread')}>●</span>}
    </button>
    {editing && <div className="rename-row">
      <StatusMarker state={state} label={status} />
      <input aria-label={t('sidebar.runnerName')} value={draft} autoFocus onFocus={event => event.currentTarget.select()}
        onChange={event => setDraft(event.target.value)} onBlur={() => finish(true)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); finish(true, true); }
          if (event.key === 'Escape') { event.preventDefault(); finish(false, true); }
        }} />
    </div>}
    {!editing && <button type="button" className="rename-action" aria-label={t('sidebar.renameNamed', { name: runner.name })}
      title={t('sidebar.rename')} onClick={event => { if (event.button === 0) startRename(); }}>✎</button>}
    {!editing && <button type="button" className="remove-action" aria-label={t('tabs.removeNamed', { name: runner.name })}
      title={t('tabs.close')} onClick={onRemove}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
        <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7" />
      </svg>
    </button>}
  </li>;
}

type TabPress = {
  pointerId: number; button: HTMLButtonElement; x: number; y: number; started: boolean;
  id: string; source: DomainCapture; domains: DomainCapture[]; signature: string;
};

// Mouse motion below this distance in CSS pixels remains a normal tab press.
const tabDragThreshold = 6;

export function Sidebar({ accountUsage, domains, runners, domainDisplay, canDropRunner, onDropRunner, selectedId, onSelect, onRename, onRemove, confirmRemoval, failures, onAdd, addDisabled, adding, restarts, onRestart }: SidebarProps) {
  useHubTranslation();
  const dragging = useRef<TabPress>();
  const skipClick = useRef(false);
  const skipDoubleClick = useRef(false);
  const [hovered, setHovered] = useState<RunnerDrop | null>();
  const eligible = (drop: RunnerDrop) => canDropRunner(drop.id, drop.source.domain, drop.destination.domain);
  const marker = hovered && eligible(hovered) ? hovered : undefined;
  const clearDrag = useCallback(() => {
    const current = dragging.current;
    if (!current) return;
    dragging.current = undefined;
    setHovered(undefined);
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
  const [removing, setRemoving] = useState<RunnerView>();
  const restart = restarts.snapshot;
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
    return () => {
      window.removeEventListener('pointerdown', resetClick, true);
      window.removeEventListener('click', suppressClick, true);
      window.removeEventListener('dblclick', suppressClick, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', cancelDrag);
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
      x: event.clientX, y: event.clientY, started: false };
  }
  function hitDrop(event: PointerEvent<HTMLDivElement>, current: TabPress, hit: Element | null): RunnerDrop | null {
    const list = hit?.closest('.runner-list');
    if (!list || !event.currentTarget.contains(list) || current.signature !== signature) return null;
    const domain = list.closest<HTMLElement>('.runner-domain')?.dataset.domain;
    const destination = current.domains.find(capture => capture.domain === domain);
    if (!destination) return null;
    const anchor = [...list.querySelectorAll<HTMLElement>('.runner-row')].find(row => {
      const { top, height } = row.getBoundingClientRect();
      return event.clientY < top + height / 2;
    });
    return { id: current.id, source: current.source, destination, before: anchor?.dataset.runnerId ?? null };
  }
  function moveTab(event: PointerEvent<HTMLDivElement>) {
    const current = dragging.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!(event.buttons & 1)) { cancelDrag(); return; }
    if (!current.started) {
      if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < tabDragThreshold) return;
      current.started = true;
      skipClick.current = true;
    }
    const next = hitDrop(event, current, document.elementFromPoint(event.clientX, event.clientY));
    setHovered(previous => previous?.destination.domain === next?.destination.domain && previous?.before === next?.before
      && previous !== undefined ? previous : next);
  }
  function releaseTab(event: PointerEvent<HTMLDivElement>) {
    const current = dragging.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const intent = current.started ? hitDrop(event, current, hit) : null;
    if (!current.button.contains(hit)) skipClick.current = true;
    clearDrag();
    if (event.button === 0 && intent && eligible(intent)) onDropRunner(intent);
  }
  function cancelPointer(event: PointerEvent<HTMLDivElement>) {
    if (dragging.current?.pointerId === event.pointerId) cancelDrag();
  }
  function remove(runner: RunnerView) {
    if (confirmRemoval) setRemoving(runner);
    else onRemove(runner.id);
  }
  return <aside className="sidebar" data-tab-drag={hovered === undefined ? undefined : marker ? 'move' : 'not-allowed'}>
    <nav aria-label={t('sidebar.navigation')} onKeyDown={event => {
      if (!(event.target instanceof HTMLButtonElement) || !event.target.matches('.nav-row')) return;
      const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.nav-row:not([hidden]):not(:disabled)')];
      const index = buttons.indexOf(event.target);
      const next = event.key === 'ArrowDown' ? Math.min(index + 1, buttons.length - 1)
        : event.key === 'ArrowUp' ? Math.max(index - 1, 0)
        : event.key === 'End' ? buttons.length - 1 : -1;
      if (next >= 0) { event.preventDefault(); buttons[next]?.focus(); }
    }}>
      <p className="sidebar-label">{t('sidebar.workspace')}</p>
      <button className={`nav-row single-entry ${selectedId === null ? 'active' : ''}`} type="button"
        aria-current={selectedId === null ? 'page' : undefined} onClick={() => onSelect(null)}>
        <span className="entry-icon" aria-hidden="true">⌘</span><span>{t('common.singleEntry')}</span>
      </button>
      <div className="runner-section-label">
        {domainDisplay === 'unified' && <><p className="sidebar-label">{t('sidebar.runners')}</p><span>{runners.length}</span></>}
        <details className="runner-management"><summary aria-label={t('panel.runnerManagement')} title={t('panel.runnerManagement')}>⋯</summary>
          <button type="button" disabled={restarts.pending} onClick={onRestart}>{t('restart.action')}</button>
        </details>
      </div>
      {(restarts.pending || restart.failures.length > 0) && <p className="restart-status" role="status">{t('restart.progress', {
        restarted: restart.restarted + restart.contextRestored + restart.modeRestored,
        running: restart.running, pending: restart.pending, failed: restart.failures.length, removed: restart.removed })}</p>}
      {restart.pending > 0 && <p className="restart-status">{t('restart.pending')}</p>}
      {restart.failures.map((failure, index) => <p className="restart-status" role="alert" key={index}>{failure.name}: {tr(failure.detail)}</p>)}
      <div className="runner-domains" onPointerDown={pressTab} onPointerMove={moveTab} onPointerUp={releaseTab}
        onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}>
        {domains.map(domain => <section className="runner-domain" key={domain.id} data-domain={domain.id}>
          {domain.id !== 'runner' && <p className="sidebar-label">{runModeLabel(domain.id)}</p>}
          <ul className={`runner-list ${marker?.destination.domain === domain.id && marker.before === null ? 'drop-end' : ''}`}>
            {domain.runners.map(runner => <RunnerRow key={runner.id} runner={runner}
              dropBefore={marker?.destination.domain === domain.id && marker.before === runner.id}
              active={selectedId === runner.id} onSelect={() => onSelect(runner.id)} onRename={name => onRename(runner.id, name)}
              onRemove={() => remove(runner)} />)}
          </ul>
          <button type="button" className="add-runner nav-row" aria-label={t('hub.newRunner')}
            title={t(adding ? 'hub.launching' : addDisabled ? 'hub.verifyFirst' : 'hub.newRunner')}
            disabled={addDisabled} aria-busy={adding} onClick={() => onAdd(domain.id === 'runner' ? undefined : domain.id)}>+</button>
        </section>)}
      </div>
      {failures.length > 0 && <section className="termination-failures" aria-label={t('tabs.failures')}>
        <p className="sidebar-label">{t('tabs.failures')}</p>
        <ul>{failures.map(runner => <li key={runner.id}><button type="button" className="nav-row"
          aria-current={selectedId === runner.id ? 'page' : undefined} onClick={() => onSelect(runner.id)}>
          <StatusMarker state="failed" tooltip /><span className="runner-name">{runner.name}</span>
        </button></li>)}</ul>
      </section>}
    </nav>
    {accountUsage}
    {removing && <RunnerTabRemoval name={removing.name} onCancel={() => setRemoving(undefined)}
      onRemove={() => { onRemove(removing.id); setRemoving(undefined); }} />}
  </aside>;
}
