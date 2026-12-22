const { test } = require('node:test');
const assert = require('node:assert/strict');
const { recentProjects } = require('../dist/node/shared/recent-projects');

test('recent projects keep their saved order and include newly created projects first', () => {
  const projects = [1, 5, 2, 6, 3, 4].map(updatedAt => ({ projectId: String(updatedAt), updatedAt }));
  const ids = lastUsed => recentProjects(projects, lastUsed).map(project => project.projectId);
  const visits = new Map();
  assert.deepEqual(ids(visits), ['6', '5', '4', '3', '2']);
  visits.set('3', 10);
  visits.set('1', 11);
  assert.deepEqual(ids(visits), ['1', '3', '6', '5', '4']);
  assert.deepEqual(ids(new Map(visits)), ['1', '3', '6', '5', '4']);
  assert.deepEqual(projects.map(project => project.projectId), ['1', '5', '2', '6', '3', '4']);
  projects.push({ projectId: '7', updatedAt: 7 });
  visits.set('7', 12);
  assert.deepEqual(ids(visits), ['7', '1', '3', '6', '5']);
});
