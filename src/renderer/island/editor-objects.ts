import { type AppBase, Entity, type GraphNode, type MeshInstance } from 'playcanvas';
import type { ModelObject } from '../../shared/modeling';
import { framingModels } from '../../shared/surroundings';
import type { DisplayedProject, IslandObject } from '../../shared/project';
import { refreshSubjectGeometry } from '../viewport-controls/subject-bounds';
import { chairModel } from './chair';
import { buildParts } from './model-object';
import { weatherParticles } from './weather-particles';
import { chimneySmoke } from './chimney-smoke';

export function editorObjects(app: AppBase, currentTime: () => number, decalLoaded: (failed: boolean) => void) {
  const chairs = chairModel();
  const entities = new Map<string, Entity>();
  const objectIds = new WeakMap<GraphNode, string>();
  const geometry = new Map<string, { signature: string; articulated: boolean; model: ReturnType<typeof buildParts> }>();
  const emitters = new Map<string, { signature: string; setTime(time: number): void; destroy(): void }>();

  // Batched parts need separate outline meshes. Keep every visible selection
  // alive until the outline pass drops it, including during temporary hover.
  const outlined = new Map<string, { model: ReturnType<typeof buildParts>; entity: Entity; release?: () => void }>();
  const outlineKey = (id: string, part: string) => JSON.stringify([id, part]);
  function retainOutlines(targets: { objectId: string; part?: string }[]) {
    const keep = new Set(targets.flatMap(t => t.part ? [outlineKey(t.objectId, t.part)] : []));
    for (const [key, surface] of outlined) {
      if (keep.has(key)) continue;
      surface.release?.();
      outlined.delete(key);
    }
  }
  function materialSurface(selection: DisplayedProject['selectedMaterial']) {
    if (!selection) return;
    const model = geometry.get(selection.objectId)?.model;
    if (!model) return;
    const key = outlineKey(selection.objectId, selection.part);
    const cached = outlined.get(key);
    if (cached?.model === model) return cached.entity;
    cached?.release?.();
    const surface = model.outlinePart(selection.part);
    if (surface) outlined.set(key, { model, ...surface });
    else outlined.delete(key);
    return surface?.entity;
  }

  function framingEntities(project: DisplayedProject) {
    if (!project.modeling) return [...entities.values()].filter(entity => entity.enabled);
    const models = project.modeling.objects;
    const assets = project.assetInstances ?? [];
    const subjects = assets.length ? models.filter(model => model.role !== 'surroundings') : framingModels(models);
    return [...subjects, ...assets].map(object => entities.get(object.objectId)!).filter(entity => entity?.enabled);
  }

  function syncObject(object: IslandObject | ModelObject, trackedParts: Set<string>, attenuationDistance?: number) {
    const id = object.objectId;
    let entity = entities.get(id);
    if (!entity) {
      entity = 'parts' in object ? new Entity(object.name,app) : chairs.create();
      entities.set(id, entity);
      objectIds.set(entity, id);
      app.root.addChild(entity);
    }
    if ('parts' in object) {
      const effect = object.particleField ?? object.smokeEmitter;
      const medium = object.particleField?.kind === 'bubbles' || object.particleField?.kind === 'marine-snow'
        ? attenuationDistance : undefined;
      const effectSignature = effect ? JSON.stringify([effect, medium]) : undefined;
      if (emitters.get(id)?.signature !== effectSignature) {
        emitters.get(id)?.destroy();
        emitters.delete(id);
        if (effect && effectSignature) {
          const emitter = 'kind' in effect ? weatherParticles(app, entity, effect, medium) : chimneySmoke(app, entity, effect);
          emitter.setTime(currentTime());
          emitters.set(id, { ...emitter, signature: effectSignature });
        }
        refreshSubjectGeometry(entity);
      }
      const signature = JSON.stringify(object.parts);
      const previous = geometry.get(id);
      const articulated = !!object.actions?.length || trackedParts.has(id);
      if (previous?.signature !== signature || previous.articulated !== articulated) {
        const model = buildParts(app, object.parts, articulated, decalLoaded);
        previous?.model.destroy();
        entity.addChild(model.root);
        geometry.set(id,{signature,articulated,model});
        refreshSubjectGeometry(entity);
      }
    }
    entity.name = object.name;
    syncTransform(object, entity);
  }
  function syncTransform(object: IslandObject | ModelObject, entity: Entity) {
    const [x, y, z] = object.position;
    const [rx, ry, rz] = object.rotation;
    entity.setLocalPosition(x, y, z);
    entity.setLocalScale(...(object.scale ?? [1, 1, 1] as const));
    entity.setLocalEulerAngles(rx, ry, rz);
  }

  function remove(id: string, entity: Entity) {
    geometry.get(id)?.model.destroy();
    geometry.delete(id);
    emitters.get(id)?.destroy();
    emitters.delete(id);
    entities.delete(id);
    entity.destroy();
  }

  return {
    get decalsReady() { return [...geometry.values()].every(entry => entry.model.decalsReady); },
    materialSurface, retainOutlines,
    batchRanges: (id: string, instance: MeshInstance) => geometry.get(id)?.model.batchRanges(instance),
    hasParts: (id: string) => geometry.has(id),
    partAt: (id: string, instance: MeshInstance, index?: number) => geometry.get(id)?.model.partAt(instance, index),
    entities, objectIds, syncObject, syncTransform, remove, framingEntities,
    part: (id: string, key: string) => geometry.get(id)?.model.part(key),
    sample(timeMs: number) {
      for (const emitter of emitters.values()) emitter.setTime(timeMs);
    },
    destroy() {
      retainOutlines([]);
      for (const {model} of geometry.values()) model.destroy();
      for (const emitter of emitters.values()) emitter.destroy();
      for (const entity of entities.values()) entity.destroy();
      chairs.destroy();
    }
  };
}
