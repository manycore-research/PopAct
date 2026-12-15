import type { Node } from '@gltf-transform/core';
import type { StudioProject, Vector3 } from '../shared/project';
import { Vec3, Mat4 } from '../shared/spatial-math';
import type { CameraPlan } from './template-camera-input';
import { sceneGlbDocument } from './scene-glb';

type Box = { min: Vector3; max: Vector3 };
type Surface = { owner: string; parts: string[]; bounds: Box; positions: Float64Array; indices: ArrayLike<number> };
const box = (): Box => ({min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]});

function include(bounds: Box, point: Vector3) {
  for (let i = 0; i < 3; i++) {
    bounds.min[i] = Math.min(bounds.min[i], point[i]);
    bounds.max[i] = Math.max(bounds.max[i], point[i]);
  }
}

function ownership(node: Node) {
  const parts: string[] = [];
  let owner = '';
  for (let n: Node | null = node; n; n = n.getParentNode()) {
    const extras = n.getExtras();
    if (typeof extras.objectId === 'string') owner = extras.objectId;
    parts.push(n.getName());
    if (typeof extras.studio_part_key === 'string') parts.push(extras.studio_part_key);
  }
  return { owner, parts };
}

export async function cameraGeometry(scene: StudioProject, path: string, time: number) {
  const { doc } = await sceneGlbDocument(scene, path, time);
  const surfaces: Surface[] = [];
  for (const node of doc.getRoot().listNodes()) {
    const matrix = new Mat4().set(node.getWorldMatrix());
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const attr = primitive.getAttribute('POSITION');
      const mode = primitive.getMode();
      if (!attr || mode < 4) continue;
      const bounds = box();
      const positions = new Float64Array(attr.getCount()*3);
      const vec = new Vec3();
      for (let i = 0; i < attr.getCount(); i++) {
        vec.fromArray(attr.getElement(i, []));
        matrix.transformPoint(vec, vec);
        const xyz: Vector3 = [vec.x, -vec.z, vec.y];
        positions.set(xyz, i*3);
        include(bounds, xyz);
      }
      const indices = primitive.getIndices()?.getArray() ?? Uint32Array.from({length:attr.getCount()}, (_,i) => i);
      if (mode === 4) {
        surfaces.push({ ...ownership(node), bounds, positions, indices });
        continue;
      }
      const triangles = new Uint32Array(Math.max(0,indices.length-2)*3);
      for (let i = 2; i < indices.length; i++) {
        const first = mode === 6 ? 0 : i-2;
        triangles.set([indices[first],indices[i-1],indices[i]],3*(i-2));
      }
      surfaces.push({ ...ownership(node), bounds, positions, indices:triangles });
    }
  }
  return surfaces;
}

function rayIntersectsBox(p: Vector3, d: Vector3, bounds: Box, limit: number) {
  let start = 0, end = limit;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (p[i] < bounds.min[i] || p[i] > bounds.max[i]) return false;
      continue;
    }
    const a = (bounds.min[i]-p[i])/d[i], b = (bounds.max[i]-p[i])/d[i];
    start = Math.max(start,Math.min(a,b));
    end = Math.min(end,Math.max(a,b));
    if (start > end) return false;
  }
  return true;
}

function hit(surface: Surface, origin: Vec3, dir: Vec3, limit: number) {
  const { indices, positions } = surface;
  const a = new Vec3(), e1 = new Vec3(), e2 = new Vec3(), h = new Vec3(), s = new Vec3(), q = new Vec3();
  let nearest = limit;
  for (let i = 0; i+2 < indices.length; i+=3) {
    a.fromArray(positions,3*indices[i]);
    e1.fromArray(positions,3*indices[i+1]).sub(a);
    e2.fromArray(positions,3*indices[i+2]).sub(a);
    h.cross(dir,e2);
    const det = e1.dot(h);
    if (Math.abs(det)<1e-10) continue;
    s.sub2(origin,a);
    const u = s.dot(h)/det;
    if (u<0 || u>1) continue;
    q.cross(s,e1);
    const v = dir.dot(q)/det;
    if (v<0 || u+v>1) continue;
    const t = e2.dot(q)/det;
    if (t>=0 && t<nearest) nearest=t;
  }
  return nearest;
}

export function cameraBindings(surfaces: Surface[], aliases: CameraPlan['parts'], ids: string[]) {
  const selected = new Map<string,Surface[]>();
  const bounds: Record<string, Box> = Object.create(null);
  for (const id of ids) {
    const part = aliases?.[id];
    const found = surfaces.filter(s => s.owner === (part?.objectId ?? id) && (!part || s.parts.includes(part.part)));
    if (!found.length) throw new Error('No camera geometry bound to '+id);
    selected.set(id,found);
    bounds[id] = box();
    for (const s of found) {
      include(bounds[id],s.bounds.min);
      include(bounds[id],s.bounds.max);
    }
  }
  function visible(key: string, p: Vector3) {
    const group = selected.get(key)!;
    const origin = new Vec3(...p);
    for (const part of group) {
      const dir = new Vec3(...part.bounds.min).add(new Vec3(...part.bounds.max)).mulScalar(.5).sub(origin);
      let limit = dir.length()+.01;
      if (limit<.011) continue;
      dir.normalize();
      let nearest: Surface | undefined;
      for (const surface of surfaces) {
        if (!rayIntersectsBox(p,[dir.x,dir.y,dir.z],surface.bounds,limit)) continue;
        const t = hit(surface,origin,dir,limit);
        if (t<limit) { limit=t; nearest=surface; }
      }
      if (nearest && group.includes(nearest)) return true;
    }
    return false;
  }
  return { bounds, visible };
}
