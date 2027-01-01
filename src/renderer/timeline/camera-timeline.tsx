import { TimelineClipGroup, useClipGroup, type TimelineBatch, type ClipGesture } from './timeline-clip-group';
import { shotKey } from '../../shared/timeline-clips';
import { ContextMenu } from '@base-ui/react/context-menu';
import { KeyNavigation } from '../inspector/key-navigation';
import { formatTimelineTime } from '../../shared/timeline-time';
import { TimelineSnapHint, TimelineScroll, TimelineTime, timelinePlayheadWindow, useTimelineEdit, useTimelineActions, type TimelinePlayback } from './timeline-position';
import { cameraPalette } from '../../shared/camera-palette';
import { Fragment, memo, useCallback, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction, type RefObject, type ReactNode } from 'react';
import {
  TimelineClearIcon, TimelineDisclosureIcon, TimelineVisibilityIcon
} from './timeline-icons';
import { Equal, PanelBottomClose, PanelBottomOpen, Play, SkipBack } from 'lucide-react';
import { cameraTrackSummary, isShotEndpoint, trackMarkers } from '../../shared/camera-track-presentation';
import { canDeleteFramingPendingKey } from '../../shared/framing-key-edit';
import { isStationHold } from '../../shared/station-edit';
import { stationEndpoints } from '../../shared/station-timing';
import type { TargetLookup } from '../../shared/camera-targets';
import { KeyMarker, PreviewKeyMarker, ShotKeyStrip } from './timeline-key-strip';
import { shotAt, timelineDuration, type ShootingCamera, type ShotRange } from '../../shared/cinematography';
import type { ExportRange, RangeHandle } from '../../shared/video-export';
import { TimelineLabelDivider } from './timeline-label-divider';
import { TimelineHeightHandle } from './timeline-height-handle';
import { TimelineExportRange } from './timeline-export-range';
import { Clip } from './timeline-camera-clip';
import { useTimelineDrag } from './timeline-pointer-drag';
import { clickTime, snappedTimelineTime } from '../../shared/timeline-span';
import { useTimelineMarquee } from './timeline-marquee';
import { TimelineGapLane } from './timeline-gap-lane';
import { trackDrag } from './timeline-track-order';
import { handleTimelineDelete, TimelineButton, TimelineTrackAction } from './timeline-item-button';
import { TimelineTrackName } from './timeline-track-name';
import { TimelineNameInput } from './timeline-name-input';
import type { TimelineNameTarget } from '../../shared/timeline-names';
import { Button } from '../components/ui/button';
import { TimelineSetKeyframeIcon } from './timeline-set-keyframe-icon';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

function nearestTimelineTimes(sorted: number[] | undefined, time: number) {
  if (!sorted?.length) return [];
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < time) lo = mid + 1;
    else hi = mid;
  }
  return sorted.slice(Math.max(0, lo - 1), lo + 1);
}

export type KeyLane = 'motion' | 'framing';
type Timing = { start: number; end: number };
const noSelectedClips = new Set<string>();
interface TimelineProps {
  previewOnly?: boolean;
  previewKeysLocked?: boolean;
  renameLocked?: boolean;
  renameItem?(target: TimelineNameTarget, name: string): void;
  captureShotId?: string;
  playheadCameraId?: string;
  selectedKey?: { lane?: KeyLane; cameraId: string; time: number; shotId?: string };
  targets: TargetLookup;
  revealTrack?:{id:string};
  batch: TimelineBatch;
  snapEdges?: number[];
  objectRows?(row:(label:ReactNode,content?:ReactNode,cls?:string)=>ReactNode,scale:number,endMs:number,snapTime:(ms:number,showHint?:boolean)=>number):ReactNode;
  lightRows?(renderRow: typeof row, scale: number, endMs: number, snapTime: (ms: number, showHint?: boolean) => number): ReactNode;
  exportRange: ExportRange | null; bounds: ExportRange; rangeBusy: boolean;
  changeRange(range: ExportRange, handle: RangeHandle): void; cancelRange(): void;
  cameras: ShootingCamera[]; ranges: ShotRange[]; duration: number; modelTrackEnd?: number; time: number;
  selectedCamera?: string; playback: TimelinePlayback | null; canPlay: boolean; locked: boolean; canCapture: boolean;
  seekPlayhead(ms: number): void;
  seek(ms: number, shotId?: string): void; selectShotKey(ms: number, shotId: string, lane: KeyLane): void; selectCamera(id: string): void;
  addShot(id: string): void; captureKey(camera: string, lane: KeyLane): void;
  changeTiming(range: ShotRange, timing: Timing): void;
  deleteKey(item: ShotRange, lane: KeyLane, at: number): void;
  moveKey(item: ShotRange, lane: KeyLane, from: number, at: number): void;
  toggleTrack(id: string): void;
  selection: Set<string>;
  fillGap(left:ShotRange,right:ShotRange):void;
  clearTrack(camera:string):void; reorder(camera:string,before:string):void;
  focusCamera(id: string): void;
  deleteCamera(id: string): void;
  seekPending(camera:ShootingCamera,time:number,lane:KeyLane):void;
  editPending(camera:string,lane:KeyLane,from:number,to?:number):void;
  togglePlayback(): void; children: ReactNode;
}

function row(label: ReactNode, content?: ReactNode, cls = '', style?: CSSProperties) {
  return <div className={'timeline-row ' + cls} style={style}>
    <div className="timeline-row-label">{label}</div><div className="timeline-lane">{content}</div>
  </div>;
}

export function CameraTimeline(props: TimelineProps) {
  const { t } = useLanguage();
  const { ranges, cameras, duration, time, playback } = props;
  const timeLabel = useRef<HTMLSpanElement>(null);
  const playhead = useRef<HTMLElement>(null);
  const [collapsed, setCollapsed] = useState(false);
  const collapseLabel = t(collapsed ? 'timeline.expand' : 'timeline.collapse');
  const TimelineToggleIcon = collapsed ? PanelBottomOpen : PanelBottomClose;
  const selecting = !!props.exportRange;
  const [groupOpen, setGroupOpen] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const { revealTrack, previewOnly, playheadCameraId } = props;
  const keyCameraId = props.selectedKey?.cameraId;
  useLayoutEffect(() => {
    if (!revealTrack || previewOnly) return;
    setCollapsed(false);
    setGroupOpen(true);
    setExpanded(previous => previous.has(revealTrack.id) ? previous : new Set(previous).add(revealTrack.id));
  }, [revealTrack, previewOnly]);
  useLayoutEffect(() => {
    if (!keyCameraId || previewOnly) return;
    setGroupOpen(true);
    setExpanded(previous => previous.has(keyCameraId) ? previous : new Set(previous).add(keyCameraId));
  }, [keyCameraId, previewOnly]);
  const playheadKeys = useMemo(() => {
    const camera = cameras.find(item => item.id === playheadCameraId && !item.hidden);
    if (!camera) return [];
    const times = new Set(camera.pending?.map(key => key.time));
    for (const { shot, start } of ranges) {
      if (shot.cameraId !== camera.id) continue;
      for (const lane of ['motion', 'framing'] as const) {
        for (const key of trackMarkers(shot, lane)) {
          if (key.editable || isShotEndpoint(key.at)) times.add(start + key.at * shot.durationMs);
        }
      }
    }
    return [...times].sort((a, b) => a - b);
  }, [cameras, ranges, playheadCameraId]);
  const [scale, setScale] = useState(18);
  const [labelWidth,setLabelWidth] = useState<number>();
  const [hint,setHint] = useState<number>();
  const batch = props.batch;
  const marquee = useTimelineMarquee(batch.selection, props.locked || collapsed || selecting, batch.select);
  const visibleKeys = marquee.selection ?? batch.selection;
  const visibleSelection = useMemo(() => new Set(ranges.filter(r => visibleKeys.has(shotKey(r.shot.id))).map(r => r.shot.id)), [ranges, visibleKeys]);
  const showSelection = !playback && !selecting;
  const startScrub = useTimelineDrag();
  function moveSelection(range:ShotRange, delta:number, commit:boolean, snap:boolean) {
    const drag = groupDrag.current ?? group.gesture(shotKey(range.shot.id));
    if (!drag) return;
    groupDrag.current = drag;
    const next = drag.timing(delta, snap);
    if (commit) {
      cancelGroup();
      if (next.startMs !== range.start) drag.commit(next);
    } else drag.preview(next);
  }
  const [offset, setOffset] = useState(0);
  const [width, setWidth] = useState(1000);
  const [visibleAxisWidth, setVisibleAxisWidth] = useState(0);
  const viewport = useRef<HTMLDivElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (selecting) setCollapsed(false);
  }, [selecting]);
  useLayoutEffect(() => {
    const element = viewport.current!;
    const axis = ruler.current!;
    const toolbar = actions.current!;
    function measure() {
      const bounds = axis.getBoundingClientRect();
      const controls = toolbar.getBoundingClientRect();
      const right = controls.top >= bounds.bottom ? element.getBoundingClientRect().left + element.clientWidth : controls.left;
      setWidth(element.clientWidth);
      setVisibleAxisWidth(right - bounds.left - element.scrollLeft);
    }
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    resize.observe(axis);
    resize.observe(toolbar);
    resize.observe(element.querySelector('.timeline-transport')!);
    return () => resize.disconnect();
  }, []);
  function zoom(next:number) {
    const el=viewport.current;
    if (!el) return;
    const visible=Math.max(1,el.clientWidth-(labelWidth??el.querySelector('.timeline-transport')!.clientWidth));
    const anchor=time*scale/1000-el.scrollLeft;
    const x=anchor>=0 && anchor<=visible ? anchor : visible/2;
    const bounded=Math.min(1440,Math.max(visible/150,next));
    const scroll=(el.scrollLeft+x)*bounded/scale-x;
    setScale(bounded);
    requestAnimationFrame(()=>{if(viewport.current===el) el.scrollLeft=Math.max(0,scroll);});
  }
  const fit = useCallback(() => {
    const el=viewport.current;
    if(!el) return;
    const visible=Math.max(1,el.clientWidth-(labelWidth??el.querySelector('.timeline-transport')!.clientWidth));
    setScale(Math.min(1440,Math.max(visible/150,visible*.8*1000/Math.max(1000,duration))));
    el.scrollLeft=0;
  }, [duration, labelWidth]);
  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoom(scale * Math.exp(-event.deltaY * .012));
  });
  useLayoutEffect(()=>{
    const el=viewport.current!;
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>el.removeEventListener('wheel',wheel);
  },[]);
  const fitted=useRef(false);
  useLayoutEffect(()=>{
    if(!duration){fitted.current=false;return;}
    if(!fitted.current && viewport.current!.clientWidth>0){fitted.current=true;fit();}
  },[duration,width,fit]);
  const elapsed = formatTimelineTime(time);
  const length = formatTimelineTime(duration);
  const trackEnd = useMemo(() => timelineDuration(ranges), [ranges]);
  const axisWidth = Math.max(width, (Math.max(60000, (props.modelTrackEnd ?? 0) + 5000, duration + 5000, trackEnd + 5000, time + 5000)) * scale / 1000);
  const tick = [.05,.1,.2,.3,.5,1,2,3,5,10,20,50,100].reduce((best,s)=>
    Math.abs(Math.log(s*scale/96))<Math.abs(Math.log(best*scale/96))?s:best,5);
  const ticks = useMemo(() => {
    const labels = [];
    const labelStep = Math.max(1, tick);
    const start = Math.floor(offset / (scale * labelStep)) * labelStep;
    for (let sec = start; sec * scale < Math.min(axisWidth, offset + width + labelStep * scale); sec += labelStep)
      labels.push(<span className="timeline-tick" key={sec} style={{ left: sec * scale }}>{t('timeline.seconds', { seconds: sec })}</span>);
    return labels;
  }, [axisWidth, offset, scale, t, tick, width]);
  const marker = time * scale / 1000;
  const markerStyle = { transform: `translateX(${marker}px)` };
  const { animationLimitPx } = timelinePlayheadWindow(marker, offset, visibleAxisWidth);
  const playbackEnd = props.exportRange?.endMs ?? duration;
  const animationEnd = animationLimitPx === undefined ? undefined : Math.min(playbackEnd, animationLimitPx * 1000 / scale);
  useLayoutEffect(() => {
    if (!playback || animationEnd === undefined || playback.from >= animationEnd) return;
    // Animate on the compositor up to the edge. While scrolling, use the same frame as the ruler.
    const keyframes = [playback.from, animationEnd].map(ms => ({ transform: `translateX(${ms * scale / 1000}px)` }));
    const animations: Animation[] = [];
    for (const element of [timeLabel.current, playhead.current]) {
      if (!element) continue;
      const animation = element.animate(keyframes, { duration: animationEnd - playback.from, fill: 'both' });
      animation.startTime = playback.startedAt;
      animations.push(animation);
    }
    return () => animations.forEach(animation => animation.cancel());
  }, [playback, animationEnd, scale, collapsed]);
  useLayoutEffect(() => {
    const el = viewport.current!;
    const next = timelinePlayheadWindow(marker, el.scrollLeft, visibleAxisWidth).scrollLeft;
    if (visibleAxisWidth > 0 && next !== el.scrollLeft) el.scrollLeft = next;
  }, [marker, visibleAxisWidth, selecting]);
  function snapTime(ms:number, ignore?:string, showHint = true, preserveFraction = false) {
    const points=[0,time,Math.round(ms/(tick*1000))*tick*1000];
    for(const r of ranges) if(r.shot.id!==ignore) points.push(r.start,r.end);
    points.push(...nearestTimelineTimes(props.snapEdges, ms));
    const snapped = snappedTimelineTime(ms, points, 6 * 1000 / scale, preserveFraction);
    if (showHint) setHint(snapped.guide);
    return snapped.time;
  }
  function scrub(clientX: number, alt: boolean) {
    const x = clientX - ruler.current!.getBoundingClientRect().left;
    const ms = Math.max(0, Math.min(axisWidth, x)) / scale * 1000;
    if (alt) {
      props.seekPlayhead(Math.round(ms));
      return;
    }
    const threshold = 6 * 1000 / scale;
    const keys = selecting ? [] : nearestTimelineTimes(playheadKeys, ms);
    const key = keys.find(time => time === ms) ?? snappedTimelineTime(ms, keys, threshold, true).guide;
    if (key !== undefined) {
      setHint(key === ms ? undefined : key);
      props.seekPlayhead(key);
    } else {
      props.seekPlayhead(snapTime(ms));
    }
  }
  function returnToStart() {
    const startMs = props.exportRange?.startMs ?? 0;
    const element = viewport.current;
    props.seekPlayhead(startMs);
    if (element) {
      element.scrollLeft = timelinePlayheadWindow(startMs * scale / 1000, element.scrollLeft, visibleAxisWidth).scrollLeft;
    }
  }
  const group = useClipGroup(batch, visibleKeys, scale, tick * 1000, time, setHint);
  const groupDrag = useRef<ClipGesture>(undefined);
  const movingShots = ranges.filter(r => group.shown.has(shotKey(r.shot.id)));
  const first = movingShots[0];
  const cameraDrag = first && { ids: new Set(movingShots.map(r => r.shot.id)),
    delta: group.shown.get(shotKey(first.shot.id))!.startMs - first.start };
  useTimelineEdit(!!first);
  function cancelGroup() { groupDrag.current?.preview(); groupDrag.current = undefined; }
  const interactions = useTimelineActions({ props, group, moveSelection, snapTime, snapKeyTime: (ms: number, shot: string) => snapTime(ms, shot, true, true) });
  const snapModelTime = useCallback((ms: number, showHint = true) =>
    interactions.current.snapTime(ms, undefined, showHint, true), [interactions]);
  return <section tabIndex={-1} className="camera-timeline" data-locked={props.locked || undefined}
    style={labelWidth ? {'--track-label':'min(50cqw, '+labelWidth+'px)'} as CSSProperties : undefined}
    onPointerUp={()=>setHint(undefined)} onLostPointerCapture={()=>setHint(undefined)}
    data-selecting-export={selecting || undefined} data-collapsed={collapsed} aria-label={t('timeline.title')} onKeyDown={e => {
    if (marquee.box) return;
    if (selecting && e.key === 'Escape') { e.preventDefault(); props.cancelRange(); return; }
    if ((e.target as HTMLElement).closest('input,select,textarea,[role="dialog"],[role="menu"]')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !props.locked && !selecting && !e.repeat &&
        !e.nativeEvent.isComposing && !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      const element = e.target as HTMLElement;
      const id = element.closest<HTMLElement>('[data-shot]')?.dataset.shot;
      const key = id ? shotKey(id) : !element.closest('button,[role=slider],[role=separator]') ? group.selection.values().next().value : undefined;
      if (key) {
        e.preventDefault(); e.stopPropagation(); group.gesture(key)?.commit(); return;
      }
    }

  }}>
    <TimelineHeightHandle collapsed={collapsed} setCollapsed={setCollapsed} busy={props.rangeBusy}/>
    <TimelineLabelDivider value={labelWidth} change={setLabelWidth}/>
    <div className="timeline-scroll" ref={viewport} data-collapsed={collapsed} onScroll={e => setOffset(e.currentTarget.scrollLeft)}>
      <div className="timeline-sheet" style={{ '--axis-width': axisWidth + 'px' } as CSSProperties}>
        <header className="timeline-head">
          <div className="timeline-transport">
            <ViewportTooltip label={t(playback ? 'timeline.pause' : 'timeline.play')}>
              <Button type="button" size="icon-xs" variant="default" className="disabled:pointer-events-auto"
                aria-label={t(playback ? 'timeline.pause' : 'timeline.play')}
                disabled={!props.canPlay} onClick={props.togglePlayback}>
                {playback ? <Equal className="size-[18px] rotate-90" strokeWidth={2} aria-hidden="true" />
                  : <Play fill="currentColor" stroke="none" />}
              </Button>
            </ViewportTooltip>
            <ViewportTooltip label={t('timeline.returnToStart')}>
              <Button type="button" size="icon-xs" variant="ghost" className="disabled:pointer-events-auto"
                aria-label={t('timeline.returnToStart')} disabled={props.rangeBusy} onClick={returnToStart}>
                <SkipBack className="size-[14px]" strokeWidth={2} aria-hidden="true" />
              </Button>
            </ViewportTooltip>
            <output>{length}</output>
          </div>
          <div className="timeline-axis" ref={ruler} role="slider" tabIndex={0} aria-label={t('timeline.playhead')}
            aria-valuemin={0} aria-valuemax={Math.ceil(axisWidth / scale * 1000)} aria-valuenow={Math.round(time)} aria-valuetext={elapsed}
            style={{ '--minor': tick * scale / 10 + 'px' } as CSSProperties}
            onKeyDown={e => {
              const step = e.shiftKey ? 1000 : 1000 / 30;
              const next = { Home: 0, End: duration, ArrowLeft: time - step, ArrowRight: time + step }[e.key];
              if (next !== undefined) { e.preventDefault(); props.seekPlayhead(Math.max(0, Math.round(next))); }
            }} onPointerDown={e => {
              if (e.button !== 0) return;
              const initial = time;
              scrub(e.clientX, e.altKey);
              startScrub(e, {
                threshold: 0,
                move: point => scrub(point.x, point.alt),
                end: () => setHint(undefined),
                cancel: () => {
                  props.seekPlayhead(initial);
                  setHint(undefined);
                }
              });
            }}>
            {ticks}<span className="timeline-time" ref={timeLabel} style={markerStyle}>{elapsed}</span>
          </div>
          <div className="timeline-actions" ref={actions}>
            <ContextMenu.Root>
              <ContextMenu.Trigger render={<input aria-label={t('timeline.zoom')} title={t('timeline.zoom')} type="range"
                min={0} max={Math.log2(1440)} step=".05" value={Math.log2(scale)}
                onChange={e => zoom(2 ** Number(e.target.value))} onDoubleClick={fit} />} />
              <ContextMenu.Portal><ContextMenu.Positioner className="z-50">
                <ContextMenu.Popup className="camera-edit-menu" aria-label={t('timeline.zoom')}>
                  <ContextMenu.Item onClick={fit}>{t('timeline.fitContent')}</ContextMenu.Item>
                </ContextMenu.Popup>
              </ContextMenu.Positioner></ContextMenu.Portal>
            </ContextMenu.Root>
            <ViewportTooltip label={collapseLabel}>
              <Button type="button" size="icon-xs" variant="ghost"
                className="disabled:pointer-events-auto aria-expanded:bg-transparent aria-expanded:hover:bg-muted dark:aria-expanded:hover:bg-muted/50"
                aria-label={collapseLabel} aria-expanded={!collapsed} disabled={selecting && props.rangeBusy}
                onClick={() => {
                  if (selecting) props.cancelRange();
                  setCollapsed(!collapsed);
                }}>
                <TimelineToggleIcon className="size-[14px]" strokeWidth={2} aria-hidden="true" />
              </Button>
            </ViewportTooltip>
          </div>
        </header>
        {!collapsed && <>
          <div className="timeline-track-rows" onPointerDown={marquee.start}>
            {marquee.box && <div className="timeline-marquee" style={marquee.box}/>}
            {!props.previewOnly && row(<button className="timeline-name" aria-expanded={groupOpen} onClick={() => setGroupOpen(!groupOpen)}>
              <TimelineDisclosureIcon expanded={groupOpen} />{t('timeline.cameras')}
            </button>, null, 'timeline-group')}
            <TimelineSnapHint.Provider value={setHint}><TimelineClipGroup.Provider value={group}><TimelineTime.Provider value={time}>
              <TimelineScroll.Provider value={offset}>
                {(props.previewOnly || groupOpen) && <CameraTrackRows cameras={cameras} ranges={ranges} expanded={expanded} setExpanded={setExpanded}
                  scale={scale} axisWidth={axisWidth} dragged={cameraDrag} cancelDrag={cancelGroup}
                  selectedKey={showSelection ? props.selectedKey : undefined} selectedCamera={showSelection ? props.selectedCamera : undefined} captureShotId={props.captureShotId}
                  selection={showSelection ? visibleSelection : noSelectedClips} locked={props.locked} canCapture={props.canCapture}
                  interactions={interactions} targets={props.targets} previewOnly={props.previewOnly}
                  previewKeysLocked={props.previewKeysLocked} renameLocked={props.renameLocked} showSelection={showSelection} />}
              </TimelineScroll.Provider>
              {props.objectRows?.(row, scale, Math.round(axisWidth * 1000 / scale), snapModelTime)}
              {props.lightRows?.(row, scale, Math.round(axisWidth * 1000 / scale), snapModelTime)}
            </TimelineTime.Provider></TimelineClipGroup.Provider></TimelineSnapHint.Provider>
            {props.exportRange && <TimelineExportRange range={props.exportRange} bounds={props.bounds} scale={scale}
              disabled={props.rangeBusy} change={props.changeRange} />}
          </div>
          {hint!==undefined && <i className="timeline-snap-hint" style={{left:'calc(var(--track-label) + var(--axis-inset) + '+hint*scale/1000+'px)'}}/>}
          <i className="timeline-playhead" ref={playhead} style={markerStyle} />
        </>}
      </div>
    </div>
    {!collapsed && props.children}
  </section>;
}

type TrackRowsProps = Pick<TimelineProps, 'cameras' | 'ranges' | 'targets' | 'selectedKey' | 'selectedCamera' | 'selection' |
  'locked' | 'canCapture' | 'previewOnly' | 'previewKeysLocked' | 'renameLocked'> & {
  showSelection: boolean;
  expanded: Set<string>;
  setExpanded: Dispatch<SetStateAction<Set<string>>>;
  scale: number;
  axisWidth: number;
  dragged?: { ids: Set<string>; delta: number };
  cancelDrag(): void;
  captureShotId?: string;
  interactions: RefObject<{
    props: TimelineProps;
    group: ReturnType<typeof useClipGroup>;
    moveSelection(range: ShotRange, delta: number, commit: boolean, snap: boolean): void;
    snapTime(ms: number, ignore?: string): number;
    snapKeyTime(ms: number, shot: string): number;
  }>;
};

const CameraTrackRows = memo(function CameraTrackRows({ cameras, ranges, targets, selectedKey, selectedCamera, selection,
  locked, canCapture, captureShotId, expanded, setExpanded, scale, axisWidth, dragged, cancelDrag, interactions,
  previewOnly, previewKeysLocked, renameLocked, showSelection }: TrackRowsProps) {
  const { t } = useLanguage();
  const [trim, setTrim] = useState<{ id: string; timing: { start: number; end: number }; shifted?: Set<string>; delta: number }>();
  const [renaming, setRenaming] = useState<TimelineNameTarget>();
  useLayoutEffect(() => {
    if (renameLocked) setRenaming(undefined);
  }, [renameLocked]);
  function beginRename(kind: TimelineNameTarget['kind'], id: string) {
    if (!renameLocked && interactions.current.props.renameItem) setRenaming({ kind, id });
  }
  function finishRename(name?: string) {
    setRenaming(undefined);
    if (renaming && name !== undefined) interactions.current.props.renameItem?.(renaming, name);
  }
  function displayed(range: ShotRange) {
    if (trim?.id === range.shot.id) return trim.timing;
    const shift = trim?.shifted?.has(range.shot.id) ? trim.delta : dragged?.ids.has(range.shot.id) ? dragged.delta : 0;
    return shift ? { start: range.start + shift, end: range.end + shift } : range;
  }
  const trackDetails = useMemo(() => {
    const owners = new Map(cameras.map(camera => [camera.id, camera]));
    return new Map(ranges.filter(r => previewOnly || expanded.has(r.shot.cameraId)).map(range => {
      const camera = owners.get(range.shot.cameraId)!;
      return [range.shot.id, {
        summary: cameraTrackSummary(range, camera, targets),
        motion: trackMarkers(range.shot, 'motion'),
        framing: trackMarkers(range.shot, 'framing')
      }];
    }));
  }, [ranges, cameras, expanded, targets, previewOnly]);
  return cameras.map((camera, index) => {
    const open = expanded.has(camera.id);
    const track = ranges.filter(r => r.shot.cameraId === camera.id);
    const visibilityLabel = t(camera.hidden ? 'timeline.showCamera' : 'timeline.hideCamera');
    const stations = stationEndpoints(track);
    function clipLabel(range: ShotRange) {
      const { shot } = range;
      if (shot.name !== undefined) return shot.name;
      if (shot.transition) return t(shot.transition.kind === 'continuous' ? 'timeline.continuousTransition' : 'timeline.whipTransition');
      const station = stations.get(range);
      if (!station) return t('timeline.shotLabel', { number: ranges.indexOf(range) + 1 });
      const { start, end } = station;
      const number = end && !isStationHold(shot) ? `${start.number}-${end.number}` : start.number;
      return t('timeline.stationLabel', { number });
    }
    function clipNameInput(range: ShotRange) {
      if (renaming?.kind !== 'shot' || renaming.id !== range.shot.id || renameLocked) return;
      const { start, end } = displayed(range);
      return <TimelineNameInput key={range.shot.id} name={clipLabel(range)} label={t('timeline.renameShot')}
        style={{ left: start * scale / 1000, width: (end - start) * scale / 1000 }} finish={finishRename}/>;
    }
    function remove() {
      if (!locked) interactions.current.props.clearTrack(camera.id);
    }
    const swatch = cameraPalette[camera.colorSlot ?? index % cameraPalette.length];
    const style = { '--clip-color': swatch.color, '--clip-text': swatch.text } as CSSProperties;
    function toggleExpanded() {
      interactions.current.props.selectCamera(camera.id);
      setExpanded(previous => {
        const next = new Set(previous);
        if (open) next.delete(camera.id);
        else next.add(camera.id);
        return next;
      });
    }
    const nameInput = renaming?.kind === 'camera' && renaming.id === camera.id && !renameLocked
      ? <TimelineNameInput name={camera.name} label={t('timeline.renameCamera')} finish={finishRename}/> : undefined;
    return <Fragment key={camera.id}>
      {previewOnly ? row(nameInput ?? <button type="button" className="timeline-name"
        onDoubleClick={() => beginRename('camera', camera.id)}><TimelineTrackName name={camera.name}/></button>, track.map(range => {
        const input = clipNameInput(range);
        if (input) return input;
        const { shot, start, end } = range;
        const label = clipLabel(range);
        return <button key={shot.id} type="button" className="timeline-clip" aria-label={label}
          aria-pressed={showSelection && captureShotId === shot.id}
          style={{ left: start * scale / 1000, width: (end - start) * scale / 1000 }}
          onClick={() => interactions.current.props.seek(start, shot.id)}
          onDoubleClick={() => beginRename('shot', shot.id)}><span>{label}</span></button>;
      }), '', style) : row(<>
        <TimelineTrackAction action="focus" disabled={locked} onClick={() => interactions.current.props.focusCamera(camera.id)} />
        <TimelineButton tooltip={t(open ? 'timeline.collapseTrack' : 'timeline.expandTrack')} aria-expanded={open} disabled={locked}
          onClick={toggleExpanded}><TimelineDisclosureIcon expanded={open} /></TimelineButton>
        {nameInput ?? <ContextMenu.Root>
          <ContextMenu.Trigger render={<button type="button" className="timeline-name" aria-haspopup="menu" aria-pressed={selectedCamera === camera.id} data-ref-kind="camera" data-ref-id={camera.id} {...trackDrag('camera', camera.id, locked, source => interactions.current.props.reorder(source, camera.id))}
            onKeyDown={event => handleTimelineDelete(event, locked, remove)}
            onClick={()=>interactions.current.props.selectCamera(camera.id)}
            onDoubleClick={() => beginRename('camera', camera.id)} />}><TimelineTrackName name={camera.name} /></ContextMenu.Trigger>
          <ContextMenu.Portal><ContextMenu.Positioner className="z-50">
            <ContextMenu.Popup className="camera-edit-menu" aria-label={camera.name}>
              <ContextMenu.Item disabled={locked || ranges.length >= 256} onClick={() => interactions.current.props.addShot(camera.id)}>
                {t('timeline.addShot')}
              </ContextMenu.Item>
            </ContextMenu.Popup>
          </ContextMenu.Positioner></ContextMenu.Portal>
        </ContextMenu.Root>}
        <TimelineButton className="timeline-row-action" tooltip={visibilityLabel}
          aria-pressed={!camera.hidden} disabled={locked}
          onClick={() => interactions.current.props.toggleTrack(camera.id)}><TimelineVisibilityIcon hidden={camera.hidden} /></TimelineButton>
        <TimelineButton className="timeline-row-action" tooltip={t('timeline.clearTrack')} disabled={locked} onClick={remove}><TimelineClearIcon /></TimelineButton>
        <TimelineTrackAction action="delete" disabled={locked || track.some(range => range.shot.sourceLocked)}
          onClick={() => interactions.current.props.deleteCamera(camera.id)} />
      </>, <TimelineGapLane track={track} scale={scale} locked={locked || ranges.length >= 256}
        fill={(left, right) => interactions.current.props.fillGap(left, right)}>
        {track.map(range => clipNameInput(range) ?? <Clip key={range.shot.id} locate={() => interactions.current.props.focusCamera(camera.id)}
          ranges={ranges} pending={camera.pending} snapTime={(ms, ignore) => interactions.current.snapTime(ms, ignore)} range={range}
          scale={scale} selected={selection.has(range.shot.id) && selectedKey?.shotId !== range.shot.id} locked={locked}
          remove={() => {
            const group = interactions.current.group;
            group.gesture(shotKey(range.shot.id))?.commit();
          }}
          shown={displayed(range)} preview={(timing, shifted, delta = 0) => setTrim(timing ? { id: range.shot.id, timing, shifted, delta } : undefined)}
          cancel={cancelDrag}
          label={clipLabel(range)}
          editName={renameLocked ? undefined : () => beginRename('shot', range.shot.id)}
          select={add=>{
            if (interactions.current.group.choose(shotKey(range.shot.id), !!add)) return;
            const time = interactions.current.props.time;
            interactions.current.props.seek(clickTime({ startMs: range.start, durationMs: range.shot.durationMs }, time), range.shot.id);
          }} move={(delta,commit,snap)=>interactions.current.moveSelection(range,delta,commit,snap)} change={timing=>interactions.current.props.changeTiming(range,timing)}/>)}
      </TimelineGapLane>,
        'timeline-camera timeline-camera-track' + (camera.hidden ? ' muted' : '') + (selectedCamera === camera.id ? ' selected' : ''), style)}
      {(open || previewOnly) && (['motion', 'framing'] as const).map(lane => <Fragment key={lane}>
        {row(<>
          <KeyNavigation label={t(lane === 'motion' ? 'timeline.motionPath' : 'timeline.framing')} times={Array.from(new Set([
            ...(camera.pending ?? []).filter(k => k[lane]).map(k => k.time),
            ...track.flatMap(r => trackDetails.get(r.shot.id)![lane].map(k => r.start + k.at * r.shot.durationMs))
          ])).sort((a, b) => a - b)} seek={ms => {
            const current = interactions.current.props;
            const matches = track.filter(r => trackDetails.get(r.shot.id)![lane].some(k => Math.abs(r.start + k.at*r.shot.durationMs - ms) < 1e-6));
            const owner = matches.find(r => current.selection.has(r.shot.id)) ?? matches[0];
            if (owner) current.selectShotKey(ms, owner.shot.id, lane);
            else current.seekPending(camera, ms, lane);
          }}/>
          {!previewOnly && <TimelineTime.Consumer>{ms => {
            const item = track.find(range => range.shot.id === captureShotId && ms >= range.start && ms <= range.end) ?? shotAt(track, ms);
            if (item?.shot.sourceLocked && ms >= item.start && ms <= item.end) return null;
            return <TimelineButton aria-label={t(lane === 'motion' ? 'timeline.setMotionKeyframe' : 'timeline.setFramingKeyframe')}
              tooltip={t('timeline.setKeyframe')} disabled={!canCapture}
              onClick={() => interactions.current.props.captureKey(camera.id, lane)}><TimelineSetKeyframeIcon /></TimelineButton>;
          }}</TimelineTime.Consumer>}
        </>, <>{(camera.pending ?? []).filter(key => key[lane]).map(key => {
          const pressed = selectedKey?.cameraId === camera.id && !selectedKey.shotId &&
            selectedKey.lane === lane && selectedKey.time === key.time;
          const select = () => interactions.current.props.seekPending(camera, key.time, lane);
          const remove = () => interactions.current.props.editPending(camera.id, lane, key.time);
          if (previewOnly) return <PreviewKeyMarker key={key.time} lane={lane} time={key.time}
            left={key.time * scale / 1000} pressed={pressed} select={select} locked={previewKeysLocked}
            remove={canDeleteFramingPendingKey(camera, track, key.time) ? remove : undefined}/>;
          return <KeyMarker key={key.time} pressed={pressed} lane={lane} at={key.time / (axisWidth * 1000 / scale)} start={0}
            duration={axisWidth * 1000 / scale} scale={scale} locked={locked}
            snapTime={ms => interactions.current.snapTime(ms)} select={select}
            move={at => interactions.current.props.editPending(camera.id, lane, key.time, Math.round(at * axisWidth * 1000 / scale))}
            remove={remove}/>;
        })}{track.map((item, i) => {
          const details = trackDetails.get(item.shot.id)!;
          const markers = details[lane];
          if (!markers.length) return null;
          const { start, end } = displayed(item);
          const previous = track[i - 1], next = track[i + 1];
          const leftGap = previous && trackDetails.get(previous.shot.id)![lane].at(-1)?.at === 1
            ? (start - displayed(previous).end) * scale / 1000 : Infinity;
          const rightGap = next && trackDetails.get(next.shot.id)![lane][0]?.at === 0
            ? (displayed(next).start - end) * scale / 1000 : Infinity;
          return <ShotKeyStrip key={item.shot.id} selectedTime={selectedKey?.shotId === item.shot.id && selectedKey.lane === lane ? selectedKey.time : undefined} range={item} lane={lane} markers={markers}
            previewOnly={previewOnly} previewKeysLocked={previewKeysLocked}
            summary={previewOnly ? undefined : details.summary?.[lane].map(name => t(name)).join(' · ')}
            shownDuration={end - start} startPx={start * scale / 1000} scale={scale} leftGap={leftGap} rightGap={rightGap}
            selected={selection.has(item.shot.id)} locked={locked || !!item.shot.sourceLocked}
            snapTime={ms=>interactions.current.snapKeyTime(ms,item.shot.id)}
            select={at=>interactions.current.props.selectShotKey(item.start + at * item.shot.durationMs, item.shot.id, lane)}
            selectClip={() => interactions.current.props.seek(clickTime({ startMs: item.start, durationMs: item.shot.durationMs }, interactions.current.props.time), item.shot.id)}
            remove={at=>interactions.current.props.deleteKey(item,lane,at)} move={(at,to)=>interactions.current.props.moveKey(item,lane,at,to)}/>;
        })}</>, 'timeline-child timeline-key-row' + (camera.hidden ? ' muted' : ''), style)}
      </Fragment>)}
    </Fragment>;
  });
});
