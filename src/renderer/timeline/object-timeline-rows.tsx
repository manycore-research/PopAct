import { WebCanvasKeys } from '../web-scene/web-canvas-keys';
import type { CanvasTimeline } from '../../shared/web-canvas';
import { ObjectKeyRow } from './object-key-rows';
import { TimelineTrackMenu } from './timeline-track-menu';
import { TimelineGap } from './timeline-gap-lane';
import { objectKey } from '../../shared/timeline-clips';
import { TimelineClipGroup } from './timeline-clip-group';
import { actionLanes, independentMovementSegments, sameCharacterClip, type CharacterClipRef } from '../../shared/character-clip-timing';
import { TimelineTime } from './timeline-position';
import { TimelineSpanButton } from './timeline-span-button';
import { clipGaps, newClipSpan, clickTime, type TimelineSpan } from '../../shared/timeline-span';
import { reorderTrack, trackDrag } from './timeline-track-order';
import { Fragment, memo, useContext, useEffect, useState, type ReactNode, type RefObject } from 'react';
import { TimelineClearIcon, TimelineDisclosureIcon, TimelineVisibilityIcon } from './timeline-icons';
import { isSpatialObject, objectGroup, sceneObjects, type DisplayedProject } from '../../shared/project';
import { movementSegments, trajectoryPresets } from '../../shared/character-trajectory';
import { movementTrack } from '../../shared/skeletal-trajectory';
import { objectPose, type ActionClip, type ObjectTrack } from '../../shared/object-animation';
import { editPropKey } from '../../shared/prop-keyframes';
import { trimActionClip } from '../../shared/object-timeline-edit';
import { availableActionStart, writeCharacterSegment, retimeCharacterSegment, retimeMotionKey, segmentAtTime, toggleCharacterKey } from '../../shared/character-motion-edit';
import { selectedCharacterClips, type TrajectorySelection } from '../camera/guides/character-trajectory-guides';
import { CharacterMotionLibrary } from '../inspector/character-action-controls';
import { CharacterMotionRow } from './character-motion-row';
import { handleTimelineDelete, TimelineButton, TimelineTrackAction } from './timeline-item-button';
import { TimelineTrackName } from './timeline-track-name';
import { useLanguage } from '../i18n/language';

export type TimelineObject = ReturnType<typeof sceneObjects>[number];
export interface ObjectTrackActions {
  saveCanvas(timeline: CanvasTimeline): void;
  selectCanvasCamera(time: number): void;
  clearKeySelection(): void;
  reorder(ids: string[]): void;
  clear(id: string): void;
  focus(id: string): void;
  remove(id: string): void;
  setVisible(id: string, visible: boolean): void;
  applyAction(id: string, actionId: string): void;
  selectTrajectory(target?: TrajectorySelection, seekTime?: number): void;
  save(tracks: ObjectTrack[], onCommit?: () => void): void;
}

export function withObjectTrack(tracks: ObjectTrack[], next: ObjectTrack) {
  const others = tracks.filter(track => track.id !== next.id || track.part !== next.part);
  if (next.hidden || next.keys.length || next.clips?.length || next.segments?.length || next.pendingPositionKeys?.length) others.push(next);
  return others;
}

interface Props {
  trajectoryTarget?: TrajectorySelection;
  project: DisplayedProject;
  tracks?: ObjectTrack[];
  scale: number; endMs: number; snapTime(ms: number, showHint?: boolean): number;
  locked: boolean;
  showSelection?: boolean;
  row(label: ReactNode, content?: ReactNode, cls?: string): ReactNode;
  actions: RefObject<ObjectTrackActions>;
}

export function ObjectTimelineRows(props: Props) {
  const time = useContext(TimelineTime);
  const group = useContext(TimelineClipGroup);
  // Locked clips need no edit cursor. Expanded key rows still read the live playhead from TimelineTime.
  const idle = props.locked && props.showSelection === false && !group?.shown.size;
  return <TimelineClipGroup.Provider value={idle ? undefined : group}>
    <ObjectTrackList {...props} time={idle ? 0 : time}/>
  </TimelineClipGroup.Provider>;
}

const ObjectTrackList = memo(function ObjectTrackList({ time, trajectoryTarget, project, tracks = [], scale, endMs,
  snapTime, locked, showSelection = true, row, actions }: Props & { time: number }) {
  const { t } = useLanguage();
  const groupEdit = useContext(TimelineClipGroup);
  const [propsOpen, setPropsOpen] = useState(false);
  const [charactersOpen, setCharactersOpen] = useState(true);
  const [expanded, setExpanded] = useState<string[]>([]);
  const order = new Map(project.cinematography?.objectOrder?.map((id, i) => [id, i]));
  const objects = sceneObjects(project).sort((a, b) =>
    (order.get(a.objectId!) ?? Infinity) - (order.get(b.objectId!) ?? Infinity));
  const roots = new Map(tracks.filter(track => !track.part).map(track => [track.id, track]));
  function groupFor(object: TimelineObject) {
    const id = object.objectId;
    if (!id) return;
    return objectGroup(object, roots.get(id));
  }
  const selectedObject = objects.find(object => object.objectId === trajectoryTarget?.id);
  const selectedGroup = selectedObject && groupFor(selectedObject);
  useEffect(() => {
    if (!trajectoryTarget || !selectedGroup) return;
    if (selectedGroup !== 'props') setCharactersOpen(true);
    else setPropsOpen(true);
  }, [trajectoryTarget, selectedGroup]);

  const actionOwners = project.webScene?.objects ?? (project.modeling?.objects ?? []).filter(model => objectGroup(model) === 'characters');
  const canvas = project.cinematography?.canvas;
  const scene = project.webScene;
  const showCamera = scene?.cameraSpace === '2d' && scene.camera !== 'page' && scene.mode !== 'preview';
  return <>{showCamera && row(<button className="timeline-name" onClick={() => actions.current.selectCanvasCamera(time)}>
    {t('web.canvasCamera')}</button>, <WebCanvasKeys keys={canvas?.camera ?? []} time={time} endMs={scene.durationMs}
    label={t('web.canvasCamera')} scale={scale} locked={locked} snapTime={snapTime}
    select={ms => actions.current.selectCanvasCamera(ms)} write={camera => actions.current.saveCanvas({ ...canvas, camera })}/>)}
    {([project.webScene ? 'actionObjects' : 'characters', 'props'] as const).map(group => {
    const members = objects.filter(object => groupFor(object) === group);
    if (!members.length) return null;
    const isCharacter = group === 'characters';
    const open = group === 'props' ? propsOpen : charactersOpen;
    const setOpen = group === 'props' ? setPropsOpen : setCharactersOpen;
    return <Fragment key={group}>
      {row(<>
        <button className="timeline-name" aria-expanded={open} onClick={() => setOpen(!open)}>
          <TimelineDisclosureIcon expanded={open} />{t(`timeline.${group}`)}
        </button>
        {group !== 'props' && <CharacterMotionLibrary models={actionOwners} selectedId={trajectoryTarget?.id ?? project.selectedObjectId}
          locked={locked} tracks={tracks} apply={(id, actionId) => actions.current.applyAction(id, actionId)} />}
      </>, null, 'timeline-group')}
      {open && members.map(object => {
        const id = object.objectId!;
        const root = roots.get(id);
        const binding = 'transform' in object ? object : undefined;
        const spatialMotion = isSpatialObject(object) && binding?.transform !== false;
        const model = 'parts' in object ? object : undefined;
        const templates = 'actions' in object ? object.actions ?? [] : [];
        const evaluated = root && movementTrack(root, model);
        const segments = evaluated ? movementSegments(evaluated) : [];
        const clips = root?.clips ?? [];
        const separatePaths = independentMovementSegments(segments, clips);
        const lanes = actionLanes(clips);
        const stacked = lanes.length <= 1 && separatePaths.some(path => clips.some(clip =>
          clip.startMs < path.startMs + path.durationMs && path.startMs < clip.startMs + clip.durationMs));
        const active = expanded.includes(id);
        const selected = trajectoryTarget?.id === id ? trajectoryTarget : undefined;
        const rowSelected = showSelection && (!!selected || (!trajectoryTarget && !project.selectedMaterial &&
          (project.selectedObjectIds?.includes(id) ?? (project.selectedObjectId === id))));
        const select = (target: Omit<TrajectorySelection, 'id'>) => actions.current.selectTrajectory({ id, ...target });
        const selection = selectedCharacterClips(selected, [
          ...clips.map(clip => ({ id, clipId: clip.id })), ...separatePaths.map(path => ({ id, segmentId: path.id }))
        ]);
        const clearKeySelection = () => actions.current.clearKeySelection();
        function clipMenu(clip: ActionClip) {
          if (!root || !project.webScene || root.hidden) return [];
          const limit = project.webScene.durationMs;
          const copyAt = availableActionStart(root, {
            id: clip.actionId, channel: clip.webChannel, durationMs: clip.durationMs
          }, time);
          function commit(next: ActionClip) {
            if (!root) return;
            const items = clips.filter(item => item.id !== next.id);
            items.push(next);
            const track = { ...root, clips: items.sort((a, b) => a.startMs - b.startMs) };
            actions.current.save(withObjectTrack(tracks, track), () =>
              select({ clipId: next.id, time: next.startMs, whole: true }));
          }
          const linked = segments.some(segment => segment.id === clip.id);
          return [{
            label: t('animation.duplicateClip'), disabled: copyAt === undefined || copyAt + clip.durationMs > limit,
            run() { if (copyAt !== undefined) commit({ ...clip, id: crypto.randomUUID(), startMs: copyAt }); }
          }, ...(['start', 'end'] as const).map(edge => {
            const trimmed = trimActionClip(clip, time, edge);
            return { label: t(edge === 'start' ? 'animation.trimStart' : 'animation.trimEnd'), disabled: linked || !trimmed,
              run() { if (trimmed) commit(trimmed); } };
          })];
        }
        function clipButton(item: ActionClip | (TimelineSpan & { id: string }), ref: CharacterClipRef, label: string, cls: string, contentFraction = 1) {
          const pressed = showSelection && selection.some(candidate => sameCharacterClip(candidate, ref));
          return <TimelineSpanButton key={item.id} clipKey={objectKey(ref)} keySelected={pressed && selected?.time === time && !selected.whole && !selected.members} contentFraction={contentFraction} showSelection={showSelection} className={'timeline-clip ' + cls} span={item} scale={scale}
            menuItems={binding && 'actionId' in item ? () => clipMenu(item) : undefined}
            tooltip={label} locked={locked} selected={pressed} deleteLabel={t('animation.deleteClip')}
            data-character-clip={ref.clipId} data-character-path={ref.segmentId} data-ref-kind={ref.clipId ? 'clip' : 'segment'}
            data-ref-owner={id} data-ref-id={item.id}
            select={() => actions.current.selectTrajectory({ ...ref, whole: true, time: clickTime(item, time) })}>{label}</TimelineSpanButton>;
        }
        const clipName = (clip: ActionClip) => templates.find(action => action.id === clip.actionId)?.name ?? clip.actionId;
        const previewSegments = groupEdit?.shown.size ? segments.map(segment => {
          const ref = separatePaths.includes(segment) ? { id, segmentId: segment.id } : { id, clipId: segment.id };
          const span = groupEdit.shown.get(objectKey(ref));
          return span ? retimeCharacterSegment(segment, span.startMs, span.durationMs) : segment;
        }) : segments;
        const toggle = (time: number, preferred?: string, removing = false) => {
          if (!spatialMotion) return;
          const pickedClip = clips.find(clip => clip.id === preferred);
          const outgoing = pickedClip && time === pickedClip.startMs + pickedClip.durationMs;
          const target = segments.find(path => path.id === preferred && time >= path.startMs && time <= path.startMs + path.durationMs)
            ?? (outgoing ? segments.filter(path => path.startMs < time).at(-1) : segmentAtTime(segments, time, preferred, clips));
          const standalone = !preferred && root?.pendingPositionKeys?.find(key => key.time === time);
          const pose = standalone || (target && objectPose({ keys: [], segments: [target] }, time)) ||
            (evaluated && objectPose({ ...evaluated, hidden: false }, time));
          const key = { time, position: pose?.position ?? object.position,
            rotation: pose?.rotation ?? (object.rotation ?? [0, 0, 0] as [number, number, number]) };
          const initial = root ?? { id, keys: [] };
          const newId = crypto.randomUUID();
          const edit = isCharacter
            ? toggleCharacterKey(initial, segments, key, newId, preferred, true, !removing)
            : editPropKey(initial, key, { edit: removing ? 'remove' : 'record', preferred, newId });
          if (edit.track === initial) {
            if (!removing && edit.segmentId) select({ segmentId: edit.segmentId, time, channel: 'position' });
            return;
          }
          actions.current.save(withObjectTrack(tracks, edit.track), removing ? clearKeySelection : () => select({ segmentId: edit.segmentId, time, channel: 'position' }));
        };
        const occupied = binding ? segments : [...clips, ...segments];
        const pending = root?.pendingPositionKeys?.map(key => key.time);
        const canvasTrack = binding?.canvas && canvas?.objects?.find(track => track.id === id);
        const canAdd = spatialMotion && !locked && segments.length < 256;
        const limit = project.webScene?.durationMs ?? Infinity;
        const motionSpan = newClipSpan(time, occupied, pending, 3000, limit);
        function insert(span: TimelineSpan) {
          if (!canAdd || !span.durationMs || span.startMs + span.durationMs > limit) return;
          const segmentId = crypto.randomUUID();
          const keys = [span.startMs, span.startMs + span.durationMs].map(time => {
            const pose = evaluated && objectPose({ ...evaluated, hidden: false }, time);
            return { time, position: pose?.position ?? object.position, rotation: pose?.rotation ?? object.rotation ?? [0, 0, 0] as [number, number, number] };
          });
          const next = writeCharacterSegment(root ?? { id, keys: [] }, { ...span, id: segmentId, pathMode: 'linear', keys });
          actions.current.save(withObjectTrack(tracks, next), () => select({ segmentId, whole: true, time: span.startMs }));
        }
        function laneContent(key: string, buttons: ReactNode[]) {
          return lanes.length > 1 && buttons.length
            ? <div className="timeline-action-channel" key={key}>{buttons}</div> : buttons;
        }
        return <Fragment key={id}>
          {row(<>
            <TimelineTrackAction action="focus" disabled={locked} onClick={() => actions.current.focus(id)} />
            <TimelineButton disabled={locked || !spatialMotion} tooltip={t(active ? 'timeline.collapseTrack' : 'timeline.expandTrack')} aria-expanded={active}
              onClick={() => { select({}); setExpanded(old => active ? old.filter(item => item !== id) : [...old, id]); }}>
              <TimelineDisclosureIcon expanded={active} />
            </TimelineButton>
            <TimelineTrackMenu name={object.name} items={[{ label: t('timeline.addMotionClip'), disabled: !canAdd || !motionSpan.durationMs,
              run: () => insert(motionSpan) }, ...templates.map(action => ({
                label: action.name, disabled: locked || clips.length >= 256, run: () => actions.current.applyAction(id, action.id)
              }))]}>
            <button className="timeline-name" aria-haspopup="menu" aria-pressed={rowSelected} data-ref-kind="object" data-ref-id={id}
              {...trackDrag(group, id, locked, source => actions.current.reorder(reorderTrack(objects, source, id, obj => obj.objectId).flatMap(obj => obj.objectId ? [obj.objectId] : [])))}
              onKeyDown={event => handleTimelineDelete(event, locked, () => actions.current.clear(id))} onClick={() => select({})}>
                <TimelineTrackName name={object.name} />
              </button>
            </TimelineTrackMenu>
            <TimelineButton className="timeline-row-action" aria-pressed={!root?.hidden}
              tooltip={t(root?.hidden ? 'timeline.enableAnimation' : 'timeline.disableAnimation')} disabled={locked}
              onClick={() => actions.current.save(withObjectTrack(tracks, { keys: [], ...root, id, hidden: !root?.hidden }))}>
              <TimelineVisibilityIcon hidden={root?.hidden} />
            </TimelineButton>
            <TimelineButton className="timeline-row-action" tooltip={t('timeline.clearTrack')} disabled={locked}
              onClick={() => actions.current.clear(id)}><TimelineClearIcon /></TimelineButton>
            {binding
              ? <TimelineTrackAction action={binding.visible ? 'hide' : 'show'} disabled={locked}
                  onClick={() => actions.current.setVisible(id, !binding.visible)} />
              : <TimelineTrackAction action="delete" disabled={locked} onClick={() => actions.current.remove(id)} />}
          </>, <div className="timeline-drop-lane" data-channels={lanes.length > 1 || undefined}>
            {canvasTrack && <WebCanvasKeys keys={canvasTrack.keys} time={time} endMs={scene!.durationMs}
              label={object.name} owner={id} scale={scale} locked={locked || !!root?.hidden} snapTime={snapTime}
              select={ms => actions.current.selectTrajectory({ id, time: ms }, ms)}
              write={keys => actions.current.saveCanvas({ ...canvas, objects: canvas?.objects?.map(track =>
                track === canvasTrack ? { ...track, keys } : track) })}/>}
            {lanes.map(lane => laneContent('action:' + (lane[0].webChannel ?? ''), lane.map(clip =>
              clipButton(clip, { id, clipId: clip.id }, clipName(clip), 'character-action-clip'))))}
            {laneContent('motion', separatePaths.map(path => clipButton(path, { id, segmentId: path.id },
              t(path.preset ? trajectoryPresets[path.preset] : 'timeline.freeEdit'), 'character-action-clip character-movement-clip')))}
            {canAdd && clipGaps(occupied, pending).filter(span => span.startMs + span.durationMs <= limit).map(span => <TimelineGap key={span.startMs} start={span.startMs}
              end={span.startMs + span.durationMs} scale={scale} fill={() => insert(span)}/>)}
          </div>, 'timeline-camera' + (root?.hidden ? ' muted' : '') + (rowSelected ? ' selected' : '') + (stacked ? ' character-stacked-clips' : ''))}
          {active && spatialMotion && <CharacterMotionRow muted={root?.hidden} recordPose={!isCharacter} highlighted={segmentId => {
            const ref = separatePaths.some(s => s.id === segmentId) ? { id, segmentId } : { id, clipId: segmentId };
            return showSelection && (groupEdit?.selection.has(objectKey(ref)) ?? selection.some(candidate => sameCharacterClip(candidate, ref)));
          }} owner={id} endMs={endMs} snapTime={snapTime} move={(marker, ms) => {
            if (!root) return;
            const next = retimeMotionKey(root, segments, marker, ms);
            if (next !== root) actions.current.save(withObjectTrack(tracks, next), () => select({
              time: ms, segmentId: marker.segmentId, channel: marker.position ? 'position' : 'rotation'
            }));
          }} row={row} scale={scale} locked={locked}
            selected={showSelection && !selected?.part ? selected : undefined} segments={segments} previewSegments={previewSegments} clips={isCharacter ? clips : []} pending={root?.pendingPositionKeys} toggle={toggle}
            select={marker => select({ time: marker.time, segmentId: marker.segmentId, channel: marker.position ? 'position' : 'rotation' })}/>}
          {active && model && root && isCharacter && clips.length > 0 && <ObjectKeyRow track={root} model={model}
            selected={showSelection ? selected : undefined} {...{ endMs, scale, locked, snapTime, row, select, showSelection, clearKeySelection }}
            save={(next, done) => actions.current.save(withObjectTrack(tracks, next), done)}>
            {clips.map(clip => {
              const source = model.actions?.find(action => action.id === clip.actionId);
              const span = (clip.sourceWindow?.end ?? 1) - (clip.sourceWindow?.start ?? 0);
              const duration = source ? Math.min(clip.durationMs, source.durationMs * span / (clip.playbackRate ?? 1)) : clip.durationMs;
              return clipButton(clip, { id, clipId: clip.id }, clipName(clip), 'character-animation-content', duration / clip.durationMs);
            })}
          </ObjectKeyRow>}
          {active && model && tracks.filter(track => track.id === id && track.part && model.parts.some(p => p.key === track.part)).map(track =>
            <ObjectKeyRow key={track.part} root={root} track={track} model={model} muted={root?.hidden} selected={showSelection ? selected : undefined}
              {...{ endMs, scale, locked, snapTime, row, select, showSelection, clearKeySelection }} save={(next, done) =>
                actions.current.save(tracks.map(item => item === track ? next : item), done)}/>)}
        </Fragment>;
      })}
    </Fragment>;
  })}</>;
});
