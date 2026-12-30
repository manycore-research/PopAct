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
    '../preview/shot-preview': { createShotPreview: (_app, _camera, clean) => { drawShot = clean; return { invalidate: noop }; } },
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

function createFramingHarness(t, apply) {
  const React = require('react');
  const { createRoot } = require('react-dom/client');
  const { act, createElement } = React;
  const focus = t.mock.fn();
  let captured;
  const surface = Object.assign(new EventTarget(), {
    focus,
    clientHeight: 500,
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
  const { FramingPreview } = loadRenderer('preview/framing-preview.tsx', {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'lucide-react': { X: () => null },
    '../../shared/camera-geometry': {},
    '../../shared/camera-sequence': {},
    '../../shared/camera-focus': { shootingView: view => view },
    '../components/ui/badge': { Badge: () => null },
    '../components/ui/button': { Button: () => null },
    '../i18n/language': { useLanguage: () => ({ t: key => key }) },
    '../components/ui/toast': { Toast: () => null },
    '../components/ui/dialog': { Dialog, DialogContent: () => null, DialogDescription: () => null,
      DialogFooter: () => null, DialogTitle: () => null },
    '../viewport-controls/ground-pan': loadRenderer('viewport-controls/ground-pan', {}, { AbortController }),
    '../viewport-controls/keyboard-navigation': { bindViewportNavigation: bind }
  }, {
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
  const port = { preview: t.mock.fn() };
  let output;
  function Harness(props) {
    output = FramingPreview({ camera, view, port, aspect: 16 / 9, apply, ...props });
    output.props.children[0].props.ref.current = surface;
    return null;
  }
  const render = (editable, timeMs, revision, playing = false, name = camera.name) =>
    act(() => root.render(createElement(Harness, { editable, timeMs, revision, playing, camera: { ...camera, name } })));
  return { act, bind, unbind, focus, render, surface, view, port, Dialog, output: () => output };
}

test('framing regains keyboard focus after an autosave, a timeline seek and a pause', async t => {
  const detach = t.mock.fn();
  const apply = t.mock.fn(() => ({ unbind: detach }));
  const { act, bind, unbind, focus, render, view, Dialog, output } = createFramingHarness(t, apply);

  await render(true, 100, 1);
  assert.equal(focus.mock.callCount(), 1);
  const actions = () => output().props.children.find(child => child?.props?.className === 'framing-preview-actions');
  const cameraName = () => actions().props.children[0].props.title;
  assert.equal(cameraName(), 'Camera');
  assert.equal(actions().props.children[1].props.children[1], 'preview.exitFraming');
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
  const { act, render, surface, view, port } = createFramingHarness(t, apply);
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
  assert.ok(preview().distance < view.distance);
  await act(() => t.mock.timers.tick(100));
  await act(() => scroll(-2, 1));
  assert.ok(Math.abs(preview().distance - view.distance * Math.exp(-0.132)) < 1e-9);
  assert.equal(preview().target, view.target);
  await act(() => t.mock.timers.tick(149));
  assert.equal(apply.mock.callCount(), 0);
  await act(() => t.mock.timers.tick(1));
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
  assert.ok(preview().target[1] > view.target[1]);
  assert.equal(preview().yaw, view.yaw);
  assert.equal(preview().pitch, view.pitch);
  assert.equal(apply.mock.callCount(), 1);
  await act(() => {
    pointer('pointerup', 140);
    surface.releasePointerCapture(1);
  });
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
  await act(() => pointer('pointerup', 140));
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
  const { FrameCapture } = loadRenderer('preview/frame-capture.tsx', {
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
    button = FrameCapture({ projectId: 'project', revision: 3, sampleTime: 500, sampleObjects: () => [],
      camera: { id: 'camera', name: 'Camera', view }, aspect: 9 / 16, port: { read: () => view, exportPng },
      onScreenshotFinished }).props.children.props;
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

test('the preview docks at the upper left and places the mode switch first in the toolbar', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { PREVIEW_INSET } = require('../dist/node/shared/preview-layout');
  const content = ({ children }) => children;
  const button = ({ size, variant, ...props }) => React.createElement('button', props);
  const { ShootingPreview } = loadRenderer('preview/shooting-preview.tsx', {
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
  assert.deepEqual(labels, ['preview.singleCamera', 'preview.multiCamera', 'preview.aspect', 'capture', 'preview.expand', 'preview.minimize']);
  assert.equal(dual.match(/class="preview-divider"/g)?.length, 1);
  assert.match(dual, /aria-label="preview\.expand"[^>]*>.*?<\/button><button[^>]*aria-label="preview\.minimize"/);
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
    assert.match(view, /<button[^>]*class="preview-adjust-framing"[^>]*>preview\.adjustFraming<\/button>/);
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
  const preview = createShotPreview(app, camera);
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
