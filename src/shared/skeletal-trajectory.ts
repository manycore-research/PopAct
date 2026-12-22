import type { ModelAction, ModelObject } from './modeling';
import {
  actionSourceTime, clipAction,
  objectPose,
  type ActionClip,
  type MovementSegment,
  type ObjectKey,
  type ObjectPose,
  type ObjectTrack
} from './object-animation';
import { trajectoryPosition } from './character-trajectory';
import { Mat4, Quat, tuple, Vec3 } from './spatial-math';
import type { Vector3 } from './project';

function hipChannel(action: ModelAction) {
  return action.channels.find((c) => /^(?:mixamorig[:_]?)?hips$/i.test(c.part));
}

// Hip translation is in the parent's axes. Project into the world ground plane
// before converting back, so a tilted rig keeps its vertical body motion.
function parentTransform(model: ModelObject, part: string, rotation: Vector3) {
  const root = new Quat().setFromEulerAngles(...rotation);
  const parents = [];
  let current = model.parts.find((p) => p.key === part);
  while (current?.attachTo) {
    current = model.parts.find((p) => p.key === current!.attachTo);
    if (current?.rotation) parents.push(current.rotation);
  }
  const scale = model.scale?.some(value => value !== 1) ? model.scale : undefined;
  const orientation = scale ? new Quat() : root;
  for (const angles of parents.reverse()) orientation.mul(new Quat().setFromEulerAngles(...angles));
  if (!scale) return orientation;
  return new Mat4().setTRS(Vec3.ZERO, root, new Vec3(...scale))
    .mul(new Mat4().setTRS(Vec3.ZERO, orientation, Vec3.ONE));
}

function horizontal(pose: ObjectPose, origin: Vector3, orientation: Mat4 | Quat) {
  const delta = new Vec3(...pose.position).sub(new Vec3(...origin));
  const world = orientation.transformVector(delta);
  world.y = 0;
  return world;
}

export function inPlaceHip(model: ModelObject, action: ModelAction, part: string, pose: ObjectPose, rotation: Vector3) {
  const channel = hipChannel(action);
  if (channel?.part !== part) return pose;
  const orientation = parentTransform(model, part, rotation);
  const delta = horizontal(pose, channel.keys[0].position, orientation);
  return { ...pose, position: tuple(new Vec3(...pose.position).sub(orientation.invert().transformVector(delta))) };
}

function fitTrajectory(samples: ObjectKey[]) {
  const retained = new Set([0, samples.length - 1]);
  function fit() {
    const keys = [...retained].sort((a, b) => a - b).map((i) => samples[i]);
    let segment = 0,
      error = 0,
      worst = -1;
    for (let i = 0; i < samples.length; i++) {
      if (retained.has(i)) continue;
      const sample = samples[i];
      while (segment < keys.length - 2 && keys[segment + 1].time < sample.time) segment++;
      const at = (sample.time - keys[segment].time) / (keys[segment + 1].time - keys[segment].time);
      const p = trajectoryPosition({ keys }, segment, at);
      const distance = Math.hypot(p[0] - sample.position[0], p[2] - sample.position[2], p[1] - sample.position[1]);
      if (distance > error) {
        error = distance;
        worst = i;
      }
    }
    return { keys, error, worst };
  }
  let result = fit();
  while (result.error > 0.03 && retained.size < 128) {
    retained.add(result.worst);
    result = fit();
  }
  if (result.error > 0.03) throw new RangeError('motion.trajectory-fit-failed');
  for (const i of [...retained].sort((a, b) => b - a).slice(1, -1)) {
    retained.delete(i);
    const candidate = fit();
    if (candidate.error <= 0.03) result = candidate;
    else retained.add(i);
  }
  return result.keys;
}

export function skeletalTrajectory(
  model: ModelObject,
  clip: ActionClip,
  origin: ObjectPose
): MovementSegment | undefined {
  const action = clipAction(model, clip);
  const channel = action && hipChannel(action);
  if (!action || !channel) return;
  const start = actionSourceTime(clip, action.durationMs, clip.startMs);
  const rate = clip.playbackRate ?? 1;
  const active = Math.min(clip.durationMs, (action.durationMs - start) / rate);
  if (active <= 0) return;
  const end = Math.min(clip.durationMs, Math.max(1, Math.round(active)));
  const times = new Set([0, end]);
  function addTime(source: number) {
    const t = Math.round((source - start) / rate);
    if (t > 0 && t < end) times.add(t);
  }
  channel.keys.forEach((k, i) => {
    addTime(k.time);
    if (i) addTime((channel.keys[i - 1].time + k.time) / 2);
  });
  const lane = { keys: channel.keys, pathMode: 'linear' as const };
  const first = objectPose(lane, start)!;
  const orientation = parentTransform(model, channel.part, origin.rotation);
  const basis = [Vec3.RIGHT, Vec3.UP, Vec3.BACK].map((v) => orientation.transformVector(v));
  const samples = [...times]
    .sort((a, b) => a - b)
    .map((t) => {
      const pose = objectPose(lane, start + (t === end ? active : t) * rate)!;
      const [dx, dy, dz] = pose.position.map((n, i) => n - first.position[i]);
      const position: Vector3 = [
        origin.position[0] + basis[0].x * dx + basis[1].x * dy + basis[2].x * dz,
        origin.position[1],
        origin.position[2] + basis[0].z * dx + basis[1].z * dy + basis[2].z * dz
      ];
      return { time: clip.startMs + t, position, rotation: origin.rotation };
    });
  const stationary = samples.every((k) => new Vec3(...k.position).distance(new Vec3(...origin.position)) <= 0.01);
  const keys = stationary
    ? [0, clip.durationMs].map((t) => ({ ...origin, time: clip.startMs + t }))
    : fitTrajectory(samples);
  return { id: clip.id, startMs: clip.startMs, durationMs: clip.durationMs, keys, pathMode: 'curve' };
}

const cache = new WeakMap<ObjectTrack, { model: ModelObject; result: ObjectTrack; failed: Set<string> }>();

export function retainsHipTranslation(track: ObjectTrack, clip: ActionClip) {
  return cache.get(track)?.failed.has(clip.id) ?? false;
}
export function movementTrack(track: ObjectTrack, model?: ModelObject, requireFit = false): ObjectTrack {
  if (!model || track.part || track.keys.length || !track.clips?.length) return track;
  const saved = cache.get(track);
  if (saved?.model === model) {
    if (requireFit && saved.failed.size) throw new RangeError('motion.trajectory-fit-failed');
    return saved.result;
  }
  const failed = new Set<string>();
  const segments = [...(track.segments ?? [])];
  for (const clip of track.clips) {
    if (
      clip.extractMovement === false ||
      segments.some(
        (s) =>
          s.id === clip.id || (clip.startMs < s.startMs + s.durationMs && s.startMs < clip.startMs + clip.durationMs)
      )
    )
      continue;
    const preceding = segments.filter((s) => s.startMs <= clip.startMs).at(-1);
    const origin = (preceding && objectPose({ keys: [], segments: [preceding] }, clip.startMs)) ?? model;
    let segment;
    try {
      segment = skeletalTrajectory(model, clip, origin);
    } catch (error) {
      if (requireFit || !(error instanceof RangeError) || error.message !== 'motion.trajectory-fit-failed') throw error;
      // An existing file can contain a source that exceeds the editable key
      // budget. Keep that clip's original skeletal playback available.
      failed.add(clip.id);
      continue;
    }
    if (segment) {
      segments.push(segment);
      segments.sort((a, b) => a.startMs - b.startMs);
    }
  }
  const result = segments.length === (track.segments?.length ?? 0) ? track : { ...track, segments };
  cache.set(track, { model, result, failed });
  return result;
}
