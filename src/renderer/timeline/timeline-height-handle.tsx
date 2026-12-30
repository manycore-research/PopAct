import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { useLanguage } from '../i18n/language';
import { readPreference, savePreference } from '../lib/preferences';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

const preference = 'studio.timeline.panelHeight.v1';
const minimum = 68;
const maximum = () => Math.max(minimum, Math.floor(window.innerHeight / 2));
const clamp = (value: number) => Math.max(minimum, Math.min(maximum(), Math.round(value)));

interface Drag {
  id: number;
  previousY: number;
  originalHeight: number;
  visualHeight: number;
  wasCollapsed: boolean;
  awaitingExpand: boolean;
}

export function TimelineHeightHandle({ collapsed, setCollapsed, busy }: {
  collapsed: boolean; setCollapsed(value: boolean): void; busy: boolean;
}) {
  const { t } = useLanguage();
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [height, setHeight] = useState(() => {
    const saved = readPreference(preference);
    const value = saved?.trim() ? Number(saved) : NaN;
    return clamp(Number.isFinite(value) ? value : 200);
  });
  const current = useRef(height);
  const [limit, setLimit] = useState(maximum);
  const [collapsedHeight, setCollapsedHeight] = useState(37);

  function resize(value: number) {
    current.current = clamp(value);
    setHeight(current.current);
  }
  useLayoutEffect(() => {
    handle.current!.parentElement!.style.setProperty('--timeline-height', height + 'px');
  }, [height]);
  useLayoutEffect(() => {
    const panel = handle.current!.parentElement!;
    function measure() {
      setLimit(maximum());
      if (current.current > maximum()) resize(maximum());
      if (collapsed) setCollapsedHeight(Math.round(panel.getBoundingClientRect().height));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    window.addEventListener('resize', measure);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); };
  }, [collapsed]);

  const finish = useCallback((commit: boolean) => {
    const active = drag.current;
    if (!active) return;
    drag.current = null;
    if (!commit) {
      resize(active.originalHeight);
      setCollapsed(active.wasCollapsed);
    } else if (!active.awaitingExpand) {
      savePreference(preference, String(current.current));
    }
    const element = handle.current!;
    if (element.hasPointerCapture(active.id)) element.releasePointerCapture(active.id);
  }, [setCollapsed]);
  useLayoutEffect(() => {
    const blur = () => finish(false);
    const key = (e: KeyboardEvent) => {
      if (drag.current && e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        finish(false);
      }
    };
    window.addEventListener('blur', blur);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('blur', blur); window.removeEventListener('keydown', key, true); };
  }, [finish]);

  function move(e: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.id !== e.pointerId) return;
    const delta = active.previousY - e.clientY;
    if (active.awaitingExpand) {
      if (delta < 4) return;
      active.awaitingExpand = false;
      setCollapsed(false);
      resize(active.visualHeight + delta);
    } else {
      resize(current.current + delta);
    }
    active.previousY = e.clientY;
  }
  const label = t('timeline.resizeHeight');
  const atLimit = !collapsed && height >= limit;
  const valueText = (collapsed ? collapsedHeight : height) + 'px';
  return <ViewportTooltip label={atLimit ? t('timeline.maxHeight') : label}>
    <div ref={handle} className="timeline-height-handle" role="separator" tabIndex={0}
      aria-label={label} aria-orientation="horizontal" aria-valuemin={collapsed ? collapsedHeight : minimum} aria-valuemax={limit}
      aria-valuetext={atLimit ? t('timeline.maxHeight') : valueText}
      aria-valuenow={collapsed ? collapsedHeight : height} data-at-limit={atLimit}
      onPointerDown={e => {
        if (e.button !== 0 || drag.current || (collapsed && busy)) return;
        e.preventDefault();
        const visualHeight = e.currentTarget.parentElement!.getBoundingClientRect().height;
        drag.current = { id: e.pointerId, previousY: e.clientY, originalHeight: current.current,
          visualHeight, wasCollapsed: collapsed, awaitingExpand: collapsed };
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move} onPointerUp={e => {
        if (drag.current?.id === e.pointerId) { move(e); finish(true); }
      }}
      onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) finish(false); }}
      onPointerCancel={e => { if (drag.current?.id === e.pointerId) finish(false); }}
      onKeyDown={e => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        if (drag.current) return;
        if (collapsed) {
          if (!busy && e.key === 'ArrowUp') setCollapsed(false);
        } else {
          resize(current.current + (e.key === 'ArrowUp' ? 8 : -8));
          savePreference(preference, String(current.current));
        }
      }}/>
  </ViewportTooltip>;
}
