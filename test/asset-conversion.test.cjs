const assert = require('node:assert/strict');
const { gzipSync } = require('node:zlib');
const { test } = require('node:test');
const { convertAsset } = require('../dist/node/desktop/asset-conversion');

function vertexData(bytes) {
  const buffer = Buffer.from(bytes);
  const marker = 'end_header\n';
  const offset = buffer.indexOf(marker) + marker.length;
  const header = buffer.toString('ascii', 0, offset);
  assert.match(header, /^ply\nformat binary_little_endian 1.0\n/);
  const columns = [...header.matchAll(/^property float (\w+)$/gm)].map(match => match[1]);
  const count = Number(header.match(/element vertex (\d+)/)[1]);
  return { count, value: (row, name) => {
    assert.ok(columns.includes(name), 'Missing splat column ' + name);
    return buffer.readFloatLE(offset + 4 * (row * columns.length + columns.indexOf(name)));
  } };
}

test('splat positions and colors survive PlayCanvas import', async () => {
  const samples = [
    { position: [1, -2, 0.5], rgb: [16, 128, 240] },
    { position: [-4, 3, 2], rgb: [192, 64, 32] }
  ];
  const bytes = Buffer.alloc(32 * samples.length);
  samples.forEach(({ position, rgb }, row) => {
    const offset = row * 32;
    position.forEach((value, axis) => bytes.writeFloatLE(value, offset + axis * 4));
    for (let axis = 0; axis < 3; axis++) bytes.writeFloatLE(1, offset + 12 + axis * 4);
    bytes.set([...rgb, 255], offset + 24);
    bytes.set([255, 128, 128, 128], offset + 28); // Identity rotation (w, x, y, z).
  });

  const points = vertexData(await convertAsset('splat', bytes.buffer));
  assert.equal(points.count, samples.length);
  samples.forEach(({ position, rgb }, row) => {
    assert.deepEqual(['x', 'y', 'z'].map(axis => points.value(row, axis)), position);
    rgb.forEach((channel, i) => {
      const actual = 0.5 + 0.28209479177387814 * points.value(row, 'f_dc_' + i);
      assert.ok(Math.abs(actual - channel / 255) < 1e-6, 'Unexpected color at row ' + row + ', channel ' + i);
    });
  });
});

test('legacy SPZ v1 half-float positions survive conversion, including negative coordinates', async () => {
  const header = Buffer.alloc(16);
  header.write('NGSP');
  header.writeUInt32LE(1, 4);
  header.writeUInt32LE(1, 8);
  const position = Buffer.from([0, 0x3c, 0, 0xc0, 0, 0x38]); // +1, -2, +0.5
  const attributes = Buffer.from([230, 180, 32, 42, 120, 120, 120, 128, 128, 128]);
  const spz = gzipSync(Buffer.concat([header, position, attributes]));
  const points = vertexData(await convertAsset('spz', Uint8Array.from(spz).buffer));
  assert.deepEqual(['x', 'y', 'z'].map(axis => points.value(0, axis)), [1, -2, 0.5]);
});

test('OBJ conversion retains a drawable triangle and malformed mesh imports fail', async () => {
  const file = new TextEncoder().encode('o triangle\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  const glb = Buffer.from(await convertAsset('obj', file.buffer));
  assert.equal(glb.toString('ascii', 0, 4), 'glTF');
  const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
  const primitive = json.meshes[0].primitives[0];
  assert.equal(json.accessors[primitive.attributes.POSITION].count, 3);
  await assert.rejects(convertAsset('fbx', Uint8Array.of(1, 2, 3).buffer));
});
