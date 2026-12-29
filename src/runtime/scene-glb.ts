import { webGlbDocument } from './web-glb';
import { Document, getBounds, NodeIO, type Material, type Mesh, type Node, type Texture, type vec4 } from '@gltf-transform/core';
import { exportPlacedAssets } from './export-placed-assets';
import { KHRMaterialsAnisotropy, KHRMaterialsEmissiveStrength } from '@gltf-transform/extensions';
import { BoxGeometry } from 'playcanvas/build/playcanvas/src/scene/geometry/box-geometry.js';
import { SphereGeometry } from 'playcanvas/build/playcanvas/src/scene/geometry/sphere-geometry.js';
import { CylinderGeometry } from 'playcanvas/build/playcanvas/src/scene/geometry/cylinder-geometry.js';
import { CircleGeometry } from 'playcanvas/build/playcanvas/src/scene/geometry/circle-geometry.js';
import { Quat } from 'playcanvas/build/playcanvas/src/core/math/quat.js';
import sharp from 'sharp';
import { chairFinishes, chairSlats } from '../shared/beach-chair';
import { partSurface, partTip } from '../shared/model-geometry';
import { paintPixels } from '../shared/weathering';
import type { ModelObject, ModelPart } from '../shared/modeling';
import type { StudioProject, Vector3 } from '../shared/project';

import { objectFrames, type ObjectFrame } from '../shared/object-animation';

type Finish = NonNullable<ModelPart['material']>;
type Form = 'box' | 'sphere' | 'cylinder' | 'water';
interface Surface {
  positions?: ArrayLike<number>; normals?: ArrayLike<number>; indices?: ArrayLike<number>;
  colors?: ArrayLike<number>; uvs?: ArrayLike<number>;
}

function linear(value: number) {
  const srgb = value / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function baseColor(hex: string): vec4 {
  const rgb = Number.parseInt(hex.slice(1), 16);
  return [linear(rgb >> 16), linear(rgb >> 8 & 255), linear(rgb & 255), 1];
}

function rotate(node: Node, angles: Vector3) {
  const q = new Quat().setFromEulerAngles(...angles);
  return node.setRotation([q.x, q.y, q.z, q.w]);
}

const primitives = {
  box: () => new BoxGeometry(),
  sphere: () => new SphereGeometry({ radius: 0.5 }),
  cylinder: () => new CylinderGeometry({ radius: 0.5, height: 1 }),
  water: () => new CircleGeometry({ radius: 800, sectors: 128, rings: 1 })
};

export async function sceneGlbDocument(project: StudioProject, resourceSource?: string, sampleTime?: number, sampledObjects?: ObjectFrame[]) {
  if (project.webScene) return webGlbDocument(project, sampleTime);
  const poses = new Map<string, Map<string | undefined, ObjectFrame>>();
  if (sampleTime !== undefined) {
    for (const frame of sampledObjects ?? objectFrames(project.cinematography?.objects, sampleTime, project.modeling?.objects)) {
      const parts = poses.get(frame.id) ?? new Map();
      parts.set(frame.part, frame);
      poses.set(frame.id, parts);
    }
  }
  const io = new NodeIO().registerExtensions([KHRMaterialsAnisotropy, KHRMaterialsEmissiveStrength]);
  const doc = new Document();
  const scene = doc.createScene(project.name);
  doc.getRoot().setDefaultScene(scene);
  const buffer = doc.createBuffer();
  const materials = new Map<string, Material>();
  const meshes = new Map<string, Mesh>();
  const paints = new Map<string, { color: Texture; surface: Texture }>();

  async function material(color: string, finish: Finish, doubleSided = false) {
    const key = JSON.stringify([color, finish, doubleSided]);
    const existing = materials.get(key);
    if (existing) return existing;
    const mat = doc.createMaterial(color).setBaseColorFactor(baseColor(color)).setDoubleSided(doubleSided)
      .setRoughnessFactor(finish.roughness).setMetallicFactor(finish.metalness);
    if (finish.opacity !== undefined && finish.opacity < 1) {
      const [r, g, b] = baseColor(color);
      mat.setBaseColorFactor([r, g, b, finish.opacity]).setAlphaMode('BLEND');
    }
    if (finish.anisotropy?.strength) {
      const extension = doc.createExtension(KHRMaterialsAnisotropy);
      mat.setExtension(extension.extensionName, extension.createAnisotropy()
        .setAnisotropyStrength(finish.anisotropy.strength).setAnisotropyRotation(finish.anisotropy.rotation * Math.PI / 180));
    }
    if (finish.emission && finish.emission.intensity > 0) {
      const [r, g, b] = baseColor(finish.emission.color);
      const intensity = finish.emission.intensity;
      const factor = Math.min(intensity, 1);
      mat.setEmissiveFactor([r * factor, g * factor, b * factor]);
      if (intensity > 1) {
        const extension = doc.createExtension(KHRMaterialsEmissiveStrength);
        mat.setExtension(extension.extensionName, extension.createEmissiveStrength().setEmissiveStrength(intensity));
      }
    }
    if (finish.wear) {
      const paintKey = JSON.stringify(finish);
      let maps = paints.get(paintKey);
      if (!maps) {
        const { size, albedo, packed } = paintPixels(finish);
        async function texture(name: string, pixels: Uint8ClampedArray) {
          const png = await sharp(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength),
            { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
          return doc.createTexture(name).setMimeType('image/png').setImage(png);
        }
        maps = { color: await texture('Paint', albedo), surface: await texture('Roughness and metalness', packed) };
        paints.set(paintKey, maps);
      }
      mat.setBaseColorTexture(maps.color).setMetallicRoughnessTexture(maps.surface)
        .setMetallicFactor(1).setRoughnessFactor(1);
      for (const info of [mat.getBaseColorTextureInfo()!, mat.getMetallicRoughnessTextureInfo()!])
        info.setWrapS(33071).setWrapT(33071);
    }
    materials.set(key, mat);
    return mat;
  }

  function mesh(surface: Surface, mat: Material) {
    const { positions, normals, indices, colors, uvs } = surface;
    const attribute = (type: 'VEC2' | 'VEC3' | 'VEC4', values: ArrayLike<number>) =>
      doc.createAccessor().setBuffer(buffer).setType(type).setArray(Float32Array.from(values));
    const primitive = doc.createPrimitive().setMaterial(mat)
      .setAttribute('POSITION', attribute('VEC3', positions!));
    if (normals) {
      // Coincident loft vertices can yield a zero normal. glTF requires unit normals.
      const unit = Float32Array.from(normals);
      for (let i = 0; i < unit.length; i += 3)
        if (!unit[i] && !unit[i+1] && !unit[i+2]) unit[i+1] = 1;
      primitive.setAttribute('NORMAL', attribute('VEC3', unit));
    }
    if (indices) {
      const ArrayType = positions!.length / 3 > 65535 ? Uint32Array : Uint16Array;
      primitive.setIndices(doc.createAccessor().setBuffer(buffer).setType('SCALAR').setArray(ArrayType.from(indices)));
    }
    if (colors) {
      const rgba = Float32Array.from(colors, (value, i) => i % 4 === 3 ? value / 255 : linear(value));
      primitive.setAttribute('COLOR_0', attribute('VEC4', rgba));
    }
    if (uvs?.length) primitive.setAttribute('TEXCOORD_0', attribute('VEC2', uvs));
    return doc.createMesh().addPrimitive(primitive);
  }

  async function solid(form: Form, color: string, finish: Finish) {
    const key = JSON.stringify([form, color, finish]);
    let cached = meshes.get(key);
    if (!cached) {
      cached = mesh(primitives[form](), await material(color, finish));
      meshes.set(key, cached);
    }
    return cached;
  }

  async function addParts(parent: Node, parts: ModelPart[], objectId: string) {
    const nodes = new Map<string, Node>();
    const tips = new Map<string, Vector3>();
    for (const part of parts) {
      // Blender may rename duplicate or long node names on import. Bind animated
      // joints by their owner and authored key, independently of display names.
      const node = doc.createNode(part.key).setExtras({ studio_part_key: part.key });
      const pose = poses.get(objectId)?.get(part.key);
      const offset: Vector3 = [...(pose?.position ?? part.offset ?? [0, 0, 0])];
      if (part.attachTo) {
        const tip = tips.get(part.attachTo)!;
        for (let axis = 0; axis < 3; axis++) offset[axis] += tip[axis];
      }
      (part.attachTo ? nodes.get(part.attachTo)! : parent).addChild(node);
      node.setTranslation(offset);
      const rotation = pose?.rotation ?? part.rotation;
      if (rotation) rotate(node, rotation);
      const g = part.geometry;
      const finish = part.material ?? { roughness: 0.81, metalness: 0 };
      if (g.kind === 'primitive') {
        const shape = await solid(g.form, part.color, finish);
        node.addChild(doc.createNode(g.form).setMesh(shape).setScale(g.size));
      } else {
        const mat = await material('#ffffff', finish, g.kind === 'blade');
        node.setMesh(mesh(partSurface(g, part.color, !!finish.wear), mat));
      }
      nodes.set(part.key, node);
      tips.set(part.key, partTip(g));
    }
  }

  function addObject(object: Pick<ModelObject, 'name' | 'position' | 'rotation' | 'objectId'>) {
    const pose = poses.get(object.objectId)?.get(undefined) ?? object;
    const node = rotate(doc.createNode(object.name), pose.rotation).setTranslation(pose.position)
      .setExtras({ objectId: object.objectId });
    scene.addChild(node);
    return node;
  }
  for (const box of project.boxes) {
    const pose = box.objectId ? poses.get(box.objectId)?.get(undefined) : undefined;
    const node = doc.createNode(box.name).setTranslation(pose?.position ?? box.position).setScale(box.size)
      .setMesh(await solid('box', box.color, { roughness: 0.7, metalness: 0 }));
    if (pose || box.rotation) rotate(node, pose?.rotation ?? box.rotation!);
    if (box.objectId) node.setExtras({ objectId: box.objectId });
    scene.addChild(node);
  }
  for (const model of project.modeling?.objects ?? []) {
    const node = addObject(model);
    if (model.scale) node.setScale(model.scale);
    if (model.role) node.setExtras({ objectId: model.objectId, role: model.role });
    await addParts(node, model.parts, model.objectId);
  }
  await exportPlacedAssets(doc, io, project, resourceSource, addObject);
  for (const chair of project.island?.objects ?? []) {
    const node = addObject(chair);
    if (chair.scale) node.setScale(chair.scale);
    for (const slat of chairSlats()) {
      const { color, gloss } = chairFinishes[slat.finish];
      const shape = await solid('box', color, { roughness: 1 - gloss, metalness: 0 });
      node.addChild(rotate(doc.createNode(slat.finish), [slat.tilt, 0, 0]).setMesh(shape)
        .setTranslation(slat.position).setScale(slat.size));
    }
  }
  const modeling = project.modeling;
  const level = project.island ? -0.62 : modeling?.lighting === 'studio' ? undefined : modeling?.waterLevel;
  if (modeling?.ground) {
    // A standalone GLB contains a finite section around all authored geometry.
    const { min, max } = getBounds(scene);
    const haveBounds = min.every(Number.isFinite) && max.every(Number.isFinite);
    const x = haveBounds ? (min[0] + max[0]) / 2 : 0;
    const z = haveBounds ? (min[2] + max[2]) / 2 : 0;
    const extent = haveBounds ? Math.max(800, Math.hypot(max[0] - min[0], max[2] - min[2])) : 800;
    const floor = await solid('box', modeling.ground.color, { roughness: 1, metalness: 0 });
    scene.addChild(doc.createNode('Ground').setMesh(floor).setTranslation([x, modeling.ground.level - 0.055, z])
      .setScale([extent * 2, 0.1, extent * 2]).setExtras({ popactGround: true }));
  }
  if (level != null) {
    const water = await solid('water', '#0a3d4a', { roughness: 0.2, metalness: 0 });
    scene.addChild(doc.createNode('Lagoon').setTranslation([0, level, 0]).setMesh(water));
  }
  if (!scene.listChildren().length) scene.addChild(doc.createNode(project.name));
  if (!doc.getRoot().listAccessors().length) buffer.dispose();
  return { io, doc };
}

export async function encodeSceneGlb(project: StudioProject, resourceSource?: string, sampleTime?: number, sampledObjects?: ObjectFrame[]) {
  const { io, doc } = await sceneGlbDocument(project, resourceSource, sampleTime, sampledObjects);
  return io.writeBinary(doc);
}
