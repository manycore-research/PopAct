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

function loginRequests() {
  const loginPath = require.resolve('../dist/node/desktop/luxreal-login');
  const localRequire = require('node:module').createRequire(loginPath);
  const calls = [];
  const webSession = {
    setPermissionRequestHandler() {},
    setPermissionCheckHandler() {},
    async fetch(url, init) { calls.push({ url, init }); return new Response(); }
  };
  const api = {};
  runInNewContext(readFileSync(loginPath, 'utf8'), {
    exports: api, AbortSignal, Headers, URL, require: name => name === 'electron'
      ? { session: { fromPartition: () => webSession } } : localRequire(name)
  });
  const site = { key: 'production', region: 'cn', origin: 'https://studio.invalid' };
  const login = api.createLuxRealLogin({}, '', site, async () => {});
  return { calls, site, login };
}

test('OUS upload tickets use the signed-in site and expected account', async () => {
  const { calls, site, login } = loginRequests();
  await login.requestUploadToken();
  assert.equal(calls[0].url, site.origin + '/ous/api/token/generate');
  assert.deepEqual({ ...calls[0].init.headers }, { 'Content-Type': 'application/json' });
  await login.requestUploadToken('alice');
  assert.equal(calls[1].init.headers['X-Studio-Expected-User'], 'alice');
});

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

test('video 404 shows the trace ID in the copyable Console summary and the structured entry in release', () => {
  const { emit, calls } = loadConsole(false);
  const entry = { jobId: 'local-job', stage: 'cloud-submit', event: 'failed', httpStatus: 404,
    traceId: 'server-trace', serverRequestId: 'gateway-id' };
  emit('video-diagnostic', entry);
  assert.equal(calls[0].level, 'error');
  assert.match(calls[0].args.at(-2), /traceId=server-trace · serverRequestId=gateway-id/);
  assert.equal(calls[0].args.at(-1), entry);
  emit('video-diagnostic', { ...entry, traceId: undefined });
  assert.match(calls[1].args.at(-2), /traceId unavailable · serverRequestId=gateway-id/);
});
