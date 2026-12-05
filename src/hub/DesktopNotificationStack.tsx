import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { initializeHubLanguage } from './i18n';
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
  theme: 'light', language: 'en', cards: [], generation: 0,
};
const stackStyle = { '--toast-height': cardHeight + 'px', '--toast-radius': radius + 'px' } as CSSProperties;
const viewport = () => ({ height: innerHeight, scale: devicePixelRatio });

function visibleCards(previous: DesktopNotificationCard[], cards: readonly DesktopNotificationCard[], capacity: number) {
  const active = new Map(cards.map(card => [card.id, card]));
  const retained = previous.slice(0, capacity);
  return retained.some(card => !active.has(card.id))
    ? retained.map(card => active.get(card.id) ?? card) : cards.slice(0, capacity);
}

function reportClientFailure(failure: 'listen' | 'ready' | 'region' | 'click') {
  void invoke('desktop_notifications_client_failure', { failure }).catch(() => {
    console.warn('Could not report notification popup failure', failure);
  });
}

function useCardRegions(host: React.RefObject<HTMLElement>, generation: number) {
  // Sync native hit coverage only when the visible card bounds change, including during animations.
  const last = useRef('');
  const dispatchFailed = useRef(false);
  useLayoutEffect(() => {
    const element = host.current!;
    let frame = 0;
    function update() {
      const scale = devicePixelRatio;
      const regions = Array.from(element.querySelectorAll('button'), button => {
        const { left, top, right, bottom } = button.getBoundingClientRect();
        return { left: Math.round(left * scale), top: Math.round(top * scale),
          right: Math.round(right * scale), bottom: Math.round(bottom * scale),
          radius: Math.round(radius * scale) };
      });
      const next = JSON.stringify(regions);
      if (next !== last.current) {
        last.current = next;
        void invoke('desktop_notifications_region', { regions, generation }).then(() => {
          dispatchFailed.current = false;
        }, () => {
          if (!dispatchFailed.current) reportClientFailure('region');
          dispatchFailed.current = true;
        });
      }
      if (element.getAnimations({ subtree: true }).some(animation => animation.pending || animation.playState === 'running')) {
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
    setShown(current => visibleCards(current, state.cards, capacity));
  }, [state.cards, capacity]);
  useCardRegions(host, state.generation);

  function click(id: string) {
    void invoke('desktop_notifications_click', { id, generation: state.generation })
      .catch(() => reportClientFailure('click'));
  }

  return <div ref={host} className="hub work-toast-stack" data-theme={state.theme} style={stackStyle}>
    {shown.map((card, index) => {
      const dismissing = !state.cards.some(item => item.id === card.id);
      return <div className="work-toast-slot" key={card.id} style={{ bottom: index * (cardHeight + gap) }}>
        <button type="button" className={'work-toast-card' + (dismissing ? ' dismissing' : '')}
          disabled={dismissing} onClick={() => click(card.id)}
          onAnimationEnd={() => {
            if (dismissing) setShown(current => visibleCards(current.filter(item => item.id !== card.id), state.cards, capacity));
          }}>
          <span className="work-toast-heading">
            <span aria-hidden="true"><StatusMarker state={card.marker} /></span>
            <span>{card.heading}</span>
            <time dateTime={new Date(card.completedAt).toISOString()}>{time.format(card.completedAt)}</time>
          </span>
          <strong className="work-toast-name" title={card.titleTooltip}>{card.title}</strong>
          {card.context && <span className="work-toast-context" title={card.context}>{card.context}</span>}
        </button>
      </div>;
    })}
  </div>;
}
