import { useEffect, useState } from 'react';
import { codexLaunchError, type CodexLaunch } from '../shared/codex-launch';
import { PlugIcon } from 'lucide-react';
import Markdown from 'markdown-to-jsx/react';
import englishQuickStart from '../../docs/quick-start/README.en.md';
import chineseQuickStart from '../../docs/quick-start/README.md';
import { Button } from './components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './components/ui/dialog';
import { WorkBuddyLaunchDialog } from './workbuddy-launch-dialog';
import { AgentConnectionDialog } from './agent-connection-dialog';
import { codexLaunchMessage } from './codex-launch-message';
import { HomeHeroStars } from './home-hero-stars';
import { SidebarInset } from './components/ui/sidebar';
import { Toast } from './components/ui/toast';
import { useLanguage } from './language';
import type { Message } from './i18n/locale';

const localAgents = ['Claude Code', 'Codex', 'WorkBuddy'] as const;
type LocalAgent = typeof localAgents[number];

function HomeAgentSection({ onConnectionPromptCopied }: {
  onConnectionPromptCopied(): void;
}) {
  const { t } = useLanguage();
  const [confirmWorkBuddy, setConfirmWorkBuddy] = useState(false);
  const [launch, setLaunch] = useState<CodexLaunch>({ phase: 'idle' });
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState<{
    agent: LocalAgent;
    key: 'home.agentOpenFailed' | 'home.agentConfigFailed';
  } | null>(null);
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

  async function openAgent(agent: LocalAgent, replace = false) {
    if (opening) return;
    setOpening(true);
    setFailed(null);
    try {
      if (agent === 'Codex') {
        await startCodex(replace);
      } else if (await window.studio.openDesktopAgent(agent, 'home') === 'configFailed') {
        setFailed({ agent, key: 'home.agentConfigFailed' });
      }
    } catch {
      setFailed({ agent, key: 'home.agentOpenFailed' });
    } finally {
      setOpening(false);
    }
  }

  async function startCodex(replace: boolean) {
    setLaunch({ phase: 'opening' });
    try {
      const result = await window.studio.startCodexChat(replace);
      setLaunch(result);
      refresh(value => value + 1);
    } catch (error) {
      setLaunch(codexLaunchError('studio', error));
    }
  }

  const codexBusy = launch.phase === 'opening' || launch.phase === 'waiting';
  const switching = launch.phase === 'conflict';
  const status = codexLaunchMessage(launch, t);
  const codexStatus = status && <p role="status" className="mt-2 text-sm whitespace-pre-line wrap-anywhere text-muted-foreground">{status}</p>;
  const failure = failed && <p role="alert" className="mt-2 text-sm text-destructive">{t(failed.key, {
    agent: failed.agent, file: failed.agent === 'WorkBuddy' ? 'mcp.json' : '.claude.json'
  })}</p>;

  function openConnection(agent: LocalAgent) {
    if (agent === 'WorkBuddy') setConfirmWorkBuddy(true);
    else void openAgent(agent, agent === 'Codex' && switching);
  }

  return <>
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5">
      <div>
        <h2 className="font-heading text-lg font-semibold">{t('home.openFromAgent')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('home.openFromAgentHint')}</p>
      </div>
      <AgentConnectionDialog onCopied={onConnectionPromptCopied} trigger={
        <Button variant="default">
          <PlugIcon aria-hidden="true" />{t('home.connectAgent')}
        </Button>
      } />
      <div className="w-full">
        <ul className="flex flex-wrap gap-3">
          {localAgents.map(agent => {
            const switchConnection = agent === 'Codex' && switching;
            return <li key={agent} className="flex items-center gap-2.5 rounded-full bg-muted py-1.5 pr-1.5 pl-3">
              <span className="text-sm font-semibold">{agent}</span>
              <Button variant="secondary" size="sm" className="ml-1 bg-background hover:bg-input"
                disabled={opening || (agent === 'Codex' && codexBusy)}
                aria-label={switchConnection ? t('home.codexSwitch') : t('home.openNamedAgent', { agent })}
                onClick={() => openConnection(agent)}>
                {t(switchConnection ? 'home.codexSwitch' : 'home.openAgent')}
              </Button>
            </li>;
          })}
        </ul>
        {codexStatus}
        {failure}
      </div>
    </section>

    <WorkBuddyLaunchDialog open={confirmWorkBuddy} onOpenChange={setConfirmWorkBuddy}
      onConfirm={() => void openAgent('WorkBuddy')} />
  </>;
}

export function HomePage() {
  const { language, t } = useLanguage();
  const guideLanguage = language === 'zh-CN' ? 'zh-CN' : 'en';
  const guide = guideLanguage === 'zh-CN' ? chineseQuickStart : englishQuickStart;
  const quickStartPrompt = guide.match(/^```text\r?\n([\s\S]+?)\r?\n```$/m)?.[1];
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

  async function copyQuickStart() {
    if (!quickStartPrompt) return;
    try {
      await navigator.clipboard.writeText(quickStartPrompt);
      setNotice({ message: 'home.quickStartCopied' });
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

      <HomeAgentSection onConnectionPromptCopied={() => setNotice({ message: 'home.promptCopied' })} />
      <section className="rounded-2xl border p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <h2 className="font-heading text-lg font-semibold">{t('home.quickStart')}</h2>
          <Dialog>
            <DialogTrigger render={<Button variant="link" size="sm" />}>
              {t('home.quickStartGuide')}
            </DialogTrigger>
            <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
              <DialogTitle className="sr-only">{t('home.quickStartGuide')}</DialogTitle>
              <div lang={guideLanguage} className="space-y-3 pr-6 text-sm leading-relaxed select-text
                [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:font-semibold
                [&_li+li]:mt-1 [&_ul]:list-disc [&_ul]:pl-5
                [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:whitespace-pre-wrap [&_pre]:wrap-anywhere">
                <Markdown options={{ wrapper: null, disableParsingRawHTML: true }}>{guide}</Markdown>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        <p className="mt-1 text-sm text-muted-foreground">{t('home.quickStartHint')}</p>
        {quickStartPrompt && <div className="mt-4 flex items-center gap-3">
          <p className="min-w-0 flex-1 rounded-xl border bg-muted p-3 text-sm leading-relaxed wrap-anywhere whitespace-pre-line select-text">
            <span lang={guideLanguage}>{quickStartPrompt}</span>
          </p>
          <Button variant="outline" onClick={() => void copyQuickStart()}>{t('home.quickStartCopy')}</Button>
        </div>}
      </section>
    </div>
    {notice && <div className="pointer-events-none fixed inset-x-4 top-4 z-50 flex justify-center">
      <Toast onClose={() => setNotice(null)}>{t(notice.message)}</Toast>
    </div>}
  </SidebarInset>;
}
