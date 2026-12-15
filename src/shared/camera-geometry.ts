import { Quat, Vec3 as Vec, tuple } from './spatial-math';
import type { CameraView, Vector3 } from './project';
export const rad = Math.PI / 180;
export function eye(view: CameraView): Vector3 {
  const pitch = view.pitch * rad,
    yaw = view.yaw * rad;
  return [
    view.target[0] + view.distance * Math.cos(pitch) * Math.sin(yaw),
    view.target[1] + view.distance * Math.sin(pitch),
    view.target[2] + view.distance * Math.cos(pitch) * Math.cos(yaw)
  ];
}

export function withEye(view: CameraView, position: Vector3): CameraView {
  const offset = eye({ ...view, target: [0, 0, 0] });
  return { ...view, target: position.map((v, i) => v - offset[i]) as Vector3 };
}

export function aimed(view: CameraView, position: Vector3, target: Vector3): CameraView {
  const [x, y, z] = position.map((v, i) => v - target[i]);
  const distance = Math.hypot(x, y, z);
  if (distance < 1e-9) {
    const offset = eye({ ...view, target: [0, 0, 0], distance: 1e-8 });
    return { ...view, distance: 1e-8, target: position.map((v, i) => v - offset[i]) as Vector3 };
  }
  return { ...view, target, distance, yaw: Math.atan2(x, z) / rad, pitch: Math.atan2(y, Math.hypot(x, z)) / rad };
}

// Preserve the roll about the optical axis relative to the horizon. At a pole
// the horizon has no heading, so transport the up vector by the shortest rotation.
export function aimWithRoll(view: CameraView, target: Vector3): CameraView {
  const position = eye(view);
  const from = new Vec(...view.target).sub(new Vec(...position)).normalize();
  const to = new Vec(...target).sub(new Vec(...position));
  if (to.length() < 1e-8) return view;
  to.normalize();
  const up = new Vec(...(view.up ?? [0, 1, 0]));
  up.addScaled(from, -up.dot(from));
  if (up.length() < 1e-8) up.cross(from, Math.abs(from.x) < 0.9 ? Vec.RIGHT : Vec.BACK);
  up.normalize();
  const a = new Vec().cross(from, Vec.UP), b = new Vec().cross(to, Vec.UP);
  let result: Vec;
  if (a.length() > 1e-8 && b.length() > 1e-8) {
    a.normalize(); b.normalize();
    result = new Vec().cross(b, to).mulScalar(up.dot(new Vec().cross(a, from))).addScaled(b, up.dot(a));
  } else {
    const cosine = Math.max(-1, Math.min(1, from.dot(to)));
    const axis = new Vec().cross(from, to);
    const rotation = cosine < -1 + 1e-10 ? new Quat(up.x, up.y, up.z, 0)
      : new Quat(axis.x, axis.y, axis.z, 1 + cosine).normalize();
    result = rotation.transformVector(up);
  }
  return { ...aimed(view, position, target), up: tuple(result.normalize()) };
}

function rollBasis(view: CameraView) {
  const forward = new Vec(...view.target).sub(new Vec(...eye(view))).normalize();
  const right = new Vec().cross(forward, Vec.UP);
  if (right.lengthSq() < 1e-16) right.cross(forward, Vec.RIGHT);
  right.normalize();
  return { right, vertical: new Vec().cross(right, forward) };
}

export function cameraRoll(view: CameraView) {
  const { right, vertical } = rollBasis(view);
  const up = new Vec(...(view.up ?? [0, 1, 0]));
  if (Math.hypot(up.dot(right), up.dot(vertical)) < 1e-8) return 0;
  return Math.atan2(up.dot(right), up.dot(vertical)) / rad;
}

export function withCameraRoll(view: CameraView, degrees: number): CameraView {
  const { right, vertical } = rollBasis(view);
  return { ...view, up: tuple(vertical.mulScalar(Math.cos(degrees * rad)).addScaled(right, Math.sin(degrees * rad))) };
}

function rectifiedFraming(opening: CameraView, firstPoint: Vector3, pose: CameraView, point: Vector3) {
  // The rectified render uses a level camera and a vertical lens shift.
  const ray = new Vec(...firstPoint).sub(new Vec(...eye(opening)));
  const yaw = opening.yaw * rad;
  const depth = -ray.x * Math.sin(yaw) - ray.z * Math.cos(yaw);
  if (depth <= 1e-8) return aimWithRoll(pose, point);
  const scale = Math.tan((pose.fov ?? 45) * rad / 2) / Math.tan((opening.fov ?? 45) * rad / 2);
  const x = (ray.x * Math.cos(yaw) - ray.z * Math.sin(yaw)) / depth * scale;
  const y = (ray.y / depth + Math.tan(opening.pitch * rad)) * scale;
  const position = eye(pose);
  const next = new Vec(...point).sub(new Vec(...position));
  const horizontal = Math.hypot(next.x, next.z);
  if (horizontal < 1e-8) return aimWithRoll(pose, point);
  const heading = Math.atan2(-next.x, -next.z) + Math.atan(x);
  const pitch = Math.atan(y - next.y * Math.hypot(1, x) / horizontal) / rad;
  return withEye({ ...pose, yaw: heading / rad, pitch }, position);
}

// Keep the tracked landmark at its opening screen coordinates as the camera and subject move.
export function preserveOpeningFraming(opening: CameraView, firstPoint: Vector3, pose: CameraView, point: Vector3) {
  if (opening.rectified && Math.abs(opening.pitch) < 89.9) return rectifiedFraming(opening, firstPoint, pose, point);
  const toReference = (v: Vec) => new Vec(v.x, -v.z, v.y);
  const toStudio = (v: Vec) => new Vec(v.x, v.z, -v.y);
  const firstRay = new Vec(...firstPoint).sub(new Vec(...eye(opening)));
  const local = orientation(opening).invert().transformVector(toReference(firstRay));
  if (local.z >= -1e-8) return aimWithRoll(pose, point);
  const scale = Math.tan((pose.fov ?? 45) * rad / 2) / Math.tan((opening.fov ?? 45) * rad / 2);
  const screenRay = new Vec(local.x * scale, local.y * scale, local.z).normalize();
  const position = new Vec(...eye(pose));
  const worldDirection = new Vec(...point).sub(position);
  if (worldDirection.length() < 1e-8) return pose;
  worldDirection.normalize();
  // Solve the image ray in a frame with the authored roll. A shortest-arc aim alone
  // can bank the horizon as an off-centre landmark moves diagonally.
  const roll = cameraRoll(pose) * rad;
  const x = screenRay.x * Math.cos(roll) + screenRay.y * Math.sin(roll);
  const y = screenRay.y * Math.cos(roll) - screenRay.x * Math.sin(roll);
  const forward = -screenRay.z;
  const verticalSpan = Math.hypot(y, forward);
  if (Math.abs(worldDirection.y) <= verticalSpan && verticalSpan > 1e-8) {
    const pitch = Math.atan2(y, forward) - Math.asin(worldDirection.y / verticalSpan);
    if (Math.abs(pitch) < Math.PI / 2 - 1e-8) {
      const depth = y * Math.sin(pitch) + forward * Math.cos(pitch);
      const yaw = Math.atan2(-worldDirection.x, -worldDirection.z) + Math.atan2(x, depth);
      return withCameraRoll(withEye({ ...pose, yaw: yaw / rad, pitch: pitch / rad }, tuple(position)), roll / rad);
    }
  }
  // At a pole the horizontal frame can no longer contain that screen ray.
  const direction = toReference(worldDirection);
  const q = orientation(pose);
  const correction = new Quat().setFromDirections(q.transformVector(screenRay), direction);
  q.mul2(correction, q);
  const target = position.clone().addScaled(toStudio(q.transformVector(Vec.FORWARD)), pose.distance);
  return { ...aimed(pose, tuple(position), tuple(target)), up: tuple(toStudio(q.transformVector(Vec.UP))) };
}

export function orientation(view: CameraView) {
  // Resolve quaternion sign and pole ambiguities in the reference Z-up frame.
  const reference = ([x, y, z]: Vector3) => new Vec(x, -z, y);
  const z = reference(eye(view)).sub(reference(view.target)).normalize();
  const right = new Vec().cross(reference(view.up ?? [0, 1, 0]), z);
  if (right.length() < 1e-8) right.cross(Math.abs(z.x) < 0.9 ? new Vec(1, 0, 0) : new Vec(0, 1, 0), z);
  right.normalize();
  // Keep the camera basis in double precision for saved inspector angles and 180° cuts.
  const up = new Vec().cross(z, right);
  const trace = right.x + up.y + z.z;
  if (trace > 0) return new Quat(up.z - z.y, z.x - right.z, right.y - up.x, trace + 1).normalize();
  if (right.x > up.y && right.x > z.z)
    return new Quat(1 + right.x - up.y - z.z, up.x + right.y, z.x + right.z, up.z - z.y).normalize();
  if (up.y > z.z)
    return new Quat(up.x + right.y, 1 + up.y - right.x - z.z, z.y + up.z, z.x - right.z).normalize();
  return new Quat(z.x + right.z, z.y + up.z, 1 + z.z - right.x - up.y, right.y - up.x).normalize();
}

export function mixRotation(a: CameraView, b: CameraView, t: number) {
  const start = orientation(a),
    end = orientation(b);
  let dot = start.dot(end);
  if (dot < -1e-12 || (Math.abs(dot) <= 1e-12 && (end.toArray().find((v) => Math.abs(v) > 1e-12) ?? 1) < 0)) {
    end.set(-end.x, -end.y, -end.z, -end.w);
    dot = -dot;
  }
  const theta = Math.acos(Math.max(-1, Math.min(1, dot)));
  const weight = (u: number) => (dot > 0.9995 ? u : Math.sin(u * theta) / Math.sin(theta));
  return new Quat()
    .fromArray(start.toArray().map((v, i) => v * weight(1 - t) + end.toArray()[i] * weight(t)))
    .normalize();
}
export function mixUp(a: CameraView, b: CameraView, t: number): Vector3 {
  const up = mixRotation(a, b, t).transformVector(Vec.UP);
  return [up.x, up.z, -up.y];
}

/** The inspector uses the film set's Z-up XYZ Euler angles in degrees. */
export function inspectorAngles(view: CameraView): Vector3 {
  const q = orientation(view);
  const x = q.transformVector(Vec.RIGHT), y = q.transformVector(Vec.UP), z = q.transformVector(Vec.BACK);
  const pitch = Math.asin(Math.max(-1, Math.min(1, z.x))) / rad;
  if (Math.abs(z.x) >= 0.9999999) return [Math.atan2(y.z, y.y) / rad, pitch, 0];
  return [Math.atan2(-z.y, z.z) / rad, pitch, Math.atan2(-y.x, x.x) / rad];
}

// Intrinsic XYZ is the inverse of an extrinsic XYZ rotation by the negative angles.
export function inspectorRotation(x: number, y: number, z: number) {
  return new Quat().setFromEulerAngles(-x, -y, -z).conjugate();
}

export function withInspectorAngles(view: CameraView, angles: Vector3): CameraView {
  const q = inspectorRotation(...angles);
  const forward = q.transformVector(Vec.FORWARD);
  const up = q.transformVector(Vec.UP);
  const position = eye(view);
  const target = new Vec(...position).addScaled(new Vec(forward.x, forward.z, -forward.y), view.distance);
  return { ...aimed(view, position, tuple(target)), up: [up.x, up.z, -up.y] };
}
