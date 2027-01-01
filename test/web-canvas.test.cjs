const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const vm = require('node:vm');
const { Workspace } = require('../dist/node/runtime/workspace');
const { loadProject } = require('../dist/node/runtime/project');
const { usesDefaultCamera } = require('../dist/node/shared/cinematography');
const { webFrame, withWebCamera } = require('../dist/node/shared/web-frame');
const { webFrameMessage } = require('../dist/node/shared/web-frame-message');
const { installWebSDK } = require('../dist/node/web-sdk');
const { webManifest, webBindingError } = require('../dist/node/shared/web-scene');
const { canvasTimeline, editCanvasKey } = require('../dist/node/shared/web-canvas');

const pose = { position: [20, 80], rotation: -10, scale: [1, 2] };
const canvas = { ...pose, size: [36, 12], layer: -2 };
const view = { center: [160, 90], zoom: 1 };
const spatialView = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 5 };
const manifest = {
  version: 1, width: 320, height: 180, durationMs: 2000, cameraSpace: '2d', camera: 'studio',
  objects: [{ objectId: 'label', name: 'Label', canvas }, { objectId: 'orb', name: 'Orb', position: [-2, 4, 3] }]
};
const keys = [0, 1000, 2000].map(timeMs => ({ ...pose, timeMs, position: [20 + 0.1 * timeMs, 80] }));
const camera = [0, 1000, 2000].map(timeMs => ({ ...view, timeMs, zoom: 1 + timeMs / 1000 }));
const sequence = { cameras: [], shots: [], canvas: { camera, objects: [{ id: 'label', keys }] } };

test('canvas tracks, sparse pose overrides and independent XYZ bindings survive source refresh and package round trip', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'web-canvas-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'scene.html');
  const write = scene => writeFile(path, '<script id="popact-web" type="application/json">' + JSON.stringify(scene) + '</script>');
  await write(manifest);
  const workspace = new Workspace(dir, undefined, () => {});
  await workspace.init();
  const { projectId } = await workspace.importProjectFile(path);
  let revision = 0;
  const request = fields => ({ projectId, expectedRevision: revision, requestId: crypto.randomUUID(), ...fields });
  async function update(fields) { await workspace.update(request(fields)); revision++; }
  const invalid = [
    { changes: [{ objectId: 'label', position: [1, 2, 3] }] },
    { webChanges: [{ objectId: 'orb', canvas: { layer: 0 } }] },
    { cinematography: { ...sequence, cameras: [{ id: 'c', name: 'C', view: spatialView }] } },
    { cinematography: { ...sequence, objects: [{ id: 'label', keys: [{ time: 0, position: [0,0,0], rotation: [0,0,0] }] }] } },
    { cinematography: { ...sequence, canvas: { objects: [{ id: 'orb', keys }] } } }
  ];
  for (const edit of invalid) await assert.rejects(workspace.update(request(edit)));
  await update({ webChanges: [{ objectId: 'label', canvas: { position: [40, 80] } }] });
  await update({ webChanges: [{ objectId: 'label', canvas: { layer: 0 } }], cinematography: sequence });
  await write({ ...manifest, objects: [{ ...manifest.objects[0], canvas: { ...canvas, size: [54, 12] } }, manifest.objects[1]] });
  await workspace.updateWebSource(projectId, revision++, 'new-size', path);
  const pkg = join(dir, 'out.o3studio');
  await workspace.exportProjectFile(projectId, revision, pkg);
  const imported = await workspace.importProjectFile(pkg);
  const reopened = await loadProject(join(dir, imported.projectId + '.json'));
  assert.deepEqual(reopened.webOverrides, [{ objectId: 'label', canvas: { position: [40, 80], layer: 0 } }]);
  assert.deepEqual(reopened.cinematography, sequence);
  assert.equal(reopened.webScene.objects[0].position, undefined);
  const frame = webFrame(reopened, 500);
  assert.deepEqual(frame.objects[0].canvas, { ...canvas, position: [70, 80], size: [54, 12], layer: 0 });
  assert.deepEqual(frame.objects[1].position, [-2, 4, 3]);
  assert.deepEqual(frame.canvasView, { ...view, zoom: 1.5 });
  assert.equal(withWebCamera(frame, spatialView).view, undefined);
});

test('planar camera edits interpolate through neighbouring keys, page-owned and legacy cameras keep their own rules', () => {
  const project = { boxes: [], revision: 1, webScene: webManifest.parse(manifest), cinematography: structuredClone(sequence) };
  const track = project.cinematography.canvas;
  track.camera = editCanvasKey(track.camera, 1000, { ...camera[1], timeMs: 1000, zoom: 5 });
  for (const [time, zoom] of [[0, 1], [999, 4.996], [1000, 5], [1001, 4.998], [2000, 3]]) {
    assert.ok(Math.abs(webFrame(project, time).canvasView.zoom - zoom) < 1e-9);
  }
  assert.equal(usesDefaultCamera({ webScene: project.webScene }), false);
  assert.equal(usesDefaultCamera({ webScene: { camera: 'studio' } }), true);
  project.webScene.camera = 'page';
  assert.equal(webFrame(project, 0).canvasView, undefined);
  assert.match(webBindingError(project), /Studio-controlled/);
  assert.equal(canvasTimeline.safeParse({ camera: [camera[0], camera[0]] }).success, false);
  assert.equal(webManifest.safeParse({ ...manifest, objects: [{ ...manifest.objects[0], position: [1,2,3] }] }).success, false);
});

test('SDK projects default planar framing, maps picking and bounds, and isolates mutable canvas poses across deltas', async () => {
  const scene = { revision: 1, webScene: webManifest.parse(manifest), cinematography: sequence };
  const listeners = {}, replies = [], style = {};
  const parent = { postMessage: m => replies.push(m) };
  const window = { parent, addEventListener: (type, fn) => { listeners[type] = fn; } };
  const document = { fonts: { ready: Promise.resolve() }, createElement: () => style, head: { append() {} } };
  vm.runInNewContext('(' + installWebSDK + ')("seekable")', { window, document, innerWidth: 320, innerHeight: 180 });
  const positions = [], picks = [];
  window.PopAct.bindObject('label', o => { positions.push(o.canvas.position[0]); o.canvas.position[0] = -999; });
  window.PopAct.register({ renderAt() {}, bounds: () => [0.2, 0.3, 0.4, 0.5],
    pick(x, y) { picks.push([x, y]); return 'label'; } });
  listeners.load();
  const send = (type, fields) => listeners.message({ source: parent, data: { type, session: 'test', version: 1, requestId: 1, realtime: true, ...fields } });
  await send('scene.init');
  const frame = { ...webFrame(scene, 1000), selectedId: 'label', showObjectNames: true };
  await send('frame.render', { frame });
  assert.equal(style.disabled, false);
  assert.match(style.textContent, /scale:2!important/);
  assert.equal(replies.at(-1).type, 'frame.ready');
  assert.ok(Math.abs(replies.at(-1).bounds[0] - (-0.1)) < 1e-8);
  const anchors = Array.from(replies.at(-1).labelAnchors, ([id, x, y]) => [id, Math.round(x * 100), Math.round(y * 100)]);
  assert.deepEqual(anchors, [['label', 10, 10], ['orb', 10, 10]], 'both canvas and legacy XYZ bindings use the page bounds at 2× zoom');
  await send('scene.pick', { x: 0.5, y: 0.25 });
  assert.deepEqual(picks, [[0.5, 0.375]]);
  await send('frame.render', webFrameMessage(frame, frame));
  assert.deepEqual(positions, [120, 120]);
  await send('frame.render', webFrameMessage(webFrame(scene, 0), frame));
  assert.equal(style.disabled, true);
  assert.equal(replies.at(-1).labelAnchors, undefined);
});

test('declared canvas objects without custom picking use rotated bounds and frontmost visible layer', async () => {
  const listeners = {}, replies = [];
  const parent = { postMessage: reply => replies.push(reply) };
  const window = { parent, addEventListener: (name, fn) => listeners[name] = fn };
  vm.runInNewContext('(' + installWebSDK + ')("seekable")', { window, innerWidth: 320, innerHeight: 180, document: { fonts: { ready: Promise.resolve() } } });
  window.PopAct.register({ renderAt() {} });
  listeners.load();
  const send = async (type, fields) => {
    await listeners.message({ source: parent, data: { type, version: 1, session: 'canvas', requestId: 1, realtime: true, ...fields } });
    return replies.at(-1);
  };
  await send('scene.init');
  const obj = { objectId: 'base', visible: true, canvas: { position: [160,90], size: [60,20], rotation: 90, scale: [1,1], layer: 0 } };
  const objects = [obj, { ...obj, objectId: 'top', canvas: { ...obj.canvas, layer: 5 } }, { ...obj, objectId: 'hidden', visible: false }];
  const rendered = await send('frame.render', { frame: { revision: 1, timeMs: 0, camera: 'page', cameraSpace: '2d', actions: [], objects, selectedId: 'top' } });
  assert.deepEqual(Array.from(rendered.bounds), [150/320,60/180,170/320,120/180]);
  assert.equal((await send('scene.pick', { x: 160/320, y: 115/180 })).objectId, 'top');
  assert.equal((await send('scene.pick', { x: 185/320, y: 90/180 })).objectId, null);
  class Raycaster {
    setFromCamera() {}
    intersectObjects() { return []; }
  }
  window.PopAct.three({ Raycaster }, {});
  assert.equal((await send('scene.pick', { x: 160/320, y: 115/180 })).objectId, 'top',
    'the built-in Three.js picker still selects a visible canvas overlay');
  assert.equal((await send('scene.pick', { x: 185/320, y: 90/180 })).objectId, null);
});

test('review pan shifts a planar frame at its sampled zoom without editing the film', () => {
  const { panCanvasFrame } = require('../dist/node/shared/web-frame');
  const frame = { canvasView: { center: [540, 960], zoom: 2 } };
  const size = { width: 1080, height: 1920 };
  const pan = { x: .25, y: -.125 };
  assert.deepEqual(panCanvasFrame(frame, size, pan).canvasView, { center: [405, 1080], zoom: 2 });
  assert.deepEqual(frame.canvasView.center, [540, 960]);
  assert.equal(panCanvasFrame(frame, size), frame);
  const page = { camera: 'page' };
  assert.equal(panCanvasFrame(page, size, pan), page);
});
