import type { TargetLookup } from '../../shared/camera-targets';
import type { ModelObject } from '../../shared/modeling';
import type { selectableObjects, StudioProject } from '../../shared/project';
import { lightPreset, type Softbox } from '../../shared/softbox-motion';
import { changeStoredAsset } from './asset-storage';
import { storeLibraryModel } from './model-library';

export type SelectedSceneObject = ReturnType<typeof selectableObjects>[number];

async function storePreset(format: 'Light' | 'Studio', preset: Softbox | Omit<ModelObject, 'objectId'>) {
  const file = new File([JSON.stringify(preset, null, 2)], preset.name + '.json', { type: 'application/json' });
  const id = crypto.randomUUID();
  const asset = { id, name: preset.name, format, source: 'scene', color: format === 'Light' ? 'sand' : 'blue',
    savedAt: new Date().toISOString(), description: file.name } as const;
  await changeStoredAsset(id, { asset, file, repair: false });
}

export async function saveSelectionAsset(project: Pick<StudioProject, 'projectId' | 'revision'>,
  object: SelectedSceneObject, time: number, targets: TargetLookup) {
  if ('target' in object) return storePreset('Light', lightPreset(object, time, targets));
  // These Studio definitions carry behavior that a static mesh cannot reproduce.
  if ('parts' in object && (object.actions?.length || object.characterBinding || object.staticPoses?.length ||
      object.particleField || object.smokeEmitter)) {
    const { objectId, ...definition } = object;
    return storePreset('Studio', definition);
  }
  if (!object.objectId) throw new Error('Missing scene object ID');
  const bytes = await window.studio.readModelAsset({ projectId: project.projectId, revision: project.revision, objectId: object.objectId });
  await storeLibraryModel(crypto.randomUUID(), object.name, bytes, { source: 'scene' });
}
