import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import type { SidebarActivity } from './model';
import type { HubPreferences } from './preferences';
import { browserDiagnostic } from './workCompletionUrl';
import type { HubLog } from './HubLog';

export const toastWindow = 'desktop-notifications';
export const toastReady = 'desktop-notifications-ready';
export const toastState = 'desktop-notifications-state';
const toastClicked = 'desktop-notification-clicked';
export const desktopDisplaysChanged = 'desktop-notification-displays-changed';
const toastFailure = 'desktop-notifications-failure';
const readyDeadlineMs = 15_000;
export type DesktopDisplay = { number: number; primary: boolean; name: string };
type PopupFailure = { evidence?: string; review?: boolean; operation: string; code: string; cause: string; display?: number; monitor?: string };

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

export type DesktopNotificationCard = NotificationContent & {
  id: string; completedAt: number; result?: RetainedOutcome; waiting?: number;
  promotedSlot?: string;
};

// Feature owners admit events and supply the descriptor. Only its card crosses the webview boundary.
export type DesktopNotification = {
  readonly id: string;
  // Owners namespace the key and supply strictly increasing revisions for eligible events.
  readonly replacement?: { readonly key: string; readonly revision: number };
  source: string;
  completedAt: number;
  runner?: string;
  content: () => NotificationContent;
  capture: () => (click: { report: (failure: PopupFailure) => void; isCurrent: () => boolean }) => Promise<PopupActionOutcome>;
};

export type DesktopNotificationQueue = {
  show: (notice: DesktopNotification) => void;
  dismiss: (matches: (notice: DesktopNotification) => boolean) => void;
};

export type ToastClickIntent = 'execute' | 'dismiss';
type ToastClick = { id: string; generation: number; intent: ToastClickIntent };
let eventSequence = 0;
function popupEvent() {
  let id: string;
  try { id = crypto.randomUUID(); }
  catch { id = Date.now().toString(36) + '-' + (++eventSequence).toString(36); }
  return { id, attempt: 0 };
}

type QueuedNotification = { event: ReturnType<typeof popupEvent>; notice: DesktopNotification; result?: RetainedOutcome; promotedSlot?: string };
type PopupRequest = {
  card: QueuedNotification;
  execute: ReturnType<DesktopNotification['capture']>;
  isCurrent: () => boolean;
  invalidated?: boolean;
};
type Action = PopupRequest | { card: null; execute: () => Promise<void> };
type QueueState = {
  cards: readonly QueuedNotification[];
  actions: readonly Action[];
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
  const [queue, setQueue] = useState<QueueState>({ cards: [], actions: [] });
  const currentQueue = useRef(queue);
  const updateQueue = useCallback((next: QueueState) => {
    // Native clicks can arrive between React commits.
    currentQueue.current = next;
    setQueue(next);
  }, []);
  const { cards, actions } = queue;
  const [listening, setListening] = useState(false);
  const [ready, setReady] = useState(false);
  const [opened, setOpened] = useState(false);
  const opening = useRef(false);
  const readyTimer = useRef<number>();
  const [enabled, setPopupEnabled] = useState(preferences.desktopNotificationPopups);
  const [settings, setSettings] = useState(() => ({
    display: preferences.desktopNotificationDisplay,
    displayName: preferences.desktopNotificationDisplayName, generation: 0,
  }));
  const applied = useRef<Promise<boolean>>();
  const currentSettings = useRef(settings);
  const failures = useRef(new Map<string, string>());
  const report = useCallback((failure: PopupFailure, native = false, clicked?: DesktopNotification) => {
    const { operation, code, cause, monitor } = failure;
    if (!native && (operation === 'open-page' || operation === 'completion-url')) {
      void log.record({ component: 'system', operation: operation === 'open-page'
        ? 'work-completion-url/open-page' : 'desktop-work-popup/completion-url',
        runner: clicked?.runner ?? '', target: failure.evidence ?? 'Chrome',
        expected: 'confirmed-outcome', actual: cause, code,
        nextAction: code === 'WORK_POPUP_BROWSER_OBSERVED' ? 'none' : failure.review ? 'check-conversation' : 'inspect-browser' });
      return;
    }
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

  const runPopup = useCallback(async ({ card, execute, isCurrent }: PopupRequest): Promise<PopupActionOutcome> => {
    if (!isCurrent()) return { outcome: 'completed' };
    const identity = `event/${card.event.id} attempt/${++card.event.attempt}`;
    const reportClick = (failure: PopupFailure) => {
      if (failure.operation !== 'completion-url') return report(failure, false, card.notice);
      try {
        report({ ...failure, evidence: [`Chrome ${identity}`, failure.evidence].filter(Boolean).join(' ') }, false, card.notice);
      } catch { /* Diagnostic failures cannot change the popup result. */ }
    };
    try {
      return await execute({ report: reportClick, isCurrent });
    } catch {
      reportClick({ operation: 'handle-click', code: 'WORK_POPUP_CLICK_ACTION_FAILED', cause: 'Notification action rejected' });
      return { outcome: 'failed', reason: 'unexpectedFailure' };
    }
  }, [report]);

  const enqueue = useCallback((request: Action) => {
    const current = currentQueue.current;
    updateQueue({ ...current, actions: [...current.actions, request] });
    if (current.actions.length) return;

    // Only the empty-to-occupied transition starts a drain. Re-read the tail after each await.
    async function drain() {
      while (currentQueue.current.actions.length) {
        const head = currentQueue.current.actions[0];
        const result = head.card ? await runPopup(head) : await head.execute();
        const { cards, actions: [active, ...pending] } = currentQueue.current;
        let next = cards;
        if (active.card) {
          const card = active.card;
          const retained = result && result.outcome !== 'completed' && active.isCurrent() && !active.invalidated
            ? { ...card, result } : undefined;
          next = retained ? cards.map(item => item === card ? retained : item) : cards.filter(item => item !== card);
        }
        updateQueue({ cards: next, actions: pending });
      }
    }
    void drain();
  }, [runPopup, updateQueue]);

  const dismiss = useCallback<DesktopNotificationQueue['dismiss']>(matches => {
    const { cards, actions } = currentQueue.current;
    const executing = actions[0];
    let invalidate = false;
    const retained = cards.filter(card => {
      if (!matches(card.notice)) return true;
      if (card !== executing?.card) return false;
      invalidate = !executing.invalidated;
      return true;
    });
    if (retained.length === cards.length && !invalidate) return;
    const remaining = actions.filter((action, index) => !index || !action.card || retained.includes(action.card));
    if (invalidate && executing.card) remaining[0] = { ...executing, invalidated: true };
    updateQueue({ cards: retained, actions: remaining });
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
      listen<ToastClick>(toastClicked, ({ payload }) => {
        const isCurrent = () => active && payload.generation === currentSettings.current.generation;
        const { cards, actions } = currentQueue.current;
        if (!isCurrent()) return;
        const card = cards.find(item => item.notice.id === payload.id);
        if (!card || actions[0]?.card === card) return;
        if (payload.intent === 'dismiss') {
          dismiss(notice => notice === card.notice);
          return;
        }
        if (payload.intent !== 'execute' || actions.some(action => action.card === card)) return;
        enqueue({ card, execute: card.notice.capture(), isCurrent });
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
  }, [report, dismiss, enqueue]);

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
        const processing = actions[0]?.card;
        const positions = new Map(actions.map(({ card }, index) => [card, index]));
        const state: DesktopToastState = { theme, language, generation: settings.generation,
          action: processing ? { cardId: cards.includes(processing) ? processing.notice.id : null } : null,
          cards: cards.map(card => {
            const { notice: { id, completedAt, content }, result } = card;
            return { ...content(), id, completedAt, promotedSlot: card.promotedSlot,
              result, waiting: positions.get(card) || undefined };
          }) };
        void emitTo({ kind: 'WebviewWindow', label: toastWindow }, toastState, state).then(() => {
          failures.current.delete('send-cards');
        }, () => report({ operation: 'send-cards', code: 'WORK_POPUP_SEND_FAILED', cause: 'Toast state event rejected' }));
      } else if (cards.length && !opening.current) {
        opening.current = true;
        readyTimer.current = window.setTimeout(() => {
          readyTimer.current = undefined;
          if (currentQueue.current.cards.length) report({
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
  }, [cards, actions, theme, language, listening, opened, ready, settings, report]);

  // Keep only ordering evidence and event identities after dismissal, never action payloads.
  const revisions = useRef(new Map<string, number>());
  const admitted = useRef(new Set<string>());
  const show = useCallback<DesktopNotificationQueue['show']>(notice => {
    if (!desktopNotificationsAvailable() || !preferences.desktopNotificationPopups) return;
    const { cards, actions } = currentQueue.current;
    if (cards.some(card => card.notice.id === notice.id)) return;
    const replacement = notice.replacement;
    if (replacement) {
      const { key, revision } = replacement;
      if (!key || !Number.isSafeInteger(revision) || admitted.current.has(notice.id)
        || revision <= (revisions.current.get(key) ?? -Infinity)) return;
      revisions.current.set(key, revision);
      admitted.current.add(notice.id);
      const prior = cards.find(card => card.notice.replacement?.key === key);
      if (prior) {
        const promotedSlot = prior.promotedSlot ?? prior.notice.id;
        // Keep the running head. Its settlement only targets the retired object.
        updateQueue({ cards: [...cards.filter(card => card !== prior), { notice, promotedSlot, event: popupEvent() }],
          actions: actions.filter((action, index) => index === 0 || action.card !== prior) });
        return;
      }
    }
    updateQueue({ cards: [...cards, { notice, event: popupEvent() }], actions });
  }, [preferences, updateQueue]);
  return {
    show, dismiss, settings, enabled,
    scheduleOpenPage<T>(open: () => Promise<T>) {
      return new Promise<T>((resolve, reject) => {
        enqueue({ card: null, async execute() {
          try {
            const result = await open();
            if (result && typeof result === 'object' && 'outcome' in result && result.outcome === 'interrupted') {
              report(browserDiagnostic('settings', result, true));
            }
            resolve(result);
          } catch (error) {
            report(browserDiagnostic('settings', error, false));
            reject(error);
          }
        } });
      });
    },
    setEnabled(enabled: boolean) {
      if (enabled === preferences.desktopNotificationPopups) return;
      preferences.setDesktopNotificationPopups(enabled);
      setPopupEnabled(preferences.desktopNotificationPopups);
    },
    setDisplay(display: DesktopDisplay | null) {
      preferences.setDesktopNotificationDisplay(display?.number ?? null, display?.name ?? null);
      currentSettings.current = { ...currentSettings.current, display: preferences.desktopNotificationDisplay,
        displayName: preferences.desktopNotificationDisplayName };
      setSettings(currentSettings.current);
    },
  };
}
