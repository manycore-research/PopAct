import { TimelineModelKeys } from './timeline-model-keys';
import { useContext, type ReactNode } from 'react';
import type { ActionClip, MovementSegment, ObjectKey } from '../../shared/object-animation';
import { characterMotionMarkers, type MotionMarker } from '../../shared/character-motion-edit';
import { KeyNavigation } from '../inspector/key-navigation';
import { TimelineSetKeyframeIcon } from './timeline-set-keyframe-icon';
import { useLanguage } from '../i18n/language';
import { TimelineButton } from './timeline-item-button';
import { TimelineTime } from './timeline-position';

interface Props {
  muted?: boolean; owner: string;
  recordPose?: boolean;
  segments: MovementSegment[];
  previewSegments?: MovementSegment[];
  pending?: ObjectKey[];
  clips: ActionClip[];
  scale: number;
  locked: boolean;
  selected?: { whole?: boolean; clipId?: string; time?: number; segmentId?: string };
  row(label: ReactNode, content: ReactNode, cls: string): ReactNode;
  highlighted(segmentId: string): boolean;
  select(marker: MotionMarker): void;
  endMs: number; snapTime(ms: number): number; move(marker: MotionMarker, time: number): void;
  toggle(time: number, segmentId?: string, removing?: boolean): void;
}

export function CharacterMotionRow({ owner, segments, previewSegments, clips, pending, scale, locked, selected, row, select, toggle, move, endMs, snapTime, highlighted, muted, recordPose }: Props) {
  const { t } = useLanguage();
  const cursor = useContext(TimelineTime);
  const markers = characterMotionMarkers(segments, pending, clips, true);
  const displayed = new Map<string, { span: MovementSegment; times: Map<number, number> }>();
  previewSegments?.forEach((span, i) => {
    const original = segments[i];
    if (span === original) return;
    const times = new Map(original.rotationKeys?.map((k, j) => [k.time, span.rotationKeys![j].time]));
    original.keys.forEach((k, j) => times.set(k.time, span.keys[j].time));
    displayed.set(original.id, { span, times });
  });
  const selectedSpan = selected?.clipId ? clips.find(c => c.id === selected.clipId)
    : segments.find(s => s.id === selected?.segmentId);
  const markersByTime = new Map(markers.map(marker => [marker.time, marker]));
  const times = [...markersByTime.keys()];
  const at = Math.round(cursor);
  const within = selectedSpan && at >= selectedSpan.startMs && at <= selectedSpan.startMs + selectedSpan.durationMs;
  const eligible = [...segments, ...clips].filter(item => item.startMs <= at && at <= item.startMs + item.durationMs);
  const span = within ? selectedSpan : eligible.find(item => highlighted(item.id)) ??
    eligible.sort((a, b) => b.startMs - a.startMs)[0];
  const movement = segments.find(segment => segment.id === span?.id);
  const current = markers.find(marker => marker.position && (!recordPose || marker.rotation || !!movement?.facePath) &&
    marker.time === at && marker.segmentId === span?.id);
  const full = span ? (movement?.keys.length ?? 0) >= 2048 : (pending?.length ?? 0) >= 2048;
  return row(<>
    <KeyNavigation label={t('timeline.motionPath')} times={times} seek={time => {
      const matches = markers.filter(marker => marker.time === time);
      const marker = matches.find(marker => marker.segmentId && highlighted(marker.segmentId)) ?? matches[0];
      if (marker) select(marker);
    }}/>
    <TimelineButton className="timeline-row-action" tooltip={t('timeline.setKeyframe')}
      aria-label={t('timeline.setMotionKeyframe')} aria-pressed={!!current} disabled={locked || (!current && full && !recordPose)}
      onClick={() => { if (current) select(current); else toggle(at, span?.id); }}><TimelineSetKeyframeIcon /></TimelineButton>
  </>, <TimelineModelKeys owner={owner} locked={locked} scale={scale} snapTime={snapTime} markers={markers.map(marker => {
    const preview = marker.segmentId ? displayed.get(marker.segmentId) : undefined;
    const segment = preview?.span ?? segments.find(item => item.id === marker.segmentId);
    return { id: JSON.stringify([marker.segmentId, marker.time]), group: marker.segmentId,
      label: [marker.position && t('camera.position'), marker.rotation && t('camera.angle')].filter(Boolean).join(' / '),
      timeMs: preview?.times.get(marker.time) ?? marker.time, projectTime: Math.round, startMs: segment?.startMs ?? 0, endMs: segment ? segment.startMs + segment.durationMs : endMs,
      selected: cursor === marker.time && !selected?.whole && !selected?.clipId && selected?.time === marker.time && selected.segmentId === marker.segmentId,
      highlighted: !!segment && highlighted(segment.id), select: () => select(marker),
      move: ms => move(marker, ms), remove: () => toggle(marker.time, marker.segmentId, true) };
  })}/>, 'timeline-child timeline-key-row' + (muted ? ' muted' : ''));
}
