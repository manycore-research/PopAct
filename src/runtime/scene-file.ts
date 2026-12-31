// Persistent data blocks. The editor and MCP consume a StudioProject projection;
// only this boundary translates file coordinates, links and scoped editor IDs.
import { z } from 'zod';
import { migrateShotGaze } from '../shared/cinematography';
import type { IslandScene, StudioProject } from '../shared/project';
import type { ModelGeometry, ModelObject, ModelPart, ModelScene } from '../shared/modeling';
import type { ShootingCamera } from '../shared/cinematography';
import { camera, cameraTransform, cameraViewFromTransform, dimensions, geometry, localId, poseKeys, ref, shot, track, vector } from './scene-coordinates';
import type { Block, Scene, SceneFile, Surface, Table } from '../shared/scene-file';
import { webProjectState } from '../shared/web-scene';
import { addedWebObjects, withAddedWebObjects, applyWebOverrides, readWebDeclaration, recoverWebOverrides } from './web-scene-state';

function table<T>(): Table<T> { return Object.create(null); }

function lookup<T>(blocks: Table<T>, id: string): T {
  if (typeof id !== 'string' || !Object.hasOwn(blocks, id)) throw new Error('Unknown scene block: ' + id);
  return blocks[id];
}

function environment(project: StudioProject): Scene['environment'] {
  if (project.modeling) {
    const { objects, ...settings } = project.modeling;
    return { kind: 'modeling', ...settings };
  }
  if (project.island) {
    const { objects, ...settings } = project.island;
    return { kind: 'island', ...settings };
  }
  return { kind: 'boxes' };
}

function materialKey(color: string, surface?: ModelPart['material']) {
  if (!surface) return color;
  const base = [color, surface.roughness, surface.metalness, surface.wear ?? '',
    surface.opacity ?? '', surface.anisotropy ? JSON.stringify(surface.anisotropy) : ''].join('/');
  return surface.emission ? [base, surface.emission.color, surface.emission.intensity].join('/') : base;
}

function surface(file: Pick<SceneFile, 'materials' | 'meshes'>, g: ModelGeometry, owner: string, color: string, finish?: ModelPart['material']): Surface {
  const material = materialKey(color, finish);
  file.materials[material] ??= { baseColor: color, ...(finish && { surface: finish }) };
  if (g.kind === 'primitive') {
    file.meshes[g.form] ??= { kind: 'primitive', form: g.form };
    return { data: g.form, material, scale: dimensions(g.size) };
  }
  file.meshes[owner] = geometry(g, 'save');
  return { data: owner, material };
}

type ModelBlocks = Pick<SceneFile, 'objects' | 'meshes' | 'materials' | 'actions'>;

function saveHierarchy(object: { areaId?: string; parentId?: string; frontDirection?: import('../shared/project').Vector3 }) {
  return { ...(object.areaId && { areaId: object.areaId }), ...(object.parentId && { parentObject: ref('object', object.parentId) }),
    ...(object.frontDirection && { frontDirection: vector(object.frontDirection, 'save') }) };
}

function readHierarchy(block: Extract<Block, { type: 'MESH' | 'EMPTY' | 'INSTANCE' }>) {
  return { ...(block.areaId !== undefined && { areaId: block.areaId }), ...(block.parentObject && { parentId: localId(block.parentObject, 'object') }),
    ...(block.frontDirection && { frontDirection: vector(block.frontDirection, 'load') }) };
}

function modelBlocks(model: ModelObject): ModelBlocks {
  const file: ModelBlocks = { objects: table(), meshes: table(), materials: table(), actions: table() };
  const root = ref('object', model.objectId);
  const partId = (key: string) => ref('part', model.objectId, key);
  const actionId = (key: string) => ref('action', model.objectId, key);
  file.objects[root] = { type: 'EMPTY', ...saveHierarchy(model), name: model.name, location: vector(model.position, 'save'),
    rotation: vector(model.rotation, 'save'), ...(model.scale && { scale: dimensions(model.scale) }), role: model.role,
    characterBinding: model.characterBinding, staticPoses: model.staticPoses?.map(pose => ({ ...pose, parts: pose.parts.map(part =>
      ({ ...part, position: vector(part.position, 'save'), rotation: vector(part.rotation, 'save') })) })), parts: model.parts.map(p => partId(p.key)),
    particleField: model.particleField && { ...model.particleField, offset: vector(model.particleField.offset, 'save'), size: dimensions(model.particleField.size) },
    smokeEmitter: model.smokeEmitter && { offset: vector(model.smokeEmitter.offset, 'save'), wind: vector(model.smokeEmitter.wind, 'save') },
    actions: model.actions?.map(a => actionId(a.id)) };
  for (const part of model.parts) {
    const key = partId(part.key);
    file.objects[key] = { type: 'PART', name: part.key, parent: part.attachTo ? partId(part.attachTo) : root,
      anchor: part.attachTo ? 'tip' : 'origin', location: part.offset && vector(part.offset, 'save'),
      rotation: part.rotation && vector(part.rotation, 'save'), decal: part.decal, ...surface(file, part.geometry, key, part.color, part.material) };
  }
  for (const action of model.actions ?? []) {
    file.actions[actionId(action.id)] = { ...action, channels: action.channels.map(c => ({
      ...c, part: partId(c.part), keys: poseKeys(c.keys, 'save') })) };
  }
  return file;
}

export function encodeScene(project: StudioProject, cache?: WeakMap<ModelObject, ModelBlocks>): SceneFile {
  const { schemaVersion, projectId, name, revision, boxes, modeling, island, areas, fileExtensions, cinematography, webScene, webOverrides, ...extensions } = project;
  const overrides = webOverrides ?? (webScene && extensions.webSource && recoverWebOverrides(webScene, extensions.webSource));
  const additions = webScene && addedWebObjects(webScene);
  const web = webScene && (overrides ? {
    webState: { sourceHash: webScene.sourceHash, ...(additions?.length && { additions }), ...(overrides.length > 0 && { overrides }) }
  } : { webScene });
  const scene: Scene = { collection: 'root', environment: environment(project), ...(areas && { areas }) };
  const members: string[] = [];
  const file: SceneFile = {
    schemaVersion: 2, projectId, name, revision, activeScene: 'main', scenes: { main: scene },
    collections: { root: { objects: members } }, objects: table(), meshes: table(), materials: table(),
    cameras: table(), actions: table(), ...(web || fileExtensions || Object.keys(extensions).length > 0 ? { extensions: { ...fileExtensions, ...extensions, ...web } } : {})
  };
  function object(id: string, block: Block) {
    if (Object.hasOwn(file.objects, id)) throw new Error('Duplicate scene block: ' + id);
    file.objects[id] = block;
    members.push(id);
  }
  for (const box of boxes) {
    if (!box.objectId) throw new Error('Missing box ID: ' + box.name);
    const id = ref('object', box.objectId);
    object(id, { type: 'MESH', ...saveHierarchy(box), name: box.name, ...(box.rotation && { rotation: vector(box.rotation, 'save') }), location: vector(box.position, 'save'),
      ...surface(file, { kind: 'primitive', form: 'box', size: box.size }, id, box.color) });
  }
  for (const model of modeling?.objects ?? []) {
    let blocks = cache?.get(model);
    if (!blocks) {
      blocks = modelBlocks(model);
      cache?.set(model, blocks);
    }
    for (const [id, block] of Object.entries(blocks.objects)) object(id, block);
    Object.assign(file.meshes, blocks.meshes);
    Object.assign(file.materials, blocks.materials);
    Object.assign(file.actions, blocks.actions);
  }
  for (const obj of island?.objects ?? []) {
    object(ref('object', obj.objectId), { type: 'INSTANCE', ...saveHierarchy(obj), name: obj.name, asset: obj.asset, ...(obj.scale && { scale: dimensions(obj.scale) }),
      location: vector(obj.position, 'save'), rotation: vector(obj.rotation, 'save') });
  }
  if (cinematography) {
    for (const c of cinematography.cameras) {
      const { id, view, ...settings } = camera(c, 'save');
      const { target, distance, yaw, pitch, up, ...lens } = view;
      file.cameras[id] = lens;
      object(id, { type: 'CAMERA', data: id, ...cameraTransform(c.view), orbit: { target, distance, yaw, pitch, up }, ...settings });
    }
    scene.timeline = { gazeVersion: 1, ...(cinematography.canvas && { canvas: cinematography.canvas }), ...(cinematography.objectOrder && { objectOrder: cinematography.objectOrder }), shots: cinematography.shots.map(s => shot(s, 'save')),
      tracks: cinematography.objects?.map(t => track(t, 'save')) };
  }
  return file;
}

// Model edits replace their record, and undo can restore a previous record. Cache
// immutable blocks and their JSON by identity without retaining closed projects.
export class ProjectEncoder {
  private models = new WeakMap<ModelObject, ModelBlocks>();
  private encoded = new WeakMap<object, string>();

  private blockTable(entries: Table<object>) {
    const fields: string[] = [];
    for (const [id, block] of Object.entries(entries)) {
      let json = this.encoded.get(block);
      if (json === undefined) {
        json = JSON.stringify(block);
        this.encoded.set(block, json);
      }
      fields.push(JSON.stringify(id) + ':' + json);
    }
    return '{' + fields.join(',') + '}';
  }

  encode(project: StudioProject, webSourceRef?: string) {
    const { objects, meshes, actions, ...header } = encodeScene(project, this.models);
    if (webSourceRef !== undefined && header.extensions) {
      delete header.extensions.webSource;
      header.extensions.webSourceRef = webSourceRef;
    }
    return JSON.stringify(header).slice(0, -1) + ',"objects":' + this.blockTable(objects)
      + ',"meshes":' + this.blockTable(meshes) + ',"actions":' + this.blockTable(actions) + '}';
  }
}

function readPart(file: SceneFile, id: string, owner: string): ModelPart {
  const p = lookup(file.objects, id);
  if (p.type !== 'PART' || localId(id, 'part', owner) !== p.name) throw new Error('Invalid part: ' + id);
  const parent = p.parent === ref('object', owner) ? undefined : localId(p.parent, 'part', owner);
  if (p.anchor !== (parent ? 'tip' : 'origin')) throw new Error('Invalid part anchor: ' + id);
  const material = lookup(file.materials, p.material);
  const mesh = lookup(file.meshes, p.data);
  const g = mesh.kind === 'primitive' ? { ...mesh, size: dimensions(p.scale) } : geometry(mesh, 'load');
  return { key: p.name, color: material.baseColor, geometry: g, ...(parent && { attachTo: parent }),
    ...(p.location && { offset: vector(p.location, 'load') }), ...(p.rotation && { rotation: vector(p.rotation, 'load') }),
    ...(p.decal && { decal: p.decal }), ...(material.surface && { material: material.surface }) };
}

// Validate the envelope before following references. The existing editor schemas
// validate the resolved geometry, camera sequence and action bindings on load.
const dictionary = z.custom<Record<string, unknown>>(v => typeof v === 'object' && v !== null && !Array.isArray(v));
const envelope = z.strictObject({
  schemaVersion: z.literal(2), projectId: z.string(), name: z.string(), revision: z.int().nonnegative(),
  activeScene: z.string(), scenes: dictionary, collections: dictionary, objects: dictionary,
  meshes: dictionary, materials: dictionary, cameras: dictionary, actions: dictionary,
  extensions: dictionary.optional()
});

export function decodeScene(value: unknown): StudioProject {
  const file = envelope.parse(value) as unknown as SceneFile;
  for (const reserved of ['boxes', 'island', 'modeling', 'cinematography', 'schemaVersion', 'projectId', 'name', 'revision', 'webOverrides']) {
    if (file.extensions && Object.hasOwn(file.extensions, reserved)) throw new Error('Reserved project extension: ' + reserved);
  }
  const scene = lookup(file.scenes, file.activeScene);
  const members = lookup(file.collections, scene.collection).objects;
  if (!Array.isArray(members)) throw new Error('Invalid collection members');
  const membership = new Set(members);
  if (membership.size !== members.length || members.length !== Object.keys(file.objects).length ||
    Object.keys(file.collections).length !== 1 || Object.keys(file.scenes).length !== 1)
    throw new Error('Invalid scene collection');
  const { kind, ...settings } = scene.environment;
  const { webState, areas, fileExtensions, ...extensions } = file.extensions ?? {};
  // Old v2 files permitted both keys as arbitrary extension data.
  const project: StudioProject = { ...extensions, schemaVersion: 1, projectId: file.projectId, revision: file.revision,
    name: file.name, boxes: [], ...(scene.areas !== undefined && { areas: scene.areas }) };
  if (areas !== undefined || fileExtensions !== undefined) {
    project.fileExtensions = { ...(areas !== undefined && { areas }), ...(fileExtensions !== undefined && { fileExtensions }) };
  }
  if (webState !== undefined) {
    if (project.webScene !== undefined || typeof project.webSource !== 'string') throw new Error('Invalid stored Web project.');
    const { sourceHash, additions = [], overrides = [] } = webProjectState.parse(webState);
    const { manifest } = readWebDeclaration(project.webSource);
    project.webScene = withAddedWebObjects(applyWebOverrides({ ...manifest, sourceHash }, overrides), additions);
    project.webOverrides = overrides;
  }
  if (kind === 'modeling') project.modeling = { ...settings, objects: [] } as ModelScene;
  else if (kind === 'island') project.island = { ...settings, objects: [] } as IslandScene;
  else if (kind !== 'boxes') throw new Error('Unknown scene environment');
  const usedParts = new Set<string>();
  const meshes = new Set<string>(), materials = new Set<string>(), lenses = new Set<string>(), actions = new Set<string>();
  const cameras: ShootingCamera[] = [];
  for (const id of members) {
    const obj = lookup(file.objects, id);
    if (obj.type === 'MESH' || obj.type === 'PART') {
      meshes.add(obj.data);
      materials.add(obj.material);
    }
    switch (obj.type) {
      case 'PART': break; // Reconstructed in the original model's ordered part list.
      case 'MESH': {
        const mesh = lookup(file.meshes, obj.data);
        if (kind !== 'boxes' || mesh.kind !== 'primitive' || mesh.form !== 'box') throw new Error('Invalid box: ' + id);
        project.boxes.push({ ...readHierarchy(obj), objectId: localId(id, 'object'), name: obj.name, position: vector(obj.location, 'load'),
          ...(obj.rotation && { rotation: vector(obj.rotation, 'load') }), size: dimensions(obj.scale), color: lookup(file.materials, obj.material).baseColor });
        break;
      }
      case 'EMPTY': {
        if (!project.modeling) throw new Error('Model outside modeled scene: ' + id);
        const owner = localId(id, 'object');
        const parts = obj.parts.map(key => {
          usedParts.add(key);
          return readPart(file, key, owner);
        });
        const modelActions = obj.actions?.map(key => {
          actions.add(key);
          const action = lookup(file.actions, key);
          if (action.id !== localId(key, 'action', owner)) throw new Error('Invalid action: ' + key);
          return { ...action, channels: action.channels.map(c => ({
            ...c, part: localId(c.part, 'part', owner), keys: poseKeys(c.keys, 'load') })) };
        });
        project.modeling.objects.push({ ...readHierarchy(obj), objectId: owner, name: obj.name, position: vector(obj.location, 'load'),
          ...(obj.characterBinding && { characterBinding: obj.characterBinding }),
          ...(obj.staticPoses && { staticPoses: obj.staticPoses.map(pose => ({ ...pose, parts: pose.parts.map(part =>
            ({ ...part, position: vector(part.position, 'load'), rotation: vector(part.rotation, 'load') })) })) }),
          ...(obj.particleField && { particleField: { ...obj.particleField, offset: vector(obj.particleField.offset, 'load'), size: dimensions(obj.particleField.size) } }),
          ...(obj.smokeEmitter && { smokeEmitter: { offset: vector(obj.smokeEmitter.offset, 'load'), wind: vector(obj.smokeEmitter.wind, 'load') } }),
          ...(obj.scale && { scale: dimensions(obj.scale) }), rotation: vector(obj.rotation, 'load'), parts, ...(obj.role !== undefined && { role: obj.role }), ...(modelActions && { actions: modelActions }) });
        break;
      }
      case 'INSTANCE':
        if (!project.island) throw new Error('Island asset outside island scene: ' + id);
        project.island.objects.push({ ...readHierarchy(obj), objectId: localId(id, 'object'), name: obj.name, asset: obj.asset, ...(obj.scale && { scale: dimensions(obj.scale) }),
          position: vector(obj.location, 'load'), rotation: vector(obj.rotation, 'load') });
        break;
      case 'CAMERA': {
        const { type, data, orbit, location, rotationQuaternion, ...rest } = obj;
        lenses.add(data);
        const restored = camera({ ...rest, id, view: { ...orbit, ...lookup(file.cameras, data) } }, 'load');
        restored.view = cameraViewFromTransform(restored.view, location, rotationQuaternion);
        cameras.push(restored);
        break;
      }
      default: throw new Error('Unknown scene object type: ' + id);
    }
  }
  if (members.some(id => file.objects[id].type === 'PART' && !usedParts.has(id))) throw new Error('Unlinked model part');
  if (meshes.size !== Object.keys(file.meshes).length || materials.size !== Object.keys(file.materials).length ||
      lenses.size !== Object.keys(file.cameras).length || actions.size !== Object.keys(file.actions).length)
    throw new Error('Unlinked scene data block');
  if (scene.timeline) {
    project.cinematography = { cameras, ...(scene.timeline.canvas && { canvas: scene.timeline.canvas }), ...(scene.timeline.objectOrder && { objectOrder: scene.timeline.objectOrder }), shots: scene.timeline.shots.map(s => {
      const decoded = shot(s, 'load');
      return scene.timeline?.gazeVersion ? decoded : migrateShotGaze(decoded, cameras.find(c => c.id === decoded.cameraId)?.view);
    }),
      ...(scene.timeline.tracks && { objects: scene.timeline.tracks.map(t => track(t, 'load')) }) };
  } else if (cameras.length) throw new Error('Camera sequence missing');
  return project;
}
