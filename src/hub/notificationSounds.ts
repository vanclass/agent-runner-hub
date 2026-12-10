
import type { MessageKey } from './i18n';

type NotificationSoundCategory = { id: string; label: MessageKey; group: MessageKey; previous?: string };

export const notificationSoundCategories = [
  { id: 'userRequest', label: 'notificationSounds.userRequest', group: 'notificationSounds.runner' },
  { id: 'workCompleted', label: 'notificationSounds.workCompleted', group: 'notificationSounds.runner' },
  { id: 'workInterrupted', label: 'notificationSounds.workInterrupted', group: 'notificationSounds.runner' },
  { id: 'workloadCompleted', label: 'notificationSounds.workCompleted', group: 'workloads.title', previous: 'workCompleted' },
  { id: 'workloadFailed', label: 'notificationSounds.workFailed', group: 'workloads.title', previous: 'workInterrupted' },
  { id: 'projectRequest', label: 'notificationSounds.userRequest', group: 'project.title', previous: 'userRequest' },
  { id: 'projectCompleted', label: 'notificationSounds.workCompleted', group: 'project.title', previous: 'workCompleted' },
  { id: 'projectFailed', label: 'notificationSounds.workFailed', group: 'project.title', previous: 'workInterrupted' },
] as const satisfies readonly NotificationSoundCategory[];

export type NotificationCategory = typeof notificationSoundCategories[number]['id'];
export type NotificationSound = string | null;
export type NotificationSoundSelections = Partial<Record<NotificationCategory, NotificationSound>>;

export function selectedNotificationSound(selections: NotificationSoundSelections, category: NotificationCategory) {
  const saved = selections[category];
  return validNotificationSound(saved) ? saved : null;
}

export function validNotificationSound(value: unknown): value is NotificationSound {
  return value === null || (typeof value === 'string' && /\.(wav|mp3)$/i.test(value)
    && !/[\\/:\u0000-\u001f\u007f]/.test(value));
}

export function restoreNotificationSounds(value: unknown): NotificationSoundSelections {
  const selections: NotificationSoundSelections = {};
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
  for (const category of notificationSoundCategories) {
    const { id } = category;
    const sound = record[id];
    if (validNotificationSound(sound)) selections[id] = sound;
    else if ('previous' in category) {
      const previous = Object.hasOwn(record, id) ? null : record[category.previous];
      selections[id] = validNotificationSound(previous) ? previous : null;
    }
  }
  return selections;
}
