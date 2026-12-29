import { independentMovementSegments, type CharacterClipRef } from './character-clip-timing';
import { movementSegments } from './character-trajectory';
import { linkedSelection, removeClips } from './clip-edit';
import type { Shot, ShotRange } from './cinematography';
import { lightClipEdit, lightIntervals, type LightClipRef } from './light-timeline-edit';
import type { ModelObject } from './modeling';
import type { ObjectTrack } from './object-animation';
import { objectClipEdit } from './object-timeline-edit';
import { movementTrack } from './skeletal-trajectory';
import type { Softbox } from './softbox-motion';
import { spanBounds, type SpanEdge, type TimelineSpan } from './timeline-span';

export interface TimelineClip extends TimelineSpan {
  key: string;
  shot?: ShotRange;
  light?: LightClipRef;
  object?: CharacterClipRef;
}

export const shotKey = (id: string) => JSON.stringify(['shot', id]);
export const lightKey = (ref: LightClipRef) => JSON.stringify(['light', ref.id, ref.startMs]);
export const objectKey = (ref: CharacterClipRef) => JSON.stringify([ref.clipId ? 'clip' : 'path', ref.id, ref.clipId ?? ref.segmentId]);

export function timelineClips(ranges: ShotRange[], tracks: ObjectTrack[], models: ModelObject[], boxes: Softbox[]) {
  const entries: TimelineClip[] = ranges.map(shot => ({ key: shotKey(shot.shot.id), shot, startMs: shot.start, durationMs: shot.end - shot.start }));
  for (const track of tracks) {
    if (track.part) continue;
    const paths = movementSegments(movementTrack(track, models.find(model => model.objectId === track.id)));
    const actions = track.clips ?? [];
    for (const span of [...actions, ...independentMovementSegments(paths, actions)]) {
      const object = 'actionId' in span ? { id: track.id, clipId: span.id } : { id: track.id, segmentId: span.id };
      entries.push({ ...span, object, key: objectKey(object) });
    }
  }
  for (const box of boxes) for (const span of lightIntervals(box)) {
    const light = { id: box.objectId!, startMs: span.startMs };
    entries.push({ ...span, light, key: lightKey(light) });
  }
  return entries;
}

export function timelineClipEdit(entries: TimelineClip[], keys: Set<string>, focus: TimelineClip,
  ranges: ShotRange[], tracks: ObjectTrack[], models: ModelObject[], boxes: Softbox[], webDurationMs?: number) {
  const selected = entries.filter(entry => keys.has(entry.key));
  const shotIds = new Set(selected.flatMap(entry => entry.shot ? [entry.shot.shot.id] : []));
  const linked = linkedSelection(ranges, shotIds);
  const moving = entries.filter(entry => keys.has(entry.key) || (entry.shot && linked.has(entry.shot.shot.id)));
  const movingKeys = new Set(moving.map(entry => entry.key));
  const fixed = entries.filter(entry => !movingKeys.has(entry.key));
  const objects = selected.flatMap(entry => entry.object ?? []);
  const lights = selected.flatMap(entry => entry.light ?? []);
  const objectEdit = objectClipEdit(tracks, objects, models, focus, webDurationMs);
  const lightEdit = lightClipEdit(boxes, lights, focus);
  if (selected.length !== keys.size || (objects.length && !objectEdit) || (lights.length && !lightEdit)) return;
  const bounds = { min: Math.max(objectEdit?.bounds.min ?? 0, lightEdit?.bounds.min ?? 0),
    max: Math.min(objectEdit?.bounds.max ?? Infinity, lightEdit?.bounds.max ?? Infinity), minDuration: Math.max(objectEdit?.bounds.minDuration ?? 1, lightEdit?.bounds.minDuration ?? 1) };
  for (const item of moving) {
    if (!item.shot) continue;
    const limits = spanBounds(item, fixed.filter(other => other.shot?.shot.cameraId === item.shot!.shot.cameraId));
    bounds.min = Math.max(bounds.min, focus.startMs + limits.min - item.startMs);
    bounds.max = Math.min(bounds.max, focus.startMs + focus.durationMs + limits.max - item.startMs - item.durationMs);
  }
  function apply(freeShot: (r: ShotRange) => Shot, next?: TimelineSpan, edge?: SpanEdge) {
    const delta = next ? next.startMs - focus.startMs : 0;
    const softboxes = lightEdit?.apply(next, edge);
    if (lightEdit && !softboxes) return;
    const shots = !shotIds.size ? undefined : !next ? removeClips(ranges, shotIds) : ranges.map(r =>
      linked.has(r.shot.id) ? { ...(r.shot.gapFill ? freeShot(r) : r.shot), startMs: r.start + delta }
        : { ...r.shot, startMs: r.start });
    return { shots, objects: objectEdit?.apply(next, edge), softboxes };
  }
  return { bounds, moving, fixed, apply };
}

export function mappedClipTime(time: number, moving: TimelineSpan[], focus: TimelineSpan, next: TimelineSpan) {
  if (!moving.some(span => time >= span.startMs && time <= span.startMs + span.durationMs)) return time;
  if (next.durationMs === focus.durationMs) return time + next.startMs - focus.startMs;
  return next.startMs + (time - focus.startMs) / focus.durationMs * next.durationMs;
}
