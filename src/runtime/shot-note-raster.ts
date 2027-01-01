import type { Node } from '@gltf-transform/core';
import type { Vector3 } from '../shared/project';
import { boxFit, round, rounded, type Projection, type Rect } from './shot-note-projection';

// Clip in camera space before perspective division, including faces crossing the eye plane.
function clip(points: Vector3[], z: number, side: number) {
  const result: Vector3[] = [];
  let a = points.at(-1)!;
  for (const b of points) {
    if ((a[2] >= z) !== (b[2] >= z)) {
      const t = (z - a[2]) / (b[2] - a[2]);
      result.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), z]);
    }
    if ((b[2] - z) * side >= 0) result.push(b);
    a = b;
  }
  return result;
}

function fill(depth: Float64Array, width: number, height: number, a: Vector3, b: Vector3, c: Vector3) {
  const left = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - .5));
  const right = Math.min(width - 1, Math.floor(Math.max(a[0], b[0], c[0]) - .5));
  const top = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - .5));
  const bottom = Math.min(height - 1, Math.floor(Math.max(a[1], b[1], c[1]) - .5));
  if (right < left || bottom < top) return;
  const u = b[0] - a[0], v = b[1] - a[1], s = c[0] - a[0], t = c[1] - a[1];
  const det = u * t - v * s;
  if (Math.abs(det) < 1e-10) return;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const dx = x + .5 - a[0], dy = y + .5 - a[1];
      const i = (dx * t - dy * s) / det, j = (dy * u - dx * v) / det;
      if (i < 0 || j < 0 || i + j > 1) continue;
      const at = y * width + x;
      depth[at] = Math.max(depth[at], a[2] + i * (b[2] - a[2]) + j * (c[2] - a[2]));
    }
  }
}

// Depth is reciprocal camera distance (negative linear distance for orthographic views).
export function raster(p: Projection, roots: Node[], targets: Set<string>, box?: Rect, masks?: boolean) {
  const width = Math.max(1, Math.round(384 * Math.min(1, p.aspect)));
  const height = Math.max(1, Math.round(384 * Math.min(1, 1 / p.aspect)));
  const size = width * height;
  const subject = new Float64Array(size).fill(-Infinity);
  const foreground = new Float64Array(size).fill(-Infinity);
  const owner = new Int32Array(size);
  const scratch = new Float64Array(size);
  const bounds: Rect = [Infinity, Infinity, -Infinity, -Infinity];
  const ids = roots.map(root => root.getExtras().objectId);
  const warnings = new Set<string>();
  const sampled = new Set<string>();
  let triangles = 0;
  function draw(depth: Float64Array, vertices: Vector3[]) {
    if (vertices.some(v => v[2] < p.near)) vertices = clip(vertices, p.near, 1);
    if (vertices.some(v => v[2] > p.far)) vertices = clip(vertices, p.far, -1);
    if (vertices.length < 3) return;
    const screen = vertices.map((v): Vector3 => {
      const [x, y] = p.uv(v);
      if (depth === subject) {
        bounds[0] = Math.min(bounds[0], x);
        bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], x);
        bounds[3] = Math.max(bounds[3], y);
      }
      return [x * width, y * height, p.orthographic ? -v[2] : 1 / v[2]];
    });
    for (let i = 2; i < screen.length; i++) fill(depth, width, height, screen[0], screen[i - 1], screen[i]);
  }
  roots.forEach((root, index) => {
    const id = ids[index];
    const selected = typeof id === 'string' && targets.has(id);
    const depth = selected ? subject : scratch.fill(-Infinity);
    root.traverse(node => {
      const matrix = node.getWorldMatrix();
      for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
        const positions = primitive.getAttribute('POSITION');
        if (!positions || primitive.getMode() !== 4) {
          warnings.add('non_triangle_skipped');
          continue;
        }
        if (selected) sampled.add(id);
        if (node.getSkin() || primitive.listTargets().length) warnings.add('bind_pose_only');
        const material = primitive.getMaterial();
        if (material && material.getAlphaMode() !== 'OPAQUE') warnings.add('alpha_treated_as_solid');
        const indices = primitive.getIndices();
        const count = indices?.getCount() ?? positions.getCount();
        triangles += Math.floor(count / 3);
        if (triangles > 3000000 || positions.getCount() > 3000000) throw Error('Geometry limit exceeded');
        const local: Vector3 = [0, 0, 0];
        const points = Array.from({ length: positions.getCount() }, (_, i) => {
          const [x, y, z] = positions.getElement(i, local);
          return p.camera([0, 1, 2].map(k => matrix[k] * x + matrix[4+k] * y + matrix[8+k] * z + matrix[12+k]) as Vector3);
        });
        const vertex = (i: number) => points[indices?.getScalar(i) ?? i];
        for (let i = 0; i + 2 < count; i += 3) draw(depth, [vertex(i), vertex(i + 1), vertex(i + 2)]);
      }
    });
    if (!selected) {
      for (let i = 0; i < size; i++) {
        if (scratch[i] <= foreground[i]) continue;
        foreground[i] = scratch[i];
        owner[i] = index;
      }
    }
  });
  let total = 0, visible = 0, inBox = 0, visibleInBox = 0;
  const blockers = new Map<number, number>();
  const mask = masks ? Buffer.alloc(Math.ceil(size / 4)) : undefined;
  const visibleRect: Rect = [width, height, 0, 0];
  for (let i = 0; i < size; i++) {
    if (subject[i] === -Infinity) continue;
    total++;
    const x = i % width, y = Math.floor(i / width);
    const inside = box && (x + .5) / width >= box[0] && (x + .5) / width <= box[2]
      && (y + .5) / height >= box[1] && (y + .5) / height <= box[3];
    if (inside) inBox++;
    const blocked = foreground[i] > subject[i] + 1e-9;
    if (mask) mask[i >> 2] |= (blocked ? 2 : 1) << ((i % 4) * 2);
    if (blocked) {
      blockers.set(owner[i], (blockers.get(owner[i]) ?? 0) + 1);
      continue;
    }
    visible++;
    if (inside) visibleInBox++;
    visibleRect[0] = Math.min(visibleRect[0], x);
    visibleRect[1] = Math.min(visibleRect[1], y);
    visibleRect[2] = Math.max(visibleRect[2], x + 1);
    visibleRect[3] = Math.max(visibleRect[3], y + 1);
  }
  return {
    objectIds: [...targets], method: 'whole-object union, solid double-sided mesh, sampled in-frame visibility',
    warnings: [...warnings], missingMeshes: [...targets].filter(id => !sampled.has(id)), width, height,
    projectedBounds: bounds.every(Number.isFinite) ? rounded(bounds) : null,
    fit: box && bounds.every(Number.isFinite) ? boxFit(bounds, box) : undefined,
    visibleBounds: visible ? rounded(visibleRect.map((v, i) => v / (i % 2 ? height : width))) : null,
    silhouettePixels: total, visiblePixels: visible, occludedFraction: total ? round(1 - visible / total) : null,
    boxPixels: box && { silhouette: inBox, visible: visibleInBox },
    blockers: [...blockers].map(([i, pixels]) => ({ id: ids[i], name: roots[i].getName(), pixels })),
    mask: mask && { encoding: 'base64 row-major top-left, 2 bits/pixel least significant first, 0 background 1 visible 2 occluded',
      data: mask.toString('base64') }
  };
}
