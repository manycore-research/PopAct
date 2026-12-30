import { Quat, Vec3, type Entity } from 'playcanvas';
import type { ObjectFrame } from '../../shared/object-animation';

// Keep an entity's authored pose for the entire time an animation channel owns it.
export function animatedObjects(find: (id: string, part?: string) => Entity | undefined) {
  let currentFrames: ObjectFrame[] = [];
  let sample = 0;
  const applied = new Map<Entity, { position: Vec3; rotation: Quat; scale?: Vec3; lastSample: number }>();
  const position = new Vec3();
  const rotation = new Quat();

  function setPose(entity: Entity, position: Vec3, rotation: Quat) {
    if (!entity.getLocalPosition().equals(position)) entity.setLocalPosition(position);
    if (!entity.getLocalRotation().equals(rotation)) entity.setLocalRotation(rotation);
  }
  function apply(frames: ObjectFrame[]) {
    sample++;
    for (const frame of frames) {
      const entity = find(frame.id, frame.part);
      if (!entity) continue;
      const base = applied.get(entity) ?? {
        position: entity.getLocalPosition().clone(), rotation: entity.getLocalRotation().clone(), lastSample: sample
      };
      base.lastSample = sample;
      applied.set(entity, base);
      if (frame.scale) {
        base.scale ??= entity.getLocalScale().clone();
        entity.setLocalScale(...frame.scale);
      } else if (base.scale) {
        entity.setLocalScale(base.scale);
        base.scale = undefined;
      }
      setPose(entity, position.set(...frame.position), rotation.setFromEulerAngles(...frame.rotation));
    }
    for (const [entity, base] of applied) {
      if (base.lastSample === sample) continue;
      setPose(entity, base.position, base.rotation);
      if (base.scale) entity.setLocalScale(base.scale);
      applied.delete(entity);
    }
    currentFrames = frames;
  }

  const clear = () => apply([]);
  return {
    apply,
    clear,
    resync(read: () => void) {
      const previous = currentFrames;
      clear();
      read();
      apply(previous);
    },
    withFrames<T>(frames: ObjectFrame[] | undefined, read: () => T) {
      if (!frames) return read();
      const previous = currentFrames;
      try {
        apply(frames);
        return read();
      } finally {
        apply(previous);
      }
    }
  };
}
