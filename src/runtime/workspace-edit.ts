import { areaError, hierarchyError, promoteAfterRemoval } from '../shared/object-hierarchy';
import { applyWebEdit, bindWebPlacements } from './web-scene-edit';
import { webBindingError } from '../shared/web-scene';
import { planCameraShots } from './template-camera';
import { canPaceCameraShot, paceCameraShot } from '../shared/camera-pacing';
import { aspectRatio, aspectSequence, defaultProjectAspect, inheritProjectAspect } from '../shared/shot-aspect';
import { movementTrack } from '../shared/skeletal-trajectory';
import { detachEditedTransitions } from '../shared/transition-edit';
import { cameraNameTaken, limitTimelineName } from '../shared/timeline-names';
import { sceneTargets } from '../shared/camera-targets';
import { connectNewOverheadShots } from '../shared/overhead-camera-transition';
import { reanchorTrajectory } from '../shared/character-trajectory';
import { validActionBindings } from '../shared/object-animation';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validateDecalPng } from './decal-image';
import { type IslandScene, type StudioProject, type DisplayedProject, isSpatialObject, sceneObjects, selectableObjects } from '../shared/project';
import { cinematography, type SceneEdit } from './edit';
import { modelContentError, partsSchema, type ModelScene } from '../shared/modeling';
import { storeProjectGlb } from './project-resources';
import { replaceGlbMaterial } from './glb-material';
import { assetInstance } from '../shared/project-assets';
import type { CameraBindings, Cinematography, FramingTemplate, Shot } from '../shared/cinematography';


export interface EditResult {
  projectId: string;
  revision: number;
  objectIds: string[];
  savedPath: string;
  motionImpact?: ReturnType<typeof import('./motion-impact').motionImpact>;
  cameraPlans?: Awaited<ReturnType<typeof planCameraShots>>['receipts'];
  reconciliation?: { requestId: string; fromRevision: number; ontoRevision: number };
}
export interface StoredProject extends StudioProject {
  editReceipts?: { requestId: string; hash: string; result: EditResult; generationTaskId?: string; localAssetId?: string }[];
}

export class StudioError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export function nextRevision(current: StudioProject) {
  const revision = current.revision + 1;
  if (!Number.isSafeInteger(revision)) throw new Error('Project revision limit reached');
  return revision;
}

function changesParticles(change: NonNullable<SceneEdit['changes']>[number]) {
  return change.particleField !== undefined || change.smokeEmitter !== undefined;
}

type HierarchyPatch = Pick<NonNullable<SceneEdit['changes']>[number], 'frontDirection' | 'parentId' | 'areaId'>;

function applyHierarchy(target: { areaId?: string; parentId?: string; frontDirection?: import('../shared/project').Vector3 }, patch: HierarchyPatch) {
  if (patch.areaId === null || patch.parentId && patch.areaId === undefined) delete target.areaId;
  else if (patch.areaId !== undefined) target.areaId = patch.areaId;
  if (patch.parentId === null) delete target.parentId;
  else if (patch.parentId !== undefined) target.parentId = patch.parentId;
  if (patch.frontDirection === null) delete target.frontDirection;
  else if (patch.frontDirection !== undefined) target.frontDirection = patch.frontDirection;
}

function promoteChildren(current: StudioProject, next: StudioProject, removed: Set<string>) {
  const promote = promoteAfterRemoval(sceneObjects(current), removed);
  if (next.modeling) next.modeling = { ...next.modeling, objects: next.modeling.objects.map(promote) };
  if (next.island) next.island = { ...next.island, objects: next.island.objects.map(promote) };
  next.boxes = next.boxes.map(promote);
  if (next.assetInstances) next.assetInstances = next.assetInstances.map(promote);
}

function editIsland(island: IslandScene, edit: SceneEdit) {
  if (edit.environment?.softboxes !== undefined || edit.environment?.ground !== undefined || edit.environment?.hazeDensity !== undefined ||
      edit.environment?.underwater !== undefined || edit.environment?.reflectionEnvironment !== undefined ||
      edit.environment?.pointLightFalloff !== undefined ||
      edit.renderer || edit.environment?.lighting || edit.addModels || edit.environment?.waterLevel !== undefined)
    throw new StudioError('invalid_input', 'Use an empty project for custom modeling.');
  const modified = new Set<string>();
  const objects = new Map(island.objects.map(object => [object.objectId, object]));
  for (const change of edit.changes ?? []) {
    const { objectId, position, rotation, scale, size, color, replaceParts, appendParts, removeParts, role, partDecal } = change;
    const object = objects.get(objectId);
    if (!object) throw new StudioError('unknown_object', 'Unknown object: ' + objectId);
    if (partDecal || role || size || color || replaceParts || appendParts || removeParts) throw new StudioError('invalid_input', 'Island assets support position and rotation.');
    applyHierarchy(object, change);
    if (position) object.position = position;
    if (rotation) object.rotation = rotation;
    if (scale) object.scale = scale;
    modified.add(objectId);
  }
  for (const asset of edit.addObjects ?? []) {
    const objectId = asset.objectId ?? randomUUID();
    island.objects.push({ ...asset, objectId });
    modified.add(objectId);
  }
  Object.assign(island, edit.environment);
  return [...modified];
}

type RemovedBindings = Map<string, { parts: Set<string>; actions: Set<string> }>;

function editModels(scene: ModelScene, edit: SceneEdit, removedBindings: RemovedBindings, stagedIds?: string[]) {
  if (edit.addObjects) throw new StudioError('invalid_input', 'Use addModels for modeled objects.');
  const indices = new Map(scene.objects.map((object, index) => [object.objectId, index]));
  const modified = new Set<string>();
  for (const change of edit.changes ?? []) {
    const index = indices.get(change.objectId);
    if (index === undefined) throw new StudioError('unknown_object', 'Unknown object: ' + change.objectId);
    const object = { ...scene.objects[index] };
    scene.objects[index] = object;
    applyHierarchy(object, change);
    if (change.characterBinding === null) delete object.characterBinding;
    else if (change.characterBinding) object.characterBinding = change.characterBinding;
    if (change.saveStaticPose) {
      const pose = change.saveStaticPose;
      const keys = new Set(pose.parts.map(part => part.key));
      if (keys.size !== pose.parts.length || object.parts.length !== keys.size || object.parts.some(part => !keys.has(part.key)))
        throw new StudioError('invalid_input', 'Pose parts must match the character.');
      const poses = (object.staticPoses ?? []).filter(item => item.name !== pose.name);
      if (poses.length >= 64) throw new StudioError('invalid_input', 'The pose library is full.');
      object.staticPoses = [...poses, pose];
    }
    if (change.applyStaticPose) {
      const pose = object.staticPoses?.find(item => item.name === change.applyStaticPose);
      if (!pose) throw new StudioError('invalid_input', 'Unknown static pose.');
      const transforms = new Map(pose.parts.map(part => [part.key, part]));
      object.parts = object.parts.map(part => {
        const transform = transforms.get(part.key);
        return transform ? { ...part, offset: transform.position, rotation: transform.rotation } : part;
      });
    }
    if (change.role) object.role = change.role;
    if (change.color || change.size) throw new StudioError('invalid_input', 'Edit the corresponding model part.');
    if (change.replaceParts || change.appendParts || change.removeParts) {
      let parts = object.parts;
      if (change.removeParts) {
        const removed = new Set(change.removeParts);
        const existing = new Set(parts.map(part => part.key));
        if (removed.size !== change.removeParts.length || change.removeParts.some(key => !existing.has(key)))
          throw new StudioError('invalid_input', 'Removal keys must match distinct parts on this object.');
        if (change.appendParts?.some(part => removed.has(part.key)) || change.replaceParts?.some(part => removed.has(part.key)))
          throw new StudioError('invalid_input', 'A part cannot be removed and written in the same change.');
        parts = parts.filter(part => !removed.has(part.key));
        const bindings = removedBindings.get(object.objectId) ?? { parts: new Set<string>(), actions: new Set<string>() };
        for (const key of removed) bindings.parts.add(key);
        if (object.staticPoses) object.staticPoses = object.staticPoses.map(pose =>
          ({ ...pose, parts: pose.parts.filter(part => !removed.has(part.key)) }));
        if (object.actions) object.actions = object.actions.flatMap(action => {
          const channels = action.channels.filter(channel => !removed.has(channel.part));
          if (channels.length) return [{ ...action, channels }];
          bindings.actions.add(action.id);
          return [];
        });
        removedBindings.set(object.objectId, bindings);
      }
      if (change.replaceParts) {
        const replacements = new Map(change.replaceParts.map(part => [part.key, part]));
        const existing = new Set(parts.map(part => part.key));
        if (replacements.size !== change.replaceParts.length || change.replaceParts.some(part => !existing.has(part.key)))
          throw new StudioError('invalid_input', 'Replacement keys must match distinct parts on this object.');
        parts = parts.map(part => replacements.get(part.key) ?? part);
      }
      object.parts = partsSchema.parse(parts.concat(change.appendParts ?? []));
    }
    if (change.partDecal) {
      const { partKey, decal } = change.partDecal;
      const part = object.parts.find(item => item.key === partKey);
      if (!part) throw new StudioError('invalid_input', 'Unknown decal target part.');
      const png = decal?.png ?? part.decal?.png;
      if (decal && !png) throw new StudioError('invalid_input', 'Supply a PNG for the first decal.');
      const updated = { ...part, decal: decal && png ? { ...decal, png } : undefined };
      object.parts = partsSchema.parse(object.parts.map(item => item === part ? updated : item));
    }
    if (changesParticles(change)) {
      for (const key of ['particleField', 'smokeEmitter'] as const) {
        if (change[key] === null) delete object[key];
      }
      if (change.particleField) object.particleField = change.particleField;
      if (change.smokeEmitter) object.smokeEmitter = change.smokeEmitter;
    }
    if (changesParticles(change) || change.removeParts) {
      const error = modelContentError(object);
      if (error) throw new StudioError('invalid_input', error);
    }
    if (change.position) object.position = change.position;
    if (change.rotation) object.rotation = change.rotation;
    if (change.scale) object.scale = change.scale;
    modified.add(object.objectId);
  }
  for (const [i, model] of (edit.addModels ?? []).entries()) {
    const objectId = stagedIds?.[i] ?? model.objectId ?? randomUUID();
    scene.objects.push({ ...model, objectId });
    modified.add(objectId);
  }
  const previousLights = scene.softboxes ?? [];
  Object.assign(scene, edit.environment);
  if (edit.environment?.softboxes) {
    const reserved = new Set(scene.softboxes!.map(light => light.objectId));
    // Older clients replace a rig without IDs. Match surviving names once in rig order.
    scene.softboxes = scene.softboxes!.map(light => {
      if (light.objectId) return light;
      const previous = previousLights.find(item => item.name === light.name && item.objectId && !reserved.has(item.objectId));
      const objectId = previous?.objectId ?? randomUUID();
      reserved.add(objectId);
      return { ...light, objectId };
    });
  }
  if (edit.renderer) scene.renderer = edit.renderer;
  return [...modified];
}

function editBoxes(project: StudioProject, edit: SceneEdit) {
  if (edit.renderer || edit.environment || edit.addObjects || edit.addModels)
    throw new StudioError('invalid_input', 'This operation requires a legacy island project.');
  const boxes = new Map(project.boxes.map(box => [box.objectId, box]));
  const modified = new Set<string>();
  for (const { objectId, replaceParts, appendParts, removeParts, role, partDecal, parentId, areaId, frontDirection, ...fields } of edit.changes ?? []) {
    if (partDecal || role || replaceParts || appendParts || removeParts || fields.scale) throw new StudioError('invalid_input', 'Use box dimensions to resize a box.');
    const box = boxes.get(objectId);
    if (!box) throw new StudioError('unknown_object', 'Unknown object: ' + objectId);
    applyHierarchy(box, { parentId, areaId, frontDirection });
    Object.assign(box, fields);
    modified.add(objectId);
  }
  return [...modified];
}

function removeBindings(sequence: Cinematography, removed: Set<string>, removedBindings: RemovedBindings): Cinematography {
  function clear<T extends CameraBindings & { framingTemplate?: FramingTemplate }>(source: T): T {
    const target = { ...source };
    if (target.follow && removed.has(target.follow.id)) delete target.follow;
    if (target.lookAt && removed.has(target.lookAt)) {
      if (target.gaze?.mode === 'local') delete target.gaze;
      delete target.lookAt;
      delete target.lookAtPart;
    } else if (target.lookAt) {
      const parts = removedBindings.get(target.lookAt)?.parts;
      if (target.lookAtPart && parts?.has(target.lookAtPart)) delete target.lookAtPart;
      const bones = target.framingTemplate?.boneNames;
      if (parts && bones?.some(key => parts.has(key))) {
        target.framingTemplate = { ...target.framingTemplate!, boneNames: bones.filter(key => !parts.has(key)) };
      }
    }
    return target;
  }
  return { ...sequence, ...(sequence.objectOrder && { objectOrder: sequence.objectOrder.filter(id => !removed.has(id)) }), cameras: sequence.cameras.map(clear),
    shots: sequence.shots.map(shot => ({ ...clear(shot), ...(shot.source && { source: clear(shot.source) }) })),
    ...(sequence.objects && { objects: sequence.objects.flatMap(track => {
      const bindings = removedBindings.get(track.id);
      if (removed.has(track.id) || (track.part && bindings?.parts.has(track.part))) return [];
      if (!track.clips || !bindings) return [track];
      return [{ ...track, clips: track.clips.filter(clip => !bindings.actions.has(clip.actionId)).map(clip =>
        clip.channels ? { ...clip, channels: clip.channels.filter(channel => !bindings.parts.has(channel.part)) } : clip) }];
    }) }) };
}

// Fixed stations also use hold. Their group and authored pose distinguish them from a motion template.
function templateMotion(shot?: Shot) {
  if (!shot || shot.transition) return;
  if (shot.motion === 'push') return shot.motion;
  if (shot.motion === 'hold' && (!shot.groupId || shot.path || shot.preserveComposition)) return shot.motion;
}

function validateShotTemplates(previous: Cinematography | undefined, shots: Shot[]) {
  const existing = new Map(previous?.shots.map(shot => [shot.id, shot]));
  for (const shot of shots) {
    const prior = existing.get(shot.id);
    const motion = templateMotion(shot);
    if ((motion && motion !== templateMotion(prior)) ||
        (shot.transition && !isDeepStrictEqual(shot.transition, prior?.transition)) ||
        (shot.framingTemplate && !prior?.framingTemplate)) {
      throw new StudioError('invalid_input', 'Create camera shots with keyframes. Motion and transition templates are available only in saved shots.');
    }
  }
}

function validateTimelineNames(previous: Cinematography | undefined, next: Cinematography) {
  const cameraNames = new Map(previous?.cameras.map(camera => [camera.id, camera.name]));
  const shotNames = new Map(previous?.shots.map(shot => [shot.id, shot.name]));
  for (const { id, name } of next.cameras) {
    if (name === cameraNames.get(id)) continue;
    if (cameraNameTaken(next.cameras, id, name))
      throw new StudioError('invalid_input', 'Camera names must be unique within a project.');
    if (cameraNames.has(id) && limitTimelineName(name) !== name)
      throw new StudioError('invalid_input', 'Camera names may contain at most 20 characters.');
  }
  for (const { id, name } of next.shots) {
    if (name && shotNames.has(id) && name !== shotNames.get(id) && limitTimelineName(name) !== name)
      throw new StudioError('invalid_input', 'Clip names may contain at most 20 characters.');
  }
}

function patchPositionKeys(current: StoredProject, changes: NonNullable<SceneEdit['objectKeyChanges']>) {
  if (!current.cinematography) throw new StudioError('invalid_input', 'Missing timeline.');
  const sequence = structuredClone(current.cinematography);
  const tracks = new Map(sequence.objects?.filter(t => !t.part).map(t => [t.id, t]));
  const seen = new Set<string>();
  for (const change of changes) {
    const { objectId, segmentId, timeMs, position, positionDelta } = change;
    const track = tracks.get(objectId);
    const keys = segmentId !== undefined ? track?.segments?.find(s => s.id === segmentId)?.keys
      : track?.segments?.length ? undefined : track?.keys;
    const key = keys?.find(k => k.time === timeMs);
    if (!key) throw new StudioError('invalid_input', 'Expected an existing root position key at the specified time and segment.');
    const identity = JSON.stringify([objectId, segmentId, timeMs]);
    if (seen.has(identity)) throw new StudioError('invalid_input', 'Duplicate position key change.');
    seen.add(identity);
    for (const [index, axis] of (['x', 'y', 'z'] as const).entries()) {
      const delta = positionDelta?.[axis];
      const value = delta === undefined ? position?.[axis] : key.position[index] + delta;
      if (value === undefined) continue;
      if (!Number.isFinite(value)) throw new StudioError('invalid_input', 'Position exceeds numeric range.');
      key.position[index] = value;
    }
  }
  return sequence;
}

export async function prepareWorkspaceEdit(
  current: StoredProject,
  edit: SceneEdit,
  savedPath: string,
  selectedObjectId: string | undefined,
  stagedIds: string[] | undefined,
  readLocalAsset?: (id: string) => Promise<Uint8Array>,
  selection: string[] = selectedObjectId ? [selectedObjectId] : [],
  selectedMaterial?: DisplayedProject['selectedMaterial']
) {
  const hash = createHash('sha256').update(JSON.stringify(edit)).digest('hex');
  const generationTaskId = edit.addAssetInstances?.generationTaskId;
  if (generationTaskId && (edit.areas || edit.addWebObjects || edit.webChanges || edit.addModels || edit.addObjects || edit.changes || edit.removeObjects || edit.removeAssetInstances ||
      edit.environment || edit.cinematography || edit.shotChanges || edit.objectKeyChanges || edit.renderer))
    throw new StudioError('invalid_input', 'Place a generated model in a separate scene edit.');
  const receipt = current.editReceipts?.find(item => item.requestId === edit.requestId);
  if (receipt) {
    if (receipt.hash !== hash) throw new StudioError('request_conflict', 'Request ID already used with different changes.');
    return { result: receipt.result };
  }
  if (generationTaskId && current.editReceipts?.some(item => item.generationTaskId === generationTaskId))
    throw new StudioError('request_conflict', 'This generation task already has a placement. Read its saved result.');
  // An unchanged additive intent can be rebuilt on the latest project. Hold
  // the workspace queue across the reread, both receipts and the disk write.
  // Edits depending on selection, layout or existing objects remain guarded.
  const independent = edit.recoverIndependentAdditions;
  if (independent && (!edit.addModels || Object.keys(edit).some(k =>
    !['projectId','requestId','expectedRevision','recoverIndependentAdditions','addModels'].includes(k))))
    throw new StudioError('invalid_input', 'Automatic reconciliation requires independent addModels alone.');
  if (independent && edit.expectedRevision < current.revision && edit.addModels?.some(model => model.parentId)) {
    const newIds = new Set(edit.addModels.map(model => model.objectId));
    if (edit.addModels.some(model => model.parentId && !newIds.has(model.parentId)))
      throw new StudioError('invalid_input', 'A batch referencing an existing parent requires its exact scene revision.');
  }
  const originalRequest = edit.requestId;
  const reconciliation = independent && edit.expectedRevision < current.revision
    ? { requestId: randomUUID(), fromRevision: edit.expectedRevision, ontoRevision: current.revision } : undefined;
  if (reconciliation) edit = { ...edit, requestId: reconciliation.requestId, expectedRevision: current.revision };
  if (edit.expectedRevision !== current.revision)
    throw new StudioError('revision_conflict', 'Current revision is ' + current.revision + '. Read the active scene again.');
  const decalPngs = new Set<string>();
  for (const model of edit.addModels ?? []) {
    for (const part of model.parts) if (part.decal) decalPngs.add(part.decal.png);
  }
  for (const change of edit.changes ?? []) {
    if (change.partDecal?.decal?.png) decalPngs.add(change.partDecal.decal.png);
    for (const part of [...(change.appendParts ?? []), ...(change.replaceParts ?? [])]) {
      if (part.decal) decalPngs.add(part.decal.png);
    }
  }
  try {
    for (const png of decalPngs) await validateDecalPng(png);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new StudioError('invalid_input', error.message);
  }
  const aspect = aspectRatio(current.projectAspect ?? defaultProjectAspect);
  if (edit.objectKeyChanges) {
    if (edit.cinematography || edit.shotChanges || edit.cameraPlans || edit.autoPaceShotIds) {
      throw new StudioError('invalid_input', 'Send object key changes separately from camera and sequence edits.');
    }
    edit = { ...edit, cinematography: patchPositionKeys(current, edit.objectKeyChanges) };
  } else if (edit.shotChanges) {
    const sequence = current.cinematography;
    if (edit.cinematography || !sequence) throw new StudioError('invalid_input', 'Shot changes require an existing timeline and cannot replace it.');
    const changes = new Map(edit.shotChanges.map(shot => [shot.id, shot]));
    if (changes.size !== edit.shotChanges.length) throw new StudioError('invalid_input', 'Duplicate shot change.');
    const shots = sequence.shots.map(shot => {
      const change = changes.get(shot.id);
      changes.delete(shot.id);
      return change ? { ...shot, ...change } : shot;
    });
    if (changes.size) throw new StudioError('unknown_shot', 'Unknown shot ID.');
    edit = { ...edit, cinematography: cinematography.parse(inheritProjectAspect({ ...sequence, shots }, aspect)) };
  } else if (edit.cinematography) {
    edit = { ...edit, cinematography: inheritProjectAspect(edit.cinematography, aspect) };
  }
  if (edit.cameraPlans && (!edit.cinematography || edit.shotChanges || edit.autoPaceShotIds))
    throw new StudioError('invalid_input', 'Submit camera plans with a full timeline and explicit shot timings.');
  if (edit.autoPaceShotIds) {
    const sequence = edit.cinematography;
    if (!sequence || edit.shotChanges)
      throw new StudioError('invalid_input', 'Automatic camera pacing requires a camera timeline with new shots.');
    const existing = new Set(current.cinematography?.shots.map(shot => shot.id));
    const ids = new Set(edit.autoPaceShotIds);
    const eligible = sequence.shots.filter(shot => ids.has(shot.id) && !existing.has(shot.id) && canPaceCameraShot(shot));
    if (eligible.length !== edit.autoPaceShotIds.length)
      throw new StudioError('invalid_input', 'Automatic pacing needs distinct, new keyframed shots with only station keys spanning 0 to 1.');
    edit = { ...edit, cinematography: { ...sequence, shots: sequence.shots.map(shot => ids.has(shot.id) ? paceCameraShot(shot) : shot) } };
  }
  if (edit.cinematography) {
    validateTimelineNames(current.cinematography, edit.cinematography);
    validateShotTemplates(current.cinematography, edit.cinematography.shots);
  }
  const next = { ...current };
  if (edit.areas) {
    if (current.webScene) throw new StudioError('invalid_input', 'Declare Web areas in the source manifest.');
    next.areas = edit.areas;
  }
  if (edit.projectAspect) {
    next.projectAspect = edit.projectAspect;
    if (current.cinematography) next.cinematography = aspectSequence(current.cinematography, aspectRatio(edit.projectAspect));
  }
  const expectedMaterial = edit.expectedSelectedMaterial;
  const materialChanged = expectedMaterial && (expectedMaterial.objectId !== selectedMaterial?.objectId || expectedMaterial.part !== selectedMaterial.part);
  if (materialChanged ||
      (edit.expectedSelectedObjectId && edit.expectedSelectedObjectId !== selectedObjectId) ||
      (edit.expectedSelectedObjectIds && !isDeepStrictEqual(edit.expectedSelectedObjectIds, selection)))
    throw new StudioError('selection_conflict', 'Selection changed. Read the active scene again.');
  if (!edit.areas && !edit.addWebObjects && !edit.webChanges && !edit.projectAspect && !edit.changes && !edit.environment && !edit.addObjects && !edit.addModels && !edit.renderer && !edit.cinematography && !edit.addAssetInstances && !edit.removeAssetInstances && !edit.removeObjects)
    throw new StudioError('invalid_input', 'Provide changes, addObjects or environment.');
  const removed = new Set([...(edit.removeAssetInstances ?? []), ...(edit.removeObjects ?? [])]);
  if (edit.removeObjects) {
    const available = new Set(selectableObjects(current).map(object => object.objectId));
    for (const id of edit.removeObjects)
      if (!available.has(id)) throw new StudioError('unknown_object', 'Unknown scene object: ' + id);
    if (next.modeling) next.modeling = { ...next.modeling,
      objects: next.modeling.objects.filter(object => !removed.has(object.objectId)),
      softboxes: next.modeling.softboxes?.filter(light => !light.objectId || !removed.has(light.objectId)) };
    if (next.island) next.island = { ...next.island, objects: next.island.objects.filter(object => !removed.has(object.objectId)) };
    next.boxes = next.boxes.filter(box => !box.objectId || !removed.has(box.objectId));
  }
  if (removed.size && !next.webScene) promoteChildren(current, next, removed);
  const instances = new Map(next.assetInstances?.map(instance => [instance.objectId, instance]));
  const changedInstances = new Set<string>();
  for (const id of edit.removeAssetInstances ?? []) {
    if (!instances.delete(id)) throw new StudioError('unknown_object', 'Unknown asset instance: ' + id);
    changedInstances.add(id);
  }
  for (const id of edit.removeObjects ?? []) if (instances.delete(id)) changedInstances.add(id);
  const regularChanges: NonNullable<SceneEdit['changes']> = [];
  for (const change of edit.changes ?? []) {
    const instance = instances.get(change.objectId);
    if ((change.characterBinding !== undefined || change.saveStaticPose || change.applyStaticPose) && (instance || !next.modeling))
      throw new StudioError('invalid_input', 'Character settings require a modeled object.');
    if (changesParticles(change) && (instance || !next.modeling))
      throw new StudioError('invalid_input', 'Particle effects require a modeled object.');
    if (!instance) {
      if (change.glbMaterial) throw new StudioError('invalid_input', 'Choose a part of a placed GLB.');
      regularChanges.push(change);
      continue;
    }
    if (change.partDecal || change.color || change.size || change.role || change.appendParts || change.replaceParts || change.removeParts) throw new StudioError('invalid_input', 'Use an instance transform or a GLB material edit for placed assets.');
    let resourceId = instance.resourceId;
    if (change.glbMaterial) {
      const resource = next.assetResources!.find(item => item.resourceId === resourceId)!;
      const replacement = await replaceGlbMaterial(savedPath, resource, change.glbMaterial);
      if (!replacement) throw new StudioError('invalid_input', 'Unknown GLB part or material.');
      resourceId = replacement.resourceId;
      if (!next.assetResources!.some(item => item.resourceId === resourceId))
        next.assetResources = [...next.assetResources!, replacement];
    }
    const updated = { ...instance, resourceId, position: change.position ?? instance.position,
      rotation: change.rotation ?? instance.rotation, scale: change.scale ?? instance.scale };
    applyHierarchy(updated, change);
    if (resourceId !== instance.resourceId) delete updated.cloudMaterials;
    instances.set(change.objectId, assetInstance.parse(updated));
    changedInstances.add(change.objectId);
  }
  edit.changes = regularChanges.length ? regularChanges : undefined;
  if ((edit.addModels || edit.environment) && !next.modeling && !next.island && next.boxes.length === 0)
    next.modeling = { hour: 12, cloudCoverage: 0.2, objects: [] };
  if (edit.cinematography) next.cinematography = current.cinematography
    ? detachEditedTransitions(current.cinematography, edit.cinematography, sceneTargets(current)) : edit.cinematography;
  const removedBindings: RemovedBindings = new Map();
  let modified: string[];
  try { modified = applyWebEdit(next, edit); }
  catch (error) {
    throw new StudioError('invalid_input', error instanceof Error ? error.message : 'Invalid Web edit.');
  }
  if (next.webScene) edit.changes = undefined;
  if (edit.changes || edit.environment || edit.addObjects || edit.addModels || edit.renderer) {
    if (next.modeling) {
      next.modeling = { ...next.modeling, objects: [...next.modeling.objects] };
      modified = editModels(next.modeling, edit, removedBindings, stagedIds);
      if (!edit.expectedSelectedObjectIds && edit.changes && !edit.cinematography && current.modeling && next.cinematography?.objects) {
        const before = new Map(current.modeling.objects.map(model => [model.objectId, model]));
        const after = new Map(next.modeling.objects.map(model => [model.objectId, model]));
        const objects = next.cinematography.objects.map(track => {
          const old = before.get(track.id), model = after.get(track.id);
          return old && model && !track.part && (track.segments?.length || track.pendingPositionKeys?.length || (track.keys.length && (track.pathMode || model.actions?.length)))
            ? reanchorTrajectory(track, old, model) : track;
        });
        next.cinematography = { ...next.cinematography, objects };
      }
    } else if (next.island) {
      next.island = structuredClone(next.island);
      modified = editIsland(next.island, edit);
    } else {
      next.boxes = structuredClone(next.boxes);
      modified = editBoxes(next, edit);
    }
  }
  if ((removed.size || removedBindings.size) && next.cinematography)
    next.cinematography = removeBindings(next.cinematography, removed, removedBindings);
  if (edit.addAssetInstances && next.webScene) {
    if (!readLocalAsset) throw new StudioError('unavailable', 'The local asset library is unavailable.');
    const bytes = await readLocalAsset(edit.addAssetInstances.localAssetId);
    try {
      modified.push(...bindWebPlacements(next, edit.addAssetInstances, bytes));
    } catch (error) {
      throw new StudioError('invalid_input', error instanceof Error ? error.message : 'Invalid Web placement.');
    }
  } else if (edit.addAssetInstances) {
    if (edit.addAssetInstances.webObjectIds) throw new StudioError('invalid_input', 'Expected a Web project.');
    const { localAssetId, instances: placements } = edit.addAssetInstances;
    if (!readLocalAsset) throw new StudioError('unavailable', 'The local asset library is unavailable.');
    const resource = await storeProjectGlb(savedPath, await readLocalAsset(localAssetId));
    if (!next.assetResources?.some(existing => existing.resourceId === resource.resourceId))
      next.assetResources = [...(next.assetResources ?? []), resource];
    for (const placement of placements) {
      const objectId = placement.objectId ?? randomUUID();
      if (instances.has(objectId)) throw new StudioError('invalid_input', 'Duplicate object ID: ' + objectId);
      instances.set(objectId, { ...placement, localAssetId, objectId, resourceId: resource.resourceId });
      changedInstances.add(objectId);
    }
  }
  if (changedInstances.size) {
    next.assetInstances = [...instances.values()];
    const used = new Set(next.assetInstances.map(instance => instance.resourceId));
    next.assetResources = next.assetResources?.filter(resource => used.has(resource.resourceId));
    modified.push(...changedInstances);
  }
  // Web shot patches expand into cinematography above while retaining the saved object tracks.
  const replacesObjectTracks = edit.cinematography && !(next.webScene && edit.shotChanges);
  if (edit.expectedSelectedObjectIds && !replacesObjectTracks && next.cinematography?.objects) {
    const before = new Map(sceneObjects(current).map(object => [object.objectId, object]));
    const after = new Map(sceneObjects(next).map(object => [object.objectId, object]));
    const moved = new Set(modified);
    const objects = next.cinematography.objects.map(track => {
      if (track.part || !moved.has(track.id)) return track;
      const source = before.get(track.id), target = after.get(track.id);
      if (!source || !target || !isSpatialObject(source) || !isSpatialObject(target)) return track;
      return reanchorTrajectory(track, { position: source.position, rotation: source.rotation ?? [0, 0, 0] },
        { position: target.position, rotation: target.rotation ?? [0, 0, 0] });
    });
    next.cinematography = { ...next.cinematography, objects };
  }
  if (removed.size && next.modeling?.softboxes) {
    next.modeling = { ...next.modeling, softboxes: next.modeling.softboxes
      .filter(box => box.type !== 'mesh' || !box.meshBinding || !removed.has(box.meshBinding.objectId))
      .map(box => ({
        ...box, follow: box.follow && removed.has(box.follow.id) ? undefined : box.follow,
        lookAt: box.lookAt && removed.has(box.lookAt) ? undefined : box.lookAt
      })) };
  }
  if (edit.environment?.softboxes) {
    const targets = new Set(sceneObjects(next).map(object => object.objectId));
    const emitters = new Set<string>();
    for (const box of next.modeling?.softboxes ?? []) {
      if (box.type === 'mesh') {
        const owner = box.meshBinding?.objectId;
        if (!owner || !targets.has(owner)) throw new StudioError('unknown_object', 'Choose a model for the mesh light.');
        if (emitters.has(owner)) throw new StudioError('invalid_input', 'A payload can bind one mesh light.');
        emitters.add(owner);
      }
      if ((box.follow && !targets.has(box.follow.id)) || (box.lookAt && !targets.has(box.lookAt)))
        throw new StudioError('unknown_object', 'Choose a scene object as the light target.');
    }
    const ids = selectableObjects(next).map(obj => obj.objectId);
    if (new Set(ids).size !== ids.length) throw new StudioError('invalid_input', 'Light and scene object IDs must be unique.');
  }
  if (!next.webScene) {
    const ids = new Set<string>();
    for (const { objectId } of selectableObjects(next)) {
      if (!objectId) continue;
      if (ids.has(objectId)) throw new StudioError('invalid_input', 'Duplicate object ID: ' + objectId);
      ids.add(objectId);
    }
    const objects = sceneObjects(next);
    const error = hierarchyError(objects) ?? areaError(objects, next.areas);
    if (error) throw new StudioError('invalid_input', error);
  }
  let cameraPlans: EditResult['cameraPlans'];
  if (edit.cameraPlans) {
    if (next.webScene?.cameraSpace === '2d') throw new StudioError('invalid_input', 'Use canvas camera keys in a 2D scene.');
    try {
      const planned = await planCameraShots(next, edit.cameraPlans, savedPath, aspectRatio(next.projectAspect ?? defaultProjectAspect));
      next.cinematography = cinematography.parse(planned.sequence);
      cameraPlans = planned.receipts;
    } catch (error) {
      throw new StudioError('invalid_input', error instanceof Error ? error.message : String(error));
    }
  }
  if (edit.cinematography && !edit.shotChanges && !edit.objectKeyChanges) {
    next.cinematography = connectNewOverheadShots(next, current.cinematography,
      aspectRatio(next.projectAspect ?? defaultProjectAspect));
  }
  const bindingError = webBindingError(next);
  if (bindingError) throw new StudioError('invalid_input', bindingError);
  const sceneChanged = !isDeepStrictEqual(current, next);
  if (!validActionBindings(next))
    throw new StudioError('invalid_input', 'The action clip must reference an action on its character.');
  if (edit.cinematography?.objects) {
    for (const track of edit.cinematography.objects) {
      const model = next.modeling?.objects.find(m => m.objectId === track.id);
      try { movementTrack(track, model, true); }
      catch (error) {
        if (!(error instanceof RangeError)) throw error;
        throw new StudioError('invalid_input', error.message);
      }
    }
  }
  const revision = nextRevision(current);
  next.revision = revision;
  const result: EditResult = { projectId: edit.projectId, revision, savedPath, ...(cameraPlans && { cameraPlans }),
    objectIds: [...new Set([...modified, ...removed])], ...(reconciliation && { reconciliation }) };
  next.editReceipts = [...(current.editReceipts ?? []),
    ...(reconciliation ? [{ requestId: edit.requestId, hash: createHash('sha256').update(JSON.stringify(edit)).digest('hex'), result }] : []),
    { requestId: originalRequest, hash, result,
    ...(generationTaskId && { generationTaskId, localAssetId: edit.addAssetInstances!.localAssetId }) }];
  const objects = (next.modeling ?? next.island)?.objects;
  let objectEdit: DisplayedProject['objectEdit'];
  // Part tracks can switch a model between batched and articulated geometry.
  if (objects && !edit.projectAspect && !edit.cinematography && !removed.size && !changedInstances.size) {
    const ids = new Set(modified);
    const indices: number[] = [];
    if (ids.size) objects.forEach((object, index) => { if (ids.has(object.objectId)) indices.push(index); });
    objectEdit = { baseRevision: current.revision, indices,
      transformsOnly: !edit.addModels && !edit.addObjects && !edit.changes?.some(change => changesParticles(change) || change.applyStaticPose || change.partDecal || change.replaceParts || change.appendParts || change.removeParts || change.role) };
  }
  return { next, result, sceneChanged, objectEdit };
}
