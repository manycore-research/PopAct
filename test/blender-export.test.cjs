const test = require('node:test');
const assert = require('node:assert/strict');
const { blenderTimeline } = require('../dist/node/exports/blender/timeline');
const { BlenderExport } = require('../dist/node/exports/blender/exporter');
const resources = require('../dist/node/runtime/project-resources');
const { pinProjectGlbs, copyPinnedGlbs } = resources;
const { Workspace } = require('../dist/node/runtime/workspace');
const { encodeScene } = require('../dist/node/runtime/scene-file');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createHash } = require('node:crypto');
const { mkdtemp, mkdir, writeFile, readFile, rename, rm, stat } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const project = { schemaVersion: 1, projectId: 'export', name: 'Export', revision: 0, boxes: [] };
const view = { target: [0, 0, 0], distance: 3, yaw: 0, pitch: 0, fov: 45 };
const shot = (id, cameraId, startMs, durationMs) => ({ id, cameraId, startMs, durationMs, motion: 'hold', keys: [] });

test('Blender camera cuts select the incoming frame and restore an overlapped shot', () => {
  const cameras = ['detail', 'wide', 'hidden'].map(id => ({ id, name: id, view, hidden: id === 'hidden' }));
  const shots = [shot('wide-angle', 'wide', 0, 6300), shot('detail-angle', 'detail', 4000, 1000),
    shot('disabled', 'hidden', 1000, 500)];
  const records = [...blenderTimeline({ ...project, cinematography: { cameras, shots } })];
  assert.equal(records[0].end, 189);
  assert.deepEqual(records.filter(r => r.kind === 'cut').map(r => [r.frame, r.camera]),
    [[1, 'wide'], [121, 'detail'], [151, 'wide']]);
  assert.equal(records.filter(r => r.kind === 'camera').length, 3);
});

test('a light-only Blender scene keeps off-grid keys, follow, aim, roll and its final playable pose', () => {
  const target = { objectId: 'target', name: 'Target', position: [0, 0, 0], rotation: [0, 0, 0],
    parts: [{ key: 'base', color: '#ffffff', geometry: { kind: 'primitive', form: 'box', size: [1, 1, 1] } }] };
  const lamp = { objectId: 'fixture', name: 'Fixture', position: [0, 2, 0], target: [0, 0, 0],
    size: [3, 2], color: '#abcdef', intensity: 3, range: 20, roll: 30, exposure: 1,
    follow: { id: 'target', origin: [0, 0, 0] }, lookAt: 'target',
    positionKeys: [{ time: 0, position: [0, 2, 0] }, { time: 15, position: [0, 4, 0] },
      { time: 1000, position: [0, 3, 0] }] };
  const root = { id: 'target', keys: [{ time: 0, position: [0, 0, 0], rotation: [0, 0, 0] },
    { time: 1000, position: [1, 0, 0], rotation: [0, 0, 0] }] };
  const scene = { ...project, modeling: { hour: 12, cloudCoverage: 0, lighting: 'studio', objects: [target], softboxes: [lamp] },
    cinematography: { cameras: [], shots: [], objects: [root] } };
  const records = [...blenderTimeline(scene)];
  assert.equal(records[0].end, 31);
  const first = records.findIndex(r => r.kind === 'light');
  assert.deepEqual(records[first].source, { type: 'area', width: 3, height: 2 });
  assert.equal(records[first].roll, 30);
  const samples = records.slice(first + 1, records.findIndex(r => r.kind === 'object'));
  assert.equal(samples.find(r => r.frame === 1.45).values.location[2], 4);
  assert.deepEqual(samples.at(-1), { frame: 31, values: { location: [1, 0, 3], back: [0, 0, 3] } });
});

test('roots, following cameras and lights share subframe movement and segment rotation keys', () => {
  const key = (time, x) => ({ time, position: [x, 0, 0], rotation: [0, 0, 0] });
  const keys = [key(0, 0), key(15, 1), key(30, 0), key(67, 0)];
  for (const movement of [{ keys }, { keys: [], segments: [{ id: 'move', startMs: 0, durationMs: 74, keys,
    rotationKeys: [{ time: 0, rotation: [0, 0, 0] }, { time: 22, rotation: [0, 90, 0] }] }] }]) {
    const target = { objectId: 'root', name: 'Target', position: [0, 0, 0], rotation: [0, 0, 0], parts: [] };
    const follow = { id: 'root', origin: [0, 0, 0] };
    const lamp = { objectId: 'lamp', name: 'Lamp', position: [0, 2, 0], target: [0, 0, 0],
      size: [1, 1], range: 5, intensity: 1, color: '#ffffff', follow };
    const scene = { ...project, modeling: { lighting: 'studio', objects: [target], softboxes: [lamp] },
      cinematography: { cameras: [{ id: 'eye', name: 'Eye', view, follow }], shots: [],
        objects: [{ id: 'root', ...movement }, { id: 'old-id', keys: [key(0, 0), key(200000000, 1)] }] } };
    const records = [...blenderTimeline(scene)];
    const header = records.shift();
    assert.deepEqual(header.skippedObjectTracks, ['old-id']);
    assert.ok(header.end <= 4);
    const tracks = new Map();
    let rows;
    for (const record of records) {
      if (record.kind) { rows = []; tracks.set(record.id, rows); }
      else rows.push(record);
    }
    assert.deepEqual([...tracks.keys()], ['eye', 'lamp', 'root']);
    for (const samples of tracks.values()) {
      assert.equal(samples.find(r => r.frame === 1.45).values.location[0], 1);
      assert.equal(samples.find(r => r.frame === 1.9).values.location[0], 0);
      assert.ok(samples.every((r, i) => !i || r.frame > samples[i - 1].frame));
      if (movement.segments) assert.ok(samples.some(r => Math.abs(r.frame - 1.66) < 1e-10));
    }
  }
});

test('a remounted project can recover its export; stale cancels and acknowledgements are ignored', async t => {
  const events = [];
  const jobs = new BlenderExport(() => events.push(jobs.state('a')));
  const directory = await mkdtemp(join(tmpdir(), 'studio-blender-job-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const destination = join(directory, 'test.blend');
  const options = { executable: 'blender', destination };
  const snapshot = Promise.withResolvers();
  const snapshotStarted = Promise.withResolvers();
  const first = jobs.start({ snapshotForBlender: () => {
    snapshotStarted.resolve();
    return snapshot.promise;
  } }, 'a', 0, options);
  const active = jobs.state('b').active;
  assert.equal(active.projectId, 'a');
  assert.equal(jobs.state('a').active.jobId, active.jobId);
  await jobs.cancel('old-job');
  assert.ok(jobs.state('a').active);
  await snapshotStarted.promise;
  snapshot.reject(new Error('Snapshot failed'));
  await assert.rejects(first);
  assert.equal(jobs.state('b').receipt, undefined);
  assert.deepEqual(jobs.state('a').receipt, { jobId: active.jobId, failed: 'blender' });
  const started = Promise.withResolvers();
  const workspace = { snapshotForBlender: async (_id, _revision, _path, signal) => {
    started.resolve();
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    signal.throwIfAborted();
  } };
  const next = jobs.start(workspace, 'b', 0, options);
  await started.promise;
  await jobs.cancel(jobs.state('a').active.jobId);
  assert.equal(await next, null);
  await assert.rejects(stat(destination), { code: 'ENOENT' });
  jobs.dismiss('a', 'old-job');
  assert.ok(jobs.state('a').receipt);
  jobs.dismiss('a', active.jobId);
  assert.deepEqual(jobs.state('a'), { active: undefined, receipt: undefined });
  assert.ok(events.some(e => e.active?.projectId === 'b' && e.receipt?.jobId === active.jobId));
});

test('pinned assets survive source relocation and abort cleans an in-flight copy', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-pinned-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const src = join(directory, 'scene.json'), dest = join(directory, 'snapshot.json');
  const data = Buffer.alloc(2 * 1024 * 1024, 37);
  const resource = { resourceId: createHash('sha256').update(data).digest('hex'), byteLength: data.length };
  const filename = resource.resourceId + '.glb';
  await mkdir(src + '.assets');
  await writeFile(join(src + '.assets', filename), data);
  const controller = new AbortController();
  const pinned = await pinProjectGlbs(src, [resource], controller.signal);
  const backup = await pinProjectGlbs(src, [resource], controller.signal);
  await rename(join(src + '.assets', filename), join(directory, 'relocated.glb'));
  const file = pinned[0].file;
  const stream = file.createReadStream.bind(file);
  t.mock.method(file, 'createReadStream', () => {
    const reader = stream();
    reader.once('data', () => controller.abort());
    return reader;
  });
  await assert.rejects(copyPinnedGlbs(pinned, dest, controller.signal), { name: 'AbortError' });
  assert.equal(file.fd, -1);
  await assert.rejects(stat(dest + '.assets'), { code: 'ENOENT' });
  await copyPinnedGlbs(backup, dest, new AbortController().signal);
  assert.deepEqual(await readFile(join(dest + '.assets', filename)), data);
  assert.equal(backup[0].file.fd, -1);
});

test('other workspace operations can finish while a Blender resource copy is pending', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-snapshot-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = Buffer.from('pinned revision');
  const id = createHash('sha256').update(data).digest('hex');
  const source = join(dir, 'source.json');
  await mkdir(source + '.assets');
  await writeFile(join(source + '.assets', id + '.glb'), data);
  await writeFile(source, JSON.stringify(encodeScene({ ...project,
    assetResources: [{ resourceId: id, byteLength: data.length, min: [0, 0, 0], max: [1, 1, 1] }] })));
  const ws = new Workspace(dir, source, () => {});
  await ws.init(true);
  const entered = Promise.withResolvers(), release = Promise.withResolvers();
  t.mock.method(resources, 'copyPinnedGlbs', async (...args) => {
    entered.resolve();
    await release.promise;
    return copyPinnedGlbs(...args);
  });
  const dest = join(dir, 'export.json');
  const copying = ws.snapshotForBlender(project.projectId, project.revision, dest, new AbortController().signal);
  await entered.promise;
  let timer;
  try {
    await Promise.race([ws.deleteProject(project.projectId), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('resource copy retained the workspace queue')), 3000);
    })]);
  } finally {
    clearTimeout(timer);
    release.resolve();
    await copying;
  }
  assert.deepEqual(await readFile(join(dest + '.assets', id + '.glb')), data);
});

test('Blender renders the camera gates of a legacy sequence before and after project migration',
  { skip: !process.env.STUDIO_TEST_BLENDER }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'studio-gates-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const cameras = ['A', 'B'].map(id => ({ id, name: id, view, aspect: 16 / 9 }));
    const shots = [{ ...shot('wide', 'A', 0, 1000), aspect: 4 / 3 }, { ...shot('portrait', 'B', 1000, 1000), aspect: 9 / 16 },
      { ...shot('cinema', 'B', 2000, 1000), aspect: 2.4 }];
    const source = join(dir, 'test.json');
    const scene = { ...project, modeling: { lighting: 'studio', hour: 12, cloudCoverage: 0, objects: [] },
      cinematography: { cameras, shots, objects: [{ id: 'missing-target', keys: [
        { time: 0, position: [0, 0, 0], rotation: [0, 0, 0] }] }] } };
    await writeFile(source, JSON.stringify(encodeScene(scene)));
    const ws = new Workspace(dir, source, () => {});
    await ws.init(true);
    const executable = process.env.STUDIO_TEST_BLENDER;
    async function verify(workspace, mode) {
      const destination = join(dir, mode + '.blend');
      const jobs = new BlenderExport();
      assert.equal(await jobs.start(workspace, project.projectId, project.revision, { executable, destination }), destination);
      assert.equal(jobs.state(project.projectId).receipt.path, destination);
      await promisify(execFile)(executable, ['--background', '--factory-startup', '--disable-autoexec', destination,
        '--python-exit-code', '1', '--python', join(__dirname, 'fixtures', 'verify-blender-gates.py'), '--', mode],
      { windowsHide: true, timeout: 120000 });
    }
    await t.test('mixed-aspect snapshot retains per-shot render gates', () =>
      verify({ snapshotForBlender: async () => scene }, 'mixed'));
    await t.test('opening the project unifies the render gate and preserves horizontal framing', async () => {
      assert.equal((await ws.active()).projectAspect, '4:3');
      await verify(ws, 'migrated');
    });
  });
