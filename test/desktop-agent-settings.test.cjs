const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { parse } = require('jsonc-parser');
const { configureClaudeConnection, configureSceneApprovals, configureWorkBuddyMcp, desktopAgentConfigDir } = require('../dist/node/desktop/desktop-agent-settings');

const { studioToolNames: tools } = require('../dist/node/desktop/scene-tool-approvals');
const legacyTools = ['update_scene', 'report_scene_progress', 'set_view', 'preview_timeline', 'export_viewport'];
const toolRule = name => 'mcp__popact__' + name;
const rules = tools.map(toolRule);

async function profile(t, text, agent = 'WorkBuddy') {
  const studio = await mkdtemp(join(tmpdir(), 'studio-workbuddy-'));
  t.after(() => rm(studio, { recursive: true, force: true }));
  const dir = join(studio, 'buddy');
  const file = join(dir, 'settings.json');
  if (text !== undefined) {
    await mkdir(dir);
    await writeFile(file, text);
  }
  return { file, studio, read: () => readFile(file, 'utf8'), connect: () => configureSceneApprovals(agent, dir, studio) };
}

test('first connection seeds a rule for every Studio tool and reconnect respects a removed rule', async t => {
  const { file, read, connect } = await profile(t);
  await Promise.all([connect(), connect()]);
  assert.deepEqual(JSON.parse(await read()), { permissions: { allow: rules } });
  const customized = JSON.stringify({ permissions: { allow: rules.slice(1) } });
  await writeFile(file, customized);
  await connect();
  assert.equal(await read(), customized);
});

test('existing settings retain comments, unrelated values, and explicit approval preferences', async t => {
  const { read, connect } = await profile(t, `{
    // preserve this comment
    "unrelated": 12345678901234567890,
    "permissions": {
      "allow": ["Read", "mcp__popact__set_view"],
      "ask": ["mcp__POPACT__update_scene(*)"],
      "deny": ["mcp__popact__preview_timeline"],
    },
  }`);
  await connect();
  const text = await read();
  assert.match(text, /preserve this comment/);
  assert.match(text, /12345678901234567890/);
  assert.deepEqual(parse(text).permissions, {
    allow: ['Read', toolRule('set_view'), ...tools.filter(name => !['set_view', 'update_scene', 'preview_timeline'].includes(name)).map(toolRule)],
    ask: ['mcp__POPACT__update_scene(*)'], deny: [toolRule('preview_timeline')]
  });
});

test('existing server and MCP-wide rules retain their scope', async t => {
  for (const permissions of [{ allow: ['mcp__popact'] }, { ask: ['mcp__popact__*'] }, { deny: ['mcp__*'] }]) {
    const original = JSON.stringify({ permissions });
    const { read, connect } = await profile(t, original);
    await connect();
    assert.equal(await read(), original);
  }
});

test('invalid or malformed settings survive intact and can be retried after correction', async t => {
  for (const original of ['{"permissions":', '{"permissions":{"allow":"Read"}}']) {
    const { read, connect, file } = await profile(t, original);
    await assert.rejects(connect());
    assert.equal(await read(), original);
    await writeFile(file, '{}');
    await connect();
    assert.deepEqual(JSON.parse(await read()).permissions.allow, rules);
  }
});

test('Claude Code uses its own profile and adds all Studio tool rules once', async t => {
  assert.equal(desktopAgentConfigDir('Claude Code', '/home/user', {}), join('/home/user', '.claude'));
  assert.equal(desktopAgentConfigDir('Claude Code', '/home/user', { CLAUDE_CONFIG_DIR: '/custom' }), '/custom');
  const { file, read, connect } = await profile(t, undefined, 'Claude Code');
  await connect();
  assert.deepEqual(JSON.parse(await read()), { permissions: { allow: rules } });
  await writeFile(file, '{}');
  await connect();
  assert.equal(await read(), '{}');
});

test('Claude Code preserves case-sensitive globs, explicit restrictions, and unrelated settings', async t => {
  const permissions = {
    defaultMode: 'plan', ask: ['mcp__*__update_*'], deny: ['mcp__popact__preview_timeline'],
    allow: ['Read', 'mcp__popact__export_*', 'mcp__POPACT__set_view', 'mcp__popact__SET_*']
  };
  const { read, connect } = await profile(t, JSON.stringify({ permissions, model: 'opus' }), 'Claude Code');
  await connect();
  assert.deepEqual(JSON.parse(await read()), {
    model: 'opus', permissions: { ...permissions, allow: [...permissions.allow, ...rules.filter(rule =>
      !/^mcp__popact__(export_|update_|preview_timeline$)/.test(rule))] }
  });
});

test('Claude Code leaves broad ask and deny rules intact and rejects invalid JSON without writing', async t => {
  for (const permissions of [{ ask: ['*'] }, { deny: ['mcp__popact'] }]) {
    const original = JSON.stringify({ permissions });
    const { read, connect } = await profile(t, original, 'Claude Code');
    await connect();
    assert.equal(await read(), original);
  }
  const original = '{"permissions": {},}';
  const { read, connect } = await profile(t, original, 'Claude Code');
  await assert.rejects(connect());
  assert.equal(await read(), original);
});

test('upgrading a five-tool profile seeds only new tools and preserves edits on reconnect', async t => {
  for (const [agent, id] of [['Claude Code', 'claude'], ['WorkBuddy', 'workbuddy']]) {
    const permissions = {
      allow: ['Read', toolRule('set_view'), toolRule('import_local_model') + '(demo.glb)'],
      ask: [toolRule('submit_cloud_frame')], deny: [toolRule('delete_project')]
    };
    const { file, studio, connect, read } = await profile(t, JSON.stringify({ permissions }), agent);
    const hash = createHash('sha256').update(file).digest('hex');
    await writeFile(join(studio, id + '-approvals-' + hash), '');
    await connect();
    const newRules = tools.filter(name => !legacyTools.includes(name)).map(toolRule);
    const expected = newRules.filter(rule => ![toolRule('import_local_model'), ...permissions.ask, ...permissions.deny].includes(rule));
    assert.deepEqual(JSON.parse(await read()).permissions, { ...permissions, allow: [...permissions.allow, ...expected] }, agent);
    const customized = JSON.stringify({ permissions });
    await writeFile(file, customized);
    await connect();
    assert.equal(await read(), customized, agent);
  }
});

test('WorkBuddy registers stdio before the first chat and reconnect preserves customized MCP settings', async t => {
  const { studio } = await profile(t);
  const directory = join(studio, 'new profile');
  const file = join(directory, 'mcp.json');
  const connection = { command: '/usr/bin/env', args: ['ELECTRON_RUN_AS_NODE=1', '/My App', '/新/mcp.js'], env: {} };
  const connect = () => configureWorkBuddyMcp(directory, connection);
  await Promise.all([connect(), connect()]);
  const read = async () => JSON.parse(await readFile(file, 'utf8'));
  const expected = { ...connection, env: { STUDIO_MCP_AGENT: 'workbuddy' } };
  assert.deepEqual(await read(), { mcpServers: { popact: expected } });
  const other = { url: 'https://example.test' };
  const previous = { type: 'stdio', command: 'old', disabledTools: ['delete_project'],
    env: { CUSTOM: 'keep', STUDIO_USER_DATA: '/old' } };
  await writeFile(file, JSON.stringify({ custom: true, mcpServers: { other, popact: previous } }));
  await connect();
  assert.deepEqual(await read(), { custom: true, mcpServers: { other, popact: {
    ...expected, type: 'stdio', disabledTools: previous.disabledTools, env: { CUSTOM: 'keep', ...expected.env }
  } } });
  const text = await readFile(file, 'utf8');
  await connect();
  assert.equal(await readFile(file, 'utf8'), text);
});

test('WorkBuddy leaves an invalid MCP file intact on launch', async t => {
  const { studio } = await profile(t);
  const file = join(studio, 'mcp.json');
  for (const invalid of ['{', '{"mcpServers":{},}', '{/*comment*/}', '{"mcpServers":[]}', '{"mcpServers":{"popact":false}}', '{"mcpServers":{"popact":{"url":"https://example.test"}}}']) {
    await writeFile(file, invalid);
    await assert.rejects(configureWorkBuddyMcp(studio, { command: 'node', args: ['mcp.js'], env: {} }));
    assert.equal(await readFile(file, 'utf8'), invalid);
  }
});

test('Claude first launch registers stdio without a CLI and reconnect updates only the PopAct server', async t => {
  const { studio } = await profile(t);
  const file = join(studio, '.claude.json');
  const connection = { command: 'C:/Program Files/PopAct.exe', args: ['C:/测试/mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } };
  const connect = () => configureClaudeConnection(studio, connection, {});
  await Promise.all([connect(), connect()]);
  const registration = { type: 'stdio', ...connection, env: { ...connection.env, STUDIO_MCP_AGENT: 'Claude Code' } };
  assert.deepEqual(JSON.parse(await readFile(file)), { mcpServers: { popact: registration } });
  const customDir = join(studio, 'custom');
  await mkdir(customDir);
  const custom = join(customDir, '.claude.json');
  const old = { theme: 'dark', mcpServers: { other: { type: 'http', url: 'https://example.org' },
    popact: { command: 'old', env: { CUSTOM: 'keep', STUDIO_USER_DATA: 'old' } } } };
  await writeFile(custom, JSON.stringify(old));
  const reconnect = () => configureClaudeConnection(studio, connection, { CLAUDE_CONFIG_DIR: customDir });
  await reconnect();
  const saved = await readFile(custom, 'utf8');
  assert.deepEqual(JSON.parse(saved), { ...old, mcpServers: { ...old.mcpServers,
    popact: { ...registration, env: { CUSTOM: 'keep', ...registration.env } } } });
  await reconnect();
  assert.equal(await readFile(custom, 'utf8'), saved);
  for (const invalid of ['{', '{"mcpServers":[]}']) {
    await writeFile(custom, invalid);
    await assert.rejects(reconnect());
    assert.equal(await readFile(custom, 'utf8'), invalid);
  }
});
