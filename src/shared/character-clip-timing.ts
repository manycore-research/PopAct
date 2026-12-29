import { movementSegments } from './character-trajectory';
import { retimeCharacterSegment, writeCharacterSegment } from './character-motion-edit';
import type { ActionClip, MovementSegment, ObjectTrack } from './object-animation';

export interface ActionOwner {
  objectId: string;
  name: string;
  actions?: { id: string; name: string; durationMs: number }[];
}

export interface CharacterClipRef {
  id: string;
  clipId?: string;
  segmentId?: string;
}

export function sameCharacterClip(a: CharacterClipRef, b: CharacterClipRef) {
  return a.id === b.id && a.clipId === b.clipId && a.segmentId === b.segmentId;
}

interface Span { startMs: number; durationMs: number }
function coupled(clip: ActionClip, path: MovementSegment) {
  return clip.id === path.id && clip.startMs === path.startMs && clip.durationMs === path.durationMs;
}

export function independentMovementSegments(paths: MovementSegment[], clips: ActionClip[]) {
  return paths.filter(path => !clips.some(clip => coupled(clip, path)));
}

export function characterRate(tracks: ObjectTrack[], ref: CharacterClipRef, fittedSources?: ActionOwner[]) {
  const root = tracks.find(track => !track.part && track.id === ref.id);
  if (!root) return;
  if (ref.clipId) {
    const clip = root.clips?.find(item => item.id === ref.clipId);
    if (clip) {
      if (clip.playbackRate !== undefined || !fittedSources) return clip.playbackRate ?? 1;
      return characterBaseDuration(clip, fittedSources.find(owner => owner.objectId === ref.id)) / clip.durationMs;
    }
  } else {
    const path = movementSegments(root).find(item => item.id === ref.segmentId);
    if (path) return (path.baseDurationMs ?? path.durationMs) / path.durationMs;
  }
}

export function characterBaseDuration(item: ActionClip | MovementSegment, model?: ActionOwner) {
  if (!('actionId' in item)) return item.baseDurationMs ?? item.durationMs;
  const source = model?.actions?.find(action => action.id === item.actionId);
  return source ? source.durationMs * ((item.sourceWindow?.end ?? 1) - (item.sourceWindow?.start ?? 0))
    : item.durationMs * (item.playbackRate ?? 1);
}

export function actionLanes(clips: ActionClip[]) {
  const lanes = new Map<string | undefined, ActionClip[]>();
  for (const clip of clips) {
    const lane = lanes.get(clip.webChannel);
    if (lane) lane.push(clip);
    else lanes.set(clip.webChannel, [clip]);
  }
  return [...lanes.values()];
}

// Each lane retains its gaps between consecutive selected clips. An unselected
// clip anchors the next run. Validate every lane before returning the transaction.
export function retimeCharacterClips(tracks: ObjectTrack[], refs: CharacterClipRef[], timing: number | { durationMs: number }, time: number,
  models: ActionOwner[] = [], webDurationMs?: number) {
  if (!refs.length) return;
  if (typeof timing === 'number' && (!Number.isFinite(timing) || timing < .5 || timing > 2)) return;
  if (typeof timing !== 'number' && refs.length !== 1) return;
  const mapped = new Map<CharacterClipRef, { before: Span; after: Span }>();
  const result = [...tracks];
  for (const id of new Set(refs.map(ref => ref.id))) {
    const index = tracks.findIndex(track => !track.part && track.id === id);
    const root = tracks[index];
    if (!root || root.hidden) return;
    const model = models.find(model => model.objectId === id);
    let next = root;
    const changes = new Map<ActionClip | MovementSegment, Span>();
    const paths = movementSegments(root);
    const actions = root.clips ?? [];
    const separate = independentMovementSegments(paths, actions);
    const stacked = separate.some(path => actions.some(action =>
      path.startMs < action.startMs + action.durationMs && action.startMs < path.startMs + path.durationMs));
    // Web actions can overlap paths and other channels, but not another clip on the same channel.
    const lanes = webDurationMs !== undefined
      ? [separate, ...actionLanes(actions)]
      : stacked ? [actions, separate] : [[...actions, ...separate].sort((a,b) => a.startMs - b.startMs)];
    for (const lane of lanes) {
      let offset = 0;
      for (const item of lane) {
        const ref = refs.find(ref => ref.id === id &&
          ('actionId' in item ? ref.clipId === item.id : ref.segmentId === item.id));
        if (!ref) { offset = 0; continue; }
        const base = characterBaseDuration(item, model);
        const after = { startMs: item.startMs + offset, durationMs: typeof timing === 'number' ? Math.round(base / timing) : timing.durationMs };
        changes.set(item, after);
        mapped.set(ref, { before: item, after });
        offset += after.durationMs - item.durationMs;
      }
    }
    for (const clip of actions) {
      const path = paths.find(item => coupled(clip, item));
      const span = changes.get(clip);
      if (path && span) changes.set(path, span);
    }
    for (const lane of [...lanes, paths]) {
      let end = 0;
      for (const item of lane) {
        const span = changes.get(item) ?? item;
        if (!Number.isSafeInteger(span.durationMs) || span.durationMs < 1 || span.durationMs > 600000 || span.startMs < end) return;
        end = span.startMs + span.durationMs;
        if (!Number.isSafeInteger(end) || (changes.has(item) && end > (webDurationMs ?? Infinity))) return;
        if (changes.has(item) && root.pendingPositionKeys?.some(key => key.time >= span.startMs && key.time <= end)) return;
      }
    }
    for (const path of paths) {
      const span = changes.get(path);
      if (!span) continue;
      if (span.durationMs < Math.max(path.keys.length - 1, (path.rotationKeys?.length ?? 0) - 1)) return;
      next = writeCharacterSegment(next, retimeCharacterSegment(path, span.startMs, span.durationMs));
    }
    const clips = root.clips?.map(clip => changes.has(clip)
      ? { ...clip, ...changes.get(clip), playbackRate: typeof timing === 'number' ? timing : characterBaseDuration(clip, model) / timing.durationMs } : clip);
    result[index] = { ...next, clips: clips?.sort((a, b) => a.startMs - b.startMs) };
  }
  if (mapped.size !== refs.length) return;
  const focus = [...refs].reverse().map(ref => mapped.get(ref)!).find(({ before }) => before.startMs <= time && time <= before.startMs + before.durationMs);
  const cursor = focus ? focus.after.startMs + Math.round((time - focus.before.startMs) * focus.after.durationMs / focus.before.durationMs) : time;
  return { tracks: result, time: cursor };
}
