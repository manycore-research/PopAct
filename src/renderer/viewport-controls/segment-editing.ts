import { useMemo } from 'react';
import { eye, sampleRange } from '../../shared/camera-sequence';
import { shotRanges, type ShotRange } from '../../shared/cinematography';
import type { Vector3 } from '../../shared/project';
import { editStationPose, isStationHold, translateView } from '../../shared/station-edit';
import { resizeClip, stretchLimits } from '../../shared/clip-edit';
import { stationGroup } from '../../shared/station-timing';
import { cameraPathLength } from '../../shared/camera-path-display';
import { insertViewportStation } from '../../shared/viewport-path';
import type { CameraWorkspaceState } from '../camera/camera-workspace-state';
import type { CameraWorkspaceEdits } from '../camera/camera-workspace-edits';

export function useSegmentEditing(state: CameraWorkspaceState, edits: CameraWorkspaceEdits, range: ShotRange | undefined,
  editingTimeline: boolean, warnBinding: () => void) {
  const { selected, ranges, targets, locked, saving, showGuides, visibleLayout, guideDraft, busy, generating } = state;
  const editingPath = showGuides && visibleLayout !== 'shooting' && !busy && !generating && !state.playing &&
    !state.exportRange && !guideDraft && !state.inspectorPreview && !state.project.selectedObjectId && !state.selectedCameraBody;
  const active = !!range && !!selected && !selected.hidden && editingPath &&
    !isStationHold(range.shot) && !range.shot.transition && !range.shot.gapFill;
  const split = useMemo(() => active ? insertViewportStation(range, ranges, selected, targets) : undefined,
    [active, range, ranges, selected, targets]);
  if (!active) return;
  const members = stationGroup(ranges, range);
  const bound = members.some(({ shot }) => shot.lookAt || shot.follow || shot.gaze && shot.gaze.mode !== 'free' ||
    shot.framingTemplate || ranges.some(r => [r.shot.transition, r.shot.gapFill].some(link => link?.from === shot.id || link?.to === shot.id)));
  const disabled = locked || saving || editingTimeline || members.some(r => r.shot.sourceLocked);
  const maxMs = Math.min(600000, range.shot.durationMs + stretchLimits(ranges, range, 'right', selected.pending).space);
  const middleTime = split?.time ?? range.start + range.shot.durationMs / 2;
  const view = sampleRange(range, ranges, selected.view, middleTime, targets, selected.aspect);
  const point = eye(view);
  const insertDisabled = disabled || !split || bound || state.shots.length >= 256;
  function insert(position?: Vector3, preview = false) {
    if (bound && !disabled) return warnBinding();
    if (insertDisabled || !split || !range || !selected) return;
    const next = ranges.flatMap(r => r === range ? split.shots : [{ ...r.shot, startMs: r.start }]);
    const right = split.shots[split.shots.length - 1];
    const splitRanges = shotRanges(next);
    const item = splitRanges.find(r => r.shot.id === right.id)!;
    const at = (split.time - item.start) / right.durationMs;
    let shots = position ? editStationPose(splitRanges, item, at, translateView(view, point, position), selected, targets) : next;
    let time = split.time;
    if (position && split.shots.length === 2 && range.shot.pathMode) {
      const edited = shotRanges(shots);
      const left = edited.find(r => r.shot.id === range.shot.id)!;
      const tail = edited.find(r => r.shot.id === right.id)!;
      const a = cameraPathLength(left, edited, selected, targets);
      const b = cameraPathLength(tail, edited, selected, targets);
      if (a + b > 0) {
        const duration = Math.max(1, Math.min(range.shot.durationMs - 1, Math.round(range.shot.durationMs * a / (a + b))));
        time = range.start + duration;
        shots = shots.map(shot => {
          if (shot.id === left.shot.id) return { ...shot, durationMs: duration };
          if (shot.id === right.id) return { ...shot, startMs: time, durationMs: range.shot.durationMs - duration };
          return shot;
        });
      }
    }
    const focus = shots.find(shot => shot.id === right.id)!;
    edits.applyGuide({ ...state.sequence, shots }, preview, () => state.seek(time, focus, split.shots.length === 2, true));
  }
  return { range, point, disabled, bound,
    maxMs, insert, insertDisabled, resize(ms: number) {
      if (disabled) return;
      const shots = resizeClip(ranges, range, range.start, range.start + ms, selected.pending);
      if (shots) void edits.save({ ...state.sequence, shots });
    }
  };
}
