const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mapBlenderModel } = require('../dist/node/shared/blender-model-mapping');
const { StaticModelGeometry } = require('../dist/node/shared/static-model-geometry');

const parameters = { width: 2.9, height: 3.4, depth: .24, span: 2.5, spring: 1.65, rise: 1.05 };
const call = { source: 'profile_mesh.py:arch_wall', operation: 'arch_wall', parameters, color: '#bcaa91',
  instances: Array.from({ length: 4 }, (_, i) => ({ name: 'arch ' + i, position: [i * 3, 0, 0] })) };

test('arch_wall preserves the sampled aperture, base pivot and unshared placements', () => {
  const { addModels } = mapBlenderModel(call);
  assert.equal(addModels.length, 4);
  for (const [i, model] of addModels.entries()) {
    assert.equal(model.name, 'arch ' + i);
    assert.equal(model.position[0], i * 3);
    const part = model.parts[0];
    assert.equal(part.key, 'wall');
    const rings = part.geometry.rings;
    assert.deepEqual(rings.map(r => r.height), [-.12, .12]);
    const outline = rings[0].outline;
    assert.equal(outline.length, 47);
    assert.deepEqual(outline[1], [-1.25, 0]);
    assert.deepEqual(outline.at(-4), [1.25, 0]);
    assert.ok(Math.abs(outline[22][1] - 2.7) < 1e-12);
    const mesh = new StaticModelGeometry();
    mesh.append(part);
    const axis = k => mesh.positions.filter((_, n) => n % 3 === k);
    assert.ok(Math.abs(Math.min(...axis(1))) < 1e-8, 'pivot must stay at the foot of the wall');
    assert.ok(Math.abs(Math.max(...axis(1)) - 3.4) < 1e-8);
    assert.ok(Math.abs(Math.max(...axis(2)) - Math.min(...axis(2)) - .24) < 1e-8);
  }
});

test('Blender world placement maps Z-up rotation and local scale exactly once', () => {
  const instances = [{ name: 'turned', position: [1, 2, 3], quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], scale: [2, 3, 4] }];
  const [model] = mapBlenderModel({ ...call, instances }).addModels;
  assert.deepEqual(model.position, [1, 3, -2]);
  assert.ok(Math.abs(model.rotation[1] - 90) < 1e-5);
  const [front] = model.parts[0].geometry.rings;
  assert.equal(front.height, -.36);
  assert.deepEqual(front.outline[1], [-2.5, 0]);
  assert.equal(front.outline.at(-1)[1], 13.6);
});

test('invalid openings, excessive outlines and invalid later transforms yield diagnostics without partial models', () => {
  for (const overrides of [
    { parameters: { ...parameters, span: parameters.width } },
    { parameters: { ...parameters, segments: 250 } },
    { instances: [...call.instances, { name: 'bad rotation', position: [0, 0, 0], quaternion: [0, 0, 0, 0] }] }
  ]) {
    const result = mapBlenderModel({ ...call, ...overrides });
    assert.equal(result.status, 'unmapped');
    assert.equal(result.source, call.source);
    assert.ok(result.reason);
    assert.equal(result.addModels, undefined);
  }
});

const turned = { operation: 'turned_body', parameters: { profile: [[-.5, 1], [0, 1], [0, .5], [.6, .5]], segments: 16 } };
const identity = [{ name: 'prototype', position: [0, 0, 0] }];
const mapped = (op, instances = identity) => mapBlenderModel({ ...call, ...op, instances });
const repeat = (prototype, count, step) => ({operation: 'array_axis', parameters: {prototype, count, step}});

test('turned body retains the pivot, flat caps and the horizontal shoulder after a nonuniform scale', () => {
  const result = mapped(turned, [{ name: 'body', position: [1, 3, 2], scale: [2, 3, 4] }]);
  const model = result.addModels[0], part = model.parts[0];
  assert.deepEqual(model.position, [1, 2, -3]);
  assert.deepEqual(part.geometry.profile, [[-2, 2], [0, 2], [0, 1], [2.4, 1]]);
  const mesh = new StaticModelGeometry();
  mesh.append(part);
  const {positions, normals, indices} = mesh;
  const flat = new Map();
  for (let i=0;i<indices.length;i+=3) {
    const starts = indices.slice(i,i+3).map(index => index*3);
    const y = positions[starts[0]+1];
    if (!starts.every(j => positions[j+1] === y)) continue;
    assert.ok(starts.every(j => Math.abs(normals[j+1] - (y === -2 ? -1 : 1)) < 1e-6), 'cap or shoulder normal');
    flat.set(y,(flat.get(y) ?? 0)+1);
  }
  assert.deepEqual([...flat.entries()].sort((a,b)=>a[0]-b[0]), [[-2,14],[0,32],[2.4,14]]);
  assert.equal(Math.max(...positions.filter((_,i)=>i%3===2)),3,'ellipse preserves source Y scale');
  assert.equal(mapped({...turned,parameters:{profile:[[0,1],[0,2],[0,1],[1,1]]}}).status,'unmapped');
});

test('arrays retain one object and apply the scaled local step before the source world rotation', () => {
  const transform = { name:'offset root', matrix:[[0,-3,0,7],[2,0,0,-4],[0,0,1,1],[0,0,0,1]] };
  const input = repeat(turned, 3, [1,2,3]);
  const [model] = mapped(input,[transform]).addModels;
  assert.deepEqual(model.position,[7,1,4]);
  assert.ok(Math.abs(model.rotation[1]-90)<1e-6);
  assert.deepEqual(model.parts.slice(1).map(p=>p.offset),[[2,3,-6],[4,6,-12]]);
  assert.equal(mapped(repeat(turned,1,[0,0,0])).addModels[0].parts.length,1);
  assert.equal(mapped(repeat(turned,2,[0,0,0])).status,'unmapped');
  const [nested] = mapped(repeat(input,2,[0,0,3])).addModels;
  assert.equal(new Set(nested.parts.map(p=>p.key)).size,6);
  const independent = mapped({operation:'linked_instances',parameters:{prototype:input}}, [transform,...identity]);
  assert.deepEqual(independent.verified,{objects:2,parts:[3,3]});
  assert.notStrictEqual(independent.addModels[0].parts,independent.addModels[1].parts);
  for (const matrix of [[[1,1,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]], [[-1,0,0,0],[0,1,0,0],[0,0,1,0],[0,0,0,1]]]) {
    const failure=mapped(input,[...identity,{name:'bad matrix',matrix}]);
    assert.equal(failure.object,'bad matrix');
    assert.equal(failure.addModels,undefined);
  }
});

test('counterbore fallback verifies both cutting volumes once, irrespective of their order', () => {
  const stock={kind:'box',width:4.4,depth:3.4,height:.9};
  const cylinder=(radius,bottom)=>({kind:'cylinder_z',center:[0,0],radius,bottom,top:2});
  const run=cutters=>mapped({operation:'boolean_difference',parameters:{stock,cutters,bevel:.075}});
  const pilot=cylinder(.49,-1), recess=cylinder(.92,.4);
  for (const cuts of [[pilot,recess],[recess,pilot]]) {
    const result=run(cuts),g=result.addModels[0].parts[0].geometry;
    assert.deepEqual(result.attempts.map(a=>[a.representation,a.status]),
      [['boolean_difference','unavailable'],['counterbored_plate','mapped']]);
    assert.deepEqual([g.kind,g.boreRadius,g.recessRadius,g.recessDepth],['counterbored-plate',.49,.92,.5]);
  }
  for(const invalid of [{...pilot,center:[.1,0]},{...pilot,bottom:.1},{...pilot,top:.4}]) {
    const result=run([invalid,recess]);
    assert.equal(result.decision,'preserve_scene');
    assert.equal(result.addModels,undefined);
    assert.equal(new Set(result.attempts.map(a=>a.representation)).size,2);
  }
});
