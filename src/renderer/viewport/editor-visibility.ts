import { Vec3, type Entity, type GraphNode } from 'playcanvas';
import type { Vector3 } from '../../shared/project';

// The editor and offscreen passes share entities. Record only roots disabled by
// the panel so restoring a pass preserves authored visibility.
export function editorVisibility(resolve: (id: string) => Entity | undefined) {
  let hidden: ReadonlySet<string> = new Set();
  let authored = false;
  const disabled = new Set<Entity>();
  function restore() {
    for (const entity of disabled) entity.enabled = true;
    disabled.clear();
  }
  function sync() {
    if (authored) return;
    for (const id of hidden) {
      const entity = resolve(id);
      if (!entity?.enabled) continue;
      disabled.add(entity);
      entity.enabled = false;
    }
  }
  return {
    sync,
    entity: (id: string) => !authored && hidden.has(id) ? undefined : resolve(id),
    set(ids: ReadonlySet<string>) {
      restore();
      hidden = ids;
      sync();
    },
    withAuthoredVisibility<T>(read: () => T): T {
      if (authored) return read();
      restore();
      authored = true;
      try { return read(); } finally {
        authored = false;
        sync();
      }
    }
  };
}

export function worldFront(entity: Entity | undefined, local: Vector3): Vector3 | undefined {
  if (!entity) return;
  const direction = new Vec3(...local);
  for (let node: GraphNode | null = entity; node; node = node.parent) node.getLocalRotation().transformVector(direction, direction);
  return [direction.x, direction.y, direction.z];
}
