import { ColorUtils, type GLTF, type vec4 } from '@gltf-transform/core';
import { isDeepStrictEqual } from 'node:util';
import { glbPartPattern, type GlbMaterialEdit, type GlbMaterialSelection } from '../shared/glb-material';
import type { ProjectResource } from '../shared/project-assets';
import { readProjectGlb, readProjectGlbJson, storeProjectGlb } from './project-resources';

function document(bytes: Buffer): GLTF.IGLTF {
  return JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
}

export function findPart(json: GLTF.IGLTF, key: string) {
  const match = glbPartPattern.exec(key);
  if (!match) return;
  const node = json.nodes?.[Number(match[1])];
  if (node?.mesh === undefined) return;
  const mesh = json.meshes?.[node.mesh];
  const index = Number(match[2]);
  if (mesh?.primitives[index]) return { node, mesh, index };
}

const specGlossKey = 'KHR_materials_pbrSpecularGlossiness';

function diffuseFactor(material: GLTF.IMaterial): vec4 {
  const specGloss = material.extensions?.[specGlossKey];
  if (specGloss && typeof specGloss === 'object') {
    if ('diffuseFactor' in specGloss && Array.isArray(specGloss.diffuseFactor) && specGloss.diffuseFactor.length === 4)
      return specGloss.diffuseFactor as vec4;
    return [1, 1, 1, 1];
  }
  const [r, g, b, a] = material.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
  return [r, g, b, a];
}

function displayColor(material: GLTF.IMaterial) {
  const factor = diffuseFactor(material);
  const srgb = ColorUtils.convertLinearToSRGB(factor, [...factor]);
  return '#' + srgb.slice(0, 3).map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
}

function tintMaterial(source: GLTF.IMaterial, color: string): GLTF.IMaterial {
  const factor = ColorUtils.hexToFactor<vec4>(parseInt(color.slice(1), 16), [0, 0, 0, diffuseFactor(source)[3]]);
  const pbr = source.pbrMetallicRoughness;
  const tinted = { ...source, pbrMetallicRoughness: { ...pbr, baseColorFactor: factor } };
  const specGloss = source.extensions?.[specGlossKey];
  if (specGloss && typeof specGloss === 'object') {
    tinted.extensions = { ...source.extensions, [specGlossKey]: { ...specGloss, diffuseFactor: factor } };
  }
  return tinted;
}

export async function glbMaterialSelection(file: string, resource: ProjectResource, key: string): Promise<GlbMaterialSelection | undefined> {
  const json = await readProjectGlbJson(file, resource);
  const part = findPart(json, key);
  if (!part) return;
  return {
    resourceId: resource.resourceId,
    materialIndex: part.mesh.primitives[part.index].material ?? null,
    materials: (json.materials ?? []).map((material, i) => ({
      name: material.name || '#' + (i + 1), color: displayColor(material)
    }))
  };
}

export async function replaceGlbMaterial(file: string, resource: ProjectResource, edit: GlbMaterialEdit) {
  const bytes = await readProjectGlb(file, resource);
  const json = document(bytes);
  const part = findPart(json, edit.part);
  if (!part) return;
  let index = edit.materialIndex;
  const materials = json.materials ?? [];
  const source = index === null ? {} : materials[index];
  if (!source) return;
  if (edit.color && edit.color.toLowerCase() !== displayColor(source)) {
    const tinted = tintMaterial(source, edit.color);
    const existing = materials.findIndex(material => isDeepStrictEqual(material, tinted));
    index = existing < 0 ? materials.push(tinted) - 1 : existing;
    json.materials = materials;
  }
  const { mesh, node } = part;
  if ((mesh.primitives[part.index].material ?? null) === index) return resource;
  // A second node may instance the same mesh. Keep its primitives on the original mesh.
  let target = mesh;
  if (json.nodes!.some(other => other !== node && other.mesh === node.mesh)) {
    target = structuredClone(mesh);
    node.mesh = json.meshes!.push(target) - 1;
  }
  if (index === null) delete target.primitives[part.index].material;
  else target.primitives[part.index].material = index;

  // Only replace the JSON chunk. Textures, geometry and additional chunks retain their original bytes.
  const jsonBytes = Buffer.from(JSON.stringify(json));
  const padding = Buffer.alloc((4 - jsonBytes.length % 4) % 4, 0x20);
  const tail = bytes.subarray(20 + bytes.readUInt32LE(12));
  const header = Buffer.from(bytes.subarray(0, 20));
  header.writeUInt32LE(jsonBytes.length + padding.length, 12);
  header.writeUInt32LE(20 + jsonBytes.length + padding.length + tail.length, 8);
  return storeProjectGlb(file, Buffer.concat([header, jsonBytes, padding, tail]));
}
