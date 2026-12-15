const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdtemp, readdir, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { ProjectCoverStore } = require('../dist/node/desktop/project-cover-store');

const first = {
  image: 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TA8AAAAvAUAAAAcQ/Y/+ByKi/wEA',
  camera: { target: [0, 1, 0], yaw: 45, pitch: 20, distance: 8 }
};
const last = {
  image: 'data:image/webp;base64,UklGRhwAAABXRUJQVlA4TA8AAAAvAUAAAAcQ0f/+ByKi/wEA',
  camera: { target: [2, 0.75, -4], yaw: -134.5, pitch: -18, distance: 3.25, fov: 65, near: 0.08, far: 800 }
};

test('list-generated previews are ignored and replaced by the next exit screenshot', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-previews-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new ProjectCoverStore(directory);
  const key = createHash('sha256').update('island').digest('hex');
  await writeFile(join(directory, key + '.preview'), JSON.stringify({ revision: 2, image: first.image }));
  assert.equal(await store.read('island'), null);
  await store.save('island', first);
  await store.save('island', last);
  assert.deepEqual(await readdir(directory), [key + '.json']);
  assert.equal(await store.read('island'), last.image);
  assert.deepEqual(await store.readCamera('island'), last.camera);
});

test('the last exit frame and orbit survive a restart as a pair for each project', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-covers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new ProjectCoverStore(directory);
  assert.equal(await store.read('speaker'), null);
  assert.equal(await store.readCamera('speaker'), null);
  await store.save('speaker', first);
  await store.save('island', first);
  await store.save('speaker', last);
  await assert.rejects(store.save('speaker', { ...first, image: 'data:,' }), /Invalid cover image/);
  await assert.rejects(store.save('speaker', { ...first, camera: { ...first.camera, distance: 0 } }));

  const restarted = new ProjectCoverStore(directory);
  for (const [id, expected] of [['speaker', last], ['island', first]]) {
    assert.equal(await restarted.read(id), expected.image);
    assert.deepEqual(await restarted.readCamera(id), expected.camera);
  }
});

test('existing WebP covers keep working and gain camera data on the next exit', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-legacy-covers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new ProjectCoverStore(directory);
  const key = createHash('sha256').update('speaker').digest('hex');
  await writeFile(join(directory, key + '.webp'), Buffer.from(first.image.split(',')[1], 'base64'));
  assert.equal(await store.read('speaker'), first.image);
  assert.equal(await store.readCamera('speaker'), null);
  await store.save('speaker', last);
  assert.equal(await store.read('speaker'), last.image);
  assert.deepEqual(await readdir(directory), [key + '.json']);
  assert.deepEqual(await store.readCamera('speaker'), last.camera);
  await store.remove('speaker');
  assert.equal(await store.read('speaker'), null);
  assert.equal(await store.readCamera('speaker'), null);
});

test('an unfinished build can save a cover without saving its inspection camera', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-build-cover-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new ProjectCoverStore(directory);
  await store.save('build', { image: first.image, camera: null });
  assert.equal(await store.read('build'), first.image);
  assert.equal(await store.readCamera('build'), null);
  await store.save('build', last);
  assert.deepEqual(await store.readCamera('build'), last.camera);
});
