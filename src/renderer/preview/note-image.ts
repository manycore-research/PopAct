import { visiblePixels, type NoteFrame, type NoteSurface } from './note-surface';
import type { NoteImage } from '../../shared/shot-notes';

function displayedCanvas(frame: NoteFrame) {
  return Array.from(document.querySelectorAll<HTMLCanvasElement>('canvas[data-camera]'))
    .find(canvas => canvas.dataset.camera === frame.cameraId && canvas.clientWidth && canvas.clientHeight &&
      Number(canvas.dataset.noteRevision) === frame.revision && Number(canvas.dataset.noteTime) === frame.timeMs);
}

// Clone marks before waiting for an asynchronous capture. Native pixels
// must still be copied synchronously before the next animation frame.
export async function captureNoteImage(frame: NoteFrame, noteId: string, count: number,
  surface?: NoteSurface): Promise<NoteImage | undefined> {
  const layer = Array.from(document.querySelectorAll<SVGSVGElement>('svg[data-note-image]'))
    .find(svg => svg.dataset.noteImage === noteId && svg.clientWidth);
  const marks = layer?.querySelectorAll(':scope > [data-draft-mark]');
  // Never present a partial multi-view drawing as complete.
  if ((marks?.length ?? 0) !== count) return;
  let svg: SVGSVGElement | undefined;
  if (layer && (count || layer.querySelector('[data-note-reference]'))) {
    svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 ' + layer.clientWidth + ' ' + layer.clientHeight);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('color', '#287bff');
    for (const child of layer.querySelectorAll(':scope > [data-draft-mark], :scope > [data-note-reference]'))
      svg.appendChild(child.cloneNode(true));
    // A light keyline keeps short arrows visible over dark or textured subjects.
    const outline = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    for (const original of svg.querySelectorAll('path[stroke="currentColor"]')) {
      const path = outline.appendChild(original.cloneNode(true) as SVGPathElement);
      path.setAttribute('stroke', 'white');
      path.setAttribute('stroke-width', String(Number(path.getAttribute('stroke-width')) + 2));
    }
    outline.setAttribute('opacity', '.9');
    svg.prepend(outline);
  }
  const pixels = surface ? await surface.capture?.(frame) : undefined;
  const source = surface ? pixels?.source : displayedCanvas(frame);
  if (!source) return;
  const rect = visiblePixels(pixels ?? { source });
  if (!rect) return;
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1280 / Math.max(rect.width, rect.height));
  canvas.width = Math.max(1, Math.round(rect.width * scale));
  canvas.height = Math.max(1, Math.round(rect.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (pixels?.crop) ctx.drawImage(source, rect.left, rect.top, rect.width, rect.height, 0, 0, canvas.width, canvas.height);
  else ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (svg) {
    svg.setAttribute('width', String(canvas.width));
    svg.setAttribute('height', String(canvas.height));
    const ink = new Image();
    ink.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    await ink.decode();
    ctx.drawImage(ink, 0, 0);
  }
  const data = canvas.toDataURL('image/jpeg', .86).split(',')[1];
  return data && data.length <= 1398100 ? { noteId, data } : undefined;
}
