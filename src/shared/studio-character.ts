import type { ModelAction, ModelPart } from './modeling';
import type { Vector3 } from './project';

// The limb origin is its proximal joint. Its tip is the pivot for the next segment.
export function studioCharacter(name: string, position: Vector3, names: { idle: string; walk: string; wave: string }) {
  const parts: ModelPart[] = [];
  const shell = '#dfb778', suit = '#285468', joint = '#35434a';
  function solid(key: string, attachTo: string | undefined, offset: Vector3, size: Vector3, color: string) {
    parts.push({ key, attachTo, offset, color, geometry: { kind: 'primitive', form: 'sphere', size } });
  }
  function limb(key: string, attachTo: string, offset: Vector3, length: number, radius: number, color: string) {
    parts.push({ key, attachTo, offset, color, geometry: { kind: 'tube', path: [
      { at: [0, 0, 0], radius: radius * 0.66 },
      { at: [0, -length * 0.28, 0], radius },
      { at: [0, -length, 0], radius: radius * 0.72 }
    ] } });
  }
  solid('hips', undefined, [0, 0.91, 0], [0.40, 0.24, 0.30], joint);
  solid('chest', 'hips', [0, 0.15, 0], [0.49, 0.52, 0.34], suit);
  solid('head', 'chest', [0, 0.18, 0], [0.37, 0.38, 0.35], shell);
  solid('visor', 'head', [0, -0.17, 0.145], [0.29, 0.12, 0.095], joint);
  for (const [side, x] of [['left', 1], ['right', -1]] as const) {
    limb(side + 'Arm', 'chest', [x * 0.265, -0.075, 0], 0.27, 0.081, shell);
    limb(side + 'Forearm', side + 'Arm', [0, 0, 0], 0.24, 0.066, suit);
    solid(side + 'Hand', side + 'Forearm', [0, -0.045, 0], [0.125, 0.15, 0.12], shell);
    limb(side + 'Thigh', 'hips', [x * 0.115, -0.17, 0], 0.39, 0.10, suit);
    limb(side + 'Shin', side + 'Thigh', [0, 0, 0], 0.39, 0.081, shell);
    solid(side + 'Foot', side + 'Shin', [0, -0.01, 0.052], [0.17, 0.14, 0.29], joint);
  }
  function channel(part: string, duration: number, axis: number, angles: number[]): ModelAction['channels'][number] {
    const position = parts.find(p => p.key === part)!.offset!;
    return { part, keys: angles.map((angle, index) => {
      const rotation: Vector3 = [0, 0, 0];
      rotation[axis] = angle;
      return { time: Math.round(index * duration / (angles.length - 1)), position, rotation };
    }) };
  }
  const idle = 2400, walk = 1200, wave = 1800;
  const actions: ModelAction[] = [
    { id: 'idle', name: names.idle, durationMs: idle, channels: [
      channel('chest', idle, 0, [0, -3, 0]), channel('head', idle, 1, [0, 7, 0])
    ] },
    { id: 'walk', name: names.walk, durationMs: walk, channels: [
      channel('leftThigh', walk, 0, [-25, 0, 25, 0, -25]),
      channel('rightThigh', walk, 0, [25, 0, -25, 0, 25]),
      channel('leftShin', walk, 0, [4, 5, 12, 44, 4]),
      channel('rightShin', walk, 0, [12, 44, 4, 5, 12]),
      channel('leftArm', walk, 0, [22, 0, -22, 0, 22]),
      channel('rightArm', walk, 0, [-22, 0, 22, 0, -22])
    ] },
    { id: 'wave', name: names.wave, durationMs: wave, channels: [
      channel('rightArm', wave, 2, [0, -108, -108, -108, 0]),
      channel('rightForearm', wave, 2, [0, -62, -85, -48, -85, -62, 0])
    ] }
  ];
  return { name, position, rotation: [0, 180, 0] as Vector3, parts, actions };
}
