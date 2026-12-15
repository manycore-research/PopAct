const { legacySpeaker } = require('./fixtures/project-inputs.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { NodeIO } = require('@gltf-transform/core');
const { mapBlenderModel } = require('../dist/node/shared/blender-model-mapping');
const { partSurface } = require('../dist/node/shared/model-geometry');
const { StaticModelGeometry } = require('../dist/node/shared/static-model-geometry');
const { encodeScene, decodeScene } = require('../dist/node/runtime/scene-file');
const { encodeSceneGlb } = require('../dist/node/runtime/scene-glb');
const fixture = legacySpeaker();

const cases = {
  counterbored_plate: { width: 4.4, depth: 3.4, height: .9, boreRadius: .49, recessRadius: .92, recessDepth: .5, bevel: .075 },
  cross_bored_shell: { outerRadius: 1.58, innerRadius: 1.22, height: 3.28, boreRadius: .76, bevel: .0038284 }
};

function map(operation, parameters, scale = [1, 1, 1]) {
  return mapBlenderModel({ source: 'fixture/booleans', operation, parameters, color: '#597a8c',
    instances: [{ name: operation, position: [0, 0, 0], scale }] });
}

// Cast a line parallel to one axis. Interpolate each projected triangle's depth,
// merging hits where the ray lands on a shared edge.
function crossings({ positions, indices }, axis, u, v) {
  const a = (axis + 1) % 3, b = (axis + 2) % 3;
  const depths = new Set();
  for (let i = 0; i < indices.length; i += 3) {
    const p = indices[i] * 3, q = indices[i + 1] * 3, r = indices[i + 2] * 3;
    const x = positions[q+a]-positions[p+a], y = positions[q+b]-positions[p+b];
    const X = positions[r+a]-positions[p+a], Y = positions[r+b]-positions[p+b];
    const det = x * Y - y * X;
    if (Math.abs(det) < 1e-14) continue;
    const du = u - positions[p+a], dv = v - positions[p+b];
    const s = (du * Y - dv * X) / det, t = (x * dv - y * du) / det;
    if (s < -1e-10 || t < -1e-10 || s+t > 1+1e-10) continue;
    depths.add(Number((positions[p+axis] * (1-s-t) + positions[q+axis]*s + positions[r+axis]*t).toFixed(6)) || 0);
  }
  return [...depths].sort((a,b) => a-b);
}

function assertClosed(indices) {
  const edges = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = indices[i+j], b = indices[i+(j+1)%3];
      const key = Math.min(a,b) + '/' + Math.max(a,b);
      const entry = edges.get(key) ?? { uses: 0, winding: 0 };
      entry.uses++;
      entry.winding += a < b ? 1 : -1;
      edges.set(key, entry);
    }
  }
  assert.ok([...edges.values()].every(e => e.uses === 2 && e.winding === 0), 'two opposite faces at every seam');
}

test('thin rounded panels retain their footprint, thickness and independent rim radius', () => {
  const dimensions = { width: .32, depth: .21, height: .006, cornerRadius: .014 };
  for (const edgeRadius of [.001, .003]) {
    const [model] = map('rounded_box', { ...dimensions, edgeRadius }).addModels;
    const [part] = model.parts;
    const mesh = partSurface(part.geometry, part.color, false);
    assertClosed(mesh.indices);
    const { width, depth, height, cornerRadius } = dimensions;
    assert.deepEqual(crossings(mesh, 1, 0, 0), [-height / 2, height / 2]);
    assert.deepEqual(crossings(mesh, 0, 0, 0), [-width / 2, width / 2]);
    assert.deepEqual(crossings(mesh, 2, 0, 0), [-depth / 2, depth / 2]);
    assert.deepEqual(crossings(mesh, 1, depth / 2 - .001, width / 2 - .001), []);
    assert.ok(mesh.positions.some((y, i) => i % 3 === 1 && Math.abs(y - (height / 2 - edgeRadius)) < 1e-10 &&
      Math.abs(mesh.positions[i-1] - width / 2) < 1e-10 && Math.abs(mesh.positions[i+1] - (depth / 2 - cornerRadius)) < 1e-10));
    const project = { ...fixture, boxes: [], modeling: { objects: [{ ...model, objectId: 'lid' }] } };
    assert.deepEqual(decodeScene(JSON.parse(JSON.stringify(encodeScene(project)))).modeling.objects[0].parts, [part]);
  }
  const sharp = map('rounded_box', { ...dimensions, edgeRadius: 0 }).addModels[0].parts[0];
  assert.equal(sharp.geometry.edgeRadius, 0);
  assert.equal(map('rounded_box', { ...dimensions, edgeRadius: .004 }).status, 'unmapped');
  assert.equal(map('rounded_box', { ...dimensions, cornerRadius: .2 }).status, 'unmapped');
});

test('torus keeps circular dimensions, outward normals and welded seams through save and export', async () => {
  const ringRadius = .62, tubeRadius = .012;
  const [model] = map('torus', { ringRadius, tubeRadius }).addModels;
  const project = { ...fixture, boxes: [], modeling: { objects: [{ ...model, objectId: 'outer-ring' }] } };
  const reopened = decodeScene(JSON.parse(JSON.stringify(encodeScene(project))));
  const [part] = reopened.modeling.objects[0].parts;
  assert.deepEqual(part, model.parts[0]);
  assert.equal(map('torus', { ringRadius, tubeRadius: ringRadius }).status, 'unmapped');

  const surface = partSurface(part.geometry, part.color, false);
  assertClosed(surface.indices);
  for (let i = 0; i < surface.positions.length; i += 3) {
    const [x, y, z] = surface.positions.slice(i, i + 3);
    const radial = Math.hypot(x, z);
    const offset = [x - ringRadius * x / radial, y, z - ringRadius * z / radial];
    assert.ok(Math.abs(Math.hypot(...offset) - tubeRadius) < 1e-10);
    assert.ok(offset.every((v, axis) => Math.abs(v / tubeRadius - surface.normals[i + axis]) < 1e-10));
  }
  const root = (await new NodeIO().readBinary(await encodeSceneGlb(reopened))).getRoot();
  const mesh = root.listMeshes()[0].listPrimitives()[0];
  assert.deepEqual(mesh.getAttribute('POSITION').getArray(), Float32Array.from(surface.positions));
  assert.deepEqual(mesh.getAttribute('NORMAL').getArray(), Float32Array.from(surface.normals));
  assert.deepEqual(Array.from(mesh.getIndices().getArray()), surface.indices);
});

test('a spatial tube joins its last span to its first, while legacy tubes keep their end caps', () => {
  const { partsSchema } = require('../dist/node/shared/modeling');
  const { partTip } = require('../dist/node/shared/model-geometry');
  const path = [[2, 0, 0], [.5, 1, 1], [-1, 0, 1], [-.5, -1, -1], [1, 0, -1]]
    .map((at, i) => ({ at, radius: .05 + .01 * i }));
  const part = { key: 'loop', color: '#22e0ff', geometry: { kind: 'tube', path, closed: true } };
  const valid = geometry => partsSchema.safeParse([{ ...part, geometry }]).success;
  assert.ok(valid(part.geometry));
  assert.equal(valid({ ...part.geometry, path: path.slice(0, 2) }), false);
  assert.equal(valid({ ...part.geometry, path: [...path, path[0]] }), false);

  const model = { objectId: 'loop', name: 'Cable', position: [0, 0, 0], rotation: [0, 0, 0], parts: [part] };
  const project = { ...fixture, boxes: [], modeling: { objects: [model] } };
  const reopened = decodeScene(JSON.parse(JSON.stringify(encodeScene(project))));
  assert.deepEqual(reopened.modeling.objects[0].parts[0], part);
  const loop = partSurface(part.geometry, part.color, false);
  assertClosed(loop.indices);
  assert.equal(loop.indices.length / 6, loop.positions.length / 3, 'only periodic strips, no cap faces');
  assert.deepEqual(partTip(part.geometry), path[0].at);
  for (let i = 0; i < loop.normals.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(...loop.normals.slice(i, i + 3)) - 1) < 1e-8);
  }

  const legacy = { kind: 'tube', path };
  const open = partSurface(legacy, part.color, false);
  assertClosed(open.indices);
  assert.equal(open.indices.length / 3, 2 * (open.positions.length / 3) - 4, 'both ends are capped');
  assert.deepEqual(open, partSurface({ ...legacy, closed: false }, part.color, false));
  assert.deepEqual(partTip(legacy), path.at(-1).at);
});

for (const [operation, parameters] of Object.entries(cases)) {
  test(operation + ' preserves the editable dimensions, closed surface and directed normals through export', async () => {
    const [model] = map(operation, parameters).addModels;
    const [part] = model.parts;
    const project = { ...fixture, boxes: [], modeling: { objects: [{ ...model, objectId: 'sample' }] } };
    const reopened = decodeScene(JSON.parse(JSON.stringify(encodeScene(project))));
    assert.deepEqual(reopened.modeling.objects[0].parts[0], part);

    const surface = partSurface(part.geometry, part.color, false);
    const batch = new StaticModelGeometry();
    batch.append(part);
    const { positions, normals, indices } = surface;
    for (let i = 0; i < normals.length; i += 3) {
      assert.ok(Math.abs(Math.hypot(normals[i], normals[i+1], normals[i+2])-1) < 1e-8, 'unit shading normal');
    }
    assertClosed(indices);
    if (operation === 'counterbored_plate') {
      assert.deepEqual(crossings(surface, 1, .06, .03), [], 'the pilot is open through the base');
      assert.deepEqual(crossings(surface, 1, .03, .7), [0, .4], 'counterbore exposes the ledge');
      assert.deepEqual(crossings(surface, 1, .06, 1.2), [0, .9], 'the plate retains its full thickness');
      assert.ok(positions.every((y,i) => i%3 !== 1 || y !== parameters.height || normals[i] > .99999), 'flat top shades uniformly');
    } else {
      assert.deepEqual(crossings(surface, 2, .03, 1.64), [], 'the lateral bore passes through both shell walls');
      assert.equal(crossings(surface, 2, .03, .43).length, 4, 'outside the port there are two distinct shell walls');
      assert.deepEqual(crossings(surface, 1, .03, .06), [], 'the axial cavity remains open');
    }
    const root = (await new NodeIO().readBinary(await encodeSceneGlb(reopened))).getRoot();
    const primitive = root.listMeshes()[0].listPrimitives()[0];
    assert.deepEqual(primitive.getAttribute('POSITION').getArray(), Float32Array.from(batch.positions));
    assert.deepEqual(primitive.getAttribute('NORMAL').getArray(), Float32Array.from(batch.normals));
    assert.deepEqual(Array.from(primitive.getIndices().getArray()), batch.indices);
  });
}

test('unsupported wall clearances or elliptical scales yield a diagnostic before writing', () => {
  for (const [operation, params] of Object.entries(cases)) {
    for (const invalid of [{ ...params, boreRadius: 2 }, { ...params, bevel: .7 }, { ...params, segments: 13 }]) {
      assert.equal(map(operation, invalid).status, 'unmapped');
    }
    assert.equal(map(operation, params, [1, 2, 1]).status, 'unmapped');
    assert.equal(map(operation, params, [2, 2, 2]).addModels[0].parts[0].geometry.boreRadius, 2*params.boreRadius);
  }
});

test('U slot keeps an open mouth, full-height cut and flat cap through parameter edits and export', async () => {
  const params = { width: 4.4, depth: 3.3, height: 1.1, slotWidth: 1.5, slotDepth: 2.1, bevel: .16 };
  for (const bevelSegments of [1, 6, 16]) {
    const [model] = map('u_slot', { ...params, bevelSegments }).addModels;
    const [part] = model.parts;
    const mesh = partSurface(part.geometry, part.color, false);
    assert.deepEqual(crossings(mesh, 1, 1.2, .02), [], 'the slot goes through the front and both caps');
    assert.deepEqual(crossings(mesh, 1, -.8, .02), [0, 1.1], 'the back wall spans the full height');
    assert.deepEqual(crossings(mesh, 0, .55, .9), [-2.2, -.75, .75, 2.2], 'both arms bound the specified opening');
    assert.deepEqual(crossings(mesh, 2, .01, .55), [-1.65, -.45], 'the deepest wall is slotDepth from the mouth');
    assertClosed(mesh.indices);
    for (let i = 0; i < mesh.normals.length; i += 3) {
      assert.ok(Math.abs(Math.hypot(...mesh.normals.slice(i,i+3))-1) < 1e-10);
      if (mesh.positions[i+1] === params.height) assert.equal(mesh.normals[i+1], 1, 'cap normals face straight up');
    }
  }
  const [model] = map('u_slot', { ...params, slotWidth: 1.8 }).addModels;
  assert.deepEqual(model.parts[0].offset, [0, -.55, 0], 'part offset preserves the centre pivot of the source Boolean');
  const project = { ...fixture, boxes: [], modeling: { objects: [{ ...model, objectId: 'slot' }] } };
  const restored = decodeScene(JSON.parse(JSON.stringify(encodeScene(project)))).modeling.objects[0];
  assert.deepEqual(restored, JSON.parse(JSON.stringify(project.modeling.objects[0])));
  const doc = (await new NodeIO().readBinary(await encodeSceneGlb(project))).getRoot();
  const node = doc.listNodes().find(node => node.getMesh());
  assert.deepEqual(node.getWorldTranslation(), [0, -.55, 0]);
  const prim = node.getMesh().listPrimitives()[0];
  const batch = new StaticModelGeometry();
  batch.append(restored.parts[0]);
  assert.deepEqual(prim.getAttribute('NORMAL').getArray(), Float32Array.from(batch.normals));
  assert.deepEqual(Array.from(prim.getIndices().getArray()), batch.indices);
  for (const bad of [{ slotWidth: 4 }, { slotDepth: 3.3 }, { bevel: .6 }, { bevelSegments: 17 }]) {
    assert.equal(map('u_slot', { ...params, ...bad }).status, 'unmapped');
  }
  assert.equal(map('u_slot', params, [1, 1, 2]).status, 'unmapped');
});
