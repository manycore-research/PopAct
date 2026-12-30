import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { eye } from '../../shared/camera-geometry';
import { changeStationHold, groupGrowthRoom, spliceStationGroup, stationAt, stationGroup, type ExtensionDirection } from '../../shared/station-timing';
import { sampleRange } from '../../shared/camera-sequence';
import { stationPathMode } from '../../shared/station-curve';
import { isStationHold, translateView } from '../../shared/station-edit';
import type { CameraView, Vector3 } from '../../shared/project';
import { stationShot, stationShotDurationMs } from '../../shared/station-shot';
import type { CameraWorkspaceState } from '../camera/camera-workspace-state';
import type { CameraWorkspaceEdits } from '../camera/camera-workspace-edits';

export interface Placement {
  cameraId: string; groupId: string; base: CameraView; aspect?: number; points: Vector3[]; clips: string[];
  extension?: { direction: ExtensionDirection; seedId: string; pathMode: 'curve' | 'linear' };
  revision: number; start: number; selection: Set<string>;
}

function placementView(session: Placement, point: Vector3) {
  return translateView(session.base, session.points[0], point);
}

export function useStationPlacement(state: CameraWorkspaceState, edits: CameraWorkspaceEdits, editingTimeline: boolean, pathSelected = false) {
  const { selectedCameraBody, selected, selection, project, time, showGuides, visibleLayout, locked, saving } = state;
  const [session, setSession] = useState<Placement>();
  const writing = useRef(false);
  const [finish, setFinish] = useState<{ groupId: string; selectLast: boolean }>();

  const editingView = showGuides && visibleLayout !== 'shooting' && !state.playing && !state.busy &&
    !state.exportRange && !state.generating;
  const placing = session && selected?.id === session.cameraId && (session.extension || selectedCameraBody === session.cameraId) &&
    selection === session.selection && time === session.start && !selected.hidden && editingView &&
    !editingTimeline && (writing.current || project.revision <= session.revision) ? session : undefined;
  useLayoutEffect(() => { if (session && !placing) setSession(undefined); }, [session, placing]);
  const camera = state.liveCameras.find(c => c.id === selectedCameraBody);
  const showShotToolbar = !!camera && camera.id === selected?.id && !project.selectedObjectId && !selection.size &&
    !camera.hasTrack && !camera.pending?.length && !camera.hidden && !placing && editingView &&
    !state.guideDraft && !state.inspectorPreview;
  const canStartStations = showShotToolbar;
  const creationDisabled = locked || saving || editingTimeline || state.shots.length >= 256;

  const item = state.range;
  const station = item && selected && !selected.hidden && !placing && editingView && (!pathSelected || isStationHold(item.shot)) && !selectedCameraBody &&
    !project.selectedObjectId && selection.size === 1 && selection.has(item.shot.id) && !state.guideDraft &&
    !state.inspectorPreview ? stationAt(state.ranges, item, time, selected) : undefined;
  const stationDisabled = locked || saving || editingTimeline || !station?.editable;
  function extensionBlockReason() {
    if (!station) return;
    if (saving || locked || editingTimeline) return state.t('camera.extensionBusy');
    if (state.shots.length >= 256) return state.t('camera.extensionShotLimit');
    if (station.bound) return state.t('camera.bindingWarning');
    if (!station.extendable) return state.t('camera.extensionUnsupported');
    if (station.room < stationShotDurationMs) return state.t('camera.noPlacementRoom');
  }
  const extensionReason = extensionBlockReason();

  const [notice, setNotice] = useState<{ text: string }>();
  const [candidate, setCandidate] = useState<{ session: Placement; point: Vector3 }>();
  const lastCandidate = useRef<typeof candidate>(undefined);
  const announce = (text: string) => setNotice({ text });
  const dismissNotice = () => setNotice(undefined);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(undefined), 3000);
    return () => clearTimeout(timeout);
  }, [notice]);
  function previewPoint(point: Vector3) {
    if (!placing) return;
    const last = lastCandidate.current;
    if (last?.session === placing && point.every((n, i) => n === last.point[i])) return;
    lastCandidate.current = { session: placing, point };
    setCandidate(lastCandidate.current);
  }
  const previewView = placing && placementView(placing,
    candidate?.session === placing ? candidate.point : placing.points[placing.points.length - 1]);
  const warnBinding = () => announce(state.t('camera.bindingWarning'));
  const invalidPoint = () => announce(state.t('camera.invalidPlacement'));

  function beginExtension(direction: ExtensionDirection) {
    if (extensionReason) return announce(extensionReason);
    if (!station || !item || !selected ||
        !(direction === 'prepend' ? station.first : station.last)) return;
    const edge = direction === 'prepend' ? station.members[0] : station.members[station.members.length - 1];
    const moves = station.members.filter(r => !isStationHold(r.shot));
    const adjacent = direction === 'prepend' ? moves[0] : moves.at(-1);
    const ms = direction === 'prepend' ? edge.start : edge.end;
    const base = sampleRange(edge, state.ranges, selected.view, ms, state.targets, selected.aspect);
    announce(state.t(direction === 'prepend' ? 'camera.prependHint' : 'camera.placementHint'));
    setSession({ cameraId: selected.id, groupId: edge.shot.groupId ?? crypto.randomUUID(),
      extension: { direction, seedId: edge.shot.id, pathMode: stationPathMode(adjacent?.shot ?? edge.shot) },
      revision: project.revision, selection, start: time, base, aspect: edge.shot.aspect ?? selected.aspect,
      points: [eye(base)], clips: [] });
    state.editor.current?.querySelector('canvas')?.focus();
  }

  function setHoldDuration(durationMs: number) {
    if (!station || !item || !selected || stationDisabled) return;
    const view = sampleRange(item, state.ranges, selected.view, time, state.targets, selected.aspect);
    const edit = changeStationHold(state.ranges, station, durationMs, view, item.shot.aspect ?? selected.aspect);
    if (!edit) return;
    void edits.save({ ...state.sequence, shots: edit.shots }, () => {
      if (edit.focus) state.seek(edit.time, edit.focus, true, true);
      else { state.setCursor(edit.time); state.selectCamera(selected.id); }
    });
  }

  function addFixed() {
    if (!canStartStations || !camera || creationDisabled) return;
    const shot = stationShot(camera.id, crypto.randomUUID(), time, camera.view, camera.aspect);
    state.editor.current?.querySelector('canvas')?.focus();
    void edits.save({ ...state.sequence, shots: [...state.positioned, shot] }, () => state.seek(time, shot, true, true));
  }

  function beginPlacement() {
    if (!canStartStations || !camera || creationDisabled) return;
    announce(state.t('camera.placementHint'));
    setSession({ cameraId: camera.id, groupId: crypto.randomUUID(), revision: project.revision,
      selection, start: time, base: camera.view, aspect: camera.aspect, points: [eye(camera.view)], clips: [] });
    state.editor.current?.querySelector('canvas')?.focus();
  }

  function place(point: Vector3) {
    if (!placing || locked || writing.current || finish || placing.revision !== project.revision) return;
    if (state.shots.length >= 256) return announce(state.t('camera.extensionShotLimit'));
    const previous = placing.points[placing.points.length - 1];
    if (previous.every((n, i) => Math.abs(n - point[i]) < 1e-6)) return invalidPoint();
    const extension = placing.extension;
    const seed = extension && state.ranges.find(r => r.shot.id === extension.seedId);
    const members = seed ? stationGroup(state.ranges, seed) : [];
    if (extension && (!seed || !selected || groupGrowthRoom(state.ranges, members, selected) < stationShotDurationMs)) {
      announce(state.t('camera.noPlacementRoom'));
      return;
    }
    const prepend = extension?.direction === 'prepend';
    const startMs = extension ? (prepend ? members[0].start : members[members.length - 1].end)
      : placing.start + placing.clips.length * stationShotDurationMs;
    const opening = placementView(placing, prepend ? point : previous);
    const closing = placementView(placing, prepend ? previous : point);
    const clip = stationShot(placing.cameraId, placing.groupId, startMs, opening, placing.aspect, closing);
    if (extension) clip.pathMode = extension.pathMode;
    const shots = extension ? spliceStationGroup(state.ranges, members, placing.groupId, startMs, clip.durationMs, undefined, clip)
      : [...state.positioned, clip];
    writing.current = true;
    void edits.save({ ...state.sequence, shots }, () =>
      setSession(current => current === placing ? { ...placing, revision: project.revision + 1, clips: [...placing.clips, clip.id],
        points: [...placing.points, point] } : current)).finally(() => { writing.current = false; });
  }

  function finishPlacement(selectLast = true) {
    dismissNotice();
    if (placing) setFinish({ groupId: placing.groupId, selectLast });
  }

  // A right-click or Enter can arrive before the last station's save reaches the timeline.
  useLayoutEffect(() => {
    if (!finish) return;
    if (placing?.groupId === finish.groupId) {
      if (saving || placing.revision !== project.revision) return;
      const last = state.ranges.find(r => r.shot.id === placing.clips.at(-1));
      if (finish.selectLast && last) state.seek(placing.extension?.direction === 'prepend' ? last.start : last.end, last.shot, true, true);
      setSession(undefined);
    }
    setFinish(undefined);
  }, [finish, placing, saving, project.revision, state]);

  function undoPlacement() {
    if (!placing?.clips.length || locked || writing.current || finish || placing.revision !== project.revision) return;
    writing.current = true;
    void edits.commitEdit(async () => {
      await window.studio.restoreProject(project.projectId, placing.revision, 'undo');
      setSession(current => current === placing ? { ...placing, revision: placing.revision + 1, clips: placing.clips.slice(0, -1),
        points: placing.points.slice(0, -1) } : current);
    }).finally(() => { writing.current = false; });
  }
  return { notice, announce, dismissNotice, previewPoint, previewView, invalidPoint, warnBinding, station, stationDisabled, extensionReason, beginExtension, setHoldDuration, showShotToolbar, canStartStations, creationDisabled, addFixed, placing, beginPlacement, finishPlacement, undoPlacement, place };
}
