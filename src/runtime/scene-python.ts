import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { cadPanelRecipe, type CadPanelRecipe } from '../shared/cad-panel';
import { point3, type ModelPart, newModel } from '../shared/modeling';
import { isSpatialObject, sceneObjects, type Vector3 } from '../shared/project';
import { vector } from './scene-coordinates';
import { buildCadPanel } from './cad-panel';
import { cadPublish, cadPython, type CadPlan } from './cad-script';
import { buildCadParts } from './cad-script-worker';
import type { Workspace } from './workspace';
import { StudioError } from './workspace-edit';

export const scenePython = z.strictObject({
  code: z.string().min(1).max(64 * 1024), runtime: z.literal('python').optional(),
  projectId: z.string().optional(), expectedRevision: z.number().int().nonnegative().optional(),
  requestId: z.string().min(1).max(128).optional()
});

const part = z.strictObject({
  kind: z.enum(['box', 'sphere', 'cylinder']), size: point3, position: point3.optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional()
});
const batch = z.array(z.strictObject({
  resourceKey: z.string().min(1).max(128), name: z.string().min(1).max(100),
  category: z.enum(['scene', 'prop']).optional(), position: point3, parts: z.array(part).min(1).max(128)
})).min(1).max(32);

// This module exists only inside the interpreter. Its host calls read a snapshot
// and stage scene edits in memory until the entire script has succeeded.
const bridge = `from studio_bridge import query, create, create_models, add_panel, move_panel_hole, publish_cad
import json
${cadPython}

class KeySpace:
    def __init__(self):
        self.used = set()

    def new(self, prefix):
        key = prefix
        index = 1
        while key in self.used:
            index += 1
            key = f"{prefix}_{index}"
        self.used.add(key)
        return key

class Scene:
    def cad(self, units="mm"):
        return Cad(units)

    def scene_query(self, view="objects"):
        return query(view)

    def scene_create_batch(self, objects, expectedRevision=None):
        return create(json.dumps(objects), expectedRevision)

    def scene_create_models(self, models, expected_revision=None):
        return create_models(json.dumps(models), expected_revision)

    def create_cad_panel(self, resource_key, name, position, recipe):
        return add_panel(json.dumps(dict(resourceKey=resource_key, name=name, position=position, recipe=recipe)))

    def move_cad_panel_hole(self, object_id, x, y=None):
        return move_panel_hole(object_id, x, y)

tools = Scene()
`;

const authoredModels = z.array(newModel.safeExtend({ resourceKey: z.string().min(1).max(128) })
  .refine(model => model.parts.length <= 128, 'Maximum 128 parts per model.')).min(1).max(32);

const panelRequest = z.strictObject({
  resourceKey: z.string().min(1).max(128),
  name: z.string().min(1).max(100),
  position: point3,
  recipe: cadPanelRecipe
});

function yUp(position: Vector3): Vector3 { return vector(position, 'load'); }

const running = new WeakSet<Workspace>();

export async function runScenePython(workspace: Workspace, input: z.infer<typeof scenePython>, buildId?: string) {
  if (running.has(workspace)) throw new Error('A scene script is already running.');
  running.add(workspace);
  try { return await execute(workspace, input, buildId); }
  finally { running.delete(workspace); }
}

async function execute(workspace: Workspace, input: z.infer<typeof scenePython>, buildId?: string) {
  const current = input.projectId && buildId ? await workspace.buildScene(input.projectId, buildId) : await workspace.active();
  if (!current || (input.projectId && current.projectId !== input.projectId)) throw new Error('Open the target PopAct project.');
  if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision) throw new Error('Scene revision changed.');
  const models: z.infer<typeof newModel>[] = [];
  const ids = new Map<string, string>();
  const initial = sceneObjects(current).filter(isSpatialObject).map(object => ({ objectId: object.objectId, name: object.name,
    position: vector(object.position, 'save') }));
  const staged: typeof initial = [];
  const panels: { model: z.infer<typeof newModel>; recipe: CadPanelRecipe }[] = [];
  const movedHoles = new Map<string, { part: ModelPart; recipe: CadPanelRecipe }>();
  type CadDestination = { mode: 'create'; model: z.infer<typeof newModel>; partKey: string; color: string } |
    { mode: 'replace'; objectId: string; part: ModelPart };
  const cadParts: { plan: CadPlan; destination: CadDestination }[] = [];
  function stageModel(resourceKey: string, model: z.infer<typeof newModel>, position: [number, number, number]) {
    const id = randomUUID();
    ids.set(resourceKey, id);
    staged.push({ objectId: id, name: model.name, position });
    models.push(model);
    return id;
  }
  let revision = current.revision;
  function validateBatch(items: { resourceKey: string }[], expected: number | null) {
    if (expected != null && expected !== revision) throw new Error('Draft revision changed.');
    if (models.length + items.length > 32) throw new Error('Maximum 32 objects per script.');
    const keys = new Set(items.map(item => item.resourceKey));
    if (keys.size !== items.length || [...keys].some(key => ids.has(key))) throw new Error('Duplicate resourceKey.');
  }
  const wasm: typeof import('@pydantic/monty') = require('@pydantic/monty/wasm');
  const api = new wasm.ExternalModule({
    query(view: string) {
      if (view === 'revision') return { revision };
      if (view !== 'objects') throw new Error('Supported query views: objects, revision.');
      return { revision, objects: [...initial, ...staged] };
    },
    create(encoded: string, expected: number | null) {
      const objects = batch.parse(JSON.parse(encoded));
      validateBatch(objects, expected);
      const added = new Map<string, string>();
      for (const object of objects) {
        const id = stageModel(object.resourceKey, {
          name: object.name, position: yUp(object.position), rotation: [0, 0, 0],
          parts: object.parts.map((p, i) => ({ key: 'part-' + i, color: p.color ?? '#c8c8c8',
            offset: p.position && yUp(p.position), geometry: { kind: 'primitive', form: p.kind,
              size: [p.size[0], p.size[2], p.size[1]] } }))
        }, object.position);
        added.set(object.resourceKey, id);
      }
      return { revision: ++revision, status: 'STAGED', idsByKey: Object.fromEntries(added) };
    },
    create_models(encoded: string, expected: number | null) {
      const objects = authoredModels.parse(JSON.parse(encoded));
      validateBatch(objects, expected);
      const added = new Map<string, string>();
      for (const { resourceKey, ...model } of objects) {
        added.set(resourceKey, stageModel(resourceKey, model, vector(model.position, 'save')));
      }
      return { revision: ++revision, status: 'STAGED', idsByKey: Object.fromEntries(added) };
    },
    add_panel(encoded: string) {
      const panel = panelRequest.parse(JSON.parse(encoded));
      validateBatch([panel], null);
      const model: z.infer<typeof newModel> = {
        name: panel.name, position: yUp(panel.position), rotation: [0, 0, 0], parts: []
      };
      const id = stageModel(panel.resourceKey, model, panel.position);
      panels.push({ model, recipe: panel.recipe });
      revision++;
      return id;
    },
    move_panel_hole(objectId: string, x: number, y: number | null) {
      const object = current.modeling?.objects.find(candidate => candidate.objectId === objectId);
      const part = object?.parts.find(candidate => candidate.key === 'panel');
      if (!part || part.geometry.kind !== 'cad-panel') throw new Error('The object is not a CAD panel.');
      const previous = part.geometry.recipe;
      const recipe = cadPanelRecipe.parse({ ...previous, hole: { ...previous.hole, x, y: y ?? previous.hole.y } });
      movedHoles.set(objectId, { part, recipe });
      revision++;
      return objectId;
    },
    publish_cad(encoded: string) {
      const { operations, result, target, partKey } = cadPublish.parse(JSON.parse(encoded));
      if (cadParts.length >= 8) throw new Error('Maximum 8 CAD publications per script.');
      const plan = { operations, result };
      if (target.mode === 'replace') {
        const object = current.modeling?.objects.find(candidate => candidate.objectId === target.objectId);
        const part = object?.parts.find(candidate => candidate.key === partKey);
        if (part?.geometry.kind !== 'script-mesh') throw new Error('The target must be an existing script-mesh part.');
        if (cadParts.some(({ destination }) => destination.mode === 'replace' &&
          destination.objectId === target.objectId && destination.part.key === partKey)) {
          throw new Error('Publish each replacement part only once per script.');
        }
        cadParts.push({ plan, destination: { mode: 'replace', objectId: target.objectId, part } });
        revision++;
        return target.objectId;
      }
      validateBatch([target], null);
      const model: z.infer<typeof newModel> = {
        name: target.name, position: yUp(target.position), rotation: [0, 0, 0], parts: []
      };
      const id = stageModel(target.resourceKey, model, target.position);
      cadParts.push({ plan, destination: { mode: 'create', model, partKey, color: target.color } });
      revision++;
      return id;
    }
  });
  const pool = await wasm.Monty.create({ maxProcesses: 1 });
  let output = '';
  try {
    const session = await pool.checkout({ externalModules: { studio_bridge: api },
      limits: { maxFeedDurationSecs: 4, maxMemory: 16 * 1024 * 1024, maxSuspensions: 1024, maxTotalSleepSecs: 0 } });
    try {
      await session.feedRun(input.code, {
        os: (name, args) => name === 'Path.read_text' && args[0] === '/scenegraph.py' ? bridge : wasm.NOT_HANDLED,
        printCallback: (_stream, text) => { output = (output + text).slice(-8192); }
      });
    } catch (error) {
      if (!(error instanceof wasm.MontyRuntimeError || error instanceof wasm.MontySyntaxError)) throw error;
      throw new StudioError('invalid_input', error.message.slice(0, 2048));
    } finally { await session.close(); }
  } finally { await pool.close(); }
  if (!models.length && !movedHoles.size && !cadParts.length) {
    return { stdout: output, commit: { status: 'NO_CHANGES', revision: current.revision } };
  }
  for (const { model, recipe } of panels) {
    model.parts.push({ key: 'panel', color: '#b9bec4', material: { metalness: 0.85, roughness: 0.3 },
      geometry: await buildCadPanel(recipe) });
  }
  const replacements = new Map<string, ModelPart[]>();
  for (const [objectId, { part, recipe }] of movedHoles) {
    replacements.set(objectId, [{ ...part, geometry: await buildCadPanel(recipe) }]);
  }
  if (cadParts.length) {
    let meshes: Awaited<ReturnType<typeof buildCadParts>>;
    try {
      meshes = await buildCadParts(cadParts.map(({ plan }) => plan));
    } catch (error) {
      throw new StudioError('invalid_input', error instanceof Error ? error.message : String(error));
    }
    for (const [index, { destination }] of cadParts.entries()) {
      const geometry = meshes[index];
      if (destination.mode === 'create') {
        destination.model.parts.push({ key: destination.partKey, color: destination.color, geometry });
      } else {
        const { objectId, part } = destination;
        replacements.set(objectId, [...(replacements.get(objectId) ?? []), { ...part, geometry }]);
      }
    }
  }
  const changes = Array.from(replacements, ([objectId, replaceParts]) => ({ objectId, replaceParts }));
  const edit = await workspace.update({ projectId: current.projectId, expectedRevision: current.revision,
    requestId: input.requestId ?? randomUUID(), ...(models.length && { addModels: models }),
    ...(changes.length && { changes }) }, false, [...ids.values()], buildId);
  const created = edit.objectIds.filter(objectId => !replacements.has(objectId));
  return { stdout: output, commit: { status: 'COMMITTED', revision: edit.revision },
    idsByKey: Object.fromEntries([...ids.keys()].map((key, i) => [key, created[i]])) };
}
