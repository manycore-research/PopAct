import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { luxRealHostnames, type LuxRealRegion, type SessionState } from '../shared/session';
import { WelcomePage } from './welcome-page';
import { useLanguage } from './language';
import { Button } from './components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogTitle } from './components/ui/dialog';
import { Spinner } from './components/ui/spinner';

const SessionToast = lazy(() => import('./components/ui/toast').then(module => ({ default: module.Toast })));

const SessionContext = createContext<{
  signedIn: boolean;
  account: Extract<SessionState, { kind: 'signed-in' }> | null;
  changeSession: (signedIn: boolean) => Promise<void>;
} | null>(null);

export function SessionProvider({ children, directNavigation }: { children: ReactNode; directNavigation: boolean }) {
  const { language, t } = useLanguage();
  const [session, setSession] = useState<SessionState | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sitePicker, setSitePicker] = useState<{
    resolve: (region?: LuxRealRegion) => void;
    recommendedRegion?: LuxRealRegion;
  } | null>(null);
  const pending = useRef(false);

  useEffect(() => {
    let active = true;
    let receivedUpdate = false;
    const unsubscribe = window.studio.onSessionChanged(state => {
      receivedUpdate = true;
      setSession(state);
      setWelcome(false);
      setFailed(false);
    });
    window.studio.readSession().then(state => {
      if (active && !receivedUpdate) {
        setSession(state);
        setWelcome(state.kind === 'welcome' && !window.studio.startsOnHome);
      }
    }).catch(() => {
      if (active && !receivedUpdate) {
        setFailed(true);
        setSession({ kind: 'welcome' });
        setWelcome(true);
      }
    });
    return () => { active = false; unsubscribe(); };
  }, []);

  async function update(action: () => Promise<SessionState | undefined>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const next = await action();
      if (!next) return;
      setSession(next);
      setWelcome(wasWelcome => wasWelcome && next.kind === 'welcome');
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function changeSession(signIn: boolean) {
    if (!signIn) return update(window.studio.signOut);
    return update(async () => {
      const region = await new Promise<LuxRealRegion | undefined>(resolve => {
        setSitePicker({ resolve });
        void window.studio.recommendLoginRegion().then(recommendedRegion => {
          setSitePicker(picker => picker?.resolve === resolve ? { ...picker, recommendedRegion } : picker);
        }).catch(() => { /* The site buttons remain available if the suggestion cannot be loaded. */ });
      });
      if (region) return window.studio.signIn(language, region);
    });
  }

  function finishSiteSelection(region?: LuxRealRegion) {
    sitePicker?.resolve(region);
    setSitePicker(null);
  }

  const error = failed ? t('session.updateFailed') : '';
  if (!session) return <main className="col-span-full grid place-items-center" aria-busy="true"><Spinner /></main>;
  return <SessionContext.Provider value={{ signedIn: session.kind === 'signed-in',
    account: session.kind === 'signed-in' ? session : null, changeSession }}>
    {welcome && !directNavigation ? <WelcomePage
      opensProject={window.studio.opensStartupProject} busy={busy} error={error}
      onLogin={() => changeSession(true)} onSkip={() => update(window.studio.skipSignIn)} /> : <>
      {children}
      {error && <Suspense fallback={null}>
        <SessionToast role="alert" className="fixed right-4 bottom-4 z-50 max-w-[calc(100%-2rem)] border bg-background text-destructive"
          onClose={() => setFailed(false)}>{error}</SessionToast>
      </Suspense>}
    </>}
    <Dialog open={sitePicker !== null} onOpenChange={open => { if (!open) finishSiteSelection(); }}>
      <DialogContent showCloseButton={false} className="sm:max-w-sm">
        <DialogTitle className="text-center">{t('session.chooseSite')}</DialogTitle>
        <div className="grid gap-2">
          {(['cn', 'global'] as const).map(region => <Button key={region} size="lg"
            variant={sitePicker?.recommendedRegion === region ? 'default' : 'secondary'}
            onClick={() => finishSiteSelection(region)}>{luxRealHostnames[region]}</Button>)}
          <DialogClose render={<Button size="lg" variant="outline" />}>{t('common.cancel')}</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  </SessionContext.Provider>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('Missing SessionProvider');
  return session;
}
