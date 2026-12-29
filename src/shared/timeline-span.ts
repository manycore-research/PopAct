export interface TimelineSpan { startMs: number; durationMs: number }
export type SpanEdge = 'left' | 'right';
export interface SpanBounds { min: number; max: number }

export function clickTime(span: TimelineSpan, time: number) {
  return time >= span.startMs && time <= span.startMs + span.durationMs ? time : span.startMs;
}

export function snappedTimelineTime(request: number, targets: number[], threshold: number, preserveFraction: boolean) {
  let nearest: number | undefined;
  let distance = threshold;
  for (const target of targets) {
    const gap = Math.abs(target - request);
    if (gap < distance) {
      nearest = target;
      distance = gap;
    }
  }
  const time = Math.max(0, preserveFraction && nearest !== undefined ? nearest : Math.round(nearest ?? request));
  return { time, guide: nearest !== undefined && nearest !== request ? time : undefined };
}

// Restrict a drag to the gap around each selected span. Adjacent selected spans travel together.
export function spanBounds(span: TimelineSpan, neighbors: TimelineSpan[], points: number[] = []): SpanBounds {
  const end = span.startMs + span.durationMs;
  let min = 0, max = Number.MAX_SAFE_INTEGER;
  for (const item of neighbors) {
    const stop = item.startMs + item.durationMs;
    if (stop <= span.startMs) min = Math.max(min, stop);
    if (item.startMs >= end) max = Math.min(max, item.startMs);
  }
  for (const point of points) {
    if (point < span.startMs) min = Math.max(min, point + 1);
    if (point > end) max = Math.min(max, point - 1);
  }
  return { min, max };
}

export function dragSpan(span: TimelineSpan, delta: number, edge: SpanEdge | undefined, bounds: SpanBounds, minDuration = 1) {
  const end = span.startMs + span.durationMs;
  if (edge === 'left') {
    const startMs = Math.max(bounds.min, end - Math.max(600000, span.durationMs), Math.min(end - minDuration, span.startMs + delta));
    return { startMs, durationMs: end - startMs };
  }
  if (edge === 'right') {
    const stop = Math.min(bounds.max, span.startMs + Math.max(600000, span.durationMs), Math.max(span.startMs + minDuration, end + delta));
    return { startMs: span.startMs, durationMs: stop - span.startMs };
  }
  return { startMs: Math.max(bounds.min, Math.min(bounds.max - span.durationMs, span.startMs + delta)), durationMs: span.durationMs };
}

export function clipGaps(spans: TimelineSpan[], pending: number[] = []) {
  const gaps: TimelineSpan[] = [];
  let end: number | undefined;
  for (const span of [...spans].sort((a, b) => a.startMs - b.startMs)) {
    if (end !== undefined && span.startMs > end && span.startMs - end <= 600000 &&
      !pending.some(time => time >= end! && time <= span.startMs)) gaps.push({ startMs: end, durationMs: span.startMs - end });
    end = Math.max(end ?? 0, span.startMs + span.durationMs);
  }
  return gaps;
}

export function newClipSpan(time: number, spans: TimelineSpan[], pending: number[] = [], durationMs = 3000, limit = Infinity) {
  let startMs = Math.max(0, Math.round(time));
  const occupied = [...spans, ...pending.map(ms => ({ startMs: ms, durationMs: 1 }))].sort((a, b) => a.startMs - b.startMs);
  for (const span of occupied) {
    const end = Math.min(limit, startMs + durationMs);
    if (end <= span.startMs && !pending.includes(end)) break;
    startMs = Math.max(startMs, span.startMs + span.durationMs);
  }
  return { startMs, durationMs: Math.max(0, Math.min(durationMs, limit - startMs)) };
}
