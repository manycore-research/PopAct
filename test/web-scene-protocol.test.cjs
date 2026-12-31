const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { webScene } = require('../dist/node/shared/web-scene');
const { encodeScene } = require('../dist/node/runtime/scene-file');
const { parseProject } = require('../dist/node/runtime/project');
const { prepareWorkspaceEdit } = require('../dist/node/runtime/workspace-edit');

const item = { objectId: 'item', name: 'Item', properties: [
  { id: 'opacity', name: 'Opacity', type: 'number', value: 1, min: 0, max: 1 }
] };
const manifest = { version: 1, width: 900, height: 1200, durationMs: 3500, objects: [item] };
const source = '<script id="popact-web" type="application/json">' + JSON.stringify(manifest) + '</script><main></main>';
const options = { ...manifest, sourceHash: createHash('sha256').update(source).digest('hex') };
const project = { projectId: 'test', name: 'New', revision: 0, schemaVersion: 1, boxes: [],
  webSource: source, webScene: webScene.parse(options) };

test('Web manifest rejects unsupported versions, duplicate IDs and lost parent references', () => {
  for (const change of [{ version: 2 }, { objects: [item, item] }, { objects: [{ ...item, parentId: 'missing' }] }])
    assert.throws(() => webScene.parse({ ...options, ...change }));
  for (const change of [
    { objects: [{ ...item, areaId: 'absent' }] },
    { areas: [{ id: 'a', name: 'West' }, { id: 'a', name: 'East' }] },
    { areas: [{ id: 'a', name: 'West' }], objects: [item, { ...item, objectId: 'child', parentId: 'item', areaId: 'a' }] }
  ]) assert.throws(() => webScene.parse({ ...options, ...change }));
  assert.equal(webScene.parse(options).areas, undefined);
  const file = encodeScene(parseProject(JSON.stringify(project), 'file'));
  file.extensions.webSource += '<!-- modified -->';
  assert.throws(() => parseProject(JSON.stringify(file), 'file'), /source/);
});

test('Web edits preserve zero, round trip world coordinates and reject stale or invalid edits', async () => {
  const edit = { projectId: 'test', requestId: 'r1', expectedRevision: 0,
    changes: [{ objectId: 'item', position: [1, -2, 3] }],
    webChanges: [{ objectId: 'item', visible: false, properties: [{ id: 'opacity', value: 0 }] }] };
  const initial = parseProject(JSON.stringify(project), 'test');
  const { next, result } = await prepareWorkspaceEdit(initial, structuredClone(edit), 'test');
  assert.deepEqual((await prepareWorkspaceEdit(next, edit, 'test')).result, result);
  const file = encodeScene(next);
  assert.equal(file.extensions.webScene, undefined, 'the file does not duplicate the resolved Web scene');
  assert.deepEqual(file.extensions.webState, { sourceHash: options.sourceHash, overrides: [{
    objectId: 'item', position: [1, -2, 3], visible: false, properties: [{ id: 'opacity', value: 0 }]
  }] });
  const scene = parseProject(JSON.stringify(file), 'test');
  const obj = scene.webScene.objects[0];
  assert.deepEqual(obj.position, [1, -2, 3]);
  assert.equal(obj.visible, false);
  assert.equal(obj.properties[0].value, 0);
  assert.equal(project.webScene.objects[0].properties[0].value, 1);
  await assert.rejects(prepareWorkspaceEdit(next, { ...edit, requestId: 'r2' }, 'test'), { code: 'revision_conflict' });
  edit.webChanges[0].properties[0].value = -1;
  await assert.rejects(prepareWorkspaceEdit(project, edit, 'test'), { code: 'invalid_input' });
});

test('legacy v1 and v2 Web files keep their saved edits when compacted', () => {
  const saved = structuredClone(project);
  const object = saved.webScene.objects[0];
  object.position = [-2, 1, 3];
  object.visible = false;
  object.properties[0].value = 0;
  const legacyV2 = encodeScene(saved);
  delete legacyV2.extensions.webState;
  legacyV2.extensions.webScene = saved.webScene;
  for (const file of [saved, legacyV2]) {
    const loaded = parseProject(JSON.stringify(file), 'legacy Web project');
    assert.deepEqual(loaded.webScene, saved.webScene, 'loading the legacy file preserves the resolved scene');
    const compact = encodeScene(loaded);
    assert.equal(compact.extensions.webScene, undefined, 'saving the loaded file drops the old full snapshot');
    assert.deepEqual(compact.extensions.webState.overrides, [{ objectId: 'item', position: [-2, 1, 3],
      visible: false, properties: [{ id: 'opacity', value: 0 }] }]);
    assert.deepEqual(parseProject(JSON.stringify(compact), 'compact Web project').webScene, saved.webScene);
  }
});

test('legacy Web projections without matching declarations keep their full snapshot', () => {
  const webSource = '<main>Legacy</main>';
  const saved = { ...project, webSource,
    webScene: { ...project.webScene, sourceHash: createHash('sha256').update(webSource).digest('hex') } };
  const loaded = parseProject(JSON.stringify(saved), 'legacy Web project');
  assert.deepEqual(encodeScene(loaded).extensions.webScene, saved.webScene, 'preserve legacy data absent from the source');
});
