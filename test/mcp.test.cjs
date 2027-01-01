const { legacyIsland, speakerProject } = require('./fixtures/project-inputs.cjs');
const assert = require('node:assert/strict');
const { copyFile, mkdtemp, mkdir, readFile, rename, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { SkillRegistry } = require('../dist/node/runtime/skills');
const { studioToolNames } = require('../dist/node/desktop/scene-tool-approvals');
const { AgentConnections } = require('../dist/node/runtime/agent-connections');
const { Workspace } = require('../dist/node/runtime/workspace');
const { startStudioServer } = require('../dist/node/runtime/server');
const { CodexConfiguration } = require('../dist/node/desktop/codex-launch');
const { configureClaudeConnection, configureWorkBuddyMcp, desktopAgentConfigDir } = require('../dist/node/desktop/desktop-agent-settings');

for (const agent of ['Claude Code', 'WorkBuddy']) {
  test('a first ' + agent + ' connection can focus Studio and list projects using its saved stdio registration', async t => {
    const home = await mkdtemp(join(tmpdir(), 'studio agent '));
    t.after(() => rm(home, { recursive: true, force: true }));
    const workspace = new Workspace(join(home, 'projects'), undefined, () => {});
    await workspace.init();
    const root = resolve(__dirname, '..');
    const focus = t.mock.fn();
    const runtime = await startStudioServer(workspace, focus, () => ({ workspaceRoot: root, layoutRestored: true }));
    t.after(() => runtime.close());
    await writeFile(join(home, 'runtime-session.json'), JSON.stringify({ port: runtime.port, token: runtime.token, workspaceRoot: root }));

    const configuration = new CodexConfiguration(join(root, 'dist/node/mcp/main.js'), process.execPath, home);
    let configFile;
    if (agent === 'WorkBuddy') {
      const configDir = desktopAgentConfigDir(agent, home, {});
      await configureWorkBuddyMcp(configDir, configuration.connection);
      configFile = join(configDir, 'mcp.json');
    } else {
      await configureClaudeConnection(home, configuration.connection, {});
      configFile = join(home, '.claude.json');
    }
    const { mcpServers } = JSON.parse(await readFile(configFile, 'utf8'));
    const client = new Client({ name: 'desktop-client', version: '1' });
    await client.connect(new StdioClientTransport(mcpServers.popact));
    t.after(() => client.close());
    const opened = await client.callTool({ name: 'open_popact', arguments: {} });
    assert.ok(!opened.isError, opened.content[0].text);
    assert.equal(focus.mock.calls[0].arguments[0].caller.agent, agent);
    const projects = await client.callTool({ name: 'list_projects', arguments: {} });
    assert.ok(!projects.isError, projects.content[0].text);
    assert.ok(Array.isArray(JSON.parse(projects.content[0].text)));
  });
}

test('open_project binds the originating agent per project for Codex drafts and WorkBuddy copies', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'studio-codex-chat-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const directory = join(profile, 'projects');
  const workspace = new Workspace(directory, undefined, () => {});
  await workspace.init();
  const first = await workspace.create('First');
  const second = await workspace.create('Second');
  const workspaceRoot = resolve(__dirname, '..');
  const agents = new AgentConnections();
  const raised = t.mock.fn();
  const runtime = await startStudioServer(workspace, raised, () => ({ workspaceRoot }),
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, agents);
  t.after(() => runtime.close());
  await writeFile(join(profile, 'runtime-session.json'), JSON.stringify({ port: runtime.port, token: runtime.token, workspaceRoot }));
  async function connect(name, env = {}) {
    const client = new Client({ name, version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath,
      args: [join(workspaceRoot, 'dist/node/mcp/main.js')], env: { STUDIO_USER_DATA: profile, ...env } }));
    t.after(() => client.close());
    return client;
  }
  const codex = await connect('codex-mcp-client');
  const other = await connect('studio-test');
  const buddy = await connect('WorkBuddy');
  async function open(client, projectId, threadId) {
    const response = await client.callTool({ name: 'open_project', arguments: { projectId }, _meta: { threadId } });
    assert.ok(!response.isError, response.content[0].text);
  }
  const a = '019f0042-0000-7000-8000-000000000001';
  const b = '019f0042-0000-7000-8000-000000000002';
  const prompt = ' 调整灯光 & 镜头 + 5%\n#2 🎬 ';
  function checkDraft(ws, id, threadId) {
    const link = new URL(ws.codexDraftUrl(id, prompt));
    assert.equal(link.protocol, 'codex:');
    assert.equal(link.host, 'threads');
    assert.equal(link.pathname, '/' + threadId);
    assert.deepEqual([...link.searchParams], [['prompt', prompt]]);
    assert.equal(link.hash, '');
  }
  await open(other, first.projectId, b);
  assert.throws(() => workspace.codexDraftUrl(first.projectId, prompt), /linked project/);
  await open(codex, first.projectId, a);
  assert.equal(raised.mock.callCount(), 0, 'Opening a linked project leaves PopAct in the background');
  checkDraft(workspace, first.projectId, a);
  assert.equal((await workspace.active()).hasCodexChat, true);
  await open(codex, first.projectId, '../new');
  assert.throws(() => workspace.codexDraftUrl(first.projectId, prompt), /linked project/);
  await open(buddy, first.projectId);
  assert.equal((await workspace.active()).agent, 'WorkBuddy');
  assert.deepEqual(workspace.prepareAgentDraft(first.projectId, 'WorkBuddy', prompt), { agent: 'WorkBuddy', text: prompt });
  assert.throws(() => workspace.codexDraftUrl(first.projectId, prompt), /linked project/);
  await workspace.close();
  assert.equal((await workspace.open(first.projectId)).agent, 'WorkBuddy', 'manual reopen keeps WorkBuddy');
  const genericWorkBuddy = await connect('generic-mcp-client', { STUDIO_MCP_AGENT: 'workbuddy' });
  await open(genericWorkBuddy, first.projectId);
  assert.equal((await workspace.active()).agent, 'WorkBuddy');
  assert.deepEqual(agents.list().map(agent => agent.name).sort(), ['Codex', 'WorkBuddy', 'studio-test'],
    'two WorkBuddy sessions share one badge, and an unlinked client appears by its reported name');
  async function disconnect(client, remaining) {
    const closed = new Promise(resolve => { client.onclose = resolve; });
    const response = await client.callTool({ name: 'disconnect_popact', arguments: {} });
    const receipt = JSON.parse(response.content[0].text);
    assert.equal(receipt.workbenchConfirmed, true);
    const snapshot = await fetch('http://127.0.0.1:' + runtime.port + '/v1/agents', {
      headers: { Authorization: 'Bearer ' + runtime.token }
    }).then(res => res.json());
    assert.deepEqual(receipt.agentConnections, snapshot);
    assert.equal(snapshot.find(agent => agent.name === 'WorkBuddy').connectedSessions, remaining);
    await closed;
    await assert.rejects(client.callTool({ name: 'list_projects', arguments: {} }), /not connected|closed/i);
  }
  await disconnect(buddy, 1);
  assert.equal(agents.list().find(agent => agent.name === 'WorkBuddy').state, 'connected');
  await disconnect(genericWorkBuddy, 0);
  assert.equal(agents.list().find(agent => agent.name === 'WorkBuddy').state, 'disconnected');
  await open(other, first.projectId, b);
  assert.equal((await workspace.active()).agent, undefined, 'another client must not reuse an earlier agent');
  await open(codex, first.projectId, a);
  checkDraft(workspace, first.projectId, a);
  await workspace.close();
  await open(codex, second.projectId, b);
  checkDraft(workspace, second.projectId, b);
  assert.throws(() => workspace.codexDraftUrl(first.projectId, prompt), /linked project/);
  await workspace.open(first.projectId);
  checkDraft(workspace, first.projectId, a);
  assert.throws(() => workspace.codexDraftUrl(first.projectId, ' \n'), /Enter text/);
  await open(codex, first.projectId, b);
  const restarted = new Workspace(directory, undefined, () => {});
  await restarted.init();
  assert.equal((await restarted.open(first.projectId)).revision, first.revision);
  checkDraft(restarted, first.projectId, b);
  const legacyFile = join(directory, '.codex-chats', createHash('sha256').update(second.projectId).digest('hex'));
  await writeFile(legacyFile, a);
  await restarted.open(second.projectId);
  checkDraft(restarted, second.projectId, a);
  await restarted.deleteProject(first.projectId);
  assert.throws(() => restarted.codexDraftUrl(first.projectId, prompt), /linked project/);
});

test('MCP and desktop share navigation, revision checks and durable atomic edits', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'studio-mcp-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const directory = join(profile, 'projects');
  const example = join(profile, 'original-speaker.json');
  const original = JSON.stringify(speakerProject());
  await writeFile(example, original);
  await mkdir(directory);
  await copyFile(example, join(directory, 'speaker.json'));
  await writeFile(join(directory, 'legacy-island.json'), JSON.stringify(legacyIsland()));
  const events = [];
  const workspace = new Workspace(directory, undefined, scene => events.push(scene));
  await workspace.init();
  const second = await workspace.create('Second');
  const showWindow = t.mock.fn();
  const workspaceRoot = resolve(__dirname, '..');
  const skills = await SkillRegistry.open(join(profile, 'skills'));
  const openedPages = [];
  const { TimelineVideoExporter } = require('../dist/node/desktop/timeline-video');
  const captured = Promise.withResolvers();
  const release = Promise.withResolvers();
  const settled = Promise.withResolvers();
  const movies = new TimelineVideoExporter(join(profile, 'exports'), () => workspace.active(), async (id, revision, frame) => {
    captured.resolve(frame.view);
    await release.promise;
    throw new Error('Capture stopped');
  }, job => { if (job.state !== 'rendering') settled.resolve(job); });

  const generation = {
    listAssets: async () => [{ localAssetId: 'local-lamp', name: 'Lamp', type: 'glb' }],
    listApis: async () => [{ profileId: 'personal', model: 'configured-model' }],
    quote: t.mock.fn(async () => ({ quoteId: 'quote-1', amount: 8 })),
    start: t.mock.fn(async (_source, _options, readSkill) => ({ status: 'submitted', preference: (await readSkill())?.prefer })),
    generate: t.mock.fn(async () => ({ taskId: 'task-1' })),
    get: async () => ({ taskId: 'task-1', requestId: 'intent-1', localState: 'STORED', localAssetId: 'local-lamp' }),
    retryDownload: t.mock.fn(async ({ taskId }) => ({ taskId, localState: 'RETRY' }))
  };
  const { DesktopModelLibrary } = require('../dist/node/desktop/model-library');
  const imported = new Map();
  const library = new DesktopModelLibrary({ webContents: { send(_event, key, request) {
    assert.equal(request.kind, 'import');
    imported.set(request.id, request.bytes);
    library.complete(key, true);
  } } });
  const runtime = await startStudioServer(workspace, showWindow, () => ({ workspaceRoot, homeVisible: true }), undefined, skills,
    async page => { openedPages.push(page); }, movies, join(profile, 'exports'), () => ({ generation }), undefined, path => library.importFile(path));
  t.after(() => runtime.close());
  const sessionFile = join(profile, 'runtime-session.json');
  const session = { port: runtime.port, token: runtime.token, workspaceRoot };
  await writeFile(sessionFile, JSON.stringify(session));
  const client = new Client({ name: 'studio-test', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve(__dirname, '../dist/node/mcp/main.js')],
    env: { STUDIO_USER_DATA: profile }
  }));
  t.after(() => client.close());
  async function call(name, args = {}) {
    const res = await client.callTool({ name, arguments: args });
    if (res.isError) throw new Error(res.content[0].text);
    return JSON.parse(res.content[0].text);
  }
  const catalog = await client.listTools();
  const activeSceneTool = catalog.tools.find(tool => tool.name === 'get_active_scene');
  assert.equal(activeSceneTool?.annotations?.readOnlyHint, true, 'get_active_scene should advertise read-only access');
  function checkItems(schema, path) {
    if (!schema || typeof schema !== 'object') return;
    if ('items' in schema) {
      assert.ok(schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items),
        path + '.items must be a single schema for Antigravity');
    }
    for (const [key, value] of Object.entries(schema)) checkItems(value, path + '.' + key);
  }
  for (const tool of catalog.tools) checkItems(tool.inputSchema, tool.name);
  const tools = catalog.tools.map(tool => tool.name).sort();
  assert.deepEqual(tools, [...studioToolNames].sort(), 'PopAct defaults must cover every registered MCP tool');
  assert.ok(!tools.includes('submit_media_generation'), 'Public MCP must omit the commercial quote submission tool');
  for (const provider of ['luxreal', 'lux3d']) {
    await assert.rejects(call('quote_3d_generation', { mode: 'text', prompt: 'lamp', target: { provider } }));
  }
  await assert.rejects(call('start_media_generation', { requestId: require('node:crypto').randomUUID(),
    provider: 'LuxReal', kind: 'image', prompt: 'lamp' }));
  assert.equal(generation.quote.mock.callCount(), 0, 'Retired providers must fail before dispatch');
  assert.match(client.getInstructions(), /get_blender_modeling_workflow/);
  assert.ok((await call('get_blender_modeling_workflow')).operations.includes('arch_wall'));
  const archCall = { source: 'profile_mesh.py:arch_wall', operation: 'arch_wall', color: '#ccaabb',
    parameters: { width: 2.9, height: 3.4, depth: 0.24, span: 2.5, spring: 1.65, rise: 1.05 },
    instances: [{ name: 'wall', position: [0, 0, 0] }] };
  const mapping = await call('map_blender_model', archCall);
  assert.equal(mapping.status, 'mapped');
  assert.equal(mapping.addModels[0].parts[0].geometry.kind, 'loft');
  assert.equal((await call('map_blender_model', { ...archCall, operation: 'array_axis' })).status, 'unmapped');
  assert.equal((await call('list_3d_generation_apis'))[0].profileId, 'personal');
  assert.equal((await call('list_local_models'))[0].localAssetId, 'local-lamp');
  await assert.rejects(call('quote_3d_generation', { mode: 'text' }));
  assert.equal(generation.quote.mock.callCount(), 0);
  assert.equal((await call('quote_3d_generation', { mode: 'text', prompt: 'lamp' })).quoteId, 'quote-1');
  assert.equal((await call('generate_3d_model', { quoteId: 'quote-1', requestId: 'intent-1' })).taskId, 'task-1');
  const delivery = await call('get_3d_generation', { taskId: 'task-1' });
  assert.equal(delivery.localAssetId, 'local-lamp');
  assert.equal(delivery.placementState, 'AWAITING_PLACEMENT');
  assert.equal((await call('retry_3d_download', { taskId: 'task-1' })).localState, 'RETRY');
  assert.equal(generation.retryDownload.mock.callCount(), 1);
  assert.equal(generation.generate.mock.callCount(), 1);
  assert.match(client.getInstructions(), /list_skills.*get_skill/);
  assert.match(client.getInstructions(), /host-dispatched PopAct retest.*SHA-256.*Proceed directly.*wait for confirmation.*studio-scene-build.*tool receipts.*before the first model write/s);
  assert.match(client.getInstructions(), /Every scene build must deliver an editable camera sequence/);
  assert.match(client.getInstructions(), /Animate props and scenery.*object track.*part tracks/);
  assert.match(client.getInstructions(), /For each character.*timed root trajectory.*body action/);
  assert.match(client.getInstructions(), /user prompt and every supplied reference image/);
  assert.match(client.getInstructions(), /brief consisting only of a subject, an action or an image/);
  assert.match(client.getInstructions(), /Proceed without asking the user to choose a setting/);
  const source = join(profile, 'studio-silhouette');
  await mkdir(source);
  await writeFile(join(source, 'SKILL.md'), '---\nname: studio-silhouette\ndescription: Frame the silhouette.\nmetadata:\n  generation: { prefer: { provider: meshy } }\n---\nRead the scene and use set_view.');
  const preview = await skills.preview(source);
  assert.deepEqual(await call('install_skill', { path: source }), { name: preview.doc.name, updated: false });
  const visible = await call('list_skills');
  assert.deepEqual(visible.find(skill => skill.name === preview.doc.name), { name: 'studio-silhouette', description: 'Frame the silhouette.' });
  assert.equal((await call('get_skill', { name: preview.doc.name })).instructions, preview.doc.instructions);
  const start = { requestId: 'silhouette', mode: 'text', prompt: 'lamp', skill: { name: preview.doc.name, source: 'local' } };
  assert.deepEqual((await call('start_3d_generation', start)).preference, { provider: 'meshy' });
  await call('set_skill_enabled', { name: preview.doc.name, source: 'local', enabled: false });
  assert.equal((await call('list_skills', { includeDisabled: true })).find(item => item.name === preview.doc.name).enabled, false);
  await assert.rejects(call('start_3d_generation', { ...start, requestId: 'disabled' }), /unknown_skill/);
  assert.ok(!(await call('list_skills')).some(skill => skill.name === preview.doc.name));
  await assert.rejects(call('get_skill', { name: preview.doc.name }), /unknown_skill/);
  await call('set_skill_enabled', { name: preview.doc.name, source: 'local', enabled: true });
  assert.equal((await call('get_skill', { name: preview.doc.name })).instructions, preview.doc.instructions);
  await call('remove_skill', { name: preview.doc.name });
  await assert.rejects(call('get_skill', { name: preview.doc.name }), /unknown_skill/);
  const routing = 'studio-production-routing';
  assert.deepEqual((await call('list_skills')).map(skill => skill.name).sort(),
    ['product-video-orchestration', 'studio-annotation-review', 'studio-camera-motion', routing, 'studio-scene-build', 'studio-web-scene']);
  assert.match(client.getInstructions(), /use get_skill to read studio-production-routing/);
  await assert.rejects(call('set_skill_enabled', { name: routing, source: 'local', enabled: false }), /required_skill/);
  assert.equal((await call('list_skills', { includeDisabled: true })).find(item => item.name === routing).alwaysEnabled, true);
  assert.equal((await call('get_skill', { name: routing })).name, routing);
  for (const name of ['product-video-orchestration', 'studio-annotation-review', 'studio-camera-motion', 'studio-scene-build', 'studio-web-scene']) {
    const { instructions } = await call('get_skill', { name });
    if (name === 'studio-annotation-review') {
      for (const tool of ['list_shot_notes', 'get_shot_note_image', 'set_shot_note_status']) assert.ok(instructions.includes(tool));
    } else {
      assert.ok(instructions.includes('update_scene.cinematography'));
      if (name !== 'studio-web-scene') assert.ok(instructions.includes('studio-annotation-review'));
    }
    await call('set_skill_enabled', { name, source: 'local', enabled: false });
    await assert.rejects(call('get_skill', { name }), /unknown_skill/);
    await call('set_skill_enabled', { name, source: 'local', enabled: true });
  }
  const product = await call('get_skill', { name: 'product-video-orchestration' });
  for (const name of ['studio-camera-motion', 'studio-scene-build']) {
    assert.ok(product.instructions.includes(name), name);
  }
  for (const name of ['studio-generate-image', 'studio-generate-model', 'studio-generate-video', 'studio-render-scene', 'studio-rig-character']) {
    await assert.rejects(call('get_skill', { name }), /unknown_skill/, name);
  }
  assert.equal(showWindow.mock.callCount(), 0, 'Skill discovery and reads leave PopAct in the background');
  await writeFile(sessionFile, JSON.stringify({ ...session, workspaceRoot: join(profile, 'old-checkout') }));
  await assert.rejects(call('open_popact'), /Another PopAct checkout/);
  await assert.rejects(call('open_project', { projectId: 'product-demo' }), /Another PopAct checkout/);
  assert.equal(showWindow.mock.callCount(), 0);
  await writeFile(sessionFile, JSON.stringify(session));
  assert.equal((await call('get_popact_status')).online, true);
  assert.equal(showWindow.mock.callCount(), 0, 'Reading status must not focus the desktop');
  const wake = await call('open_popact', { initialPage: 'home' });
  assert.equal(wake.ready, true);
  assert.deepEqual(wake.agentConnections, [{ name: 'studio-test', state: 'connected', connectedSessions: 1 }]);
  assert.equal(wake.workspaceRoot, workspaceRoot);
  assert.equal(wake.homeVisible, true);
  assert.equal(showWindow.mock.callCount(), 1);
  assert.deepEqual(await call('get_active_scene'), { scene: null });
  assert.equal((await call('list_projects')).length, 3);
  assert.equal(showWindow.mock.callCount(), 1, 'Queries leave the window alone');
  await call('open_project', { projectId: 'product-demo' });
  const { scene } = await call('get_active_scene');
  const glb = await call('export_scene_glb', { projectId: scene.projectId, revision: scene.revision });
  assert.equal((await readFile(glb.path)).toString('ascii', 0, 4), 'glTF');
  const sourceModel = await call('import_local_model', { path: glb.path });
  assert.deepEqual(imported.get(sourceModel.localAssetId), await readFile(glb.path));
  assert.deepEqual(await call('import_local_model', { path: glb.path }), sourceModel);
  assert.ok(sourceModel.sourceInstance.scale.every(n => n > 0 && n === sourceModel.sourceInstance.scale[0]));
  await assert.rejects(call('import_local_model', { path: example }), /INVALID_GLB/);
  await assert.rejects(call('export_scene_glb', { projectId: scene.projectId, revision: scene.revision + 1 }), /revision_conflict/);
  const framing = { target: [-1, 2, 3], distance: 6 };
  const view = { projectId: scene.projectId, preset: 'back', framing };
  for (const target of [[1, 2], [1, 2, 3, 4], [1, '2', 3]]) {
    await assert.rejects(call('set_view', { ...view, framing: { ...framing, target } }), /Invalid arguments/i);
  }
  assert.deepEqual(await call('set_view', view), { projectId: scene.projectId, requestedView: 'back' });
  const rear = events.at(-1);
  assert.deepEqual(rear.requestedView, { preset: 'back', framing, sequence: 1 });
  assert.equal(rear.revision, scene.revision);
  assert.equal(showWindow.mock.callCount(), 1, 'Opening a project and changing the view leave PopAct in the background');
  assert.deepEqual((await call('get_active_scene', { projectId: scene.projectId })).scene, rear);
  const panel = scene.boxes.find(box => box.name === '前面板');
  const edit = { projectId: scene.projectId, expectedRevision: scene.revision, requestId: 'edit-1',
    changes: [{ objectId: panel.objectId, color: '#1255ff', position: [0, 1, 0], size: [1, 2, 1] }] };
  const secondFile = join(directory, second.projectId + '.json');
  const secondBefore = await readFile(secondFile, 'utf8');
  await workspace.open(second.projectId);
  await assert.rejects(call('get_active_scene', { projectId: scene.projectId }), /project_conflict/);
  await assert.rejects(call('set_view', view), /project_conflict/);
  await assert.rejects(call('update_scene', edit), /project_conflict/);
  assert.equal(await readFile(secondFile, 'utf8'), secondBefore);
  await workspace.open(scene.projectId);
  await assert.rejects(call('update_scene', { ...edit, changes: [...edit.changes, {objectId:'missing', color:'#000000'}] }), /unknown_object/);
  assert.deepEqual((await call('get_active_scene')).scene, scene);
  assert.equal(showWindow.mock.callCount(), 1, 'Rejected changes do not raise PopAct');
  const outcomes = await Promise.allSettled([call('update_scene', edit), call('update_scene', { ...edit, requestId: 'edit-2' })]);
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(outcomes.find(result => result.status === 'rejected').reason.message, /revision_conflict/);
  const result = outcomes.find(item => item.status === 'fulfilled').value;
  const submitted = outcomes[0].status === 'fulfilled' ? edit : { ...edit, requestId: 'edit-2' };
  assert.equal(result.revision, edit.expectedRevision + 1);
  assert.deepEqual(result.objectIds, [panel.objectId]);
  assert.deepEqual(await call('update_scene', submitted), result);
  await assert.rejects(call('update_scene', { ...submitted, changes: [{objectId:panel.objectId, color:'#ffffff'}] }), /request_conflict/);
  assert.ok(result.savedPath.startsWith(directory));
  const saved = JSON.parse(await readFile(result.savedPath, 'utf8'));
  assert.equal(saved.requestedView, undefined);
  assert.equal(events.at(-1).revision, result.revision);
  assert.equal(saved.schemaVersion, 2);
  const savedPanel = saved.objects['object/' + panel.objectId];
  assert.deepEqual(savedPanel.location, [0, 0, 1], 'Panel height is stored on the Z axis');
  assert.equal(saved.materials[savedPanel.material].baseColor, '#1255ff');
  const savedScene = await require('../dist/node/runtime/project').loadProject(result.savedPath);
  assert.deepEqual(savedScene.boxes.find(box => box.objectId === panel.objectId), { ...panel, ...edit.changes[0] });
  assert.equal(await readFile(example, 'utf8'), original);

  // Force the rename to fail, even when tests run with privileges to write read-only files.
  const backup = result.savedPath + '.backup';
  await rename(result.savedPath, backup);
  await mkdir(result.savedPath);
  const previous = await workspace.active();
  const eventCount = events.length;
  await assert.rejects(workspace.update({ ...edit, requestId: 'failed-write', expectedRevision: result.revision }));
  assert.deepEqual(await workspace.active(), previous);
  assert.equal(events.length, eventCount);
  await rm(result.savedPath, {recursive:true});
  await rename(backup, result.savedPath);
  const restarted = new Workspace(directory, undefined, () => {});
  await restarted.init();
  assert.deepEqual(await restarted.open(scene.projectId), previous);
  assert.deepEqual(await restarted.update(submitted), result);
  await workspace.close();
  assert.deepEqual(await call('get_active_scene'), { scene: null });
  assert.equal(showWindow.mock.callCount(), 1, 'Successful saves and replays leave PopAct in the background');
  const build = await call('create_project', { name: 'Courtyard', generating: true, projectAspect: '4:5' });
  await call('open_project', { projectId: build.projectId });
  const emptyScene = (await call('get_active_scene')).scene;
  assert.equal(emptyScene.generating, true);
  assert.equal(emptyScene.projectAspect, '4:5');
  assert.deepEqual(emptyScene.boxes, []);
  assert.equal(emptyScene.island, undefined);
  const bench = { name: 'Bench', position: [0, 0, 0], rotation: [0, 0, 0], parts: [
    { key: 'seat', color: '#ccbbaa', geometry: { kind: 'primitive', form: 'box', size: [2, 0.1, 1] } },
    { key: 'legs', color: '#545454', geometry: { kind: 'primitive', form: 'box', size: [1, 0.4, 0.5] } }
  ] };
  const lamp = { name: 'Streetlight', role: 'surroundings', position: [3, 0, 0], rotation: [0, 0, 0], parts: [
    { key: 'pole', color: '#545454', geometry: { kind: 'tube', path: [
      { at: [0, 0, 0], radius: 0.1 }, { at: [0, 3, 0], radius: 0.1 }
    ] } },
    { key: 'shade', attachTo: 'pole', color: '#f1eadb', geometry: { kind: 'primitive', form: 'sphere', size: [0.6, 0.4, 0.6] } }
  ] };
  const task = { projectId: build.projectId, taskId: build.taskId };
  const steps = [{ id: 'layout', name: 'Place the bench', status: 'active' }];
  await call('report_scene_progress', { ...task, progress: { sequence: 1, taskName: 'Courtyard', steps } });
  await workspace.close();
  const other = await call('create_project', { name: 'Courtyard', generating: true });
  const otherTask = { projectId: other.projectId, taskId: other.taskId };
  await call('report_scene_progress', { ...otherTask, progress: { sequence: 1, currentStep: 'Lighting' } });
  const taskList = () => workspace.listBuildTasks();
  assert.equal(taskList().length, 2, 'Both background projects have independent progress');
  const reportsBefore = events.length;
  const finished = { sequence: 2, steps: [{ ...steps[0], status: 'done' }] };
  await call('report_scene_progress', { ...task, progress: finished });
  await call('report_scene_progress', { ...task, progress: { sequence: 1, steps } });
  assert.equal(events.length, reportsBefore, 'Reporting progress must not broadcast or edit a scene');
  assert.equal(taskList().find(item => item.id === task.taskId).progress.steps[0].status, 'done');
  assert.equal(taskList().find(item => item.id === other.taskId).progress.currentStep, 'Lighting');
  assert.equal((await call('get_active_scene', { projectId: build.projectId })).scene.revision, 0);
  assert.equal((await call('get_active_scene')).scene, null);
  const showsBefore = showWindow.mock.callCount();
  const { objectIds: [benchId, lampId] } = await call('update_scene', {
    projectId: build.projectId, expectedRevision: 0, requestId: 'furniture', addModels: [bench, lamp]
  });
  assert.equal((await call('get_active_scene')).scene, null, 'Background saves keep the current page');
  assert.equal(showWindow.mock.callCount(), showsBefore);
  await call('set_scene_generation', { ...task, active: false, outcome: 'completed' });
  await call('set_scene_generation', { ...otherTask, active: false, outcome: 'completed' });
  await assert.rejects(call('report_scene_progress', { ...task, progress: finished }), /generation_conflict/);
  const results = taskList();
  assert.deepEqual(results.map(item => item.outcome), ['completed', 'completed']);
  await workspace.open(results[1].projectId, results[1].id);
  assert.equal((await workspace.active()).projectId, other.projectId, 'The selected result opens its own project');
  assert.deepEqual(taskList().map(item => item.projectId), [build.projectId]);
  await workspace.open(results[0].projectId, results[0].id);
  assert.equal(taskList().length, 0);
  await call('set_scene_generation', { projectId: build.projectId, active: true });
  assert.equal(events.at(-1).generating, true);
  await call('set_view', { projectId: build.projectId, preset: 'back', framing: { target: [0, 0, 0], distance: 50 } });
  assert.equal((await call('get_active_scene')).scene.requestedView.preset, 'back');
  await call('set_scene_generation', { projectId: build.projectId, active: false });
  const handedOff = (await call('get_active_scene')).scene;
  assert.equal(handedOff.generating, undefined);
  assert.equal(handedOff.requestedView, undefined, 'The inspection view ends with the build');
  await call('select_object', { projectId: build.projectId, objectId: lampId });
  const position = [5, 0, 1];
  await call('update_scene', { projectId: build.projectId, expectedRevision: 1, expectedSelectedObjectId: lampId,
    requestId: 'move-light', changes: [{ objectId: lampId, position }] });
  const courtyard = (await call('get_active_scene')).scene;
  assert.equal(courtyard.selectedObjectId, lampId);
  assert.deepEqual(courtyard.modeling.objects, [
    { ...bench, objectId: benchId }, { ...lamp, objectId: lampId, position }
  ]);
  const softbox = { name: 'Key', position: [-3, 4, 5], target: [0, 1, 0], size: [2, 1],
    color: '#ffffff', intensity: 2, range: 10 };
  const lit = await call('set_softboxes', { projectId: build.projectId, expectedRevision: courtyard.revision,
    requestId: 'light-rig', softboxes: [softbox] });
  assert.deepEqual((await call('get_active_scene')).scene.modeling.softboxes[0].size, softbox.size);

  const objectTracks = [
    { id: benchId, keys: [
      { time: 0, position: bench.position, rotation: bench.rotation },
      { time: 1000, position: [2, 0, 1], rotation: bench.rotation }
    ] },
    { id: lampId, part: 'shade', keys: [
      { time: 0, position: [0, 0, 0], rotation: [0, 0, 0] },
      { time: 1000, position: [0, 0, 0], rotation: [0, 25, 0] }
    ] }
  ];
  const animated = await call('update_scene', { projectId: build.projectId, expectedRevision: lit.revision,
    requestId: 'animate-courtyard', cinematography: { cameras: [], shots: [], objects: objectTracks } });
  const savedTracks = (await call('get_active_scene')).scene.cinematography.objects;
  assert.deepEqual(savedTracks, objectTracks, 'The scene saves both prop motion and a surroundings part track');

  workspace.setLocalAssetReader(async id => imported.get(id));
  const { localAssetId, sourceInstance } = sourceModel;
  const placed = await call('update_scene', { projectId: build.projectId, expectedRevision: animated.revision,
    requestId: 'place-glb', addAssetInstances: { localAssetId, instances: [sourceInstance] } });
  const [instance] = (await call('get_active_scene')).scene.assetInstances;
  assert.equal(instance.objectId, placed.objectIds[0]);
  assert.equal(instance.localAssetId, localAssetId);
  assert.deepEqual(instance.position, sourceInstance.position);
  assert.deepEqual(instance.scale, sourceInstance.scale);
  assert.deepEqual(instance.rotation, [0, 0, 0], 'Imported placements use the default rotation');
  const decalPng = join(directory, 'label.png');
  await require('sharp')({ create: { width: 10, height: 6, channels: 4,
    background: { r: 255, g: 0, b: 0, alpha: .5 } } }).png().toFile(decalPng);
  const decal = { center: [.12, 0], size: [.1, .03], rotation: 0, imagePath: decalPng };
  const labeled = await call('set_part_decal', { projectId: build.projectId, expectedRevision: placed.revision,
    requestId: 'label-seat', objectId: benchId, partKey: 'seat', decal });
  assert.equal(labeled.revision, placed.revision + 1);
  await rm(decalPng);
  const labeledScene = (await call('get_active_scene', { projectId: build.projectId })).scene;
  assert.deepEqual(labeledScene.modeling.objects.find(item => item.objectId === benchId).parts[0].decal.center, decal.center);
  await assert.rejects(call('create_project', { name: 'Lagoon', template: 'sunset-island' }), /empty/);
  const islandId = 'legacy-island';
  await workspace.open(islandId);
  const { scene: island } = await call('get_active_scene');
  assert.equal(island.island.objects.length, 1);
  const newChair = { ...island.island.objects[0], name: 'Second chair', position: [1, -0.15, -4] };
  delete newChair.objectId;
  const add = { projectId: islandId, expectedRevision: 0, requestId: 'add-chair',
    addObjects: [newChair], environment: { hour: 18 } };
  const added = await call('update_scene', add);
  assert.deepEqual(await call('update_scene', add), added, 'A retried add must not duplicate the chair');
  const [chairId] = added.objectIds;
  await workspace.select(islandId, chairId);
  const drag = { projectId: islandId, expectedRevision: 1, requestId: 'drag',
    changes: [{ objectId: chairId, position: [-1, -0.15, -4] }] };
  await workspace.update(drag);
  const selected = (await call('get_active_scene')).scene;
  assert.equal(selected.selectedObjectId, chairId);
  assert.deepEqual(selected.island.objects[1].position, drag.changes[0].position);
  const turn = { projectId: islandId, expectedSelectedObjectId: chairId, expectedRevision: 2,
    requestId: 'turn', changes: [{ objectId: chairId, rotation: [0, 45, 0] }] };
  await workspace.select(islandId, island.island.objects[0].objectId);
  await assert.rejects(call('update_scene', turn), /selection_conflict/);
  await workspace.select(islandId, chairId);
  await call('update_scene', turn);
  await assert.rejects(workspace.update({ ...drag, requestId: 'stale-drag' }), /Current revision/);
  const reopened = new Workspace(directory, undefined, () => {});
  await reopened.init();
  const restored = await reopened.open(islandId);
  assert.equal(restored.selectedObjectId, undefined);
  assert.equal(restored.revision, 3);
  assert.equal(restored.island.hour, 18);
  assert.equal(restored.island.objects.length, 2);
  assert.deepEqual(restored.island.objects[1], { ...newChair, objectId: chairId, position: drag.changes[0].position, rotation: [0, 45, 0] });
  const camera = { id: 'a', name: 'Wide', aspect: 16 / 9, view: { target: [0, 0, 0], distance: 8, yaw: 30, pitch: 20 } };
  const cinematography = { cameras: [camera], shots: [{ id: 'cut', cameraId: 'a', durationMs: 2500, motion: 'keyframes',
    keys: [{ at: 0, view: camera.view }, { at: 1, view: { ...camera.view, distance: 4.8 } }] }] };
  const blankSeek = { projectId: islandId, revision: restored.revision, timeMs: 19470, layout: 'editor', playing: false };
  assert.deepEqual(await call('preview_timeline', blankSeek), blankSeek);
  await assert.rejects(call('preview_timeline', { ...blankSeek, playing: true }), /invalid_input/);
  const shoot = { projectId: islandId, expectedRevision: restored.revision, requestId: 'camera-edit', cinematography };
  const commit = await call('update_scene', shoot);
  assert.deepEqual(await call('update_scene', shoot), commit);
  assert.deepEqual((await call('get_active_scene')).scene.cinematography, cinematography);
  const timelineRequest = { projectId: islandId, revision: commit.revision, timeMs: 1250 };
  assert.deepEqual(await call('preview_timeline', timelineRequest), { ...timelineRequest, layout: 'shooting', playing: false });
  assert.equal(events.at(-1).requestedTimeline.timeMs, 1250);
  await assert.rejects(call('preview_timeline', { ...timelineRequest, timeMs: 2501, playing: true }), /invalid_input/);
  await assert.rejects(call('preview_timeline', { ...timelineRequest, revision: 0 }), /revision_conflict/);
  const video = await call('export_timeline', { projectId: islandId, revision: commit.revision, startMs: 1250, resolution: '720p', format: 'MOV' });
  assert.equal(video.format, 'mov');
  assert.equal(video.resolution, 720);
  assert.equal(video.fps, 24);
  assert.equal(video.total, 30);
  assert.ok(Math.abs((await captured.promise).distance - 6.4) < 1e-8, 'A range starting mid-push samples the current pose');
  assert.equal((await call('get_video_export', { id: video.id })).state, 'rendering');
  await call('cancel_video_export', { id: video.id });
  release.resolve();
  await settled.promise;
  assert.equal((await call('get_video_export', { id: video.id })).state, 'cancelled');
  await call('set_view', { projectId: islandId, preset: 'front' });
  assert.equal(events.at(-1).requestedTimeline, undefined);
  const reloaded = await workspace.open(islandId);
  assert.deepEqual(reloaded.cinematography, cinematography);
  assert.deepEqual(reloaded.island, restored.island);
  assert.equal(reloaded.requestedView, undefined);
  assert.equal(reloaded.requestedTimeline, undefined);
  await assert.rejects(call('open_popact', { page: 'unknown' }));
  assert.equal((await workspace.active()).projectId, islandId, 'Invalid navigation must leave the current project open');
  const again = await call('open_popact');
  assert.equal((await workspace.active()).projectId, islandId, 'A plain wake preserves the active project');
  const pages = ['assets', 'home', 'plugins', 'api', 'projects', 'assets'];
  for (const page of pages) {
    const result = await call('open_popact', { page });
    assert.equal(result.page, page);
    assert.equal(result.pid, again.pid, 'Navigation should reuse the running desktop');
  }
  assert.deepEqual(openedPages, pages);
  const callers = showWindow.mock.calls.map(call => call.arguments[0].caller);
  assert.deepEqual([...new Set(callers.map(source => source.tool))].sort(),
    ['open_popact']);
  assert.equal(new Set(callers.map(source => source.sessionId)).size, 1);
  assert.equal(await workspace.active(), null, 'Leaving a project clears its active scene');
  assert.equal((await workspace.open(islandId)).revision, commit.revision, 'Navigation preserves the saved project');
  if (process.platform === 'darwin') assert.equal(again.layout, 'preserved');
});

test('desktop quit requires an authorized empty request and schedules shutdown once', async t => {
  const window = t.mock.fn();
  const quit = t.mock.fn();
  const runtime = await startStudioServer({}, window, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, quit);
  t.after(() => runtime.close());
  const url = 'http://127.0.0.1:' + runtime.port + '/v1/quit';
  const headers = { Authorization: 'Bearer ' + runtime.token, 'Content-Type': 'application/json' };
  assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(url, { method: 'POST', headers, body: '{"force":true}' })).status, 400);
  assert.equal(quit.mock.callCount(), 0);

  for (let i = 0; i < 2; i++) {
    const response = await fetch(url, { method: 'POST', headers, body: '{}' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { pid: process.pid });
  }
  assert.equal(quit.mock.callCount(), 1);
  assert.equal(window.mock.callCount(), 0);
});

test('only the first wake with no restored layout requests window arrangement', async () => {
  for (const layoutRestored of [false, true]) {
    const runtime = await startStudioServer({}, () => {}, () => ({ layoutRestored }));
    try {
      async function wake() {
        const response = await fetch('http://127.0.0.1:' + runtime.port + '/v1/focus', {
          method: 'POST', headers: { Authorization: 'Bearer ' + runtime.token }
        });
        assert.equal(response.status, 200);
        return (await response.json()).arrangeOnWake;
      }
      const claims = await Promise.all([wake(), wake(), wake()]);
      assert.equal(claims.filter(value => value === true).length, layoutRestored ? 0 : 1);
      assert.equal(await wake(), false);
    } finally {
      await runtime.close();
    }
  }
});

test('page navigation acknowledges only the matching renderer request', async () => {
  const { PageNavigation } = require('../dist/node/desktop/page-navigation');
  const sent = [];
  const navigation = new PageNavigation(request => sent.push(request));
  const first = navigation.open('assets');
  const second = navigation.open('projects');
  await assert.rejects(first, error => error.code === 'navigation_superseded');
  let mounted = false;
  second.then(() => { mounted = true; });
  navigation.mounted(sent[0]);
  navigation.mounted({ ...sent[1], page: 'assets' });
  await Promise.resolve();
  assert.equal(mounted, false, 'A stale ID or a mismatched page must not report success');
  navigation.mounted(sent[1]);
  await second;
});
