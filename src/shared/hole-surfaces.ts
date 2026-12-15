// Tessellate tangent surface patches. Shared analytic normals keep shading independent
// of cap triangulation, including where a round bore meets a curved cylinder.
import type { CounterboredPlate, CrossBoredShell } from './hole-models';
import type { Vector3 } from './project';

import { PatchMesh, type Point } from './patch-mesh';
const halfPi = Math.PI / 2;
function samples(count: number, length: number) {
  return Array.from({ length: count + 1 }, (_, i) => i / count * length);
}

type Ring = { radius: number; y: number; radial: number; up: number };
function lathe(r: Ring, a: number): Point {
  const x = Math.cos(a), z = Math.sin(a);
  return { p: [r.radius * x, r.y, r.radius * z], n: [r.radial * x, r.up, r.radial * z] };
}

// Intersection of a ray with the rounded rectangle at a given bevel elevation.
function rectangleEdge(a: number, w: number, d: number, r: number) {
  const x = Math.abs(Math.cos(a)), z = Math.abs(Math.sin(a)), hw = w + r, hd = d + r;
  if (z * hw <= d * x) return hw / x;
  if (x * hd <= w * z) return hd / z;
  const along = w * x + d * z, across = w * z - d * x;
  return along + Math.sqrt(Math.max(0, r * r - across * across));
}

export function plateSurface(g: CounterboredPlate) {
  const { width, depth, height, bevel: b, boreRadius: inner, recessRadius: outer } = g;
  const ledge = height - g.recessDepth, w = width / 2 - b, d = depth / 2 - b;
  const quarter = samples(g.bevelSegments, halfPi);
  const angles = samples(g.segments, 2 * Math.PI);
  // Include curved corner contacts, even on a long, narrow plate.
  for (const t of quarter) {
    const a = Math.atan2(d + b * Math.sin(t), w + b * Math.cos(t));
    angles.push(a, Math.PI - a, Math.PI + a, 2 * Math.PI - a);
  }
  const corner = Math.atan2(d, w);
  angles.push(corner, Math.PI - corner, Math.PI + corner, 2 * Math.PI - corner);
  const directions = [...new Set(angles)].sort((a, b) => a - b);
  const mesh = new PatchMesh(Math.max(width, depth, height));
  function rim(top: boolean, t: number): Point[] {
    const r = b * Math.sin(t), up = (top ? 1 : -1) * Math.cos(t);
    return directions.map(a => {
      const rho = rectangleEdge(a, w, d, r), x = rho * Math.cos(a), z = rho * Math.sin(a);
      const nx = x - Math.max(-w, Math.min(w, x)), nz = z - Math.max(-d, Math.min(d, z));
      return { p: [x, top ? height - b + b * Math.cos(t) : b - b * Math.cos(t), z], n: [nx / b, up, nz / b] };
    });
  }
  mesh.strip([...quarter.map(t => rim(false, t)), ...quarter.map(t => rim(true, halfPi - t))]);
  const ring = (radius: number, y: number, radial: number, up: number) => directions.map(a => lathe({ radius, y, radial, up }, a));
  const bottomLip = quarter.map(t => ring(inner + b - b * Math.sin(t), b - b * Math.cos(t), -Math.sin(t), -Math.cos(t)));
  const ledgeLip = quarter.map(t => ring(inner + b - b * Math.cos(t), ledge - b + b * Math.sin(t), -Math.cos(t), Math.sin(t)));
  const recessFoot = quarter.map(t => ring(outer - b + b * Math.sin(t), ledge + b - b * Math.cos(t), -Math.sin(t), Math.cos(t)));
  const topLip = quarter.map(t => ring(outer + b - b * Math.cos(t), height - b + b * Math.sin(t), -Math.cos(t), Math.sin(t)));
  mesh.strip([rim(false, 0), ...bottomLip, ...ledgeLip, ...recessFoot, ...topLip, rim(true, 0)]);
  return mesh;
}

function contact(radius: number, sign: number, port: number, bevel: number, a: number, t: number): Point {
  // A ball tangent to the tube and the bore is centred on their inward offsets.
  const x = Math.cos(a), y = Math.sin(a);
  const normalDot = -sign * port * x * x / radius;
  const ballRadius = bevel * Math.sqrt((1 + normalDot) / (1 - normalDot));
  const offsetRadius = radius - sign * ballRadius;
  const cx = (port + ballRadius) * x, cy = (port + ballRadius) * y;
  const cz = Math.sqrt(offsetRadius * offsetRadius - cx * cx);
  const angle = Math.acos(Math.max(-1, Math.min(1, -sign * cx * x / offsetRadius)));
  const shellWeight = Math.sin((1 - t) * angle) / Math.sin(angle);
  const boreWeight = Math.sin(t * angle) / Math.sin(angle);
  const n: Vector3 = [shellWeight * sign * cx / offsetRadius - boreWeight * x, -boreWeight * y,
    shellWeight * sign * cz / offsetRadius];
  return { p: [cx + ballRadius * n[0], cy + ballRadius * n[1], cz + ballRadius * n[2]], n };
}

export function shellSurface(g: CrossBoredShell) {
  const { outerRadius: outer, innerRadius: inner, height, bevel, boreRadius: port } = g;
  const mid = height / 2, arc = samples(g.segments / 4, halfPi), bevelSteps = samples(g.bevelSegments, 1);
  const around = samples(g.segments / 2, 1), mesh = new PatchMesh(Math.max(outer * 2, height));
  for (const side of [-1, 1]) {
    for (const vertical of [-1, 1]) {
      const mirror = (v: Point, face: number): Point => ({
        p: [side * v.p[0], mid + vertical * v.p[1], face * v.p[2]],
        n: [side * v.n[0], vertical * v.n[1], face * v.n[2]]
      });
      // Trim each cylindrical wall exactly along its own tangent curve. The same
      // curve is also the boundary of the lip below (no intersecting proxy bands).
      for (const [r, sign] of [[outer, 1], [inner, -1]]) {
        function wallRow(radius: number, elevation: number, limit: number, radial: number, up: number): Point[] {
          return around.map(u => {
            const p = lathe({ radius, y: elevation, radial, up }, (2 * u - 1) * limit);
            return mirror(p, 1);
          });
        }
        const rows = arc.map(a => {
          const v = contact(r, sign, port, bevel, a, 0);
          return wallRow(r, v.p[1], Math.atan2(v.p[2], v.p[0]), sign, 0);
        });
        for (const t of bevelSteps) {
          const angle = t * halfPi;
          rows.push(wallRow(r - sign * bevel * (1 - Math.cos(angle)), mid - bevel + bevel * Math.sin(angle),
            halfPi, sign * Math.cos(angle), Math.sin(angle)));
        }
        mesh.strip(rows);
      }
      for (const face of [-1, 1]) {
        const lip = (r: number, sign: number, t: number) => arc.map(a => mirror(contact(r, sign, port, bevel, a, t), face));
        mesh.strip([...bevelSteps.map(t => lip(outer, 1, t)), ...bevelSteps.map(t => lip(inner, -1, 1 - t))]);
      }
      mesh.strip([inner + bevel, outer - bevel].map(radius => around.map(u =>
        mirror(lathe({ radius, y: mid, radial: 0, up: 1 }, (2 * u - 1) * halfPi), 1))));
    }
  }
  return mesh;
}
