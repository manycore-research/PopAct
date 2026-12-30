import { hierarchyError, promoteAfterRemoval } from '../shared/object-hierarchy';
import { Script } from 'node:vm';
import { webAssets } from './web-resources';
import { applyWebOverrides } from './web-scene-state';
import { reanchorTrajectory } from '../shared/character-trajectory';
import { webScene, type WebContent, type WebObjectOverride } from '../shared/web-scene';
import type { StudioProject, Vector3 } from '../shared/project';
import type { SceneEdit } from './edit';

function hasSvgRoot(source: string) {
  let markup = source.trimStart();
  const declaration = /^<\?xml\s[^?]*\?>/i.exec(markup);
  if (declaration) markup = markup.slice(declaration[0].length).trimStart();
  // Consume each comment once before checking the document element.
  while (markup.startsWith('<!--')) {
    const end = markup.indexOf('-->', 4);
    if (end < 0) return false;
    markup = markup.slice(end + 3).trimStart();
  }
  return /^<svg(?=[\s/>])/i.test(markup);
}

function contentSize(content: WebContent): Vector3 {
  if (content.type === 'canvas') new Script('(function(ctx, timeMs, frame){\n' + content.source + '\n})');
  if (content.type === 'svg' && !hasSvgRoot(content.source))
    throw new Error('Expected an SVG root element.');
  return [content.width / 100, content.height / 100, 0.01];
}

function editContentObjects(scene: NonNullable<StudioProject['webScene']>, edit: Partial<SceneEdit>) {
  const objects = new Map(scene.objects.map(object => [object.objectId, object]));
  for (const id of edit.removeObjects ?? []) {
    if (!objects.get(id)?.content) throw new Error('Change Web bindings in the source document.');
    objects.delete(id);
  }
  if (edit.removeObjects?.length) {
    const promote = promoteAfterRemoval(scene.objects, new Set(edit.removeObjects));
    for (const [id, object] of objects) {
      if (object.content) objects.set(id, promote(object));
    }
  }
  for (const addition of edit.addWebObjects ?? []) {
    if (objects.has(addition.objectId) || edit.removeObjects?.includes(addition.objectId))
      throw new Error('Duplicate Web object ID: ' + addition.objectId);
    objects.set(addition.objectId, { ...addition, size: contentSize(addition.content),
      transform: true, visible: true, properties: [], actions: [] });
  }
  for (const { objectId, content } of edit.webChanges ?? []) {
    if (!content) continue;
    const object = objects.get(objectId);
    if (!object?.content) throw new Error('Content replacement requires an added Web object: ' + objectId);
    objects.set(objectId, { ...object, content, size: contentSize(content) });
  }
  const updated = webScene.parse({ ...scene, objects: [...objects.values()] });
  if (edit.addWebObjects) {
    const error = hierarchyError(updated.objects, new Set(scene.objects.map(o => o.objectId)));
    if (error) throw new Error(error);
  }
  return updated;
}

export function applyWebEdit(project: StudioProject, edit: Partial<SceneEdit>) {
  const scene = project.webScene;
  if (!scene) {
    if (edit.webChanges || edit.addWebObjects) throw new Error('Select a Web project.');
    return [];
  }
  if (edit.addObjects || edit.addModels || edit.environment || edit.renderer)
    throw new Error('Change Web bindings in the source document.');
  const hasContentEdit = edit.addWebObjects || edit.removeObjects || edit.webChanges?.some(change => change.content);
  if (!hasContentEdit && !edit.changes?.length && !edit.webChanges?.length) return [];
  const updated = hasContentEdit ? editContentObjects(scene, edit) : scene;

  const before = new Map(updated.objects.map(object => [object.objectId, object]));
  const transforms = (edit.changes ?? []).map(({ objectId, ...fields }) => {
    if (before.get(objectId)?.canvas || !before.get(objectId)?.transform || Object.keys(fields).some(k => !['position', 'rotation', 'scale'].includes(k)))
      throw new Error('Unknown or unsupported Web transform.');
    const { position, rotation, scale } = fields;
    return { objectId, ...(position && { position }), ...(rotation && { rotation }), ...(scale && { scale }) };
  });
  const appearance = (edit.webChanges ?? []).map(({ content: _content, ...fields }) => fields);
  const patches: WebObjectOverride[] = [...transforms, ...appearance];
  project.webScene = applyWebOverrides(updated, patches);
  if (project.webOverrides) {
    const overrides = new Map(project.webOverrides.map(patch => [patch.objectId, patch]));
    for (const patch of patches) {
      if (before.get(patch.objectId)?.content) continue;
      const previous = overrides.get(patch.objectId);
      const next: WebObjectOverride = { ...previous, ...patch };
      if (patch.canvas) next.canvas = { ...previous?.canvas, ...patch.canvas };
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
      return moved.has(track.id) && from && to && !from.canvas && !to.canvas ? reanchorTrajectory(track, from, to) : track;
    });
    project.cinematography = { ...sequence, objects: tracks };
  }
  return [...new Set([...(edit.addWebObjects ?? []).map(object => object.objectId), ...patches.map(patch => patch.objectId)])];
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
    if (instances[index].objectId || instances[index].parentId || instances[index].areaId || instances[index].frontDirection)
      throw new Error('Declare the Web object ID, parent and front in its source binding.');
    const { position, rotation, scale } = instances[index];
    return { objectId, position, rotation: rotation ?? object.rotation, scale: scale ?? object.scale };
  });
  return applyWebEdit(project, { changes });
}
