const assert = require('node:assert/strict');
const { test } = require('node:test');
const { desktopWorkbenchActions } = require('../dist/node/desktop/workbench-actions');
const { runWorkbenchTool } = require('../dist/node/runtime/workbench-tools');
const { projection, project, arrowEvidence } = require('../dist/node/runtime/shot-note-projection');

const view = { target: [0, 0, 0], distance: 10, yaw: 0, pitch: 0, fov: 90 };
function fixture() {
  const refs = ['near', 'far'].map(id => ({ id, name: id, kind: 'object' }));
  const note = {
    id: 'n', revision: 1, timeMs: 400, cameraId: 'c', cameraName: 'Front', aspect: 2,
    references: refs, reference: refs[0], comment: ' then',
    content: [{ reference: 1 }, { drawing: 0 }, ' then', { reference: 0 }],
    mark: { kind: 'box', from: { x: .7, y: .65 }, to: { x: .3, y: .35 } }
  };
  const boxes = refs.map(({ id, name }, i) => ({
    objectId: id, name, color: '#eeeeee', position: [0, 0, i ? 0 : 3], size: [2, 2, 2]
  }));
  const scene = {
    projectId: 'test', revision: 1, name: 'Test', boxes, shotNotes: { version: 2, items: [note] },
    cinematography: { cameras: [{ id: 'c', name: 'Front', view, aspect: 2 }], shots: [], objects: [] }
  };
  const handlers = desktopWorkbenchActions({ workspace: { active: async () => scene } });
  const call = (params = {}) => runWorkbenchTool(handlers, 'list_shot_notes', params);
  return { scene, note, call };
}

test('review status is visible to agents including legacy pending notes', async () => {
  const { call, note } = fixture();
  assert.equal((await call()).notes[0].completed, false);
  note.completed = true;
  for (const format of ['summary', 'inline', 'context', 'raw'])
    assert.equal((await call({ format })).notes[0].completed, true);
});

test('default resolves reordered tags and reversed boxes, inline and raw omit evidence', async () => {
  const { call, note } = fixture();
  const initial = structuredClone(note);
  const { inline } = (await call()).notes[0];
  assert.equal(inline[0].ref.id, 'far');
  assert.deepEqual(inline[0].ownerWorld.position, [0, 0, 0]);
  assert.equal(inline[1].width, .4);
  assert.equal(inline[1].approximateBounds.length, 2);
  assert.equal(inline[2], ' then');
  assert.equal(inline[3].ref.id, 'near');
  assert.equal((await call({ format: 'inline' })).notes[0].inline[0].ownerWorld, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(await call({ format: 'raw' }))).notes, [{ ...initial, number: 1 }]);
  assert.deepEqual(note, initial);
  await assert.rejects(call({ noteId: 'missing' }), /Unknown noteId/);
});

test('repeated keys identify the end of a pause and preserve a zero timestamp', async () => {
  const { scene, call, note } = fixture();
  scene.cinematography.objects = [{ id: 'far', keys: [[0, 1], [100, 0], [300, 0], [600, 0], [800, 2]]
    .map(([time, y]) => ({ time, position: [0, y, 0], rotation: [0, 0, 0], scale: [2, 1, 1] })) }];
  const summary = (await call()).notes[0].inline[0].ownerWorld.motion;
  assert.equal(summary.holdFromMs, 100);
  assert.equal(summary.holdUntilMs, 600);
  const pose = (await call({ format: 'context' })).notes[0].inline[0].ownerWorld;
  assert.deepEqual(pose.scale, [2, 1, 1]);
  assert.equal(pose.motion.state, 'hold');
  assert.equal(pose.motion.before.adjacentMs, 0);
  assert.equal(pose.motion.before.edgeMs, 100);
  assert.equal(pose.motion.after.edgeMs, 600);
  note.timeMs = 700;
  const [x, y, z] = (await call()).notes[0].inline[0].ownerWorld.position;
  assert.deepEqual([x, z], [0, 0]);
  assert.ok(Math.abs(y - 1) <= Number.EPSILON);
  scene.cinematography.objects[0].hidden = true;
  assert.equal((await call()).notes[0].inline[0].ownerWorld.motion, undefined);
});

test('arrow directions use the saved guide, exclude offscreen objects and preserve depth ambiguity', () => {
  const p = projection(view, 2, { kind: 'scene', aspect: 1, view: { ...view, yaw: 90 } });
  const from = { x: .5, y: .5 };
  const hint = arrowEvidence(p, { kind: 'arrow', from, to: { x: .8, y: .5 } },
    [[0, 0, 0], [0, 0, -4], [0, 0, -30]].map((position, i) => ({ id: String(i), position })), '0');
  assert.deepEqual(hint.projectedAxes[0], { axis: '-Z', degrees: 0 });
  assert.deepEqual(hint.alignedPivots.map(v => v.id), ['1']);
  assert.equal(arrowEvidence(p, { kind: 'arrow', from, to: from }, []).unavailable, 'zero_length');
  assert.deepEqual(project(projection({ ...view, projectionOffset: [.2, .4] }, 2), [0, 0, 0]), [.4, .7]);
  assert.equal(project(p, [11, 0, 0]), undefined);
});

test('mesh visibility distinguishes full, partial, unblocked and grouped silhouettes', async () => {
  const { scene, call } = fixture();
  const arg = { format: 'geometry', objectIds: ['far'], drawingIndex: 0, noteId: 'n' };
  const full = (await call({ ...arg, masks: true })).geometry;
  assert.equal(full.occludedFraction, 1);
  assert.equal(full.blockers[0].id, 'near');
  assert.equal(full.visibleBounds, null);
  assert.ok(full.boxPixels.silhouette > 0);
  assert.equal(Buffer.from(full.mask.data, 'base64').length, full.width * full.height / 4);
  scene.boxes[0].position[0] = 1;
  const partial = (await call(arg)).geometry;
  assert.ok(partial.occludedFraction > 0 && partial.occludedFraction < 1);
  const group = (await call({ ...arg, objectIds: ['far', 'near'] })).geometry;
  assert.equal(group.occludedFraction, 0);
  scene.boxes[0].position[0] = 5;
  const clear = (await call(arg)).geometry;
  assert.equal(clear.occludedFraction, 0);
  assert.equal(clear.mask, undefined);
  scene.boxes[1].position[2] = 15;
  assert.equal((await call(arg)).geometry.occludedFraction, null);
});

test('reject ambiguous or stale geometry requests without modifying the project', async () => {
  const { call, scene } = fixture();
  const arg = { format: 'geometry', noteId: 'n', objectIds: ['near'] };
  await assert.rejects(call({ ...arg, drawingIndex: 2 }), /Unknown drawing/);
  await assert.rejects(call({ format: 'geometry' }), /Specify/);
  scene.revision++;
  assert.equal((await call()).notes[0].stale, true);
  await assert.rejects(call(arg), /older scene/);
});

test('preview references survive a note-only save and the Agent receives each target time', async () => {
  const { scene, note, call } = fixture();
  const { shotNotesSchema } = require('../dist/node/shared/shot-notes');
  const adjustments = [
    { kind: 'position', objectId: 'near', name: 'near', timeMs: 400, from: [0, 0, 3], to: [1, 0, 3] },
    { kind: 'position', objectId: 'near', name: 'near', timeMs: 800, from: [0, 0, 3], to: [2, 0, 3] },
    { kind: 'framing', cameraId: 'c', timeMs: 800, from: view, to: { ...view, yaw: 20 } }
  ];
  scene.shotNotes = shotNotesSchema.parse({ version: 3, items: [{ ...note, mark: undefined, references: undefined,
    reference: undefined, content: [], comment: '', adjustments }] });
  for (const format of ['inline', 'summary', 'context', 'raw']) {
    assert.deepEqual((await call({ format })).notes[0].adjustments, adjustments);
  }
  assert.deepEqual(scene.boxes[0].position, [0, 0, 3]);
  assert.equal(scene.revision, 1);
});

test('agents can resolve a specific note without changing a same-time sibling or overwriting a newer version', async () => {
  const { scene, note } = fixture();
  scene.shotNotes.items.push({ ...note, id: 'second' });
  const handlers = desktopWorkbenchActions({ workspace: {
    active: async () => scene,
    saveShotNotes: async (id, revision, version, items) => {
      assert.deepEqual([id, revision, version], [scene.projectId, scene.revision, scene.shotNotes.version]);
      return scene.shotNotes = { version: version + 1, items };
    }
  } });
  for (const format of ['raw', 'summary', 'inline', 'context']) {
    const result = await runWorkbenchTool(handlers, 'list_shot_notes', { format, noteId: 'second' });
    assert.equal(result.notes[0].number, 2);
  }
  const set = args => runWorkbenchTool(handlers, 'set_shot_note_status', {
    projectId: scene.projectId, expectedRevision: scene.revision, noteId: 'second', version: 2, completed: true, ...args
  });
  await assert.rejects(set({ projectId: 'other' }), /requested project/);
  await assert.rejects(set({ noteId: 'missing' }), /Unknown noteId/);
  assert.equal((await set()).version, 3);
  assert.deepEqual(scene.shotNotes.items, [note, { ...note, id: 'second', completed: true }]);
  await assert.rejects(set({ completed: false }), /changed/);
  assert.equal((await set({ version: 3 })).version, 3);
  assert.equal((await set({ version: 3, completed: false })).version, 4);
  assert.equal(scene.shotNotes.items[1].completed, false);
});

test('new annotation geometry and text survive persistence and Agent context without rendering noise', async () => {
  const { shotNotesSchema } = require('../dist/node/shared/shot-notes');
  const { scene, call, note } = fixture();
  const from = { x: .3, y: .2 }, to = { x: .7, y: .4 };
  const marks = [{ kind: 'line', from, to }, { kind: 'ellipse', from, to }, { kind: 'text', from, text: '移动到这里' }];
  scene.shotNotes = shotNotesSchema.parse(JSON.parse(JSON.stringify({version: 4, items: [{
    ...note, mark: undefined, annotations: marks.map(mark => ({mark})),
    content: [{ reference: 0 }, { reference: 1 }, { drawing: 0 }, { drawing: 1 }, { drawing: 2 }, note.comment]
  }]})));
  for (const format of ['inline', 'context', 'summary']) {
    const result = await call({ format });
    assert.deepEqual(result.notes[0].inline.filter(p => p.mark).map(p => p.mark), marks);
  }
});

test('note transforms keep sub-micrometre precision through JSON in both detail levels', async () => {
  const { scene, call } = fixture();
  const position = [-5.1600001192092896, 8.67500002, -1.30000001];
  scene.boxes[1].position = position;
  for (const format of ['summary', 'context']) {
    const note = JSON.parse(JSON.stringify(await call({ format }))).notes[0];
    assert.deepEqual(note.inline[0].ownerWorld.position, position);
  }
});

test('planar review preserves ordered references and marks without estimating a 3D camera', async () => {
  const { scene, note, call } = fixture();
  scene.webScene = { cameraSpace: '2d', camera: 'studio', durationMs: 6000, objects: [] };
  scene.cinematography = { cameras: [], shots: [] };
  note.cameraId = 'web';
  note.canvasPan = { x: .2, y: -.1 };
  const { inline, canvasPan } = (await call()).notes[0];
  assert.deepEqual(canvasPan, note.canvasPan);
  assert.equal(inline[0].ref.id, 'far');
  assert.deepEqual(inline[1].mark, note.mark);
  assert.equal(inline[1].unavailable, undefined);
  assert.equal(inline[2], ' then');
  assert.equal(inline[3].ref.id, 'near');
});

test('an implicit studio Web camera is available to annotation projection', () => {
  const { noteView } = require('../dist/node/runtime/shot-note-context');
  const { defaultWebView } = require('../dist/node/shared/web-camera');
  const scene = { webScene: { camera: 'studio', cameraSpace: '3d', mode: 'seekable', durationMs: 6000 } };
  assert.deepEqual(noteView(scene, { cameraId: 'camera-1', timeMs: 400 }), defaultWebView);
  assert.equal(noteView(scene, { cameraId: 'deleted', timeMs: 400 }), undefined);
});
