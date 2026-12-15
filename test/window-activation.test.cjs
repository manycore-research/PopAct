const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFile } = require('node:fs/promises');
const { createRequire } = require('node:module');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { AgentConnections } = require('../dist/node/runtime/agent-connections');
const { startStudioServer } = require('../dist/node/runtime/server');
const { launchDetails, nodeMode } = require('../dist/node/runtime/window-activation');

test('a desktop-mode MCP launch exits before taking the lock or notifying an existing window', async t => {
  const main = require.resolve('../dist/node/desktop/main');
  const fromMain = createRequire(main);
  const script = await readFile(main, 'utf8');
  for (const mcp of [true, false]) {
    const argv = mcp ? ['Studio', '/PopAct/dist/node/mcp/main.js'] : ['Studio', '--studio-home'];
    const app = { requestSingleInstanceLock: t.mock.fn(() => false),
      exit: t.mock.fn(), quit: t.mock.fn() };
    runInNewContext(script, { exports: {}, process: { argv, env: {} }, console: { error() {} },
      require(id) {
        if (id === 'electron') return { app, protocol: { registerSchemesAsPrivileged() {} } };
        if (id === '../runtime/window-activation') return { ...fromMain(id), launchDetails: () => launchDetails(argv) };
        return fromMain(id);
      }
    });
    assert.equal(app.requestSingleInstanceLock.mock.callCount(), mcp ? 0 : 1);
    assert.deepEqual(app.exit.mock.calls.map(call => call.arguments[0]), mcp ? [1] : []);
    assert.equal(app.quit.mock.callCount(), mcp ? 0 : 1);
  }
});

test('heartbeats report a connection once and invalid metadata cannot block or misattribute focus', async t => {
  const raised = t.mock.fn();
  const connected = t.mock.fn();
  const agents = new AgentConnections(Date.now, connected);
  const runtime = await startStudioServer({}, raised, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, agents);
  t.after(() => runtime.close());
  const connection = { sessionId: randomUUID(), agent: 'Codex', process: launchDetails() };
  const header = source => encodeURIComponent(JSON.stringify(source));
  async function post(path, body, metadata) {
    const headers = { Authorization: 'Bearer ' + runtime.token, 'Content-Type': 'application/json' };
    if (metadata !== undefined) headers['x-studio-window-caller'] = metadata;
    const response = await fetch('http://127.0.0.1:' + runtime.port + path, { method: 'POST', headers, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
  }
  for (const online of [true, true, false]) {
    await post('/v1/agents/presence', { sessionId: connection.sessionId, name: 'Codex', online }, header(connection));
  }
  assert.equal(connected.mock.callCount(), 1);
  assert.deepEqual(connected.mock.calls[0].arguments, [connection]);
  assert.equal(raised.mock.callCount(), 0);
  for (const metadata of [undefined, '%', header({ ...connection, tool: 'set_view' })]) {
    await post('/v1/focus', {}, metadata);
    assert.deepEqual(raised.mock.calls.at(-1).arguments, [{ route: '/v1/focus', caller: null }]);
  }
});
