const { test } = require('node:test');
const assert = require('node:assert/strict');
const { webFrame } = require('../dist/node/shared/web-frame');
const { cinematography } = require('../dist/node/runtime/edit');
const { webManifest } = require('../dist/node/shared/web-scene');
const { webBindingError } = require('../dist/node/shared/web-scene');
const { applyWebEdit } = require('../dist/node/runtime/web-scene-edit');
const webScene = webManifest.parse({ version: 1, width: 100, height: 100, durationMs: 15000, objects: [{
  objectId: 'body', name: 'Body', actions: ['bend', 'light'].map(channel => ({ id: channel, channel, name: channel, durationMs: 2000 }))
}] });
const track = { id: 'body', keys: [0, 10000].map(time => ({ time, position: [time / 1000, 0, 0], rotation: [0, 0, 0] })),
  clips: ['bend', 'light'].map(id => ({ id, actionId: id, webChannel: id, startMs: 8000, durationMs: 4000 })) };
const sequence = { cameras: [], shots: [], objects: [track] };
const scene = { boxes: [], webScene: { ...webScene, sourceHash: '0'.repeat(64) }, cinematography: sequence };

test('Web actions use local time, disjoint channels, reset and reanchored root paths', () => {
  cinematography.parse(sequence);
  assert.equal(webBindingError(scene), undefined);
  const frame = webFrame(scene, 9000);
  assert.deepEqual(frame.actions.map(a => a.localMs), [500, 500]);
  assert.equal(frame.objects[0].position[0], 9);
  assert.equal(webFrame(scene, 12000).actions.length, 0);
  const next = structuredClone(scene);
  applyWebEdit(next, { changes: [{ objectId: 'body', position: [0, 5, 0] }] });
  assert.deepEqual(webFrame(next, 9000).objects[0].position, [9, 5, 0]);
  const conflict = structuredClone(sequence);
  conflict.objects[0].clips[1].webChannel = 'bend';
  assert.throws(() => cinematography.parse(conflict), /overlap/);
});

test('shared clip controls retime Web channels independently, preserve trims and enforce delivery bounds', () => {
  const { characterRate, retimeCharacterClips } = require('../dist/node/shared/character-clip-timing');
  const { insertCharacterAction } = require('../dist/node/shared/character-motion-edit');
  const source = webScene.objects[0];
  const trimmed = { ...track.clips[0], sourceWindow: { start: 0.25, end: 0.75 } };
  const root = { ...track, clips: [trimmed, track.clips[1]] };
  const ref = { id: root.id, clipId: trimmed.id };
  const retime = (value, item = root) => retimeCharacterClips([item], [ref], value, 9000, [source], 15000);
  assert.equal(characterRate([root], ref, [source]), 0.25);
  const result = retime(2);
  assert.equal(result.time, 8125);
  assert.equal(result.tracks[0].clips[0].durationMs, 500);
  assert.equal(result.tracks[0].clips[1], root.clips[1]);
  assert.equal(result.tracks[0].keys, root.keys);
  const updated = { ...scene, cinematography: { ...sequence, objects: result.tracks } };
  const before = { ...scene, cinematography: { ...sequence, objects: [root] } };
  assert.equal(webFrame(updated, result.time).actions[0].localMs, webFrame(before, 9000).actions[0].localMs);
  assert.equal(webBindingError(updated), undefined);
  assert.equal(retime({ durationMs: 7001 }), undefined);
  const inserted = insertCharacterAction({ ...root, clips: [trimmed] }, source.actions[1], 8000, 'new');
  assert.equal(inserted.clip.startMs, 8000);
  assert.equal(inserted.track.clips[1].webChannel, 'light');
  const blocked = insertCharacterAction(root, source.actions[0], 8000, 'next');
  assert.equal(blocked.clip.startMs, 12000);
  assert.equal(retime({ durationMs: 4500 }, blocked.track), undefined);
  assert.equal(retime({ durationMs: 3000 }, { ...root, hidden: true }), undefined);
});

test('trimming at the playhead keeps the same animation phase for implicit and explicit speeds', () => {
  const { trimActionClip } = require('../dist/node/shared/object-timeline-edit');
  const local = (clip, time) => webFrame({ ...scene, cinematography: {
    ...sequence, objects: [{ ...track, clips: [clip] }]
  } }, time).actions[0].localMs;
  for (const playbackRate of [undefined, 0.25]) {
    const clip = { ...track.clips[0], playbackRate, sourceWindow: { start: 0.25, end: 0.75 } };
    const left = trimActionClip(clip, 9000, 'start');
    const both = trimActionClip(left, 11000, 'end');
    assert.equal(both.startMs, 9000);
    assert.equal(both.durationMs, 2000);
    assert.deepEqual(both.sourceWindow, { start: 0.375, end: 0.625 });
    assert.equal(local(both, 9750), local(clip, 9750));
    assert.equal(trimActionClip(clip, 8000, 'start'), undefined);
    assert.equal(trimActionClip(clip, 12000, 'end'), undefined);
  }
});
