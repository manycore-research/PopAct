import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { FrameInput } from '../shared/frame-render';
import { videoFrameSize, type VideoFramePng } from '../shared/video-export';
import type { PreviewCamera } from './shooting-preview';
import type { CameraPort } from './shot-preview';
import { Button } from './components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from './components/ui/popover';
import { PreviewCaptureIcon } from './preview-toolbar-icons';
import { useLanguage } from './language';
import { ViewportTooltip } from './viewport-controls/viewport-tooltip';

type Capture = { token: Promise<string>; image: Promise<VideoFramePng> };

export function FrameCapture({ projectId, revision, sampleTime, sampleObjects, camera, aspect, port, disabled, onScreenshotSaved }: {
  disabled?: boolean; projectId: string; revision: number; sampleTime: number; camera: PreviewCamera; aspect: number; port: CameraPort;
  sampleObjects(): NonNullable<FrameInput['objects']>;
  onScreenshotSaved(): void;
}) {
  const { t } = useLanguage();
  const current = useRef<Capture | null>(null);
  const [capture, setCapture] = useState<Capture | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [error, setError] = useState('');
  function release() {
    const old = current.current;
    current.current = null;
    if (old) void old.token.then(id => window.studio.releaseFrame(id)).catch(() => undefined);
  }
  useEffect(() => release, []);
  function close() {
    release();
    setCapture(null);
  }
  function open() {
    if (current.current) return;
    const lens = port.read();
    const view = { ...camera.view, fov: camera.view.fov ?? lens.fov, near: camera.view.near ?? lens.near,
      far: camera.view.far ?? Math.max(lens.far ?? 1000, camera.view.distance * 2) };
    const objects = sampleObjects();
    const options = { view, objects, aspect, shotAspect: aspect, resolution: 1080 as const, sceneTimeMs: sampleTime };
    const native = videoFrameSize(options, 1, 1);
    const scale = Math.min(1, 4500 / Math.max(native.width, native.height));
    const size = { width: Math.max(2, 2 * Math.round(native.width * scale / 2)),
      height: Math.max(2, 2 * Math.round(native.height * scale / 2)) };
    const input = { projectId, revision, sampleTime, cameraId: camera.id, cameraName: camera.name, view, objects, ...size };
    const image = (async () => {
      const result = await port.exportPng(projectId, revision, view, { ...options, size });
      if (!result || !('timing' in result)) throw new Error('FRAME_NOT_READY');
      return result;
    })();
    const token = window.studio.freezeFrame(input);
    // Either choice may be abandoned while login or GPU encoding is in flight.
    void image.catch(() => undefined);
    void token.catch(() => undefined);
    current.current = { token, image };
    setError('');
    setCapture(current.current);
  }
  async function save() {
    if (!capture || submitting.current) return;
    submitting.current = true; setBusy(true); setError('');
    try {
      const { png } = await capture.image;
      await window.studio.storeScreenshot(await capture.token, png);
      close();
      onScreenshotSaved();
    } catch {
      setError(t('render.captureFailed'));
    } finally { submitting.current = false; setBusy(false); }
  }
  return <Popover open={!!capture} onOpenChange={next => {
    if (next) open();
    else if (!submitting.current && !busy) close();
  }}>
    <ViewportTooltip label={t('preview.captureFrame')}>
      <PopoverTrigger render={<Button variant="ghost" size="icon-xs" className="size-7 disabled:pointer-events-auto" />}
        disabled={disabled || camera.noFrame} aria-label={t('preview.captureFrame')}>
        <PreviewCaptureIcon />
      </PopoverTrigger>
    </ViewportTooltip>
    {capture && <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1rem)] gap-3 rounded-2xl p-5">
        <div className="flex items-center justify-between">
          <PopoverTitle>{t('preview.captureFrame')}</PopoverTitle>
          <ViewportTooltip label={t('common.close')}>
            <Button variant="ghost" size="icon-xs" className="disabled:pointer-events-auto" disabled={busy}
              aria-label={t('common.close')} onClick={close}><X /></Button>
          </ViewportTooltip>
        </div>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <div className="flex justify-end gap-2 border-t pt-3">
          <Button variant="outline" disabled={busy} onClick={close}>{t('common.cancel')}</Button>
          <Button disabled={busy} onClick={save}>{t('render.capture')}</Button>
        </div>
    </PopoverContent>}
  </Popover>;
}
