const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const ts = require('typescript');
const pc = require('playcanvas/build/playcanvas/src/index.js');

// Load renderer modules in this test worker without Electron or a browser.
require.extensions['.tsx'] = require.extensions['.ts'] = (module, file) => {
  const load = module.require.bind(module);
  module.require = id => {
    if (id === 'playcanvas') return pc;
    if (id.startsWith('@/')) return require('../src/renderer/' + id.slice(2));
    return load(id);
  };
  module._compile(ts.transpileModule(readFileSync(file, 'utf8'), {
    fileName: file,
    compilerOptions: { esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, file);
};
require.extensions['.css'] = () => {};
const { CameraWorkspace } = require('../src/renderer/camera/camera-workspace.tsx');
const { webScene } = require('../dist/node/shared/web-scene');
const { webFrame } = require('../dist/node/shared/web-frame');
const { timelineClips, timelineClipEdit } = require('../dist/node/shared/timeline-clips');
const { createRoot } = require('react-dom/client');
const { act, createElement, Children } = require('react');

function project() {
  const view = { target: [0, 1, 0], distance: 6, yaw: 5, pitch: 0, fov: 50 };
  const key = time => ({ time, position: [time / 1000, 1, 0], rotation: [0, 0, 0] });
  const clip = { id: 'light', actionId: 'glow', startMs: 0, durationMs: 3200, webChannel: 'intensity' };
  return { projectId: 'stage', name: 'stage', revision: 1, boxes: [], selectedObjectId: 'lamp',
    webScene: webScene.parse({ version: 1, sourceHash: 'f'.repeat(64), width: 1280, height: 720,
      durationMs: 6000, camera: 'studio', objects: [{ objectId: 'lamp', name: 'Desk lamp', scale: [1, 2, 3],
        properties: [{ id: 'hue', name: 'Hue', type: 'number', value: 0.9 }],
        actions: [{ id: 'glow', name: 'Glow', durationMs: 800, channel: 'intensity' }] }] }),
    cinematography: { cameras: [{ id: 'wide', name: 'Wide', view, aspect: 16 / 9 }],
      shots: [{ id: 'first', cameraId: 'wide', motion: 'keyframes', startMs: 0, durationMs: 4000,
        keys: [{ at: 0, view }, { at: 1, view: { ...view, yaw: 15 } }] }],
      objects: [{ id: 'lamp', keys: [key(0), key(3000)], clips: [clip], pathMode: 'linear' }] } };
}

function control(tree, name) {
  let result;
  Children.forEach(tree, node => {
    if (!node?.props || result) return;
    result = node.type?.name === name ? node.props : control(node.props.children, name);
  });
  return result;
}

test('Web projects drive the original editor controls, inspector, camera, timeline and delivery range', async t => {
  const scene = project();
  const document = Object.assign(new EventTarget(), { nodeType: 9 });
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: document }));
  const commands = [];
  const save = async edit => { commands.push(edit); };
  const subscribe = () => () => {};
  let read, tree, guides, renderedAt;
  global.window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {}, clearTimeout, studio: {
    onVideoExport: subscribe, onViewportExport: subscribe, onEditorStateRequest: cb => { read = cb; return () => {}; },
    moveObject: save, saveCinematography: save, exportTimeline: save, restoreProject: async (...args) => { commands.push(args); }
  } });
  global.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const port = { read: () => scene.cinematography.cameras[0].view, showNames() {}, guides: value => { guides = value; },
    animate: (_, time) => { renderedAt = time; } };
  function Harness() {
    tree = CameraWorkspace({ project: scene, port, children: null });
    return null;
  }
  await act(() => root.render(createElement(Harness)));
  const get = name => {
    const result = control(tree, name);
    assert.ok(result, name);
    return result;
  };
  for (const name of ['ProjectHeader', 'EditorControls', 'ObjectToolbar', 'ShootingPreview', 'ParameterPanel',
    'PropInspector', 'WebProperties', 'CameraTimeline', 'VideoExportControls']) get(name);
  assert.equal(control(tree, 'WebActions'), undefined);
  assert.equal(control(tree, 'CharacterClipTiming'), undefined);
  assert.equal(get('CameraTimeline').duration, 6000);
  assert.equal(get('CameraTimeline').locked, false);
  assert.deepEqual(get('PropInspector').object.scale, [1, 2, 3]);
  await act(() => get('CameraTimeline').seekPlayhead(1200));
  assert.equal(read().timeMs, 1200);
  assert.equal(renderedAt, 1200);
  assert.equal(get('ShootingPreview').current.view.yaw, webFrame(scene, 1200).view.yaw);
  await act(() => get('PropInspector').edit({ objectId: 'lamp', scale: [1, 2, 4] }));
  assert.deepEqual(commands.pop().changes, [{ objectId: 'lamp', scale: [1, 2, 4] }]);
  await act(async () => get('WebProperties').change({ objectId: 'lamp', properties: [{ id: 'hue', value: 0 }] }));
  const propertyEdit = commands.pop();
  assert.equal(propertyEdit.webChanges[0].properties[0].value, 0);
  assert.deepEqual(propertyEdit.expectedSelectedObjectIds, ['lamp']);
  assert.equal(get('ObjectToolbar').boundName, 'Desk lamp');
  assert.equal(get('ObjectToolbar').transformId, 'lamp');
  const rowActions = get('CameraTimeline').objectRows(() => null, 20, 6000, Math.round).props.actions.current;
  await act(async () => rowActions.setVisible('lamp', false));
  assert.deepEqual(commands.pop().webChanges, [{ objectId: 'lamp', visible: false }]);
  await act(async () => guides.find(g => g.trajectory === 'character').points[1].change([4, 2, 1], false));
  assert.deepEqual(commands.pop().cinematography.objects[0].keys[1].position, [4, 2, 1]);
  await act(async () => get('ProjectHeader').restore('undo'));
  assert.deepEqual(commands.pop(), ['stage', 1, 'undo']);
  window.studio.selectObject = async (projectId, id, additive, part, selectionId) => {
    assert.equal(id, 'lamp');
    scene.timelineSelectionId = selectionId;
  };
  const { batch } = get('CameraTimeline');
  const clip = batch.entries.find(item => item.object?.clipId === 'light');
  await act(async () => {
    batch.select(new Set([clip.key]));
    root.render(createElement(Harness));
  });
  let timing = get('CharacterClipTiming');
  assert.equal(timing.clip.actionId, 'glow');
  assert.equal(timing.model, scene.webScene.objects[0]);
  assert.equal(timing.webDurationMs, 6000);
  const { CharacterClipTiming } = require('../src/renderer/inspector/character-action-controls');
  let fields;
  function Timing() {
    fields = Children.toArray(CharacterClipTiming(timing).props.children)
      .filter(child => child.type?.name === 'ClipTimingField').map(child => child.props);
    return null;
  }
  const controls = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: document }));
  await act(() => controls.render(createElement(Timing)));
  assert.deepEqual(fields.map(field => [field.value, field.unit]), [[0.25, '×'], [3.2, 's']]);
  await act(() => fields[1].preview(1.6));
  assert.equal(renderedAt, 600);
  await act(() => fields[1].preview());
  assert.equal(renderedAt, 1200);
  await act(async () => fields[0].change(2));
  const savedTrack = commands.pop().cinematography.objects[0];
  assert.equal(savedTrack.clips[0].durationMs, 400);
  assert.equal(savedTrack.clips[0].webChannel, 'intensity');
  assert.deepEqual(savedTrack.keys, scene.cinematography.objects[0].keys);
  const path = batch.entries.find(item => item.object?.segmentId === 'original');
  await act(async () => {
    get('CameraTimeline').batch.select(new Set([path.key]));
    root.render(createElement(Harness));
  });
  timing = get('CharacterClipTiming');
  assert.equal(timing.segment.id, 'original');
  assert.equal(timing.clip, undefined);
  await act(() => controls.render(createElement(Timing, { key: 'path' })));
  assert.deepEqual(fields.map(field => [field.value, field.unit]), [[1, '×'], [3, 's']]);
  await act(async () => fields[1].change(1.5));
  const retimed = commands.pop().cinematography.objects[0];
  assert.deepEqual(retimed.clips, scene.cinematography.objects[0].clips);
  assert.equal(retimed.segments[0].keys[1].time, 1500);
  await act(() => controls.unmount());
  await act(() => get('VideoExportControls').begin());
  await act(() => get('VideoExportControls').confirm());
  assert.equal(commands.pop().endMs, 6000);
});

test('stretching an SDK clip keeps implicit source time and leaves its overlapping motion intact', () => {
  const scene = project();
  const sequence = scene.cinematography;
  const tracks = sequence.objects;
  const entries = timelineClips([], tracks, [], []);
  const clip = entries.find(item => item.object.clipId);
  const plan = timelineClipEdit(entries, new Set([clip.key]), clip, [], tracks, [], [], scene.webScene.durationMs);
  assert.equal(plan.bounds.max, 6000);
  sequence.objects = plan.apply(() => {}, { startMs: 0, durationMs: 5000 }, 'right').objects;
  assert.equal(webFrame(scene, 2500).actions[0].localMs, 400);
  assert.deepEqual(sequence.objects[0].keys, tracks[0].keys);
});

test('the Web editor fills both viewport shapes and maps picks through the crop while previews fit the full frame', async t => {
  const { createWebViewport } = require('../src/renderer/web-scene/web-viewport');
  const scene = project();
  const requests = [];
  const errors = [];
  const crops = [];
  let holdPreview = false;
  const held = [];
  let pageBounds;
  const resize = new Map();
  global.window = Object.assign(new EventTarget(), { innerWidth: 1920, innerHeight: 1080 });
  global.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(canvas) { resize.set(canvas, this.callback); }
    disconnect() {}
  };
  global.document = Object.assign(new EventTarget(), { createElement: () => ({
    style: {}, sandbox: { add() {} }, children: [], append(child) { this.children.push(child); },
    remove() { this.removed = true; },
    contentWindow: { postMessage(request) {
      requests.push(request);
      const { session, version, requestId } = request;
      const type = { 'scene.init': 'scene.ready', 'frame.render': 'frame.ready', 'scene.pick': 'scene.picked' }[request.type];
      const data = { session, version, requestId, type, objectId: 'lamp' };
      if (type === 'scene.ready') data.previewResize = true;
      if (request.frame?.showObjectNames) data.labelAnchors = [['lamp', 0.25, 0.5]];
      if (request.frame?.previewObjectId && request.frame.camera === 'page') data.bounds = pageBounds;
      if (request.frame?.previewObjectId) data.previewType = request.frame.previewObjectId === 'lamp' ? 'mesh' : 'group';
      const reply = () => window.dispatchEvent(Object.assign(new Event('message'), { source: this, data }));
      if (holdPreview && request.frame?.view?.yaw === 20) held.push(reply);
      else queueMicrotask(reply);
    } }
  }) });
  const canvas = (width, height) => ({ width, height, offsetTop: 0, offsetLeft: 0,
    getBoundingClientRect() { return { left: 0, top: 0, right: this.width, bottom: this.height, width: this.width, height: this.height }; },
    getAttribute() {}, before(element) { this.layer = element; } });
  const editor = canvas(800, 720);
  const preview = canvas(800, 600);
  const view = scene.cinematography.cameras[0].view;
  let editorView = view;
  const viewport = createWebViewport(editor, scene.webScene, () => scene, () => editorView,
    () => false, () => undefined, error => errors.push(error), ratio => crops.push(ratio));
  t.after(() => {
    viewport.destroy();
    delete global.window;
    delete global.document;
    delete global.ResizeObserver;
  });
  let completed = 0;
  viewport.preview([{ canvas: preview, cameraId: 'wide', binding: { follow: { id: 'lamp' }, lookAt: 'lamp' }, cover: true, view: { ...view, yaw: 20 }, onFrame() { completed++; } }]);
  viewport.animate(1000, []);
  viewport.animate(1750, [{ id: 'lamp', position: [2, 3, 4], rotation: [0, 0, 0] }]);
  const wait = () => new Promise(resolve => setImmediate(resolve));
  await wait();
  assert.equal(viewport.coverFrame(), undefined, 'leaving before the Web scene is ready keeps the saved cover');
  preview.layer.children[0].getBoundingClientRect = () => ({ left: 0, top: 75, right: 800, bottom: 525 });
  editor.layer.children[0].getBoundingClientRect = () => ({ left: -240, top: 0, right: 1040, bottom: 720 });
  await Promise.all([editor, preview].map(item => item.layer.children[0].onload()));
  await wait();
  const frames = requests.filter(r => r.frame).map(r => r.frame);
  assert.deepEqual(viewport.coverFrame(), { sourceHash: scene.webScene.sourceHash, frame: frames[1],
    crop: { left: 0, top: 0, right: 1, bottom: 1 } }, 'the exit cover uses the rendered shot without letterboxing');
  assert.deepEqual(frames.map(f => f.view.yaw), [5, 20]);
  assert.equal(frames[0].follow, undefined);
  assert.deepEqual(frames[1].follow, { id: 'lamp', position: [2, 3, 4] });
  assert.equal(frames[1].lookAt, 'lamp');
  assert.equal(completed, 1);
  assert.deepEqual(frames.map(f => f.view.fov), [50, 50]);
  assert.deepEqual(frames.map(f => f.timeMs), [1750, 1750]);
  assert.ok(frames.every(f => f.objects[0].position[1] === 3));
  assert.deepEqual(requests.filter(r => r.frame).map(r => r.previewSize), [undefined, { width: 800, height: 450 }]);
  const beforeEditorOrbit = requests.length;
  editorView = { ...view, yaw: 12 };
  viewport.invalidate();
  await wait();
  assert.deepEqual(requests.slice(beforeEditorOrbit).map(r => r.frame?.view?.yaw), [12],
    'orbiting a paused editor only redraws the editor at the same playhead');
  assert.deepEqual(requests.at(-1).objectUpdates, [], 'an editor camera change carries no unchanged object data');
  assert.equal(completed, 1);
  await t.test('a busy Web editor draws trajectory guides only from completed orbit frames', async () => {
    const { createWebOverlayCamera } = require('../src/renderer/web-scene/web-editor-camera');
    const { eye } = require('../dist/node/shared/camera-geometry');
    const page = canvas(1600, 700);
    const deviceCanvas = { id: 'guide-camera', width: 1600, height: 700, addEventListener() {} };
    const app = new pc.AppBase(deviceCanvas);
    app.init({ graphicsDevice: new pc.NullGraphicsDevice(deviceCanvas), resourceHandlers: [],
      componentSystems: [pc.CameraComponentSystem] });
    const orbit = new pc.Entity('Orbit', app);
    orbit.addComponent('camera', { fov: view.fov });
    app.root.addChild(orbit);
    orbit.setPosition(...eye(view));
    const overlay = createWebOverlayCamera(app, orbit);
    const shown = [];
    app.render = () => shown.push({ position: overlay.camera.getPosition().clone(), fov: overlay.camera.camera.fov });
    let requested = view;
    const stage = createWebViewport(page, scene.webScene, () => scene, () => requested, () => false,
      () => undefined, assert.fail, overlay.resize, undefined, frame => overlay.present(frame.view));
    async function orbitTo(yaw) {
      requested = { ...view, yaw, fov: 35 };
      orbit.setPosition(...eye(requested));
      stage.invalidate();
      await wait();
      return orbit.getPosition().clone();
    }
    try {
      await page.layer.children[0].onload();
      stage.invalidate();
      await wait();
      assert.deepEqual(app.systems.camera.cameras, [overlay.camera.camera], 'Only the displayed pose renders the guides');
      assert.equal(shown.length, 1);
      holdPreview = true;
      const pendingPosition = await orbitTo(20);
      await orbitTo(27);
      const finalPosition = await orbitTo(42);
      assert.equal(held.length, 1);
      assert.equal(shown.length, 1, 'Dragging ahead of the page keeps the previous trajectory projection');
      assert.ok(overlay.camera.getPosition().equals(shown[0].position));
      assert.equal(overlay.camera.camera.fov, shown[0].fov, 'A queued lens change must wait with its pose');
      held.shift()();
      await wait();
      assert.deepEqual(shown.slice(1).map(f => f.position), [pendingPosition, finalPosition],
        'Draw the acknowledged intermediate view, then the last view requested before release');
      const expectedFov = Math.atan(Math.tan(35 * Math.PI / 360) * 7 / 9) * 360 / Math.PI;
      assert.ok(shown.slice(1).every(f => Math.abs(f.fov - expectedFov) < 1e-6), 'Crop the acknowledged lens to the editor');
      assert.ok(orbit.getPosition().equals(finalPosition), 'Frame replies preserve accumulated orbit input');
    } finally {
      holdPreview = false;
      stage.destroy();
      app.destroy();
    }
  });
  assert.equal(viewport.snapshot().editor.selectedId, 'lamp');
  assert.deepEqual([editor.layer.style.width, editor.layer.style.height, editor.layer.style.left, editor.layer.style.top],
    ['1280px', '720px', '-240px', '0px']);
  assert.deepEqual([preview.layer.style.width, preview.layer.style.height, preview.layer.style.left, preview.layer.style.top],
    ['800px', '450px', '0px', '75px']);
  const beforePreviewResize = requests.length;
  preview.width = 400;
  resize.get(preview)();
  await wait();
  assert.deepEqual(requests.slice(beforePreviewResize).map(r => r.previewSize), [{ width: 400, height: 225 }],
    'a smaller preview redraws only its drawing buffer at the new size');
  assert.equal(preview.layer.children[0].width, '1280', 'the authored logical viewport keeps its size');
  preview.width = 800;
  resize.get(preview)();
  await wait();
  assert.equal(await viewport.pick(-1, 360), undefined);
  assert.equal(await viewport.pick(80, 360), 'lamp');
  const beforeResize = viewport.pick(80, 360);
  Object.assign(editor, { width: 1600, height: 700 });
  resize.get(editor)();
  assert.equal(await beforeResize, undefined);
  assert.deepEqual([editor.layer.style.width, editor.layer.style.height, editor.layer.style.left, editor.layer.style.top],
    ['1600px', '900px', '0px', '-100px']);
  assert.deepEqual(crops, [1, 7 / 9]);
  assert.equal(await viewport.pick(200, -1), undefined);
  assert.equal(await viewport.pick(200, 200), 'lamp');
  const picks = requests.filter(r => r.type === 'scene.pick');
  assert.deepEqual(picks.map(r => [r.x, r.y]), [[0.25, 0.5], [0.25, 0.5], [0.125, 1 / 3]]);
  const pending = viewport.pick(200, 300);
  scene.revision++;
  assert.equal(await pending, undefined);
  const inspector = canvas(256, 144);
  const types = [];
  const lamp = viewport.inspectObject('lamp', inspector, value => errors.push(value), type => types.push(type));
  await inspector.layer.children[0].onload();
  await wait();
  const shot = viewport.snapshot();
  assert.equal(shot.objectPreview.selectedId, 'lamp');
  assert.equal(shot.objectPreview.timeMs, 1750);
  assert.equal(shot.previews.length, 1);
  assert.deepEqual(requests.find(r => r.frame?.previewObjectId)?.previewSize, { width: 256, height: 144 });
  const thumbnail = requests.find(r => r.frame?.previewObjectId)?.frame;
  assert.deepEqual(thumbnail.view.target, [2, 3, 4]);
  assert.equal(thumbnail.selectedId, undefined);
  const beforeOrbit = requests.length;
  lamp.update({ yaw: 71, pitch: -20, zoom: 2, x: 0, y: 0 });
  await wait();
  assert.equal(requests.length, beforeOrbit + 1);
  assert.equal(requests.at(-1).frame.view.yaw, 71);
  assert.equal(requests.at(-1).frame.view.pitch, -20);
  assert.equal(requests.at(-1).frame.view.distance, thumbnail.view.distance);
  assert.ok(requests.at(-1).frame.view.fov < thumbnail.view.fov);
  assert.deepEqual(requests.at(-1).frame.view.target, [2, 3, 4]);
  lamp.update({ yaw: 71, pitch: -20, zoom: 2, x: 0.12, y: -0.05 });
  await wait();
  assert.notDeepEqual(requests.at(-1).frame.view.target, [2, 3, 4]);
  assert.deepEqual(viewport.snapshot().editor, shot.editor);
  assert.deepEqual(types, ['mesh']);
  assert.ok(requests.filter(r => r.frame).every(r => r.realtime));
  const start = requests.length;
  const beforeHold = completed;
  holdPreview = true;
  for (const time of [1800, 1850, 1900]) {
    viewport.animate(time, [], false);
    await wait();
  }
  assert.equal(held.length, 1);
  assert.equal(completed, beforeHold);
  assert.equal(viewport.coverFrame().frame.timeMs, 1750, 'an in-flight render must not replace the displayed frame');
  assert.equal(viewport.snapshot().editor.timeMs, 1750);
  holdPreview = false;
  held[0]();
  await wait();
  assert.deepEqual(requests.slice(start).filter(r => r.frame?.view?.yaw === 20).map(r => r.frame.timeMs), [1800, 1900]);
  assert.equal(viewport.snapshot().previews[0].timeMs, 1900);
  assert.equal(completed, beforeHold + 2);
  viewport.animate(1950, [], true);
  await wait();
  assert.equal(viewport.snapshot().editor.timeMs, 1950);
  viewport.preview([]);
  await wait();
  editor.layer.children[0].getBoundingClientRect = () => ({ left: 0, top: -100, right: 1600, bottom: 800 });
  assert.deepEqual(viewport.coverFrame().crop, { left: 0, top: 1 / 9, right: 1, bottom: 8 / 9 },
    'closing the shooting preview restores the editor crop');
  assert.equal(viewport.coverFrame().frame.timeMs, 1950);
  assert.equal(preview.layer.removed, true);
  assert.equal(inspector.layer.removed, undefined);
  const previous = inspector.layer;
  scene.webScene.objects.push({ ...scene.webScene.objects[0], objectId: 'chair' });
  const chair = viewport.inspectObject('chair', inspector, value => errors.push(value), type => types.push(type));
  lamp.dispose();
  assert.equal(previous.removed, true);
  await inspector.layer.children[0].onload();
  await wait();
  assert.equal(viewport.snapshot().objectPreview.selectedId, 'chair');
  assert.deepEqual(types, ['mesh', 'group']);
  assert.equal(requests.find(r => r.frame?.previewObjectId === 'chair').frame.view.yaw, 24);
  assert.equal(requests.find(r => r.frame?.previewObjectId === 'chair').frame.view.fov, thumbnail.view.fov);
  scene.webScene.camera = 'page';
  pageBounds = [0, 0, 1, 1];
  viewport.invalidate();
  await wait();
  const { initialPreviewPose } = require('../src/renderer/preview/object-preview-pose');
  pageBounds = [0.4, 0.3, 0.6, 0.7];
  chair.update({ ...initialPreviewPose, yaw: 90 });
  await wait();
  assert.ok(inspector.layer.children[0].style.transform.endsWith('scale(1)'),
    'A narrower side profile must not change the page preview magnification');
  for (const zoom of [0.5, 2]) {
    const beforeZoom = requests.length;
    chair.update({ ...initialPreviewPose, zoom });
    await wait();
    const shift = (1 - zoom) * 50;
    assert.ok(inspector.layer.children[0].style.transform.endsWith(`translate(${shift}%, ${shift}%) scale(${zoom})`));
    if (zoom === 2) assert.equal(requests.length, beforeZoom, 'CSS-only magnification reuses the painted frame');
  }
  chair.dispose();
  assert.equal(inspector.layer.removed, true);
  assert.equal(viewport.snapshot().objectPreview, undefined);
  scene.webScene.cameraSpace = '2d';
  const planarCanvas = Object.assign(new EventTarget(), canvas(800, 720), { setPointerCapture() {} });
  const planar = createWebViewport(planarCanvas, scene.webScene, () => scene, () => editorView,
    () => false, () => undefined, error => errors.push(error), () => {});

  const { bindViewportDrag } = require('../src/renderer/viewport-controls/orbit-drag');
  const navigation = new AbortController();
  bindViewportDrag(planarCanvas, planar.pan, navigation.signal);
  t.after(() => navigation.abort());
  planar.animate(1054, []);
  await planarCanvas.layer.children[0].onload();
  await wait();
  const readLabel = () => planar.labels(new Set(['lamp']))[0];
  assert.deepEqual(readLabel(), { entity: 'lamp', name: 'Desk lamp', selected: true, x: 80, y: 360 });
  function pointer(type, x, y) {
    planarCanvas.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y }));
  }
  const startPan = requests.length;
  pointer('pointerdown', 425, 185);
  pointer('pointermove', 427, 186);
  assert.equal(readLabel().x, 80, 'click jitter keeps the page still');
  pointer('pointermove', 465, 160);
  pointer('pointerup', 465, 160);
  assert.deepEqual([planarCanvas.layer.style.left, planarCanvas.layer.style.top], ['-200px', '-25px']);
  assert.deepEqual([readLabel().x, readLabel().y], [120, 335], 'the page and its label translate by the same screen pixels');
  assert.equal(requests.length, startPan, 'editor navigation does not reframe the authored scene');
  assert.equal(await planar.pick(120, 335), 'lamp');
  assert.deepEqual([requests.at(-1).x, requests.at(-1).y], [0.25, 0.5], 'the translated object still picks at its original page position');
  const previousWheelEvent = global.WheelEvent;
  global.WheelEvent = { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 };
  t.after(() => {
    if (previousWheelEvent) global.WheelEvent = previousWheelEvent;
    else delete global.WheelEvent;
  });
  function wheel(deltaY, deltaMode = 0) {
    const event = Object.assign(new Event('wheel', { cancelable: true }), { deltaMode, deltaY, clientX: 200, clientY: 310 });
    planarCanvas.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const beforeWheel = requests.length;
  const double = Math.log(2) / 0.002;
  assert.equal(wheel(-double / 16, 1), true);
  assert.equal(planarCanvas.layer.style.width, '2560px');
  assert.deepEqual([readLabel().x, readLabel().y], [40, 360], 'the label scales around the cursor after panning');
  assert.equal(requests.length, beforeWheel, 'wheel zoom only changes the editing surface');
  assert.equal(await planar.pick(40, 360), 'lamp');
  assert.deepEqual([requests.at(-1).x, requests.at(-1).y], [0.25, 0.5]);
  await planar.pick(200, 310);
  assert.deepEqual([requests.at(-1).x, requests.at(-1).y], [400 / 1280, 335 / 720], 'the page point under the cursor stays fixed');
  assert.equal(wheel(double), true);
  assert.deepEqual([readLabel().x, readLabel().y], [120, 335]);
  planar.showNames(false);
  await wait();
  assert.equal(requests.at(-1).frame.showObjectNames, undefined);
  assert.deepEqual(planar.labels(new Set()), []);
  planar.destroy();
  assert.equal(wheel(-100), false, 'closing the editor releases its wheel handler');
  assert.deepEqual(errors, []);
});

test('object thumbnails fit the measured pivot and reframe animated geometry on seeks without editing the source', () => {
  const { webObjectPreview } = require('../src/renderer/web-scene/web-object-preview');
  const scene = project();
  const source = webFrame(scene, 1000);
  const lamp = source.objects[0];
  source.objects.push({ ...lamp, objectId: 'bulb', parentId: lamp.objectId },
    { ...lamp, objectId: 'table' });
  source.follow = { id: 'table', position: [1, 2, 3] };
  source.lookAt = 'table';
  const original = structuredClone(source);
  const preview = webObjectPreview('lamp', 16 / 9);
  const frame = preview.frame(source);
  assert.equal(frame.previewObjectId, 'lamp');
  assert.deepEqual(frame.objects.map(o => o.visible), [true, true, false]);
  assert.equal(frame.follow, undefined);
  assert.equal(frame.lookAt, undefined);
  const box = { previewBox: [[-2, 1, -2], [4, 11, 2]] };
  assert.equal(preview.measure(frame, box), true);
  assert.deepEqual(preview.frame(source).view.target, [1, 6, 0]);
  assert.equal(preview.measure(frame, box), false);
  assert.equal(preview.measure({ ...frame, timeMs: 1033 }, box), false);
  assert.equal(preview.measure({ ...frame, timeMs: 1066 }, { ...box, bounds: [0, 0.2, 1.1, 0.8] }), true);
  const seek = { ...frame, timeMs: 3000 };
  assert.equal(preview.measure(seek, box), true);
  assert.equal(preview.measure(seek, box), false);
  assert.equal(preview.measure({ ...seek, revision: 2 }, box), true);
  const child = webObjectPreview('bulb', 16 / 9).frame(source);
  assert.deepEqual(child.objects.map(o => o.visible), [true, true, false]);
  assert.equal(webObjectPreview('table', 16 / 9).frame(source).objects[0].visible, false);
  assert.deepEqual(source, original);
});

test('native inspector draws only the selected hierarchy without sky or fog and restores the editor on failure', t => {
  const { createObjectPreviewPass } = require('../src/renderer/preview/object-preview-render');
  const canvas = { id: 'object-preview', width: 640, height: 360, addEventListener() {} };
  const app = new pc.AppBase(canvas);
  app.init({ graphicsDevice: new pc.NullGraphicsDevice(canvas), resourceHandlers: [],
    componentSystems: [pc.CameraComponentSystem, pc.RenderComponentSystem, pc.LightComponentSystem] });
  t.after(() => app.destroy());
  const editor = new pc.Entity('Editor', app);
  editor.addComponent('camera');
  app.root.addChild(editor);
  app.scene.fog.type = pc.FOG_EXP2;
  const atlas = new pc.Texture(app.graphicsDevice, { width: 4, height: 4 });
  app.scene.envAtlas = atlas;
  t.after(() => atlas.destroy());
  const ambient = app.scene.ambientLight;
  const box = parent => {
    const entity = new pc.Entity('Box', app);
    entity.addComponent('render', { type: 'box' });
    parent.addChild(entity);
    return entity;
  };
  const subject = box(app.root);
  const child = box(subject);
  const other = box(app.root);
  box(subject).enabled = false;
  const material = subject.render.meshInstances[0].material;
  assert.equal(material.useSkybox, true);
  const pass = createObjectPreviewPass(app, editor);
  const lens = pass.camera.camera;
  const layer = app.scene.layers.getLayerById(lens.layers[0]);
  assert.throws(() => pass.draw(subject, 16 / 9, () => {
    assert.equal(editor.camera.enabled, false);
    assert.equal(pass.camera.enabled, true);
    assert.equal(lens.fog.type, pc.FOG_NONE);
    assert.equal(material.useSkybox, false);
    assert.equal(lens.layers.length, 1);
    assert.notEqual(layer.id, pc.LAYERID_SKYBOX);
    assert.deepEqual(layer.meshInstances, [...subject.render.meshInstances, ...child.render.meshInstances]);
    assert.notEqual(app.scene.ambientLight, ambient);
    throw new Error('failed draw');
  }), /failed draw/);
  assert.equal(editor.camera.enabled, true);
  assert.equal(pass.camera.enabled, false);
  assert.equal(app.scene.ambientLight, ambient);
  assert.equal(app.scene.fog.type, pc.FOG_EXP2);
  assert.equal(material.useSkybox, true);
  assert.equal(app.scene.envAtlas, atlas);
  assert.equal(layer.meshInstances.length, 0);
  assert.equal(other.render.meshInstances[0].visible, true);
  const drawn = new Set();
  app.scene.on('prerender:layer', (camera, layer) => drawn.add(layer));
  pass.draw(other, 16 / 9, () => {
    assert.deepEqual(layer.meshInstances, other.render.meshInstances);
    app.render();
  });
  assert.deepEqual([...drawn], [layer]);
});

test('a selected object has a preview between the inspector title and visibility switch', t => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ObjectTransformInspector } = require('../src/renderer/inspector/object-transform-inspector');
  const { ObjectPreviewContext } = require('../src/renderer/preview/object-preview');
  const { WebProperties } = require('../src/renderer/web-scene/web-inspector');
  t.mock.method(require('../src/renderer/i18n/language.ts'), 'useLanguage', () => ({ t: key => key }));
  const object = { ...project().webScene.objects[0], properties: [], transform: false };
  const render = inspect => renderToStaticMarkup(createElement(ObjectPreviewContext.Provider, { value: inspect },
    createElement(ObjectTransformInspector, { object, web: object },
      createElement(WebProperties, { object, locked: false }))));
  const html = render(() => {});
  assert.match(html, /<header>Desk lamp<\/header>.*<canvas[^>]+aria-label="Desk lamp".*web.visible/);
  assert.match(html, /<span[^>]*left-2 top-2[^>]*>object<\/span>/);
  assert.doesNotMatch(render(undefined), /<canvas/);
});

test('preview wheel zoom consumes scrolling, respects limits and resets on double-click', t => {
  const { bindPreviewInput } = require('../src/renderer/preview/object-preview');
  const { initialPreviewPose } = require('../src/renderer/preview/object-preview-pose');
  const canvas = Object.assign(new EventTarget(), { clientHeight: 144 });
  const updates = [];
  const unbind = bindPreviewInput(canvas, pose => updates.push(pose));
  const previous = global.WheelEvent;
  global.WheelEvent = { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 };
  t.after(() => {
    unbind();
    if (previous) global.WheelEvent = previous;
    else delete global.WheelEvent;
  });
  function wheel(deltaY, deltaMode = 0) {
    const event = Object.assign(new Event('wheel', { cancelable: true }), { deltaY, deltaMode });
    canvas.dispatchEvent(event);
    return event;
  }
  const event = wheel(-9, 1);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.cancelBubble, true);
  assert.ok(updates.at(-1).zoom > 1);
  wheel(1, 2);
  assert.ok(Math.abs(updates.at(-1).zoom - 1) < 1e-10);
  wheel(10000);
  assert.equal(updates.at(-1).zoom, 0.25);
  wheel(-10000);
  assert.equal(updates.at(-1).zoom, 8);
  canvas.dispatchEvent(new Event('dblclick'));
  assert.deepEqual(updates.at(-1), initialPreviewPose);
  unbind();
  assert.equal(wheel(-100).defaultPrevented, false);
  assert.equal(updates.length, 5);
});

test('preview orbit keeps the initial camera distance and wheel zoom through side and overhead views', () => {
  const { initialPreviewPose, zoomPreview } = require('../src/renderer/preview/object-preview-pose');
  const { objectPreviewView } = require('../src/renderer/preview/object-preview-render');
  const points = [];
  for (const x of [-5, 7]) for (const y of [1, 3]) for (const z of [-4, 0]) points.push([x, y, z]);
  const initial = objectPreviewView(points, 16 / 9);
  for (const pose of [initialPreviewPose, zoomPreview(initialPreviewPose, -300), zoomPreview(initialPreviewPose, 200)]) {
    const base = objectPreviewView(points, 16 / 9, pose);
    for (const [yaw, pitch] of [[0, 0], [90, 0], [180, 89], [-135, -75]]) {
      const view = objectPreviewView(points, 16 / 9, { ...pose, yaw, pitch });
      assert.deepEqual([view.yaw, view.pitch], [yaw, pitch]);
      assert.deepEqual(view.target, initial.target);
      assert.equal(view.distance, initial.distance, `orbit at ${yaw}°, ${pitch}° must keep its radius`);
      assert.equal(view.fov, base.fov, 'Orbit must preserve the wheel zoom');
    }
  }
});

test('preview dragging rotates around the object, limits pitch, pans in screen space and leaves the fitted pose intact', () => {
  const { dragPreview, initialPreviewPose } = require('../src/renderer/preview/object-preview-pose');
  const { objectPreviewView } = require('../src/renderer/preview/object-preview-render');
  const points = [[-2, -2, -2], [2, 2, 2]];
  const orbit = dragPreview(initialPreviewPose, false, 0.5, 0.1);
  assert.deepEqual(orbit, { yaw: -96, pitch: 30, zoom: 1, x: 0, y: 0 });
  assert.equal(dragPreview(orbit, false, 0, 1).pitch, 89);
  assert.equal(dragPreview(orbit, false, 0, -1).pitch, -89);
  const original = objectPreviewView(points, 16 / 9, orbit);
  const offset = dragPreview({ ...orbit, zoom: 2 }, true, 0.25, 0.1);
  const pan = objectPreviewView(points, 16 / 9, offset);
  assert.deepEqual(original.target, [0, 0, 0]);
  assert.equal(original.yaw, pan.yaw);
  assert.equal(original.pitch, pan.pitch);
  assert.equal(original.distance, pan.distance);
  assert.ok(Math.abs(Math.tan(original.fov * Math.PI / 360) / Math.tan(pan.fov * Math.PI / 360) - 2) < 1e-6);
  const { cameraBasis } = require('../dist/node/shared/editor-framing');
  const { right, up } = cameraBasis(original);
  const shift = new pc.Vec3(...pan.target);
  const height = 2 * pan.distance * Math.tan(pan.fov * Math.PI / 360);
  assert.ok(Math.abs(shift.dot(right) / height + 0.25 * 16 / 9) < 1e-6);
  assert.ok(Math.abs(shift.dot(up) / height - 0.1) < 1e-6);
  assert.deepEqual(initialPreviewPose, { yaw: 24, pitch: 14, zoom: 1, x: 0, y: 0 });
});

test('page cameras with an SDK camera binding can orbit independently and other pages retain their camera', () => {
  const { webObjectPreview } = require('../src/renderer/web-scene/web-object-preview');
  const scene = project();
  scene.webScene.camera = 'page';
  const source = webFrame(scene, 0);
  const preview = webObjectPreview('lamp', 16 / 9);
  const pose = { yaw: 72, pitch: -4, zoom: 1, x: 0, y: 0 };
  const fallback = preview.frame(source, pose);
  assert.equal(fallback.camera, 'page');
  assert.deepEqual(fallback.objects[0].rotation, [18, -48, 0]);
  assert.deepEqual(source.objects[0].rotation, [0, 0, 0]);
  assert.equal(preview.measure(fallback, { previewCamera: true }), true);
  const orbit = preview.frame(source, pose);
  assert.equal(orbit.camera, 'studio');
  assert.equal(orbit.view.yaw, 72);
  assert.deepEqual(orbit.objects[0].rotation, source.objects[0].rotation);
  assert.equal(source.camera, 'page');
});

test('the project list and detail header display the same project type outside the editable name', t => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ProjectList } = require('../src/renderer/projects/project-list');
  const { ProjectHeader } = require('../src/renderer/projects/project-header');
  t.mock.method(require('../src/renderer/i18n/language.ts'), 'useLanguage', () => ({
    language: 'en', t: (key, params) => key === 'projects.type.web' ? 'Web project (' + params.name + ')' :
      key === 'projects.type.native' ? 'Native project' : key
  }));
  t.mock.method(require('../src/renderer/projects/project-cover.tsx'), 'ProjectCover', () => null);
  t.mock.method(require('../src/renderer/components/shortcut-panel.tsx'), 'ShortcutPanel', () => null);
  for (const [renderers, label] of [
    [{}, 'Native project'],
    [{ webRenderer: 'WebGL' }, 'Web project (WebGL)'],
    [{ webRenderer: 'Three.js', webRenderers: ['Three.js', 'SVG'] }, 'Web project (Three.js · SVG)']
  ]) {
    const project = { projectId: 'id', name: 'Example', objectCount: 3, updatedAt: Date.now(), ...renderers };
    const list = renderToStaticMarkup(createElement(ProjectList, { projects: [project], unavailableFiles: [] }));
    const header = renderToStaticMarkup(createElement(ProjectHeader, { project, projectMenu: 'Example' }));
    for (const markup of [list, header]) {
      assert.ok(markup.includes('title="' + label + '"'), 'The type hint should include ' + label);
      assert.ok(markup.indexOf('Example') < markup.indexOf('>' + label + '</span>'), 'The type should follow the project name');
    }
  }
});

test('playback reuses locked object rows and restores editing at the paused cursor', async t => {
  const { ObjectTimelineRows } = require('../src/renderer/timeline/object-timeline-rows');
  const { TimelineTime } = require('../src/renderer/timeline/timeline-position');
  const { TimelineClipGroup } = require('../src/renderer/timeline/timeline-clip-group');
  global.window = { HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const scene = project();
  const rows = [];
  const props = { project: scene, tracks: scene.cinematography.objects, actions: { current: {} },
    scale: 10, endMs: 6000, snapTime: Math.round,
    row(label) { rows.push(label); return null; } };
  async function render(time, playing) {
    rows.length = 0;
    const group = { selection: new Set(), shown: new Map() };
    await act(() => root.render(createElement(TimelineTime.Provider, { value: time },
      createElement(TimelineClipGroup.Provider, { value: group },
        createElement(ObjectTimelineRows, { ...props, locked: playing, showSelection: !playing })))));
  }
  await render(1000, true);
  assert.ok(rows.length);
  await render(1050, true);
  assert.equal(rows.length, 0);
  await render(1100, false);
  assert.ok(rows.length);
  await render(1200, false);
  assert.ok(rows.length);
});

test('Web action templates stay available without existing clips and use object labels', t => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ObjectTimelineRows } = require('../src/renderer/timeline/object-timeline-rows');
  t.mock.method(require('../src/renderer/i18n/language.ts'), 'useLanguage', () => ({ t: key => key }));
  const scene = project();
  const tracks = [{ ...scene.cinematography.objects[0], clips: [] }];
  const props = { project: scene, tracks, scale: 20, endMs: 6000, locked: false, actions: { current: {} },
    snapTime: Math.round, row: (label, content) => createElement('div', null, label, content) };
  const html = renderToStaticMarkup(createElement(ObjectTimelineRows, props));
  assert.match(html, /timeline.actionObjects/);
  assert.match(html, /animation.motionLibrary/);
  assert.doesNotMatch(html, /character.motionLibrary|timeline.characters/);
  assert.match(html, /Desk lamp/);
});

test('Web clip context actions duplicate and trim the selected channel at the playhead', t => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ObjectTimelineRows } = require('../src/renderer/timeline/object-timeline-rows');
  const { TimelineTime } = require('../src/renderer/timeline/timeline-position');
  t.mock.method(require('../src/renderer/i18n/language.ts'), 'useLanguage', () => ({ t: key => key }));
  const scene = project();
  scene.webScene.durationMs = 7000;
  const tracks = scene.cinematography.objects;
  let menu, saved, selection;
  const actions = { current: {
    save(next, done) { saved = next[0].clips; done(); },
    selectTrajectory(target) { selection = target; }
  } };
  const props = { project: scene, tracks, actions, scale: 20, endMs: 7000, locked: false, snapTime: Math.round,
    row(_, content) {
      const button = Children.toArray(content?.props.children).find(child => child.props?.['data-character-clip'] === 'light');
      if (button) menu = button.props.menuItems();
      return null;
    } };
  renderToStaticMarkup(createElement(TimelineTime.Provider, { value: 800 }, createElement(ObjectTimelineRows, props)));
  assert.deepEqual(menu.map(item => item.label), ['animation.duplicateClip', 'animation.trimStart', 'animation.trimEnd']);
  assert.ok(menu.every(item => !item.disabled));
  menu[0].run();
  assert.equal(saved.length, 2);
  assert.equal(saved[1].startMs, 3200);
  assert.equal(saved[1].webChannel, 'intensity');
  assert.notEqual(saved[1].id, 'light');
  assert.equal(selection.clipId, saved[1].id);
  menu[1].run();
  assert.equal(saved[0].startMs, 800);
  assert.equal(saved[0].durationMs, 2400);
  assert.deepEqual(saved[0].sourceWindow, { start: 0.25, end: 1 });
  menu[2].run();
  assert.equal(saved[0].durationMs, 800);
  assert.deepEqual(saved[0].sourceWindow, { start: 0, end: 0.25 });
  assert.equal(tracks[0].clips[0].durationMs, 3200);
});

test('the shared action library reserves character labels for explicit character bindings', t => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const { CharacterMotionLibrary } = require('../src/renderer/inspector/character-action-controls');
  t.mock.method(require('../src/renderer/i18n/language.ts'), 'useLanguage', () => ({ t: key => key }));
  const actions = [{ id: 'turn', name: 'Turn', durationMs: 1200 }];
  const models = [{ objectId: 'door', name: 'Door', actions },
    { objectId: 'actor', name: 'Actor', actions, characterBinding: { name: 'Actor' } }];
  const render = selectedId => renderToStaticMarkup(createElement(CharacterMotionLibrary, { models, selectedId, tracks: [] }));
  assert.match(render('door'), /aria-label="animation.motionLibrary"/);
  assert.match(render('actor'), /aria-label="character.motionLibrary"/);
});

test('the shared track menu can add motion over a full-length effect and restore a hidden object', t => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const { ObjectTimelineRows } = require('../src/renderer/timeline/object-timeline-rows');
  const { TimelineTime } = require('../src/renderer/timeline/timeline-position');
  t.mock.method(require('../src/renderer/i18n/language.ts'), 'useLanguage', () => ({ t: key => key }));
  const scene = project();
  const tracks = scene.cinematography.objects;
  tracks[0].keys = [];
  tracks[0].clips[0].durationMs = 6000;
  scene.webScene.objects[0].visible = false;
  let add, restore, saved, visibility;
  const actions = { current: {
    save(next) { saved = next; },
    setVisible(id, visible) { visibility = { id, visible }; }
  } };
  const props = { project: scene, tracks, actions, scale: 20, endMs: 6000, locked: false, snapTime: Math.round,
    row(label) {
      const menu = control(label, 'TimelineTrackMenu');
      if (menu) {
        add = menu.items[0];
        restore = Children.toArray(label.props.children).find(item => item.props.action === 'show')?.props;
      }
      return null;
    } };
  renderToStaticMarkup(createElement(TimelineTime.Provider, { value: 5000 }, createElement(ObjectTimelineRows, props)));
  restore.onClick();
  assert.deepEqual(visibility, { id: 'lamp', visible: true });
  assert.equal(add.disabled, false);
  add.run();
  assert.deepEqual(saved[0].segments[0].keys.map(k => k.time), [5000, 6000]);
  assert.deepEqual(saved[0].clips, tracks[0].clips);
  scene.webScene.objects[0].transform = false;
  renderToStaticMarkup(createElement(ObjectTimelineRows, props));
  assert.equal(add.disabled, true);
});

test('an explicitly selected outgoing shot keeps its own target at a cut while playback uses the incoming shot', async t => {
  const { withWebCamera, webObjectFrame } = require('../dist/node/shared/web-frame');
  const scene = project();
  delete scene.selectedObjectId;
  const first = scene.cinematography.shots[0];
  first.durationMs = 3000;
  first.follow = { id: 'lamp', origin: [0, 1, 0] };
  scene.cinematography.shots.push({ ...first, id: 'second', startMs: 3000, follow: undefined });
  global.window = Object.assign(new EventTarget(), { HTMLIFrameElement: class {}, studio: {
    onVideoExport: () => () => {}, onViewportExport: () => () => {}, onEditorStateRequest: () => () => {},
    selectCamera: async (_project, _camera, id) => { scene.timelineSelectionId = id; }
  } });
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const port = { read: () => scene.cinematography.cameras[0].view, showNames() {}, guides() {}, animate() {} };
  let tree;
  function Harness() {
    tree = CameraWorkspace({ project: scene, port, children: null });
    return null;
  }
  await act(() => root.render(createElement(Harness)));
  await act(() => control(tree, 'CameraTimeline').seekPlayhead(3000, false));
  const preview = () => control(tree, 'ShootingPreview').current;
  assert.equal(preview().binding.id, 'second');
  const { batch } = control(tree, 'CameraTimeline');
  await act(async () => {
    batch.select(new Set([batch.entries.find(item => item.shot?.shot.id === 'first').key]));
    root.render(createElement(Harness));
  });
  const outgoing = preview();
  assert.equal(outgoing.binding.id, 'first');
  const result = withWebCamera(webObjectFrame(scene, 3000), outgoing.view, outgoing.binding);
  assert.deepEqual(result.follow, { id: 'lamp', position: [3, 1, 0] });
  assert.equal(webFrame(scene, 3000).follow, undefined);
});

test('only a studio-controlled Web scene gets an editable default camera when no sequence was supplied', async t => {
  const { useCameraWorkspaceState } = require('../src/renderer/camera/camera-workspace-state');
  const scene = project();
  const authored = scene.cinematography;
  const port = { read: () => authored.cameras[0].view, showNames() {} };
  delete scene.cinematography;
  global.window = Object.assign(new EventTarget(), { HTMLIFrameElement: class {}, studio: { onVideoExport: () => () => {} } });
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  let state;
  function Harness({ camera }) {
    state = useCameraWorkspaceState({ ...scene, webScene: { ...scene.webScene, camera } }, port);
    return null;
  }
  await act(() => root.render(createElement(Harness, { camera: 'studio' })));
  assert.equal(state.cameras.length, 1);
  assert.deepEqual(state.cameras[0].view, webFrame(scene, 0).view);
  for (const camera of ['offset', 'page']) {
    await act(() => root.render(createElement(Harness, { camera })));
    assert.equal(state.cameras.length, 0);
  }
});

test('dragging a selected canvas binding writes pixels or a planar key at the playhead and cancels stale drags', async t => {
  const { bindCanvasDrag } = require('../src/renderer/web-scene/web-canvas-drag');
  const element = new EventTarget();
  let capture;
  element.setPointerCapture = id => { capture = id; };
  element.hasPointerCapture = id => capture === id;
  element.releasePointerCapture = () => { capture = undefined; };
  const calls = [];
  global.window = Object.assign(new EventTarget(), { studio: {
    moveObject: async edit => { calls.push(edit); },
    saveCinematography: async edit => { calls.push(edit); }
  } });
  const scene = project();
  scene.selectedObjectId = 'caption';
  const pose = { position: [40, 50], scale: [1, 1], rotation: 0 };
  scene.webScene.objects = [{ objectId: 'caption', visible: true, transform: true, canvas: { ...pose, layer: 0, size: [20, 10] } }];
  const drag = bindCanvasDrag(element, { project: () => scene, editable: () => true, time: () => 500, hit: () => 'caption',
    pixelsPerUnit: () => 2, redraw() {}, error() { assert.fail('Valid pixel edits should be saved.'); } });
  t.after(() => { drag.dispose(); delete global.window; });
  function emit(type, x) {
    element.dispatchEvent(Object.assign(new Event(type, {cancelable: true}), {
      button: 0, pointerId: 1, isPrimary: true, clientX: x, clientY: 0, offsetX: x, offsetY: 0
    }));
  }
  emit('pointerdown', 0);
  emit('pointermove', 40);
  assert.deepEqual(drag.pose().canvas.position, [60, 50]);
  emit('pointerup', 40);
  await new Promise(setImmediate);
  assert.deepEqual(calls.pop().webChanges, [{ objectId: 'caption', canvas: { position: [60, 50] } }]);
  assert.deepEqual(drag.pose().canvas.position, [60, 50], 'the release pose stays visible after IPC resolves but before the scene arrives');
  scene.revision++;
  assert.equal(drag.pose(), undefined, 'the new project revision takes over rendering');
  const original = { ...pose, timeMs: 0 };
  scene.cinematography.canvas = { objects: [{ id: 'caption', keys: [original] }] };
  emit('pointerdown', 0);
  emit('pointerup', 40);
  await new Promise(setImmediate);
  assert.deepEqual(calls.pop().cinematography.canvas.objects[0].keys, [original, { ...original, timeMs: 500, position: [60, 50] }]);
  scene.revision++;
  emit('pointerdown', 0);
  scene.revision++;
  emit('pointerup', 40);
  assert.equal(calls.length, 0);
});

test('canvas rotation and scale grips pivot at the displayed selection and keep edits on its track', async t => {
  const { bindCanvasDrag } = require('../src/renderer/web-scene/web-canvas-drag');
  const element = Object.assign(new EventTarget(), {
    setPointerCapture() {}, hasPointerCapture: () => false, getBoundingClientRect: () => ({ left: 10, top: 20 })
  });
  const calls = [];
  global.window = Object.assign(new EventTarget(), { studio: {
    moveObject: async edit => calls.push(edit), saveCinematography: async edit => calls.push(edit)
  } });
  const scene = project();
  const base = { position: [5, 10], scale: [1, 2], rotation: 15, size: [40, 40], layer: 1 };
  scene.webScene.objects = [{ objectId: 'lamp', canvas: base, visible: true, transform: true }];
  scene.cinematography = { cameras: [], shots: [], objects: [] };
  const drag = bindCanvasDrag(element, { project: () => scene, editable: () => true, time: () => 500,
    hit: () => undefined, rect: () => ({ left: 30, top: 40, width: 40, height: 40 }),
    pixelsPerUnit: () => 2, redraw() {}, error() { assert.fail(); } });
  t.after(() => { drag.dispose(); delete global.window; });
  function pointer(type, x, y) {
    return Object.assign(new Event(type, {cancelable:true}), { button:0, isPrimary:true, pointerId:1, clientX:x, clientY:y });
  }
  drag.press(pointer('pointerdown', 80, 80), 'rotate');
  element.dispatchEvent(pointer('pointermove', 60, 100));
  assert.equal(drag.pose().canvas.rotation, 105);
  element.dispatchEvent(pointer('pointerup', 60, 100));
  await new Promise(setImmediate);
  assert.deepEqual(calls.pop().webChanges, [{ objectId: 'lamp', canvas: { rotation: 105 } }]);
  scene.revision++;
  const key = { timeMs: 0, position: base.position, scale: base.scale, rotation: base.rotation };
  scene.cinematography.canvas = { objects: [{ id: 'lamp', keys: [key] }] };
  drag.press(pointer('pointerdown', 80, 80), 'scale');
  element.dispatchEvent(pointer('pointerup', 90, 80));
  await new Promise(setImmediate);
  assert.deepEqual(calls.pop().cinematography.canvas.objects[0].keys, [key, { ...key, timeMs: 500, scale: [1.5, 3] }]);
  scene.revision++;
  drag.press(pointer('pointerdown', 80, 80), 'rotate');
  element.dispatchEvent(pointer('pointercancel', 60, 100));
  element.dispatchEvent(pointer('pointerup', 60, 100));
  assert.equal(calls.length, 0);
});

test('planar rotation keeps the grabbed box and its grips around the rendered center through release', async t => {
  const { bindCanvasDrag } = require('../src/renderer/web-scene/web-canvas-drag');
  const { canvasHandleBox, webTransformHandles } = require('../src/renderer/web-scene/web-transform-handles');
  const scene = project();
  scene.webScene.cameraSpace = '2d';
  const rect = { left: 10, top: 40, width: 80, height: 20 };
  const updatedRect = { left: 40, top: 10, width: 20, height: 80 };
  const canvas = Object.assign(new EventTarget(), { offsetLeft: 6, offsetTop: 8, after(box) { this.box = box; },
    setPointerCapture() {}, hasPointerCapture: () => false, getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  global.document = { createElement: () => ({ style: {}, dataset: {}, append() {}, remove() {} }) };
  let saved, failSave = false, errors = 0;
  global.window = Object.assign(new EventTarget(), { studio: { async saveCinematography(edit) {
    if (failSave) throw new Error('Save failed');
    saved = edit.cinematography;
  } } });
  const handles = webTransformHandles(canvas, {}, () => {});
  const drag = bindCanvasDrag(canvas, { project: () => scene, editable: () => true, time: () => 0, hit: () => 'lamp',
    rect: () => rect, pixelsPerUnit: () => 1, pageScale: () => 2, redraw() {}, error() { errors++; },
    plane: async () => ({ normal: 2, winding: -1 }) });
  t.after(() => { handles.destroy(); drag.dispose(); delete global.document; delete global.window; });
  function pointer(type, x, y) {
    return Object.assign(new Event(type), { button: 0, pointerId: 1, isPrimary: true, clientX: x, clientY: y });
  }
  drag.press(pointer('pointerdown', 90, 40), 'rotate');
  canvas.dispatchEvent(pointer('pointermove', 60, 90));
  await new Promise(setImmediate);
  const draft = drag.pose();
  assert.deepEqual(draft.rotation.slice(0, 2), [0, 0]);
  assert.ok(Math.abs(draft.rotation[2] + 90) < 1e-9, 'a clockwise quarter turn uses the projected screen winding');
  const box = drag.legacyBox(draft, 0, scene.revision);
  assert.deepEqual(box, { width: 80, height: 20, rotation: -draft.rotation[2] });
  handles.update(updatedRect, true, box);
  assert.deepEqual(canvas.box.style, { left: '16px', top: '48px', width: '80px', height: '20px', transform: `rotate(${box.rotation}deg)` });
  const local = canvasHandleBox({ size: [40, 20], scale: [2, 1], rotation: 90 }, updatedRect);
  assert.ok(Math.abs(local.width - 80) < 1e-9 && Math.abs(local.height - 20) < 1e-9);
  assert.equal(local.rotation, 90);
  assert.equal(canvasHandleBox({ size: [40, 20], scale: [2, 1], rotation: 90 }, rect), undefined,
    'custom bounds with a different shape retain the page outline');

  canvas.dispatchEvent(pointer('pointerup', 60, 90));
  await new Promise(setImmediate);
  assert.deepEqual(drag.pose().rotation, draft.rotation);
  scene.cinematography = saved;
  scene.revision++;
  const rendered = webFrame(scene, 0).objects[0];
  assert.equal(drag.pose(), undefined);
  assert.deepEqual(drag.legacyBox(rendered, 0, scene.revision), box, 'the saved frame keeps the grips at their release angle');
  assert.equal(drag.legacyBox(rendered, 500, scene.revision), undefined);

  failSave = true;
  drag.press(pointer('pointerdown', 60, 90), 'rotate');
  canvas.dispatchEvent(pointer('pointerup', 10, 60));
  await new Promise(setImmediate);
  assert.equal(errors, 1);
  assert.equal(drag.pose(), undefined, 'a rejected save immediately restores the committed pose');
  assert.deepEqual(drag.legacyBox(rendered, 0, scene.revision), box);
});

test('legacy planar editing measures the page axes at the current frame and preserves depth', async () => {
  const { measureObjectPlane } = require('../src/renderer/web-scene/web-object-plane');
  const scene = project();
  const frame = webFrame(scene, 1054), obj = frame.objects[0];
  const plane = await measureObjectPlane(frame, obj.objectId, 1280, 720, async ({ objects }) => {
    const [x, , z] = objects[0].position;
    return { bounds: [(50 + 20*x - 2*z)/1280, (40 + 5*x + 10*z)/720, (90 + 20*x - 2*z)/1280, (60 + 5*x + 10*z)/720] };
  });
  assert.equal(plane.normal, 1);
  const [x, y, z] = plane.translate([1, 2, 3], 36, 30);
  assert.ok(Math.abs(x - 3) < 1e-8 && Math.abs(z - 5) < 1e-8);
  assert.equal(y, 2);
});

test('a quick planar drag waits for the page pick and commits at release even after pointer capture ends', async t => {
  const { bindCanvasDrag } = require('../src/renderer/web-scene/web-canvas-drag');
  const scene = project(), calls = [], pans = [];
  scene.webScene.cameraSpace = '2d';
  const element = Object.assign(new EventTarget(), { setPointerCapture() {}, hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0 }) });
  global.window = Object.assign(new EventTarget(), { studio: { saveCinematography: async edit => calls.push(edit) } });
  let resolveHit;
  const drag = bindCanvasDrag(element, { project: () => scene, editable: () => true, time: () => 1000,
    hit: () => undefined, pick: () => new Promise(resolve => { resolveHit = resolve; }),
    rect: () => ({ left: 0, top: 0, width: 100, height: 100 }), pixelsPerUnit: () => 1, pageScale: () => 2,
    plane: async () => ({ normal: 2, winding: -1, translate: ([x,y,z], dx, dy) => [x + dx/10, y - dy/10, z] }),
    pan: (x, y) => pans.push([x,y]), redraw() {}, error() { assert.fail('valid planar edit should save'); } });
  t.after(() => { drag.dispose(); delete global.window; });
  function emit(type, x, y) {
    element.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { isPrimary: true, button: 0,
      pointerId: 1, clientX: x, clientY: y, offsetX: x, offsetY: y }));
  }
  const before = webFrame(scene, 1000).objects[0].position;
  for (const id of ['lamp', undefined]) {
    emit('pointerdown', 30, 20);
    emit('pointerup', 70, 40);
    emit('lostpointercapture', 70, 40);
    emit('pointermove', 99, 99);
    resolveHit(id);
    await new Promise(setImmediate);
    scene.revision++;
  }
  assert.deepEqual(pans, [[40, 20]], 'an empty corner of the selection pans the page');
  assert.equal(calls.length, 1);
  const track = calls[0].cinematography.objects[0];
  assert.deepEqual(track.keys.find(k => k.time === 1000).position, [before[0]+2, before[1]-1, before[2]]);
  assert.deepEqual(track.clips, scene.cinematography.objects[0].clips);
  assert.deepEqual(track.keys.filter(k => k.time !== 1000), scene.cinematography.objects[0].keys);
});

test('trajectory picking and the Web line material use the cropped depth of the displayed editor frame', () => {
  const { webGuideOcclusion } = require('../src/renderer/web-scene/web-guide-occlusion');
  const { createWebOverlayCamera } = require('../src/renderer/web-scene/web-editor-camera');
  const canvas = { id: 'trajectory-depth', width: 400, height: 200, clientWidth: 200, clientHeight: 100, addEventListener() {} };
  const app = new pc.AppBase(canvas);
  app.init({ graphicsDevice: new pc.NullGraphicsDevice(canvas), resourceHandlers: [],
    componentSystems: [pc.CameraComponentSystem] });
  const guides = webGuideOcclusion(app.graphicsDevice, canvas);
  const ribbons = new pc.WideLineRenderer(app);
  const orbit = new pc.Entity('Orbit', app);
  orbit.addComponent('camera');
  app.root.addChild(orbit);
  const overlay = createWebOverlayCamera(app, orbit);
  const view = { yaw: 0, pitch: 0, target: [0, 0, 0], distance: 8 };
  const frames = [];
  app.render = () => frames.push(guides.hidden(100, 24, 6));
  try {
    guides.attach(ribbons.material);
    guides.layout({ left: 0, top: -50, width: 200, height: 200 });
    const samples = new Float32Array(16);
    samples[6] = 0.2;
    const map = { width: 4, height: 4, samples };
    overlay.present(view, guides.update(map));
    assert.ok(guides.hidden(100, 24, 6), 'The foreground surface hides the guide behind it');
    assert.equal(guides.hidden(100, 24, 4), false, 'A closer guide remains visible and pickable');
    assert.equal(guides.hidden(48, 24, 6), false, 'Visible pixels outside the silhouette stay pickable');
    assert.equal(guides.hidden(100, 75, 6), false, 'The depth mask uses a top-left origin through the crop');
    const shader = ribbons.material.shaderDesc.fragmentGLSL;
    assert.match(shader, /gl_FragCoord\.w/, 'Use perspective fragment depth across the width of lines and round caps');
    assert.equal(ribbons.material.getParameter('guideDepthMap').data.width, 4);
    overlay.present(view, guides.update(undefined));
    assert.deepEqual(frames, [true, false], 'Removing the occluder redraws the static camera and clears its old mask');
    assert.equal(ribbons.material.getParameter('guideDepthMap').data.width, 1);
  } finally {
    ribbons.destroy();
    guides.destroy();
    app.destroy();
  }
});
