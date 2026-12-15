import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { initializeHubLanguage, msg, t, tr } from './i18n';
import { StatusMarker } from './RunnerTabAppearance';
import { toastState, toastWindow, type DesktopNotificationCard, type DesktopToastState,
  type ToastClickIntent } from './desktopNotifications';
import './desktopNotifications.css';

// 카드 높이입니다. 값을 늘리면 카드가 높아지고, 줄이면 더 많은 카드가 화면에 들어갑니다.
const cardHeight = 90;
// 카드 간격입니다. 값을 늘리면 카드가 멀어지고, 줄이면 더 촘촘하게 쌓입니다.
const gap = 8;
// 카드 모서리 반경입니다. 값을 늘리면 모서리가 둥글어지고, 줄이면 각이 뚜렷해집니다.
const radius = 6;

const empty: DesktopToastState = {
  theme: 'light', language: 'en', cards: [], generation: 0, action: null,
};
const stackStyle = { '--toast-height': cardHeight + 'px', '--toast-radius': radius + 'px' } as CSSProperties;
const viewport = () => ({ height: innerHeight, scale: devicePixelRatio });
const outcomeReasons = {
  browserDeparted: msg('desktopNotifications.browserDeparted'),
  checkConversation: msg('desktopNotifications.checkConversation'),
  existingDraft: msg('desktopNotifications.existingDraft'),
  browserFailed: msg('desktopNotifications.browserFailed'),
  clipboardFailed: msg('desktopNotifications.clipboardFailed'),
  activationFailed: msg('desktopNotifications.activationFailed'),
  projectFailed: msg('desktopNotifications.projectFailed'),
  archiveFailed: msg('desktopNotifications.archiveFailed'),
  unexpectedFailure: msg('desktopNotifications.unexpectedFailure'),
};

function visibleCards(previous: DesktopNotificationCard[], cards: readonly DesktopNotificationCard[], capacity: number,
  processingId?: string | null) {
  const byId = new Map(cards.map(card => [card.id, card]));
  const retained = previous.slice(0, capacity);
  const visible = retained.some(card => !byId.has(card.id))
    ? retained.map(card => byId.get(card.id) ?? card) : cards.slice(0, capacity);
  const processing = processingId ? byId.get(processingId) : undefined;
  if (processing && visible.length && !visible.includes(processing)) {
    // Keep the active card visible if changing displays reduces the available slots.
    return [...visible.slice(0, -1), processing];
  }
  return visible;
}

function reportClientFailure(failure: 'listen' | 'ready' | 'region' | 'click') {
  void invoke('desktop_notifications_client_failure', { failure }).catch(() => {
    console.warn('Could not report notification popup failure', failure);
  });
}

function useCardRegions(host: React.RefObject<HTMLElement>, generation: number) {
  // Sync native hit coverage only when the visible card bounds change, including during animations.
  const last = useRef('');
  const known = useRef(new Set<string>());
  const dispatchFailed = useRef(false);
  useLayoutEffect(() => {
    const element = host.current!;
    let frame = 0;
    function update() {
      const scale = devicePixelRatio;
      const buttons = Array.from(element.querySelectorAll('button'));
      // A newly shown card asks the native window to retake topmost order once, not on animation frames.
      const ids = buttons.map(button => button.dataset.card ?? '');
      const entered = ids.some(id => !known.current.has(id));
      known.current = new Set(ids);
      const regions = buttons.map(button => {
        const { left, top, right, bottom } = button.getBoundingClientRect();
        return { left: Math.round(left * scale), top: Math.round(top * scale),
          right: Math.round(right * scale), bottom: Math.round(bottom * scale),
          radius: Math.round(radius * scale) };
      });
      const next = JSON.stringify(regions);
      if (next !== last.current || entered) {
        last.current = next;
        void invoke('desktop_notifications_region', { regions, generation, entered }).then(() => {
          dispatchFailed.current = false;
        }, () => {
          if (!dispatchFailed.current) reportClientFailure('region');
          dispatchFailed.current = true;
        });
      }
      const animatedBounds = element.querySelectorAll('.work-toast-slot, .work-toast-card');
      if (Array.from(animatedBounds).some(item => item.getAnimations()
        .some(animation => animation.pending || animation.playState === 'running'))) {
        frame = requestAnimationFrame(update);
      }
    }
    update();
    return () => cancelAnimationFrame(frame);
  });
}

export function DesktopNotificationStack() {
  const [state, setState] = useState(empty);

  useEffect(() => {
    let active = true;
    const listening = listen<DesktopToastState>(toastState, ({ payload }) => {
      if (!active) return;
      initializeHubLanguage(payload.language);
      setState(current => payload.generation < current.generation ? current : payload);
    }, { target: { kind: 'WebviewWindow', label: toastWindow } });
    void listening.then(() => {
      if (active) void invoke('desktop_notifications_ready').catch(() => reportClientFailure('ready'));
    }, () => {
      if (active) reportClientFailure('listen');
    });
    return () => {
      active = false;
      void listening.then(stop => stop()).catch(() => {});
    };
  }, []);

  return <ToastCards key={state.generation} state={state} />;
}

function OutcomeMarker({ outcome }: { outcome: 'interrupted' | 'failed' }) {
  return <svg className="work-toast-outcome-marker" width="16" height="16" viewBox="0 0 16 16"
    fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    {outcome === 'interrupted' ? <path d="M2.5 2.5v4h4m-4 0A5.5 5.5 0 1 1 4 12" />
      : <><path d="M7.1 2.8a1 1 0 0 1 1.8 0l5.3 9.2a1 1 0 0 1-.9 1.5H2.7a1 1 0 0 1-.9-1.5z" />
        <path d="M8 6v3m0 2.2v.1" /></>}
  </svg>;
}

function ToastCards({ state }: { state: DesktopToastState }) {
  const [{ height, scale }, setViewport] = useState(viewport);
  const [shown, setShown] = useState<DesktopNotificationCard[]>([]);
  const host = useRef<HTMLDivElement>(null);
  const capacity = Math.max(0, Math.floor((height + gap) / (cardHeight + gap)));
  const processingId = state.action?.cardId;
  const time = new Intl.DateTimeFormat(state.language, { hour: 'numeric', minute: '2-digit' });

  useEffect(() => {
    const resolution = matchMedia(`(resolution: ${scale}dppx)`);
    const resize = () => setViewport(viewport());
    window.addEventListener('resize', resize);
    resolution.addEventListener('change', resize);
    return () => {
      window.removeEventListener('resize', resize);
      resolution.removeEventListener('change', resize);
    };
  }, [scale]);

  useLayoutEffect(() => {
    setShown(current => visibleCards(current, state.cards, capacity, processingId));
  }, [state.cards, capacity, processingId]);
  useCardRegions(host, state.generation);

  function click(id: string, intent: ToastClickIntent) {
    void invoke('desktop_notifications_click', { id, generation: state.generation, intent })
      .catch(() => reportClientFailure('click'));
  }

  return <div ref={host} className="hub work-toast-stack" data-theme={state.theme} style={stackStyle}
    onMouseDownCapture={event => { if (event.button === 1) event.preventDefault(); }}>
    {shown.map((card, index) => {
      const dismissing = !state.cards.some(item => item.id === card.id);
      const processing = processingId === card.id;
      const waiting = card.waiting;
      const result = processing || waiting ? undefined : card.result;
      const tooltip = waiting ? t('desktopNotifications.cancelHint')
        : result && [tr(outcomeReasons[result.reason]), t('desktopNotifications.retryHint'),
          t('desktopNotifications.dismissHint')].join('\n');
      const presentation = processing ? ' processing' : waiting ? ' waiting' : '';
      return <div className="work-toast-slot" key={card.id} style={{ bottom: index * (cardHeight + gap) }}>
        <button type="button" data-card={card.id} className={'work-toast-card' + presentation + (dismissing ? ' dismissing' : '')}
          data-outcome={result?.outcome} title={tooltip} disabled={dismissing || processing}
          onClick={() => { if (!waiting) click(card.id, 'execute'); }}
          onAuxClick={event => {
            if (event.button !== 1) return;
            event.preventDefault();
            if (!dismissing && !processing) click(card.id, 'dismiss');
          }}
          onAnimationEnd={event => {
            if (dismissing && event.target === event.currentTarget) {
              setShown(current => visibleCards(current.filter(item => item.id !== card.id), state.cards, capacity, processingId));
            }
          }}>
          <span className="work-toast-heading">
            <span aria-hidden="true">{processing ? <span className="work-toast-spinner" />
              : result ? <OutcomeMarker outcome={result.outcome} /> : <StatusMarker state={card.marker} />}</span>
            <span>{card.heading}</span>
            {processing ? <span className="work-toast-processing-label">{t('desktopNotifications.processing')}</span>
              : waiting ? <span className="work-toast-processing-label">{t('desktopNotifications.waiting', { position: waiting })}</span>
              : result ? <span className="work-toast-outcome-label">{result.outcome === 'interrupted'
                ? t('desktopNotifications.interrupted') : t('desktopNotifications.failed')}</span>
              : <time dateTime={new Date(card.completedAt).toISOString()}>{time.format(card.completedAt)}</time>}
          </span>
          <strong className="work-toast-name" title={tooltip ?? card.titleTooltip}>{card.title}</strong>
          {card.remaining ? <>
            <span className="work-toast-details" title={tooltip ?? card.titleTooltip}>
              <span className="work-toast-context">{card.context}</span>
              <span aria-hidden="true">·</span>
              <span className="work-toast-context">{card.remaining}</span>
            </span>
            <span className="work-toast-details" title={card.identity?.join(' · ')}>
              {card.identity?.map((part, index) => <span className="work-toast-context" key={index}>{part}</span>)}
            </span>
          </> : card.context && <span className="work-toast-context" title={tooltip ?? card.context}>{card.context}</span>}
        </button>
      </div>;
    })}
  </div>;
}
