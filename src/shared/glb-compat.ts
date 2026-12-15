import type { GLTF } from '@gltf-transform/core';

// These codecs require decoder binaries that are not bundled in the offline desktop application.
const externalCodecs = ['KHR_draco_mesh_compression', 'KHR_meshopt_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu'];

export function useOfflineFallbacks(json: GLTF.IGLTF) {
  const required = json.extensionsRequired?.find(name => externalCodecs.includes(name));
  if (required) throw new Error('Unavailable offline model decoder: ' + required);
  if (!json.extensionsUsed?.some(name => externalCodecs.includes(name))) return false;
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      if (!primitive.extensions?.KHR_draco_mesh_compression) continue;
      const attributes = Object.values(primitive.attributes);
      if (primitive.indices !== undefined) attributes.push(primitive.indices);
      if (attributes.some(index => {
        const accessor = json.accessors?.[index];
        return !accessor || accessor.bufferView === undefined && !accessor.sparse;
      })) throw new Error('The compressed mesh has no offline fallback.');
      delete primitive.extensions.KHR_draco_mesh_compression;
    }
  }
  for (const texture of json.textures ?? []) {
    if (!texture.extensions?.KHR_texture_basisu) continue;
    if (texture.source === undefined || !json.images?.[texture.source]) throw new Error('The texture has no offline fallback.');
    delete texture.extensions.KHR_texture_basisu;
  }
  for (const view of [...(json.bufferViews ?? []), ...(json.buffers ?? [])]) {
    if (!view.extensions) continue;
    delete view.extensions.KHR_meshopt_compression;
    delete view.extensions.EXT_meshopt_compression;
  }
  json.extensionsUsed = json.extensionsUsed.filter(name => !externalCodecs.includes(name));
  return true;
}
