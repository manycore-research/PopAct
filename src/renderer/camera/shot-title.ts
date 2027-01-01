import type { ShotRange } from '../../shared/cinematography';
import type { CameraWorkspaceState } from './camera-workspace-state';

export function shotTitleFor(range: ShotRange, ranges: ShotRange[], t: CameraWorkspaceState['t']) {
  return range.shot.name?.trim() || t('timeline.shotLabel', { number: ranges.indexOf(range) + 1 });
}
