import { formatTimelineTime } from '../../shared/timeline-time';
import { TimelineTrackMenu } from './timeline-track-menu';
import { TimelineGap } from './timeline-gap-lane';
import { editLightMotion, lightMotionMarkers, intervalMotion, sampleLightMotion } from '../../shared/light-motion-keys';
import { lightKey } from '../../shared/timeline-clips';
import { TimelineClipGroup } from './timeline-clip-group';
import { insertLightInterval, moveStandaloneLightKey, recordStandaloneLightKey, lightIntervals, type LightClipRef } from '../../shared/light-timeline-edit';
import { clipGaps, newClipSpan, clickTime, type TimelineSpan, type SpanEdge } from '../../shared/timeline-span';
import { reorderTrack, trackDrag } from './timeline-track-order';
import { activeLightChannels, lightValues, setLightKey, type LightChannel } from '../../shared/light-animation';
import { Fragment, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { TimelineDisclosureIcon, TimelineClearIcon, TimelineVisibilityIcon } from './timeline-icons';
import type { TargetLookup } from '../../shared/camera-targets';
import { setSoftboxKey, softboxAuthoredPosition, softboxPosition, type Softbox } from '../../shared/softbox-motion';
import { TimelineSetKeyframeIcon } from './timeline-set-keyframe-icon';
import { useLanguage } from '../i18n/language';
import { TimelineModelKeys, type ModelMarker } from './timeline-model-keys';
import { lightKeyGroups, lightOwner, projectLightKeys, type LightKeyTime } from '../../shared/light-key-timing';
import type { Vector3 } from '../../shared/project';
import { KeyNavigation } from '../inspector/key-navigation';
import { handleTimelineDelete, TimelineButton, TimelineTrackAction } from './timeline-item-button';
import { TimelineSpanButton } from './timeline-span-button';
import { TimelineTrackName } from './timeline-track-name';

const channelLabels = {
  rotation: 'light.rotationOffset', color: 'light.color', intensity: 'light.intensity', exposure: 'light.exposure',
  width: 'light.width', height: 'light.height', radius: 'light.radius'
} as const;

export function SoftboxTimelineRows({ boxes, targets, row, scale, endMs, snapTime, time, locked, selectedId, selectedKeyTime, selectedClips = [], selectedChannel = 'position', selectedInterval, clear, clearKeySelection, editFailed, showSelection = true, select, seek, save, focus, remove }: {
  selectedInterval?: number | null; selectedClips?: LightClipRef[]; selectedChannel?: LightChannel | 'position'; clearKeySelection(): void; clear(id: string): void; editFailed(): void;
  targets: TargetLookup; boxes: Softbox[]; selectedId?: string; selectedKeyTime?: number; showSelection?: boolean; select(id: string): void;
  row(label: ReactNode, content?: ReactNode, cls?: string): ReactNode;
  scale: number; endMs: number; snapTime(ms: number, showHint?: boolean): number; time: number; locked: boolean;
  focus(id: string): void;
  remove(id: string): void;
  seek(keyTimeMs: number, id: string, seekTimeMs?: number, clips?: LightClipRef[], channel?: LightChannel | 'position', intervalStart?: number | null): void; save(boxes: Softbox[], done?: () => void): void;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<string[]>([]);
  const groupEdit = useContext(TimelineClipGroup);
  const selectedButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selectedId) setOpen(true);
  }, [selectedId]);
  useEffect(() => {
    if (open && selectedId) selectedButton.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open, selectedId]);
  const at = Math.round(time);
  return <>
    {row(<button className="timeline-name" aria-expanded={open} onClick={() => setOpen(!open)}>
      <TimelineDisclosureIcon expanded={open} />{t('light.lights')}
    </button>, null, 'timeline-group')}
    {open && boxes.map(box => {
      const keys = box.type === 'mesh' ? [] : box.positionKeys ?? [];
      const id = box.objectId!;
      const active = expanded.includes(id);
      const selected = showSelection && id === selectedId;
      const spans = lightIntervals(box);
      const points = active ? lightMotionMarkers(box) : [];
      const selectedStart = selected ? (selectedInterval !== undefined ? selectedInterval : selectedClips.filter(item => item.id === id).at(-1)?.startMs) : undefined;
      const highlighted = (start: number) => showSelection && (groupEdit?.selection.has(lightKey({ id, startMs: start })) ??
        (selectedStart === start || selectedClips.some(clip => clip.id === id && clip.startMs === start)));
      function recordingInterval(ms: number) {
        const eligible = spans.filter(span => span.startMs <= ms && ms <= span.last.time);
        return eligible.find(span => span.startMs === selectedStart) ?? eligible.find(span => highlighted(span.startMs)) ?? eligible.at(-1);
      }
      const owner = recordingInterval(time);
      const propertyOwner = time === at ? owner : recordingInterval(at);
      const motionTime = owner ? time : at;
      const atPoint = points.find(p => p.time === motionTime && (!owner || p.start === owner.startMs));
      const present = !!atPoint;
      const authored = { ...box, animationMuted: false };
      const position = owner ? sampleLightMotion(intervalMotion(owner.first, owner.last), (motionTime - owner.startMs) / owner.durationMs, owner.first.position)
        : softboxAuthoredPosition(authored, at, softboxPosition(authored, at, targets), targets);
      const draftSpan = (start: number) => groupEdit?.shown.get(lightKey({ id, startMs: start }));
      function updateBox(next: Softbox, done?: () => void) {
        save(boxes.map(candidate => candidate === box ? next : candidate), done);
      }
      function selectKey(ms: number, channel: LightChannel | 'position' = 'position', intervalStart?: number | null) {
        seek(ms, id, ms, undefined, channel, intervalStart);
      }
      const keyAction = <TimelineButton className="timeline-row-action" tooltip={t('timeline.setKeyframe')}
        aria-pressed={present} disabled={locked || (!present && (owner ? owner.last.motionKeys?.length ?? 2 : keys.length) >= 2048)}
        onClick={() => {
          if (atPoint) selectKey(atPoint.time, 'position', atPoint.start);
          else if (owner) updateBox(editLightMotion(box, owner.startMs, motionTime, motionTime, position),
            () => selectKey(motionTime, 'position', owner.startMs));
          else {
            const next = recordStandaloneLightKey(box, at, position);
            if (next !== box) updateBox(next, () => selectKey(at, 'position', lightOwner(next, { time: at })));
          }
        }}><TimelineSetKeyframeIcon /></TimelineButton>;
      const pathLabel = t('timeline.motionPath');
      const keyIndices = new Map(keys.map((key, index) => [key.time, index]));
      const clips = spans.map(span => {
        const start = span.startMs;
        const index = keyIndices.get(start)!;
        const label = t('timeline.lightStationLabel', { number: `${index + 1}-${index + 2}` });
        const startLabel = formatTimelineTime(start);
        const endLabel = formatTimelineTime(span.last.time);
        const ref = { id, startMs: start };
        const matches = (item: LightClipRef) => item.id === id && item.startMs === start;
        const pressed = showSelection && (selectedClips.some(matches) || selectedStart === start);
        return <TimelineSpanButton key={start} clipKey={lightKey(ref)} keySelected={selected && selectedKeyTime !== undefined && !selectedClips.length && selectedStart === start} showSelection={showSelection} className="timeline-clip light-motion-clip" span={span} scale={scale}
          data-ref-kind="object" data-ref-id={id} data-ref-owner={id} data-light-start={start}
          tooltip={box.name + ' · ' + label + ' · ' + startLabel + ' – ' + endLabel}
          deleteLabel={t('animation.deleteClip')} selected={pressed} locked={locked}
          select={() => seek(start, id, clickTime(span, time), [ref])}>{label}</TimelineSpanButton>;
      });
      const displayed = points.map(point => {
        const span = draftSpan(point.start);
        return { ...point, shown: span ? span.startMs + point.at * span.durationMs : point.time };
      });
      const markers = <TimelineModelKeys owner={id} scale={scale} locked={locked} snapTime={snapTime} className="timeline-key light-key"
        markers={displayed.map(point => {
          const standalone = point.start === point.end;
          const preview = draftSpan(point.start);
          const start = preview?.startMs ?? point.start;
          return { id: JSON.stringify([point.start, point.at]), group: standalone ? undefined : String(point.start), label: box.name,
            timeMs: point.shown, projectTime: standalone ? Math.round : undefined, startMs: standalone ? 0 : start, endMs: standalone ? endMs : start + (preview?.durationMs ?? point.end - point.start),
            highlighted: !standalone && highlighted(point.start),
            selected: selected && !selectedClips.length && selectedChannel === 'position' && selectedKeyTime === point.time &&
              (selectedInterval === undefined ? atPoint?.start === point.start : selectedInterval === point.start),
            remove: () => updateBox(standalone ? setSoftboxKey(box, point.time) : editLightMotion(box, point.start, point), clearKeySelection),
            select: () => selectKey(point.time, 'position', point.start), move: ms => {
              const next = standalone ? moveStandaloneLightKey(box, point.time, ms) : editLightMotion(box, point.start, point, ms);
              if (next !== box) updateBox(next, () => selectKey(ms, 'position', standalone ? ms : point.start));
            } };
        })}/>;
      const channels = active && activeLightChannels(box).map(channel => {
        const track = box.animation?.[channel] ?? [];
        const groups = lightKeyGroups<LightKeyTime & { value: Vector3 | number }>(box, track);
        const start = selected && selectedChannel === channel && selectedKeyTime === at && selectedInterval === null
          ? undefined : propertyOwner?.startMs;
        const keyed = groups.get(start)?.some(key => key.time === at);
        const label = t(channelLabels[channel]);
        const channelMarkers: ModelMarker[] = [];
        for (const [clipStart, keys] of groups) {
          const interval = spans.find(span => span.startMs === clipStart);
          const preview = interval && draftSpan(interval.startMs);
          const projected = interval && preview ? projectLightKeys(keys, interval, preview) : keys;
          keys.forEach((key, i) => {
            const limits = preview ?? interval;
            channelMarkers.push({ id: JSON.stringify([clipStart, key.time]), group: clipStart === undefined ? undefined : String(clipStart),
              label: box.name + ' · ' + label, timeMs: projected[i].time, projectTime: Math.round, startMs: limits?.startMs ?? 0,
              endMs: limits ? limits.startMs + limits.durationMs : endMs, highlighted: clipStart !== undefined && highlighted(clipStart),
              selected: selected && !selectedClips.length && selectedChannel === channel && selectedKeyTime === key.time &&
                (selectedInterval === undefined ? lightOwner(box, { time: key.time }) : selectedInterval ?? undefined) === clipStart,
              select: () => selectKey(key.time, channel, clipStart ?? null),
              remove: () => updateBox(setLightKey(box, channel, key.time, undefined, clipStart ?? null), clearKeySelection),
              move: ms => {
                if (keys.some(k => k.time === ms) || (!interval && lightOwner(box, { time: ms }) !== undefined)) return;
                const without = setLightKey(box, channel, key.time, undefined, clipStart ?? null);
                updateBox(setLightKey(without, channel, ms, key.value, clipStart ?? null), () => selectKey(ms, channel, clipStart ?? null));
              } });
          });
        }
        return <Fragment key={channel}>{row(<>
          <KeyNavigation label={label} times={[...new Set(track.map(k => k.time))]} seek={ms => {
            const matches = track.filter(key => key.time === ms);
            const key = matches.find(k => {
              const start = lightOwner(box, k);
              return start !== undefined && highlighted(start);
            }) ?? matches[0];
            if (key) selectKey(ms, channel, lightOwner(box, key) ?? null);
          }}/>
          <TimelineButton className="timeline-row-action" tooltip={t('timeline.setKeyframe')} aria-pressed={!!keyed}
            disabled={locked || (!keyed && track.length >= 2048)} onClick={() => {
              if (keyed) selectKey(at, channel, start ?? null);
              else updateBox(setLightKey(box, channel, at, lightValues(authored, at, start ?? null)[channel], start ?? null), () => selectKey(at, channel, start ?? null));
            }}><TimelineSetKeyframeIcon/></TimelineButton>
        </>, <TimelineModelKeys markers={channelMarkers} owner={id} scale={scale} locked={locked} snapTime={snapTime}
          className="timeline-key light-key"/>, 'timeline-child timeline-key-row' + (box.animationMuted ? ' muted' : ''))}</Fragment>;
      });
      const occupied = [...spans, ...keys.map(key => ({ startMs: key.time, durationMs: 0 }))];
      function insert(span: TimelineSpan) {
        const sample = (ms: number) => {
          const active = { ...box, animationMuted: false };
          return softboxAuthoredPosition(active, ms, softboxPosition(active, ms, targets), targets);
        };
        const next = insertLightInterval(box, span, sample(span.startMs), sample(span.startMs + span.durationMs));
        if (!next) return editFailed();
        updateBox(next, () => seek(span.startMs, id, span.startMs, [{ id, startMs: span.startMs }]));
      }
      const canAdd = !locked && box.type !== 'mesh';
      const gaps = canAdd ? clipGaps(occupied).map(span => <TimelineGap key={'gap-' + span.startMs} start={span.startMs}
        end={span.startMs + span.durationMs} scale={scale} fill={() => insert(span)}/>) : [];
      return <Fragment key={id}>
        {row(<>
          <TimelineTrackAction action="focus" disabled={locked} onClick={() => focus(id)} />
          <TimelineButton aria-expanded={active} tooltip={t(active ? 'timeline.collapseTrack' : 'timeline.expandTrack')}
            disabled={locked} onClick={() => {
              select(id);
              setExpanded(old => active ? old.filter(item => item !== id) : [...old, id]);
            }}><TimelineDisclosureIcon expanded={active} /></TimelineButton>
          <TimelineTrackMenu name={box.name} items={[{ label: t('timeline.addMotionClip'), disabled: !canAdd || keys.length >= 2048,
            run: () => insert(newClipSpan(time, occupied)) }]}>
          <button type="button" aria-haspopup="menu" className="timeline-name" data-ref-kind="object" data-ref-id={id}
            {...trackDrag('light', id, locked, source => save(reorderTrack(boxes, source, id, item => item.objectId)))}
            onKeyDown={event => handleTimelineDelete(event, locked, () => clear(id))}
            ref={selected ? selectedButton : undefined} aria-pressed={selected} disabled={locked}
            onClick={() => select(id)}><TimelineTrackName name={box.name} /></button>
          </TimelineTrackMenu>
          <TimelineButton className="timeline-row-action" aria-pressed={!box.animationMuted} disabled={locked}
            tooltip={t(box.animationMuted ? 'timeline.enableAnimation' : 'timeline.disableAnimation')}
            onClick={() => updateBox({ ...box, animationMuted: !box.animationMuted })}>
            <TimelineVisibilityIcon hidden={box.animationMuted}/>
          </TimelineButton>
          <TimelineButton className="timeline-row-action" disabled={locked} tooltip={t('timeline.clearTrack')}
            onClick={() => clear(id)}><TimelineClearIcon/></TimelineButton>
          <TimelineTrackAction action="delete" disabled={locked} onClick={() => remove(id)} />
        </>, [...clips, ...gaps], 'timeline-camera' + (selected ? ' selected' : '') + (box.animationMuted ? ' muted' : ''))}
        {active && box.type !== 'mesh' && row(<>
          <KeyNavigation label={pathLabel} times={[...new Set(points.map(point => point.time))]} seek={ms => {
            const matches = points.filter(point => point.time === ms);
            const point = matches.find(p => highlighted(p.start)) ?? matches[0];
            if (point) selectKey(ms, 'position', point.start);
          }}/>
          {keyAction}
        </>, markers, 'timeline-child timeline-key-row timeline-motion-row' + (box.animationMuted ? ' muted' : ''))}
        {channels}
      </Fragment>;
    })}
  </>;
}
