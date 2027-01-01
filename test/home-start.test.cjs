const assert = require('node:assert/strict');
const { mkdtemp, readdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { agentStatus } = require('../dist/node/shared/home-agents');
const { CodexConfiguration } = require('../dist/node/desktop/codex-launch');
const { configureClaudeConnection, configureWorkBuddyMcp, desktopAgentConfigDir, registeredAgent } =
  require('../dist/node/desktop/desktop-agent-settings');

test('home distinguishes local configuration, trust and live connections', () => {
  assert.equal(agentStatus('Codex', undefined), 'checking');
  assert.equal(agentStatus('Claude Code', 'configured'), 'configured');
  assert.equal(agentStatus('WorkBuddy', 'configured'), 'authorize');
  assert.equal(agentStatus('WorkBuddy', 'configured', { state: 'connected' }), 'online');
  assert.equal(agentStatus('Codex', 'configured', { state: 'connecting' }), 'connecting');
  assert.equal(agentStatus('Codex', 'unknown', { state: 'connected' }), 'online');
});

test('Codex discovery only reads config and requires a usable list_projects registration', async () => {
  const config = new CodexConfiguration('/app/mcp.js', 'Studio');
  const registered = overrides => config.registered(async (_, method) => {
    assert.equal(method, 'config/read');
    const popact = { command: 'node', args: ['/app/mcp.js'], ...overrides };
    return { config: { mcp_servers: { popact } }, layers: [] };
  });
  assert.equal(await registered({}), true);
  assert.equal(await registered({ enabled: false }), false);
  assert.equal(await registered({ disabled_tools: ['list_projects'] }), false);
  assert.equal(await registered({ args: ['/different/mcp.js'] }), false);
});

test('home discovery leaves absent configs alone and distinguishes PopAct profiles', async t => {
  const home = await mkdtemp(join(tmpdir(), 'popact-home-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const { connection } = new CodexConfiguration('/app/mcp.js', 'Studio', 'dev');
  const agents = ['Claude Code', 'WorkBuddy'];
  for (const agent of agents) assert.equal(await registeredAgent(agent, home, connection, {}), false);
  assert.deepEqual(await readdir(home), []);
  await configureClaudeConnection(home, connection, {});
  await configureWorkBuddyMcp(desktopAgentConfigDir('WorkBuddy', home, {}), connection);
  for (const agent of agents) {
    assert.equal(await registeredAgent(agent, home, connection, {}), true);
    const other = { ...connection, env: { ...connection.env, STUDIO_USER_DATA: 'other' } };
    assert.equal(await registeredAgent(agent, home, other, {}), false);
  }
});

const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const renderer = join(__dirname, '../src/renderer');

test('a slow Codex probe does not block other home agents or override newer results', async () => {
  const source = readFileSync(join(renderer, 'agents/home-agents.tsx'), 'utf8');
  const hooks = {};
  const requests = [];
  const browser = Object.assign(new EventTarget(), { clearTimeout, studio: {
    getHomeAgentSetup: name => new Promise(resolve => requests.push({ name, resolve })),
    getCodexLaunch: async () => ({ phase: 'idle' })
  } });
  let setup;
  const cleanups = [];
  const react = {
    useState(initial) {
      if (initial && !initial.phase) {
        setup = initial;
        return [setup, update => { setup = update(setup); }];
      }
      return [initial, () => {}];
    },
    useCallback: callback => callback,
    useRef: current => ({ current }),
    useEffect: effect => cleanups.push(effect())
  };
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, {
    exports: hooks, window: browser,
    require: name => ({
      react, '../../shared/home-agents': require('../dist/node/shared/home-agents'),
      '../i18n/language': { useLanguage: () => ({ t: key => key }) },
      './use-agent-connections': { useAgentConnections: () => [] }
    })[name] ?? {}
  });
  hooks.useHomeAgents();
  const tick = () => new Promise(resolve => setImmediate(resolve));
  requests.find(item => item.name === 'Claude Code').resolve('configured');
  await tick();
  assert.equal(setup['Claude Code'], 'configured');
  assert.equal(setup.Codex, undefined);
  browser.dispatchEvent(new Event('focus'));
  const [old, current] = requests.filter(item => item.name === 'Codex');
  current.resolve('configured');
  await tick();
  old.resolve('missing');
  await tick();
  assert.equal(setup.Codex, 'configured');
  cleanups.forEach(cleanup => cleanup());
});
