import type { ModelPart } from './modeling';
import type { Vector3 } from './project';

export const chairFinishes = {
  wood: { color: '#ac7449', gloss: 0.38 },
  canvas: { color: '#f4e6cb', gloss: 0.14 },
  stripe: { color: '#336d71', gloss: 0.14 }
};
export type ChairFinish = keyof typeof chairFinishes;

export function chairSlats() {
  const slats: { finish: ChairFinish; position: Vector3; size: Vector3; tilt: number }[] = [];
  function slat(finish: ChairFinish, x: number, y: number, z: number,
    width: number, height: number, depth: number, tilt = 0) {
    slats.push({ finish, position: [x, y, z], size: [width, height, depth], tilt });
  }
  for (const x of [-0.38, 0.38]) {
    slat('wood', x, 0.56, 0.07, 0.065, 1.36, 0.055, 34);
    slat('wood', x, 0.31, 0, 0.06, 0.84, 0.055, -43);
    slat('wood', x, 0.63, -0.035, 0.085, 0.045, 0.58);
  }
  slat('wood', 0, 1.08, 0.42, 0.81, 0.065, 0.065, 34);
  slat('wood', 0, 0.47, -0.30, 0.8, 0.055, 0.06);
  for (let i = 0; i < 9; i++) {
    const x = (i - 4) * 0.078;
    const fabric = i % 2 ? 'stripe' : 'canvas';
    slat(fabric, x, 0.72, 0.217, 0.078, 0.84, 0.025, 30);
    slat(fabric, x, 0.416, -0.145, 0.078, 0.025, 0.34, 19);
  }
  return slats;
}

export function chairModelParts(): ModelPart[] {
  return chairSlats().map((slat, i) => {
    const { color, gloss } = chairFinishes[slat.finish];
    return { key: 'slat' + i, color, offset: slat.position, rotation: [slat.tilt, 0, 0],
      geometry: { kind: 'primitive', form: 'box', size: slat.size }, material: { roughness: 1 - gloss, metalness: 0 } };
  });
}
