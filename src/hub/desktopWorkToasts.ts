import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { WorkCompletion } from './HubWorkNotifications';
import type { RunnerSessions } from './RunnerSessions';
import type { RunnerView } from './model';
import type { HubPreferences } from './preferences';

export const toastWindow = 'work-completion-toasts';
export const toastReady = 'desktop-work-toasts-ready';
export const toastState = 'desktop-work-toasts-state';
export const toastClicked = 'desktop-work-toast-clicked';
export const desktopDisplaysChanged = 'desktop-work-displays-changed';
export type DesktopDisplay = { number: number; primary: boolean };

export type ToastIdentity = Pick<WorkCompletion, 'tabId' | 'workId'>;
type ToastClick = ToastIdentity & { activateHub: boolean };
export const toastKey = ({ tabId, workId }: ToastIdentity) => JSON.stringify([tabId, workId]);

export type DesktopToastState = {
  theme: 'light' | 'black';
  language: 'en' | 'ko';
  generation: number;
  copyRevision: boolean;
  activateHub: boolean;
  cards: readonly WorkCompletion[];
};

export function desktopWorkToastsAvailable() {
  return isTauri() && navigator.userAgent.includes('Windows');
}

export function useDesktopWorkToasts(sessions: Pick<RunnerSessions, 'get'>,
  runners: readonly RunnerView[], theme: DesktopToastState['theme'], language: DesktopToastState['language'],
  select: (id: string) => void, preferences: HubPreferences) {
  const [cards, setCards] = useState<WorkCompletion[]>([]);
  const [listening, setListening] = useState(false);
  const [ready, setReady] = useState(false);
  const opening = useRef(false);
  const [settings, setSettings] = useState(() => ({
    enabled: preferences.desktopWorkPopups, display: preferences.desktopWorkDisplay, generation: 0,
  }));
  const [clickSettings, setClickSettings] = useState(() => ({
    copyRevision: preferences.desktopWorkCopyRevision, activateHub: preferences.desktopWorkActivateHub,
  }));
  const applied = useRef<Promise<boolean>>();

  useEffect(() => {
    if (!desktopWorkToastsAvailable()) return;
    let active = true;
    const main = { target: { kind: 'WebviewWindow', label: 'main' } } as const;
    const listeners = [
      listen(toastReady, () => { if (active) setReady(true); }, main),
      listen<ToastClick>(toastClicked, ({ payload }) => {
        if (!active) return;
        if (payload.activateHub && sessions.get(payload.tabId)) select(payload.tabId);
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
    if (!desktopWorkToastsAvailable()) return;
    applied.current = invoke('desktop_work_toasts_settings', { settings }).then(() => true, () => false);
  }, [settings]);

  useEffect(() => {
    let active = true;
    void applied.current?.then(configured => {
      if (!active || !configured) return;
      if (ready) {
        const state: DesktopToastState = { theme, language, cards, generation: settings.generation, ...clickSettings };
        void emitTo({ kind: 'WebviewWindow', label: toastWindow }, toastState, state).catch(() => {});
      } else if (listening && settings.enabled && cards.length && !opening.current) {
        opening.current = true;
        void invoke('desktop_work_toasts_open').catch(() => { opening.current = false; });
      }
    });
    return () => { active = false; };
  }, [cards, theme, language, listening, ready, settings, clickSettings]);

  const show = useCallback((work: WorkCompletion) => {
    if (desktopWorkToastsAvailable() && preferences.desktopWorkPopups) setCards(current => [...current, work]);
  }, [preferences]);
  return {
    show, settings: { ...settings, ...clickSettings },
    setCopyRevision(copyRevision: boolean) {
      preferences.update({ desktopWorkCopyRevision: copyRevision });
      setClickSettings(current => ({ ...current, copyRevision }));
    },
    setActivateHub(activateHub: boolean) {
      preferences.update({ desktopWorkActivateHub: activateHub });
      setClickSettings(current => ({ ...current, activateHub }));
    },
    setEnabled(enabled: boolean) {
      if (enabled === preferences.desktopWorkPopups) return;
      preferences.update({ desktopWorkPopups: enabled });
      if (!enabled) setCards([]);
      setSettings(current => ({
        ...current, enabled: preferences.desktopWorkPopups, generation: current.generation + (enabled ? 0 : 1),
      }));
    },
    setDisplay(display: number | null) {
      preferences.update({ desktopWorkDisplay: display });
      setSettings(current => ({ ...current, display: preferences.desktopWorkDisplay }));
    },
  };
}
