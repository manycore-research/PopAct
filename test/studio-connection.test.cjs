const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { createStudioConnection } = require('../dist/node/mcp/studio-connection');
const { startStudioServer } = require('../dist/node/runtime/server');
const { publishDesktopSession, registeredDesktopSessions, sessionFile } = require('../dist/node/runtime/session');
const { Workspace } = require('../dist/node/runtime/workspace');

const statusPath = '/v1/workbench/get_popact_status';

async function connectionFixture(t) {
  const folder = await mkdtemp(join(tmpdir(), 'popact connection '));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const workspaceRoot = join(folder, 'install');
  const registry = join(folder, 'registry');
  const configured = sessionFile(join(folder, 'configured'));
  async function openDesktop(profile, name, root = workspaceRoot) {
    const workspace = new Workspace(join(folder, profile, 'projects'), undefined, () => {});
    await workspace.init();
    const project = await workspace.create(name);
    await workspace.open(project.projectId);
    const focus = t.mock.fn();
    const server = await startStudioServer(workspace, focus, () => ({ workspaceRoot: root }));
    t.after(() => server.close());
    const userData = join(folder, profile);
    const path = sessionFile(userData);
    const unpublish = await publishDesktopSession(path, {
      port: server.port, token: server.token, workspaceRoot: root, profile: userData
    }, registry);
    t.after(unpublish);
    return { project, path, server, focus, unpublish, userData };
  }
  return { workspaceRoot, registry, configured, openDesktop,
    connect: () => createStudioConnection(workspaceRoot, configured, registry) };
}

test('a stale profile can read and edit the current project in the only live PopAct from the same installation', async t => {
  const studio = await connectionFixture(t);
  const active = await studio.openDesktop('active', 'Current scene');
  const other = await studio.openDesktop('other', 'Other installation', join(studio.workspaceRoot, 'different'));
  const stale = await publishDesktopSession(studio.configured, {
    port: active.server.port, token: randomUUID(), workspaceRoot: studio.workspaceRoot, profile: null
  }, studio.registry);
  t.after(stale);
  const { request } = studio.connect();
  const projectId = active.project.projectId;
  const edit = {
    projectId, expectedRevision: 0, requestId: 'place-marker',
    addModels: [{ name: 'Marker', position: [0, 0, 0], rotation: [0, 0, 0], parts: [
      { key: 'body', color: '#aabbcc', geometry: { kind: 'primitive', form: 'box', size: [1, 1, 1] } }
    ] }]
  };
  await assert.rejects(request('/v1/scene', edit), /No active PopAct session/);
  const { scene } = await request('/v1/scene/project', { projectId });
  assert.equal(scene.projectId, projectId);
  assert.equal(scene.revision, 0);
  const result = await request('/v1/scene', edit);
  assert.equal(result.revision, 1);
  const updated = await request('/v1/scene/project', { projectId });
  assert.equal(updated.scene.modeling.objects[0].name, 'Marker');
  assert.equal(active.focus.mock.callCount(), 0);
  assert.equal(other.focus.mock.callCount(), 0);
});

test('discovery requires a unique live profile and an explicit live setup takes precedence', async t => {
  const studio = await connectionFixture(t);
  const first = await studio.openDesktop('first', 'One');
  await studio.openDesktop('second', 'Two');
  const { request } = studio.connect();
  await assert.rejects(request(statusPath, {}), /Multiple PopAct sessions/);
  const configured = await studio.openDesktop('configured', 'Configured project');
  assert.equal((await request('/v1/scene')).scene.projectId, configured.project.projectId);
  await first.unpublish();
  assert.ok(!(await registeredDesktopSessions(studio.registry)).includes(first.path));
});

test('a recovered connection keeps its selected profile when the old profile comes online', async t => {
  const studio = await connectionFixture(t);
  const active = await studio.openDesktop('active', 'Current scene');
  const { request, profileForLaunch } = studio.connect();
  assert.equal((await request(statusPath, {})).online, true);
  const configured = await studio.openDesktop('configured', 'Original configuration');
  assert.equal((await request('/v1/scene')).scene.projectId, active.project.projectId);
  await active.unpublish();
  await assert.rejects(request(statusPath, {}), /No active PopAct session/);
  assert.equal(profileForLaunch(configured.userData), active.userData);
  assert.equal((await studio.connect().request('/v1/scene')).scene.projectId, configured.project.projectId);
});
