export function parseTimelineTimeMs(text: string) {
  const match = /^(?:(\d+):)?(\d+(?:\.\d{0,3})?|\.\d{1,3})$/.exec(text.trim());
  if (!match || (match[1] && Number(match[2]) >= 60)) return;
  return Math.round((Number(match[1] ?? 0) * 60 + Number(match[2])) * 1000);
}

export function formatTimelineTime(ms: number) {
  const centiseconds = Math.floor(Math.max(0, Math.round(ms)) / 10);
  return Math.floor(centiseconds / 6000) + ':' + String(Math.floor(centiseconds / 100) % 60).padStart(2, '0')
    + '.' + String(centiseconds % 100).padStart(2, '0');
}
