const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const preload = readFileSync(require.resolve('../dist/node/desktop/preload'), 'utf8');

function loadConsole(dev) {
  const ipcRenderer = new EventEmitter();
  const calls = [];
  let bridge;
  runInNewContext(preload, {
    require(name) {
      assert.equal(name, 'electron');
      return { ipcRenderer, contextBridge: { exposeInMainWorld: (_, api) => { bridge = api; } } };
    },
    process: { argv: ['--studio-release=test', ...(dev ? ['--studio-dev'] : [])] },
    console: Object.fromEntries(['info', 'warn', 'error'].map(level => [level, (...args) => calls.push({ level, args })]))
  });
  return { calls, bridge, emit: (channel, ...args) => ipcRenderer.emit('studio:' + channel, {}, ...args) };
}

test('release Console styles video events while keeping development HTTP logging disabled', () => {
  const { emit, calls } = loadConsole(false);
  emit('g1-request-log', {});
  emit('mesh-import-http-log', 'request', {});
  emit('frame-request-log', {});
  for (const event of ['started', 'finished', 'cancelled', 'warning', 'failed']) {
    emit('video-diagnostic', { jobId: 'video-42', stage: 'capture', event, frame: 3 });
  }
  assert.deepEqual(calls.map(c => c.level), ['info', 'info', 'warn', 'warn', 'error']);
  assert.ok(calls.every(c => c.args[0].includes('[VideoExport]') && c.args.at(-2).includes('video-42')));
  assert.equal(new Set(calls.map(c => c.args[5])).size, 4);
});

test('the public preload omits account and official generation controls', () => {
  for (const dev of [false, true]) {
    const { bridge } = loadConsole(dev);
    for (const name of ['signIn', 'signOut', 'g1Settings', 'selectOfficialGeneration', 'confirmOfficialMedia']) {
      assert.equal(bridge[name], undefined, name);
    }
    assert.equal(typeof bridge.listFrames, 'function');
  }
});
