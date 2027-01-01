import { eye, rad } from '../shared/camera-geometry';
import type { CameraView, Vector3 } from '../shared/project';
import type { ShotGuide, ShotMark } from '../shared/shot-notes';
import { Vec3 } from '../shared/spatial-math';

export type Point = [number, number];
export type Rect = [number, number, number, number];
export const round = (n: number) => Math.round(n * 1e6) / 1e6;
export function rounded(values: number[]) { return values.map(round); }

// Camera coordinates have positive forward depth. Keep depth until after clipping.
export function projection(view: CameraView | undefined, aspect: number, guide?: ShotGuide) {
  if (guide && guide.kind !== 'scene') {
    const { center, height, kind } = guide;
    return {
      aspect, near: -Infinity, far: Infinity, orthographic: true,
      camera([x, y, z]: Vector3): Vector3 {
        return kind === 'top' ? [x - center[0], center[2] - z, center[1] - y]
          : [center[2] - z, y - center[1], center[0] - x];
      },
      uv([x, y]: Vector3): Point { return [.5 + x / (height * aspect), .5 - y / height]; }
    };
  }
  if (guide) {
    view = guide.view;
    aspect = guide.aspect ?? aspect;
  }
  if (!view || !view.distance) return;
  const origin = new Vec3(...eye(view));
  const half = Math.tan((view.fov ?? 45) * rad / 2);
  const rectified = view.rectified && Math.abs(view.pitch) < 89.9;
  const yaw = view.yaw * rad;
  const forward = rectified ? new Vec3(-Math.sin(yaw), 0, -Math.cos(yaw))
    : new Vec3(...view.target).sub(origin).normalize();
  const vertical = rectified ? Vec3.UP : new Vec3(...(view.up ?? [0, 1, 0]));
  const right = new Vec3().cross(forward, vertical);
  if (right.lengthSq() < 1e-12) right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  right.normalize();
  const up = new Vec3().cross(right, forward);
  const [dx, dy] = rectified ? [0, -Math.tan(view.pitch * rad) / half] : view.projectionOffset ?? [0, 0];
  const far = view.far ?? Infinity;
  return {
    aspect, orthographic: false, near: view.clippingEnabled === false ? Math.min(.01, far / 2) : view.near ?? .01, far,
    camera(point: Vector3): Vector3 {
      const p = new Vec3(...point).sub(origin);
      return [p.dot(right), p.dot(up), p.dot(forward)];
    },
    uv([x, y, depth]: Vector3): Point {
      return [.5 + (x / (half * depth * aspect) - dx) / 2, .5 - (y / (half * depth) - dy) / 2];
    }
  };
}

export type Projection = NonNullable<ReturnType<typeof projection>>;

export function project(p: Projection, at: Vector3) {
  const xyz = p.camera(at);
  if (xyz[2] < p.near || xyz[2] > p.far) return;
  return p.uv(xyz);
}

export function boxRect(box: Extract<ShotMark, { kind: 'box' }>): Rect {
  const { from: a, to: b } = box;
  return [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
}

export function boxFit(bounds: Rect, box: Rect) {
  const [x, y, r, b] = bounds;
  const intersection = Math.max(0, Math.min(r, box[2]) - Math.max(x, box[0]))
    * Math.max(0, Math.min(b, box[3]) - Math.max(y, box[1]));
  const area = (r - x) * (b - y);
  const width = box[2] - box[0];
  return {
    bounds: rounded(bounds), width: round(r - x), outsideFrame: x < 0 || y < 0 || r > 1 || b > 1,
    centerDeltaToBox: rounded([(box[0] + box[2] - x - r) / 2, (box[1] + box[3] - y - b) / 2]),
    widthDeltaToBox: round(width - (r - x)), overlapArea: round(intersection),
    fractionInsideBox: area > 0 ? round(intersection / area) : undefined
  };
}

export interface Anchor { id: string; name: string; position: Vector3 }

export function arrowEvidence(p: Projection, mark: Extract<ShotMark, { kind: 'arrow' }>, objects: Anchor[], precedingId?: string) {
  const dx = (mark.to.x - mark.from.x) * p.aspect, dy = mark.to.y - mark.from.y;
  if (!dx && !dy) return { unavailable: 'zero_length' };
  const candidates = objects.flatMap(object => {
    const uv = project(p, object.position);
    if (!uv || (object.id !== precedingId && uv.some(v => v < 0 || v > 1))) return [];
    return [{ object, uv, distance: Math.hypot((uv[0] - mark.from.x) * p.aspect, uv[1] - mark.from.y) }];
  });
  const previous = candidates.find(c => c.object.id === precedingId);
  const first = previous ?? candidates.sort((a, b) => a.distance - b.distance)[0];
  if (!first) return { unavailable: 'no_projectable_pivot' };
  const { object, uv } = first;
  function angle(point: Point) {
    const x = (point[0] - uv[0]) * p.aspect, y = point[1] - uv[1];
    if (Math.hypot(x, y) < 1e-7) return;
    return round(Math.atan2(Math.abs(x * dy - y * dx), x * dx + y * dy) / rad);
  }
  const axes = ['X', 'Y', 'Z'].flatMap((label, index) => [-1, 1].flatMap(sign => {
    const point: Vector3 = [...object.position];
    point[index] += sign * .001;
    const at = project(p, point);
    const degrees = at && angle(at);
    return degrees === undefined ? [] : [{ axis: (sign > 0 ? '+' : '-') + label, degrees }];
  })).sort((a, b) => a.degrees - b.degrees);
  const aligned = candidates.flatMap(other => {
    const degrees = angle(other.uv);
    if (degrees === undefined || degrees > 10) return [];
    const delta = other.object.position.map((v, i) => v - object.position[i]);
    return [{ id: other.object.id, name: other.object.name, degrees, deltaXYZ: rounded(delta) }];
  }).sort((a, b) => a.degrees - b.degrees);
  return {
    pivotId: object.id, basis: previous ? 'preceding_reference' : 'nearest_projected_pivot',
    pivotUV: rounded(uv), projectedAxes: axes.slice(0, 2), alignedPivots: aligned.slice(0, 3)
  };
}
