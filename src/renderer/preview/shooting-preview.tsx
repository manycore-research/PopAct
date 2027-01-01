import { Scan } from 'lucide-react';
import { aspectRatio, projectAspectPresets, type ProjectAspect } from '../../shared/shot-aspect';
import { cameraPalette } from '../../shared/camera-palette';
import type { ObjectFrame } from '../../shared/object-animation';
import { FrameCapture } from './frame-capture';
import { previewFrameRate } from './preview-frame-rate';
import {readPreference,savePreference} from '../lib/preferences';
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import {
  PreviewChevronIcon, PreviewExpandIcon, PreviewFloatingIcon,
  PreviewMinimizeIcon, PreviewMultipleIcon, PreviewReopenIcon, PreviewSingleIcon
} from './preview-toolbar-icons';
import type { ShootingView } from '../../shared/camera-focus';
import type { CameraPort, PreviewTile } from './shot-preview';
import {
  DEFAULT_PREVIEW_WIDTH,
  PREVIEW_HEADER_HEIGHT,
  PREVIEW_INSET,
  floatingPreviewSize,
  resizePreviewWidth,
  type PreviewResizeEdge
} from '../../shared/preview-layout';
import { Button } from '../components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Select } from '../components/ui/select';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export interface PreviewCamera {
  id: string;
  name: string;
  view: ShootingView;
  binding?: PreviewTile['binding'];
  colorSlot?: number;
  clipRange?: { start: number; end: number };
  aspect?: number; noFrame?:boolean; hasTrack?:boolean; hasClip?:boolean;
}
export type ViewLayout = 'editor' | 'dual' | 'shooting';

const previewContentPadding = 6;
const aspectOptions = projectAspectPresets.map(value => ({ value, label: value }));

type FrameListeners = Map<string, () => void>;

function PreviewFps({ cameraId, listeners }: { cameraId: string; listeners: FrameListeners }) {
  const { t } = useLanguage();
  const [fps, setFps] = useState(0);
  useLayoutEffect(() => {
    const rate = previewFrameRate();
    listeners.set(cameraId, () => rate.record(performance.now()));
    const timer = window.setInterval(() => setFps(rate.read(performance.now())), 250);
    return () => {
      window.clearInterval(timer);
      listeners.delete(cameraId);
    };
  }, [cameraId, listeners]);
  return <span className="preview-fps">{t('video.frameRateValue', { fps })}</span>;
}

export function ShootingPreview({
  projectId, revision, sampleTime, sampleObjects, cameras,
  current,
  layout,
  setLayout,
  port,
  locked,
  output,
  activeCameraId, chooseCamera, projectAspect, changeAspect, onScreenshotFinished, adjustFraming, suspended
}: {
  projectId: string; revision: number; sampleTime: number; sampleObjects(): ObjectFrame[]; cameras: PreviewCamera[];
  current: PreviewCamera;
  layout: ViewLayout;
  setLayout(value: ViewLayout): void;
  port: CameraPort;
  locked: boolean;
  output: boolean;
  activeCameraId?: string;
  chooseCamera(id: string): void;
  projectAspect: ProjectAspect;
  changeAspect(aspect: ProjectAspect): void;
  onScreenshotFinished(saved: boolean): void;
  adjustFraming?(cameraId: string): void;
  suspended?: boolean;
}) {
  const { t } = useLanguage();
  const panel = useRef<HTMLDivElement>(null);
  const surfaces = useRef(new Map<string, HTMLCanvasElement>());
  const [frameListeners] = useState<FrameListeners>(() => new Map());
  const preference='studio.preview.cameras.v1.'+projectId;
  const [saved] = useState(()=>{try {return JSON.parse(readPreference(preference)??'null');} catch {return null;}});
  const [ids, setIds] = useState<string[] | null>(() => {
    if (!Array.isArray(saved?.ids)) return null;
    // Earlier preferences used an empty list to mean the current camera.
    if (saved.version !== 2 && !saved.ids.length) return null;
    return saved.ids.filter((id: unknown) => typeof id === 'string');
  });
  const [multiple, setMultiple] = useState(saved?.multiple === true);
  useLayoutEffect(() => {
    savePreference(preference, JSON.stringify({ version: 2, ids, multiple }));
  }, [ids, multiple, preference]);
  const [picker, setPicker] = useState(false);
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const [menuCanvases, setMenuCanvases] = useState<HTMLCanvasElement[]>([]);
  const [visibleIds, setVisibleIds] = useState<Set<string>>(new Set());
  const [requestedWidth, setWidth] = useState(DEFAULT_PREVIEW_WIDTH);
  const [space, setSpace] = useState({ width: 640, height: 480 });
  const drag = useRef<{
    width: number;
    x: number;
    y: number;
    edge: PreviewResizeEdge;
  } | null>(null);
  const selection = useMemo(() => ids === null ? [current] : cameras.filter(camera => ids.includes(camera.id)),
    [cameras, ids, current]);
  const multiView = multiple && !output;
  const tiles = useMemo(() => multiView ? selection : [current], [multiView, selection, current]);
  const target = tiles.length === 1 ? tiles[0] : tiles.find(camera => camera.id === activeCameraId);
  const columns = Math.max(1, Math.ceil(Math.sqrt(tiles.length)));
  const rows = Math.max(1, Math.ceil(tiles.length / columns));
  const aspect = aspectRatio(projectAspect);
  const ratio = aspect * columns / rows;
  const insets = {
    width: previewContentPadding * 2 + 4 * (columns - 1),
    height: previewContentPadding * 2 + 4 * (rows - 1)
  };
  const size = floatingPreviewSize(space, requestedWidth, ratio, PREVIEW_HEADER_HEIGHT, insets);
  const { width } = size;
  useLayoutEffect(() => {
    const host = panel.current?.parentElement;
    if (!host) return;
    const update = () => setSpace({ width: host.clientWidth, height: host.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const menuIds = JSON.stringify(cameras.map(c => c.id));
  useLayoutEffect(() => {
    if (!menu || !picker) return;
    const observer = new IntersectionObserver(entries => {
      setMenuCanvases(previous => {
        const next = new Set(previous);
        for (const entry of entries) {
          const canvas = entry.target as HTMLCanvasElement;
          if (entry.isIntersecting) next.add(canvas);
          else next.delete(canvas);
        }
        return [...next];
      });
    }, { root: menu });
    for (const canvas of menu.querySelectorAll('canvas')) observer.observe(canvas);
    return () => { observer.disconnect(); setMenuCanvases([]); };
  }, [menu, menuIds, picker]);
  const tileIds = JSON.stringify(tiles.map((c) => c.id));
  useLayoutEffect(() => {
    const observer = new IntersectionObserver(
      (entries) =>
        setVisibleIds((previous) => {
          const next = new Set(previous);
          for (const entry of entries) {
            const id = (entry.target as HTMLCanvasElement).dataset.camera!;
            if (entry.isIntersecting) next.add(id);
            else next.delete(id);
          }
          return next;
        }),
      { root: panel.current?.querySelector('.preview-tiles') }
    );
    for (const canvas of surfaces.current.values()) observer.observe(canvas);
    return () => observer.disconnect();
  }, [tileIds, layout]);
  useLayoutEffect(() => {
    if (suspended) return;
    const list: PreviewTile[] = tiles.flatMap((c) => {
      const canvas = surfaces.current.get(c.id);
      return !c.noFrame && canvas && (tiles.length === 1 || visibleIds.has(c.id))
        ? [{ canvas, view: c.view, binding: c.binding, aspect, cameraId: c.id, onFrame: frameListeners.get(c.id) }]
        : [];
    });
    const cover = list.find(tile => tile.cameraId === (target ?? current).id) ?? list[0];
    if (cover) cover.cover = true;
    if (picker && !output) {
      for (const canvas of menuCanvases) {
        const camera = cameras.find(c => c.id === canvas.dataset.thumbnail);
        if (camera && !camera.noFrame) list.push({ canvas, view: camera.view, binding: camera.binding, aspect, cameraId: camera.id });
      }
    }
    // A resized canvas needs a fresh frame even if the shooting camera has not moved.
    port.preview(layout === 'editor' ? [] : list);
    return () => port.preview([]);
  }, [port, tiles, target, current, layout, aspect, visibleIds, width, space.width, space.height, picker, output, menuCanvases, cameras, suspended, frameListeners]);
  function startResize(e: PointerEvent<HTMLButtonElement>, edge: PreviewResizeEdge) {
    if (e.button !== 0) return;
    drag.current = { width, x: e.clientX, y: e.clientY, edge };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function resize(e: PointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    if (!state) return;
    const delta = { x: e.clientX - state.x, y: e.clientY - state.y };
    const requested = resizePreviewWidth(state.width, ratio, state.edge, delta);
    setWidth(floatingPreviewSize(space, requested, ratio, PREVIEW_HEADER_HEIGHT, insets).width);
  }
  const floating = layout === 'dual';
  return (
    <div
      ref={panel}
      className="shooting-panel bg-card text-card-foreground shadow-md ring-1 ring-border scheme-light dark:scheme-dark"
      data-layout={layout}
      style={layout === 'shooting' ? undefined : { left: PREVIEW_INSET, top: PREVIEW_INSET, ...(floating && size) }}
    >
      {layout === 'editor' ? (
        <ViewportTooltip label={t('preview.expand')}>
          <Button variant="ghost" size="icon-xs" className="size-7" aria-label={t('preview.expand')} onClick={() => setLayout('dual')}>
            <PreviewReopenIcon />
          </Button>
        </ViewportTooltip>
      ) : (
        <>
          <header>
            <div className="preview-modes" role="group" aria-label={t('preview.viewMode')}>
              <ViewportTooltip label={t('preview.singleCamera')}>
                <Button size="icon-xs" variant="ghost" className="size-7" aria-label={t('preview.singleCamera')}
                  aria-pressed={!multiView} disabled={output}
                  onClick={() => { setMultiple(false); setPicker(false); }}>
                  <PreviewSingleIcon />
                </Button>
              </ViewportTooltip>
              <Popover open={picker && !output} onOpenChange={open => {
                setPicker(open);
                if (open) {
                  setIds(ids ?? [current.id]);
                  setMultiple(true);
                }
              }}>
                <ViewportTooltip label={t('preview.multiCamera')}>
                  <PopoverTrigger render={<Button size="icon-xs" variant="ghost" className="size-7" />}
                    aria-label={t('preview.multiCamera')} aria-pressed={multiView} disabled={output}>
                    <PreviewMultipleIcon />
                  </PopoverTrigger>
                </ViewportTooltip>
                <PopoverContent ref={setMenu} anchor={panel.current?.querySelector('header') ?? undefined} align="start" alignOffset={8} aria-label={t('preview.multiCamera')}
                  className="preview-camera-picker max-h-[min(18rem,var(--available-height))] w-52 max-w-[calc(100vw-1rem)] gap-0.5 overflow-auto rounded-lg p-1.5">
                  <div className="px-2 py-1.5 text-xs font-medium">
                    {t('preview.multiCamera')} · <span className="font-normal text-muted-foreground" aria-live="polite">{t('preview.selectedCount', { count: selection.length })}</span>
                  </div>
                  {cameras.map(c => {
                    const swatch = cameraPalette[c.colorSlot ?? 0];
                    return <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-muted has-[:disabled]:cursor-default">
                      <input type="checkbox" aria-label={c.name} className="accent-[#507df2]" checked={selection.some(camera => camera.id === c.id)}
                        onChange={e => {
                          const selectedIds = selection.map(camera => camera.id);
                          setIds(e.target.checked ? [...selectedIds, c.id] : selectedIds.filter(id => id !== c.id));
                        }} />
                      <canvas data-thumbnail={c.id} aria-hidden="true" hidden={c.noFrame} className="h-8 w-14 rounded-sm object-contain" />
                      {c.noFrame && <span className="grid h-8 w-14 place-content-center text-muted-foreground">{t('timeline.noFrame')}</span>}
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <span className="truncate rounded px-1" style={{ background: swatch.color, color: swatch.text }}>{c.name}</span>
                        <span className="text-muted-foreground">{c.clipRange
                          ? t('preview.clipRange', { start: c.clipRange.start / 1000, end: c.clipRange.end / 1000 })
                          : t('preview.staticCamera')}</span>
                      </span>
                    </label>;
                  })}
                </PopoverContent>
              </Popover>
            </div>
            {!floating && <>
              <Select<ProjectAspect>
                label={t('preview.aspect')}
                value={projectAspect}
                disabled={locked}
                showTooltip header={t('preview.aspectValue')}
                items={aspectOptions}
                onChange={changeAspect}
                trigger={
                  <Button type="button" variant="ghost" size="sm" className="preview-aspect-trigger">
                    <span>{projectAspect}</span>
                    <PreviewChevronIcon />
                  </Button>
                }
              />
              <span className="preview-divider" aria-hidden="true" />
              <FrameCapture projectId={projectId} revision={revision} sampleTime={sampleTime}
                disabled={!target} camera={target ?? current} sampleObjects={sampleObjects} aspect={aspect}
                port={port} onScreenshotFinished={onScreenshotFinished} />
            </>}
            <span className="preview-spacer" />
            <ViewportTooltip label={t(floating ? 'preview.expand' : 'preview.backToEditor')}>
              <Button size="icon-xs" variant="ghost" className="size-7" aria-label={t(floating ? 'preview.expand' : 'preview.backToEditor')}
                onClick={() => setLayout(floating ? 'shooting' : 'dual')}>
                {floating ? <PreviewExpandIcon /> : <PreviewFloatingIcon />}
              </Button>
            </ViewportTooltip>
            {floating && <ViewportTooltip label={t('preview.minimize')}>
              <Button size="icon-xs" variant="ghost" className="size-7" aria-label={t('preview.minimize')} disabled={output} onClick={() => { setPicker(false); setLayout('editor'); }}>
                <PreviewMinimizeIcon />
              </Button>
            </ViewportTooltip>}
          </header>
          <div
            className="preview-tiles" data-count={tiles.length}
            style={{
              '--preview-content-padding': `${previewContentPadding}px`,
              gridTemplateColumns: 'repeat(' + columns + ',minmax(0,1fr))',
              gridTemplateRows: 'repeat(' + rows + ',minmax(0,1fr))'
            } as CSSProperties}
          >
            {!tiles.length && <div className="preview-empty">
              <span>{t('preview.selectedCount', { count: 0 })}</span>
              <Button size="xs" variant="secondary" onClick={() => setPicker(true)}>{t('preview.chooseCameras')}</Button>
            </div>}
            {tiles.map(c => {
              const swatch = cameraPalette[c.colorSlot ?? 0];
              return <div key={c.id} className="preview-tile">
                {c.noFrame && <div role="status" className="preview-no-frame">{t('timeline.noFrame')}</div>}
                <canvas hidden={c.noFrame}
                  data-camera={c.id}
                  aria-label={c.name}
                  ref={(el) => {
                    if (el) surfaces.current.set(c.id, el);
                    else surfaces.current.delete(c.id);
                  }}
                />
                {!c.noFrame && !suspended && <PreviewFps cameraId={c.id} listeners={frameListeners}/>}
                {multiView && <button type="button" className="preview-tile-select" aria-label={c.name}
                  aria-pressed={c.id === activeCameraId} onClick={() => chooseCamera(c.id)}
                  onDoubleClick={() => { chooseCamera(c.id); setMultiple(false); setPicker(false); }}>
                  {tiles.length > 1 && <span title={c.name} className="preview-camera-name truncate rounded px-1.5 py-0.5 font-medium"
                    style={{ background: swatch.color, color: swatch.text }}>{c.name}</span>}
                </button>}
                {adjustFraming && !locked && !output && !c.noFrame &&
                  <div className="preview-adjust-framing framing-pill">
                    <button type="button" onClick={() => adjustFraming(c.id)}>
                      <Scan size={14} aria-hidden="true"/>{t('preview.adjustFraming')}
                    </button>
                  </div>}
              </div>;
            })}
          </div>
          {floating &&
            (['right', 'bottom', 'corner'] as const).map((edge) => (
              <ViewportTooltip key={edge} label={t('preview.resize')}>
                <button
                  type="button"
                  data-edge={edge}
                  className="preview-resize"
                  aria-label={t('preview.resize')}
                  onPointerDown={(e) => startResize(e, edge)}
                  onPointerMove={resize}
                  onLostPointerCapture={() => {
                    drag.current = null;
                  }}
                />
              </ViewportTooltip>
            ))}
        </>
      )}
    </div>
  );
}
