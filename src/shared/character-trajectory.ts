import { Quat, Vec3 as Vec, tuple } from './spatial-math';
import type { MovementSegment, ObjectKey, ObjectPose, ObjectTrack } from './object-animation';
import type { Vector3 } from './project';

const mix = (a: Vector3, b: Vector3, u: number): Vector3 =>
  [a[0]*(1-u)+b[0]*u, a[1]*(1-u)+b[1]*u, a[2]*(1-u)+b[2]*u];
const reflect = (a: Vector3, b: Vector3): Vector3 => [2*a[0]-b[0], 2*a[1]-b[1], 2*a[2]-b[2]];
const distance = (a: Vector3, b: Vector3) => Math.hypot(a[0]-b[0], a[2]-b[2], a[1]-b[1]);

// Recursive interpolation at centripetal Catmull–Rom knot times. The trajectory fitter
// uses the same arithmetic as playback when choosing its worst-error sample.
export function trajectoryPosition(track: Pick<ObjectTrack, 'keys' | 'pathMode'>, start: number, u: number): Vector3 {
  const keys = track.keys;
  const a = keys[start].position, b = keys[start+1].position;
  if (track.pathMode === 'linear' || keys.length === 2 || distance(a,b) <= 1e-6) return mix(a,b,u);
  const before = keys[start-1]?.position, after = keys[start+2]?.position;
  const p = before && distance(before,a) > 1e-6 ? before : reflect(a,b);
  const q = after && distance(after,b) > 1e-6 ? after : reflect(b,a);
  const t1 = Math.sqrt(distance(a,p)), t2 = t1 + Math.sqrt(distance(b,a)), t3 = t2 + Math.sqrt(distance(q,b));
  const t = t1 + Math.max(0, Math.min(1,u))*(t2-t1);
  const blend = (left: Vector3, right: Vector3, from: number, to: number) => mix(left,right,(t-from)/(to-from));
  const x = blend(p,a,0,t1), y = blend(a,b,t1,t2), z = blend(b,q,t2,t3);
  return blend(blend(x,y,0,t2), blend(y,z,t1,t3), t1,t2);
}

const lines = new WeakMap<ObjectTrack, Vector3[]>();
export function trajectoryLine(track: ObjectTrack) {
  let points = lines.get(track);
  if (!points) {
    points = track.keys.slice(0, 1).map(k => k.position);
    const steps = track.pathMode !== 'linear' && track.keys.length > 2 ? 20 : 1;
    for (let i = 1; i < track.keys.length; i++)
      for (let n = 1; n <= steps; n++) points.push(trajectoryPosition(track, i - 1, n / steps));
    lines.set(track, points);
  }
  return points;
}

export const trajectoryPresets = { straight: 'camera.straight', 's-curve': 'camera.sCurve', semicircle: 'camera.semicircle' } as const;
export function horizontalFacing(rotation: Vector3) {
  const forward = new Quat().setFromEulerAngles(...rotation).transformVector(Vec.BACK);
  return Math.hypot(forward.x, forward.z) > 1e-6 ? forward : undefined;
}
export function characterTrajectory(id: string, pose: ObjectPose, shape: keyof typeof trajectoryPresets,
  start: number, duration: number, previous?: ObjectTrack): ObjectTrack {
  const steps = shape === 'straight' ? 1 : Math.min(4, duration);
  const keys = Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const x = shape === 'semicircle' ? 1 - Math.cos(Math.PI * t) : 2 * t;
    const z = shape === 'straight' ? 0 : shape === 'semicircle' ? Math.sin(Math.PI * t) : Math.sin(2 * Math.PI * t) * 0.5;
    const position: Vector3 = [pose.position[0] + x, pose.position[1], pose.position[2] + z];
    return { time: start + Math.round(duration * t), position, rotation: pose.rotation };
  });
  const forward = horizontalFacing(pose.rotation);
  const first = keys.find(k => Math.hypot(k.position[0]-pose.position[0], k.position[2]-pose.position[2]) > 1e-8);
  if (first) {
    if (!forward) throw new Error('motion.no-horizontal-facing');
    const turn = Math.atan2(forward.x, forward.z) -
      Math.atan2(first.position[0]-pose.position[0], first.position[2]-pose.position[2]);
    for (const key of keys) {
      const dx = key.position[0] - pose.position[0], dz = key.position[2] - pose.position[2];
      key.position = [pose.position[0]+dx*Math.cos(turn)+dz*Math.sin(turn), pose.position[1],
        pose.position[2]-dx*Math.sin(turn)+dz*Math.cos(turn)];
    }
  }
  return { ...previous, id, keys, pathMode: shape === 'straight' ? 'linear' : 'curve' };
}


export function movementSegments(root: ObjectTrack): MovementSegment[] {
  if (root.segments?.length) return root.segments;
  if (!root.keys.length) return [];
  const startMs = root.keys[0].time;
  return [{ id: 'original', keys: root.keys, startMs, durationMs: Math.max(1, root.keys.at(-1)!.time - startMs),
    pathMode: root.pathMode, rotationMode: root.rotationMode, facePath: root.facePath }];
}

function orientation(rotation: Vector3) { return new Quat().setFromEulerAngles(...rotation); }
export function angles(q: Quat): Vector3 {
  // Preserve the authored ZYX convention, including which axis is held at a pole.
  const x = q.transformVector(Vec.RIGHT), y = q.transformVector(Vec.UP), z = q.transformVector(Vec.BACK);
  const degrees = 180 / Math.PI;
  const horizontal = Math.hypot(x.x, x.y);
  const pitch = Math.atan2(-x.z, horizontal) * degrees;
  if (horizontal < 1e-10) return [0, pitch, Math.atan2(-y.x, y.y) * degrees];
  return [Math.atan2(y.z, z.z) * degrees, pitch, Math.atan2(x.y, x.x) * degrees];
}

// Apply an editor drag measured at the evaluated pose to the authored placement.
export function rotatedAnchor(original: Vector3, from: Vector3, to: Vector3) {
  return angles(orientation(to).mul(orientation(from).invert()).mul(orientation(original)));
}

export function reanchorTrajectory(track: ObjectTrack, from: ObjectPose, to: ObjectPose): ObjectTrack {
  const turn = from.rotation.some((v, i) => v !== to.rotation[i])
    ? orientation(to.rotation).mul(orientation(from.rotation).invert()) : undefined;
  if (!turn && from.position.every((v, i) => v === to.position[i])) return track;
  const origin = new Vec(...from.position), destination = new Vec(...to.position);
  const transformPose = <T extends ObjectPose>(key: T, mode = track.rotationMode): T => {
    const offset = new Vec(...key.position).sub(origin);
    let rotation = key.rotation;
    if (turn) {
      turn.transformVector(offset, offset);
      rotation = angles(new Quat().mul2(turn, orientation(key.rotation)));
      if (mode === 'euler') {
        const nearest = (v: Vector3) => v.map((n, i) => n + 360 * Math.round((key.rotation[i] - n) / 360)) as Vector3;
        const a = nearest(rotation), b = nearest([rotation[0] + 180, 180 - rotation[1], rotation[2] + 180]);
        const delta = (v: Vector3) => Math.hypot(...v.map((n, i) => n - key.rotation[i]));
        rotation = delta(a) <= delta(b) ? a : b;
      }
    }
    return { ...key, position: tuple(offset.add(destination)), rotation };
  };
  const transformKeys = (keys: ObjectKey[], mode = track.rotationMode) => keys.map(k => transformPose(k, mode));
  return { ...track, keys: transformKeys(track.keys),
    ...(track.pendingPositionKeys && { pendingPositionKeys: transformKeys(track.pendingPositionKeys) }), ...(track.segments && { segments: track.segments.map(segment => ({
    ...segment, keys: transformKeys(segment.keys, segment.rotationMode),
    ...(segment.heldPose && { heldPose: transformPose(segment.heldPose, segment.rotationMode) }),
    ...(segment.rotationKeys && { rotationKeys: transformKeys(segment.rotationKeys.map(k => ({ ...k, position: from.position })),
      segment.rotationMode).map(({ time, rotation }) => ({ time, rotation })) })
  })) }) };
}

export function pathMidpoint(points: Vector3[]) {
  const lengths = points.slice(1).map((p, i) => Math.hypot(...p.map((v, j) => v - points[i][j])));
  let remaining = lengths.reduce((sum, n) => sum + n, 0) / 2;
  for (const [i, length] of lengths.entries()) {
    if (remaining <= length && length > 0)
      return points[i].map((v, j) => v + (points[i + 1][j] - v) * remaining / length) as Vector3;
    remaining -= length;
  }
  return points[0];
}
