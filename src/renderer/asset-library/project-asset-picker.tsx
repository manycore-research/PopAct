import { useEffect, useState } from 'react';
import { AssetThumbnail } from './asset-thumbnail';
import type { LibraryAsset } from './asset-library';
import { storedAssets, subscribeAssets } from './asset-storage';
import { placeableAssets } from './model-library';
import { Dialog, DialogContent, DialogTitle } from '../components/ui/dialog';
import { Empty } from '../components/ui/empty';
import { Input } from '../components/ui/input';
import { useLanguage } from '../i18n/language';

export function ProjectAssetPicker({ busy, locked, error, close, select }: {
  busy: boolean; locked: boolean; error?: string; close(): void; select(asset: LibraryAsset): void;
}) {
  const { t } = useLanguage();
  const [assets, setAssets] = useState<LibraryAsset[]>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let version = 0;
    async function refresh(catalog: Promise<LibraryAsset[]> | LibraryAsset[]) {
      const current = ++version;
      try {
        const models = await placeableAssets(await catalog);
        if (version === current) { setAssets(models); setFailed(false); }
      } catch {
        if (version === current) setFailed(true);
      }
    }
    const unsubscribe = subscribeAssets(refresh);
    void refresh(storedAssets());
    return () => { ++version; unsubscribe(); };
  }, []);
  const matches = assets?.filter(asset => asset.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent className="max-h-[85dvh] overflow-auto sm:max-w-3xl" showCloseButton={!busy}>
      <DialogTitle>{t('projects.libraryModel')}</DialogTitle>
      <Input type="search" value={query} placeholder={t('assets.search')} aria-label={t('assets.search')}
        onChange={event => setQuery(event.target.value)} />
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {failed ? <p role="alert">{t('assets.libraryLoadFailed')}</p>
        : !matches ? <p role="status">{t('assets.loading')}</p>
        : !matches.length ? <Empty title={t(query.trim() ? 'assets.noResults' : 'projects.noPlaceableAssets')} />
        : <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">{matches.map(asset => <li key={asset.id}>
          <button type="button" disabled={busy || locked} onClick={() => select(asset)}
            className="h-full w-full rounded-2xl border bg-card p-3 text-left hover:border-ring focus-visible:outline-ring">
            <AssetThumbnail asset={asset} />
            <span className="mt-3 block truncate font-bold">{asset.name}</span>
          </button>
        </li>)}</ul>}
    </DialogContent>
  </Dialog>;
}
