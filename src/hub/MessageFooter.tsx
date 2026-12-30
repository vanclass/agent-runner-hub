import { useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AgentReferenceScope } from './AgentReferenceView';
import { OutputImages } from './RunnerImagePreviews';
import { t, type MessageKey } from './i18n';
import { exportMessage, type Format, type Message } from './messageExport';
import './messageFooter.css';

// 복사 확인 표시 시간입니다. 높이면 더 오래 보이고 낮추면 더 빨리 사라집니다.
const checkDuration = 1600;
// 저장 결과와 오류 안내 시간입니다. 높이면 오래 남고 낮추면 빠르게 사라집니다.
const noticeDuration = 5000;

const paths = {
  copy: 'M8 8h12v13H8z M15 5V3H3v13h2',
  check: 'M4 12l5 5L20 6',
  save: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  md: 'M5 3h9l5 5v13H5z M14 3v6h5 M8 17v-5l4 4 4-4v5',
  html: 'M5 3h9l5 5v13H5z M14 3v6h5 M10 12l-2 3 2 3m4-6 2 3-2 3',
  down: 'M5 9l7 7 7-7',
};

function icon(name: keyof typeof paths) {
  return <svg aria-hidden="true" width={name === 'down' ? 11 : 17} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

function SaveMenu({ trigger, close, select }: {
  trigger: HTMLButtonElement; close: () => void; select: (format: Format) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = menu.current!;
    const log = trigger.closest('.mixed-output')!;
    const controls = log.parentElement?.querySelector('.runner-log-actions');
    function position() {
      const anchor = trigger.getBoundingClientRect();
      const bounds = log.getBoundingClientRect();
      const bar = controls?.getBoundingClientRect();
      const top = Math.max(0, bounds.top) + 4;
      const bottom = Math.min(innerHeight, bounds.bottom, bar?.height ? bar.top : Infinity) - 4;
      const above = anchor.top - top - 4, below = bottom - anchor.bottom - 4;
      const up = below < panel.scrollHeight && above > below;
      panel.style.maxHeight = Math.max(0, up ? above : below) + 'px';
      panel.style.top = (up ? anchor.top - panel.offsetHeight - 4 : anchor.bottom + 4) + 'px';
      panel.style.left = Math.max(4, Math.min(anchor.left, innerWidth - panel.offsetWidth - 4)) + 'px';
    }
    function outside(event: Event) {
      if (!panel.contains(event.target as Node) && !trigger.contains(event.target as Node)) close();
    }
    position();
    panel.querySelector('button')!.focus({ preventScroll: true });
    const observer = new ResizeObserver(position);
    observer.observe(log);
    if (controls) observer.observe(controls);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    log.addEventListener('scroll', close);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      log.removeEventListener('scroll', close);
      window.removeEventListener('resize', position);
      observer.disconnect();
    };
  }, [trigger, close]);
  return createPortal(<div ref={menu} className="message-save-menu" role="menu" aria-label={t('messageExport.save')}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        trigger.focus({ preventScroll: true });
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const buttons = menu.current!.querySelectorAll('button');
        buttons[Number(document.activeElement === buttons[0])].focus();
      }
    }}>
    {(['md', 'html'] as const).map(format =>
      <button key={format} type="button" role="menuitem" onClick={() => {
        trigger.focus({ preventScroll: true });
        select(format);
      }}>
        {icon(format)}<span>{format === 'md' ? t('messageExport.markdown') : t('messageExport.html')}
          <small>{format === 'md' ? t('messageExport.markdownHint') : t('messageExport.htmlHint')}</small>
        </span>
      </button>)}
  </div>, trigger.closest('.hub') ?? document.body);
}

export function MessageFooter({ message }: { message: Message }) {
  const reader = useContext(AgentReferenceScope);
  const images = useContext(OutputImages);
  const [trigger, setTrigger] = useState<HTMLButtonElement>();
  const close = useCallback(() => setTrigger(undefined), []);
  const [feedback, setFeedback] = useState<MessageKey | 'check'>();
  const active = useRef<AbortController>();
  const timer = useRef<number>();
  useLayoutEffect(() => {
    return () => {
      setTrigger(undefined);
      setFeedback(undefined);
      active.current?.abort();
      active.current = undefined;
      clearTimeout(timer.current);
    };
  }, [reader, message.source, message.images, message.blockOrdinaryImages, message.protectedImages]);

  async function run(format: Format) {
    setTrigger(undefined);
    if (active.current) return;
    clearTimeout(timer.current);
    const operation = active.current = new AbortController();
    const copying = format === 'copy';
    setFeedback(copying ? 'messageExport.copying' : 'messageExport.saving');
    let result: typeof feedback;
    try {
      const outcome = await exportMessage(message, format, images, operation.signal);
      if (outcome === 'raw') result = copying ? 'messageExport.rawCopy' : 'messageExport.rawSave';
      if (outcome === 'partial') result = copying ? 'messageExport.copyPartial' : 'messageExport.savePartial';
      if (outcome === 'done') result = copying ? 'check' : 'messageExport.saved';
    } catch (reason) {
      result = !copying ? 'messageExport.saveError'
        : reason === 'text-only' ? 'messageExport.textOnly' : 'messageExport.copyError';
    } finally {
      if (active.current === operation) {
        active.current = undefined;
        setFeedback(result);
        if (result) timer.current = window.setTimeout(() => setFeedback(undefined),
          result === 'check' ? checkDuration : noticeDuration);
      }
    }
  }
  const busy = feedback === 'messageExport.copying' || feedback === 'messageExport.saving';
  return <footer className="message-footer" onPointerDown={e => e.stopPropagation()}
    onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
    <button type="button" title={t('messageExport.copy')} aria-label={t('messageExport.copy')}
      aria-disabled={busy} onClick={() => void run('copy')}>
      {icon(feedback === 'check' ? 'check' : 'copy')}
    </button>
    <button type="button" title={t('messageExport.save')} aria-label={t('messageExport.save')}
      aria-disabled={busy} aria-haspopup="menu" aria-expanded={!!trigger}
      onClick={e => { if (!busy) setTrigger(trigger ? undefined : e.currentTarget); }}>
      {icon('save')}{icon('down')}
    </button>
    {feedback && feedback !== 'check' && <span role="status">{t(feedback)}</span>}
    {trigger && <SaveMenu trigger={trigger} close={close} select={run} />}
  </footer>;
}
