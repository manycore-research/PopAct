import { canShapeStationPath, stationCurveKeys, stationPositionKeys } from './station-curve';
import { eye, sampleRange } from './camera-sequence';
import type { Shot, ShotRange, ShootingCamera } from './cinematography';
import type { TargetLookup } from './camera-targets';
import type { Vector3 } from './project';

// The film set simplifies its display polyline to 0.1 mm. Preserve collinear reversals too.
function simplify(points: Vector3[], knots: number[]) {
  const anchors = new Set([0, points.length - 1, ...knots]);
  const dot = (a: Vector3, b: Vector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub = (a: Vector3, b: Vector3): Vector3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  for (let i = 1; i < points.length - 1; i++) {
    if (dot(sub(points[i], points[i - 1]), sub(points[i + 1], points[i])) < 0) anchors.add(i);
  }
  const boundaries = [...anchors].sort((a, b) => a - b);
  const pending = boundaries.slice(1).map((end, i) => [boundaries[i], end]);
  while (pending.length) {
    const [start, end] = pending.pop()!;
    const axis = sub(points[end], points[start]),
      lengthSquared = dot(axis, axis);
    let split = -1,
      error = 1e-8;
    for (let i = start + 1; i < end; i++) {
      const p = sub(points[i], points[start]);
      const t = lengthSquared ? Math.max(0, Math.min(1, dot(p, axis) / lengthSquared)) : 0;
      const squared = (p[0] - t * axis[0]) ** 2 + (p[1] - t * axis[1]) ** 2 + (p[2] - t * axis[2]) ** 2;
      if (squared > error) {
        error = squared;
        split = i;
      }
    }
    if (split !== -1) {
      anchors.add(split);
      pending.push([start, split], [split, end]);
    }
  }
  return [...anchors].sort((a, b) => a - b);
}

const geometry = new WeakMap<Vector3[], { times: number[]; distances: number[]; knots: Shot['keys'] }>();
const cache = new WeakMap<Shot, { inputs: unknown[]; points: Vector3[] }>();
export function cameraDisplayPath(range: ShotRange, track: ShotRange[], camera: ShootingCamera, targets: TargetLookup) {
  const { shot, start } = range;
  const link = shot.transition ?? (shot.gapFill?.followEndpoints ? shot.gapFill : undefined);
  const knots = stationCurveKeys(range, track, camera.view);
  const inputs = [
    knots[0]?.at, knots[0]?.acrossHold, knots[0]?.view,
    knots.at(-1)?.at, knots.at(-1)?.acrossHold, knots.at(-1)?.view,
    start,
    camera.view,
    camera.aspect,
    targets,
    link && track.find((r) => r.shot.id === link.from)?.shot,
    link && track.find((r) => r.shot.id === link.to)?.shot
  ];
  const cached = cache.get(shot);
  if (cached && inputs.every((v, i) => v === cached.inputs[i])) return cached.points;
  const positions = stationPositionKeys(shot, camera.view);
  const shapeKeys = shot.pathMode && positions.length ? positions : shot.keys;
  const times = new Set([
    0,
    1,
    ...shapeKeys.map((k) => k.at),
    ...(shot.parameterKeys ?? []).map((k) => k.at),
    ...(shot.framingKeys ?? []).map((k) => k.at)
  ]);
  const evaluated = new Map<number, Vector3>();
  function position(at: number) {
    let p = evaluated.get(at);
    if (!p) {
      p = eye(sampleRange(range, track, camera.view, start + at * shot.durationMs, targets, camera.aspect));
      evaluated.set(at, p);
    }
    return p;
  }
  // Match the film set's per-segment arc table, including short or sharply curved intervals.
  if (shot.motion === 'keyframes' && (!shot.bakedAspect || shot.pathMode) && times.size <= 256) {
    const knots = [...times].sort((a, b) => a - b);
    for (let i = 1; i < knots.length; i++) {
      const from = knots[i - 1],
        span = knots[i] - from;
      const tolerance = Math.max(1e-4, distance(position(from), position(knots[i])) * 1e-5);
      function visit(a: number, b: number, depth: number) {
        const mid = (a + b) / 2,
          left = (a + mid) / 2,
          right = (mid + b) / 2;
        const p = position(a),
          q = position(b),
          m = position(mid),
          l = position(left),
          r = position(right);
        const coarse = distance(p, m) + distance(m, q);
        const fine = distance(p, l) + distance(l, m) + distance(m, r) + distance(r, q);
        if (depth < 4 || (depth < 10 && fine - coarse > (tolerance * (b - a)) / span)) {
          visit(a, mid, depth + 1);
          visit(mid, b, depth + 1);
        } else {
          times.add(left).add(mid).add(right).add(b);
        }
      }
      visit(from, knots[i], 0);
    }
  } else if (
    !shot.bakedAspect &&
    (shot.motion !== 'hold' ||
      shot.path ||
      shot.follow ||
      shot.transition ||
      shot.gapFill ||
      shot.parameterKeys?.length ||
      shot.framingKeys?.length)
  ) {
    const frames = Math.max(1, Math.ceil((shot.durationMs * 30) / 1000));
    for (let i = 1; i < frames; i++) times.add(i / frames);
  } else {
    for (let i = 1; i < 32; i++) times.add(i / 32);
  }
  const authored = new Set(positions.filter((k) => !k.generated).map((k) => k.at));
  const ordered = [...times].sort((a, b) => a - b);
  const samples: Vector3[] = [],
    fractions: number[] = [],
    anchors: number[] = [];
  for (const at of ordered) {
    const p = position(at);
    const last = samples.at(-1);
    if (last && p.every((v, j) => Math.fround(v) === Math.fround(last[j])) && !authored.has(at)) continue;
    if (authored.has(at)) anchors.push(samples.length);
    samples.push(p);
    fractions.push(at);
  }
  const indices = samples.every((p) => distance(p, samples[0]) < 1e-8) ? [0] : simplify(samples, anchors);
  const points = indices.map((i) => samples[i]);
  let length = 0;
  geometry.set(points, {
    knots: positions,
    times: indices.map((i) => fractions[i]),
    distances: points.map((p, i) => (i ? (length += distance(p, points[i - 1])) : 0))
  });
  cache.set(shot, { inputs, points });
  return points;
}

export function cameraPathLength(range: ShotRange, track: ShotRange[], camera: ShootingCamera, targets: TargetLookup) {
  const points = cameraDisplayPath(range, track, camera, targets);
  return geometry.get(points)!.distances.at(-1) ?? 0;
}

function distance(a: Vector3, b: Vector3) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Place the new key at the clicked position; assign its time by arc length between its two keys.
export function cameraPathInsertion(shot: Shot, points: Vector3[], segment: number, position: Vector3) {
  const path = geometry.get(points);
  if (!path || !canShapeStationPath(shot) || shot.motion !== 'keyframes' || !points[segment + 1]) return;
  const end = path.knots.findIndex((key) => key.at >= path.times[segment + 1]);
  if (end <= 0) return;
  const from = path.knots[end - 1].at,
    to = path.knots[end].at;
  const left = path.times.indexOf(from),
    right = path.times.indexOf(to);
  if (left < 0 || right <= left) return;
  const span = path.distances[right] - path.distances[left];
  if (span <= 1e-6) return;
  const travelled = path.distances[segment] - path.distances[left] + distance(points[segment], position);
  const ms = Math.round((from + ((to - from) * travelled) / span) * shot.durationMs);
  if (ms <= from * shot.durationMs || ms >= to * shot.durationMs) return;
  return ms / shot.durationMs;
}
