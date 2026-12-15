import type { TimelinePreview } from './project';

export function previewPresentation(requested: TimelinePreview['layout'], expanded = false) {
  const captureFromShot = requested === 'shooting';
  const layout = captureFromShot && !expanded ? 'dual' : requested;
  return { layout, captureFromShot } as const;
}

export const DEFAULT_PREVIEW_WIDTH = 320;
export const PREVIEW_INSET = 8;
export const PREVIEW_HEADER_HEIGHT = 36;
export type PreviewResizeEdge = 'right' | 'bottom' | 'corner';

export interface PreviewContentInsets {
  width: number;
  height: number;
}

export function floatingPreviewSize(
  viewport: { width: number; height: number },
  requestedWidth: number,
  aspect: number,
  headerHeight = 0,
  contentInsets: PreviewContentInsets = { width: 0, height: 0 }
) {
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const maxWidth = Math.max(
    0,
    Math.min(
      viewport.width - PREVIEW_INSET * 2,
      (viewport.height - PREVIEW_INSET * 2 - headerHeight - contentInsets.height) * ratio + contentInsets.width
    )
  );
  const minWidth = Math.min(maxWidth, Math.max(headerHeight ? 194 : 114, contentInsets.width + 64 * ratio));
  const width = Math.max(
    minWidth,
    Math.min(maxWidth, Number.isFinite(requestedWidth) ? requestedWidth : DEFAULT_PREVIEW_WIDTH)
  );
  return {
    width,
    height: Math.min(
      Math.max(0, viewport.height - PREVIEW_INSET * 2),
      Math.max(0, width - contentInsets.width) / ratio + headerHeight + contentInsets.height
    )
  };
}

/** The top-left corner stays fixed. Project corner movement onto the composition ratio. */
export function resizePreviewWidth(width: number, aspect: number, edge: PreviewResizeEdge, delta: { x: number; y: number }) {
  if (edge === 'right') return width + delta.x;
  if (edge === 'bottom') return width + delta.y * aspect;
  return width + (delta.x + delta.y / aspect) / (1 + 1 / aspect ** 2);
}
