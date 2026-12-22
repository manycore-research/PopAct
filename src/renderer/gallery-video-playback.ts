import type { KeyboardEvent } from 'react';

export function handleGalleryVideoSpace(event: KeyboardEvent<HTMLDivElement>, togglePlayback: () => void) {
  if (event.code !== 'Space' || event.nativeEvent.isComposing) return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;

  // Consume the release as well so a focused button cannot activate.
  event.preventDefault();
  event.stopPropagation();
  if (event.type === 'keydown' && !event.repeat) togglePlayback();
}
