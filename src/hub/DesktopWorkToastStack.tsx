import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { initializeHubLanguage, useHubTranslation } from './i18n';
import { runModeLabel } from './runModeLabel';
import { StatusMarker } from './Sidebar';
import { toastKey, toastState, toastWindow, type DesktopToast, type DesktopToastState } from './desktopWorkToasts';
import { projectResultText } from './projectManagementResults';
import './desktopWorkToasts.css';

// 카드 높이입니다. 값을 늘리면 카드가 높아지고, 줄이면 더 많은 카드가 화면에 들어갑니다.
const cardHeight = 90;
// 카드 간격입니다. 값을 늘리면 카드가 멀어지고, 줄이면 더 촘촘하게 쌓입니다.
const gap = 8;
// 카드 모서리 반경입니다. 값을 늘리면 모서리가 둥글어지고, 줄이면 각이 뚜렷해집니다.
const radius = 6;

const empty: DesktopToastState = {
  theme: 'light', language: 'en', cards: [], generation: 0, copyRevision: false, activateHub: true,
};
const stackStyle = { '--toast-height': cardHeight + 'px', '--toast-radius': radius + 'px' } as CSSProperties;
const viewport = () => ({ height: innerHeight, scale: devicePixelRatio });

function visibleCards(previous: DesktopToast[], cards: readonly DesktopToast[], capacity: number) {
  const retained = previous.slice(0, capacity);
  return retained.some(card => !cards.includes(card)) ? retained : cards.slice(0, capacity);
}

function reportClientFailure(failure: 'listen' | 'ready' | 'region' | 'clipboard' | 'activate') {
  void invoke('desktop_work_toasts_client_failure', { failure }).catch(() => {
    console.warn('Could not report Work popup failure', failure);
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
        void invoke('desktop_work_toasts_region', { regions, generation }).then(() => {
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

export function DesktopWorkToastStack() {
  const [state, setState] = useState(empty);

  useEffect(() => {
    let active = true;
    const listening = listen<DesktopToastState>(toastState, ({ payload }) => {
      if (!active) return;
      initializeHubLanguage(payload.language);
      setState(current => {
        if (payload.generation < current.generation) return current;
        if (payload.generation !== current.generation) return payload;
        // Keep the same objects for surviving cards across serialized snapshots.
        const existing = new Map(current.cards.map(card => [toastKey(card), card]));
        return { ...payload, cards: payload.cards.map(card => existing.get(toastKey(card)) ?? card) };
      });
    }, { target: { kind: 'WebviewWindow', label: toastWindow } });
    void listening.then(() => {
      if (active) void invoke('desktop_work_toasts_ready').catch(() => reportClientFailure('ready'));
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
  const [shown, setShown] = useState<DesktopToast[]>([]);
  const host = useRef<HTMLDivElement>(null);
  const { t } = useHubTranslation();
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

  async function activate(card: DesktopToast) {
    if ('projectNotice' in card) {
      await invoke('desktop_work_toasts_activate', {
        projectNotice: card.projectNotice, generation: state.generation, activateHub: false,
      }).catch(() => reportClientFailure('activate'));
      return;
    }
    const { tabId, workId, revision } = card;
    if (state.copyRevision && revision) {
      await writeText(revision).catch(() => reportClientFailure('clipboard'));
    }
    await invoke('desktop_work_toasts_activate', {
      tabId, workId, generation: state.generation, activateHub: state.activateHub,
    }).catch(() => reportClientFailure('activate'));
  }

  return <div ref={host} className="hub work-toast-stack" data-theme={state.theme} style={stackStyle}>
    {shown.map((card, index) => {
      const dismissing = !state.cards.includes(card);
      const project = 'projectNotice' in card ? card.detail : undefined;
      const marker = !project ? 'idle' : project.outcome === 'unverified' ? 'unknown'
        : ['required', 'partial'].includes(project.outcome) ? 'attention' : 'failed';
      const heading = 'projectNotice' in card ? 'project.title'
        : card.runMode === 'task-run' ? 'notificationSounds.taskPublished' : 'notificationSounds.workCompleted';
      return <div className="work-toast-slot" key={toastKey(card)} style={{ bottom: index * (cardHeight + gap) }}>
        <button type="button" className={'work-toast-card' + (dismissing ? ' dismissing' : '')}
          disabled={dismissing} onClick={() => { void activate(card); }}
          onAnimationEnd={() => {
            if (dismissing) setShown(current => visibleCards(current.filter(item => item !== card), state.cards, capacity));
          }}>
          <span className="work-toast-heading">
            <span aria-hidden="true"><StatusMarker state={marker} /></span>
            <span>{t(heading)}</span>
            <time dateTime={new Date(card.completedAt).toISOString()}>{time.format(card.completedAt)}</time>
          </span>
          {project && <strong className="work-toast-name">{projectResultText(project.effect, project.project, project.outcome)}</strong>}
          {'tabId' in card && <><strong className="work-toast-name" title={card.tabName}>{card.tabName}</strong>
          <span className="work-toast-context" title={[runModeLabel(card.runMode), card.project].filter(Boolean).join(' · ')}>
            {runModeLabel(card.runMode)}{card.project ? ' · ' + card.project : ''}
          </span></>}
        </button>
      </div>;
    })}
  </div>;
}
