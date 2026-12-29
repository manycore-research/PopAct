import { chairModelParts } from '../shared/beach-chair';
import { sceneObjects, type StudioProject, type Vector3 } from '../shared/project';
import { StudioError } from './workspace-edit';

// A library model has its own origin and contains only the selected object's geometry.
export function selectionAsset(project: StudioProject, objectId: string) {
  const object = sceneObjects(project).find(item => item.objectId === objectId);
  if (!object) throw new StudioError('unknown_object', 'The selected model is unavailable.');
  if ('transform' in object) throw new StudioError('invalid_input', 'Use the bound Web asset for this object.');
  if ('resourceId' in object) return { resourceId: object.resourceId };

  const local = { position: [0, 0, 0] as Vector3, rotation: [0, 0, 0] as Vector3 };
  const scene: StudioProject = { schemaVersion: 1, projectId: project.projectId, revision: project.revision,
    name: object.name, boxes: [] };
  if ('size' in object) scene.boxes = [{ ...object, ...local }];
  else {
    const parts = 'parts' in object ? object.parts : chairModelParts();
    scene.modeling = { hour: 12, cloudCoverage: 0, objects: [{ ...local, objectId, name: object.name, scale: object.scale, parts }] };
  }
  return { scene };
}
