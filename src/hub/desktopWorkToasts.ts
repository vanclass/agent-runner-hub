import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { WorkCompletion } from './HubWorkNotifications';
import type { RunnerSessions } from './RunnerSessions';
import type { RunnerView } from './model';

export const toastWindow = 'work-completion-toasts';
export const toastReady = 'desktop-work-toasts-ready';
export const toastState = 'desktop-work-toasts-state';
export const toastClicked = 'desktop-work-toast-clicked';

export type ToastIdentity = Pick<WorkCompletion, 'tabId' | 'workId'>;
export const toastKey = ({ tabId, workId }: ToastIdentity) => JSON.stringify([tabId, workId]);

export type DesktopToastState = {
  theme: 'light' | 'black';
  language: 'en' | 'ko';
  cards: readonly WorkCompletion[];
};

function available() {
  return isTauri() && navigator.userAgent.includes('Windows');
}

export function useDesktopWorkToasts(sessions: Pick<RunnerSessions, 'get'>,
  runners: readonly RunnerView[], theme: DesktopToastState['theme'], language: DesktopToastState['language'],
  select: (id: string) => void) {
  const [cards, setCards] = useState<WorkCompletion[]>([]);
  const [listening, setListening] = useState(false);
  const [ready, setReady] = useState(false);
  const opening = useRef(false);

  useEffect(() => {
    if (!available()) return;
    let active = true;
    const main = { target: { kind: 'WebviewWindow', label: 'main' } } as const;
    const listeners = [
      listen(toastReady, () => { if (active) setReady(true); }, main),
      listen<ToastIdentity>(toastClicked, ({ payload }) => {
        if (!active || !sessions.get(payload.tabId)) return;
        select(payload.tabId);
        setCards(current => current.filter(card => toastKey(card) !== toastKey(payload)));
      }, main),
    ];
    void Promise.all(listeners).then(() => { if (active) setListening(true); }).catch(() => {});
    return () => {
      active = false;
      for (const listener of listeners) void listener.then(stop => stop()).catch(() => {});
    };
  }, [sessions, select]);

  useEffect(() => {
    const open = new Set(runners.map(runner => runner.id));
    setCards(current => current.every(card => open.has(card.tabId)) ? current
      : current.filter(card => open.has(card.tabId)));
  }, [runners]);

  useEffect(() => {
    if (ready) {
      const state: DesktopToastState = { theme, language, cards };
      void emitTo({ kind: 'WebviewWindow', label: toastWindow }, toastState, state).catch(() => {});
    } else if (listening && cards.length && !opening.current) {
      opening.current = true;
      void invoke('desktop_work_toasts_open').catch(() => { opening.current = false; });
    }
  }, [cards, theme, language, listening, ready]);

  return useCallback((work: WorkCompletion) => {
    if (available()) setCards(current => [...current, work]);
  }, []);
}
