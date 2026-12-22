import { sampleKeyPosition } from './camera-samples';
import type { Shot } from './cinematography';

export function canPaceCameraShot(shot: Shot) {
  return shot.motion === 'keyframes' && !shot.bakedAspect && !shot.sourceLocked &&
    !shot.transition && !shot.gapFill && !shot.groupId &&
    !shot.parameterKeys?.length && !shot.framingKeys?.length &&
    shot.keys.length >= 2 && shot.keys[0].at === 0 && shot.keys.at(-1)?.at === 1 &&
    shot.keys.every(key => !key.generated && key.positionKey !== false && !key.incoming && !key.outgoing);
}

// Allocate authored station times once. A repeated position reserves its original
// time span and separates the two moving runs on either side.
export function paceCameraShot(shot: Shot): Shot {
  if (!canPaceCameraShot(shot)) return shot;
  const keys = shot.keys;
  const linear = shot.pathMode === 'linear' || (!shot.pathMode && shot.path === 'straight');
  const lengths = keys.slice(1).map((right, index) => {
    const start = keys[index].at;
    let previous = sampleKeyPosition(keys, start, linear, false);
    let length = 0;
    for (let step = 1; step <= 32; step++) {
      const next = sampleKeyPosition(keys, start + (right.at - start) * step / 32, linear, false);
      length += previous.distance(next);
      previous = next;
    }
    return length <= 1e-6 ? 0 : length;
  });
  if (!lengths.some(Boolean)) return shot;
  const paced = [...keys];
  let start = 0;
  while (start < lengths.length) {
    if (!lengths[start]) {
      start++;
      continue;
    }
    let end = start;
    let length = 0;
    while (lengths[end]) length += lengths[end++];
    let distance = 0;
    for (let i = start + 1; i < end; i++) {
      distance += lengths[i - 1];
      // Inverse of smoothstep. Equal distances near rest require more time.
      const u = 0.5 - Math.sin(Math.asin(1 - 2 * distance / length) / 3);
      paced[i] = { ...keys[i], at: keys[start].at + u * (keys[end].at - keys[start].at) };
    }
    start = end;
  }
  return { ...shot, keys: paced, easePositionEnds: true };
}
