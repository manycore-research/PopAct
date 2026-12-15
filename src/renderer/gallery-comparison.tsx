import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { ChevronsLeftRight, Pause, Play } from 'lucide-react';
import { galleryFrameResolution, type GalleryItem } from '../shared/frame-render';
import { Badge } from './components/ui/badge';
import { Button } from './components/ui/button';
import { DialogContent, DialogTitle } from './components/ui/dialog';
import { useFrameImage } from './gallery-media-viewer';
import { handleGalleryVideoSpace, linkGalleryVideos } from './gallery-video-playback';
import { useLanguage } from './language';

interface ComparisonProps {
  local: ReactNode;
  render: ReactNode;
  localSpecs?: string;
  renderSpecs?: string;
  aspect: number;
  video?: boolean;
  error?: boolean;
  loading?: boolean;
  controls?: ReactNode;
  onTogglePlayback?: () => void;
}

function Comparison({ local, render, localSpecs, renderSpecs, aspect, video, error, loading, controls, onTogglePlayback }: ComparisonProps) {
  const { t } = useLanguage();
  const [split, setSplit] = useState(50);
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const localLabels = useRef<HTMLDivElement>(null);
  const renderLabels = useRef<HTMLDivElement>(null);
  const [labelWidths, setLabelWidths] = useState({ local: 50, render: 50 });

  useEffect(() => {
    const left = localLabels.current;
    const right = renderLabels.current;
    if (!surface || !left || !right) return;
    const resize = new ResizeObserver(() => {
      const width = surface.getBoundingClientRect().width;
      if (!width) return;
      setLabelWidths({
        local: left.getBoundingClientRect().width * 100 / width,
        render: right.getBoundingClientRect().width * 100 / width,
      });
    });
    resize.observe(surface);
    resize.observe(left);
    resize.observe(right);
    return () => resize.disconnect();
  }, [surface]);

  function move(event: PointerEvent<HTMLButtonElement>) {
    const bounds = surface?.getBoundingClientRect();
    if (bounds?.width) setSplit(Math.min(100, Math.max(0, (event.clientX - bounds.left) * 100 / bounds.width)));
  }

  function handleSpace(event: KeyboardEvent<HTMLDivElement>) {
    if (onTogglePlayback) handleGalleryVideoSpace(event, onTogglePlayback);
  }

  const labelsClass = 'pointer-events-none absolute top-2 flex w-max max-w-1/2 flex-wrap gap-1 px-2';
  const badgeClass = 'max-w-full bg-black/70 text-white';
  return <DialogContent data-gallery-preview={video ? 'video' : 'image'}
    onKeyDownCapture={handleSpace} onKeyUpCapture={handleSpace}
    className="w-fit max-w-[96vw] gap-3 rounded-xl p-4 sm:max-w-[96vw]">
    <DialogTitle>{t('gallery.compare')}</DialogTitle>
    <div ref={setSurface} className="relative isolate overflow-hidden rounded-md bg-black"
      style={{ aspectRatio: aspect, width: `min(88vw, calc((85dvh - 6rem) * ${aspect}))` }}>
      <div className="absolute inset-0">{local}</div>
      <div className="absolute inset-0 bg-black" style={{ clipPath: `inset(0 0 0 ${split}%)` }}>{render}</div>
      <div ref={localLabels} className={labelsClass + ' left-0'} style={{ visibility: split >= labelWidths.local ? 'visible' : 'hidden' }}>
        <Badge className={badgeClass}><span className="truncate">{t(video ? 'gallery.localVideo' : 'gallery.localImage')}</span></Badge>
        {localSpecs && <Badge className={badgeClass + ' tabular-nums'}><span className="truncate">{localSpecs}</span></Badge>}
      </div>
      <div ref={renderLabels} className={labelsClass + ' right-0 justify-end'}
        style={{ visibility: split <= 100 - labelWidths.render ? 'visible' : 'hidden' }}>
        <Badge className={badgeClass}><span className="truncate">{t('gallery.keRender')}</span></Badge>
        {renderSpecs && <Badge className={badgeClass + ' tabular-nums'}><span className="truncate">{renderSpecs}</span></Badge>}
      </div>
      {error || loading ? <div className="absolute inset-0 grid place-items-center bg-black/80 text-white">
        {error ? <span role="alert">{t(video ? 'video.playFailed' : 'render.imageLoadFailed')}</span> :
          <span role="status">{t('common.loading')}</span>}
      </div> :
        <button type="button" role="slider" aria-label={t('gallery.divider')} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(split)} style={{ left: split + '%' }}
          className="group/divider absolute inset-y-0 flex w-8 -translate-x-1/2 touch-none cursor-ew-resize items-center justify-center text-white before:absolute before:inset-y-0 before:w-0.5 before:bg-white focus-visible:outline-none"
          onPointerDown={event => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            move(event);
          }}
          onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event); }}
          onKeyDown={event => {
            switch (event.key) {
              case 'ArrowLeft': setSplit(Math.max(0, split - 1)); break;
              case 'ArrowRight': setSplit(Math.min(100, split + 1)); break;
              case 'Home': setSplit(0); break;
              case 'End': setSplit(100); break;
              default: return;
            }
            event.preventDefault();
          }}>
          <ChevronsLeftRight className="relative size-8 rounded-full border-2 bg-black/65 p-1 group-focus-visible/divider:outline-2 group-focus-visible/divider:outline-offset-2 group-focus-visible/divider:outline-white" />
        </button>}
    </div>
    {controls}
  </DialogContent>;
}

const mediaClass = 'size-full select-none object-contain';

export function GalleryFrameComparison({ local, render }: { local: GalleryItem; render: GalleryItem }) {
  const { t } = useLanguage();
  const left = useFrameImage(local, false);
  const right = useFrameImage(render, false);
  return <Comparison aspect={local.width / local.height} error={left.failed || right.failed} loading={!left.src || !right.src}
    localSpecs={galleryFrameResolution(local)} renderSpecs={galleryFrameResolution(render)}
    local={left.src && <img src={left.src} alt={t('gallery.localImage')} draggable={false} className={mediaClass} onError={() => left.setFailed(true)} />}
    render={right.src && <img src={right.src} alt={t('gallery.keRender')} draggable={false} className={mediaClass} onError={() => right.setFailed(true)} />} />;
}

export function GalleryVideoComparison({ localSrc, renderSrc, localSpecs, renderSpecs }: {
  localSrc: string;
  renderSrc: string;
  localSpecs: string;
  renderSpecs: string;
}) {
  const { t } = useLanguage();
  const [local, setLocal] = useState<HTMLVideoElement | null>(null);
  const [render, setRender] = useState<HTMLVideoElement | null>(null);
  const playback = useRef<ReturnType<typeof linkGalleryVideos> | null>(null);
  const progress = useRef<HTMLInputElement>(null);
  const [state, setState] = useState({ time: 0, duration: 0, playing: false });
  const [aspect, setAspect] = useState(16 / 9);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!local || !render) return;
    const transport = linkGalleryVideos(local, render, setState, () => setFailed(true));
    playback.current = transport;
    return () => {
      transport.dispose();
      playback.current = null;
    };
  }, [local, render]);
  useLayoutEffect(() => {
    if (progress.current) progress.current.valueAsNumber = state.time;
  }, [state]);
  useEffect(() => {
    if (!local || !state.playing) return;
    const video = local;
    let frame: number;
    function updateProgress() {
      const range = progress.current;
      if (range && !video.paused) {
        range.valueAsNumber = Math.min(video.currentTime, state.duration);
      }
      frame = requestAnimationFrame(updateProgress);
    }
    frame = requestAnimationFrame(updateProgress);
    return () => cancelAnimationFrame(frame);
  }, [local, state.duration, state.playing]);

  function togglePlayback() {
    if (!failed && state.duration) playback.current?.toggle();
  }

  return <Comparison video onTogglePlayback={togglePlayback} aspect={aspect} error={failed} loading={!state.duration}
    localSpecs={localSpecs} renderSpecs={renderSpecs}
    local={<video ref={setLocal} src={localSrc} muted playsInline preload="auto" className={mediaClass}
      onLoadedMetadata={({ currentTarget }) => {
        if (currentTarget.videoHeight) setAspect(currentTarget.videoWidth / currentTarget.videoHeight);
      }} />}
    render={<video ref={setRender} src={renderSrc} muted playsInline preload="auto" className={mediaClass} />}
    controls={<div className="flex items-center gap-3">
      <Button size="icon-sm" variant="ghost" aria-label={t(state.playing ? 'timeline.pause' : 'timeline.play')}
        disabled={failed || !state.duration} onClick={togglePlayback}>
        {state.playing ? <Pause /> : <Play />}
      </Button>
      <input ref={progress} type="range" min={0} max={state.duration} step="any" defaultValue={0} disabled={failed || !state.duration}
        aria-label={t('timeline.playhead')} className="min-w-0 flex-1 accent-primary"
        onInput={event => playback.current?.seek(event.currentTarget.valueAsNumber)} />
    </div>} />;
}
