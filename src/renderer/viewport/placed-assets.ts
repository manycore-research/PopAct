import { ContainerResource, Entity, type Asset, type AppBase, type GraphNode, type MeshInstance, type RenderComponent } from 'playcanvas';
import { assetFrame, type ProjectResource } from '../../shared/project-assets';
import type { StudioProject } from '../../shared/project';
import type { AssetPartNames, AssetReferencePart } from '../agents/agent-references';
import { loadLocalAsset } from './local-container';
import { refreshSubjectGeometry } from '../viewport-controls/subject-bounds';

export function placedMaterialParts(root: Entity, container: ContainerResource) {
  const parts = new Map<string, MeshInstance>();
  const keys = new WeakMap<MeshInstance, string>();
  const renders = new Map(container.renders.map(asset => [asset.id, asset.resource]));
  for (const render of root.findComponents('render') as RenderComponent[]) {
    const tag = render.entity.tags.list().find(tag => tag.startsWith('glb-node/'));
    const meshes = render.asset === null ? undefined : renders.get(render.asset)?.meshes;
    if (!tag || !meshes) continue;
    const node = tag.slice('glb-node/'.length);
    const indices = new Map(meshes.map((mesh, index) => [mesh, index]));
    for (const instance of render.meshInstances) {
      const primitive = indices.get(instance.mesh);
      if (primitive === undefined) continue;
      const key = 'node/' + node + '/primitive/' + primitive;
      keys.set(instance, key);
      parts.set(key, instance);
    }
  }
  return { parts, keys };
}

// The GLB scene root represents the instance. A terminal node with one primitive
// is already addressed by that primitive, so it needs only one pick level.
export function assetReferenceParts(root: Entity, parts: ReadonlyMap<string, MeshInstance>) {
  const entries = new Map<string, AssetReferencePart>();
  const counts = new Map<GraphNode, number>();
  for (const mesh of parts.values()) counts.set(mesh.node, (counts.get(mesh.node) ?? 0) + 1);
  for (const [key, mesh] of parts) {
    let child: AssetReferencePart = { name: mesh.node.name ? mesh.node.name + ' (' + key + ')' : key };
    entries.set(key, child);
    for (let node: GraphNode | null = mesh.node; node && node !== root; node = node.parent) {
      if (node === mesh.node && counts.get(node) === 1 && !node.children.length) continue;
      const tag = node.tags.list().find(item => item.startsWith('glb-node/'));
      if (!tag) continue;
      const id = tag.slice('glb-'.length);
      const group: AssetReferencePart = entries.get(id) ?? { name: node.name || id, primitives: [] };
      child.parent = id;
      group.primitives!.push(key);
      entries.set(id, group);
      child = group;
    }
  }
  return entries;
}

export function placedAssets(app: AppBase, events: {
  add(id: string, root: Entity): void;
  loaded(id: string, root: Entity): void;
  remove(id: string, root: Entity): void;
  error(failed: boolean): void;
}) {
  type Entry = { entity: Entity; ready: boolean; failed: boolean; resourceId: string; materials?: ReturnType<typeof placedMaterialParts> };
  const instances = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let partNames = new Map<string, ReadonlyMap<string, AssetReferencePart>>();
  function publishPartNames(next: typeof partNames) {
    partNames = next;
    for (const listener of listeners) listener();
  }
  const assets = new Map<string, { promise: Promise<Asset>; controller: AbortController }>();
  function acquire(projectId: string, resourceId: string) {
    const cached = assets.get(resourceId);
    if (cached) return cached.promise;
    const controller = new AbortController();
    const promise = window.studio.readProjectResource(projectId, resourceId).then(bytes => {
      controller.signal.throwIfAborted();
      const file = new File([Uint8Array.from(bytes)], resourceId + '.glb', { type: 'model/gltf-binary' });
      return loadLocalAsset(app, file, false, controller.signal);
    });
    assets.set(resourceId, { promise, controller });
    return promise;
  }
  function releaseUnused() {
    const used = new Set([...instances.values()].map(entry => entry.resourceId));
    for (const [id, cached] of assets) {
      if (used.has(id)) continue;
      cached.controller.abort();
      void cached.promise.then(asset => {
        if (app.assets?.get(asset.id)) { app.assets.remove(asset); asset.unload(); }
      }, () => {});
      assets.delete(id);
      if (partNames.has(id)) {
        const next = new Map(partNames);
        next.delete(id);
        publishPartNames(next);
      }
    }
  }
  function remove(id: string, entry: Entry) {
    events.remove(id, entry.entity);
    instances.delete(id);
    entry.entity.destroy();
  }
  function loadInstance(projectId: string, objectId: string, entry: Entry, resource: ProjectResource) {
    void acquire(projectId, entry.resourceId).then(asset => {
      if (instances.get(objectId) !== entry) return;
      const offsetNode = new Entity('Model origin', app);
      const { factor, offset } = assetFrame(resource);
      offsetNode.setLocalPosition(...offset);
      offsetNode.setLocalScale(factor, factor, factor);
      const container = asset.resource as ContainerResource;
      const model = container.instantiateRenderEntity();
      entry.materials = placedMaterialParts(model, container);
      if (!partNames.has(entry.resourceId)) {
        const names = assetReferenceParts(model, entry.materials.parts);
        publishPartNames(new Map(partNames).set(entry.resourceId, names));
      }
      offsetNode.addChild(model);
      entry.entity.addChild(offsetNode);
      refreshSubjectGeometry(entry.entity);
      entry.ready = true;
      events.loaded(objectId, entry.entity);
      app.renderNextFrame = true;
    }).catch(() => {
      if (instances.get(objectId) === entry) {
        entry.failed = true;
        events.error(true);
      }
    });
  }
  return {
    referenceParts: {
      getSnapshot: (): AssetPartNames => partNames,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      }
    },
    partAt(id: string, mesh?: MeshInstance) {
      return mesh && instances.get(id)?.materials?.keys.get(mesh);
    },
    surface(id: string, key: string) {
      const entry = instances.get(id);
      const mesh = entry?.materials?.parts.get(key);
      if (mesh || !entry || !partNames.get(entry.resourceId)?.get(key)?.primitives) return mesh;
      const node = entry.entity.findOne(node => node.tags.has('glb-' + key));
      return node instanceof Entity ? node : undefined;
    },
    sync(project: StudioProject) {
      const resources = new Map(project.assetResources?.map(resource => [resource.resourceId, resource]));
      const objects = project.assetInstances ?? [];
      const current = new Map(objects.map(object => [object.objectId, object]));
      for (const [id, entry] of instances)
        if (current.get(id)?.resourceId !== entry.resourceId) remove(id, entry);
      for (const object of objects) {
        let entry = instances.get(object.objectId);
        if (!entry) {
          const entity = new Entity(object.name, app);
          entry = { entity, ready: false, failed: false, resourceId: object.resourceId };
          instances.set(object.objectId, entry);
          app.root.addChild(entity);
          events.add(object.objectId, entity);
          loadInstance(project.projectId, object.objectId, entry, resources.get(object.resourceId)!);
        }
        entry.entity.setLocalPosition(...object.position);
        entry.entity.setLocalEulerAngles(...object.rotation);
        entry.entity.setLocalScale(...object.scale);
      }
      releaseUnused();
      events.error([...instances.values()].some(entry => entry.failed));
    },
    get ready() { return [...instances.values()].every(entry => entry.ready); },
    destroy() {
      for (const [id, entry] of instances) remove(id, entry);
      releaseUnused();
    }
  };
}
