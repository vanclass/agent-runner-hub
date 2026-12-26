import { useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react';
import { SearchContext, type RetainedHit, type RetainedSearch, type SearchTab } from './retainedSearch';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './HubContextMenu';
import { t } from './i18n';
import { resultContext, type LogMatch } from './logMatches';
import { logKeyAction, logKeyContext } from './runnerLogKeys';
import type { RunnerLogSearch } from './runnerLogSearch';

type Props = { search: RunnerLogSearch | RetainedSearch; copy: (text: string) => void };
type LocalState = ReturnType<RunnerLogSearch['snapshot']>;
type Menu = { anchor: ContextMenuAnchor; items: ContextMenuItem[] };

export function RunnerLogSearchPanel({ search: local, copy }: Props) {
  const hub = useContext(SearchContext)!;
  const integrated = useSyncExternalStore(hub.subscribe, hub.snapshot);
  const search = integrated.open ? hub : local;
  const state = useSyncExternalStore<LocalState>(search.subscribe, search.snapshot);
  const input = useRef<HTMLInputElement>(null);
  const lastFocusRequest = useRef({ search, request: integrated.open ? -1 : state.focusRequest });
  useLayoutEffect(() => {
    if (integrated.open) hub.present();
  }, [hub, integrated.open, local]);
  useLayoutEffect(() => {
    const last = lastFocusRequest.current;
    if (search === last.search && state.focusRequest === last.request) return;
    lastFocusRequest.current = { search, request: state.focusRequest };
    input.current?.focus({ preventScroll: true });
    if (last.request !== -1) input.current?.select();
  }, [search, state.focusRequest]);
  if (!state.open) return null;
  return <Panel search={search} copy={copy} state={state} field={input} />;
}

function Panel({ search, copy, state, field }: Props & {
  state: LocalState; field: React.RefObject<HTMLInputElement>;
}) {
  const { query, expanded, options, invalid, results, resultIndex, resultCount } = state;
  const hub = useContext(SearchContext)!;
  const integrated = hub.snapshot();
  const scope = integrated.open ? integrated.scope : 'page';
  const totals = useMemo(() => ({
    pages: new Set(integrated.results.map(hit => hit.page)).size,
    runners: new Set(integrated.results.map(hit => hit.pages)).size,
  }), [integrated.results]);
  const panel = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<Menu>();
  const history = search.history();
  useLayoutEffect(() => {
    const node = panel.current!;
    const parent = node.parentElement!;
    if (!expanded) {
      node.style.width = '';
      node.style.height = '';
    }
    const clamp = () => {
      if (!node.style.top) return;
      node.style.top = Math.max(0, Math.min(node.offsetTop, parent.clientHeight - node.offsetHeight)) + 'px';
      const right = parent.clientWidth - node.offsetLeft - node.offsetWidth;
      node.style.right = Math.max(0, Math.min(right, parent.clientWidth - node.offsetWidth)) + 'px';
    };
    const observer = new ResizeObserver(clamp);
    observer.observe(parent);
    observer.observe(node);
    return () => observer.disconnect();
  }, [expanded]);

  function drag(event: PointerEvent<HTMLElement>, resize = false) {
    if (event.button || !event.isPrimary || (event.target as Element).closest('button,input')) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const node = panel.current!;
    const parent = node.parentElement!;
    const { offsetTop: top, offsetLeft: left, offsetWidth: width, offsetHeight: height } = node;
    const right = parent.clientWidth - left - width;
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = move => {
      const dx = move.clientX - event.clientX, dy = move.clientY - event.clientY;
      if (resize) {
        node.style.width = Math.min(left + width, Math.max(320, width - dx)) + 'px';
        node.style.height = Math.min(parent.clientHeight - top, Math.max(130, height + dy)) + 'px';
      } else {
        node.style.right = Math.max(0, Math.min(parent.clientWidth - width, right - dx)) + 'px';
        node.style.top = Math.max(0, Math.min(parent.clientHeight - height, top + dy)) + 'px';
      }
    };
    handle.onlostpointercapture = () => { handle.onpointermove = null; };
  }

  const action = (label: string, icon: string, click: () => void, disabled = false, pressed?: boolean) =>
    <button type="button" title={label} aria-label={label} aria-pressed={pressed} disabled={disabled}
      onClick={click}><span aria-hidden="true">{icon}</span></button>;

  return <div ref={panel} className="runner-log-search" data-expanded={expanded}
    data-runner-log-search role="search" aria-label={t('terminal.search')}
    onKeyDown={event => {
      const context = logKeyContext(event.target);
      switch (context && logKeyAction(event.nativeEvent, context)) {
        case 'openSearch': integrated.open ? hub.page() : search.open(); break;
        case 'escape': search.close(); break;
        case 'previousMatch': search.navigate(true); break;
        case 'nextMatch': search.navigate(); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    }}>
    <div className="log-search-header" onPointerDown={event => drag(event)}>
      <output aria-live="polite" data-invalid={invalid}>{invalid ? t('terminal.invalidRegex')
        : integrated.pending ? t('terminal.searching')
        : query && (integrated.open ? <>
          {t('terminal.pageMatches', { total: resultCount, pages: totals.pages })}
          {scope === 'all' && t('terminal.runnerCount', { runners: totals.runners })}
        </> : resultCount ? t('terminal.matches', { index: resultIndex + 1, total: resultCount })
          : t('terminal.noMatches'))}</output>
      {action(t('terminal.resume'), '↩', search.resume)}
      {action(t('terminal.results'), expanded ? '▴' : '▾', search.toggleList, false, expanded)}
      {action(t('terminal.closeSearch'), '×', search.close)}
    </div>
    <div className="log-search-scopes">
      <button type="button" aria-pressed={scope === 'page'} onClick={() => {
        if (integrated.open) hub.page();
        field.current?.focus();
      }}>{t('terminal.currentPage')}</button>
      <button type="button" aria-pressed={scope === 'runner'} onClick={() => hub.open('runner')}>
        {t('terminal.currentRunner')}</button>
      <button type="button" aria-pressed={scope === 'all'} onClick={() => hub.open('all')}>
        {t('terminal.allRunners')}</button>
    </div>
    <div className="log-search-controls">
      <input ref={field} type="text" aria-label={t('terminal.search')} placeholder={t('terminal.search')}
        aria-keyshortcuts="F3 Shift+F3 Enter Shift+Enter Escape" value={query} aria-invalid={invalid}
        onChange={event => search.setQuery(event.target.value)} />
      <button type="button" title={t('terminal.recent')} aria-label={t('terminal.recent')} disabled={!history.length}
        onClick={event => {
          const invoker = event.currentTarget;
          const { left: x, bottom: y } = invoker.getBoundingClientRect();
          setMenu({ anchor: { x, y, invoker }, items: history.map((label, i) => ({
            id: String(i), label, select: () => { search.setQuery(label); field.current?.focus(); },
          })) });
        }}>◷</button>
      {action(t('terminal.matchCase'), 'Aa', () => search.toggle('caseSensitive'), false, options.caseSensitive)}
      {action(t('terminal.wholeWord'), 'ab', () => search.toggle('wholeWord'), false, options.wholeWord)}
      {action(t('terminal.regex'), '.*', () => search.toggle('regex'), false, options.regex)}
      {action(t('terminal.previousMatch'), '↑', () => search.navigate(true), !resultCount)}
      {action(t('terminal.nextMatch'), '↓', () => search.navigate(), !resultCount)}
    </div>
    {expanded && <>
      <Results hub={integrated.open ? hub : undefined} results={results} index={resultIndex} select={position => {
        search.select(position);
        field.current?.focus({ preventScroll: true });
      }} context={(anchor, line) =>
        setMenu({ anchor, items: [{ id: 'copy', label: t('terminal.copyResult'), select: () => copy(line) }] })} />
      <div className="log-search-resize" onPointerDown={event => drag(event, true)} />
    </>}
    {menu && <HubContextMenu label={t('terminal.search')} anchor={menu.anchor}
      groups={[menu.items]} onDismiss={() => setMenu(undefined)} />}
  </div>;
}

const rowHeight = 26;

type Row = { position: number; match: LogMatch; number?: number } | { tab: SearchTab; count: number };

function resultRows(results: LogMatch[], grouped: boolean, collapsed?: Set<SearchTab['pages']>) {
  const rows: Row[] = [];
  let group: { tab: SearchTab; count: number } | undefined;
  results.forEach((match, position) => {
    const retained = match as RetainedHit;
    if (grouped) {
      if (group?.tab !== retained.tab) {
        group = { tab: retained.tab, count: 0 };
        rows.push(group);
      }
      group.count++;
      if (collapsed?.has(retained.pages)) return;
    }
    rows.push({ position, match, number: retained.number });
  });
  return rows;
}

function Results({ hub, results, index, select, context }: {
  hub?: RetainedSearch;
  results: LogMatch[]; index: number; select: (index: number) => void;
  context: (anchor: ContextMenuAnchor, line: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const { scope, collapsed } = hub?.snapshot() ?? {};
  const rows = useMemo(() => resultRows(results, scope === 'all', collapsed), [results, scope, collapsed]);
  const active = rows.findIndex(row => 'position' in row && row.position === index);
  useLayoutEffect(() => {
    if (hub) list.current!.scrollTop = hub.scrollTop;
  }, [hub]);
  const [window, setWindow] = useState({ start: 0, end: 0 });
  function measure() {
    const { scrollTop, clientHeight } = list.current!;
    setWindow({ start: Math.max(0, Math.floor(scrollTop / rowHeight) - 2),
      end: Math.ceil((scrollTop + clientHeight) / rowHeight) + 2 });
  }
  useLayoutEffect(() => {
    const node = list.current!;
    const reveal = () => {
      if (active < 0 && hub) return measure();
      const top = Math.max(0, active) * rowHeight;
      if (top < node.scrollTop) node.scrollTop = top;
      else if (top + rowHeight > node.scrollTop + node.clientHeight)
        node.scrollTop = top + rowHeight - node.clientHeight;
      measure();
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, hub]);

  return <div ref={list} className="log-search-results" onScroll={event => {
    if (hub) hub.scrollTop = event.currentTarget.scrollTop;
    measure();
  }}>
    <div style={{ height: rows.length * rowHeight }}>
      {rows.slice(window.start, window.end).map((row, i) => {
        const style = { top: (window.start + i) * rowHeight, height: rowHeight };
        if ('tab' in row) {
          const { tab, count } = row;
          const open = !collapsed?.has(tab.pages);
          return <button key={tab.id} className="log-search-group" type="button" style={style}
            aria-expanded={open} onClick={() => hub?.toggleGroup(tab.pages)}>
            {open ? '▾ ' : '▸ '}<strong>{tab.name}</strong> ({count})
          </button>;
        }
        const { position, match, number } = row;
        const { time, before, hit, after, line } = resultContext(match);
        return <button key={position} type="button" aria-current={index === position}
          style={style} onClick={() => select(position)}
          onContextMenu={event => {
            event.preventDefault();
            event.stopPropagation();
            context({ x: event.clientX, y: event.clientY, invoker: event.currentTarget }, line);
          }}>
          {number && <small>{t('terminal.pageNumber', { number })}</small>}
          {time && <time>{time}</time>}
          <span>{before}</span><mark>{hit}</mark><span>{after}</span>
        </button>;
      })}
    </div>
  </div>;
}
