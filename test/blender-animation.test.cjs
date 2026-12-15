const test = require('node:test');
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { NodeIO } = require('@gltf-transform/core');
const { blenderTimeline } = require('../dist/node/exports/blender/timeline');
const { BlenderExport } = require('../dist/node/exports/blender/exporter');
const { encodeSceneGlb } = require('../dist/node/runtime/scene-glb');
const { encodeScene } = require('../dist/node/runtime/scene-file');
const { Workspace } = require('../dist/node/runtime/workspace');
const { Quat } = require('../dist/node/shared/spatial-math');
const { characterScene } = require('./fixtures/blender-characters.cjs');

function partTracks(scene) {
  const tracks = new Map();
  let rows;
  for (const record of blenderTimeline(scene)) {
    if (record.kind) {
      rows = record.kind === 'part' ? [] : undefined;
      if (rows) tracks.set(JSON.stringify([record.id, record.part]), rows);
    } else if (rows) rows.push(record);
  }
  return tracks;
}

test('walk and wave export local joint keys, restore released limbs and preserve instance bindings', async () => {
  const scene = characterScene();
  const tracks = partTracks(scene);
  const rows = (id, part) => tracks.get(JSON.stringify([id, part]));
  const arm = rows('performer', 'rightArm');
  const thigh = rows('performer', 'leftThigh');
  assert.ok(arm && thigh);
  const walk = thigh.find(row => row.frame === 19); // 600 ms: leg swings to +25 degrees.
  assert.ok(Math.abs(walk.values.rotationQuaternion[1] - Math.sin(25 * Math.PI / 360)) < 1e-10);
  const wave = arm.find(row => row.frame === 86.5); // 2850 ms: raised arm at -108 degrees.
  assert.ok(Math.abs(wave.values.rotationQuaternion[2] - Math.sin(108 * Math.PI / 360)) < 1e-10);
  const released = thigh.find(row => row.frame === 73);
  assert.equal(released.cut, true);
  assert.deepEqual(released.values.rotationQuaternion, [1, 0, -0, 0]);
  assert.notDeepEqual(thigh.find(row => row.frame === 72).values.rotationQuaternion,
    released.values.rotationQuaternion);
  const second = scene.modeling.objects[1];
  const head = rows(second.objectId, 'head');
  assert.ok(head.some(row => row.frame === 1.45), 'Keep an off-grid manual key');
  const override = rows(second.objectId, 'leftArm');
  const expected = new Quat().setFromEulerAngles(7, 8, 9);
  assert.deepEqual(override[0].values.rotationQuaternion, [expected.w, expected.x, -expected.z, expected.y]);
  const longPart = second.parts.find(part => part.key.startsWith('right/forearm'));
  assert.ok(rows(second.objectId, longPart.key));
  assert.notDeepEqual(rows(second.objectId, 'rightArm'), arm, 'Same-named characters have independent actions');
  for (const values of tracks.values()) {
    assert.ok(values.every((row, i) => !i || row.frame > values[i - 1].frame));
  }
  const glb = (await new NodeIO().readBinary(await encodeSceneGlb(scene))).getRoot();
  const owners = glb.getDefaultScene().listChildren();
  for (const model of scene.modeling.objects) {
    const owner = owners.find(node => node.getExtras().objectId === model.objectId);
    const keys = [];
    owner.traverse(node => {
      if (node.getExtras().studio_part_key) keys.push(node.getExtras().studio_part_key);
    });
    assert.deepEqual(keys.sort(), model.parts.map(part => part.key).sort());
  }
});

test('hidden actions stay static and a part-only performance keeps its final key', () => {
  const scene = characterScene();
  scene.cinematography.objects = scene.cinematography.objects.map(track => ({ ...track, hidden: true }));
  assert.equal(partTracks(scene).size, 0);
  scene.cinematography.cameras = [];
  scene.cinematography.shots = [];
  scene.cinematography.objects = [{ id: 'performer', part: 'head', keys: [
    { time: 0, position: [0, 0.18, 0], rotation: [0, 0, 0] },
    { time: 15, position: [1, 2, 3], rotation: [10, 20, 30] }
  ] }];
  const records = [...blenderTimeline(scene)];
  assert.equal(records[0].end, 2);
  assert.equal(records.filter(row => row.kind === 'part').length, 1);
  const rows = [...partTracks(scene).values()][0];
  assert.equal(rows.at(-1).frame, 1.45);
  assert.deepEqual(rows.at(-1).values.location, [1, -3, 2.26]);
});

test('retimed source keys sharing a frame with manual keys are emitted once', () => {
  const scene = characterScene();
  scene.cinematography.objects = [{ id: 'performer', keys: [], clips: [
    { id: 'fast', actionId: 'walk', startMs: 0, durationMs: 200, playbackRate: 9 }
  ] }, { id: 'performer', part: 'head', keys: [
    { time: 33, position: [0, 0.18, 0], rotation: [0, 20, 0] }
  ] }];
  for (const rows of partTracks(scene).values()) {
    assert.equal(rows.filter(row => row.frame === 2).length, 1);
    assert.ok(rows.every((row, i) => !i || row.frame > rows[i - 1].frame));
  }
});

test('Blender reopens editable walking and waving joints matching Studio frame snapshots',
  { skip: !process.env.STUDIO_TEST_BLENDER }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'studio-blender-animation-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const scene = characterScene();
    const source = join(directory, 'source.json');
    await writeFile(source, JSON.stringify(encodeScene(scene)));
    const workspace = new Workspace(join(directory, 'workspace'), source, () => {});
    await workspace.init(true);
    const project = await workspace.active();
    const executable = process.env.STUDIO_TEST_BLENDER;
    const destination = join(directory, 'characters.blend');
    await new BlenderExport().start(workspace, project.projectId, project.revision,
      async () => ({ executable, destination }));

    // Compare Blender against the existing posed-geometry export, including all
    // descendants, attachments and nonuniform instance scale, in both seek orders.
    const times = [...new Set([
      ...Array.from({ length: 127 }, (_, i) => Math.round(i * 1000 / 30)),
      15, 115, 215, 415, 732, 733, 958, 1633, 2399, 2400, 2850, 3000, 3300, 4200
    ])].sort((a, b) => a - b);
    const samples = [];
    const io = new NodeIO();
    for (const time of times) {
      const root = (await io.readBinary(await encodeSceneGlb(project, undefined, time))).getRoot();
      const objects = [];
      for (const owner of root.getDefaultScene().listChildren()) {
        const id = owner.getExtras().objectId;
        if (!id) continue;
        owner.traverse(node => {
          const part = node.getExtras().studio_part_key;
          if (node !== owner && !part) return;
          const m = node.getWorldMatrix();
          const points = [[0, 0, 0], [1, 0, 0], [0, 0, -1], [0, 1, 0]].map(([x, y, z]) => {
            const world = [0, 1, 2].map(row => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row]);
            return [world[0], -world[2], world[1]];
          });
          objects.push({ id, part, points });
        });
      }
      const nearest = Math.round(time * 30 / 1000);
      const frame = 1 + (Math.round(nearest * 1000 / 30) === time ? nearest : time * 30 / 1000);
      samples.push({ frame, objects });
    }
    const expected = join(directory, 'expected.json');
    await writeFile(expected, JSON.stringify({ samples, animated: [...partTracks(project).keys()].map(JSON.parse) }));
    const { stdout } = await promisify(execFile)(executable, ['--background', '--factory-startup', '--disable-autoexec',
      destination, '--python-exit-code', '1', '--python', join(__dirname, 'fixtures/verify-blender-animation.py'), '--', expected],
    { timeout: 120000, maxBuffer: 1024 * 1024 });
    assert.match(stdout, /CHARACTER_ANIMATION_VERIFIED/);
  });
