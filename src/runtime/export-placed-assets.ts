import type { Document, Extension, Graph, Node, NodeIO, Property } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { assetFrame, type AssetInstance } from '../shared/project-assets';
import type { StudioProject } from '../shared/project';
import { readProjectGlb } from './project-resources';
import { useOfflineFallbacks } from '../shared/glb-compat';

// Node and skin hierarchies belong to each instance. Meshes, textures and materials are shared.
export function instanceCopier(target: Document, source: Document) {
  const shared = new Map<Property, Property>();
  for (const buffer of source.getRoot().listBuffers()) shared.set(buffer, target.getRoot().listBuffers()[0]);
  for (const extension of source.getRoot().listExtensionsUsed()) {
    const Type = extension.constructor as new (document: Document) => Extension;
    const imported = target.createExtension(Type);
    imported.setRequired(imported.isRequired() || extension.isRequired());
  }
  return (parent: Node) => {
    const hierarchy = new Map<Property, Property>();
    function copy<T extends Property>(property: T): T {
      const cache = property.propertyType === 'Node' || property.propertyType === 'Skin' ? hierarchy : shared;
      const existing = cache.get(property);
      if (existing) return existing as T;
      const Type = property.constructor as new (graph: Graph<Property>) => T;
      const next = new Type(target.getGraph());
      cache.set(property, next);
      return next.copy(property, copy);
    }
    for (const scene of source.getRoot().listScenes())
      for (const node of scene.listChildren()) parent.addChild(copy(node));
  };
}

export async function exportPlacedAssets(target: Document, io: NodeIO, scene: StudioProject, projectFile: string | undefined,
  rootFor: (object: AssetInstance) => Node) {
  if (!scene.assetInstances?.length) return;
  if (!projectFile) throw new Error('Missing project resource location');
  io.registerExtensions(ALL_EXTENSIONS);
  for (const resource of scene.assetResources ?? []) {
    const json = await io.binaryToJSON(await readProjectGlb(projectFile, resource));
    useOfflineFallbacks(json.json);
    const source = await io.readJSON(json);
    const copyInstance = instanceCopier(target, source);
    const frame = assetFrame(resource);
    for (const instance of scene.assetInstances.filter(item => item.resourceId === resource.resourceId)) {
      const root = rootFor(instance).setScale(instance.scale);
      const origin = target.createNode('Model origin').setTranslation(frame.offset)
        .setScale([frame.factor, frame.factor, frame.factor]);
      root.addChild(origin);
      copyInstance(origin);
    }
  }
}
