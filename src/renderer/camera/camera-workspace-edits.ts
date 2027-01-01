import { paceCameraShot } from '../../shared/camera-pacing';
import { eye } from '../../shared/camera-geometry';
import { maxStudioLights } from '../../shared/studio-light';
import type { Softbox } from '../../shared/softbox-motion';
import { withCameraColors } from '../../shared/camera-palette';
import { newCameraPlacement } from '../../shared/editor-framing';
import { detachEditedTransitions } from '../../shared/transition-edit';
import type { ProjectAspect } from '../../shared/shot-aspect';
import {
  inspectorKeyTimes, inspectorLane, pendingParameters, writeInspectorKey,
  type InspectorParameter
} from '../../shared/inspector-keys';
import { changeParameterTime } from '../../shared/camera-parameters';
import { refreshBakedKeyframes } from '../../shared/camera-samples';
import { changeFollow, editStationPose, isStationHold, stationLocalView, translateView } from '../../shared/station-edit';
import { planFramingKey } from '../../shared/framing-key-edit';
import { cameraNameTaken, limitTimelineName, type TimelineNameTarget } from '../../shared/timeline-names';
import type { CameraView, StudioBridge } from '../../shared/project';
import { editPending, pendingAt, pendingView, recordPending } from '../../shared/pending-camera-keys';
import { bakeShot, constrainCamera, resolvedGaze, sampleRange } from '../../shared/camera-sequence';
import { resizeClip, removeClips, retime } from '../../shared/clip-edit';
import type { KeyLane } from '../timeline/camera-timeline';
import {
  maxEditorCameras, nextCameraNumber,
  isTemplateShot, sampleShot, nextShotStart, shotAt, shotRanges, type ShotRange, type CameraBindings,
  type Cinematography, type Shot
} from '../../shared/cinematography';
import type { CameraWorkspaceState } from './camera-workspace-state';

export function cameraWorkspaceEdits(state: CameraWorkspaceState) {
  const {
    generating, committed, setGuideDraft, shots, cameras, ranges, layout, setLayout, selection,
    setSelection, setRevealTrack, selected, setCursor, time, setFocusShot,
    setSelectedCameraBody, range, shot, fraction, shooting, targets, pose, liveCameras,
    setAutoDetached, setSaving, savingRef, setFailed, locked, seek, positioned, selectCamera, project, port,
  } = state;

  function applyGuide(next: Cinematography, preview: boolean, onCommit?: () => void, station?: Shot) {
    let value;
    try { value = detachEditedTransitions(committed, { ...committed, ...next }, targets); }
    catch { setGuideDraft(undefined); setFailed(true); return; }
    const draft = { base: committed, value, station: preview ? station : undefined };
    setGuideDraft(draft);
    if (!preview)
      void save(next, onCommit).finally(() => setGuideDraft((current) => (current === draft ? undefined : current)));
  }

  async function commitEdit(action: () => Promise<void>) {
    if (savingRef.current || state.saving || generating) return;
    savingRef.current = true;
    setSaving(true);
    setFailed(false);
    try {
      await action();
    } catch {
      state.setPendingInspectorEdit(undefined);
      setFailed(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function editModel(change: NonNullable<Parameters<typeof window.studio.moveObject>[0]['changes']>[number], done?: () => void) {
    if (locked) return;
    return commitEdit(async () => {
      await window.studio.moveObject({ projectId: project.projectId, expectedRevision: project.revision,
        expectedSelectedObjectId: project.selectedObjectId === change.objectId ? change.objectId : undefined,
        requestId: crypto.randomUUID(), changes: [change] });
      done?.();
    });
  }

  type ObjectEdit = Parameters<StudioBridge['moveObject']>[0];
  function editSelectedTransform(change: NonNullable<ObjectEdit['changes']>[number]) {
    return editObject(change.objectId, { changes: [change] });
  }

  function editBinding(change: NonNullable<ObjectEdit['webChanges']>[number], requireSelection = true) {
    return editObject(requireSelection ? change.objectId : undefined, { webChanges: [change] });
  }

  function editObject(selectedId: string | undefined, patch: Pick<ObjectEdit, 'changes' | 'webChanges'>) {
    if (locked) return;
    return commitEdit(async () => {
      await window.studio.moveObject({ projectId: project.projectId, expectedRevision: project.revision,
        expectedSelectedObjectIds: selectedId ? [selectedId] : undefined, requestId: crypto.randomUUID(), ...patch });
    });
  }

  function saveLights(boxes: Softbox[], expectedSelectedObjectId?: string, done?: () => void) {
    return commitEdit(async () => {
      await window.studio.saveSoftboxes({ projectId: project.projectId, expectedRevision: project.revision,
        expectedSelectedObjectId, requestId: crypto.randomUUID(), environment: { softboxes: boxes } });
      done?.();
    });
  }

  const supportsLights = !!project.modeling || (!project.webScene && !project.island && project.boxes.length === 0);
  const boxes = project.modeling?.softboxes ?? [];
  const lightLimitReached = boxes.length >= maxStudioLights;

  function addLight() {
    if (!port || locked || state.guideDraft || !supportsLights || lightLimitReached) return;
    const view = port.read();
    const distance = Math.max(1, Math.min(view.distance * 0.4, 20));
    let number = 1;
    while (boxes.some(box => box.name === state.t('light.numbered', { number }))) number++;
    const objectId = crypto.randomUUID();
    const light: Softbox = {
      objectId, name: state.t('light.numbered', { number }), type: 'area',
      target: view.target, position: eye({ ...view, distance, yaw: view.yaw - 35, pitch: 35 }),
      size: [1, 1], color: '#ffffff', intensity: 4, range: distance * 3
    };
    return commitEdit(async () => {
      await window.studio.saveSoftboxes({ projectId: project.projectId, expectedRevision: project.revision,
        requestId: crypto.randomUUID(), environment: { softboxes: [...boxes, light] } });
      await window.studio.selectObject(project.projectId, objectId);
    });
  }

  function save(next: Cinematography, onCommit?: () => void, fromInspector = false, boxes?: Softbox[]) {
    return commitEdit(async () => {
      next = detachEditedTransitions(committed, { ...committed, ...next }, targets);
      if (next.shots !== committed.shots && next.shots.some(s => s.gapFill)) {
        const updated = shotRanges(next.shots);
        next = {...next,shots:updated.map(r => {
          const link=r.shot.gapFill;
          if (!link?.followEndpoints) return r.shot;
          const left=updated.find(x=>x.shot.id===link.from), right=updated.find(x=>x.shot.id===link.to);
          const prior=ranges.find(x=>x.shot.id===r.shot.id);
          if (!left || !right) return prior ? {...freeShot(prior),startMs:r.start,source:undefined} : r.shot;
          if (right.start<=left.end) throw new Error('Gap endpoints overlap.');
          return {...r.shot,startMs:left.end,durationMs:right.start-left.end};
        })};
      }
      const byId=new Map(shotRanges(next.shots).map(r=>[r.shot.id,r]));
      for(const previous of ranges.filter(r=>r.shot.sourceLocked)){
        const updated=byId.get(previous.shot.id);
        if(updated && (updated.start!==previous.start || JSON.stringify({...updated.shot,startMs:0})!==JSON.stringify({...previous.shot,startMs:0})))
          throw new Error('Related clip is locked.');
      }
      if (fromInspector) state.setPendingInspectorEdit({ revision: project.revision, value: next });
      await persistSequence(next, boxes);
      onCommit?.();
    });
  }

  function persistSequence(next: Cinematography, boxes?: Softbox[]) {
    return window.studio.saveCinematography({ projectId: project.projectId, expectedRevision: project.revision,
      requestId: crypto.randomUUID(), cinematography: next, ...(boxes && { environment: { softboxes: boxes } }) });
  }

  function renameTimelineItem(target: TimelineNameTarget, value: string) {
    if (locked || state.saving || savingRef.current) return;
    const name = limitTimelineName(value.trim()).trim();
    if (!name) return;
    if (target.kind === 'camera') {
      const camera = cameras.find(camera => camera.id === target.id);
      if (!camera || name === camera.name) return;
      if (cameraNameTaken(cameras, camera.id, name)) return 'duplicate-camera' as const;
      const next = { ...state.sequence, cameras: cameras.map(item => item === camera ? { ...item, name } : item) };
      void commitEdit(async () => { await persistSequence(next); });
      return;
    }
    const shot = shots.find(shot => shot.id === target.id);
    if (!shot || name === shot.name) return;
    const next = { ...state.sequence, shots: shots.map(item => item === shot ? { ...item, name } : item) };
    void commitEdit(async () => { await persistSequence(next); });
  }

  function changeAspect(projectAspect: ProjectAspect) {
    if (locked || state.guideDraft || state.projectAspect === projectAspect) return;
    return commitEdit(async () => {
      await window.studio.setProjectAspect({ projectId: project.projectId, expectedRevision: project.revision,
        requestId: crypto.randomUUID(), projectAspect });
    });
  }

  function saveInspector(next: Cinematography, onCommit?: () => void) {
    return save(next, onCommit, true);
  }

  function restore(action: 'undo' | 'redo') {
    if (locked) return;
    void commitEdit(async () => {
      const next = await window.studio.restoreProject(project.projectId, project.revision, action);
      const shots = next?.shots ?? [];
      const restored = range && shotRanges(shots).find(r => r.shot.id === range.shot.id);
      if (restored) setCursor(restored.start + fraction * restored.shot.durationMs);
      setSelectedCameraBody(undefined);
      setFocusShot(restored?.shot.id);
      setSelection(new Set([...selection].filter(id => shots.some(shot => shot.id === id))));
    });
  }

  function addCamera() {
    const viewport = state.editor.current;
    if (project.webScene?.cameraSpace === '2d' || !port || !viewport || locked || state.guideDraft || cameras.length >= maxEditorCameras) return;
    const placement = newCameraPlacement(port.read(), { width: viewport.clientWidth, height: viewport.clientHeight });
    if (!placement) { setFailed(true); return; }

    const id = crypto.randomUUID();
    const name = state.t('camera.numbered', { number: nextCameraNumber(cameras) });
    const aspect = state.outputAspect;
    const next = withCameraColors([...cameras, { id, name, aspect, view: placement.view }]);
    return save({ cameras: next, shots }, () => {
      selectCamera(id);
      setRevealTrack({ id });
      port.apply(placement.editorView);
    });
  }

  function appendShot(id: string) {
    const owner = liveCameras.find(camera => camera.id === id);
    if (locked || !owner || shots.length >= 256) return;
    const durationMs = 3000;
    let startMs = nextShotStart(ranges, id, time, durationMs);
    for (const key of [...(owner.pending ?? [])].sort((a, b) => a.time - b.time)) {
      if (key.time >= startMs && key.time <= startMs + durationMs)
        startMs = nextShotStart(ranges, id, key.time + 1, durationMs);
    }
    const { view, gaze, lookAt, lookAtPart } = owner;
    const follow = owner.follow && { ...owner.follow, origin: targets(owner.follow.id, startMs) ?? owner.follow.origin };
    const newShot: Shot = {
      id: crypto.randomUUID(), cameraId: id, startMs, durationMs, gaze, follow, lookAt, lookAtPart,
      view, motion: 'keyframes', keys: [{ at: 0, view }]
    };
    void save({ cameras, shots: [...positioned, newShot] }, () => {
      seek(startMs, newShot);
      if (layout === 'editor') setLayout('dual');
    });
  }

  function freeShot(item: ShotRange) {
    const camera = cameras.find(c => c.id === item.shot.cameraId)!;
    if (!item.shot.transition && !item.shot.gapFill && !['hold','push'].includes(item.shot.motion)) return item.shot;
    return bakeShot(item,ranges,camera.view,targets,camera.aspect);
  }

  function saveStation(item: ShotRange, at: number, next: CameraView, preview: boolean, onCommit?: () => void) {
    const owner = cameras.find(c => c.id===item.shot.cameraId)!;
    const updated = editStationPose(ranges,item,at,next,owner,targets);
    const byId = new Map(updated.map(s => [s.id,s]));
    const edited = shots.map(s => byId.get(s.id)!);
    const endpoint = at === 0 || at === 1 || isStationHold(item.shot);
    applyGuide({ cameras, shots: edited }, preview,
      onCommit ?? (() => seek(item.start + at * item.shot.durationMs, item.shot.id, endpoint, true)), item.shot);
  }

  function saveFraming(cameraId: string, view: CameraView, onCommit?: () => void) {
    const camera = cameras.find(item => item.id === cameraId);
    if (locked || !camera || state.framingCamera?.id !== cameraId) return;
    const active = range?.shot.cameraId === cameraId ? range : undefined;
    const plan = planFramingKey(state.sequence, ranges, camera, active, time, view, targets, () => crypto.randomUUID());
    if (plan?.kind === 'save') void saveInspector(plan.sequence, onCommit);
    if (plan?.kind === 'gaze-conflict') {
      return { unbind: () => { void saveInspector(plan.unbound, onCommit); } };
    }
  }
  function updateShot(changes: Partial<Shot>, committed?: () => void) {
    if (!shot || locked || shot.sourceLocked) return;
    let edited=shot;
    if(range && !changes.source && !changes.motion && (shot.transition || shot.gapFill || shot.motion==='push' || shot.motion==='hold') &&
      (changes.framingKeys || changes.keys)) edited=freeShot(range);
    void saveInspector({cameras,shots:positioned.map(s=>s.id===shot.id?{...edited,...changes}:s)},committed);
  }

  function deleteShots(id?: string) {
    if (locked) return;
    const ids = id && !selection.has(id) ? new Set([id]) : selection;
    if (ids.size) void save({ cameras, shots: removeClips(ranges, ids) }, () => {
      setFocusShot(undefined); setSelection(new Set());
    });
  }
  function setRate(rate: number, ids: ReadonlySet<string>, inspector = false) {
    if(ranges.some(r=>ids.has(r.shot.id) && r.shot.transition))return;
    const durations = new Map<string,number>();
    for (const { shot } of ranges.filter(r => ids.has(r.shot.id))) {
      const duration = Math.round(shot.durationMs * (shot.rate ?? 1) / rate);
      if (duration < 1 || duration > 600000) { setFailed(true); return; }
      durations.set(shot.id, duration);
    }
    const editable=ranges.map(r=>durations.has(r.shot.id) && !r.shot.groupId ? {...r,shot:freeShot(r)} : r);
    const edited = retime(editable, durations, rate);
    const next = range && edited.find(s => s.id === range.shot.id);
    void save({cameras,shots:edited}, () => {
      if (next && durations.has(next.id)) setCursor(next.startMs! + fraction * next.durationMs);
    }, inspector);
  }

  function changeTiming(item: ShotRange, timing: { start: number; end: number }, inspector = false) {
    const durationMs = timing.end - timing.start;
    const containsPlayhead = time >= item.start && time <= item.end;
    const nextTime = containsPlayhead ? timing.start + (time - item.start) / item.shot.durationMs * durationMs : time;
    if(locked || durationMs<1 || durationMs===item.shot.durationMs && timing.start===item.start)return;
    const value=item.shot;
    const owner = cameras.find(camera => camera.id === value.cameraId);
    let edits: Shot[] | undefined;
    if (value.transition || (inspector && !value.groupId)) {
      const editable = inspector && !value.transition ? ranges.map(r => r === item ? { ...r, shot: freeShot(r) } : r) : ranges;
      edits = retime(editable, new Map([[value.id, durationMs]]), value.transition ? undefined : value.rate ?? 1);
    } else {
      edits = resizeClip(ranges, item, timing.start, timing.end, owner?.pending);
    }
    if (!edits) return;
    void save({ cameras, shots: edits },
      () => { seek(nextTime, containsPlayhead ? item.shot.id : undefined); }, inspector);
  }

  function captureLane(camera: string, lane: KeyLane) {
    if (!port || locked) return;
    const track = ranges.filter(r => r.shot.cameraId === camera);
    const item = (range?.shot.cameraId === camera ? range : shotAt(track, time));
    if (!item || time < item.start || time > item.end) {
      const owner = cameras.find(c => c.id === camera)!;
      const at = Math.round(time);
      if (pendingAt(owner, at, lane)) {
        state.selectPendingKey(camera, at, lane);
        return;
      }
      const result = recordPending(owner, ranges, at, lane, stationLocalView(owner, port.read(), at, targets), crypto.randomUUID());
      void save({cameras:cameras.map(c => c === owner ? result.camera : c), shots:result.shot ? [...positioned,result.shot] : shots},
        () => {
          if (result.shot) seek(time, result.shot, false, lane);
          else state.selectPendingKey(camera, at, lane);
        });
      return;
    }
    if (item.shot.sourceLocked) return;
    const at = (time - item.start) / item.shot.durationMs;
    const owner = cameras.find(c => c.id===camera)!;
    const sampled = sampleRange(item,ranges,owner.view,time,targets,owner.aspect);
    const target = lane==='motion' && item.shot.motion!=='keyframes'
      ? bakeShot(item,ranges,owner.view,targets,owner.aspect) : freeShot(item);
    const view = lane==='motion' ? stationLocalView(target,sampled,time,targets) : port.read();
    const existing = lane === 'framing' ? item.shot.framingKeys ?? [] : target.motion === 'keyframes' ? target.keys : [];
    const current = (lane==='framing' || item.shot===target || !!item.shot.transition) && existing.find(k => !('generated' in k && k.generated) && Math.abs(k.at - at) < 1e-9);
    if (current) {
      seek(time, item.shot.id, false, lane);
      return;
    }
    if (existing.filter(k=>!('generated' in k && k.generated)).length >= 128) return;
    const changes: Partial<Shot> = lane === 'framing'
      ? { framingKeys: [...(item.shot.framingKeys ?? []).filter(k => k.at !== at), { at, distance: view.distance, fov: view.fov }].sort((a, b) => a.at - b.at) }
      : { motion: 'keyframes', keys: [...target.keys.filter(k => k.at !== at), { at, view }].sort((a, b) => a.at - b.at) };
    void save({ cameras, shots: shots.map(s => s.id === target.id ? { ...target, ...changes } : s) }, () => seek(time, target.id, false, lane));
  }

  function moveKey(item: ShotRange, lane: KeyLane, from: number, at: number) {
    const target = item.shot.gapFill || item.shot.transition ? freeShot(item) : item.shot;
    if(locked || at===from)return;
    const keys = lane === 'motion' ? target.keys : target.framingKeys ?? [];
    if (keys.some(k => k.at !== from && Math.abs(k.at - at) < 1e-9)) return;
    const move = <K extends { at: number }>(list: K[]) =>
      list.map(k => k.at === from ? { ...k, at } : k).sort((a, b) => a.at - b.at);
    const change = {...target,...(lane === 'motion' ? { keys: move(target.keys) } : { framingKeys: move(target.framingKeys ?? []) }),parameterKeys:changeParameterTime(target.parameterKeys??[],lane,from,at)};
    const movedPose = lane === 'motion' && target.keys.some(key => key.at === from && !key.generated);
    const updated = movedPose ? refreshBakedKeyframes(change, from, at, { position: true, rotation: true }) : change;
    void save({ cameras, shots: shots.map(s => s.id === target.id ? updated : s) },
      () => seek(item.start + at * target.durationMs, target.id, false, lane));
  }

  const inspectorCamera = shot && shooting ? shooting : selected;
  const inspectorTrack = ranges.filter(r => r.shot.cameraId === inspectorCamera?.id);
  const inspectorPending = inspectorCamera?.pending?.find(k => k.time === time);
  const inspectorView = inspectorCamera && (shot && pose ? pose :
    constrainCamera(pendingView(inspectorCamera,inspectorPending), inspectorCamera, time, targets));
  const inspectorLocked = locked || !!shot?.sourceLocked;
  // The template subject drives its framing recipe. A gaze constraint is a separate pose edit.
  const bindings: CameraBindings | undefined = shot && isTemplateShot(shot) && shot.gaze?.mode !== 'local'
    ? { follow: shot.follow, gaze: shot.gaze } : shot ?? inspectorCamera;

  function detachedNotice(edited: Shot) {
    if (edited.source && !shot?.source) return () => setAutoDetached({ id: edited.id });
  }

  function changeBindings(changes: CameraBindings) {
    if (!inspectorCamera || inspectorLocked) return;
    const editable = range && shot && (isTemplateShot(shot) || shot.transition || shot.gapFill) ? freeShot(range) : shot;
    if ('follow' in changes) {
      if (editable) updateShot(changeFollow(editable, inspectorCamera.view, changes.follow?.id, time, targets), detachedNotice(editable));
      else void saveInspector({shots, cameras:cameras.map(c => c === inspectorCamera
        ? changeFollow(c, c.view, changes.follow?.id, time, targets) : c)});
      return;
    }
    if (changes.gaze?.mode === 'local' && !('lookAt' in changes))
      changes = { ...changes, lookAt: bindings?.lookAt, lookAtPart: bindings?.lookAtPart };
    if (changes.lookAt && changes.lookAt !== bindings?.lookAt) {
      const point = targets.bounds?.(changes.lookAt, time)?.center;
      const local = point && targets.point?.(changes.lookAt, time, [point.x, point.y, point.z], true);
      if (local) changes = { ...changes, gaze: {mode:'local', point:local} };
    }
    if (changes.gaze?.mode === 'world' && bindings?.lookAt) {
      const point = resolvedGaze(bindings, targets, time);
      if (point) changes = { ...changes, gaze: {mode:'world', point} };
    }
    if (editable) updateShot({ ...editable, ...changes }, detachedNotice(editable));
    else void saveInspector({shots,cameras:cameras.map(c=>c===inspectorCamera?{...c,...changes}:c)});
  }
  function inspectorTimes(p: InspectorParameter) {
    return [...(inspectorCamera?.pending ?? []).filter(k=>pendingParameters(k).includes(p)).map(k=>k.time),
      ...inspectorTrack.flatMap(r=>inspectorKeyTimes(r.shot,p).map(at=>r.start+at*r.shot.durationMs))];
  }
  function seekInspector(ms:number,p:InspectorParameter) {
    if (!inspectorCamera) return;
    const r=inspectorTrack.find(r=>inspectorKeyTimes(r.shot,p).some(at=>Math.abs(r.start+at*r.shot.durationMs-ms)<1e-6));
    if (r) seek(ms, r.shot.id, false, inspectorLane(p));
    else state.selectPendingKey(inspectorCamera.id, ms, inspectorLane(p));
  }
  function editInspector(p:InspectorParameter, view:CameraView, toggle=false, positionAxis?:0|1|2) {
    if (!inspectorCamera || inspectorLocked) return;
    const editable = range && shot && (isTemplateShot(shot) || shot.transition || shot.gapFill) ? freeShot(range) : shot;
    const follow = (editable ?? bindings)?.follow;
    const followed=follow && targets(follow.id,time);
    if (follow && followed) view=translateView(view,followed,follow.origin);
    if (shot && range && editable) {
      const present=inspectorKeyTimes(shot,p).some(at=>Math.abs(at-fraction)<1e-9);
      const updated = writeInspectorKey(editable,fraction,p,toggle && present ? undefined : view,positionAxis);
      const positionEdit = p === 'position' || p === 'height';
      updateShot(positionEdit ? refreshBakedKeyframes(updated, fraction, fraction, { position: true }) : updated,
        detachedNotice(editable));
      return;
    }
    const lane=inspectorLane(p);
    const existing=inspectorPending ? pendingParameters(inspectorPending).filter(field=>inspectorLane(field)===lane) : [];
    let next=inspectorCamera;
    let created: Shot | undefined;
    if (toggle && existing.includes(p)) {
      const keep=existing.filter(field=>field!==p);
      next=editPending(next,time,lane,keep.length?view:undefined,keep);
    } else if (toggle) {
      const result=recordPending(next,ranges,Math.round(time),lane,view,crypto.randomUUID(),p);
      next=result.camera;
      created = result.shot;
    } else if (inspectorPending) {
      next=editPending(next,time,lane,view,[...new Set([...existing,p])]);
    } else next={...next,view};
    void saveInspector({shots:created?[...positioned,created]:shots,cameras:cameras.map(c=>c===inspectorCamera?next:c)},()=>{
      if (created) seek(time,created);
    });
  }

  function addInspectorPath(path:NonNullable<Shot['path']>) {
    if (!inspectorCamera || !inspectorView || inspectorLocked || shots.length>=256) return;
    const durationMs=3000;
    let start=nextShotStart(ranges,inspectorCamera.id,time,durationMs);
    for (const key of inspectorCamera.pending ?? [])
      if (key.time>=start && key.time<=start+durationMs) start=nextShotStart(ranges,inspectorCamera.id,key.time+1,durationMs);
    const template:Shot={id:crypto.randomUUID(),cameraId:inspectorCamera.id,startMs:start,durationMs,
      motion:'hold',keys:[],path,view:inspectorView};
    const fractions=path==='straight'?[0,1]:[0,.25,.5,.75,1];
    const keys=fractions.map(at=>({at,view:sampleShot(template,inspectorView,at)}));
    const result = paceCameraShot({...template,keys,motion:'keyframes',follow:bindings?.follow && {...bindings.follow,origin:targets(bindings.follow.id,start)??bindings.follow.origin},
      gaze:bindings?.gaze,lookAt:bindings?.lookAt,lookAtPart:bindings?.lookAtPart});
    void saveInspector({cameras,shots:[...positioned,result]},()=>{seek(start,result);setRevealTrack({id:result.cameraId});});
  }

  return {
    applyGuide, commitEdit, editModel, editSelectedTransform, editBinding, saveLights, save, saveInspector, changeAspect, restore, addCamera, addLight, supportsLights, lightLimitReached, appendShot, freeShot, saveStation, updateShot,
    deleteShots, setRate, changeTiming, captureLane, moveKey,
    inspectorCamera, inspectorTrack, inspectorView, inspectorLocked, bindings, changeBindings,
    inspectorTimes, seekInspector, editInspector, addInspectorPath, saveFraming, renameTimelineItem,
  };
}

export type CameraWorkspaceEdits = ReturnType<typeof cameraWorkspaceEdits>;
