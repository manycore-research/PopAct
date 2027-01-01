import { aspectRatio, defaultProjectAspect } from '../../shared/shot-aspect';
import type { TimelineClip } from '../../shared/timeline-clips';
import type { LightClipRef } from '../../shared/light-timeline-edit';
import type { LightChannel } from '../../shared/light-animation';
import { defaultWebView } from '../../shared/web-camera';
import { shootingView } from '../../shared/camera-focus';
import { softboxTimeRange, type Softbox } from '../../shared/softbox-motion';
import { bindGroundPan } from '../viewport-controls/ground-pan';
import { bindViewportNavigation } from '../viewport-controls/keyboard-navigation';
import { sceneObjects, type CameraView, type DisplayedProject } from '../../shared/project';
import { cameraDisplayPath } from '../../shared/camera-path-display';
import { isShotEndpoint, trackMarkers } from '../../shared/camera-track-presentation';
import { withCameraColors } from '../../shared/camera-palette';
import { objectTimelineEnd } from '../../shared/object-animation';
import { playbackPosition, startPlayback, type TimelinePlayback } from '../timeline/timeline-position';
import type { TrajectorySelection } from './guides/character-trajectory-guides';
import { pendingView } from '../../shared/pending-camera-keys';
import { constrainCamera, sampleRange } from '../../shared/camera-sequence';
import { stretchLimits } from '../../shared/clip-edit';
import { objectTargets } from '../../shared/camera-targets';
import type { ViewLayout } from '../preview/shooting-preview';
import { previewPresentation } from '../../shared/preview-layout';
import {
  defaultVideoFormat, defaultVideoResolution, outputTimeRange, frameBounds, minSelectionMs,
  dragExportRange, previewFrameTime, studioVideoFps, type ExportRange, type RangeHandle,
  type VideoExportRequest, type VideoExportStatus, type VideoResolution
} from '../../shared/video-export';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  activePreviewShot, defaultCameraId, emptySequence, shotAt, shotRanges, timelineDuration,
  usesDefaultCamera, visibleShotRanges, type KeyLane, type Cinematography, type Shot
} from '../../shared/cinematography';
import type { CameraPort } from '../preview/shot-preview';
import { useLanguage } from '../i18n/language';

const keyLanes = ['motion', 'framing'] as const;
const keyTimeTolerance = 1e-6; // Milliseconds. Account for normalized shot fractions.

export function useCameraWorkspaceState(project: DisplayedProject, port: CameraPort | null, detailed = true) {
  const { t } = useLanguage();
  const generating = !!project.generating;
  const editor = useRef<HTMLDivElement>(null);
  const projectAspect = project.projectAspect ?? defaultProjectAspect;
  const outputAspect = aspectRatio(projectAspect);
  const initialView = useMemo(() => port?.read(), [port]);
  const savedSequence = useMemo<Cinematography>(() => {
    if (project.cinematography) return project.cinematography;
    if (!initialView || !usesDefaultCamera(project)) return emptySequence;
    // A studio-controlled page without authored shots already renders through this exact fallback view.
    const view = project.webScene ? defaultWebView : { ...initialView, distance: initialView.distance / 1.45 };
    return { cameras: [{ id: defaultCameraId, name: t('camera.numbered', { number: 1 }), aspect: outputAspect, view }], shots: [] };
  }, [project.cinematography, project.webScene, initialView, outputAspect, t]);
  const committed = useMemo(() => ({ ...savedSequence, cameras: withCameraColors(savedSequence.cameras) }), [savedSequence]);
  const [guideDraft, setGuideDraft] = useState<{ base: Cinematography; value: Cinematography; station?: Shot }>();
  const [pendingInspectorEdit, setPendingInspectorEdit] = useState<{ revision: number; value: Cinematography }>();
  const inspectorEdit = pendingInspectorEdit?.revision === project.revision ? pendingInspectorEdit : undefined;
  const sequence = guideDraft?.base === committed ? guideDraft.value : inspectorEdit?.value ?? committed;
  const { shots, cameras } = sequence;
  const ranges = useMemo(() => shotRanges(shots), [shots]);
  const visibleRanges = useMemo(() => visibleShotRanges(ranges, cameras), [ranges, cameras]);
  const softboxes = project.modeling?.softboxes;
  const lightRange = useMemo(() => softboxTimeRange(softboxes, sequence.objects), [softboxes, sequence.objects]);
  const duration = project.webScene?.durationMs ?? Math.max(timelineDuration(visibleRanges), objectTimelineEnd(sequence.objects), lightRange?.endMs ?? 0);
  const outputTimes = useMemo(() => outputTimeRange(sequence, visibleRanges, lightRange), [sequence, visibleRanges, lightRange]);
  const bounds = project.webScene
    ? { startMs: 0, endMs: project.webScene.mode === 'preview' ? 0 : duration }
    : frameBounds(outputTimes.startMs, outputTimes.endMs);
  const [exportRange, setExportRange] = useState<ExportRange | null>(null);
  const [previewingExport, setPreviewingExport] = useState(false);
  const previewRange = previewingExport ? exportRange : null;
  const firstShot = exportRange ? shotAt(visibleRanges, exportRange.startMs, cameras)?.shot : undefined;
  const outputCamera = firstShot?.cameraId ?? cameras.find(camera => !camera.hidden)?.id;
  const [format, setFormat] = useState(() => defaultVideoFormat(navigator.platform));
  const [fps, setFps] = useState<24 | 30>(studioVideoFps);
  const [resolution, setResolution] = useState<VideoResolution>(defaultVideoResolution);
  const [startingExport, setStartingExport] = useState(false);
  const submitting = useRef(false);
  const [exportError, setExportError] = useState('');
  const [{ layout, captureFromShot }, setPreview] = useState(() => previewPresentation('dual'));
  function setLayout(value: ViewLayout) {
    setPreview(previewPresentation(value, value === 'shooting'));
  }
  const [nameVisibility, setShowNames] = useState<boolean>();
  const outdoorSet = project.modeling?.lighting === 'sky' && (!!project.modeling.ground || project.modeling.waterLevel != null);
  const showNames = nameVisibility ?? !outdoorSet;
  useLayoutEffect(() => { port?.showNames(showNames && !generating); }, [port, showNames, generating]);
  const [display, setDisplay] = useState({ cameras: true, lights: true, paths: true });
  const showGuides = display.cameras;
  useLayoutEffect(() => { port?.showLightModels?.(display.lights && !generating); }, [port, display.lights, generating]);
  const [selection, setSelection] = useState<Set<string>>(new Set());

  const [autoDetached, setAutoDetached] = useState<{ id: string }>();
  useLayoutEffect(() => {
    if (!autoDetached) return;
    const timer = window.setTimeout(() => setAutoDetached(undefined), 3500);
    return () => window.clearTimeout(timer);
  }, [autoDetached]);
  const [keySelection, setKeySelection] = useState<{ selection: Set<string>; time: number; lane?: KeyLane; cameraId: string; shotId?: string }>();
  const [revealTrack,setRevealTrack] = useState<{id:string}>();
  const [cameraId, setCameraId] = useState('');
  const [inspectedObjectId, setInspectedObjectId] = useState<string>();
  const [trajectoryTarget, setTrajectoryTarget] = useState<TrajectorySelection>();
  const selected = cameras.find(camera => camera.id === cameraId) ?? cameras[0];
  const [cursor, setCursor] = useState(0);
  const [playback, setPlayback] = useState<TimelinePlayback | null>(null);
  const playing = playback !== null;
  const buildPreview = generating ? project.requestedTimeline : undefined;
  const time = buildPreview?.timeMs ?? cursor;
  const [focusShot, setFocusShot] = useState<string>();
  const [selectedCameraBody, setSelectedCameraBody] = useState<string>();
  const [previewSelection, setPreviewSelection] = useState<{ id: string; pinned?: boolean }>();
  const [framingCameraId, setFramingCameraId] = useState<string>();
  const framingCamera = generating ? undefined : cameras.find(camera => camera.id === framingCameraId);
  const framingRanges = useMemo(() => framingCamera ? ranges.filter(range => range.shot.cameraId === framingCamera.id) : [],
    [framingCamera, ranges]);
  const framingDuration = Math.max(timelineDuration(framingRanges), framingCamera?.pending?.at(-1)?.time ?? 0);
  const previewCamera = buildPreview || previewRange ? undefined : framingCamera ?? cameras.find(camera => camera.id === previewSelection?.id);
  const candidates = previewCamera ? ranges.filter(r => r.shot.cameraId === previewCamera.id) : visibleRanges;
  const explicit = buildPreview || playing || previewRange ? undefined
    : ranges.find(r => r.shot.id === focusShot && (!framingCamera || r.shot.cameraId === framingCamera.id) &&
      time >= r.start && time <= r.end);
  const sampleTime = previewRange ? previewFrameTime(previewRange, fps, time) : time;
  const sampledRange = previewRange ? shotAt(visibleRanges, sampleTime, cameras) : explicit ?? shotAt(candidates, time, cameras);
  const range = sampledRange && time >= sampledRange.start && time <= sampledRange.end ? sampledRange : undefined;
  const shot = range?.shot;
  const fraction = range ? (time - range.start) / range.shot.durationMs : 0;
  const currentKey = shot?.keys.find(key => !key.generated && Math.abs(key.at - fraction) < 1e-9);
  const maxLength = range?.shot.groupId
    ? Math.min(600000, range.shot.durationMs + stretchLimits(ranges, range, 'right', cameras.find(c => c.id === range.shot.cameraId)?.pending).space)
    : 600000;
  const shooting = sampledRange ? cameras.find(camera => camera.id === sampledRange.shot.cameraId) : previewRange ? cameras.find(c => c.id === outputCamera) : previewCamera ?? selected;
  const { modeling, island, boxes, assetInstances, assetResources, webScene } = project;
  const inspectorObjects = useMemo(() => sceneObjects({ modeling, island, boxes, assetInstances, webScene }),
    [modeling, island, boxes, assetInstances, webScene]);
  const targets = useMemo(() => objectTargets(inspectorObjects, assetResources, sequence.objects),
    [inspectorObjects, assetResources, sequence.objects]);
  const selectedLight = softboxes?.find(box => box.objectId === project.selectedObjectId);
  const [lightDraft, setLightDraft] = useState<{ base: Softbox; value: Softbox }>();
  const previewLight = lightDraft && lightDraft.base === selectedLight ? lightDraft.value : undefined;
  const displayedLight = previewLight ?? selectedLight;
  const pose = useMemo(() => shooting && (sampledRange
    ? sampleRange(sampledRange, ranges, shooting.view, sampleTime, targets, shooting.aspect) : shooting.view), [shooting, sampledRange, ranges, sampleTime, targets]);
  const tracks = useMemo(() => cameras.map(camera => {
    const track = ranges.filter(r => r.shot.cameraId === camera.id);
    const paths = track.map(r => cameraDisplayPath(r,track,camera,targets));
    return { camera, track, paths };
  }), [ranges, cameras, targets]);
  const [inspectorPreview,setInspectorPreview] = useState<{id:string;time:number;revision:number;view:CameraView}>();
  const liveCameras = useMemo(() => tracks.map(({camera, track}) => {
    // Editing a selected end station still shows its pose at a shared cut.
    const focused = explicit?.shot.cameraId === camera.id ? explicit : undefined;
    const current = focused ?? activePreviewShot(sampledRange?.shot.cameraId === camera.id ? sampledRange : undefined, sampleTime, track)
      ?? shotAt(track, sampleTime);
    const pending=camera.pending?.find(k=>k.time===sampleTime);
    const view = current === sampledRange && camera.id === shooting?.id && pose ? pose : current ? sampleRange(current, track, camera.view, sampleTime, targets, camera.aspect) : camera.view;
    const active = focused ?? activePreviewShot(current, sampleTime, track);
    const draft = inspectorPreview?.id===camera.id && inspectorPreview.time===sampleTime && inspectorPreview.revision===project.revision ? inspectorPreview.view : undefined;
    const tileView = draft ?? (pending || !current ? constrainCamera(pendingView(camera,pending),camera,sampleTime,targets) : view);
    return { ...camera, binding: current?.shot ?? camera, view: tileView, renderView: shootingView(tileView, camera.depthOfField, current, sampleTime), aspect: outputAspect,
      clipRange: track.length ? { start: track[0].start, end: track[track.length - 1].end } : undefined,
      activeShot: active ? { id: active.shot.id, name: active.shot.name, start: active.start, end: active.end } : undefined,
      noFrame:!previewRange && !!track.length && !active, hasClip:!!active, hasTrack:!!track.length };
  }), [tracks, sampleTime, shooting, pose, previewRange, outputAspect, inspectorPreview, project.revision, targets, sampledRange, explicit]);
  const previewCameras = useMemo(() => liveCameras.map(camera => ({ ...camera, view: camera.renderView })), [liveCameras]);
  const [writing, setSaving] = useState(false);
  const saving = writing || !!inspectorEdit;
  // The IPC reply and the revision broadcast can reach React in either order.
  useLayoutEffect(() => {
    if (!writing && pendingInspectorEdit && !inspectorEdit) setPendingInspectorEdit(undefined);
  }, [writing, pendingInspectorEdit, inspectorEdit]);
  const savingInspector = saving && !!pendingInspectorEdit;
  const blockingSave = writing && !pendingInspectorEdit;
  const savingRef = useRef(false);
  const [failed, setFailed] = useState(false);
  const [videoJob, setVideoJob] = useState<VideoExportStatus | null>(null);
  useLayoutEffect(() => window.studio.onVideoExport(job => {
    if (job.projectId !== project.projectId) return;
    setVideoJob(job);
    if (!job.renderId && job.state === 'rendering') setPlayback(null);
    if (!job.renderId && (job.state === 'completed' || job.state === 'cancelled')) setExportRange(null);
  }), [project.projectId]);
  const exporting = !videoJob?.renderId && videoJob?.state === 'rendering';
  const busy = startingExport || exporting;
  const exportRangeBusy = busy;
  const inspectionLocked = blockingSave || playing || busy || !!exportRange;
  const locked = generating || inspectionLocked;
  useLayoutEffect(() => setInspectorPreview(undefined),
    [time, selection, locked, layout, project.revision, project.selectedObjectId]);
  const playbackEnd = framingCamera ? framingDuration : exportRange?.endMs ?? duration;
  // A Web page renders its own frame even without a spatial camera or shot.
  const pageFilm = !!project.webScene && cameras.length === 0;
  const previewing = !detailed && !generating && (pageFilm || cameras.length > 0);
  const visibleLayout = previewing ? 'shooting' : !generating && port && cameras.length ? layout : 'editor';
  useLayoutEffect(() => {
    const canvas = editor.current?.querySelector('canvas');
    if (!canvas || !port || framingCameraId || generating || exporting || visibleLayout === 'shooting') return;
    const unbindKeys = bindViewportNavigation(canvas, port);
    const { unbind: unbindPan } = bindGroundPan(canvas, port);
    return () => { unbindPan(); unbindKeys(); };
  }, [port, framingCameraId, generating, exporting, visibleLayout]);

  // A detail (clip, path or key) belongs to the same scene selection as its owner.
  // Apply it when the workspace confirms that owner, so a delayed broadcast cannot
  // replace the picked detail with its camera body or character root.
  const pendingDetail = useRef<{ id: string; apply(): void } | undefined>(undefined);
  function selectDetail(kind: 'camera' | 'object', owner: string, apply: () => void) {
    const id = crypto.randomUUID();
    pendingDetail.current = { id, apply };
    const result = kind === 'camera' ? window.studio.selectCamera(project.projectId, owner, id)
      : window.studio.selectObject(project.projectId, owner, false, undefined, id);
    void result.catch(() => {
      if (pendingDetail.current?.id === id) pendingDetail.current = undefined;
      setFailed(true);
    });
  }

  const selectedObjectId = project.selectedObjectId;
  const cameraSelectionId = project.requestedCameraSelection?.id;
  const selectedObject = useMemo(() => inspectorObjects.find(object => object.objectId === selectedObjectId),
    [inspectorObjects, selectedObjectId]);
  const inspectableId = selectedObject && !('role' in selectedObject && selectedObject.role === 'surroundings')
    ? selectedObject.objectId : undefined;
  useLayoutEffect(() => {
    const detail = pendingDetail.current;
    if (detail && project.timelineSelectionId === detail.id) {
      pendingDetail.current = undefined;
      detail.apply();
      return;
    }
    setInspectedObjectId(inspectableId);
    setSelectedCameraBody(cameraSelectionId ?? undefined);
    setSelection(new Set());
    setTrajectoryTarget(undefined);
    if (cameraSelectionId) {
      setPreviewSelection({ id: cameraSelectionId });
      setCameraId(cameraSelectionId);
      setFocusShot(undefined);
      setPlayback(null);
    }
  }, [inspectableId, selectedObjectId, project.objectSelectionSequence, cameraSelectionId, project.requestedCameraSelection?.sequence, project.timelineSelectionId]);

  const sceneStationSelection = useRef<Set<string>>(undefined);
  const lightKeySelection = useRef<{ ids: Set<string>; time: number; clips?: LightClipRef[]; channel?: LightChannel | 'position'; intervalStart?: number | null }>(undefined);

  const timelineSelection = useRef<{ ids: Set<string>; keys: Set<string> }>(undefined);
  function clearKeySelection() {
    pendingDetail.current = undefined;
    lightKeySelection.current = undefined;
    timelineSelection.current = undefined;
    setSelection(new Set());
    setKeySelection(undefined);
    setTrajectoryTarget(undefined);
    setFocusShot(undefined);
  }

  function selectTimelineClips(entries: TimelineClip[], nextTime: number) {
    const ids = new Set(entries.flatMap(entry => entry.shot ? [entry.shot.shot.id] : []));
    const last = entries.at(-1);
    const apply = () => {
      timelineSelection.current = { ids, keys: new Set(entries.map(entry => entry.key)) };
      setSelection(ids);
      setSelectedCameraBody(undefined);
      setFocusShot(last?.shot?.shot.id);
      setTrajectoryTarget(last?.object && { ...last.object, whole: true, time: nextTime,
        members: entries.flatMap(entry => entry.object ?? []) });
      setInspectedObjectId(last?.object?.id);
      lightKeySelection.current = last?.light && { ids, time: last.light.startMs, clips: entries.flatMap(entry => entry.light ?? []) };
      if (last?.shot) {
        setCameraId(last.shot.shot.cameraId);
        setPreviewSelection({ id: last.shot.shot.cameraId });
      }
      seekObjectTime(nextTime);
    };
    if (last?.shot) selectDetail('camera', last.shot.shot.cameraId, apply);
    else if (last?.object || last?.light) selectDetail('object', (last.object ?? last.light)!.id, apply);
    else apply();
  }

  function seekObjectTime(time: number) {
    if (busy) return;
    setPlayback(null);
    if (exportRange) setPreviewingExport(true);
    setCursor(exportRange ? Math.max(exportRange.startMs, Math.min(exportRange.endMs, time)) : time);
  }

  function seekPlayhead(next: number, selectKey = true) {
    if (busy) return;
    seekObjectTime(next);
    if (!framingCamera && (project.selectedObjectId || project.selectedMaterial)) return;
    setPreviewSelection(previous => previous?.pinned ? previous : undefined);
    setFocusShot(undefined);
    if (!selectKey || generating || exportRange) return;

    const owner = framingCamera ?? (previewSelection?.pinned ? previewCamera : undefined);
    const track = owner ? ranges.filter(item => item.shot.cameraId === owner.id) : visibleRanges;
    const active = shotAt(track, next, cameras);
    const item = active && next >= active.start && next <= active.end ? active : undefined;
    const camera = item ? cameras.find(candidate => candidate.id === item.shot.cameraId) : owner ?? selected;
    const pending = camera?.pending?.find(key => Math.abs(key.time - next) < keyTimeTolerance);
    const matches = keyLanes.flatMap(lane => {
      if (!item) return pending?.[lane] ? [{ lane, time: pending.time }] : [];
      const marker = trackMarkers(item.shot, lane).find(key => (key.editable || isShotEndpoint(key.at)) &&
        Math.abs(item.start + key.at * item.shot.durationMs - next) < keyTimeTolerance);
      return marker ? [{ lane, time: item.start + marker.at * item.shot.durationMs }] : [];
    });
    const previousLane = keySelection?.cameraId === camera?.id ? keySelection?.lane : undefined;
    const match = matches.find(key => key.lane === previousLane) ?? matches[0];
    if (!camera || camera.hidden || !match) {
      setKeySelection(undefined);
      return;
    }
    if (keySelection?.selection === selection && keySelection.cameraId === camera.id &&
      keySelection.shotId === item?.shot.id && keySelection.lane === match.lane && keySelection.time === match.time) {
      setCursor(match.time);
      return;
    }
    const ids = new Set(item ? [item.shot.id] : []);
    sceneStationSelection.current = undefined;
    setCameraId(camera.id);
    setSelection(ids);
    setSelectedCameraBody(item ? undefined : camera.id);
    setKeySelection({ selection: ids, cameraId: camera.id, shotId: item?.shot.id, ...match });
    setCursor(match.time);
  }

  function selectLightKey(timeMs: number, owner = selectedLight?.objectId, seekTimeMs = timeMs, clips?: LightClipRef[], channel: LightChannel | 'position' = 'position', intervalStart?: number | null) {
    const ids = new Set<string>();
    if (owner) selectDetail('object', owner, () => {
      seekObjectTime(seekTimeMs);
      setSelectedCameraBody(undefined);
      setTrajectoryTarget(undefined);
      setInspectedObjectId(undefined);
      lightKeySelection.current = { ids, time: timeMs, clips, channel, intervalStart };
      setSelection(ids);
    });
    return ids;
  }

  function selectTrajectory(target?: TrajectorySelection, seekTime = target?.time) {
    if (!target) {
      setTrajectoryTarget(undefined);
      setInspectedObjectId(undefined);
      return;
    }
    selectDetail('object', target.id, () => {
      if (seekTime !== undefined) seekObjectTime(seekTime);
      setPlayback(null);
      setSelection(new Set());
      setSelectedCameraBody(undefined);
      setTrajectoryTarget(target);
      setInspectedObjectId(target.id);
    });
  }

  function selectCameraShots(owner: string, ids: Set<string>, focus?: string, apply?: () => void) {
    const select = () => {
      setInspectedObjectId(undefined);
      setTrajectoryTarget(undefined);
      setSelectedCameraBody(undefined);
      setCameraId(owner);
      setPreviewSelection({ id: owner });
      setFocusShot(focus);
      setSelection(ids);
      setPlayback(null);
      apply?.();
    };
    if (framingCamera?.id === owner) select();
    else selectDetail('camera', owner, select);
  }

  function seek(next: number, endpoint?: string | Shot, station = false, keyframe: boolean | KeyLane = false) {
    if (busy) return;
    if (exportRange) next = Math.max(exportRange.startMs, Math.min(exportRange.endMs, next));
    const endpointId = typeof endpoint === 'string' ? endpoint : endpoint?.id;
    const endpointShot = typeof endpoint === 'string' ? ranges.find(r => r.shot.id === endpoint)?.shot : endpoint;
    const target = shotAt(visibleRanges, next, cameras);
    const ids = new Set(endpointId ? [endpointId] : target && next >= target.start && next <= target.end ? [target.shot.id] : []);
    if (endpointShot && !exportRange) {
      selectCameraShots(endpointShot.cameraId, ids, endpointShot.id, () => {
        sceneStationSelection.current = station ? ids : undefined;
        setKeySelection(keyframe ? {
          selection: ids, time: next, cameraId: endpointShot.cameraId, shotId: endpointId,
          lane: typeof keyframe === 'string' ? keyframe : undefined
        } : undefined);
        setCursor(next);
      });
      return ids;
    }
    seekPlayhead(next, false);
    if (project.selectedObjectId || project.selectedMaterial) return;
    setSelectedCameraBody(undefined);
    setSelection(ids);
    if (target && ids.size) setCameraId(target.shot.cameraId);
    return ids;
  }

  function selectPendingKey(cameraId: string, time: number, lane: KeyLane) {
    const ids = new Set<string>();
    selectCameraShots(cameraId, ids, undefined, () => {
      setCursor(time);
      setSelectedCameraBody(cameraId);
      setKeySelection({ selection: ids, time, lane, cameraId });
    });
  }

  function togglePlayback() {
    if (busy || generating) return;
    if (playback) {
      seekPlayhead(playbackPosition(playback, performance.now(), playbackEnd));
      return;
    }
    setFocusShot(undefined);
    setPreviewSelection(previous => previous?.pinned ? previous : undefined);
    setSelectedCameraBody(undefined);
    if (exportRange) setPreviewingExport(true);
    const start = framingCamera ? framingRanges[0]?.start ?? 0 : exportRange?.startMs ?? 0;
    const from = time >= start && time < playbackEnd ? time : start;
    setCursor(from);
    if (!framingCamera && layout === 'editor') setLayout('dual');
    setPlayback(startPlayback(from));
  }

  function beginExport() {
    if (startingExport || bounds.endMs - bounds.startMs < minSelectionMs || saving) return;
    if (busy) return;
    setExportError('');
    if (exportRange) return;
    setPlayback(null);
    setPreviewingExport(false);
    setExportRange(bounds);
    if (videoJob?.state !== 'rendering') setVideoJob(null);
  }

  function changeExportRange(next: ExportRange, handle: RangeHandle) {
    if (exportRangeBusy || !exportRange) return;
    setPlayback(null);
    const snapped=handle==='move'?next:dragExportRange(exportRange,bounds,handle,handle==='end'?next.endMs-exportRange.endMs:next.startMs-exportRange.startMs);
    setPreviewingExport(true);
    setExportRange(snapped);
    setCursor(handle === 'end' ? snapped.endMs : snapped.startMs);
  }

  function cancelSelection() {
    if (exportRangeBusy) return;
    setPlayback(null);
    setExportRange(null);
    setExportError('');
  }

  async function confirmExport() {
    if (!exportRange || exportRangeBusy || submitting.current || !port) return;
    submitting.current = true;
    setStartingExport(true);
    setPlayback(null);
    setExportError('');
    try {
      const request: VideoExportRequest = { projectId: project.projectId, revision: project.revision, ...exportRange, format, fps, resolution };
      const job = await window.studio.exportTimeline(request);
      if (job) setVideoJob(previous => previous?.id === job.id ? previous : job);
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
      setExportError(message);
    } finally {
      submitting.current = false;
      setStartingExport(false);
    }
  }

  // Resolve consecutive legacy clips before editing one absolute position.
  const positioned = useMemo(() => ranges.map(r => ({ ...r.shot, startMs: r.start })), [ranges]);

  function selectCamera(id: string) {
    void window.studio.selectCamera(project.projectId, id).catch(() => setFailed(true));
  }

  return {
    t, generating, editor, committed, guideDraft, setGuideDraft, sequence, shots, cameras, ranges,
    softboxes, duration, bounds, exportRange, setExportRange, exportRangeBusy, previewRange, projectAspect, outputAspect, startingExport, format, setFormat,
    resolution, setResolution, fps, setFps, exportError, layout, captureFromShot, setPreview, setLayout,
    setShowNames, showNames, showGuides, display, setDisplay, selection, setSelection, revealTrack,
    setRevealTrack, cameraId, trajectoryTarget, inspectedObjectId, selected,
    setCursor, buildPreview, time, setFocusShot, selectedCameraBody, setSelectedCameraBody, sampleTime,
    sampledRange, range, shot, fraction, currentKey, maxLength, shooting, targets,
    autoDetached, setAutoDetached,
    selectPendingKey, selectedTimelineKey: keySelection?.selection === selection && keySelection.time === time && !playing ? keySelection : undefined,
    selectedShotKey: !!shot && selection === keySelection?.selection && selection.has(shot.id) && keySelection.time === time && !playing,
    selectedLight, setLightDraft, previewLight, displayedLight, inspectorObjects,
    pose, tracks, inspectorPreview, setInspectorPreview, liveCameras, previewCameras, playback, setPlayback, playing,
    saving, savingInspector, blockingSave, setPendingInspectorEdit, setSaving, savingRef, failed, setFailed, videoJob, exporting, busy,
    locked, inspectionLocked, playbackEnd, visibleLayout, pageFilm, previewing, sceneStationSelection, timelineSelection, selectTimelineClips, clearKeySelection, lightKeySelection, selectLightKey, selectTrajectory,
    framingCamera, framingRanges, framingDuration, setFramingCameraId,
    seek, seekPlayhead, seekObjectTime, selectCameraShots, previewSelection, setPreviewSelection, togglePlayback, beginExport, changeExportRange, cancelSelection,
    confirmExport, positioned, selectCamera, project, port,
  };
}

export type CameraWorkspaceState = ReturnType<typeof useCameraWorkspaceState>;
