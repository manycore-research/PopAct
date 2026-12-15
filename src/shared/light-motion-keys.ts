import type { Vector3 } from './project';
import type { Softbox } from './softbox-motion';

export type LightStation = NonNullable<Softbox['positionKeys']>[number];
type LocalKey = { at: number; position: Vector3 };

export function intervalMotion(first: LightStation, last: LightStation): LocalKey[] {
  return last.motionKeys ?? [{ at: 0, position: first.position }, { at: 1, position: last.position }];
}

export function sampleLightMotion(points: LocalKey[], at: number, fallback: Vector3) {
  const right = points.findIndex(point => point.at >= at);
  if (right < 0) return points.at(-1)?.position ?? fallback;
  if (!right || points[right].at === at) return points[right].position;
  const a = points[right - 1], b = points[right];
  const u = (at - a.at) / (b.at - a.at);
  return a.position.map((v, i) => v + (b.position[i] - v) * u) as Vector3;
}

export function lightMotionMarkers(box: Softbox) {
  const keys = box.positionKeys ?? [];
  return keys.flatMap((first, index) => {
    const last = keys[index + 1];
    if (last && !last.breakBefore) return intervalMotion(first, last).map(point => ({
      start: first.time, end: last.time, time: first.time + point.at * (last.time - first.time), position: point.position, at: point.at
    }));
    return !index || first.breakBefore ? [{ start: first.time, end: first.time, time: first.time, position: first.position, at: 0 }] : [];
  });
}

export function editLightMotion(box: Softbox, start: number, from: number | { time: number; at: number }, to?: number, value?: Vector3): Softbox {
  const keys = box.positionKeys ?? [];
  const fromTime = typeof from === 'number' ? from : from.time;
  if (fromTime === to && !value) return box;
  const index = keys.findIndex(key => key.time === start);
  const first = keys[index], last = keys[index + 1];
  if (!first || !last || last.breakBefore || (to !== undefined && (to < start || to > last.time))) return box;
  const points = intervalMotion(first, last);
  const ms = (point: LocalKey) => start + point.at * (last.time - start);
  const fraction = (time: number) => (time - start) / (last.time - start);
  const matches = (key: LocalKey, time: number) => ms(key) === time || key.at === fraction(time);
  const current = typeof from === 'number' ? points.find(key => matches(key, from)) : points.find(key => key.at === from.at);
  if ((!current && !value) || (to !== undefined && points.some(key => key !== current && matches(key, to)))) return box;
  const next = points.filter(key => key !== current);
  if (to !== undefined) next.push({ at: current && matches(current, to) ? current.at : fraction(to), position: value ?? current!.position });
  next.sort((a, b) => a.at - b.at);
  if (next.length > 2048) return box;
  const stations = [...keys];
  // Materialize the preceding interval before changing a station shared by two clips.
  if (index && !first.breakBefore && !first.motionKeys) stations[index] = { ...first, motionKeys: intervalMotion(keys[index - 1], first) };
  stations[index] = { ...stations[index], position: next[0]?.position ?? first.position };
  const followed = keys[index + 2] && !keys[index + 2].breakBefore;
  stations[index + 1] = { ...last, position: followed ? last.position : next.at(-1)?.position ?? first.position, motionKeys: next };
  return { ...box, positionKeys: stations };
}
