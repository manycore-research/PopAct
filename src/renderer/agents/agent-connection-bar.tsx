import { useRef, useState, type ReactNode } from 'react';
import { Ellipsis, MessagesSquare, Plug } from 'lucide-react';
import type { AgentConnection } from '../../shared/project';
import { codexLaunchError, type CodexLaunch } from '../../shared/codex-launch';
import { codexLaunchMessage } from './codex-launch-message';
import { WorkBuddyLaunchDialog } from './workbuddy-launch-dialog';
import { AgentConnectionDialog } from './agent-connection-dialog';
import { agentConnectionPrompt, projectConnectionText } from './agent-connection-prompt';
import { Button } from '../components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

const statusKeys = { connected: 'agent.connected', connecting: 'agent.connecting', disconnected: 'agent.disconnected' } as const;

const badgeClass = 'relative h-8 max-w-full justify-start gap-2 rounded-full py-0 pr-3 pl-[3px] text-xs font-normal';
const iconClass = 'grid size-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground';
const indicatorClass = {
  connected: 'bg-green-500',
  disconnected: 'bg-red-600',
  connecting: 'animate-spin border-2 border-muted-foreground border-t-transparent bg-card motion-reduce:animate-none'
} as const;

export function AgentConnectionBar({ projectId, connections, draftAgent, draftId, draft, selectDraft }: {
  projectId: string;
  connections: AgentConnection[] | null;
  draftAgent?: AgentConnection;
  draftId?: string;
  draft?: ReactNode;
  selectDraft?(name?: string): void;
}) {
  const { t } = useLanguage();
  const [confirmWorkBuddy, setConfirmWorkBuddy] = useState(false);
  function statusLabel(agent: AgentConnection) {
    if (agent.connectedSessions > 1) return t('agent.connectedSessions', { agent: agent.name, count: agent.connectedSessions });
    return t(statusKeys[agent.state], { agent: agent.name });
  }
  const bar = useRef<HTMLDivElement>(null);
  const agents = connections ?? [];
  const [overflow, setOverflow] = useState(false);
  const [details, setDetails] = useState<string | null>(null);
  const [copy, setCopy] = useState<'copied' | 'failed'>();
  const [failed, setFailed] = useState<CodexLaunch | 'home.agentOpenFailed' | 'home.agentConfigFailed'>();
  const [conflict, setConflict] = useState<string>();
  const [opening, setOpening] = useState(false);
  function show(name: string) {
    setOverflow(false);
    setDetails(name);
    setCopy(undefined);
    setFailed(undefined);
    setConflict(undefined);
  }
  async function reconnect(name: string, replace = false) {
    if (opening) return;
    show(name);
    if (name !== 'Codex' && name !== 'WorkBuddy' && name !== 'Claude Code') return;
    setOpening(true);
    const projectPrompt = projectConnectionText(t, 'agent.projectConnectionTarget', { projectId });
    try {
      if (name === 'Codex') {
        const launch = await window.studio.startCodexChat(replace, projectPrompt);
        if (launch.phase === 'conflict') { setConflict(launch.location); return; }
        if (launch.phase === 'error' || launch.phase === 'expired') { setFailed(launch); return; }
      } else if (await window.studio.openDesktopAgent(name, undefined, projectPrompt) === 'configFailed') {
        setFailed('home.agentConfigFailed');
        return;
      }
      setDetails(null);
    } catch (error) {
      setFailed(name === 'Codex' ? codexLaunchError('studio', error) : 'home.agentOpenFailed');
    } finally {
      setOpening(false);
    }
  }
  async function copyPrompt() {
    try {
      const connection = await window.studio.getMcpConnection();
      await navigator.clipboard.writeText(agentConnectionPrompt(t, connection, projectId));
      setCopy('copied');
    } catch { setCopy('failed'); }
  }
  function agentBadge(agent: AgentConnection) {
    const opensDraft = !!selectDraft && agent.state === 'connected';
    const status = statusLabel(agent);
    const label = opensDraft ? t('agent.composeConnected', { status }) : status;
    function select() {
      if (opensDraft && selectDraft) {
        setDetails(null);
        setOverflow(false);
        selectDraft(agent.name);
        return;
      }
      selectDraft?.();
      if (!selectDraft && agent.state === 'disconnected' && agent.name !== 'WorkBuddy') void reconnect(agent.name);
      else show(agent.name);
    }
    const Icon = selectDraft ? MessagesSquare : Plug;
    return <ViewportTooltip key={agent.name} side="bottom" delayMs={0} label={label}>
      <Button size="sm" variant={selectDraft ? 'outline' : 'ghost'} className={badgeClass}
        aria-label={label}
        aria-controls={opensDraft ? draftId : undefined}
        aria-expanded={opensDraft ? false : details === agent.name} onClick={select}>
        <span aria-hidden="true" className={iconClass}><Icon className="size-3.5" /></span>
        <span className="max-w-16 truncate">{agent.name}</span>
        <span aria-hidden="true" className={'absolute right-0 bottom-0 size-2 rounded-full ring-1 ring-card ' + indicatorClass[agent.state]} />
      </Button>
    </ViewportTooltip>;
  }
  const visibleDetails = agents.filter(agent => agent.name === details);
  const showInstructions = visibleDetails.some(agent => agent.state === 'disconnected');
  const canOpenAgent = details === 'Codex' || details === 'Claude Code' || details === 'WorkBuddy';
  const emptyLabel = t(connections === null ? 'agent.statusUnavailable' : 'agent.noneConnected');
  const emptyBadge = <Button size="sm" variant={selectDraft ? 'outline' : 'ghost'} className={badgeClass}
    aria-label={connections === null ? emptyLabel : emptyLabel + ' · ' + t('home.connectAgent')}
    onClick={connections === null ? () => show('') : undefined}>
    <span aria-hidden="true" className={iconClass}><Plug className="size-3.5" /></span>
    <span className="max-w-32 truncate text-muted-foreground">{emptyLabel}</span>
  </Button>;
  const visible = agents.slice(0, 2);
  const draftIndex = visible.findIndex(agent => agent.name === draftAgent?.name);
  const before = draftAgent && draftIndex < 0 ? [] : visible.slice(0, draftIndex < 0 ? visible.length : draftIndex);
  const after = !draftAgent ? [] : draftIndex < 0 ? visible : visible.slice(draftIndex + 1);
  const more = agents.slice(2).filter(agent => agent.name !== draftAgent?.name);
  return <div ref={bar} className="relative flex h-8 min-w-0 items-center gap-2">
    {before.map(agentBadge)}
    {draft}
    {after.map(agentBadge)}
    {!agents.length && <AgentConnectionDialog trigger={emptyBadge} projectId={projectId} />}
    {more.length > 0 && <Popover open={overflow} onOpenChange={setOverflow}>
      <ViewportTooltip label={t('agent.more')} side="bottom" delayMs={0}>
        <PopoverTrigger render={<Button size="icon-xs" variant="secondary" className="rounded-full" />}
          aria-label={t('agent.more')}><Ellipsis /></PopoverTrigger>
      </ViewportTooltip>
      <PopoverContent align="start" className="max-h-[min(24rem,60vh)] w-auto items-start gap-2 overflow-y-auto rounded-xl p-3">
        {more.map(agentBadge)}
      </PopoverContent>
    </Popover>}
    <Popover open={details !== null} onOpenChange={open => { if (!open) setDetails(null); }}>
      <PopoverContent anchor={bar} align="start" className="w-auto max-w-[min(24rem,90vw)] gap-2 rounded-xl p-3 text-sm">
        {connections === null && <p role="status">{t('agent.statusUnavailable')}</p>}
        {visibleDetails.map(agent => <p key={agent.name} role="status" className="wrap-anywhere">
          {statusLabel(agent)}
        </p>)}
        {!selectDraft && visibleDetails.some(agent => agent.state === 'connected') &&
          <AgentConnectionDialog trigger={<Button size="sm" variant="outline"><Plug/>{t('home.connectAgent')}</Button>} />}
        {failed && <p role="alert" className="whitespace-pre-line wrap-anywhere">
          {typeof failed === 'string' ? t(failed, { agent: details ?? '', file: details === 'WorkBuddy' ? 'mcp.json' : '.claude.json' }) : codexLaunchMessage(failed, t)}
        </p>}
        {conflict !== undefined && <><p>{t('home.codexConflict', { location: conflict })}</p>
          <Button disabled={opening} onClick={() => void reconnect('Codex', true)}>{t('home.codexSwitch')}</Button></>}
        {showInstructions && <>
          <p>{projectConnectionText(t, 'agent.projectConnectionHint')}</p>
          <Button size="sm" onClick={() => void copyPrompt()}>{t('home.copyPrompt')}</Button>
          {copy === 'copied' && <p role="status">{t('home.promptCopied')}</p>}
          {copy === 'failed' && <p role="alert">{projectConnectionText(t, 'agent.copyConnectionFailed')}</p>}
        </>}
        {showInstructions && canOpenAgent && conflict === undefined &&
          <Button size="sm" variant="outline" disabled={opening} onClick={() => {
            if (details === 'WorkBuddy') setConfirmWorkBuddy(true);
            else void reconnect(details);
          }}>{t('home.openNamedAgent', { agent: details })}</Button>}
      </PopoverContent>
    </Popover>
    <WorkBuddyLaunchDialog open={confirmWorkBuddy} onOpenChange={setConfirmWorkBuddy}
      onConfirm={() => void reconnect('WorkBuddy')} />
  </div>;
}
