import { Quat, Vec3 as Vec, curvePoint, curveTimeProgress, tuple } from './spatial-math';
import { aimed, cameraRoll, eye, inspectorRotation, orientation, rad, withCameraRoll, withEye } from './camera-geometry';
import type { LensEasing, Shot, ShotKey } from './cinematography';
import type { CameraView, Vector3 } from './project';

function angles(q: Quat, previous?: Vec) {
  const x = q.transformVector(Vec.RIGHT),
    y = q.transformVector(Vec.UP),
    z = q.transformVector(Vec.BACK);
  const cos = Math.hypot(x.x, y.x),
    pole = cos < 1e-10;
  const a = new Vec(
    pole ? Math.atan2(y.z, y.y) : Math.atan2(-z.y, z.z),
    Math.atan2(z.x, cos),
    pole ? 0 : Math.atan2(-y.x, x.x)
  );
  if (!previous) return a;
  const unwrap = (v: number, p: number) => p + Math.atan2(Math.sin(v - p), Math.cos(v - p));
  if (pole) {
    const sign = Math.sign(z.x),
      combined = previous.x + sign * previous.z,
      delta = unwrap(a.x, combined) - combined;
    return new Vec(previous.x + delta / 2, unwrap(a.y, previous.y), previous.z + (sign * delta) / 2);
  }
  const wrap = (v: Vec) => new Vec(unwrap(v.x, previous.x), unwrap(v.y, previous.y), unwrap(v.z, previous.z));
  const first = wrap(a),
    second = wrap(new Vec(a.x + Math.PI, Math.PI - a.y, a.z + Math.PI));
  return first.distanceSq(previous) <= second.distanceSq(previous) ? first : second;
}
const rotation = (angles: Vec) => inspectorRotation(angles.x / rad, angles.y / rad, angles.z / rad);
const horizontal = (view: CameraView, aspect: number, fallback = 45) =>
  (2 * Math.atan(Math.tan(((view.fov ?? fallback) * rad) / 2) * aspect)) / rad;
const mix = (a: number, b: number, u: number) => a + (b - a) * u;

// Use the Studio compiler's 30 fps knots, then refine position independently from lens and orientation.
export function compileSamples(duration: number, evaluate: (time: number) => CameraView, aspect: number, startMs = 0): ShotKey[] {
  const times = new Set([0, duration]);
  for (let i = 1; i < Math.ceil((duration * 30) / 1000); i++) times.add(Math.round((i * 1000) / 30));
  const positions = new Set(times),
    cache = new Map<number, CameraView>();
  function get(ms: number) {
    let v = cache.get(ms);
    if (!v) {
      v = evaluate(ms);
      cache.set(ms, v);
    }
    return v;
  }
  let warned = false;
  function refine(a: number, b: number, spatial: boolean) {
    const left = get(a),
      right = get(b);
    for (const u of [0.25, 0.5, 0.75]) {
      const exact = get(mix(a, b, u));
      let exceeds: boolean;
      if (spatial)
        exceeds = new Vec().lerp(new Vec(...eye(left)), new Vec(...eye(right)), u).distance(new Vec(...eye(exact))) > 0.001;
      else {
        const ea = angles(orientation(left)),
          eb = angles(orientation(right), ea);
        const interpolated = rotation(ea.lerp(ea, eb, u));
        const cosine = Math.abs(orientation(exact).dot(interpolated));
        const angle = 2 * Math.acos(Math.min(1, cosine)) / rad;
        exceeds =
          angle > 0.05 ||
          Math.abs(horizontal(exact, aspect) - mix(horizontal(left, aspect), horizontal(right, aspect), u)) > 0.01 ||
          Math.abs((exact.near ?? 0.01) - mix(left.near ?? 0.01, right.near ?? 0.01, u)) >
            Math.max(0.000001, (exact.near ?? 0.01) * 0.01) ||
          Math.abs((exact.far ?? 1000) - mix(left.far ?? 1000, right.far ?? 1000, u)) >
            Math.max(0.001, (exact.far ?? 1000) * 0.001);
      }
      if (exceeds) {
        if (b - a <= 1) {
          if (!warned) {
            warned = true;
            console.warn('[CameraMotion] Motion exceeds millisecond sampling precision', {
              startMs, durationMs: duration, intervalMs: [startMs + a, startMs + b]
            });
          }
          return;
        }
        const mid = Math.round((a + b) / 2);
        times.add(mid);
        if (spatial) positions.add(mid);
        refine(a, mid, spatial);
        refine(mid, b, spatial);
        return;
      }
    }
  }
  for (const spatial of [true, false]) {
    const knots = [...positions].sort((a, b) => a - b);
    for (let i = 1; i < knots.length; i++) refine(knots[i - 1], knots[i], spatial);
  }
  return [...times]
    .sort((a, b) => a - b)
    .map((ms) => ({
      at: ms / duration,
      view: get(ms),
      generated: ms !== 0 && ms !== duration,
      positionKey: positions.has(ms)
    }));
}
export function upperKeyIndex(keys: readonly { at: number }[], at: number) {
  let lo = 0,
    hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (keys[mid].at <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
// Virtual neighbours of a grouped station can lie across an authored hold.
export type PositionKnot = ShotKey & { acrossHold?: boolean };

function neighbourRate(distance: number, interval: number, linear: boolean, neighbour?: PositionKnot) {
  if (!neighbour) return undefined;
  if (neighbour.acrossHold || distance <= 1e-6) return 0;
  return (linear ? distance : Math.sqrt(distance)) / interval;
}

export function sampleKeyPosition(keys: PositionKnot[], at: number, linear = false, continuous = true, easeEnds = false) {
  const i = upperKeyIndex(keys, at) - 1;
  if (i < 0) return new Vec(...eye(keys[0].view));
  const p1 = new Vec(...eye(keys[i].view));
  if (i === keys.length - 1 || keys[i].at === at) return p1;
  const p2 = new Vec(...eye(keys[i + 1].view)),
    u = (at - keys[i].at) / (keys[i + 1].at - keys[i].at);
  const span = p1.distance(p2);
  if (span <= 1e-6 || (!easeEnds && (linear || keys.length === 2))) return p1.lerp(p1, p2, u);
  let p0 = i > 0 ? new Vec(...eye(keys[i - 1].view)) : p1,
    p3 = i + 2 < keys.length ? new Vec(...eye(keys[i + 2].view)) : p2;
  let progress = u;
  if (continuous) {
    const duration = keys[i + 1].at - keys[i].at;
    const rate = (linear ? span : Math.sqrt(span)) / duration;
    const before = keys[i - 1], after = keys[i + 2];
    let previousRate = neighbourRate(p0.distance(p1), keys[i].at - (before?.at ?? 0), linear, before);
    let nextRate = neighbourRate(p3.distance(p2), (after?.at ?? 1) - keys[i + 1].at, linear, after);
    if (linear) {
      const direction = p2.clone().sub(p1).normalize();
      if (before && direction.dot(p1.clone().sub(p0).normalize()) < 1 - 1e-8) previousRate = 0;
      if (after && direction.dot(p3.clone().sub(p2).normalize()) < 1 - 1e-8) nextRate = 0;
    }
    progress = curveTimeProgress(u, rate, previousRate ?? (easeEnds ? 0 : rate), nextRate ?? (easeEnds ? 0 : rate));
  }
  if (linear || keys.length === 2) return p1.lerp(p1, p2, progress);
  if (p0.distance(p1) <= 1e-6) p0 = p1.clone().mulScalar(2).sub(p2);
  if (p3.distance(p2) <= 1e-6) p3 = p2.clone().mulScalar(2).sub(p1);
  return curvePoint(p0, p1, p2, p3, progress);
}
// Interpolate in horizontal-angle space. Continuous zoom shares a monotone
// tangent at each through key, with rest at endpoints, holds and reversals.
export function sampleLens<T extends { at: number }>(
  keys: T[], index: number, u: number, angle: (key: T, index: number) => number, easing?: LensEasing
) {
  const left = keys[index], right = keys[index + 1];
  if (!right) return angle(left, index);
  if (!easing || easing === 'linear') return mix(angle(left, index), angle(right, index + 1), u);
  const eased = mix(angle(left, index), angle(right, index + 1), u * u * (3 - 2 * u));
  if (easing === 'smooth') return eased;
  function tangent(i: number) {
    const a = keys[i - 1], b = keys[i], c = keys[i + 1];
    if (!a || !c || b.at <= a.at || c.at <= b.at) return 0;
    const before = (angle(b, i) - angle(a, i - 1)) / (b.at - a.at);
    const after = (angle(c, i + 1) - angle(b, i)) / (c.at - b.at);
    return before * after > 0 ? 2 * before * after / (before + after) : 0;
  }
  return eased + (right.at - left.at) * u * (1 - u) * ((1 - u) * tangent(index) - u * tangent(index + 1));
}
const unwrapDegrees = (value: number, previous: number) => previous + ((value - previous + 180) % 360 + 360) % 360 - 180;
type HorizonKey = { at: number; yaw: number; pitch: number; roll: number };
const horizons = new WeakMap<ShotKey[], { keys: HorizonKey[]; inheritedUp?: Vector3 }>();

function horizonKeys(keys: ShotKey[], inheritedUp?: Vector3) {
  const cached = horizons.get(keys);
  if (cached && cached.inheritedUp === inheritedUp) return cached.keys;
  let previous: HorizonKey | undefined;
  const result = keys.map(({ at, view }) => {
    const roll = cameraRoll(inheritedUp && !view.up ? { ...view, up: inheritedUp } : view);
    previous = { at, yaw: previous ? unwrapDegrees(view.yaw, previous.yaw) : view.yaw, pitch: view.pitch,
      roll: previous ? unwrapDegrees(roll, previous.roll) : roll };
    return previous;
  });
  horizons.set(keys, { keys: result, inheritedUp });
  return result;
}

function sampleHorizon(keys: HorizonKey[], at: number, channel: 'yaw' | 'pitch' | 'roll') {
  const index = Math.max(0, upperKeyIndex(keys, at) - 1);
  const next = keys[index + 1];
  const u = next ? Math.max(0, (at - keys[index].at) / (next.at - keys[index].at)) : 0;
  return sampleLens(keys, index, u, key => key[channel], 'continuous');
}

export function authoredCameraRoll(keys: ShotKey[], time: number, inheritedUp?: Vector3) {
  return sampleHorizon(horizonKeys(keys, inheritedUp), time, 'roll');
}

export function refreshBakedKeyframes(shot: Shot, from: number, to: number, channels: { position?: boolean; rotation?: boolean }): Shot {
  if (!shot.bakedAspect || !shot.keys.some(key => key.generated) || (!channels.position && !channels.rotation)) return shot;
  const authored = shot.keys.filter(key => !key.generated);
  if (!authored.length) return shot;
  const first = Math.min(from, to), last = Math.max(from, to);
  const index = upperKeyIndex(authored, first) - 1;
  const low = authored[authored[index]?.at === first ? index - 1 : index]?.at ?? -Infinity;
  const high = authored[upperKeyIndex(authored, last)]?.at ?? Infinity;
  const angles = channels.rotation ? horizonKeys(authored) : undefined;
  const keys = shot.keys.map(key => {
    if (!key.generated || key.at <= low || key.at >= high) return key;
    let view = key.view;
    if (angles) {
      const rotated = withEye({ ...view, yaw: sampleHorizon(angles, key.at, 'yaw'),
        pitch: sampleHorizon(angles, key.at, 'pitch') }, eye(view));
      view = withCameraRoll(rotated, sampleHorizon(angles, key.at, 'roll'));
    }
    return { ...key, view, ...(channels.position && { positionKey: false }) };
  });
  return { ...shot, keys };
}

const channels = new WeakMap<ShotKey[], { angles: Vec[]; positions: ShotKey[]; inheritedUp?: Vector3 }>();
export function sampleKeys(keys: ShotKey[], at: number, aspect: number, position?: Vec, base?: CameraView, lensEasing?: LensEasing,
  rotationMode: 'linear' | 'smooth' | 'horizon' = 'linear'): CameraView {
  let cached = channels.get(keys);
  const inheritedUp = base?.up;
  if (!cached || cached.inheritedUp !== inheritedUp) {
    let previous: Vec | undefined;
    const unwrapped = keys.map(({ view }) => {
      const pose = inheritedUp && !view.up ? { ...view, up: inheritedUp } : view;
      return (previous = angles(orientation(pose), previous));
    });
    const positions = keys.filter((k) => k.positionKey !== false);
    cached = { angles: unwrapped, positions: positions.length ? positions : keys, inheritedUp };
    channels.set(keys, cached);
  }
  const i = Math.max(0, upperKeyIndex(keys, at) - 1),
    j = Math.min(i + 1, keys.length - 1);
  const a = keys[i],
    b = keys[j],
    u = b === a ? 0 : Math.max(0, (at - a.at) / (b.at - a.at));
  const pos = position ?? sampleKeyPosition(cached.positions, at, false, false);
  const distance = mix(a.view.distance, b.view.distance, u);
  const lens = sampleLens(keys, i, u, key => horizontal(key.view, aspect, base?.fov), lensEasing);
  // Authored keys can inherit the camera lens and automatic clip planes.
  function clipPlane(key: 'near' | 'far', fallback: number) {
    const left = a.view[key] ?? base?.[key], right = b.view[key] ?? base?.[key];
    if (base && left === undefined && right === undefined) return undefined;
    return mix(left ?? fallback, right ?? fallback, u);
  }
  let pose: CameraView;
  if (rotationMode === 'horizon') {
    const authored = horizonKeys(keys, inheritedUp);
    const view = withEye({ ...a.view, distance, yaw: sampleHorizon(authored, at, 'yaw'),
      pitch: sampleHorizon(authored, at, 'pitch') }, tuple(pos));
    pose = withCameraRoll(view, sampleHorizon(authored, at, 'roll'));
  } else {
    const { angles: euler } = cached;
    const interpolated = rotationMode === 'smooth' && keys.length > 2
      ? new Vec(...(['x', 'y', 'z'] as const).map(axis =>
          sampleLens(keys, i, u, (_, index) => euler[index][axis], 'continuous')
        ) as Vector3)
      : new Vec().lerp(euler[i], euler[j], u);
    const q = rotation(interpolated);
    const forward = q.transformVector(Vec.FORWARD);
    const up = q.transformVector(Vec.UP);
    const target = pos.clone().addScaled(new Vec(forward.x, forward.z, -forward.y), distance);
    pose = { ...aimed(a.view, tuple(pos), tuple(target)), up: [up.x, up.z, -up.y] };
  }
  return {
    ...pose,
    ...((a.view.projectionOffset || b.view.projectionOffset) && {
      projectionOffset: [mix(a.view.projectionOffset?.[0] ?? 0, b.view.projectionOffset?.[0] ?? 0, u),
        mix(a.view.projectionOffset?.[1] ?? 0, b.view.projectionOffset?.[1] ?? 0, u)] as [number, number]
    }),
    fov: base && a.view.fov === undefined && b.view.fov === undefined
      ? base.fov : (2 * Math.atan(Math.tan((lens * rad) / 2) / aspect)) / rad,
    near: clipPlane('near', 0.01),
    far: clipPlane('far', 1000)
  };
}

// Blender writes LINEAR F-curves for location, quaternion components, focal length and film shift.
export function sampleBlenderKeys(keys: ShotKey[], t: number): CameraView {
  const i = upperKeyIndex(keys,t);
  if (!i) return keys[0].view;
  const a = keys[i-1], b = keys[i];
  if (!b || a.at === t) return a.view;
  const u = (t-a.at)/(b.at-a.at);
  const pos = new Vec().lerp(new Vec(...eye(a.view)),new Vec(...eye(b.view)),u);
  const q1 = orientation(a.view), q2 = orientation(b.view);
  const q = new Quat().lerp(q1,q2,u);
  const forward = q.transformVector(Vec.FORWARD), up = q.transformVector(Vec.UP);
  const target = pos.clone().addScaled(new Vec(forward.x,forward.z,-forward.y),mix(a.view.distance,b.view.distance,u));
  const focal = (view: CameraView) => 1/Math.tan((view.fov ?? 45)*rad/2);
  return { ...aimed(a.view,tuple(pos),tuple(target)), up:[up.x,up.z,-up.y],
    fov:2*Math.atan(1/mix(focal(a.view),focal(b.view),u))/rad,
    projectionOffset:[mix(a.view.projectionOffset?.[0] ?? 0,b.view.projectionOffset?.[0] ?? 0,u),
      mix(a.view.projectionOffset?.[1] ?? 0,b.view.projectionOffset?.[1] ?? 0,u)] };
}
