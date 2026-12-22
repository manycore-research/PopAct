import { createHash } from 'node:crypto';
import { parentPort, workerData } from 'node:worker_threads';
import { getBounds, NodeIO, type GLTF } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { BoundingBox } from 'playcanvas/build/playcanvas/src/core/shape/bounding-box.js';
import { GltfAccessor } from 'playcanvas/build/playcanvas/src/framework/parsers/glb/gltf-accessor.js';
import { Mat4, Quat, tuple, Vec3 } from '../shared/spatial-math';
import { useOfflineFallbacks } from '../shared/glb-compat';

function boundsFromAccessors(json: GLTF.IGLTF) {
  const transforms = new Map<number, Mat4>();
  const rootNodes = json.scenes?.flatMap(scene => scene.nodes ?? []) ?? [];
  if (!rootNodes.length) {
    const children = new Set(json.nodes?.flatMap(node => node.children ?? []));
    json.nodes?.forEach((_, index) => { if (!children.has(index)) rootNodes.push(index); });
  }
  const pending = rootNodes.map(index => ({ index, parent: new Mat4() }));
  let bounds: BoundingBox | undefined;
  while (pending.length) {
    const { index, parent } = pending.pop()!;
    if (transforms.has(index)) continue;
    const node = json.nodes?.[index];
    if (!node) throw new Error('Invalid GLB node reference');
    const local = node.matrix ? new Mat4().set(node.matrix) : new Mat4().setTRS(
      new Vec3(node.translation ?? [0, 0, 0]), new Quat(node.rotation ?? [0, 0, 0, 1]), new Vec3(node.scale ?? [1, 1, 1]));
    const world = new Mat4().mul2(parent, local);
    transforms.set(index, world);
    for (const child of node.children ?? []) pending.push({ index: child, parent: world });
    if (node.mesh === undefined) continue;
    const mesh = json.meshes?.[node.mesh];
    if (!mesh) throw new Error('Invalid GLB mesh reference');
    for (const primitive of mesh.primitives) {
      const position = json.accessors?.[primitive.attributes.POSITION];
      if (!position || position.type !== 'VEC3') throw new Error('GLB primitive has no position geometry');
      if (!position.min || !position.max) return undefined;
      const localBounds = GltfAccessor.getBoundingBox(position);
      const box = new BoundingBox();
      box.setFromTransformedAabb(localBounds, world);
      if (bounds) bounds.add(box);
      else bounds = box;
    }
  }
  return bounds && { min: tuple(bounds.getMin()), max: tuple(bounds.getMax()) };
}

async function inspect(bytes: Uint8Array) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const json = await io.binaryToJSON(bytes);
  useOfflineFallbacks(json.json);
  // Use the same normalized accessor bounds and world transforms as the viewport, without decoding meshes again.
  let bounds = boundsFromAccessors(json.json);
  if (!bounds) {
    const scenes = (await io.readJSON(json)).getRoot().listScenes();
    if (!scenes.length) throw new Error('GLB has no scene');
    const min = new Vec3(Infinity, Infinity, Infinity), max = new Vec3(-Infinity, -Infinity, -Infinity);
    for (const scene of scenes) {
      const box = getBounds(scene);
      min.min(new Vec3(box.min)); max.max(new Vec3(box.max));
    }
    bounds = { min: tuple(min), max: tuple(max) };
  }
  return { resourceId: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.byteLength, ...bounds };
}

void inspect(workerData).then(result => parentPort!.postMessage(result));
