import { lazy, Suspense } from 'react';
import { Button } from './components/ui/button';
import { useLanguage } from './language';

const LanguageSelect = lazy(() => import('./language-select').then(module => ({ default: module.LanguageSelect })));

interface WelcomePageProps {
  busy: boolean;
  error: string;
  opensProject: boolean;
  onLogin: () => void;
  onSkip: () => void;
}

export function WelcomePage({ busy, error, opensProject, onLogin, onSkip }: WelcomePageProps) {
  const { t } = useLanguage();
  return <main className="relative col-span-full grid min-h-full place-items-center bg-background px-6 py-16">
    <Suspense fallback={null}>
      <LanguageSelect className="absolute right-6 top-5" />
    </Suspense>
    <section aria-labelledby="welcome-title" className="flex w-full max-w-96 flex-col items-center text-center">
      <img src="./brand/popact-logo.png" alt="" width={96} height={96} className="mb-5 size-24 rounded-[8px]" />
      <h1 id="welcome-title" className="text-2xl font-semibold tracking-tight">PopAct</h1>
      <Button size="lg" className="mt-6 w-full" disabled={busy} onClick={onLogin}>{t('session.signIn')}</Button>
      <Button variant="outline" size="lg" className="mt-1 w-full" disabled={busy} onClick={onSkip}>
        {t(opensProject ? 'session.skipToProject' : 'session.skipToHome')}
      </Button>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    </section>
  </main>;
}
