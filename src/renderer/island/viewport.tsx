import type { CameraReady } from '../preview/shot-preview';
import { useExitCover } from '../projects/use-exit-cover';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CameraView, DisplayedProject } from '../../shared/project';
import { useLanguage } from '../i18n/language';
import { openSceneEditor } from './editor';

export default function ModelViewport({ project, initialCamera, onCameraReady, onCaptureError }: {
  project: DisplayedProject; initialCamera: CameraView | null; onCameraReady: CameraReady; onCaptureError?(message: string): void;
}) {
  const { t } = useLanguage();
  const canvas = useRef<HTMLCanvasElement>(null);
  const capture = useExitCover(project.projectId);
  const editor = useRef<ReturnType<typeof openSceneEditor> | null>(null);
  const lastView = useRef(initialCamera);
  const legacyIsland = !!project.island;
  const studio = project.modeling?.lighting === 'studio';
  const viewportKey = [legacyIsland, studio].join('/');
  const latest = useRef(project);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [editFailed, setEditFailed] = useState(false);
  const [assetFailed, setAssetFailed] = useState(false);
  useLayoutEffect(() => {
    latest.current = project;
    editor.current?.sync(project);
  }, [project]);
  useEffect(() => {
    if (assetFailed) onCaptureError?.('Could not load a snapshot asset.');
  }, [assetFailed, onCaptureError]);
  useEffect(() => {
    setStatus('loading');
    let active = true;
    try {
      const instance = openSceneEditor(canvas.current!, studio, () => {
        if (active) setEditFailed(true);
      }, setAssetFailed);
      editor.current = instance;
      instance.sync(latest.current, lastView.current);
      capture.current = instance.captureCover;
      onCameraReady(instance.cameraPort);
      setStatus('ready');
    } catch (error) {
      console.error(error);
      onCaptureError?.('Could not initialize the video viewport.');
      setStatus('failed');
    }
    return () => {
      onCameraReady(null);
      capture.current = null;
      active = false;
      if (editor.current) lastView.current = editor.current.readEditorView();
      editor.current?.destroy();
      editor.current = null;
    };
  }, [legacyIsland, studio, capture, onCameraReady]);
  return <section className="relative min-h-0 flex-1 bg-muted" aria-label={t('viewport.title')}>
    <canvas key={viewportKey} ref={canvas} tabIndex={-1} className="absolute inset-0 size-full touch-none" />
    {status !== 'ready' && <p role="status" className="absolute inset-0 grid place-items-center bg-muted text-sm">
      {t(status === 'loading' ? 'viewport.loading' : 'viewport.loadFailed')}
    </p>}
    {editFailed && <button role="alert" className="absolute bottom-10 left-3 rounded bg-card p-2 text-sm" onClick={() => setEditFailed(false)}>
      {t('scene.editNotSaved')}
    </button>}
    {assetFailed && <p role="alert" className="absolute bottom-3 left-3 rounded bg-card p-2 text-sm">{t('assets.previewFailed')}</p>}
  </section>;
}
