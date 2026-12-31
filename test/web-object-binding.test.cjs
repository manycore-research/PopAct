const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const pc = require('playcanvas/build/playcanvas/src/index.js');
const { installWebSDK } = require('../dist/node/web-sdk');

test('Three adapter projects bounds, applies the pose and resolves nested hits to a bound root', async () => {
  const listeners = {};
  const replies = [];
  const parent = { postMessage: data => replies.push(data) };
  const window = { parent, addEventListener: (key, fn) => { listeners[key] = fn; } };
  vm.runInNewContext('(' + installWebSDK + ')("seekable", contentLayer)', {
    contentLayer: () => ({ render() {}, pick() {}, bounds: () => [0.7, 0.4, 0.8, 0.6] }),
    window, document: { fonts: { ready: Promise.resolve() } }, requestAnimationFrame: fn => fn(), innerWidth: 800, innerHeight: 600
  });
  const pose = {};
  const node = Object.fromEntries(['position', 'rotation', 'scale'].map(key => [key, { set: (...values) => { pose[key] = values; } }]));
  const bind = window.PopAct.three({
    Raycaster: class {
      setFromCamera(point) { assert.equal(point.x, 0); }
      intersectObjects() { return [{ object: { visible: true, parent: node } }]; }
    },
    Box3: class {
      setFromObject() { return { min: { x: -1, y: -1, z: 0 }, max: { x: 1, y: 1, z: 2 }, isEmpty: () => false }; }
    },
    Vector3: class {
      constructor(x, y, z) { Object.assign(this, { x, y, z }); }
      applyQuaternion(q) {
        const { x, y, z } = q.transformVector(this);
        return Object.assign(this, { x, y, z });
      }
      project() { return this; }
    }
  }, {});
  node.quaternion = new pc.Quat().setFromEulerAngles(0, 90, 0);
  node.matrixWorld = { elements: [0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 5, 0, 0, 1] };
  const measured = { min: { x: -1, y: -1, z: 0 }, max: { x: 1, y: 1, z: 2 },
    clone() { return this; }, applyMatrix4() { return this; }, isEmpty() { return false; } };
  node.geometry = { boundingBox: measured };
  node.children = [{ visible: false, children: [], matrixWorld: node.matrixWorld,
    geometry: { boundingBox: { clone() { assert.fail('Hidden children are excluded from focus bounds'); } } } }];
  bind('root', node);
  window.PopAct.register({ renderAt() {} });
  listeners.load();
  const send = (type, frame) => listeners.message({ source: parent, data: { session: 's', version: 1, type, frame } });
  await send('scene.init');
  const root = { objectId: 'root', frontDirection: [0, 0, 1], visible: true, transform: true,
    position: [5, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1] };
  const sign = { objectId: 'sign', parentId: 'root', visible: true, position: [12, 0, 0], rotation: [0, 0, 0],
    scale: [1, 1, 1], content: { type: 'html', source: '<p>Welcome</p>', width: 200, height: 100 } };
  const focus = visible => send('frame.render', { selectedId: 'root', focusIds: ['root', 'sign'], objects: [root, { ...sign, visible }] });
  await focus(true);
  assert.deepEqual([...replies.at(-1).bounds], [0, 0, 1, 1]);
  const rotated = replies.at(-1).focusFront;
  assert.ok(Math.abs(rotated[0] - 1) < 1e-6 && Math.abs(rotated[2]) < 1e-6);
  assert.deepEqual([...replies.at(-1).focusWorldBounds[1]], [1, 1, 2]);
  assert.deepEqual([...replies.at(-1).focusAnchorIds], ['sign'], 'Only the visible child needs its declared bounds');
  assert.deepEqual([...replies.at(-1).focusBounds], [0, 0, 1, 1]);
  assert.equal(pose.position[0], 5);
  assert.equal(pose.rotation[1], Math.PI / 2);
  await focus(false);
  assert.deepEqual([...replies.at(-1).focusAnchorIds], [], 'A hidden child contributes no fallback bounds');
  node.parent = { visible: false };
  await focus(true);
  assert.deepEqual([...replies.at(-1).focusBounds], [0.7, 0.4, 0.8, 0.6], 'The independent HTML child supplies the visible projected extent');
  assert.deepEqual([...replies.at(-1).focusAnchorIds], ['sign']);
  assert.equal(replies.at(-1).focusWorldBounds, undefined, 'A mesh under an invisible Three node cannot enlarge the fit');
  delete node.parent;
  node.quaternion.setFromEulerAngles(0, 0, 0);
  node.matrixWorld.elements = [2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1];
  Object.assign(root, { scale: [2, 1, 1], rotation: [0, 0, 0], frontDirection: [1, 0, 1] });
  await focus(true);
  assert.deepEqual([...replies.at(-1).focusFront], [1, 0, 1], 'Nonuniform scale retains the 45-degree front');
  node.parent = { visible: true, quaternion: new pc.Quat().setFromEulerAngles(0, 90, 0) };
  await focus(true);
  const inherited = replies.at(-1).focusFront;
  assert.ok(Math.abs(inherited[0] - 1) < 1e-6 && Math.abs(inherited[2] + 1) < 1e-6, 'The front inherits parent rotation');
  delete node.parent;
  listeners.click({ clientX: 400, clientY: 300 });
  assert.equal(replies.at(-1).objectId, 'root');
});
