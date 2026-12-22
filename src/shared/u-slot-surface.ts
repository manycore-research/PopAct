import earcut from 'earcut';
import { PatchMesh, type Point } from './patch-mesh';
import type { USlot } from './u-slot';

type Pair = [number, number];

function outward(a: Pair, b: Pair): Pair {
  return [Math.sign(b[1] - a[1]), -Math.sign(b[0] - a[0])];
}

// Extrude a through-notch open towards +Z. A horizontal section consists of
// straight walls and quarter circles, with opposite curvature at the two roots.
export function uSlotSurface(g: USlot) {
  const w = g.width / 2, d = g.depth / 2, s = g.slotWidth / 2, back = d - g.slotDepth;
  const outline: Pair[] = [[-w,-d], [w,-d], [w,d], [s,d], [s,back], [-s,back], [-s,d], [-w,d]];
  const mesh = new PatchMesh(Math.max(g.width, g.depth, g.height));
  const corners = outline.map(([x,z], i) => {
    const incoming = outward(outline[(i + outline.length - 1) % outline.length], outline[i]);
    const outgoing = outward(outline[i], outline[(i + 1) % outline.length]);
    const turn = incoming[0] * outgoing[1] - incoming[1] * outgoing[0];
    return { x, z, incoming, outgoing, turn };
  });
  const steps = Array.from({length: g.bevelSegments + 1}, (_, i) => i * Math.PI / (2 * g.bevelSegments));
  function section(level: number, top: boolean) {
    const pole = level === g.bevelSegments;
    const sin = pole ? 1 : Math.sin(steps[level]), cos = pole ? 0 : Math.cos(steps[level]);
    const b = g.bevel, inset = b * (1 - cos), rise = b * (1 - sin);
    const y = top ? g.height - rise : rise;
    const ring: Point[] = [];
    for (const { x, z, incoming, outgoing, turn } of corners) {
      const sumX = incoming[0] + outgoing[0], sumZ = incoming[1] + outgoing[1];
      // On the cap both adjacent edge strips meet at one miter. Ease the
      // concave radius to zero with a horizontal tangent at the vertical wall.
      const radius = turn > 0 ? b * cos : b * (1 - sin) ** 2 * (1 + 2 * sin);
      const offset = inset + turn * radius;
      for (const a of steps) {
        const nx = incoming[0] * Math.cos(a) + outgoing[0] * Math.sin(a);
        const nz = incoming[1] * Math.cos(a) + outgoing[1] * Math.sin(a);
        const projection = sumX * nx + sumZ * nz;
        // Surface derivative in the outward direction; shared endpoints give
        // the same tangent normals as the straight quarter-cylinder strips.
        const up = turn > 0 ? sin : sin * projection + 6 * sin * (1 - sin) * cos * (projection - 1);
        const norm = Math.hypot(cos, up);
        ring.push({
          p: [x - offset * sumX + turn * radius * nx, y, z - offset * sumZ + turn * radius * nz],
          n: [nx * cos / norm, (top ? up : -up) / norm, nz * cos / norm]
        });
      }
    }
    if (pole) {
      const cap = ring.filter((_, i) => i % steps.length === 0);
      mesh.cap(cap, earcut(cap.flatMap(({p}) => [p[0], p[2]])));
    }
    return [...ring, ring[0]];
  }
  const bottom = steps.map((_, i) => section(g.bevelSegments - i, false));
  const top = steps.map((_, i) => section(i, true));
  mesh.strip([...bottom, ...top]);
  return mesh;
}
