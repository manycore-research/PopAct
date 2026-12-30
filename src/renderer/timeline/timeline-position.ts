import { createContext, useContext, useEffectEvent, useLayoutEffect, useRef } from 'react';

export const TimelineTime = createContext(0);
export const TimelineSnapHint = createContext<((time?: number) => void) | null>(null);
export const TimelineScroll = createContext(0);

export const TimelineEditActivity = createContext<((active: boolean) => void) | null>(null);

export function useTimelineEdit(active: boolean) {
  const report = useContext(TimelineEditActivity);
  useLayoutEffect(() => {
    if (!active || !report) return;
    report(true);
    return () => report(false);
  }, [active, report]);
}

export interface TimelinePlayback { from: number; startedAt: number }

const textInputTypes = new Set(['text', 'search', 'email', 'password', 'tel', 'url', 'number']);

export function usePlaybackShortcut(canPlay: boolean, togglePlayback: () => void) {
  const handleSpace = useEffectEvent((event: KeyboardEvent) => {
    if (event.code !== 'Space' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'TEXTAREA')) return;
    if (target instanceof HTMLInputElement && textInputTypes.has(target.type)) return;
    if (target instanceof HTMLElement && target.closest('[data-gallery-preview="video"]')) return;
    if (target instanceof HTMLElement && target.closest('.shooting-panel, .preview-camera-picker, [role="listbox"], [role="dialog"], [data-editor-orientation]')) return;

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

export function startPlayback(from: number): TimelinePlayback {
  return { from, startedAt: performance.now() };
}

export function playbackPosition(playback: TimelinePlayback, now: number, end: number) {
  return Math.min(end, Math.round(playback.from + Math.max(0, now - playback.startedAt)));
}

export function timelinePlayheadWindow(markerPx: number, scrollLeft: number, visibleWidth: number) {
  // Leave room for the time label between the line and the zoom controls.
  const followWidth = Math.max(0, visibleWidth - 22);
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

export function formatTimelineTime(ms: number) {
  const centiseconds = Math.floor(ms / 10);
  return Math.floor(centiseconds / 6000) + ':' + String(Math.floor(centiseconds / 100) % 60).padStart(2, '0')
    + '.' + String(centiseconds % 100).padStart(2, '0');
}
