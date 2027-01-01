import type { ToolbarAnchor } from '../viewport-controls/toolbar-position';

type XY = { x: number; y: number };
export type Handle = { kind: 'corner'; x: number; y: number } | { kind: 'ball'; x: number; y: number; radius: number };
export type Turn = { x: number; y: number; z: number; angle: number };

export function controlFrame(bounds: ToolbarAnchor, width: number, height: number) {
  const x = (bounds.left + bounds.right) * width / 2;
  const y = (bounds.top + bounds.bottom) * height / 2;
  const w = Math.max(14, (bounds.right - bounds.left) * width / 2 + 5);
  const h = Math.max(14, (bounds.bottom - bounds.top) * height / 2 + 5);
  const radius = Math.max(32, Math.max(w, h) * 1.1);
  const corners = [-1, 1].flatMap(i => [-1, 1].map(j => ({
    x: Math.max(5, Math.min(width - 5, x + i * w)),
    y: Math.max(5, Math.min(height - 5, y + j * h))
  })));
  return { x, y, radius, corners };
}

export function handleAt(frame: ReturnType<typeof controlFrame>, rotation: boolean, point: XY): Handle | undefined {
  const x = point.x - frame.x, y = point.y - frame.y;
  if (rotation) {
    if (Math.hypot(x, y) <= frame.radius) return { kind: 'ball', x, y, radius: frame.radius };
    return;
  }
  const corner = frame.corners.find(c => Math.abs(point.x - c.x) <= 10 && Math.abs(point.y - c.y) <= 10);
  if (corner) return { kind: 'corner', x: corner.x - frame.x, y: corner.y - frame.y };
}

// Project onto the original diagonal so crossing the pivot never flips the model.
export function cornerFactor({ x, y }: XY, dx: number, dy: number) {
  return Math.max(.1, Math.min(10, 1 + (x * dx + y * dy) / Math.max(1, x * x + y * y)));
}

export function ballTurn(start: XY & { radius: number }, dx: number, dy: number): Turn {
  function project(x: number, y: number) {
    const d = Math.hypot(x, y) / start.radius;
    const z = d < Math.SQRT1_2 ? Math.sqrt(1 - d * d) : .5 / d;
    return { x: x / start.radius, y: -y / start.radius, z };
  }
  const a = project(start.x, start.y), b = project(start.x + dx, start.y + dy);
  const x = a.y*b.z - a.z*b.y, y = a.z*b.x - a.x*b.z, z = a.x*b.y - a.y*b.x;
  const length = Math.hypot(x, y, z);
  if (!length) return { x: 0, y: 1, z: 0, angle: 0 };
  return { x: x/length, y: y/length, z: z/length, angle: Math.atan2(length, a.x*b.x + a.y*b.y + a.z*b.z) };
}

// Orthographic projection of a great circle. The sign of its normal distinguishes front and back.
export function projectRing(normal: number[], turn?: Turn) {
  let [a,b,c] = normal;
  if (turn) {
    const { x,y,z,angle } = turn;
    const cos = Math.cos(angle), sin = Math.sin(angle), dot = (a*x + b*y + c*z) * (1 - cos);
    [a,b,c] = [a*cos + (y*c-z*b)*sin + x*dot, b*cos + (z*a-x*c)*sin + y*dot, c*cos + (x*b-y*a)*sin + z*dot];
  }
  return { angle: Math.atan2(a,b) * 180 / Math.PI, ratio: c };
}
