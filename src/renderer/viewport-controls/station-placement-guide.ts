import { eye } from '../../shared/camera-geometry';
import { sampleRange } from '../../shared/camera-sequence';
import type { TargetLookup } from '../../shared/camera-targets';
import type { ShootingCamera, ShotRange } from '../../shared/cinematography';
import type { Vector3 } from '../../shared/project';
import { isStationHold } from '../../shared/station-edit';
import { stationPositionKeys } from '../../shared/station-curve';
import type { CameraGuide } from '../camera/guides/camera-guides';
import type { Placement } from './station-placement';

export function stationPlacementGuide({ placement, camera, paths, track, points, targets, place, previewPoint, invalidPoint, finish, context, base }: {
  placement: Placement; camera: ShootingCamera; paths: Vector3[][]; track: ShotRange[]; points: CameraGuide['points'];
  previewPoint(point: Vector3): void; invalidPoint(): void; targets: TargetLookup; place(point: Vector3): void; finish(selectLast?: boolean): void; context: object; base: object;
}): CameraGuide {
  const prepend = placement.extension?.direction === 'prepend';
  const group = track.filter(r => r.shot.groupId === placement.groupId || r.shot.id === placement.extension?.seedId);
  const moves = group.filter(r => !isStationHold(r.shot));
  if (prepend) moves.reverse();
  const edge = moves.at(-1);
  const knots: Vector3[] = [];
  const times: number[] = [];
  // Walk inward from the selected end, including the previous clip's tangent at the shared station.
  for (let i = moves.length - 1; i >= 0 && knots.length < 3; i--) {
    const range = moves[i];
    const fractions = [...new Set([0, ...stationPositionKeys(range.shot, camera.view).map(k => k.at), 1])].sort((a, b) => a - b);
    if (!prepend) fractions.reverse();
    for (const at of fractions.slice(knots.length ? 1 : 0)) {
      const time = range.start + at * range.shot.durationMs;
      knots.unshift(eye(sampleRange(range, track, camera.view, time, targets, camera.aspect)));
      times.unshift(prepend ? -time : time);
      if (knots.length === 3) break;
    }
  }
  const simpleEdge = edge && edge.shot.keys.length === 2 && !edge.shot.parameterKeys?.length && !edge.shot.bakedAspect;
  const keep = track.map((r, index) => ({ r, path: paths[index] })).filter(({ r }) => !simpleEdge || r !== edge);
  const markers = points.filter(p => p.station).map(p => ({ ...p, active: true, selected: false }));
  if (!group.length) markers.push({ id: camera.id + '/start', point: placement.points[0], active: true,
    selected: false, station: 1, select() {} });
  return {
    id: camera.id, name: camera.name, colorSlot: camera.colorSlot ?? 0, view: placement.base, aspect: placement.aspect ?? 16 / 9,
    paths: keep.map(k => k.path), pathActive: keep.map(k => group.includes(k.r)),
    pathIds: keep.map(k => k.r.shot.id), pathGroups: keep.map(k => k.r.shot.groupId ?? k.r.shot.id),
    points: markers, interactive: true, active: true, whole: false, showFrustum: false, mergeStation: false,
    context, base, cancel() {}, placement: { points: placement.points, previewPoints: knots.length ? knots : placement.points,
      previewTimes: knots.length ? times : undefined,
      linear: placement.extension?.pathMode === 'linear', place, previewPoint, invalidPoint, finish }
  };
}
