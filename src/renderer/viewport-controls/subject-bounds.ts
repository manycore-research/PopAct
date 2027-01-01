import { BoundingBox, type Entity, type RenderComponent, Vec3 } from 'playcanvas';
import type { Vector3 } from '../../shared/project';

const localBounds = new WeakMap<Entity, BoundingBox>();

export function setSubjectSize(entity: Entity, size: Vector3) {
  localBounds.set(entity, new BoundingBox(new Vec3(), new Vec3(...size).mulScalar(0.5)));
}

const meshes = new WeakMap<Entity, RenderComponent[]>();

export function refreshSubjectGeometry(entity: Entity) {
  meshes.delete(entity);
}

export function subjectBounds(entity: Entity, visibleMeshesOnly = false, forFraming = false) {
  const local = localBounds.get(entity);
  if (local) {
    const world = new BoundingBox();
    world.setFromTransformedAabb(local, entity.getWorldTransform());
    return world;
  }
  let renders = meshes.get(entity);
  if (!renders) {
    renders = (entity.findComponents('render') as RenderComponent[]).filter(render => render.layers.length);
    meshes.set(entity, renders);
  }
  let bounds: BoundingBox | undefined;
  let ground: BoundingBox | undefined;
  for (const render of renders) {
    if (!render.enabled || !render.entity.enabled) continue;
    for (const mesh of render.meshInstances) {
      if (visibleMeshesOnly && !mesh.visible) continue;
      if (forFraming && render.entity.tags.has('popact-ground')) {
        if (ground) ground.add(mesh.aabb);
        else ground = mesh.aabb.clone();
        continue;
      }
      if (bounds) bounds.add(mesh.aabb);
      else bounds = mesh.aabb.clone();
    }
  }
  return bounds ?? ground;
}

export function contentCorners(entities: Iterable<Entity>): Vector3[] {
  const points: Vector3[] = [];
  for (const entity of entities) {
    if (!entity.enabled) continue;
    const bounds = subjectBounds(entity, true, true);
    if (!bounds) continue;
    const min = bounds.getMin(), max = bounds.getMax();
    for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) points.push([x, y, z]);
    points.push([bounds.center.x, bounds.center.y, bounds.center.z]);
  }
  return points;
}
