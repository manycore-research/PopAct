import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import type { CameraPort } from './shot-preview';
import { dragPreview, initialPreviewPose, zoomPreview, type ObjectPreviewPose } from './object-preview-pose';
import { useLanguage } from './language';

export const ObjectPreviewContext = createContext<CameraPort['inspectObject']>(undefined);

export function bindPreviewInput(canvas: HTMLCanvasElement, update: (pose: ObjectPreviewPose) => void) {
  let pose = initialPreviewPose;
  let drag: { id: number; x: number; y: number; pan: boolean } | undefined;
  const events = new AbortController();
  const options = { signal: events.signal };
  canvas.addEventListener('contextmenu', event => event.preventDefault(), options);
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    event.stopPropagation();
    const { deltaMode, deltaY } = event;
    const pixels = deltaY * (deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvas.clientHeight : 1);
    const next = zoomPreview(pose, pixels);
    if (next === pose) return;
    pose = next;
    update(pose);
  }, { ...options, passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (drag || !event.isPrimary || event.button > 2) return;
    event.preventDefault();
    event.stopPropagation();
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, pan: event.button !== 0 || event.shiftKey };
  }, options);
  canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const dx = (event.clientX - drag.x) / Math.max(1, canvas.clientWidth);
    const dy = (event.clientY - drag.y) / Math.max(1, canvas.clientHeight);
    drag.x = event.clientX;
    drag.y = event.clientY;
    pose = dragPreview(pose, drag.pan, dx, dy);
    update(pose);
  }, options);
  function finish(event: PointerEvent) {
    if (event.pointerId === drag?.id) drag = undefined;
  }
  canvas.addEventListener('pointerup', finish, options);
  canvas.addEventListener('pointercancel', finish, options);
  canvas.addEventListener('lostpointercapture', finish, options);
  canvas.addEventListener('dblclick', event => {
    event.stopPropagation();
    pose = initialPreviewPose;
    update(pose);
  }, options);
  return () => events.abort();
}

export function ObjectPreview({ id, name, kind }: { id: string; name: string; kind: string }) {
  const inspect = useContext(ObjectPreviewContext);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [bindingType, setBindingType] = useState<string>();
  const { t } = useLanguage();
  useLayoutEffect(() => {
    if (!inspect || !canvas.current) return;
    setFailed(false);
    setBindingType(undefined);
    const preview = inspect(id, canvas.current, setFailed, setBindingType);
    const unbind = bindPreviewInput(canvas.current, preview.update);
    return () => {
      unbind();
      preview.dispose();
    };
  }, [inspect, id]);

  if (!inspect) return null;
  return <div className="relative aspect-video w-full shrink-0 select-none overflow-hidden rounded-lg bg-muted">
    <canvas ref={canvas} role="img" aria-label={name} title={t('inspector.objectPreviewHelp')}
      className="absolute inset-0 size-full cursor-grab touch-none active:cursor-grabbing" />
    {failed && <div className="absolute inset-0 grid place-items-center bg-muted text-muted-foreground">
      {t('assets.previewFailed')}
    </div>}
    <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[11px] leading-4 text-white">
      {bindingType ?? kind}
    </span>
  </div>;
}
