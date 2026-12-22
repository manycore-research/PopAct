import type { Softbox } from './softbox-motion';
import type { TimelineSpan } from './timeline-span';

export interface LightKeyTime { time: number; clipStartMs?: number | null }

// Old files store absolute times only. At a shared cut the incoming interval owns the key.
export function lightOwner(box: Softbox, key: LightKeyTime): number | undefined {
  const stations = box.positionKeys;
  if (!stations?.length || box.type === 'mesh' || key.clipStartMs === null) return;
  let low = 0, high = stations.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (stations[mid].time <= key.time) low = mid + 1;
    else high = mid;
  }
  const left = stations[low - 1], right = stations[low];
  if (!left) return;
  const ending = left.time === key.time && !left.breakBefore ? stations[low - 2]?.time : undefined;
  if (key.clipStartMs !== undefined && key.clipStartMs === ending) return ending;
  return right && !right.breakBefore ? left.time : ending;
}

export function keyOrder(a: LightKeyTime, b: LightKeyTime) {
  return a.time - b.time || (a.clipStartMs ?? -1) - (b.clipStartMs ?? -1);
}

// Rounding a trim to milliseconds must keep consecutive keys distinct.
export function projectLightKeys<T extends LightKeyTime>(keys: T[], from: TimelineSpan, to: TimelineSpan) {
  let previous = -1;
  return keys.map((key, i) => {
    const offset = Math.round((key.time - from.startMs) * to.durationMs / from.durationMs);
    const ms = Math.max(previous + 1, Math.min(offset, to.durationMs - (keys.length - i - 1)));
    previous = ms;
    return { ...key, time: to.startMs + ms, clipStartMs: to.startMs };
  });
}

export function lightKeyGroups<T extends LightKeyTime>(box: Softbox, keys: readonly T[]) {
  const groups = new Map<number | undefined, T[]>();
  for (const key of keys) {
    const owner = lightOwner(box, key);
    const group = groups.get(owner);
    if (group) group.push(key);
    else groups.set(owner, [key]);
  }
  return groups;
}
