import type { Mark, Point } from './shot-note';

type InkPath = { d: string; filled?: boolean; stroke?: number; echo?: boolean };
const xy = (x: number, y: number) => x.toFixed(2) + ' ' + y.toFixed(2);

// A tapered ribbon follows the actual samples. Average neighbouring tangents
// to keep joins smooth, even when the pointer slows down or doubles back.
function ribbon(points: Point[]) {
  const sides = [1, -1].map(sign => points.map((p, i) => {
    const a = points[i - 1] ?? p, b = points[i + 1] ?? p;
    const dx = b.x - a.x, dy = b.y - a.y;
    const speed = Math.hypot(dx, dy);
    const taper = Math.min(1, (i + 1) / 3, (points.length - i) / 3);
    const w = sign * (.65 + 1.15 * taper / (1 + speed / 30)) / Math.max(.01, speed);
    return { x: p.x - dy*w, y: p.y + dx*w };
  }));
  const chain = [...sides[0], ...sides[1].reverse()];
  let d = 'M' + xy(points[0].x, points[0].y);
  chain.forEach((p, i) => {
    const next = chain[(i + 1) % chain.length];
    d += 'Q' + xy(p.x, p.y) + ' ' + xy((p.x + next.x)/2, (p.y + next.y)/2);
  });
  return d + 'Z';
}

// Build only the presentation layer in pixels. The stored mark stays exact.
// No random state: a redraw must not make stationary annotations shimmer.
export function inkPaths(mark: Mark, width: number, height: number, noteId = '', order = 0): InkPath[] {
  const pixel = (p: Point) => ({ x: p.x * width, y: p.y * height });
  const start = pixel(mark.from);
  if (mark.kind === 'brush') return mark.strokes.map((stroke, index) =>
    ({ d: ribbon(stroke.map(pixel)), filled: true, stroke: index }));
  if (mark.kind === 'text' || mark.kind === 'pin') return [];
  // Use the same phase while dragging and after saving, independent of screen size.
  let seed = 0;
  for (let i = 0; i < noteId.length; i++) seed = (seed * 31 + noteId.charCodeAt(i)) | 0;
  const phase = (seed % 6283) * 1.618 + order * 2.4;
  const variation = Math.sin(phase);
  const end = pixel(mark.to);
  const paths: InkPath[] = [];
  function line(a: Point, b: Point) {
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx,dy);
    if (!length) return;
    const bend = Math.min(1.8, length * .025) * (1 + variation * .65);
    const at = (t: number, d: number) => xy(a.x + dx*t - dy*d/length, a.y + dy*t + dx*d/length);
    paths.push({ d: 'M' + at(0,0) + 'C' + at(.27,bend) + ' ' + at(.74,-bend*.55) + ' ' + at(1,0) });
    if (length > 48) paths.push({ echo: true, d: 'M' + at(.67,0) + 'Q' + at(.88,-bend) + ' ' + at(1,0) });
  }
  if (mark.kind === 'ellipse') {
    const rx = (end.x-start.x)/2, ry = (end.y-start.y)/2;
    const unit = Math.min(1, rx/32, ry/32);
    // Continue a little beyond a full turn, varying the seam and the contour.
    const point = (i: number) => {
      const angle = (i - 1.5) * Math.PI / 16 - Math.PI/2 + phase;
      const lift = i === 0 || i === 35 ? -3 : i > 31 ? 1 : 0;
      const wave = unit * (1.6*Math.sin(angle*3 + phase) + .65*Math.cos(angle*5 - phase) + lift);
      return { x: start.x + rx + (rx + wave)*Math.cos(angle),
        y: start.y + ry + (ry + wave)*Math.sin(angle) };
    };
    const first = point(0);
    let d = 'M' + xy(first.x,first.y);
    for (let i=1; i<35; i++) {
      const p = point(i), q = point(i+1);
      d += 'Q' + xy(p.x,p.y) + ' ' + xy((p.x+q.x)/2,(p.y+q.y)/2);
    }
    paths.push({ d: d + 'L' + xy(point(35).x,point(35).y) });
  } else if (mark.kind === 'box') {
    const w = end.x-start.x, h = end.y-start.y;
    const r = Math.min(32, w*.15, h*.15) * (1 + variation*.16);
    const bow = Math.min(1.7, r*.12) * (1 - variation*1.6);
    const p = (x: number, y: number) => xy(start.x+x, start.y+y) + ' ';
    paths.push({ d: 'M' + p(r,0) + 'Q' + p(.45*w,bow) + p(w-r,0)
      + 'Q' + p(w,0) + p(w,r) + 'Q' + p(w+bow,h*.4) + p(w,h-r)
      + 'Q' + p(w,h) + p(w-r,h) + 'Q' + p(w*.6,h-bow) + p(r,h)
      + 'Q' + p(0,h) + p(0,h-r) + 'Q' + p(-bow,h*.6) + p(0,r)
      + 'Q' + p(0,0) + p(r,0) + 'Z' });
    paths.push({ echo: true, d: 'M' + p(0,r) + 'Q' + p(2*bow,h*.5) + p(0,h-r) });
  } else {
    const points = mark.kind === 'path' ? mark.points.map(pixel) : [start,end];
    for (let i=1; i<points.length; i++) line(points[i-1], points[i]);
    if (mark.kind !== 'line') {
      const tail = points[points.length-2];
      const angle = Math.atan2(end.y-tail.y,end.x-tail.x);
      const size = mark.kind === 'path' ? 13 : Math.min(22, Math.hypot(end.y-tail.y,end.x-tail.x)*.44);
      for (const offset of [-.32 + variation*.05,.38 - variation*.04]) line(end, {
        x: end.x - size*Math.cos(angle+offset), y: end.y - size*Math.sin(angle+offset)
      });
    }
  }
  return paths;
}

// Anchor the left edge before typing, reserving some writing space near the right border.
export function inkLabel(text: string, point: Point, width: number, height: number, size = 18) {
  const scale = size / 18, lineHeight = 22 * scale;
  const x = Math.max(3, Math.min(width - 4 - Math.min(108, width / 3), point.x * width));
  const span = Math.max(20, Math.min(360 * scale, width - x - 4));
  const lines: string[] = [];
  let current = '', used = 0;
  let longest = 0;
  for (const char of text) {
    const advance = scale * (char.charCodeAt(0) > 255 ? 18 : /[MW@%]/.test(char) ? 17 : 11);
    if (current && used + advance > span) {
      lines.push(current);
      current = '';
      used = 0;
    }
    current += char;
    used += advance;
    longest = Math.max(longest, used);
  }
  lines.push(current);
  return { x, y: Math.max(3, Math.min(point.y * height, height - lineHeight * lines.length)), lines, span, lineHeight, longest };
}
