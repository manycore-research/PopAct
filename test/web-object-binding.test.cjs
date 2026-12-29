const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { installWebSDK } = require('../dist/node/web-sdk');

test('Three adapter projects bounds, applies the pose and resolves nested hits to a bound root', async () => {
  const listeners = {};
  const replies = [];
  const parent = { postMessage: data => replies.push(data) };
  const window = { parent, addEventListener: (key, fn) => { listeners[key] = fn; } };
  vm.runInNewContext('(' + installWebSDK + ')("seekable")', {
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
      setFromObject() { return { min: { x: -1, y: -1 }, max: { x: 1, y: 1 }, isEmpty: () => false }; }
    },
    Vector3: class {
      constructor(x, y) { this.x = x; this.y = y; }
      project() { return this; }
    }
  }, {});
  bind('root', node);
  window.PopAct.register({ renderAt() {} });
  listeners.load();
  const send = (type, frame) => listeners.message({ source: parent, data: { session: 's', version: 1, type, frame } });
  await send('scene.init');
  await send('frame.render', { selectedId: 'root', objects: [{ objectId: 'root', visible: true, transform: true,
    position: [5, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1] }] });
  assert.deepEqual([...replies.at(-1).bounds], [0, 0, 1, 1]);
  assert.equal(pose.position[0], 5);
  assert.equal(pose.rotation[1], Math.PI / 2);
  listeners.click({ clientX: 400, clientY: 300 });
  assert.equal(replies.at(-1).objectId, 'root');
});
