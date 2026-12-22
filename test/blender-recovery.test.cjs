const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { Workspace } = require('../dist/node/runtime/workspace');
const { retrySceneEdit } = require('../dist/node/mcp/retry-scene-edit');

test('a stale independent addition commits once across concurrent clients, lost response and reopen', async t => {
  const directory = await mkdtemp(join(tmpdir(),'studio-reconcile-'));
  t.after(() => rm(directory,{recursive:true,force:true}));
  async function start() {
    const workspace = new Workspace(directory,undefined,() => {});
    await workspace.init();
    return workspace;
  }
  const workspace = await start();
  const { projectId } = await workspace.create('recovery');
  await workspace.open(projectId);
  const model = {name:'body',position:[0,0,0],rotation:[0,0,0],parts:[{key:'body',color:'#c0ffee',
    geometry:{kind:'turned-body',profile:[[0,1],[1,1]],segments:12,depthRatio:1}}]};
  const first = await workspace.update({projectId,expectedRevision:0,requestId:'first',addModels:[model]});
  const edit = {projectId,expectedRevision:0,requestId:'logical-add',addModels:[model],recoverIndependentAdditions:true};
  let calls=0;
  const send = () => retrySceneEdit(async () => {
    const receipt = await workspace.update(edit);
    if (++calls === 1) throw new DOMException('Reply timed out','TimeoutError');
    return receipt;
  });
  const [a,b] = await Promise.all([send(),send()]);
  assert.deepEqual(a,b);
  assert.equal(calls,3);
  assert.notEqual(a.reconciliation.requestId,edit.requestId);
  assert.equal(a.reconciliation.ontoRevision,first.revision);
  const restarted = await start();
  await restarted.open(projectId);
  assert.deepEqual(await restarted.update(edit),a);
  assert.deepEqual(await restarted.update({...edit,expectedRevision:first.revision,requestId:a.reconciliation.requestId}),a);
  await assert.rejects(restarted.update({...edit,addModels:[{...model,name:'different intent'}]}),/different changes/);
  const scene=await restarted.active();
  assert.equal(scene.revision,2);
  assert.deepEqual(scene.modeling.objects.map(o=>o.objectId),[...first.objectIds,...a.objectIds]);
  for(const extra of [{environment:{hour:2}},{changes:[{objectId:first.objectIds[0],position:[2,2,2]}]},
      {expectedSelectedObjectId:first.objectIds[0]}]) {
    await assert.rejects(restarted.update({...edit,requestId:'unsafe',...extra}),/independent addModels alone/);
  }
  assert.equal((await restarted.active()).revision,2);
});

test('a persistent transport failure is retried once; a semantic conflict remains actionable', async () => {
  for(const [error,expectedCalls] of [[new TypeError('fetch failed'),2],[new Error('revision_conflict: reread the project'),1]]) {
    let calls=0;
    await assert.rejects(retrySceneEdit(async()=>{calls++;throw error}),e=>e===error);
    assert.equal(calls,expectedCalls);
  }
});
