import type { DragEvent } from 'react';

export function reorderTrack<T>(items: T[], id: string, before: string, getId: (item: T) => string | undefined) {
  const from = items.findIndex(item => getId(item) === id);
  const to = items.findIndex(item => getId(item) === before);
  if (from < 0 || to < 0 || from === to) return items;
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function trackDrag(group: string, id: string, locked: boolean, reorder: (source: string) => void) {
  const type = 'studio/track-' + group;
  return {
    draggable: !locked,
    onDragStart: (event: DragEvent) => event.dataTransfer.setData(type, id),
    onDragOver: (event: DragEvent) => { if (!locked && event.dataTransfer.types.includes(type)) event.preventDefault(); },
    onDrop: (event: DragEvent) => {
      if (locked || !event.dataTransfer.types.includes(type)) return;
      event.preventDefault();
      const source = event.dataTransfer.getData(type);
      if (source !== id) reorder(source);
    }
  };
}
