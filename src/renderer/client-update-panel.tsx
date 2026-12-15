import { useEffect, useState } from 'react';
import type { ClientUpdate } from '../shared/client-update';
import { Button } from './components/ui/button';
import { DialogClose, DialogDescription, DialogFooter } from './components/ui/dialog';
import { useLanguage } from './language';

export function ClientUpdatePanel() {
  const { t } = useLanguage();
  const [state, setState] = useState<ClientUpdate>({ phase: 'checking' });
  useEffect(() => {
    let received = false;
    const unsubscribe = window.studio.onClientUpdate(next => {
      received = true;
      setState(next);
    });
    void window.studio.checkClientUpdate().then(next => {
      if (!received) setState(next);
    }).catch(() => setState({ phase: 'error' }));
    return () => { received = true; unsubscribe(); };
  }, []);

  function retry() {
    void window.studio.checkClientUpdate().catch(() => setState({ phase: 'error' }));
  }
  function install() {
    void window.studio.installClientUpdate().catch(() => setState({ phase: 'error' }));
  }
  function message() {
    switch (state.phase) {
      case 'checking': return t('updates.checking');
      case 'current': return t('updates.current');
      case 'error': return t('updates.failed');
      case 'unconfigured': return t('updates.notConfigured');
      case 'unsupported': return t('updates.unsupported');
      case 'downloading': return t('updates.downloading', state);
      case 'ready': return t('updates.ready', state);
      case 'installing': return t('updates.installing');
    }
  }
  return <>
    <DialogDescription>{t('updates.installedVersion', { version: window.studio.releaseVersion })}</DialogDescription>
    <p role="status">{message()}</p>
    {state.phase === 'downloading' && <progress className="w-full" aria-label={t('updates.title')} value={state.percent} max={100} />}
    <DialogFooter>
      <DialogClose render={<Button variant="outline" />}>{t('common.close')}</DialogClose>
      {state.phase === 'ready' && <Button onClick={install}>{t('updates.restartInstall')}</Button>}
      {state.phase === 'error' && <Button onClick={retry}>{t('updates.check')}</Button>}
    </DialogFooter>
  </>;
}
