const assert = require('node:assert/strict');
const { test } = require('node:test');
const { desktopAgentLaunchUrl, launchDesktopAgent } = require('../dist/node/desktop/desktop-agent-launch');

const connection = {
  command: '/usr/bin/env',
  args: ['ELECTRON_RUN_AS_NODE=1', '/Applications/Studio & Test/Studio', '/Studio #1/mcp.js'],
  env: { STUDIO_USER_DATA: '/项目/a+b' }
};

for (const [agent, route, key] of [
  ['Claude Code', 'claude://code/new', 'q'],
  ['WorkBuddy', 'workbuddy://task', 'prompt']
]) {
  test(agent + ' home launch carries the connection check and the image workflow in its native draft', () => {
    const url = new URL(desktopAgentLaunchUrl(agent, connection));
    assert.equal(url.protocol + '//' + url.host + url.pathname, route);
    if (agent === 'WorkBuddy') assert.equal(url.searchParams.get('action'), 'start');
    const prompt = url.searchParams.get(key);
    assert.doesNotMatch(prompt, /Register|STUDIO_USER_DATA/);
    assert.doesNotMatch(prompt, /复测宿主/);
    assert.match(prompt, /without asking/);
    assert.match(prompt, /list_projects.*reference image.*create_project.*generating: true.*update_scene/s);
  });

  test(agent + ' home example uses the selected instruction after MCP verification', () => {
    const scene = '搭建一个未来城市的街道场景，并按镜头整理可编辑资产。';
    const draft = { prompt: '先调用 list_projects 验证连接，再执行以下指令。\n\n' + scene };
    const url = new URL(desktopAgentLaunchUrl(agent, connection, draft));
    assert.equal(url.searchParams.get(key), draft.prompt);
  });

  test(agent + ' project reconnect carries the current project instruction', () => {
    const projectPrompt = 'Call get_active_scene with {"projectId":"project-123"}.';
    const url = new URL(desktopAgentLaunchUrl(agent, undefined, projectPrompt));
    const prompt = url.searchParams.get(key);
    assert.ok(prompt.includes(projectPrompt));
    assert.doesNotMatch(prompt, /open_popact|create_project/);
  });
}

test('project reconnect checks the configured MCP server without starting the new project workflow', () => {
  const claude = new URL(desktopAgentLaunchUrl('Claude Code'));
  assert.equal(claude.protocol + '//' + claude.host + claude.pathname, 'claude://code/new');
  assert.match(claude.searchParams.get('q'), /popact MCP server.*open_popact and list_projects/);
  assert.doesNotMatch(claude.searchParams.get('q'), /create_project/);
  const url = new URL(desktopAgentLaunchUrl('WorkBuddy'));
  assert.equal(url.host, 'task');
  assert.equal(url.searchParams.get('action'), 'start');
  const prompt = url.searchParams.get('prompt');
  assert.match(prompt, /ToolSearch.*workbuddy_request_mcp_connection.*with \{"servers":\["popact"\]\}/);
  assert.match(prompt, /connected result.*retry list_projects/);
  assert.doesNotMatch(prompt, /create_project/);
});

test('Windows opens the prepared Claude Code task when the protocol association is broken', async () => {
  const url = desktopAgentLaunchUrl('Claude Code', connection, 'run the bound retest');
  assert.match(new URL(url).searchParams.get('q'), /run the bound retest/);
  const launched = [];
  const options = {
    platform: 'win32', findExecutable: async () => 'Claude.exe',
    launch: async (...args) => launched.push(args)
  };
  const unavailable = async () => { throw new Error('association missing'); };
  await launchDesktopAgent('Claude Code', url, unavailable, options);
  assert.deepEqual(launched, [['Claude.exe', url]]);
  await launchDesktopAgent('Claude Code', url, async link => assert.equal(link, url), {
    ...options, findExecutable: () => assert.fail('unexpected executable lookup')
  });
  await assert.rejects(launchDesktopAgent('Claude Code', url, unavailable, {
    ...options, findExecutable: async () => undefined
  }), /association missing/);
});

test('Windows starts installed WorkBuddy directly for both authorization and prepared chats', async () => {
  const authorization = 'workbuddy://connectors?keyword=popact';
  const task = desktopAgentLaunchUrl('WorkBuddy', connection, 'run the bound retest');
  assert.match(new URL(task).searchParams.get('prompt'), /run the bound retest/);
  const executable = 'C:\\Program Files\\WorkBuddy\\WorkBuddy.exe';
  const launched = [];
  for (const url of [authorization, task]) {
    await launchDesktopAgent('WorkBuddy', url, () => assert.fail('unexpected protocol launch'), {
      platform: 'win32', findExecutable: async () => executable,
      launch: async (...args) => launched.push(args)
    });
  }
  assert.deepEqual(launched, [[executable, authorization], [executable, task]]);
});

test('Windows uses the WorkBuddy protocol when direct launch is unavailable', async () => {
  const url = 'workbuddy://connectors?keyword=popact';
  const findExecutable = async () => 'WorkBuddy.exe';
  const launch = async () => { throw new Error('could not start executable'); };
  const opened = [];
  const openExternal = async link => opened.push(link);
  await launchDesktopAgent('WorkBuddy', url, openExternal, {
    platform: 'win32', findExecutable: async () => undefined,
    launch: () => assert.fail('unexpected executable launch')
  });
  await launchDesktopAgent('WorkBuddy', url, openExternal, { platform: 'win32', findExecutable, launch });
  assert.deepEqual(opened, [url, url]);
});
