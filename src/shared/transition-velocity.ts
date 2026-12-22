import { aimed, eye, rad } from './camera-geometry';
import type { CameraView, Vector3 } from './project';

function channels(view: CameraView, base: CameraView) {
  return [...eye(view), ...view.target, ...(view.up ?? [0, 1, 0]),
    Math.log(Math.tan((view.fov ?? base.fov ?? 45) * rad / 2))];
}

export function velocityCorrection(
  endpoint: CameraView, adjacent: CameraView, interior: CameraView, base: CameraView, interval: number
) {
  const a = channels(endpoint, base), b = channels(adjacent, base), c = channels(interior, base);
  return a.map((value, i) => (2 * value - b[i] - c[i]) / interval);
}

export function applyTransitionVelocity(
  view: CameraView, base: CameraView, correction: number[], distanceMs: number, windowMs: number
) {
  // This correction has unit slope at the seam and rejoins the existing
  // transition with zero value and slope at the end of its window.
  const u = distanceMs / windowMs;
  const strength = distanceMs * (1 - u * u * (3 - 2 * u)) ** 2;
  const [x, y, z, tx, ty, tz, ux, uy, uz, lens] = channels(view, base)
    .map((value, i) => value + correction[i] * strength);
  const up: Vector3 = [ux, uy, uz];
  return {
    ...aimed(view, [x, y, z], [tx, ty, tz]),
    up,
    fov: view.fov === undefined && Math.abs(correction[9]) < 1e-12
      ? undefined : 2 * Math.atan(Math.exp(lens)) / rad
  };
}
