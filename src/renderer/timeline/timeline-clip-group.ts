import { createContext, useState } from 'react';
import { lightKey, objectKey, shotKey, type TimelineClip, type timelineClipEdit } from '../../shared/timeline-clips';
import { dragSpan, type SpanEdge, type TimelineSpan } from '../../shared/timeline-span';

import type { LightClipRef } from '../../shared/light-timeline-edit';
import { selectedCharacterClips, type TrajectorySelection } from '../camera/guides/character-trajectory-guides';

export function selectedClipKeys(entries: TimelineClip[], shots: Set<string>, object?: TrajectorySelection, lightId?: string,
  light?: { clips?: LightClipRef[]; intervalStart?: number | null }) {
  const keys = new Set(Array.from(shots, shotKey));
  if (object) {
    const parents = entries.flatMap(entry => entry.object ?? []);
    for (const parent of selectedCharacterClips(object, parents)) keys.add(objectKey(parent));
  }
  for (const ref of light?.clips ?? []) keys.add(lightKey(ref));
  if (lightId && typeof light?.intervalStart === 'number') {
    const parent = lightKey({ id: lightId, startMs: light.intervalStart });
    if (entries.some(entry => entry.key === parent)) keys.add(parent);
  }
  return keys;
}

export type ClipPlan = NonNullable<ReturnType<typeof timelineClipEdit>>;
export interface TimelineBatch {
  entries: TimelineClip[];
  selection: Set<string>;
  select(keys: Set<string>): void;
  plan(keys: Set<string>, focus: TimelineClip): ClipPlan | undefined;
  commit(plan: ClipPlan, keys: Set<string>, focus: TimelineClip, next?: TimelineSpan, edge?: SpanEdge): void;
}

export interface ClipGesture {
  bounds: ClipPlan['bounds'];
  timing(delta: number, snap: boolean): TimelineSpan;
  preview(next?: TimelineSpan): void;
  commit(next?: TimelineSpan): void;
}

export const TimelineClipGroup = createContext<{
  selection: Set<string>;
  shown: Map<string, TimelineSpan>;
  choose(key: string, additive: boolean): boolean;
  gesture(key: string, edge?: SpanEdge): ClipGesture | undefined;
} | undefined>(undefined);


export function useClipGroup(batch: TimelineBatch, visible: Set<string> | undefined,
  scale: number, gridMs: number, cursor: number, hint: (time?: number) => void) {
  const [shown, setShown] = useState(new Map<string, TimelineSpan>());
  const selection = visible ?? batch.selection;
  function choose(key: string, additive: boolean) {
    if (!additive) return selection.size > 1 && selection.has(key);
    const next = new Set(selection);
    if (!next.delete(key)) next.add(key);
    batch.select(next);
    return true;
  }
  function gesture(key: string, edge?: SpanEdge): ClipGesture | undefined {
    const focus = batch.entries.find(entry => entry.key === key);
    if (!focus) return;
    const keys = !edge && selection.has(key) ? selection : new Set([key]);
    const plan = batch.plan(keys, focus);
    if (!plan) return;
    const anchors = edge ? [edge === 'left' ? focus.startMs : focus.startMs + focus.durationMs]
      : plan.moving.flatMap(entry => [entry.startMs, entry.startMs + entry.durationMs]);
    const targets = [0, Math.round(cursor), ...plan.fixed.flatMap(entry => [entry.startMs, entry.startMs + entry.durationMs])].sort((a, b) => a - b);
    return {
      bounds: plan.bounds,
      timing(request, snap) {
        if (!request) {
          hint(undefined);
          return { startMs: focus.startMs, durationMs: focus.durationMs };
        }
        let delta = request, closest = 6 * 1000 / scale, guide: number | undefined;
        if (snap) for (const anchor of anchors) {
          const time = anchor + request;
          let lo = 0, hi = targets.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (targets[mid] < time) lo = mid + 1;
            else hi = mid;
          }
          for (const target of [targets[lo - 1], targets[lo], Math.round(time / gridMs) * gridMs]) {
            const distance = Math.abs(target - time);
            if (distance < closest) {
              delta = target - anchor;
              closest = distance;
              guide = target;
            }
          }
        }
        const next = dragSpan(focus, delta, edge, plan.bounds, plan.bounds.minDuration);
        const actual = edge === 'right' ? next.durationMs - focus.durationMs : next.startMs - focus.startMs;
        hint(actual === delta ? guide : undefined);
        return next;
      },
      preview(next) {
        const spans = new Map<string, TimelineSpan>();
        if (next) for (const entry of plan.moving) {
          spans.set(entry.key, { startMs: entry.startMs + next.startMs - focus.startMs, durationMs: edge ? next.durationMs : entry.durationMs });
        }
        else hint(undefined);
        setShown(spans);
      },
      commit(next) { batch.commit(plan, keys, focus, next, edge); }
    };
  }
  return { selection, shown, choose, gesture };
}
