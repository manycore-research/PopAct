import { useLayoutEffect, useRef, useState } from 'react';
import { useLanguage } from '../i18n/language';
import { readPreference, removePreference, savePreference } from '../lib/preferences';

const key = 'studio.timeline.labelWidth.v1';
export function TimelineLabelDivider({ value, change }: { value?: number; change(v?: number): void }) {
  const { t } = useLanguage();
  const ref = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  const drag = useRef<{ id: number; original?: number; start: number; x: number; last: number } | null>(null);
  const clamp = (n: number) => Math.min(Math.max(216, Math.round(n)), 560, ref.current!.parentElement!.clientWidth / 2);
  useLayoutEffect(() => {
    const container = ref.current!.parentElement!;
    const measure = () => setAvailable(container.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    measure();
    const saved = Number(readPreference(key));
    if (saved > 0) change(Math.max(216, saved));
    const cancel = () => {
      if (drag.current) {
        change(drag.current.original);
        drag.current = null;
      }
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancel();
    };
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape);
    return () => {
      observer.disconnect();
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape);
    };
  }, [change]);
  const maximum = Math.min(560, Math.floor(available / 2));
  const measured = Math.min(maximum, value ?? Math.min(340, Math.max(216, Math.round(available / 6))));
  return (
    <div
      aria-valuemin={Math.min(216, maximum)}
      aria-valuemax={maximum}
      aria-valuenow={measured}
      ref={ref}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t('timeline.resizeTrackLabels')}
      className="timeline-label-divider"
      onDoubleClick={() => {
        change(undefined);
        removePreference(key);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const width = clamp(ref.current!.offsetLeft + (e.key === 'ArrowRight' ? 8 : -8));
        change(width);
        savePreference(key, String(width));
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        drag.current = {
          id: e.pointerId,
          original: value,
          start: e.currentTarget.offsetLeft,
          x: e.clientX,
          last: e.currentTarget.offsetLeft
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d?.id === e.pointerId) {
          d.last = clamp(d.start + e.clientX - d.x);
          change(d.last);
        }
      }}
      onPointerUp={(e) => {
        if (drag.current?.id === e.pointerId) {
          savePreference(key, String(drag.current.last));
          drag.current = null;
        }
      }}
      onLostPointerCapture={() => {
        if (drag.current) {
          change(drag.current.original);
          drag.current = null;
        }
      }}
    />
  );
}
