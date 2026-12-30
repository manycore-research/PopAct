const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { planFrames, planStill } = require('../dist/node/runtime/video-frame-plan');
const { installWebSDK } = require('../dist/node/web-sdk');
const { webFrame } = require('../dist/node/shared/web-frame');
const { webFrameMessage } = require('../dist/node/shared/web-frame-message');

const scene = { projectId: 'web', revision: 1, webScene: {
  mode: 'sequential', durationMs: 15000, width: 1920, height: 1080, objects: []
} };

test('Web frame planning renders animated pages without a shooting camera or static frame reuse', () => {
  for (const fps of [24, 30]) {
    const plan = planFrames(scene, { ...scene, fps });
    assert.equal(plan.total, 15 * fps);
    assert.equal(plan.staticEnvironment, false);
    assert.equal(plan.serial, true);
    assert.equal(plan.frameAt(8.5 * fps).frame.sceneTimeMs, 8500);
    assert.equal(planStill(scene, 3000).frame.sceneTimeMs, 3000);
  }
  assert.throws(() => planStill({ webScene: { ...scene.webScene, mode: 'preview' } }, 0));
});

test('serialized SDK waits for author drawing and resets fixed-step simulations on backward seeks', async () => {
  const listeners = {};
  const replies = [];
  const parent = { postMessage: data => replies.push(data.type) };
  const window = { parent, addEventListener: (key, fn) => { listeners[key] = fn; } };
  vm.runInNewContext('(' + installWebSDK + ')("sequential")', {
    window, document: { fonts: { ready: Promise.resolve() } }, requestAnimationFrame: fn => fn()
  });
  let ticks;
  const counts = [];
  window.PopAct.register({ reset() { ticks = 0; }, step() { ticks++; },
    async renderAt() { await Promise.resolve(); counts.push(ticks); } });
  listeners.load();
  const send = (type, frame) => listeners.message({ source: parent, data: { session: 's', version: 1, type, frame } });
  await send('scene.init');
  for (const time of [8500, 3000, 8500]) await send('frame.render', webFrame(scene, time));
  assert.deepEqual(replies, ['scene.ready', 'frame.ready', 'frame.ready', 'frame.ready']);
  assert.deepEqual(counts, [510, 180, 510]);
});

test('the inspector reports the bound Three.js node type only for object previews', async () => {
  const listeners = {};
  const replies = [];
  const parent = { postMessage: data => replies.push(data) };
  const window = { parent, addEventListener: (key, fn) => { listeners[key] = fn; } };
  vm.runInNewContext('(' + installWebSDK + ')("seekable")', {
    window, document: { fonts: { ready: Promise.resolve() } }, requestAnimationFrame: fn => fn()
  });
  const bind = window.PopAct.three({
    Raycaster: class {},
    Box3: class { setFromObject() { return { isEmpty: () => true }; } }
  }, {});
  bind('one', { type: 'Mesh' });
  bind('many', { type: 'Group' });
  bind('key', { type: 'SpotLight', isLight: true });
  window.PopAct.register({ renderAt() {} });
  listeners.load();
  const send = (type, frame) => listeners.message({ source: parent, data: { session: 's', version: 1, type, frame } });
  await send('scene.init');
  const frame = { timeMs: 0, revision: 1, objects: [], actions: [], camera: 'page' };
  for (const previewObjectId of ['one', 'many', 'key', 'unbound']) await send('frame.render', { ...frame, previewObjectId });
  await send('frame.render', frame);
  assert.deepEqual(replies.slice(1).map(r => r.previewType), ['mesh', 'group', 'light', 'custom', undefined]);
  assert.equal(replies.at(-1).previewCamera, undefined);
});

test('Three inspector excludes unbound sky, siblings, parent geometry and atmosphere only during drawing', async () => {
  const listeners = {};
  const replies = [];
  const parent = { postMessage: data => replies.push(data) };
  const window = { parent, addEventListener: (key, fn) => { listeners[key] = fn; } };
  vm.runInNewContext('(' + installWebSDK + ')("seekable")', {
    window, document: { fonts: { ready: Promise.resolve() } }, requestAnimationFrame: fn => fn()
  });
  class Light {
    constructor(color) { this.color = color; }
    position = { set() {} };
    updateMatrixWorld() {}
  }
  const bind = window.PopAct.three({
    Raycaster: class {},
    Box3: class { setFromObject() { return { isEmpty: () => true }; } },
    Color: class { constructor(value) { this.value = value; } },
    AmbientLight: Light, DirectionalLight: Light
  }, {});
  const sky = { visible: true };
  const sibling = { visible: true };
  const hidden = { visible: false };
  const blue = { visible: true };
  const before = function () { this.fog = 'underwater'; };
  const scene = {
    isScene: true, background: 'ocean', environment: 'night', onBeforeRender: before,
    children: [sky, blue],
    add(...nodes) { this.children.push(...nodes); },
    remove(...nodes) { this.children = this.children.filter(node => !nodes.includes(node)); }
  };
  const group = { visible: true, parent: scene, layers: { mask: 3 }, children: [sibling, hidden] };
  scene.children.push(group);
  const subject = { visible: true, parent: group };
  group.children.push(subject);
  bind('tower', subject);
  const draws = [];
  window.PopAct.register({ async renderAt(time) {
    await Promise.resolve();
    scene.onBeforeRender();
    draws.push([scene.background?.value ?? scene.background, scene.environment, scene.fog,
      sky.visible, blue.visible, group.layers.mask, sibling.visible, hidden.visible, subject.visible,
      scene.children.filter(node => node.color === 0xffffff).length]);
    if (time === 100) throw new Error('failed draw');
  } });
  listeners.load();
  const send = (type, frame) => listeners.message({ source: parent, data: { session: 's', version: 1, type, frame } });
  await send('scene.init');
  const frame = { timeMs: 0, revision: 1, objects: [], actions: [], camera: 'page', selectedId: 'tower' };
  for (const timeMs of [0, 100]) {
    await send('frame.render', { ...frame, timeMs, previewObjectId: 'tower' });
    assert.equal(scene.onBeforeRender, before);
    assert.deepEqual(scene.children, [sky, blue, group]);
  }
  await send('frame.render', frame);
  assert.deepEqual(replies.map(reply => reply.type), ['scene.ready', 'frame.ready', 'scene.error', 'frame.ready']);
  const isolated = [0xf4f4f5, null, null, false, false, 0, false, false, true, 2];
  assert.deepEqual(draws, [isolated, isolated, ['ocean', 'night', 'underwater', true, true, 3, true, false, true, 0]]);
});

test('live frames finish async bindings and drawing without capture-only refresh waits', async () => {
  const listeners = {};
  const events = [];
  const parent = { postMessage: reply => events.push(reply.type) };
  const window = { parent, addEventListener: (key, fn) => { listeners[key] = fn; } };
  vm.runInNewContext('(' + installWebSDK + ')("seekable")', {
    window, document: { fonts: { ready: Promise.resolve() } },
    requestAnimationFrame(fn) { events.push('refresh'); fn(); }
  });
  window.PopAct.bindObject('lamp', async () => { await Promise.resolve(); events.push('lamp'); });
  window.PopAct.bindObject('desk', () => { events.push('desk'); });
  window.PopAct.register({ async renderAt() { await Promise.resolve(); events.push('draw'); } });
  listeners.load();
  const send = data => listeners.message({ source: parent, data: { session: 's', version: 1, ...data } });
  const frame = { ...webFrame(scene, 1250), objects: [{ objectId: 'lamp' }, { objectId: 'desk' }] };
  await send({ type: 'scene.init' });
  await send({ type: 'frame.render', frame, realtime: true });
  assert.deepEqual(events, ['scene.ready', 'lamp', 'desk', 'draw', 'frame.ready']);
  events.length = 0;
  await send({ type: 'frame.render', frame });
  assert.deepEqual(events, ['lamp', 'desk', 'draw', 'refresh', 'refresh', 'frame.ready']);
});

test('delta frames restore earlier poses and keep author mutations out of the baseline', async () => {
  const listeners = {};
  const replies = [];
  const parent = { postMessage: reply => replies.push(reply) };
  const window = { parent, addEventListener: (key, fn) => { listeners[key] = fn; } };
  let resourceReads = 0;
  const resourceData = '[["sky.png","data:sky"],["stone.png","data:stone"]]';
  vm.runInNewContext('(' + installWebSDK + ')("seekable")', {
    window, document: { fonts: { ready: Promise.resolve() },
      getElementById() { resourceReads++; return { textContent: resourceData }; } }
  });
  const sdk = window.PopAct;
  assert.equal(sdk.resource('sky.png'), 'data:sky');
  assert.equal(sdk.resource('stone.png'), 'data:stone');
  assert.equal(resourceReads, 1, 'all lookups in one document reuse the parsed resources');
  const sizes = [];
  const poses = [];
  const actions = [];
  sdk.bindAction('lamp', 'glow', action => actions.push(action?.localMs ?? null));
  sdk.register({
    resizePreview(width, height) { sizes.push([width, height]); },
    renderAt(_time, frame) {
      const lamp = frame.objects[0];
      poses.push([lamp.position[0], lamp.properties[0].value, frame.objects.length]);
      lamp.position[0] = 99;
      lamp.properties[0].value = 99;
      frame.objects.pop();
    }
  });
  listeners.load();
  const send = data => listeners.message({ source: parent, data: { session: 's', version: 1, ...structuredClone(data) } });
  await send({ type: 'scene.init' });
  assert.equal(replies.at(-1).previewResize, true);
  const original = { ...webFrame(scene, 0), objects: [
    { objectId: 'lamp', position: [0, 0, 0], properties: [{ id: 'brightness', value: 1 }] },
    { objectId: 'desk' }
  ] };
  const moved = { ...original, timeMs: 50, objects: [{ ...original.objects[0], position: [2, 0, 0] }, original.objects[1]],
    actions: [{ objectId: 'lamp', actionId: 'glow', localMs: 50, progress: 0.1 }] };
  const revised = { ...original, revision: original.revision + 1, objects: [original.objects[0]] };
  const frames = [original, moved, original, revised];
  const size = { width: 320, height: 180 };
  for (const [index, frame] of frames.entries()) {
    const message = webFrameMessage(frame, frames[index - 1]);
    if (index === 1) assert.deepEqual(message.objectUpdates, [[0, { position: [2, 0, 0] }]]);
    if (index === 3) assert.equal(message.frame.objects.length, 1, 'a new revision starts with a full baseline');
    await send({ type: 'frame.render', realtime: true, ...message,
      previewSize: index === 3 ? { width: 160, height: 90 } : size });
    assert.equal(replies.at(-1).type, 'frame.ready');
  }
  assert.deepEqual(poses, [[0, 1, 2], [2, 1, 2], [0, 1, 2], [0, 1, 1]]);
  assert.deepEqual(actions, [null, 50, null, null]);
  assert.deepEqual(sizes, [[320, 180], [160, 90]]);
});

test('a page samples edited trails and contact at arbitrary times after two retimings and reverse seeks', async () => {
  const { webDocument } = require('../dist/node/web-sdk');
  const { WebSession } = require('../dist/node/shared/web-session');
  const { webScene } = require('../dist/node/shared/web-scene');
  const listeners = {};
  const messages = [];
  const parent = { postMessage: reply => session.receive(reply) };
  const window = { parent, addEventListener: (name, listener) => { listeners[name] = listener; } };
  const document = { fonts: { ready: Promise.resolve() } };
  const session = new WebSession('history', message => {
    messages.push(message);
    listeners.message({ source: parent, data: structuredClone(message) });
  });
  const sandbox = webDocument('', 'seekable').slice('<script>'.length, -'</script>'.length);
  vm.runInNewContext(sandbox, { window, document, requestAnimationFrame: fn => fn() });
  const project = { revision: 1, webScene: webScene.parse({ sourceHash: 'f'.repeat(64), version: 1,
    width: 640, height: 480, durationMs: 1200, camera: 'page', objects: [
      { objectId: 'boat', name: 'Boat' },
      { objectId: 'gate', name: 'Gate', position: [2, 0, 0] }
    ] }) };
  const key = (time, x) => ({ time, position: [x, 0, 0], rotation: [0, 0, 0] });
  let result;
  window.PopAct.register({ poseHistory: true, renderAt(time) {
    const at = t => window.PopAct.samplePose('boat', t).position[0];
    const previous = window.PopAct.samplePose('boat', 0);
    previous.position[0] = 999;
    result = { trail: [at(0), at(400), at(time)], touching: at(time) === window.PopAct.samplePose('gate', time).position[0] };
  } });
  listeners.load();
  await session.request('scene.init', 'scene.ready');
  for (const [revision, contactTime] of [[1, 400], [2, 800], [2, 1000]]) {
    const edited = { ...project, revision, cinematography: { cameras: [], shots: [], objects: [
      { id: 'boat', pathMode: 'linear', keys: [key(0, 0), key(contactTime, 2), key(1200, 5)] }
    ] } };
    for (const time of [contactTime, 150, contactTime]) {
      await session.render(webFrame(edited, time), undefined, edited);
      const x = t => webFrame(edited, t).objects[0].position[0];
      assert.deepEqual(result, { trail: [0, x(400), x(time)], touching: time === contactTime });
    }
  }
  assert.equal(messages.filter(message => message.poseHistory).length, 3, 'refresh once per edit, including a same-revision track preview');
  session.close();
});

test('the Web editor samples the drawn silhouette and keeps its depth out of shooting frames', async () => {
  const { webDocument } = require('../dist/node/web-sdk');
  const { webReply } = require('../dist/node/shared/web-scene-protocol');
  const replies = [], listeners = {};
  const parent = { postMessage: reply => replies.push(structuredClone(reply)) };
  const window = { parent, addEventListener: (name, fn) => { listeners[name] = fn; } };
  const script = webDocument('', 'seekable').slice('<script>'.length, -'</script>'.length);
  vm.runInNewContext(script, { window, document: { fonts: { ready: Promise.resolve() } }, innerWidth: 32, innerHeight: 16 });
  let pickCount = 0, drawn = false, nativeDepth;
  window.PopAct.register({
    async renderAt() { await Promise.resolve(); drawn = true; },
    bounds() { return [0, 0, 1, 1]; },
    pick(u, v) {
      assert.ok(drawn, 'The mask must sample after the page has finished rendering');
      pickCount++;
      return u < 0.5 && v > 0.25 ? 'panel' : null;
    },
    guideDepth() { return nativeDepth; }
  });
  listeners.load();
  let requestId = 0;
  const send = (type, frame) => listeners.message({ source: parent, data: { version: 1, session: 's',
    realtime: true, requestId: ++requestId, type, frame } });
  await send('scene.init');
  const object = { objectId: 'panel', visible: true, position: [0, 0, 0], scale: [1, 1, 1],
    rotation: [0, 90, 0], size: [2, 4, 6] };
  const frame = { timeMs: 0, revision: 1, objects: [object, { ...object, objectId: 'other' }], actions: [],
    camera: 'studio', view: { yaw: 0, pitch: 0, target: [0, 0, 0], distance: 8, fov: 45 } };
  await send('frame.render', frame);
  assert.equal(pickCount, 0, 'A shooting frame must not query the editor silhouette');
  drawn = false;
  await send('frame.render', { ...frame, guideDepth: true });
  const map = webReply.parse(replies.at(-1)).guideDepth;
  assert.equal(pickCount, 32 * 16, 'Overlapping object bounds share a single pick per pixel');
  assert.ok(Math.abs(map.samples[8 * 32 + 15] - 1 / 7) < 1e-6, 'Use the front of the rotated object along the camera axis');
  assert.equal(map.samples[8 * 32 + 16], 0, 'The opening inside the bounds shows the trajectory');
  assert.equal(map.samples[15], 0, 'The top row of the silhouette stays at the top');
  nativeDepth = { width: 1, height: 1, samples: new Float32Array([0.25]) };
  await send('frame.render', { ...frame, guideDepth: true });
  assert.deepEqual(webReply.parse(replies.at(-1)).guideDepth, nativeDepth, 'An adapter can return exact fragment depth');
  assert.equal(pickCount, 512, 'Exact depth needs no silhouette sampling');
});

test('legacy depth sampling bounds scene picks on a full-screen object', () => {
  const { sampleGuideDepth } = require('../dist/node/web-sdk/guide-depth');
  const object = { objectId: 'panel', visible: true, position: [0, 0, 0], scale: [1, 1, 1],
    rotation: [0, 0, 0], size: [1, 1, 1] };
  const frame = { objects: [object], view: { target: [0, 0, 0], yaw: 0, pitch: 0, distance: 5 } };
  let picks = 0;
  const depth = sampleGuideDepth(frame, 1920, 1080, () => [0, 0, 1, 1], () => { picks++; return 'panel'; });
  assert.ok(depth && depth.samples.length === picks);
  assert.ok(picks <= 1024, 'A fully covered viewport stays within the per-frame raycast budget');
});
