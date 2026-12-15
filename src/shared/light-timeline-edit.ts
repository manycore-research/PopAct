import { keyOrder, lightKeyGroups, lightOwner, projectLightKeys, type LightKeyTime } from './light-key-timing';
import type { Vector3 } from './project';
import { intervalMotion } from './light-motion-keys';
import type { Softbox } from './softbox-motion';
import { spanBounds, type SpanEdge, type TimelineSpan } from './timeline-span';

type PositionKey = NonNullable<Softbox['positionKeys']>[number];
export interface LightClipRef { id: string; startMs: number }
export interface LightInterval extends TimelineSpan { first: PositionKey; last: PositionKey }

export function lightIntervals(box: Softbox): LightInterval[] {
  const keys = box.positionKeys ?? [];
  if (box.type === 'mesh') return [];
  return keys.slice(1).flatMap((last, i) => last.breakBefore ? [] : [{
    first: keys[i], last, startMs: keys[i].time, durationMs: last.time - keys[i].time
  }]);
}

function samePosition(a: PositionKey, b: PositionKey) {
  return a.position.every((v, i) => v === b.position[i]);
}

// Rebuild only edited tracks. Shared endpoints stay shared when they still coincide.
// A gap holds its outgoing pose until the next interval starts.
function intervalKeys(intervals: LightInterval[], standalone: PositionKey[]) {
  const points = new Map<number, PositionKey>();
  for (const key of standalone) points.set(key.time, key);
  const ends = new Map<number, LightInterval>();
  for (const interval of intervals) {
    const end = interval.startMs + interval.durationMs;
    ends.set(end, interval);
    points.set(end, { time: end, position: interval.last.motionKeys ? interval.last.motionKeys.at(-1)?.position ?? interval.first.position : interval.last.position });
  }
  for (const interval of intervals) points.set(interval.startMs, { time: interval.startMs, position: interval.first.position });
  return [...points.values()].sort((a, b) => a.time - b.time).map((point, i) => {
    const interval = ends.get(point.time);
    if (!interval) return { time: point.time, position: point.position, ...(i > 0 && { breakBefore: true }) };
    const motionKeys = interval.last.motionKeys ?? (!samePosition(point, interval.last) ? intervalMotion(interval.first, interval.last) : undefined);
    return { time: point.time, position: point.position, ...(motionKeys && { motionKeys }) };
  });
}

export function lightClipEdit(boxes: Softbox[], refs: LightClipRef[], focus: TimelineSpan) {
  let minShift = -Infinity, maxShift = Infinity, minDuration = 1;
  const edits = new Map<Softbox, (next?: TimelineSpan, edge?: SpanEdge) => Softbox>();
  for (const id of new Set(refs.map(ref => ref.id))) {
    const box = boxes.find(candidate => candidate.objectId === id);
    if (!box) return;
    const spans = lightIntervals(box);
    const starts = new Set(refs.filter(ref => ref.id === id).map(ref => ref.startMs));
    const affected = spans.filter(span => starts.has(span.startMs));
    if (affected.length !== starts.size) return;
    const fixed = spans.filter(span => !starts.has(span.startMs));
    const endpoints = new Set(spans.flatMap(span => [span.first.time, span.last.time]));
    const standalone = box.positionKeys!.filter(key => !endpoints.has(key.time));
    const channels = Object.entries(box.animation ?? {}).map(([name, track]) =>
      ({ name, groups: lightKeyGroups<LightKeyTime & { value: Vector3 | number }>(box, track) }));
    const isolated = [...standalone.map(key => key.time), ...channels.flatMap(c => c.groups.get(undefined)?.map(k => k.time) ?? [])];
    for (const span of affected) {
      for (const channel of channels) minDuration = Math.max(minDuration, (channel.groups.get(span.startMs)?.length ?? 0) - 1);
      const limits = spanBounds(span, fixed, isolated);
      minShift = Math.max(minShift, limits.min - span.startMs);
      maxShift = Math.min(maxShift, limits.max - span.last.time);
    }
    edits.set(box, (next, edge) => {
      const changed = next ? affected.map(span => ({ ...span, startMs: span.startMs + next.startMs - focus.startMs,
        durationMs: edge ? next.durationMs : span.durationMs })) : [];
      let animation = box.animation;
      for (const { name, groups } of channels) {
        const keys = [...groups].flatMap(([owner, points]) => {
          if (owner === undefined) return points;
          const index = affected.findIndex(span => span.startMs === owner);
          if (index < 0) return points.map(point => ({ ...point, clipStartMs: owner }));
          return next ? projectLightKeys(points, affected[index], changed[index]) : [];
        }).sort(keyOrder);
        animation = { ...animation, [name]: keys };
      }
      return { ...box, ...(animation && { animation }), positionKeys: intervalKeys([...fixed, ...changed], standalone) };
    });
  }
  if (!edits.size) return;
  return {
    bounds: { min: focus.startMs + minShift, max: focus.startMs + focus.durationMs + maxShift, minDuration },
    apply(next?: TimelineSpan, edge?: SpanEdge) {
      const result = boxes.map(box => edits.get(box)?.(next, edge) ?? box);
      if (result.some(box => (box.positionKeys?.length ?? 0) > 2048)) return;
      return result;
    }
  };
}

// Adding a path can change the inferred owner of legacy property keys at either end or inside the gap.
function withInsertedInterval(box: Softbox, positionKeys: PositionKey[]) {
  const next = { ...box, positionKeys };
  for (const [channel, keys] of Object.entries(box.animation ?? {})) {
    const preserved = keys.map(key => {
      const owner = lightOwner(box, key);
      return owner === lightOwner(next, key) ? key : { ...key, clipStartMs: owner ?? null };
    });
    if (preserved.some((key, i) => key !== keys[i])) {
      next.animation = { ...next.animation, [channel]: preserved.sort(keyOrder) };
    }
  }
  return next;
}

export function insertLightInterval(box: Softbox, span: TimelineSpan, first: PositionKey['position'], last: PositionKey['position']) {
  const intervals = lightIntervals(box);
  const end = span.startMs + span.durationMs;
  if (box.type === 'mesh' || intervals.some(i => i.startMs < end && i.last.time > span.startMs)) return;
  const endpoints = new Set(intervals.flatMap(i => [i.startMs, i.last.time]));
  const standalone = (box.positionKeys ?? []).filter(key => !endpoints.has(key.time));
  if (standalone.some(key => key.time > span.startMs && key.time < end)) return;
  const positionKeys = intervalKeys([...intervals, { ...span, first: { time: span.startMs, position: first },
    last: { time: end, position: last } }], standalone);
  if (positionKeys.length <= 2048) return withInsertedInterval(box, positionKeys);
}

export function moveStandaloneLightKey(box: Softbox, from: number, to: number) {
  const intervals = lightIntervals(box);
  if (from === to || intervals.some(span => to >= span.startMs && to <= span.last.time)) return box;
  const endpoints = new Set(intervals.flatMap(span => [span.startMs, span.last.time]));
  const points = (box.positionKeys ?? []).filter(key => !endpoints.has(key.time));
  if (!points.some(key => key.time === from) || points.some(key => key.time === to)) return box;
  return { ...box, positionKeys: intervalKeys(intervals, points.map(key => key.time === from ? { ...key, time: to } : key)) };
}

export function recordStandaloneLightKey(box: Softbox, time: number, position: PositionKey['position']) {
  const intervals = lightIntervals(box);
  const endpoints = new Set(intervals.flatMap(span => [span.startMs, span.last.time]));
  const points = (box.positionKeys ?? []).filter(key => !endpoints.has(key.time));
  if ((box.positionKeys?.length ?? 0) >= 2048 || points.some(key => key.time === time) ||
      intervals.some(span => time >= span.startMs && time <= span.last.time)) return box;
  const partner = points.filter(key => !intervals.some(span =>
    span.startMs <= Math.max(key.time, time) && span.last.time >= Math.min(key.time, time)))
    .sort((a, b) => Math.abs(a.time - time) - Math.abs(b.time - time))[0];
  const point = { time, position };
  if (!partner) return { ...box, positionKeys: intervalKeys(intervals, [...points, point]) };
  const [first, last] = [point, partner].sort((a, b) => a.time - b.time);
  return withInsertedInterval(box, intervalKeys([...intervals, {
    startMs: first.time, durationMs: last.time - first.time, first, last
  }], points.filter(key => key !== partner)));
}
