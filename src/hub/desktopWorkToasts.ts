import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { WorkCompletion } from './HubWorkNotifications';
import type { RunnerSessions } from './RunnerSessions';
import type { RunnerView } from './model';
import type { HubPreferences } from './preferences';
import type { HubLog } from './HubLog';
import type { ProjectAttention } from './projectManagementResults';

export const toastWindow = 'work-completion-toasts';
export const toastReady = 'desktop-work-toasts-ready';
export const toastState = 'desktop-work-toasts-state';
export const toastClicked = 'desktop-work-toast-clicked';
export const desktopDisplaysChanged = 'desktop-work-displays-changed';
const toastFailure = 'desktop-work-toasts-failure';
const readyDeadlineMs = 15_000;
export type DesktopDisplay = { number: number; primary: boolean; name: string };
type PopupFailure = { operation: string; code: string; cause: string; display?: number; monitor?: string };

type WorkToastIdentity = Pick<WorkCompletion, 'tabId' | 'workId'>;
export type ProjectToast = { projectNotice: string; detail: ProjectAttention; completedAt: number };
export type DesktopToast = WorkCompletion | ProjectToast;
type ToastClick = (WorkToastIdentity & { activateHub: boolean }) | Pick<ProjectToast, 'projectNotice'>;
export const toastKey = (card: WorkToastIdentity | Pick<ProjectToast, 'projectNotice'>) =>
  'projectNotice' in card ? JSON.stringify(['project', card.projectNotice]) : JSON.stringify([card.tabId, card.workId]);

export type DesktopToastState = {
  theme: 'light' | 'black';
  language: 'en' | 'ko';
  generation: number;
  copyRevision: boolean;
  activateHub: boolean;
  cards: readonly DesktopToast[];
};

export function desktopWorkToastsAvailable() {
  return isTauri() && navigator.userAgent.includes('Windows');
}

export function useDesktopWorkToasts(sessions: Pick<RunnerSessions, 'get'>,
  runners: readonly RunnerView[], theme: DesktopToastState['theme'], language: DesktopToastState['language'],
  select: (id: string) => void, preferences: HubPreferences, log: HubLog) {
  const [cards, setCards] = useState<DesktopToast[]>([]);
  const [listening, setListening] = useState(false);
  const [ready, setReady] = useState(false);
  const [opened, setOpened] = useState(false);
  const opening = useRef(false);
  const readyTimer = useRef<number>();
  const [settings, setSettings] = useState(() => ({
    enabled: preferences.desktopWorkPopups, display: preferences.desktopWorkDisplay,
    displayName: preferences.desktopWorkDisplayName, generation: 0,
  }));
  const [clickSettings, setClickSettings] = useState(() => ({
    copyRevision: preferences.desktopWorkCopyRevision, activateHub: preferences.desktopWorkActivateHub,
  }));
  const applied = useRef<Promise<boolean>>();
  const context = useRef({ cards, settings });
  context.current = { cards, settings };
  const failures = useRef(new Map<string, string>());
  const report = useCallback((failure: PopupFailure, native = false) => {
    const { operation, code, cause, monitor } = failure;
    const { cards, settings } = context.current;
    const card = cards[0];
    const destination = ['Display', (native ? failure.display : settings.display) ?? 'primary',
      monitor ?? settings.displayName].filter(Boolean).join('/');
    const signature = JSON.stringify([code, cause, destination, settings.generation, card && toastKey(card)]);
    if (!native && failures.current.get(operation) === signature) return;
    if (!native) failures.current.set(operation, signature);
    void log.record({ component: 'system', operation: 'desktop-work-popup/' + operation,
      runner: card && 'tabId' in card ? card.tabId : '', target: destination, expected: 'confirmed-outcome', actual: cause, code,
      nextAction: operation.includes('display') ? 'inspect-windows-displays' : 'inspect-popup-delivery' });
  }, [log]);

  useEffect(() => {
    if (!desktopWorkToastsAvailable()) return;
    let active = true;
    const main = { target: { kind: 'WebviewWindow', label: 'main' } } as const;
    const listeners = [
      listen<PopupFailure>(toastFailure, ({ payload }) => { if (active) report(payload, true); }, main),
      listen(toastReady, () => {
        if (!active) return;
        clearTimeout(readyTimer.current);
        readyTimer.current = undefined;
        failures.current.delete('await-ready');
        setReady(true);
      }, main),
      listen<ToastClick>(toastClicked, ({ payload }) => {
        if (!active) return;
        if ('tabId' in payload && payload.activateHub && sessions.get(payload.tabId)) select(payload.tabId);
        setCards(current => current.filter(card => toastKey(card) !== toastKey(payload)));
      }, main),
    ];
    void Promise.all(listeners).then(() => {
      if (!active) return;
      failures.current.delete('bind-events');
      setListening(true);
    }, () => {
      if (active) report({ operation: 'bind-events', code: 'WORK_POPUP_LISTEN_FAILED', cause: 'Hub event registration rejected' });
    });
    return () => {
      active = false;
      clearTimeout(readyTimer.current);
      readyTimer.current = undefined;
      for (const listener of listeners) void listener.then(stop => stop()).catch(() => {});
    };
  }, [sessions, select, report]);

  useEffect(() => {
    const open = new Set(runners.map(runner => runner.id));
    setCards(current => {
      const retained = current.filter(card => 'projectNotice' in card || open.has(card.tabId));
      return retained.length === current.length ? current : retained;
    });
  }, [runners]);

  useEffect(() => {
    if (!listening) return;
    applied.current = invoke('desktop_work_toasts_settings', { settings }).then(() => {
      failures.current.delete('apply-settings');
      return true;
    }, () => {
      report({ operation: 'apply-settings', code: 'WORK_POPUP_SETTINGS_FAILED', cause: 'Native settings command rejected' });
      return false;
    });
  }, [settings, listening, report]);

  useEffect(() => {
    let active = true;
    void applied.current?.then(configured => {
      if (!active || !configured) return;
      if (ready && opened) {
        const state: DesktopToastState = { theme, language, cards, generation: settings.generation, ...clickSettings };
        void emitTo({ kind: 'WebviewWindow', label: toastWindow }, toastState, state).then(() => {
          failures.current.delete('send-cards');
        }, () => report({ operation: 'send-cards', code: 'WORK_POPUP_SEND_FAILED', cause: 'Toast state event rejected' }));
      } else if (settings.enabled && cards.length && !opening.current) {
        opening.current = true;
        readyTimer.current = window.setTimeout(() => {
          readyTimer.current = undefined;
          if (preferences.desktopWorkPopups && context.current.cards.length) report({
            operation: 'await-ready', code: 'WORK_POPUP_NOT_READY', cause: 'Toast renderer did not acknowledge readiness',
          });
        }, readyDeadlineMs);
        void invoke('desktop_work_toasts_open').then(() => {
          failures.current.delete('open-window');
          setOpened(true);
        }, () => {
          clearTimeout(readyTimer.current);
          readyTimer.current = undefined;
          opening.current = false;
          report({ operation: 'open-window', code: 'WORK_POPUP_OPEN_FAILED', cause: 'Native window creation command rejected' });
        });
      }
    });
    return () => { active = false; };
  }, [cards, theme, language, listening, opened, ready, settings, clickSettings, preferences, report]);

  const show = useCallback((work: DesktopToast) => {
    if (desktopWorkToastsAvailable() && preferences.desktopWorkPopups) setCards(current => [...current, work]);
  }, [preferences]);
  return {
    show, dismissProject: (identity: string) =>
      setCards(current => current.filter(card => !('projectNotice' in card) || card.projectNotice !== identity)),
    settings: { ...settings, ...clickSettings },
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
    setDisplay(display: DesktopDisplay | null) {
      preferences.update({ desktopWorkDisplay: display?.number ?? null, desktopWorkDisplayName: display?.name ?? null });
      setSettings(current => ({ ...current, display: preferences.desktopWorkDisplay,
        displayName: preferences.desktopWorkDisplayName }));
    },
  };
}
