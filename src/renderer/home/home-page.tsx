import { useEffect, useState } from 'react';
import { ChevronRight, PlugIcon, StarIcon, XIcon } from 'lucide-react';
import type { ProjectSummary } from '../../shared/project';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { Button } from '../components/ui/button';
import { SidebarInset } from '../components/ui/sidebar';
import { WindowToast } from '../components/ui/toast';
import { useLanguage } from '../i18n/language';
import type { Message } from '../i18n/locale';
import { useHomeAgents } from '../agents/home-agents';
import { AgentConnectionsPage } from '../agents/agent-connections-page';
import { RecentProjectCards } from '../projects/recent-project-cards';
import { StarInvitationDialog } from '../account/star-invitation-dialog';
import { invitationFinished, visitGitHub } from '../account/star-invitation';


const quickStartGuideBase = 'https://github.com/manycore-research/PopAct/blob/master/docs/quick-start/';

interface Props {
  first: boolean;
  onFinishSetup(): void;
  status: 'loading' | 'failed' | 'ready';
  onRetry(): void;
  recent: ProjectSummary[];
  onOpen(project: ProjectSummary): void;
  onDelete(id: string): Promise<void>;
  onNavigate(page: 'projects'): void;
}

export function HomePage({ first, onFinishSetup, status, onRetry, recent, onOpen, onDelete, onNavigate }: Props) {
  const { language, t } = useLanguage();
  const guideFile = language === 'zh-CN' ? 'README.md' : 'README.en.md';
  const quickStartPrompt = t('home.quickStartPrompt', { url: quickStartGuideBase + guideFile });
  const agents = useHomeAgents();
  const [showAgents, setShowAgents] = useState(false);
  const [showAgentHint, setShowAgentHint] = useState(false);
  const [quiet, setQuiet] = useState(invitationFinished);
  const [notice, setNotice] = useState<{ message: Message } | null>(null);
  useEffect(() => {
    if (first) return;
    void window.studio.reportHomeVisible(true);
    return () => { void window.studio.reportHomeVisible(false); };
  }, [first]);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 2800);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    if (!showAgentHint) return;
    const timeout = window.setTimeout(() => setShowAgentHint(false), 6000);
    return () => window.clearTimeout(timeout);
  }, [showAgentHint]);

  function manage() {
    setShowAgentHint(false);
    setShowAgents(true);
  }

  async function visit() {
    await visitGitHub();
    setQuiet(true);
  }

  async function openGitHub() {
    try {
      await visit();
    } catch {
      setNotice({ message: 'settings.gitHubOpenFailed' });
    }
  }

  async function copyQuickStart() {
    try {
      await navigator.clipboard.writeText(quickStartPrompt);
      setNotice({ message: 'home.quickStartCopied' });
    } catch {
      setNotice({ message: 'home.copyFailed' });
    }
  }

  function enter() {
    if (first) {
      setShowAgentHint(true);
      onFinishSetup();
    }
    setShowAgents(false);
  }

  if (first || showAgents) {
    return <AgentConnectionsPage agents={agents} first={first} onBack={enter} />;
  }

  return <SidebarInset className="workspace-page home-page block">
    <div className="mx-auto grid max-w-[1440px] grid-cols-1 gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Button variant="outline" onClick={manage}>
            <PlugIcon />{t('start.agents')}
            <span className="text-xs text-muted-foreground" role="status">{agents.summary}</span><ChevronRight />
          </Button>
          {showAgentHint && <div className="absolute top-full left-0 z-20 mt-2 flex w-max max-w-[min(26rem,60vw)] items-center gap-2 rounded-xl bg-zinc-900 py-2 pr-2 pl-3 text-sm text-white shadow-md motion-safe:animate-in motion-safe:fade-in">
            <span aria-hidden="true" className="absolute -top-1 left-5 size-2 rotate-45 bg-zinc-900" />
            <span role="status" className="text-balance">{t('start.agentHint')}</span>
            <ViewportTooltip label={t('common.close')}>
              <Button type="button" size="icon-xs" variant="ghost" className="size-5 rounded-full hover:bg-white/15 hover:text-white"
                aria-label={t('common.close')} onClick={() => setShowAgentHint(false)}>
                <XIcon className="size-3.5" />
              </Button>
            </ViewportTooltip>
          </div>}
        </div>
        <Button variant="outline" className="home-github ml-auto" data-quiet={quiet || undefined} onClick={openGitHub}>
          <StarIcon aria-hidden="true" />{t('settings.openGitHub')}
        </Button>
      </div>
      <header className="home-intro relative isolate py-4 text-center">
        <h1 className="font-heading text-2xl font-semibold tracking-tight lg:text-3xl">{t('start.title')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t('start.subtitle')}</p>
      </header>
      <section className="rounded-2xl border p-5">
        <h2 className="font-heading text-lg font-semibold">{t('home.quickStart')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('home.quickStartHint')}</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 rounded-xl border bg-muted p-3 text-sm leading-relaxed wrap-anywhere select-text">
            {quickStartPrompt}
          </p>
          <Button variant="outline" className="shrink-0" onClick={copyQuickStart}>{t('home.quickStartCopy')}</Button>
        </div>
      </section>
      <RecentProjectCards status={status} onRetry={onRetry} recent={recent} onOpen={onOpen} onDelete={onDelete}
        onAll={() => onNavigate('projects')} />
      {status === 'ready' && !quiet && <StarInvitationDialog onVisit={visit} onDismiss={() => setQuiet(invitationFinished())} />}
    </div>
    {notice && <WindowToast onClose={() => setNotice(null)}>{t(notice.message)}</WindowToast>}
  </SidebarInset>;
}
