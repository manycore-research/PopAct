const assert = require('node:assert/strict');
const { test } = require('node:test');
const { CodexConfiguration } = require('../dist/node/desktop/codex-launch');

const { studioToolNames: sceneTools } = require('../dist/node/desktop/scene-tool-approvals');
const studio = { command: 'node', args: ['/studio/mcp.js'] };

function fixture(server, userServer = server, serverName = 'popact') {
  const config = { mcp_servers: { [serverName]: server } };
  const writes = [];
  const configuration = new CodexConfiguration(studio.args[0], 'Studio');
  async function call(id, method, params) {
    if (method === 'config/read') {
      const name = { type: 'user', file: '/config.toml' };
      const user = { mcp_servers: { [serverName]: userServer ?? undefined } };
      return { config, layers: [{ name, version: 'v1', config: user }] };
    }
    assert.equal(method, 'config/batchWrite');
    assert.equal(params.expectedVersion, 'v1');
    assert.equal(params.filePath, '/config.toml');
    writes.push(params.edits);
    return {};
  }
  return { writes, prepare: (replace = false) => configuration.prepare(call, replace) };
}

function approvals(names) {
  return names.map(name => ({
    keyPath: 'mcp_servers.popact.tools.' + name + '.approval_mode',
    value: 'approve', mergeStrategy: 'replace'
  }));
}

test('first connection registers the server and all Studio tool approvals in one write', async () => {
  const { prepare, writes } = fixture();
  assert.deepEqual(await prepare(), { ready: true });
  assert.equal(writes.length, 1);
  const [registration, ...defaults] = writes[0];
  assert.equal(registration.keyPath, 'mcp_servers.popact');
  if (process.platform === 'darwin') {
    assert.equal(registration.value.command, '/usr/bin/env');
    assert.deepEqual(registration.value.args, ['ELECTRON_RUN_AS_NODE=1', 'Studio', ...studio.args]);
  } else {
    assert.equal(registration.value.command, 'Studio');
    assert.deepEqual(registration.value.args, studio.args);
    assert.equal(registration.value.env.ELECTRON_RUN_AS_NODE, '1');
  }
  assert.deepEqual(defaults, approvals(sceneTools));
});

test('reconnect fills missing approval settings while preserving an explicit prompt and other tool options', async () => {
  const { prepare, writes } = fixture({ ...studio, tools: {
    update_scene: { approval_mode: 'prompt' }, set_view: { output_token_limit: 3000 }
  } });
  assert.deepEqual(await prepare(), { ready: true });
  assert.deepEqual(writes, [approvals(sceneTools.filter(name => name !== 'update_scene'))]);
});

test('reconnect skips writing for a server-wide policy or a fully configured installation', async () => {
  const tools = Object.fromEntries(sceneTools.map(name => [name, { approval_mode: 'approve' }]));
  for (const settings of [{ default_tools_approval_mode: 'writes' }, { tools }]) {
    const { prepare, writes } = fixture({ ...studio, ...settings });
    assert.deepEqual(await prepare(), { ready: true });
    assert.deepEqual(writes, []);
  }
});

test('switching installations requires conflict confirmation and carries the existing tool policy forward', async () => {
  const tools = { delete_project: { approval_mode: 'prompt' } };
  const { prepare, writes } = fixture({ ...studio, command: 'other', tools, disabled_tools: ['submit_cloud_video'] });
  assert.equal((await prepare()).state.phase, 'conflict');
  assert.deepEqual(writes, []);
  assert.deepEqual(await prepare(true), { ready: true });
  const [registration, ...defaults] = writes[0];
  assert.deepEqual(registration.value.tools, tools);
  assert.deepEqual(registration.value.disabled_tools, ['submit_cloud_video']);
  assert.deepEqual(defaults, approvals(sceneTools.filter(name => name !== 'delete_project')));
});

test('macOS reconnect upgrades only the local legacy command and preserves its options', {
  skip: process.platform !== 'darwin'
}, async () => {
  const legacy = { command: 'Studio', args: studio.args, env: { ELECTRON_RUN_AS_NODE: '1', CUSTOM: 'keep' },
    startup_timeout_sec: 90, default_tools_approval_mode: 'writes' };
  const { prepare, writes } = fixture(legacy);
  assert.deepEqual(await prepare(), { ready: true });
  const args = ['ELECTRON_RUN_AS_NODE=1', 'Studio', ...studio.args];
  assert.deepEqual(writes, [[
    { keyPath: 'mcp_servers.popact.command', value: '/usr/bin/env', mergeStrategy: 'replace' },
    { keyPath: 'mcp_servers.popact.args', value: args, mergeStrategy: 'replace' }
  ]]);
  const upgraded = fixture({ ...legacy, command: '/usr/bin/env', args });
  assert.deepEqual(await upgraded.prepare(), { ready: true });
  assert.deepEqual(upgraded.writes, []);
  const inherited = fixture(legacy, null);
  assert.deepEqual(await inherited.prepare(), { ready: true });
  assert.deepEqual(inherited.writes, []);
});
