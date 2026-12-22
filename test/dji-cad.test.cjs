const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { validateBytes } = require('gltf-validator');
const { startStudioServer } = require('../dist/node/runtime/server');
const { Workspace } = require('../dist/node/runtime/workspace');
const { encodeSceneGlb } = require('../dist/node/runtime/scene-glb');

// All coordinates in these mesh checks are local Y-up metres.
function axisIntersections({ positions, indices }, axis, u, v) {
  const a = (axis + 1) % 3;
  const b = (axis + 2) % 3;
  const hits = [];
  for (let i = 0; i < indices.length; i += 3) {
    const p = indices[i] * 3;
    const q = indices[i + 1] * 3;
    const r = indices[i + 2] * 3;
    const du = positions[q + a] - positions[p + a];
    const dv = positions[q + b] - positions[p + b];
    const eu = positions[r + a] - positions[p + a];
    const ev = positions[r + b] - positions[p + b];
    const det = du * ev - dv * eu;
    if (Math.abs(det) < 1e-14) continue;
    const x = u - positions[p + a];
    const y = v - positions[p + b];
    const s = (x * ev - y * eu) / det;
    const t = (du * y - dv * x) / det;
    if (s < -1e-8 || t < -1e-8 || s + t > 1 + 1e-8) continue;
    const depth = positions[p + axis] + s * (positions[q + axis] - positions[p + axis]) +
      t * (positions[r + axis] - positions[p + axis]);
    hits.push(Math.round(depth * 1e6) / 1e6);
  }
  return [...new Set(hits)].sort((left, right) => left - right);
}

function checkSensorChamfers({ positions }, sensorPitch) {
  for (const center of [-sensorPitch / 2000, sensorPitch / 2000]) {
    for (const [z, radius] of [[.029, .0035], [.0285, .003]]) {
      let ringVertices = 0;
      for (let i = 0; i < positions.length; i += 3) {
        const actualRadius = Math.hypot(positions[i] - center, positions[i + 1] - .028);
        if (Math.abs(positions[i + 2] - z) < 1e-7 && Math.abs(actualRadius - radius) < 1e-7) ringVertices++;
      }
      assert.ok(ringVertices > 12, `sensor at X=${center} m has a continuous radius ${radius} m ring at Z=${z} m`);
    }
  }
}

test('the DJI CAD script moves both chamfered sensor holes and preserves its PopAct references', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-dji-cad-'));
  const projects = join(directory, 'projects');
  const workspace = new Workspace(projects, undefined, () => {});
  await workspace.init();
  const project = await workspace.create('DJI upper shell CAD verification');
  await workspace.open(project.projectId);
  const workspaceRoot = resolve(__dirname, '..');
  const runtime = await startStudioServer(workspace, () => {}, () => ({ workspaceRoot }));
  const client = new Client({ name: 'dji-cad-test', version: '1' });
  t.after(async () => {
    await client.close();
    await runtime.close();
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(join(directory, 'runtime-session.json'), JSON.stringify({
    port: runtime.port, token: runtime.token, workspaceRoot
  }));
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [join(workspaceRoot, 'dist/node/mcp/main.js')],
    env: { STUDIO_USER_DATA: directory, ...(process.versions.electron && { ELECTRON_RUN_AS_NODE: '1' }) }
  }));
  const script = await readFile(join(workspaceRoot, 'dist/node/runtime/examples/dji-upper-shell.py'), 'utf8');
  async function run(code, revision) {
    const result = await client.callTool({ name: 'scene_run_python',
      arguments: { code, projectId: project.projectId, expectedRevision: revision } });
    if (result.isError) throw new Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  }

  const created = await run(script);
  const objectId = created.idsByKey.dji;
  assert.ok(objectId, 'the create request returns the new scene object ID');
  const initial = await workspace.active();
  const part = initial.modeling.objects[0].parts[0];
  const material = { metalness: .35, roughness: .42 };
  const view = { target: [0, .02, .015], distance: .18, yaw: 10, pitch: 8 };
  const binding = { lookAt: objectId, lookAtPart: part.key };
  await workspace.update({
    projectId: project.projectId, expectedRevision: initial.revision, requestId: 'dji-finish-camera',
    changes: [{ objectId, position: [.05, .02, -.07], replaceParts: [{ ...part, color: '#68717d', material }] }],
    cinematography: {
      cameras: [{ id: 'front', name: 'DJI front close-up', view, ...binding }],
      shots: [{ id: 'macro', cameraId: 'front', durationMs: 3000, motion: 'keyframes', ...binding,
        keys: [{ at: 0, view }, { at: 1, view: { ...view, distance: .12 } }] }]
    }
  });
  const before = await workspace.active();
  const evidence = process.env.STUDIO_DJI_CAD_EVIDENCE;
  if (evidence) await workspace.exportProjectFile(project.projectId, before.revision, join(evidence, 'dji-36mm.o3studio'));
  const rebuild = script.replace('\nsensor_pitch = 36\n', '\nsensor_pitch = 40\n')
    .replace('\nobject_id = None\n', '\nobject_id = ' + JSON.stringify(objectId) + '\n');
  const rejected = rebuild.replace('curve="circle", expect=2', 'curve="circle", expect=3');
  await assert.rejects(run(rejected, before.revision), /chamfer.*Expected 3 edges but selected 2/);
  assert.deepEqual(await workspace.active(), before, 'a failed edge selection leaves the saved project intact');

  const original = part.geometry;
  assert.deepEqual(axisIntersections(original, 1, 0, 0), [.037, .04], 'the shell is hollow below its 3 mm top');
  assert.ok(!axisIntersections(original, 2, 0, .008).includes(.029), 'the gimbal opening removes the front wall');
  assert.ok(axisIntersections(original, 2, .025, .008).includes(.029), 'the front wall survives outside the gimbal opening');
  assert.ok(!axisIntersections(original, 2, .0152, .028).includes(.029), 'the original hole opens on its left side');
  assert.ok(axisIntersections(original, 2, .0228, .028).includes(.029), 'the original right side is solid');
  checkSensorChamfers(original, 36);

  const updated = await run(rebuild, before.revision);
  assert.equal(updated.commit.revision, before.revision + 1);
  const reopened = new Workspace(projects, undefined, () => {});
  await reopened.init();
  await reopened.open(project.projectId);
  const after = await reopened.active();
  const [object] = after.modeling.objects;
  const [rebuilt] = object.parts;
  const { geometry } = rebuilt;
  assert.equal(after.modeling.objects.length, 1, 'rebuild does not create a second object');
  assert.equal(object.objectId, objectId);
  assert.deepEqual(object.position, before.modeling.objects[0].position);
  assert.equal(rebuilt.key, part.key);
  assert.equal(rebuilt.color, '#68717d');
  assert.deepEqual(rebuilt.material, material);
  assert.deepEqual(after.cinematography, before.cinematography, 'camera and shot bindings survive save and reopen');
  assert.ok(axisIntersections(geometry, 2, .0152, .028).includes(.029), 'the old left edge fills in');
  assert.ok(!axisIntersections(geometry, 2, .0228, .028).includes(.029), 'the hole opens farther to the right');
  assert.deepEqual(axisIntersections(geometry, 1, 0, 0), [.037, .04], 'the 3 mm top remains after rebuild');
  assert.ok(!axisIntersections(geometry, 2, 0, .008).includes(.029), 'the gimbal opening remains after rebuild');
  checkSensorChamfers(geometry, 40);
  const { issues } = await validateBytes(await encodeSceneGlb(after));
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));

  if (evidence) {
    await reopened.exportProjectFile(project.projectId, after.revision, join(evidence, 'dji-40mm.o3studio'));
    await writeFile(join(evidence, 'dji-36mm.glb'), await encodeSceneGlb(before));
    await writeFile(join(evidence, 'dji-40mm.glb'), await encodeSceneGlb(after));
    await writeFile(join(evidence, 'result.json'), JSON.stringify({
      objectId, partKey: part.key, beforeRevision: before.revision, afterRevision: after.revision,
      holePitchMillimetres: [36, 40], chamferMillimetres: 0.5, material: rebuilt.material,
      camera: after.cinematography.cameras[0], shot: after.cinematography.shots[0],
      rejectedEditPreservedProject: true, glbValidationErrors: issues.numErrors
    }, null, 2) + '\n');
  }
});
