import { inPlaceHip, movementTrack, retainsHipTranslation } from './skeletal-trajectory';
import { angles, trajectoryPosition } from './character-trajectory';
import { Quat, Vec3 } from './spatial-math';
import type { ModelAction, ModelObject } from './modeling';
import type { StudioProject, Vector3 } from './project';

export interface ObjectPose {
  position: Vector3;
  rotation: Vector3;
  scale?: Vector3;
}
export interface ObjectKey extends ObjectPose {
  time: number;
}
export interface ActionClip {
  webChannel?: string;
  channels?: ModelAction['channels'];
  extractMovement?: boolean;
  id: string;
  actionId: string;
  sourceWindow?: { start: number; end: number };
  playbackRate?: number;
  startMs: number;
  durationMs: number;
}
export interface MovementSegment {
  heldPose?: ObjectPose;
  baseDurationMs?: number;
  preset?: 'straight' | 's-curve' | 'semicircle';
  id: string;
  startMs: number;
  durationMs: number;
  keys: ObjectKey[];
  rotationKeys?: { time: number; rotation: Vector3 }[];
  pathMode?: 'linear' | 'curve';
  facePath?: boolean;
  rotationMode?: 'quaternion' | 'euler';
}
export interface ObjectTrack {
  pendingPositionKeys?: ObjectKey[];
  segments?: MovementSegment[];
  pathMode?: 'linear' | 'curve';
  facePath?: boolean;
  rotationMode?: 'quaternion' | 'euler';
  clips?: ActionClip[];
  id: string;
  part?: string;
  hidden?: boolean;
  keys: ObjectKey[];
}
export interface ObjectFrame extends ObjectPose {
  id: string;
  part?: string;
}

// Tracks are ordered on load and edit. Return items.length when no entry matches.
function firstMatchingIndex<T>(items: readonly T[], matches: (item: T) => boolean) {
  let low = 0, high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (matches(items[mid])) high = mid;
    else low = mid + 1;
  }
  return low;
}

export function movementAt(segments: MovementSegment[], time: number) {
  return segments[Math.max(0, firstMatchingIndex(segments, segment => segment.startMs > time) - 1)];
}

export function objectPose(track: Pick<ObjectTrack, 'keys' | 'hidden' | 'pathMode' | 'facePath' | 'rotationMode' | 'segments'>, time: number): ObjectPose | undefined {
  if (track.hidden) return;
  if (track.segments?.length) {
    const segment = movementAt(track.segments, time);
    const pose = objectPose(segment, time) ?? segment.heldPose;
    if (!pose || !segment.rotationKeys?.length || segment.facePath) return pose;
    const rotations = segment.rotationKeys;
    const next = firstMatchingIndex(rotations, k => k.time > time);
    const a = rotations[Math.max(0, next - 1)], b = rotations[Math.min(next, rotations.length - 1)];
    const rotation = a === b || a.time === time ? a.rotation : interpolateObjectRotation(a.rotation, b.rotation,
      (time - a.time) / (b.time - a.time), segment.rotationMode);
    return { ...pose, rotation };
  }
  if (!track.keys.length) return;
  const keys = track.keys;
  if (keys.length === 1) return keys[0];
  const next = firstMatchingIndex(keys, key => key.time > time);
  if (!track.facePath) {
    if (next === 0) return keys[0];
    if (next === keys.length || keys[next - 1].time === time) return keys[next - 1];
  }
  const end = Math.max(1, Math.min(next, keys.length - 1));
  const a = keys[end - 1], b = keys[end];
  const u = Math.max(0, Math.min(1, (time - a.time) / (b.time - a.time)));
  const position = trajectoryPosition(track, end - 1, u);
  const rotation = track.facePath ? facingRotation(track, end - 1, u)
    : interpolateObjectRotation(a.rotation, b.rotation, u, track.rotationMode);
  const from = a.scale, to = b.scale;
  const scale = from && to ? from.map((value, i) => value + (to[i] - value) * u) as Vector3 : from ?? to;
  return { position, rotation, ...(scale && { scale }) };
}
function interpolateObjectRotation(a: Vector3, b: Vector3, u: number, mode: ObjectTrack['rotationMode']): Vector3 {
  if (mode === 'euler') return a.map((v, i) => v + (b[i] - v) * u) as Vector3;
  const left = new Quat().setFromEulerAngles(...a);
  const right = new Quat().setFromEulerAngles(...b);
  if (left.dot(right) < 0) right.mulScalar(-1);
  // Match the reference's small-angle normalized lerp, including fractional seeks.
  if (left.dot(right) > 0.9995)
    return angles(new Quat(left.x + (right.x - left.x) * u, left.y + (right.y - left.y) * u,
      left.z + (right.z - left.z) * u, left.w + (right.w - left.w) * u).normalize());
  return angles(new Quat().slerp(left, right, u).normalize());
}

function facingRotation(track: Pick<ObjectTrack, 'keys' | 'pathMode'>, segment: number, u: number): Vector3 {
  const base = track.keys[0].rotation;
  const orientation = new Quat().setFromEulerAngles(...base);
  const forward = orientation.transformVector(Vec3.BACK);
  if (Math.hypot(forward.x, forward.z) < 1e-8) return base;
  for (let i = segment; i >= 0; i--) {
    if (track.keys[i].position.every((v, k) => v === track.keys[i + 1].position[k])) continue;
    const entry = i === segment ? u : 1;
    for (let step = 0; step <= 64; step++) {
      const at = Math.max(0, entry - step / 64);
      const a = trajectoryPosition(track, i, Math.max(0, at - 1e-4));
      const b = trajectoryPosition(track, i, Math.min(1, at + 1e-4));
      const dx = b[0] - a[0], dz = b[2] - a[2];
      if (Math.hypot(dx, dz) > 1e-8) {
        if (base[0] === 0 && base[2] === 0) return [0, Math.atan2(dx, dz) * 180 / Math.PI, 0];
        const yaw = Math.atan2(dx, dz) - Math.atan2(forward.x, forward.z);
        const turn = new Quat().setFromAxisAngle(Vec3.UP, yaw * 180 / Math.PI);
        return angles(turn.mul(orientation));
      }
      if (at === 0) break;
    }
  }
  return base;
}

export function clipAction(model: ModelObject | undefined, clip: ActionClip) {
  const action = model?.actions?.find(item => item.id === clip.actionId);
  return action && clip.channels ? { ...action, channels: clip.channels } : action;
}

export function actionSourceTime(clip: ActionClip, duration: number, time: number) {
  const local = Math.max(0, Math.min(clip.durationMs, time - clip.startMs));
  const window = clip.sourceWindow;
  const span = window ? window.end - window.start : 1;
  const offset = window ? clip.durationMs * window.start / span : 0;
  const rate = clip.playbackRate ?? 1;
  return Math.min(duration, (offset + local) * rate);
}

// Muting the object also suppresses its part tracks without changing their individual settings.
export function activeObjectTracks(tracks: readonly ObjectTrack[] = []): readonly ObjectTrack[] {
  if (!tracks.some(track => track.hidden)) return tracks;
  const muted = new Set(tracks.filter(track => !track.part && track.hidden).map(track => track.id));
  return tracks.filter(track => !track.hidden && !muted.has(track.id));
}

export function objectFrames(tracks: readonly ObjectTrack[] | undefined, time: number, models?: readonly ModelObject[]): ObjectFrame[] {
  const frames: ObjectFrame[] = [];
  const overrides = new Map<string, Set<string>>();
  const active = activeObjectTracks(tracks);
  for (const track of active) {
    const pose = objectPose(movementTrack(track, models?.find(m => m.objectId === track.id)), time);
    if (!pose) continue;
    frames.push({ id: track.id, part: track.part, position: pose.position, rotation: pose.rotation,
      ...(pose.scale && { scale: pose.scale }) });
    if (track.part) {
      const parts = overrides.get(track.id) ?? new Set<string>();
      parts.add(track.part);
      overrides.set(track.id, parts);
    }
  }
  for (const track of active) {
    if (!track.clips?.length) continue;
    // Hold the opening pose before the first clip and the preceding endpoint in gaps.
    const next = firstMatchingIndex(track.clips, clip => clip.startMs > time);
    const clip = track.clips[Math.max(0, next - 1)];
    const model = models?.find(m => m.objectId === track.id);
    const action = clipAction(model, clip);
    if (!model || !action) continue;
    const sourceTime = actionSourceTime(clip, action.durationMs, time);
    const basis = objectPose(movementTrack(track, model), clip.startMs)?.rotation ?? model.rotation;
    for (const channel of action.channels) {
      if (overrides.get(track.id)?.has(channel.part)) continue;
      const sampled = objectPose({ ...channel, pathMode: 'linear' }, sourceTime)!;
      const pose = retainsHipTranslation(track, clip) ? sampled : inPlaceHip(model, action, channel.part, sampled, basis);
      frames.push({ id: track.id, part: channel.part, position: pose.position, rotation: pose.rotation });
    }
  }
  return frames;
}

export function objectTimelineEnd(tracks: readonly ObjectTrack[] = []) {
  return activeObjectTracks(tracks).reduce((end, track) => {
    const last = track.clips?.at(-1);
    const movement = track.segments?.at(-1);
    return Math.max(end, movement ? movement.startMs + movement.durationMs : 0, track.keys.at(-1)?.time ?? 0, last ? last.startMs + last.durationMs : 0);
  }, 0);
}

export function validActionBindings(scene: StudioProject) {
  return (scene.cinematography?.objects ?? []).every(track => {
    if (!track.clips?.length) return true;
    if (scene.webScene) {
      const binding = scene.webScene.objects.find(o => o.objectId === track.id);
      return track.clips.every(clip => !clip.channels && binding?.actions.some(a => a.id === clip.actionId));
    }
    if (track.clips.some(clip => clip.webChannel)) return false;
    const actions = scene.modeling?.objects.find(model => model.objectId === track.id)?.actions;
    return track.clips.every(clip => {
      const source = actions?.find(action => action.id === clip.actionId);
      if (!source || !clip.channels) return !!source;
      const parts = new Set(source.channels.map(channel => channel.part));
      return clip.channels.every(channel => parts.delete(channel.part) && channel.keys.every((key, i, keys) =>
        key.time <= source.durationMs && (!i || key.time > keys[i - 1].time)));
    });
  });
}

export function placeActionClip(clips: ActionClip[], item: ActionClip) {
  const others = clips.filter(c => c.id !== item.id);
  let startMs = Math.max(0, Math.round(item.startMs));
  for (const clip of others) {
    if (clip.webChannel !== item.webChannel) continue;
    if (startMs + item.durationMs <= clip.startMs) break;
    startMs = Math.max(startMs, clip.startMs + clip.durationMs);
  }
  return [...others, { ...item, startMs }].sort((a, b) => a.startMs - b.startMs);
}

export function replaceMovement(root: ObjectTrack, segment: MovementSegment) {
  const segments = [...(root.segments ?? []).filter(s => s.id !== segment.id), segment].sort((a,b) => a.startMs-b.startMs);
  return { ...root, segments };
}

export function setActionClips(tracks: ObjectTrack[], id: string, clips: ActionClip[]) {
  const root = tracks.find(track => track.id === id && !track.part);
  const result = tracks.filter(track => track !== root);
  if (clips.length || root?.pendingPositionKeys?.length || root?.keys.length || root?.segments?.length) result.push({ keys: [], ...root, id, clips });
  return result;
}

export function setObjectKey(
  tracks: ObjectTrack[],
  id: string,
  part: string | undefined,
  time: number,
  pose?: ObjectPose,
  segmentId?: string
) {
  const existing = tracks.find((t) => t.id === id && t.part === part);
  if (existing?.segments?.length) {
    const segment = segmentId ? existing.segments.find(s => s.id === segmentId) : movementAt(existing.segments, time);
    if (!segment || time < segment.startMs || time > segment.startMs + segment.durationMs) return tracks;
    const keys = segment.keys.filter(k => k.time !== time);
    if (pose) keys.push({ ...pose, time });
    keys.sort((a,b) => a.time - b.time);
    const segments = existing.segments.flatMap(s => s !== segment ? [s] : keys.length ? [{ ...s, keys }] : []);
    const clips = !keys.length ? existing.clips?.map(c => c.id === segment.id ? { ...c, extractMovement:false } : c) : existing.clips;
    return tracks.flatMap(t => t !== existing ? [t] : segments.length || clips?.length ? [{ ...t, segments, clips }] : []);
  }
  const updated: ObjectTrack = { ...existing, id, part, keys: (existing?.keys ?? []).filter((k) => k.time !== time) };
  if (pose) updated.keys.push({ ...pose, time });
  updated.keys.sort((a, b) => a.time - b.time);
  const result = tracks.filter((t) => t !== existing);
  return updated.keys.length || updated.clips?.length ? [...result, updated] : result;
}
