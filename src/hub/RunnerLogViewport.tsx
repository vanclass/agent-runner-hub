import { memo, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { MixedOutput } from './MixedOutput';
import type { RunnerSession } from './RunnerSession';
import { PageNavigation } from './PageNavigation';
import { ReportControls } from './ReportControls';
import { i18n, t } from './i18n';
import { bindLogTextDrag } from './logTextDrag';
import { RunnerLogSearchPanel } from './RunnerLogSearchPanel';
import { OutputImages } from './RunnerImagePreviews';
import { RunnerGallery } from './RunnerGallery';
import { RunnerLogViewportState } from './runnerLogViewportState';

// The spare cold reader keeps its layout without subscribing to live output.
const RestoredOutput = memo(MixedOutput, (before, after) =>
  !!before.inactive && !!after.inactive && before.page === after.page);

const unsubscribe = () => {};
const inactiveSubscription = () => unsubscribe;

type Props = { session: RunnerSession; bookmark?: ReactNode; foreground: boolean };

export const RunnerLogViewport = memo(function RunnerLogViewport({ session, bookmark, foreground }: Props) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (foreground) return session.attach(host.current!);
  }, [session, foreground]);
  const { pages } = session.presentation;
  useSyncExternalStore(foreground ? pages.subscribe : inactiveSubscription, pages.snapshot);
  const logViewport = foreground ? session.logViewport : session.presentation.logViewport;
  const parked = useRef<{ projection: NonNullable<ReturnType<typeof pages.mixed>>; language: string }>();
  const projection = foreground ? pages.mixed() : parked.current?.projection;
  const language = foreground ? i18n.language : parked.current?.language;
  const blocks = projection?.blocks;
  const textOnly = useMemo(() => !!blocks?.every(({ content }) =>
    content.kind === 'agent_message' && !content.images), [blocks]);
  useLayoutEffect(() => {
    if (!foreground) return;
    // Keep text DOM only. Images and interactive rich blocks have their own
    // leases, dialogs and presentation lifetimes.
    parked.current = language && !pages.viewer && projection && textOnly ? { projection, language } : undefined;
  }, [foreground, language, pages, projection, textOnly]);
  const restored = foreground ? pages.restoredViewer : undefined;
  const active = !!restored && pages.viewer === restored;
  const mixed = active || !!projection;
  const ordinaryReader = useRef<HTMLDivElement>(null);
  const historyReader = useRef<HTMLDivElement>(null);
  const reader = active ? historyReader : ordinaryReader;
  const [scrolled, setScrolled] = useState(false);
  const terminal = (foreground && pages.viewer?.terminal) || session.terminal;
  useLayoutEffect(() => {
    if (!foreground || terminal === session.terminal || pages.viewer?.mixed || pages.viewer?.restored) return;
    const live = session.terminal.element!;
    live.style.visibility = 'hidden';
    if (!terminal.element) terminal.open(host.current!);
    else host.current!.appendChild(terminal.element);
    terminal.element!.classList.add('work-page-output');
    if (!pages.viewer?.ready) terminal.element!.style.visibility = 'hidden';
    terminal.refresh(0, terminal.rows - 1);
    return () => { live.style.visibility = ''; terminal.element?.remove(); };
  }, [session, terminal, foreground]);
  // The live terminal keeps parsing behind a mixed or historical page.
  const liveRows = !mixed && terminal === session.terminal;
  useLayoutEffect(() => {
    if (!foreground) return;
    session.presentation.showRows(liveRows);
    return () => session.presentation.showRows(false);
  }, [session, foreground, liveRows]);
  useLayoutEffect(() => {
    if (foreground && !mixed)
      return logViewport.search.showTerminal(line => RunnerLogViewportState.scrollTo(terminal, line));
  }, [foreground, mixed, logViewport, terminal]);
  const away = useSyncExternalStore(foreground ? logViewport.subscribeScroll : inactiveSubscription, logViewport.awayFromLatest);
  const copyFailed = useSyncExternalStore(foreground ? logViewport.subscribeCopy : inactiveSubscription, logViewport.copyError);
  // Drag and scrollbar operations follow the currently displayed buffer.
  useLayoutEffect(() => foreground ? bindLogTextDrag(host.current!, event => {
    if (terminal.modes.mouseTrackingMode !== 'none' || !(event.target instanceof Element)) return;
    const source = event.target.closest<HTMLElement>('.xterm-screen');
    if (!source || !Array.from(source.querySelectorAll('.xterm-selection > div')).some(selection => {
      const { left, right, top, bottom } = selection.getBoundingClientRect();
      return event.clientX >= left && event.clientX < right && event.clientY >= top && event.clientY < bottom;
    })) return;
    return { text: terminal.getSelection(), source, click: () => {
      terminal.clearSelection();
      terminal.focus();
    } };
  }) : undefined, [terminal, foreground]);
  if (!foreground && !projection) return null;
  return <div className={foreground ? 'runner-log-viewport' : undefined} hidden={!foreground}>
    {foreground && <div className="terminal-host" ref={host} style={{ visibility: mixed ? 'hidden' : undefined }} onPointerDownCapture={event => {
      const track = event.target;
      if (!event.isPrimary || event.button !== 0 || !(track instanceof HTMLElement)
        || !track.matches('.xterm-scrollable-element > .scrollbar.vertical')) return;
      const thumb = track.querySelector(':scope > .slider')?.getBoundingClientRect();
      if (!thumb?.height || (event.clientY >= thumb.top && event.clientY < thumb.bottom)) return;
      // xterm otherwise jumps to the pointer and starts dragging from the track.
      event.preventDefault();
      event.stopPropagation();
      logViewport.scrollPage(event.clientY < thumb.top ? -1 : 1);
    }} />}
    <OutputImages.Provider value={foreground && (!textOnly || !!restored?.restored) ? session.control.images : undefined}>
      {projection && <MixedOutput key={language} page={projection} historical={foreground && !!pages.viewer}
        options={terminal.options} viewport={logViewport} host={ordinaryReader} onAway={setScrolled} inactive={!foreground} />}
      {restored?.restored && <RestoredOutput page={restored.restored} historical inactive={!active}
        options={restored.terminal.options} viewport={restored.logViewport} host={historyReader} onAway={setScrolled} />}
    </OutputImages.Provider>
    {foreground && <>
      <RunnerGallery images={session.control.images} />
      {bookmark}
      <ReportControls owner={session.reports} />
      <div className="runner-log-actions">
        <PageNavigation pages={pages} revision={pages.controlsRevision} />
        {(mixed ? scrolled : away) && <button type="button" className="runner-log-latest" title={t('terminal.jumpToLatest')}
          aria-label={t('terminal.jumpToLatest')} onClick={() => {
            if (reader.current) {
              reader.current.scrollTop = reader.current.scrollHeight;
              reader.current.focus();
              return;
            }
            logViewport.jumpToLatest();
            terminal.focus();
          }}><span aria-hidden="true">↓</span></button>}
      </div>
      <RunnerLogSearchPanel key={pages.viewer ? "history" : "live"} search={logViewport.search} copy={logViewport.copy} />
      {copyFailed && <div className="runner-log-copy-error" role="alert">{t('terminal.copyFailed')}</div>}
    </>}
  </div>;
}, (before, after) => !before.foreground && !after.foreground && before.session === after.session);
