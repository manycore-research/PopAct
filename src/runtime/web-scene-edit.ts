import { webAssets } from './web-resources';
import { applyWebOverrides } from './web-scene-state';
import { reanchorTrajectory } from '../shared/character-trajectory';
import type { WebObjectOverride } from '../shared/web-scene';
import type { StudioProject } from '../shared/project';
import type { SceneEdit } from './edit';

export function applyWebEdit(project: StudioProject, edit: Partial<SceneEdit>) {
  const scene = project.webScene;
  if (!scene) {
    if (edit.webChanges) throw new Error('Select a Web project.');
    return [];
  }
  if (edit.addObjects || edit.addModels || edit.removeObjects || edit.environment || edit.renderer)
    throw new Error('Change Web bindings in the source document.');
  if (!edit.changes?.length && !edit.webChanges?.length) return [];

  const before = new Map(scene.objects.map(object => [object.objectId, object]));
  const transforms = (edit.changes ?? []).map(({ objectId, ...fields }) => {
    if (!before.get(objectId)?.transform || Object.keys(fields).some(k => !['position', 'rotation', 'scale'].includes(k)))
      throw new Error('Unknown or unsupported Web transform.');
    const { position, rotation, scale } = fields;
    return { objectId, ...(position && { position }), ...(rotation && { rotation }), ...(scale && { scale }) };
  });
  const appearance = (edit.webChanges ?? []).map(({ objectId, visible, properties }) =>
    ({ objectId, ...(visible !== undefined && { visible }), ...(properties && { properties }) }));
  const patches: WebObjectOverride[] = [...transforms, ...appearance];
  project.webScene = applyWebOverrides(scene, patches);
  if (project.webOverrides) {
    const overrides = new Map(project.webOverrides.map(patch => [patch.objectId, patch]));
    for (const patch of patches) {
      const previous = overrides.get(patch.objectId);
      const next: WebObjectOverride = { ...previous, ...patch };
      if (patch.properties && previous?.properties) {
        const properties = new Map(previous.properties.map(property => [property.id, property]));
        for (const property of patch.properties) properties.set(property.id, property);
        next.properties = [...properties.values()];
      }
      overrides.set(patch.objectId, next);
    }
    project.webOverrides = [...overrides.values()];
  }
  const sequence = project.cinematography;
  const replacesObjectTracks = edit.cinematography && !edit.shotChanges;
  if (!replacesObjectTracks && !edit.expectedSelectedObjectIds && transforms.length && sequence?.objects) {
    const moved = new Set(transforms.map(transform => transform.objectId));
    const objects = new Map(project.webScene.objects.map(object => [object.objectId, object]));
    const tracks = sequence.objects.map(track => {
      const from = before.get(track.id);
      const to = objects.get(track.id);
      return moved.has(track.id) && from && to ? reanchorTrajectory(track, from, to) : track;
    });
    project.cinematography = { ...sequence, objects: tracks };
  }
  return [...new Set(patches.map(patch => patch.objectId))];
}

export function bindWebPlacements(project: StudioProject, input: NonNullable<SceneEdit['addAssetInstances']>, bytes: Uint8Array) {
  const { webObjectIds, instances } = input;
  if (!webObjectIds) throw new Error('Bind Web assets by webObjectIds.');
  const assets = webAssets(project);
  const objects = new Map(project.webScene!.objects.map(o => [o.objectId, o]));
  const changes = webObjectIds.map((objectId, index) => {
    const object = objects.get(objectId);
    if (!object?.assetId || !assets.get(object.assetId)?.equals(bytes))
      throw new Error('Web binding must use the selected local GLB: ' + objectId);
    const { position, rotation, scale } = instances[index];
    return { objectId, position, rotation: rotation ?? object.rotation, scale: scale ?? object.scale };
  });
  return applyWebEdit(project, { changes });
}
