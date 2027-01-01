import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RunnerReports } from './RunnerReports';
import { identity } from './issueReportTransport';
import { i18n, useHubTranslation } from './i18n';
import './reportControls.css';

type State = NonNullable<RunnerReports['state']>;
type Report = State['reports'][number] & { sequence: number };

export const ReportControls = memo(function ReportControls({ owner }: { owner: RunnerReports }) {
  useSyncExternalStore(owner.subscribe, owner.snapshot);
  const state = owner.state;
  if (!state) return null;
  let sequence = 0;
  const visible = state.reports.map(item => ({
    ...item, sequence: item.purpose === 'interim' ? ++sequence : 0,
  })).filter(item => !item.dismissed);
  return visible.length ? <ReportGroup key={state.page.issue_run_id}
    owner={owner} state={state} visible={visible} /> : null;
});

function ReportGroup({ owner, state, visible }: { owner: RunnerReports; state: State; visible: Report[] }) {
  const { t } = useHubTranslation();
  const rail = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [hiddenError, setHiddenError] = useState<string>();
  const issue = state.page.issue_run_id;
  const slots = Math.max(1, capacity);
  const limit = visible.length > slots ? slots - 1 : slots;
  const overflow = visible.slice(limit).reverse();
  const open = expanded && !!overflow.length;
  const heading = t('issueReports.more', { total: overflow.length });
  const remaining = overflow.filter(item => !item.copied).length;
  const summary = [heading, issue, remaining ? t('issueReports.remaining', { total: remaining })
    : t('issueReports.copied')].join(' · ');

  useLayoutEffect(() => {
    const column = rail.current!;
    const viewport = column.parentElement!;
    const actions = viewport.querySelector<HTMLElement>('.runner-log-actions')!;
    function measure() {
      const style = getComputedStyle(column);
      const gap = parseFloat(style.rowGap);
      const size = parseFloat(style.width);
      const box = viewport.getBoundingClientRect();
      const footer = actions.getBoundingClientRect();
      const height = Math.min(box.height, footer.height ? footer.top - box.top : box.height);
      column.style.setProperty('--report-height', height + 'px');
      column.style.setProperty('--viewport-width', box.width + 'px');
      const start = parseFloat(style.getPropertyValue('--bookmark-inset'))
        + (viewport.querySelector('.work-url-bookmark, .gallery-entry') ? parseFloat(style.getPropertyValue('--bookmark-size')) + gap : 0);
      const overhang = parseFloat(style.getPropertyValue('--badge-overhang'));
      // Only adjacent buttons need a gap. Reserve the last badge above page actions.
      setCapacity(Math.floor((height - start - overhang + gap) / (size + gap)));
    }
    const resize = new ResizeObserver(measure);
    resize.observe(viewport);
    resize.observe(actions);
    const changes = new MutationObserver(measure);
    changes.observe(viewport, { childList: true });
    measure();
    return () => { resize.disconnect(); changes.disconnect(); };
  }, []);

  function close() {
    setExpanded(false);
    more.current?.focus();
  }
  useLayoutEffect(() => {
    if (!open) {
      if (expanded) {
        setExpanded(false);
        rail.current?.querySelectorAll<HTMLButtonElement>('button.report-copy')[limit - 1]?.focus();
      }
      return;
    }
    panel.current?.querySelector('button')?.focus();
    function outside(event: Event) {
      if (!panel.current?.contains(event.target as Node) && !more.current?.contains(event.target as Node))
        setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open, expanded]);

  function render(item: Report, row: boolean) {
    const key = identity(item);
    const final = item.purpose === 'final';
    const name = final ? t('issueReports.final') : t('issueReports.interim', { sequence: item.sequence });
    const date = new Date(item.created_at);
    const time = isNaN(date.getTime()) ? item.created_at : date.toLocaleString(i18n.language);
    const pending = state.copying === key;
    const status = pending ? t('issueReports.copying') : t(item.copied ? 'issueReports.copied' : 'issueReports.uncopied');
    const latest = row && item === visible.at(-1) ? t('issueReports.latest') : '';
    const detail = [name, latest, time, issue, status].filter(Boolean).join(' · ');
    const label = [t('issueReports.copy'), detail, !state.canRead && t('issueReports.unavailable')].filter(Boolean).join(' · ');
    const dismiss = t('issueReports.dismiss') + ' · ' + detail;
    return <div key={key} className={row ? 'report-row' : 'report-slot'} data-final={final}>
      <button type="button" className="report-copy" title={label} aria-label={label}
        aria-busy={pending} aria-disabled={!state.canRead || !!state.copying}
        onClick={() => {
          if (!state.canRead || state.copying) return;
          setHiddenError(undefined);
          void owner.copy(item);
        }}>
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="8" y="8" width="13" height="14" rx="2" />
          <path d="M5 16H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1" />
          {item.copied && <path className="report-tick" d="m11 15 2.5 2.5 4.5-5"
            strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}
        </svg>
        {row ? <span>{name} {latest && <strong>{latest}</strong>}<small>{time} · {status}</small></span>
          : !final && <span className="report-badge">{item.sequence}</span>}
      </button>
      <button type="button" className="report-dismiss" aria-label={dismiss} title={dismiss}
        onClick={event => {
          const slot = event.currentTarget.parentElement!;
          const next = slot.nextElementSibling ?? slot.previousElementSibling;
          const fallback = rail.current?.parentElement?.querySelector<HTMLElement>('.work-url-bookmark, .gallery-entry, .work-pages button, .xterm-helper-textarea');
          (next?.querySelector<HTMLElement>('.report-copy') ?? more.current ?? fallback)?.focus();
          owner.dismiss(item);
        }}>×</button>
    </div>;
  }

  const failed = state.copyError && visible.find(item => identity(item) === state.failedCopy);
  const message = failed && hiddenError !== state.copyError
    ? [failed.sequence ? t('issueReports.interim', { sequence: failed.sequence }) : t('issueReports.final'),
      t('issueReports.failed'), state.copyError].join(' · ')
    : state.copying && visible.some(item => identity(item) === state.copying) ? t('issueReports.copying') : '';
  return <div ref={rail} className="report-rail" data-compact={capacity < 1}>
    {visible.slice(0, limit).map(item => render(item, false))}
    {!!overflow.length && <button type="button" className="report-more" ref={more}
      title={summary} aria-label={summary} aria-haspopup="dialog" aria-expanded={open}
      data-unread={remaining > 0} onClick={() => setExpanded(!open)}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <g transform={remaining ? undefined : 'translate(0 -5)'}>
          <circle cx="4" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="20" cy="12" r="2" />
        </g>
        {!remaining && <path className="report-tick" d="m7 16 3 3 7-7" stroke="currentColor"
          fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
      <span className="report-badge">{overflow.length}</span>
    </button>}
    {open && <div className="report-panel" ref={panel} role="dialog" aria-label={heading}>
      <header><span>{heading}<small>{issue}</small></span>
        <button type="button" aria-label={t('issueReports.close')} onClick={close}>×</button>
      </header>
      {message && <div role={failed ? 'alert' : 'status'}>{message}</div>}
      {overflow.map(item => render(item, true))}
    </div>}
    {!open && message && <div className="report-feedback" role={failed ? 'alert' : 'status'}>
      {failed && <button type="button" aria-label={t('issueReports.close')}
        onClick={() => setHiddenError(state.copyError)}>×</button>}
      {message}
    </div>}
  </div>;
}
