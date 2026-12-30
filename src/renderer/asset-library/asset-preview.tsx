import { useEffect, useRef, useState } from 'react';
import { storedFile } from './asset-storage';
import type { LibraryAsset } from './asset-library';
import { useLanguage } from '../i18n/language';
import { Spinner } from '../components/ui/spinner';

export function AssetPreview({ asset }: { asset: LibraryAsset }) {
  const { t } = useLanguage();
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed' | 'missing'>('loading');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 size-full touch-none';
    host.current!.prepend(canvas);
    let dispose: (() => void) | undefined;
    async function open() {
      setState('loading');
      const file = await storedFile(asset.id);
      if (signal.aborted) return;
      if (!file) { setState('missing'); return; }
      if (asset.format !== 'Mesh' && asset.format !== '3DGS') return;
      const { openAssetViewport } = await import('./asset-renderer');
      const viewport = await openAssetViewport(canvas, file, asset.format, signal);
      if (signal.aborted) { viewport.dispose(); return; }
      dispose = viewport.dispose;
      viewport.interact();
      setState('ready');
    }
    void open().catch(() => { if (!signal.aborted) setState('failed'); });
    return () => { controller.abort(); dispose?.(); canvas.remove(); };
  }, [asset.id, asset.format, asset.fileRevision]);
  return <div ref={host} aria-label={t('viewport.title')} className="relative grid aspect-video place-items-center overflow-hidden rounded-lg bg-muted">
    {state === 'ready' && <span className="pointer-events-none absolute right-2 bottom-2 rounded-md bg-background/85 px-2 py-1 text-xs text-foreground">
      {t('assets.orbitHint')}
    </span>}
    {state !== 'ready' && <span role="status" className="relative flex size-full items-center justify-center gap-2 bg-muted p-3 text-center text-sm">
      {state === 'loading' && <Spinner />}{t(state === 'missing' ? 'assets.reselectFile'
        : state === 'failed' ? 'assets.previewFailed' : 'viewport.loading')}
    </span>}
  </div>;
}
