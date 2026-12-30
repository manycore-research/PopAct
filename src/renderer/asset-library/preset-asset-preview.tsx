import { useEffect, useState } from 'react';
import { storedFile } from './asset-storage';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';

export function PresetAssetPreview({ id, light }: { id: string; light: boolean }) {
  const { t } = useLanguage();
  const [settings, setSettings] = useState<string>();
  const [status, setStatus] = useState<'assets.libraryLoadFailed' | 'assets.copied' | 'assets.copyManually'>();
  useEffect(() => {
    let active = true;
    void storedFile(id).then(file => {
      if (!file) throw new Error('Missing scene preset');
      return file.text();
    }).then(text => { if (active) setSettings(text); })
      .catch(() => { if (active) setStatus('assets.libraryLoadFailed'); });
    return () => { active = false; };
  }, [id]);
  return <section aria-label={t(light ? 'light.settings' : 'assets.studioModel')}>
    {settings && <>
      <pre className="mb-2 max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs">{settings}</pre>
      <Button variant="outline" size="sm" onClick={() => {
        void navigator.clipboard.writeText(settings).then(() => setStatus('assets.copied'), () => setStatus('assets.copyManually'));
      }}>{t(light ? 'assets.copyLightSettings' : 'assets.copyModelSettings')}</Button>
    </>}
    <p role="status" className="text-sm">{status ? t(status) : !settings && t('assets.loading')}</p>
  </section>;
}
