import { useEffect, useState } from 'react';
import { codexLaunchError, type CodexLaunch } from '../shared/codex-launch';
import type { QuickStartDraft } from '../shared/quick-start-draft';
import { PlugIcon, SquareCheckIcon } from 'lucide-react';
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
type LocalAgent = typeof localAgents[number];
type Example = typeof examples[number];
type OpenedAgent = { agent: LocalAgent; expiresAt: number };

function HomeAgentSections({ copy, onConnectionPromptCopied }: {
  copy(text: string): Promise<void>;
  onConnectionPromptCopied(): void;
}) {
  const { t } = useLanguage();
  const [confirmWorkBuddy, setConfirmWorkBuddy] = useState(false);
  const [opened, setOpened] = useState<Partial<Record<Example, OpenedAgent>>>({});
  const [codexExample, setCodexExample] = useState<Example>();
  const [launch, setLaunch] = useState<CodexLaunch>({ phase: 'idle' });
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState<{
    agent: LocalAgent;
    example?: Example;
    key: 'home.agentOpenFailed' | 'home.agentConfigFailed';
  } | null>(null);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const timers: number[] = [];
    for (const example of examples) {
      const status = opened[example];
      if (!status) continue;
      const timer = window.setTimeout(() => {
        setOpened(current => current[example] === status ? { ...current, [example]: undefined } : current);
      }, Math.max(0, status.expiresAt - Date.now()));
      timers.push(timer);
    }
    return () => { timers.forEach(timer => window.clearTimeout(timer)); };
  }, [opened]);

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

  async function openAgent(agent: LocalAgent, example?: Example, replace = false) {
    if (opening) return;
    setOpening(true);
    setFailed(null);
    const scenePrompt = example ? t(example) : undefined;
    if (example) setOpened(current => ({ ...current, [example]: undefined }));
    try {
      let draft: QuickStartDraft | undefined;
      if (scenePrompt) {
        const promptKey = agent === 'Codex' ? 'home.codexExamplePrompt'
          : agent === 'WorkBuddy' ? 'home.workBuddyExamplePrompt' : 'home.claudeExamplePrompt';
        draft = { prompt: t(promptKey, { example: scenePrompt }) };
        if (agent === 'Codex') draft.setupPrompt = t('home.codexExampleSetup');
        await copy(scenePrompt);
      }
      if (agent === 'Codex') {
        setCodexExample(example);
        const result = await startCodex(draft, replace);
        if (result.phase !== 'waiting' && result.phase !== 'connected') return;
      } else if (await window.studio.openDesktopAgent(agent, 'home', draft) === 'configFailed') {
        setFailed({ agent, example, key: 'home.agentConfigFailed' });
        return;
      }
      if (example) {
        const status = { agent, expiresAt: Date.now() + 2000 };
        setOpened(current => ({ ...current, [example]: status }));
      }
    } catch {
      setFailed({ agent, example, key: 'home.agentOpenFailed' });
    } finally {
      setOpening(false);
    }
  }

  async function startCodex(draft?: QuickStartDraft, replace = false) {
    setLaunch({ phase: 'opening' });
    try {
      const result = await window.studio.startCodexChat(replace, draft);
      setLaunch(result);
      refresh(value => value + 1);
      return result;
    } catch (error) {
      const result = codexLaunchError('studio', error);
      setLaunch(result);
      return result;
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
    else void openAgent(agent, undefined, agent === 'Codex' && switching);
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
        {!codexExample && codexStatus}
        {!failed?.example && failure}
      </div>
    </section>

    <section className="rounded-2xl border p-5">
      <h2 className="font-heading text-lg font-semibold">{t('home.quickStart')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('home.quickStartHint')}</p>
      <ul className="mt-4 grid gap-2 lg:grid-cols-2">
        {examples.map(example => <li key={example} className="flex flex-col justify-between gap-3 rounded-xl border p-3">
          <span className="select-text leading-relaxed">{t(example)}</span>
          <div role="group" aria-label={t('home.copyAndOpen')}
            className="flex w-fit max-w-full flex-wrap items-center gap-x-1 rounded-2xl bg-secondary px-2 py-1 text-secondary-foreground">
            <span className="px-1 text-sm">{t('home.copyAndOpen')}</span>
            {localAgents.map(agent => {
              const isOpened = opened[example]?.agent === agent;
              return <Button key={agent} variant="ghost" size="sm" className="px-2 font-semibold hover:bg-background"
                disabled={opening || (agent === 'Codex' && launch.phase === 'opening')}
                aria-label={isOpened ? t('home.exampleAgentOpenedLabel', { agent }) : t('home.copyAndOpenAgent', { agent })}
                onClick={() => void openAgent(agent, example)}>
                {isOpened && <SquareCheckIcon aria-hidden="true" />}
                {isOpened ? t('home.exampleAgentOpened') : agent}
              </Button>;
            })}
          </div>
          {codexExample === example && launch.phase === 'error' && codexStatus}
          {failed?.example === example && failure}
        </li>)}
      </ul>
    </section>
    <WorkBuddyLaunchDialog open={confirmWorkBuddy} onOpenChange={setConfirmWorkBuddy}
      onConfirm={() => void openAgent('WorkBuddy')} />
  </>;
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

      <HomeAgentSections copy={copy} onConnectionPromptCopied={() => setNotice({ message: 'home.promptCopied' })} />
    </div>
    {notice && <div className="pointer-events-none fixed inset-x-4 top-4 z-50 flex justify-center">
      <Toast onClose={() => setNotice(null)}>{t(notice.message)}</Toast>
    </div>}
  </SidebarInset>;
}
