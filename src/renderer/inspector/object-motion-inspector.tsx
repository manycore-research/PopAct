import { formatTimelineTime } from '../../shared/timeline-time';
import { useEffect, useState } from 'react';
import { newClipSpan } from '../../shared/timeline-span';
import { movementTrack } from '../../shared/skeletal-trajectory';
import { characterTrajectory, horizontalFacing, movementSegments, trajectoryPresets } from '../../shared/character-trajectory';
import { segmentAtTime, writeCharacterSegment } from '../../shared/character-motion-edit';
import { objectFrames, objectPose, setObjectKey, type MovementSegment, type ObjectPose, type ObjectTrack } from '../../shared/object-animation';
import { editPropKey, propChannelKeys, propSegmentAt, type PropChannel } from '../../shared/prop-keyframes';
import type { SpatialObject, Vector3 } from '../../shared/project';
import { type ObjectTrackActions, withObjectTrack } from '../timeline/object-timeline-rows';
import type { TrajectorySelection } from '../camera/guides/character-trajectory-guides';
import { NumberField } from './camera-inspector-fields';
import { Button } from '../components/ui/button';
import { Switch } from '../components/ui/switch';
import { useLanguage } from '../i18n/language';
import { ObjectTransformInspector, viewportAxes } from './object-transform-inspector';
import type { CameraWorkspaceEdits } from '../camera/camera-workspace-edits';
import { InspectorSelectField } from './inspector-select-field';
import { InspectorDisabledHint } from './inspector-disabled-hint';
import { InspectorKeyActions, InspectorKeyedField, MotionPathHeading } from './inspector-motion-controls';

type Path = keyof typeof trajectoryPresets;

export interface ObjectInspectorProps {
  object: SpatialObject; tracks: ObjectTrack[]; target?: TrajectorySelection; time: number; locked: boolean;
  save: ObjectTrackActions['save']; select: ObjectTrackActions['selectTrajectory']; seek(time: number): void;
}

export function PropInspector({ object, tracks, target, time, locked, save, select, seek, edit, transformLocked, timelineEnd, children }: ObjectInspectorProps & {
  edit: CameraWorkspaceEdits['editSelectedTransform']; transformLocked: boolean;
  timelineEnd?: number; children?: import('react').ReactNode;
}) {
  const { t } = useLanguage();
  const [part, setPart] = useState('');
  useEffect(() => {
    if (target?.segmentId || target?.clipId || target?.time !== undefined) setPart(target.part ?? '');
  }, [target]);
  const id = object.objectId!;
  const model = 'parts' in object ? object : undefined;
  const root = tracks.find(track => track.id === id && !track.part);
  const node = model?.parts.find(node => node.key === part);
  const joint = node && tracks.find(track => track.id === id && track.part === node.key);
  const evaluated = root && movementTrack(root, model);
  const segments = evaluated ? movementSegments(evaluated) : [];
  const at = Math.round(time);
  const segment = segments.find(item => item.id === target?.segmentId) ?? segmentAtTime(segments, at, target?.clipId);
  const current = propSegmentAt(segments, at, target?.segmentId);
  const pending = root?.pendingPositionKeys?.find(key => key.time === at);
  const base: ObjectPose = { position: object.position, rotation: object.rotation ?? [0, 0, 0] };
  const pose: ObjectPose = node ? (joint && objectPose(joint, at)) ??
    (root && model && objectFrames([root], at, [model]).find(frame => frame.part === node.key)) ??
    { position: node.offset ?? [0, 0, 0], rotation: node.rotation ?? [0, 0, 0] } :
    pending ?? (current && objectPose({ keys: [], segments: [current] }, at)) ?? (evaluated && objectPose(evaluated, at)) ?? base;
  const activeTrack = node ? joint : root;
  const write = (track: ObjectTrack, done?: () => void) => save(withObjectTrack(tracks, track), done);
  const saveSegment = (item: MovementSegment) => write(writeCharacterSegment(root ?? { id, keys: [] }, item));
  function savePoseKey(field: PropChannel, mode: 'record' | 'write' | 'remove', nextPose = pose) {
    if (node) {
      save(setObjectKey(tracks, id, node.key, at, mode === 'remove' ? undefined : nextPose),
        () => select({ id, part: node.key, time: at, channel: field }));
      return;
    }
    const initial = root ?? { id, keys: [] };
    const result = editPropKey(initial, { ...nextPose, time: at }, {
      edit: mode, channel: field, preferred: current?.id, newId: current ? undefined : crypto.randomUUID()
    });
    if (result.track !== initial) write(result.track, () => select({ id, segmentId: result.segmentId, time: at, channel: field }));
  }
  const activeClip = root?.clips?.find(item => at >= item.startMs && at < item.startMs + item.durationMs);
  const pathSpan = newClipSpan(activeClip?.startMs ?? at, segments, root?.pendingPositionKeys?.map(k => k.time),
    activeClip?.durationMs, timelineEnd);
  function addPath(shape: Path) {
    const { startMs, durationMs } = pathSpan;
    if (!durationMs) return;
    const opening = (evaluated && objectPose(evaluated, startMs)) ?? base;
    if (!horizontalFacing(opening.rotation)) return;
    const path = characterTrajectory(id, opening, shape, startMs, durationMs);
    const item = { id: crypto.randomUUID(), preset: shape, startMs, durationMs, keys: path.keys, pathMode: path.pathMode };
    write(writeCharacterSegment(root ?? { id, keys: [] }, item), () => select({ id, segmentId: item.id, time: startMs }));
  }
  function updateAxis(field: PropChannel, axis: number, value: number) {
    const vector: Vector3 = [...pose[field]];
    vector[axis] = value;
    if (node || segments.length || root?.pendingPositionKeys?.length) {
      savePoseKey(field, 'write', { ...pose, [field]: vector });
    } else if (!transformLocked) edit({ objectId: id, [field]: vector });
  }
  const sourceClip = root?.clips?.find(clip => clip.id === segment?.id);
  const rotationModeLabel = t('camera.rotateByAxis');
  const poseFields = (['position', 'rotation'] as const).map(field => {
    const rotation = field === 'rotation';
    const label = t(rotation ? 'viewport.rotate' : 'camera.position');
    const segmentKeys = segments.flatMap(segment => propChannelKeys(segment, field)
      .map(key => ({ time: key.time, segmentId: segment.id })));
    const points = node ? (joint?.keys ?? []).map(key => ({ time: key.time, segmentId: undefined }))
      : [...segmentKeys, ...(root?.pendingPositionKeys ?? []).map(key => ({ time: key.time, segmentId: undefined }))];
    const keyed = node ? points.some(point => point.time === at)
      : !!pending || !!current && propChannelKeys(current, field).some(key => key.time === at);
    const followsPath = !node && rotation && !!current?.facePath;
    const muted = !!root?.hidden || !!activeTrack?.hidden;
    const animation = !!node || !!segments.length || !!root?.pendingPositionKeys?.length;
    const disabled = (animation ? locked : transformLocked) || (animation && muted) || followsPath;
    const disabledReason = muted ? 'inspector.enableTrack' : followsPath ? 'character.followRotation' : undefined;
    return <InspectorKeyedField key={field} label={label}
      keyActions={<InspectorKeyActions label={label} times={points.map(point => point.time)} time={at} keyed={keyed}
        locked={locked || muted} toggleDisabled={followsPath || (!keyed && (node ? joint?.keys.length ?? 0
          : current ? propChannelKeys(current, field).length : 0) >= 2048)}
        toggle={() => savePoseKey(field, keyed ? 'remove' : 'record')}
        seek={time => {
          const matches = points.filter(point => point.time === time);
          const point = matches.find(point => point.segmentId === current?.id) ?? matches.at(-1);
          select({ id, part: node?.key, segmentId: point?.segmentId, time, channel: field });
        }} />}>
      <div className="camera-vector">
        {viewportAxes.map(({ label: axisName, axis, sign }) =>
          <NumberField key={axis} label={label + ' ' + axisName} axis={axisName} prefix={axisName} unit={rotation ? '°' : 'm'}
            value={pose[field][axis] * sign} min={-10000} max={10000} precision={4} compact disabled={disabled}
            disabledReason={disabledReason} change={value => updateAxis(field, axis, value * sign)} />)}
      </div>
    </InspectorKeyedField>;
  });
  const pathLimitReached = segments.length >= 256 || !pathSpan.durationMs;
  const motionFields = <>
    <MotionPathHeading canAdd locked={locked || !!root?.hidden || pathLimitReached} addPath={addPath}
      disabledReason={root?.hidden ? 'inspector.enableTrack' : pathLimitReached ? 'inspector.pathLimit' : 'inspector.readOnly'} />
    {poseFields}
    {segment && root && <>
      <InspectorDisabledHint disabled={locked}><label className="camera-field-heading">
        {t('animation.faceTravelDirection')}
        <Switch checked={!!segment.facePath} disabled={locked} onCheckedChange={facePath => saveSegment({ ...segment, facePath })} />
      </label></InspectorDisabledHint>
      {!segment.facePath && <InspectorDisabledHint disabled={locked}><label className="camera-field-heading">
        {rotationModeLabel}
        <Switch checked={segment.rotationMode === 'euler'} disabled={locked}
          onCheckedChange={checked => saveSegment({ ...segment, rotationMode: checked ? 'euler' : 'quaternion' })} />
      </label></InspectorDisabledHint>}
      {model && sourceClip && root.segments?.some(item => item.id === segment.id) && <Button type="button" variant="secondary" size="sm"
        className="justify-self-start" disabled={locked} onClick={() =>
        write({ ...root, segments: root.segments?.filter(item => item.id !== segment.id),
          clips: root.clips?.map(clip => clip === sourceClip ? { ...clip, extractMovement: true } : clip) })}>
        {t('animation.restoreTrajectory')}
      </Button>}
    </>}
    {model && <InspectorSelectField label={t('camera.targetPart')} value={part} onChange={setPart}
      options={[{ value: '', label: object.name }, ...model.parts.map(node => ({ value: node.key, label: node.key }))]} />}
    {node && <>
      {!!joint?.keys.length && <InspectorDisabledHint disabled={locked}><label className="camera-field-heading">
        {rotationModeLabel}
        <Switch checked={joint.rotationMode === 'euler'} disabled={locked}
          onCheckedChange={checked => write({ ...joint, rotationMode: checked ? 'euler' : 'quaternion' })} />
      </label></InspectorDisabledHint>}
      {!!joint?.keys.length && <>
        <InspectorSelectField layout="control" label={t('timeline.goToKeyframe')}
          value={joint.keys.some(key => key.time === at) ? String(at) : ''}
          options={[
            { value: '', label: t('timeline.goToKeyframe'), disabled: true },
            ...joint.keys.map(key => ({ value: String(key.time), label: formatTimelineTime(key.time) }))
          ]}
          onChange={value => { if (value !== '') seek(Number(value)); }} />
      </>}
    </>}
  </>;
  return <ObjectTransformInspector object={object} locked={transformLocked} edit={edit} motionFields={motionFields}>{children}</ObjectTransformInspector>;
}
