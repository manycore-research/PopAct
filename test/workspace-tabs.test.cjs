const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Workspace } = require('../dist/node/runtime/workspace');
const { initialView, projectOpenRequestPrefix, workbenchPage, workspaceView } = require('../dist/node/shared/workspace-tabs');

test('a background project update leaves the page the user is on', () => {
  let view = workspaceView(initialView('projects'), { type: 'page', page: 'projects' });
  view = workspaceView(view, {
    type: 'scene', scene: { projectId: 'hairdryer', name: '白金风道' }, background: true
  });
  assert.equal(view.scene, null);
  assert.equal(view.page, 'projects');
  view = workspaceView(view, { type: 'scene', scene: { projectId: 'hairdryer', name: '白金风道' } });
  view = workspaceView(view, {
    type: 'scene', scene: { projectId: 'hairdryer', name: '白金风道', revision: 2 }, background: true
  });
  assert.equal(view.scene.revision, 2);
  view = workspaceView(view, {
    type: 'scene', scene: { projectId: 'other', name: '其他' }, background: true
  });
  assert.equal(view.scene.projectId, 'hairdryer');
});

test('switching to a project tab keeps the workbench page', () => {
  let view = workspaceView(initialView('home'), {
    type: 'scene', scene: { projectId: 'speaker', name: '桌面音箱' }
  });
  assert.equal(workbenchPage(view), 'home');
  view = workspaceView(view, { type: 'scene', scene: { projectId: '1208', name: '1208' } });
  assert.equal(workbenchPage(view), 'home');
  assert.equal(view.scene.projectId, '1208');
});

test('a project card activates its tab before the scene arrives and the scene fills that tab', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-tab-loading-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let view = workspaceView(initialView('projects'), { type: 'draft', key: 'draft' });
  const studio = new Workspace(directory, undefined, (scene, _kind, openedTab, background) => {
    view = workspaceView(view, { type: 'scene', scene, openedTab, background });
  });
  await studio.init();
  const { projectId, name } = await studio.create('Courtyard');
  const project = { projectId, name };
  const requestId = projectOpenRequestPrefix + 'courtyard';
  view = workspaceView(view, { type: 'openProject', project, requestId, draftTabKey: 'draft' });
  const tab = view.active;
  assert.deepEqual(view.tabs, [{ key: tab, project }]);
  assert.equal(view.scene, null);

  await studio.open(projectId, undefined, requestId);
  assert.equal(view.scene.projectId, projectId);
  assert.equal(view.active, tab);
  assert.equal(view.openingProject, undefined);
});

test('older project reads leave the latest selection in place and a failed read can be retried', () => {
  const project = { projectId: 'courtyard', name: 'Courtyard' };
  const first = projectOpenRequestPrefix + 'first';
  const retry = projectOpenRequestPrefix + 'retry';
  let view = workspaceView(initialView('projects'), { type: 'openProject', project, requestId: first });
  view = workspaceView(view, { type: 'openProjectFailed', requestId: first });
  assert.equal(view.tabs[0].openFailed, true);
  view = workspaceView(view, { type: 'openProject', project, requestId: retry });
  assert.equal(view.tabs[0].openFailed, undefined);
  view = workspaceView(view, { type: 'scene', scene: project, openedTab: first });
  assert.equal(view.scene, null);
  assert.equal(view.openingProject, retry);
  view = workspaceView(view, { type: 'page', page: 'projects' });
  view = workspaceView(view, { type: 'scene', scene: project, openedTab: retry });
  assert.equal(view.active, null);
  assert.equal(view.scene, null);
});

test('each project has one tab across repeated opens, edits, closing and reopening', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-tab-open-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let view = workspaceView(initialView('home'), { type: 'draft', key: 'blank' });
  const studio = new Workspace(dir, undefined, (scene, _kind, openedTab) => {
    view = workspaceView(view, { type: 'scene', scene, openedTab });
  });
  await studio.init();
  const project = await studio.create('Courtyard', undefined, 'blank');
  const firstTab = view.active;
  assert.deepEqual(view.tabs.map(tab => tab.project?.projectId), [project.projectId]);
  const other = await studio.create('Courtyard', undefined, true);
  const otherTab = view.active;
  await Promise.all([studio.open(project.projectId), studio.open(project.projectId)]);
  assert.equal(view.active, firstTab);
  assert.deepEqual(view.tabs.map(tab => tab.project.projectId), [project.projectId, other.projectId]);
  await studio.update({ projectId: project.projectId, expectedRevision: 0, requestId: 'light', environment: { lighting: 'studio' } });
  assert.equal(view.active, firstTab);
  assert.equal(view.scene.revision, 1);
  await studio.open(other.projectId);
  view = workspaceView(view, { type: 'remove', key: firstTab });
  assert.deepEqual(view.tabs.map(tab => tab.key), [otherTab]);
  await studio.forgetProjectTab(project.projectId);
  await studio.open(project.projectId);
  assert.equal(view.scene.projectId, project.projectId);
  assert.deepEqual(view.tabs.map(tab => tab.project.projectId), [other.projectId, project.projectId]);
  await studio.deleteProject(project.projectId);
  view = workspaceView(view, { type: 'deleteProject', projectId: project.projectId });
  assert.equal(view.scene, null);
  assert.equal(view.active, null);
  assert.deepEqual(view.tabs.map(tab => tab.key), [otherTab]);
});

test('only the initiating draft is consumed and existing project tabs keep their positions', () => {
  let view = initialView('projects');
  function draft(key) { view = workspaceView(view, { type: 'draft', key }); }
  function open(projectId, openedTab, name = projectId) {
    view = workspaceView(view, { type: 'scene', scene: { projectId, name }, openedTab });
  }
  function tabOrder() { return view.tabs.map(tab => tab.project?.projectId ?? tab.key); }

  draft('first-draft');
  open('A');
  const firstTab = view.active;
  draft('second-draft');
  open('B');
  assert.deepEqual(tabOrder(), ['first-draft', 'A', 'second-draft', 'B']);

  draft('second-draft');
  open('A', 'first-draft');
  assert.equal(view.active, firstTab);
  assert.deepEqual(tabOrder(), ['A', 'second-draft', 'B']);
  open('A', 'first-draft', 'Renamed');
  assert.equal(view.tabs[0].project.name, 'Renamed');
  assert.deepEqual(tabOrder(), ['A', 'second-draft', 'B']);

  open('C', 'second-draft');
  assert.deepEqual(tabOrder(), ['A', 'C', 'B']);
  assert.equal(view.active, view.tabs[1].key);
});

test('duplicating a project opens a separate tab and keeps agent drafts isolated', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-tab-agent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let view = initialView('projects');
  const studio = new Workspace(dir, undefined, (scene, _kind, openedTab) => {
    view = workspaceView(view, { type: 'scene', scene, openedTab });
  });
  await studio.init();
  const source = await studio.create('Courtyard');
  await studio.open(source.projectId, undefined, 'source', { agent: 'WorkBuddy' });
  const copy = await studio.duplicateProject(source.projectId, 'copy');
  assert.equal(view.scene.projectId, copy.projectId);
  assert.deepEqual(view.tabs.map(tab => tab.project.projectId), [source.projectId, copy.projectId]);
  assert.throws(() => studio.prepareAgentDraft(copy.projectId, 'WorkBuddy', 'draft'), { code: 'project_conflict' });

  await studio.open(source.projectId, undefined, 'source');
  assert.deepEqual(view.tabs.map(tab => tab.project.projectId), [source.projectId, copy.projectId]);
  assert.deepEqual(studio.prepareAgentDraft(source.projectId, 'WorkBuddy', 'draft'), { agent: 'WorkBuddy', text: 'draft' });
  const blank = await studio.create('Atrium', undefined, 'blank');
  assert.throws(() => studio.prepareAgentDraft(blank.projectId, 'WorkBuddy', 'draft'), { code: 'project_conflict' });
});

test('renaming active and closed projects saves in place and preserves scene undo and redo', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-tab-rename-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let view = initialView('projects');
  const studio = new Workspace(dir, undefined, (scene, _kind, openedTab) => {
    view = workspaceView(view, { type: 'scene', scene, openedTab });
  });
  await studio.init();
  const { projectId } = await studio.create('Courtyard', undefined, true);
  const tab = view.active;
  await studio.update({ projectId, expectedRevision: 0, requestId: 'light', environment: { lighting: 'studio' } });

  const renamed = await studio.renameProject(projectId, '  Atrium  ');
  assert.equal(renamed.name, 'Atrium');
  assert.equal(view.tabs[0].project.name, 'Atrium');
  assert.equal(view.active, tab);
  await studio.restore(projectId, renamed.revision, 'undo');
  assert.equal(view.scene.name, 'Atrium');
  assert.equal(view.scene.modeling, undefined);

  await studio.close(true);
  view = workspaceView(view, { type: 'draft', key: 'blank' });
  const closed = await studio.renameProject(projectId, 'Garden');
  view = workspaceView(view, { type: 'renameProject', project: closed });
  assert.equal(view.active, 'blank');
  assert.equal(view.scene, null);
  assert.deepEqual(view.tabs[0], { key: tab, project: { projectId, name: 'Garden' } });
  assert.equal((await studio.renameProject(projectId, ' Garden ')).revision, closed.revision);
  await assert.rejects(studio.renameProject(projectId, '  '), { code: 'invalid_input' });

  await studio.open(projectId);
  await studio.restore(projectId, closed.revision, 'redo');
  assert.equal(view.scene.name, 'Garden');
  assert.equal(view.scene.modeling.lighting, 'studio');

  const reopened = new Workspace(dir, undefined, () => {});
  await reopened.init();
  assert.equal((await reopened.open(projectId)).name, 'Garden');
});
