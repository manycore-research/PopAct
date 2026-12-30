import { useContext, type ReactNode } from 'react';
import { actionKeyDragTime, actionKeyTimes, editActionKey } from '../../shared/action-key-edit';
import type { ModelObject } from '../../shared/modeling';
import { actionSourceTime, objectFrames, objectPose, type ObjectKey, type ObjectTrack } from '../../shared/object-animation';
import { objectKey } from '../../shared/timeline-clips';
import type { TrajectorySelection } from '../camera/guides/character-trajectory-guides';
import { KeyNavigation } from '../inspector/key-navigation';
import { useLanguage } from '../i18n/language';
import { TimelineClipGroup } from './timeline-clip-group';
import { TimelineButton } from './timeline-item-button';
import { TimelineModelKeys, type ModelMarker } from './timeline-model-keys';
import { TimelineTime } from './timeline-position';
import { TimelineSetKeyframeIcon } from './timeline-set-keyframe-icon';

interface Props {
  track: ObjectTrack;
  root?: ObjectTrack;
  model: ModelObject;
  selected?: TrajectorySelection;
  endMs: number;
  scale: number;
  locked: boolean;
  showSelection: boolean;
  clearKeySelection(): void;
  muted?: boolean;
  snapTime(time: number): number;
  select(target: Omit<TrajectorySelection, 'id'>): void;
  save(track: ObjectTrack, done?: () => void): void;
  row(label: ReactNode, content: ReactNode, cls: string): ReactNode;
  children?: ReactNode;
}

export function ObjectKeyRow({ track, root, model, selected, endMs, scale, locked, showSelection, clearKeySelection, muted, snapTime, select, save, row, children }: Props) {
  const { t } = useLanguage();
  const cursor = useContext(TimelineTime);
  const at = Math.round(cursor);
  const group = useContext(TimelineClipGroup);
  const part = track.part && model.parts.find(p => p.key === track.part);
  const markers: ModelMarker[] = [];
  const byTime = new Map<number, ModelMarker[]>();
  let record: (() => void) | undefined;
  let current: ModelMarker | undefined;
  const preferred = selected?.clipId ?? selected?.segmentId;
  if (part) {
    const pick = (time: number) => select({ part: part.key, time });
    for (const key of track.keys) {
      markers.push({ id: String(key.time), group: part.key, label: part.key, timeMs: key.time, projectTime: Math.round, endMs,
        highlighted: selected?.part === part.key, selected: selected?.part === part.key && selected.time === key.time && cursor === key.time,
        select: () => pick(key.time), remove: () => save({ ...track, keys: track.keys.filter(k => k !== key) }, clearKeySelection),
        move: time => {
          if (track.keys.some(k => k.time === time)) return;
          const keys = track.keys.map(k => k === key ? { ...k, time } : k).sort((a, b) => a.time - b.time);
          save({ ...track, keys }, () => pick(time));
        } });
    }
    current = markers.find(marker => marker.timeMs === at);
    if (track.keys.length < 2048) record = () => {
      const pose = objectPose({ ...track, hidden: false }, at) ??
        (root && objectFrames([{ ...root, hidden: false }], at, [model]).find(frame => frame.part === part.key));
      const key: ObjectKey = { time: at, position: pose?.position ?? part.offset ?? [0, 0, 0], rotation: pose?.rotation ?? part.rotation ?? [0, 0, 0] };
      save({ ...track, keys: [...track.keys, key].sort((a, b) => a.time - b.time) }, () => pick(at));
    };
  } else {
    const clips = track.clips ?? [];
    const eligible = clips.filter(c => c.startMs <= cursor && cursor <= c.startMs + c.durationMs);
    const highlighted = (clipId: string) => showSelection &&
      (group?.selection.has(objectKey({ id: track.id, clipId })) ?? (preferred === clipId));
    const owner = eligible.find(c => c.id === preferred) ?? eligible.find(c => highlighted(c.id)) ?? eligible.at(-1);
    for (const clip of clips) {
      const source = model.actions?.find(a => a.id === clip.actionId);
      if (!source) continue;
      const key = objectKey({ id: track.id, clipId: clip.id });
      const span = group?.shown.get(key) ?? clip;
      const pick = (time: number) => select({ clipId: clip.id, actionKey: true, time });
      function edit(from?: number, to?: number) {
        const changed = editActionKey(clip, source!, from, to, model.parts);
        if (changed === clip) return;
        const destination = to === undefined ? undefined : Math.round(actionSourceTime(clip, source!.durationMs, to));
        const marker = actionKeyTimes(changed, source!).find(k => k.sourceMs === destination);
        save({ ...track, clips: clips.map(c => c === clip ? changed : c) }, () =>
          marker ? pick(marker.time) : clearKeySelection());
      }
      const preview = span === clip ? clip : { ...clip, ...span, playbackRate: (clip.playbackRate ?? 1) * clip.durationMs / span.durationMs };
      const times = actionKeyTimes(clip, source);
      const shown = preview === clip ? undefined : new Map(actionKeyTimes(preview, source).map(k => [k.sourceMs, k.time]));
      const projectTime = actionKeyDragTime(clip, source.durationMs, times);
      const cursorSource = Math.round(actionSourceTime(clip, Infinity, cursor));
      for (const { sourceMs, time } of times) {
        const marker = { id: JSON.stringify([clip.id, sourceMs]), group: clip.id, label: source.name,
          timeMs: shown?.get(sourceMs) ?? time, projectTime: (ms: number) => projectTime(sourceMs, ms), startMs: span.startMs, endMs: span.startMs + span.durationMs, highlighted: highlighted(clip.id),
          selected: !!selected?.actionKey && selected.clipId === clip.id && selected.time === time && cursor === time,
          select: () => pick(time), move: (ms: number) => edit(sourceMs, ms), remove: () => edit(sourceMs) };
        markers.push(marker);
        const matches = byTime.get(time);
        if (matches) matches.push(marker);
        else byTime.set(time, [marker]);
        if (owner === clip && sourceMs === cursorSource) current = marker;
      }
      if (clip === owner && actionSourceTime(clip, Infinity, cursor) <= source.durationMs &&
        (clip.channels ?? source.channels).every(channel => channel.keys.length < 2048)) record = () => edit(undefined, cursor);
    }
  }
  const times = (part ? track.keys.map(key => key.time) : [...byTime.keys()]).sort((a, b) => a - b);
  const label = part ? part.key : t('timeline.animation');
  return row(<>
    <KeyNavigation label={label} times={times} seek={time => {
      const matches = byTime.get(time) ?? markers.filter(marker => marker.timeMs === time);
      (matches.find(marker => marker.highlighted) ?? matches[0])?.select();
    }}/>
    <TimelineButton className="timeline-row-action" tooltip={t('timeline.setKeyframe')} aria-pressed={!!current}
      disabled={locked || !(current || record)} onClick={current?.select ?? record}><TimelineSetKeyframeIcon/></TimelineButton>
  </>, <>{children}<TimelineModelKeys markers={markers} owner={track.id} scale={scale} locked={locked} snapTime={snapTime}/></>,
  'timeline-child timeline-key-row' + (part ? '' : ' timeline-animation-row') + (muted || track.hidden ? ' muted' : ''));
}
