const { characterAnimation } = require('./fixtures/character-animation.cjs');
const assert = require('node:assert/strict');
const { createTriangleGlb } = require('./fixtures/triangle-glb.cjs');
const { readFileSync } = require('node:fs');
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
const { bindModelClicks } = require('../src/renderer/viewport-controls/model-clicks.ts');
const { modelLabels } = require('../src/renderer/viewport-controls/model-labels.ts');
const { buildParts } = require('../src/renderer/island/model-object.ts');
const { cameraSurfacePicker } = require('../src/renderer/camera/guides/camera-surface-pick.ts');

test('timeline playback keeps the playhead at the same screen position while the ruler scrolls', () => {
  const { timelinePlayheadWindow } = require('../src/renderer/timeline/timeline-position.ts');
  const visibleWidth = 400, rightEdge = 369;
  let scrollLeft = 0;
  for (const marker of [320, 367.5, 378, 387.6, 397.1, 466.3, 502.7, 502.7]) {
    const next = timelinePlayheadWindow(marker, scrollLeft, visibleWidth);
    scrollLeft = Math.round(next.scrollLeft);
    assert.ok(Math.abs(marker - scrollLeft - Math.min(marker, rightEdge)) <= 0.5,
      `Playhead at ${marker}px must advance to the edge and stay there through skipped frames and pause`);
    assert.equal(next.animationLimitPx, marker < rightEdge ? rightEdge : undefined);
    if (marker >= rightEdge) {
      assert.equal(timelinePlayheadWindow(marker, scrollLeft, visibleWidth).animationLimitPx, undefined,
        'A rounded scroll event must not restart the independent marker animation');
    }
  }
  assert.equal(timelinePlayheadWindow(20, scrollLeft, visibleWidth).scrollLeft, 20, 'Seeking left reveals the playhead');
  assert.equal(timelinePlayheadWindow(320, 100, visibleWidth).animationLimitPx, 100 + rightEdge,
    'Playback in a scrolled viewport animates up to its visible edge');
});

test('clip trim feedback distinguishes minimum duration, neighbouring clips and the start of the timeline', () => {
  const { trimTiming } = require('../src/renderer/timeline/timeline-camera-clip.tsx');
  const shot = { id: 'a', cameraId: 'camera' };
  const clip = { shot, start: 0, end: 1000 };
  const next = { shot: { ...shot, id: 'b' }, start: 1500, end: 1700 };
  const ranges = [clip, next];
  assert.deepEqual(trimTiming(clip, ranges, 'left', -50, 0), { timing: { start: 0, end: 1000 }, limit: 'max' });
  assert.deepEqual(trimTiming(clip, ranges, 'left', 1050, 1050), { timing: { start: 999, end: 1000 }, limit: 'min' });
  assert.deepEqual(trimTiming(clip, ranges, 'right', 1700, 1700), { timing: { start: 0, end: 1500 }, limit: 'max' });
  assert.deepEqual(trimTiming(clip, ranges, 'right', 1220, 1200), { timing: { start: 0, end: 1200 }, limit: undefined });
});

test('dragging and entering a duration retime touching clips without changing their speed or keys', () => {
  const { resizeClip } = require('../dist/node/shared/clip-edit');
  const { trimTiming } = require('../src/renderer/timeline/timeline-camera-clip.tsx');
  const { shotRanges } = require('../dist/node/shared/cinematography');
  const view = { target: [1, 2, 3], yaw: 45, pitch: 10, distance: 6 };
  const shot = { id: 'a', cameraId: 'cam', startMs: 200, durationMs: 1000, motion: 'keyframes',
    rate: 2, keys: [{ at: 0, view }, { at: 1, view: { ...view, yaw: 20 } }] };
  const ranges = shotRanges([shot, { ...shot, id: 'b', startMs: 1200 },
    { ...shot, id: 'other', cameraId: 'other', startMs: 0 }]);
  const item = ranges.find(r => r.shot.id === shot.id);
  const pending = [{ time: 3800, motion: view }];
  const trim = trimTiming(item, ranges, 'right', 2766, 2766, pending);
  assert.equal(trim.timing.end, 2766);
  const resized = resizeClip(ranges, item, item.start, trim.timing.end, pending);
  assert.deepEqual(resized.map(s => [s.id, s.startMs, s.durationMs, s.rate]), [
    ['other', 0, 1000, 2], ['a', 200, 2566, 2], ['b', 2766, 1000, 2]
  ]);
  assert.deepEqual(resized.find(s => s.id === 'a').keys, shot.keys);
  assert.equal(resizeClip(ranges, item, item.start, 2800, pending), undefined, 'a shifted clip must stay clear of the pending key');
});

test('midpoint insertion only suppresses coincident motion keys on the selected clip', () => {
  const { midpointObscures } = require('../src/renderer/camera/guides/camera-guide-picking.ts');
  const insert = { clipId: 'a', insert: true };
  const midpoint = { x: 100, y: 60 };
  assert.equal(midpointObscures({ clipId: 'a' }, { x: 124, y: 60 }, insert, midpoint), true);
  assert.equal(midpointObscures({ clipId: 'a' }, { x: 125, y: 60 }, insert, midpoint), false);
  assert.equal(midpointObscures({ clipId: 'b' }, midpoint, insert, midpoint), false);
  assert.equal(midpointObscures({ clipId: 'a', station: 1 }, midpoint, insert, midpoint), false);
});

test('the label canvas leaves trajectory dots to the depth-tested pass and paints active station icons', t => {
  const { cameraGuideLabels } = require('../src/renderer/camera/guides/camera-guide-labels.ts');
  const calls = [];
  const ctx = {
    save() {}, restore() {}, translate() {}, beginPath() {}, stroke() {},
    arc: (x, y) => calls.push(['dot', x, y]),
    fill: path => calls.push([path ? 'icon' : 'fill', ctx.fillStyle]),
    fillText: number => calls.push(['station', number])
  };
  global.Path2D = class { roundRect() {} };
  global.document = {
    createElement: () => ({ style: {}, setAttribute() {}, getContext: () => ctx, after() {}, remove() {} })
  };
  t.after(() => { delete global.Path2D; delete global.document; });
  const labels = cameraGuideLabels({ after() {} }, () => {});
  t.after(() => labels.destroy());
  const guide = { colorSlot: 3 };
  const position = { x: 100, y: 80 };
  labels.point(guide, { station: 1 }, position, undefined, true);
  assert.deepEqual(calls.splice(0), [], 'A second canvas dot would show through foreground geometry');
  for (const state of [{ active: true }, { selected: true }]) {
    labels.point(guide, { station: 1, ...state }, position);
    assert.deepEqual(calls.splice(0), [['icon', '#2878ef'], ['station', '1']]);
  }
  for (const trajectory of ['character', 'light']) {
    for (const selected of [false, true]) {
      labels.point({ colorSlot: 2, trajectory }, { selected }, position);
      assert.deepEqual(calls.splice(0), [], trajectory);
    }
  }
});

test('model body clicks distinguish modifiers, double-clicks, navigation and deselection', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  global.window = new EventTarget();
  t.after(() => { delete global.window; });
  const canvas = new EventTarget(), calls = [], controller = new AbortController();
  let hit = 'a', locked = false;
  bindModelClicks(canvas, {
    blocked: () => locked, pick: () => hit,
    select: (id, toggle) => calls.push([id, toggle]),
    doubleClick: (id, toggle) => calls.push(['double', id, toggle]),
    clearModels: () => calls.push(['right'])
  }, controller.signal);
  function fire(type, fields = {}) {
    const event = Object.assign(new Event(type), { button: 0, isPrimary: true, pointerId: 1,
      shiftKey: false, ctrlKey: false, metaKey: false, clientX: 10, clientY: 10, offsetX: 10, offsetY: 10, ...fields });
    if (type === 'pointerdown') {
      const capture = Object.assign(new Event(type), { button: event.button });
      Object.defineProperty(capture, 'target', { value: canvas });
      window.dispatchEvent(capture);
    }
    canvas.dispatchEvent(event);
  }
  function click(fields) { fire('pointerdown', fields); fire('pointerup', fields); }
  click({ ctrlKey: true });
  t.mock.timers.tick(199);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  for (const modifier of ['metaKey', 'shiftKey']) {
    click({ [modifier]: true });
    t.mock.timers.tick(200);
  }
  assert.deepEqual(calls.splice(0), [['a', false], ['a', true], ['a', true]]);
  click(); click(); fire('dblclick');
  t.mock.timers.tick(200);
  assert.deepEqual(calls.splice(0), [['double', 'a', false]]);
  click(); click({ button: 2 });
  t.mock.timers.tick(200);
  assert.deepEqual(calls.splice(0), [['right']]);
  fire('pointerdown', { button: 2 }); fire('pointermove', { clientX: 30 }); fire('pointerup', { button: 2 });
  assert.deepEqual(calls, []);
  click(); hit = undefined; click({ shiftKey: true }); t.mock.timers.tick(200);
  assert.deepEqual(calls.splice(0), [[null, false]]);
  hit = 'b'; click(); locked = true; t.mock.timers.tick(200);
  locked = false; click(); controller.abort(); t.mock.timers.tick(200);
  assert.deepEqual(calls, []);
});

test('model labels select only their own object for pointer and keyboard activation', t => {
  let button, inert = false;
  global.document = { createElement: () => ({
    style: {}, dataset: {}, append: node => { button = node; }, contains: node => node === button,
    closest: () => inert ? {} : null, toggleAttribute: (_, value) => { inert = value; }, setAttribute() {}
  }) };
  t.after(() => { delete global.document; });
  const selected = [], entity = {};
  const labels = modelLabels({ after() {} }, {
    selected: () => undefined, select: (...args) => selected.push(args)
  });
  const visible = new Set([{ entity, name: 'B', x: 5, y: 10, height: 4, width: 6 }]);
  labels.render(visible, true);
  for (const event of [{ shiftKey: true }, { metaKey: true }, { ctrlKey: true }, { detail: 0 }])
    button.onclick({ ...event, stopPropagation() {} });
  assert.deepEqual(selected, [[entity], [entity], [entity], [entity]]);
  assert.equal(button.dataset.refId, undefined, 'Reference picking must hit the scene at the pointer instead of using the label owner');
  assert.ok(labels.contains(button), 'A label in this viewport routes to its scene picker');
  assert.equal(labels.contains({}), false, 'Controls outside the label layer do not route to the scene picker');
  labels.render(visible, false);
  assert.equal(labels.contains(button), false, 'An inert label layer cannot be picked');
});

test('outdoor water and clouds request ambient frames while a clear dry scene stays idle', t => {
  const { outdoorEnvironment } = require('../src/renderer/island/environment.ts');
  const canvas = { id: 'outdoor-cadence', width: 64, height: 64 };
  const app = new pc.AppBase(canvas);
  app.init({ graphicsDevice: new pc.NullGraphicsDevice(canvas), resourceHandlers: [],
    componentSystems: [pc.CameraComponentSystem, pc.LightComponentSystem, pc.RenderComponentSystem, pc.ScriptComponentSystem] });
  const camera = new pc.Entity('Editor camera', app);
  camera.addComponent('camera');
  app.root.addChild(camera);
  const environment = outdoorEnvironment(app, camera);
  t.after(() => { environment.destroy(); app.destroy(); });

  function requestedFrames(settings) {
    environment.apply({ hour: 12, ...settings });
    let count = 0;
    for (let i = 0; i < 120; i++) {
      app.renderNextFrame = false;
      app.fire('update', 1 / 120);
      if (app.renderNextFrame) count++;
    }
    return count;
  }

  assert.equal(requestedFrames({ cloudCoverage: 0 }), 0);
  assert.equal(requestedFrames({ cloudCoverage: 0, waterLevel: 0 }), 30);
  assert.equal(requestedFrames({ cloudCoverage: 0.42 }), 30);
  assert.equal(requestedFrames({ cloudCoverage: 0.42, waterLevel: -0.62 }), 30);
  assert.equal(requestedFrames({ cloudCoverage: 0 }), 0, 'Removing both effects should stop ambient redraws');
  app.renderNextFrame = true;
  app.fire('update', 1 / 120);
  assert.equal(app.renderNextFrame, true, 'An explicit edit or timeline redraw must survive an idle update');
});

test('material picking and outlining identify the visible part in batched and articulated geometry', () => {
  const { modelReference, resolvePartReference, serializeDraft } = require('../src/renderer/agents/agent-references.ts');
  const canvas = { id: 'selection', width: 32, height: 32 };
  const app = new pc.AppBase(canvas);
  app.init({ graphicsDevice: new pc.NullGraphicsDevice(canvas), componentSystems: [pc.RenderComponentSystem], resourceHandlers: [] });
  try {
    const parts = ['left', 'right'].map((key, i) => ({ key, offset: [i * 3, 0, 0],
      geometry: { kind: 'primitive', form: 'box', size: [1, 1, 1] }, color: '#808080' }));
    const project = { modeling: { objects: [{ objectId: 'pair', name: 'Pair', parts }] } };
    for (const articulated of [false, true]) {
      const model = buildParts(app, parts, articulated);
      app.root.addChild(model.root);
      const pick = cameraSurfacePicker(() => [model.root]);
      for (const part of parts) {
        const ray = new pc.Ray(new pc.Vec3(part.offset[0], 0, 5), new pc.Vec3(0, 0, -1));
        const hit = pick(ray);
        const direct = model.partAt(hit.instance);
        const triangle = pick(ray, [model.root], hit.instance);
        const target = modelReference('pair', direct ?? model.partAt(triangle.instance, triangle.index));
        const draft = resolvePartReference(project, new Map(), target.ownerId, target.id);
        assert.equal(serializeDraft([draft]), `@Pair · ${part.key} [part="${part.key}", objectId="pair"]`);
        assert.equal(model.partAt(hit.instance, hit.index), part.key);
        const outline = model.outlinePart(part.key);
        assert.equal(outline.entity.render.meshInstances[0].aabb.center.x, part.offset[0]);
        assert.equal(pick(ray).instance, hit.instance);
        outline.release?.();
      }
      model.destroy();
    }
  } finally { app.destroy(); }
});

function objectControlsFixture(t, resourceHandlers = []) {
  const canvas = Object.assign(new EventTarget(), {
    id: 'viewport-controls', style: {}, width: 200, height: 200, clientWidth: 200, clientHeight: 200,
    after() {}, focus() {}, hasPointerCapture: () => false, setPointerCapture() {}, releasePointerCapture() {}
  });
  const app = new pc.AppBase(canvas);
  app.init({ graphicsDevice: new pc.NullGraphicsDevice(canvas),
    componentSystems: [pc.RenderComponentSystem, pc.CameraComponentSystem], resourceHandlers });
  t.after(() => app.destroy());
  const sent = [];
  global.window = Object.assign(new EventTarget(), { studio: {
    moveObject: async command => sent.push(command), selectObject: async (...args) => sent.push(args)
  } });
  global.document = Object.assign(new EventTarget(), {
    body: { appendChild() {} },
    createElement: () => ({ style: {}, remove() {}, after() {}, setAttribute() {}, getContext() { return {}; } })
  });
  canvas.ownerDocument = document;
  global.Image = class {};
  global.cancelAnimationFrame = () => {};
  t.after(() => { delete global.window; delete global.document; delete global.Image; delete global.cancelAnimationFrame; });
  const camera = new pc.Entity('editor', app);
  camera.addComponent('camera');
  app.root.addChild(camera);
  camera.setPosition(1, 4, 8);
  camera.lookAt(pc.Vec3.ZERO);
  const objects = [{ objectId: 'a', name: 'A', size: [1, 1, 1], position: [0, 0, 0] },
    { objectId: 'b', name: 'B', size: [1, 1, 1], position: [2, 0, 0] }];
  const entities = new Map(objects.map(obj => {
    const entity = new pc.Entity(obj.name, app);
    app.root.addChild(entity);
    entity.addComponent('render', { type: 'box' });
    entity.setPosition(...obj.position);
    return [obj.objectId, entity];
  }));
  return { app, camera, canvas, objects, entities, sent };
}

test('generation inspection outlines only the local object and leaves the task selection and handles alone', t => {
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { worldFront } = require('../src/renderer/viewport/editor-visibility.ts');
  const { app, camera, canvas, entities, sent } = objectControlsFixture(t);
  const project = { generating: true, selectedObjectId: 'a' };
  const outlined = t.mock.method(pc.OutlineRenderer.prototype, 'addEntity');
  const controls = objectControls(app, camera, canvas, {
    project: () => project, entity: id => entities.get(id), subjects: () => entities.values(), invalidate() {}
  });
  try {
    controls.sync();
    assert.equal(outlined.mock.callCount(), 0);
    controls.setInspectionObject('b');
    controls.sync();
    assert.ok(outlined.mock.callCount() > 0);
    assert.ok(outlined.mock.calls.every(call => call.arguments[0] === entities.get('b')));
    assert.ok(controls.gizmos.every(gizmo => !gizmo.nodes.length));
    assert.deepEqual(sent, []);
    assert.equal(project.selectedObjectId, 'a');
    controls.setInspectionObject(undefined);
    assert.equal(app.root.findByName('OutlineCamera').enabled, false);
    project.generating = false;
    controls.sync();
    assert.equal(outlined.mock.calls.at(-1).arguments[0], entities.get('a'));

    const b = entities.get('b');
    b.setLocalScale(2, 1, 1);
    assert.deepEqual(worldFront(b, [1, 0, 1]), [1, 0, 1], 'Native inspection keeps the same 45-degree front as Web');
  } finally { controls.destroy(); }
});

test('camera and object controls pick the short rotation arrows and isolate the active drag', t => {
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { cameraGuideTransform } = require('../src/renderer/camera/guides/camera-guide-edit.ts');
  const { hitsTransformHandle } = require('../src/renderer/camera/guides/camera-guide-picking.ts');
  const { transformDelta } = require('../src/renderer/viewport-controls/transform-gizmos.ts');
  const { app, camera, canvas, entities } = objectControlsFixture(t);
  const controls = objectControls(app, camera, canvas, {
    project: () => ({ selectedObjectId: 'a' }), entity: id => entities.get(id), subjects: () => entities.values(),
    invalidate() {}
  });
  const guide = cameraGuideTransform(app, camera);
  const changes = [];
  try {
    controls.sync();
    guide.update({ id: 'shot', mode: 'station', context: {}, view: { yaw: 0, pitch: 0, distance: 4, target: [0, 0, -4] },
      change: (_view, preview) => changes.push(preview), cancel() {} });
    for (const [move, rotate] of [controls.gizmos, guide.gizmos]) {
      move.prerender();
      rotate.prerender();
      assert.ok(move.axisGap > move.axisLineLength, 'Translation arrows leave the center clear');
      assert.ok(move._shapes.z.entity.up.z > 0.99, 'The green arrow points into the camera-facing Z half-space');
      for (const key of ['x', 'y', 'z']) {
        const arc = rotate._shapes[key];
        const transform = arc.entity.getWorldTransform();
        const point = degrees => {
          const angle = degrees * Math.PI / 180;
          return new pc.Vec3(rotate.xyzRingRadius * Math.cos(angle), 0, rotate.xyzRingRadius * Math.sin(angle));
        };
        const ray = degrees => new pc.Ray(transform.transformPoint(point(degrees).add(pc.Vec3.UP)),
          transform.transformVector(pc.Vec3.DOWN).normalize());
        const handle = [{ enabled: true, root: rotate.root, intersectShapes: [arc] }];
        assert.ok(hitsTransformHandle(ray(45), handle), 'The visible ' + key + ' arc is draggable');
        assert.equal(hitsTransformHandle(ray(145), handle), false, 'The missing portion of the ring is free');
        assert.equal(arc.meshInstances[1].visible, false);
      }
      assert.equal(rotate._shapes.f.entity.enabled, false);
      assert.equal(rotate._shapes.xyz.entity.enabled, false);
      assert.equal(move._shapes.xy.entity.render.enabled, false);
    }
    const [move, rotate] = guide.gizmos;
    const arc = rotate._shapes.y;
    const screenAt = degrees => {
      const angle = degrees * Math.PI / 180;
      const pt = new pc.Vec3(Math.cos(angle), 0, Math.sin(angle)).mulScalar(rotate.xyzRingRadius);
      return camera.camera.worldToScreen(arc.entity.getWorldTransform().transformPoint(pt));
    };
    const start = screenAt(45), end = screenAt(60);
    rotate.fire(pc.Gizmo.EVENT_POINTERDOWN, start.x, start.y, arc.meshInstances[0]);
    assert.equal(move.enabled, false);
    assert.equal(arc.meshInstances[1].visible, true, 'The selected axis expands to its rotation ring');
    const layer = app.scene.layers.getLayerById(arc.entity.render.layers[0]);
    assert.ok(camera.camera.layers.includes(layer.id) && layer.meshInstances.includes(arc.meshInstances[1]),
      'The visible dial belongs to a layer rendered by the editor camera');
    rotate.fire(pc.Gizmo.EVENT_POINTERMOVE, end.x, end.y);
    assert.ok(Math.abs(arc.meshInstances[1].material.getParameter('turnAngle').data - Math.PI / 12) < 0.001,
      'The highlighted quadrant follows a positive 15-degree drag in the ring plane');
    rotate.fire(pc.Gizmo.EVENT_POINTERUP, end.x, end.y);
    assert.deepEqual(changes, [true, false], 'Dragging the arc previews then saves the new camera orientation');
    assert.equal(move.enabled, true);
    assert.equal(arc.meshInstances[1].visible, false);
    guide.update({ id: 'bound-shot', mode: 'move', context: {},
      view: { yaw: 0, pitch: 0, distance: 4, target: [0, 0, -4] }, change() {}, cancel() {} });
    assert.equal(move.root.enabled, true);
    assert.equal(rotate.root.enabled, false);
    assert.equal(transformDelta('z', new pc.Vec3(0, 0, 0.407)), '-407 mm');
    assert.equal(transformDelta('y', -36.8), '-36.8°');
  } finally { guide.destroy(); controls.destroy(); }
});

test('the rotation dial uses the editor camera uniform block without redeclaring its projection', t => {
  const { rotationDial } = require('../src/renderer/viewport-controls/rotation-arrow.ts');
  const { WebglShaderProcessorGLSL } = require('playcanvas/build/playcanvas/src/platform/graphics/webgl/webgl-shader-processor-glsl.js');
  const { ShaderProcessorOptions } = require('playcanvas/build/playcanvas/src/platform/graphics/shader-processor-options.js');
  const { app } = objectControlsFixture(t);
  const device = app.graphicsDevice;
  const material = rotationDial();
  try {
    const view = new pc.UniformBufferFormat(device, [new pc.UniformFormat('matrix_viewProjection', pc.UNIFORMTYPE_MAT4)]);
    const { vertexGLSL: vshader, fragmentGLSL: fshader } = material.shaderDesc;
    const processed = WebglShaderProcessorGLSL.run(device, {
      vshader, fshader, processingOptions: new ShaderProcessorOptions(view)
    }, {});
    assert.doesNotMatch(processed.vshader, /uniform mat4 [^;]*matrix_viewProjection/,
      'A standalone projection uniform would conflict with the camera block and make the dial invisible');
    assert.match(processed.vshader, /uniform ub_view\s*\{\s*mat4 matrix_viewProjection;/);
  } finally { material.destroy(); }
});

test('camera, light, character and model arrows face the viewer and highlight only the active handle', t => {
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { cameraGuideTransform } = require('../src/renderer/camera/guides/camera-guide-edit.ts');
  const { app, camera, canvas, objects, entities } = objectControlsFixture(t);
  const project = {
    modeling: { objects: [objects[0], { ...objects[1], parts: [], actions: [{}] }], softboxes: [{ objectId: 'light' }] }
  };
  const objectsControl = objectControls(app, camera, canvas, {
    project: () => project, entity: id => entities.get(id === 'light' ? 'a' : id),
    subjects: () => entities.values(), lights: {}, invalidate() {}
  });
  const guide = cameraGuideTransform(app, camera);
  try {
    guide.update({ id: 'station', mode: 'station', context: {},
      view: { yaw: 0, pitch: 0, distance: 4, target: [0, 0, -4] }, change() {}, cancel() {} });
    for (const [kind, id] of [['camera', 'station'], ['model', 'a'], ['character', 'b'], ['light', 'light']]) {
      project.selectedObjectId = id;
      objectsControl.sync();
      const [move, rotate] = kind === 'camera' ? guide.gizmos : objectsControl.gizmos;
      const pivot = move.root.getPosition();
      let spanLines = 0;
      move._drawSpanLine = rotate._drawSpanLine = () => { spanLines++; };
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
        const side = new pc.Vec3(x, y, z);
        camera.setPosition(side.clone().mulScalar(5).add(pivot));
        camera.lookAt(pivot);
        move.prerender();
        rotate.prerender();
        for (const axis of ['x', 'y', 'z']) {
          assert.ok(move._shapes[axis].entity.up[axis] * side[axis] > 0.99, kind + ' translation faces the viewer');
          const arc = rotate._shapes[axis];
          const middle = arc.entity.getWorldTransform().transformVector(new pc.Vec3(1, 0, 1)).normalize();
          assert.ok(Math.abs(middle[axis]) < 0.001 && middle.dot(side) > 1.4, kind + ' arc occupies the visible quadrant');
        }
      }
      for (const control of [move, rotate]) {
        const mesh = control._shapes.x.meshInstances[0];
        const opacity = axis => control._shapes[axis].meshInstances[0].material.getParameter('uColor').data[3];
        assert.equal(opacity('x'), 0.4, kind + ' idle handle');
        control.fire(pc.Gizmo.EVENT_POINTERMOVE, 100, 100, mesh);
        assert.equal(opacity('x'), 1, kind + ' hovered handle');
        assert.equal(opacity('z'), 0.4, kind + ' neighboring handle');
        control.fire(pc.Gizmo.EVENT_POINTERMOVE, 100, 100);
        assert.equal(opacity('x'), 0.4, kind + ' hover exit');
      }
      const xHandle = move._shapes.x;
      move.fire(pc.Gizmo.EVENT_POINTERDOWN, 110, 100, xHandle.meshInstances[0]);
      camera.setPosition(pivot.clone().sub(new pc.Vec3(5, 5, 5)));
      camera.lookAt(pivot);
      move.prerender();
      assert.ok(xHandle.entity.up.x > 0.99, kind + ' keeps its quadrant during capture');
      assert.equal(xHandle.meshInstances[0].material.getParameter('uColor').data[3], 1, kind + ' direct press');
      assert.equal(move._shapes.y.meshInstances[0].visible, false, kind + ' hides other axes during the drag');
      move.fire(pc.Gizmo.EVENT_POINTERUP, 110, 100);
      move.prerender();
      assert.ok(xHandle.entity.up.x < -0.99, kind + ' switches sides after release');
      assert.equal(xHandle.meshInstances[0].material.getParameter('uColor').data[3], 0.4, kind + ' released handle');
      assert.equal(spanLines, 0, kind + ' does not draw viewport-wide axis lines');
    }
  } finally { guide.destroy(); objectsControl.destroy(); }
});

test('the selection menu stays beside the transform handles when a selected set extends beyond the viewport', t => {
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { app, camera, canvas, entities } = objectControlsFixture(t);
  global.HTMLElement = class { getBoundingClientRect() { return { left: 20, top: 10 }; } };
  t.after(() => { delete global.HTMLElement; });
  Object.assign(canvas, { clientWidth: 800, clientHeight: 600, getBoundingClientRect: () => ({ left: 55, top: 33 }) });
  Object.assign(app.graphicsDevice.clientRect, { width: 800, height: 600 });
  camera.camera.aspectRatio = 800 / 600;
  const set = entities.get('a');
  set.setLocalScale(40, 1, 40);
  const menu = { offsetParent: new HTMLElement(), offsetWidth: 60, offsetHeight: 34, style: {} };
  const controls = objectControls(app, camera, canvas, {
    project: () => ({ selectedObjectId: 'a' }), entity: id => entities.get(id), subjects: () => entities.values()
  });
  try {
    controls.sync();
    controls.setToolbar(menu);
    for (const x of [0, 1.8]) {
      set.setPosition(x, 0, 0);
      controls.animate();
      app.fire('update', 1 / 60);
      app.fire('prerender');
      const pivot = camera.camera.worldToScreen(set.getPosition());
      const menuCenterX = parseInt(menu.style.left) - 35 + menu.offsetWidth / 2;
      const menuTop = parseInt(menu.style.top) - 23;
      assert.equal(menu.style.visibility, 'visible');
      assert.ok(Math.abs(menuCenterX - pivot.x) < 30, 'The menu stays centered on the visible controls');
      assert.ok(menuTop > pivot.y && menuTop - pivot.y < canvas.clientHeight / 4,
        `Menu top ${menuTop} should sit below the controls at ${pivot.y} and within a quarter of the viewport height`);
    }
  } finally { controls.destroy(); }
});

test('a light shares the model handles and selection menu until the fixture is hidden', t => {
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { app, camera, canvas, entities } = objectControlsFixture(t);
  global.HTMLElement = class { getBoundingClientRect() { return { left: 0, top: 0 }; } };
  t.after(() => { delete global.HTMLElement; });
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  Object.assign(app.graphicsDevice.clientRect, { width: 200, height: 200 });
  const menu = { offsetParent: new HTMLElement(), offsetWidth: 50, offsetHeight: 24, style: {} };
  const light = entities.get('a');
  const project = { selectedObjectId: 'b', modeling: { softboxes: [{ objectId: 'light' }] } };
  let visible = true;
  const controls = objectControls(app, camera, canvas, {
    project: () => project, entity: id => id === 'light' && visible ? light : entities.get(id),
    subjects: () => entities.values(), lights: {}
  });
  try {
    controls.sync();
    assert.deepEqual(controls.gizmos.map(gizmo => gizmo.enabled), [true, true, false], 'The model starts with move and rotate');
    project.selectedObjectId = 'light';
    controls.sync();
    assert.deepEqual(controls.gizmos.map(gizmo => gizmo.enabled), [true, true, false], 'The light starts with the same open center');
    controls.setToolbar(menu);
    app.fire('update', 1 / 60);
    app.fire('prerender');
    assert.equal(menu.style.visibility, 'visible');
    const left = parseInt(menu.style.left);
    light.setPosition(1, 0, 0);
    controls.animate();
    app.fire('update', 1 / 60);
    app.fire('prerender');
    assert.ok(parseInt(menu.style.left) > left, 'The menu tracks the fixture as it moves right');
    visible = false;
    controls.sync();
    assert.ok(controls.gizmos.every(gizmo => !gizmo.nodes.length));
    app.fire('prerender');
    assert.equal(menu.style.visibility, 'hidden');
  } finally { controls.destroy(); }
});

test('dragging a followed light saves its position key through the light edit path', async t => {
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { transformedLight } = require('../src/renderer/island/light-transform.ts');
  const { app, camera, canvas, entities, sent } = objectControlsFixture(t);
  const box = { objectId: 'a', position: [0, 0, 0], target: [0, 0, -1], follow: { id: 'b', origin: [1, 2, 3] },
    positionKeys: [{ time: 0, position: [0, 0, 0] }] };
  const targets = () => [3, 2, 2];
  entities.get('a').setPosition(2, 0, -1);
  const previews = [], saves = [];
  const controls = objectControls(app, camera, canvas, {
    project: () => ({ selectedObjectId: 'a', revision: 7, modeling: { softboxes: [box] } }),
    entity: id => entities.get(id), subjects: () => entities.values(), invalidate() {},
    lights: { previewMove: (id, point) => previews.push(point),
      transform: (box, entity, op) => transformedLight(box, entity, op, 500, targets),
      save: async (box, revision) => saves.push({ box, revision }) }
  });
  try {
    controls.sync();
    const [move] = controls.gizmos;
    move.fire(pc.TransformGizmo.EVENT_TRANSFORMSTART, pc.Vec3.ZERO, 0, 0);
    move.fire(pc.TransformGizmo.EVENT_TRANSFORMMOVE, new pc.Vec3(1, 2, 3), 10, 10);
    assert.deepEqual(previews, [[3, 2, 2]]);
    assert.equal(controls.draggingLightId, 'a');
    move.fire(pc.TransformGizmo.EVENT_TRANSFORMEND);
    await Promise.resolve();
    assert.deepEqual(saves, [{ revision: 7, box: { ...box, positionKeys: [...box.positionKeys,
      { time: 500, position: [1, 2, 3] }] } }]);
    assert.deepEqual(sent, []);
  } finally { controls.destroy(); }
});

test('light rotation and uniform scale round-trip through the authored fixture parameters', t => {
  const { transformedLight } = require('../src/renderer/island/light-transform.ts');
  const { studioSoftboxes } = require('../src/renderer/island/studio-softboxes.ts');
  const { app } = objectControlsFixture(t);
  app.systems.add(new pc.LightComponentSystem(app));
  const rig = studioSoftboxes(app, () => undefined);
  const box = { objectId: 'light', name: 'Key', color: '#ffffff', intensity: 2, range: 12,
    size: [1, 2], position: [3, 4, 2], target: [-1, 0, 0], roll: 17 };
  try {
    rig.sync([box]);
    const panel = rig.panel('light');
    panel.rotate(30, 40, -25);
    const rotation = panel.getRotation().clone();
    const rotated = transformedLight(box, panel, 'rotate', 0);
    rig.sync([rotated]);
    assert.ok(Math.abs(rotation.dot(panel.getRotation())) > 0.99999, 'Aim and roll reconstruct the dragged rotation');
    panel.setLocalScale(1.5, 1.5, 1.5);
    assert.deepEqual(transformedLight(box, panel, 'scale', 0).size, [1.5, 3]);
    assert.equal(transformedLight({ ...box, type: 'point', radius: 0.4 }, panel, 'scale', 0).radius, 0.4 * 1.5);
  } finally { rig.destroy(); }
});

test('viewport hover follows the visible target and the latest pointer position', async t => {
  require.extensions['.glb'] = (module, file) => { module.exports = file; };
  t.after(() => { delete require.extensions['.glb']; });
  const { cameraGuides } = require('../src/renderer/camera/guides/camera-guides.ts');
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { app, camera, canvas, entities } = objectControlsFixture(t);
  const drawnText = [];
  const context = new Proxy({
    fillText: text => drawnText.push(text),
    measureText: text => ({ width: text.length * 6 })
  }, { get: (target, key) => target[key] ?? (() => {}) });
  t.mock.method(document, 'createElement', () => ({
    style: {}, remove() {}, after() {}, replaceChildren() {}, setAttribute() {}, getContext: () => context
  }));
  global.Path2D = class { roundRect() {} };
  const frames = new Map();
  let frameId = 0;
  global.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  global.cancelAnimationFrame = id => frames.delete(id);
  t.after(() => { delete global.Path2D; delete global.requestAnimationFrame; });
  t.mock.method(app.assets, 'load', asset => {
    asset.resource = { instantiateRenderEntity() {
      const mesh = new pc.Entity('Test camera mesh', app);
      mesh.addComponent('render', { type: 'box' });
      return mesh;
    }, destroy() {} };
    asset.fire('load');
  });
  Object.assign(app.graphicsDevice.clientRect, { width: 200, height: 200 });
  const pick = t.mock.fn(x => x < 100 ? 'a' : 'b');
  const subjects = () => entities.values();
  const controls = objectControls(app, camera, canvas, {
    project: () => ({}), entity: id => entities.get(id), subjects, pick
  });
  const lamps = [];
  function* visibleSubjects() { yield* subjects(); yield* lamps; }
  const guides = cameraGuides(app, camera, subjects, entity => entity.name.toLowerCase(), controls, undefined, visibleSubjects);
  try {
    controls.bindInput();
    const center = camera.camera.worldToScreen(pc.Vec3.ZERO);
    const outline = app.root.findByName('OutlineCamera');
    function move(dx, dy = 0) {
      canvas.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), {
        offsetX: center.x + dx, offsetY: center.y + dy, buttons: 0, pointerId: 1
      }));
    }
    function flush() {
      for (const [id, callback] of frames) { frames.delete(id); callback(); }
    }
    const view = { target: [0, 0, 0], distance: 5, yaw: 0, pitch: 0 };
    const base = { id: 'camera', interactive: true, colorSlot: 0, paths: [], points: [], view };
    const inFrontOfBox = camera.getPosition().clone().mulScalar(0.2).toArray();
    await t.test('camera stations and trajectory points clear pending and existing model hover', () => {
      for (const kind of ['camera', 'light', 'character']) {
        const marker = kind === 'camera' ? { station: 1 } : { label: '1 s' };
        const guide = { ...base, id: kind, trajectory: kind === 'camera' ? undefined : kind };
        guides.update([{ ...guide, points: [{ id: kind + '/marker', point: [0, 0, 0], ...marker }] }]);
        move(0); flush();
        assert.equal(outline.enabled, true, `The box in front of the ${kind} marker receives hover`);
        guides.update([{ ...guide, points: [{ id: kind + '/marker', point: inFrontOfBox, ...marker }] }]);
        pick.mock.resetCalls();
        move(40); flush();
        assert.equal(outline.enabled, true);
        move(30); move(0); flush();
        assert.equal(pick.mock.callCount(), 1, `Entering the ${kind} marker cancels the queued model pick`);
        assert.equal(outline.enabled, false, `The model outline clears over the ${kind} marker`);
        move(40); flush();
        assert.equal(pick.mock.callCount(), 2);
        assert.equal(outline.enabled, true, `Moving off the ${kind} marker restores the model outline`);
      }
    });

    await t.test('a visible camera mesh blocks model hover even without an editing target', () => {
      for (const body of [undefined, { id: 'camera', point: [0, 0, 0], select() {} }]) {
        guides.update([{ ...base, body }]);
        const mesh = app.root.findByName('Test camera mesh');
        const pixel = camera.camera.worldToScreen(mesh.getPosition());
        move(pixel.x - center.x, pixel.y - center.y); flush();
        assert.equal(outline.enabled, false);
        assert.equal(canvas.style.cursor, body ? 'pointer' : '');
        move(-90, -90); flush();
        assert.equal(outline.enabled, true);
      }
    });

    await t.test('camera, model and light paths use the same blues in every selection state', t => {
      const setColors = t.mock.method(pc.WideLine.prototype, 'setColors');
      const traces = [undefined, 'character', 'light'].map((trajectory, index) => ({
        ...base, id: trajectory ?? 'camera', trajectory, colorSlot: index + 2,
        paths: [[[index, 0, 0], [index, 1, 0]]], pathIds: [trajectory ?? 'camera'], pathGroups: []
      }));
      for (const [active, expected] of [[false, '#708ba8'], [true, '#2878ef']]) {
        setColors.mock.resetCalls();
        guides.update(traces.map(guide => ({ ...guide, pathActive: [active] })));
        assert.deepEqual(setColors.mock.calls.map(call => call.arguments[0].toString()),
          traces.map(() => expected));
      }
    });

    await t.test('a camera model stays visible at a shared station while the station keeps its hit target', () => {
      const { cameraGuideVisuals } = require('../src/renderer/camera/guides/camera-guide-visuals.ts');
      const root = new pc.Entity('Camera body test', app);
      app.root.addChild(root);
      const visuals = cameraGuideVisuals(app, camera, root);
      const guide = { ...base, view: { ...view, target: [0, 0, -5] }, mergeStation: true };
      try {
        visuals.update([guide]);
        assert.equal(visuals.frame(guide), undefined, 'The merged camera does not add a second label');
        const body = root.findByName('Editor camera');
        assert.equal(body.enabled, true);
        const mesh = root.findByName('Test camera mesh');
        const origin = camera.getPosition();
        const ray = new pc.Ray(origin, mesh.getPosition().clone().sub(origin).normalize());
        assert.equal(visuals.pick(ray), undefined, 'The merged station retains exclusive picking');
        const unmerged = { ...guide, mergeStation: false };
        visuals.update([unmerged]);
        assert.ok(visuals.frame(unmerged));
        assert.equal(visuals.pick(ray)?.entity, body);
      } finally { visuals.destroy(); }
    });

    await t.test('placement clears an existing outline and queued pick until the preview ends', () => {
      guides.update([]);
      move(-40); flush(); move(30);
      pick.mock.resetCalls();
      guides.update([{ ...base, placement: { points: [[0, 0, 0]] } }]);
      assert.equal(outline.enabled, false);
      move(0); flush();
      assert.equal(pick.mock.callCount(), 0);
      guides.update([]);
      move(10); flush();
      assert.equal(outline.enabled, true);
    });

    await t.test('pressing a committed station during placement hands that drag to the station', () => {
      const calls = [];
      const station = { id: 'first', station: 1, point: inFrontOfBox, activateOnPress: true,
        select: () => calls.push('select'), change: (_point, preview) => calls.push(preview ? 'preview' : 'save') };
      const guide = { ...base, points: [station], context: {}, cancel() {} };
      guides.update([{ ...guide, placement: { points: [station.point],
        place: () => calls.push('place'), finish: () => calls.push('finish') } }]);
      function pointer(type, dx, buttons) {
        canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
          isPrimary: true, pointerId: 1, button: 0, buttons, offsetX: center.x + dx, offsetY: center.y,
          clientX: center.x + dx, clientY: center.y
        }));
      }
      pointer('pointerdown', 0, 1);
      assert.deepEqual(calls, ['finish', 'select']);
      guides.update([{ ...guide, context: {} }]);
      pointer('pointermove', 16, 1);
      flush();
      pointer('pointerup', 16, 0);
      assert.deepEqual(calls, ['finish', 'select', 'preview', 'save']);
      guides.update([]);
    });

    await t.test('the gaze point shows a release hint only over a bindable model', t => {
      const { surfaceGaze } = require('../dist/node/shared/camera-sequence');
      global.getComputedStyle = () => ({ getPropertyValue: () => '#000' });
      global.devicePixelRatio = 1;
      canvas.closest = () => null;
      t.after(() => {
        delete global.getComputedStyle;
        delete global.devicePixelRatio;
        delete canvas.closest;
        guides.update([]);
        guides.showNames(true);
      });
      guides.showNames(false);
      const targets = Object.assign(id => id === 'b' ? [2, 0, 0] : undefined, {
        point: (id, _time, point) => id === 'b' ? point : undefined
      });
      const marker = { id: 'gaze', point: [-2, 0, 0], snapToScene: true, hoverLabel: 'Drag to bind',
        dragLabel: (point, id) => surfaceGaze({}, targets, 0, point, id).lookAt ? 'Release to bind' : undefined,
        select() {}, change: t.mock.fn() };
      guides.update([{ ...base, mergeStation: true, points: [marker], cancel() {} }]);
      function pointer(type, point, buttons) {
        const { x, y } = camera.camera.worldToScreen(new pc.Vec3(...point));
        canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
          isPrimary: true, pointerId: 1, button: 0, buttons, offsetX: x, offsetY: y, clientX: x, clientY: y
        }));
        drawnText.length = 0;
        app.fire('prerender');
        return [...drawnText];
      }
      assert.deepEqual(pointer('pointermove', marker.point, 0), ['Drag to bind']);
      pointer('pointerdown', marker.point, 1);
      assert.deepEqual(pointer('pointermove', [2, 0, 0], 1), ['Release to bind']);
      assert.ok(!pointer('pointermove', [0, 0, 0], 1).includes('Release to bind'));
      assert.deepEqual(pointer('pointerup', [2, 0, 0], 0), []);
      assert.deepEqual(marker.change.mock.calls[0].arguments.slice(1), [false, 'b']);
    });

    await t.test('a visible light fixture occludes a trajectory and leaves closer segments interactive', () => {
      const { softboxBody } = require('../src/renderer/island/softbox-body.ts');
      const lamp = softboxBody(app, { name: 'Lamp', type: 'point', size: [1, 1], color: '#ffffff' });
      app.root.addChild(lamp);
      const origin = camera.getPosition();
      const lineAt = fraction => [-1, 1].map(side =>
        origin.clone().mulScalar(fraction).addScaled(camera.right, side).toArray());
      lamp.setPosition(origin.clone().mulScalar(0.6));
      lamps.push(lamp);
      const track = { ...base, id: 'actor', trajectory: 'character', pathTarget: () => ({ id: 'line', change() {} }),
        pathActive: [false, false], pathIds: ['line', 'closer'], pathGroups: ['line', 'closer'] };
      const behind = lineAt(0.4), inFront = lineAt(0.8);
      guides.update([{ ...track, paths: [behind] }]);
      move(0); flush();
      assert.equal(canvas.style.cursor, '', 'The line behind the lamp cannot receive hover');
      guides.update([{ ...track, paths: [behind, inFront] }]);
      move(0); flush();
      assert.equal(canvas.style.cursor, 'grab', 'The visible foreground segment still receives hover');
      assert.equal(outline.enabled, false);
      lamps.pop();
      lamp.enabled = false;
      guides.update([{ ...track, paths: [behind] }]);
      move(0); flush();
      assert.equal(canvas.style.cursor, 'grab', 'Hiding the lamp exposes the original trajectory');
      assert.equal(outline.enabled, false);
      move(0, 40); flush();
      assert.equal(outline.enabled, true, 'Moving off the line restores model hover');
    });

    await t.test('moving from one model to another within a frame replaces the old outline', () => {
      guides.update([]);
      const outlined = id => !!entities.get(id).render.meshInstances[0].getParameter('pcOutlineColor');
      move(-40); flush();
      assert.ok(outlined('a'));
      pick.mock.resetCalls();
      move(-30); move(30); flush();
      assert.equal(pick.mock.callCount(), 1);
      assert.equal(outlined('a'), false);
      assert.ok(outlined('b'));
    });
  } finally { guides.destroy(); controls.destroy(); }
});

test('dragging a member of a multiple selection leaves both model transforms intact', t => {
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { app, camera, canvas, objects, entities, sent } = objectControlsFixture(t);
  const project = { projectId: 'group', revision: 1, boxes: objects, selectedObjectId: 'b', selectedObjectIds: ['a', 'b'] };
  const controls = objectControls(app, camera, canvas, {
    project: () => project, entity: id => entities.get(id), subjects: () => entities.values(),
    pick: () => 'a', invalidate() {}, error: assert.fail
  });
  const drawGroupBox = t.mock.method(app.scene.immediate, 'drawWireAlignedBox', () => {});
  try {
    controls.bindInput();
    controls.sync();
    app.fire('prerender');
    assert.equal(drawGroupBox.mock.callCount(), 0, 'Multi-selection does not draw an outer wireframe');
    assert.ok(app.root.findByName('OutlineCamera').enabled, 'Selected models still have their own outlines');
    const pointer = (type, x) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, isPrimary: true,
      offsetX: x, clientX: x, offsetY: 10, clientY: 10
    }));
    pointer('pointerdown', 10); pointer('pointermove', 30); pointer('pointerup', 30);
    assert.deepEqual(sent, [], 'Dragging a model body in a group should leave the group selected without moving it');
    for (const obj of objects) assert.deepEqual(entities.get(obj.objectId).getPosition().toArray(), obj.position);
    project.selectedObjectIds = undefined;
    project.selectedObjectId = 'a';
    controls.sync();
    pointer('pointerdown', 10); pointer('pointermove', 30); pointer('pointerup', 30);
    assert.deepEqual(sent.map(command => command.changes.map(change => change.objectId)), [['a']]);
  } finally { controls.destroy(); }
});

test('hiding one selected model cancels the group drag until every member is visible again', async t => {
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const { editorVisibility } = require('../src/renderer/viewport/editor-visibility.ts');
  const { app, camera, canvas, objects, entities, sent } = objectControlsFixture(t);
  const project = { projectId: 'group', revision: 1, boxes: objects, selectedObjectId: 'b', selectedObjectIds: ['a', 'b'] };
  const visibility = editorVisibility(id => entities.get(id));
  const controls = objectControls(app, camera, canvas, {
    project: () => project, entity: visibility.entity, subjects: () => entities.values(), invalidate() {}, error: assert.fail
  });
  try {
    controls.sync();
    const [move] = controls.gizmos;
    const start = () => move.fire(pc.TransformGizmo.EVENT_TRANSFORMSTART, pc.Vec3.ZERO, 0, 0);
    const drag = () => move.fire(pc.TransformGizmo.EVENT_TRANSFORMMOVE, new pc.Vec3(1, 0, 0), 10, 0);
    const end = () => move.fire(pc.TransformGizmo.EVENT_TRANSFORMEND);
    start();
    drag();
    assert.equal(entities.get('a').getPosition().x, 1);
    visibility.set(new Set(['b']));
    controls.sync();
    assert.ok(controls.gizmos.every(gizmo => !gizmo.nodes.length), 'A partial selection has no transform handles');
    assert.ok(controls.isSelected(entities.get('a')), 'The visible member keeps its selection highlight');
    assert.equal(controls.dragging, false);
    for (const object of objects) assert.deepEqual(entities.get(object.objectId).getPosition().toArray(), object.position);
    start();
    assert.equal(controls.dragging, false);
    end();
    assert.deepEqual(sent, []);

    visibility.set(new Set());
    controls.sync();
    assert.ok(move.nodes.length);
    start();
    drag();
    end();
    await Promise.resolve();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].expectedSelectedObjectIds, ['a', 'b']);
    assert.deepEqual(sent[0].changes, [{ objectId: 'a', position: [1, 0, 0] }, { objectId: 'b', position: [3, 0, 0] }]);
  } finally { controls.destroy(); }
});

test('middle drags pan along the editor heading and right drags move in world height', () => {
  const { bindGroundPan } = require('../src/renderer/viewport-controls/ground-pan.ts');
  const canvas = Object.assign(new EventTarget(), { clientHeight: 500, setPointerCapture() {}, hasPointerCapture: () => false });
  const base = { target: [1, 2, 3], yaw: 90, pitch: 35, fov: 60, distance: 4 };
  let current = base;
  const { unbind } = bindGroundPan(canvas, { read: () => current, apply: view => { current = view; } });
  function fire(type, button, clientY, clientX = 100) {
    canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: 1, isPrimary: true, button, clientX, clientY }));
  }
  try {
    for (const button of [1, 2]) {
      current = base;
      fire('pointerdown', button, 100);
      fire('pointermove', button, 102);
      assert.equal(current, base, 'a click stays below the pan threshold');
      if (button === 2) {
        fire('pointermove', -1, 100, 180);
        assert.equal(current, base, 'a horizontal right drag does not move the camera');
        fire('pointermove', -1, 160, 180);
        assert.deepEqual(current.target, [1, 2 + 60 * base.distance * 0.001, 3]);
        fire('pointermove', -1, 40, 20);
        assert.deepEqual(current.target, [1, 2 - 60 * base.distance * 0.001, 3]);
      } else {
        fire('pointermove', -1, 160);
        assert.ok(current.target[0] < base.target[0]);
        assert.equal(current.target[1], base.target[1]);
        assert.ok(Math.abs(current.target[2] - base.target[2]) < 1e-9);
        fire('pointermove', -1, 40);
        assert.ok(current.target[0] > base.target[0]);
      }
      assert.deepEqual({ ...current, target: base.target }, base);
      fire('pointercancel', button, 40);
      const cancelled = current;
      fire('pointermove', button, 300);
      assert.equal(current, cancelled);
    }
  } finally { unbind(); }
});

test('viewport travel changes speed on Shift transitions and Q/E keep their own vertical speed', t => {
  const { bindViewportNavigation } = require('../src/renderer/viewport-controls/keyboard-navigation.ts');
  const windowTarget = global.window = new EventTarget();
  global.document = new EventTarget();
  const surface = new EventTarget();
  surface.focus = () => {};
  let frame, now = 0;
  global.requestAnimationFrame = callback => { frame = callback; return 1; };
  global.cancelAnimationFrame = () => { frame = undefined; };
  t.mock.method(performance, 'now', () => now);
  let lock = false;
  global.localStorage = { getItem: () => String(lock) };
  let view = { target: [0, 0, 0], distance: 10, yaw: 0, pitch: 0 };
  const unbind = bindViewportNavigation(surface, { read: () => view, apply: next => { view = next; } });
  let unbindFraming;
  t.after(() => {
    unbind();
    unbindFraming?.();
    for (const name of ['window','document','localStorage','requestAnimationFrame','cancelAnimationFrame']) delete global[name];
  });
  function fire(type, code, shiftKey = false, target = surface) {
    const event = Object.assign(new Event(type, { cancelable: true }), { code, shiftKey });
    Object.defineProperty(event, 'target', { value: target });
    windowTarget.dispatchEvent(event);
  }
  function step() {
    const previous = view.target;
    now += 10;
    frame();
    return view.target.map((n, i) => Math.round((n - previous[i]) * 1000));
  }
  fire('keydown','KeyW');
  assert.equal(frame, undefined, 'Unfocused shortcuts must not move the camera');
  fire('pointerdown');
  fire('keydown','KeyW');
  assert.deepEqual(step(), [0, 0, -60]);
  fire('keydown','ShiftLeft', true);
  assert.deepEqual(step(), [0, 0, -180]);
  fire('keyup','ShiftLeft');
  assert.deepEqual(step(), [0, 0, -60]);
  fire('keyup','KeyW');
  fire('keydown','KeyQ', true);
  assert.deepEqual(step(), [0, 60, 0]);
  fire('keyup','KeyQ', true);
  fire('keydown','KeyE');
  assert.deepEqual(step(), [0, -60, 0]);
  surface.dispatchEvent(new Event('blur'));
  assert.equal(frame, undefined);
  view = { ...view, pitch: 45 };
  fire('keydown','KeyW');
  assert.ok(step()[1] < 0, 'Free travel follows the downward pitch');
  fire('keyup','KeyW');
  lock = true;
  fire('keydown','KeyW', true);
  assert.deepEqual(step(), [0, 0, -180], 'Height-locked travel stays horizontal when boosted');
  unbind();
  lock = false;
  const { withCameraRoll } = require('../dist/node/shared/camera-geometry');
  view = withCameraRoll({ ...view, target: [0, 0, 0], yaw: 90, pitch: 30 }, 20);
  const original = view;
  const completed = [];
  unbindFraming = bindViewportNavigation(surface, { read: () => view, apply: next => { view = next; } }, undefined,
    { activateOnFocus: true, horizontalStrafe: true, onTravelEnd: () => completed.push(view) });
  const timeline = new EventTarget();
  fire('pointerdown', undefined, false, timeline);
  fire('keydown', 'KeyA', false, timeline);
  assert.equal(frame, undefined, 'A timeline shortcut does not move the camera');
  fire('keydown', 'KeyA');
  assert.deepEqual(step().map(n => n || 0), [0, 0, 60]);
  assert.equal(completed.length, 0);
  fire('keyup', 'KeyA');
  assert.deepEqual(completed, [view]);
  fire('keydown', 'KeyD');
  assert.deepEqual(step().map(n => n || 0), [0, 0, -60]);
  assert.deepEqual({ ...view, target: original.target }, original, 'Strafing preserves the camera rotation and lens');
  fire('keyup', 'KeyD');
  fire('keydown', 'KeyA');
  fire('keyup', 'KeyA');
  assert.equal(completed.length, 2, 'A tap without travel does not record another key');
});

test('draft references distinguish an independent movement segment from an action with the same id', () => {
  const { ownerKey, referenceKey, restoreDraft, sceneReferences, serializeDraft } = require('../src/renderer/agents/agent-references.ts');
  const action = { id: 'walk', actionId: 'walk', startMs: 0, durationMs: 1000 };
  const track = { id: 'actor', keys: [], clips: [action], segments: [
    { id: 'walk', startMs: 1000, durationMs: 2000, keys: [], preset: 'straight' }
  ] };
  const project = { modeling: { objects: [{ objectId: 'actor', name: 'Actor', parts: [] }] },
    cinematography: { objects: [track], cameras: [], shots: [] } };
  const choices = () => sceneReferences(project, key => key);
  const [object, clip, movement] = choices();
  assert.equal(movement.kind, 'segment');
  assert.equal(movement.name, 'Actor · camera.straight (1–3s)');
  assert.notEqual(referenceKey(clip), referenceKey(movement));
  assert.equal(ownerKey(movement), ownerKey(object));
  const draft = restoreDraft(JSON.stringify(['Move ', movement]));
  assert.equal(serializeDraft(draft), 'Move @Actor · camera.straight (1–3s) [segmentId="walk", objectId="actor"]');

  track.segments = [{ ...track.segments[0], startMs: action.startMs, durationMs: action.durationMs }];
  assert.deepEqual(choices().map(item => item.kind), ['object', 'clip'], 'A coupled movement has a single timeline button and candidate');
});

test('a picked GLB part keeps both the primitive and the instance through a saved Agent draft', async t => {
  const { placedAssets } = require('../src/renderer/viewport/placed-assets.ts');
  const { modelReference, resolvePartReference, serializeDraft, restoreDraft, ownerKey } = require('../src/renderer/agents/agent-references.ts');
  const { app } = objectControlsFixture(t, [pc.ContainerHandler]);
  const bytes = readFileSync(require.resolve('../src/renderer/assets/shooting-camera.glb'));
  window.studio.readProjectResource = async () => bytes;
  t.mock.method(pc.Asset, 'fetchArrayBuffer', async (url, done) => done(null, await (await fetch(url)).arrayBuffer()));
  const project = {
    projectId: 'cameras', assetResources: [{ resourceId: 'camera', min: [0, 0, 0], max: [1, 1, 1] }],
    assetInstances: ['first', 'second'].map(objectId => ({ name: 'Camera', resourceId: 'camera',
      objectId, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }))
  };
  const roots = new Map();
  const ready = Promise.withResolvers();
  const placed = placedAssets(app, {
    add() {}, remove() {},
    loaded(id, root) {
      roots.set(id, root);
      if (roots.size === 2) ready.resolve();
    },
    error(failed) { if (failed) ready.reject(new Error('Camera fixture did not load')); }
  });
  t.after(() => placed.destroy());
  let published = 0;
  const unsubscribe = placed.referenceParts.subscribe(() => published++);
  t.after(unsubscribe);
  placed.sync(project);
  await ready.promise;
  const drafts = [];
  for (const [id, root] of roots) {
    const meshes = root.findComponents('render').flatMap(render => render.meshInstances);
    const shell = meshes.find(mesh => mesh.material.name.includes('Cobalt blue satin enamel'));
    const lens = meshes.find(mesh => mesh.material.name.includes('Lens black anodized metal'));
    const pick = modelReference(id, placed.partAt(id, shell));
    assert.match(pick.id, /^node\/\d+\/primitive\/\d+$/);
    assert.notEqual(pick.id, placed.partAt(id, lens));
    const ref = resolvePartReference(project, placed.referenceParts.getSnapshot(), pick.ownerId, pick.id);
    assert.equal(ownerKey(ref), ownerKey(modelReference(id)), 'Parts count towards their owner’s reference limit');
    const text = serializeDraft(restoreDraft(JSON.stringify([ref, ' recolor'])));
    assert.ok(text.endsWith(`[part="${pick.id}", objectId="${id}"] recolor`));
    drafts.push(ref);
  }
  assert.equal(drafts[0].id, drafts[1].id, 'Instances share the same source primitive');
  assert.notEqual(drafts[0].ownerId, drafts[1].ownerId);
  assert.equal(published, 1, 'Instances of one GLB share a single part catalog');
  project.assetInstances = [];
  placed.sync(project);
  assert.equal(placed.referenceParts.getSnapshot().size, 0);
  assert.equal(resolvePartReference(project, placed.referenceParts.getSnapshot(), drafts[0].ownerId, drafts[0].id), undefined);
  assert.deepEqual(modelReference('box'), { kind: 'object', id: 'box' });
});

test('Agent picking confirms the model on one click and enters just one branch per double-click', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { referenceDrill } = require('../src/renderer/agents/agent-reference-drill.ts');
  const { referencePath, serializeDraft } = require('../src/renderer/agents/agent-references.ts');
  const parts = [{ key: 'door' }, { key: 'latch', attachTo: 'door' }, { key: 'pin', attachTo: 'latch' },
    { key: 'hinge', attachTo: 'door' }, { key: 'other-door' }];
  const project = { modeling: { objects: ['a', 'b'].map(objectId => ({ objectId, name: 'Cabinet', parts })) } };
  const path = (id, part = 'pin') => referencePath(project, new Map(), id, part);
  const pin = path('a');
  const chosen = [], entered = [];
  const drill = referenceDrill(ref => chosen.push(ref), ref => entered.push(ref.id));
  const pointer = { clientX: 20, clientY: 40, pointerId: 1 };
  function click(target = pin) {
    drill.down(pointer);
    drill.click(target, pointer);
  }
  function double(target = pin) {
    click(target);
    t.mock.timers.tick(80);
    click(target);
    t.mock.timers.tick(600);
  }
  assert.equal(drill.current(pin).id, 'a');
  click();
  t.mock.timers.tick(600);
  assert.deepEqual(chosen.map(ref => ref.kind), ['object']);
  double();
  assert.deepEqual(entered, ['door']);
  assert.equal(chosen.length, 1, 'Drilling must not commit the pending model click');
  assert.equal(drill.current(path('a', 'other-door')).id, 'other-door');
  assert.equal(drill.current(path('b')).id, 'b', 'A second instance starts at its own root');
  double(path('a', 'door'));
  assert.equal(drill.current(pin).id, 'latch', 'Drill into a parent even when its own geometry was hit');
  assert.equal(drill.current(path('a', 'hinge')).id, 'hinge');
  double();
  assert.equal(drill.current(pin).id, 'pin');
  click();
  t.mock.timers.tick(600);
  assert.equal(serializeDraft([chosen.at(-1)]), '@Cabinet · pin [part="pin", objectId="a"]');
  assert.equal(drill.up(), true);
  assert.equal(drill.current(pin).id, 'latch');
  click();
  drill.cancelClick();
  t.mock.timers.tick(600);
  assert.equal(chosen.length, 2, 'Cancelled clicks must not insert a reference later');
});

test('GLB picking follows tagged parent nodes and references the exact primitives in a picked group', () => {
  const { assetReferenceParts } = require('../src/renderer/viewport/placed-assets.ts');
  const { referencePath, resolvePartReference, serializeDraft } = require('../src/renderer/agents/agent-references.ts');
  function node(parent, index, name) {
    const item = new pc.GraphNode(name);
    item.tags.add('glb-node/' + index);
    parent?.addChild(item);
    return item;
  }
  const root = node(null, 0, 'Robot');
  const arm = node(root, 1, 'Arm');
  const hand = node(arm, 2, 'Hand');
  const badge = node(root, 3, 'Badge');
  const palm = 'node/2/primitive/0', nail = 'node/2/primitive/1', trim = 'node/3/primitive/0';
  const entries = assetReferenceParts(root, new Map([[palm, { node: hand }], [nail, { node: hand }], [trim, { node: badge }]]));
  const project = { assetInstances: [{ name: 'Robot', objectId: 'robot-a', resourceId: 'robot-glb' }] };
  const catalog = new Map([['robot-glb', entries]]);
  const path = referencePath(project, catalog, 'robot-a', nail);
  assert.deepEqual(path.map(ref => ref.id), ['robot-a', 'node/1', 'node/2', nail]);
  assert.deepEqual(referencePath(project, catalog, 'robot-a', trim).map(ref => ref.id), ['robot-a', trim]);
  const group = resolvePartReference(project, catalog, 'robot-a', 'node/2');
  assert.deepEqual(group.parts, [palm, nail]);
  assert.match(serializeDraft([group]), /node="node\/2", objectId="robot-a", parts=/);
  assert.equal(resolvePartReference(project, catalog, 'missing', nail), undefined);
});

test('ordinary reference picking excludes only enabled transform handles under the pointer', () => {
  const { hitsTransformHandle } = require('../src/renderer/camera/guides/camera-guide-picking.ts');
  const triangle = new pc.Tri(new pc.Vec3(-1, -1, 0), new pc.Vec3(1, -1, 0), new pc.Vec3(0, 1, 0));
  const shape = {
    entity: { enabled: true, getWorldTransform: () => new pc.Mat4().setTranslate(5, 0, 0) },
    triData: [{ tris: [triangle], transform: new pc.Mat4().setTranslate(2, 0, 0) }]
  };
  const gizmo = { enabled: true, root: { enabled: true }, intersectShapes: [shape] };
  const ray = new pc.Ray(new pc.Vec3(7, 0, 10), new pc.Vec3(0, 0, -1));
  assert.ok(hitsTransformHandle(ray, [gizmo]), 'The transformed handle takes priority over the model behind it');
  ray.origin.x = 5;
  assert.equal(hitsTransformHandle(ray, [gizmo]), false, 'The model next to the handle remains pickable');
  ray.origin.x = 7;
  shape.disabled = true;
  assert.equal(hitsTransformHandle(ray, [gizmo]), false);
  shape.disabled = false;
  gizmo.enabled = false;
  assert.equal(hitsTransformHandle(ray, [gizmo]), false);
});

test('a scene path click selects every clip on its camera while a clip selection stays local', async t => {
  const { useCameraWorkspaceState } = require('../src/renderer/camera/camera-workspace-state.ts');
  const { useCameraWorkspaceGuides } = require('../src/renderer/camera/camera-workspace-guides.ts');
  const { cameraWorkspaceEdits } = require('../src/renderer/camera/camera-workspace-edits.ts');
  const { eye, orientation, withCameraRoll, withEye } = require('../dist/node/shared/camera-geometry');
  const { createElement, act } = require('react');
  const { createRoot } = require('react-dom/client');
  const scene = characterAnimation();
  const [camera] = scene.cinematography.cameras;
  const pose = x => ({ ...camera.view, target: [x, 1, 0] });
  const shots = [0, 1, 2, 3].map(i => ({
    id: 'shot-' + i, cameraId: camera.id, groupId: i < 3 ? 'group' : 'other-group', startMs: i * 3000, durationMs: 3000,
    motion: 'keyframes', pathMode: 'curve', view: pose(i), aspect: camera.aspect,
    keys: [{ at: 0, view: pose(i) }, { at: 1, view: pose(i + 1) }]
  }));
  const otherCamera = { ...camera, id: 'other-camera' };
  const otherShot = { ...shots[3], id: 'other-shot', cameraId: otherCamera.id };
  scene.cinematography = { cameras: [camera, otherCamera], shots: [...shots, otherShot] };
  const doc = Object.assign(new EventTarget(), { nodeType: 9 });
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: doc }));
  let state, guide, otherGuide, focusedView, workspaceGuides, saved;
  const editorView = { ...camera.view, yaw: 37, pitch: 15, distance: 10 };
  const port = { read: () => editorView, apply(view) { focusedView = view; }, showNames() {}, guides(items) { [guide, otherGuide] = items; } };
  const edits = { save: sequence => { saved = sequence; } };
  function Editor({ project }) {
    state = useCameraWorkspaceState(project, port);
    workspaceGuides = useCameraWorkspaceGuides(state, { ...cameraWorkspaceEdits(state), ...edits }, [], [], false);
    return null;
  }
  const render = () => root.render(createElement(Editor, { project: { ...scene } }));
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { document: doc, HTMLIFrameElement: class {}, clearTimeout, studio: {
    onVideoExport: () => () => {},
    async saveCinematography({ cinematography }) {
      scene.cinematography = cinematography;
      scene.revision++;
      render();
    },
    async selectCamera(projectId, id, detail) {
      scene.requestedCameraSelection = { id, sequence: (scene.requestedCameraSelection?.sequence ?? 0) + 1 };
      scene.timelineSelectionId = detail;
      render();
    }
  } };
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  await act(render);
  assert.equal(guide.points.some(marker => marker.station && (marker.active || marker.selected)), false);
  await act(() => { state.seek(3000, shots[1].id); });
  assert.deepEqual(guide.pathActive, [false, true, false, false]);
  assert.equal(workspaceGuides.showPathHint, false);
  const size = { width: 800, height: 500 };
  state.editor.current = { querySelector: () => ({ clientWidth: size.width, clientHeight: size.height }) };
  const { cameraBodyPoints, fitEditorSelection } = require('../dist/node/shared/editor-framing');
  guide.points.find(marker => marker.station === 1).doubleSelect();
  assert.deepEqual(focusedView, fitEditorSelection(editorView, cameraBodyPoints(pose(0)), size));
  assert.deepEqual(guide.points.filter(p => p.station && p.active).map(p => p.station), [2, 3]);
  await act(() => state.selectCameraShots(camera.id, new Set([shots[0].id, shots[2].id])));
  assert.deepEqual(guide.pathActive, [true, false, true, false]);
  await act(() => guide.pathTarget(1, [0, 0, 0]).select());
  assert.deepEqual([...state.selection], shots.map(shot => shot.id));
  assert.deepEqual(guide.pathActive, [true, true, true, true]);
  assert.deepEqual(otherGuide.pathActive, [false]);
  assert.equal(workspaceGuides.showPathHint, true);
  await act(() => guide.pathTarget(3, [0, 0, 0]).select());
  assert.equal(workspaceGuides.modeShot.id, shots[3].id);
  await act(() => workspaceGuides.setPathMode('linear'));
  assert.deepEqual(saved.shots.filter(shot => shot.pathMode === 'linear').map(shot => shot.id), [shots[3].id]);
  await act(() => workspaceGuides.handlePathKey('delete', false));
  assert.deepEqual(saved.shots.map(shot => shot.id).sort(), [...shots.slice(0, 3), otherShot].map(shot => shot.id).sort());
  await act(() => guide.pathTarget(1, [0, 0, 0]).doubleSelect());
  assert.deepEqual(guide.pathActive, [false, true, false, false]);
  assert.equal(workspaceGuides.showPathHint, false);
  await act(() => state.selectCamera(camera.id));
  assert.deepEqual(guide.pathActive, [true, true, true, true]);
  assert.ok(guide.points.filter(marker => marker.station).every(marker => marker.active));
  guide.body.doubleSelect();
  assert.deepEqual(focusedView, fitEditorSelection(editorView, cameraBodyPoints(guide.view), size));
  await act(() => guide.points.find(marker => marker.station === 1).select());
  assert.equal(guide.transform?.mode, 'station');

  const gaze = { mode: 'world', point: [-2, 1.5, 0] };
  scene.cinematography = { ...scene.cinematography, shots: [...shots.map(shot => ({ ...shot, gaze })), otherShot] };
  scene.revision++;
  await act(render);
  assert.equal(guide.transform?.mode, 'move');
  assert.ok(guide.points.find(marker => marker.station === 1).change, 'A bound point also allows direct position drags');
  assert.equal(guide.pathTarget(0, [0, 0, 0]).change, undefined, 'Dragging a bound path as a whole stays restricted');
  const nextEye = eye(guide.view).map((value, i) => value + [0.5, -0.3, 0.2][i]);
  const change = guide.transform.change;
  const moved = withEye(guide.view, nextEye);
  await act(() => change(moved, true));
  assert.ok(eye(guide.view).every((value, i) => Math.abs(value - nextEye[i]) < 1e-6));
  assert.deepEqual(guide.view.target, gaze.point);
  await act(() => change(moved, false));
  assert.equal(guide.transform?.mode, 'move', 'Saving the drag keeps the station selected');
  assert.deepEqual(scene.cinematography.shots[0].gaze, gaze);
  assert.ok(eye(guide.view).every((value, i) => Math.abs(value - nextEye[i]) < 1e-6));
  assert.deepEqual(guide.view.target, gaze.point);

  scene.cinematography = { ...scene.cinematography,
    shots: scene.cinematography.shots.map(shot => shot.id === shots[1].id ? { ...shot, gaze: { mode: 'free' } } : shot) };
  scene.revision++;
  await act(render);
  await act(() => state.seek(3000, shots[0].id, true, true));
  assert.equal(state.shot.id, shots[0].id);
  assert.deepEqual(state.previewCameras[0].view.target, gaze.point, 'The paused preview honors the selected closing station');
  assert.equal(state.previewCameras[0].noFrame, false);
  await act(() => state.seekPlayhead(3000));
  assert.equal(state.shot.id, shots[1].id);
  assert.deepEqual(state.previewCameras[0].view.target, pose(1).target, 'The unselected cut shows the incoming shot');

  state.editor.current = null;
  const isolatedShot = { ...otherShot, startMs: 5000, durationMs: 1000 };
  scene.cinematography = { ...scene.cinematography,
    shots: scene.cinematography.shots.map(shot => shot.id === otherShot.id ? isolatedShot : shot) };
  scene.revision++;
  await act(render);
  await act(() => state.setFramingCameraId(otherCamera.id));
  assert.deepEqual(state.framingRanges.map(item => item.shot.id), [otherShot.id]);
  assert.equal(state.shooting.id, otherCamera.id);
  assert.equal(state.playbackEnd, 6000);
  await act(() => state.togglePlayback());
  assert.equal(state.playback.from, 5000);
  await act(() => state.togglePlayback());
  await act(() => state.seekPlayhead(5500));
  const nextFraming = withEye(state.liveCameras.find(item => item.id === otherCamera.id).view, [2, 4, 6]);
  await act(() => cameraWorkspaceEdits(state).saveFraming(otherCamera.id, nextFraming));
  const editedFraming = scene.cinematography.shots.find(item => item.id === otherShot.id).keys.find(key => key.at === 0.5);
  assert.ok(eye(editedFraming.view).every((value, i) => Math.abs(value - [2, 4, 6][i]) < 1e-6));
  const revisedFraming = withEye(withCameraRoll({ ...nextFraming, yaw: nextFraming.yaw + 17, pitch: 22 }, 14), [3, 5, 7]);
  const assertSameFraming = view => {
    assert.ok(eye(view).every((value, i) => Math.abs(value - [3, 5, 7][i]) < 1e-6));
    assert.ok(Math.abs(orientation(view).dot(orientation(revisedFraming))) > 1 - 1e-9);
  };
  await act(() => cameraWorkspaceEdits(state).saveFraming(otherCamera.id, revisedFraming));
  const updatedShot = scene.cinematography.shots.find(item => item.id === otherShot.id);
  assert.deepEqual(updatedShot.keys.map(key => key.at), [0, 0.5, 1]);
  assertSameFraming(updatedShot.keys[1].view);
  assertSameFraming(state.liveCameras.find(item => item.id === otherCamera.id).view);
  await act(() => state.setFramingCameraId(undefined));
  assert.equal(state.playbackEnd, 12000);

  scene.cinematography = { ...scene.cinematography, shots: scene.cinematography.shots.filter(shot => shot.id !== otherShot.id) };
  scene.revision++;
  await act(render);
  await act(() => state.setFramingCameraId(otherCamera.id));
  await act(() => state.seekPlayhead(400));
  await act(() => cameraWorkspaceEdits(state).saveFraming(otherCamera.id, nextFraming));
  await act(() => cameraWorkspaceEdits(state).saveFraming(otherCamera.id, revisedFraming));
  const standalone = scene.cinematography.cameras.find(item => item.id === otherCamera.id);
  assert.deepEqual(standalone.view, otherCamera.view);
  assert.deepEqual(standalone.pending.map(({ time, parameters }) => [time, parameters]), [[400, ['position', 'angle']]]);
  assertSameFraming(state.liveCameras.find(item => item.id === otherCamera.id).view);
  await act(() => state.seekPlayhead(1400));
  await act(() => cameraWorkspaceEdits(state).saveFraming(otherCamera.id, withEye(revisedFraming, [5, 7, 9])));
  const connected = scene.cinematography.shots.find(item => item.cameraId === otherCamera.id);
  assert.equal(connected.startMs, 400);
  assert.equal(connected.durationMs, 1000);
  assert.equal(connected.pathMode, 'curve');
  await act(() => state.seekPlayhead(900));
  assert.ok(eye(state.liveCameras.find(item => item.id === otherCamera.id).view)
    .every((value, axis) => Math.abs(value - [4, 6, 8][axis]) < 1e-6));
});

test('light rows show a clip for each keyed interval and keep the expanded motion markers editable', async t => {
  const { Children, act, createElement } = require('react');
  const { createRoot } = require('react-dom/client');
  const { SoftboxTimelineRows } = require('../src/renderer/timeline/softbox-timeline-rows.tsx');
  const { moveSoftboxKey, setSoftboxKey } = require('../src/shared/softbox-motion.ts');
  global.window = { HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const position = [0, 1, 2];
  let light = { objectId: 'light', name: 'Light', position, color: '#ffffff', size: [1, 1], intensity: 1, positionKeys: [500, 1250, 3000].map(time => ({ time, position })) };
  const rows = new Map();
  const seeks = [];
  const cleared = t.mock.fn();
  let saves = 0;
  const select = t.mock.fn();
  const focus = t.mock.fn();
  const remove = t.mock.fn();
  async function render(locked = false, time = 0, selectedInterval) {
    rows.clear();
    await act(() => root.render(createElement(SoftboxTimelineRows, {
      boxes: [light], selectedInterval, clearKeySelection: cleared, save(boxes, done) { saves++; [light] = boxes; done?.(); }, selectedId: 'light', time, endMs: 10000, scale: 100, locked,
      select, focus, remove, seek: (...args) => seeks.push(args), snapTime: Math.round, targets: () => undefined,
      row(label, content, cls) { rows.set(cls, { label, content });
        if (content?.props?.markers) rows.set(label.props.children[0].props.label, { label, content });
        return null; }
    })));
  }
  const parent = () => rows.get('timeline-camera selected');
  const clips = () => Children.toArray(parent().content);
  const timings = () => clips().map(({ props: { span } }) => [span.startMs, span.durationMs]);
  const motionRow = 'timeline-child timeline-key-row timeline-motion-row';
  await render();
  const trackActions = parent().label.props.children;
  assert.equal(trackActions[0].props.action, 'focus');
  assert.equal(trackActions.at(-1).props.action, 'delete');
  trackActions[0].props.onClick();
  trackActions.at(-1).props.onClick();
  assert.deepEqual(focus.mock.calls[0].arguments, ['light']);
  assert.deepEqual(remove.mock.calls[0].arguments, ['light']);
  assert.equal(select.mock.callCount(), 0);
  assert.deepEqual(timings(), [[500, 750], [1250, 1750]]);
  assert.deepEqual(clips().map(clip => clip.props.children.match(/\d+-\d+/)?.[0]), ['1-2', '2-3'],
    'Each light clip shows the position numbers of its two endpoints');
  assert.equal(rows.has(motionRow), false, 'Selecting a light keeps its motion row collapsed');
  for (const [time, expected] of [[0, 1250], [1250, 1250], [2000, 2000], [3000, 3000], [3001, 1250]]) {
    await render(false, time);
    await act(() => clips()[1].props.select(false));
    assert.deepEqual(seeks.at(-1), [1250, 'light', expected, [{ id: 'light', startMs: 1250 }]], `Clicking the second clip at ${time} ms seeks to ${expected} ms`);
  }
  assert.equal(rows.has(motionRow), false, 'Clicking a clip seeks without expanding its motion row');
  await act(() => parent().label.props.children[1].props.onClick());
  assert.deepEqual(rows.get(motionRow).content.props.markers.map(marker => marker.timeMs), [500, 1250, 1250, 3000]);
  assert.equal(select.mock.calls.at(-1).arguments[0], 'light', 'The disclosure selects the light it expands');
  const outgoing = rows.get(motionRow).content.props.markers.find(marker => marker.timeMs === 1250);
  await act(() => outgoing.move(1250));
  assert.equal(saves, 0, 'Snapping to the original millisecond must not submit a light edit');
  await render(false, 500);
  await act(() => rows.get(motionRow).label.props.children[1].props.onClick());
  assert.deepEqual(seeks.at(-1), [500, 'light', 500, undefined, 'position', 500], 'The key button selects the existing key');
  const attr = () => [...rows.values()].find(r => r.label?.props.children?.[0]?.props.label === 'Intensity' ||
    ['光照强度', '强度'].includes(r.label?.props.children?.[0]?.props.label));
  assert.equal(attr().content.props.markers.length, 0);
  light = { ...light, animationMuted: true, animation: { intensity: [{ time: 500, value: 2 }, { time: 1250, value: 5 }] } };
  await render(false, 875, 500);
  await act(() => attr().label.props.children[1].props.onClick());
  assert.equal(light.animation.intensity.find(k => k.time === 875).value, 3.5, 'Recording a muted lane samples its authored animation');
  await render(false, 1250, 500);
  await act(() => attr().label.props.children[1].props.onClick());
  assert.equal(light.animation.intensity.filter(k => k.time === 1250).length, 2);
  await render(false, 1250, 500);
  attr().label.props.children[0].props.seek(1250);
  assert.deepEqual(seeks.at(-1).slice(-2), ['intensity', 500], 'Navigation respects the selected outgoing light clip');
  await act(() => attr().content.props.markers.find(k => k.timeMs === 1250 && k.startMs === 500).remove());
  assert.equal(cleared.mock.calls.length, 1);
  assert.equal(light.animation.intensity.filter(k => k.time === 1250).length, 1, 'Deleting the outgoing property key preserves the incoming one');
  light = { ...light, animationMuted: false };
  await render(false, 1250, 500);
  assert.equal(clips()[0].props.selected, true);
  await act(() => rows.get(motionRow).content.props.markers.find(k => k.timeMs === 1250 && k.startMs === 500).remove());
  assert.equal(cleared.mock.calls.length, 2, 'Deleting a light motion key also clears the detail selection');
  await render();
  const disclosure = parent().label.props.children[1];
  rows.clear();
  await act(() => disclosure.props.onClick());
  assert.equal(rows.has(motionRow), false, 'Collapsing the light hides the motion keyframe row');
  assert.equal(clips().length, 2, 'Collapsing the light keeps its clips visible');
  assert.ok(clips().every(item => item.props.className.includes('timeline-clip')), 'Only clips appear on the collapsed track');
  light = moveSoftboxKey(light, 1250, 2000);
  await render(true);
  assert.deepEqual(timings(), [[500, 1500], [2000, 1000]]);
  assert.ok(clips().every(clip => clip.props.locked));
  light = setSoftboxKey(light, 2000);
  await render();
  assert.deepEqual(timings(), [[500, 2500]]);
  light = setSoftboxKey(light, 500);
  await render();
  assert.equal(clips().length, 0, 'A single key has no keyed time interval');
});

test('object clips select without expanding, and disclosures keep multiple motion rows open', async t => {
  const { Children, act, createElement } = require('react');
  const { createRoot } = require('react-dom/client');
  const { ObjectTimelineRows } = require('../src/renderer/timeline/object-timeline-rows.tsx');
  const { TimelineTime } = require('../src/renderer/timeline/timeline-position.ts');
  global.window = { HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const project = characterAnimation();
  const actor = project.modeling.objects.find(model => model.actions?.length);
  let tracks = project.cinematography.objects;
  const prop = { objectId: 'test-prop', name: 'Prop', position: [0, 0, 0], parts: [{ key: 'handle' }] };
  project.modeling.objects.push(prop);
  tracks.push({ id: prop.objectId, part: 'handle', keys: [{ time: 600, position: [2, 1, 0], rotation: [0, 0, 0] }] });
  tracks.push({ id: prop.objectId, keys: [500, 1000].map(time => ({ time, position: [0, 0, 0], rotation: [0, 0, 0] })) });
  let target, time = 750;
  const rows = [];
  const focus = t.mock.fn();
  const remove = t.mock.fn();
  const actions = { current: { focus, remove, clearKeySelection() { target = undefined; }, save(next, done) { tracks = next; done?.(); }, selectTrajectory(next, seek = next.time) { target = next; if (seek !== undefined) time = seek; } } };
  async function render() {
    rows.length = 0;
    await act(() => root.render(createElement(TimelineTime.Provider, { value: time },
      createElement(ObjectTimelineRows, { project, tracks, trajectoryTarget: target, actions,
        scale: 10, endMs: 10000, snapTime: Math.round, locked: false,
        row(label, content, cls) { rows.push({ label, content, cls }); return null; }
      }))));
  }
  const owner = id => rows.find(row => row.cls?.includes('timeline-camera') && row.label.props.children[2].props.children.props['data-ref-id'] === id);
  const disclosure = id => owner(id).label.props.children[1];
  await render();
  await act(() => rows.find(row => row.cls === 'timeline-group' && !row.label.props.children[0].props['aria-expanded']).label.props.children[0].props.onClick());
  await render();
  const objectIds = [actor.objectId, prop.objectId];
  for (const id of objectIds) {
    const trackActions = owner(id).label.props.children;
    assert.equal(trackActions[0].props.action, 'focus');
    assert.equal(trackActions.at(-1).props.action, 'delete');
    trackActions[0].props.onClick();
    trackActions.at(-1).props.onClick();
  }
  assert.deepEqual(focus.mock.calls.map(call => call.arguments[0]), objectIds);
  assert.deepEqual(remove.mock.calls.map(call => call.arguments[0]), objectIds);
  assert.equal(target, undefined);
  const clip = () => Children.toArray(owner(prop.objectId).content.props.children)[0];
  await act(() => clip().props.select(false));
  await render();
  assert.equal(time, 750);
  assert.equal(clip().props.selected, true);
  assert.equal(disclosure(prop.objectId).props['aria-expanded'], false);
  time = 2000;
  await render();
  await act(() => clip().props.select(false));
  assert.equal(time, 500);
  await act(() => disclosure(prop.objectId).props.onClick());
  await render();
  await act(() => disclosure(actor.objectId).props.onClick());
  await render();
  assert.equal(disclosure(actor.objectId).props['aria-expanded'], true);
  assert.equal(disclosure(prop.objectId).props['aria-expanded'], true);
  const actorMain = Children.toArray(owner(actor.objectId).content.props.children).filter(clip => clip.props['data-character-clip']);
  const animation = rows.find(row => row.cls.includes('timeline-animation-row')).content.props.children[0];
  assert.deepEqual(animation.map(item => item.props.clipKey), actorMain.map(item => item.props.clipKey));
  assert.ok(animation.every(item => item.type === actorMain[0].type), 'Both lanes expose the same move, trim and delete controls');

  const handle = () => rows.find(r => r.label?.props.children?.[0]?.props.label === 'handle');
  const handleMarkers = () => handle().content.props.children[1].props.markers;
  await act(() => handleMarkers()[0].select());
  assert.deepEqual(target, { id: prop.objectId, part: 'handle', time: 600 });
  time = 800;
  await render();
  await act(() => handle().label.props.children[1].props.onClick());
  await render();
  assert.deepEqual(handleMarkers().map(m => m.timeMs), [600, 800]);
  await act(() => handleMarkers()[1].move(900));
  await render();
  assert.equal(handleMarkers()[1].selected, true);
  await act(() => handleMarkers()[1].remove());
  await render();
  assert.deepEqual(handleMarkers().map(m => m.timeMs), [600]);
  assert.equal(target, undefined, 'Deleting a part key clears the detail selection');
  const actionMarkers = rows.find(r => r.cls.includes('timeline-animation-row')).content.props.children[1].props.markers;
  await act(() => actionMarkers[0].select());
  assert.equal(target.actionKey, true);
  assert.equal(target.clipId, actionMarkers[0].group);
  assert.equal(time, actionMarkers[0].timeMs);
  await render();
  assert.equal(Children.toArray(owner(actor.objectId).content.props.children).find(item =>
    item.props['data-character-clip'] === target.clipId).props.selected, true);
  await act(() => actionMarkers[0].remove());
  assert.equal(target, undefined, 'Deleting an action pose clears the parent and key selection');
  time = 3000;
  await render();
  await act(() => owner(prop.objectId).label.props.children[2].props.items[0].run());
  await render();
  assert.equal(target.id, prop.objectId);
  const gap = Children.toArray(owner(prop.objectId).content.props.children).find(item => item.props.fill);
  assert.deepEqual([gap.props.start, gap.props.end], [1000, 3000]);
  await act(() => gap.props.fill());
  await render();
  const ordered = tracks.find(track => track.id === prop.objectId && !track.part).segments;
  assert.deepEqual(ordered.map(s => [s.startMs, s.durationMs]), [[500, 500], [1000, 2000], [3000, 3000]]);
  const trajectory = rows.find(r => r.content?.props?.owner === prop.objectId).content.props.markers[0];
  await act(() => trajectory.select());
  await act(() => trajectory.remove());
  assert.equal(target, undefined, 'Deleting a trajectory key clears the detail selection');

});

test('a prop selected in the timeline exposes editable base transforms beside its motion controls', t => {
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { PropInspector } = require('../src/renderer/inspector/object-motion-inspector.tsx');
  const fields = require('../src/renderer/inspector/camera-inspector-fields.tsx');
  const language = require('../src/renderer/i18n/language.ts');
  t.mock.method(language, 'useLanguage', () => ({ t: key => key }));
  const inputs = t.mock.method(fields, 'NumberField');
  const lamp = { objectId: 'lamp', name: 'Lamp', position: [1, 2, -3], rotation: [10, 20, 30], scale: [2, 3, 4] };
  const edit = t.mock.fn();
  const props = { object: lamp, target: { id: 'lamp' }, tracks: [], time: 6000, locked: false, transformLocked: false, edit };
  const html = renderToStaticMarkup(createElement(PropInspector, props));
  assert.match(html, /timeline.motionPath/);
  const controls = inputs.mock.calls.map(call => call.arguments[0]);
  assert.deepEqual(controls.map(field => field.value), [1, 3, 2, 10, -30, 20, 2, 4, 3]);
  assert.ok(controls.every(field => !field.disabled), 'Static transforms must be editable without animation keys');
  controls.find(field => field.label === 'camera.position Y').change(-6);
  controls.find(field => field.label === 'viewport.rotate Z').change(45);
  controls.find(field => field.label === 'scene.scale Y').change(5);
  assert.deepEqual(edit.mock.calls.map(call => call.arguments[0]), [
    { objectId: 'lamp', position: [1, 2, 6] },
    { objectId: 'lamp', rotation: [10, 45, 30] },
    { objectId: 'lamp', scale: [2, 3, 5] }
  ]);
  inputs.mock.resetCalls();
  const box = { objectId: 'box', name: 'Box', position: [0, 0, 0], size: [1, 2, 3] };
  renderToStaticMarkup(createElement(PropInspector, { ...props, object: box, transformLocked: true }));
  const boxFields = inputs.mock.calls.map(call => call.arguments[0]);
  assert.ok(boxFields.every(field => field.disabled));
  assert.deepEqual(boxFields.map(field => field.value), [0, -0, 0, 0, -0, 0, 1, 3, 2]);
  assert.equal(boxFields.at(-1).label, 'character.size Z');
});

test('recording on a prop timeline saves a playable pose and adds position beside existing rotation', async t => {
  const { act, createElement } = require('react');
  const { createRoot } = require('react-dom/client');
  const { ObjectTimelineRows } = require('../src/renderer/timeline/object-timeline-rows.tsx');
  const { TimelineTime } = require('../src/renderer/timeline/timeline-position.ts');
  const { cinematography } = require('../dist/node/runtime/edit');
  const { encodeScene, decodeScene } = require('../dist/node/runtime/scene-file');
  const { objectFrames } = require('../dist/node/shared/object-animation');
  global.window = { HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  const prop = { objectId: 'prop', name: 'Prop', position: [1, 2, 3], rotation: [0, 0, 0], parts: [] };
  let target = { id: prop.objectId };
  let tracks = [];
  let project = { schemaVersion: 1, projectId: 'prop-recording', name: 'Prop recording', revision: 0, boxes: [],
    modeling: { hour: 12, cloudCoverage: 0, objects: [prop] } };
  const time = 500;
  let expand, record, markers;
  const actions = { current: {
    selectTrajectory(next) { target = next; },
    save(next, done) {
      const sequence = cinematography.parse({ cameras: [], shots: [], objects: next });
      project = decodeScene(JSON.parse(JSON.stringify(encodeScene({ ...project, cinematography: sequence }))));
      tracks = project.cinematography.objects;
      done?.();
    }
  } };
  function render() {
    return act(() => root.render(createElement(TimelineTime.Provider, { value: time },
      createElement(ObjectTimelineRows, { project, tracks, trajectoryTarget: target, actions,
        scale: 10, endMs: 10000, snapTime: Math.round, locked: false,
        row(label, content, cls) {
          if (cls.startsWith('timeline-camera')) expand = label.props.children[1].props.onClick;
          if (content?.props.owner === prop.objectId) {
            record = label.props.children[1].props.onClick;
            markers = content.props.markers;
          }
          return null;
        }
      }))));
  }
  await render();
  await act(expand);
  await render();
  await act(record);
  await render();
  assert.equal(markers[0].timeMs, time);
  assert.equal(markers[0].selected, true);
  assert.deepEqual(tracks[0].segments[0].keys[0].position, prop.position);
  assert.deepEqual(objectFrames(tracks, time)[0].position, prop.position);

  const rotationKey = { time, rotation: [0, 35, 0] };
  tracks = [{ id: prop.objectId, keys: [], segments: [{ id: 'path', startMs: 0, durationMs: 1000,
    keys: [0, 1000].map(time => ({ time, position: prop.position, rotation: prop.rotation })),
    rotationKeys: [rotationKey] }] }];
  target = { id: prop.objectId, segmentId: 'path', whole: true };
  await render();
  await act(record);
  await render();
  const [savedPath] = tracks[0].segments;
  assert.deepEqual(savedPath.keys.map(key => key.time), [0, time, 1000]);
  assert.deepEqual(savedPath.rotationKeys, [rotationKey]);
  assert.equal(markers.find(marker => marker.timeMs === time).selected, true);
});

test('the prop inspector shows one position and rotation group and plays independently edited keyframe values', t => {
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { PropInspector } = require('../src/renderer/inspector/object-motion-inspector.tsx');
  const { cinematography } = require('../dist/node/runtime/edit');
  const { encodeScene, decodeScene } = require('../dist/node/runtime/scene-file');
  const { objectFrames } = require('../dist/node/shared/object-animation');
  const fields = require('../src/renderer/inspector/camera-inspector-fields.tsx');
  const keyActions = require('../src/renderer/inspector/inspector-motion-controls.tsx');
  const language = require('../src/renderer/i18n/language.ts');
  t.mock.method(language, 'useLanguage', () => ({ t: key => key }));
  const inputs = t.mock.method(fields, 'NumberField');
  const actions = t.mock.method(keyActions, 'InspectorKeyActions');
  const prop = { objectId: 'prop', name: 'Prop', position: [0, 0, 0], rotation: [0, 0, 0], parts: [] };
  const project = { schemaVersion: 1, projectId: 'prop-inspector', name: 'Prop inspector', revision: 0, boxes: [],
    modeling: { hour: 12, cloudCoverage: 0, objects: [prop] } };
  let tracks = [];
  let target;
  const edit = t.mock.fn();
  const save = (next, done) => {
    const sequence = cinematography.parse({ cameras: [], shots: [], objects: next });
    const reopened = decodeScene(JSON.parse(JSON.stringify(encodeScene({ ...project, cinematography: sequence }))));
    tracks = reopened.cinematography.objects;
    done?.();
  };
  function render(time) {
    inputs.mock.resetCalls();
    actions.mock.resetCalls();
    const html = renderToStaticMarkup(createElement(PropInspector, {
      object: prop, tracks, target, time, save, select: next => { target = next; }, edit, locked: false, transformLocked: false
    }));
    assert.doesNotMatch(html, /video.startSeconds|animation.clearTrajectory|timeline.showTrack/);
    assert.equal(inputs.mock.callCount(), 9, 'Position, rotation and scale each expose one X/Y/Z group');
    assert.deepEqual(actions.mock.calls.map(call => call.arguments[0].label), ['camera.position', 'viewport.rotate']);
    return html;
  }
  const key = label => actions.mock.calls.find(call => call.arguments[0].label === label).arguments[0];
  const input = label => inputs.mock.calls.find(call => call.arguments[0].label === label).arguments[0];
  const groups = render(0).split('<section class="camera-property-group">');
  assert.equal(groups.length, 3, 'Motion and scale have separate parameter groups');
  assert.match(groups[1], /<h4>timeline\.motionPath<\/h4><button[^>]+aria-label="camera\.addMotionPath"[^>]*>.*lucide-plus/);
  assert.match(groups[1], />camera\.position<.*>viewport\.rotate</);
  assert.match(groups[2], /<h4>scene\.scale<\/h4>/);
  key('camera.position').toggle();
  render(0);
  assert.equal(key('camera.position').keyed, true);
  assert.equal(key('viewport.rotate').keyed, false);
  key('viewport.rotate').toggle();
  render(1000);
  input('camera.position X').change(10);
  render(1000);
  input('viewport.rotate Z').change(90);
  render(500);
  assert.equal(input('camera.position X').value, 5);
  assert.ok(Math.abs(input('viewport.rotate Z').value - 45) < 1e-6);
  assert.equal(edit.mock.callCount(), 0, 'Keyframe edits save the track instead of moving the base prop');
  const [quarter] = objectFrames(tracks, 250);
  assert.equal(quarter.position[0], 2.5);
  assert.ok(Math.abs(quarter.rotation[1] - 22.5) < 1e-6);
  key('camera.position').seek(1000);
  assert.equal(target.time, 1000);

  render(2000);
  input('camera.position X').change(14);
  const [later] = objectFrames(tracks, 1500);
  assert.equal(later.position[0], 12);
  assert.ok(Math.abs(later.rotation[1] - 90) < 1e-6);
  render(1000);
  key('viewport.rotate').toggle();
  assert.deepEqual(tracks[0].segments[0].keys.map(key => key.time), [0, 1000, 2000]);
  assert.deepEqual(tracks[0].segments[0].rotationKeys.map(key => key.time), [0]);
});

test('switching between camera, prop, character and light edits retains the chosen shooting preview', async t => {
  const { mkdtemp, writeFile, rm } = require('node:fs/promises');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { Workspace } = require('../dist/node/runtime/workspace');
  const { useCameraWorkspaceState } = require('../src/renderer/camera/camera-workspace-state.ts');
  const { createElement, act } = require('react');
  const { createRoot } = require('react-dom/client');

  // This component renders no elements. React only needs an event target for its root.
  const doc = Object.assign(new EventTarget(), { nodeType: 9 });
  global.window = { document: doc, HTMLIFrameElement: class {}, clearTimeout };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: doc }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  const project = characterAnimation();
  const first = project.cinematography.cameras[0];
  project.cinematography.cameras.push({ ...first, id: 'second', view: { ...first.view, yaw: 90 } });
  project.cinematography.shots.push({ id: 'second-shot', cameraId: 'second', startMs: 0, durationMs: 4200,
    motion: 'hold', keys: [] });
  project.modeling.lighting = 'studio';
  project.modeling.softboxes = [{ objectId: 'strip', name: 'Strip', position: [2,1,0], target: [0,0,0],
    size: [1,2], color: '#ffffff', intensity: 1, range: 4 }];
  const dir = await mkdtemp(join(tmpdir(), 'studio-camera-ownership-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'project.json');
  await writeFile(file, JSON.stringify(project));

  let state, command;
  function Editor({ scene }) {
    state = useCameraWorkspaceState(scene, null);
    return null;
  }
  const workspace = new Workspace(dir, file, scene => {
    if (scene) root.render(createElement(Editor, { scene }));
  });
  window.studio = {
    onVideoExport: () => () => {},
    selectCamera: (...args) => command = workspace.selectCamera(...args),
    selectObject: (id, object, toggle, part, detail) => command = workspace.select(id, object, true, toggle, part, detail)
  };
  const id = project.projectId;
  await act(async () => { await workspace.init(); await workspace.open(id); });
  async function pick(action) {
    await act(async () => { action(); await command; });
  }
  assert.equal(state.shooting.id, first.id, 'Overlapping clips initially follow camera priority');
  await pick(() => state.selectCamera('second'));
  assert.equal(state.selectedCameraBody, 'second');
  const preview = state.pose;

  for (const object of ['performer', 'strip']) {
    await pick(() => window.studio.selectObject(id, object));
    assert.equal(state.project.selectedObjectId, object);
    assert.equal(state.project.requestedCameraSelection, undefined);
    assert.equal(state.selectedCameraBody, undefined);
    assert.equal(state.selection.size, 0);
    assert.equal(state.shooting.id, 'second');
    assert.deepEqual(state.pose, preview);
    await pick(() => state.selectCamera('second'));
    assert.equal(state.project.selectedObjectId, undefined);
    assert.equal(state.selectedLight, undefined);
    assert.equal(state.inspectedObjectId, undefined);
    assert.equal(state.selectedCameraBody, 'second');
  }

  workspace.setLocalAssetReader(createTriangleGlb);
  let lampId;
  await act(async () => {
    const result = await workspace.update({ projectId: id, expectedRevision: state.project.revision, requestId: 'place-lamp',
      addAssetInstances: { localAssetId: 'lamp', instances: [{ name: 'Lamp', position: [1, 2, 3] }] } });
    [lampId] = result.objectIds;
  });
  await pick(() => window.studio.selectObject(id, lampId));
  assert.equal(state.inspectedObjectId, lampId, 'Picking an imported prop in the viewport opens its inspector');
  await pick(() => state.selectTrajectory({ id: lampId }));
  assert.equal(state.inspectedObjectId, lampId, 'Picking the prop row keeps its base transforms available');
  window.studio.moveObject = request => workspace.update(request, true);
  const { cameraWorkspaceEdits } = require('../src/renderer/camera/camera-workspace-edits.ts');
  await act(() => cameraWorkspaceEdits(state).editSelectedTransform({ objectId: lampId, scale: [2, 3, 4] }));
  assert.deepEqual(state.project.assetInstances.find(instance => instance.objectId === lampId).scale, [2, 3, 4]);
  assert.equal(state.shooting.id, 'second');

  const target = { id: 'performer', clipId: 'step-1', time: 100 };
  await pick(() => state.selectTrajectory(target));
  assert.equal(state.project.selectedObjectId, 'performer');
  assert.deepEqual(state.trajectoryTarget, target);
  assert.equal(state.selectedCameraBody, undefined);
  assert.equal(state.shooting.id, 'second');
  await act(() => state.clearKeySelection());
  assert.equal(state.trajectoryTarget, undefined);
  assert.equal(state.selection.size, 0);
  assert.equal(state.inspectedObjectId, 'performer');
  let marker;
  await pick(() => { marker = state.seek(0, 'second-shot', true, true); });
  assert.equal(state.project.selectedObjectId, undefined);
  assert.equal(state.trajectoryTarget, undefined);
  assert.equal(state.selection, marker);
  assert.equal(state.sceneStationSelection.current, marker);
  await pick(() => state.selectLightKey(250, 'strip'));
  assert.equal(state.selectedLight.objectId, 'strip');
  assert.equal(state.selection, state.lightKeySelection.current.ids);
  assert.equal(state.lightKeySelection.current.time, 250);
  assert.equal(state.selection.size, 0);
  assert.equal(state.time, 250);
  await pick(() => state.selectLightKey(100, 'strip', 250));
  assert.equal(state.time, 250, 'Selecting a light clip keeps the playhead inside its interval');
  assert.equal(state.lightKeySelection.current.time, 100, 'The clicked clip stays selected by its starting key');
  assert.equal(state.shooting.id, 'second');
  await act(() => state.clearKeySelection());
  assert.equal(state.time, 250);
  assert.equal(state.lightKeySelection.current, undefined);
  assert.equal(state.selectedLight.objectId, 'strip');
  await pick(() => window.studio.selectObject(id, null));
  assert.equal(state.selectedLight, undefined);
  assert.equal(state.shooting.id, 'second');
  await act(() => state.togglePlayback());
  assert.equal(state.shooting.id, first.id, 'Playback still follows the shot sequence');
  await act(() => state.togglePlayback());

  await act(() => state.setPreviewSelection({ id: 'second', pinned: true }));
  await pick(() => state.selectLightKey(500, 'strip'));
  assert.equal(state.shooting.id, 'second', 'Picking a light key keeps the pinned preview camera');
  await pick(() => state.selectTrajectory(target));
  await act(() => state.togglePlayback());
  assert.equal(state.shooting.id, 'second', 'The preview stays pinned during playback after a trajectory edit');
});

test('scrubbing across shots advances the preview without changing the clip selection', async t => {
  const { useCameraWorkspaceState } = require('../src/renderer/camera/camera-workspace-state.ts');
  const { createElement, act } = require('react');
  const { createRoot } = require('react-dom/client');
  const doc = Object.assign(new EventTarget(), { nodeType: 9 });
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: doc }));
  const project = characterAnimation();
  const first = project.cinematography.cameras[0];
  project.cinematography.cameras = [first, { ...first, id: 'second', view: { ...first.view, yaw: 90 } }];
  project.cinematography.shots = [
    { id: 'opening', cameraId: first.id, startMs: 0, durationMs: 1000, motion: 'hold', keys: [] },
    { id: 'closing', cameraId: 'second', startMs: 1000, durationMs: 1000, motion: 'keyframes',
      keys: [{ at: 0, view: first.view }, { at: 0.4, view: first.view, generated: true }, { at: 0.75, view: first.view }],
      framingKeys: [{ at: 0.75, fov: 30 }, { at: 0.8755, fov: 32 }] }
  ];
  let state;
  function Editor({ scene }) {
    state = useCameraWorkspaceState(scene, null);
    return null;
  }
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { document: doc, HTMLIFrameElement: class {}, studio: {
    onVideoExport: () => () => {},
    selectCamera: async (_, id, timelineSelectionId) => {
      root.render(createElement(Editor, { scene: { ...project, requestedCameraSelection: { id, sequence: 1 }, timelineSelectionId } }));
    }
  } };
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  await act(() => root.render(createElement(Editor, { scene: project })));
  await act(() => state.seekPlayhead(1250));
  assert.equal(state.time, 1250);
  assert.equal(state.shooting.id, 'second');
  assert.equal(state.selection.size, 0);

  await act(() => state.seek(500, 'opening'));
  assert.deepEqual([...state.selection], ['opening']);
  await act(() => state.seekPlayhead(1500));
  assert.equal(state.time, 1500);
  assert.equal(state.shooting.id, 'second');
  assert.deepEqual([...state.selection], ['opening']);
  await act(() => state.seekPlayhead(500));
  assert.equal(state.shooting.id, first.id);
  assert.deepEqual([...state.selection], ['opening']);

  await act(() => state.seekPlayhead(1400));
  assert.equal(state.selectedTimelineKey, undefined, 'A generated sample never owns selection');
  await act(() => state.seekPlayhead(1750));
  assert.deepEqual(
    { ...state.selectedTimelineKey, selection: [...state.selection] },
    { selection: ['closing'], cameraId: 'second', shotId: 'closing', time: 1750, lane: 'motion' }
  );
  assert.equal(state.selectedShotKey, true);
  await act(() => state.seek(1750, 'closing', false, 'framing'));
  await act(() => state.seekPlayhead(1750));
  assert.equal(state.selectedTimelineKey.lane, 'framing');
  await act(() => state.seekPlayhead(1875.5));
  assert.equal(state.selectedTimelineKey.lane, 'framing');
  assert.equal(state.selectedTimelineKey.time, 1875.5);
  await act(() => state.seekPlayhead(1880));
  assert.equal(state.selectedTimelineKey, undefined);

  await act(() => state.setFramingCameraId(first.id));
  await act(() => state.seekPlayhead(1750));
  assert.equal(state.shooting.id, first.id);
  assert.equal(state.selectedTimelineKey, undefined);
});

test('camera inspector saves keep controls, handles and the preview stable until the revision arrives', async t => {
  const { useCameraWorkspaceState } = require('../src/renderer/camera/camera-workspace-state.ts');
  const { cameraWorkspaceEdits } = require('../src/renderer/camera/camera-workspace-edits.ts');
  const { createElement, act } = require('react');
  const { createRoot } = require('react-dom/client');
  const doc = Object.assign(new EventTarget(), { nodeType: 9 });
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: doc }));
  let request, resolve, reject, state, calls = 0;
  global.window = { document: doc, HTMLIFrameElement: class {}, clearTimeout, studio: {
    onVideoExport: () => () => {},
    saveCinematography(data) {
      calls++;
      request = data;
      return new Promise((yes, no) => { resolve = yes; reject = no; });
    }
  } };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const scene = characterAnimation();
  scene.cinematography.shots = [];
  const camera = scene.cinematography.cameras[0];
  scene.requestedCameraSelection = { id: camera.id, sequence: 1 };
  function Editor({ project }) {
    state = useCameraWorkspaceState(project, null);
    return null;
  }
  const render = () => act(() => root.render(createElement(Editor, { project: { ...scene } })));
  const publish = async () => {
    assert.equal(request.expectedRevision, scene.revision, 'Each inspector save must use the current project revision');
    scene.revision++;
    scene.cinematography = request.cinematography;
    await render();
  };
  const editClipping = enabled => {
    const edits = cameraWorkspaceEdits(state);
    edits.editInspector('clipping', { ...edits.inspectorView, clippingEnabled: enabled });
  };
  await render();
  await act(() => editClipping(false));
  assert.equal(state.locked, false, 'Camera handles and controls must keep their normal appearance');
  assert.equal(state.savingInspector, true, 'The editor still blocks input during the write');
  assert.equal(state.previewCameras[0].view.clippingEnabled, false);
  await act(async () => resolve());
  assert.equal(state.savingInspector, true, 'An early reply must not unlock a stale revision');
  await act(() => editClipping(true));
  assert.equal(calls, 1);
  await publish();
  assert.equal(state.saving, false);
  assert.equal(state.previewCameras[0].view.clippingEnabled, false);

  const edits = cameraWorkspaceEdits(state);
  const lens = { enabled: true, aperture: 2.8, focusDistance: 3 };
  await act(() => { void edits.saveInspector({ ...state.sequence,
    cameras: [{ ...state.sequence.cameras[0], depthOfField: lens }] }); });
  assert.equal(state.previewCameras[0].view.depthOfField.aperture, 2.8);
  await publish();
  assert.equal(state.savingInspector, true, 'An early broadcast keeps the same visual state until the write returns');
  await act(() => editClipping(true));
  assert.equal(calls, 2, 'An early broadcast must not start another write before the reply');
  await act(async () => resolve());
  assert.equal(state.saving, false);
  await act(() => editClipping(true));
  assert.equal(request.expectedRevision, scene.revision, 'The next edit must use the revision from the early broadcast');
  await act(async () => reject(new Error('revision conflict')));
  assert.equal(state.failed, true);
  assert.equal(state.previewCameras[0].view.clippingEnabled, false, 'A failed edit restores the saved camera');
  assert.equal(state.selectedCameraBody, camera.id);
  assert.equal(state.saving, false);
});

test('selection saves a portable light preset and preserves animated Studio model definitions', async t => {
  const { saveSelectionAsset } = require('../src/renderer/asset-library/save-selection-asset.ts');
  const storage = require('../src/renderer/asset-library/asset-storage.ts');
  const entries = [];
  t.mock.method(storage, 'changeStoredAsset', async (id, entry) => entries.push(entry));
  const project = { projectId: 'room', revision: 7 };
  const light = { objectId: 'fixture', name: 'Key', type: 'spot', spotAngle: 34, color: '#fab123', intensity: 2,
    position: [1, 1, 1], target: [0, 0, 0], size: [1, 2], range: 20, follow: { id: 'actor', origin: [3, 0, 0] },
    positionKeys: [{ time: 100, position: [2, 1, 1] }], lookAt: 'actor' };
  await saveSelectionAsset(project, light, 100, () => [4, 0, 0]);
  const saved = JSON.parse(await entries[0].file.text());
  assert.equal(entries[0].asset.format, 'Light');
  assert.deepEqual(saved, { name: 'Key', type: 'spot', spotAngle: 34, color: '#fab123', intensity: 2,
    position: [2, 1, 1], target: [4, 0, 0], size: [1, 2], range: 20, positionKeys: [{ time: 100, position: [3, 1, 1] }] });
  const effect = { name: 'Smoke', parts: [], position: [0, 0, 0], rotation: [0, 0, 0],
    smokeEmitter: { offset: [1, 0, 0], wind: [0, 1, 0] } };
  await saveSelectionAsset(project, { ...effect, objectId: 'smoke' }, 100, () => undefined);
  assert.equal(entries[1].asset.format, 'Studio');
  assert.deepEqual(JSON.parse(await entries[1].file.text()), effect);
});

test('the project asset picker lists only Mesh entries backed by a GLB file', async t => {
  const { placeableAssets } = require('../src/renderer/asset-library/model-library.ts');
  const storage = require('../src/renderer/asset-library/asset-storage.ts');
  const files = new Map([['lamp', new File(['glb'], 'Lamp.GLB')], ['mesh', new File(['obj'], 'mesh.obj')]]);
  t.mock.method(storage, 'storedFile', async id => files.get(id));
  const assets = [
    { id: 'lamp', format: 'Mesh', name: 'Desk lamp', cover: 'cover' },
    { id: 'mesh', format: 'Mesh' }, { id: 'missing', format: 'Mesh' },
    { id: 'preset', format: 'Studio' }, { id: 'splat', format: '3DGS' }
  ];
  assert.deepEqual(await placeableAssets(assets), [assets[0]]);
});

test('generated and reduced GLBs can be read by ID while only explicit imports enter the library', async t => {
  const { modelLibrary } = require('../src/renderer/asset-library/model-library.ts');
  const storage = require('../src/renderer/asset-library/asset-storage.ts');
  const files = new Map();
  const catalog = new Map();
  t.mock.method(storage, 'storeModelOutput', async (id, file) => files.set(id, file));
  const catalogWrite = t.mock.method(storage, 'changeStoredAsset', async (id, { asset, file }) => {
    catalog.set(id, asset);
    files.set(id, file);
  });
  t.mock.method(storage, 'storedAssets', async () => [...catalog.values()]);
  t.mock.method(storage, 'storedFile', async id => files.get(id));
  const bytes = await createTriangleGlb();
  for (const id of ['model-task', 'reduced-result']) {
    const output = { kind: 'store-output', id, name: 'Lamp', bytes };
    assert.equal(await modelLibrary(output), true);
    assert.equal(await modelLibrary(output), true);
    assert.equal(await modelLibrary({ kind: 'exists', id }), true);
    assert.deepEqual(Buffer.from(await modelLibrary({ kind: 'read', id })), bytes);
  }
  assert.deepEqual(await modelLibrary({ kind: 'list' }), []);
  assert.equal(catalogWrite.mock.callCount(), 0);

  const imported = { kind: 'import', id: 'glb-original', name: 'Lamp', bytes };
  assert.equal(await modelLibrary(imported), true);
  assert.equal(await modelLibrary(imported), true);
  assert.equal(catalogWrite.mock.callCount(), 1);
  assert.deepEqual(await modelLibrary({ kind: 'list' }), [{ localAssetId: imported.id, name: 'Lamp', type: 'glb' }]);
  assert.deepEqual(Buffer.from(await modelLibrary({ kind: 'read', id: imported.id })), bytes);
});

test('a placed camera GLB can replace and tint its picked shell without changing the lens or another instance', async t => {
  const { mkdtemp, readFile, rm } = require('node:fs/promises');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { Workspace } = require('../dist/node/runtime/workspace');
  const { loadLocalAsset } = require('../src/renderer/viewport/local-container.ts');
  const { placedMaterialParts } = require('../src/renderer/viewport/placed-assets.ts');
  const { NodeIO } = require('@gltf-transform/core');
  const { exportSceneGlb } = require('../dist/node/runtime/glb-export');
  const bytes = await readFile(join(__dirname, '../src/renderer/assets/shooting-camera.glb'));
  const directory = await mkdtemp(join(tmpdir(), 'studio-camera-material-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const studio = new Workspace(directory, undefined, () => {});
  await studio.init();
  const { projectId } = await studio.create('Cameras');
  await studio.open(projectId);
  studio.setLocalAssetReader(async () => bytes);
  const placed = await studio.update({ projectId, expectedRevision: 0, requestId: 'place',
    addAssetInstances: { localAssetId: 'camera', instances: [
      { name: 'Edited camera', position: [0, 0, 0] }, { name: 'Original camera', position: [2, 0, 0] }
    ] } });
  const [objectId, otherId] = placed.objectIds;
  const { app, camera, canvas, sent } = objectControlsFixture(t, [pc.ContainerHandler]);
  // PlayCanvas normally uses XHR here. Read the same local blob URL in Node.
  t.mock.method(pc.Asset, 'fetchArrayBuffer', async (url, done) => {
    const response = await fetch(url);
    done(null, await response.arrayBuffer());
  });
  async function loadParts(data) {
    const asset = await loadLocalAsset(app, new File([data], 'camera.glb'), false);
    const root = asset.resource.instantiateRenderEntity();
    app.root.addChild(root);
    return { root, ...placedMaterialParts(root, asset.resource) };
  }
  const { root, parts, keys } = await loadParts(bytes);
  assert.equal(parts.size, 8);
  const meshes = [...parts.values()];
  const shell = keys.get(meshes.find(mesh => mesh.material.name.includes('Cobalt blue satin enamel')));
  const lens = keys.get(meshes.find(mesh => mesh.material.name.includes('Lens black anodized metal')));
  assert.ok(shell && lens && shell !== lens);
  await assert.rejects(studio.select(projectId, objectId, true, false, 'node/0/primitive/999'), { code: 'invalid_input' });
  let project = await studio.active();
  const { objectControls } = require('../src/renderer/viewport-controls/object-controls.ts');
  const controls = objectControls(app, camera, canvas, {
    project: () => project, entity: () => root, subjects: () => [root], pick: () => objectId,
    materialAt: () => shell, materialSurface: selection => parts.get(selection?.part), invalidate() {}, error: assert.fail
  });
  try {
    controls.bindInput();
    for (const type of ['pointerdown', 'pointerup', 'pointerdown', 'pointerup', 'dblclick'])
      canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { button: 0, isPrimary: true,
        pointerId: 1, clientX: 10, clientY: 10, offsetX: 10, offsetY: 10 }));
    assert.deepEqual(sent, [[projectId, objectId, false, shell]], 'Double-click selects the picked GLB part');
    await studio.select(projectId, objectId, true, false, shell);
    project = await studio.active();
    controls.sync();
    assert.ok(parts.get(shell).getParameter('pcOutlineColor'), 'Only the shell is outlined');
    assert.equal(parts.get(lens).getParameter('pcOutlineColor'), undefined);
    controls.highlightReference({ kind: 'object', id: objectId });
    assert.ok(meshes.every(mesh => mesh.getParameter('pcOutlineColor')), 'The default Agent target outlines the entire instance');
    controls.highlightReference({ kind: 'part', ownerId: objectId, id: lens });
    assert.deepEqual(meshes.filter(mesh => mesh.getParameter('pcOutlineColor')), [parts.get(lens)], 'Only the drilled lens is outlined');
    controls.highlightReference();
    assert.deepEqual(meshes.filter(mesh => mesh.getParameter('pcOutlineColor')), [parts.get(shell)], 'Leaving the picker restores the editor selection');
  } finally { controls.destroy(); }
  const { materials, materialIndex } = project.selectedMaterial.asset;
  assert.match(materials[materialIndex].name, /Cobalt blue satin enamel/);
  const lensIndex = materials.findIndex(item => item.name.includes('Lens black anodized metal'));
  function replace(requestId, revision, material) {
    return studio.update({ projectId, expectedRevision: revision, requestId, expectedSelectedMaterial: { objectId, part: shell },
      changes: [{ objectId, glbMaterial: { part: shell, materialIndex: lensIndex, ...material } }] }, true);
  }
  const swapped = await replace('use-lens-finish', placed.revision, {});
  assert.equal((await studio.active()).selectedMaterial.asset.materialIndex, lensIndex);
  const red = await replace('red-shell', swapped.revision, { color: '#ff0000' });
  const scene = await studio.active();
  const resource = id => scene.assetInstances.find(instance => instance.objectId === id).resourceId;
  const editedBytes = await studio.readProjectResource(projectId, resource(objectId));
  assert.deepEqual(await studio.readProjectResource(projectId, resource(otherId)), bytes);
  const edited = await loadParts(editedBytes);
  assert.equal(edited.parts.get(shell).material.diffuse.toString(false), '#ff0000');
  for (const [key, original] of parts) {
    if (key !== shell) assert.equal(edited.parts.get(key).material.diffuse.toString(), original.material.diffuse.toString(), key);
  }
  const io = new NodeIO().registerExtensions(require('@gltf-transform/extensions').ALL_EXTENSIONS);
  const source = (await io.binaryToJSON(bytes)).json;
  const result = (await io.binaryToJSON(editedBytes)).json;
  const byPrimitive = (json, index) => json.materials[json.meshes[0].primitives[index].material];
  for (let i = 1; i < 8; i++) assert.deepEqual(byPrimitive(result, i), byPrimitive(source, i));
  const lensMaterial = source.materials[lensIndex];
  assert.deepEqual(byPrimitive(result, 0), { ...lensMaterial,
    pbrMetallicRoughness: { ...lensMaterial.pbrMetallicRoughness, baseColorFactor: [1, 0, 0, 1] } });

  await studio.restore(projectId, red.revision, 'undo');
  assert.equal((await studio.active()).selectedMaterial.asset.materialIndex, lensIndex);
  await studio.restore(projectId, red.revision + 1, 'redo');
  const reopened = new Workspace(directory, undefined, () => {});
  await reopened.init();
  const saved = await reopened.open(projectId);
  assert.deepEqual(saved.assetInstances, scene.assetInstances);
  const exported = await exportSceneGlb(reopened, { projectId, revision: saved.revision }, directory);
  const nodes = (await io.read(exported.path)).getRoot().listNodes();
  function exportedParts(id) {
    const root = nodes.find(node => node.getExtras().objectId === id);
    return root.listChildren()[0].listChildren()[0].getMesh().listPrimitives();
  }
  const [exportedShell, exportedLens] = exportedParts(objectId);
  assert.deepEqual(exportedShell.getMaterial().getBaseColorFactor(), [1, 0, 0, 1]);
  assert.deepEqual(exportedLens.getMaterial().getBaseColorFactor(), lensMaterial.pbrMetallicRoughness.baseColorFactor);
  assert.deepEqual(exportedParts(otherId)[0].getMaterial().getBaseColorFactor(), source.materials[materialIndex].pbrMetallicRoughness.baseColorFactor);
});

test('lighting inspector edits a sampled disk radius and independent rotation without overwriting the base light', t => {
  const { createElement } = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { SoftboxInspector } = require('../src/renderer/inspector/softbox-inspector.tsx');
  t.mock.method(require('../src/renderer/i18n/language.ts'), 'useLanguage', () => ({ t: key => key }));
  const inputs = t.mock.method(require('../src/renderer/inspector/camera-inspector-fields.tsx'), 'NumberField');
  const actions = t.mock.method(require('../src/renderer/inspector/inspector-motion-controls.tsx'), 'InspectorKeyActions');
  const box = { name: 'Disk', type: 'disk', position: [2,3,4], target: [0,0,0], size: [1,2],
    diskRadius: 0.25, color: '#ffffff', intensity: 1, range: 5,
    animation: { radius: [{ time: 0, value: 0.25 }, { time: 1000, value: 0.75 }] } };
  const save = t.mock.fn();
  renderToStaticMarkup(createElement(SoftboxInspector, { box, objects: [], targets: () => undefined,
    time: 500, locked: false, seek() {}, save }));
  const fields = inputs.mock.calls.map(call => call.arguments[0]);
  const radius = fields.find(field => field.label === 'light.radius');
  assert.equal(radius.value, 0.5);
  radius.change(0.4);
  const edited = save.mock.calls.at(-1).arguments[0];
  assert.equal(edited.diskRadius, 0.25);
  assert.deepEqual(edited.animation.radius[1], { time: 500, value: 0.4 });
  const rotation = actions.mock.calls.map(call => call.arguments[0]).find(field => field.label === 'light.rotationOffset');
  rotation.toggle();
  assert.deepEqual(save.mock.calls.at(-1).arguments[0].animation.rotation, [{ time: 500, value: [0,0,0] }]);
  fields.find(field => field.label === 'light.rotationOffset Y').change(45);
  assert.deepEqual(save.mock.calls.at(-1).arguments[0].rotation, [0,45,0]);
});

test('adjacent model keys separate in pixels and their selected line follows and cancels a drag', async t => {
  const { act, createElement } = require('react');
  const { createRoot } = require('react-dom/client');
  const { TimelineModelKeys } = require('../src/renderer/timeline/timeline-model-keys.tsx');
  global.window = { HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  const markers = [[0, 20], [0, 100], [104, 104], [104, 180]].map(([start, time]) => ({
    id: start + '/' + time, group: String(start), startMs: start, endMs: start + 100,
    timeMs: time, highlighted: start === 0, selected: false
  }));
  let strips;
  function Harness() {
    strips = TimelineModelKeys({ markers, scale: 1000, snapTime: Math.round, owner: 'prop', locked: false }).props.children;
    return null;
  }
  await act(() => root.render(createElement(Harness)));
  const line = () => strips[0].props.children[0].props.style;
  const ending = () => strips[0].props.children[1][1].props;
  assert.equal(strips[0].props['data-selected'], true);
  assert.equal(strips[1].props['data-selected'], false);
  assert.equal(ending().offset, -7);
  assert.equal(strips[1].props.children[1][0].props.offset, 7);
  assert.deepEqual(line(), { left: 20, width: 73 });
  await act(() => ending().preview(60));
  assert.deepEqual(line(), { left: 20, width: 33 });
  await act(() => ending().preview(null));
  assert.deepEqual(line(), { left: 20, width: 73 });
});

test('expanded timeline key parity with camera', async t => {
  const { Children, act, createElement } = require('react');
  const { createRoot } = require('react-dom/client');
  const { CharacterMotionRow } = require('../src/renderer/timeline/character-motion-row.tsx');
  const { ObjectKeyRow } = require('../src/renderer/timeline/object-key-rows.tsx');
  const { TimelineMotionKey } = require('../src/renderer/timeline/timeline-motion-key.tsx');
  const { TimelineItemButton } = require('../src/renderer/timeline/timeline-item-button.tsx');
  const { TimelineClipGroup, selectedClipKeys, useClipGroup } = require('../src/renderer/timeline/timeline-clip-group.ts');
  const { objectKey, lightKey, shotKey } = require('../src/shared/timeline-clips.ts');
  const { editLightMotion } = require('../src/shared/light-motion-keys.ts');

  global.window = { HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const originalRect = global.DOMRect;
  global.DOMRect = { fromRect: r => r };
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
    if (originalRect) global.DOMRect = originalRect;
    else delete global.DOMRect;
  });
  const mount = async element => act(() => root.render(element));
  const pose = time => ({ time, position: [time, 0, 0], rotation: [0, 0, 0] });
  const paths = ['a', 'b', 'c'].map((id, i) => ({ id, startMs: 100 * i, durationMs: 100, keys: [pose(100 * i), pose(100 * i + 100)] }));
  const clips = paths.map(({ keys, ...span }) => ({ ...span, actionId: 'wave' }));
  const action = { id: 'wave', name: 'Wave', durationMs: 100, channels: [{ part: 'hand', keys: [pose(0), pose(100)] }] };
  const model = { objectId: 'actor', parts: [{ key: 'hand' }], actions: [action] };
  const base = { scale: 1000, locked: false, showSelection: true, endMs: 2000, snapTime: Math.round };
  let button, item, selection;
  function Key({ marker }) {
    // Exercise the actual key and menu callbacks without mounting a browser portal.
    const trigger = TimelineMotionKey({ ...base, owner: 'owner', ...marker });
    const children = TimelineItemButton(trigger.props).props.children;
    button = children[0].props;
    const positioner = children[1]?.props?.children.props.children;
    const popup = positioner?.props.children;
    item = require('react').Children.toArray(popup?.props.children).find(node => node.props.onClick === trigger.props.remove)?.props;
    return null;
  }
  const pointer = { button: 0, pointerId: 1, currentTarget: { focus() {}, setPointerCapture() {} }, clientX: 0 };
  const event = key => ({ key, preventDefault() {}, stopPropagation() {}, nativeEvent: {} });
  const openMenu = async () => act(() => button.onContextMenu({
    preventDefault() {}, currentTarget: pointer.currentTarget, clientX: 10, clientY: 20
  }));

  await t.test('1 - picking a key includes its own parent when shift-adding another clip', async () => {
    const lamp = { id: 'lamp', startMs: 0 };
    const entries = [
      { light: lamp, key: lightKey(lamp) },
      ...[{ id: 'actor', clipId: 'a' }, { id: 'actor', segmentId: 'path' }, { id: 'prop', segmentId: 'a' }].map(object => ({ object, key: objectKey(object) }))
    ];
    for (const [detail, light, expected] of [
      [undefined, { intervalStart: 0 }, entries[0].key],
      [{ id: 'actor', clipId: 'a', actionKey: true, time: 0 }, undefined, entries[1].key],
      [{ id: 'actor', segmentId: 'a', time: 0 }, undefined, entries[1].key],
      [{ id: 'actor', segmentId: 'path', time: 0 }, undefined, entries[2].key],
      [{ id: 'prop', segmentId: 'a', time: 0 }, undefined, entries[3].key],
      [{ id: 'actor', part: 'hand', time: 0 }, undefined, undefined],
      [undefined, { intervalStart: 450 }, undefined]
    ]) {
      const parents = selectedClipKeys(entries, new Set(), detail, 'lamp', light);
      let group;
      function Harness() {
        group = useClipGroup({ selection: parents, select: keys => { selection = keys; } }, undefined, 100, 10, 0, () => {});
        return null;
      }
      await mount(createElement(Harness));
      group.choose(shotKey('other'), true);
      assert.deepEqual([...selection], [...(expected ? [expected] : []), shotKey('other')]);
    }
  });

  await t.test('2 - navigating to an A/B cut with B+C selected picks B on action and motion lanes', async () => {
    const chosen = new Set(['b', 'c'].map(clipId => objectKey({ id: 'actor', clipId })));
    const nav = {};
    const selected = { id: 'actor', clipId: 'c', whole: true };
    const row = lane => label => { nav[lane] = label.props.children[0].props.seek; return null; };
    await mount(createElement(TimelineClipGroup.Provider, { value: { selection: chosen, shown: new Map() } },
      createElement(CharacterMotionRow, { ...base, selected, clips, segments: paths, row: row('motion'),
        highlighted: id => chosen.has(objectKey({ id: 'actor', clipId: id })), select: m => { selection = m.segmentId; } }),
      createElement(ObjectKeyRow, { ...base, selected, model, track: { id: 'actor', clips, keys: [] }, row: row('action'),
        select: m => { selection = m.clipId; } })));
    const { SoftboxTimelineRows } = require('../src/renderer/timeline/softbox-timeline-rows.tsx');
    const stationTimes = [0, 100, 200, 300];
    const light = { objectId: 'lamp', name: 'Lamp', size: [1, 1], intensity: 1, color: '#ffffff', position: [0, 0, 0],
      positionKeys: stationTimes.map(time => ({ time, position: [0, 0, 0] })),
      animation: { intensity: [{ time: 100, clipStartMs: 0, value: 1 }, { time: 100, clipStartMs: 100, value: 2 }] } };
    const lightClips = [100, 200].map(startMs => ({ id: 'lamp', startMs }));
    let disclosure;
    await mount(createElement(TimelineClipGroup.Provider, { value: { selection: new Set(lightClips.map(lightKey)), shown: new Map() } },
      createElement(SoftboxTimelineRows, { ...base, time: 0, boxes: [light], selectedId: 'lamp', selectedClips: lightClips,
        select() {}, seek(_ms, _id, _time, _clips, _channel, start) { selection = start; }, targets: () => undefined,
        row(label, content, cls) {
          if (cls.startsWith('timeline-camera')) disclosure = label.props.children[1].props.onClick;
          if (content?.props?.markers.length) nav[cls.includes('timeline-motion-row') ? 'lightMotion' : 'lightProperty'] = label.props.children[0].props.seek;
          return null;
        } })));
    await act(disclosure);
    assert.deepEqual(Object.keys(nav).sort(), ['action', 'lightMotion', 'lightProperty', 'motion']);
    for (const [lane, seek] of Object.entries(nav)) {
      seek(100);
      assert.equal(selection, lane.startsWith('light') ? 100 : 'b');
    }
  });

  await t.test('3 - right-click selects the marker and deletion clears its detail after save', async () => {
    let marker, afterSave, saved;
    const track = { id: 'actor', clips, keys: [] };
    await mount(createElement(ObjectKeyRow, { ...base, model, track, selected: undefined,
      row(_, content) { marker = content.props.children[1].props.markers[0]; return null; },
      select: value => { selection = value; }, clearKeySelection: () => { selection = undefined; },
      save: (next, done) => { saved = next; afterSave = done; } }));
    await mount(createElement(Key, { marker }));
    await openMenu();
    assert.deepEqual(selection, { clipId: 'a', actionKey: true, time: 0 });
    await act(() => item.onClick());
    assert.deepEqual(saved.clips[0].channels[0].keys.map(k => k.time), [100]);
    assert.equal(saved.clips[1], clips[1]);
    assert.equal(selection.clipId, 'a');
    afterSave();
    assert.equal(selection, undefined);
  });

  await t.test('4 - Delete and Backspace during a drag remove once, while Escape cancels without saving', async () => {
    for (const key of ['Delete', 'Backspace', 'Escape']) {
      const calls = [];
      await mount(createElement(Key, { key, marker: { label: 'Key', timeMs: 100, endMs: 200,
        move: () => calls.push('move'), select: () => calls.push('select'), remove: () => calls.push('remove'),
        preview: ms => calls.push(ms) } }));
      await act(() => button.onPointerDown(pointer));
      await act(() => button.onPointerMove({ ...pointer, clientX: 20 }));
      await act(() => button.onKeyDown(event(key)));
      await act(() => button.onPointerUp({ ...pointer, clientX: 20 }));
      assert.deepEqual(calls, key === 'Escape' ? [120, null] : [120, null, 'remove']);
    }
  });

  await t.test('5 - snapping a light motion key back to its time leaves implicit keys untouched', async () => {
    const box = { positionKeys: [0, 100].map(time => ({ time, position: [time, 0, 0] })) };
    let result = box;
    await mount(createElement(Key, { key: 'light', marker: { label: 'Light', timeMs: 0, endMs: 100,
      snapTime: () => 0, move: ms => { result = editLightMotion(box, 0, 0, ms); } } }));
    await act(() => button.onPointerDown(pointer));
    await act(() => button.onPointerUp({ ...pointer, clientX: 4 }));
    assert.equal(result, box);
    assert.equal(result.positionKeys[1].motionKeys, undefined);
    assert.notEqual(editLightMotion(box, 0, 0, 0, [1, 2, 3]), box, 'An authored pose edit at the same time still saves');
  });

  await t.test('6 - a held action previews and saves at its last writable source time', async () => {
    const trimmed = { ...clips[0], startMs: 500, durationMs: 180, playbackRate: 1.5, sourceWindow: { start: 0.1, end: 1 } };
    // The trimmed source starts at 30 ms. Source 100 maps to timeline 546 2/3 ms.
    for (const occupied of [false, true]) {
      const source = { ...action, channels: [{ part: 'hand', keys: occupied ? [pose(30), pose(60), pose(100)] : [pose(30), pose(60)] }] };
      let marker, draft, saved;
      await mount(createElement(ObjectKeyRow, { ...base, model: { ...model, actions: [source] }, track: { id: 'actor', keys: [], clips: [trimmed] },
        row(_, content) { marker = content.props.children[1].props.markers[1]; return null; },
        select: value => { selection = value; }, save: (next, done) => { saved = next; done(); } }));
      await mount(createElement(Key, { key: 'held', marker: { ...marker, preview: ms => { draft = ms; } } }));
      await act(() => button.onPointerDown(pointer));
      await act(() => button.onPointerMove({ ...pointer, clientX: 140 }));
      const shown = draft;
      const destination = occupied ? 99 : 100;
      assert.equal(shown, 500 + (destination - 30) / 1.5);
      await act(() => button.onPointerUp({ ...pointer, clientX: 140 }));
      assert.deepEqual(saved.clips[0].channels[0].keys.map(k => k.time), occupied ? [30, 99, 100] : [30, 100]);
      assert.equal(selection.time, shown);
    }
  });
  const { TimelineSnapHint, TimelineTime } = require('../src/renderer/timeline/timeline-position.ts');
  const { SoftboxTimelineRows } = require('../src/renderer/timeline/softbox-timeline-rows.tsx');
  const { KeyMarker } = require('../src/renderer/timeline/timeline-key-strip.tsx');
  const { TimelineModelKeys } = require('../src/renderer/timeline/timeline-model-keys.tsx');
  const { encodeScene, decodeScene } = require('../dist/node/runtime/scene-file');
  const light = { objectId: 'lamp', name: 'Lamp', size: [1, 1], intensity: 1, range: 8, color: '#ffffff',
    position: [0, 0, 0], target: [0, 1, 0], positionKeys: [0, 100, 200].map(time => ({ time, position: [time, 0, 0] })) };
  function reload(box) {
    const project = characterAnimation();
    project.modeling.softboxes = [box];
    return decodeScene(JSON.parse(JSON.stringify(encodeScene(project)))).modeling.softboxes[0];
  }
  async function lightRows(box, props = {}) {
    const rows = {};
    let disclosure, saved, picked;
    await mount(null);
    await mount(createElement(SoftboxTimelineRows, { ...base, boxes: [box], selectedId: 'lamp', time: 100, ...props,
      select() {}, seek(ms, id, cursor, clips, channel, start) { picked = { ms, channel, start }; },
      save(boxes, done) { saved = boxes[0]; done?.(); }, targets: () => undefined,
      row(label, content, cls) {
        if (cls.startsWith('timeline-camera')) disclosure = label.props.children[1].props.onClick;
        if (content?.props?.markers) {
          const [nav, capture] = label.props.children;
          rows[cls.includes('timeline-motion-row') ? 'motion' : nav.props.label] = { markers: content.props.markers, capture: capture.props };
        }
        return null;
      } }));
    await act(disclosure);
    const property = Object.values(rows).find(r => r !== rows.motion && r.markers.length);
    return { ...rows, property, picked: () => picked, saved: () => saved };
  }
  async function actionRow(time, options) {
    let markers, capture, picked, saved;
    await mount(createElement(TimelineTime.Provider, { value: time }, createElement(ObjectKeyRow, { ...base,
      track: { id: 'actor', keys: [], clips }, model, ...options,
      row(label, content) { markers = content.props.children[1].props.markers; capture = label.props.children[1].props; return null; },
      select(key) { picked = key; }, save(next, done) { saved = next; done?.(); } })));
    return { markers, capture, picked: () => picked, saved: () => saved };
  }

  await t.test('subtrack 1 - selecting, moving and deleting fractional light keys preserves their neighbor', async () => {
    const points = [.501, .504].map((at, i) => ({ at, position: [i + 1, 0, 0] }));
    const box = { ...light, positionKeys: [light.positionKeys[0], { ...light.positionKeys[1], motionKeys: points }] };
    const time = points[1].at * 100;
    const row = await lightRows(reload(box), { time, selectedKeyTime: time, selectedInterval: 0 });
    const [first, second] = row.motion.markers;
    assert.deepEqual([first.selected, second.selected], [false, true]);
    row.motion.capture.onClick();
    assert.deepEqual(row.picked(), { ms: time, channel: 'position', start: 0 });
    second.move(70);
    assert.deepEqual(reload(row.saved()).positionKeys[1].motionKeys, [points[0], { ...points[1], at: .7 }]);
    second.remove();
    assert.deepEqual(reload(row.saved()).positionKeys[1].motionKeys, [points[0]]);
    const { setSoftboxKey } = require('../src/shared/softbox-motion.ts');
    const { setLightKey } = require('../src/shared/light-animation.ts');
    const station = setSoftboxKey(box, 150.4, [2, 1, 0]);
    const property = setLightKey(station, 'intensity', time, 3);
    const restored = reload(property);
    assert.equal(restored.positionKeys.at(-1).time, 150);
    assert.equal(restored.animation.intensity[0].time, 50);
  });

  await t.test('subtrack 2 - standalone and both clip owners remain independently editable at one light cut', async () => {
    const keys = [null, 0, 100].map((clipStartMs, i) => ({ time: 100, value: i + 1, clipStartMs }));
    const box = reload({ ...light, animation: { intensity: keys } });
    const row = await lightRows(box, { selectedChannel: 'intensity', selectedKeyTime: 100, selectedInterval: null });
    const markers = row.property.markers;
    assert.deepEqual(markers.map(k => k.selected), [true, false, false]);
    let offsets;
    function Handles() {
      const strips = TimelineModelKeys({ ...base, markers }).props.children;
      offsets = strips.map(strip => strip.props.children[1][0].props.offset);
      return null;
    }
    await mount(createElement(Handles));
    assert.deepEqual(offsets, [-18, 0, 18]);
    for (const [i, marker] of markers.entries()) {
      marker.select();
      assert.equal(row.picked().start, keys[i].clipStartMs);
      marker.remove();
      assert.deepEqual(reload(row.saved()).animation.intensity, keys.filter((_, j) => i !== j));
    }
    markers[0].move(250);
    const moved = reload(row.saved()).animation.intensity;
    assert.deepEqual(moved, [...keys.slice(1), { ...keys[0], time: 250 }]);
  });

  await t.test('subtrack 3 - at a selected A/B cut recording honors the focused clip on each lane', async () => {
    const refs = [0, 100].map(startMs => ({ id: 'lamp', startMs }));
    for (const reverse of [false, true]) {
      const selectedClips = reverse ? [...refs].reverse() : refs;
      const start = selectedClips.at(-1).startMs;
      const row = await lightRows({ ...light, animation: { intensity: [{ time: 40, value: 1 }] } }, { selectedClips });
      row.motion.capture.onClick();
      assert.equal(row.picked().start, start);
      row.property.capture.onClick();
      assert.equal(row.picked().start, start);
      const { lightOwner } = require('../src/shared/light-key-timing.ts');
      assert.equal(lightOwner(light, row.saved().animation.intensity.at(-1)), start);

      const focus = reverse ? 'a' : 'b';
      const value = { shown: new Map(), selection: new Set(['a', 'b'].map(clipId => objectKey({ id: 'actor', clipId }))) };
      const selected = { clipId: focus, whole: true };
      let actionButton, motionButton, picked;
      await mount(createElement(TimelineTime.Provider, { value: 100 }, createElement(TimelineClipGroup.Provider, { value },
        createElement(ObjectKeyRow, { ...base, selected, model, track: { id: 'actor', clips, keys: [] },
          row(label) { actionButton = label.props.children[1].props; return null; }, select(m) { picked = m.clipId; } }),
        createElement(CharacterMotionRow, { ...base, selected, clips, segments: paths, highlighted: id => ['a', 'b'].includes(id),
          row(label) { motionButton = label.props.children[1].props; return null; }, select(m) { picked = m.segmentId; } }))));
      actionButton.onClick();
      assert.equal(picked, focus);
      motionButton.onClick();
      assert.equal(picked, focus);
    }
  });

  await t.test('subtrack 4 - recording a 3x action resolves the key in source time', async () => {
    const source = { ...action, durationMs: 600, channels: [{ part: 'hand', keys: [pose(299), pose(300)] }] };
    const options = { track: { id: 'actor', keys: [], clips: [{ ...clips[0], playbackRate: 3, durationMs: 200 }] },
      model: { ...model, actions: [source] } };
    const row = await actionRow(299 / 3, options);
    row.capture.onClick();
    assert.equal(row.picked().time, 299 / 3);
    assert.equal(row.saved(), undefined);
    const empty = await actionRow(301 / 3, options);
    empty.capture.onClick();
    assert.deepEqual(empty.saved().clips[0].channels[0].keys.map(k => k.time), [299, 300, 301]);
    assert.equal(empty.picked().time, 301 / 3);
  });

  await t.test('subtrack 5 - parent move and trim previews retain the selected action and trajectory diamonds', async () => {
    const { retimeCharacterSegment } = require('../src/shared/character-motion-edit.ts');
    for (const id of ['actor', 'prop']) {
      for (const span of [{ startMs: 40, durationMs: 100 }, { startMs: 10, durationMs: 60 }, undefined]) {
        const value = { selection: new Set(), shown: new Map(span ? [[objectKey({ id, clipId: 'a' }), span]] : []) };
        const preview = span ? [retimeCharacterSegment(paths[0], span.startMs, span.durationMs)] : paths.slice(0, 1);
        const expected = span ? span.startMs + span.durationMs : 100;
        let motion, animation, picked;
        await mount(createElement(TimelineClipGroup.Provider, { value }, createElement(TimelineTime.Provider, { value: 100 },
          createElement(CharacterMotionRow, { ...base, owner: id, segments: paths.slice(0, 1), previewSegments: preview, clips: [],
            selected: { segmentId: 'a', time: 100 }, highlighted: () => true, select(m) { picked = m.time; },
            row(_, content) { motion = content.props.markers; return null; } }),
          id === 'actor' && createElement(ObjectKeyRow, { ...base, model, track: { id, clips: clips.slice(0, 1), keys: [] },
            selected: { clipId: 'a', actionKey: true, time: 100 }, select(m) { picked = m.time; },
            row(_, content) { animation = content.props.children[1].props.markers; return null; } }))));
        for (const markers of [motion, animation].filter(Boolean)) {
          assert.deepEqual(markers.map(m => m.selected), [false, true], id);
          assert.equal(markers[1].timeMs, expected);
          markers[1].select();
          assert.equal(picked, 100);
        }
      }
    }
  });

  async function dragKey(kind, stats) {
    function Handle() {
      const props = { ...base, label: kind, owner: kind, timeMs: 100, endMs: 200,
        snapTime(ms) { stats.hint = 120; return 120; }, select() { stats.selected++; }, move() { stats.moved++; },
        preview(value) { stats.preview = value; } };
      const marker = kind === 'camera' ? KeyMarker({ ...props, lane: 'motion', at: .5, start: 0, duration: 200 }) : TimelineMotionKey(props);
      button = marker.props;
      return null;
    }
    await mount(createElement(TimelineSnapHint.Provider, { value: () => { stats.hint = undefined; } }, createElement(Handle)));
  }

  await t.test('drag 1 - Escape and pointer cancellation immediately clear the snap guide on all four tracks', async () => {
    for (const kind of ['camera', 'light', 'actor', 'prop']) {
      for (const cancel of ['Escape', 'onPointerCancel', 'onLostPointerCapture']) {
        const stats = { selected: 0, moved: 0 };
        await dragKey(kind, stats);
        await act(() => button.onPointerDown(pointer));
        await act(() => button.onPointerMove({ ...pointer, clientX: 18 }));
        assert.equal(stats.hint, 120, kind);
        await act(() => cancel === 'Escape' ? button.onKeyDown(event(cancel)) : button[cancel](pointer));
        assert.equal(stats.hint, undefined, kind);
        assert.equal(stats.preview, null, kind);
        await act(() => button.onPointerUp({ ...pointer, clientX: 18 }));
        assert.deepEqual([stats.selected, stats.moved], [0, 0], kind);
      }
    }
  });

  await t.test('drag 2 - returning to the origin preserves multi-selection while a click still selects on all four tracks', async () => {
    for (const kind of ['camera', 'light', 'actor', 'prop']) {
      const stats = { selected: 0, moved: 0 };
      await dragKey(kind, stats);
      await act(() => button.onPointerDown(pointer));
      await act(() => button.onPointerMove({ ...pointer, clientX: 18 }));
      await act(() => button.onPointerMove({ ...pointer, clientX: 1 }));
      assert.equal(stats.hint, undefined);
      await act(() => button.onPointerUp(pointer));
      assert.deepEqual([stats.selected, stats.moved], [0, 0], kind);
      await act(() => button.onPointerDown(pointer));
      await act(() => button.onPointerUp({ ...pointer, clientX: 1 }));
      assert.deepEqual([stats.selected, stats.moved], [1, 0], kind);
    }
  });

  await t.test('window blur, locking and right-click clear captured key gestures before release', async () => {
    const view = new EventTarget();
    let captured = false;
    const target = { ownerDocument: { defaultView: view }, focus() {}, setPointerCapture() { captured = true; },
      hasPointerCapture() { return captured; }, releasePointerCapture() { captured = false; } };
    for (const trigger of ['blur', 'locked', 'contextmenu', 'unmount']) {
      let commits = 0, picked = 0, preview;
      const marker = { label: 'Key', timeMs: 50, endMs: 200, select() { picked++; }, move() { commits++; }, preview(ms) { preview = ms; } };
      const render = locked => mount(createElement(Key, { marker: { ...marker, locked } }));
      await render(false);
      await act(() => button.onPointerDown({ ...pointer, currentTarget: target }));
      await act(() => button.onPointerMove({ ...pointer, clientX: 25 }));
      assert.equal(preview, 75);
      if (trigger === 'blur') await act(() => view.dispatchEvent(new Event('blur')));
      if (trigger === 'locked') await render(true);
      if (trigger === 'contextmenu') await openMenu();
      if (trigger === 'unmount') await mount(null);
      assert.equal(preview, null, trigger);
      assert.equal(captured, false, trigger);
      await act(() => button.onPointerUp({ ...pointer, clientX: 25 }));
      assert.equal(commits, 0, trigger);
      assert.equal(picked, Number(trigger === 'contextmenu'), trigger);
      await mount(null);
    }
  });

  await t.test('group snaps produce writable milliseconds and a return to the origin keeps the original span', async () => {
    const focus = { key: 'clip', startMs: 13, durationMs: 50 };
    const plan = { moving: [focus], fixed: [], bounds: { min: 0, max: 300, minDuration: 1 } };
    let group, hint;
    function Harness() {
      group = useClipGroup({ selection: new Set(['clip']), entries: [focus], plan: () => plan }, undefined, 1000, 10, 26.6, ms => { hint = ms; });
      return null;
    }
    await mount(createElement(Harness));
    const move = group.gesture('clip');
    assert.deepEqual(move.timing(13, true), { startMs: 27, durationMs: 50 });
    assert.equal(hint, 27);
    for (const edge of [undefined, 'left', 'right']) {
      assert.deepEqual(group.gesture('clip', edge).timing(0, true), { startMs: 13, durationMs: 50 });
      assert.equal(hint, undefined);
    }
  });

  await t.test('a selected diamond and its parent have separate focus for clip right-click and additive selection', async () => {
    const { TimelineSpanButton } = require('../src/renderer/timeline/timeline-span-button.tsx');
    const group = { shown: new Map(), selection: new Set(['clip']), choose: () => false };
    let props, chosen = 0;
    function Harness({ keySelected }) {
      const element = TimelineSpanButton({ ...base, span: { startMs: 0, durationMs: 100 }, clipKey: 'clip',
        selected: true, keySelected, select() { chosen++; } });
      props = element.props.children[0].props;
      return null;
    }
    const render = keySelected => mount(createElement(TimelineClipGroup.Provider, { value: group }, createElement(Harness, { keySelected })));
    await render(true);
    assert.equal(props['aria-pressed'], false);
    props.selectForMenu();
    assert.equal(chosen, 1);
    assert.ok(group.selection.has('clip'));
    await render(false);
    assert.equal(props['aria-pressed'], true);
    props.selectForMenu();
    assert.equal(chosen, 1);
  });

  await t.test('a camera trim projects its selected diamond and line while preserving its authored time', async () => {
    const { ShotKeyStrip } = require('../src/renderer/timeline/timeline-key-strip.tsx');
    let handle, line;
    function Harness({ duration }) {
      const strip = ShotKeyStrip({ ...base, startPx: 0, shownDuration: duration, range: { start: 10, end: 110, shot: { durationMs: 100 } },
        selectedTime: 60, lane: 'motion', markers: [{ at: 0, editable: true }, { at: .5, editable: true }], leftGap: Infinity, rightGap: Infinity });
      line = strip.props.children[0].props.style;
      handle = KeyMarker(strip.props.children[2][1].props).props;
      return null;
    }
    for (const duration of [100, 40, 100]) {
      await mount(createElement(Harness, { duration }));
      assert.equal(handle['aria-pressed'], true);
      assert.equal(handle.style.left, duration / 2);
      assert.equal(line.width, duration / 2);
    }
  });

  await t.test('framing preview markers route Delete on endpoints without exposing their delete menu', async () => {
    const { PreviewKeyMarker, ShotKeyStrip } = require('../src/renderer/timeline/timeline-key-strip.tsx');
    const selections = [], removals = [], protectedAttempts = [];
    let marker;
    function Harness({ lane, at, editable = true, locked, sourceLocked = false }) {
      const strip = ShotKeyStrip({ ...base, startPx: 0, range: { start: 100, end: 1100, shot: { durationMs: 1000, sourceLocked } },
        scale: 100, lane, previewOnly: true, locked: true, previewKeysLocked: locked, markers: [{ at, editable }],
        leftGap: Infinity, rightGap: Infinity, select: at => selections.push([lane, at]), remove: at => {
          if (at === 0 || at === 1) protectedAttempts.push([lane, at]);
          else removals.push([lane, at]);
        } });
      const [element] = strip.props.children[2];
      assert.equal(element.type, PreviewKeyMarker);
      marker = PreviewKeyMarker(element.props);
      return null;
    }
    const shortcut = () => ({
      key: 'Delete', nativeEvent: {}, preventDefault() {}, stopPropagation() {}
    });
    for (const lane of ['motion', 'framing']) {
      await mount(createElement(Harness, { lane, at: 0.3 }));
      assert.equal(marker.type, TimelineItemButton);
      assert.equal(marker.props.style.left, 30);
      assert.equal(marker.props.disabled, undefined);
      marker.props.onClick();
      marker.props.onKeyDown(shortcut());
      marker.props.selectForMenu();
      marker.props.remove();
    }
    for (const options of [{ at: 0, editable: false }, { at: 1 }, { at: 0.3, editable: false }, { at: 0.3, sourceLocked: true }]) {
      await mount(createElement(Harness, { lane: 'motion', ...options }));
      assert.notEqual(marker.type, TimelineItemButton);
      marker.props.onKeyDown(shortcut());
    }
    await mount(createElement(Harness, { lane: 'framing', at: 0.3, locked: true }));
    assert.equal(marker.props.locked, true);
    marker.props.onKeyDown(shortcut());
    const eachLane = [['motion', 0.3], ['motion', 0.3], ['framing', 0.3], ['framing', 0.3]];
    assert.deepEqual(selections, eachLane);
    assert.deepEqual(removals, eachLane);
    assert.deepEqual(protectedAttempts, [['motion', 0], ['motion', 1]]);
  });

  await t.test('timeline name input limits completed Chinese text and saves only on blur', async () => {
    const { TimelineNameInput } = require('../src/renderer/timeline/timeline-name-input.tsx');
    const changes = [];
    let field;
    function Harness({ name }) {
      field = TimelineNameInput({ name, label: 'Rename', finish: name => changes.push(name) }).props;
      return null;
    }
    await mount(createElement(Harness, { name: 'Original' }));
    const value = '微'.repeat(19) + '距视图';
    const event = { currentTarget: { value } };
    field.onCompositionStart();
    await act(() => field.onChange(event));
    assert.equal(field.value, value);
    await act(() => field.onCompositionEnd(event));
    assert.equal(field.value, '微'.repeat(19) + '距');
    assert.deepEqual(changes, []);
    field.onBlur({ currentTarget: { value: field.value } });
    assert.deepEqual(changes, ['微'.repeat(19) + '距']);
    field.onBlur({ currentTarget: { value: '   ' } });
    assert.equal(changes.at(-1), undefined);
  });

  await t.test('recording a second standalone light station selects the new parent interval', async () => {
    const row = await lightRows({ ...light, positionKeys: [light.positionKeys[0]] }, { time: 70 });
    row.motion.capture.onClick();
    assert.deepEqual(row.picked(), { ms: 70, channel: 'position', start: 0 });
    assert.deepEqual(row.saved().positionKeys.map(k => k.time), [0, 70]);
  });

});

test('transmissive GLB materials share one scene color request and release it after the last removal', t => {
  const { trackMaterialRefraction } = require('../src/renderer/viewport/material-refraction.ts');
  const { app, camera } = objectControlsFixture(t);
  function material(name, refraction, textured = false) {
    const asset = new pc.Asset(name, 'material');
    const surface = new pc.StandardMaterial();
    surface.useDynamicRefraction = true;
    surface.refraction = refraction;
    if (textured) surface.refractionMap = new pc.Texture(app.graphicsDevice);
    asset.resource = surface;
    app.assets.add(asset);
    return asset;
  }
  const opaque = material('opaque', 0);
  const glass = material('glass', 1);
  const changes = [];
  trackMaterialRefraction(app, camera.camera, enabled => changes.push(enabled));
  const patterned = material('patterned glass', 0, true);
  app.assets.remove(glass);
  assert.equal(camera.camera.renderSceneColorMap, true, 'A textured refractor still needs the opaque scene');
  app.assets.remove(patterned);
  assert.equal(camera.camera.renderSceneColorMap, false, 'An opaque scene needs no refraction pass');
  app.assets.remove(opaque);
  assert.deepEqual(changes, [true, false], 'Only the first and last transmissive material change the render passes');
  patterned.resource.refractionMap.destroy();
});
test('axis labels scrub with capture, fine control, one commit and cancellable previews', t => {
  const { startAxisScrub } = require('../src/renderer/camera/axis-scrub.ts');
  global.window = new EventTarget();
  global.HTMLInputElement = class {};
  t.after(() => { delete global.window; delete global.HTMLInputElement; });
  let captured;
  const input = { value: '1', disabled: false };
  const handle = Object.assign(new EventTarget(), {
    parentElement: { querySelector: () => input }, ownerDocument: {}, dataset: {},
    setPointerCapture: id => { captured = id; }, hasPointerCapture: id => captured === id,
    releasePointerCapture: () => { captured = undefined; }
  });
  const previews = [], changes = [];
  const begin = () => startAxisScrub({ currentTarget: handle, button: 0, pointerId: 1, isPrimary: true,
    clientX: 50, preventDefault() {}, stopPropagation() {} }, {
    value: 1, min: Number.MIN_VALUE, max: 2, precision: 4, step: 0.01,
    preview: n => previews.push(n), change: n => changes.push(n)
  });
  function fire(type, clientX, shiftKey = false) {
    handle.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, clientX, shiftKey }));
  }
  begin();
  fire('pointermove', 70);
  assert.equal(input.value, '1.2');
  fire('pointermove', 80, true);
  assert.equal(input.value, '1.21');
  assert.deepEqual(changes, []);
  fire('pointerup', 80);
  assert.equal(captured, undefined);
  assert.deepEqual(previews, [1.2, 1.21, undefined]);
  assert.deepEqual(changes, [1.21]);
  begin();
  fire('pointermove', -500);
  assert.equal(input.value, '0.0001');
  window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.equal(input.value, '1');
  fire('pointerup', -500);
  begin();
  fire('pointermove', 200);
  assert.equal(input.value, '2');
  fire('pointercancel', 200);
  begin();
  fire('pointerup', 51);
  assert.deepEqual(changes, [1.21]);
  assert.equal(captured, undefined);
  assert.equal(input.value, '1');
});

test('linked scaling previews sibling values without remounting the edited axis', async t => {
  const { TransformVector } = require('../src/renderer/inspector/object-transform-inspector.tsx');
  const { createElement, act } = require('react');
  const { createRoot } = require('react-dom/client');
  const doc = Object.assign(new EventTarget(), { nodeType: 9 });
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: doc }));
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { document: doc, HTMLIFrameElement: class {} };
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  t.mock.method(require('../src/renderer/i18n/language.ts'), 'useLanguage', () => ({ t: key => key }));
  let toggle, fields;
  function Inspector() {
    const vector = TransformVector({ extent: true, value: [2, 3, 4], title: 'scale', locked: false });
    toggle = vector.props.children[0].props.children[1].props.children.props.onClick;
    fields = vector.props.children[1].props.children.map(node => node.props);
    return null;
  }
  await act(() => root.render(createElement(Inspector)));
  await act(() => toggle());
  await act(() => fields[0].preview(4));
  assert.deepEqual(fields.map(f => f.value), [2, 8, 6]);
  await act(() => fields[0].preview(3));
  assert.deepEqual(fields.map(f => f.value), [2, 6, 4.5]);
  await act(() => fields[0].preview());
  assert.deepEqual(fields.map(f => f.value), [2, 4, 3]);
});

test('animation timing wheel batches an edit, respects bounds and supports fine steps', async t => {
  const { bindNumberWheel } = require('../src/renderer/inspector/camera-inspector-fields.tsx');
  const field = new EventTarget();
  const input = Object.assign(new EventTarget(), {
    parentElement: field, min: '0.001', max: '1.15', value: '1', focus() {},
    blur() { this.dispatchEvent(new Event('blur')); }
  });
  Object.defineProperty(input, 'valueAsNumber', { get: () => Number(input.value) });
  const commits = [];
  input.addEventListener('blur', () => commits.push(input.value));
  const dispose = bindNumberWheel(input, 0.1, 3);
  t.after(dispose);
  function scroll(deltaY, options = {}) {
    const e = Object.assign(new Event('wheel', { cancelable: true }), { deltaY, deltaX: 0, deltaMode: 0, ...options });
    field.dispatchEvent(e);
    return e.defaultPrevented;
  }
  assert.equal(scroll(-100, { ctrlKey: true }), false);
  assert.equal(scroll(-100), true);
  assert.equal(input.value, '1.1');
  scroll(-100);
  assert.equal(input.value, '1.15');
  scroll(100, { shiftKey: true });
  assert.equal(input.value, '1.14');
  assert.deepEqual(commits, []);
  await new Promise(resolve => setTimeout(resolve, 230));
  assert.deepEqual(commits, ['1.14']);
  input.value = '0.05';
  scroll(100);
  assert.equal(input.value, '0.001');
  dispose();
  assert.equal(scroll(-100), false);
});
