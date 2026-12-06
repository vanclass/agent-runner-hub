import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { RunnerSession } from './RunnerSessions';
import { t } from './i18n';
import { logKeyAction, logKeyContext } from './runnerLogKeys';
import { searchHighlightLimit, type RunnerLogSearch } from './runnerLogSearch';

export function RunnerLogViewport({ session }: { session: RunnerSession }) {
  const host = useRef<HTMLDivElement>(null);
  const { logViewport, terminal } = session;
  const away = useSyncExternalStore(logViewport.subscribeScroll, logViewport.awayFromLatest);
  const copyFailed = useSyncExternalStore(logViewport.subscribeCopy, logViewport.copyError);
  useLayoutEffect(() => session.attach(host.current!), [session]);
  return <div className="runner-log-viewport">
    <div className="terminal-host" ref={host} onPointerDownCapture={event => {
      const track = event.target;
      if (!event.isPrimary || event.button !== 0 || !(track instanceof HTMLElement)
        || !track.matches('.xterm-scrollable-element > .scrollbar.vertical')) return;
      const thumb = track.querySelector(':scope > .slider')?.getBoundingClientRect();
      if (!thumb?.height || (event.clientY >= thumb.top && event.clientY < thumb.bottom)) return;
      // xterm otherwise jumps to the pointer and starts dragging from the track.
      event.preventDefault();
      event.stopPropagation();
      logViewport.scrollPage(event.clientY < thumb.top ? -1 : 1);
    }} />
    <RunnerLogSearchOverlay search={logViewport.search} />
    {away && <button type="button" className="runner-log-latest" title={t('terminal.jumpToLatest')}
      aria-label={t('terminal.jumpToLatest')} onClick={() => {
        logViewport.jumpToLatest();
        terminal.focus();
      }}><span aria-hidden="true">↓</span></button>}
    {copyFailed && <div className="runner-log-copy-error" role="alert">{t('terminal.copyFailed')}</div>}
  </div>;
}

function RunnerLogSearchOverlay({ search }: { search: RunnerLogSearch }) {
  const { open, query, focusRequest, resultIndex, resultCount } = useSyncExternalStore(search.subscribe, search.snapshot);
  const input = useRef<HTMLInputElement>(null);
  const lastFocusRequest = useRef(focusRequest);
  useLayoutEffect(() => {
    if (focusRequest === lastFocusRequest.current) return;
    lastFocusRequest.current = focusRequest;
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);
  if (!open) return null;
  const index = resultIndex < 0 ? '—' : resultIndex + 1;
  return <div className="runner-log-search" data-runner-log-search role="search" aria-label={t('terminal.search')}
    onKeyDown={event => {
      const context = logKeyContext(event.target);
      const action = context && logKeyAction(event.nativeEvent, context);
      switch (action) {
        case 'openSearch': search.open(); break;
        case 'escape': search.close(); break;
        case 'previousMatch': search.navigate(true); break;
        case 'nextMatch': search.navigate(); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
    }}>
    <input ref={input} type="text" aria-label={t('terminal.search')} placeholder={t('terminal.search')}
      aria-keyshortcuts="F3 Shift+F3 Enter Shift+Enter Escape" value={query}
      onChange={event => search.setQuery(event.target.value)} />
    <output aria-live="polite">{query && (resultCount === 0 ? t('terminal.noMatches')
      : t(resultCount === searchHighlightLimit ? 'terminal.cappedMatches' : 'terminal.matches', { index, total: resultCount }))}</output>
    <button type="button" title={t('terminal.previousMatch')} aria-label={t('terminal.previousMatch')}
      disabled={!resultCount} onClick={() => search.navigate(true)}><span aria-hidden="true">↑</span></button>
    <button type="button" title={t('terminal.nextMatch')} aria-label={t('terminal.nextMatch')}
      disabled={!resultCount} onClick={() => search.navigate()}><span aria-hidden="true">↓</span></button>
    <button type="button" title={t('terminal.closeSearch')} aria-label={t('terminal.closeSearch')}
      onClick={search.close}><span aria-hidden="true">×</span></button>
  </div>;
}
