import { useEffect, useState } from 'react';
import { Button } from '../components/ui/button';
import { DialogDescription, DialogFooter } from '../components/ui/dialog';
import { useLanguage } from '../i18n/language';

export function VideoDirectorySettings() {
  const { t } = useLanguage();
  const [directory, setDirectory] = useState('');
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    window.studio.videoDirectory().then(path => { if (active) setDirectory(path); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function choose() {
    setBusy(true);
    setFailed(false);
    try { setDirectory(await window.studio.chooseVideoDirectory()); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return <>
    <DialogDescription className="select-text break-all rounded-xl bg-muted p-3 text-foreground">{directory}</DialogDescription>
    {failed && <p role="alert" className="text-xs text-destructive">{t('settings.videoDirectoryFailed')}</p>}
    <DialogFooter><Button disabled={busy} onClick={choose}>{t('settings.changeFolder')}</Button></DialogFooter>
  </>;
}
