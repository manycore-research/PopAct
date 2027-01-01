import { createContext, useContext, useEffectEvent, useLayoutEffect, useRef } from 'react';

// Target about 96px between snap steps and label every second step.
export function timelineTickStep(scale: number) {
  return [.05,.1,.2,.3,.5,1,2,3,5,10,20,50,100].reduce((best,s)=>
    Math.abs(Math.log(s*scale/96))<Math.abs(Math.log(best*scale/96))?s:best,5);
}

export const TimelineTime = createContext(0);
export const TimelineSnapHint = createContext<((time?: number) => void) | null>(null);

export const TimelineEditActivity = createContext<((active: boolean) => void) | null>(null);

export function useTimelineEdit(active: boolean) {
  const report = useContext(TimelineEditActivity);
  useLayoutEffect(() => {
    if (!active || !report) return;
    report(true);
    return () => report(false);
  }, [active, report]);
}

export const TimelineScroll = createContext(0);
export interface TimelinePlayback { from: number; startedAt: number; rate?: number }

const textInputTypes = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number']);

export function usePlaybackShortcut(canPlay: boolean, togglePlayback: () => void) {
  const handleSpace = useEffectEvent((event: KeyboardEvent) => {
    if (event.code !== 'Space' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'TEXTAREA')) return;
    if (target instanceof HTMLInputElement && textInputTypes.has(target.type)) return;
    if (target instanceof HTMLElement && target.closest('[data-gallery-preview="video"]')) return;
    if (target instanceof HTMLElement && target.closest('.review-controls [aria-haspopup], [role="menu"]')) return;
    if (target instanceof HTMLElement && target.closest('.shooting-panel:not([data-noting]), .preview-camera-picker, [role="listbox"], [role="dialog"], [data-editor-orientation]')) return;

    // Controls can activate on either keydown or keyup.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'keydown' && !event.repeat && canPlay) togglePlayback();
  });
  useLayoutEffect(() => {
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    window.addEventListener('keydown', handleSpace, options);
    window.addEventListener('keyup', handleSpace, options);
    return () => events.abort();
  }, []);
}

export function startPlayback(from: number, rate = 1): TimelinePlayback {
  return { from, startedAt: performance.now(), rate };
}

export function playbackPosition(playback: TimelinePlayback, now: number, end: number) {
  return Math.min(end, Math.round(playback.from + Math.max(0, now - playback.startedAt) * (playback.rate ?? 1)));
}


export function timelinePlayheadWindow(markerPx: number, scrollLeft: number, visibleWidth: number) {
  // Leave room for the time label between the line and the zoom controls.
  const followWidth = Math.max(0, visibleWidth - 31);
  const rightEdge = scrollLeft + followWidth;
  return {
    scrollLeft: Math.min(markerPx, Math.max(scrollLeft, markerPx - followWidth)),
    // Allow for scrollLeft rounding when the line is following the edge.
    animationLimitPx: markerPx >= scrollLeft && markerPx < rightEdge - 1 ? rightEdge : undefined
  };
}

// Row event handlers must use the latest committed edit state even when their graphics are reused.
export function useTimelineActions<T>(actions: T) {
  const latest = useRef(actions);
  useLayoutEffect(() => { latest.current = actions; });
  return latest;
}
