const assert = require('node:assert/strict');
const { test } = require('node:test');
const { updateScene } = require('../dist/node/runtime/edit');
const { prepareWorkspaceEdit } = require('../dist/node/runtime/workspace-edit');
const { encodeScene, decodeScene } = require('../dist/node/runtime/scene-file');
const { planFrames } = require('../dist/node/runtime/video-frame-plan');
const { sampleRange, eye } = require('../dist/node/shared/camera-sequence');
const { shotRanges } = require('../dist/node/shared/cinematography');

const scene = { schemaVersion:1, projectId:'camera-test', revision:0, name:'Camera test',
  boxes:[{objectId:'subject',name:'Subject',color:'#808080',size:[1,1,1],position:[0,0,0]}] };
const camera = { id:'camera',name:'Camera',view:{target:[0,0,0],yaw:0,pitch:0,distance:4,fov:40} };
const clip = { id:'hero',cameraId:'camera',durationMs:1000,motion:'keyframes',keys:[] };
const control = {position:[0,-4,0],target:[0,0,0],lens_mm:35,shift_x:0.02,shift_y:0};
function request(plan) {
  return updateScene.parse({projectId:scene.projectId,expectedRevision:0,requestId:'camera-plan',
    cinematography:{cameras:[camera],shots:[clip]},cameraPlans:[{shotId:clip.id,subject:'subject',fps:24,...plan}]});
}

test('bundled Blender matching fits an orbit, round-trips through the file, and feeds preview and export', async () => {
  const input=request({motions:['orbit_right'],tune:{radius:4,height:2,angle_degrees:180,auto_fit:true},speed:'linear'});
  const edit=await prepareWorkspaceEdit(scene,input,'camera-test.json');
  assert.deepEqual(edit.result.cameraPlans[0].match.rule_ids,[11]);
  assert.equal(edit.result.cameraPlans[0].report.numeric_pass,true);
  const replay=await prepareWorkspaceEdit(edit.next,input,'camera-test.json');
  assert.deepEqual(replay.result,edit.result);
  const restored=decodeScene(JSON.parse(JSON.stringify(encodeScene(edit.next))));
  const sequence=restored.cinematography;
  const shot=sequence.shots[0];
  assert.equal(shot.keys.length,25);
  assert.equal(shot.cameraInterpolation,'blender');
  const ranges=shotRanges(sequence.shots);
  const exportPlan=planFrames(restored,{projectId:scene.projectId,revision:1,fps:30});
  for (let i=0;i<exportPlan.total;i++) {
    const {time,frame}=exportPlan.frameAt(i);
    assert.deepEqual(sampleRange(ranges[0],ranges,camera.view,time,()=>undefined),frame.view);
  }
  const first=eye(shot.keys[0].view),last=eye(shot.keys.at(-1).view);
  assert.ok(Math.hypot(first[0]+last[0],first[2]+last[2])<1e-6);
});

test('direct fallback retains film shift and rejects an occluded shot atomically', async () => {
  const input=request({motions:['pan'],controls:[{...control,t:0},{...control,t:1}]});
  const {next,result}=await prepareWorkspaceEdit(scene,input,'camera-test.json');
  assert.equal(result.cameraPlans[0].source,'direct_fallback');
  assert.deepEqual(next.cinematography.shots[0].keys[0].view.projectionOffset,[.04,0]);
  const blocker={...scene.boxes[0],objectId:'wall',position:[0,0,2],size:[2,2,.3]};
  await assert.rejects(prepareWorkspaceEdit({...scene,boxes:[...scene.boxes,blocker]},input,'camera-test.json'),
    /occluded_or_ray_unresolved/);
  assert.equal(scene.cinematography,undefined);
});
