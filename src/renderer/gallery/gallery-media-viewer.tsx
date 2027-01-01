import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type Ref } from 'react';
import { X } from 'lucide-react';
import type { GalleryItem } from '../../shared/frame-render';
import { Toast } from '../components/ui/toast';
import { Button } from '../components/ui/button';
import { DialogClose, DialogContent, DialogTitle } from '../components/ui/dialog';
import { handleGalleryVideoSpace } from './gallery-video-playback';
import { useLanguage } from '../i18n/language';

export function useFrameImage({ id, projectId }: GalleryItem, thumbnail: boolean) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setSrc('');
    setFailed(false);
    window.studio.readFrameImage(id, thumbnail, projectId)
      .then(url => { if (active) setSrc(url); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [id, projectId, thumbnail]);
  return { src, failed, setFailed };
}

export function FrameThumbnail({ item }: { item: GalleryItem }) {
  const { t } = useLanguage();
  const { src, failed, setFailed } = useFrameImage(item, true);
  if (failed) return <span role="alert">{t('render.imageLoadFailed')}</span>;
  return src ? <img src={src} alt={item.cameraName} className="size-full object-cover" onError={() => setFailed(true)} /> : null;
}

const minZoom = 0.25;
const maxZoom = 8;
const clampZoom = (zoom: number) => Math.max(minZoom, Math.min(maxZoom, zoom));

interface PreviewMedia {
  kind: 'image' | 'video';
  title: string;
  src: string;
  aspect?: number;
  loadFailed?: boolean;
}

interface PreviewSize {
  width: number;
  height: number;
}

const initialView = { zoom: 1, x: 0, y: 0 };

function mediaLayout(area: PreviewSize, aspect: number, view: typeof initialView) {
  const width = Math.min(area.width, area.height * aspect) * 0.85 * view.zoom;
  const height = width / aspect;
  const left = (area.width - width) / 2 + view.x;
  const top = (area.height - height) / 2 + view.y;
  return { left, top, width, height };
}

// Crop the video pixels at the viewport edges so its native controls stay on screen.
function visibleVideoStyle(area: PreviewSize, rect: ReturnType<typeof mediaLayout>) {
  const { left, top, width, height } = rect;
  if (!width || !height) return rect;
  const cropLeft = Math.max(0, -left);
  const cropTop = Math.max(0, -top);
  const cropRight = Math.max(0, left + width - area.width);
  const cropBottom = Math.max(0, top + height - area.height);
  return {
    left: left + cropLeft,
    top: top + cropTop,
    width: Math.max(0, width - cropLeft - cropRight),
    height: Math.max(0, height - cropTop - cropBottom),
    objectViewBox: `inset(${100 * cropTop / height}% ${100 * cropRight / width}% ${100 * cropBottom / height}% ${100 * cropLeft / width}%)`
  };
}

function MediaCanvas({ media, onClose, videoRef }: { media: PreviewMedia; onClose(): void; videoRef: Ref<HTMLVideoElement> }) {
  const { t } = useLanguage();
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const dragged = useRef(false);
  const [view, setView] = useState(initialView);
  const [size, setSize] = useState<PreviewSize>({ width: 0, height: 0 });
  const [aspect, setAspect] = useState(media.aspect ?? 16 / 9);
  const [failed, setFailed] = useState(false);
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const ownedFullscreen = useRef(false);
  const closeOnFullscreenExit = useEffectEvent(onClose);

  useEffect(() => {
    const area = viewport.current;
    if (!area) return;
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    resize.observe(area);
    return () => resize.disconnect();
  }, []);

  useEffect(() => {
    const area = viewport.current;
    if (!area || !media.src || media.loadFailed || failed) return;
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      event.preventDefault();
      const bounds = area.getBoundingClientRect();
      const x = event.clientX - bounds.left - bounds.width / 2;
      const y = event.clientY - bounds.top - bounds.height / 2;
      let pixels = event.deltaY;
      if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) pixels *= 16;
      if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) pixels *= bounds.height;
      setView(previous => {
        const zoom = clampZoom(previous.zoom * Math.exp(-pixels * 0.002));
        const ratio = 1 - zoom / previous.zoom;
        const { width, height } = mediaLayout(bounds, aspect, previous);
        const dx = Math.max(-width / 2, Math.min(width / 2, x - previous.x));
        const dy = Math.max(-height / 2, Math.min(height / 2, y - previous.y));
        return { zoom, x: previous.x + ratio * dx, y: previous.y + ratio * dy };
      });
    };
    area.addEventListener('wheel', wheel, { passive: false });
    return () => area.removeEventListener('wheel', wheel);
  }, [aspect, failed, media.src, media.loadFailed]);

  useEffect(() => {
    const sync = () => {
      // Chromium can consume Esc to exit fullscreen before the preview receives a keydown.
      if (document.fullscreenElement || !ownedFullscreen.current) return;
      ownedFullscreen.current = false;
      closeOnFullscreenExit();
    };
    document.addEventListener('fullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      if (ownedFullscreen.current && document.fullscreenElement === document.documentElement) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  async function toggleFullscreen() {
    setFullscreenFailed(false);
    const wasOwned = ownedFullscreen.current;
    try {
      if (document.fullscreenElement) {
        ownedFullscreen.current = false;
        await document.exitFullscreen();
      } else {
        ownedFullscreen.current = true;
        await document.documentElement.requestFullscreen();
        if (!viewport.current && document.fullscreenElement) await document.exitFullscreen();
      }
    } catch {
      ownedFullscreen.current = wasOwned && document.fullscreenElement === document.documentElement;
      setFullscreenFailed(true);
    }
  }

  const rect = mediaLayout(size, aspect, view);
  return <div ref={viewport} className="relative grid size-full touch-none place-items-center overflow-hidden overscroll-none"
    onDoubleClick={event => {
      if (!(event.target instanceof HTMLImageElement || event.target instanceof HTMLVideoElement)) return;
      event.preventDefault();
      void toggleFullscreen();
    }}
    onPointerDown={event => {
      dragged.current = false;
      if (!event.isPrimary || event.button !== 0) return;
      const target = event.target;
      if (!(target instanceof HTMLImageElement || target instanceof HTMLVideoElement)) return;
      // Leave pointer gestures over the native transport bar to the video player.
      if (target instanceof HTMLVideoElement && event.clientY >= target.getBoundingClientRect().bottom - 56) return;
      drag.current = { x: event.clientX, y: event.clientY, left: view.x, top: view.y };
      target.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (!drag.current || !event.isPrimary) return;
      const dx = event.clientX - drag.current.x;
      const dy = event.clientY - drag.current.y;
      if (!dragged.current && Math.hypot(dx, dy) < 3) return;
      dragged.current = true;
      const x = drag.current.left + dx;
      const y = drag.current.top + dy;
      setView(previous => ({ ...previous, x, y }));
    }}
    onClickCapture={event => {
      if (!dragged.current) return;
      event.preventDefault();
      event.stopPropagation();
    }}
    onLostPointerCapture={() => { drag.current = null; }}>
    <DialogClose tabIndex={-1} aria-label={t('common.close')} className="absolute inset-0 size-full bg-transparent" />
    {failed || media.loadFailed ? <span role="alert">{t(media.kind === 'image' ? 'render.imageLoadFailed' : 'video.playFailed')}</span> :
      media.kind === 'video' ? <video ref={videoRef} controls playsInline controlsList="nofullscreen" src={media.src}
        aria-label={media.title} className="absolute max-w-none cursor-grab object-fill outline-hidden active:cursor-grabbing"
        style={visibleVideoStyle(size, rect)}
        onLoadedMetadata={({ currentTarget }) => {
          if (currentTarget.videoHeight) setAspect(currentTarget.videoWidth / currentTarget.videoHeight);
        }}
        onError={() => setFailed(true)} /> :
        media.src && <img src={media.src} alt={media.title} draggable={false} style={rect}
          className="absolute max-w-none cursor-grab select-none active:cursor-grabbing"
          onLoad={({ currentTarget }) => setAspect(currentTarget.naturalWidth / currentTarget.naturalHeight)}
          onError={() => setFailed(true)} />}
    {fullscreenFailed && <div className="absolute inset-x-4 top-4 flex justify-center">
      <Toast role="alert" onClose={() => setFullscreenFailed(false)}>{t('gallery.fullscreenFailed')}</Toast>
    </div>}
  </div>;
}

export function GalleryFrameViewer({ item, onClose }: { item: GalleryItem; onClose(): void }) {
  const { src, failed } = useFrameImage(item, false);
  return <GalleryMediaViewer kind="image" title={item.cameraName} src={src} aspect={item.width / item.height} loadFailed={failed} onClose={onClose} />;
}

export function GalleryMediaViewer({ onClose, ...media }: PreviewMedia & { onClose(): void }) {
  const { t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement>(null);

  function handleVideoSpace(event: KeyboardEvent<HTMLDivElement>) {
    if (media.kind !== 'video') return;
    handleGalleryVideoSpace(event, () => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
    });
  }

  return <DialogContent data-gallery-preview={media.kind} showCloseButton={false}
    onKeyDownCapture={event => {
      handleVideoSpace(event);
      if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}
    onKeyUpCapture={handleVideoSpace}
    className="block h-dvh max-w-none overflow-hidden rounded-none bg-black/75 p-0 text-white shadow-none ring-0 sm:max-w-none dark:ring-0">
    <DialogTitle className="sr-only">{media.title}</DialogTitle>
    <MediaCanvas media={media} onClose={onClose} videoRef={videoRef} />
    <DialogClose render={<Button variant="ghost" size="icon" aria-label={t('common.close')}
      className="absolute top-4 right-4 bg-black/30 text-white hover:bg-black/60 hover:text-white [html[data-platform=win32]_&]:top-12" />}>
      <X />
    </DialogClose>
  </DialogContent>;
}
