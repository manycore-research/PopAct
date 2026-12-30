import { useEffect, useRef, useState } from 'react';
import type { ClientUpdate } from '../../shared/client-update';
import { Button } from '../components/ui/button';
import { DialogClose, DialogDescription, DialogFooter } from '../components/ui/dialog';
import { useLanguage } from '../i18n/language';

export function useClientUpdate(official: boolean) {
  const [state, setState] = useState<ClientUpdate>({ phase: 'checking' });
  const sequence = useRef(0);
  useEffect(() => {
    if (!official) return;
    const unsubscribe = window.studio.onClientUpdate(next => {
      sequence.current++;
      setState(next);
    });
    return () => { sequence.current++; unsubscribe(); };
  }, [official]);

  async function check() {
    if (!official) return;
    const request = ++sequence.current;
    try {
      const next = await window.studio.checkClientUpdate();
      if (sequence.current === request) setState(next);
    } catch {
      if (sequence.current === request) setState({ phase: 'error' });
    }
  }
  async function install() {
    if (!official) return;
    try { await window.studio.installClientUpdate(); }
    catch { setState({ phase: 'error' }); }
  }
  return { state, check, install };
}

export function ClientUpdatePanel({ state, check, install }: ReturnType<typeof useClientUpdate>) {
  const { t } = useLanguage();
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
      {state.phase === 'error' && <Button onClick={check}>{t('updates.check')}</Button>}
    </DialogFooter>
  </>;
}
