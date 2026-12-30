import { BoxIcon, LightbulbIcon } from 'lucide-react';
import { assetFormatLabel, type LibraryAsset } from './asset-library';
import { useLanguage } from '../i18n/language';

export function AssetThumbnail({ asset }: { asset: LibraryAsset }) {
  const { t } = useLanguage();
  const { cover } = asset;
  const isLight = asset.format === 'Light';
  return <div className="relative grid aspect-video place-items-center overflow-hidden rounded-lg bg-muted">
    {cover ? <img src={cover} alt="" loading="lazy" className="size-full object-contain" />
      : isLight ? <LightbulbIcon aria-hidden="true" className="text-muted-foreground"/>
      : asset.byteLength ? <BoxIcon aria-hidden="true" className="text-muted-foreground"/>
      : <span className="text-xs text-muted-foreground">{t('assets.fileMissing')}</span>}
    <span className="absolute top-2 left-2 rounded-md bg-background/90 px-2 py-1 text-xs font-semibold">{assetFormatLabel(asset.format, t)}</span>
  </div>;
}
