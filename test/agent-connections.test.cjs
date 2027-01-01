const assert = require('node:assert/strict');
const { test } = require('node:test');
const { AgentConnections, agentDisplayName } = require('../dist/node/runtime/agent-connections');

test('connection badges follow real sessions, reconnect attempts and the last disconnect', () => {
  let now = 1000;
  const agents = new AgentConnections(() => now);
  assert.deepEqual(agents.list(), []);
  agents.connecting('Codex');
  assert.deepEqual(agents.list(), [{ name: 'Codex', state: 'connecting', connectedSessions: 0 }]);
  const codex = { name: 'Codex', sessionId: '1' };
  const otherChat = { ...codex, sessionId: '2' };
  const gemini = { name: 'Gemini', sessionId: '3' };
  agents.report({ ...codex, online: true });
  agents.report({ ...otherChat, online: true });
  agents.report({ ...gemini, online: true });
  agents.report({ ...codex, online: false });
  assert.deepEqual(agents.list(), [{ name: 'Codex', state: 'connected', connectedSessions: 1 }, { name: 'Gemini', state: 'connected', connectedSessions: 1 }]);
  now += 34_000;
  agents.report({ ...otherChat, online: true });
  now += 1_000;
  assert.deepEqual(agents.list(), [{ name: 'Codex', state: 'connected', connectedSessions: 1 }, { name: 'Gemini', state: 'disconnected', connectedSessions: 0 }]);
  agents.connecting('Gemini');
  assert.equal(agents.list()[1].state, 'connecting');
  agents.failed('Gemini');
  assert.equal(agents.list()[1].state, 'disconnected');
  now += 600_000;
  assert.deepEqual(agents.list(), [{ name: 'Codex', state: 'disconnected', connectedSessions: 0 }]);
  now += 35_000;
  assert.deepEqual(agents.list(), []);
});

test('opening a desktop app that is not installed does not leave a disconnected badge', () => {
  let now = 1000;
  const agents = new AgentConnections(() => now);
  agents.connecting('Claude Code');
  agents.cancel('Claude Code');
  assert.deepEqual(agents.list(), []);

  agents.report({ name: 'Codex', sessionId: '11111111-1111-4111-8111-111111111111', online: true });
  agents.report({ name: 'Codex', sessionId: '11111111-1111-4111-8111-111111111111', online: false });
  agents.connecting('Codex');
  agents.cancel('Codex');
  assert.deepEqual(agents.list(), [{ name: 'Codex', state: 'disconnected', connectedSessions: 0 }]);
  now += 600_000;
  assert.deepEqual(agents.list(), []);
});

test('client identity uses MCP metadata and an explicit host override', () => {
  assert.equal(agentDisplayName({ name: 'codex-mcp-client' }), 'Codex');
  assert.equal(agentDisplayName({ name: 'claude-code' }), 'Claude Code');
  assert.equal(agentDisplayName({ name: 'generic' }, 'workbuddy'), 'WorkBuddy');
  assert.equal(agentDisplayName({ name: 'agent-42', title: 'My Studio Agent' }), 'My Studio Agent');
});

test('connection updates publish immediately without broadcasting duplicate heartbeats', () => {
  const updates = [];
  const agents = new AgentConnections(() => 1, undefined, items => updates.push(items));
  const session = { name: 'Codex', sessionId: '1', online: true };
  agents.connecting('Codex');
  agents.report(session);
  agents.report(session);
  agents.report({ ...session, online: false });
  assert.deepEqual(updates.map(items => items[0].state), ['connecting', 'connected', 'disconnected']);
});
