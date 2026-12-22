import { ChevronLeft, ChevronRight, Diamond } from 'lucide-react';
import { useEffect, useLayoutEffect, useState } from 'react';
import type { ModelObject } from '../shared/modeling';
import { characterTrajectory, horizontalFacing, movementSegments, pathMidpoint, reanchorTrajectory, trajectoryLine, trajectoryPresets } from '../shared/character-trajectory';
import { characterMotionMarkers, characterPanelTarget, characterRotationKeys, clearCharacterTrajectory, moveCharacterPath, toggleCharacterKey, writeCharacterSegment } from '../shared/character-motion-edit';
import { objectPose, type MovementSegment, type ObjectPose } from '../shared/object-animation';
import type { Vector3 } from '../shared/project';
import { movementTrack } from '../shared/skeletal-trajectory';
import { Button } from './components/ui/button';
import { TabsList, TabsPanel, TabsRoot, TabsTrigger } from './components/ui/tabs';
import { NumberField } from './camera-inspector-fields';
import { InspectorSelectField } from './inspector-select-field';
import { InspectorDisabledHint } from './inspector-disabled-hint';
import type { Message } from './i18n/locale';
import { useLanguage } from './language';
import { CharacterBinding, CharacterVector, StaticPoses, type CharacterEdit } from './character-properties';
import { CharacterClipTiming } from './character-action-controls';
import type { PreviewCharacter } from './character-preview';
import type { ObjectInspectorProps } from './object-motion-inspector';
import { withObjectTrack } from './object-timeline-rows';

type Props = ObjectInspectorProps & { model: ModelObject; models: ModelObject[]; edit: CharacterEdit; preview: PreviewCharacter; revision: number; canLocate: boolean; previewRest(id?: string): void };
type Path = keyof typeof trajectoryPresets;

function CharacterMovement({ model, edit, ...props }: Props) {
  const { tracks, target, time, locked, save, select } = props;
  const { t } = useLanguage();
  const id = model.objectId;
  const root = tracks.find(track => track.id === id && !track.part) ?? { id, keys: [] };
  const evaluated = movementTrack(root, model);
  const segments = movementSegments(evaluated);
  const at = Math.round(time);
  const { segment, clip, point, selectedPending, kind, outside, span } = characterPanelTarget(root, segments, at, target);
  const current = outside ? undefined : segment;
  const extracted = !!segment && !!root.clips?.some(c => c.id === segment.id) && !root.segments?.some(s => s.id === segment.id);
  const pending = root.pendingPositionKeys?.find(k => k.time === at);
  const sampled = objectPose(evaluated, at) ?? model;
  const pose = pending ?? (current && objectPose({ keys: [], segments: [current] }, at)) ?? sampled;
  const clipPosition = kind === 'clip' && segment
    ? pathMidpoint(trajectoryLine(segment)) ?? segment.heldPose?.position : undefined;
  const position = selectedPending?.position ?? point?.position ?? clipPosition ?? sampled.position;
  const inactive = locked || !!root.hidden || outside;
  const inactiveReason: Message | undefined = root.hidden ? 'inspector.enableTrack' : outside ? 'character.outsideClip' : undefined;
  const markers = characterMotionMarkers(segment ? [segment] : [], root.pendingPositionKeys, [...segments, ...(root.clips ?? [])], !!target?.channel);
  const write = (next: typeof root, done?: () => void) => save(withObjectTrack(tracks, next), done);
  const update = (s: MovementSegment) => write(writeCharacterSegment(root, s));
  const conflictingPath = clip && !segment && segments.some(path =>
    path.startMs < clip.startMs + clip.durationMs && clip.startMs < path.startMs + path.durationMs);
  const setShape = (shape: Path) => {
    // An action can overlap an independent path. Only use the free interval containing the playhead.
    const previousEnd = segments.filter(s => s.startMs < at).at(-1);
    const startMs = segment?.startMs ?? (clip ? Math.max(clip.startMs, previousEnd ? previousEnd.startMs + previousEnd.durationMs : 0) : at);
    const stop = Math.min(clip ? clip.startMs + clip.durationMs : startMs + 3000,
      segments.find(s => s.startMs > startMs)?.startMs ?? Infinity,
      ((root.pendingPositionKeys ?? []).find(k => k.time > startMs)?.time ?? Infinity) - 1);
    const durationMs = segment?.durationMs ?? stop - startMs;
    if (!durationMs || durationMs < 0) return;
    const opening = (segment && objectPose({ keys: [], segments: [segment] }, startMs)) ?? pose;
    if (!horizontalFacing(opening.rotation)) return;
    const path = characterTrajectory(id, opening, shape, startMs, durationMs);
    const next = { ...segment, id: segment?.id ?? (clip && !segments.some(s => s.id === clip.id) ? clip.id : crypto.randomUUID()), startMs, durationMs,
      keys: path.keys, pathMode: path.pathMode, preset: shape };
    const nextRoot = writeCharacterSegment(root, next);
    write({ ...nextRoot, pendingPositionKeys: root.pendingPositionKeys?.filter(k => k.time !== startMs) },
      () => select({ id, segmentId: next.id, whole: true, time: startMs }));
  };
  const toggleKey = (field: keyof ObjectPose) => {
    if (!current) {
      if (inactive || conflictingPath) return;
      if (field === 'rotation') {
        if (!clip || !span || segments.length >= 256) return;
        const next = writeCharacterSegment(root, { id: clip.id, startMs: clip.startMs, durationMs: clip.durationMs,
          keys: [{ time: clip.startMs, position: pose.position, rotation: pose.rotation }],
          rotationKeys: [{ time: at, rotation: pose.rotation }] });
        write(next, () => select({ id, segmentId: clip.id, time: at, channel: 'rotation' }));
        return;
      }
      const result = toggleCharacterKey(root, segments, { time: at, position: pose.position, rotation: pose.rotation }, crypto.randomUUID());
      write(result.track, () => select({ id, segmentId: result.segmentId, time: at }));
      return;
    }
    if (field === 'position') {
      const keys = current.keys.some(k => k.time === at) ? current.keys.filter(k => k.time !== at)
        : [...current.keys, { time: at, position: pose.position, rotation: pose.rotation }].sort((a,b) => a.time - b.time);
      const rotations = rotationKeys();
      const removing = keys.length < current.keys.length;
      const next = writeCharacterSegment(root, { ...current, keys, rotationKeys: rotations.length ? rotations : current.rotationKeys });
      write(next, () => select(removing ? (keys.length ? { id, segmentId: current.id, whole: true } : { id })
        : { id, segmentId: current.id, time: at }));
    } else {
      const rotations = rotationKeys();
      const next = rotations.some(k => k.time === at) ? rotations.filter(k => k.time !== at)
        : [...rotations, { time: at, rotation: pose.rotation }].sort((a,b) => a.time - b.time);
      write(writeCharacterSegment(root, { ...current, rotationKeys: next, keys: current.keys.map(k => ({ ...k, rotation: pose.rotation })) }),
        () => select(next.length > rotations.length ? { id, segmentId: current.id, time: at, channel: 'rotation' }
          : { id, segmentId: current.id, whole: true }));
    }
  };
  function rotationKeys() {
    return current ? characterRotationKeys(current) : [];
  }
  const change = (field: keyof ObjectPose, axis: number, n: number | undefined, preview = false) => {
    if (n === undefined) { props.preview(); return; }
    if (inactive) return;
    const vector: Vector3 = [...(field === 'position' ? position : pose.rotation)];
    vector[axis] = n;
    let next = root;
    if (field === 'rotation') {
      if (!current || current.facePath || !rotationKeys().some(k => k.time === at)) return;
      next = writeCharacterSegment(root, { ...current, rotationKeys: rotationKeys().map(k =>
        k.time === at ? { ...k, rotation: vector } : k) });
    } else if (selectedPending) {
      next = { ...root, pendingPositionKeys: root.pendingPositionKeys?.map(k => k === selectedPending ? { ...k, position: vector } : k) };
    } else if (kind === 'point' || (kind === 'clip' && current)) {
      if (!current || (kind === 'point' && !point)) return;
      next = moveCharacterPath(root, current, axis, n - position[axis], point?.time);
    } else if (kind === 'clip') {
      if (!clip || segments.some(s => s.startMs < clip.startMs + clip.durationMs && clip.startMs < s.startMs + s.durationMs)) return;
      next = writeCharacterSegment(root, { id: clip.id, startMs: clip.startMs, durationMs: clip.durationMs,
        keys: [{ time: clip.startMs, position: vector, rotation: pose.rotation }] });
    } else {
      const moved: Vector3 = [...model.position];
      moved[axis] += n - position[axis];
      if (preview) {
        const transformed = { ...model, position: moved };
        props.preview({ id, model: transformed, tracks: withObjectTrack(tracks, reanchorTrajectory(root, model, transformed)) });
      } else edit({ objectId: id, position: moved });
      return;
    }
    if (preview) props.preview({ id, tracks: withObjectTrack(tracks, next),
      pose: selectedPending ? { position: vector, rotation: selectedPending.rotation } : undefined });
    else write(next);
  };
  const hasPath = !!segment?.keys.length;
  const pathLabel = t(hasPath ? 'character.changePath' : 'camera.addMotionPath');
  const fields = (['position', 'rotation'] as const).map(field => {
    const times = markers.filter(m => m[field]);
    const has = times.some(m => m.time === at && m.segmentId === current?.id);
    const previous = times.filter(m => m.time < at).at(-1), next = times.find(m => m.time > at);
    const toggleDisabled = field === 'rotation' ? (!current && (!clip || segments.length >= 256)) || current?.facePath : current?.keys.length === 1 && has && rotationKeys().length > 0;
    const follows = field === 'rotation' && !!current?.facePath;
    const hint = field === 'position' ? t(kind === 'object' ? 'character.moveObject' : kind === 'clip' ? 'character.moveClip' : 'character.movePoint')
      : follows ? t('character.followRotation') : !has ? t('character.rotationNeedsKey') : undefined;
    const missingPoint = kind === 'point' && !point && !selectedPending;
    const editReason = inactiveReason ?? (field === 'position'
      ? conflictingPath ? 'inspector.pathOverlap' : missingPoint ? 'inspector.selectKeyframe' : undefined
      : follows ? 'character.followRotation' : !current || !has ? 'character.rotationNeedsKey' : undefined);
    return <CharacterVector key={field + (field === 'position' && (point || selectedPending) ? 'point' : at)} field={field}
      value={field === 'position' ? position : pose.rotation} hint={hint}
      disabled={locked || !!editReason} disabledReason={editReason}
      focus={field === 'position' && (point || selectedPending) ? () => {
        const key = point ?? selectedPending!;
        if (at !== key.time && !outside) props.seek(key.time);
      } : undefined}
      preview={(axis, n) => change(field, axis, n, true)}
      change={(axis, n) => change(field, axis, n)}
      keys={<div className="character-key-actions">
        <Button size="icon-xs" variant="ghost" aria-label={t('timeline.previousKeyframe')} disabled={inactive || follows || !previous}
          onClick={() => previous && select({ id, segmentId: previous.segmentId, time: previous.time, channel: field })}><ChevronLeft/></Button>
        <Button size="icon-xs" variant="ghost" aria-pressed={has} disabled={inactive || !!toggleDisabled || !!conflictingPath || (!!selectedPending && selectedPending.time !== at)}
          aria-label={t(has ? 'timeline.removeKeyframe' : 'camera.recordKeyframe')}
          onClick={() => toggleKey(field)}><Diamond/></Button>
        <Button size="icon-xs" variant="ghost" aria-label={t('timeline.nextKeyframe')} disabled={inactive || follows || !next}
          onClick={() => next && select({ id, segmentId: next.segmentId, time: next.time, channel: field })}><ChevronRight/></Button>
      </div>}/>;
  });
  const pathReason = inactiveReason ?? (conflictingPath ? 'inspector.pathOverlap'
    : !segment && segments.length >= 256 ? 'inspector.pathLimit'
    : !horizontalFacing(segment?.keys[0]?.rotation ?? pose.rotation) ? 'inspector.pathOrientation' : undefined);
  const facingReason = inactiveReason ?? (!segment || (!segment.facePath && segment.keys.length < 2) ? 'inspector.pathNeedsKeys' : undefined);
  return <>
    <section className="camera-property-group">
      <div className="camera-field-heading">
        <h4>{t('timeline.motionPath')}</h4>
        {segment && hasPath && <Button variant="ghost" size="xs" disabled={locked || !!root.hidden} onClick={() => {
          write(clearCharacterTrajectory(root, segment, at), () => select(clip
            ? { id, clipId: clip.id, whole: true } : { id, segmentId: segment.id, whole: true }));
        }}>{t('animation.clearTrajectory')}</Button>}
      </div>
      <InspectorSelectField<Path | ''> layout="control" label={pathLabel} value=""
        disabled={locked || !!pathReason} disabledReason={pathReason}
        options={[
          { value: '', label: pathLabel, disabled: true },
          ...(Object.keys(trajectoryPresets) as Path[]).map(shape => ({ value: shape, label: t(trajectoryPresets[shape]) }))
        ]}
        onChange={shape => { if (shape) setShape(shape); }} />
      {outside && span && <div className="grid gap-1"><small>{t('character.outsideClip')}</small>
        <Button variant="secondary" size="xs" disabled={!props.canLocate} onClick={() => select({ id, clipId: clip?.id, segmentId: clip ? undefined : segment?.id, whole: true, time: span.startMs, members: target?.members })}>{t('character.locateClip')}</Button></div>}
      {segment?.preset && <span>{t(trajectoryPresets[segment.preset])}</span>}
      {extracted && segment && <Button variant="secondary" size="xs" disabled={inactive} onClick={() => update(segment)}>
        {t('timeline.detachTemplate')}</Button>}
      {clip && !extracted && (clip.extractMovement === false || root.segments?.some(s => s.id === clip.id)) &&
        model.actions?.find(a => a.id === clip.actionId)?.channels.some(c => /^(?:mixamorig[:_]?)?hips$/i.test(c.part)) &&
        <Button variant="secondary" size="xs" disabled={inactive} onClick={() => write({ ...root,
          segments: root.segments?.filter(s => s.id !== clip.id), clips: root.clips?.map(c => c === clip ? { ...c, extractMovement: true } : c) })}>
          {t('animation.restoreTrajectory')}</Button>}
      {!extracted && fields}
      <InspectorDisabledHint disabled={locked || !!facingReason} reason={facingReason}><label className="camera-field-heading">{t('animation.faceTravelDirection')}
        <input type="checkbox" role="switch" checked={!!segment?.facePath}
          disabled={locked || !!facingReason}
          onChange={e => segment && update({ ...segment, facePath: e.target.checked })}/></label></InspectorDisabledHint>
    </section>
    <CharacterClipTiming key={JSON.stringify([segment?.id, clip?.id, locked ? null : at])} model={model} models={props.models} root={root} segments={segments} segment={segment} clip={clip}
      tracks={tracks} locked={locked || !!root.hidden} save={save} members={target?.members} time={at} preview={props.preview}
      finish={(cursor, nextTracks) => {
        if (!segment || !target?.segmentId || target.time === undefined || target.whole) { props.seek(cursor); return; }
        const changedRoot = nextTracks.find(track => track.id === id && !track.part);
        const changed = changedRoot && movementSegments(movementTrack(changedRoot, model)).find(s => s.id === segment.id);
        const before = target.channel === 'rotation' ? rotationKeys() : segment.keys;
        const after = target.channel === 'rotation' ? changed?.rotationKeys ?? changed?.keys : changed?.keys;
        const key = after?.[before.findIndex(k => k.time === target.time)];
        select({ ...target, time: key?.time, whole: !key }, cursor);
      }}/>
    <CharacterScale key={locked ? 'locked' : props.time} model={model} edit={edit} locked={locked} preview={props.preview}/>
  </>;
}

function CharacterScale({ model, locked, edit, preview }: Pick<Props, 'model' | 'locked' | 'edit' | 'preview'>) {
  const { t } = useLanguage();
  const scale = model.scale ?? [1, 1, 1];
  const value = Math.max(...scale);
  const [draft, setDraft] = useState<number>();
  const [numericDraft, setNumericDraft] = useState<number>();
  const scaled = (n: number) => scale.map(s => s * n / value) as Vector3;
  const show = (n?: number) => preview(n === undefined ? undefined : { id: model.objectId, model: { ...model, scale: scaled(n) } });
  const change = (n: number) => edit({ objectId: model.objectId, scale: scaled(n) });
  const cancel = () => { setDraft(undefined); preview(); };
  const commit = () => {
    if (!locked && draft !== undefined && draft !== value) change(draft);
    cancel();
  };
  return <section className="camera-property-group"><h4>{t('character.size')}</h4><div className="camera-slider">
    <InspectorDisabledHint disabled={locked}><div><input type="range" min={Math.min(.01, value)} max={Math.max(10, value)} step=".01" aria-label={t('scene.scale')}
      value={draft ?? numericDraft ?? value} disabled={locked} onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
      onChange={e => { setDraft(e.target.valueAsNumber); show(e.target.valueAsNumber); }}
      onPointerUp={commit} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } }}
      onKeyUp={e => { if (e.key !== 'Escape') commit(); }} onBlur={commit} onPointerCancel={cancel}/></div></InspectorDisabledHint>
    <NumberField label={t('scene.scale')} value={draft ?? value} min={.0001} max={10000} precision={4} compact disabled={locked}
      preview={n => { setNumericDraft(n); show(n); }} change={change}/>
  </div></section>;
}

export function CharacterInspector(props: Props) {
  const { model, edit, locked, preview, previewRest, target } = props;
  const { t } = useLanguage();
  const [tab, setTab] = useState('motion');
  useEffect(() => {
    if (target?.segmentId || target?.clipId || target?.time !== undefined) setTab('motion');
  }, [target]);
  useEffect(() => {
    previewRest(tab === 'poses' ? model.objectId : undefined);
    return () => previewRest(undefined);
  }, [tab, model.objectId, previewRest]);
  const scope = JSON.stringify([model.objectId, props.revision, target, tab, locked]);
  useLayoutEffect(() => () => preview(), [scope, preview]);
  return <aside className="camera-inspector character-inspector" aria-label={model.name}>
    <header>{model.characterBinding?.name ?? model.name}
      {!model.characterBinding && <small>{t('character.unbound')}</small>}</header>
    <CharacterBinding model={model} edit={edit} locked={locked}/>
    <TabsRoot value={tab} onValueChange={value => setTab(String(value))}>
      <TabsList className="character-tabs"><TabsTrigger value="motion">{t('character.motion')}</TabsTrigger>
        <TabsTrigger value="poses">{t('character.poses')}</TabsTrigger></TabsList>
      <TabsPanel value="motion"><CharacterMovement key={scope} {...props}/></TabsPanel>
      <TabsPanel value="poses" key={scope}>
        <StaticPoses model={model} edit={edit} locked={locked}/>
        <section className="camera-property-group">{(['position', 'rotation'] as const).map(field =>
          <CharacterVector key={field} field={field} value={model[field]} disabled={locked || field === 'rotation'}
            disabledReason={field === 'rotation' ? 'inspector.poseRotation' : undefined}
            preview={(axis, n) => {
              if (n === undefined) { props.preview(); return; }
              const position: Vector3 = [...model.position]; position[axis] = n;
              const transformed = { ...model, position };
              const tracks = props.tracks.map(track => track.id === model.objectId && !track.part
                ? reanchorTrajectory(track, model, transformed) : track);
              props.preview({ id: model.objectId, model: transformed, tracks });
            }}
            change={(axis, n) => {
              const value: Vector3 = [...model[field]]; value[axis] = n;
              edit({ objectId: model.objectId, [field]: value });
            }}/>)}</section>
        <CharacterScale key={locked ? 'locked' : props.time} model={model} edit={edit} locked={locked} preview={props.preview}/>
      </TabsPanel>
    </TabsRoot>
  </aside>;
}
