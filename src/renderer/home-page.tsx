import { useEffect, useState, type ReactNode } from 'react';
import type { DesktopAgent } from '../shared/project';
import { codexLaunchError, type CodexLaunch } from '../shared/codex-launch';
import { CopyIcon, PlugIcon } from 'lucide-react';
import { Button } from './components/ui/button';
import { WorkBuddyLaunchDialog } from './workbuddy-launch-dialog';
import { AgentConnectionDialog } from './agent-connection-dialog';
import { codexLaunchMessage } from './codex-launch-message';
import { HomeHeroStars } from './home-hero-stars';
import { SidebarInset } from './components/ui/sidebar';
import { Toast } from './components/ui/toast';
import { useLanguage } from './language';
import type { Message } from './i18n/locale';

const examples = [
  'home.cosmeticsExample',
  'home.headphonesExample',
  'home.cityExample',
  'home.characterExample'
] as const;

const localAgents = ['Claude Code', 'Codex', 'WorkBuddy'] as const;

function LocalAgentLaunchers({ connection }: { connection: ReactNode }) {
  const { t } = useLanguage();
  const [confirmWorkBuddy, setConfirmWorkBuddy] = useState(false);
  const [launch, setLaunch] = useState<CodexLaunch>({ phase: 'idle' });
  const [opening, setOpening] = useState<DesktopAgent | null>(null);
  const [failed, setFailed] = useState<{ agent: DesktopAgent; key: 'home.agentOpenFailed' | 'home.agentConfigFailed' } | null>(null);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function read() {
      try {
        const state = await window.studio.getCodexLaunch();
        if (!active) return;
        setLaunch(state);
        if (state.phase === 'opening' || state.phase === 'waiting') timer = window.setTimeout(read, 750);
      } catch (error) {
        if (active) setLaunch(codexLaunchError('studio', error));
      }
    }
    void read();
    return () => { active = false; window.clearTimeout(timer); };
  }, [revision]);

  async function openAgent(agent: typeof localAgents[number]) {
    setFailed(null);
    if (agent === 'Codex') return startCodex();
    setOpening(agent);
    try {
      if (await window.studio.openDesktopAgent(agent, 'home') === 'configFailed') {
        setFailed({ agent, key: 'home.agentConfigFailed' });
      }
    } catch {
      setFailed({ agent, key: 'home.agentOpenFailed' });
    } finally {
      setOpening(null);
    }
  }

  async function startCodex() {
    setLaunch({ phase: 'opening' });
    try {
      setLaunch(await window.studio.startCodexChat(launch.phase === 'conflict'));
      refresh(value => value + 1);
    } catch (error) {
      setLaunch(codexLaunchError('studio', error));
    }
  }

  const status = codexLaunchMessage(launch, t);
  return <div className="w-full">
    <ul className="flex flex-wrap items-center gap-3">
      {localAgents.map(agent => {
        const switching = agent === 'Codex' && launch.phase === 'conflict';
        const busy = agent === 'Codex' && (launch.phase === 'opening' || launch.phase === 'waiting');
        return <li key={agent} className="flex items-center gap-2.5 rounded-full bg-muted py-1.5 pr-1.5 pl-3">
          <span className="text-sm font-semibold">{agent}</span>
          <Button variant="secondary" size="sm" className="ml-1 bg-background hover:bg-input"
            disabled={opening !== null || busy}
            aria-label={switching ? t('home.codexSwitch') : t('home.openNamedAgent', { agent })}
            onClick={() => {
              if (agent === 'WorkBuddy') setConfirmWorkBuddy(true);
              else void openAgent(agent);
            }}>
            {t(switching ? 'home.codexSwitch' : 'home.openAgent')}
          </Button>
        </li>;
      })}
      <li>{connection}</li>
    </ul>
    <WorkBuddyLaunchDialog open={confirmWorkBuddy} onOpenChange={setConfirmWorkBuddy}
      onConfirm={() => void openAgent('WorkBuddy')} />
    {status && !failed && !opening && <p role="status" className="mt-2 text-sm whitespace-pre-line wrap-anywhere text-muted-foreground">{status}</p>}
    {failed && <p role="alert" className="mt-2 text-sm text-destructive">{t(failed.key, { agent: failed.agent, file: failed.agent === 'WorkBuddy' ? 'mcp.json' : '.claude.json' })}</p>}
  </div>;
}

export function HomePage() {
  const { t } = useLanguage();
  useEffect(() => {
    void window.studio.reportHomeVisible(true);
    return () => { void window.studio.reportHomeVisible(false); };
  }, []);
  const [notice, setNotice] = useState<{ message: Message } | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 2500);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice({ message: 'home.exampleCopied' });
    } catch {
      setNotice({ message: 'home.copyFailed' });
    }
  }

  return <SidebarInset className="workspace-page block">
    <div className="mx-auto grid max-w-[1440px] gap-4">
      <header className="home-hero">
        <HomeHeroStars />
        <h1 className="px-4 font-heading text-2xl font-semibold tracking-tight lg:text-3xl">{t('home.heroTitle')}</h1>
        <p className="mt-2 px-4 text-sm text-muted-foreground">{t('home.heroDescription')}</p>
      </header>

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5">
        <div>
          <h2 className="font-heading text-lg font-semibold">{t('home.openFromAgent')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('home.openFromAgentHint')}</p>
        </div>
        <LocalAgentLaunchers connection={
          <AgentConnectionDialog onCopied={() => setNotice({ message: 'home.promptCopied' })} trigger={
            <Button variant="default" className="h-[44px]">
              <PlugIcon aria-hidden="true" />{t('home.connectAgent')}
            </Button>
          } />
        } />
      </section>

      <section className="rounded-2xl border p-5">
        <h2 className="font-heading text-lg font-semibold">{t('home.quickStart')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('home.quickStartHint')}</p>
        <ul className="mt-4 grid gap-2 lg:grid-cols-2">
          {examples.map(example => <li key={example} className="flex items-center justify-between gap-3 rounded-xl border p-3">
            <span className="select-text leading-relaxed">{t(example)}</span>
            <Button variant="secondary" size="icon-sm" aria-label={t('home.copyExample', { example: t(example) })}
              title={t('home.copyInstruction')} onClick={() => void copy(t(example))}><CopyIcon aria-hidden="true" /></Button>
          </li>)}
        </ul>
      </section>
    </div>
    {notice && <div className="pointer-events-none fixed inset-x-4 top-4 z-50 flex justify-center">
      <Toast onClose={() => setNotice(null)}>{t(notice.message)}</Toast>
    </div>}
  </SidebarInset>;
}
