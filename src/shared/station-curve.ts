import type { PositionKnot } from './camera-samples';
import { eye, withEye } from './camera-geometry';
import { sampleShot, type Shot, type ShotKey, type ShotRange } from './cinematography';
import { applyParameters } from './camera-parameters';
import type { CameraView } from './project';

export function stationPathMode(shot: Shot) {
  return shot.pathMode ?? (shot.path === 'straight' ? 'linear' : 'curve');
}

export function canShapeStationPath(shot: Shot) {
  return !shot.lookAt && canJoinStationPath(shot);
}

function canJoinStationPath(shot: Shot) {
  return !shot.transition && !shot.gapFill && !shot.follow &&
    (shot.motion === 'keyframes' || (shot.motion === 'hold' && !shot.path));
}

const channels = new WeakMap<Shot, { base: CameraView; keys: ShotKey[] }>();

// The editable position knots can be independent of baked lens samples or sparse inspector axes.
export function stationPositionKeys(shot: Shot, base: CameraView) {
  if (!shot.bakedAspect && !shot.parameterKeys?.length) return shot.keys;
  const existing = channels.get(shot);
  if (existing?.base === base) return existing.keys;
  const scalar = shot.parameterKeys?.filter((k) => k.x !== undefined || k.y !== undefined || k.z !== undefined) ?? [];
  const authored = shot.bakedAspect ? shot.keys.filter((k) => !k.generated && k.positionKey !== false) : shot.keys;
  let keys = authored;
  if (scalar.length) {
    const times = new Set([...authored.map((k) => k.at), ...scalar.map((k) => k.at)]);
    const fields = ['x','y','z'] as const;
    const axes = fields.map((field, i) => {
      const values = new Map(authored.map(key => [key.at, eye(key.view)[i]]));
      for (const key of scalar) if (key[field] !== undefined) values.set(key.at, key[field]!);
      return [...values].sort(([a],[b]) => a-b);
    });
    keys = [...times].sort((a,b) => a-b).map(at => {
      const view = applyParameters(shot, sampleShot(shot, base, at), at);
      const position = eye(view);
      for (const [i, axis] of axes.entries()) {
        if (!axis.length) continue;
        const right = axis.findIndex(([t]) => t >= at);
        if (right <= 0) position[i] = (right === 0 ? axis[0] : axis[axis.length-1])[1];
        else {
          const [t0, a] = axis[right-1], [t1, b] = axis[right];
          position[i] = a + (b-a)*(at-t0)/(t1-t0);
        }
      }
      return { at, view: withEye(view, position) };
    });
  }
  channels.set(shot, { base, keys });
  return keys;
}

const cache = new WeakMap<ShotRange[], Map<Shot, { base: CameraView; result: PositionKnot[] }>>();

// Use adjacent spatial knots across a shared station. Holds contribute time but no extra knot.
export function stationCurveKeys(range: ShotRange, ranges: ShotRange[], base: CameraView): PositionKnot[] {
  const shot = range.shot;
  const local = shot.pathMode ? stationPositionKeys(shot, base) : shot.keys;
  if (
    !shot.groupId ||
    shot.motion !== 'keyframes' ||
    stationPathMode(shot) === 'linear' ||
    !canJoinStationPath(shot) ||
    (shot.bakedAspect && !shot.pathMode)
  )
    return local;
  let cached = cache.get(ranges);
  if (!cached) cache.set(ranges, (cached = new Map()));
  const existing = cached.get(shot);
  if (existing?.base === base) return existing.result;
  const members = ranges.filter((r) => r.shot.cameraId === shot.cameraId && r.shot.groupId === shot.groupId);
  const index = members.findIndex((r) => r.shot === shot);
  function neighbor(step: number): PositionKnot | undefined {
    const anchor = step < 0 ? local[0] : local.at(-1);
    if (index < 0 || !anchor || anchor.at !== (step < 0 ? 0 : 1)) return;
    let hold: PositionKnot | undefined;
    let time = step < 0 ? range.start : range.end;
    for (let i = index + step; i >= 0 && i < members.length; i += step) {
      const r = members[i];
      if ((step < 0 ? r.end : r.start) !== time || !canJoinStationPath(r.shot)) return hold;
      time = step < 0 ? r.start : r.end;
      if (r.shot.motion === 'hold') {
        hold = { at: (time - range.start) / shot.durationMs, view: anchor.view, acrossHold: true };
        continue;
      }
      if (r.shot.bakedAspect && !r.shot.pathMode) return hold;
      const keys = r.shot.pathMode ? stationPositionKeys(r.shot, base) : r.shot.keys;
      const joined = step < 0 ? keys.at(-1) : keys[0];
      const next = step < 0 ? keys.at(-2) : keys[1];
      if (!joined || !next || joined.at !== (step < 0 ? 1 : 0)) return hold;
      const position = eye(joined.view);
      if (!eye(anchor.view).every((v, j) => Math.abs(v - position[j]) <= 1e-6)) return hold;
      const at = (r.start - range.start + next.at * r.shot.durationMs) / shot.durationMs;
      return { at, view: next.view, acrossHold: !!hold };
    }
    return hold;
  }
  const before = neighbor(-1),
    after = neighbor(1);
  const keys = before || after ? [...(before ? [before] : []), ...local, ...(after ? [after] : [])] : local;
  cached.set(shot, { base, result: keys });
  return keys;
}
