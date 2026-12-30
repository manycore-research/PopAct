import type { CameraView } from '../../../shared/project';
import type { ShotRange, ShootingCamera } from '../../../shared/cinematography';
import { eye, sampleRange } from '../../../shared/camera-sequence';
import type { TargetLookup } from '../../../shared/camera-targets';
import { isStationHold, translateView } from '../../../shared/station-edit';
import { stationEndpoints } from '../../../shared/station-timing';
import type { GuidePoint } from './camera-guide-edit';

interface StationDisplay {
  track: ShotRange[];
  camera: ShootingCamera;
  view: CameraView;
  targets: TargetLookup;
  pathActive: boolean[];
  item?: ShotRange;
  time: number;
  fraction: number;
  isStation: boolean;
  whole: boolean;
  showKeys(r: ShotRange): boolean;
  canDrag(r: ShotRange): boolean;
  locked: boolean;
  stationName(number: number): string;
  holdLabel(durationMs: number): string;
  keyLabel(time: number): string;
  select(r: ShotRange, ms: number, endpoint: boolean): void;
  focus(view: CameraView): void;
  blockedDrag(r: ShotRange): (() => void) | undefined;
  change(r: ShotRange, at: number, next: CameraView, preview: boolean, select: () => void): void;
}

export function cameraStationMarkers({
  track,
  camera,
  view,
  targets,
  pathActive,
  item,
  time,
  fraction,
  isStation,
  whole,
  showKeys,
  canDrag,
  locked,
  stationName,
  holdLabel,
  keyLabel,
  select: selectStation,
  focus, blockedDrag,
  change
}: StationDisplay) {
  const points: GuidePoint[] = [];
  const currentPosition = eye(view);
  let stationLabel: string | undefined,
    mergeStation = false;
  const endpoints = stationEndpoints(track);
  const groupStations = new Map<string, Map<number, GuidePoint>>();
  for (const [index, r] of track.entries()) {
    const stationsForShot = endpoints.get(r);
    if (!stationsForShot) continue;
    const group = r.shot.groupId ?? r.shot.id;
    const stations = groupStations.get(group) ?? new Map<number, GuidePoint>();
    groupStations.set(group, stations);
    const authored = r.shot.keys.filter((k) => !k.generated);
    const fractions = new Set([
      0,
      ...authored.map((k) => k.at),
      ...(r.shot.parameterKeys ?? [])
        .filter((k) => k.x !== undefined || k.y !== undefined || k.z !== undefined)
        .map((k) => k.at)
    ]);
    if (!isStationHold(r.shot)) fractions.add(1);
    for (const at of [...fractions].sort((a, b) => a - b)) {
      const ms = at === 1 ? r.end : r.start + at * r.shot.durationMs;
      const station = at === 0 ? stationsForShot.start : at === 1 ? stationsForShot.end : undefined;
      const endpoint = !!station;
      const hold = station?.hold;
      const selected =
        !!isStation &&
        !!item &&
        ((r === item && (at === fraction || isStationHold(item.shot))) ||
          (!!hold && item === hold) ||
          (!!r.shot.groupId && group === item.shot.groupId && ms === time));
      const pose = sampleRange(r, track, camera.view, ms, targets, camera.aspect);
      const position = eye(pose);
      const select = () => selectStation(hold ?? r, hold?.start ?? ms, endpoint);
      const existing = station && stations.get(station.time);
      const holdDuration = hold?.shot.durationMs ?? (isStationHold(r.shot) ? r.shot.durationMs : 0);
      const label = station ? stationName(station.number) : keyLabel(ms);
      const coincident =
        currentPosition.every((v, j) => Math.abs(v - position[j]) < 1e-5) &&
        view.target.every((v, j) => Math.abs(v - pose.target[j]) < 1e-5) &&
        (view.up ?? [0, 1, 0]).every((v, j) => Math.abs(v - (pose.up ?? [0, 1, 0])[j]) < 1e-5) &&
        Math.abs((view.fov ?? 45) - (pose.fov ?? 45)) < 1e-5;
      if (endpoint && coincident && !whole) {
        if (selected) stationLabel = label + '  |  ' + holdLabel(holdDuration);
        else mergeStation = true;
      }
      if (!endpoint && !showKeys(r)) continue;
      if (existing) {
        existing.active ||= pathActive[index];
        continue;
      }
      const canEdit = !locked && canDrag(r);
      const marker: GuidePoint = {
        id: r.shot.id + '/' + at,
        clipId: r.shot.id,
        point: position,
        station: station?.number,
        active: pathActive[index],
        selected,
        label: endpoint ? camera.name + ' · ' + label : label,
        select,
        activateOnPress: endpoint,
        blockedDrag: endpoint && !locked && !canEdit ? blockedDrag(r) : undefined,
        selectOnDrag: !endpoint,
        doubleSelect: endpoint ? () => focus(pose) : undefined,
        change: canEdit ? (p, preview) => change(r, at, translateView(pose, position, p), preview, select) : undefined
      };
      if (station) stations.set(station.time, marker);
      points.push(marker);
    }
  }
  if (stationLabel || whole) mergeStation = false;
  return { points, stationLabel, mergeStation };
}
