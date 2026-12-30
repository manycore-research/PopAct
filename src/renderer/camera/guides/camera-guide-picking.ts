import { type Entity, type Gizmo, Mat4, Ray, Vec3 } from 'playcanvas';
import type { CameraGuide } from './camera-guides';
import type { cameraGuideVisuals } from './camera-guide-visuals';
import { isTrajectoryDot, type GuidePoint } from './camera-guide-edit';
import type { cameraSurfacePicker } from './camera-surface-pick';
import { shotPlacementPoint, perspectivePlacementBoundaryPoint } from '../../../shared/station-placement';
import type { Vector3 } from '../../../shared/project';

// Use the gizmos' picking shapes, including their wider invisible hit areas.
export function hitsTransformHandle(ray: Ray, gizmos: readonly Gizmo[]) {
  const inverse = new Mat4();
  const local = new Ray();
  for (const gizmo of gizmos) {
    if (!gizmo.enabled || !gizmo.root.enabled) continue;
    for (const shape of gizmo.intersectShapes) {
      if (shape.disabled || !shape.entity.enabled) continue;
      for (const mesh of shape.triData) {
        inverse.mul2(shape.entity.getWorldTransform(), mesh.transform).invert();
        inverse.transformPoint(ray.origin, local.origin);
        inverse.transformVector(ray.direction, local.direction).normalize();
        if (mesh.tris.some(triangle => triangle.intersectsRay(local))) return true;
      }
    }
  }
  return false;
}

export interface GuideHit {
  guide: CameraGuide;
  target: GuidePoint;
  choices?: { label: string; select(): void }[];
}

type ScreenPoint = { x: number; y: number };

export function midpointObscures(marker: GuidePoint, point: ScreenPoint, insert?: GuidePoint, midpoint?: ScreenPoint) {
  return !!midpoint && !!marker.clipId && marker.clipId === insert?.clipId && !marker.station && !marker.insert &&
    Math.hypot(point.x - midpoint.x, point.y - midpoint.y) <= 24;
}

export function cameraGuidePicking(
  editor: Entity, canvas: HTMLCanvasElement, visuals: ReturnType<typeof cameraGuideVisuals>,
  pickSurface: ReturnType<typeof cameraSurfacePicker>, hidden?: (x: number, y: number, depth: number) => boolean
) {
  const depth = (p: Vec3) => p.clone().sub(editor.getPosition()).dot(editor.forward);
  function project(p: Vector3) {
    const world = new Vec3(...p),
      d = depth(world),
      lens = editor.camera!;
    if (d >= lens.nearClip && d <= lens.farClip) return lens.worldToScreen(world);
  }

  const stationRects = new Map<string, {left: number; top: number; width: number; height: number}>();
  function screenRay(x: number, y: number) {
    const direction = editor.camera!.screenToWorld(x, y, 1).sub(editor.getPosition());
    return direction.mulScalar(1 / direction.dot(editor.forward));
  }
  function pointerRay(x: number, y: number) {
    return new Ray(editor.getPosition(), screenRay(x, y).normalize());
  }

  function hitPoint(candidates: CameraGuide[], x: number, y: number): GuideHit | undefined {
    let surfaceDepth: number | undefined;
    const handles = candidates
      .flatMap(guide => {
        const insert = guide.points.find(marker => marker.insert);
        const midpoint = insert && project(insert.point);
        return guide.points.map((target) => {
          const p = project(target.point);
          const dx = p ? x - p.x : Infinity,
            dy = p ? y - p.y : Infinity;
          const rect = target.station && target.selected && stationRects.get(guide.id);
          const modeled = rect && Math.abs(x - rect.left - rect.width / 2) <= Math.max(30, rect.width) / 2 &&
            Math.abs(y - rect.top - rect.height / 2) <= Math.max(24, rect.height) / 2;
          const inside = rect ? modeled : target.station ? Math.abs(dx) <= 15 && Math.abs(dy) <= 12 : Math.hypot(dx, dy) <= 12;
          return { guide, target, screen: p, distance: inside && p && !midpointObscures(target, p, insert, midpoint) ? Math.hypot(dx, dy) : Infinity, depth: depth(new Vec3(...target.point)) };
        });
      })
      .filter(h => {
        if (!Number.isFinite(h.distance)) return false;
        if (!isTrajectoryDot(h.target)) return true;
        if (hidden) return !hidden(x, y, h.depth);
        if (surfaceDepth === undefined) {
          const surface = pickSurface(pointerRay(x, y));
          surfaceDepth = surface ? depth(surface.point) + 0.001 : Infinity;
        }
        return h.depth <= surfaceDepth;
      })
      .sort((a, b) => Number(!!b.target.insert) - Number(!!a.target.insert) || a.distance - b.distance || Number(!!b.target.selected) - Number(!!a.target.selected) || a.depth - b.depth);
    const first = handles[0];
    if (first) {
      if (first.target.insert || !first.target.label || !first.screen) return first;
      const center = first.screen;
      const stack = handles.filter(h => h.target.label && h.screen && Math.hypot(h.screen.x - center.x, h.screen.y - center.y) <= 4);
      if (stack.length < 2) return first;
      return { ...first, target: { ...first.target, activateOnPress: false, selectOnDrag: true },
        choices: stack.map(h => ({label: h.target.station ? h.target.label! : h.guide.name + ' · ' + h.target.label, select: h.target.select})) };
    }
  }

  // A visible camera without an editing target still covers the world for hover (null).
  // Presses continue to resolve only actionable targets.
  function hit(current: CameraGuide[], x: number, y: number, mode: 'press' | 'hover' = 'press'): GuideHit | null | undefined {
    const candidates = current.filter(g => g.interactive);
    if (!candidates.length && mode === 'press') return;
    const point = hitPoint(candidates, x, y);
    if (point) return point;
    const ray = pointerRay(x, y);
    const body = visuals.pick(ray);
    const guide = body && candidates.find((g) => g.id === visuals.modelId(body.entity));
    if (guide?.body) return { guide, target: guide.body };

    if (body && mode === 'hover') return null;
    return hitPath(candidates, x, y, ray);
  }

  function projectSegment(start: Vector3, end: Vector3) {
    const lens = editor.camera!;
    const a = new Vec3(...start), b = new Vec3(...end);
    const startDepth = depth(a), endDepth = depth(b);
    const clampDepth = (d: number) => Math.max(lens.nearClip, Math.min(lens.farClip, d));
    const da = clampDepth(startDepth), db = clampDepth(endDepth);
    if (a.equalsApprox(b, 1e-8) || (da === db && (startDepth !== da || endDepth !== db))) return;
    const delta = endDepth - startDepth;
    if (delta) {
      const line = b.clone().sub(a);
      if (da !== startDepth) a.add(line.clone().mulScalar((da - startDepth) / delta));
      if (db !== endDepth) b.add(line.mulScalar((db - endDepth) / delta));
    }
    return { a, b, da, db, pa: lens.worldToScreen(a), pb: lens.worldToScreen(b) };
  }

  function hitPath(candidates: CameraGuide[], x: number, y: number, ray: Ray): GuideHit | undefined {
    let closest = 7,
      best: { guide: CameraGuide; index: number; segment: number; position: Vec3 } | undefined;
    const lens = editor.camera!;
    let surfaceDepth: number | undefined;
    for (const guide of candidates) {
      if (!guide.pathTarget) continue;
      for (const [index, points] of guide.paths.entries()) {
        for (let i = 1; i < points.length; i++) {
          const line = projectSegment(points[i - 1], points[i]);
          if (!line) continue;
          const { a, b, da, db, pa, pb } = line;
          const dx = pb.x - pa.x, dy = pb.y - pa.y;
          const t = Math.max(0, Math.min(1, ((x - pa.x) * dx + (y - pa.y) * dy) / (dx * dx + dy * dy || 1)));
          const d = Math.hypot(x - pa.x - t * dx, y - pa.y - t * dy);
          if (d < closest) {
            const position = new Vec3().lerp(a, b, (t * da) / ((1 - t) * db + t * da));
            if (surfaceDepth === undefined) {
              const surface = pickSurface(ray);
              surfaceDepth = surface ? depth(surface.point) + 0.001 : Infinity;
            }
            const pathDepth = depth(position);
            if (pathDepth > Math.min(lens.farClip, surfaceDepth) || hidden?.(x, y, pathDepth)) continue;
            closest = d;
            best = { guide, index, segment: i - 1, position };
          }
        }
      }
    }
    if (!best) return;
    const { guide: owner, index, segment, position } = best;
    return { guide: owner, target: owner.pathTarget!(index, [position.x, position.y, position.z], segment) };
  }

  function placementPoint(height: number, x: number, y: number): Vector3 | undefined {
    const lens = editor.camera!,
      origin = editor.getPosition();
    const clip = { near: lens.nearClip + 1e-5, far: lens.farClip - 1e-5, forward: editor.forward };
    let point = shotPlacementPoint(origin, screenRay(x, y), height);
    const d = point && depth(new Vec3(point.x, point.y, point.z));
    if (!point || d! > clip.far)
      point = perspectivePlacementBoundaryPoint(
        origin,
        screenRay(x, canvas.clientHeight),
        screenRay(x, 0),
        1 - y / canvas.clientHeight,
        { height, clip }
      );
    else if (d! < clip.near) point = undefined;
    return point && [point.x, point.y, point.z];
  }

  return { project, projectSegment, depth, stationRects, screenRay, pointerRay, hitPoint, hitPath, hit, placementPoint };
}
