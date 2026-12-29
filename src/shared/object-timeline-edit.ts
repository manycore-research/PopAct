import { independentMovementSegments, type CharacterClipRef } from './character-clip-timing';
import { retimeCharacterSegment, writeCharacterSegment } from './character-motion-edit';
import { movementSegments } from './character-trajectory';
import type { ModelObject } from './modeling';
import type { ActionClip, ObjectTrack } from './object-animation';
import { movementTrack } from './skeletal-trajectory';
import { spanBounds, type SpanEdge, type TimelineSpan } from './timeline-span';

// Cropping preserves local animation time at the playhead. Edge dragging instead stretches the clip.
export function trimActionClip(clip: ActionClip, time: number, edge: 'start' | 'end') {
  const at = Math.round(time);
  const duration = at - clip.startMs;
  if (duration <= 0 || duration >= clip.durationMs) return;
  const { start, end } = clip.sourceWindow ?? { start: 0, end: 1 };
  const cut = start + (end - start) * duration / clip.durationMs;
  if (cut <= start || cut >= end) return;
  return edge === 'start'
    ? { ...clip, startMs: at, durationMs: clip.durationMs - duration, sourceWindow: { start: cut, end } }
    : { ...clip, durationMs: duration, sourceWindow: { start, end: cut } };
}

export function objectClipEdit(tracks: ObjectTrack[], refs: CharacterClipRef[], models: ModelObject[], focus: TimelineSpan, webDurationMs?: number) {
  let minShift = -Infinity, maxShift = Infinity, minDuration = 1;
  const edits = new Map<ObjectTrack, (next?: TimelineSpan, edge?: SpanEdge) => ObjectTrack>();
  for (const id of new Set(refs.map(ref => ref.id))) {
    const root = tracks.find(track => track.id === id && !track.part);
    if (!root) return;
    const model = models.find(item => item.objectId === id);
    const paths = movementSegments(movementTrack(root, model));
    const actions = root.clips ?? [];
    const separate = independentMovementSegments(paths, actions);
    const selected = refs.filter(ref => ref.id === id);
    const clips = actions.filter(clip => selected.some(ref => ref.clipId === clip.id));
    const segments = paths.filter(path => selected.some(ref => ref.segmentId === path.id) ||
      (!separate.includes(path) && clips.some(clip => clip.id === path.id)));
    if (selected.some(ref => !clips.some(c => c.id === ref.clipId) && !segments.some(s => s.id === ref.segmentId))) return;
    const fixedActions = actions.filter(item => !clips.includes(item));
    const fixedPaths = paths.filter(item => !segments.includes(item));
    const stacked = separate.some(path => actions.some(clip => clip.startMs < path.startMs + path.durationMs && path.startMs < clip.startMs + clip.durationMs));
    for (const item of [...clips, ...segments]) {
      const neighbors = webDurationMs !== undefined
        ? 'actionId' in item ? fixedActions.filter(c => c.webChannel === item.webChannel) : fixedPaths
        : stacked ? ('actionId' in item ? fixedActions : fixedPaths) : [...fixedActions, ...fixedPaths];
      const limits = spanBounds(item, neighbors, root.pendingPositionKeys?.map(key => key.time));
      minShift = Math.max(minShift, limits.min - item.startMs);
      maxShift = Math.min(maxShift, Math.min(limits.max, webDurationMs ?? Infinity) - item.startMs - item.durationMs);
      if (!('actionId' in item)) minDuration = Math.max(minDuration, item.keys.length - 1, (item.rotationKeys?.length ?? 0) - 1);
    }
    edits.set(root, (next, edge) => {
      const timing = (item: TimelineSpan) => ({
        startMs: item.startMs + (next!.startMs - focus.startMs),
        durationMs: edge ? next!.durationMs : item.durationMs
      });
      let result = root;
      for (const path of segments) {
        // Extracted skeletal motion follows its action automatically until explicitly edited.
        if (clips.some(clip => clip.id === path.id) && !movementSegments(root).some(p => p.id === path.id)) continue;
        if (!next) {
          result = writeCharacterSegment(result, { ...path, keys: [], rotationKeys: [], heldPose: undefined });
        } else {
          const span = timing(path);
          result = writeCharacterSegment(result, retimeCharacterSegment(path, span.startMs, span.durationMs));
        }
      }
      return { ...result, clips: result.clips?.flatMap(clip => {
        if (!clips.some(item => item.id === clip.id)) return [clip];
        if (!next) return [];
        const span = timing(clip);
        const playbackRate = edge && (webDurationMs === undefined || clip.playbackRate !== undefined) ? (clip.playbackRate ?? 1) * clip.durationMs / span.durationMs : clip.playbackRate;
        return [{ ...clip, ...span, playbackRate }];
      }) };
    });
  }
  if (!edits.size) return;
  return {
    bounds: { min: focus.startMs + minShift, max: focus.startMs + focus.durationMs + maxShift, minDuration },
    apply: (next?: TimelineSpan, edge?: SpanEdge) => tracks.map(track => edits.get(track)?.(next, edge) ?? track)
  };
}
