import type { ModelPart } from './modeling';

type Finish = NonNullable<ModelPart['material']>;

function hash(x: number, y: number) {
  let value = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  value = Math.imul(value ^ (value >>> 13), 1274126177);
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const sx = x - ix, sy = y - iy;
  const a = hash(ix, iy) * (1 - sx) + hash(ix + 1, iy) * sx;
  const b = hash(ix, iy + 1) * (1 - sx) + hash(ix + 1, iy + 1) * sx;
  return a * (1 - sy) + b * sy;
}

// Both engines read the same albedo multiplier and the glTF roughness (G) / metalness (B) channels.
export function paintPixels(finish: Finish) {
  const size = 256, wear = finish.wear ?? 0;
  const albedo = new Uint8ClampedArray(size * size * 4);
  const packed = new Uint8ClampedArray(albedo.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = 4 * (y * size + x);
    const edge = Math.min(x, y, size - 1 - x, size - 1 - y);
    const grain = hash(x, y), flakes = noise(x / 5, y / 5);
    const patches = noise(x / 33, y / 31);
    const cloud = noise(x / 12 + 2 * patches, y / 13 + 2 * flakes);
    const runs = noise(x / 2.3, y / 30);
    const drip = Math.max(0, (runs - .60) * 3) * Math.max(0, (patches - .5) * 2);
    const pits = Math.max(0, (cloud + flakes * .40 + grain * .22 - .96) * 2.2);
    const boundary = wear * (12 * flakes + 9 * patches - 7 + 2 * grain);
    const chip = edge < boundary;
    const atSeam = Math.max(0, 1 - edge / 17);
    const grime = wear * Math.min(1, .12 + .24 * patches + .18 * cloud + .43 * pits + .24 * drip + .24 * atSeam * flakes);
    const tint = chip ? .9 + .10 * grain : Math.min(1, 1 - grime * .74 + (grain - .5) * wear * .18);
    const seam = !chip && edge < boundary + 1.9 * wear ? .58 : 1;
    for (let k = 0; k < 3; k++) albedo[i+k] = 255 * tint * seam;
    albedo[i+3] = packed[i+3] = packed[i] = 255;
    packed[i+1] = 255 * (chip ? .31 : Math.min(1, finish.roughness + grime * .22));
    packed[i+2] = 255 * (chip ? .79 : finish.metalness);
  }
  return { size, albedo, packed };
}

// Project each triangle on its dominant plane. Shared corners can have different UVs at a bevel.
export function panelUvs(positions: ArrayLike<number>) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    const axis = i % 3;
    low[axis] = Math.min(low[axis], positions[i]); high[axis] = Math.max(high[axis], positions[i]);
  }
  const uv: number[] = [];
  for (let i = 0; i < positions.length; i += 9) {
    const ab = [0,1,2].map(k => positions[i+3+k] - positions[i+k]);
    const ac = [0,1,2].map(k => positions[i+6+k] - positions[i+k]);
    const n = [0,1,2].map(k => Math.abs(ab[(k+1)%3]*ac[(k+2)%3] - ab[(k+2)%3]*ac[(k+1)%3]));
    const normal = n.indexOf(Math.max(...n));
    const axes = normal === 0 ? [2,1] : normal === 1 ? [0,2] : [0,1];
    for (let vertex = 0; vertex < 3; vertex++) for (const axis of axes)
      uv.push((positions[i+3*vertex+axis] - low[axis]) / (high[axis]-low[axis] || 1));
  }
  return uv;
}
