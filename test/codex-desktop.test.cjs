const assert = require('node:assert/strict');
const { mkdir, mkdtemp, realpath, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { dirname, join, resolve } = require('node:path');
const { test } = require('node:test');
const { codexDesktop } = require('../dist/node/desktop/codex-desktop');
const { windowsNonStoreCodexExecutable } = require('../dist/node/desktop/windows-desktop');
const { CodexConfiguration, CodexLauncher, prepareCodexChat } = require('../dist/node/desktop/codex-launch');
const { withCodexServer } = require('../dist/node/desktop/codex-thread');

async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'Studio 安装 & Codex ')));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

async function unavailable() { throw new Error('no association'); }

test('Windows finds the Store CLI even when protocol lookup fails or returns the activation broker', async t => {
  const root = await fixture(t);
  const executable = join(root, 'WindowsApps', 'OpenAI.Codex_version', 'app', 'Codex.exe');
  const cli = join(dirname(executable), 'resources', 'codex.exe');
  await mkdir(dirname(cli), { recursive: true });
  await writeFile(cli, '');
  const options = { platform: 'win32', env: {}, findPackage: async () => executable };
  for (const handler of [unavailable, async () => join(root, 'System32', 'LaunchWinApp.exe')]) {
    assert.equal(await codexDesktop(handler, unavailable, options).cli(), cli);
  }
  const userCli = join(root, 'OpenAI', 'Codex', 'bin', 'codex.exe');
  await mkdir(dirname(userCli), { recursive: true });
  await writeFile(userCli, '');
  options.env.LOCALAPPDATA = root;
  assert.equal(await codexDesktop(unavailable, unavailable, options).cli(), userCli);
  options.env.CODEX_CLI_PATH = cli;
  assert.equal(await codexDesktop(unavailable, unavailable, options).cli(), cli);
  delete options.env.CODEX_CLI_PATH;
  await rm(userCli);
  const installerCli = join(root, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
  await mkdir(dirname(installerCli), { recursive: true });
  await writeFile(installerCli, '');
  assert.equal(await codexDesktop(unavailable, unavailable, options).cli(), installerCli);
});

test('a non-Store Codex install is the desktop executable that ships the bundled CLI', async t => {
  const root = await fixture(t);
  const exe = join(root, 'Programs', 'ChatGPT', 'ChatGPT.exe');
  const cli = join(root, 'Programs', 'ChatGPT', 'resources', 'codex.exe');
  await mkdir(dirname(cli), { recursive: true });
  await writeFile(exe, '');
  await writeFile(cli, '');
  assert.equal(await windowsNonStoreCodexExecutable(root), exe);
  const classic = await fixture(t);
  const classicExe = join(classic, 'Programs', 'ChatGPT', 'ChatGPT.exe');
  await mkdir(dirname(classicExe), { recursive: true });
  await writeFile(classicExe, '');
  assert.equal(await windowsNonStoreCodexExecutable(classic), undefined);
});

const noWindowsProtocol = {
  startTarget: async () => { throw new Error('no association'); },
  findAppId: async () => undefined,
  activate: async () => { throw new Error('no activation'); }
};

test('Windows delivers the original deep link through the protocol or the installed app on failure', async t => {
  const url = 'codex://threads/new?prompt=%E8%BF%9E%E6%8E%A5%20%26%20Studio';
  const launch = t.mock.fn(async () => {});
  const options = { platform: 'win32', findPackage: async () => 'installed app', launch, ...noWindowsProtocol };
  const opened = t.mock.fn(async () => {});
  await codexDesktop(unavailable, opened, options).open(url);
  assert.deepEqual(opened.mock.calls[0].arguments, [url]);
  assert.equal(launch.mock.callCount(), 0);
  await codexDesktop(unavailable, unavailable, options).open(url);
  assert.deepEqual(launch.mock.calls[0].arguments, ['installed app', url]);
  await assert.rejects(codexDesktop(unavailable, unavailable, { ...options, findPackage: unavailable }).open(url),
    /no association/);
});

test('only a missing Windows protocol handler and absent Store package prompt installation', async () => {
  const config = new CodexConfiguration('script', 'studio');
  const options = { platform: 'win32', env: {}, findPackage: async () => undefined, ...noWindowsProtocol };
  const missing = codexDesktop(async () => undefined, unavailable, options);
  const prepare = prepareCodexChat(config, '.', missing.cli, 'win32');
  const launcher = new CodexLauncher(prepare, () => assert.fail('must not open an unregistered URL'));
  assert.deepEqual(await launcher.start(), { phase: 'error', reason: 'notInstalled' });

  for (const [handler, findPackage] of [[unavailable, options.findPackage], [async () => undefined, unavailable]]) {
    const inconclusive = codexDesktop(handler, unavailable, { ...options, findPackage });
    assert.equal(await inconclusive.cli(), 'codex.exe', 'a failed lookup still allows the normal launch attempt');
  }
});

test('an installed app reports its launch error, and an unavailable protocol reports its own cause', async () => {
  const permissionError = async () => { throw new Error('Access denied (EACCES)'); };
  const desktop = codexDesktop(async () => 'registered', unavailable, {
    platform: 'win32', findPackage: async () => 'installed app', launch: permissionError, ...noWindowsProtocol
  });
  const prepare = async () => ({ ready: true, threadId: 'test-thread' });
  assert.deepEqual(await new CodexLauncher(prepare, desktop.open).start(),
    { phase: 'error', reason: 'desktop', detail: 'Access denied (EACCES)' });

  const rejected = async url => { throw new Error('No handler for ' + url); };
  const noPackage = codexDesktop(async () => 'registered', rejected, {
    platform: 'win32', findPackage: async () => undefined, ...noWindowsProtocol
  });
  assert.deepEqual(await new CodexLauncher(prepare, noPackage.open).start(),
    { phase: 'error', reason: 'desktop', detail: 'No handler for codex://…' });
});

test('a prepared Studio chat verifies its launch before starting a reference-image project', async () => {
  let link;
  const threadId = 'a6caea13-15d1-4471-b631-255813c31aad';
  const launcher = new CodexLauncher(async () => ({ ready: true, threadId }), async url => { link = new URL(url); });
  assert.deepEqual(await launcher.start(), { phase: 'waiting' });
  assert.equal(link.pathname, '/' + threadId);
  const prompt = link.searchParams.get('prompt');
  assert.ok(prompt.includes('launchId=' + threadId));
  assert.doesNotMatch(prompt, /复测宿主/);
  assert.match(prompt, /无需再问是否建模/);
  assert.match(prompt, /list_projects.*参考图.*create_project.*generating: true.*update_scene/s);
});

test('quick start replaces an old MCP endpoint before opening the prefilled draft on the first click', async () => {
  const scene = '为一款无线耳机制作 3D 产品展示，设计旋转镜头、材质与灯光。';
  const threadId = 'a6caea13-15d1-4471-b631-255813c31aad';
  const configuration = new CodexConfiguration('/current/mcp.js', 'Studio');
  const tools = { update_scene: { approval_mode: 'prompt' } };
  const config = { mcp_servers: { popact: { command: 'node', args: ['/old/mcp.js'], tools } } };
  const writes = [];
  async function call(_id, method, params) {
    if (method === 'config/read') {
      return { config, layers: [{ config, name: { type: 'user', file: '/config.toml' }, version: 'v1' }] };
    }
    assert.equal(method, 'config/batchWrite');
    assert.equal(params.expectedVersion, 'v1');
    writes.push(params.edits);
  }
  const links = [];
  const launcher = new CodexLauncher(async mode => {
    const prepared = await configuration.prepare(call, mode);
    return prepared.ready ? { ready: true, threadId } : prepared;
  }, async url => {
    assert.equal(writes.length, 1, 'The MCP endpoint must be written before the new chat opens.');
    links.push(new URL(url));
  });

  const draft = { prompt: 'Vérifiez list_projects avec launchId={launchId}.\n\n' + scene };
  assert.equal((await launcher.start(false, draft)).phase, 'waiting');
  assert.equal(links.length, 1);
  const [registration] = writes[0];
  assert.equal(registration.keyPath, 'mcp_servers.popact');
  assert.deepEqual(registration.value.args, configuration.connection.args);
  assert.deepEqual(registration.value.tools, tools);
  const prompt = links[0].searchParams.get('prompt');
  assert.equal(prompt, draft.prompt.replace('{launchId}', threadId));
  assert.doesNotMatch(prompt, /发送参考图即可开始/);
  assert.equal(launcher.confirm(threadId), true);
});

test('a second quick-start opens a new draft while the first still awaits its MCP check', async () => {
  const links = [];
  const threadIds = ['first-example', 'second-example'];
  const launcher = new CodexLauncher(
    async () => ({ ready: true, threadId: threadIds[links.length] }),
    async url => links.push(new URL(url))
  );

  assert.equal((await launcher.start(false, { prompt: 'First example' })).phase, 'waiting');
  assert.equal((await launcher.start(false, { prompt: 'Second example' })).phase, 'waiting');
  assert.deepEqual(links.map(link => link.pathname), ['/first-example', '/second-example']);
  assert.ok(links[1].searchParams.get('prompt').endsWith('Second example'));
  assert.equal(launcher.confirm('first-example'), true);
  assert.equal(launcher.status().phase, 'waiting');
  assert.equal(launcher.confirm('second-example'), true);
  assert.equal(launcher.status().phase, 'connected');
});

test('Windows opens a Store Codex app without executing its WindowsApps binary', async () => {
  const url = 'codex://threads/new?prompt=connect';
  const exe = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_1.0_x64__publisher\\app\\ChatGPT.exe';
  const started = [];
  const activated = [];
  await codexDesktop(unavailable, unavailable, {
    platform: 'win32', findPackage: async () => exe,
    launch: () => { throw new Error('must not spawn WindowsApps'); },
    startTarget: async target => {
      started.push(target);
      if (target.startsWith('codex:')) throw new Error('no association');
    },
    findAppId: async () => 'OpenAI.Codex_publisher!App',
    activate: async (appId, argument) => { activated.push([appId, argument]); }
  }).open(url);
  assert.deepEqual(started, [url]);
  assert.deepEqual(activated, [['OpenAI.Codex_publisher!App', url]]);
});

test('Windows opens the Start menu app when packaged activation cannot take the link', async () => {
  const url = 'codex://threads/new?prompt=connect';
  const started = [];
  await codexDesktop(unavailable, unavailable, {
    platform: 'win32', findPackage: async () => undefined,
    launch: () => { throw new Error('must not spawn'); },
    startTarget: async target => {
      started.push(target);
      if (target.startsWith('codex:')) throw new Error('no association');
    },
    findAppId: async () => 'OpenAI.Codex_publisher!App',
    activate: async () => { throw new Error('activation failed'); }
  }).open(url);
  assert.deepEqual(started, [url, 'shell:AppsFolder\\OpenAI.Codex_publisher!App']);
});

test('a ChatGPT-branded Codex Start menu entry counts as installed', async () => {
  const desktop = codexDesktop(async () => undefined, unavailable, {
    platform: 'win32', env: {}, findPackage: async () => undefined,
    findAppId: async () => 'OpenAI.Codex_2p2nqsd0c76g0!App'
  });
  assert.equal(await desktop.cli(), 'codex.exe');
});

test('Windows without a CLI opens a setup chat with the installation parameters and verifies its launch ID', async t => {
  const root = await fixture(t);
  const config = new CodexConfiguration(join(root, 'mcp.js'), join(root, 'Studio.exe'), root, 'win32');
  assert.deepEqual(config.connection, {
    command: join(root, 'Studio.exe'), args: [join(root, 'mcp.js')], env: { ELECTRON_RUN_AS_NODE: '1', STUDIO_USER_DATA: root }
  });
  const prepare = prepareCodexChat(config, root, async () => join(root, 'missing.exe'), 'win32');
  let link;
  const launcher = new CodexLauncher(prepare, async url => { link = new URL(url); });
  assert.deepEqual(await launcher.start(), { phase: 'waiting' });
  assert.equal(link.pathname, '/new');
  const prompt = link.searchParams.get('prompt');
  assert.ok(prompt.includes(JSON.stringify({ popact: config.connection })));
  assert.match(prompt, /参考图.*create_project.*generating: true.*update_scene/s);
  const id = /launchId=([\da-f-]+)/.exec(prompt)[1];
  assert.equal(launcher.confirm('some other chat'), false);
  assert.equal(launcher.confirm(id), true);
  assert.deepEqual(launcher.status(), { phase: 'connected' });
});

test('a second Codex app-server immediately resumes the Studio chat and reads its projects through MCP', {
  skip: !process.env.STUDIO_TEST_CODEX_CLI && 'Set STUDIO_TEST_CODEX_CLI to a native Codex CLI to run the integration'
}, async t => {
  const { Workspace } = require('../dist/node/runtime/workspace');
  const { startStudioServer } = require('../dist/node/runtime/server');
  const root = resolve(__dirname, '..');
  const profile = await fixture(t);
  const cli = process.env.STUDIO_TEST_CODEX_CLI;
  const env = process.env.CODEX_HOME;
  process.env.CODEX_HOME = join(profile, 'codex');
  t.after(() => {
    if (env === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = env;
  });
  await mkdir(process.env.CODEX_HOME);
  const ws = new Workspace(join(profile, 'projects'), undefined, () => {});
  await ws.init();
  const project = await ws.create('MCP 回连');
  const config = new CodexConfiguration(join(root, 'dist/node/mcp/main.js'), require('electron'), profile);
  const directory = join(profile, 'codex-workspace');
  let link;
  const launcher = new CodexLauncher(prepareCodexChat(config, directory, async () => cli), async url => { link = new URL(url); });
  const focus = t.mock.fn();
  const runtime = await startStudioServer(ws, focus, () => ({ workspaceRoot: root, layoutRestored: true }),
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, id => launcher.confirm(id));
  t.after(() => runtime.close());
  await writeFile(join(profile, 'runtime-session.json'), JSON.stringify({ port: runtime.port, token: runtime.token, workspaceRoot: root }));
  assert.deepEqual(await launcher.start(), { phase: 'waiting' });
  const id = link.pathname.slice(1);
  assert.ok(link.searchParams.get('prompt').includes('launchId=' + id));
  await withCodexServer(cli, async call => {
    await call(2, 'thread/resume', { threadId: id, cwd: directory });
    const opened = await call(3, 'mcpServer/tool/call', { threadId: id, server: 'popact', tool: 'open_popact', arguments: {} });
    assert.ok(!opened.isError, opened.content[0].text);
    assert.equal(focus.mock.calls.at(-1).arguments[0].route, '/v1/focus');
    const response = await call(4, 'mcpServer/tool/call', {
      threadId: id, server: 'popact', tool: 'list_projects', arguments: { launchId: id }
    });
    assert.ok(!response.isError, response.content[0].text);
    assert.deepEqual(JSON.parse(response.content[0].text).map(item => item.projectId), [project.projectId]);
    assert.deepEqual(launcher.status(), { phase: 'connected' });
  }, directory);
});
