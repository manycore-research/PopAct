import { useState, type PointerEvent } from 'react';
import { shotKey, objectKey, lightKey } from '../../shared/timeline-clips';
import { useTimelineDrag, type TimelineDragPoint } from './timeline-pointer-drag';

interface Rectangle { left: number; top: number; width: number; height: number }

export function useTimelineMarquee(previous: Set<string>, disabled: boolean, select: (keys: Set<string>) => void) {
  const startDrag = useTimelineDrag(disabled);
  const [preview, setPreview] = useState<{ box: Rectangle; selection: Set<string> }>();
  function start(event: PointerEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (disabled || event.button !== 0 || !target.closest('.timeline-lane') || target.closest('button,input,select,label,[role="menu"]')) return;
    const rows = event.currentTarget;
    rows.closest('section')?.focus({ preventScroll: true });
    const x = event.clientX, y = event.clientY;
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const scroll = rows.closest('.timeline-scroll')!;
    const bounds = scroll.getBoundingClientRect();
    const head = scroll.querySelector('.timeline-head')!;
    const minY = head.getBoundingClientRect().bottom;
    const minX = head.querySelector('.timeline-axis')!.getBoundingClientRect().left + scroll.scrollLeft;
    function read(point: TimelineDragPoint) {
      const left = Math.min(x - point.scrollX, point.x), right = Math.max(x - point.scrollX, point.x);
      const top = Math.min(y - point.scrollY, point.y), bottom = Math.max(y - point.scrollY, point.y);
      const box = { left: Math.max(left, minX), top: Math.max(top, minY),
        width: Math.max(0, Math.min(bounds.right, right) - Math.max(minX, left)), height: Math.max(0, Math.min(bounds.bottom, bottom) - Math.max(minY, top)) };
      const selection = new Set(additive ? previous : []);
      for (const el of rows.querySelectorAll<HTMLElement>('[data-shot],[data-character-clip],[data-character-path],[data-light-start]')) {
        if (el.matches?.(':disabled')) continue;
        const rect = el.getBoundingClientRect();
        if (left > rect.right || right < rect.left || top > rect.bottom || bottom < rect.top) continue;
        if (el.dataset.shot) selection.add(shotKey(el.dataset.shot));
        else if (el.dataset.lightStart !== undefined && el.dataset.refOwner) selection.add(lightKey({ id: el.dataset.refOwner, startMs: Number(el.dataset.lightStart) }));
        else if (el.dataset.refOwner) {
          const ref = { id: el.dataset.refOwner, clipId: el.dataset.characterClip, segmentId: el.dataset.characterPath };
          selection.add(objectKey(ref));
        }
      }
      return { box, selection };
    }
    startDrag(event, {
      threshold: 4, scroll: 'both',
      move: point => setPreview(read(point)),
      end: point => {
        setPreview(undefined);
        select(point.moved ? read(point).selection : new Set());
      },
      cancel: () => setPreview(undefined)
    });
  }
  return { start, ...preview };
}
