import { z } from 'zod';
import { fixedArray } from './fixed-array';

export const objectParentId = z.string().min(1).max(128);
export const sceneAreas = z.array(z.strictObject({
  id: objectParentId, name: z.string().trim().min(1).max(100)
})).max(4096).refine(areas => new Set(areas.map(area => area.id)).size === areas.length, 'Duplicate scene area ID.');
export type SceneArea = z.infer<typeof sceneAreas>[number];

export const objectFront = fixedArray(z.number(), 3).refine(v => Math.hypot(...v) > 1e-8,
  'Expected a nonzero local front direction.');
export const objectHierarchyFields = {
  areaId: objectParentId.optional(),
  parentId: objectParentId.optional(),
  frontDirection: objectFront.optional()
};

type Member = { objectId?: string; parentId?: string; areaId?: string };

// Object transforms are world-space. Removing an owner changes only membership.
export function promoteAfterRemoval(original: Member[], removed: ReadonlySet<string>) {
  const parents = new Map(original.map(object => [object.objectId, object]));
  return function promote<T extends Member>(object: T): T {
    if (!object.parentId || !removed.has(object.parentId)) return object;
    let owner = parents.get(object.parentId);
    while (owner?.parentId && removed.has(owner.parentId)) owner = parents.get(owner.parentId);
    const promoted = { ...object };
    delete promoted.parentId;
    delete promoted.areaId;
    if (owner?.parentId) promoted.parentId = owner.parentId;
    else if (owner?.areaId) promoted.areaId = owner.areaId;
    return promoted;
  };
}

export function areaError(objects: Member[], areas?: SceneArea[]) {
  const ids = new Set(areas?.map(area => area.id));
  for (const object of objects) {
    if (!object.areaId) continue;
    if (!ids.has(object.areaId)) return 'Unknown scene area ' + object.areaId + ' on ' + object.objectId;
    if (object.parentId) return 'Child objects inherit their parent area: ' + object.objectId;
  }
}

export function hierarchyError(objects: Member[], retained?: ReadonlySet<string>) {
  const parents = new Map(objects.map(o => [o.objectId, o.parentId]));
  for (const object of objects) {
    if (!object.parentId || (object.objectId && retained?.has(object.objectId))) continue;
    const path = new Set([object.objectId]);
    for (let parent: string | undefined = object.parentId; parent; parent = parents.get(parent)) {
      if (!parents.has(parent)) return 'Unknown parent ' + parent + ' of ' + object.objectId;
      if (path.has(parent)) return 'Cyclic object hierarchy at ' + parent;
      path.add(parent);
      if (path.size > 3) return 'Object hierarchy exceeds three levels at ' + object.objectId;
    }
  }
}

export function objectTree<T extends Member>(objects: T[]) {
  const children = new Map<string | undefined, string[]>();
  const byId = new Map<string, T>();
  const areaRoots = new Map<string | undefined, string[]>();
  for (const object of objects) {
    if (!object.objectId) continue;
    byId.set(object.objectId, object);
    const siblings = children.get(object.parentId) ?? [];
    siblings.push(object.objectId);
    children.set(object.parentId, siblings);
    if (!object.parentId) {
      const roots = areaRoots.get(object.areaId) ?? [];
      roots.push(object.objectId);
      areaRoots.set(object.areaId, roots);
    }
  }
  return { children, byId, areaRoots };
}

export function subtreeIds(children: Map<string | undefined, string[]>, roots: Iterable<string>) {
  const ids = new Set(roots);
  for (const id of ids) {
    for (const child of children.get(id) ?? []) ids.add(child);
  }
  return ids;
}
