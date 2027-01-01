const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const pc = require('playcanvas/build/playcanvas/src/index.js');

function loadRenderer(name, imports, globals = {}) {
  const filename = join(__dirname, '../src/renderer', name.endsWith('.tsx') ? name : name + '.ts');
  const { outputText } = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
  });
  const exports = {};
  runInNewContext(outputText, {
    exports,
    require(id) {
      if (id === 'playcanvas') return pc;
      assert.ok(Object.hasOwn(imports, id), `Unexpected import: ${id}`);
      return imports[id];
    },
    ...globals
  }, { filename });
  return exports;
}

test('imported underwater lights use the shadow settings for their role', t => {
  const canvas = { id: 'underwater-light-shadows', width: 1, height: 1, addEventListener() {} };
  const app = new pc.AppBase(canvas);
  app.init({ graphicsDevice: new pc.NullGraphicsDevice(canvas), resourceHandlers: [],
    componentSystems: [pc.LightComponentSystem] });
  t.after(() => app.destroy());
  const { studioSoftboxes } = loadRenderer('island/studio-softboxes', {
    '../../shared/light-animation': require('../dist/node/shared/light-animation'),
    '../../shared/softbox-motion': require('../dist/node/shared/softbox-motion'),
    '../../shared/studio-light': require('../dist/node/shared/studio-light'),
    '../viewport-controls/subject-bounds': { refreshSubjectGeometry() {} },
    './softbox-body': { softboxBody: () => new pc.Entity('Fixture body', app) },
    './ltc/area-light-luts.json': {}
  });
  const rig = studioSoftboxes(app, () => undefined);
  const key = { objectId: 'imported-water-key', name: 'Sun', type: 'sun', color: '#ffffff',
    position: [2, 6, 1], target: [0, 0, 0], size: [1, 1], range: 45, intensity: 1 };
  const beam = { ...key, objectId: 'imported-water-beam-0', name: 'Beam', type: 'spot' };
  const regularSpot = { ...beam, objectId: 'studio-spot' };
  const emitter = box => rig.panel(box.objectId).findByName('Emitter').light;

  rig.sync([key, beam, regularSpot]);
  const sun = emitter(key);
  assert.deepEqual([sun.shadowBias, sun.normalOffsetBias, sun.shadowResolution, sun.numCascades, sun.shadowDistance],
    [0.15, 0.025, 2048, 2, 45]);
  assert.equal(emitter(beam).castShadows, false);
  assert.equal(emitter(regularSpot).castShadows, true);

  rig.sync([{ ...key, type: 'spot' }, { ...beam, castShadows: true }, regularSpot]);
  assert.equal(emitter(beam).castShadows, true, 'Explicit shadow settings take precedence');
  assert.deepEqual([sun.shadowBias, sun.normalOffsetBias, sun.shadowResolution, sun.numCascades, sun.shadowDistance],
    [0.05, 0, 1024, 1, 40], 'Changing the key to a spot restores default shadow settings');
});

test('the first completed build frames the subject once and preserves a manually changed view', t => {
  const canvas = { id: 'initial-scene-framing', width: 800, height: 600, clientWidth: 800, clientHeight: 600,
    addEventListener() {}, parentElement: { addEventListener() {} } };
  const app = new pc.AppBase(canvas);
  app.init({ graphicsDevice: new pc.NullGraphicsDevice(canvas), resourceHandlers: [],
    componentSystems: [pc.CameraComponentSystem, pc.RenderComponentSystem] });
  app.start = () => {};
  const noop = () => {};
  const subjectBounds = loadRenderer('viewport-controls/subject-bounds', {});
  const objects = loadRenderer('island/editor-objects', {
    '../../shared/surroundings': require('../dist/node/shared/surroundings'),
    '../viewport-controls/subject-bounds': subjectBounds,
    './chair': { chairModel: () => ({ destroy: noop }) },
    './model-object': { buildParts: () => {
      const root = new pc.Entity('mesh', app);
      root.addComponent('render', { type: 'box' });
      return { root, destroy: () => root.destroy() };
    } },
    './weather-particles': {}, './chimney-smoke': {}
  });
  let drawShot;
  const { openSceneEditor } = loadRenderer('island/editor', {
    '../viewport/editor-visibility': loadRenderer('viewport/editor-visibility', {}),
    '../preview/shot-picker': loadRenderer('preview/shot-picker', { '../viewport-controls/selection-colors': loadRenderer('viewport-controls/selection-colors', {}) }),
    '../agents/agent-references': {}, '../preview/shot-depth-of-field': { setupShotLens: noop },
    '../../shared/camera-targets': {},
    '../../shared/editor-framing': require('../dist/node/shared/editor-framing'),
    './light-transform': {}, './continuous-ground': { createGround: () => ({ apply: noop, destroy: noop }) },
    '../camera/guides/camera-surface-pick': { cameraSurfacePicker: noop },
    '../viewport-controls/object-controls': { objectControls: () => ({
      bindInput: noop, sync: noop, sceneChanged: noop, cancel: noop, destroy: noop, clean: read => read()
    }) },
    '../viewport-controls/orbit-drag': loadRenderer('viewport-controls/orbit-drag', {}),
    '../viewport-controls/subject-bounds': subjectBounds,
    '../viewport/animated-objects': { animatedObjects: () => ({ resync: callback => callback() }) },
    '../camera/guides/camera-guides': { cameraGuides: () => ({ destroy: noop, clean: read => read() }) },
    '../viewport/playcanvas-app': { createViewportApp: () => app, trackViewportSize: noop },
    '../preview/shot-preview': { pickShotReference: () => noop, createShotPreview: (_app, _camera, clean) => { drawShot = clean; return { invalidate: noop }; } },
    '../lib/cover-image': {}, './model-object': {},
    '../viewport/placed-assets': { placedAssets: () => ({ ready: true, sync: noop, destroy: noop }) },
    './studio-softboxes': { studioSoftboxes: () => ({ sync: noop, destroy: noop, withoutModels: read => read() }) },
    './environment': { studioEnvironment: () => ({ apply: noop, setOrbitDistance: noop, destroy: noop }) },
    './editor-objects': objects
  }, { AbortController });
  const editor = openSceneEditor(canvas, true, noop, noop);
  t.after(() => editor.destroy());
  const subject = { objectId: 'subject', name: 'Subject', position: [8, 1, -3], rotation: [0, 0, 0], parts: [{}] };
  const scenery = { ...subject, objectId: 'set', role: 'surroundings', position: [0, -2, 0], scale: [200, 1, 200] };
  const built = { projectId: 'test', revision: 1,
    modeling: { objects: [subject, scenery], ground: { level: -3, color: '#999999' } } };
  const preview = { preset: 'back', sequence: 1, framing: { target: [0, 0, 0], distance: 200 } };
  editor.sync({ ...built, generating: true, requestedView: preview });
  assert.equal(editor.cameraPort.read().distance, 200);
  assert.equal(editor.readEditorView(), null, 'An inspection view cannot become a saved editor view');
  editor.sync(built);
  const fitted = editor.cameraPort.read();
  assert.deepEqual(Array.from(fitted.target), subject.position);
  assert.ok(fitted.distance < 5, 'The floor and set must not contribute to the subject bounds');
  const edited = { ...built, revision: 2, modeling: { ...built.modeling,
    objects: [{ ...subject, position: [20, 1, -3] }, scenery] } };
  editor.sync(edited);
  assert.deepEqual(editor.cameraPort.read(), fitted, 'Later scene edits leave the first framing in place');

  const manual = { ...fitted, yaw: 80, distance: 10 };
  editor.sync({ ...edited, generating: true });
  editor.cameraPort.apply(manual);
  editor.sync({ ...edited, generating: true, requestedView: { ...preview, sequence: 2 } });
  assert.deepEqual(structuredClone(editor.readEditorView()), structuredClone(manual));
  editor.sync(edited);
  assert.deepEqual(structuredClone(editor.cameraPort.read()), structuredClone(manual));

  editor.cameraPort.setEditorHidden(new Set(['subject']));
  assert.equal(editor.cameraPort.objectPoints('subject').length, 0);
  drawShot(() => assert.ok(editor.cameraPort.objectPoints('subject').length, 'Shooting sees the authored object'));
  assert.equal(editor.cameraPort.objectPoints('subject').length, 0, 'The editor mask is restored after drawing a shot');
  editor.cameraPort.setEditorHidden(new Set());
  assert.ok(editor.cameraPort.objectPoints('subject').length);
});

function createFramingHarness(t, apply, options = {}) {
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { act, createElement } = React;
  const focus = t.mock.fn();
  let captured;
  const surface = Object.assign(new EventTarget(), {
    focus,
    clientWidth: 900, clientHeight: 500,
    setAttribute() {}, removeAttribute() {},
    setPointerCapture(id) { captured = id; },
    hasPointerCapture(id) { return captured === id; },
    releasePointerCapture(id) {
      captured = undefined;
      this.dispatchEvent(Object.assign(new Event('lostpointercapture'), { pointerId: id }));
    }
  });
  const unbind = t.mock.fn();
  const bind = t.mock.fn(() => unbind);
  const Dialog = () => null;
  const preferences = new Map();
  const { FramingPreview } = loadRenderer('preview/framing-preview.tsx', {
    '../lib/preferences': { readPreference: key => preferences.get(key), savePreference: (key, value) => preferences.set(key, value) },
    '../components/ui/popover': { Popover: 'popover', PopoverContent: 'content', PopoverTrigger: 'trigger' },
    '../../shared/editor-framing': require('../dist/node/shared/editor-framing'),
    './shot-note': loadRenderer('preview/shot-note', { '../../shared/shot-notes': {}, '../agents/agent-references': {} }),
    '../shared/shot-aspect': require('../dist/node/shared/shot-aspect'),
    './inspector/camera-inspector-fields': { NumberField: 'number-field' },
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': require('lucide-react'),
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: 'tooltip' },
    '../../shared/camera-geometry': require('../dist/node/shared/camera-geometry'),
    '../../shared/camera-sequence': {},
    '../../shared/camera-focus': { shootingView: view => view },
    './components/ui/badge': { Badge: () => null },
    '../components/ui/button': { Button: () => null },
    '../i18n/language': { useLanguage: () => ({ t: key => key }) },
    './components/ui/toast': { WindowToast: () => null },
    '../components/ui/dialog': { Dialog, DialogContent: () => null, DialogDescription: () => null,
      DialogFooter: () => null, DialogTitle: () => null },
    '../viewport-controls/orbit-drag': loadRenderer('viewport-controls/orbit-drag', {}),
    '../viewport-controls/ground-pan': loadRenderer('viewport-controls/ground-pan', {}, { AbortController }),
    '../viewport-controls/keyboard-navigation': { bindViewportNavigation: bind }
  }, {
    ...options.animationClock,
    ResizeObserver: class { observe() {} disconnect() {} },
    WheelEvent: { DOM_DELTA_LINE: 1, DOM_DELTA_PAGE: 2 },
    setTimeout, clearTimeout
  });
  const document = Object.assign(new EventTarget(), { nodeType: 9 });
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: document }));
  global.window = { document, HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 4 };
  const camera = { id: 'camera', name: 'Camera', view };
  const port = { preview: t.mock.fn(), read: () => view };
  let output;
  function Harness(props) {
    output = FramingPreview({ camera, view, port, aspect: 16 / 9, apply, ...options, ...props });
    output.props.children[0].props.ref.current = surface;
    return null;
  }
  const render = (editable, timeMs, revision, playing = false, name = camera.name, sampledView = view) =>
    act(() => root.render(createElement(Harness, { editable, timeMs, revision, playing, view: sampledView, camera: { ...camera, name, view: sampledView } })));
  return { act, bind, unbind, focus, render, surface, view, port, Dialog, output: () => output };
}

test('a film click selects without saving a framing key, including on read-only shots', async t => {
  const apply = t.mock.fn();
  const click = t.mock.fn();
  const { render, surface, output } = createFramingHarness(t, apply, { selection: { click } });
  for (const editable of [true, false]) {
    await render(editable, 100, 1);
    const canvas = output().props.children[0].props;
    const down = { pointerId: 1, currentTarget: surface, isPrimary: true, button: 0, clientX: 5, clientY: 5, altKey: true };
    canvas.onPointerDown(down);
    canvas.onPointerMove({ ...down, clientX: 7 });
    canvas.onPointerUp({ ...down, clientX: 7 });
    canvas.onPointerDown(down);
    canvas.onPointerUp({ ...down, clientX: 16 });
  }
  assert.equal(click.mock.callCount(), 2);
  assert.equal(click.mock.calls[0].arguments[1].altKey, true);
  assert.equal(apply.mock.callCount(), 0);
});

test('editing the film draws only the main view and saves on gesture end', async t => {
  const apply = t.mock.fn();
  const { act, bind, render, view, port, output } = createFramingHarness(t, apply, { embedded: true });
  await render(true, 100, 1);
  const [, nav, , options] = bind.mock.calls.at(-1).arguments;
  await act(() => nav.apply({ ...view, distance: 7 }));
  const tiles = port.preview.mock.calls.at(-1).arguments[0];
  assert.equal(tiles.length, 1);
  assert.equal(tiles[0].view.distance, 7);
  assert.ok(!output().props.children.some(child => child?.props?.className === 'framing-preview-actions'));
  assert.equal(apply.mock.callCount(), 0);
  await act(() => options.onTravelEnd());
  assert.equal(apply.mock.callCount(), 1);
});

test('free adjustment sweeps through the scene without staging a change and hands off on input', async t => {
  let tick;
  const animationClock = {
    requestAnimationFrame(fn) { tick = fn; return 1; },
    cancelAnimationFrame() { tick = undefined; },
    matchMedia: () => ({ matches: false })
  };
  const reference = t.mock.fn(), apply = t.mock.fn();
  const { act, bind, render, port, view } = createFramingHarness(t, apply,
    { staged: true, animationClock, reference, exit() {} });
  await render(true, 100, 1);
  const latest = () => port.preview.mock.calls.at(-1).arguments[0][0].view;
  tick(0);
  tick(525);
  assert.ok(latest().distance > view.distance * 1.17);
  assert.ok(latest().yaw > view.yaw && latest().pitch > view.pitch);
  assert.equal(reference.mock.callCount(), 0);
  const nav = bind.mock.calls.at(-1).arguments[1];
  assert.equal(nav.read().yaw, latest().yaw);
  await act(() => nav.apply({ ...nav.read(), distance: 6 }));
  assert.equal(tick, undefined);
  assert.equal(latest().distance, 6);
  assert.equal(reference.mock.callCount(), 1);
  assert.equal(apply.mock.callCount(), 0);
  await render(true, 200, 1);
  assert.equal(tick, undefined);
  assert.equal(latest().distance, 6);
});

test('pressing during entry keeps the displayed camera and dragging continues around the same pivot', async t => {
  let tick;
  const animationClock = {
    requestAnimationFrame(fn) { tick = fn; return 1; },
    cancelAnimationFrame() { tick = undefined; },
    matchMedia: () => ({ matches: false })
  };
  const apply = t.mock.fn();
  const { act, render, surface, output, port } = createFramingHarness(t, apply,
    { staged: true, animationClock, exit() {} });
  surface.clientWidth = 900;
  port.shotPivot = () => [1, 0, 2];
  await render(true, 100, 1);
  const latest = () => port.preview.mock.calls.at(-1).arguments[0][0].view;
  tick(0);
  tick(650);
  const middle = latest();
  const event = { pointerId: 1, currentTarget: surface, isPrimary: true, button: 0, clientX: 5, clientY: 5 };
  await act(() => output().props.children[0].props.onPointerDown(event));
  assert.equal(tick, undefined);
  assert.equal(latest(), middle);
  await act(() => output().props.children[0].props.onPointerMove({ ...event, clientX: 15 }));
  assert.equal(latest().yaw, middle.yaw - 5);
  assert.equal(latest().distance, middle.distance);
  assert.notDeepEqual(latest().target, middle.target);
  assert.equal(apply.mock.callCount(), 0);
});

test('free adjustment settles without displaying a second toolbar or staging the entry orbit', async t => {
  let tick;
  const animationClock = {
    requestAnimationFrame(fn) { tick = fn; return 1; },
    cancelAnimationFrame() { tick = undefined; },
    matchMedia: () => ({ matches: false })
  };
  const reference = t.mock.fn(), apply = t.mock.fn(), exit = t.mock.fn();
  const { act, bind, render, port, view, output } = createFramingHarness(t, apply,
    { staged: true, animationClock, reference, exit });
  port.shotPivot = t.mock.fn(() => [1, 0, 2]);
  await render(true, 100, 1);
  const latest = () => port.preview.mock.calls.at(-1).arguments[0][0].view;
  tick(0);
  tick(500);
  const middle = latest();
  tick(1100);
  assert.ok(latest().pitch > view.pitch);
  await act(() => tick(1300));
  assert.equal(tick, undefined);
  assert.equal(port.shotPivot.mock.callCount(), 1);
  assert.equal(port.shotPivot.mock.calls[0].arguments[2].x, .5);
  assert.equal(port.shotPivot.mock.calls[0].arguments[2].y, .5);
  const { eye } = require('../dist/node/shared/camera-geometry');
  const radius = v => Math.hypot(eye(v)[0] - 1, eye(v)[1], eye(v)[2] - 2) / v.distance;
  assert.ok(Math.abs(radius(middle) - radius(view)) < 1e-8);
  assert.notDeepEqual(eye(middle), eye(view));
  assert.equal(latest(), view);
  assert.ok(middle.distance > view.distance);
  assert.notEqual(middle.yaw, view.yaw);
  assert.equal(latest().yaw, view.yaw);
  assert.equal(latest().pitch, view.pitch);
  assert.equal(latest().up, view.up);
  assert.equal(bind.mock.calls.at(-1).arguments[1].read(), latest());
  await render(true, 100, 1);
  assert.equal(latest().yaw, view.yaw);
  assert.ok(!output().props.children.some(child => child?.props?.className === 'framing-preview-actions'));
  for (const fn of [reference, apply, exit]) assert.equal(fn.mock.callCount(), 0);
});

test('free adjustment continues the real camera pose after orbiting around the preview pose', async t => {
  const stagedView = { target: [2, 1, 0], yaw: 0, pitch: 0, distance: 3 };
  const apply = t.mock.fn(), exit = t.mock.fn();
  let tick;
  const animationClock = { requestAnimationFrame(fn) { tick = fn; return 1; }, cancelAnimationFrame() {}, matchMedia: () => ({ matches: false }) };
  const { act, render, port, output } = createFramingHarness(t, apply, { staged: true, stagedView, animationClock, exit });
  await render(true, 100, 1);
  tick(0);
  tick(220);
  assert.ok(port.preview.mock.calls.at(-1).arguments[0][0].view.yaw > stagedView.yaw);
  tick(1300);
  assert.equal(port.preview.mock.calls.at(-1).arguments[0][0].view, stagedView);
  assert.equal(apply.mock.callCount(), 0);
  assert.ok(!output().props.children.some(child => child?.props?.className === 'framing-preview-actions'));
  await act(() => output().props.onKeyDown({ key: 'Escape' }));
  assert.equal(exit.mock.callCount(), 1);
  assert.equal(apply.mock.callCount(), 0);
});

test('film exploration starts with an optional arc, keeps drag mode on reset and exits separately', async t => {
  let tick;
  const animationClock = { requestAnimationFrame(fn) { tick = fn; return 1; }, cancelAnimationFrame() {}, matchMedia: () => ({ matches: false }) };
  const reference = t.mock.fn();
  const options = { staged: true, inline: true, onExploringChange: t.mock.fn(), reference, animationClock, exit: t.mock.fn(), explore: t.mock.fn(() => null) };
  const { act, render, output, view, port } = createFramingHarness(t, t.mock.fn(), options);
  const toolbar = () => output().props.children.find(node => node?.type === Symbol.for('react.fragment'));
  const entry = () => output().props.children.find(node => node?.props?.className === 'exploration-entry');
  const controls = () => toolbar().props.children[1].props.children;
  await render(true, 100, 1);
  assert.ok(!toolbar());
  assert.equal(entry().props.type, 'button');
  assert.equal(entry().props.variant, 'ghost');
  assert.equal(entry().props.children[1], 'preview.enterFreeView');
  assert.equal(options.explore.mock.calls.at(-1).arguments[2], 'locked');
  const canvas = output().props.children[0].props;
  const event = { currentTarget: canvas.ref.current, isPrimary: true, button: 0, pointerId: 1, clientX: 10, clientY: 10 };
  await act(() => {
    canvas.onPointerDown(event);
    canvas.onPointerMove({ ...event, clientX: 110 });
    canvas.onPointerUp({ ...event, clientX: 110 });
  });
  assert.equal(reference.mock.callCount(), 0);
  assert.ok(!toolbar());
  assert.equal(tick, undefined);
  await act(() => entry().props.onClick());
  assert.equal(options.onExploringChange.mock.calls.at(-1).arguments[0], true);
  tick(0);
  tick(650);
  assert.ok(port.preview.mock.calls.at(-1).arguments[0][0].view.yaw > view.yaw);
  tick(1300);
  assert.equal(port.preview.mock.calls.at(-1).arguments[0][0].view, view);
  assert.equal(reference.mock.callCount(), 0);
  assert.equal(controls()[0].props.children[1].props.children.props.disabled, true);
  assert.equal(controls().filter(Boolean).length, 2);
  assert.equal(controls()[1].props.children[0].props.children.props['aria-label'], 'viewport.rotate');
  await act(() => controls()[1].props.children[1].props.children.props.onClick());
  options.stagedView = { ...view, yaw: 33 };
  await render(true, 300, 1);
  assert.equal(controls()[0].props.children[1].props.children.props.disabled, false);
  await act(() => controls()[0].props.children[1].props.children.props.onClick());
  assert.equal(reference.mock.calls.at(-1).arguments[0].yaw, view.yaw);
  options.stagedView = undefined;
  await render(true, 300, 1);
  assert.equal(output().props['data-drag-mode'], 'pan');
  const [back, reset] = controls()[0].props.children;
  assert.equal(back.props.children[1], 'preview.leaveExploration');
  assert.equal(reset.props.children.props['aria-label'], 'preview.backToFilm');
  await act(() => back.props.onClick());
  assert.equal(options.onExploringChange.mock.calls.at(-1).arguments[0], false);
  assert.ok(!toolbar());
  const fitted = { ...view, target: [1, 2, 3] };
  await act(() => options.explore.mock.calls.at(-1).arguments[3](fitted));
  const observedView = () => port.preview.mock.calls.at(-1).arguments[0][0].view;
  assert.equal(observedView(), view);
  tick(0);
  tick(230);
  assert.deepEqual([...observedView().target], [.5, 1, 1.5]);
  assert.equal(observedView().yaw, view.yaw);
  tick(460);
  assert.equal(observedView(), fitted);
  tick(500);
  const observed = port.preview.mock.calls.at(-1).arguments[0][0].view;
  assert.deepEqual([...observed.target], fitted.target);
  assert.ok(observed.yaw > fitted.yaw);
  await act(() => options.explore.mock.calls.at(-1).arguments[4]());
  assert.equal(options.explore.mock.calls.at(-1).arguments[4], undefined);
  assert.equal(reference.mock.calls.at(-1).arguments[0].yaw, observed.yaw);
  options.stagedView = { ...view, yaw: view.yaw + 350, distance: view.distance / 2 };
  await render(true, 300, 1);
  await act(() => controls()[0].props.children[0].props.onClick());
  tick(600);
  tick(830);
  const halfway = port.preview.mock.calls.at(-1).arguments[0][0].view;
  assert.equal(halfway.yaw, view.yaw + 355);
  assert.equal(halfway.distance, view.distance * .75);
  assert.equal(options.exit.mock.callCount(), 0);
  await act(() => tick(1060));
  assert.equal(options.exit.mock.callCount(), 1);
  assert.ok(!toolbar());
  assert.equal(output().props['data-drag-mode'], undefined);
  await render(true, 300, 1, true);
  assert.ok(!toolbar());
});

test('film entry uses the centre hit and hands off to drag without staging the guide', async t => {
  let tick;
  const animationClock = {
    requestAnimationFrame(fn) { tick = fn; return 1; },
    cancelAnimationFrame() { tick = undefined; },
    matchMedia: () => ({ matches: false })
  };
  const reference = t.mock.fn();
  const { act, render, output, view, port, surface } = createFramingHarness(t, assert.fail,
    { staged: true, inline: true, animationClock, reference });
  surface.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 500 });
  port.shotPivot = t.mock.fn(() => view.target);
  const latest = () => port.preview.mock.calls.at(-1).arguments[0][0].view;
  await render(true, 100, 1);
  await act(() => output().props.children.find(node => node?.props?.className === 'exploration-entry').props.onClick());
  assert.equal(port.shotPivot.mock.calls[0].arguments[3], true);
  tick(0);
  tick(203);
  assert.equal(latest().distance, view.distance * 1.04);
  tick(350);
  assert.equal(latest().yaw, view.yaw + 5);
  const pose = latest();
  const canvas = output().props.children[0].props;
  const down = { currentTarget: surface, isPrimary: true, button: 0, pointerId: 1, clientX: 800, clientY: 250 };
  await act(() => canvas.onPointerDown(down));
  assert.equal(reference.mock.callCount(), 0);
  await act(() => canvas.onPointerMove({ ...down, clientX: 810 }));
  assert.equal(reference.mock.calls[0].arguments[0].yaw, pose.yaw - 5);
  await act(() => canvas.onPointerUp({ ...down, clientX: 810 }));
  assert.equal(tick, undefined);
});

test('re-entering an adjusted film frame replays the arc once, then hover leaves it still', async t => {
  let tick;
  const animationClock = {
    requestAnimationFrame(fn) { tick = fn; return 1; },
    cancelAnimationFrame() { tick = undefined; },
    matchMedia: () => ({ matches: false })
  };
  const options = { staged: true, inline: true, animationClock, exit() { options.stagedView = undefined; } };
  const { act, render, output, view, port, bind } = createFramingHarness(t, assert.fail, options);
  const enter = () => act(() => output().props.children.find(node => node?.props?.className === 'exploration-entry').props.onClick());
  const latest = () => port.preview.mock.calls.at(-1).arguments[0][0].view;
  await render(true, 100, 1);
  await enter();
  const firstFlight = tick;
  tick(0);
  tick(500);
  const moved = { ...view, yaw: 75, distance: 2 };
  await act(() => bind.mock.calls.at(-1).arguments[1].apply(moved));
  options.stagedView = moved;
  await render(true, 100, 1);
  const toolbar = output().props.children.find(node => node?.type === Symbol.for('react.fragment'));
  await act(() => toolbar.props.children[1].props.children[0].props.children[0].props.onClick());
  tick(600);
  await act(() => tick(1060));
  await enter();
  tick(1100);
  assert.equal(latest(), view);
  tick(1450);
  assert.equal(latest().yaw, view.yaw + 5);
  firstFlight(1500);
  assert.equal(latest().yaw, view.yaw + 5);
  tick(1800);
  assert.equal(latest(), view);
  const hover = { pointerType: 'mouse', pointerId: 1, buttons: 0, clientX: 800, clientY: 250 };
  output().props.onPointerMoveCapture?.(hover);
  output().props.children[0].props.onPointerMove(hover);
  assert.equal(tick, undefined);
  assert.equal(latest(), view);
  await render(true, 200, 1, true);
  await render(true, 200, 1);
  await enter();
  tick(2000);
  tick(2350);
  assert.ok(latest().yaw > view.yaw);
});

test('3D mode switches left drag independently from the temporary camera presets', async t => {
  const apply = t.mock.fn(), explore = t.mock.fn(() => null);
  const { act, render, port, output, view, bind } = createFramingHarness(t, apply, { staged: true, explore, exit() {} });
  const center = [1, 0, 0];
  port.shotPivot = () => center;
  port.contentPoints = scope => { assert.equal(scope, 'objects'); return [[-2, 0, -2], [2, 2, 2]]; };
  await render(true, 100, 1);
  const controls = () => output().props.children.find(node => node?.type === Symbol.for('react.fragment')).props.children[1].props.children.filter(Boolean);
  const nav = bind.mock.calls.at(-1).arguments[1];
  assert.equal(explore.mock.calls.at(-1).arguments[2], 'orbit');
  assert.equal(output().props['data-drag-mode'], 'orbit');
  await act(() => controls()[0].props.children[1].props.children.props.onClick());
  assert.equal(output().props['data-drag-mode'], 'pan');
  assert.equal(explore.mock.calls.at(-1).arguments[2], 'pan');
  const modes = controls()[0].props.children.map(item => item.props.children);
  assert.equal(modes[0].props['aria-pressed'], false);
  assert.equal(modes[1].props['aria-pressed'], true);
  assert.equal(modes[0].props.children[1], 'preview.orbit');
  assert.equal(modes[1].props.children[1], 'shortcuts.pan');
  assert.equal(controls()[1].props['aria-label'], 'preview.quickViews');
  const preset = i => act(() => controls()[1].props.children[i].props.children.props.onClick());
  await preset(1);
  assert.ok(nav.read().pitch > 89.99);
  assert.equal(nav.read().target, center);
  assert.equal(nav.read().distance, Math.hypot(1, 4));
  await preset(2);
  assert.equal(nav.read().pitch, 45);
  await act(() => controls()[2].props.children[1].props.children[0].props.onClick());
  assert.equal(nav.read(), view);
  assert.equal(explore.mock.calls.at(-1).arguments[2], 'pan');
  assert.equal(apply.mock.callCount(), 0);
});

test('automatic orbit keeps a fixed pivot, stops on second click and records only the final pose', async t => {
  let tick;
  const animationClock = { requestAnimationFrame(fn) { tick = fn; return 1; }, cancelAnimationFrame() {}, matchMedia: () => ({ matches: true }) };
  const reference = t.mock.fn(), discardChanges = t.mock.fn();
  const { act, render, port, output, view, bind } = createFramingHarness(t, t.mock.fn(),
    { staged: true, animationClock, reference, discardChanges });
  await render(true, 100, 1);
  tick(0);
  const bar = () => output().props.children.find(node => node?.type === Symbol.for('react.fragment')).props.children[1].props.children.filter(Boolean);
  const toggle = () => act(() => bar()[1].props.children[0].props.children.props.onClick());
  const nav = bind.mock.calls.at(-1).arguments[1];
  port.shotPivot = () => [1, 0, 0];
  await toggle();
  tick(100); tick(1100);
  assert.equal(nav.read().yaw, 22);
  assert.notEqual(nav.read().target[0], view.target[0]);
  assert.equal(reference.mock.callCount(), 0);
  await toggle();
  assert.equal(reference.mock.callCount(), 1);
  assert.equal(nav.read().yaw, 22);
  await act(() => bar()[2].props.children[1].props.children[1].props.onClick());
  assert.equal(discardChanges.mock.calls[0].arguments[1], view);
  port.shotPivot = () => undefined;
  await toggle();
  tick(1200);
  await render(true, 200, 1);
  tick(2200);
  assert.equal(nav.read().yaw, 44);
  await render(true, 200, 1, true);
  assert.equal(nav.read().yaw, 44);
  await render(true, 200, 1);
  assert.equal(nav.read().yaw, 44);
});

test('3D toolbar shares the top edge and restoring a view creates no camera edit', async t => {
  const apply = t.mock.fn(), reference = t.mock.fn();
  const options = { staged: true, reference, exit() {}, exitButton: 'leave' };
  const { render, output, port, view, bind } = createFramingHarness(t, apply, options);
  await render(true, 100, 1);
  const [corners, top] = output().props.children.find(node => node?.type === Symbol.for('react.fragment')).props.children;
  assert.equal(corners.props.style.aspectRatio, 16 / 9);
  assert.equal(corners.props.children.length, 4);
  assert.equal(top.props.className, 'exploration-top');
  assert.equal(top.props.children[4], 'leave');
  const turned = { ...view, yaw: 90 };
  options.restoreView = { view: turned };
  await render(true, 100, 1);
  assert.equal(bind.mock.calls.at(-1).arguments[1].read(), turned);
  assert.equal(port.read(), view);
  assert.equal(reference.mock.callCount(), 0);
  assert.equal(apply.mock.callCount(), 0);
});

test('free adjustments stage manual navigation without applying a camera edit', async t => {
  const apply = t.mock.fn(), reference = t.mock.fn();
  const { act, bind, render, view } = createFramingHarness(t, apply, { staged: true, reference, exit() {} });
  await render(true, 100, 1);
  const [, nav, , options] = bind.mock.calls.at(-1).arguments;
  await act(() => { nav.apply({ ...view, distance: 6 }); options.onTravelEnd(); });
  assert.equal(reference.mock.calls.at(-1).arguments[0].distance, 6);
  assert.equal(apply.mock.callCount(), 0);
});

test('3D exploration holds the same view while seeking, playing and switching shots', async t => {
  const apply = t.mock.fn();
  const { act, bind, render, view, port, output } = createFramingHarness(t, apply,
    { staged: true, annotations: 'note-overlay', exit() {} });
  await render(true, 100, 1);
  const nav = bind.mock.calls.at(-1).arguments[1];
  await act(() => nav.apply({ ...view, distance: 7 }));
  const distance = () => port.preview.mock.calls.at(-1).arguments[0][0].view.distance;
  assert.equal(distance(), 7);
  for (const time of [500, 750, 100]) {
    await render(time !== 750, time, 1, time === 750, 'Another shot', { ...view, distance: 12 });
    assert.ok(output().props.children.some(child => child?.props?.children === 'note-overlay'));
    assert.equal(distance(), 7);
  }
  assert.equal(apply.mock.callCount(), 0);
});

test('framing reset is separate from exit and cannot run during playback or autosave', async t => {
  const resetFraming = t.mock.fn(), exit = t.mock.fn();
  const { act, render, output } = createFramingHarness(t, assert.fail, { resetFraming, exit });
  const button = () => output().props.children.find(el => el?.props?.className === 'framing-preview-actions')
    .props.children.props.children[1].props.children.props;
  await render(true, 2000, 2);
  assert.equal(button().disabled, false);
  await act(() => button().onClick());
  assert.equal(resetFraming.mock.callCount(), 1);
  assert.equal(exit.mock.callCount(), 0);
  await render(false, 2000, 3);
  assert.equal(button().disabled, true);
  await render(true, 2000, 3, true);
  assert.equal(button().disabled, true);
});

test('framing resets one time to entry sampling, keeps other keys and starts afresh on re-entry', () => {
  const { beginFraming } = loadRenderer('preview/framing-session', {
    '../../shared/camera-sequence': require('../dist/node/shared/camera-sequence'),
    '../../shared/cinematography': require('../dist/node/shared/cinematography'),
    '../../shared/pending-camera-keys': require('../dist/node/shared/pending-camera-keys')
  });
  const { shotRanges } = require('../dist/node/shared/cinematography');
  const { planFramingKey } = require('../dist/node/shared/framing-key-edit');
  const { sampleRange, eye } = require('../dist/node/shared/camera-sequence');
  const targets = () => undefined;
  const view = { target: [0, 0, 0], distance: 4, yaw: 0, pitch: 0 };
  const camera = { id: 'c', name: 'Camera', view };
  const shot = { id: 's', cameraId: 'c', motion: 'keyframes', durationMs: 8000,
    keys: [{ at: 0, view }, { at: 1, view: { ...view, distance: 8 } }] };
  const original = { cameras: [camera], shots: [shot] };
  const session = beginFraming(original, 'c', targets, 1);
  let sequence = original, revision = 1;
  function sample(ms) {
    const ranges = shotRanges(sequence.shots);
    return sampleRange(ranges[0], ranges, view, ms, targets);
  }
  function save(ms, next, reset = false) {
    const ranges = shotRanges(sequence.shots);
    const plan = planFramingKey(sequence, ranges, camera, ranges[0], ms, next, targets, assert.fail);
    sequence = plan.sequence;
    session.point('s', ms).committed(revision++, reset);
  }
  const entry = eye(sample(2000));
  assert.equal(session.point('s', 2000).changed, false);
  save(2000, { ...view, distance: 10 });
  save(2000, { ...view, distance: 12 });
  assert.equal(session.point('s', 5000).changed, false);
  save(5000, { ...view, distance: 15 });
  const other = eye(sample(5000));
  const point = session.point('s', 2000);
  assert.equal(point.changed, true);
  save(2000, point.reset(sequence, revision).view, true);
  assert.deepEqual(eye(sample(2000)), entry);
  assert.deepEqual(eye(sample(5000)), other);
  assert.equal(session.point('s', 2000).changed, false);
  assert.equal(session.point('s', 5000).changed, true);
  assert.equal(beginFraming(sequence, 'c', targets, revision).point('s', 5000).changed, false);
  const last = session.point('s', 5000);
  assert.equal(last.reset(sequence, revision).sequence.shots[0], shot);
  assert.equal(last.reset(sequence, revision + 1).sequence, undefined, 'never replace unrelated timeline edits');

  const nextShot = { ...shot, id: 'next', startMs: 8000 };
  const cut = { cameras: [camera], shots: [shot, nextShot] };
  const shared = beginFraming(cut, 'c', targets, 1);
  shared.point('s', 8000).committed(1);
  assert.equal(shared.point('next', 8000).changed, false);
  shared.point('next', 8000).committed(2);
  assert.deepEqual(eye(shared.point('s', 8000).reset(cut, 3).view), eye(shot.keys[1].view));
  assert.deepEqual(eye(shared.point('next', 8000).reset(cut, 3).view), eye(view));
});

test('framing regains keyboard focus after an autosave, a timeline seek and a pause', async t => {
  const detach = t.mock.fn();
  const apply = t.mock.fn(() => ({ unbind: detach }));
  const { act, bind, unbind, focus, render, view, Dialog, output } = createFramingHarness(t, apply);

  await render(true, 100, 1);
  assert.equal(focus.mock.callCount(), 1);
  const actions = () => output().props.children.find(child => child?.props?.className === 'framing-preview-actions');
  const cameraName = () => output().props.children[0].props['aria-label'];
  assert.equal(cameraName(), 'Camera');
  const exitPill = actions().props.children;
  assert.match(exitPill.props.className, /framing-pill/);
  assert.match(exitPill.props.className, /exploration-back/);
  const [exit, reset] = exitPill.props.children;
  assert.equal(exit.props.children[1], 'preview.exitFraming');
  assert.equal(reset.props.label, 'preview.resetFraming');
  assert.equal(reset.props.children.props.disabled, true);
  assert.equal(bind.mock.calls[0].arguments[3].activateOnFocus, true);
  await render(false, 100, 1);
  await render(false, 100, 2);
  assert.equal(focus.mock.callCount(), 1);
  assert.equal(unbind.mock.callCount(), 1);
  await render(true, 100, 2, false, 'Macro camera');
  assert.equal(cameraName(), 'Macro camera');
  await render(true, 500, 2);
  assert.equal(focus.mock.callCount(), 3);
  await render(false, 800, 2, true);
  await render(true, 800, 2);
  assert.equal(focus.mock.callCount(), 4);

  const changeFraming = () => {
    const [, navigation, , options] = bind.mock.calls.at(-1).arguments;
    navigation.apply({ ...view, target: [1, 0, 0] });
    options.onTravelEnd();
  };
  const popup = () => output().props.children.find(child => child?.type === Dialog);
  const buttons = () => popup().props.children.props.children.at(-1).props.children;
  await act(changeFraming);
  assert.ok(popup());
  assert.equal(!!output().props.children[0].props['data-editable'], false);
  await act(() => buttons()[0].props.onClick());
  assert.equal(detach.mock.callCount(), 0);
  assert.equal(popup(), undefined);

  await act(changeFraming);
  await act(() => buttons()[1].props.onClick());
  assert.equal(detach.mock.callCount(), 1);
  assert.equal(popup(), undefined);

  await act(changeFraming);
  await render(true, 801, 2);
  assert.equal(popup(), undefined);
  await render(true, 800, 2);
  assert.equal(popup(), undefined);
});

test('framing previews wheel zoom and right-drag pan and saves once per gesture', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const apply = t.mock.fn();
  const { act, render, surface, view, port, output } = createFramingHarness(t, apply);
  const exitVisible = () => output().props.children.some(child => child?.props?.className === 'framing-preview-actions');
  const preview = () => port.preview.mock.calls.at(-1).arguments[0][0].view;
  function fire(type, properties) {
    const event = Object.assign(new Event(type, { cancelable: true }), properties);
    surface.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const scroll = (deltaY, deltaMode = 0) => fire('wheel', { deltaY, deltaMode });
  const pointer = (type, clientY) => fire(type, { pointerId: 1, isPrimary: true, button: 2, clientX: 100, clientY });

  await render(true, 100, 1);
  await act(() => { assert.ok(scroll(-100)); });
  assert.equal(exitVisible(), false);
  assert.ok(preview().distance < view.distance);
  await act(() => t.mock.timers.tick(100));
  await act(() => scroll(-2, 1));
  assert.ok(Math.abs(preview().distance - view.distance * Math.exp(-0.132)) < 1e-9);
  assert.equal(preview().target, view.target);
  await act(() => t.mock.timers.tick(149));
  assert.equal(apply.mock.callCount(), 0);
  await act(() => t.mock.timers.tick(1));
  assert.equal(exitVisible(), true);
  assert.equal(apply.mock.callCount(), 1);
  assert.ok(Math.abs(apply.mock.calls[0].arguments[0].distance - view.distance * Math.exp(-0.132)) < 1e-9);

  await act(() => {
    pointer('pointerdown', 100);
    pointer('pointerup', 100);
    assert.ok(fire('contextmenu'));
  });
  assert.equal(apply.mock.callCount(), 1);
  await act(() => {
    pointer('pointerdown', 100);
    pointer('pointermove', 140);
  });
  assert.equal(exitVisible(), false);
  assert.ok(preview().target[1] > view.target[1]);
  assert.equal(preview().yaw, view.yaw);
  assert.equal(preview().pitch, view.pitch);
  assert.equal(apply.mock.callCount(), 1);
  await act(() => {
    pointer('pointerup', 140);
    surface.releasePointerCapture(1);
  });
  assert.equal(exitVisible(), true);
  assert.equal(apply.mock.callCount(), 2);
  assert.ok(apply.mock.calls[1].arguments[0].target[1] > view.target[1]);

  await act(() => {
    scroll(100);
    pointer('pointerdown', 100);
    pointer('pointermove', 140);
  });
  assert.ok(preview().distance > view.distance);
  await act(() => t.mock.timers.tick(150));
  assert.equal(apply.mock.callCount(), 2, 'a pending zoom does not save midway through a pan');
  assert.equal(exitVisible(), false);
  await act(() => pointer('pointerup', 140));
  assert.equal(exitVisible(), true);
  assert.equal(apply.mock.callCount(), 3);
  const combined = apply.mock.calls[2].arguments[0];
  assert.ok(combined.distance > view.distance && combined.target[1] > view.target[1]);

  await act(() => scroll(100));
  await render(true, 500, 1);
  await act(() => t.mock.timers.tick(150));
  assert.equal(apply.mock.callCount(), 3);
  await render(true, 100, 1);
  assert.equal(preview(), view, 'seeking back does not reapply the discarded zoom draft');

  await act(() => {
    pointer('pointerdown', 100);
    pointer('pointermove', 140);
  });
  await render(false, 100, 1, true);
  assert.equal(surface.hasPointerCapture(1), false);
  await act(() => {
    assert.equal(scroll(100), false);
    pointer('pointerup', 140);
  });
  assert.equal(apply.mock.callCount(), 3);
  await render(true, 100, 1);
  assert.equal(preview(), view);
});

test('dragging the viewport can reach a near-vertical upward view and reverse immediately', () => {
  const { bindOrbitDrag } = loadRenderer('viewport-controls/orbit-drag', {});
  const canvas = Object.assign(new EventTarget(), {
    clientWidth: 900, clientHeight: 450, setPointerCapture() {}
  });
  const start = { yaw: 40, pitch: 13, target: [1, 2, 3], distance: 10 };
  let view = start;
  bindOrbitDrag(canvas, { read: () => view, apply: next => { view = next; } }, new AbortController().signal);
  function pointer(type, clientX, clientY) {
    canvas.dispatchEvent(Object.assign(new Event(type), {
      pointerId: 1, isPrimary: true, button: 0, clientX, clientY
    }));
  }
  pointer('pointerdown', 200, 300);
  pointer('pointermove', 201, 299);
  assert.equal(view, start, 'Small pointer movements should still count as a click');
  pointer('pointermove', 220, 280);
  assert.equal(view.yaw, 30, 'Horizontal rotation should scale with viewport width');
  assert.equal(view.pitch, -7, 'Dragging up should tilt past horizontal');
  pointer('pointermove', 220, 100);
  assert.equal(view.pitch, -89.9999, 'Upward drag should stop just before the vertical pole');
  pointer('pointermove', 220, 110);
  assert.equal(view.pitch, -79.9999, 'Reversing the drag should leave the pitch limit immediately');
  assert.equal(view.target, start.target, 'Orbit should preserve its pivot');
  assert.equal(view.distance, start.distance, 'Orbit should preserve its radius');
  pointer('pointermove', 220, 350);
  assert.equal(view.pitch, 89.9999, 'Downward drag should also stop just before the vertical pole');
  pointer('pointerup', 220, 350);
  pointer('pointermove', 220, 300);
  assert.equal(view.pitch, 89.9999, 'Releasing left click should end the orbit');
});

test('one click saves the current frame, blocks duplicate saves and allows retry after failure', async t => {
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { act, createElement } = React;
  const firstSave = Promise.withResolvers();
  const png = new ArrayBuffer(8);
  const freezeFrame = t.mock.fn(async () => 'snapshot');
  const releaseFrame = t.mock.fn(async () => {});
  const storeScreenshot = t.mock.fn(() => firstSave.promise);
  const { useFrameCapture } = loadRenderer('preview/frame-capture.tsx', {
    '../web-scene/web-delivery': { useWebDelivery: () => null },
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../../shared/video-export': require('../dist/node/shared/video-export'),
    '../components/ui/button': { Button: () => null },
    './preview-toolbar-icons': { PreviewCaptureIcon: () => null },
    '../i18n/language': { useLanguage: () => ({ t: key => key }) },
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: ({ children }) => children }
  }, { window: { studio: { freezeFrame, releaseFrame, storeScreenshot } } });
  const document = Object.assign(new EventTarget(), { nodeType: 9 });
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: document }));
  global.window = { document, HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 4 };
  const exportPng = t.mock.fn(async () => ({ png, timing: {} }));
  const onScreenshotFinished = t.mock.fn();
  let button;
  function Harness() {
    button = useFrameCapture({ projectId: 'project', revision: 3, sampleTime: 500, sampleObjects: () => [],
      camera: { id: 'camera', name: 'Camera', view }, aspect: 9 / 16, port: { read: () => view, exportPng },
      onScreenshotFinished });
    return null;
  }
  await act(() => root.render(createElement(Harness)));
  await act(() => { void button.onClick(); void button.onClick(); });
  assert.equal(button.disabled, true);
  assert.equal(freezeFrame.mock.callCount(), 1);
  assert.equal(freezeFrame.mock.calls[0].arguments[0].sampleTime, 500);
  assert.equal(exportPng.mock.callCount(), 1);
  const [token, savedPng] = storeScreenshot.mock.calls[0].arguments;
  assert.equal(token, 'snapshot');
  assert.equal(savedPng, png);

  await act(() => firstSave.reject(new Error('disk write failed')));
  assert.equal(releaseFrame.mock.calls[0].arguments[0], 'snapshot');
  assert.equal(onScreenshotFinished.mock.calls[0].arguments[0], false);
  assert.equal(button.disabled, false);

  storeScreenshot.mock.mockImplementation(async () => {});
  await act(() => button.onClick());
  assert.equal(storeScreenshot.mock.callCount(), 2);
  assert.equal(onScreenshotFinished.mock.calls[1].arguments[0], true);
  assert.equal(button.disabled, false);
});

test('editor connection badges open details, setup and reconnect without a message composer', async t => {
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const reconnect = t.mock.fn(async () => {});
  const window = { HTMLIFrameElement: class {}, studio: { openDesktopAgent: reconnect, prepareAgentDraft: assert.fail } };
  const { AgentConnectionBar } = loadRenderer('agents/agent-connection-bar.tsx', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'lucide-react': require('lucide-react'),
    '../../shared/codex-launch': {}, './codex-launch-message': {}, './agent-connection-prompt': { projectConnectionText: (_, key) => key },
    './agent-connection-dialog': { AgentConnectionDialog: 'setup' },
    './workbuddy-launch-dialog': { WorkBuddyLaunchDialog: 'confirm' },
    '../components/ui/button': { Button: 'button' },
    '../components/ui/popover': { Popover: 'popover', PopoverTrigger: 'trigger', PopoverContent: 'popup' },
    '../i18n/language': { useLanguage: () => ({ t: (key, args) => [key, args?.agent, args?.count].filter(Boolean).join(' ') }) },
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: 'tip' }
  }, { window });
  global.window = window;
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), { nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget() }));
  t.after(async () => {
    await React.act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  let tree;
  function Harness(props) { tree = AgentConnectionBar(props); return null; }
  const render = connections => React.act(() => root.render(React.createElement(Harness, { connections })));
  function nodes(node) {
    if (Array.isArray(node)) return Array.from(node).flatMap(nodes);
    if (!React.isValidElement(node)) return [];
    return [node, ...nodes(node.props.children), ...nodes(node.props.trigger)];
  }
  const find = type => nodes(tree).find(node => node.type === type);
  const badge = name => nodes(tree).find(node => node.type === 'tip' && node.key === name).props.children.props;
  await render(null);
  assert.equal(find('button').props['aria-label'], 'agent.statusUnavailable');
  await render([]);
  assert.equal(find('setup').props.trigger.props.variant, 'ghost');
  assert.equal(find('setup').props.trigger.props['aria-label'], 'agent.noneConnected · home.connectAgent');
  await render([{ name: 'Codex', state: 'connected', connectedSessions: 2 },
    { name: 'WorkBuddy', state: 'connecting', connectedSessions: 0 },
    { name: 'Claude Code', state: 'disconnected', connectedSessions: 0 }]);
  assert.equal(find('trigger').props['aria-label'], 'agent.more');
  assert.equal(badge('Codex').variant, 'ghost');
  assert.equal(badge('Codex')['aria-label'], 'agent.connectedSessions Codex 2');
  await React.act(() => badge('Codex').onClick());
  assert.equal(badge('Codex')['aria-expanded'], true);
  assert.equal(find('p').props.children, 'agent.connectedSessions Codex 2');
  assert.ok(find('setup'));
  assert.equal(nodes(tree).some(node => node.props.role === 'textbox' || node.props.contentEditable), false);
  await React.act(() => badge('WorkBuddy').onClick());
  assert.equal(find('p').props.children, 'agent.connecting WorkBuddy');
  assert.equal(reconnect.mock.callCount(), 0);
  await React.act(async () => badge('Claude Code').onClick());
  assert.deepEqual(Array.from(reconnect.mock.calls[0].arguments), ['Claude Code', undefined, 'agent.projectConnectionTarget']);
});

test('one professional editing button switches between preview and editing', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { WorkspaceModeButton } = loadRenderer('camera/workspace-modes.tsx', {
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': require('lucide-react'),
    '../components/ui/button': { Button: ({ size, variant, ...props }) => React.createElement('button', props) },
    '../i18n/language': { useLanguage: () => ({ t: key => key }) }
  });
  for (const value of ['film', 'edit']) {
    const html = renderToStaticMarkup(React.createElement(WorkspaceModeButton, { value }));
    assert.equal(html.match(/<button/g).length, 1);
    assert.match(html, /data-viewport-switch/);
    assert.match(html, value === 'film' ? /lucide-log-in/ : /lucide-log-out/);
    assert.ok(html.includes(value === 'film' ? 'preview.enterPro' : 'preview.exitPro'));
    assert.doesNotMatch(html, /preview.filmPreview|preview.sceneEdit/);
    let next;
    WorkspaceModeButton({ value, change: v => next = v }).props.onClick();
    assert.equal(next, value === 'film' ? 'edit' : 'film');
  }
});

test('the preview docks at the upper left and places the mode switch first in the toolbar', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { PREVIEW_INSET } = require('../dist/node/shared/preview-layout');
  const content = ({ children }) => children;
  const button = ({ size, variant, ...props }) => React.createElement('button', props);
  const { ShootingPreview } = loadRenderer('preview/shooting-preview.tsx', {
    'lucide-react': { Scan: props => React.createElement('svg', props) },
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../../shared/shot-aspect': require('../dist/node/shared/shot-aspect'),
    '../../shared/camera-palette': require('../dist/node/shared/camera-palette'),
    '../../shared/preview-layout': require('../dist/node/shared/preview-layout'),
    '../lib/preferences': { readPreference: () => null },
    './preview-frame-rate': loadRenderer('preview/preview-frame-rate', {}),
    './frame-capture': { FrameCapture: () => React.createElement('button', { 'aria-label': 'capture' }) },
    './preview-toolbar-icons': new Proxy({}, { get: () => () => null }),
    '../components/ui/button': { Button: button },
    '../components/ui/popover': {
      Popover: content,
      PopoverTrigger: ({ render, ...props }) => React.cloneElement(render, props),
      PopoverContent: () => null
    },
    '../components/ui/select': { Select: ({ label }) => React.createElement('button', { 'aria-label': label }) },
    '../i18n/language': { useLanguage: () => ({ t: key => key }) },
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: content }
  });
  const current = { id: 'wide', name: 'Wide' };
  const render = (layout, overrides = {}) => renderToStaticMarkup(React.createElement(ShootingPreview, {
    layout, current, cameras: [current], projectAspect: '16:9', adjustFraming() {}, ...overrides
  }));
  const dock = `left:${PREVIEW_INSET}px;top:${PREVIEW_INSET}px`;
  const dual = render('dual');
  assert.ok(dual.includes(dock));
  assert.match(dual, /<header><div class="preview-modes"/);
  const labels = Array.from(dual.match(/<header>.*?<\/header>/)[0].matchAll(/<button[^>]*aria-label="([^"]+)"/g), match => match[1]);
  assert.deepEqual(labels, ['preview.singleCamera', 'preview.multiCamera', 'preview.expand', 'preview.minimize']);
  assert.doesNotMatch(dual, /class="preview-divider"/);
  assert.deepEqual(Array.from(dual.matchAll(/data-edge="([^"]+)"/g), match => match[1]), ['right', 'bottom', 'corner']);
  assert.ok(render('editor').includes(dock));
  const fullscreen = render('shooting');
  assert.ok(!fullscreen.includes(dock));
  const returnButton = fullscreen.match(/<button\b[^>]*aria-label="preview\.backToEditor"[^>]*>/)?.[0];
  assert.ok(returnButton);
  assert.doesNotMatch(returnButton, /aria-pressed/);
  assert.match(fullscreen, /aria-label="preview\.singleCamera" aria-pressed="true"/);
  assert.doesNotMatch(fullscreen, /aria-label="preview\.minimize"/);
  assert.doesNotMatch(render('editor'), /preview-fps/);
  assert.doesNotMatch(render('dual', { suspended: true }), /preview-fps/);
  assert.doesNotMatch(render('dual', { current: { ...current, noFrame: true } }), /preview-fps/);
  for (const view of [dual, fullscreen]) {
    assert.match(view, /<span class="preview-fps">video.frameRateValue<\/span>/);
    assert.match(view, /class="preview-adjust-framing framing-pill"><button[^>]*><svg[^>]*aria-hidden="true"[^>]*><\/svg>preview\.adjustFraming<\/button>/);
  }
  assert.doesNotMatch(render('dual', { locked: true }), /preview-adjust-framing/);
  assert.doesNotMatch(render('dual', { output: true }), /preview-adjust-framing/);
  assert.doesNotMatch(render('dual', { current: { ...current, noFrame: true } }), /preview-adjust-framing/);
});

test('preview FPS uses the last second per camera and falls to zero when drawing stops', () => {
  const { previewFrameRate } = loadRenderer('preview/preview-frame-rate', {});
  const wide = previewFrameRate();
  const close = previewFrameRate();
  for (let i = 0; i < 60; i++) {
    wide.record(i * 1000 / 60);
    if (i % 3 === 0) close.record(i * 1000 / 60);
  }
  assert.equal(wide.read(999), 60);
  assert.equal(close.read(999), 20);
  assert.equal(wide.read(1000), 59);
  assert.equal(wide.read(1499), 30);
  assert.equal(close.read(2000), 0);
  wide.record(3000);
  assert.equal(wide.read(3000), 1);
});

test('the shooting preview skips idle draws and refreshes on scene edits, resize and device restore', () => {
  const device = Object.assign(new pc.EventHandler(), {
    canvas: { width: 800, height: 600 }, maxTextureSize: 1024, maxRenderBufferSize: 1024
  });
  const app = Object.assign(new pc.EventHandler(), { graphicsDevice: device, autoRender: true });
  const camera = Object.assign(new pc.Entity(), {
    camera: { aspectRatioMode: pc.ASPECT_AUTO, aspectRatio: 4 / 3, nearClip: 0.1, farClip: 100, fov: 40 }
  });
  const draws = [];
  const released = [];
  const { createShotPreview } = loadRenderer('preview/shot-preview', {
    './object-preview-render': loadRenderer('preview/object-preview-render', {
      './object-preview-pose': loadRenderer('preview/object-preview-pose', {}),
      '../../shared/spatial-math': require('../dist/node/shared/spatial-math'),
      '../../shared/editor-framing': require('../dist/node/shared/editor-framing'),
      '../viewport-controls/subject-bounds': loadRenderer('viewport-controls/subject-bounds', {})
    }),
    '../export/particle-capture': loadRenderer('export/particle-capture', {}),
    './shot-depth-of-field': { requestShotLens() {} },
    '../viewport/playcanvas-app': {},
    '../export/video-render-target': { ShotRenderTarget: class {
      constructor(device, width, height) { this.dimensions = [width, height]; }
      drawPreview() { draws.push(this.dimensions); }
      destroy() { released.push(this.dimensions); }
    } },
    '../export/video-png-encoder': {},
    '../../shared/video-export': {}
  }, { devicePixelRatio: 1 });
  const preview = createShotPreview(app, camera, draw => draw());
  const canvas = { clientWidth: 240, getContext: () => ({}), toDataURL: () => 'shot PNG' };
  const view = { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 5 };
  let completed = 0;
  preview.setTiles([{ canvas, view, aspect: 2, cover: true, onFrame() { completed++; } }]);
  assert.equal(preview.coverCanvas(), undefined, 'an undrawn tile must not replace the previous cover');
  app.fire('framerender');
  assert.equal(preview.coverCanvas(), canvas);
  for (let i = 0; i < 60; i++) app.fire('framerender');
  assert.deepEqual(draws, [[240, 120]]);
  assert.equal(completed, 1);

  preview.invalidate();
  app.fire('framerender');
  app.fire('framerender');
  assert.equal(draws.length, 2);
  assert.equal(preview.capture(canvas), 'shot PNG');
  assert.equal(completed, 2);
  device.fire('devicerestored');
  app.fire('framerender');
  assert.equal(draws.length, 4);

  canvas.clientWidth = 160;
  preview.setTiles([{ canvas, view, aspect: 2 }]);
  assert.equal(preview.coverCanvas(), undefined, 'a picker thumbnail cannot become the exit cover');
  app.fire('framerender');
  assert.deepEqual(draws.at(-1), [160, 80]);
  assert.equal(camera.camera.aspectRatio, 4 / 3);
  app.fire('framerender');
  const beforeCapture = draws.length;
  assert.equal(preview.capture(canvas), 'shot PNG');
  app.fire('framerender');
  assert.equal(draws.length, beforeCapture + 1);
  preview.setTiles([]);
  app.fire('framerender');
  assert.deepEqual(released, [[240, 120], [160, 80]]);
  app.fire('destroy');
  assert.equal(device.hasEvent('devicerestored'), false);
});

test('resizing and restoring an idle viewport schedules a draw', () => {
  let resize;
  let disconnected = false;
  const { trackViewportSize } = loadRenderer('viewport/playcanvas-app', {}, {
    window: { devicePixelRatio: 2 },
    ResizeObserver: class {
      constructor(invalidate) { resize = invalidate; }
      observe() {}
      disconnect() { disconnected = true; }
    }
  });
  const sizes = [];
  const graphicsDevice = Object.assign(new pc.EventHandler(), {
    resizeCanvas: (width, height) => sizes.push([width, height])
  });
  const app = Object.assign(new pc.EventHandler(), { graphicsDevice, renderNextFrame: false });
  const canvas = { clientWidth: 500, clientHeight: 400 };
  trackViewportSize(app, canvas, 1.5);
  app.fire('framerender');

  app.renderNextFrame = false;
  canvas.clientWidth = 320;
  resize();
  assert.equal(app.renderNextFrame, true);
  app.fire('framerender');
  app.fire('framerender');
  assert.deepEqual(sizes, [[500, 400], [320, 400]]);

  app.renderNextFrame = false;
  graphicsDevice.fire('devicerestored');
  assert.equal(app.renderNextFrame, true);
  app.fire('destroy');
  assert.equal(disconnected, true);
  assert.equal(graphicsDevice.hasEvent('devicerestored'), false);
});

test('successive captures use the requested render target and release the previous size', t => {
  const device = new pc.NullGraphicsDevice();
  device.maxRenderBufferSize = 4096;
  t.after(() => device.destroy());
  const listeners = new Set();
  const studio = { onVideoExport(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  const { videoRenderTarget } = loadRenderer('export/video-render-target', {
    '../viewport/playcanvas-app': { ViewportGraphicsDevice: pc.NullGraphicsDevice }
  }, { window: { studio } });
  const app = { graphicsDevice: device };
  const first = videoRenderTarget(app, 1280, 720);
  assert.equal(videoRenderTarget(app, 1280, 720), first);
  const portrait = videoRenderTarget(app, 1080, 1920);
  assert.deepEqual([portrait.target.width, portrait.target.height], [1080, 1920]);
  assert.equal(first.target.colorBuffer, null);
  assert.equal(listeners.size, 1);
  for (const notify of listeners) notify({ state: 'completed' });
  assert.equal(portrait.target.colorBuffer, null);
  assert.equal(listeners.size, 0);
});

test('a PNG worker keeps the requested dimensions for direct and letterboxed captures', async () => {
  const sharp = require('sharp');
  const replies = new Map();
  const self = { postMessage: reply => replies.set(reply.id, reply) };
  class OffscreenCanvas {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext(type) {
      if (type === 'webgl2') return {
        createTexture() {}, bindTexture() {}, createFramebuffer() {}, bindFramebuffer() {}, framebufferTexture2D() {},
        isContextLost: () => false, FRAMEBUFFER_COMPLETE: 1, checkFramebufferStatus: () => 1,
        texImage2D: (_target, _level, _format, width, height) => assert.deepEqual([width, height], [this.width, this.height]),
        texSubImage2D() {}, blitFramebuffer() {}
      };
      return {
        canvas: this, putImageData() {}, fillRect() {},
        drawImage: source => assert.deepEqual([source.width, source.height], [this.width, this.height])
      };
    }
    async convertToBlob() {
      const png = await sharp({ create: { width: this.width, height: this.height, channels: 4, background: 'black' } }).png().toBuffer();
      return new Blob([png]);
    }
  }
  loadRenderer('export/video-png.worker', {}, { self, OffscreenCanvas, ImageData: class {} });
  const frames = [[128, 72], [192, 108], [108, 192], [192, 108, 1], [108, 192, 1]];
  await Promise.all(frames.map(([width, height, aspect], id) => self.onmessage({
    data: { id, width, height, aspect, pixels: new Uint8ClampedArray(width * height * 4) }
  })));
  for (const [id, [width, height]] of frames.entries()) {
    const { png, error } = replies.get(id);
    assert.equal(error, undefined);
    const metadata = await sharp(Buffer.from(png)).metadata();
    assert.deepEqual([metadata.width, metadata.height], [width, height]);
  }
});

test('the frozen particle pass draws the shot geometry, smoke and weather in depth order', t => {
  const canvas = { id: 'frozen-particles', width: 32, height: 32 };
  const device = new pc.NullGraphicsDevice(canvas);
  const app = new pc.AppBase(canvas);
  app.init({ graphicsDevice: device, resourceHandlers: [],
    componentSystems: [pc.CameraComponentSystem, pc.RenderComponentSystem, pc.LightComponentSystem] });
  t.after(() => app.destroy());
  const camera = new pc.Entity('camera', app);
  app.root.addChild(camera);
  camera.addComponent('camera');
  camera.setPosition(0, 1, 8);
  camera.lookAt(0, 1, 0);
  const solid = new pc.Entity('Chimney', app);
  app.root.addChild(solid);
  solid.addComponent('render', { type: 'box' });
  const capture = loadRenderer('export/particle-capture', {});
  assert.equal(capture.captureParticleLayer(app, camera.camera, device, 32, 32), undefined);
  const quads = loadRenderer('island/particle-quads', { '../export/particle-capture': capture });
  const { chimneySmoke } = loadRenderer('island/chimney-smoke', { './particle-quads': quads });
  const { weatherParticles } = loadRenderer('island/weather-particles', { './particle-quads': quads });
  chimneySmoke(app, solid, { offset: [0,1,0], wind: [1,0,0] }).setTime(1500);
  weatherParticles(app, solid, { offset: [0,0,0], size: [1,2,3], kind: 'snow' }).setTime(1500);
  const draws = [];
  app.once('postrender', () => {
    const forward = app.renderer.renderForwardLayer.bind(app.renderer);
    app.renderer.renderForwardLayer = (camera, target, layer, transparent, pass, options) =>
      forward(camera, target, layer, transparent, pass, { ...options, drawCallback(instance) {
        options.drawCallback(instance);
        draws.push([instance.node.name, transparent]);
      } });
    const original = device.getRenderTarget();
    const pixels = capture.captureParticleLayer(app, camera.camera, device, 32, 32);
    assert.equal(pixels.length, 32 * 32 * 4);
    assert.equal(device.getRenderTarget(), original);
  });
  app.render();
  assert.deepEqual(draws[0], ['Chimney', false]);
  assert.deepEqual(draws.slice(1).sort(), [['Chimney smoke particles', true], ['snow particles', true]]);
});

test('one add annotation button opens seven tools above it with shortcuts and selection', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  let showPalette = false;
  const content = ({ children }) => children;
  const { NoteComposerTools } = loadRenderer('preview/note-composer-tools.tsx', {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': require('lucide-react'),
    './note-shortcuts': require('../src/renderer/preview/note-shortcuts.ts'),
    '../agents/agent-references': { referenceKey: ref => ref.id },
    '../components/ui/button': { Button: ({ size, variant, ...props }) => React.createElement('button', { ...props, 'data-variant': variant }) },
    '../components/ui/input': { Input: 'input' },
    '../components/ui/popover': {
      Popover: content, PopoverContent: ({ children, side, anchor }) => showPalette && !anchor && side === 'top' ? children : null,
      PopoverTrigger: ({ render, children }) => React.cloneElement(render, {}, children)
    },
    '../i18n/language': { useLanguage: () => ({ t: key => key }) },
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: content }
  });
  const render = props => renderToStaticMarkup(React.createElement(NoteComposerTools, { choices: [], targets: [], ...props }));
  const html = render({ tool: 'brush', children: 'note-editor' });
  assert.match(html, /data-note-tool="brush".*note.brush.*<\/button>.*note-editor/);
  assert.doesNotMatch(html, /w-px/);
  assert.equal(html.match(/<button/g).length, 1);
  assert.doesNotMatch(html, /<kbd|note.exitTool/);
  assert.match(render({}), /note.addAnnotation/);
  assert.doesNotMatch(render({}), /<kbd/);
  showPalette = true;
  const palette = render({ tool: 'ellipse' });
  assert.match(palette, /aria-pressed="true" aria-keyshortcuts="O"/);
  assert.equal(palette.match(/<kbd/g).length, 7);
  for (const key of ['B', 'I', 'L', 'F', 'O', 'T', 'X']) assert.ok(palette.includes('aria-keyshortcuts="' + key + '"'));
  assert.doesNotMatch(render({ mention: true }), /note.reference/);
});

test('preview playback rate scales elapsed time without changing the starting position or end', () => {
  const { playbackPosition } = require('../src/renderer/timeline/timeline-position.ts');
  const clock = { from: 2000, startedAt: 100 };
  assert.equal(playbackPosition(clock, 1100, 6000), 3000);
  assert.equal(playbackPosition({ ...clock, rate: .5 }, 1100, 6000), 2500);
  assert.equal(playbackPosition({ ...clock, rate: 2 }, 1100, 6000), 4000);
  assert.equal(playbackPosition({ ...clock, rate: 2 }, 3100, 6000), 6000);
});

test('timeline fields share millisecond parsing and centisecond display', () => {
  const { formatTimelineTime, parseTimelineTimeMs } = require('../dist/node/shared/timeline-time');
  assert.equal(parseTimelineTimeMs('0:01.250'), 1250);
  assert.equal(parseTimelineTimeMs('.5'), 500);
  assert.equal(parseTimelineTimeMs('1:60'), undefined);
  assert.equal(parseTimelineTimeMs(''), undefined);
  assert.equal(formatTimelineTime(1259), '0:01.25');
});

test('review controls sit above the continuous playhead and grouped cues', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  let zoomWindow;
  const imports = {
    react: { useMemo: fn => fn(), useEffectEvent: fn => fn, useRef: current => ({ current }), useState: initial => [initial, next => { zoomWindow = next; }], useLayoutEffect() {} },
    '../../shared/camera-palette': { cameraPalette: [{ color: '#2a9aea', text: '#fff' }] },
    './shot-note': { ...loadRenderer('preview/shot-note', { '../../shared/shot-notes': {}, '../agents/agent-references': {} }), noteSummary: item => item.comment },
    './timeline-category': { ToggleAllCategories: () => null },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': require('lucide-react'),
    '../components/ui/button': { Button: ({ size, variant, ...props }) => React.createElement('button', props) },
    '../i18n/language': { useLanguage: () => ({ t: (key, args) => key === 'timeline.seconds' ? args.seconds + 's' : key === 'note.list' ? args.count + ' notes' : key }) },
    '../timeline/timeline-position': require('../src/renderer/timeline/timeline-position.ts'),
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: ({ children }) => children }
  };
  imports['./timeline-position'] = imports['../timeline/timeline-position'];
  imports['../preview/shot-note'] = imports['./shot-note'];
  imports['../../shared/timeline-time'] = require('../dist/node/shared/timeline-time');
  imports['@base-ui/react/menu'] = { Menu: {
    Root: ({ children }) => children, Trigger: ({ children, ...props }) => React.createElement('button', props, children),
    Portal: () => null, Positioner: 'positioner', Popup: 'popup', RadioGroup: 'group', RadioItem: 'item', RadioItemIndicator: 'indicator'
  } };
  const { TimelineTransport } = loadRenderer('timeline/timeline-transport.tsx', imports);
  const bar = renderToStaticMarkup(React.createElement(TimelineTransport, {
    time: 0, duration: 1000, canPlay: true
  }));
  assert.match(bar, /aria-label="timeline.play"/);
  assert.doesNotMatch(bar, /timeline.selectedOnly/);
  const { TimelineNoteCue } = loadRenderer('timeline/timeline-note-cue.tsx', {
    ...imports, '@base-ui/react/menu': { Menu: {
      Root: ({ children }) => children, Trigger: ({ render }) => render, Portal: () => null,
      Positioner: 'positioner', Popup: 'popup', Item: 'item'
    } }
  });
  const { ReviewScrubber, reviewKeyTime, reviewSnap } = loadRenderer('preview/review-scrubber.tsx', {
    ...imports, '../../shared/video-export': require('../dist/node/shared/video-export'),
    '../timeline/timeline-note-cue': { TimelineNoteCue }, '../timeline/timeline-transport': { TimelineTransport }
  });
  assert.equal(reviewKeyTime('Home', false, 2000, 6000), 0);
  assert.equal(reviewKeyTime('End', false, 2000, 6000), 6000);
  assert.equal(reviewKeyTime('ArrowLeft', true, 2000, 6000), 1000);
  assert.equal(reviewKeyTime('ArrowRight', false, 2000, 6000), 2033);
  let frameTime = 0;
  for (let i = 0; i < 300; i++) frameTime = reviewKeyTime('ArrowRight', false, frameTime, 15000);
  assert.equal(frameTime, 10000);
  for (let i = 0; i < 300; i++) frameTime = reviewKeyTime('ArrowLeft', false, frameTime, 15000);
  assert.equal(frameTime, 0);
  assert.equal(reviewSnap(1960, [2000, 4400], 50), 2000);
  assert.equal(reviewSnap(1960, [2000, 4400], 30), 1960);
  const notes = [2000, 2000, 4462].map((timeMs, id) => ({ id: String(id), timeMs, comment: 'Review ' + id }));
  const events = [];
  const props = { time: 4462, duration: 6000, playing: false, canPlay: true, rate: 1, changeRate: rate => events.push(rate),
    notes, toggle: () => events.push('play'), seek: ms => events.push(ms), jump: item => events.push(item.id) };
  const example = renderToStaticMarkup(React.createElement(ReviewScrubber, { ...props, time: 5850, duration: 12100 }));
  assert.match(example, /value="0:05\.85"[^>]*> \/ 0:12\.10/);
  assert.match(example, /class="timeline-time"[^>]*>0:05\.85</);
  const html = renderToStaticMarkup(React.createElement(ReviewScrubber, props));
  const ranged = renderToStaticMarkup(React.createElement(ReviewScrubber, { ...props, interval: { startMs: 1500, endMs: 4500 } }));
  assert.match(ranged, /left:25%;right:25%/);
  assert.match(html, /class="timeline-transport"/);
  assert.match(html, /aria-label="timeline.returnToStart"/);
  assert.match(html, /<output aria-live="off"><input [^>]*value="0:04.46"[^>]*> \/ 0:06.00<\/output>/);
  assert.doesNotMatch(html, /<select/);
  for (const [time, label] of [[0, '0:00.00'], [1250, '0:01.25'], [4800, '0:04.80']]) {
    const sample = renderToStaticMarkup(React.createElement(ReviewScrubber, { ...props, playing: true, time, duration: 4800 }));
    assert.ok(sample.includes('value="' + label + '"/> / 0:04.80</output>'));
  }
  for (const time of [0, 2400, 4800]) {
    const sample = renderToStaticMarkup(React.createElement(ReviewScrubber, { ...props, time, duration: 4800 }));
    for (const part of ['timeline-time', 'review-ruler-stem']) {
      assert.ok(sample.includes('class="' + part + '" style="left:' + time / 48 + '%"'));
    }
  }
  assert.match(html, /aria-label="timeline.play"/);
  assert.match(renderToStaticMarkup(React.createElement(ReviewScrubber, { ...props, playing: true })), /aria-label="timeline.pause"/);
  assert.equal(html.match(/type="range"/g).length, 2);
  assert.match(html, /review-controls.*timeline.playbackSpeed.*timeline.zoom.*review-track.*timeline.playhead/);
  assert.equal(html.match(/class="review-cue cursor-pointer"/g).length, 2);
  assert.match(html, /value="4462"/);
  assert.doesNotMatch(html, /note.list|note.queue/);
  assert.doesNotMatch(html, /timeline-row|timeline-axis|timeline-lane/);
  const active = renderToStaticMarkup(React.createElement(ReviewScrubber, { ...props, activeId: '1' }));
  assert.match(active, /aria-label="0:02.00 · 2 notes" aria-pressed="true"/);
  assert.match(active, /aria-label="0:04.46 · #3 Review 2" aria-pressed="false"/);
  const named = renderToStaticMarkup(React.createElement(ReviewScrubber, { ...props, shots: [
    { start: 0, end: 1500, name: 'Intro' }, { start: 1500, end: 6000, name: 'Close up' }
  ] }));
  assert.match(named, /review-shot-strip.*Intro.*data-current="true".*Close up/);
  assert.doesNotMatch(named, /review-shot-head/);
  assert.equal(named.match(/review-ruler-stem/g).length, 1);
  assert.match(named, /review-ruler.*timeline-tick.*>0s<.*>1s<.*timeline-time.*0:04\.46/);
  assert.match(html, /review-ruler/);
  assert.equal(named.match(/type="range"/g).length, 2);
  const segmented = ReviewScrubber({ ...props, cuts: [0, 1500, 3000, 6000] }).props.children[1];
  assert.deepEqual(segmented.props.children[2].props.children.map(mark => mark.props.style.left), ['25%', '50%']);
  assert.match(segmented.props.children[1].props.className, /top-1/);
  segmented.props.children[0].props.onChange({ currentTarget: { valueAsNumber: 1492, clientWidth: 1000 } });
  assert.equal(events.pop(), 1500);
  segmented.props.children[0].props.onPointerDown({ altKey: true });
  segmented.props.children[0].props.onChange({ currentTarget: { valueAsNumber: 1492, clientWidth: 1000 } });
  assert.equal(events.pop(), 1492);
  const tree = ReviewScrubber(props);
  const [controls, track] = tree.props.children;
  const [transport, settings] = controls.props.children;
  const ratePortal = settings.props.children[0].props.children[1];
  const positioner = ratePortal.props.children;
  assert.equal(positioner.props.side, 'top');
  const group = positioner.props.children.props.children;
  assert.equal(group.props.value, 1);
  group.props.onValueChange(1.5);
  assert.equal(events.pop(), 1.5);
  const zoomSlider = settings.props.children.find(item => item.props.type === 'range');
  zoomSlider.props.onChange({ currentTarget: { valueAsNumber: 1000 } });
  assert.equal(zoomWindow.span, 500);
  assert.ok(Math.abs((props.time - zoomWindow.left) / zoomWindow.span - props.time / props.duration) < .002);
  zoomSlider.props.onChange({ currentTarget: { valueAsNumber: 0 } });
  assert.equal(zoomWindow.span, Infinity);
  assert.equal(zoomWindow.left, 0);
  zoomSlider.props.onChange({ currentTarget: { valueAsNumber: 500 } });
  assert.ok(zoomWindow.span > 500 && zoomWindow.span < props.duration);
  settings.props.children.at(-1).props.children.props.onClick();
  assert.equal(zoomWindow.span, Infinity);
  assert.equal(transport.type, TimelineTransport);
  const [play, start, clock] = TimelineTransport(transport.props).props.children.filter(Boolean);
  const field = clock.props.children[0];
  const input = field.type(field.props).props;
  const target = { select() {}, blur() { input.onBlur({ currentTarget: target }); } };
  function enterTime(value, key) {
    input.onFocus({ currentTarget: target });
    target.value = value;
    input.onKeyDown({ key, currentTarget: target, nativeEvent: {}, preventDefault() {}, stopPropagation() {} });
  }
  enterTime('0:03.97', 'Enter');
  assert.equal(events.pop(), 3970);
  enterTime('12', 'Enter');
  assert.equal(events.pop(), 6000);
  enterTime('1.25', 'Escape');
  enterTime('invalid', 'Enter');
  assert.deepEqual(events, []);
  const [slider, cues] = track.props.children;
  play.props.children.props.onClick();
  start.props.children.props.onClick();
  slider.props.onChange({ currentTarget: { valueAsNumber: 3963 } });
  const singleCue = TimelineNoteCue(React.Children.toArray(cues.props.children)[1].props);
  assert.equal(singleCue.props.preview, true);
  assert.match(renderToStaticMarkup(singleCue.props.label), /#3.*0:04\.46.*Review 2/);
  singleCue.props.children.props.onClick();
  const next = ReviewScrubber({ ...props, activeId: '0' }).props.children[1].props.children[1];
  const menu = TimelineNoteCue(React.Children.toArray(next.props.children)[0].props);
  const [tip, portal] = menu.props.children;
  assert.equal(tip.props.children.props.render.props.onClick, undefined, 'opening a group does not seek');
  const popup = portal.props.children.props.children;
  const choices = popup.props.children[1];
  assert.equal(choices.length, 2);
  assert.equal(choices[1].props.children[1].props.title, 'Review 1');
  choices[1].props.onClick();
  assert.deepEqual(events, ['play', 0, 3963, '2', '1']);
});

test('scene drawings keep a fixed vertical field of view across viewport sizes', () => {
  const { sceneMark } = loadRenderer('preview/shot-note', { '../../shared/shot-notes': {}, '../agents/agent-references': {} });
  const box = { kind: 'box', from: { x: .25, y: .2 }, to: { x: .75, y: .4 } };
  assert.equal(sceneMark(box, 2, 2), box);
  const wider = sceneMark(box, 1, 2);
  assert.equal(wider.from.x, .375);
  assert.equal(wider.to.x, .625);
  assert.equal(wider.to.y, .4);
  const ink = sceneMark({ kind: 'brush', from: box.from, strokes: [[box.from, box.to]] }, 1, 2);
  assert.equal(ink.strokes[0][1].x, .625);
});

test('review navigation matches scene buttons and drawing tools lock the view', t => {
  const scene = { target: [0, 0, 0], distance: 10, yaw: 0, pitch: 0, fov: 90 };
  const { Annotation, TransformOverlay } = loadRenderer('preview/shot-annotation.tsx', {
    'lucide-react': { MessageSquarePlus: 'svg', Crosshair: 'svg', Scan: 'svg', Eraser: 'svg' },
    './film-handles': loadRenderer('preview/film-handles', {}),
    './note-ink': loadRenderer('preview/note-ink', {}),
    '../viewport-controls/model-clicks': loadRenderer('viewport-controls/model-clicks', {}),
    '../viewport-controls/keyboard-navigation': {},
    react: {
      useId: () => 'test',
      useRef: current => ({ current }),
      useLayoutEffect() {},
      useState: initial => [typeof initial === 'function' ? { width: 800, height: 400, left: 0, top: 0 } : initial, () => {}]
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    './shot-note': loadRenderer('preview/shot-note', { '../../shared/shot-notes': {}, '../agents/agent-references': {} }),
    '../viewport-controls/orbit-drag': loadRenderer('viewport-controls/orbit-drag', {}),
    '../viewport-controls/ground-pan': loadRenderer('viewport-controls/ground-pan', {}),
    './components/ui/button': {}, '../viewport-controls/viewport-tooltip': { ViewportTooltip: 'tooltip' }
  }, { window: { clearTimeout() {}, setTimeout() {} } });
  const currentTarget = { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {} };
  const moves = [], picks = [], marks = [];
  let exited = false;
  function surface(tool, selected = [], addToNote, state = {}) {
    return Annotation({ ...state, tool, addToNote, exitTool: () => { exited = true; }, exitLabel: 'note.exitTool', exitKey: 'shortcuts.keyEsc', scene, snapshot: () => undefined, aspect: 2, selected, saved: [], marks: [],
      navigate: next => moves.push(next), inspect: tool ? undefined : point => picks.push(point), commit: mark => marks.push(mark) }).props;
  }
  const locateSelection = t.mock.fn();
  const chosen = { kind: 'object', id: 'wheel' };
  const actions = { target: chosen, locate: locateSelection, locateLabel: 'preview.observe', observingLabel: 'preview.observing' };
  const toolbar = layer => layer.children.find(child => child?.props?.className?.includes('pointer-events-auto invisible'));
  assert.equal(toolbar(surface(undefined, [chosen], actions, { pulsingId: chosen.id })), undefined);
  const resizing = surface(undefined, [chosen], actions, { resizing: true });
  assert.equal(toolbar(resizing), undefined);
  assert.equal(resizing.children.some(child => child?.type === 'canvas'), false);
  const selectedSurface = surface(undefined, [chosen], actions);
  assert.ok(selectedSurface.children.some(child => child?.type === 'canvas'));
  const bar = toolbar(selectedSurface);
  const locateButton = bar.props.children[1].props.children[1].props.children.props;
  const downEvent = new Event('mousedown', { cancelable: true });
  locateButton.onMouseDown(downEvent);
  assert.equal(downEvent.defaultPrevented, true);
  locateButton.onClick();
  assert.deepEqual([...locateSelection.mock.calls[0].arguments], [800, 400]);
  const top = layer => layer.children.find(child => child?.props?.className === 'annotation-actions');
  const hint = tool => top(surface(tool))?.props.children[2];
  const inkLock = { hint: 'preview.inkLockHint', entry: 'preview.enterFreeView', clearLabel: 'preview.clearInk', clear: t.mock.fn() };
  const lockedLayer = surface(undefined, [chosen], actions, { inkLock });
  const [entry, clear] = top(lockedLayer).props.children;
  const observe = toolbar(lockedLayer).props.children[1].props.children[1];
  for (const tooltip of [entry, observe]) {
    assert.equal(tooltip.props.label, inkLock.hint);
    assert.ok(tooltip.props.children.props['aria-disabled']);
    assert.equal(tooltip.props.children.props.onClick, undefined);
  }
  assert.equal(clear.props.children[1], inkLock.clearLabel);
  clear.props.onClick();
  assert.equal(inkLock.clear.mock.callCount(), 1);
  assert.equal(top(surface('brush', [], undefined, { inkLock })).props.children[2].props['aria-keyshortcuts'], 'Escape');
  const exit = hint('brush').props;
  assert.equal(exit.children[0], 'note.exitTool');
  assert.equal(exit.children[1].props.children, 'shortcuts.keyEsc');
  assert.match(exit.className, /exploration-entry/);
  exit.onClick();
  assert.equal(exited, true);
  assert.equal(hint(), undefined);
  function drag(handlers, button, shiftKey = false, distance = 40) {
    const press = { isPrimary: true, button, pointerId: 3, currentTarget, shiftKey, clientX: 80, clientY: 60, preventDefault() {} };
    const end = { ...press, clientX: 80 + distance, clientY: 60 + distance };
    handlers.onPointerDown(press);
    handlers.onPointerMove(end);
    handlers.onPointerUp(end);
    handlers.onLostPointerCapture(end);
  }
  const blocked = t.mock.fn(), navigate = t.mock.fn();
  const locked = Annotation({ scene, aspect: 2, selected: [], saved: [], marks: [],
    snapshot: () => undefined, blocked, navigate, inspect() {} }).props;
  drag(locked, 0);
  locked.onWheel({ deltaY: 80 });
  assert.equal(blocked.mock.callCount(), 2);
  assert.equal(navigate.mock.callCount(), 0);
  const gestures = [];
  const rotations = [];
  const selectedTarget = { kind: 'object', id: 'grip' };
  const explore = Annotation({ scene, aspect: 2, selected: [selectedTarget], saved: [], marks: [],
    snapshot: () => ({ hit: x => x < .2 ? selectedTarget : undefined }), describe: x => x,
    adjustment: { id: 'grip', begin: (height, camera) => (dx, dy) => gestures.push([height, camera, dx, dy]) },
    pivot: () => [1, 0, 0], navigate: next => rotations.push(next), inspect() {} }).props;
  drag(explore, 0);
  assert.equal(gestures.length, 0);
  assert.equal(rotations.length, 1);
  const down = { isPrimary: true, button: 0, pointerId: 4, currentTarget, clientX: 500, clientY: 100, preventDefault() {} };
  explore.onPointerDown(down);
  explore.onPointerMove({ ...down, clientX: 540 });
  explore.onPointerUp({ ...down, clientX: 540 });
  assert.equal(gestures.length, 0);
  assert.equal(rotations[0].yaw, -22.5);
  assert.notDeepEqual(Array.from(rotations[0].target), Array.from(scene.target));
  assert.equal(rotations[0].up, undefined);
  const views = [];
  const film = Annotation({ snapshot: () => undefined, panOnly: true, scene, aspect: 2, selected: [], saved: [], marks: [],
    navigate: next => views.push(next), inspect() {} }).props;
  drag(film, 0);
  assert.ok(Math.abs(views[0].target[0] + 2) < 1e-6);
  assert.ok(Math.abs(views[0].target[1] - 2) < 1e-6);
  assert.equal(views[0].yaw, scene.yaw);
  film.onWheel({ deltaY: -100 });
  assert.ok(views[1].distance < scene.distance);
  assert.equal(views[1].fov, scene.fov);
  assert.equal(scene.distance, 10);
  const panCanvas = t.mock.fn();
  const planar = Annotation({ snapshot: () => undefined, panOnly: true, panCanvas, scene, aspect: 2,
    selected: [], saved: [], marks: [], navigate: () => assert.fail('No 3D navigation on a canvas') }).props;
  drag(planar, 0);
  planar.onWheel({ deltaY: -100 });
  assert.equal(panCanvas.mock.callCount(), 1);
  const free = surface();
  const { renderToStaticMarkup } = require('react-dom/server');
  // A bottom-pivot model moves down on screen when scaled to 31%. The live
  // mask already includes the transform, so never scale its corners twice.
  const { controlFrame } = loadRenderer('preview/film-handles', {});
  const rect = { width: 800, height: 400, left: 0, top: 0 };
  const frame = controlFrame({ left: .25, right: .5, top: .5, bottom: .75 }, 800, 400);
  for (const props of [
    { kind: 'scale', delta: { x: 160 * Math.log(.31), y: 0 } },
    { kind: 'position', grip: { kind: 'corner', x: 100, y: 100 }, delta: { x: -69, y: -69 } }
  ]) {
    const html = renderToStaticMarkup(TransformOverlay({ rect, frame, ...props }));
    assert.match(html, /x="195" y="195" width="210" height="110"/);
    assert.match(html, /translate\(405 305\)/);
    assert.match(html, /31%/);
  }
  const selected = [{ kind: 'object', id: 'grip', name: 'Grip' },
    { kind: 'part', ownerId: 'controller', id: 'switch', name: 'Switch' }];
  for (const tool of ['brush', undefined]) {
    const children = renderToStaticMarkup(surface(tool, selected).children);
    assert.match(children, /<canvas/, 'selected objects remain highlighted');
    assert.doesNotMatch(children, /Grip|Switch/, 'selection alone does not show an object name');
  }
  assert.equal(free.tabIndex, -1);
  drag(free, 0, false, 0);
  assert.equal(moves.length, 0);
  drag(free, 0);
  assert.equal(moves.pop().yaw, -22.5);
  drag(free, 0, true);
  assert.ok(moves.pop().target[1] > 0);
  drag(free, 1);
  const ground = moves.pop().target;
  assert.ok(ground[0] < 0 && ground[1] === 0 && ground[2] < 0);
  drag(free, 2);
  assert.equal(moves.pop().target[1], .4);
  free.onWheel({ deltaY: 100 });
  assert.equal(moves.pop().distance, 11);
  assert.equal(picks.length, 1);
  assert.equal(marks.length, 0);
  for (const tool of ['box', 'arrow', 'brush', 'line', 'ellipse']) {
    const active = surface(tool);
    active.onWheel({ deltaY: 200 });
    drag(active, 1);
    drag(active, 2);
    drag(active, 0, false, 0);
    drag(active, 0, true);
    drag(active, 0);
    assert.equal(moves.length, 0);
  }
  assert.equal(picks.length, 1);
  assert.deepEqual(marks.map(mark => mark.kind), ['box', 'box', 'arrow', 'arrow', 'brush', 'brush', 'line', 'line', 'ellipse', 'ellipse']);
});

test('review input leaves the body empty of drawing tags', () => {
  const { InlineNote } = loadRenderer('preview/inline-note.tsx', {
    'react-dom': require('react-dom'),
    './note-content': require('../src/renderer/preview/note-content.ts'),
    react: { useState: value => [value, () => {}], useLayoutEffect() {}, useRef: current => ({ current }) },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../i18n/language': { useLanguage: () => ({ t: key => key }) }
  });
  const input = InlineNote({ parts: [{ mark: {} }], context: 'draw' }).props.children;
  assert.equal(input[1].props.role, 'textbox');
  assert.equal(input[0].props.children.props.context, 'draw');
});

test('the review hint hides while pinyin is uncommitted and returns on cancellation', () => {
  const state = [];
  let cursor;
  const { InlineNote } = loadRenderer('preview/inline-note.tsx', {
    'react-dom': require('react-dom'),
    './note-content': require('../src/renderer/preview/note-content.ts'),
    react: {
      useLayoutEffect() {}, useRef: current => ({ current }),
      useState(initial) {
        const index = cursor++;
        return [state[index] ?? initial, value => { state[index] = value; }];
      }
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../i18n/language': { useLanguage: () => ({ t: key => key }) }
  });
  function render() {
    cursor = 0;
    return InlineNote({ parts: [], context: 'draw' }).props.children;
  }
  const [hint, field] = render();
  assert.ok(hint);
  field.props.onCompositionStart();
  assert.ok(!render()[0]);
  field.props.onCompositionEnd({ data: '' });
  assert.ok(render()[0]);
});

test('review suggestions rotate every five seconds and never become text or submit during composition', t => {
  let tick, current = 0;
  const window = {
    matchMedia: () => ({ matches: false }),
    setInterval(fn, ms) { assert.equal(ms, 5000); tick = fn; return 1; },
    clearInterval() { tick = undefined; }
  };
  let cleanup;
  const { InlineNote, NoteHint } = loadRenderer('preview/inline-note.tsx', {
    'react-dom': require('react-dom'),
    './note-content': require('../src/renderer/preview/note-content.ts'),
    react: {
      useLayoutEffect() {}, useRef: current => ({ current }),
      useState: initial => Array.isArray(initial) ? [initial] : [current, update => { current = update(current); }],
      useEffect(fn) { cleanup?.(); cleanup = fn(); }
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../i18n/language': { useLanguage: () => ({ t: key => key }) }
  }, { window });
  const hint = paused => NoteHint({ context: 'object', paused }).props;
  const initial = hint(false);
  const [prefix, animated] = initial.children;
  assert.equal(prefix.props.children, 'note.hintPrefix');
  assert.match(prefix.props.className, /text-blue-600/);
  const [text, caret] = animated.props.children;
  const letters = text.props.children;
  assert.equal(letters.map(letter => letter.props.children).join(''), 'note.hint.object.line0');
  assert.equal(letters[0].props.style.animationDelay, '0ms');
  assert.ok(parseFloat(letters[1].props.style.animationDelay) > 0);
  assert.equal(caret.props.className, 'note-hint-caret');
  const breatheAt = parseFloat(caret.props.style.animationDelay);
  assert.ok(breatheAt > parseFloat(letters.at(-1).props.style.animationDelay) && breatheAt <= 1800);
  tick();
  const rotated = hint(true);
  assert.equal(rotated.children[0], false, 'focus hides the Agent prefix');
  assert.equal(rotated.children[1].props.children, 'note.hint.object.line1');
  assert.equal(rotated['aria-hidden'], true);
  assert.equal(tick, undefined);
  const save = t.mock.fn();
  const field = InlineNote({ parts: [], context: 'idle', save }).props.children[1].props;
  assert.equal(field.role, 'textbox');
  for (const extra of [{ nativeEvent: { isComposing: true } }, { keyCode: 229 }, {}]) {
    field.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {}, ...extra });
  }
  assert.equal(save.mock.callCount(), 1);
});

test('film history owns both header controls and shortcuts even when empty', () => {
  const React = require('react');
  let onKey;
  const calls = [];
  class Element {
    constructor(input = false) { this.input = input; }
    closest() { return this.input; }
  }
  const { ProjectHeader } = loadRenderer('projects/project-header.tsx', {
    react: { ...React, useEffect: effect => effect() },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': { Menu: 'menu', Redo2: 'redo', Undo2: 'undo' },
    '../components/ui/button': { Button: 'button' },
    './inline-project-name': { InlineProjectName: 'name' }, './project-type-label': { ProjectTypeLabel: 'type' },
    '../components/ui/popover': { Popover: 'popover', PopoverTrigger: 'trigger', PopoverContent: 'popup' },
    '../viewport-controls/viewport-tooltip': { ViewportTooltip: 'tip' },
    '../i18n/language': { useLanguage: () => ({ t: key => key }) }
  }, { Element, navigator: { platform: 'MacIntel' }, window: { addEventListener: (_, fn) => { onKey = fn; } } });
  const render = localHistory => ProjectHeader({
    project: { history: { canUndo: true, canRedo: true } },
    restore: action => calls.push('scene-' + action), localHistory
  });
  const key = (shiftKey, input = false) => onKey({
    key: 'z', metaKey: true, shiftKey, target: new Element(input), preventDefault() {}
  });
  function controls(node) {
    if (Array.isArray(node)) return node.flatMap(controls);
    if (!React.isValidElement(node)) return [];
    return node.props['aria-keyshortcuts'] ? [node.props] : controls(node.props.children);
  }
  const film = { canUndo: false, canRedo: false, restore: action => calls.push('film-' + action) };
  assert.deepEqual(Array.from(controls(render(film)), button => button.disabled), [true, true]);
  key(false);
  key(true);
  assert.deepEqual(calls, []);
  const [undo, redo] = controls(render({ ...film, canUndo: true, undo: 'history.draw' }));
  assert.match(undo['aria-label'], /history.draw/);
  assert.equal(redo.disabled, true);
  undo.onClick();
  key(false);
  key(false, true);
  key(true);
  render(undefined);
  key(true);
  key(false);
  assert.deepEqual(calls, ['film-undo', 'film-undo', 'scene-redo', 'scene-undo']);
});

test('project errors keep the shell mounted and retry only reloads a stale HMR runtime', async t => {
  const { act, createElement, useEffect } = require('react');
  const { createRoot } = require('react-dom/client');
  const reload = t.mock.fn();
  const { ProjectErrorBoundary } = loadRenderer('projects/project-error-boundary.tsx', { react: require('react') },
    { Error, console: { error() {} }, window: { location: { reload } } });
  global.window = { HTMLIFrameElement: class {} };
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(Object.assign(new EventTarget(), {
    nodeType: 1, tagName: 'DIV', ownerDocument: new EventTarget()
  }), { onCaughtError() {} });
  t.after(async () => {
    await act(() => root.unmount());
    delete global.window;
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });
  let failure = new Error('temporary workspace failure');
  let retry;
  let mounted = false;
  let shellMounts = 0;
  function Workspace() {
    if (failure) throw failure;
    useEffect(() => { mounted = true; return () => { mounted = false; }; }, []);
    return null;
  }
  function Shell() {
    useEffect(() => { shellMounts++; }, []);
    return createElement(ProjectErrorBoundary, { fallback: action => { retry = action; return null; } },
      createElement(Workspace));
  }
  await act(() => root.render(createElement(Shell)));
  assert.equal(mounted, false);
  failure = undefined;
  await act(() => retry());
  assert.equal(mounted, true);
  assert.equal(reload.mock.callCount(), 0);
  failure = new Error('Chunk is from another build, and no update leads to it');
  await act(() => root.render(createElement(Shell)));
  assert.equal(mounted, false);
  assert.equal(reload.mock.callCount(), 0);
  await act(() => retry());
  assert.equal(reload.mock.callCount(), 1);
  assert.equal(shellMounts, 1);
});
