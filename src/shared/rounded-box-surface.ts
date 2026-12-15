import { PatchMesh, type Point } from './patch-mesh';
import type { ModelGeometry } from './modeling';

// Sweep the rounded XZ outline up the sides and around both rims. Separate
// radii let a thin laptop lid have broad corners and a much smaller edge bevel.
export function roundedBoxSurface(g: Extract<ModelGeometry, { kind: 'rounded-box' }>) {
  const steps = g.segments ?? 8;
  const halfHeight = g.height / 2;
  const bevel = g.edgeRadius ?? Math.min(g.cornerRadius, halfHeight);
  const mesh = new PatchMesh(Math.max(g.width, g.height, g.depth));
  const outline: { cx: number; cz: number; nx: number; nz: number }[] = [];
  for (let q = 0; q < 4; q++) {
    const cx = (q === 0 || q === 3 ? 1 : -1) * (g.width / 2 - g.cornerRadius);
    const cz = (q < 2 ? 1 : -1) * (g.depth / 2 - g.cornerRadius);
    for (let i = 0; i <= steps; i++) {
      const angle = (q + i / steps) * Math.PI / 2;
      outline.push({ cx, cz, nx: Math.cos(angle), nz: Math.sin(angle) });
    }
  }
  outline.push(outline[0]);

  function section(sign: number, step: number): Point[] {
    const angle = step * Math.PI / (2 * steps);
    const horizontal = step === steps ? 0 : Math.cos(angle);
    const vertical = Math.sin(angle);
    const radius = g.cornerRadius - bevel + bevel * horizontal;
    const y = sign * (halfHeight - bevel + bevel * vertical);
    return outline.map(({ cx, cz, nx, nz }) => ({
      p: [cx + radius * nx, y, cz + radius * nz],
      n: [horizontal * nx, sign * vertical, horizontal * nz]
    }));
  }

  const rows: Point[][] = [];
  for (const sign of [-1, 1]) {
    const rim = section(sign, steps);
    const center: Point = { p: [0, sign * halfHeight, 0], n: [0, sign, 0] };
    const triangles = rim.slice(1).flatMap((_, i) => [0, i + 1, i + 2]);
    mesh.cap([center, ...rim], triangles);
    const last = bevel > 0 ? steps : 0;
    for (let i = 0; i <= last; i++) rows.push(section(sign, sign < 0 ? last - i : i));
  }
  mesh.strip(rows);
  return mesh;
}
