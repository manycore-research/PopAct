import { subjectBounds } from '../shared/camera-targets';
import { chairModelParts } from '../shared/beach-chair';
import type { FrameInput } from '../shared/frame-render';
import { objectFrames, type ObjectFrame } from '../shared/object-animation';
import type { ModelPart } from '../shared/modeling';
import { assetFrame, type ProjectResource } from '../shared/project-assets';
import type { StudioProject, Vector3 } from '../shared/project';

const zero: Vector3 = [0, 0, 0];
const one: Vector3 = [1, 1, 1];
const localRoot = { objectId: 'model', name: 'Model', position: zero, rotation: zero };
const base: StudioProject = { schemaVersion: 1, projectId: 'model', revision: 0, name: 'Model', boxes: [] };
const modeling = { hour: 12, cloudCoverage: 0, objects: [] };

export interface InstanceTransform {
  position: Vector3; rotation: Vector3; scale: Vector3;
  normalization?: ReturnType<typeof assetFrame>;
}

export type FrameModel = InstanceTransform & { name: string; objectId?: string } & (
  { resource: ProjectResource; localAssetId: string } | { geometry: StudioProject }
);

function localModel(parts: ModelPart[]): StudioProject {
  return { ...base, modeling: { ...modeling, objects: [{ ...localRoot, parts }] } };
}

export function frameModels(scene: StudioProject, frame: FrameInput) {
  const poses = new Map<string, Map<string | undefined, ObjectFrame>>();
  for (const pose of frame.objects ?? objectFrames(scene.cinematography?.objects, frame.sampleTime, scene.modeling?.objects)) {
    const parts = poses.get(pose.id) ?? new Map();
    parts.set(pose.part, pose);
    poses.set(pose.id, parts);
  }
  function transform(object: { objectId?: string; position: Vector3; rotation?: Vector3 }, scale = one) {
    const pose = object.objectId ? poses.get(object.objectId)?.get(undefined) : undefined;
    return { position: pose?.position ?? object.position, rotation: pose?.rotation ?? object.rotation ?? zero, scale };
  }

  const models: FrameModel[] = [];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  function includeGroundBounds(object: Parameters<typeof subjectBounds>[0], resource?: ProjectResource) {
    if (!scene.modeling?.ground) return;
    for (const { x, z } of subjectBounds(object, undefined, resource).corners) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }
  const resources = new Map(scene.assetResources?.map(r => [r.resourceId, r]));
  for (const instance of scene.assetInstances ?? []) {
    const resource = resources.get(instance.resourceId);
    if (!resource) throw new Error('Missing project model resource');
    const pose = transform(instance, instance.scale);
    models.push({ ...pose, objectId: instance.objectId, name: instance.name, normalization: assetFrame(resource), resource, localAssetId: instance.localAssetId });
    includeGroundBounds({ ...instance, ...pose }, resource);
  }
  for (const box of scene.boxes) {
    const pose = transform(box, box.size);
    models.push({ ...pose, objectId: box.objectId, name: box.name, geometry: { ...base, boxes: [{ ...localRoot, size: one, color: box.color }] } });
    includeGroundBounds({ ...box, ...pose });
  }
  for (const model of scene.modeling?.objects ?? []) {
    const pose = transform(model, model.scale);
    const parts = model.parts.map(part => {
      const sampled = poses.get(model.objectId)?.get(part.key);
      return sampled ? { ...part, offset: sampled.position, rotation: sampled.rotation } : part;
    });
    // Particle-only objects have no mesh to register with the cloud renderer.
    if (parts.length) models.push({ ...pose, objectId: model.objectId, name: model.name, geometry: localModel(parts) });
    includeGroundBounds({ ...model, ...pose, parts });
  }
  for (const chair of scene.island?.objects ?? []) {
    const parts = chairModelParts();
    const pose = transform(chair, chair.scale);
    models.push({ ...pose, objectId: chair.objectId, name: chair.name, geometry: localModel(parts) });
    includeGroundBounds({ ...chair, ...pose });
  }
  const ground = scene.modeling?.ground;
  if (ground) {
    const bounded = minX <= maxX;
    const extent = bounded ? Math.max(800, Math.hypot(maxX - minX, maxZ - minZ)) : 800;
    models.push({ name: 'Ground', position: [bounded ? (minX + maxX) / 2 : 0, ground.level - 0.055, bounded ? (minZ + maxZ) / 2 : 0],
      rotation: zero, scale: [2 * extent, 0.1, 2 * extent], geometry: localModel([{ key: 'floor', color: ground.color,
        geometry: { kind: 'primitive', form: 'box', size: one }, material: { roughness: 1, metalness: 0 } }]) });
  }
  const water = scene.island ? -0.62 : scene.modeling?.lighting === 'studio' ? undefined : scene.modeling?.waterLevel;
  if (water != null) models.push({ name: 'Water', position: [0, water, 0], rotation: zero, scale: one,
    geometry: { ...base, modeling: { ...modeling, waterLevel: 0 } } });
  return models;
}
