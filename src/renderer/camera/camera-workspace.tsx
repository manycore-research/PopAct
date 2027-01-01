import { SceneObjectList, useSceneObjectList } from '../inspector/scene-object-list';
import { sampleToolHint, selectionHintMs } from '../preview/film-adjustment';
import { useFilmAdjustments } from '../preview/film-adjustments';
import type { ShotNote } from '../../shared/shot-notes';
import { useShotNote } from '../preview/shot-note-editor';
import { ProjectAspectControl } from '../preview/review-preview';
import { filmCuts } from '../preview/film-cuts';
import { WorkspaceModeButton, type WorkspaceMode } from './workspace-modes';
import type { useFrameCapture } from '../preview/frame-capture';
import { ShortcutPanel } from '../components/shortcut-panel';
import { shotTitleFor } from './shot-title';
import { ReviewScrubber } from '../preview/review-scrubber';
import { defaultWebView } from '../../shared/web-camera';
import { ReviewPreview, type PreviewCamera } from '../preview/review-preview';
import { WindowToast } from '../components/ui/toast';
import { lightKey, mappedClipTime, timelineClipEdit, timelineClips } from '../../shared/timeline-clips';
import { selectedClipKeys, type TimelineBatch } from '../timeline/timeline-clip-group';

import { shootingView, type ShootingView } from '../../shared/camera-focus';
import { SoftboxInspector } from '../inspector/softbox-inspector';
import { SoftboxTimelineRows } from '../timeline/softbox-timeline-rows';
import { softboxPosition } from '../../shared/softbox-motion';
import { movementTrack } from '../../shared/skeletal-trajectory';
import './camera-workspace.css';
import '../preview/review.css';
import { SceneGenerationGuard } from '../viewport/scene-generation-overlay';
import { WebDelivery } from '../web-scene/web-delivery';
import { WebCanvasInspector } from '../web-scene/web-canvas-inspector';
import { WebProperties } from '../web-scene/web-inspector';
import { ProjectHeader } from '../projects/project-header';
import { ModelImportDialog, ProjectMenu, useProjectMenuActions } from '../projects/project-menu';
import { ProjectGallery } from '../gallery/project-gallery';
import { cameraBodyPoints } from '../../shared/editor-framing';
import { useViewportEditCommands } from '../viewport-controls/edit-commands';
import { saveSelectionAsset } from '../asset-library/save-selection-asset';
import { DurationControl, StationTools } from '../viewport-controls/station-tools';
import { beginFraming } from '../preview/framing-session';
import { FramingPreview } from '../preview/framing-preview';
import { ViewportPanelGrip } from '../viewport-controls/viewport-panel-grip';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { CameraShotToolbar } from '../viewport-controls/camera-shot-toolbar';
import { ObjectToolbar } from '../viewport-controls/object-toolbar';
import { EditorControls } from '../viewport-controls/editor-controls';
import { ObjectTransformInspector } from '../inspector/object-transform-inspector';
import { stationPathMode } from '../../shared/station-curve';
import { ParameterPanel } from '../inspector/parameter-panel';
import { scenePanelSelectionKey } from '../inspector/parameter-panel-state';
import { InspectorDisabledHint, InspectorLockReason } from '../inspector/inspector-disabled-hint';
import type { Message } from '../i18n/locale';
import { CameraInspector } from '../inspector/camera-inspector';
import { inspectorLane } from '../../shared/inspector-keys';
import { objectFrames } from '../../shared/object-animation';
import { formatTimelineTime } from '../../shared/timeline-time';
import { playbackPosition, startPlayback, TimelineEditActivity, usePlaybackShortcut, useTimelineActions } from '../timeline/timeline-position';
import type { CharacterPreview } from '../preview/character-preview';
import { CharacterInspector } from '../inspector/character-inspector';
import { movementSegments } from '../../shared/character-trajectory';
import { characterActionMime, CharacterClipTiming, finishClipTiming } from '../inspector/character-action-controls';
import { isSpatialObject, objectGroup, selectedCharacterId } from '../../shared/project';
import { PropInspector } from '../inspector/object-motion-inspector';
import { characterPanelTarget, insertCharacterAction } from '../../shared/character-motion-edit';
import { ObjectTimelineRows, withObjectTrack } from '../timeline/object-timeline-rows';
import { editPending, pendingAt } from '../../shared/pending-camera-keys';
import { bakeShot } from '../../shared/camera-sequence';
import {
  editableGap, removeKeyframe
} from '../../shared/clip-edit';
import { canDeleteFramingPendingKey, canDeleteFramingShotKey } from '../../shared/framing-key-edit';
import { isShotEndpoint, trackMarkers } from '../../shared/camera-track-presentation';
import { ShootingPreview } from '../preview/shooting-preview';
import { previewPresentation } from '../../shared/preview-layout';
import { ClipTimingField } from '../inspector/camera-inspector-fields';
import { CameraTimeline, type KeyLane } from '../timeline/camera-timeline';
import { handleTimelineDelete } from '../timeline/timeline-item-button';
import { minSelectionMs } from '../../shared/video-export';
import { VideoExportControls, VideoExportSettings } from '../export/video-export-controls';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CircleAlert, Lock, Unlock } from 'lucide-react';
import {
  isTemplateShot, maxEditorCameras, type Cinematography, type Shot, type ShotRange
} from '../../shared/cinematography';
import type { DisplayedProject } from '../../shared/project';
import type { CameraPort } from '../preview/shot-preview';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../components/ui/dialog';
import { Button } from '../components/ui/button';
import { Toast } from '../components/ui/toast';
import { useCameraWorkspaceState } from './camera-workspace-state';
import { cameraWorkspaceEdits } from './camera-workspace-edits';
import { useCameraWorkspaceGuides } from './camera-workspace-guides';

export function CameraWorkspace({ project, port, children }: {
  project: DisplayedProject; port: CameraPort | null; children: ReactNode;
}) {
  const [detailed, setDetailed] = useState(false);
  const state = useCameraWorkspaceState(project, port, detailed);
  const [panelPinned, setPanelPinned] = useState(!!project.generating);
  const [panelManualOpen, setPanelManualOpen] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    setPanelManualOpen(null);
    setPanelPinned(!!project.generating);
  }, [project.projectId]);
  const [editingClips, reportClipEdit] = useReducer((count: number, active: boolean) => count + (active ? 1 : -1), 0);
  const [characterDraft, setCharacterDraft] = useState<CharacterPreview>();
  useLayoutEffect(() => setCharacterDraft(undefined), [project.revision, state.time, state.locked,
    state.trajectoryTarget, state.inspectedObjectId, state.visibleLayout]);
  const draft = !state.locked && characterDraft?.id === state.inspectedObjectId ? characterDraft : undefined;
  const displayedTracks = draft?.tracks ?? state.sequence.objects;
  const displayedModels = draft?.model ? project.modeling?.objects.map(m => m.objectId === draft.id ? draft.model! : m) : project.modeling?.objects;
  const edits = cameraWorkspaceEdits(state);
  const {
    gazeMenu, gazeSelected, gazeLocked, toggleGaze, segment, segmentMenu, notice, announce, dismissNotice, previewView, modeMenu, modeShot, showMode, showPathHint, modeBound, editableMode, setPathMode, selectModeGroup, handlePathKey, stationTools, shotMenu, showShotToolbar, creationDisabled, addFixed, placing, beginPlacement, finishPlacement,
  } = useCameraWorkspaceGuides(state, edits, displayedTracks, displayedModels, editingClips > 0);
  const {
    t, generating, editor, guideDraft, setGuideDraft, sequence, shots, cameras, ranges, softboxes,
    duration, bounds, exportRange, setExportRange, previewRange, outputAspect, format, setFormat,
    resolution, setResolution, exportError, captureFromShot, setPreview, setLayout, setShowNames,
    showNames, display, setDisplay, selection, setSelection, revealTrack,
    trajectoryTarget, selected, setCursor, buildPreview, time, setFocusShot, selectedCameraBody,
    setSelectedCameraBody, setPreviewSelection, sampleTime, sampledRange, range, shot, fraction, maxLength,
    shooting, targets, selectedLight, previewLight, inspectorObjects, pose, tracks,
    setInspectorPreview, liveCameras, previewCameras, playback, setPlayback, playing, saving,
    failed, setFailed, videoJob, exporting, busy, locked, playbackEnd,
    visibleLayout, previewing, selectLightKey, selectTrajectory, seek, togglePlayback, beginExport,
    changeExportRange, cancelSelection, confirmExport, positioned, selectCamera,
    framingCamera, framingRanges, framingDuration, setFramingCameraId,
  } = state;
  const {
    saveLights, save, restore, appendShot, freeShot, updateShot, setRate,
    changeTiming, captureLane, moveKey, inspectorCamera,
    inspectorTrack, inspectorView, inspectorLocked, bindings, changeBindings, inspectorTimes,
    seekInspector, editInspector, addInspectorPath,
  } = edits;

  const objectList = useSceneObjectList(project, port);
  // Review navigation must not select timeline keys or open the camera inspector.
  function seekReview(ms: number, note?: { cameraId: string; shot?: { id: string } }) {
    setPlayback(null);
    setCursor(ms);
    setFocusShot(note?.shot?.id);
    setPreviewSelection(note ? { id: note.cameraId } : undefined);
  }
  function seekReviewTimeline(ms: number) {
    if (Math.round(ms) !== Math.round(sampleTime) && !note.prepareTimeChange()) return;
    seekReview(ms);
  }
  const [reviewRate, setReviewRate] = useState(1);
  function changeReviewRate(rate: number) {
    setReviewRate(rate);
    if (!playback) return;
    const now = performance.now();
    setPlayback({ from: playbackPosition(playback, now, playbackEnd), startedAt: now, rate });
  }
  function toggleReviewPlayback() {
    if (playback) seekReview(playbackPosition(playback, performance.now(), playbackEnd));
    else {
      if (!note.prepareTimeChange()) return;
      const from = time >= playbackEnd ? 0 : time;
      seekReview(from);
      setPlayback(startPlayback(from, reviewRate));
    }
  }

  const [noteJump, setNoteJump] = useState<{ projectId: string; id: string }>();
  function jumpToNote(item: ShotNote) {
    if (busy || generating || saving || exportRange) return;
    if (Math.round(item.timeMs) !== Math.round(sampleTime) && !note.prepareTimeChange(true)) return;
    adjustments.reset();
    seekReview(item.timeMs, item);
    setNoteJump({ projectId: project.projectId, id: item.id });
  }

  const [clearTarget, setClearTarget] = useState<{ kind: 'camera' | 'object' | 'light'; id: string }>();
  const [nameConflict, setNameConflict] = useState(false);
  useLayoutEffect(() => setNameConflict(false), [project.projectId]);
  const [dismissedPathHint, setDismissedPathHint] = useState<Set<string>>();
  const cancelClearTrack = useRef<HTMLButtonElement>(null);
  const trackToClear = clearTarget?.kind === 'camera' ? cameras.find(camera => camera.id === clearTarget.id)
    : clearTarget?.kind === 'light' ? softboxes?.find(box => box.objectId === clearTarget.id)
    : inspectorObjects.find(object => clearTarget && object.objectId === clearTarget.id);
  useLayoutEffect(() => setClearTarget(undefined), [project.projectId, locked]);
  const readEditor = useRef<() => import('../../shared/project').EditorSnapshot>(() => { throw new Error('Editor not mounted'); });
  useLayoutEffect(() => {
    readEditor.current = () => ({
      projectId: project.projectId, revision: project.revision, timeMs: time, playing, layout: visibleLayout,
      ...(port?.webViewport && { webViewport: { ...port.webViewport(), inspectedObjectId: state.inspectedObjectId } }),
      cameraId: selected?.id, selectedCameraBodyId: selectedCameraBody, shootingCameraId: shooting?.id,
      activeShotId: shot?.id, selectedShotIds: shots.filter(s => selection.has(s.id)).map(s => s.id),
      selectedObjectIds: project.selectedObjectIds ?? (project.selectedObjectId ? [project.selectedObjectId] : []),
      selectedMaterial: project.selectedMaterial, selectedTargets: project.selectedTargets,
      cameras: previewCameras.map(({ id, name, view, aspect }) => ({ id, name, view, aspect }))
    });
  });
  useLayoutEffect(() => window.studio.onEditorStateRequest(() => readEditor.current()), []);

  const displayedCameras = previewView && placing ? previewCameras.map(camera => camera.id === placing.cameraId
    ? { ...camera, noFrame: false, view: shootingView(previewView, camera.depthOfField, range, sampleTime) } : camera) : previewCameras;
  const currentCamera = displayedCameras.find(camera => camera.id === (placing?.cameraId ?? shooting?.id));
  // This identifies the rendered surface for notes only. It never enters the
  // camera list, export settings, or the project's editable timeline.
  const pagePreview = useMemo<PreviewCamera | undefined>(() => state.pageFilm ? {
    id: 'web', name: t(project.webScene?.cameraSpace === '2d' ? 'web.canvasCamera' : 'note.film'),
    view: defaultWebView,
    activeShot: duration > 0 ? { id: 'web', name: project.name, start: 0, end: duration } : undefined
  } : undefined, [state.pageFilm, project.webScene?.cameraSpace, project.name, duration, t]);
  const reviewTarget = currentCamera ?? pagePreview;
  const paused = !!(saving || editingClips || placing || guideDraft || state.inspectorPreview || draft || previewLight ||
    framingCamera || previewRange || generating);
  const interactive = !!port && !!reviewTarget && !generating && !exportRange && !exporting;
  const loadingFilm = previewing && !port;
  const quick = interactive && previewing && !framingCamera;
  const annotating = quick;
  const visibleSpan = useRef(0);
  const adjustments = useFilmAdjustments(project.projectId, project.revision, quick, playing,
    currentCamera?.id, currentCamera?.view, sampleTime);
  const note = useShotNote({
    editableProject: !annotating || paused || locked || currentCamera?.noFrame ? undefined : project,
    sourceProject: project,
    camera: reviewTarget,
    timeMs: sampleTime,
    aspect: outputAspect,
    port,
    jumpRequest: annotating ? noteJump : undefined,
    previewCameras: annotating ? displayedCameras : undefined,
    jumpToNote: busy || saving || generating || exportRange ? undefined : jumpToNote,
    film: annotating ? adjustments : undefined,
    visibleSpan: annotating ? visibleSpan : undefined,
    clock: { duration, seek: seekReview, playing }
  });
  const mode: WorkspaceMode = previewing ? 'film' : 'edit';
  const canSwitch = interactive && !busy && !paused && !note.savingNote;
  function switchMode(next: WorkspaceMode) {
    if (!canSwitch || next === mode) return;
    void note.flush();
    note.resetTool();
    note.resetView();
    setLayout(next === 'film' ? 'shooting' : 'dual');
    setDetailed(next === 'edit');
  }
  const previewFrames = useRef<ReturnType<typeof objectFrames>>([]);
  const [restPreviewId, setRestPreviewId] = useState<string>();
  useLayoutEffect(() => {
    const at = draft?.time ?? sampleTime;
    const frames = objectFrames(displayedTracks, at, displayedModels);
    const id = draft?.id ?? trajectoryTarget?.id;
    if (id && !playing && !previewRange && !generating) {
      const root = displayedTracks?.find(track => track.id === id && !track.part && !track.hidden);
      const selectedPose = trajectoryTarget?.id === id && !trajectoryTarget.part && !trajectoryTarget.segmentId && !trajectoryTarget.clipId &&
        trajectoryTarget.time === at ? root?.pendingPositionKeys?.find(key => key.time === at) : undefined;
      const index = frames.findIndex(frame => frame.id === id && !frame.part);
      const pose = draft?.pose ?? selectedPose ?? (draft && (frames[index] ?? draft.model));
      if (pose) {
        const frame = { id, position: pose.position, rotation: pose.rotation, scale: draft?.model?.scale };
        if (index < 0) frames.push(frame);
        else frames[index] = frame;
      }
    }
    const previewStaticPose = restPreviewId === state.inspectedObjectId && !playing && !generating && !previewRange && visibleLayout !== 'shooting';
    previewFrames.current = previewStaticPose ? frames.filter(frame => frame.id !== restPreviewId || !frame.part) : frames;
    port?.animate(previewFrames.current, at, visibleLayout !== 'shooting' && !framingCamera, draft?.tracks);
  }, [port, displayedTracks, displayedModels, draft, project.revision, sampleTime, trajectoryTarget, playing, previewRange, generating, restPreviewId, state.inspectedObjectId, visibleLayout, framingCamera]);

  // Rebuilding the preview frames after a pick must not cancel the pulse.
  const pulseId = quick && !playing && !paused && !note.activeTool ? note.selectionPulseId : undefined;
  useLayoutEffect(() => {
    const selected = pulseId;
    if (!selected || !port || !currentCamera || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const object = inspectorObjects.find(item => item.objectId === selected);
    const center = port.objectPoints?.(selected)?.at(-1);
    if (!object || !isSpatialObject(object) || !center) return;
    const rest = { position: object.position, rotation: object.rotation ?? [0, 0, 0] as [number, number, number],
      scale: 'scale' in object ? object.scale : undefined };
    note.setPulsingId(selected);
    let start: number | undefined;
    let request: number | undefined;
    const tick = (now: number) => {
      start ??= now;
      const progress = Math.min(1, (now - start) / selectionHintMs);
      port.animate(sampleToolHint(previewFrames.current, selected, rest, currentCamera.view, 'selection', progress, center), sampleTime);
      if (progress === 1) note.setPulsingId(undefined);
      request = progress < 1 ? requestAnimationFrame(tick) : undefined;
    };
    request = requestAnimationFrame(tick);
    return () => {
      if (request === undefined) return;
      cancelAnimationFrame(request);
      port.animate(previewFrames.current, sampleTime);
      note.setPulsingId(undefined);
    };
  }, [pulseId, port, sampleTime]);
  useLayoutEffect(() => {
    const id = previewLight?.objectId;
    if (!port?.previewSoftbox || !previewLight || !id) return;
    port.previewSoftbox(id, softboxPosition(previewLight, sampleTime, targets));
    return () => port.previewSoftbox?.(id);
  }, [port, previewLight, sampleTime, targets]);
  const exportPose = useRef<ShootingView>(undefined);
  const captureShot = generating ? buildPreview?.layout === 'shooting' : previewing || captureFromShot;
  useLayoutEffect(() => {
    exportPose.current = captureShot && pose ? shootingView(pose, shooting?.depthOfField, sampledRange, sampleTime) : undefined;
  }, [captureShot, pose, shooting, sampledRange, sampleTime]);
  useLayoutEffect(() => window.studio.onViewportExport((id, revision, frame) =>
    port?.exportPng(id, revision, exportPose.current, frame)), [port]);

  const finishPlayback = useEffectEvent((timeMs: number) => quick ? seekReview(timeMs) : state.seekPlayhead(timeMs));
  useEffect(() => {
    if (!playback) return;
    const clock = playback;
    let frame: number;
    function tick(now: number) {
      // A queued frame's timestamp can predate this effect when rendering is busy.
      const next = playbackPosition(clock, now, playbackEnd);
      if (next >= playbackEnd) {
        finishPlayback(next);
        return;
      }
      setCursor(next);
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playback, playbackEnd, setCursor]);

  // A concurrent scene edit can replace the sequence while the playhead is running.
  useLayoutEffect(() => {
    setPlayback(null);
    setExportRange(null);
    if (generating) {
      setGuideDraft(undefined);
      setPreview(current => current.captureFromShot ? previewPresentation('dual') : current);
    }
  }, [project.revision, duration, generating, setPlayback, setExportRange, setGuideDraft, setPreview]);

  const viewRequestSequence = project.requestedView?.sequence;
  useEffect(() => {
    if (viewRequestSequence !== undefined) {
      setPlayback(null);
      setPreview(current => current.captureFromShot ? previewPresentation('dual') : current);
    }
  }, [viewRequestSequence, setPlayback, setPreview]);

  const initialPreview = useRef(project.requestedTimeline?.sequence);
  const handledPreview = useRef<number>(undefined);
  useLayoutEffect(() => {
    const request = project.requestedTimeline;
    if (!port || generating || !request || request.sequence === handledPreview.current) return;
    handledPreview.current = request.sequence;
    // Opening a project always starts on the cut. Subsequent explicit MCP
    // requests can still reveal the scene editor or return to the film.
    if (request.sequence !== initialPreview.current) {
      setDetailed(request.layout !== 'shooting');
      if (request.layout === 'shooting') note.resetView();
    }
    setExportRange(null);
    setCursor(request.timeMs);
    setFocusShot(undefined);
    setSelectedCameraBody(undefined);
    setPreviewSelection(undefined);
    setPreview(current => previewPresentation(request.layout, current.layout === 'shooting'));
    setPlayback(request.playing ? startPlayback(request.timeMs) : null);
  }, [port, project.requestedTimeline, generating, setDetailed, setExportRange, setCursor, setFocusShot, setSelectedCameraBody, setPreviewSelection, setPreview, setPlayback]);

  const canPlay = !!port && project.webScene?.mode !== 'preview' && playbackEnd > 0 && !state.blockingSave && !busy && !generating;
  usePlaybackShortcut(canPlay, quick ? toggleReviewPlayback : togglePlayback);
  const [framingSession, setFramingSession] = useState<ReturnType<typeof beginFraming>>();
  const framingView = liveCameras.find(camera => camera.id === framingCamera?.id);
  const framingShot = range?.shot.cameraId === framingCamera?.id ? range?.shot : undefined;
  const framingEditable = !!framingView && !locked && !saving && !framingView.noFrame &&
    !framingShot?.sourceLocked && !framingShot?.transition && !framingShot?.gapFill;
  const framingPoint = framingCamera && framingSession?.cameraId === framingCamera.id
    ? framingSession.point(framingShot?.id, sampleTime) : undefined;
  function resetFraming() {
    if (!framingCamera || !framingEditable || !framingPoint) return;
    const reset = framingPoint.reset(sequence, project.revision);
    if (!reset) return;
    const done = () => {
      framingPoint.committed(project.revision, true);
      state.clearKeySelection();
      // Keep the explicitly selected side of a cut when both shots share this time.
      if (framingShot && (!reset.sequence || reset.sequence.shots.some(item => item.id === framingShot.id))) {
        setFocusShot(framingShot.id);
      }
    };
    if (reset.view) return edits.saveFraming(framingCamera.id, reset.view, done);
    void edits.saveInspector(reset.sequence, done);
  }
  function enterFraming(id: string) {
    if (locked || saving || editingClips || placing || guideDraft) return;
    if (sampledRange?.shot.cameraId !== id) setFocusShot(undefined);
    setInspectorPreview(undefined);
    setFramingSession(beginFraming(sequence, id, targets, project.revision));
    setFramingCameraId(id);
  }
  function exitFraming() {
    setPlayback(null);
    setFramingCameraId(undefined);
    setFramingSession(undefined);
  }
  useLayoutEffect(() => {
    setFramingCameraId(undefined);
    setFramingSession(undefined);
  }, [project.projectId, generating, setFramingCameraId]);
  function seekFraming(ms: number, shotId?: string, lane?: KeyLane) {
    const time = Math.max(0, Math.min(framingDuration, ms));
    if (shotId) seek(time, shotId, false, lane);
    else state.seekPlayhead(time);
  }

  function deleteShotKey(item: ShotRange, lane: KeyLane, at: number) {
    if (locked || saving) return;
    if (framingCamera && item.shot.cameraId !== framingCamera.id) return;
    if (isShotEndpoint(at)) {
      announce(t('timeline.protectedEndpointKeyframes'));
      return;
    }
    if (framingCamera && !canDeleteFramingShotKey(item.shot, at)) return;
    const editable = item.shot.gapFill || item.shot.transition ? freeShot(item) : item.shot;
    const next = removeKeyframe(shots.map(shot => shot.id === item.shot.id ? editable : shot), item.shot.id, lane, at);
    if (next) void save({ cameras, shots: next }, state.clearKeySelection);
  }

  function editPendingKey(id: string, lane: KeyLane, from: number, to?: number) {
    if (locked || saving || to === from) return;
    const owner = cameras.find(camera => camera.id === id);
    const key = owner && pendingAt(owner, from, lane);
    const value = key?.[lane];
    if (!owner || !value) return;
    if (framingCamera && (to !== undefined || owner.id !== framingCamera.id ||
        !canDeleteFramingPendingKey(owner, framingRanges, from))) return;
    if (to !== undefined && (owner.pending?.some(key => key.time === to) ||
        ranges.some(range => range.shot.cameraId === id && range.start <= to && range.end >= to))) return;
    const cleared = editPending(owner, from, lane);
    const updated = to === undefined ? cleared : editPending(cleared, to, lane, value,
      key.parameters?.filter(parameter => inspectorLane(parameter) === lane));
    void save({ shots, cameras: cameras.map(camera => camera === owner ? updated : camera) }, () => {
      if (framingCamera) state.clearKeySelection();
      else if (to === undefined) seek(from);
      else state.selectPendingKey(id, to, lane);
    });
  }

  function deleteSelectedTimelineKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    const key = state.selectedTimelineKey;
    const target = event.target;
    if (!key?.lane || (framingCamera && key.cameraId !== framingCamera.id) ||
        !(target instanceof Element) || !target.matches('.framing-preview canvas, .camera-timeline, .timeline-axis')) return;
    const lane = key.lane;
    if (!key.shotId) {
      if (framingCamera) handleTimelineDelete(event, locked || saving, () => editPendingKey(key.cameraId, lane, key.time));
      return;
    }
    const item = ranges.find(range => range.shot.id === key.shotId);
    if (!item) return;
    const marker = trackMarkers(item.shot, lane).find(marker => (isShotEndpoint(marker.at) || (framingCamera && marker.editable)) &&
      Math.abs(item.start + marker.at * item.shot.durationMs - key.time) < 1e-6);
    if (marker) handleTimelineDelete(event, locked || saving, () => deleteShotKey(item, lane, marker.at));
  }

  const viewportCommands = useViewportEditCommands(state, edits, handlePathKey, () => announce(t('objectList.noBounds')));
  const selectedItem = project.selectedObjectId && !project.selectedMaterial && (project.selectedObjectIds?.length ?? 1) === 1
    ? selectedLight ?? inspectorObjects.find(object => object.objectId === project.selectedObjectId) : undefined;
  const inspectedObject = inspectorObjects.find(object => object.objectId && object.objectId === state.inspectedObjectId);
  const selectedBinding = selectedItem && 'transform' in selectedItem ? selectedItem : undefined;
  const binding = inspectedObject && 'transform' in inspectedObject ? inspectedObject : undefined;
  const objectTracks = sequence.objects ?? [];
  const actionTrack = trajectoryTarget && trajectoryTarget.id === inspectedObject?.objectId &&
    (trajectoryTarget.clipId || trajectoryTarget.segmentId)
    ? objectTracks.find(track => track.id === trajectoryTarget.id && !track.part) : undefined;
  const actionPaths = actionTrack ? movementSegments(actionTrack) : [];
  const timing = actionTrack && characterPanelTarget(actionTrack, actionPaths, time, trajectoryTarget);
  const lightSelection = state.lightKeySelection.current?.ids === selection ? state.lightKeySelection.current : undefined;
  const lightInterval = lightSelection?.intervalStart;
  const inspectorInterval = lightInterval === null && lightSelection?.time !== time ? undefined : lightInterval;

  const entries = useMemo(() => timelineClips(ranges, displayedTracks ?? [], displayedModels ?? [], softboxes ?? []),
    [ranges, displayedTracks, displayedModels, softboxes]);
  const modelTrackEnd = useMemo(() => {
    let end = 0;
    for (const clip of entries) end = Math.max(end, clip.startMs + clip.durationMs);
    for (const track of displayedTracks ?? []) end = Math.max(end, track.keys.at(-1)?.time ?? 0, track.pendingPositionKeys?.at(-1)?.time ?? 0);
    for (const box of softboxes ?? []) {
      end = Math.max(end, box.positionKeys?.at(-1)?.time ?? 0);
      for (const keys of Object.values(box.animation ?? {})) end = Math.max(end, keys.at(-1)?.time ?? 0);
    }
    return end;
  }, [entries, displayedTracks, softboxes]);
  const snapEdges = useMemo(() => [...new Set(entries.flatMap(item => [item.startMs, item.startMs + item.durationMs]))].sort((a, b) => a - b), [entries]);
  const batchKeys = state.timelineSelection.current?.ids === selection ? state.timelineSelection.current.keys : undefined;
  const clipSelection = useMemo(() => batchKeys ?? selectedClipKeys(entries, selection, trajectoryTarget, selectedLight?.objectId, lightSelection),
    [selection, batchKeys, trajectoryTarget, entries, selectedLight, lightSelection]);
  const batch: TimelineBatch = {
    entries, selection: clipSelection,
    select(keys) {
      state.selectTimelineClips(Array.from(keys).flatMap(key => entries.find(entry => entry.key === key) ?? []), time);
    },
    plan(keys, focus) {
      return timelineClipEdit(entries, keys, focus, ranges, objectTracks, project.modeling?.objects ?? [], softboxes ?? [], project.webScene?.durationMs);
    },
    commit(plan, keys, focus, next, edge) {
      if (locked || (!port && plan.moving.some(item => !item.shot))) return;
      const result = plan.apply(freeShot, next, edge);
      if (!result) { setFailed(true); return; }
      const delta = next ? next.startMs - focus.startMs : 0;
      const selected = next ? [...entries.filter(entry => keys.has(entry.key) && entry.key !== focus.key), focus].map(entry => {
        if (!entry.light) return entry;
        const light = { ...entry.light, startMs: entry.startMs + delta };
        return { ...entry, light, key: lightKey(light), startMs: light.startMs };
      }) : [];
      const done = () => state.selectTimelineClips(selected, next ? mappedClipTime(time, plan.moving, focus, next) : time);
      if (!result.objects && !result.shots && result.softboxes) void saveLights(result.softboxes, undefined, done);
      else void save({ ...sequence, ...(result.shots && { shots: result.shots }), ...(result.objects && { objects: result.objects }) }, done, false, result.softboxes);
    }
  };
  const timelineActions = { selectTrajectory, applyAction, clearKeySelection: state.clearKeySelection,
    saveCanvas: (canvas: NonNullable<Cinematography['canvas']>) => void save({ ...sequence, canvas }),
    selectCanvasCamera(ms: number) {
      void window.studio.selectObject(project.projectId, null).then(() => {
        selectTrajectory(undefined);
        state.seekPlayhead(ms);
      }).catch(() => setFailed(true));
    },
    reorder: (objectOrder: string[]) => void save({ ...sequence, objectOrder }),
    clear: (id: string) => setClearTarget({ kind: 'object', id }),
    focus: viewportCommands.focusObject,
    remove: viewportCommands.deleteObject,
    setVisible: (objectId: string, visible: boolean) => void edits.editBinding({ objectId, visible }, false),
    save: (objects: NonNullable<Cinematography['objects']>, done?: () => void) => void save({ ...sequence, objects }, done) };
  const objectTrackActions = useTimelineActions(timelineActions);
  const characters = (project.modeling?.objects ?? []).filter(model => objectGroup(model) === 'characters');
  const actionOwners = project.webScene?.objects ?? characters;
  const character = characters.find(model => model.objectId === inspectedObject?.objectId);
  function applyAction(id: string, actionId: string) {
    if (locked || !port) return;
    const action = actionOwners.find(owner => owner.objectId === id)?.actions?.find(a => a.id === actionId);
    if (!action) return;
    const root = objectTracks.find(t => t.id === id && !t.part) ?? { id, keys: [] };
    const result = insertCharacterAction(root, action, time, crypto.randomUUID());
    if (project.webScene && (!result || result.clip.startMs + result.clip.durationMs > project.webScene.durationMs)) {
      setFailed(true);
      return;
    }
    if (result) timelineActions.save(withObjectTrack(objectTracks, result.track), () =>
      selectTrajectory({ id, clipId: result.clip.id, time: result.clip.startMs }));
  }
  const inspectorProps = inspectedObject && isSpatialObject(inspectedObject) && { object: inspectedObject, tracks: objectTracks, target: trajectoryTarget,
    time, locked: locked || !port, select: selectTrajectory, seek: state.seekObjectTime, save: timelineActions.save };
  const inspectorLockReason: Message | undefined = state.blockingSave ? 'inspector.saving'
    : playing ? 'inspector.playing'
    : busy ? 'inspector.exporting'
    : exportRange ? 'inspector.selectingExportRange'
    : !port ? 'inspector.viewportUnavailable' : undefined;
  const canCapture = !!port && visibleLayout !== 'shooting' && !locked;
  const gazeAction = t(gazeLocked ? 'camera.unlockGaze' : 'camera.lockGaze');
  const showPathNotice = !notice && showPathHint && dismissedPathHint !== selection;
  const sceneNotice = showPathNotice ? t('camera.pathSelectionHint') : notice?.text;
  const projectMenuLocked = locked || !!guideDraft;
  const projectActions = useProjectMenuActions({
    project, locked: projectMenuLocked, initialCamera: project.cinematography ? undefined : state.committed.cameras[0]
  });
  const cuts = useMemo(() => filmCuts(ranges, cameras), [ranges, cameras]);
  const reviewShots = useMemo(() => {
    if (pagePreview?.activeShot) return [{ start: 0, end: pagePreview.activeShot.end, name: project.name, transition: false }];
    const names = new Map(ranges.map(range => [range.shot.id, shotTitleFor(range, ranges, t)]));
    return cuts.map(({ shot, start, end }) => ({ start, end, name: names.get(shot.id)!, transition: !!shot.transition }));
  }, [cuts, ranges, t, pagePreview, project.name]);
  const cutTimes = useMemo(() => [...new Set(cuts.flatMap(cut => [cut.start, cut.end]))], [cuts]);
  const capture: Parameters<typeof useFrameCapture>[0] = {
    projectId: project.projectId, revision: project.revision, sampleTime, camera: currentCamera,
    port, aspect: outputAspect, disabled: !currentCamera || !interactive || saving,
    sampleObjects: () => objectFrames(displayedTracks, draft?.time ?? sampleTime, displayedModels),
    onScreenshotFinished: saved => announce(t(saved ? 'render.screenshotSaved' : 'render.captureFailed'))
  };
  const headerInert = generating || state.savingInspector || !!framingCamera;
  const localHistory = adjustments.history;
  const historyLocked = !annotating || locked || paused || busy || note.historyBusy;
  const header = <ProjectHeader project={project} hidden={!!framingCamera}
      localHistory={previewing ? {
        canUndo: !historyLocked && localHistory.canUndo,
        canRedo: !historyLocked && localHistory.canRedo,
        undo: localHistory.undoLabel, redo: localHistory.redoLabel,
        async restore(action) {
          if (historyLocked) return;
          await localHistory.restore(action, (at, location) => {
            const target = location && displayedCameras.some(c => c.id === location.cameraId) ? location : undefined;
            if (at !== Math.round(sampleTime) || target && (target.cameraId !== currentCamera?.id || target.shot?.id !== currentCamera.activeShot?.id)) {
              seekReview(Math.min(at, duration), target);
            }
          });
        }
      } : undefined}
      aspect={<ProjectAspectControl projectAspect={state.projectAspect} changeAspect={edits.changeAspect}
        locked={!currentCamera || !canSwitch || headerInert}/>}
      projectMenu={<ProjectMenu key={project.projectId} actions={projectActions} />}
      locked={projectMenuLocked || !!framingCamera} inert={headerInert} restore={restore} shortcutsControl={<ShortcutPanel reviewing={annotating}/>}>
      {interactive && <WorkspaceModeButton value={mode} disabled={!canSwitch} change={switchMode}/>}
      <ProjectGallery projectId={project.projectId} exportingVideo={videoJob?.state === 'rendering'} />
      <VideoExportControls capture={capture} format={format} project={project} selectedModelId={selectedLight ? undefined : selectedItem?.objectId}
        selecting={!!exportRange} submitting={state.startingExport}
        disabled={!port || generating || !!guideDraft || bounds.endMs - bounds.startMs < minSelectionMs || saving || state.startingExport || (!exportRange && playing)}
        job={videoJob} begin={beginExport} confirm={confirmExport} cancel={cancelSelection}>
        {exportRange && <VideoExportSettings fps={state.fps} setFps={project.webScene ? state.setFps : undefined} range={exportRange} bounds={bounds}
          format={format} resolution={resolution}
          error={exportError} change={changeExportRange} setFormat={setFormat} setResolution={setResolution} />}
      </VideoExportControls>
    </ProjectHeader>;
  const workspace = <SceneGenerationGuard active={generating} savingInspector={state.savingInspector} editor={editor} port={port}>
    <div className="camera-work-area relative flex min-h-0 min-w-0 flex-1">
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="camera-stage" data-reviewing={quick || undefined} onKeyDownCapture={quick ? undefined : deleteSelectedTimelineKey}>
    <div className="camera-views" inert={generating} data-layout={visibleLayout} data-framing={!!framingCamera || undefined}>
      <div ref={editor} className="camera-editor"
        onKeyDown={viewportCommands.keyDown}
        onPointerDownCapture={event => {
          const field = event.currentTarget.ownerDocument.activeElement;
          if (event.button === 0 && event.target instanceof HTMLCanvasElement &&
              field instanceof HTMLInputElement && field.closest('.station-timing-label')) {
            field.blur();
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onDragOver={e => { if (!locked && e.dataTransfer.types.includes(characterActionMime)) e.preventDefault(); }}
        onDrop={async e => {
          const actionId = e.dataTransfer.getData(characterActionMime);
          if (!actionId || locked) return;
          e.preventDefault();
          const id = port?.pickModelAsync ? await port.pickModelAsync(e.clientX, e.clientY)
            : port?.pickModel?.(e.clientX, e.clientY);
          const action = actionOwners.find(m => m.objectId === id)?.actions?.find(a => JSON.stringify([a.id, a.name]) === actionId);
          if (id && action) applyAction(id, action.id);
        }} inert={visibleLayout === 'shooting' || exporting || !!framingCamera}>
        {children}
        {viewportCommands.materialDialog}
        <ObjectToolbar key={JSON.stringify(project.selectedObjectIds ?? project.selectedObjectId ?? null)} port={port} editor={editor}
          count={project.selectedObjectIds?.length ?? (project.selectedObjectId ? 1 : 0)} light={selectedLight}
          asset={selectedItem?.objectId && (!selectedBinding || selectedBinding.assetId) ? { name: selectedItem.name, save: () => saveSelectionAsset(project, selectedItem, time, targets) } : undefined}
          transformId={selectedBinding?.transform && !selectedBinding.canvas && project.webScene?.cameraSpace !== '2d' && selectedBinding.visible && project.webScene?.camera === 'studio'
            ? selectedBinding.objectId : selectedCharacterId(project)}
          boundName={selectedBinding?.name} remove={viewportCommands.deleteSceneSelection}
          visible={!(project.selectedObjectIds ?? [project.selectedObjectId]).some(id => id && objectList.hidden.has(id)) && !framingCamera && !trajectoryTarget && !placing && !selection.size &&
            selection !== state.lightKeySelection.current?.ids && !selectedCameraBody}
          locked={locked || visibleLayout === 'shooting'}/>
        {!framingCamera && port && !gazeSelected && segment && <div ref={segmentMenu} className="station-timing-label segment-duration" key={segment.range.shot.id}
          onPointerDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
          <DurationControl min={1} max={segment.maxMs} value={segment.range.shot.durationMs} disabled={segment.disabled}
            title={t('camera.motionDuration')}
            label={t('camera.motionSeconds', { seconds: formatTimelineTime(segment.range.shot.durationMs) })}
            commit={segment.resize}/>
        </div>}
        {port && gazeSelected && <div ref={gazeMenu} className="gaze-toolbar rounded-full border border-border bg-card p-0.5 text-card-foreground shadow-sm" onPointerDown={e => e.stopPropagation()}>
          <ViewportTooltip label={gazeAction}>
            <Button type="button" size="icon-xs" variant="ghost" aria-label={gazeAction}
              disabled={saving || editingClips > 0} onClick={toggleGaze}>
              {gazeLocked ? <Unlock/> : <Lock/>}
            </Button>
          </ViewportTooltip>
        </div>}
        {!framingCamera && port && !gazeSelected && stationTools && <StationTools key={JSON.stringify([selected?.id, stationTools.station.start])}
          durationKey={JSON.stringify([range?.shot.id, project.revision])} {...stationTools}/>}
        {port && !gazeSelected && showShotToolbar && <CameraShotToolbar key={selectedCameraBody} menu={shotMenu}
          disabled={creationDisabled} addFixed={addFixed} addMotion={beginPlacement}/>}
        {showMode && <div ref={modeMenu} key={modeShot?.groupId ?? modeShot?.id} data-draggable-viewport-panel
          className="station-path-mode flex gap-0.5 rounded-full border border-border bg-card p-0.5 text-card-foreground shadow-sm" role="group" aria-label={t('timeline.motionPath')}>
          <ViewportPanelGrip />
          <Button type="button" size="xs" variant="ghost" onClick={selectModeGroup}
            className="hover:bg-transparent hover:text-card-foreground dark:hover:bg-transparent">
            <span className="max-w-[180px] truncate">{selected?.name}</span><span aria-hidden="true" className="h-3 border-l border-border"/>{t('timeline.motionPath')}
          </Button>
          {(['curve', 'linear'] as const).map(mode => <Button type="button" key={mode} size="xs" variant={stationPathMode(modeShot!) === mode ? 'secondary' : 'ghost'} disabled={!editableMode && !modeBound} aria-disabled={!editableMode} title={modeBound ? t('camera.bindingWarning') : undefined}
            aria-pressed={stationPathMode(modeShot!) === mode} onClick={() => setPathMode(mode)}>
            {t(mode === 'curve' ? 'camera.curve' : 'camera.straight')}</Button>)}
        </div>}
        {port && !generating && visibleLayout !== 'shooting' && <EditorControls port={port} disabled={locked}
          placing={!!placing}
          onPlacementClick={placing ? () => finishPlacement() : undefined}
          addCamera={edits.addCamera} cameraLimitReached={cameras.length >= maxEditorCameras} addingDisabled={!!guideDraft || project.webScene?.cameraSpace === '2d' || project.webScene?.camera === 'page'}
          addLight={edits.supportsLights ? edits.addLight : undefined} lightLimitReached={edits.lightLimitReached}
          importModel={action => projectActions.chooseAction(action, true)} importBusy={projectActions.busy}
          names={showNames} toggleNames={() => setShowNames(!showNames)}
          display={display} toggleDisplay={key => setDisplay(previous => ({ ...previous, [key]: !previous[key] }))}
          points={() => [
            ...port.contentPoints('objects'), ...liveCameras.flatMap(camera => cameraBodyPoints(camera.view)),
            ...tracks.flatMap(track => track.paths.flat()),
            ...(sequence.objects ?? []).filter(track => !track.part).flatMap(track => {
              const movement = movementTrack(track,project.modeling?.objects.find(o => o.objectId === track.id));
              return (movement.segments?.flatMap(s => s.keys) ?? movement.keys).map(key => key.position);
            })
          ]} />}
      </div>
      {previewing && port && reviewTarget && (pagePreview || pose) && <div className="shooting-preview-space">
        <ReviewPreview key={project.projectId} revision={project.revision} sampleTime={sampleTime} current={reviewTarget}
          port={port} note={note} reviewing={quick}
          framing={quick && shooting && currentCamera && !currentCamera.noFrame ?
            <FramingPreview camera={shooting} title={currentCamera.name} range={range} view={currentCamera.view}
              timeMs={sampleTime} revision={project.revision} aspect={outputAspect} targets={targets} port={port}
              staged inline selection={note.filmSelection} stagedView={adjustments.view} reference={adjustments.stageView}
              onExploringChange={note.setExploring} explore={note.open ? note.explore : undefined} drawing={!!note.activeTool || note.viewLocked}
              editable={!paused && !busy && (!locked || playing)} playing={playing} busy={saving || busy}
              pause={() => seekReview(sampleTime)} apply={() => undefined} exit={() => adjustments.stageView()}/> : undefined}
          projectAspect={state.projectAspect}/>
      </div>}
      {!previewing && port && shooting && pose && <div className="shooting-preview-space" hidden={!!framingCamera}>
        <ShootingPreview key={project.projectId} sampleObjects={() => objectFrames(displayedTracks, draft?.time ?? sampleTime, displayedModels)}
          revision={project.revision} sampleTime={sampleTime} projectId={project.projectId} cameras={displayedCameras} current={displayedCameras.find(c => c.id === (placing?.cameraId ?? shooting.id))!} port={port}
          activeCameraId={state.previewSelection?.id}
          chooseCamera={id => { setFocusShot(undefined); setPreviewSelection({ id, pinned: true }); }}
          layout={visibleLayout} setLayout={setLayout} locked={locked} output={!!previewRange}
          suspended={!!framingCamera} adjustFraming={saving || editingClips || placing || guideDraft ? undefined : enterFraming}
          onScreenshotFinished={saved => announce(t(saved ? 'render.screenshotSaved' : 'render.captureFailed'))}
          projectAspect={state.projectAspect} changeAspect={edits.changeAspect}/>
      </div>}
      {port && framingCamera && framingView && <FramingPreview key={framingCamera.id}
        camera={framingCamera} range={framingShot ? range : undefined} view={framingView.view} noFrame={framingView.noFrame}
        timeMs={sampleTime} revision={project.revision} aspect={outputAspect} targets={targets} port={port}
        editable={framingEditable} playing={playing} busy={saving || busy}
        apply={view => edits.saveFraming(framingCamera.id, view, () => framingPoint?.committed(project.revision))}
        resetFraming={framingPoint?.changed ? resetFraming : undefined} exit={exitFraming}/>}
    </div>
    {visibleLayout !== 'shooting' && !framingCamera && <ParameterPanel pinned={panelPinned} setPinned={setPanelPinned} generating={generating}
      manualOpen={panelManualOpen} setManualOpen={setPanelManualOpen}
      selectionKey={scenePanelSelectionKey({
        selectedObjectIds: project.selectedObjectIds, selectedObjectId: project.selectedObjectId,
        selectedLightId: selectedLight?.objectId,
        cameraId: selectedCameraBody || selection.size === 1 ? inspectorCamera?.id : undefined,
        shotId: selection.size === 1 ? [...selection][0] : undefined,
        selectedMaterial: project.selectedMaterial,
      })}
      objects={active => <SceneObjectList list={objectList} selected={viewportCommands.listSelection}
      active={active} generating={generating} inspection={viewportCommands.inspection}
      locked={locked || !port} removeLocked={!!guideDraft} focusLocked={state.inspectionLocked || !port} port={port} select={viewportCommands.selectListObject}
      focus={viewportCommands.focusListObject} remove={viewportCommands.deleteObject}/>} lockReason={inspectorLockReason} inspectObject={port?.inspectObject}>
      {selectedItem && 'role' in selectedItem && selectedItem.role === 'surroundings' ?
        <ObjectTransformInspector key={selectedItem.objectId} object={selectedItem} locked={locked} edit={edits.editSelectedTransform}/>
      : project.webScene && (binding?.canvas || (!inspectedObject && project.webScene.cameraSpace === '2d' && project.webScene.camera !== 'page' && project.webScene.mode !== 'preview')) ?
        <WebCanvasInspector scene={project.webScene} object={binding} timeline={sequence.canvas} time={time}
          locked={locked || !port || !!(binding && objectTracks.find(track => track.id === binding.objectId)?.hidden)}
          save={canvas => void save({ ...sequence, canvas })} seek={state.seekPlayhead} change={edits.editBinding}/>
      : !project.selectedObjectIds && inspectorProps ?
        (character ? <CharacterInspector key={character.objectId} {...inspectorProps} model={character} models={characters} canLocate={!!port && !saving && !busy && !generating} preview={setCharacterDraft} revision={project.revision}
          edit={edits.editModel} previewRest={setRestPreviewId}/>
        : <PropInspector timelineEnd={project.webScene?.durationMs} key={inspectorProps.object.objectId} {...inspectorProps} transformLocked={locked} edit={edits.editSelectedTransform}>
          {binding && <WebProperties object={binding} locked={inspectorProps.locked} change={edits.editBinding}/>}
          {actionTrack && timing?.span && <CharacterClipTiming
            key={JSON.stringify([timing.segment?.id, timing.clip?.id, locked ? null : time])}
            model={binding ?? { objectId: actionTrack.id, name: inspectorProps.object.name }} models={actionOwners}
            root={actionTrack} segments={actionPaths} segment={timing.segment} clip={timing.clip}
            tracks={objectTracks} members={trajectoryTarget?.members} webDurationMs={project.webScene?.durationMs}
            locked={inspectorProps.locked || !!actionTrack.hidden} time={time} save={timelineActions.save}
            preview={setCharacterDraft} finish={finishClipTiming(inspectorProps, timing.segment)}/>}
        </PropInspector>)
      : !inspectedObject && selectedLight && softboxes ?
        <InspectorLockReason.Provider value={inspectorLockReason ?? (previewLight ? 'inspector.adjustingLight' : undefined)}>
          <SoftboxInspector key={selectedLight.objectId} intervalStart={inspectorInterval !== undefined ? inspectorInterval : lightSelection?.clips?.filter(c => c.id === selectedLight.objectId).at(-1)?.startMs} box={previewLight ?? selectedLight} time={time} targets={targets}
            objects={inspectorObjects.filter(isSpatialObject)} lights={softboxes} locked={locked || !!previewLight || !port}
            seek={(ms, channel, interval) => selectLightKey(ms, selectedLight.objectId, ms, undefined, channel, interval)}
            save={next => void saveLights(softboxes.map(box => box === selectedLight ? next : box), selectedLight.objectId)}/>
        </InspectorLockReason.Provider>
      : !project.selectedObjectId && !project.selectedMaterial && (selectedCameraBody || selection.size === 1) && inspectorCamera && inspectorView && bindings ?
        <aside className="camera-inspector" aria-label={t('camera.settings')}><header>{inspectorCamera.name}</header>
          <InspectorLockReason.Provider value={inspectorLockReason ?? (shot?.sourceLocked ? 'inspector.templateLocked' : undefined)}>
          {project.webScene?.camera === 'offset' && <p>{t('web.offset')}</p>}
          <CameraInspector key={shot?.id ?? inspectorCamera.id} view={inspectorView} aspect={outputAspect}
            shot={shot} time={time} locked={inspectorLocked} bindings={bindings} followPosition={bindings.follow ? targets(bindings.follow.id,time) : undefined} changeBindings={changeBindings}
            selectedKey={state.selectedShotKey}
            depthOfField={inspectorCamera.depthOfField} fraction={fraction} changeShotOptics={updateShot}
            changeLens={depthOfField => void edits.saveInspector({ ...sequence, cameras: cameras.map(camera =>
              camera.id === inspectorCamera.id ? { ...camera, depthOfField } : camera) })}
            objects={inspectorObjects.filter(isSpatialObject)}
            preview={view=>setInspectorPreview(view?{id:inspectorCamera.id,revision:project.revision,time,view}:undefined)}
            change={(v,p,axis)=>editInspector(p,v,false,axis)} toggle={p=>editInspector(p,inspectorView,true)} keyTimes={inspectorTimes} seek={seekInspector}
            canAddPath={shots.length<256 && (!range || time===range.end)} addPath={addInspectorPath}/>
          {range && shot && <section className="camera-property-group">
            <h4 className="camera-clip-title">{t('timeline.clip')}</h4>
            <h4>{t('camera.clipTiming')}</h4>
            <ClipTimingField label={t('camera.speed')} unit="×" value={shot.rate ?? 1} presets={[0.5, 1, 1.2, 1.5, 2]}
              min={0.01} max={100} precision={4} disabled={inspectorLocked || !!shot.transition}
              disabledReason="inspector.transitionSpeed"
              change={rate => setRate(rate, new Set([shot.id]), true)} />
            <ClipTimingField label={t('timeline.duration')} unit="s" value={shot.durationMs / 1000} presets={[1, 2, 5, 10, 15]}
              min={0.001} max={maxLength / 1000} precision={3} disabled={inspectorLocked}
              change={seconds => changeTiming(range, { start: range.start, end: range.start + Math.round(seconds * 1000) }, true)} />
          </section>}
        {shot && <h4>{t('timeline.framing')}</h4>}
        <InspectorDisabledHint disabled={inspectorLocked || (!shot && !!inspectorTrack.length)}
          reason="inspector.selectShot"><label className="camera-field-heading camera-rectification">{t('camera.rectification')}
          <input type="checkbox" role="switch" checked={!!(shot?.view?.rectified??inspectorCamera.view.rectified)}
            disabled={inspectorLocked || (!shot && !!inspectorTrack.length)} onChange={e=>{
              const rectified=e.target.checked;
              if(shot) updateShot({view:{...(shot.view??inspectorCamera.view),rectified}});
              else void edits.saveInspector({shots,cameras:cameras.map(c=>c===inspectorCamera?{...c,view:{...c.view,rectified}}:c)});
            }}/></label></InspectorDisabledHint>
          </InspectorLockReason.Provider>
        </aside> : null}
    </ParameterPanel>}
      {annotating && note.lockToast}
      {annotating && note.alert && <WindowToast role={note.saved ? 'status' : 'alert'} onClose={note.dismissAlert}>{note.alert}</WindowToast>}
    </div>
    {annotating && note.composer}
    </div>
    {annotating && note.panel && <div ref={note.drawerRef} className="note-drawer" data-open={note.panelOpen}>
      {note.noteList}
      {note.panel}
    </div>}
    </div>
    <div className="contents" inert={generating}>
    {quick ? <section className="camera-timeline"><div className="timeline-compact">
      <ReviewScrubber shots={reviewShots} visibleSpan={visibleSpan} interval={note.interval} cuts={cutTimes} time={time} duration={duration} playing={playing} canPlay={canPlay}
        rate={playback?.rate ?? reviewRate} changeRate={changeReviewRate} activeId={note.activeNote} toggle={toggleReviewPlayback}
        seek={seekReviewTimeline} notes={note.items} jump={jumpToNote}/>
    </div></section> : !loadingFilm && (
    <CameraTimeline captureShotId={range?.shot.id} playheadCameraId={framingCamera?.id ?? shooting?.id}
      selectedKey={state.selectedTimelineKey} key={project.projectId + (generating ? ':view' : ':edit')} targets={targets}
      previewOnly={!!framingCamera} previewKeysLocked={locked || saving}
      renameLocked={locked || saving || !!guideDraft || generating}
      renameItem={(target, name) => setNameConflict(edits.renameTimelineItem(target, name) === 'duplicate-camera')}
      revealTrack={framingCamera ? undefined : revealTrack} lightRows={framingCamera ? undefined : (row, scale, endMs, snapTime) =>
      !!softboxes?.length && <SoftboxTimelineRows targets={targets} boxes={previewLight ? softboxes.map(box => box === selectedLight ? previewLight : box) : softboxes}
        row={row} scale={scale} endMs={endMs} snapTime={snapTime} time={time} seek={selectLightKey} locked={locked || !!previewLight || !port}
        clearKeySelection={state.clearKeySelection} editFailed={() => setFailed(true)} clear={id => setClearTarget({ kind: 'light', id })} selectedChannel={lightSelection?.channel} selectedInterval={lightSelection?.intervalStart}
        focus={viewportCommands.focusObject} remove={viewportCommands.deleteObject}
        showSelection={!playing && !exportRange} selectedClips={lightSelection?.clips} selectedKeyTime={!lightSelection?.clips && lightSelection?.time === time ? time : undefined}
        selectedId={selectedLight?.objectId} select={id => {
          void window.studio.selectObject(project.projectId, id).catch(() => setFailed(true));
        }}
        save={(boxes, done) => void saveLights(boxes, undefined, done)}/>} objectRows={framingCamera ? undefined : (row,scale,endMs,snapTime)=><ObjectTimelineRows endMs={endMs} snapTime={snapTime} trajectoryTarget={trajectoryTarget}
      actions={objectTrackActions} showSelection={!playing && !exportRange} project={project} tracks={displayedTracks} scale={scale} locked={locked || !!draft || !port} row={row}/>}
      cameras={framingCamera ? [framingCamera] : cameras} ranges={framingCamera ? framingRanges : ranges}
      duration={framingCamera ? framingDuration : duration} time={framingCamera ? time : draft?.time ?? time}
      modelTrackEnd={framingCamera ? undefined : modelTrackEnd}
      exportRange={exportRange} bounds={bounds} rangeBusy={state.exportRangeBusy} changeRange={changeExportRange} cancelRange={cancelSelection}
      selectedCamera={framingCamera?.id ?? (project.selectedObjectId ? undefined : selectedCameraBody ?? (selection.size ? selected?.id : undefined))} playback={playback} canPlay={canPlay}
      locked={locked || !!framingCamera} canCapture={canCapture && !framingCamera}
      seekPlayhead={framingCamera ? seekFraming : state.seekPlayhead} seek={framingCamera ? seekFraming : seek}
      selectShotKey={framingCamera ? seekFraming : (ms, id, lane) => seek(ms, id, false, lane)} selectCamera={selectCamera} addShot={appendShot}
      batch={batch} snapEdges={framingCamera ? undefined : snapEdges}
      selection={selection}
      clearTrack={id => { if (!locked) setClearTarget({ kind: 'camera', id }); }}
      focusCamera={viewportCommands.focusCamera} deleteCamera={viewportCommands.deleteCamera}
      reorder={(id,before)=>{ if(locked || id===before) return;
        const source=cameras.find(c=>c.id===id); if(!source) return;
        const next=cameras.filter(c=>c!==source); next.splice(cameras.findIndex(c=>c.id===before),0,source);
        void save({cameras:next,shots});
      }}
      seekPending={(camera,ms,lane)=>{
        if (framingCamera) {
          state.selectPendingKey(camera.id, ms, lane);
          return;
        }
        if(locked)return;
        state.selectPendingKey(camera.id, ms, lane);
        const node = camera.pending?.find(key => key.time === ms);
        if(node?.[lane])port?.apply(node[lane]);
      }}
      editPending={editPendingKey}
      fillGap={(a,b)=>{ if(locked || shots.length>=256 || !editableGap(a,b)) return;
        const id=crypto.randomUUID();
        const fill:Shot={id,cameraId:a.shot.cameraId,startMs:a.end,durationMs:b.start-a.end,motion:'keyframes',keys:[],
          aspect:a.shot.aspect,gapFill:{from:a.shot.id,to:b.shot.id,followEndpoints:!!(a.shot.groupId||b.shot.groupId)}};
        const owner=cameras.find(c=>c.id===a.shot.cameraId)!;
        const fake={...fill,gapFill:{...fill.gapFill!,followEndpoints:true}};
        const bridge={shot:fake,start:a.end,end:b.start};
        const baked=bakeShot(bridge,[...ranges,bridge],owner.view,targets,owner.aspect);
        const endpoints = ranges.map(r => (r.shot.id === a.shot.id || r.shot.id === b.shot.id) && isTemplateShot(r.shot)
          ? { ...freeShot(r), startMs: r.start } : { ...r.shot, startMs: r.start });
        void save({cameras,shots:[...endpoints,{...baked,gapFill:fill.gapFill,source:undefined}]},()=>seek(a.end,fill));
      }}
      deleteKey={deleteShotKey}
      captureKey={captureLane} changeTiming={changeTiming} moveKey={moveKey}
      toggleTrack={id => void save({ shots, cameras: cameras.map(c => c.id === id ? { ...c, hidden: !c.hidden } : c) })}
      togglePlayback={togglePlayback}>
      {failed && <p role="alert" className="px-3 pb-2 text-xs text-destructive">{t('scene.editNotSaved')}</p>}
    </CameraTimeline>
    )}
    {clearTarget && trackToClear && <Dialog open onOpenChange={open => { if (!open) setClearTarget(undefined); }}>
      <DialogContent initialFocus={cancelClearTrack} showCloseButton={false}>
        <DialogTitle className="flex items-center gap-2">
          <CircleAlert aria-hidden="true" className="size-5 text-amber-500"/>{t('timeline.confirmClearTitle')}
        </DialogTitle>
        <DialogDescription>{t('timeline.confirmClearTrack', { name: trackToClear.name })}</DialogDescription>
        <DialogFooter>
          <DialogClose render={<Button ref={cancelClearTrack} variant="outline"/>}>{t('common.cancel')}</DialogClose>
          <Button disabled={locked} onClick={() => {
            setClearTarget(undefined);
            if (clearTarget.kind === 'light') {
              if (softboxes) void saveLights(softboxes.map(box => box.objectId === clearTarget.id
                ? { ...box, animation: undefined, positionKeys: undefined } : box), undefined, () => setSelection(new Set()));
              return;
            }
            if (clearTarget.kind === 'object') {
              if (sequence.canvas?.objects?.some(track => track.id === clearTarget.id)) {
                const canvas = { ...sequence.canvas, objects: sequence.canvas.objects.filter(track => track.id !== clearTarget.id) };
                void save({ ...sequence, canvas, objects: objectTracks.filter(track => track.id !== clearTarget.id) },
                  () => selectTrajectory({ id: clearTarget.id }));
                return;
              }
              if (!objectTracks.some(track => track.id === clearTarget.id)) return;
              timelineActions.save(objectTracks.filter(track => track.id !== clearTarget.id), () => selectTrajectory({ id: clearTarget.id }));
              return;
            }
            const camera = cameras.find(item => item.id === clearTarget.id);
            if (!camera?.pending?.length && !shots.some(shot => shot.cameraId === clearTarget.id)) return;
            void save({
              cameras: cameras.map(camera => camera.id === clearTarget.id ? { ...camera, pending: [] } : camera),
              shots: positioned.filter(shot => shot.cameraId !== clearTarget.id)
            }, () => {
              selectCamera(clearTarget.id);
              announce(t('timeline.trackCleared', { name: trackToClear.name }));
            });
          }}>{t('timeline.clearTrack')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
    </div>
    <div className="pointer-events-none absolute inset-x-4 top-4 z-50 flex flex-col items-center gap-2">
      {nameConflict && <Toast role="alert" onClose={() => setNameConflict(false)}>{t('timeline.cameraNameTaken')}</Toast>}
      {sceneNotice && <Toast onClose={showPathNotice ? () => setDismissedPathHint(selection) : dismissNotice}>{sceneNotice}</Toast>}
      {state.autoDetached && state.autoDetached.id === shot?.id &&
        <Toast onClose={() => state.setAutoDetached(undefined)}>{t('camera.autoDetached')}</Toast>}
    </div>
  </SceneGenerationGuard>;
  const content = <TimelineEditActivity.Provider value={reportClipEdit}>
    {header}
    <ModelImportDialog locked={projectMenuLocked} actions={projectActions}/>
    {annotating && note.dialog}
    {workspace}
  </TimelineEditActivity.Provider>;
  return project.webScene ? <WebDelivery project={project} time={sampleTime}>{content}</WebDelivery> : content;
}
