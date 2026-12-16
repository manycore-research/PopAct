import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { SessionState } from '../shared/session';
import { WelcomePage } from './welcome-page';
import { useLanguage } from './language';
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

  async function update(action: () => Promise<SessionState>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const next = await action();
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
    return update(signIn ? () => window.studio.signIn(language) : window.studio.signOut);
  }
  const error = failed ? t('session.updateFailed') : '';
  if (!session) return <main className="col-span-full grid place-items-center" aria-busy="true"><Spinner /></main>;
  if (welcome && !directNavigation) return <WelcomePage
    opensProject={window.studio.opensStartupProject} busy={busy} error={error}
    onLogin={() => changeSession(true)} onSkip={() => update(window.studio.skipSignIn)} />;
  return <SessionContext.Provider value={{ signedIn: session.kind === 'signed-in',
    account: session.kind === 'signed-in' ? session : null, changeSession }}>
    {children}
    {error && <Suspense fallback={null}>
      <SessionToast role="alert" className="fixed right-4 bottom-4 z-50 max-w-[calc(100%-2rem)] border bg-background text-destructive"
        onClose={() => setFailed(false)}>{error}</SessionToast>
    </Suspense>}
  </SessionContext.Provider>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('Missing SessionProvider');
  return session;
}
