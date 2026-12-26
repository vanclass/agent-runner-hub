import { useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react';
import { HubContextMenu, type ContextMenuAnchor, type ContextMenuItem } from './HubContextMenu';
import { t } from './i18n';
import { resultContext, type LogMatch } from './logMatches';
import { logKeyAction, logKeyContext } from './runnerLogKeys';
import type { RunnerLogSearch } from './runnerLogSearch';

type Props = { search: RunnerLogSearch; copy: (text: string) => void };
type Menu = { anchor: ContextMenuAnchor; items: ContextMenuItem[] };

export function RunnerLogSearchPanel({ search, copy }: Props) {
  const state = useSyncExternalStore(search.subscribe, search.snapshot);
  const input = useRef<HTMLInputElement>(null);
  const lastFocusRequest = useRef(state.focusRequest);
  useLayoutEffect(() => {
    if (state.focusRequest === lastFocusRequest.current) return;
    lastFocusRequest.current = state.focusRequest;
    input.current?.focus();
    input.current?.select();
  }, [state.focusRequest]);
  if (!state.open) return null;
  return <Panel search={search} copy={copy} state={state} field={input} />;
}

function Panel({ search, copy, state, field }: Props & {
  state: ReturnType<RunnerLogSearch['snapshot']>; field: React.RefObject<HTMLInputElement>;
}) {
  const { query, expanded, options, invalid, results, resultIndex, resultCount } = state;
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
        case 'openSearch': search.open(); break;
        case 'escape': search.close(); break;
        case 'previousMatch': search.navigate(true); break;
        case 'nextMatch': search.navigate(); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    }}>
    <div className="log-search-header" onPointerDown={event => drag(event)}>
      <span>{t('terminal.currentPage')}</span>
      <output aria-live="polite" data-invalid={invalid}>{invalid ? t('terminal.invalidRegex')
        : query && (resultCount ? t('terminal.matches', { index: resultIndex + 1, total: resultCount })
          : t('terminal.noMatches'))}</output>
      {action(t('terminal.resume'), '↩', search.resume)}
      {action(t('terminal.results'), expanded ? '▴' : '▾', search.toggleList, false, expanded)}
      {action(t('terminal.closeSearch'), '×', search.close)}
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
      <Results results={results} index={resultIndex} select={position => {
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

function Results({ results, index, select, context }: {
  results: LogMatch[]; index: number; select: (index: number) => void;
  context: (anchor: ContextMenuAnchor, line: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [window, setWindow] = useState({ start: 0, end: 0 });
  function measure() {
    const { scrollTop, clientHeight } = list.current!;
    setWindow({ start: Math.max(0, Math.floor(scrollTop / rowHeight) - 2),
      end: Math.ceil((scrollTop + clientHeight) / rowHeight) + 2 });
  }
  useLayoutEffect(() => {
    const node = list.current!;
    const reveal = () => {
      const top = Math.max(0, index) * rowHeight;
      if (top < node.scrollTop) node.scrollTop = top;
      else if (top + rowHeight > node.scrollTop + node.clientHeight)
        node.scrollTop = top + rowHeight - node.clientHeight;
      measure();
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    return () => observer.disconnect();
  }, [index]);

  return <div ref={list} className="log-search-results" onScroll={measure}>
    <div style={{ height: results.length * rowHeight }}>
      {results.slice(window.start, window.end).map((match, i) => {
        const position = window.start + i;
        const { time, before, hit, after, line } = resultContext(match);
        return <button key={position} type="button" aria-current={index === position}
          style={{ top: position * rowHeight, height: rowHeight }} onClick={() => select(position)}
          onContextMenu={event => {
            event.preventDefault();
            event.stopPropagation();
            context({ x: event.clientX, y: event.clientY, invoker: event.currentTarget }, line);
          }}>
          {time && <time>{time}</time>}
          <span>{before}</span><mark>{hit}</mark><span>{after}</span>
        </button>;
      })}
    </div>
  </div>;
}
