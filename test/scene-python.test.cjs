const { test } = require('node:test');
const assert = require('node:assert/strict');
const { realpathSync } = require('node:fs');
const { copyFile, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { validateBytes } = require('gltf-validator');
const runtimeRoot = process.env.STUDIO_INSTALLED_APP
  ? join(realpathSync(process.env.STUDIO_INSTALLED_APP), 'dist/node')
  : resolve(__dirname, '../dist/node');
const { startStudioServer } = require(join(runtimeRoot, 'runtime/server'));
const { encodeSceneGlb } = require(join(runtimeRoot, 'runtime/scene-glb'));
const { Workspace } = require(join(runtimeRoot, 'runtime/workspace'));
const { runScenePython } = require(join(runtimeRoot, 'runtime/scene-python'));

test('isolated SceneGraph primitive writes commit together into the selected project', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-python-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = new Workspace(directory, undefined, () => {});
  await workspace.init();
  const project = await workspace.create('Pillars');
  await workspace.open(project.projectId);
  const code = `from scenegraph import Scene, KeySpace
scene, keys = Scene(), KeySpace()
objects = [dict(name=f"pillar_{i}", resourceKey=keys.new("pillar"), position=[3*i, 2, 1],
                parts=[dict(kind="box", size=[0.3, 0.3, 3])]) for i in range(4)]
scene.scene_create_batch(objects=objects)`;
  await assert.rejects(runScenePython(workspace, { code: code + '\nraise ValueError("cancel")' }), /cancel/);
  assert.equal((await workspace.active()).revision, project.revision);
  const result = await runScenePython(workspace, { code });
  const { modeling, revision } = await workspace.active();
  assert.equal(result.commit.revision, revision);
  assert.deepEqual(modeling.objects.map(o => o.objectId), Object.values(result.idsByKey));
  assert.deepEqual(modeling.objects.map(o => o.position), [[0,1,-2],[3,1,-2],[6,1,-2],[9,1,-2]]);
  assert.deepEqual(modeling.objects[0].parts[0].geometry.size, [0.3,3,0.3]);
});

function panelCoversPoint({ positions, indices }, x, y) {
  const edge = (a, b) => (positions[b] - positions[a]) * (y - positions[a + 1]) -
    (positions[b + 1] - positions[a + 1]) * (x - positions[a]);
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.slice(i, i + 3).map(index => index * 3);
    const sides = [edge(a, b), edge(b, c), edge(c, a)];
    if (Math.abs(sides.reduce((sum, side) => sum + side, 0)) < 1e-12) continue;
    if (sides.every(side => side >= -1e-12) || sides.every(side => side <= 1e-12)) return true;
  }
  return false;
}

test('Python rebuilds the SMSL panel in place and preserves its saved finish and camera target', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-python-cad-'));
  const projects = join(directory, 'projects');
  const workspace = new Workspace(projects, undefined, () => {});
  await workspace.init();
  const project = await workspace.create('SMSL front panel');
  await workspace.open(project.projectId);
  const workspaceRoot = resolve(runtimeRoot, '..', '..');
  const runtime = await startStudioServer(workspace, () => {}, () => ({ workspaceRoot }));
  const client = new Client({ name: 'smsl-panel-test', version: '1' });
  t.after(async () => {
    await client.close();
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(join(directory, 'runtime-session.json'), JSON.stringify({ port: runtime.port, token: runtime.token, workspaceRoot }));
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [join(runtimeRoot, 'mcp/main.js')],
    env: { STUDIO_USER_DATA: directory, ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }) }
  }));
  async function script(code, expectedRevision) {
    const result = await client.callTool({
      name: 'scene_run_python', arguments: { code, projectId: project.projectId, expectedRevision }
    });
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }

  const code = await readFile(join(runtimeRoot, 'runtime/examples/smsl-panel.py'), 'utf8');
  const { idsByKey } = await script(code);
  const id = idsByKey.smsl;
  const initial = await workspace.active();
  const part = initial.modeling.objects[0].parts[0];
  assert.equal(panelCoversPoint(part.geometry, -.05, 0), false, 'the slot passes through the panel');
  assert.equal(panelCoversPoint(part.geometry, .045, 0), false, 'the original hole passes through the panel');
  assert.equal(panelCoversPoint(part.geometry, .062, 0), true, 'the new hole position starts solid');
  assert.ok(part.geometry.positions.some((value, i) => i % 3 === 2 && Math.abs(value + .0005) < 1e-8),
    'the tessellation contains the lower edge of the 0.5 mm front chamfer');

  const view = { target: [0, 0, 0], distance: .35, yaw: 15, pitch: 10 };
  const binding = { lookAt: id, lookAtPart: part.key };
  const material = { metalness: .7, roughness: .45 };
  await workspace.update({
    projectId: project.projectId, expectedRevision: initial.revision, requestId: 'smsl-set-finish-and-camera',
    changes: [{ objectId: id, replaceParts: [{ ...part, color: '#b0b4bf', material }] }],
    cinematography: {
      cameras: [{ id: 'camera', name: 'Panel close-up', view, ...binding }],
      shots: [{ id: 'shot', cameraId: 'camera', durationMs: 1000, motion: 'keyframes', keys: [{ at: 0, view }], ...binding }]
    }
  });
  const before = await workspace.active();
  const evidence = process.env.STUDIO_SMSL_EVIDENCE;
  const beforeFile = join(directory, 'smsl-before.o3studio');
  if (evidence) await workspace.exportProjectFile(project.projectId, before.revision, beforeFile);
  const move = x => `from scenegraph import Scene
Scene().move_cad_panel_hole(${JSON.stringify(id)}, ${x})`;
  await assert.rejects(script(move(99)), /Keep the hole/);
  await assert.rejects(script(move(62) + '\nraise ValueError("cancel panel rebuild")'),
    /cancel panel rebuild/);
  assert.deepEqual(await workspace.active(), before, 'failed scripts leave the scene revision and geometry unchanged');
  const edited = await script(move(62), before.revision);
  assert.equal(edited.commit.revision, before.revision + 1);

  const reopened = new Workspace(projects, undefined, () => {});
  await reopened.init();
  await reopened.open(project.projectId);
  const result = await reopened.active();
  assert.equal(result.modeling.objects.length, 1);
  const [object] = result.modeling.objects;
  const [rebuilt] = object.parts;
  assert.equal(object.objectId, id);
  assert.equal(rebuilt.key, part.key);
  assert.equal(rebuilt.color, '#b0b4bf');
  assert.deepEqual(rebuilt.material, material);
  assert.deepEqual(result.cinematography, before.cinematography);
  assert.deepEqual(rebuilt.geometry.recipe, { ...part.geometry.recipe, hole: { x: 62, y: 0, radius: 2.5 } });
  assert.equal(panelCoversPoint(rebuilt.geometry, -.05, 0), false, 'moving the hole preserves the slot');
  assert.equal(panelCoversPoint(rebuilt.geometry, .045, 0), true, 'the rebuild fills the old hole');
  assert.equal(panelCoversPoint(rebuilt.geometry, .062, 0), false, 'the rebuild opens the new hole');

  const { issues } = await validateBytes(await encodeSceneGlb(result));
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  if (evidence) {
    const release = require(join(runtimeRoot, 'desktop/release.json'));
    await reopened.exportProjectFile(project.projectId, result.revision, join(evidence, 'smsl-after.o3studio'));
    await copyFile(beforeFile, join(evidence, 'smsl-before.o3studio'));
    await writeFile(join(evidence, 'result.json'), JSON.stringify({
      release: release.version, projectId: project.projectId, objectId: object.objectId,
      partId: rebuilt.key, revisions: { before: before.revision, after: result.revision },
      holeXMillimetres: { before: part.geometry.recipe.hole.x, after: rebuilt.geometry.recipe.hole.x },
      material: { color: rebuilt.color, ...rebuilt.material },
      camera: result.cinematography.cameras[0], shot: result.cinematography.shots[0],
      checks: { oldHoleFilled: true, newHoleOpen: true, slotPreserved: true, glbValidationErrors: issues.numErrors }
    }, null, 2) + '\n');
  }

  await runScenePython(reopened, { code: move(62) });
  assert.deepEqual((await reopened.active()).modeling.objects[0].parts[0].geometry, rebuilt.geometry,
    'repeating the same hole position produces identical geometry after reopening');



  const mixed = await runScenePython(reopened, { code: code + '\n' + move(60) });
  const [updated, added] = (await reopened.active()).modeling.objects;
  assert.equal(updated.objectId, id);
  assert.equal(updated.parts[0].geometry.recipe.hole.x, 60);
  assert.equal(mixed.idsByKey.smsl, added.objectId, 'the returned resource key identifies the newly created panel');
});

test('scripted parts round-trip guide meshes, brush directions and glass overlays', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-python-surfaces-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const workspace = new Workspace(directory, undefined, () => {});
  await workspace.init();
  const project = await workspace.create('Scripted surfaces');
  await workspace.open(project.projectId);
  const code = `from scenegraph import Scene
scene = Scene()
mesh = dict(kind="script-mesh", positions=[0, 0, 0, 1, 0, 0, 0, 1, 0], indices=[0, 1, 2],
            uvs=[0, 0, 1, 0, 0, 1], colors=[170, 169, 168, 255] * 3)
parts = [
    dict(key="bezel", color="#bbbbbb", geometry=mesh,
         material=dict(roughness=0.3, metalness=0.9, anisotropy=dict(strength=0.5, rotation=90))),
    dict(key="crystal", color="#ffffff", geometry=mesh, offset=[0, 0, 0.01],
         material=dict(roughness=0.1, metalness=0, opacity=0.25)),
]
scene.scene_create_models([dict(resourceKey="watch", name="Watch", position=[1, 2, 3], rotation=[0, 0, 30], parts=parts)])
print(scene.scene_query("objects")["objects"][0]["position"])`;
  const response = await runScenePython(workspace, { code });
  assert.match(response.stdout, /\[1, -3, 2\]/, 'scene queries still use Z-up for models created in Y-up');
  const reopened = new Workspace(directory, undefined, () => {});
  await reopened.init();
  await reopened.open(project.projectId);
  const saved = await reopened.active();
  const [watch] = saved.modeling.objects;
  assert.equal(watch.objectId, response.idsByKey.watch);
  assert.deepEqual(watch.position, [1, 2, 3]);
  assert.deepEqual(watch.parts[0].geometry.uvs, [0, 0, 1, 0, 0, 1]);
  const glb = await encodeSceneGlb(saved);
  const { issues } = await validateBytes(glb);
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  const jsonLength = Buffer.from(glb).readUInt32LE(12);
  const content = JSON.parse(Buffer.from(glb).subarray(20, 20 + jsonLength));
  assert.equal(content.materials[0].extensions.KHR_materials_anisotropy.anisotropyStrength, 0.5);
  assert.equal(content.materials[1].alphaMode, 'BLEND');
  assert.equal(content.materials[1].pbrMetallicRoughness.baseColorFactor[3], 0.25);
});
