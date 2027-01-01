import { shotNotesSchema } from '../shared/shot-notes';
import { createHash } from 'node:crypto';
import { webAssets } from './web-resources';
import { webScene, webBindingError } from '../shared/web-scene';
import { aspectRatio, aspectSequence, inheritProjectAspect, legacyProjectAspect, projectAspectPresets } from '../shared/shot-aspect';
import { migrateShotGaze } from '../shared/cinematography';
import { validActionBindings } from '../shared/object-animation';
import { decodeScene } from './scene-file';
import { recoverWebOverrides } from './web-scene-state';
import { readFile } from 'node:fs/promises';
import { readProjectWebSource } from './project-resources';
import type { SceneBox, StudioProject, Vector3 } from '../shared/project';

import { modeledScene } from '../shared/modeling';
import { cameraView, cinematography, islandScene } from './edit';
import { z } from 'zod';
import { assetInstance, projectResource } from '../shared/project-assets';
import { areaError, hierarchyError, objectHierarchyFields, sceneAreas } from '../shared/object-hierarchy';
import { sceneObjects, selectableObjects } from '../shared/project';

function isVector(value: unknown): value is Vector3 {
  return Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
}

const boxMetadata = z.object(objectHierarchyFields);

function isBox(value: unknown): value is SceneBox {
  if (typeof value !== 'object' || value === null) return false;
  const box = value as Partial<SceneBox>;
  return (box.objectId === undefined || (typeof box.objectId === 'string' && box.objectId.length > 0))
    && boxMetadata.safeParse(box).success
    && typeof box.name === 'string' && isVector(box.position) && isVector(box.size)
    && (box.rotation === undefined || isVector(box.rotation))
    && box.size.every(n => n > 0) && typeof box.color === 'string' && /^#[\da-f]{6}$/i.test(box.color);
}

export async function loadProject(filename: string, onLegacy?: () => void): Promise<StudioProject> {
  const stored = JSON.parse(await readFile(filename, 'utf8'));
  if (stored?.schemaVersion === 2 && stored.extensions?.webSourceRef !== undefined) {
    const { webSourceRef, webSource, ...extensions } = stored.extensions;
    const sourceHash = extensions.webState?.sourceHash ?? extensions.webScene?.sourceHash;
    if (typeof webSourceRef !== 'string' || webSourceRef !== sourceHash || webSource !== undefined)
      throw new Error('Invalid Web source reference.');
    stored.extensions = { ...extensions, webSource: await readProjectWebSource(filename, webSourceRef) };
  }
  return parseStoredProject(stored, filename, onLegacy);
}

export function parseProject(contents: string, filename: string, onLegacy?: () => void): StudioProject {
  const stored = JSON.parse(contents);
  return parseStoredProject(stored, filename, onLegacy);
}

function parseStoredProject(stored: ReturnType<typeof JSON.parse>, filename: string, onLegacy?: () => void): StudioProject {
  if (stored?.schemaVersion === 2 && stored.extensions?.webSourceRef !== undefined)
    throw new Error('Missing local Web source.');
  const project = stored?.schemaVersion === 2 ? decodeScene(stored) : stored;
  // Both historical renderers used the same persisted geometry and orbit coordinates.
  if (project?.modeling?.renderer === 'three') project.modeling.renderer = 'playcanvas';
  // Early outdoor projects stored a backdrop name. Preserve their surface settings
  // and authored models when moving to scene-specific environment geometry.
  const model = project?.modeling;
  if (model && ['valley', 'city', 'sky', 'ocean'].includes(model.surroundings)) {
    if (model.surroundings === 'ocean') model.waterLevel ??= 0;
    else {
      delete model.waterLevel;
      if (model.surroundings !== 'sky' && model.ground === undefined)
        model.ground = { level: model.groundLevel ?? 0, color: model.surroundings === 'city' ? '#50545a' : '#728457' };
    }
    delete model.groundLevel;
    delete model.surroundings;
  }
  if (project?.schemaVersion !== 1 || typeof project.projectId !== 'string'
    || !/^[a-zA-Z0-9_-]+$/.test(project.projectId) || typeof project.name !== 'string'
    || !Number.isSafeInteger(project.revision) || project.revision < 0
    || (project.projectAspect !== undefined && !projectAspectPresets.includes(project.projectAspect))
    || (project.assetResources !== undefined && !z.array(projectResource).safeParse(project.assetResources).success)
    || (project.assetInstances !== undefined && !z.array(assetInstance).safeParse(project.assetInstances).success)
    || (project.areas !== undefined && !sceneAreas.safeParse(project.areas).success)
    || (project.savedViews !== undefined && !z.array(cameraView).safeParse(project.savedViews).success)
    || (project.shotNotes !== undefined && !shotNotesSchema.safeParse(project.shotNotes).success)
    || (project.cinematography !== undefined && !cinematography.safeParse(project.cinematography).success)
    || (project.modeling !== undefined && (!modeledScene.safeParse(project.modeling).success || project.island !== undefined || project.boxes?.length !== 0))
    || (project.island !== undefined && (!islandScene.safeParse(project.island).success || project.boxes?.length !== 0))
    || !Array.isArray(project.boxes) || !project.boxes.every(isBox)) {
    throw new Error('Unsupported project format: ' + filename);
  }
  const scene: StudioProject = project;
  if (stored.schemaVersion === 1) {
    delete scene.webOverrides;
    if (Object.hasOwn(stored, 'fileExtensions')) scene.fileExtensions = { fileExtensions: stored.fileExtensions };
  }
  if (scene.webScene !== undefined || scene.webSource !== undefined) {
    scene.webScene = webScene.parse(scene.webScene);
    if (!scene.webSource || typeof scene.webSource !== 'string' ||
        createHash('sha256').update(scene.webSource).digest('hex') !== scene.webScene.sourceHash)
      throw new Error('Invalid Web project source.');
    webAssets(scene);
    scene.webOverrides ??= recoverWebOverrides(scene.webScene, scene.webSource);
  }
  const bindingError = webBindingError(scene);
  if (bindingError) throw new Error(bindingError);
  const resources = new Set(scene.assetResources?.map(resource => resource.resourceId));
  if (resources.size !== (scene.assetResources?.length ?? 0) ||
      scene.assetInstances?.some(instance => !resources.has(instance.resourceId)))
    throw new Error('Invalid project asset reference: ' + filename);
  const objects = selectableObjects(scene);
  const invalidHierarchy = !scene.webScene && (hierarchyError(sceneObjects(scene)) ?? areaError(sceneObjects(scene), scene.areas));
  if (invalidHierarchy) throw new Error(invalidHierarchy);
  const ids = new Set<string>();
  for (const { objectId } of objects) {
    if (!objectId) continue; // Legacy boxes receive IDs when first opened.
    if (ids.has(objectId)) throw new Error('Duplicate object ID: ' + objectId);
    ids.add(objectId);
  }
  if (stored.schemaVersion === 1 && scene.cinematography) {
    const { cameras, shots } = scene.cinematography;
    scene.cinematography.shots = shots.map(shot => migrateShotGaze(shot, cameras.find(c => c.id === shot.cameraId)?.view));
  }
  const preset = scene.projectAspect ?? legacyProjectAspect(scene.cinematography);
  if (scene.cinematography) {
    const applyAspect = scene.projectAspect === undefined ? aspectSequence : inheritProjectAspect;
    scene.cinematography = applyAspect(scene.cinematography, aspectRatio(preset));
  }
  scene.projectAspect = preset;
  if (!validActionBindings(project)) throw new Error('Invalid character action binding: ' + filename);
  if (stored.schemaVersion === 1) onLegacy?.();
  return project;
}
