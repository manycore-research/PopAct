import { NodeIO, Primitive, type Accessor } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { parentPort, Worker, workerData } from 'node:worker_threads';
import { useOfflineFallbacks } from '../shared/glb-compat';

export interface GlbSimplificationOptions {
  ratio: number;
  maxError: number;
  materialName?: string;
}

interface GlbSimplificationResult {
  bytes?: Uint8Array;
  trianglesBefore: number;
  trianglesAfter: number;
  simplifiedPrimitives: number;
}

function triangleCount(primitive: Primitive) {
  const count = primitive.getIndices()?.getCount() ?? primitive.getAttribute('POSITION')?.getCount() ?? 0;
  switch (primitive.getMode()) {
    case Primitive.Mode.TRIANGLES: return Math.floor(count / 3);
    case Primitive.Mode.TRIANGLE_STRIP:
    case Primitive.Mode.TRIANGLE_FAN: return Math.max(0, count - 2);
    default: return 0;
  }
}

function lockBounds(positions: Float32Array, indices: Uint32Array, count: number) {
  // Keep each referenced local extremum so library normalization retains the original placement.
  const min = [indices[0], indices[0], indices[0]];
  const max = [...min];
  for (const index of indices) {
    for (let axis = 0; axis < 3; axis++) {
      const value = positions[index * 3 + axis];
      if (value < positions[min[axis] * 3 + axis]) min[axis] = index;
      if (value > positions[max[axis] * 3 + axis]) max[axis] = index;
    }
  }
  const locked = new Uint8Array(count);
  for (const index of [...min, ...max]) locked[index] = 1;
  return locked;
}

function shadingAttributes(primitive: Primitive, count: number) {
  const semantics = ['NORMAL', 'TANGENT', 'TEXCOORD_0', 'TEXCOORD_1', 'COLOR_0'];
  const sources = semantics.flatMap(semantic => {
    const accessor = primitive.getAttribute(semantic);
    return accessor ? [{ semantic, accessor }] : [];
  });
  const weights = sources.flatMap(({ semantic, accessor }) =>
    Array<number>(accessor.getElementSize()).fill(semantic.startsWith('TEXCOORD_') ? 0.75 : 1));
  const values = new Float32Array(count * weights.length);
  const element: number[] = [];
  let offset = 0;
  for (const { accessor } of sources) {
    const size = accessor.getElementSize();
    for (let index = 0; index < count; index++) {
      accessor.getElement(index, element);
      for (let component = 0; component < size; component++)
        values[index * weights.length + offset + component] = element[component];
    }
    offset += size;
  }
  return { values, weights };
}

function compactAttribute(source: Accessor, remap: Uint32Array, count: number) {
  const size = source.getElementSize();
  const original = source.getArray()!;
  const compacted = original.slice(0, count * size);
  for (let index = 0; index < remap.length; index++) {
    const target = remap[index];
    if (target !== 0xffffffff) compacted.set(original.subarray(index * size, (index + 1) * size), target * size);
  }
  return source.clone().setArray(compacted).setSparse(false);
}

async function simplify(bytes: Uint8Array, options: GlbSimplificationOptions): Promise<GlbSimplificationResult> {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const json = await io.binaryToJSON(bytes);
  useOfflineFallbacks(json.json);
  const supported = new Set(ALL_EXTENSIONS.map(extension => extension.EXTENSION_NAME));
  const unsupported = json.json.extensionsUsed?.find(extension => !supported.has(extension));
  if (unsupported) throw new Error('Cannot preserve GLB extension ' + unsupported + ' during simplification.');
  const document = await io.readJSON(json);
  const root = document.getRoot();
  const skinned = new Set(root.listNodes().filter(node => node.getSkin()).map(node => node.getMesh()));
  const replaced = new Set<Accessor>();
  let trianglesBefore = 0;
  let trianglesRemoved = 0;
  let simplifiedPrimitives = 0;
  await MeshoptSimplifier.ready;
  for (const mesh of root.listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const before = triangleCount(primitive);
      trianglesBefore += before;
      if (primitive.getMode() !== Primitive.Mode.TRIANGLES || before < 2 ||
          skinned.has(mesh) || primitive.listTargets().length) continue;
      if (options.materialName !== undefined && primitive.getMaterial()?.getName() !== options.materialName) continue;
      const position = primitive.getAttribute('POSITION');
      if (!position) continue;
      const count = position.getCount();
      const sourceIndices = primitive.getIndices();
      const indices = sourceIndices
        ? new Uint32Array(sourceIndices.getArray()!)
        : Uint32Array.from({ length: count }, (_, index) => index);
      if (indices.some(index => index >= count) || indices.length % 3) throw new Error('Invalid GLB triangle indices.');
      const positions = position.getArray();
      // Quantized geometry has extension-specific decode transforms. Preserve it as authored.
      if (!(positions instanceof Float32Array)) continue;
      const { values, weights } = shadingAttributes(primitive, count);
      const locks = lockBounds(positions, indices, count);
      const target = Math.max(1, Math.floor(before * options.ratio)) * 3;
      if (target >= indices.length) continue;
      const [simplified] = MeshoptSimplifier.simplifyWithAttributes(
        indices, positions, 3, values, weights.length, weights, locks, target, options.maxError, ['LockBorder']);
      if (!simplified.length || simplified.length >= indices.length) continue;
      const [remap, usedCount] = MeshoptSimplifier.compactMesh(simplified);
      for (const semantic of primitive.listSemantics()) {
        const attribute = primitive.getAttribute(semantic)!;
        primitive.setAttribute(semantic, compactAttribute(attribute, remap, usedCount));
        replaced.add(attribute);
      }
      const outputIndices = usedCount <= 65535 ? Uint16Array.from(simplified) : Uint32Array.from(simplified);
      primitive.setIndices(document.createAccessor().setBuffer(position.getBuffer()).setArray(outputIndices));
      if (sourceIndices) replaced.add(sourceIndices);
      trianglesRemoved += before - simplified.length / 3;
      simplifiedPrimitives++;
    }
  }
  for (const accessor of replaced) {
    if (accessor.listParents().every(parent => parent === root)) accessor.dispose();
  }
  return {
    bytes: simplifiedPrimitives ? await io.writeBinary(document) : undefined,
    trianglesBefore, trianglesAfter: trianglesBefore - trianglesRemoved, simplifiedPrimitives
  };
}

export function simplifyGlb(bytes: Uint8Array, options: GlbSimplificationOptions) {
  return new Promise<GlbSimplificationResult>((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { bytes, options } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error('GLB simplification worker stopped (' + code + ').')));
  });
}

if (parentPort && require.main === module) {
  void simplify(workerData.bytes, workerData.options).then(result => parentPort!.postMessage(result));
}
