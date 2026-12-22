import { BoundingBox, type Camera, type DrawCommands, type Entity, type MeshInstance, Vec3 } from 'playcanvas';
import type { StaticModelGeometry } from '../../shared/static-model-geometry';

// A material batch can extend well beyond a close-up camera. Keep the original
// index buffer, vertex attributes and triangle order; omit only fully clipped runs.
export function cullBatchRanges(instance: MeshInstance, batch: StaticModelGeometry) {
  const { indices, positions } = batch;
  const stride = 1024 * 3;
  if (indices.length < stride * 12 || !instance.mesh?.device.supportsMultiDraw) return;
  const device = instance.mesh.device;
  const boxes: BoundingBox[] = [];
  const min = new Vec3(), max = new Vec3(), point = new Vec3(), world = new BoundingBox();
  for (let start = 0; start < indices.length; start += stride) {
    min.set(Infinity, Infinity, Infinity);
    max.set(-Infinity, -Infinity, -Infinity);
    const end = Math.min(start + stride, indices.length);
    for (let i = start; i < end; i++) {
      const v = indices[i] * 3;
      point.set(Math.fround(positions[v]), Math.fround(positions[v + 1]), Math.fround(positions[v + 2]));
      min.min(point);
      max.max(point);
    }
    const box = new BoundingBox();
    box.setMinMax(min, max);
    box.halfExtents.addScalar(.001);
    boxes.push(box);
  }
  const indexCount = indices.length;
  const perCamera = new WeakMap<Camera, DrawCommands>();
  instance.isVisibleFunc = (camera: Camera) => {
    if (!camera.frustum.containsAabb(instance.aabb)) return false;
    const component = (camera.node as Entity | null)?.camera;
    if (component?.camera !== camera) return true;
    let commands = perCamera.get(camera);
    if (!commands) {
      commands = instance.setMultiDraw(component, boxes.length)!;
      perCamera.set(camera, commands);
    }
    commands.validUntilVersion = device.drawCommandsVersion;
    const transform = instance.node.getWorldTransform();
    let draws = 0, start = -1;
    for (let i = 0; i <= boxes.length; i++) {
      if (i < boxes.length) {
        world.setFromTransformedAabb(boxes[i], transform);
        if (camera.frustum.containsAabb(world)) {
          if (start < 0) start = i * stride;
          continue;
        }
      }
      if (start >= 0) {
        commands.add(draws++, Math.min(i * stride, indexCount) - start, 1, start);
        start = -1;
      }
    }
    commands.update(draws);
    return draws > 0;
  };
}
