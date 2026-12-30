import { TimelineMoreIcon } from '../timeline/timeline-icons';
import { useState } from 'react';
import type { ActionClip, MovementSegment, ObjectTrack } from '../../shared/object-animation';
import { characterBaseDuration, characterRate, retimeCharacterClips, type ActionOwner, type CharacterClipRef } from '../../shared/character-clip-timing';
import type { PreviewCharacter } from '../preview/character-preview';
import { movementSegments } from '../../shared/character-trajectory';
import { movementTrack } from '../../shared/skeletal-trajectory';
import { propChannelKeys } from '../../shared/prop-keyframes';
import type { ModelObject } from '../../shared/modeling';
import type { ObjectInspectorProps } from './object-motion-inspector';
import type { ObjectTrackActions } from '../timeline/object-timeline-rows';
import { Button } from '../components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { InspectorSelectField } from './inspector-select-field';
import { ClipTimingField } from './camera-inspector-fields';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export const characterActionMime = 'application/x-studio-character-action';

export function CharacterMotionLibrary({ models, selectedId, locked, tracks, apply }: {
  models: ActionOwner[]; selectedId?: string; locked: boolean; tracks: ObjectTrack[];
  apply(id: string, actionId: string): void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const available = models.filter(model => model.actions?.length);
  if (!available.length) return null;
  const owner = available.find(model => model.objectId === (open && chosen ? chosen : selectedId)) ?? available[0];
  const root = tracks.find(track => track.id === owner.objectId && !track.part);
  const disabled = locked || (root?.clips?.length ?? 0) >= 256;
  const isCharacter = 'characterBinding' in owner && !!owner.characterBinding;
  const label = t(isCharacter ? 'character.motionLibrary' : 'animation.motionLibrary');
  return <Popover open={open} onOpenChange={value => { setOpen(value); if (value) setChosen(undefined); }}>
    <ViewportTooltip label={label}>
      <PopoverTrigger render={<button type="button" className="timeline-row-action" disabled={locked} aria-label={label} />}>
        <TimelineMoreIcon />
      </PopoverTrigger>
    </ViewportTooltip>
    <PopoverContent side="top" align="start" className="w-56 gap-2 rounded-lg p-3">
      <strong>{label}</strong>
      <InspectorSelectField layout="control" label={t(isCharacter ? 'character.roleName' : 'animation.objectName')} value={owner.objectId} onChange={setChosen}
        options={available.map(model => ({ value: model.objectId, label: model.name }))} />
      <div className="grid max-h-60 gap-1 overflow-auto">
        {owner.actions?.map(action => <Button key={action.id} size="xs" variant="ghost" className="justify-start"
          disabled={disabled} draggable={!disabled} onDragStart={event => {
            event.dataTransfer.setData(characterActionMime, JSON.stringify([action.id, action.name]));
            event.dataTransfer.effectAllowed = 'copy';
          }} onDragEnd={() => setOpen(false)} onClick={() => { apply(owner.objectId, action.id); setOpen(false); }}>
          {action.name}
        </Button>)}
      </div>
    </PopoverContent>
  </Popover>;
}

// Preserve the selected key by index when the clip is stretched or its neighbours move.
export function finishClipTiming({ target, seek, select }: ObjectInspectorProps, segment?: MovementSegment, model?: ModelObject) {
  return (cursor: number, tracks: ObjectTrack[]) => {
    if (!segment || !target?.segmentId || target.time === undefined || target.whole) {
      seek(cursor);
      return;
    }
    const root = tracks.find(track => track.id === target.id && !track.part);
    const changed = root && movementSegments(movementTrack(root, model)).find(s => s.id === segment.id);
    const channel = target.channel ?? 'position';
    const index = propChannelKeys(segment, channel).findIndex(k => k.time === target.time);
    const key = changed && propChannelKeys(changed, channel)[index];
    select({ ...target, time: key?.time, whole: !key }, cursor);
  };
}

export function CharacterClipTiming({ model, models, root, segments, segment, clip, tracks, locked, save, members, time, finish, preview, webDurationMs }: {
  model: ActionOwner; models: ActionOwner[]; webDurationMs?: number; root: ObjectTrack; segments: MovementSegment[]; segment?: MovementSegment;
  clip?: ActionClip; tracks: ObjectTrack[]; locked: boolean;
  members?: CharacterClipRef[]; time: number; finish(time: number, tracks: ObjectTrack[]): void; preview: PreviewCharacter;
} & Pick<ObjectTrackActions, 'save'>) {
  const { t } = useLanguage();
  const [rejected, setRejected] = useState(false);
  const [draftTiming, setDraftTiming] = useState<{ rate?: number; durationMs?: number }>();
  const item = clip ?? segment;
  if (!item) return null;
  const source = model.actions?.find(a => a.id === clip?.actionId);
  const coupled = !!segment && (!clip || (segment.id === clip.id && segment.startMs === clip.startMs && segment.durationMs === clip.durationMs));
  const path = coupled ? segment : undefined;
  const nextPath = path && segments.find(p => p.startMs > path.startMs);
  const nextClip = clip && root.clips?.find(c => c.webChannel === clip.webChannel && c.startMs > clip.startMs);
  const pending = root.pendingPositionKeys ?? [];
  const stop = Math.min(webDurationMs ?? Infinity, nextPath?.startMs ?? Infinity, nextClip?.startMs ?? Infinity,
    (pending.find(k => k.time > item.startMs)?.time ?? Infinity) - 1);
  const maxMs = Math.min(600000, stop - item.startMs);
  const minMs = Math.max(1, (path?.keys.length ?? 0) - 1, (path?.rotationKeys?.length ?? 0) - 1);
  const ref = clip ? { id: root.id, clipId: clip.id } : { id: root.id, segmentId: segment!.id };
  const selected = members?.length ? members : [ref];
  const fittedSources = webDurationMs === undefined ? undefined : models;
  const rate = characterRate(tracks, ref, fittedSources) ?? 1;
  const mixed = selected.some(member => Math.abs((characterRate(tracks, member, fittedSources) ?? 1) - rate) > .0005);
  const multiple = selected.length > 1;
  const base = characterBaseDuration(item, model);
  function update(timing?: number | { durationMs: number }, draft = false) {
    if (timing === undefined) { preview(); setDraftTiming(undefined); return; }
    if (locked) return;
    const refs = typeof timing === 'number' ? selected : [ref];
    const result = retimeCharacterClips(tracks, refs, timing, time, models, webDurationMs);
    setRejected(!result);
    if (!result) { preview(); setDraftTiming(undefined); return; }
    if (draft) {
      setDraftTiming(typeof timing === 'number' ? { durationMs: Math.round(base / timing) } : { rate: base / timing.durationMs });
      preview({ id: root.id, ...result });
    } else save(result.tracks, () => finish(result.time, result.tracks));
  }
  const durationInput = (n?: number) => n === undefined ? undefined : { durationMs: Math.round(n * 1000) };
  return <section className="camera-property-group"><h4>{t('timeline.clip')}{source && ' · ' + source.name}</h4>
    <ClipTimingField label={t(multiple ? 'timeline.selectionSpeed' : 'camera.speed')} mixed={mixed} unit="×" value={draftTiming?.rate ?? rate} presets={[0.5, 1, 1.2, 1.5, 2]}
      min={multiple ? .5 : Math.max(.5, base / maxMs)} max={multiple ? 2 : Math.min(2, base / minMs)} precision={2} disabled={locked}
      disabledReason={root.hidden ? 'inspector.enableTrack' : undefined}
      preview={n => update(n, true)} change={n => update(n)}/>
    <ClipTimingField label={t('timeline.duration')} unit="s" value={(draftTiming?.durationMs ?? item.durationMs) / 1000} presets={[1, 2, 5, 10, 15]}
      min={minMs / 1000} max={maxMs / 1000} precision={3} disabled={locked}
      disabledReason={root.hidden ? 'inspector.enableTrack' : undefined}
      preview={n => update(durationInput(n), true)} change={n => update(durationInput(n))}/>
    {rejected && <small role="status">{t('character.rateRejected')}</small>}
  </section>;
}
