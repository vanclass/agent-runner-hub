import type { DesktopNotification } from './desktopNotifications';
import { selectedNotificationSound, type NotificationCategory, type NotificationSound, type NotificationSoundSelections } from './notificationSounds';

type Delivery = { popup: DesktopNotification; sound?: NotificationCategory }
  | { popup?: undefined; sound: NotificationCategory };

export type DispatchNotification = (delivery: Delivery) => void;

export function createNotificationDispatcher(
  show: (popup: DesktopNotification) => void,
  selections: () => NotificationSoundSelections | null,
  play: (sound: NotificationSound) => Promise<boolean>,
): DispatchNotification {
  return ({ popup, sound }) => {
    if (popup) {
      // The existing queue owns platform availability and the live popup preference.
      try { show(popup); } catch { /* A popup failure must not prevent playback. */ }
    }
    if (sound) {
      try {
        const current = selections();
        if (!current) return;
        const selected = selectedNotificationSound(current, sound);
        if (selected !== null) void play(selected).catch(() => {});
      } catch { /* Playback must never escape into the feature that produced the event. */ }
    }
  };
}
