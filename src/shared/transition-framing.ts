import { Vec3 as Vec, tuple } from './spatial-math';
import type { CameraView, Vector3 } from './project';
import type { TargetBounds } from './camera-targets';

type LensPose = CameraView & { hfov?: number };
interface Projection {
  tanH: number;
  minDepth: number;
  maxDepth: number;
}

function projectionAxes(view: CameraView, position: Vec) {
  const forward = new Vec(...view.target).sub(position).normalize();
  const right = new Vec().cross(forward, new Vec(...(view.up ?? [0, 1, 0])));
  if (right.lengthSq() < 1e-16) right.cross(forward, new Vec(0, 0, 1));
  right.normalize();
  return { forward, right, up: new Vec().cross(right, forward) };
}

// The reference projection uses the camera's actual up vector, after roll interpolation.
function project(view: CameraView, eye: Vector3, corners: Vec[], aspect: number): Projection {
  const position = new Vec(...eye);
  const { forward, right, up } = projectionAxes(view, position);
  let tanH = 0,
    minDepth = Infinity,
    maxDepth = -Infinity;
  const point = new Vec();
  for (const corner of corners) {
    point.copy(corner).sub(position);
    const depth = point.dot(forward);
    minDepth = Math.min(minDepth, depth);
    maxDepth = Math.max(maxDepth, depth);
    tanH = Math.max(tanH, Math.max(Math.abs(point.dot(right)), Math.abs(point.dot(up)) * aspect) / Math.max(1e-8, depth));
  }
  return { tanH, minDepth, maxDepth };
}
const tangent = (v: number) => Math.tan((v * Math.PI) / 360);
export function framingClearance(view: CameraView, eye: Vector3, corners: Vec[], aspect: number, margin: number) {
  const position = new Vec(...eye);
  const { forward, right, up } = projectionAxes(view, position);
  const tanV = tangent(view.fov ?? 45) * (1 - 2 * margin);
  const tanH = tanV * aspect;
  const near = view.clippingEnabled === false ? 0.01 : view.near ?? 0.01;
  let pullback = 0;
  let farRoom = Infinity;
  for (const corner of corners) {
    const point = corner.clone().sub(position);
    const depth = point.dot(forward);
    const requiredDepth = Math.max(Math.abs(point.dot(right)) / tanH, Math.abs(point.dot(up)) / tanV, near);
    pullback = Math.max(pullback, requiredDepth - depth);
    farRoom = Math.min(farRoom, (view.far ?? 1000) - depth * 1.01);
  }
  return { pullback, farRoom };
}

export function regionVisible(view: CameraView, eye: Vector3, corners: Vec[], aspect: number, depth = 1e-6) {
  const p = project(view, eye, corners, aspect);
  return p.minDepth > depth && p.tanH <= tangent(view.fov ?? 45) * aspect * 0.98;
}
function fitLens(view: LensPose, eye: Vector3, corners: Vec[], aspect: number, edgeMargin: number) {
  const p = project(view, eye, corners, aspect);
  if (p.minDepth <= 1e-6) return;
  const max = Math.min(tangent(120), tangent(120) * aspect);
  const required = p.tanH / (1 - 2 * edgeMargin);
  if (required > max) return;
  const tanH = Math.min(
    max,
    Math.max(
      Math.min(tangent(5), max),
      view.hfov === undefined ? tangent(view.fov ?? 45) * aspect : tangent(view.hfov),
      required
    )
  );
  return {
    ...view,
    hfov: (Math.atan(tanH) * 360) / Math.PI,
    fov: (Math.atan(tanH / aspect) * 360) / Math.PI,
    near: Math.min(view.near ?? 0.01, p.minDepth * 0.5),
    far: Math.max(view.far ?? 1000, p.maxDepth * 1.02)
  };
}

type Aim = (view: CameraView, position: Vector3, target: Vector3) => CameraView;
function guardTracking(view: LensPose, eye: Vector3, target: TargetBounds, aspect: number, aim: Aim) {
  if (regionVisible(view, eye, target.region, aspect, 1e-5)) return view;
  const fixed = fitLens(view, eye, target.region, aspect, 0.02);
  if (fixed) return fixed;
  const ray = new Vec(...eye).sub(target.center);
  const distance = ray.length();
  if (distance < 1e-8) return view;
  ray.normalize();
  const solve = (d: number) => {
    const position = tuple(target.center.clone().addScaled(ray, d));
    return fitLens(aim(view, position, tuple(target.center)), position, target.region, aspect, 0.02);
  };
  const turned = solve(distance);
  if (turned) return turned;
  const limit = 4 * Math.max(0.01, target.height);
  let best = view,
    correction = Infinity;
  for (const direction of [-1, 1]) {
    let failed = distance;
    for (let i = 0; i < 22; i++) {
      const expansion = 0.05 * 1.6 ** i;
      let fitted = direction < 0 ? distance / (1 + expansion) : distance + Math.max(distance, target.regionSize) * expansion;
      if (Math.abs(fitted - distance) > limit) fitted = distance + direction * limit;
      if (fitted <= 1e-8) break;
      let result = solve(fitted);
      if (result) {
        for (let j = 0; j < 16; j++) {
          const mid = (failed + fitted) / 2;
          const candidate = solve(mid);
          if (candidate) {
            result = candidate;
            fitted = mid;
          } else failed = mid;
        }
        if (Math.abs(fitted - distance) < correction) {
          correction = Math.abs(fitted - distance);
          best = result;
        }
        break;
      }
      failed = fitted;
      if (Math.abs(fitted - distance) >= limit) break;
    }
  }
  return best;
}

export function frameTransition(
  view: LensPose,
  target: TargetBounds,
  aspect: number,
  preserve: boolean,
  continuous: boolean,
  eye: (view: CameraView) => Vector3,
  aim: Aim
) {
  let pose = preserve ? fitLens(view, eye(view), target.corners, aspect, 0.01) ?? view : view;
  if (continuous) pose = guardTracking(pose, eye(pose), target, aspect, aim);
  const p = project(pose, eye(pose), target.clipCorners ?? target.corners, aspect);
  const near = pose.near ?? 0.01;
  return {
    ...pose,
    near: Math.min(near, p.minDepth > 1e-6 ? p.minDepth * 0.5 : 0.001),
    far: Math.max(pose.far ?? 1000, p.maxDepth * 1.02, near * 2)
  };
}
