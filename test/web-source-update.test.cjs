const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, readdir, rm, stat, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Workspace } = require('../dist/node/runtime/workspace');
const { loadProject } = require('../dist/node/runtime/project');
const { encodeScene } = require('../dist/node/runtime/scene-file');

test('concurrent Web source retries share a single saved revision and receipt', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'web-source-retry-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Example', undefined, true);
  const path = join(__dirname, '../docs/quick-start/web-scene.html');
  const bothProbing = Promise.withResolvers();
  let probes = 0;
  workspace.webProbe = async () => {
    probes++;
    if (probes === 2) bothProbing.resolve();
    await bothProbing.promise;
  };
  const retry = () => workspace.updateWebSource(projectId, 0, 'bind-public-example', path);
  const [first, second] = await Promise.all([retry(), retry()]);
  assert.deepEqual(second, first, 'a retry receives the first request receipt');
  assert.equal((await workspace.active()).revision, 1, 'only one revision is saved');
});

test('preview-only HTML dry run reports structural validation without a runtime probe', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'web-preview-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const path = join(dir, 'preview.html');
  await writeFile(path, '<!doctype html><p>Preview</p>');
  workspace.webProbe = async () => assert.fail('preview-only HTML cannot use the time-controlled probe');
  const result = await workspace.importWebSource(path, true);
  assert.equal(result.webScene.mode, 'preview', 'ordinary HTML imports in preview mode');
  assert.equal(result.runtimeVerified, false, 'preview-only imports report structural validation');
});

test('bind blank project, retry, rebind after edits and reject incompatible or failed sources atomically', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'web-source-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'page.html');
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.create('Example', undefined, true);
  const write = (objectId, name) => writeFile(path, '<script type="application/json" id="popact-web">' +
    JSON.stringify({ version: 1, width: 400, height: 300, durationMs: 1200, objects: [{ objectId, name }] }) + '</script>');
  await write('o', 'first');
  const first = await workspace.updateWebSource(projectId, 0, 'a', path);
  assert.deepEqual(await workspace.updateWebSource(projectId, 0, 'a', path), first);
  await workspace.update({ projectId, expectedRevision: 1, requestId: 'b', changes: [{ objectId: 'o', position: [2, 3, 4] }] });
  await write('o', 'second');
  await workspace.updateWebSource(projectId, 2, 'c', path);
  const current = await workspace.active();
  assert.deepEqual(current.webScene.objects[0].position, [2, 3, 4]);
  assert.equal(current.webScene.objects[0].name, 'second');
  await write('other', 'broken');
  await assert.rejects(workspace.updateWebSource(projectId, 3, 'd', path), /Missing Web binding/);
  await write('o', 'error');
  workspace.webProbe = async () => { throw new Error('render failure'); };
  await assert.rejects(workspace.updateWebSource(projectId, 3, 'e', path), /render failure/);
  assert.deepEqual(await workspace.active(), current);
});

test('local Web saves migrate inline source once and retain it across edits, undo, and reopened projects', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'web-storage-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const html = join(dir, 'page.html');
  const writeSource = name => writeFile(html, '<script id="popact-web" type="application/json">' +
    JSON.stringify({ version: 1, width: 400, height: 300, durationMs: 1200, objects: [{ objectId: 'o', name }] }) +
    '</script><!-- ' + 'x'.repeat(1024 ** 2) + ' -->');
  await writeSource('First');
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.importProjectFile(html);
  const path = join(dir, projectId + '.json');
  const original = await loadProject(path);
  const assets = path + '.assets';
  const hash = original.webScene.sourceHash;
  const source = join(assets, hash + '.html');
  assert.equal(await readFile(source, 'utf8'), original.webSource);
  await rm(source);
  await writeFile(path, JSON.stringify(encodeScene(original)));
  assert.equal((await loadProject(path)).webSource, original.webSource, 'old inline project files still load');
  await workspace.update({ projectId, expectedRevision: 0, requestId: 'move', changes: [{ objectId: 'o', position: [3, 2, 1] }] });
  const { size, ino, mtimeMs } = await stat(source);
  const saved = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(saved.extensions.webSource, undefined);
  assert.equal(saved.extensions.webSourceRef, hash);
  assert.ok((await stat(path)).size < size / 10, 'small edits only rewrite compact metadata');
  await workspace.update({ projectId, expectedRevision: 1, requestId: 'hide', webChanges: [{ objectId: 'o', visible: false }] });
  const reused = await stat(source);
  assert.deepEqual([reused.ino, reused.mtimeMs], [ino, mtimeMs], 'a metadata edit leaves the existing source file intact');
  await writeSource('Second');
  await workspace.updateWebSource(projectId, 2, 'source', html);
  assert.equal((await readdir(assets)).length, 2);
  await workspace.restore(projectId, 3, 'undo');
  const restored = await loadProject(path);
  assert.equal(restored.webSource, original.webSource);
  assert.deepEqual(restored.webScene.objects[0].position, [3, 2, 1]);
  assert.equal(restored.webScene.objects[0].visible, false);
  await rm(source);
  await assert.rejects(loadProject(path), /ENOENT/, 'an incomplete external source fails to reopen');
  await workspace.deleteProject(projectId, restored.revision);
  await assert.rejects(stat(assets), /ENOENT/, 'deleting the project also deletes its Web sources');
});
