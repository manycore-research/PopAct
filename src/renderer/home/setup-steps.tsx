import { lazy, Suspense } from 'react';
import { homeAgents } from '../../shared/home-agents';
import { Spinner } from '../components/ui/spinner';
import { Globe } from 'lucide-react';
import { useLanguage } from '../i18n/language';

const LanguageSelect = lazy(() => import('../i18n/language-select').then(module => ({ default: module.LanguageSelect })));

export const setupPageClass = 'setup-page col-span-full flex min-h-0 flex-col items-center overflow-y-auto bg-background';

export function SetupSteps() {
  const { t } = useLanguage();
  return <header className="flex w-full flex-col items-center gap-(--setup-gap) text-center">
    <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
      <h1 id="welcome-title" className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
        <img src="./brand/popact-logo.png" alt="" className="size-8 rounded-lg" />PopAct
      </h1>
      <div className="relative">
        <Globe className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Suspense fallback={<span className="block h-7 w-28" />}><LanguageSelect id="welcome-language" className="h-7 w-28 gap-1 rounded-full border-zinc-300 pr-2 pl-8 text-xs shadow-none dark:border-zinc-600" /></Suspense>
      </div>
    </div>
    <p className="h-10 max-w-lg line-clamp-2 text-sm leading-5 text-balance text-muted-foreground">
      {t('start.agentHelp')}
    </p>
  </header>;
}

export function AgentMark({ name }: { name: string }) {
  return <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-sm font-semibold" aria-hidden="true">
    {name === 'Codex' ? '⌘' : name === 'Claude Code' ? '✳' : name[0]}
  </span>;
}

export function CheckingAgent({ name }: { name: string }) {
  const { t } = useLanguage();
  return <div className="flex items-center gap-3 rounded-2xl border bg-card px-4 py-3">
    <AgentMark name={name} />
    <span className="flex-1 font-semibold">{name}</span>
    <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner />{t('start.checking')}
    </span>
  </div>;
}

export function AgentSetupLoading() {
  return <main className={setupPageClass} aria-busy="true">
    <section className="grid w-full max-w-lg shrink-0 gap-(--setup-gap)">
      <SetupSteps />
      <div className="setup-agents grid gap-2">
        {homeAgents.map(name => <CheckingAgent key={name} name={name} />)}
      </div>
    </section>
  </main>;
}
