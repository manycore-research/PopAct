import type { PartDecal } from './modeling';

type Vertex = { x: number; y: number; u: number; v: number };

function clip(vertices: Vertex[], axis: 'u' | 'v', edge: number, direction: number) {
  const result: Vertex[] = [];
  for (const [i, current] of vertices.entries()) {
    const previous = vertices[(i + vertices.length - 1) % vertices.length];
    const inside = (current[axis] - edge) * direction >= 0;
    if (inside !== ((previous[axis] - edge) * direction >= 0)) {
      const t = (edge - previous[axis]) / (current[axis] - previous[axis]);
      const mix = (a: number, b: number) => a + (b - a) * t;
      result.push({ x: mix(previous.x, current.x), y: mix(previous.y, current.y),
        u: mix(previous.u, current.u), v: mix(previous.v, current.v) });
    }
    if (inside) result.push(current);
  }
  return result;
}

// Clip the sticker against the existing front triangles so holes, corners and
// bevels stay exposed, including when the user moves the sticker past an edge.
export function decalMesh(
  surface: { positions: ArrayLike<number>; indices?: ArrayLike<number> },
  frontZ: number, decal: Omit<PartDecal, 'png'>
) {
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [];
  const angle = decal.rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const count = surface.indices?.length ?? surface.positions.length / 3;
  for (let i = 0; i < count; i += 3) {
    const vertices: Vertex[] = [];
    for (let j = 0; j < 3; j++) {
      const offset = (surface.indices?.[i + j] ?? i + j) * 3;
      if (Math.abs(surface.positions[offset + 2] - frontZ) > 1e-7) break;
      const x = surface.positions[offset], y = surface.positions[offset + 1];
      const dx = x - decal.center[0], dy = y - decal.center[1];
      vertices.push({ x, y, u: (dx * cos + dy * sin) / decal.size[0] + .5,
        v: .5 - (dy * cos - dx * sin) / decal.size[1] });
    }
    if (vertices.length !== 3) continue;
    const [a, b, c] = vertices;
    if ((b.x - a.x) * (c.y - a.y) <= (b.y - a.y) * (c.x - a.x)) continue;
    const polygon = clip(clip(clip(clip(vertices, 'u', 0, 1), 'u', 1, -1), 'v', 0, 1), 'v', 1, -1);
    for (let j = 1; j + 1 < polygon.length; j++) {
      for (const { x, y, u, v } of [polygon[0], polygon[j], polygon[j + 1]]) {
        positions.push(x, y, frontZ);
        normals.push(0, 0, 1);
        uvs.push(u, v);
      }
    }
  }
  return { positions, normals, uvs };
}
