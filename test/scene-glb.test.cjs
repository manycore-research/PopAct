const { legacySpeaker } = require('./fixtures/project-inputs.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { NodeIO } = require('@gltf-transform/core');
const { validateBytes } = require('gltf-validator');
const { encodeSceneGlb } = require('../dist/node/runtime/scene-glb');
const { decodeScene, encodeScene } = require('../dist/node/runtime/scene-file');
const speaker = legacySpeaker();

async function roundTrip(project) {
  const bytes = await encodeSceneGlb(project);
  const { issues } = await validateBytes(bytes, { maxIssues: 20 });
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages));
  const io = new NodeIO();
  const { json } = await io.binaryToJSON(bytes);
  assert.ok((json.buffers ?? []).every(b => !b.uri));
  assert.ok((json.images ?? []).every(i => i.bufferView !== undefined && !i.uri));
  return (await io.readBinary(bytes)).getRoot();
}

test('parts with matching albedo preserve separate emission colours and HDR strengths', async () => {
  const geometry = { kind: 'rounded-box', width: 1, height: .02, depth: .6, cornerRadius: .04 };
  const material = { roughness: .4, metalness: .1 };
  const finishes = [material, ...[0, .5, 4].map(intensity => ({
    ...material, emission: { color: '#00ff00', intensity }
  })), { ...material, emission: { color: '#ff0000', intensity: 4 } }];
  const parts = finishes.map((finish, i) => ({ key: 'panel-' + i, color: '#334455', material: finish, geometry }));
  const object = { objectId: 'panels', name: 'Panels', position: [0, 0, 0], rotation: [0, 0, 0], parts };
  const project = { ...speaker, boxes: [], modeling: { hour: 12, cloudCoverage: 0, objects: [object] } };
  const reopened = decodeScene(JSON.parse(JSON.stringify(encodeScene(project))));
  assert.deepEqual(reopened.modeling.objects[0].parts, parts);
  const bytes = await encodeSceneGlb(reopened);
  const { json } = await new NodeIO().binaryToJSON(bytes);
  function emission(key) {
    const node = json.nodes.find(node => node.name === key);
    const mat = json.materials[json.meshes[node.mesh].primitives[0].material];
    return [mat.emissiveFactor ?? [0, 0, 0], mat.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1];
  }
  assert.deepEqual(emission('panel-0'), [[0, 0, 0], 1]);
  assert.deepEqual(emission('panel-1'), [[0, 0, 0], 1]);
  assert.deepEqual(emission('panel-2'), [[0, .5, 0], 1]);
  assert.deepEqual(emission('panel-3'), [[0, 1, 0], 4]);
  assert.deepEqual(emission('panel-4'), [[1, 0, 0], 4]);
});

test('blank and historical box projects produce standalone GLBs', async () => {
  const empty = await roundTrip({ ...speaker, boxes: [] });
  assert.equal(empty.listMeshes().length, 0);
  const root = await roundTrip(speaker);
  const objects = root.getDefaultScene().listChildren();
  assert.equal(objects.length, speaker.boxes.length);
  for (const [i, node] of objects.entries()) {
    const box = speaker.boxes[i];
    assert.equal(node.getName(), box.name);
    assert.deepEqual(node.getWorldTranslation(), box.position);
    assert.deepEqual(node.getScale(), box.size);
    const material = node.getMesh().listPrimitives()[0].getMaterial();
    assert.equal(material.getRoughnessFactor(), 0.7);
    assert.equal(material.getMetallicFactor(), 0);
    const rgb = box.color.slice(1).match(/../g).map(v => parseInt(v, 16) / 255);
    assert.deepEqual(material.getBaseColorFactor(), [...rgb.map(v => ((v + 0.055) / 1.055) ** 2.4), 1]);
  }
});

test('modeled hierarchy preserves rotations, unscaled attachments, vertex colors and painted PBR maps', async () => {
  const shape = { kind: 'primitive', form: 'cylinder', size: [2, 4, 6] };
  const outline = [[0, 0], [1, 0], [0, 1]];
  const parts = [
    { key: 'base', color: '#808080', rotation: [0, 0, 90], geometry: shape, material: { roughness: 0.32, metalness: 0.8 } },
    { key: 'loft', attachTo: 'base', offset: [0, 1, 0], color: '#808080', geometry: { kind: 'loft',
      rings: [{ height: 0, outline }, { height: 1, outline, color: '#224466' }] }, material: { roughness: 0.4, metalness: 0.7, wear: 0.5 } },
    { key: 'stem', color: '#228844', geometry: { kind: 'tube', path: [{ at: [0, 0, 0], radius: 1 }, { at: [1, 2, 3], radius: 0.2 }] } },
    { key: 'leaf', attachTo: 'stem', color: '#118833', geometry: { kind: 'blade', width: 1, path: [[0, 0, 0], [1, 1, 0]] } },
    { key: 'bud', attachTo: 'leaf', color: '#888888', geometry: { kind: 'primitive', form: 'sphere', size: [1, 1, 1] } }
  ];
  const root = await roundTrip({ ...speaker, boxes: [], modeling: { lighting: 'sky', waterLevel: -3,
    objects: [{ objectId: 'plant', name: 'Plant', position: [10, 2, 3], rotation: [0, 90, 0], parts }] } });
  const node = name => root.listNodes().find(n => n.getName() === name);
  const surface = name => node(name).getMesh().listPrimitives()[0];
  assert.deepEqual(node('Plant').getExtras(), { objectId: 'plant' });
  assert.deepEqual(node('loft').getWorldTranslation().map(Math.round), [10, 2, 6]);
  assert.deepEqual(node('leaf').getTranslation(), [1, 2, 3]);
  assert.deepEqual(node('bud').getTranslation(), [1, 1, 0]);
  assert.deepEqual(node('Lagoon').getTranslation(), [0, -3, 0]);
  assert.equal(surface('cylinder').getMaterial().getMetallicFactor(), 0.8);
  assert.equal(surface('cylinder').getMaterial().getRoughnessFactor(), 0.32);
  assert.equal(surface('leaf').getMaterial().getDoubleSided(), true);
  const loft = surface('loft');
  assert.ok(loft.getAttribute('TEXCOORD_0'));
  const first = loft.getAttribute('COLOR_0').getElement(0, []);
  assert.ok(Math.abs(first[0] - 0.21586) < 0.0001);
  for (const map of [loft.getMaterial().getBaseColorTexture(), loft.getMaterial().getMetallicRoughnessTexture()]) {
    assert.equal(map.getMimeType(), 'image/png');
    assert.deepEqual(map.getSize(), [256, 256]);
  }
});

test('legacy island export retains the placed chair and water without bundled terrain', async () => {
  const root = await roundTrip({ ...speaker, boxes: [], island: { objects: [
    { objectId: 'chair', name: 'My chair', asset: 'beach-chair', position: [2, 3, 4], rotation: [0, 90, 0] }
  ] } });
  const children = root.getDefaultScene().listChildren();
  const chair = children.find(node => node.getName() === 'My chair');
  assert.deepEqual(chair.getWorldTranslation(), [2, 3, 4]);
  assert.equal(chair.listChildren().length, 26);
  assert.ok(chair.listChildren().every(part => part.getMesh()));
  assert.deepEqual(children.map(node => node.getName()).sort(), ['Lagoon', 'My chair']);
  assert.equal(root.listTextures().length, 0);
});

test('custom environment exports its authored geometry, placement and chosen ground', async () => {
  const project = { ...speaker, boxes: [], modeling: { ground: { level: -2, color: '#684d38' },
    objects: [{ objectId: 'cliff', name: 'Escarpment', role: 'surroundings', position: [220, 3, -150],
      rotation: [0, 0, 0], parts: [{ key: 'ridge', color: '#887766', geometry: { kind: 'primitive', form: 'box', size: [8, 2, 10] } }] }] } };
  const children = (await roundTrip(project)).getDefaultScene().listChildren();
  assert.deepEqual(children.map(n => n.getName()).sort(), ['Escarpment', 'Ground']);
  const ridge = children.find(n => n.getName() === 'Escarpment');
  assert.deepEqual(ridge.getExtras(), { objectId: 'cliff', role: 'surroundings' });
  assert.deepEqual(ridge.getTranslation(), [220, 3, -150]);
  const ground = children.find(n => n.getName() === 'Ground');
  assert.deepEqual(ground.getTranslation(), [220, -2.055, -150]);
  assert.ok(ground.getScale()[0] >= 1600);
});

test('saving a selected model exports its geometry alone and rejects stale project revisions', async () => {
  const { readModelAsset } = require('../dist/node/runtime/glb-export');
  const objects = ['lamp', 'table'].map((name, i) => ({
    objectId: name, name, position: [11, i + 3, 7], rotation: [0, 45, 0], scale: [2, 1, 3],
    parts: [{ key: 'body', color: '#dddddd', geometry: { kind: 'primitive', form: 'box', size: [2, 3, 4] } }]
  }));
  const workspace = { active: async () => ({ ...speaker, boxes: [], modeling: {
    ground: { level: -2, color: '#334455' }, waterLevel: -1, objects
  } }) };
  const request = { projectId: speaker.projectId, revision: speaker.revision, objectId: 'lamp' };
  const bytes = await readModelAsset(workspace, request);
  const children = (await new NodeIO().readBinary(bytes)).getRoot().getDefaultScene().listChildren();
  assert.deepEqual(children.map(node => node.getName()), ['lamp']);
  assert.deepEqual(children[0].getTranslation(), [0, 0, 0]);
  assert.deepEqual(children[0].getScale(), [2, 1, 3]);
  await assert.rejects(readModelAsset(workspace, { ...request, revision: request.revision + 1 }), { code: 'revision_conflict' });
  await assert.rejects(readModelAsset(workspace, { ...request, objectId: 'deleted' }), { code: 'unknown_object' });
});
