const assert = require('node:assert/strict');
const { test } = require('node:test');
const { activePreviewShot, sampleShot, shotAt, shotRanges } = require('../dist/node/shared/cinematography');
const { cinematography } = require('../dist/node/runtime/edit');

const view = { target: [0, 1, 0], distance: 10, yaw: 170, pitch: 10 };

test('an editable curve turns through a key at continuous speed without introducing camera roll', () => {
  const { cameraRoll } = require('../dist/node/shared/camera-geometry');
  const { sampleRange } = require('../dist/node/shared/camera-sequence');
  const { shotRanges } = require('../dist/node/shared/cinematography');
  const keys = [
    { at: 0, view: { ...view, yaw: 40, pitch: 33 } },
    { at: 0.49, view: { ...view, yaw: 42, pitch: 22 } },
    { at: 1, view: { ...view, yaw: -163, pitch: 18 } }
  ];
  const track = shotRanges([{ id: 'curve', cameraId: 'camera', durationMs: 3000,
    motion: 'keyframes', pathMode: 'curve', gaze: { mode: 'free' }, keys }]);
  const read = ms => sampleRange(track[0], track, view, ms, () => undefined);
  for (let ms = 0; ms <= 3000; ms += 10) {
    const pose = read(ms);
    assert.ok(Math.abs(cameraRoll(pose)) < 1e-6);
    assert.ok(pose.pitch >= 18 && pose.pitch <= 33);
  }
  const through = read(1470).yaw;
  const before = through - read(1469.9).yaw, after = read(1470.1).yaw - through;
  assert.ok(Math.abs(before - after) < 1e-5);
});

test('a baked curve with a live gaze uses only the authored roll', () => {
  const { cameraRoll, withCameraRoll } = require('../dist/node/shared/camera-geometry');
  const { sampleRange } = require('../dist/node/shared/camera-sequence');
  const { shotRanges } = require('../dist/node/shared/cinematography');
  const target = [2, 0, 1];
  const keys = [
    { at: 0, view },
    { at: 0.5, generated: true, view: withCameraRoll({ ...view, yaw: 130, pitch: 42 }, 9) },
    { at: 1, view: withCameraRoll({ ...view, yaw: 90, pitch: 30 }, 4) }
  ];
  const track = shotRanges([{ id: 'baked', cameraId: 'camera', durationMs: 2000,
    motion: 'keyframes', pathMode: 'curve', bakedAspect: 16 / 9, gaze: { mode: 'world', point: target }, keys }]);
  const midpoint = sampleRange(track[0], track, view, 1000, () => undefined);
  assert.deepEqual(midpoint.target, target);
  assert.ok(Math.abs(cameraRoll(midpoint) - 2) < 1e-6);
});
const camera = { id: 'wide', name: 'Wide', view };
const wide = { id: 'intro', durationMs: 2500, cameraId: camera.id, motion: 'hold', keys: [] };
const close = { ...wide, id: 'detail', durationMs: 1000, motion: 'push' };

test('removing an empty imported camera keeps other tracks and protects shots and pending keys', () => {
  const { removeEmptyCamera } = require('../dist/node/shared/clip-edit');
  const cameras = [camera, { ...camera, id: 'detail' }, { ...camera, id: 'orbit' }];
  const imported = { ...camera, id: 'camera1-fbx', name: 'camera1.fbx · Take 001', pending: [] };
  const shots = cameras.map(c => ({ ...wide, id: c.id, cameraId: c.id }));
  const sequence = { cameras: [...cameras, imported], shots, objects: [] };
  assert.deepEqual(removeEmptyCamera(sequence, imported.id), { ...sequence, cameras });
  assert.equal(sequence.cameras.length, 4);
  assert.equal(removeEmptyCamera(sequence, camera.id), undefined);
  assert.equal(removeEmptyCamera(sequence, 'missing'), undefined);
  const pending = { ...imported, pending: [{ time: 1000, motion: view }] };
  assert.equal(removeEmptyCamera({ cameras: [pending], shots: [] }, imported.id), undefined);
  assert.deepEqual(removeEmptyCamera({ cameras: [imported], shots: [] }, imported.id), { cameras: [], shots: [] });
});

test('timeline cuts use the incoming camera and retain the final endpoint', () => {
  const ranges = shotRanges([wide, close]);
  assert.equal(shotAt([], 0), undefined);
  assert.equal(shotAt(ranges, 2499).shot.id, wide.id);
  assert.deepEqual(shotAt(ranges, 2500), { shot: close, start: 2500, end: 3500 });
  assert.equal(shotAt(ranges, 3500).shot.id, close.id);
  assert.equal(sampleShot(close, view, 1).distance, 6);
  assert.equal(sampleShot({ ...wide, motion: 'pull' }, view, 1).distance, 16);
  assert.equal(sampleShot({ ...wide, motion: 'orbit-left' }, view, 1).yaw, 80);
  assert.equal(sampleShot({ ...wide, motion: 'orbit-right' }, view, 1).yaw, 260);
  assert.deepEqual(sampleShot(wide, view, 1), view);
});

test('camera previews end at the cut, choose the incoming shot and leave gaps empty', () => {
  const intro = shotRanges([wide]);
  const detail = shotRanges([{ ...close, startMs: 2500, durationMs: 1550, cameraId: 'second' }]);
  const preview = (track, time) => activePreviewShot(shotAt(track, time), time, track);
  assert.equal(preview(intro, 2499), intro[0]);
  assert.equal(preview(intro, 2500), intro[0]);
  assert.equal(preview(intro, 2501), undefined);
  const adjacent = shotRanges([wide, close]);
  assert.equal(preview(adjacent, 2500), adjacent[1]);
  assert.equal(preview(adjacent, 3500), adjacent[1]);
  const separated = shotRanges([wide, { ...close, startMs: 3000 }]);
  assert.equal(preview(separated, 2500), undefined);
  assert.equal(preview(separated, 2501), undefined);
  assert.equal(preview(separated, 4000), separated[1]);
  assert.equal(preview(detail, 2499), undefined);
  assert.equal(preview(detail, 2500), detail[0]);
  assert.equal(preview(detail, 4050), detail[0]);
  assert.equal(preview(intro, 4050), undefined);
  assert.equal(preview(detail, 4051), undefined);
});

test('an implicit opening station turns across ±180° and holds the final keyed pose', () => {
  const end = { target: [4, 5, 6], yaw: -170, pitch: 30, distance: 4 };
  const shot = { ...wide, motion: 'keyframes', keys: [{ at: .8, view: end }] };
  assert.deepEqual(sampleShot(shot, view, -.2), view);
  const middle = sampleShot(shot, view, .4);
  assertVector(eye(middle), eye(view).map((value, i) => (value + eye(end)[i]) / 2));
  assert.ok(Math.abs(Math.abs(middle.yaw) - 180) < 1, 'the camera should turn through the rear hemisphere');
  assertVector([middle.distance], [7]);
  assert.deepEqual(sampleShot(shot, view, 1), end);
  const first = { ...end, distance: 2 };
  shot.keys.unshift({ at: 0, view: first });
  assert.deepEqual(sampleShot(shot, view, 0), first);
  assert.equal(sampleShot(shot, view, .4).distance, 3);
});

test('camera references, key ordering and duration are validated before a sequence is committed', () => {
  const valid = { cameras: [camera], shots: [wide, close] };
  assert.deepEqual(cinematography.parse(valid), valid);
  for (const invalid of [
    { ...valid, cameras: [] },
    { ...valid, cameras: [camera, camera] },
    { ...valid, shots: [wide, wide] },
    { ...valid, shots: [{ ...wide, durationMs: -100 }] },
    { ...valid, shots: [{ ...wide, keys: [{ at: .5, view }, { at: .5, view }] }] },
    { ...valid, shots: [{ ...wide, keys: [{ at: 1.2, view }] }] },
    { ...valid, cameras: [{ ...camera, view: { ...view, distance: 0 } }] }
  ]) assert.equal(cinematography.safeParse(invalid).success, false);
});

test('camera tracks can start at a blank playhead, overlap other cameras and retain their final pose in gaps', () => {
  const { nextShotStart, timelineDuration } = require('../dist/node/shared/cinematography');
  const side = { ...camera, id: 'side' };
  const long = { ...wide, startMs: 19470, durationMs: 4000 };
  const insert = { ...close, startMs: 20000, durationMs: 1000, cameraId: 'side' };
  const later = { ...insert, id: 'end', startMs: 25000 };
  const cameras = [side, camera];
  const ranges = shotRanges([later, insert, long]);
  assert.equal(nextShotStart([], camera.id, 19470, 3000), 19470);
  assert.equal(nextShotStart(ranges, 'side', 19470, 3000), 21000);
  assert.equal(timelineDuration([]), 0);
  assert.equal(timelineDuration(shotRanges([long, insert])), 23470);
  assert.equal(shotAt(ranges, 0, cameras).shot.id, long.id);
  assert.equal(shotAt(ranges, 20000, cameras).shot.id, insert.id);
  assert.equal(shotAt(ranges, 21000, cameras).shot.id, long.id);
  assert.equal(shotAt(ranges, 24000, cameras).shot.id, long.id);
  assert.equal(shotAt(ranges, 25000, cameras).shot.id, later.id);
  assert.equal(cinematography.safeParse({ cameras, shots: [long, insert] }).success, true);
  assert.equal(cinematography.safeParse({ cameras, shots: [long, { ...insert, cameraId: camera.id }] }).success, false);
});

test('stretching a clip preserves relative motion and framing keys, including at both ends', () => {
  const framed = { ...wide, motion: 'orbit-right', framingKeys: [{ at: 0, distance: 12 }, { at: 1, distance: 4 }] };
  for (const durationMs of [100, 3000, 600000]) {
    const shot = { ...framed, startMs: 19470, durationMs };
    const time = shot.startMs + durationMs / 2;
    const pose = sampleShot(shot, view, (time - shot.startMs) / durationMs);
    assert.equal(pose.distance, 8);
    assert.equal(pose.yaw, view.yaw + 45);
    assert.equal(sampleShot(shot, view, -1).distance, 12);
    assert.equal(sampleShot(shot, view, 2).distance, 4);
  }
  assert.equal(cinematography.safeParse({ cameras: [camera], shots: [{ ...framed, framingKeys: framed.framingKeys.toReversed() }] }).success, false);
});

const { sampleRange, eye, sceneTargets } = require('../dist/node/shared/camera-sequence');
const { insertTransition, linkedSelection, removeClips, retime, dragOffset } = require('../dist/node/shared/clip-edit');
function assertVector(actual, expected, tolerance = 1e-9) {
  actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]) < tolerance, `component ${i}: ${n} vs ${expected[i]}`));
}

test('world-space gaze stays on the optical axis between unbound camera stations', () => {
  const target = [3.5, 1.64, -2];
  const keys = [[0, 0, 0], [0.5, 31, 15], [1, 64, 9]].map(([at, yaw, pitch]) => ({
    at, view: { target: [...target], yaw, pitch, distance: 8.3, fov: 31 }
  }));
  const orbit = { ...wide, gaze: { mode: 'world', point: target }, durationMs: 2400, motion: 'keyframes', keys };
  for (const shot of [
    orbit,
    { ...orbit, pathMode: 'linear' },
    { ...orbit, keys: [{ ...keys[0], outgoing: [2, 1, 0] }, ...keys.slice(1)] },
    { ...orbit, pathMode: 'curve', parameterKeys: [{ at: 0.4, y: 4 }] }
  ]) {
    const ranges = shotRanges([shot]);
    for (let ms = 0; ms <= shot.durationMs; ms += 5) {
      const pose = sampleRange(ranges[0], ranges, keys[0].view, ms, () => undefined);
      assertVector(pose.target, target);
      assert.equal(pose.fov, 31);
    }
  }
  const rotated = shotRanges([{ ...orbit, gaze: {mode:'free'}, pathMode: 'curve', parameterKeys: [{ at: 0, yaw: -40 }] }]);
  assert.equal(sampleRange(rotated[0], rotated, keys[0].view, 900, () => undefined).yaw, -40);
});

test('a free lateral move keeps its authored heading and a bound gaze follows its own target', () => {
  const start = { ...view, target: [0, 1, 0], yaw: 20 };
  const end = { ...start, target: [5, 1, 0] };
  const shot = { ...wide, motion: 'keyframes', keys: [{ at: 0, view: start }, { at: 1, view: end }] };
  const free = shotRanges([shot]);
  const bound = shotRanges([{ ...shot, keys: [shot.keys[0], { at: 1, view: { ...start, yaw: 45 } }], lookAt: 'actor' }]);
  const actor = (_, ms) => [1, 2, ms / 1000];
  for (const ms of [0, 390, 1200, 1860, 2500]) {
    const pose = sampleRange(free[0], free, start, ms, actor);
    assertVector([pose.yaw], [start.yaw]);
    assertVector(pose.target, [5 * ms / shot.durationMs, 1, 0]);
    assertVector(sampleRange(bound[0], bound, start, ms, actor).target, actor('actor', ms));
  }
});

test('free shots preserve LuxReal lens values and baked shots preserve the sampled pose', () => {
  // Captured from writeSamples + sampleClip at 8b3bea6e, with a curved path,
  // unequally spaced stations, a yaw wrap, roll, and a changing horizontal FOV.
  const views = [
    { target: [0, 1, 0], yaw: 170, pitch: 10, distance: 10, fov: 42 },
    { target: [4, 5, 6], yaw: -170, pitch: 30, distance: 4, fov: 65 },
    { target: [-1, 2, -2], yaw: -152, pitch: 52, distance: 3, fov: 31, up: [0.4, 0.8, 0.2] }
  ];
  const keys = views.map((view, i) => ({ at: [0, 0.375, 1][i], view }));
  const samples = [
    [125, [2.217751434, 3.767722860, -6.758927095], [1.304148390, 1.608626316, 1.671145953],
      [-0.005879983, 0.968868091, 0.247507674], 46.359166690],
    [1255, [0.180530309, 5.485341425, -0.922442016], [0.989085458, 3.120451262, 1.300744456],
      [0.465646151, 0.685437986, 0.559775338], 41.471967220]
  ];
  for (const authored of [keys, keys.slice(1)]) {
    const ranges = shotRanges([{ ...wide, motion: 'keyframes', durationMs: 1600, keys: authored }]);
    for (const [time, position, gaze, up, fov] of samples) {
      const pose = sampleRange(ranges[0], ranges, views[0], time, () => undefined);
      const baked = shotRanges([{ ...ranges[0].shot, keys, bakedAspect: 16 / 9 }]);
      const bakedPose = sampleRange(baked[0], baked, views[0], time, () => undefined);
      assertVector(eye(bakedPose), position);
      assertVector(bakedPose.target, gaze);
      assertVector(bakedPose.up, up);
      assertVector([pose.fov], [fov]);
    }
  }
});

test('LuxReal connected cut samples preserve both endpoints, horizontal lens interpolation and target-relative motion', () => {
  const a = { target:[0,0,0], distance:6, yaw:-35, pitch:18, fov:38, near:.1, far:200 };
  const b = { target:[1,.5,.25], distance:3.8, yaw:56, pitch:-11, fov:73, near:.05, far:400 };
  const actor = (_, ms) => {
    const u=(ms-1000)/1000;
    return [.8*Math.sin(2*Math.PI*u), .4*u*u, .32*u];
  };
  const clips = shotRanges([{ ...wide, durationMs:1000, view:a, lookAt:'actor', follow:{id:'actor',origin:[0,0,0]} },
    { ...close, motion:'hold', view:b }]);
  for (const kind of ['continuous','whip']) {
    const ranges = shotRanges(insertTransition(clips, clips[0], clips[1], kind, 'seam'));
    const seam = ranges[1];
    assertVector(eye(sampleRange(seam, ranges, view, 1000, actor)), eye(a));
    assert.deepEqual(sampleRange(seam, ranges, view, 2000, actor), b);
    const mid = sampleRange(seam,ranges,view,1500,actor);
    // Values from LuxReal compileTransitionSteps at the absolute 15th frame.
    assertVector(eye(mid), [.40972023075199404, kind==='continuous'?.7145138919094072:.814513891909407, 3.505125682864656]);
    assertVector(mid.target,[.5,.15,.125]);
    assertVector([mid.fov,mid.near,mid.far],[53.90994329514391,.075,300]);
  }
});

test('fixed shot lens keys zoom without moving its eye, and a bound gaze uses the subject center', () => {
  const shot = {...wide,view:{...view,fov:65},framingKeys:[{at:1,fov:25}],lookAt:'subject'};
  const [range] = shotRanges([shot]);
  const targets = sceneTargets({boxes:[{objectId:'subject',position:[8,1,-3],size:[1,2,3]}]});
  const pose = sampleRange(range,[range],view,wide.durationMs/2,targets);
  assert.equal(pose.fov,25);
  assert.deepEqual(pose.target,[8,1,-3]);
  assertVector(eye(pose),eye(view));
  assert.ok(cinematography.safeParse({cameras:[camera],shots:[shot]}).success);
});

test('transition insertion, linked motion, batch speed and deletion retain track adjacency', () => {
  const side = {...camera,id:'side'};
  const sideClip={...close,id:'sideShot',cameraId:'side',startMs:4000};
  const ranges=shotRanges([wide,close,sideClip]);
  const inserted=insertTransition(ranges,ranges[0],ranges[1],'whip','seam');
  const sequence={cameras:[camera,side],shots:inserted};
  const restored=cinematography.parse(JSON.parse(JSON.stringify(sequence)));
  assert.deepEqual(restored,sequence);
  const grouped=shotRanges(restored.shots);
  const seam=grouped.find(r=>r.shot.id==='seam');
  assert.equal(seam.start,2500);
  assert.equal(grouped.find(r=>r.shot.id==='detail').start,3500);
  assert.equal(grouped.find(r=>r.shot.id==='sideShot').start,4000);
  const linked=linkedSelection(grouped,new Set(['detail']));
  assert.deepEqual([...linked].sort(),['detail','intro','seam']);
  assert.equal(dragOffset(grouped,linked,101,10,2600),100);
  assert.equal(dragOffset(grouped,linked,-500,0,0),0);
  const obstacle={...wide,id:'fixed',startMs:5000};
  assert.equal(dragOffset(shotRanges([...inserted,obstacle]),linked,800,0,0),500);
  const faster=retime(grouped,new Map([['intro',1250],['detail',500]]),2);
  assert.ok(cinematography.safeParse({...sequence,shots:faster}).success);
  const ordinary=removeClips(shotRanges(faster),new Set(['seam']));
  assert.deepEqual(ordinary.map(s=>[s.id,s.startMs]),[['intro',0],['detail',1250],['sideShot',4000]]);
  assert.equal(cinematography.safeParse({...sequence,shots:inserted.filter(s=>s.id!=='intro')}).success,false);
  assert.ok(cinematography.safeParse({...sequence,shots:removeClips(grouped,new Set(['intro']))}).success);
});

test('continuous framing protects a bound subject where a whip preserves the off-screen gaze', () => {
  const a = { target:[0,0,0], distance:6, yaw:-35, pitch:18, fov:38, near:.1, far:200 };
  const b = { target:[5,1,0], distance:3.8, yaw:151, pitch:-11, fov:73, near:.05, far:400 };
  const actor = (_, ms) => {
    const t=(ms-1000)/1000;
    return [.8*Math.sin(t*2*Math.PI),.4*t*t,.32*t];
  };
  const dimensions=sceneTargets({boxes:[{objectId:'actor',position:[0,0,0],size:[1,2,1]}]}).bounds('actor',0);
  actor.bounds=(id,t)=>{
    const offset=dimensions.center.clone().set(...actor(id,t));
    return {...dimensions,center:offset,corners:dimensions.corners.map(p=>p.clone().add(offset)),
      region:dimensions.region.map(p=>p.clone().add(offset))};
  };
  const clips = shotRanges([{ ...wide, durationMs:1000, view:a, lookAt:'actor', follow:{id:'actor',origin:[0,0,0]} },
    { ...close, motion:'hold', view:b }]);
  for (const kind of ['continuous','whip']) {
    const ranges = shotRanges(insertTransition(clips,clips[0],clips[1],kind,'seam'));
    const pose = sampleRange(ranges[1],ranges,a,1500,actor);
    // LuxReal reference compiler, observed halfway through each connected transition.
    assertVector(pose.target,kind==='continuous'?[0,.1,.16]:[2.5,.4,0]);
    assertVector([pose.near,pose.far],[kind==='continuous'?.075:.001,300]);
  }
});

test('shooting requests capture the shot in a floating preview until the user expands it', () => {
  const { previewPresentation } = require('../dist/node/shared/preview-layout');
  assert.deepEqual(previewPresentation('shooting'), { layout: 'dual', captureFromShot: true });
  assert.deepEqual(previewPresentation('shooting', true), { layout: 'shooting', captureFromShot: true });
  for (const layout of ['editor', 'dual']) {
    assert.deepEqual(previewPresentation(layout, true), { layout, captureFromShot: false });
  }
});

test('the docked preview grows toward its right and bottom edges and fits inside the editor', () => {
  const { floatingPreviewSize, resizePreviewWidth, PREVIEW_HEADER_HEIGHT, PREVIEW_INSET } =
    require('../dist/node/shared/preview-layout');
  const aspect = 16 / 9;
  const insets = { width: 12, height: 12 };
  const space = { width: 1000, height: 640 };
  const size = floatingPreviewSize(space, 320, aspect, PREVIEW_HEADER_HEIGHT, insets);
  assert.equal(size.width, 320);
  assert.equal(resizePreviewWidth(size.width, aspect, 'right', { x: 80, y: 45 }), 400);
  assert.equal(resizePreviewWidth(size.width, aspect, 'bottom', { x: 80, y: 45 }), 400);
  assert.equal(resizePreviewWidth(size.width, aspect, 'corner', { x: 80, y: 45 }), 400);
  assert.equal(resizePreviewWidth(size.width, aspect, 'corner', { x: -80, y: -45 }), 240);
  const narrow = { width: 140, height: 90 };
  const clamped = floatingPreviewSize(narrow, 400, 9 / 16, PREVIEW_HEADER_HEIGHT, insets);
  assert.ok(clamped.width + 2 * PREVIEW_INSET <= narrow.width);
  assert.ok(clamped.height + 2 * PREVIEW_INSET <= narrow.height);
});

test('deleting a key preserves the owning clip, its other lane and its connected transition', () => {
  const { removeKeyframe, insertTransition } = require('../dist/node/shared/clip-edit');
  const keyed = { ...wide, motion: 'keyframes', keys: [{ at: .5, view }], framingKeys: [{ at: .5, fov: 32 }] };
  const ranges = shotRanges([keyed, close]);
  const shots = insertTransition(ranges, ranges[0], ranges[1], 'whip', 'seam');
  for (const lane of ['motion', 'framing']) {
    const edited = removeKeyframe(shots, keyed.id, lane, .5);
    assert.deepEqual(edited.map(s => s.id), shots.map(s => s.id));
    assert.deepEqual(edited[0].keys, lane === 'motion' ? [] : keyed.keys);
    assert.deepEqual(edited[0].framingKeys, lane === 'framing' ? [] : keyed.framingKeys);
    assert.equal(cinematography.safeParse({ cameras: [camera], shots: edited }).success, true);
    assert.equal(removeKeyframe(edited, keyed.id, lane, .5), undefined);
  }
});

test('switching either transition resets its recommendation, restores the detached source and never shifts other cameras', () => {
  const { switchTransition,restoreSource,retime }=require('../dist/node/shared/clip-edit');
  const { bakeShot }=require('../dist/node/shared/camera-sequence');
  const side={...wide,id:'other',cameraId:'other',startMs:2900};
  const original=shotRanges([wide,close,side]);
  for(const kind of ['continuous','whip']) {
    let ranges=shotRanges(insertTransition(original,original[0],original[1],kind,'join'));
    ranges=shotRanges(retime(ranges,new Map([['join',1555]])));
    const cut=ranges.find(r=>r.shot.id==='join');
    assert.equal(cut.shot.rate,undefined);
    assert.equal(cut.end,4055);
    const edited=shotRanges(switchTransition(ranges,cut,kind==='whip'?'continuous':'whip'));
    assert.equal(edited.find(r=>r.shot.id===close.id).start,3500);
    assert.equal(edited.find(r=>r.shot.id==='other').start,2900);
    const free=bakeShot(cut,ranges,view,()=>undefined,16/9);
    const trimmed=shotRanges(ranges.map(r=>r===cut?{...free,startMs:2600,durationMs:500}:{...r.shot,startMs:r.start}));
    const restored=shotRanges(restoreSource(trimmed,trimmed.find(r=>r.shot.id==='join')));
    const restoredCut=restored.find(r=>r.shot.id==='join');
    assert.deepEqual([restoredCut.start,restoredCut.end,restoredCut.shot.transition.kind],[2500,4055,kind]);
    assert.ok(cinematography.safeParse({cameras:[camera,{...camera,id:'other'}],shots:restored.map(r=>r.shot)}).success);
  }
});

test('dropping either transition on either edge of a gap fill reuses its ID, duration and neighbors', () => {
  const { validSeam }=require('../dist/node/shared/clip-edit');
  const fill={...wide,id:'bridge',startMs:2500,durationMs:1780,gapFill:{from:wide.id,to:close.id,followEndpoints:false}};
  const ranges=shotRanges([wide,fill,{...close,startMs:4280}]);
  for(const kind of ['continuous','whip']) for(const i of [0,1]){
    const next=shotRanges(insertTransition(ranges,ranges[i],ranges[i+1],kind,'unused'));
    assert.deepEqual(next.map(r=>[r.start,r.end,r.shot.id]),ranges.map(r=>[r.start,r.end,r.shot.id]));
    assert.deepEqual(next[1].shot.transition,{kind,from:wide.id,to:close.id});
    assert.equal(next[1].shot.gapFill,undefined);
  }
  const broken=shotRanges([wide,fill,{...close,startMs:4400}]);
  assert.equal(validSeam(broken,broken[0],broken[1]),false);
});

test('pending motion and framing nodes survive reload and form a free clip only in the same gap', () => {
  const {recordPending}=require('../dist/node/shared/pending-camera-keys');
  const wall=shotRanges([{...wide,startMs:900,durationMs:200}]);
  const first=recordPending(camera,wall,350,'motion',view,'unused');
  assert.equal(first.shot,undefined);
  const other=recordPending(first.camera,wall,1350,'framing',{...view,fov:60},'unused');
  assert.equal(other.shot,undefined);
  const reloaded=cinematography.parse(JSON.parse(JSON.stringify({cameras:[other.camera],shots:wall.map(r=>r.shot)})));
  const done=recordPending(reloaded.cameras[0],wall,850,'motion',{...view,yaw:2},'manual');
  assert.equal(done.shot.startMs,350);
  assert.equal(done.shot.durationMs,500);
  assert.deepEqual(done.shot.keys.map(k=>k.at),[0,1]);
  assert.deepEqual(done.camera.pending.map(k=>k.time),[1350]);
});

test('recorded object and part transforms drive camera targets at the same time as exported geometry', () => {
  const {setObjectKey,objectFrames}=require('../dist/node/shared/object-animation');
  let tracks=[];
  for(const time of [0,1000]){
    tracks=setObjectKey(tracks,'actor',undefined,time,{position:[time/100,0,0],rotation:[0,0,0]});
    tracks=setObjectKey(tracks,'actor','head',time,{position:[0,time/500,0],rotation:[0,0,0]});
  }
  const scene={cinematography:{objects:tracks,cameras:[camera],shots:[]},modeling:{objects:[{
    objectId:'actor',position:[0,0,0],rotation:[0,0,0],parts:[{key:'head',color:'#ffffff',geometry:{kind:'primitive',form:'sphere',size:[1,1,1]}}]
  }]}};
  const targets=sceneTargets(scene);
  assertVector(targets('actor',500),[5,0,0]);
  assertVector(targets.bounds('actor',500,'head').center.toArray(),[5,1,0]);
  assert.deepEqual(objectFrames(tracks,500).map(k=>k.position),[[5,0,0],[0,1,0]]);
});

test('deleting a grouped parameter key only clears its own lane',()=>{
  const {removeKeyframe}=require('../dist/node/shared/clip-edit');
  const shot={...wide,parameterKeys:[{at:.5,x:10,pitch:30}]};
  assert.deepEqual(removeKeyframe([shot],shot.id,'motion',.5)[0].parameterKeys,[{at:.5,pitch:30}]);
  assert.deepEqual(removeKeyframe([shot],shot.id,'framing',.5)[0].parameterKeys,[{at:.5,x:10}]);
});

test('removing a neighbor deletes the dependent transition without closing time on the remaining shots',()=>{
  const {removeClips,stretchLimits}=require('../dist/node/shared/clip-edit');
  const ordinary=shotRanges([wide,close]);
  const joined=shotRanges(insertTransition(ordinary,ordinary[0],ordinary[1],'continuous','join'));
  const unchanged=removeClips(joined,new Set([wide.id]));
  assert.deepEqual(unchanged.map(s=>[s.id,s.startMs]),[[close.id,3500]]);
  const obstacle={...wide,id:'fixed',startMs:5000};
  const all=shotRanges([...joined.map(r=>r.shot),obstacle]);
  const limits=stretchLimits(all,all[0],'right');
  assert.deepEqual([...limits.shift],['join',close.id]);
  assert.equal(limits.space,500);
});

test('changing a linked shot aspect keeps horizontal FOV and forbids a mixed-aspect transition',()=>{
  const {aspectShot,connectedAspects}=require('../dist/node/shared/shot-aspect');
  const ordinary=shotRanges([wide,close]);
  const ranges=shotRanges(insertTransition(ordinary,ordinary[0],ordinary[1],'continuous','join'));
  const ids=connectedAspects(ranges,close.id);
  assert.equal(ids.size,3);
  const changed=ranges.map(r=>aspectShot(r.shot,{...view,fov:60},16/9,1));
  assert.ok(Math.abs(Math.tan(changed[0].view.fov*Math.PI/360)-Math.tan(Math.PI/6)*16/9)<1e-12);
  assert.ok(cinematography.safeParse({cameras:[camera],shots:changed}).success);
  assert.equal(cinematography.safeParse({cameras:[camera],shots:[changed[0],ranges[1].shot,changed[2]]}).success,false);
});

test('changing the sequence aspect covers every camera and keeps linked and locked shots intact', () => {
  const { aspectSequence, aspectView } = require('../dist/node/shared/shot-aspect');
  const aspect = 21 / 9;
  const track = shotRanges([wide, close]);
  const linked = insertTransition(track, track[0], track[1], 'continuous', 'join');
  const cameraWithPending = { ...camera, aspect: 16 / 9, pending: [{ time: 20000, framing: { ...view, fov: 56 } }] };
  const other = { ...camera, id: 'other', aspect: 4 / 3, view: { ...view, fov: 40 } };
  const empty = { ...camera, id: 'empty' };
  const alreadyWide = { id: 'already-wide', cameraId: other.id, motion: 'hold', keys: [], durationMs: 1200, aspect, sourceLocked: true };
  const sequence = { cameras: [cameraWithPending, other, empty], shots: [...linked, alreadyWide] };
  const changed = aspectSequence(sequence, aspect);
  assert.ok(changed.cameras.every(item => item.aspect === aspect));
  assert.ok(changed.shots.every(item => item.aspect === aspect));
  assert.deepEqual(shotRanges(changed.shots).map(({ start, end }) => [start, end]),
    shotRanges(sequence.shots).map(({ start, end }) => [start, end]));
  assert.deepEqual(changed.shots.find(shot => shot.id === 'join').transition, linked.find(shot => shot.id === 'join').transition);
  assert.equal(changed.shots.at(-1).sourceLocked, true);
  assert.ok(Math.abs(changed.shots.at(-1).view.fov - other.view.fov) < 1e-10);
  assert.equal(changed.cameras[0].pending[0].framing.fov, aspectView(cameraWithPending.pending[0].framing, 16 / 9, aspect).fov);
  assert.ok(cinematography.safeParse(changed).success);
});

test('inspector retiming respects a gap after the edit and stops ripple at the next station group', () => {
  const clip=(id,startMs,groupId)=>({...wide,id,startMs,durationMs:1000,groupId});
  const ranges=shotRanges([clip('a',0),clip('b',1000),clip('c',2500),clip('station',4000,'group'),clip('d',5000)]);
  const starts=id=>retime(ranges,new Map([[id,1200]])).map(s=>s.startMs);
  assert.deepEqual(starts('a'),[0,1200,2700,4000,5000]);
  assert.deepEqual(starts('b'),[0,1000,2500,4000,5000]);
});

test('station placement keeps the previous elevation and slides along the 100 m perspective limit', () => {
  const {shotPlacementPoint,perspectivePlacementBoundaryPoint}=require('../dist/node/shared/station-placement');
  const origin={x:1,y:10,z:2}, height=2;
  assert.deepEqual(shotPlacementPoint(origin,{x:.6,y:-.8,z:0},height),{x:7,y:2,z:2});
  assert.equal(shotPlacementPoint(origin,{x:1,y:-.003,z:0},height),undefined);
  assert.equal(shotPlacementPoint(origin,{x:0,y:1,z:0},height),undefined);
  const edge=row=>perspectivePlacementBoundaryPoint(origin,{x:1,y:-1,z:.25},{x:1,y:1,z:.25},row,
    {height,clip:{near:.01,far:1000,forward:{x:1,y:0,z:0}}});
  const point=edge(.8);
  assert.deepEqual(point,edge(.99));
  assert.equal(point.y,height);
  const distance=Math.hypot(point.x-origin.x,point.y-origin.y,point.z-origin.z);
  assert.ok(distance>99.99 && distance<=100);
});

test('both transitions retain a shot-specific rectification switch through playback and detachment', () => {
  const { bakeShot }=require('../dist/node/shared/camera-sequence');
  for (const kind of ['continuous','whip']) {
    const track=shotRanges([wide,close]);
    const sequence=insertTransition(track,track[0],track[1],kind,'join').map(s=>s.id==='join'?{...s,view:{...view,rectified:false}}:s);
    const ranges=shotRanges(sequence),cut=ranges.find(r=>r.shot.id==='join'),camera={...view,rectified:true};
    const targets=()=>undefined;
    for (const ms of [cut.start,(cut.start+cut.end)/2,cut.end])
      assert.equal(sampleRange(cut,ranges,camera,ms,targets).rectified,false);
    assert.equal(bakeShot(cut,ranges,camera,targets).view.rectified,false);
  }
});

test('sampling reports the first unresolved millisecond and keeps both endpoints', t => {
  const { compileSamples } = require('../dist/node/shared/camera-samples');
  const warn = t.mock.method(console, 'warn', () => {});
  const evaluate = ms => ({ ...view, target: [Math.sin(ms * Math.PI), 0, 0] });
  const samples = compileSamples(2, evaluate, 16 / 9, 9500);
  assert.equal(warn.mock.callCount(), 1);
  assert.deepEqual(warn.mock.calls[0].arguments[1], {
    startMs: 9500, durationMs: 2, intervalMs: [9500, 9501]
  });
  assert.deepEqual(samples.map(key => key.at), [0, .5, 1]);
  assert.deepEqual(samples.at(-1).view, evaluate(2));
  compileSamples(1, () => view, 16 / 9);
  assert.equal(warn.mock.callCount(), 1, 'a stationary camera needs no precision warning');
});

test('free turns and inspector rotation carry angular velocity through a wrapped key', () => {
  const base = { ...view, yaw: 160, pitch: 0 };
  const yaws = [160, -175, -108, -108];
  const at = [0, 0.25, 0.75, 1];
  const keys = at.map((time, i) => ({ at: time, view: { ...base, yaw: yaws[i] } }));
  for (const shot of [
    { ...wide, motion: 'keyframes', keys },
    { ...wide, parameterKeys: at.map((time, i) => ({ at: time, yaw: yaws[i] })) }
  ]) {
    const ranges = shotRanges([shot]);
    const yaw = ms => sampleRange(ranges[0], ranges, base, ms, () => undefined).yaw;
    const mid = at[1] * shot.durationMs;
    const delta = (a,b) => ((a - b + 540) % 360) - 180;
    assert.ok(Math.abs(delta(yaw(mid), yaws[1])) < 1e-8, 'the authored yaw must be reached at the original time');
    assert.ok(Math.abs(delta(yaw(mid + .1), yaw(mid)) - delta(yaw(mid), yaw(mid - .1))) < 1e-5);
    assert.ok(Math.abs(delta(yaw(2250), yaw(2500))) < 1e-8, 'repeated yaw keys must hold');
  }
});

test('continuous transitions carry a landmark screen position and scale through both joins', () => {
  const pose = (x, zoom) => ({ target: [x, 0, 0], yaw: 0, pitch: 0, distance: 8, fov: zoom });
  const clip = (id, from, to) => ({
    ...wide, id, motion:'keyframes', durationMs:1000, keys:[{at:0,view:from},{at:1,view:to}]
  });
  const clips = shotRanges([clip('a',pose(-2,52),pose(-1,47)), clip('b',pose(0,39),pose(1,36))]);
  const ranges = shotRanges(insertTransition(clips, clips[0], clips[1], 'continuous','join'));
  const targets = () => undefined;
  function screen(range, ms) {
    const camera = sampleRange(range, ranges, view, ms, targets);
    const scale = 1 / (camera.distance * Math.tan(camera.fov * Math.PI / 360));
    return [(0 - eye(camera)[0]) * scale, scale];
  }
  for (const [left, right] of [[ranges[0],ranges[1]], [ranges[1],ranges[2]]]) {
    const boundary = right.start;
    const middle = screen(right,boundary);
    assertVector(screen(left,boundary), middle);
    const prev = screen(left,boundary - 1000/30), next = screen(right,boundary + 1000/30);
    for (const [i,value] of middle.entries())
      assert.ok(Math.abs(next[i] + prev[i] - 2 * value) < 0.002, 'join must carry screen movement and scale');
  }
});
