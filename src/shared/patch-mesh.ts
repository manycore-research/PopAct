import type { Vector3 } from './project';

export type Point = { p: Vector3; n: Vector3 };

export class PatchMesh {
  positions: number[] = [];
  normals: number[] = [];
  indices: number[] = [];
  private vertices = new Map<string, number>();
  constructor(private extent: number) { }

  private vertex({ p, n }: Point) {
    // Use the model scale for position roundoff at periodic and mirrored seams.
    const key = p.map(c => Math.round(c / this.extent * 1e12)).join(',') + '/' + n.map(c => Math.round(c * 1e12)).join(',');
    const seen = this.vertices.get(key);
    if (seen !== undefined) return seen;
    const id = this.positions.length / 3;
    this.vertices.set(key, id);
    this.positions.push(...p);
    this.normals.push(...n);
    return id;
  }

  private triangle(a: number, b: number, c: number) {
    if (a === b || a === c || b === c) return;
    const p = this.positions, n = this.normals, i = a * 3, j = b * 3, k = c * 3;
    const ux = p[j] - p[i], uy = p[j + 1] - p[i + 1], uz = p[j + 2] - p[i + 2];
    const vx = p[k] - p[i], vy = p[k + 1] - p[i + 1], vz = p[k + 2] - p[i + 2];
    const facing = (uy * vz - uz * vy) * n[i] + (uz * vx - ux * vz) * n[i + 1] + (ux * vy - uy * vx) * n[i + 2];
    if (facing > 0) this.indices.push(a, b, c);
    else if (facing < 0) this.indices.push(a, c, b);
  }

  cap(points: Point[], triangles: number[]) {
    const ids = points.map(point => this.vertex(point));
    for (let i = 0; i < triangles.length; i += 3)
      this.triangle(ids[triangles[i]], ids[triangles[i + 1]], ids[triangles[i + 2]]);
  }

  strip(rows: Point[][]) {
    let last: number[] = [];
    for (const row of rows) {
      const next = row.map(p => this.vertex(p));
      for (let i = 1; i < last.length; i++) {
        this.triangle(last[i - 1], last[i], next[i]);
        this.triangle(last[i - 1], next[i], next[i - 1]);
      }
      last = next;
    }
  }
}
