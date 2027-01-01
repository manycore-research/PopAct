import { editLightMotion } from '../../shared/light-motion-keys';
import { cameraBodyPoints, fitEditorSelection } from '../../shared/editor-framing';
import { deleteViewportClips } from '../../shared/viewport-path';
import { useSegmentEditing } from '../viewport-controls/segment-editing';
import { positionPointControl, positionStationTools } from '../viewport-controls/station-tools';
import { stationPlacementGuide } from '../viewport-controls/station-placement-guide';
import { motionGuideColors } from './guides/motion-guide-colors';
import { layoutShotMode, type ShotModePlacement } from '../viewport-controls/path-mode-position';
import { positionCameraToolbar } from '../viewport-controls/toolbar-position';
import { positionViewportPanel } from '../viewport-controls/viewport-panel-position';
import { useStationPlacement } from '../viewport-controls/station-placement';
import { setSoftboxKey } from '../../shared/softbox-motion';
import { removeKeyframe } from '../../shared/clip-edit';
import { stationMembers } from '../../shared/station-edit';
import { softboxGuide } from './guides/softbox-guide';
import { canShapeStationPath } from '../../shared/station-curve';
import { isStationHold, stationGaze, translateShot, translateView } from '../../shared/station-edit';
import { characterTrajectoryGuides } from './guides/character-trajectory-guides';
import type { CameraGuide } from './guides/camera-guides';
import { cameraStationMarkers } from './guides/camera-station-markers';
import type { ModelObject } from '../../shared/modeling';
import type { CameraView, Vector3 } from '../../shared/project';
import { editPending } from '../../shared/pending-camera-keys';
import { bakeShot, eye, sampleRange, resolvedGaze, surfaceGaze } from '../../shared/camera-sequence';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ShotRange, Shot } from '../../shared/cinematography';
import type { CameraWorkspaceState } from './camera-workspace-state';
import type { CameraWorkspaceEdits } from './camera-workspace-edits';
import { formatTimelineTime } from '../../shared/timeline-time';

export function useCameraWorkspaceGuides(state: CameraWorkspaceState, edits: CameraWorkspaceEdits,
  characterTracks: typeof state.sequence.objects, characterModels: ModelObject[] | undefined, editingTimeline: boolean) {
  const {
    t, generating, committed, guideDraft, setGuideDraft, sequence, shots, cameras, ranges,
    softboxes, exportRange, showGuides, display, selection, setSelection, setRevealTrack, cameraId,
    trajectoryTarget, selected, time, setFocusShot,
    selectedCameraBody, setSelectedCameraBody, range, fraction, currentKey, targets, selectedLight,
    setLightDraft, displayedLight, tracks, liveCameras, playing, exporting, locked,
    visibleLayout, sceneStationSelection, selectLightKey, selectTrajectory, seek, selectCamera, selectCameraShots,
    project, port,
  } = state;
  const {
    applyGuide, saveLights, save, saveStation,
  } = edits;

  const scenePathSelection = useRef<Set<string>>(undefined);
  const sceneGroupSelection = useRef<{ ids: Set<string>; shotId: string }>(undefined);
  const lastModePosition = useRef<{ group: string; position?: ShotModePlacement }>(undefined);
  const modeMenu = useRef<HTMLDivElement>(null);
  const selectedGroup = sceneGroupSelection.current?.ids === selection ? sceneGroupSelection.current : undefined;
  const selectedSegments = ranges.filter(r => r.shot.cameraId === selected?.id && selection.has(r.shot.id));
  const selectedSegment = selectedSegments.find(r => r.shot.id === selectedGroup?.shotId) ?? selectedSegments[0];
  const modeMembers = selectedSegment ? ranges.filter(r => r.shot.cameraId === selectedSegment.shot.cameraId &&
    (selectedSegment.shot.groupId ? r.shot.groupId === selectedSegment.shot.groupId : r === selectedSegment)) : [];
  const modeShot = (modeMembers.find(r => r.shot.motion === 'keyframes') ?? modeMembers.find(r => r.shot.groupId))?.shot;
  const pathGroupSelected = !!selectedSegment && !!selectedGroup &&
    showGuides && visibleLayout !== 'shooting' && !selected?.hidden && !locked;
  const showMode = pathGroupSelected && !!modeShot;
  const showPathHint = pathGroupSelected && !!port;
  const modeBound = modeMembers.some(({ shot }) => shot.follow || shot.lookAt || (shot.gaze && shot.gaze.mode !== 'free'));
  const editableMode = !modeBound && modeMembers.every(r => !r.shot.sourceLocked && canShapeStationPath(r.shot) &&
    !ranges.some(other => other.shot.transition?.from === r.shot.id || other.shot.transition?.to === r.shot.id));
  function selectModeGroup() {
    if (!selectedSegment || !selected) return;
    selectCameraShots(selected.id, selection, selectedSegment.shot.id);
  }
  function setPathMode(mode: NonNullable<Shot['pathMode']>) {
    if (showMode && modeBound) return warnBinding();
    if (!showMode || !editableMode || modeMembers.every(r => r.shot.pathMode === mode)) return;
    const members = new Set(modeMembers.map(r => r.shot));
    const next = shots.map(s => members.has(s) ? { ...s, pathMode: mode,
      keys: s.keys.map(({ incoming, outgoing, ...key }) => key) } : s);
    void save({ cameras, shots: next });
  }
  const shotMenu = useRef<HTMLDivElement>(null);
  const stationMenu = useRef<HTMLDivElement>(null);
  const { notice, announce, dismissNotice, previewPoint, previewView, invalidPoint, warnBinding, station, stationDisabled, extensionReason, beginExtension, setHoldDuration, showShotToolbar, creationDisabled, addFixed,
    placing, beginPlacement, finishPlacement, undoPlacement, place } =
    useStationPlacement(state, edits, editingTimeline, selection !== sceneStationSelection.current && !state.selectedShotKey);
  const stationTools = station && selected && {
    menu: stationMenu, station, disabled: stationDisabled || (!station.hold && (shots.length >= 256 || station.room === 0)),
    extensionReason, warnBinding,
    maxHoldMs: Math.min(600000, (station.hold?.shot.durationMs ?? 0) + station.holdRoom),
    color: motionGuideColors.active, extend: beginExtension, setDuration: setHoldDuration,
  };
  const segmentMenu = useRef<HTMLDivElement>(null);
  const singleSegment = !placing && selection.size === 1 && !state.selectedShotKey &&
    selection !== sceneStationSelection.current && !selectedGroup ? selectedSegment : undefined;
  const segment = useSegmentEditing(state, edits, singleSegment, editingTimeline, warnBinding);
  const gazeMenu = useRef<HTMLDivElement>(null);
  const [gazeTarget, setGazeTarget] = useState<{ cameraId: string; selection: Set<string>; time: number }>();
  const gazeSelected = !!selected && gazeTarget?.cameraId === selected.id && gazeTarget.selection === selection &&
    gazeTarget.time === time && !placing && !locked && showGuides && visibleLayout !== 'shooting' && !project.selectedObjectId;
  const gazeShot = range?.shot.cameraId === selected?.id ? range?.shot : undefined;
  const gazeBinding = gazeShot ?? selected;
  const gazeLocked = !!gazeBinding?.lookAt || (!!gazeBinding?.gaze && gazeBinding.gaze.mode !== 'free');
  function toggleGaze() {
    if (!gazeSelected || !selected || editingTimeline || state.saving) return;
    const view = liveCameras.find(c => c.id === selected.id)?.view;
    if (!view || gazeShot?.sourceLocked) return;
    const gaze = gazeLocked ? { mode: 'free' as const } : { mode: 'world' as const, point: view.target };
    const changes = { lookAt: undefined, lookAtPart: undefined, gaze };
    if (edits.inspectorCamera?.id === selected.id && range?.shot === gazeShot) edits.changeBindings(changes);
    else void save({ ...sequence, cameras: cameras.map(c => c.id === selected.id ? { ...c, ...changes } : c) });
  }
  const lightKey = useRef<{ selection: Set<string>; id: string; time: number; intervalStart?: number }>(undefined);
  // Only a selection made on a visible guide owns destructive scene commands.
  const markerSelection = useRef<{ ids: Set<string>; range: ShotRange; time: number; endpoint: boolean }>(undefined);
  function handlePathKey(key: string, modifier: boolean) {
    if (placing) {
      if (modifier && key === 'z') undoPlacement();
      else if (!modifier && key === 'enter') finishPlacement();
      else if (!modifier && key === 'escape') finishPlacement(false);
      return true;
    }
    if (modifier) return false;
    const deleting = key === 'delete' || key === 'backspace';
    const light = lightKey.current;
    if (deleting && light && light.selection === selection && selectedLight?.objectId === light.id) {
      if (display.lights && softboxes)
        void saveLights(softboxes.map(box => box === selectedLight ? (light.intervalStart === undefined ? setSoftboxKey(box, light.time) : editLightMotion(box, light.intervalStart, light.time)) : box), light.id);
      return true;
    }
    if (!showGuides) return false;
    const marker = markerSelection.current?.ids === selection ? markerSelection.current :
      sceneStationSelection.current === selection && state.selectedShotKey && range ? { range, time, endpoint: true } : undefined;
    const path = selection === scenePathSelection.current;
    if (deleting) {
      if (gazeSelected || ((marker || path) && modeMembers.some(r => r.shot.sourceLocked))) return true;
      if (marker && !marker.endpoint) {
        const at = (marker.time - marker.range.start) / marker.range.shot.durationMs;
        const next = removeKeyframe(shots, marker.range.shot.id, 'motion', at);
        if (next) void save({ cameras, shots: next }, () => setSelection(new Set()));
        return true;
      }
      if (!path && !marker) return false;
      let ids = selection;
      if (marker) {
        ids = new Set(stationMembers(ranges, marker.range, (marker.time - marker.range.start) / marker.range.shot.durationMs).keys());
      } else if (selectedGroup) {
        ids = new Set(modeMembers.map(member => member.shot.id));
      }
      if (!ranges.some(r => ids.has(r.shot.id) && r.shot.sourceLocked))
        void save({ cameras, shots: deleteViewportClips(ranges, ids) }, () => { setSelection(new Set()); setFocusShot(undefined); });
      return true;
    }
    if (key === 'insert' && segment && !gazeSelected) {
      segment.insert();
      return true;
    }
    if (!selectedSegment || !selected || (!path && !marker)) return false;
    if (key === 'escape') {
      if (selectedGroup) {
        setSelection(new Set()); setFocusShot(undefined); setSelectedCameraBody(undefined);
      } else {
        const ids = new Set(modeMembers.map(member => member.shot.id));
        scenePathSelection.current = ids;
        sceneGroupSelection.current = { ids, shotId: selectedSegment.shot.id };
        setSelection(ids);
      }
      return true;
    }
    return false;
  }
  // Guide gestures compare context identity to detect edits that invalidate an active drag.
  const editTime = playing ? null : time;
  const revision = project.revision;
  const guideContext = useMemo(() => ({
    committed, revision, editTime, cameraId, selection, trajectoryTarget, locked, showGuides,
  }), [committed, revision, editTime, cameraId, selection, trajectoryTarget, locked, showGuides]);

  const hideGuides = project.webScene?.cameraSpace === '2d' || generating || visibleLayout === 'shooting' || (!!exportRange && !playing) || exporting;
  // During playback only camera poses and film aspects depend on the playhead.
  const playbackGuidesInstalled = useRef(false);
  useLayoutEffect(() => {
    playbackGuidesInstalled.current = false;
  }, [playing, port, hideGuides, guideContext, tracks, sequence, guideDraft, selectedCameraBody,
    project.projectId, project.selectedObjectId, project.modeling, state.inspectorObjects, displayedLight, characterTracks, characterModels, t]);
  useLayoutEffect(() => {
    if (!port) return;
    if (playing && playbackGuidesInstalled.current) {
      if (!hideGuides) port.updateGuideViews(liveCameras);
      return;
    }
    playbackGuidesInstalled.current = playing;
    if (hideGuides) {
      port.guides([]);
      return;
    }
    const characterGuides = display.paths ? characterTrajectoryGuides({
      models: characterModels ?? state.inspectorObjects, tracks: characterTracks ?? [], selected: trajectoryTarget,
      locked, context: guideContext, base: committed, select: selectTrajectory,
      change: (track, preview) => applyGuide({ ...sequence,
        objects: sequence.objects?.map(o => o.id === track.id && !o.part ? track : o) }, preview),
      cancel: () => setGuideDraft(undefined)
    }) : [];
    const cameraGuides = tracks.flatMap<CameraGuide>(({ camera, paths, track }, i) => {
      if (camera.hidden || (!showGuides && !placing)) return [];
      const view = liveCameras[i].view;
      const placement = placing?.cameraId === camera.id ? placing : undefined;
      const owner = camera.id === selected?.id;
      const whole = !project.selectedObjectId && selectedCameraBody === camera.id && !selection.size;
      const item = range?.shot.cameraId === camera.id ? range : undefined;
      const binding = item?.shot ?? camera;
      const boundPoint = !!binding.lookAt || binding.gaze?.mode === 'world';
      const pathActive = track.map(r => whole || selection.has(r.shot.id));
      const isStation =
        item &&
        (selection === sceneStationSelection.current || state.selectedShotKey) &&
        selection.size === 1 &&
        selection.has(item.shot.id) &&
        !item.shot.transition &&
        !item.shot.gapFill &&
        (isStationHold(item.shot) ||
          fraction === 0 ||
          fraction === 1 ||
          !!currentKey ||
          item.shot.parameterKeys?.some(
            (k) => k.at === fraction && (k.x !== undefined || k.y !== undefined || k.z !== undefined)
          ));
      const stationEndpoint = isStation && item && (fraction === 0 || fraction === 1 || isStationHold(item.shot));
      const selectBody = () => {
        setGazeTarget(undefined);
        selectCamera(camera.id);
        setRevealTrack({ id: camera.id });
      };
      const cancel = () => setGuideDraft(undefined);
      const groupOf = (r: ShotRange) =>
        r.shot.groupId ? track.filter((other) => other.shot.groupId === r.shot.groupId) : [r];
      function selectPath(r: ShotRange, single = false) {
        const ids = new Set((single ? [r] : track).map(member => member.shot.id));
        setGazeTarget(undefined);
        scenePathSelection.current = ids;
        sceneGroupSelection.current = single ? undefined : { ids, shotId: r.shot.id };
        selectCameraShots(camera.id, ids, r.shot.id);
      }
      function translate(from: Vector3, to: Vector3, preview: boolean, r?: ShotRange) {
        const ids = new Set((r ? groupOf(r) : track).map((member) => member.shot.id));
        const updated = shots.map((s) => {
          if (!ids.has(s.id)) return s;
          const member = track.find((m) => m.shot.id === s.id)!;
          const shot =
            r && (s.transition || s.gapFill) ? bakeShot(member, track, camera.view, targets, camera.aspect) : s;
          return translateShot(shot, camera.view, from, to);
        });
        const moved = r
          ? cameras
          : cameras.map((c) =>
              c === camera
                ? {
                    ...c,
                    view: translateView(c.view, from, to),
                    pending: c.pending?.map((k) => ({
                      ...k,
                      motion: k.motion && translateView(k.motion, from, to),
                      framing: k.framing && translateView(k.framing, from, to)
                    }))
                  }
                : c
            );
        applyGuide({ cameras: moved, shots: updated }, preview, r ? () => selectPath(r) : whole ? undefined : selectBody);
      }
      const canDragStation = (r: ShotRange) => groupOf(r).every(({ shot }) =>
        !shot.sourceLocked && !shot.follow && !shot.transition && !shot.gapFill &&
        (!shot.framingTemplate && (shot.gaze?.mode !== 'legacy' || !!shot.lookAt)) &&
        !track.some(other => other.shot.transition?.from === shot.id || other.shot.transition?.to === shot.id));
      const canDragPath = (r: ShotRange) => canDragStation(r) && groupOf(r).every(({ shot }) =>
        !shot.lookAt && (!shot.gaze || shot.gaze.mode === 'free'));
      const canMoveBody = !track.some((r) => r.shot.sourceLocked);
      function change(next: CameraView, preview: boolean) {
        if (isStation && item && !whole) saveStation(item, fraction, next, preview);
        else if (track.length) translate(eye(view), eye(next), preview);
        else {
          const pending = camera.pending?.find((k) => k.time === time);
          const nextCamera = pending
            ? editPending(camera, time, pending.motion || boundPoint ? 'motion' : 'framing', next)
            : { ...camera, view: next };
          applyGuide({ shots, cameras: cameras.map((c) => (c === camera ? nextCamera : c)) }, preview, whole ? undefined : selectBody);
        }
      }
      const canMove = isStation && item && !whole ? canDragStation(item) : canMoveBody;
      function focus(pose: CameraView) {
        const canvas = state.editor.current?.querySelector('canvas');
        if (!port || !canvas) return;
        const next = fitEditorSelection(port.read(), cameraBodyPoints(pose), { width: canvas.clientWidth, height: canvas.clientHeight });
        if (next) port.apply(next);
      }
      function blockedDrag(r: ShotRange) {
        const group = groupOf(r);
        if (!canDragStation(r) && !group.some(m => m.shot.sourceLocked) &&
          group.some(({ shot }) => shot.follow || shot.lookAt || (shot.gaze && shot.gaze.mode !== 'free'))) return warnBinding;
      }
      const { points, stationLabel, mergeStation } = cameraStationMarkers({
        track: playing ? [] : track,
        camera,
        view,
        targets,
        pathActive,
        item,
        time,
        fraction,
        isStation: !!isStation,
        whole,
        showKeys: r => selection.has(r.shot.id) && selection.size === 1 &&
          !selectedGroup && selection !== sceneStationSelection.current,
        canDrag: canDragStation,
        locked,
        stationName: n => t('camera.station') + ' ' + n,
        holdLabel: ms => t('camera.stationHold') + ' ' + formatTimelineTime(ms),
        keyLabel: formatTimelineTime,
        select: (r, ms, endpoint) => {
          const ids = seek(ms, r.shot.id, endpoint, true);
          if (ids) { markerSelection.current = { ids, range: r, time: ms, endpoint }; setGazeTarget(undefined); }
        },
        focus, blockedDrag,
        change: saveStation
      });
      if (placement) return [stationPlacementGuide({
        placement, camera, paths, track, points, targets, place, previewPoint, invalidPoint, finish: finishPlacement, context: guideContext, base: committed
      })];
      const transformVisible = !locked && owner && canMove && (isStation || whole);
      if (showGuides && !playing && ((transformVisible && (stationEndpoint || !track.length)) ||
        (boundPoint && owner && (whole || pathActive.some(Boolean)) && !locked && !item?.shot.sourceLocked)))
        points.unshift({
          id: camera.id + '/gaze',
          snapToScene: true,
          active: true,
          hoverLabel: t('camera.dragGazeTarget'),
          dragLabel: (point, hitObjectId) => hitObjectId && surfaceGaze(binding, targets, time, point, hitObjectId).lookAt
            ? t('camera.releaseGazeTarget') : undefined,
          point: (boundPoint && resolvedGaze(binding, targets, time)) || view.target,
          connect: eye(view),
          select: () => {
            setGazeTarget({ cameraId: camera.id, selection, time });
          },
          change: (p, preview, hitObjectId) => {
            if (!boundPoint && !hitObjectId) return change(stationGaze(view, p), preview);
            const changes = surfaceGaze(binding, targets, time, p, hitObjectId);
            applyGuide(item ? { cameras, shots: shots.map(s => s.id === item.shot.id ? { ...s, ...changes } : s) }
              : { shots, cameras: cameras.map(c => c.id === camera.id ? { ...c, ...changes } : c) }, preview);
          }
        });
      const selectedGaze = gazeSelected && owner ? points.find(p => p.id === camera.id + '/gaze') : undefined;
      if (segment && segment.range.shot.durationMs >= 2 && !gazeSelected && owner) points.push({
        id: segment.range.shot.id + '/insert', clipId: segment.range.shot.id, point: segment.point, insert: true, active: true,
        label: segment.bound ? t('camera.bindingWarning') : t('shortcuts.insert') + ' (Insert)',
        select: () => segment.insert(), change: segment.insertDisabled ? undefined : (p, preview) => segment.insert(p, preview)
      });
      return [
        {
          id: camera.id,
          name: camera.name,
          colorSlot: camera.colorSlot ?? 0,
          view,
          paths: display.paths || placement ? paths : [],
          pathActive,
          previewGroup: guideDraft?.base === committed && guideDraft.station?.cameraId === camera.id
            ? guideDraft.station.groupId ?? guideDraft.station.id : undefined,
          pathGroups: track.map(r => r.shot.groupId ?? r.shot.id),
          showFrustum: showGuides,
          pathIds: track.map((r) => r.shot.id),
          points: display.paths || placement ? points : [],
          active: whole || pathActive.some(Boolean),
          aspect: liveCameras[i].aspect ?? 16 / 9,
          mergeStation,
          interactive: !locked,
          whole,
          controlAnchors: owner ? (canvas, projectPoint) => {
            positionPointControl(segmentMenu.current, canvas, segment && projectPoint(segment.point), -32);
            positionPointControl(gazeMenu.current, canvas, selectedGaze && projectPoint(selectedGaze.point), 28);
          } : undefined,
          stationAnchor: station && !gazeSelected && owner && item ? (rect, canvas, projectPoint, moving) => {
            const p = projectPoint(eye(sampleRange(item, track, camera.view, time, targets, camera.aspect)));
            const edge = station.first ? station.members.find(r => !isStationHold(r.shot)) :
              [...station.members].reverse().find(r => !isStationHold(r.shot));
            const path = edge && paths[track.indexOf(edge)];
            let toward;
            if (path && p) {
              for (let i = 0; i < path.length; i++) {
                const screen = projectPoint(path[station.first ? i : path.length - 1 - i]);
                if (screen && Math.hypot(screen.x - p.x, screen.y - p.y) >= 2) { toward = screen; break; }
              }
            }
            const obstacles = points.filter(marker => marker.station && !marker.selected).flatMap(marker => {
              const s = projectPoint(marker.point);
              return s ? [{ left: s.x - 19, top: s.y - 16, width: 38, height: 32 }] : [];
            });
            positionStationTools(stationMenu.current, canvas, moving ? undefined : p, stationLabel ? rect : undefined, toward, obstacles);
          } : undefined,
          bodyAnchor: showShotToolbar && !gazeSelected && whole ? (anchor, canvas) => positionCameraToolbar(shotMenu.current, canvas, anchor) : undefined,
          modeAnchor: showMode && owner ? (canvas, stations, segments, obstacles) => {
            const menu = modeMenu.current;
            if (!menu) return;
            const { left, top, width, height } = canvas.getBoundingClientRect();
            for (const el of menu.parentElement!.querySelectorAll('.camera-name-label,.model-name-label,.editor-view-actions button,.object-toolbar,[data-station-label],.segment-duration')) {
              if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue;
              const box = el.getBoundingClientRect();
              obstacles.push({ left: box.left - left, top: box.top - top, width: box.width, height: box.height });
            }
            const group = modeShot!.groupId ?? modeShot!.id;
            const first = segments[0];
            const position = layoutShotMode({ stations, segments, obstacles, size: { width: menu.offsetWidth, height: menu.offsetHeight },
              viewport: { left: 0, top: 0, width, height }, previous: lastModePosition.current?.group === group ? lastModePosition.current.position : undefined,
              startDirection: first && { x: first.from.x - first.to.x, y: first.from.y - first.to.y } });
            const placed = positionViewportPanel(menu, canvas, position && {
              x: position.center.x - menu.offsetWidth / 2,
              y: position.center.y - menu.offsetHeight / 2
            });
            menu.style.visibility = placed ? 'visible' : 'hidden';
            lastModePosition.current = { group, position };
          } : undefined,
          stationLabel,
          selectCamera: selectBody,
          context: guideContext,
          base: committed,
          cancel,
          transform: transformVisible
            ? {
                id: camera.id + '/' + (item?.shot.id ?? '') + '/' + time,
                mode: boundPoint || (whole && track.length) || (isStation && !stationEndpoint) ? 'move' : 'station',
                context: guideContext,
                view,
                change,
                cancel
              }
            : undefined,
          body: locked || (!stationEndpoint && !whole && (track.length > 0 || !!camera.pending?.length))
            ? undefined
            : {
                id: camera.id,
                point: eye(view),
                select: isStation ? () => {} : selectBody,
                activateOnPress: !isStation,
                blockedDrag: stationEndpoint && item && !canMove ? blockedDrag(item) : undefined,
                doubleSelect: () => focus(view),
                change: canMove
                  ? (p: Vector3, preview: boolean) => change(translateView(view, eye(view), p), preview)
                  : undefined
              },
          pathTarget: locked ? undefined : (index: number, point: Vector3) => {
            const r = track[index];
            return {
              id: r.shot.id,
              point,
              selectOnDrag: true,
              select: () => selectPath(r),
              doubleSelect: () => selectPath(r, true),
              change: !canDragPath(r)
                ? undefined
                : (p: Vector3, preview: boolean) => translate(point, p, preview, r)
            };
          }
        }
      ];
    });
    const followTrack = displayedLight?.follow && sequence.objects?.find(track =>
      track.id === displayedLight.follow?.id && !track.hidden && !track.part);
    const lightGuides = display.lights && display.paths && softboxes && selectedLight && displayedLight && !displayedLight.animationMuted && displayedLight.type !== 'mesh' && (displayedLight.positionKeys?.length || followTrack) ? [
      softboxGuide(displayedLight, {
        base: selectedLight, targets, followTrack, context: guideContext, locked,
        time: !playing && state.lightKeySelection.current?.ids === selection && !state.lightKeySelection.current.clips &&
          state.lightKeySelection.current.channel === 'position' ? state.lightKeySelection.current.time : undefined,
        intervalStart: state.lightKeySelection.current?.ids === selection ? state.lightKeySelection.current.intervalStart ?? undefined : undefined,
        select: (ms, intervalStart) => {
          const ids = selectLightKey(ms, selectedLight.objectId, ms, undefined, 'position', intervalStart);
          lightKey.current = { selection: ids, id: selectedLight.objectId!, time: ms, intervalStart };
        },
        change: (value, preview) => {
          const draft = { base: selectedLight, value };
          setLightDraft(draft);
          if (preview) return;
          const boxes = softboxes.map(box => box === selectedLight ? value : box);
          void saveLights(boxes, selectedLight.objectId).finally(() => {
            setLightDraft(current => current === draft ? undefined : current);
          });
        },
        cancel: () => setLightDraft(undefined)
      })
    ] : [];
    port.guides([...characterGuides, ...cameraGuides, ...lightGuides]);
  });

  return {
    gazeMenu, gazeSelected, gazeLocked, toggleGaze, segment, segmentMenu, notice, announce, dismissNotice, previewView, modeMenu, modeShot, showMode, showPathHint, modeBound, editableMode, setPathMode, selectModeGroup, handlePathKey, stationTools, shotMenu, showShotToolbar, creationDisabled, addFixed, placing, beginPlacement, finishPlacement,
  };
}
