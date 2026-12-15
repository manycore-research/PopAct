import type { Shot, ShotRange, ShootingCamera } from './cinematography';
import type { CameraView } from './project';
import { resizeClip, stretchLimits } from './clip-edit';
import { isStationHold } from './station-edit';
import { stationShot } from './station-shot';

export type ExtensionDirection = 'prepend' | 'append';

export function stationGroup(ranges: ShotRange[], item: ShotRange) {
  const { groupId, cameraId } = item.shot;
  return groupId ? ranges.filter(r => r.shot.groupId === groupId && r.shot.cameraId === cameraId) : [item];
}

type StationEndpoint = { number: number; time: number; hold?: ShotRange };

// The two sides of a hold share a number with the adjoining motion endpoints.
export function stationEndpoints(track: readonly ShotRange[]) {
  const endpoints = new Map<ShotRange, { start: StationEndpoint; end?: StationEndpoint }>();
  const groups = new Map<string, Map<number, number>>();
  for (const range of track) {
    const { shot } = range;
    if (shot.transition || shot.gapFill) continue;
    const group = shot.groupId ?? shot.id;
    const numbers = groups.get(group) ?? new Map<number, number>();
    groups.set(group, numbers);
    function endpoint(ms: number): StationEndpoint {
      const hold = shot.groupId ? track.find(member => member.shot.groupId === group &&
        isStationHold(member.shot) && (member.start === ms || member.end === ms)) : undefined;
      const time = hold?.start ?? ms;
      const number = numbers.get(time) ?? numbers.size + 1;
      numbers.set(time, number);
      return { number, time, hold };
    }
    const start = endpoint(range.start);
    const hasEnd = !isStationHold(shot) || shot.keys.some(key => key.at === 1 && !key.generated) ||
      shot.parameterKeys?.some(key => key.at === 1 && (key.x !== undefined || key.y !== undefined || key.z !== undefined));
    const end = hasEnd ? endpoint(range.end) : undefined;
    endpoints.set(range, { start, end });
  }
  return endpoints;
}

export function groupGrowthRoom(ranges: ShotRange[], members: ShotRange[], camera: ShootingCamera) {
  const end = members[members.length - 1].end;
  const next = ranges.find(r => r.shot.cameraId === camera.id && r.start >= end);
  let limit = next?.start ?? Number.MAX_SAFE_INTEGER;
  for (const key of camera.pending ?? []) if (key.time >= end) limit = Math.min(limit, key.time - 1);
  return Math.max(0, limit - end);
}

export function stationAt(ranges: ShotRange[], item: ShotRange, time: number, camera: ShootingCamera) {
  if (item.shot.cameraId !== camera.id || time < item.start || time > item.end) return;
  if (!isStationHold(item.shot) && time !== item.start && time !== item.end) return;
  const members = stationGroup(ranges, item);
  const hold = members.find(r => isStationHold(r.shot) && r.start <= time && time <= r.end);
  const start = hold?.start ?? time, end = hold?.end ?? time;
  const ids = new Set(members.map(r => r.shot.id));
  const bound = members.some(({ shot }) => !!shot.follow || !!shot.lookAt || (!!shot.gaze && shot.gaze.mode !== 'free'));
  const extendable = !bound && !members.some(({ shot, start }, i) => shot.sourceLocked || shot.framingTemplate || shot.transition || shot.gapFill ||
    (shot.motion !== 'keyframes' && !isStationHold(shot)) || (i > 0 && start !== members[i - 1].end)) &&
    !ranges.some(({ shot }) => [shot.transition, shot.gapFill].some(link => link && (ids.has(link.from) || ids.has(link.to))));
  const room = groupGrowthRoom(ranges, members, camera);
  const holdRoom = hold ? stretchLimits(ranges, hold, 'right', camera.pending).space : room;
  return { members, hold, start, end, bound, editable: extendable, extendable, room, holdRoom,
    first: start === members[0].start, last: end === members[members.length - 1].end,
    number: 1 + members.filter(r => !isStationHold(r.shot) && r.end <= start).length };
}

export type SelectedStation = NonNullable<ReturnType<typeof stationAt>>;

// Write explicit starts so moving a member also preserves unrelated legacy clips with implicit timing.
export function spliceStationGroup(ranges: ShotRange[], members: ShotRange[], groupId: string,
  shiftFrom: number, delta: number, replaced?: ShotRange, replacement?: Shot): Shot[] {
  const memberIds = new Set(members.map(r => r.shot.id));
  const shots: Shot[] = ranges.filter(r => r !== replaced).map(({ shot, start }) => {
    if (!memberIds.has(shot.id)) return { ...shot, startMs: start };
    return { ...shot, groupId, startMs: start >= shiftFrom ? start + delta : start };
  });
  if (replacement) shots.push(replacement);
  return shots.sort((a, b) => a.startMs! - b.startMs!);
}

export function changeStationHold(ranges: ShotRange[], station: SelectedStation, durationMs: number,
  view: CameraView, aspect?: number) {
  const { hold, members, start, end } = station;
  const delta = durationMs - (hold?.shot.durationMs ?? 0);
  if (!station.editable || !delta || !Number.isInteger(durationMs) || durationMs < 0 || durationMs > 600000 ||
      delta > station.holdRoom || (!hold && ranges.length >= 256)) return;
  if (hold && durationMs > 0) {
    const shots = resizeClip(ranges, hold, start, start + durationMs);
    if (shots) return { shots, time: start, focus: shots.find(shot => shot.id === hold.shot.id) };
    return;
  }
  const groupId = members[0].shot.groupId ?? crypto.randomUUID();
  let replacement: Shot | undefined;
  if (durationMs) {
    const source = hold?.shot ?? stationShot(members[0].shot.cameraId, groupId, start, view, aspect);
    replacement = { ...source, startMs: start, durationMs, groupId };
  }
  const shots = spliceStationGroup(ranges, members, groupId, end, delta, hold, replacement);
  const neighbor = members.find(r => r !== hold && r.start === end) ?? members.find(r => r !== hold && r.end === start);
  return { shots, time: start, focus: replacement ?? shots.find(s => s.id === neighbor?.shot.id) };
}
