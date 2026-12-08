import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { SidebarActivity } from './model';
import type { HubPreferences } from './preferences';
import type { HubLog } from './HubLog';

export const toastWindow = 'desktop-notifications';
export const toastReady = 'desktop-notifications-ready';
export const toastState = 'desktop-notifications-state';
const toastClicked = 'desktop-notification-clicked';
export const desktopDisplaysChanged = 'desktop-notification-displays-changed';
const toastFailure = 'desktop-notifications-failure';
const readyDeadlineMs = 15_000;
export type DesktopDisplay = { number: number; primary: boolean; name: string };
type PopupFailure = { operation: string; code: string; cause: string; display?: number; monitor?: string };

type NotificationContent = {
  marker: SidebarActivity;
  heading: string;
  title: string;
  titleTooltip?: string;
  context?: string;
};

type RetainedOutcome = {
  outcome: 'interrupted' | 'failed';
  reason: 'browserDeparted' | 'checkConversation' | 'existingDraft' | 'browserFailed'
    | 'clipboardFailed' | 'activationFailed' | 'projectFailed' | 'archiveFailed' | 'unexpectedFailure';
};
export type PopupActionOutcome = { outcome: 'completed' } | RetainedOutcome;

export type DesktopNotificationCard = NotificationContent & { id: string; completedAt: number; result?: RetainedOutcome };

// Feature owners admit events and supply the descriptor. Only its card crosses the webview boundary.
export type DesktopNotification = {
  id: string;
  source: string;
  completedAt: number;
  runner?: string;
  content: () => NotificationContent;
  onClick: (click: { report: (failure: PopupFailure) => void; isCurrent: () => boolean; foreground?: string }) => Promise<PopupActionOutcome>;
};

export type DesktopNotificationQueue = {
  show: (notice: DesktopNotification) => void;
  dismiss: (matches: (notice: DesktopNotification) => boolean) => void;
};

export type ToastClickIntent = 'execute' | 'dismiss';
type ToastClick = { id: string; generation: number; intent: ToastClickIntent; foreground?: string };
type QueuedNotification = { notice: DesktopNotification; result?: RetainedOutcome };
type QueueState = {
  cards: readonly QueuedNotification[];
  executing: { card: QueuedNotification; invalidated?: boolean } | null;
};

export type DesktopToastState = {
  theme: 'light' | 'black';
  language: 'en' | 'ko';
  generation: number;
  cards: readonly DesktopNotificationCard[];
  action: { cardId: string | null } | null;
};

export function desktopNotificationsAvailable() {
  return isTauri() && navigator.userAgent.includes('Windows');
}

export function useDesktopNotifications(theme: DesktopToastState['theme'], language: DesktopToastState['language'],
  preferences: Pick<HubPreferences, 'desktopNotificationPopups' | 'desktopNotificationDisplay' |
    'desktopNotificationDisplayName' | 'setDesktopNotificationPopups' | 'setDesktopNotificationDisplay'>, log: HubLog) {
  const [queue, setQueue] = useState<QueueState>({ cards: [], executing: null });
  const currentQueue = useRef(queue);
  const updateQueue = useCallback((next: QueueState) => {
    // Native clicks can arrive between React commits.
    currentQueue.current = next;
    setQueue(next);
  }, []);
  const { cards, executing } = queue;
  const [listening, setListening] = useState(false);
  const [ready, setReady] = useState(false);
  const [opened, setOpened] = useState(false);
  const opening = useRef(false);
  const readyTimer = useRef<number>();
  const [settings, setSettings] = useState(() => ({
    enabled: preferences.desktopNotificationPopups, display: preferences.desktopNotificationDisplay,
    displayName: preferences.desktopNotificationDisplayName, generation: 0,
  }));
  const applied = useRef<Promise<boolean>>();
  const currentSettings = useRef(settings);
  const failures = useRef(new Map<string, string>());
  const report = useCallback((failure: PopupFailure, native = false, clicked?: DesktopNotification) => {
    const { operation, code, cause, monitor } = failure;
    const { cards } = currentQueue.current;
    const settings = currentSettings.current;
    const card = clicked ?? cards[0]?.notice;
    const destination = ['Display', (native ? failure.display : settings.display) ?? 'primary',
      monitor ?? settings.displayName].filter(Boolean).join('/');
    const signature = JSON.stringify([code, cause, destination, settings.generation, card?.id]);
    if (!native && !clicked && failures.current.get(operation) === signature) return;
    if (!native && !clicked) failures.current.set(operation, signature);
    void log.record({ component: 'system', operation: 'desktop-work-popup/' + operation,
      runner: card?.runner ?? '', target: destination, expected: 'confirmed-outcome', actual: cause, code,
      nextAction: operation.includes('display') ? 'inspect-windows-displays' : 'inspect-popup-delivery' });
  }, [log]);

  const dismiss = useCallback<DesktopNotificationQueue['dismiss']>(matches => {
    const { cards, executing } = currentQueue.current;
    let action = executing;
    const retained = cards.filter(card => {
      if (!matches(card.notice)) return true;
      if (card !== executing?.card) return false;
      if (!executing.invalidated) action = { card, invalidated: true };
      return true;
    });
    if (retained.length !== cards.length || action !== executing) updateQueue({ cards: retained, executing: action });
  }, [updateQueue]);

  useEffect(() => {
    if (!desktopNotificationsAvailable()) return;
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
      listen<ToastClick>(toastClicked, async ({ payload }) => {
        const isCurrent = () => active && currentSettings.current.enabled
          && payload.generation === currentSettings.current.generation;
        const { cards, executing } = currentQueue.current;
        if (executing || !isCurrent()) return;
        const card = cards.find(card => card.notice.id === payload.id);
        if (!card) return;
        if (payload.intent === 'dismiss') {
          updateQueue({ cards: cards.filter(item => item !== card), executing: null });
          return;
        }
        if (payload.intent !== 'execute') return;
        updateQueue({ cards, executing: { card } });
        const reportClick = (failure: PopupFailure) => report(failure, false, card.notice);
        let result: PopupActionOutcome = { outcome: 'failed', reason: 'unexpectedFailure' };
        try {
          result = await card.notice.onClick({ report: reportClick, isCurrent, foreground: payload.foreground });
        } catch {
          reportClick({ operation: 'handle-click', code: 'WORK_POPUP_CLICK_ACTION_FAILED', cause: 'Notification action rejected' });
        } finally {
          const latest = currentQueue.current;
          const retained = result.outcome !== 'completed' && isCurrent() && !latest.executing?.invalidated
            ? { notice: card.notice, result } : undefined;
          updateQueue({ cards: retained
            ? latest.cards.map(item => item === card ? retained : item)
            : latest.cards.filter(item => item !== card), executing: null });
        }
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
  }, [report, updateQueue]);

  useEffect(() => {
    if (!listening) return;
    applied.current = invoke('desktop_notifications_settings', { settings }).then(() => {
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
        const state: DesktopToastState = { theme, language, generation: settings.generation,
          action: executing ? { cardId: cards.includes(executing.card) ? executing.card.notice.id : null } : null,
          cards: cards.map(({ notice: { id, completedAt, content }, result }) => ({ id, completedAt, ...content(), result })) };
        void emitTo({ kind: 'WebviewWindow', label: toastWindow }, toastState, state).then(() => {
          failures.current.delete('send-cards');
        }, () => report({ operation: 'send-cards', code: 'WORK_POPUP_SEND_FAILED', cause: 'Toast state event rejected' }));
      } else if (settings.enabled && cards.length && !opening.current) {
        opening.current = true;
        readyTimer.current = window.setTimeout(() => {
          readyTimer.current = undefined;
          if (preferences.desktopNotificationPopups && currentQueue.current.cards.length) report({
            operation: 'await-ready', code: 'WORK_POPUP_NOT_READY', cause: 'Toast renderer did not acknowledge readiness',
          });
        }, readyDeadlineMs);
        void invoke('desktop_notifications_open').then(() => {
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
  }, [cards, executing, theme, language, listening, opened, ready, settings, preferences, report]);

  const show = useCallback<DesktopNotificationQueue['show']>(notice => {
    if (desktopNotificationsAvailable() && preferences.desktopNotificationPopups) {
      const { cards, executing } = currentQueue.current;
      if (!cards.some(card => card.notice.id === notice.id)) updateQueue({ cards: [...cards, { notice }], executing });
    }
  }, [preferences, updateQueue]);
  return {
    show, dismiss, settings,
    setEnabled(enabled: boolean) {
      if (enabled === preferences.desktopNotificationPopups) return;
      preferences.setDesktopNotificationPopups(enabled);
      if (!enabled) updateQueue({ ...currentQueue.current, cards: [] });
      const current = currentSettings.current;
      currentSettings.current = {
        ...current, enabled: preferences.desktopNotificationPopups, generation: current.generation + (enabled ? 0 : 1),
      };
      setSettings(currentSettings.current);
    },
    setDisplay(display: DesktopDisplay | null) {
      preferences.setDesktopNotificationDisplay(display?.number ?? null, display?.name ?? null);
      currentSettings.current = { ...currentSettings.current, display: preferences.desktopNotificationDisplay,
        displayName: preferences.desktopNotificationDisplayName };
      setSettings(currentSettings.current);
    },
  };
}
