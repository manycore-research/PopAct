import type { Turn } from './film-handles';
import type { CameraView, Vector3 } from '../../shared/project';
import { eye, rad } from '../../shared/camera-geometry';
import { angles, movementSegments, reanchorTrajectory } from '../../shared/character-trajectory';
import { Quat, Vec3, tuple } from '../../shared/spatial-math';
import { objectPose, type ObjectFrame, type ObjectPose, type ObjectTrack } from '../../shared/object-animation';
import { editPropKey, propSegmentAt } from '../../shared/prop-keyframes';
import type { ShotAdjustment } from '../../shared/shot-notes';

export type ObjectAdjustment = Exclude<ShotAdjustment, { kind: 'framing' }>;
export type Gesture = ObjectAdjustment['kind'];

// Keep the world-space centre stationary even when the asset origin is at its base.
export function rotatedPosition(pose: ObjectPose, rotation: Vector3, center: Vector3, factor = 1): Vector3 {
  const offset = new Vec3(...center).sub(new Vec3(...pose.position));
  const delta = new Quat().setFromEulerAngles(...rotation).mul(new Quat().setFromEulerAngles(...pose.rotation).invert());
  return tuple(new Vec3(...center).sub(delta.transformVector(offset).mulScalar(factor)));
}

export function shiftValue(kind: Gesture, start: Vector3, pivot: Vector3, view: CameraView,
  dx: number, dy: number, height: number, control?: Turn | number): Vector3 {
  if (kind === 'scale') {
    const factor = typeof control === 'number' ? control : Math.min(10, Math.max(.1, Math.exp(dx / 160)));
    return start.map(v => v * factor) as Vector3;
  }
  const origin = new Vec3(...eye(view));
  const forward = new Vec3(...view.target).sub(origin).normalize();
  const yaw = view.yaw * rad;
  const corrected = view.rectified && Math.abs(view.pitch) < 89.9;
  if (corrected) forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  const right = new Vec3().cross(forward, corrected ? Vec3.UP : new Vec3(...(view.up ?? [0, 1, 0])));
  if (right.lengthSq() < 1e-12) right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  right.normalize();
  const up = new Vec3().cross(right, forward);
  if (kind === 'rotation') {
    const turn = typeof control === 'object'
      ? new Quat().setFromAxisAngle(new Vec3().addScaled(right, control.x).addScaled(up, control.y)
        .addScaled(forward, -control.z).normalize(), control.angle / rad)
      : new Quat().setFromAxisAngle(up, dx * .5).mul(new Quat().setFromAxisAngle(right, dy * .5));
    return angles(turn.mul(new Quat().setFromEulerAngles(...start)));
  }
  const depth = new Vec3(...pivot).sub(origin).dot(forward);
  const unit = 2 * Math.max(.01, depth) * Math.tan((view.fov ?? 45) * rad / 2) / Math.max(1, height);
  return tuple(new Vec3(...start).addScaled(right, dx * unit).addScaled(up, -dy * unit));
}

export const selectionHintMs = 360;

function selectionWeight(ms: number) {
  const smooth = (t: number) => t * t * (3 - 2 * t);
  if (ms <= 100) return smooth(ms / 100);
  if (ms <= 240) return 1 - 1.2 * smooth((ms - 100) / 140);
  return -.2 * (1 - smooth((ms - 240) / (selectionHintMs - 240)));
}

// Use a normalized viewport for a screen-relative nudge regardless of scene units.
export function sampleToolHint(frames: ObjectFrame[], id: string, pose: ObjectPose, view: CameraView, hint: Gesture | 'selection', t: number, center?: Vector3) {
  if (t <= 0 || t >= 1) return frames;
  const index = frames.findIndex(f => f.id === id && !f.part);
  const base = frames[index] ?? { id, ...pose };
  const next = frames.slice();
  const slot = index < 0 ? next.length : index;
  if (hint === 'selection') {
    const weight = selectionWeight(t * selectionHintMs);
    const factor = 1 + .04 * weight;
    // Post-multiply so a tilted object turns about its own vertical axis.
    const rotation = angles(new Quat().setFromEulerAngles(...base.rotation)
      .mul(new Quat().setFromAxisAngle(Vec3.UP, 5 * weight)));
    const position = center ? rotatedPosition(base, rotation, center, factor) : base.position;
    const scale = (base.scale ?? pose.scale ?? [1, 1, 1]).map(v => v * factor) as Vector3;
    next[slot] = { ...base, position, rotation, scale };
  } else {
    const pulse = Math.sin(Math.PI * t) ** 2;
    const start = base[hint] ?? pose[hint] ?? [1, 1, 1];
    const dx = hint === 'position' ? 17 : hint === 'rotation' ? 24 : 12;
    const value = shiftValue(hint, start, base.position, view, dx * pulse, hint === 'position' ? -5 * pulse : 0, 1000);
    next[slot] = { ...base, [hint]: value };
  }
  return next;
}

export function adjustedPose(base: ObjectPose, items: ObjectAdjustment[]): ObjectPose {
  const next = { ...base };
  for (const item of items) next[item.kind] = item.to;
  return next;
}

// Move the rest pose by the sampled delta. The existing scene edit reanchors animated props.
export function adjustedRest(rest: ObjectPose, pose: ObjectPose, changes: ObjectAdjustment[]) {
  const to = adjustedPose(pose, changes);
  const track = reanchorTrajectory({ id: '', keys: [{ ...rest, time: 0 }] }, pose, to);
  const { position, rotation, scale } = track.keys[0];
  return { position, rotation, scale };
}

export function adjustedTrack(root: ObjectTrack, items: ObjectAdjustment[], scale: Vector3) {
  let track = root;
  for (const item of items) {
    const time = item.timeMs;
    const segments = movementSegments(track);
    const segment = propSegmentAt(segments, time);
    if (!segment || track.hidden || track.clips?.length ||
        (item.kind === 'rotation' && segment.facePath)) return;
    const pose = objectPose(track, time);
    if (!pose) return;
    if (item.kind === 'scale') {
      track = { ...track, keys: [], segments: segments.map(s => s === segment
        ? { ...s, keys: s.keys.map(k => k.scale ? k : { ...k, scale }) } : s) };
    }
    const result = editPropKey(track, { ...pose, time, [item.kind]: item.to },
      { edit: 'write', preferred: segment.id, channel: item.kind === 'rotation' ? 'rotation' : 'position' });
    if (result.track === track) return;
    track = result.track;
  }
  return track;
}
