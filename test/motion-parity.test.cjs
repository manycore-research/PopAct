const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { sampleRange, sceneTargets, surfaceGaze, bakeShot } = require('../dist/node/shared/camera-sequence');
const { shotRanges } = require('../dist/node/shared/cinematography');
const { eye, orientation, withCameraRoll, cameraRoll } = require('../dist/node/shared/camera-geometry');
const { objectPose, actionSourceTime } = require('../dist/node/shared/object-animation');
const { reanchorTrajectory } = require('../dist/node/shared/character-trajectory');
const { Vec3, Quat } = require('../dist/node/shared/spatial-math');
const { cinematography } = require('../dist/node/runtime/edit');
const { encodeScene } = require('../dist/node/runtime/scene-file');
const { loadProject } = require('../dist/node/runtime/project');

const view = { target:[0,0,0], yaw:0, pitch:0, distance:10, fov:45 };
const camera = { id:'c', name:'Camera', view };
const shot = { id:'s', cameraId:'c', durationMs:1000, motion:'hold', keys:[] };
const targets = sceneTargets({boxes:[]});
function at(clip, ms, lookup = targets, aspect = 16/9) {
  const ranges = shotRanges([clip]);
  return sampleRange(ranges[0], ranges, view, ms, lookup, aspect);
}
function near(value, expected, epsilon = 1e-7) {
  assert.ok(Math.abs(value - expected) < epsilon, 'Expected ' + value + ' to be within ' + epsilon + ' of ' + expected);
}
function vector(value, expected, epsilon) {
  value.forEach((v, i) => near(v, expected[i], epsilon));
}

test('free, world-locked and object-locked shots carry roll continuously through a turn', () => {
  const end = withCameraRoll(view, 90);
  const keys = [{ at:0, view }, { at:1, view:end }];
  const clip = { ...shot, motion:'keyframes', keys };
  for (const binding of [{}, { gaze:{mode:'world', point:[2,3,1]} }, {lookAt:'moving'}]) {
    for (const ms of [999,125,1000,0,500,250]) {
      const pose = at({...clip, ...binding}, ms, (_, t) => [4 - t/500, 1 + t/100, -2]);
      near(cameraRoll(pose), 90 * ms / 1000);
    }
  }
  const turning = {...view, yaw:90};
  const sample = last => at({...clip, keys:[keys[0], {at:1, view:last}]}, 275);
  const unchanged = sample(turning), nudged = sample({...turning, target:[1e-7, 0, 0]});
  vector(unchanged.target, nudged.target, 2e-7);
  assert.ok(Math.hypot(...unchanged.target) > 0.5, 'Free turn should retain its interpolated heading');
});

test('dragged gaze follows the model matrix, switches objects and freezes on a world drop', () => {
  const lookup = sceneTargets({
    boxes:[{objectId:'actor', position:[1,0,0], size:[2,3,4]}, {objectId:'other',position:[9,0,0],size:[1,1,1]}],
    cinematography:{objects:[{id:'actor',keys:[
      {time:0,position:[1,0,0],rotation:[0,0,0]}, {time:1000,position:[5,2,-1],rotation:[0,90,0]}
    ]}]}
  });
  const center = surfaceGaze({}, lookup, 0, [2,0,0], 'actor');
  vector(center.gaze.point, [0,0,0]);
  const bound = surfaceGaze(center, lookup, 0, [2,0,0], 'actor');
  vector(bound.gaze.point, [.5,0,0]);
  vector(at({...shot,...bound}, 1000, lookup).target, [5,2,-2]);
  vector(surfaceGaze(bound, lookup, 1000, [9,1,2], 'other').gaze.point, [0,0,0]);
  const detached = surfaceGaze(bound, lookup, 1000, [7,1,-2]);
  for (const ms of [1000,0,300]) vector(at({...shot,...detached}, ms, lookup).target, [7,1,-2]);
});

function screenPoint(pose, point) {
  const ray = new Vec3(...point).sub(new Vec3(...eye(pose)));
  if (pose.rectified) {
    const yaw = pose.yaw * Math.PI / 180, tan = Math.tan(pose.fov * Math.PI / 360);
    const depth = -ray.x * Math.sin(yaw) - ray.z * Math.cos(yaw);
    return [(ray.x * Math.cos(yaw) - ray.z * Math.sin(yaw)) / depth / tan,
      (ray.y / depth + Math.tan(pose.pitch * Math.PI/180)) / tan];
  }
  const local = orientation(pose).invert().transformVector(new Vec3(ray.x, -ray.z, ray.y));
  const depth = -local.z * Math.tan(pose.fov * Math.PI / 360);
  return [local.x / depth, local.y / depth];
}

test('off-center subject keeps its opening composition through camera motion and zoom, including baked playback', () => {
  const lookup = (_, ms) => [2 + ms/400, 1 - ms/3000, 0];
  const clip = {...shot, startMs:300, motion:'push', lookAt:'actor', preserveComposition:true,
    framingKeys:[{at:0,fov:65},{at:1,fov:30}], parameterKeys:[{at:0,x:1},{at:1,x:-2}]};
  for (const rectified of [false,true]) {
    clip.view = withCameraRoll({...view,pitch:15,rectified},17);
    const ranges = shotRanges([clip]);
    const baked = bakeShot(ranges[0], ranges, view, lookup);
    const opening = screenPoint(at(clip,300,lookup), lookup('',300));
    assert.ok(Math.abs(opening[0]) > 0.1);
    for (const ms of [1300,599,1100,301,800]) {
      const pose = at(clip,ms,lookup);
      vector(screenPoint(pose,lookup('',ms)), opening);
      if (!rectified) near(cameraRoll(pose),17);
      vector(screenPoint(at(baked,ms,lookup),lookup('',ms)), opening, 0.002);
    }
  }
});

test('lens keys interpolate horizontal angle for square, landscape and portrait framing', () => {
  const clip = {...shot,framingKeys:[{at:.2, fov:30},{at:.8, fov:90}]};
  for (const aspect of [1,16/9,9/16]) {
    const horizontal = fov => Math.atan(Math.tan(fov * Math.PI/360) * aspect);
    for (const easing of ['linear','smooth']) {
      const blend = easing === 'smooth' ? .15625 : .25;
      const pose = at({...clip, lensEasing:easing},350,targets,aspect);
      near(horizontal(pose.fov), horizontal(30) * (1-blend) + horizontal(90) * blend);
      near(at(clip,0,targets,aspect).fov,30);
      near(at(clip,1000,targets,aspect).fov,90);
    }
  }
});

test('continuous zoom carries speed through a timed lens key and holds a repeated value', () => {
  const frames = [{at:0,fov:30}, {at:.4,fov:55}, {at:.8,fov:80}, {at:1,fov:80}];
  for (const clip of [
    {...shot, framingKeys:frames},
    {...shot, motion:'keyframes', keys:frames.map(({at,fov}) => ({at, view:{...view,fov}}))}
  ]) {
    const zoom = {...clip, lensEasing:'continuous'};
    const sample = ms => at(zoom, ms).fov;
    const left = sample(400) - sample(399);
    const right = sample(401) - sample(400);
    assert.ok(left > .02 && Math.abs(left - right) < .001, 'The through key must keep moving at matching speeds');
    near(sample(400), 55);
    near(sample(950), 80);
    assert.ok(at({...clip, lensEasing:'smooth'}, 401).fov - 55 < .001, 'Legacy smooth stops at each key');
  }
});

test('object rotation takes the short arc, explicitly authored turns survive a rotated placement, and stops hold heading', () => {
  const pose = rotation => ({position:[0,0,0],rotation});
  const keys = [ {time:0, ...pose([0,0,0])}, {time:1000, ...pose([90,90,0])} ];
  const midpoint = new Quat().setFromEulerAngles(...objectPose({keys},500).rotation);
  const expected = new Quat(1/Math.sqrt(12),1/Math.sqrt(12),-1/Math.sqrt(12),Math.sqrt(.75));
  near(Math.abs(midpoint.dot(expected)),1);
  const spin = {id:'spinner',rotationMode:'euler',keys:[keys[0],{time:1000,...pose([0,720,0])}]};
  const moved = reanchorTrajectory(spin, pose([0,0,0]),pose([0,15,0]));
  near(objectPose(moved,750).rotation[1],555);
  const path = {facePath:true,pathMode:'linear',keys:[[0,0,0],[2,0,0],[2,0,0],[2,4,0],[2,4,2]].map((position,i) =>
    ({position,time:i*100,rotation:[0,15,0]}))};
  for (const [ms,yaw] of [[245,90],[400,0],[150,90],[90,90],[290,90],[300,0]]) near(objectPose(path,ms).rotation[1],yaw);
});

test('trimmed action clocks clamp the timeline sample before applying source offset and speed', () => {
  const clip = {id:'run', actionId:'walk',startMs:100,durationMs:500,sourceWindow:{start:.25,end:.75},playbackRate:2};
  for (const [ms,source] of [[0,500],[100,500],[350,1000],[600,1500],[2300,1500],[110,520]])
    near(actionSourceTime(clip,2000,ms),source);
  near(actionSourceTime({...clip,playbackRate:undefined,sourceWindow:undefined},2000,350),250);
  for (const sourceWindow of [{start:.6,end:.2},{start:.3,end:.3},{start:0,end:1.1}])
    assert.equal(cinematography.safeParse({cameras:[camera],shots:[],objects:[{id:'actor',keys:[],clips:[{...clip,sourceWindow}]}]}).success,false);
});

test('saved gaze survives coordinate conversion and old files keep their implicit fixation after resaving', async t => {
  const dir = await mkdtemp(join(tmpdir(),'studio-gaze-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const path = join(dir,'project.json');
  const clip = {...shot,motion:'keyframes',keys:[{at:0,view},{at:1,view:{...view,yaw:65}}]};
  const project = {schemaVersion:1,name:'Test',projectId:'test',revision:0,boxes:[],cinematography:{cameras:[camera],shots:[clip]}};
  const reopen = async file => { await writeFile(path,JSON.stringify(file)); return loadProject(path); };
  const oldV2 = encodeScene(project);
  delete oldV2.scenes.main.timeline.gazeVersion;
  for (const old of [project,oldV2]) {
    const migrated = await reopen(old);
    const [legacy] = migrated.cinematography.shots;
    assert.equal(legacy.gaze.mode,'world');
    vector(at(legacy,350).target,view.target);
    assert.deepEqual((await reopen(encodeScene(migrated))).cinematography.shots[0],legacy);
  }
  project.cinematography.shots = [{...clip, keys:clip.keys.slice(1)}];
  const [implicit] = (await reopen(project)).cinematography.shots;
  assert.equal(implicit.gaze.mode,'legacy');
  vector(at(implicit,350).target,view.target);
  for (const binding of [{}, {gaze:{mode:'world',point:[2,5,-7]}},{lookAt:'actor',gaze:{mode:'local',point:[-1,2,3]}}]) {
    project.cinematography.shots = [{...clip,...binding}];
    project.cinematography.cameras = [{...camera,...binding,aspect:16/9}];
    assert.deepEqual((await reopen(encodeScene(project))).cinematography,project.cinematography);
  }
});
