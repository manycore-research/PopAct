import { uSlotSurface } from './u-slot-surface';
import { roundedBoxSurface } from './rounded-box-surface';
import { plateSurface, shellSurface } from './hole-surfaces';
import { calculateNormals } from 'playcanvas/build/playcanvas/src/scene/geometry/geometry-utils.js';
import { panelUvs } from './weathering';
import earcut from 'earcut';
import { curvePoint, Quat, Vec3 } from './spatial-math';
import type { ModelGeometry } from './modeling';
import type { Vector3 } from './project';

type Shape<K extends ModelGeometry['kind']> = Extract<ModelGeometry, { kind: K }>;

class Surface {
  positions: number[] = [];
  indices: number[] = [];
  colors: number[] = [];
  vertex(p: Vec3, color = '#ffffff', shade = 1) {
    const i = this.positions.length / 3;
    this.positions.push(p.x, p.y, p.z);
    const rgb = parseInt(color.slice(1), 16);
    for (const value of [rgb >> 16, rgb >> 8 & 255, rgb & 255])
      this.colors.push(Math.min(255, Math.round(value * shade)));
    this.colors.push(255);
    return i;
  }
  quad(a: number, b: number, c: number, d: number) { this.indices.push(a,b,c, a,c,d); }
}

// The source mesh uses flat faces. Keep independent vertices at facet, shoulder
// and cap boundaries so their normals survive batching and GLB export.
function revolve(g: Shape<'turned-body'>, color: string) {
  const surface = new Surface();
  const angles = Array.from({length: g.segments}, (_, i) => 2 * Math.PI * i / g.segments);
  const rings = g.profile.map(([height, radius]) => angles.map(a =>
    new Vec3(radius * Math.cos(a), height, -radius * g.depthRatio * Math.sin(a))));
  for (let j = 1; j < rings.length; j++) {
    const lower = rings[j - 1], upper = rings[j];
    for (let i = 0; i < g.segments; i++) {
      const next = (i + 1) % g.segments;
      surface.quad(surface.vertex(lower[i], color), surface.vertex(lower[next], color),
        surface.vertex(upper[next], color), surface.vertex(upper[i], color));
    }
  }
  for (const ring of [rings[0].slice().reverse(), rings[rings.length - 1]]) {
    const ids = ring.map(p => surface.vertex(p, color));
    for (let i = 1; i < ids.length - 1; i++) surface.indices.push(ids[0], ids[i], ids[i + 1]);
  }
  return surface;
}

function loft(g: Shape<'loft'>, color: string) {
  const surface = new Surface();
  const n = g.rings[0].outline.length;
  for (const [j, ring] of g.rings.entries()) {
    const area = ring.outline.reduce((sum, [x,z], i) => {
      const [nx,nz] = ring.outline[(i+1)%n];
      return sum + x*nz - nx*z;
    }, 0);
    for (const [x,z] of ring.outline) surface.vertex(new Vec3(x, ring.height, z), ring.color ?? color);
    const start = j*n;
    if (j) for (let i=0; i<n; i++) {
      const a = start+i, b = start+(i+1)%n;
      if (area > 0) surface.quad(a-n,a,b,b-n);
      else surface.quad(b-n,b,a,a-n);
    }
    if (j === 0 || j === g.rings.length-1) {
      const cap = earcut(ring.outline.flat());
      for (let k=0; k<cap.length; k+=3) {
        const [a,b,c] = [cap[k]+start,cap[k+1]+start,cap[k+2]+start];
        surface.indices.push(a, j ? c : b, j ? b : c);
      }
    }
  }
  return surface;
}

// Uniform Catmull-Rom interpolation passes through every authored control point.
function sample(points: Vector3[], t: number) {
  const u = Math.max(0, Math.min(1,t)) * (points.length-1);
  const i = Math.min(Math.floor(u), points.length-2), f = u-i;
  const a = points[Math.max(0,i-1)], b = points[i], c = points[i+1], d = points[Math.min(i+2,points.length-1)];
  const component = (k: number) => b[k] + 0.5*f*((c[k]-a[k]) + f*((2*a[k]-5*b[k]+4*c[k]-d[k]) + f*(3*b[k]-a[k]-3*c[k]+d[k])));
  return new Vec3(component(0),component(1),component(2));
}

// Join complete cross-sections using shared vertices, including both periodic seams.
function joinRings(surface: Surface, from: number, to: number, sides: number) {
  for (let s = 0; s < sides; s++) {
    const next = (s + 1) % sides;
    surface.quad(from + s, from + next, to + next, to + s);
  }
}

function torus(g: Shape<'torus'>, color: string) {
  const surface = new Surface();
  const normals: number[] = [];
  const segments = g.segments ?? 96, sides = g.sides ?? 24;
  for (let i = 0; i < segments; i++) {
    const a = 2 * Math.PI * i / segments;
    const x = Math.cos(a), z = Math.sin(a);
    const center = new Vec3(g.ringRadius * x, 0, g.ringRadius * z);
    for (let s = 0; s < sides; s++) {
      const b = 2 * Math.PI * s / sides;
      const normal = new Vec3(x * Math.cos(b), Math.sin(b), z * Math.cos(b));
      surface.vertex(center.clone().addScaled(normal, g.tubeRadius), color);
      normals.push(normal.x, normal.y, normal.z);
    }
    joinRings(surface, i * sides, ((i + 1) % segments) * sides, sides);
  }
  return { positions: surface.positions, indices: surface.indices, colors: surface.colors, normals };
}

function closedSpline(path: Vector3[]) {
  const points = path.map(p => new Vec3(...p));
  const count = points.length;
  return (t: number) => {
    const u = (t - Math.floor(t)) * count;
    const i = Math.floor(u);
    return curvePoint(points[(i + count - 1) % count], points[i % count],
      points[(i + 1) % count], points[(i + 2) % count], u - i);
  };
}

function tubeFrames(points: Vector3[], steps: number, closed: boolean) {
  const frames: { center: Vec3; tangent: Vec3; across: Vec3 }[] = [];
  const rotation = new Quat();
  const at = closed ? closedSpline(points) : (t: number) => sample(points, t);
  let across = new Vec3(1, 0, 0);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const center = at(t);
    const tangent = at(t + 0.001).sub(at(t - 0.001)).normalize();
    if (closed && i > 0) {
      across = rotation.setFromDirections(frames[i - 1].tangent, tangent).transformVector(across);
    } else if (Math.abs(tangent.dot(across)) > 0.99) {
      across = Math.abs(tangent.y) < 0.9 ? new Vec3(0, 1, 0) : new Vec3(0, 0, 1);
    }
    const around = new Vec3().cross(tangent, across).normalize();
    across = new Vec3().cross(around, tangent).normalize();
    frames.push({ center, tangent, across });
  }
  if (closed) {
    // Parallel transport around a spatial loop can return with residual roll.
    // Distribute it over the loop so the last strip meets the first continuously.
    const end = frames.pop()!, start = frames[0];
    const sin = start.tangent.dot(new Vec3().cross(end.across, start.across));
    const roll = Math.atan2(sin, end.across.dot(start.across)) * 180 / Math.PI;
    for (const [i, frame] of frames.entries()) {
      rotation.setFromAxisAngle(frame.tangent, roll * i / steps).transformVector(frame.across, frame.across);
    }
  }
  return frames;
}

function tube(g: Shape<'tube'>, color: string) {
  const surface = new Surface();
  const closed = g.closed ?? false;
  const spans = closed ? g.path.length : g.path.length - 1;
  const steps = Math.max(12, spans * 6, (g.ridges ?? 0) * 4);
  const sides = 14;
  const frames = tubeFrames(g.path.map(k => k.at), steps, closed);
  for (const [i, { center, tangent, across }] of frames.entries()) {
    const t = i / steps;
    const around = new Vec3().cross(tangent, across).normalize();
    const u = t * spans, k = Math.min(Math.floor(u), spans - 1);
    const ridge = g.ridges ? Math.pow(Math.max(0,Math.cos(t*g.ridges*2*Math.PI)), 3) : 0;
    const nextRadius = g.path[(k + 1) % g.path.length].radius;
    const radius = (g.path[k].radius + (u-k)*(nextRadius-g.path[k].radius))*(1+0.07*ridge);
    for (let s=0; s<sides; s++) {
      const angle = s/sides*Math.PI*2;
      const p = center.clone().addScaled(across, radius*Math.cos(angle)).addScaled(around,radius*Math.sin(angle));
      surface.vertex(p,color, 1-0.16*ridge);
    }
    if (i) joinRings(surface, (i - 1) * sides, i * sides, sides);
  }
  if (closed) {
    joinRings(surface, (steps - 1) * sides, 0, sides);
    return surface;
  }
  for (let j=1; j<sides-1; j++) {
    const end = steps*sides;
    surface.indices.push(0,j+1,j, end,end+j,end+j+1);
  }
  return surface;
}

function blade(g: Shape<'blade'>, color: string) {
  const surface = new Surface();
  const pairs = g.leafletPairs ?? 0;
  const steps = Math.max(16, pairs);
  function frame(t: number) {
    const center = sample(g.path,t);
    const tangent = sample(g.path,t+0.002).sub(sample(g.path,t-0.002)).normalize();
    const side = new Vec3().cross(tangent, Math.abs(tangent.y)>0.998 ? Vec3.RIGHT : Vec3.UP).normalize();
    const width = g.width * (0.035+0.965*Math.pow(Math.max(0, Math.sin(Math.PI*t)),0.72));
    return {center, tangent, side, width};
  }
  for (let i=0; i<=steps; i++) {
    const {center,side,width} = frame(i/steps);
    const w = width*(pairs ? 0.045 : 0.5);
    const k = surface.vertex(center.clone().addScaled(side,-w),color);
    surface.vertex(center.clone().addScaled(Vec3.UP,w*0.18),color,1.07);
    surface.vertex(center.clone().addScaled(side,w),color,0.87);
    if (i) { surface.quad(k-3,k,k+1,k-2); surface.quad(k-2,k+1,k+2,k-1); }
  }
  for (let i=0; i<pairs; i++) for (const sign of [-1,1]) {
    const t=(i+0.7+(sign+1)*0.10)/(pairs+1);
    const {center,side,width,tangent} = frame(t);
    const half=width*0.5;
    const next=sample(g.path, Math.min(1,t+0.9/(pairs+1)));
    const mid=center.clone().addScaled(side,sign*half*0.58).addScaled(tangent,half*0.33);
    const tip=center.clone().addScaled(side,sign*half).addScaled(tangent,half*0.82).addScaled(Vec3.DOWN,half*0.65);
    const a=surface.vertex(center,color,0.88);
    surface.vertex(mid,color,1.06);
    surface.vertex(tip,color,0.92);
    surface.vertex(next,color,0.96);
    if (sign>0) surface.quad(a+3,a+2,a+1,a);
    else surface.quad(a,a+1,a+2,a+3);
  }
  return surface;
}

function meshSurface(geometry: Exclude<ModelGeometry, { kind: 'primitive' }>, color: string) {
  switch (geometry.kind) {
    case 'cad-panel': case 'script-mesh': return geometry;
    case 'rounded-box': return roundedBoxSurface(geometry);
    case 'torus': return torus(geometry, color);
    case 'turned-body': return revolve(geometry, color);
    case 'u-slot': return uSlotSurface(geometry);
    case 'counterbored-plate': return plateSurface(geometry);
    case 'cross-bored-shell': return shellSurface(geometry);
    case 'loft': return loft(geometry, color);
    case 'tube': return tube(geometry, color);
    case 'blade': return blade(geometry, color);
  }
}

export function partTip(g: ModelGeometry): Vector3 {
  switch (g.kind) {
    case 'rounded-box': return [0, g.height / 2, 0];
    case 'cad-panel': case 'script-mesh': case 'torus': return [0, 0, 0];
    case 'counterbored-plate': case 'cross-bored-shell': case 'u-slot': return [0, g.height, 0];
    case 'turned-body': return [0, g.profile[g.profile.length - 1][0], 0];
    case 'primitive': return [0, g.size[1] / 2, 0];
    case 'tube': return g.closed ? g.path[0].at : g.path[g.path.length - 1].at;
    case 'blade': return g.path[g.path.length - 1];
    case 'loft': return [0, g.rings[g.rings.length - 1].height, 0];
  }
}

function solidColors(vertices: number, color: string) {
  const rgb = parseInt(color.slice(1), 16);
  const colors: number[] = [];
  for (let i = 0; i < vertices; i++) colors.push(rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255);
  return colors;
}

export function partSurface(g: Exclude<ModelGeometry, {kind: 'primitive'}>, color: string, worn: boolean) {
  const surface = meshSurface(g, color);
  const { positions, indices } = surface;
  const normals = ('normals' in surface ? surface.normals : undefined) ?? calculateNormals(positions, indices);
  const colors = ('colors' in surface && surface.colors) || solidColors(positions.length / 3, color);
  const uvs = 'uvs' in surface ? surface.uvs : undefined;
  if (!worn) return { positions, indices, colors, normals, uvs };
  const expand = (values: ArrayLike<number>, stride: number) =>
    indices.flatMap(i => Array.from({length: stride}, (_, k) => values[i * stride + k]));
  const triangles = expand(positions, 3);
  return { positions: triangles, normals: expand(normals, 3), colors: expand(colors, 4), uvs: uvs ? expand(uvs, 2) : panelUvs(triangles) };
}
