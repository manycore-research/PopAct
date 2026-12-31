import { Vec3 as Vec, tuple } from './spatial-math';
import { eye, rad, withEye } from './camera-geometry';
import type { CameraView, Vector3 } from './project';

export interface ViewportSize { width: number; height: number }
export interface Point2 { x: number; y: number }
export interface ViewRect extends ViewportSize { left: number; top: number }

export function selectionRect(start: Point2, end: Point2, size: ViewportSize): ViewRect {
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
  const x1 = clamp(start.x, size.width), x2 = clamp(end.x, size.width);
  const y1 = clamp(start.y, size.height), y2 = clamp(end.y, size.height);
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

export function cameraBasis(view: CameraView) {
  const forward = new Vec(...view.target).sub(new Vec(...eye(view))).normalize();
  const right = new Vec().cross(forward, new Vec(...(view.up ?? [0, 1, 0]))).normalize();
  return { forward, right, up: new Vec().cross(right, forward) };
}

// Mesh-local bounds after aligning the shooting camera model to its optical pivot.
export const cameraBodyScale = 0.35 / (2.4845 + 2.325);
export const cameraBodyCorners: Vector3[] = [];
for (const x of [-2.4845 - 0.48, 2.325 - 0.48])
  for (const y of [-1.48 + 0.06, 2.088 + 0.06])
    for (const z of [0, 2.06 + 1.055]) cameraBodyCorners.push([x, y, z]);

export function cameraBodyPoints(view: CameraView): Vector3[] {
  const origin = new Vec(...eye(view));
  const { right, up, forward } = cameraBasis(view);
  return cameraBodyCorners.map(([x, y, z]) => tuple(origin.clone().addScaled(right, x * cameraBodyScale)
    .addScaled(up, y * cameraBodyScale).addScaled(forward, -z * cameraBodyScale)));
}

export function newCameraPlacement(editor: CameraView, size: ViewportSize) {
  const origin = eye(editor);
  if (!origin.every(Number.isFinite) || !(editor.distance > 0) || size.width <= 0 || size.height <= 0) return;
  const { forward } = cameraBasis(editor);
  const groundDistance = -origin[1] / forward.y;
  const distance = groundDistance > 1e-8 && groundDistance <= 100 ? groundDistance : 100;
  const view = withEye({ ...editor, distance }, origin);

  // Keep the entire new camera body visible as the editor backs away along the same axis.
  const focalPixels = size.height / (2 * Math.tan((editor.fov ?? 45) * rad / 2));
  const maxPixels = Math.min(128, size.width / 4, size.height / 4);
  const span = (axis: number) => {
    const values = cameraBodyCorners.map(corner => corner[axis] * cameraBodyScale);
    return Math.max(...values) - Math.min(...values);
  };
  const depth = Math.max(...cameraBodyCorners.map(corner => corner[2] * cameraBodyScale));
  const retreat = Math.max(1, depth + (editor.near ?? 0.01) * 2,
    depth + Math.max(span(0), span(1)) * focalPixels / maxPixels);
  const editorView = { ...editor, target: tuple(new Vec(...editor.target).addScaled(forward, -retreat)),
    far: Math.max(editor.far ?? 1000, retreat + 1) };
  return { view, editorView };
}

// The film set's reset fits all content from 45° above with a 32 px margin on each edge.
export function resetEditorView(editor: CameraView, points: Vector3[], size: ViewportSize): CameraView | undefined {
  return fitEditorSelection({ ...editor, yaw: 0, pitch: 45, up: undefined }, points, size);
}

export function fitObjectFront(editor: CameraView, points: Vector3[], size: ViewportSize, front?: Vector3) {
  const view = front ? { ...editor, up: undefined, yaw: Math.atan2(front[0], front[2]) / rad,
    pitch: Math.max(-89.999, Math.min(89.999, Math.atan2(front[1], Math.hypot(front[0], front[2])) / rad)) } : editor;
  return fitEditorSelection(view, points, size, 0.8);
}

export function fitEditorSelection(editor: CameraView, points: Vector3[], size: ViewportSize, fill?: number): CameraView | undefined {
  if (!points.length || points.some(p => !p.every(Number.isFinite)) || size.width <= 0 || size.height <= 0) return;
  const min = new Vec(...points[0]), max = min.clone();
  for (const point of points) { const p = new Vec(...point); min.min(p); max.max(p); }
  const center = min.add(max).mulScalar(0.5);
  const view = { ...editor, target: tuple(center) };
  const { forward, right, up } = cameraBasis(view);
  const tanY = Math.tan((view.fov ?? 45) * rad / 2);
  const kx = tanY * size.width / size.height * (fill ?? Math.max(0.2, 1 - 64 / size.width));
  const ky = tanY * (fill ?? Math.max(0.2, 1 - 64 / size.height));
  const near = view.near ?? 0.01;
  let distance = Math.max(near * 2, 0.05), farDepth = 0;
  for (const point of points) {
    const offset = new Vec(...point).sub(center);
    const depth = offset.dot(forward);
    distance = Math.max(distance, Math.abs(offset.dot(right)) / kx - depth,
      Math.abs(offset.dot(up)) / ky - depth, near * 2 - depth);
    farDepth = Math.max(farDepth, depth);
  }
  return { ...view, distance, far: Math.max(view.far ?? 1000, distance + farDepth + 1) };
}

export function boxZoomView(view: CameraView, rect: ViewRect, size: ViewportSize, points: Vector3[]): CameraView | undefined {
  if (size.width <= 0 || size.height <= 0 || rect.width < 4 || rect.height < 4) return;
  const { forward, right, up } = cameraBasis(view);
  const origin = new Vec(...eye(view));
  const focal = size.height / (2 * Math.tan((view.fov ?? 45) * rad / 2));
  const near = view.near ?? 0.01, far = view.far ?? 1000;
  let nearest = Infinity;
  for (const point of points) {
    const offset = new Vec(...point).sub(origin);
    const depth = offset.dot(forward);
    if (depth <= near || depth > far) continue;
    const x = size.width / 2 + offset.dot(right) * focal / depth;
    const y = size.height / 2 - offset.dot(up) * focal / depth;
    if (x >= rect.left && x <= rect.left + rect.width && y >= rect.top && y <= rect.top + rect.height)
      nearest = Math.min(nearest, depth);
  }
  const depth = Number.isFinite(nearest) ? nearest : Math.min(far / 2, Math.max(near * 2, view.distance));
  const target = origin.addScaled(forward, depth)
    .addScaled(right, (rect.left + rect.width / 2 - size.width / 2) * depth / focal)
    .addScaled(up, (size.height / 2 - rect.top - rect.height / 2) * depth / focal);
  return { ...view, target: tuple(target), distance: Math.max(near * 2,
    depth * Math.max(rect.width / size.width, rect.height / size.height)) };
}

// The reference gizmo looks along the selected film-set axis from the current eye.
// Film-set (X,Y,Z) corresponds to renderer (X,-Z,Y). Avoid lookAt's singularity at the poles.
export const axisAngles = {
  '+X': [-90, 0], '-X': [90, 0], '+Y': [0, 0], '-Y': [180, 0],
  '+Z': [180, -89.999], '-Z': [0, 89.999]
} as const;
export function turnEditorView(view: CameraView, yaw: number, pitch: number) {
  return withEye({ ...view, yaw, pitch, up: undefined }, eye(view));
}
