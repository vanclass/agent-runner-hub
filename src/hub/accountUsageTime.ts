import { t } from './i18n';

export function exactTime(seconds: number) {
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toLocaleString(document.documentElement.lang);
}

export function remainingTime(seconds: number, now: number) {
  const minutes = Math.floor((seconds * 1000 - now) / 60_000);
  if (seconds * 1000 <= now) return t('accountUsage.minutes', { minutes: 0 });
  if (minutes >= 1440) return t('accountUsage.daysHours', { days: Math.floor(minutes / 1440), hours: Math.floor(minutes / 60) % 24 });
  if (minutes >= 60) return t('accountUsage.hoursMinutes', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
  if (minutes >= 1) return t('accountUsage.minutes', { minutes });
  return t('accountUsage.lessThanMinute');
}

export function expiryLabel(seconds: number | null, unavailable: boolean, now: number) {
  if (seconds !== null) return seconds * 1000 <= now ? t('accountUsage.expired') : remainingTime(seconds, now);
  return t(unavailable ? 'accountUsage.expiryUnavailable' : 'accountUsage.noExpiry');
}
