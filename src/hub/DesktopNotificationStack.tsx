import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { initializeHubLanguage, t } from './i18n';
import { StatusMarker } from './RunnerTabAppearance';
import { toastState, toastWindow, type DesktopNotificationCard, type DesktopToastState } from './desktopNotifications';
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

  function click(id: string) {
    void invoke('desktop_notifications_click', { id, generation: state.generation })
      .catch(() => reportClientFailure('click'));
  }

  return <div ref={host} className="hub work-toast-stack" data-theme={state.theme} style={stackStyle}>
    {shown.map((card, index) => {
      const dismissing = !state.cards.some(item => item.id === card.id);
      const processing = processingId === card.id;
      const unavailable = Boolean(state.action) && !processing;
      const presentation = processing ? ' processing' : unavailable ? ' unavailable' : '';
      return <div className="work-toast-slot" key={card.id} style={{ bottom: index * (cardHeight + gap) }}>
        <button type="button" data-card={card.id} className={'work-toast-card' + presentation + (dismissing ? ' dismissing' : '')}
          disabled={dismissing || Boolean(state.action)} onClick={() => click(card.id)}
          onAnimationEnd={event => {
            if (dismissing && event.target === event.currentTarget) {
              setShown(current => visibleCards(current.filter(item => item.id !== card.id), state.cards, capacity, processingId));
            }
          }}>
          <span className="work-toast-heading">
            <span aria-hidden="true">{processing ? <span className="work-toast-spinner" /> : <StatusMarker state={card.marker} />}</span>
            <span>{card.heading}</span>
            {processing ? <span className="work-toast-processing-label">{t('desktopNotifications.processing')}</span>
              : <time dateTime={new Date(card.completedAt).toISOString()}>{time.format(card.completedAt)}</time>}
          </span>
          <strong className="work-toast-name" title={card.titleTooltip}>{card.title}</strong>
          {card.context && <span className="work-toast-context" title={card.context}>{card.context}</span>}
        </button>
      </div>;
    })}
  </div>;
}
