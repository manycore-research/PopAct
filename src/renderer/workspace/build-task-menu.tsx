import { useEffect, useRef, useState } from 'react';
import { Bot, Check, ChevronDown, CircleAlert, CircleMinus, X } from 'lucide-react';
import { projectNameLabel } from '../../shared/project';
import type { SceneBuildTask } from '../../shared/scene-build';
import { useLanguage } from '../i18n/language';

const outcomeLabels = { completed: 'build.completed', failed: 'build.failed', cancelled: 'build.cancelled', interrupted: 'build.interrupted' } as const;
const stepLabels = { pending: 'build.pending', active: 'build.inProgress', done: 'build.completed' } as const;
type Translate = ReturnType<typeof useLanguage>['t'];

function taskStatus(task: SceneBuildTask, t: Translate) {
  if (task.outcome) return t(outcomeLabels[task.outcome]);
  const progress = task.progress;
  const steps = progress?.steps;
  const count = steps?.filter(step => step.status === 'done').length ?? 0;
  if (steps && count === steps.length) return t('build.finishing');
  const current = steps?.find(step => step.status === 'active')?.name ?? progress?.currentStep ?? t('build.building');
  return steps ? current + ' · ' + t('build.stepsCompleted', { done: count, total: steps.length }) : current;
}

function BuildTaskRow({ task, name, onProjectOpened }: { task: SceneBuildTask; name: string; onProjectOpened: () => void }) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const status = taskStatus(task, t);
  const steps = task.progress?.steps;
  async function openProject() {
    setOpenFailed(false);
    try {
      await window.studio.openProject(task.projectId, task.outcome === 'completed' ? task.id : undefined);
      onProjectOpened();
    } catch { setOpenFailed(true); }
  }
  const content = <><strong title={name} className="block truncate text-[13px] leading-5 font-medium">{name}</strong>
    <span className={task.outcome === 'completed' ? 'sr-only' : 'block break-words text-xs leading-5 text-muted-foreground'}>{status}</span></>;
  return <li className="rounded-lg hover:bg-muted/60 focus-within:bg-muted/60">
    <div className="flex items-center gap-0.5 pr-1">
      {task.outcome && task.outcome !== 'completed' ? <div className="min-w-0 grow px-2 py-2">{content}</div> :
        <button type="button" className="flex min-w-0 grow cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left"
          aria-label={t('projects.openNamed', { name }) + ' · ' + status} onClick={openProject}>
          {task.outcome === 'completed' && <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
            <Check size={14} strokeWidth={2.5} />
          </span>}
          <span className="min-w-0 grow">{content}</span>
        </button>}
      {!task.outcome && steps?.length ? <button type="button" aria-expanded={expanded}
        aria-label={t('build.stepsFor', { name })} onClick={() => setExpanded(value => !value)}
        className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
        <ChevronDown size={14} aria-hidden="true" className={expanded ? 'rotate-180' : undefined} />
      </button> : null}
      {task.outcome && <button type="button" className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        aria-label={t('build.dismiss')} title={t('build.dismiss')} onClick={() => void window.studio.dismissBuildResult(task.id)}><X size={13} /></button>}
    </div>
    {task.outcome && task.outcome !== 'completed' && <p className="px-2 text-xs text-muted-foreground">
      {[steps?.find(step => step.status === 'active')?.name ?? task.progress?.currentStep, task.reason].filter(Boolean).join(' · ')}
    </p>}
    {expanded && !task.outcome && steps && <ol className="px-2 pb-1">
      {steps.map(step => <li key={step.id} className="flex justify-between gap-3 py-1 text-xs">
        <span className="break-words">{step.name}</span><span className="shrink-0">{t(stepLabels[step.status])}</span>
      </li>)}
    </ol>}
    {openFailed && <p role="alert" className="px-2 text-xs text-destructive">{t('build.openProjectFailed')}</p>}
  </li>;
}

export function BuildTaskMenu({ currentProjectId }: { currentProjectId?: string }) {
  const [tasks, setTasks] = useState<SceneBuildTask[]>([]);
  useEffect(() => {
    let initial = true;
    const off = window.studio.onBuildTasks(latest => { initial = false; setTasks(latest); });
    void window.studio.listBuildTasks().then(latest => { if (initial) setTasks(latest); });
    return () => { initial = false; off(); };
  }, []);
  return <TaskList allTasks={tasks} currentProjectId={currentProjectId} />;
}

function TaskList({ allTasks, currentProjectId }: { allTasks: SceneBuildTask[]; currentProjectId?: string }) {
  const { t } = useLanguage();
  const [openedBy, setOpenedBy] = useState<'hover' | 'persistent' | null>(null);
  const expanded = openedBy !== null;
  const button = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const seenCompletions = useRef(new Set<string>());
  useEffect(() => {
    const completed = allTasks.filter(task => task.outcome === 'completed');
    if (completed.some(task => task.projectId !== currentProjectId && !seenCompletions.current.has(task.id))) {
      setOpenedBy('persistent');
    } else if (allTasks.every(task => task.projectId === currentProjectId)) {
      setOpenedBy(null);
    }
    seenCompletions.current = new Set(completed.map(task => task.id));
  }, [allTasks, currentProjectId]);

  useEffect(() => {
    if (!expanded) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpenedBy(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setOpenedBy(null);
      if (container.current?.contains(document.activeElement)) button.current?.focus();
    }
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [expanded]);

  const tasks = allTasks.filter(task => task.projectId !== currentProjectId);
  if (!tasks.length) return null;
  const groups = new Map<string, SceneBuildTask[]>();
  for (const task of tasks) {
    const group = groups.get(task.projectId);
    if (group) group.push(task);
    else groups.set(task.projectId, [task]);
  }
  const running = tasks.filter(task => !task.outcome).length;
  const error = tasks.some(task => task.outcome === 'failed' || task.outcome === 'interrupted');
  const showCheck = !error && !running && tasks.some(task => task.outcome === 'completed');
  const Icon = error ? CircleAlert : running || showCheck ? Bot : CircleMinus;
  return <div ref={container} className="pointer-events-none absolute bottom-full left-1/2 z-[51] mb-5 flex -translate-x-1/2 items-center"
    onPointerEnter={event => {
      if (event.pointerType === 'mouse') setOpenedBy(value => value ?? 'hover');
    }}
    onPointerLeave={event => {
      if (event.pointerType === 'mouse' && !event.currentTarget.contains(document.activeElement))
        setOpenedBy(value => value === 'hover' ? null : value);
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpenedBy(null); }}>
    <button type="button" ref={button} aria-expanded={expanded} aria-label={t('build.backgroundTasks')}
      className="pointer-events-auto relative grid size-8 shrink-0 place-items-center rounded-full border bg-muted text-foreground shadow-sm hover:bg-[color-mix(in_oklch,var(--muted),black_8%)]"
      onClick={() => setOpenedBy(value => value === 'persistent' ? null : 'persistent')}>
      <Icon aria-hidden="true" size={18} className={running && !error ? 'motion-safe:animate-pulse' : undefined} />
      {showCheck && <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 grid size-3.5 place-items-center rounded-full bg-green-600 text-white ring-1 ring-background">
        <Check size={10} strokeWidth={3} />
      </span>}
    </button>
    {expanded && <div className="pointer-events-auto absolute bottom-full left-0 w-[220px] pb-2">
      <section aria-label={t('build.backgroundTasks')} className="flex max-h-[60dvh] flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl">
        {running > 0 && <p className="px-3 pt-2 text-xs text-muted-foreground">
          {t('build.activeCount', { count: running })}<span aria-hidden="true" className="build-task-dots inline-block font-mono">...</span>
        </p>}
        <div className="min-h-0 overflow-y-auto p-1.5">
          {Array.from(groups, ([id, group]) => {
            const { projectName } = group[0];
            const rows = group.map(task => {
              const label = task.progress?.taskName?.trim();
              return { task, label: label === projectName.trim() ? undefined : label };
            });
            const showHeading = rows.length > 1 || Boolean(rows[0].label);
            return <section key={id}>
              {showHeading && <h3 title={projectName} className="truncate px-2 py-1 text-xs font-medium text-muted-foreground">{projectNameLabel(projectName)}</h3>}
              <ul>{rows.map(({ task, label }) => <BuildTaskRow key={task.id} task={task} onProjectOpened={() => setOpenedBy(null)}
                name={label || (showHeading ? t('build.numbered', { number: task.number }) : projectName)} />)}</ul>
            </section>;
          })}
        </div>
      </section>
    </div>}
  </div>;
}
