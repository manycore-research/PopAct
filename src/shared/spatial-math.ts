import { Vec3 } from 'playcanvas/build/playcanvas/src/core/math/vec3.js';
import type { Vector3 } from './project';

// Import the same engine math modules in the desktop CommonJS runtime and renderer.
export { Vec3 };
export { Quat } from 'playcanvas/build/playcanvas/src/core/math/quat.js';
export { Mat4 } from 'playcanvas/build/playcanvas/src/core/math/mat4.js';

export function tuple(v: Vec3): Vector3 { return [v.x, v.y, v.z]; }

// Retime a centripetal segment without changing its geometry. At each join both
// segments use the same harmonic-mean parameter rate. A zero neighbour is a hold.
export function curveTimeProgress(u: number, rate: number, before = rate, after = rate) {
  if (!rate) return u;
  const start = 2 * before / (rate + before);
  const end = 2 * after / (rate + after);
  return u + u * (1 - u) * ((1 - u) * (start - 1) - u * (end - 1));
}

// Centripetal Catmull-Rom, with reflected endpoints for open paths.
export function curvePoint(before: Vec3 | undefined, a: Vec3, b: Vec3, after: Vec3 | undefined, u: number) {
  const p = before ?? a.clone().mulScalar(2).sub(b);
  const q = after ?? b.clone().mulScalar(2).sub(a);
  const chordTime = Math.sqrt(a.distance(b));
  const span = chordTime < 1e-4 ? 1 : chordTime;
  const prev = Math.sqrt(p.distance(a));
  const next = Math.sqrt(b.distance(q));
  const t0 = prev < 1e-4 ? span : prev;
  const t2 = next < 1e-4 ? span : next;
  const chord = new Vec3().sub2(b, a);
  const tangentA = new Vec3().sub2(a, p).divScalar(t0)
    .sub(new Vec3().sub2(b, p).divScalar(t0 + span)).mulScalar(span).add(chord);
  const tangentB = new Vec3().sub2(q, b).divScalar(t2)
    .sub(new Vec3().sub2(q, a).divScalar(t2 + span)).mulScalar(span).add(chord);
  return a.clone().addScaled(chord, u * u * (3 - 2 * u))
    .addScaled(tangentA, u * (1 - u) ** 2).addScaled(tangentB, u * u * (u - 1));
}
