import { shotAt, visibleShotRanges, type ShootingCamera, type ShotRange } from '../../shared/cinematography';

// Split only at edit boundaries. Overlapping tracks use the same priority as
// playback, and an occluded shot can return after a shorter insert.
export function filmCuts(ranges: ShotRange[], cameras: ShootingCamera[]) {
  const visible = visibleShotRanges(ranges, cameras);
  const boundaries = [...new Set(visible.flatMap(range => [range.start, range.end]))].sort((a, b) => a - b);
  const cuts: ShotRange[] = [];
  for (let i = 1; i < boundaries.length; i++) {
    const start = boundaries[i - 1];
    const end = boundaries[i];
    const active = shotAt(visible, start, cameras);
    if (!active || active.end <= start) continue;
    const previous = cuts.at(-1);
    if (previous && previous.shot === active.shot && previous.end === start) previous.end = end;
    else cuts.push({ shot: active.shot, start, end });
  }
  return cuts;
}
