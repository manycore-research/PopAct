import { Button } from '../components/ui/button';
import { PreviewCaptureIcon } from './preview-toolbar-icons';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { useEffect, useRef, useState } from 'react';
import { useWebDelivery } from '../web-scene/web-delivery';
import type { FrameInput } from '../../shared/frame-render';
import { videoFrameSize } from '../../shared/video-export';
import type { PreviewCamera } from './shooting-preview';
import type { CameraPort } from './shot-preview';

export function useFrameCapture({ projectId, revision, sampleTime, sampleObjects, camera, aspect, port, disabled, onScreenshotFinished }: {
  disabled?: boolean; projectId: string; revision: number; sampleTime: number; camera?: PreviewCamera; aspect: number; port: CameraPort | null;
  sampleObjects(): NonNullable<FrameInput['objects']>;
  onScreenshotFinished(saved: boolean): void;
}) {
  const current = useRef<symbol | null>(null);
  const [busy, setBusy] = useState(false);
  const web = useWebDelivery();
  const unavailable = !!disabled || !camera || !port || !!camera.noFrame;
  useEffect(() => () => { current.current = null; }, []);

  async function save() {
    if (!camera || !port || unavailable || current.current) return;
    const request = Symbol();
    current.current = request;
    setBusy(true);
    let token: Promise<string> | undefined;
    let saved = false;
    try {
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
      if (web) {
        await window.studio.captureWebFrame(input);
        saved = true;
        return;
      }
      token = window.studio.freezeFrame(input);
      const image = (async () => port.exportPng(projectId, revision, view, { ...options, size }))();
      const [id, result] = await Promise.all([token, image]);
      if (!result || !('timing' in result)) throw new Error('FRAME_NOT_READY');
      await window.studio.storeScreenshot(id, result.png);
      saved = true;
    } catch {
      void token?.then(id => window.studio.releaseFrame(id)).catch(() => undefined);
    } finally {
      if (current.current === request) {
        current.current = null;
        setBusy(false);
        onScreenshotFinished(saved);
      }
    }
  }

  return { disabled: unavailable || busy, onClick: () => web ? web.review('png', save) : save() };
}

export function FrameCapture(props: Parameters<typeof useFrameCapture>[0]) {
  const { t } = useLanguage();
  const capture = useFrameCapture(props);
  return <ViewportTooltip label={t('preview.captureFrame')}>
    <Button type="button" variant="ghost" size="icon-xs" className="size-7 disabled:pointer-events-auto"
      {...capture} aria-label={t('preview.captureFrame')}>
      <PreviewCaptureIcon />
    </Button>
  </ViewportTooltip>;
}
