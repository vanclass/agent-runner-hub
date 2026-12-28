import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { HubLog, formatHubRecord, formatHubTimestamp } from './HubLog';
import { useHubTranslation } from './i18n';
import { bindLogTextDrag } from './logTextDrag';
import './hubLog.css';

export function HubLogView({ log, bookmark }: { log: HubLog; bookmark?: ReactNode }) {
  const { t } = useHubTranslation();
  useSyncExternalStore(log.subscribe, log.getSnapshot);
  const records = log.history;
  const [first, setFirst] = useState<number | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const hasBookmark = Boolean(bookmark);
  useLayoutEffect(() => {
    if (!hasBookmark) return;
    const records = viewport.current!;
    const overlay = records.parentElement!;
    const updateInset = () => {
      overlay.style.setProperty('--log-scrollbar-width', `${records.offsetWidth - records.clientWidth}px`);
    };
    const observer = new ResizeObserver(updateInset);
    observer.observe(records);
    updateInset();
    return () => {
      observer.disconnect();
      overlay.style.removeProperty('--log-scrollbar-width');
    };
  }, [hasBookmark]);
  useLayoutEffect(() => {
    const node = viewport.current!;
    return bindLogTextDrag(node, event => {
      const selection = window.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return;
      const range = selection.getRangeAt(0);
      if (!node.contains(range.commonAncestorContainer)) return;
      const hit = Array.from(range.getClientRects()).some(rect =>
        event.clientX >= rect.left && event.clientX < rect.right
        && event.clientY >= rect.top && event.clientY < rect.bottom);
      if (hit) return { text: selection.toString() };
    });
  }, []);
  const following = useRef(true);
  const anchor = useRef<{ sequence: string; offset: number } | null>(null);
  const restoredTop = useRef<number | null>(null);
  const expanding = useRef(false);
  const visible = first === null ? records.slice(-200) : records.filter(record => record.sequence >= first);
  useLayoutEffect(() => {
    if (first === null && visible.length) setFirst(visible[0].sequence);
    const node = viewport.current;
    if (!node) return;
    const previousTop = node.scrollTop;
    if (following.current) node.scrollTop = node.scrollHeight;
    else if (anchor.current) {
      const row = node.querySelector<HTMLElement>(`[data-sequence="${anchor.current.sequence}"]`);
      if (row) node.scrollTop += row.getBoundingClientRect().top - node.getBoundingClientRect().top - anchor.current.offset;
    }
    if (node.scrollTop !== previousTop) restoredTop.current = node.scrollTop;
    expanding.current = false;
  });
  return <section className="runner-terminal hub-log" aria-label={t('hubLog.label')}>
    {log.loading && <p role="status">{t('hubLog.loading')}</p>}
    {log.issue && <p role="alert">{log.rejection?.code === log.issue
      ? t('hubLog.requestRejected', { operation: log.rejection.operation, code: log.issue })
      : ['HUB_LOG_UNCONFIRMED', 'HUB_LOG_WORKER_FAILED'].includes(log.issue)
      ? t('hubLog.unconfirmed', { code: log.issue })
      : t('hubLog.storageFailed', { code: log.issue })}</p>}
    <div className="hub-log-viewport">
      <div className="hub-log-records" tabIndex={0} ref={viewport} onScroll={() => {
        const node = viewport.current!;
        if (restoredTop.current !== null) {
          const restored = Math.abs(node.scrollTop - restoredTop.current) < 0.5;
          restoredTop.current = null;
          if (restored) return;
        }
        following.current = node.scrollHeight - node.scrollTop - node.clientHeight <= 2;
        const row = [...node.querySelectorAll<HTMLElement>('[data-sequence]')]
          .find(item => item.getBoundingClientRect().bottom > node.getBoundingClientRect().top);
        anchor.current = row ? { sequence: row.dataset.sequence!, offset: row.getBoundingClientRect().top - node.getBoundingClientRect().top } : null;
        if (node.scrollTop <= 0 && !following.current && !expanding.current) {
          const index = records.findIndex(record => record.sequence === visible[0]?.sequence);
          if (index > 0) {
            expanding.current = true;
            setFirst(records[Math.max(0, index - 200)].sequence);
          }
        }
      }}>
        {visible.map(record => {
          const presentation = formatHubRecord(record);
          return <div className="hub-log-row" key={record.sequence} data-sequence={record.sequence}>
            <time className="hub-log-time">{formatHubTimestamp(record.timestamp)}</time>
            <span className="hub-log-category">{presentation.category}</span>
            <span className={`hub-log-message ${presentation.tone}`}>{presentation.message}</span>
          </div>;
        })}
        {!log.loading && !records.length && <p>{t('hubLog.empty')}</p>}
      </div>
      {bookmark}
    </div>
  </section>;
}
