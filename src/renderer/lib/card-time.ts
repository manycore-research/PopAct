import type { Language, Message } from '../i18n/locale';

const minuteMs = 60_000;
const hourMs = 60 * minuteMs;

export function renderTimestamp(timestamp?: number) {
  if (timestamp === undefined) return '—';
  const date = new Date(timestamp);
  const pad = (value: number, width = 2) => String(value).padStart(width, '0');
  const day = pad(date.getFullYear(), 4) + pad(date.getMonth() + 1) + pad(date.getDate());
  return day + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
}

export function renderElapsedTime(createdAt?: number, completedAt?: number) {
  if (createdAt === undefined || completedAt === undefined || completedAt < createdAt) return '—';
  const seconds = Math.floor((completedAt - createdAt) / 1000);
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return parts.map(part => String(part).padStart(2, '0')).join(':');
}

export function cardTimeLabel(timestamp: number, now: Date, language: Language,
  t: (message: Message, params: Record<string, string | number>) => string,
  labels: { minutesAgo: Message; at?: Message }) {
  const date = new Date(timestamp);
  const sameYear = date.getFullYear() === now.getFullYear();
  const sameDay = sameYear && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  const elapsed = now.getTime() - timestamp;
  if (sameDay && elapsed >= 0 && elapsed < hourMs) {
    return t(labels.minutesAgo, { minutes: Math.floor(elapsed / minuteMs) });
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  const time = pad(date.getHours()) + ':' + pad(date.getMinutes());
  if (sameDay) return labels.at ? t(labels.at, { time }) : time;
  const calendarDate = date.toLocaleDateString(language, {
    year: sameYear ? undefined : 'numeric', month: 'long', day: 'numeric'
  });
  const dateTime = `${calendarDate} ${time}`;
  return labels.at ? t(labels.at, { time: dateTime }) : dateTime;
}

export function cardTimeRefreshDelay(timestamps: readonly number[], now: Date) {
  const today = new Date(now);
  const midnight = new Date(now);
  today.setHours(0, 0, 0, 0);
  midnight.setHours(24, 0, 0, 0);
  const nowMs = now.getTime();
  const todayMs = today.getTime();
  let delay = midnight.getTime() - nowMs;
  for (const timestamp of timestamps) {
    if (timestamp < todayMs) continue;
    const elapsed = nowMs - timestamp;
    if (elapsed < 0) delay = Math.min(delay, -elapsed);
    else if (elapsed < hourMs) delay = Math.min(delay, minuteMs - elapsed % minuteMs);
  }
  return delay;
}
