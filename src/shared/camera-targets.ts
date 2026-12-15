import { movementTrack } from './skeletal-trajectory';
import { jointFramingBoundary } from './shot-framing/joint-boundary';
import type { Box, Vector, TargetSnapshot } from './shot-framing/types';
import { activeObjectTracks, objectFrames, objectPose, type ObjectTrack } from './object-animation';
import { Mat4, Quat, Vec3 as Vec, tuple } from './spatial-math';
import { chairSlats } from './beach-chair';
import { partSurface, partTip } from './model-geometry';
import type { ModelObject } from './modeling';
import type { IslandObject, SceneBox, StudioProject, Vector3 } from './project';
import { sceneObjects } from './project';
import { assetFrame, type AssetInstance, type ProjectResource } from './project-assets';

type Subject = ModelObject | SceneBox | IslandObject | AssetInstance;
export interface TargetBounds {
  corners: Vec[];
  clipCorners?: Vec[];
  center: Vec;
  height: number;
  region: Vec[];
  regionSize: number;
}
export interface TargetLookup {
  (id: string, time: number): Vector3 | undefined;
  point?(id: string, time: number, point: Vector3, inverse?: boolean): Vector3 | undefined;
  isCharacter?(id: string): boolean;
  snapshot?(id: string, time: number, bones: string[]): TargetSnapshot | undefined;
  bounds?(id: string, time: number, part?: string): TargetBounds | undefined;
}

function corners(min: Vec, max: Vec) {
  return [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => new Vec(x, y, z))));
}
function transform(position: Vector3, rotation: Vector3 = [0, 0, 0]) {
  return new Mat4().setTRS(new Vec(...position), new Quat().setFromEulerAngles(...rotation), Vec.ONE);
}
export function subjectBounds(o: Subject, selectedPart?: string, resource?: ProjectResource): TargetBounds {
  const min = new Vec(Infinity, Infinity, Infinity), max = new Vec(-Infinity, -Infinity, -Infinity);
  function include(point: Vec) { min.min(point); max.max(point); }
  function includeBox(size: Vector3, matrix?: Mat4) {
    const half = new Vec(...size).mulScalar(0.5);
    for (const p of corners(half.clone().mulScalar(-1), half)) include(matrix ? matrix.transformPoint(p) : p);
  }
  if ('resourceId' in o) {
    const size = resource ? assetFrame(resource).size : [1, 1, 1];
    const [x, y, z] = size.map((value, i) => value * o.scale[i]);
    include(new Vec(-x / 2, 0, -z / 2));
    include(new Vec(x / 2, y, z / 2));
  } else if ('size' in o) includeBox(o.size);
  else if ('asset' in o) {
    for (const slat of chairSlats()) {
      includeBox(slat.size, transform(slat.position, [slat.tilt, 0, 0]));
    }
  } else {
    const parents = new Map<string, { matrix: Mat4; tip: Vector3 }>();
    for (const part of o.parts) {
      const parent = part.attachTo && parents.get(part.attachTo);
      const offset = new Vec(...(part.offset ?? [0, 0, 0]));
      if (parent) offset.add(new Vec(...parent.tip));
      const matrix = transform(tuple(offset), part.rotation);
      if (parent) matrix.mul2(parent.matrix, matrix);
      const g = part.geometry;
      if (selectedPart && selectedPart !== part.key) {
        parents.set(part.key, { matrix, tip: partTip(g) });
        continue;
      }
      if (g.kind === 'primitive') includeBox(g.size, matrix);
      else {
        const vertices = g.kind === 'script-mesh' ? g.positions : partSurface(g, part.color, false).positions;
        const vertex = new Vec();
        for (let i = 0; i < vertices.length; i += 3)
          include(matrix.transformPoint(vertex.fromArray(vertices, i), vertex));
      }
      parents.set(part.key, { matrix, tip: partTip(g) });
    }
  }
  if (min.x > max.x && selectedPart) return subjectBounds(o);
  const matrix = transform(o.position, 'rotation' in o ? o.rotation : undefined);
  if ('scale' in o && o.scale && !('resourceId' in o)) {
    const scale = new Vec(...o.scale);
    min.mul(scale);
    max.mul(scale);
  }
  const center = new Vec().add2(min, max).mulScalar(0.5);
  const height = max.y - min.y;
  const radius = Math.max(0.001, height * 0.025);
  const size = new Vec(radius, radius, radius);
  const region = corners(center.clone().sub(size), center.clone().add(size)).map((p) => matrix.transformPoint(p));
  return {
    ...(selectedPart && { clipCorners: subjectBounds(o).corners }),
    corners: corners(min, max).map((p) => matrix.transformPoint(p)),
    center: matrix.transformPoint(center),
    height,
    region,
    regionSize: 2 * size.length()
  };
}
export function sceneTargets(scene: StudioProject): TargetLookup {
  return objectTargets(sceneObjects(scene), scene.assetResources, scene.cinematography?.objects);
}

export function objectTargets(subjects: Subject[], assets: ProjectResource[] | undefined, objectTracks: ObjectTrack[] = []): TargetLookup {
  const tracks = activeObjectTracks(objectTracks);
  const objects = new Map(subjects.map(o => [o.objectId, o]));
  const resources = new Map(assets?.map(resource => [resource.resourceId, resource]));
  const cache = new Map<string, TargetBounds>();
  const rootPose = (id: string, time: number) => {
    const track = tracks.find((t) => t.id === id && !t.part);
    const model = objects.get(id);
    return track && objectPose(movementTrack(track, model && 'parts' in model ? model : undefined), time);
  };
  const lookup: TargetLookup = (id, time) => rootPose(id, time)?.position ?? objects.get(id)?.position;
  lookup.isCharacter = id => {
    const model = objects.get(id);
    return !!(model && 'parts' in model && (model.actions?.length || model.parts.some(p => /^(?:.*:|mixamorig)?head$/i.test(p.key))));
  };
  lookup.point = (id, time, point, inverse) => {
    const object = objects.get(id);
    if (!object) return;
    const pose = rootPose(id, time);
    const rotation = pose?.rotation ?? (object.rotation ?? [0, 0, 0] as Vector3);
    const scale = pose?.scale ?? ('scale' in object ? object.scale : 'size' in object ? object.size : undefined);
    const matrix = new Mat4().setTRS(new Vec(...(pose?.position ?? object.position)),
      new Quat().setFromEulerAngles(...rotation), scale ? new Vec(...scale) : Vec.ONE);
    if (inverse) matrix.invert();
    return tuple(matrix.transformPoint(new Vec(...point)));
  };
  lookup.bounds = (id, time, part) => {
    const object = objects.get(id);
    if (!object) return;
    const resource = 'resourceId' in object ? resources.get(object.resourceId) : undefined;
    const animated = tracks.filter((t) => t.id === id && (t.keys.length || t.segments?.length || t.clips?.length));
    const key = JSON.stringify([id, part]);
    if (!animated.length) {
      let value = cache.get(key);
      if (!value) {
        value = subjectBounds(object, part, resource);
        cache.set(key, value);
      }
      return value;
    }
    return subjectBounds(evaluate(object, time), part, resource);
  };
  function evaluate(object: Subject, time: number) {
    const animated = tracks.filter(t => t.id === object.objectId);
    const frames = objectFrames(animated, time, 'parts' in object ? [object] : undefined);
    const pose = frames.find(frame => !frame.part);
    const evaluated = { ...object, ...(pose && { position: pose.position, rotation: pose.rotation,
      ...(pose.scale && { scale: pose.scale }) }) };
    if ('parts' in evaluated) {
      const byPart = new Map(frames.map(frame => [frame.part, frame]));
      evaluated.parts = evaluated.parts.map(part => {
        const value = byPart.get(part.key);
        return value ? { ...part, offset: value.position, rotation: value.rotation } : part;
      });
    }
    return evaluated;
  }
  const restBoxes = new Map<string, Box>();
  lookup.snapshot = (id, time, bones) => {
    const object = objects.get(id);
    if (!object) return;
    const posed = evaluate(object, time);
    const quaternion = new Quat().setFromEulerAngles(...(('rotation' in posed && posed.rotation) || [0, 0, 0] as Vector3));
    const local = { ...posed, position: [0, 0, 0] as Vector3, rotation: [0, 0, 0] as Vector3 };
    const resource = 'resourceId' in object ? resources.get(object.resourceId) : undefined;
    function box(points: Vec[]): Box {
      const min = new Vec(Infinity, Infinity, Infinity), max = new Vec(-Infinity, -Infinity, -Infinity);
      for (const p of points) { const q = new Vec(p.x, -p.z, p.y); min.min(q); max.max(q); }
      return { min, max };
    }
    const bounds = box(subjectBounds(local, undefined, resource).corners);
    const target: TargetSnapshot = { bounds, position: { x: posed.position[0], y: -posed.position[2], z: posed.position[1] },
      orientation: [quaternion.x, -quaternion.z, quaternion.y, quaternion.w] };
    if (!('parts' in local)) return target;
    const normalize = (key: string) => key.toLowerCase().replace(/^.*:/, '').replace(/^mixamorig_?/, '');
    const selected = new Set(bones.map(normalize));
    const extent: Vec[] = [], joints = new Map<string, Vector>(), matched = new Set<string>();
    const parents = new Map<string, { matrix: Mat4; tip: Vector3 }>();
    for (const part of local.parts) {
      const parent = part.attachTo && parents.get(part.attachTo);
      const offset = new Vec(...(part.offset ?? [0, 0, 0]));
      if (parent) offset.add(new Vec(...parent.tip));
      const matrix = transform(tuple(offset), part.rotation);
      if (parent) matrix.mul2(parent.matrix, matrix);
      parents.set(part.key, { matrix, tip: partTip(part.geometry) });
      const point = matrix.transformPoint(Vec.ZERO);
      if (local.scale) point.mul(new Vec(...local.scale));
      const joint = { x: point.x, y: -point.z, z: point.y };
      joints.set(normalize(part.key), joint);
      if (normalize(part.key) === 'head') target.trackingPoint = joint;
      if (selected.has(normalize(part.key))) {
        extent.push(...subjectBounds(local, part.key).corners);
        matched.add(normalize(part.key));
      }
    }
    if (extent.length && matched.size === selected.size) {
      target.framingBounds = { ...box(extent), lowerJoint:jointFramingBoundary([...selected], joints) };
    } else if (bones.length) target.framingFallback = 'missing-bones';
    if ('parts' in object) {
      if (!restBoxes.has(id)) restBoxes.set(id, box(subjectBounds({ ...local, parts: object.parts }).corners));
      target.referenceBounds = restBoxes.get(id);
    }
    return target;
  };
  return lookup;
}
