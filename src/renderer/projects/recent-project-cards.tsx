import { ProjectTypeLabel } from './project-type-label';
import { useLanguage } from '../i18n/language';
import { lazy, Suspense, memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ProjectSummary } from '../../shared/project';
import { homeRecentProjects } from '../../shared/recent-projects';
import { ChevronRight, ImageIcon, Trash2Icon } from 'lucide-react';
import { Alert, AlertAction, AlertDescription } from '../components/ui/alert';
import { Spinner } from '../components/ui/spinner';
import { Button } from '../components/ui/button';
import { ProjectCover } from './project-cover';
import { projectDisplayName, projectUpdateLabel } from './project-display';
import { DeleteProjectDialog } from './delete-project-dialog';
import { InlineProjectName } from './inline-project-name';
import { CardSelectionMark } from '../workspace/workspace-batch-actions';
import { WorkspaceCardMenu } from '../workspace/workspace-card-menu';
import { useCardClock } from '../lib/use-card-clock';
import type { ProjectListProps } from './project-list';

const ProjectGallery = lazy(() => import('../gallery/project-gallery').then(module => ({ default: module.ProjectGallery })));

export function LazyGallery(props: { projectId: string; onClose(): void }) {
  return <Suspense fallback={null}><ProjectGallery {...props} /></Suspense>;
}

export type DeleteTarget = { projects: ProjectSummary[]; trigger: HTMLButtonElement };

function ProjectCoverStatus({ sceneStatus }: Pick<ProjectSummary, 'sceneStatus'>) {
  const { t } = useLanguage();
  if (!sceneStatus) return null;
  return <div className="pointer-events-none absolute top-2 left-2 z-1 flex max-w-[calc(100%-1rem)] flex-col items-start gap-1">
    {sceneStatus && <span className="rounded bg-card px-2 py-1 text-xs text-card-foreground">
      {t(sceneStatus === 'generating' ? 'projects.sceneGenerating' : 'projects.sceneGenerated')}
    </span>}
  </div>;
}

export const ProjectCard = memo(function ProjectCard({ project, name, updatedLabel, selected, onToggle, onOpen, onGallery, onRequestDelete }: {
  onGallery: (id: string) => void;
  updatedLabel: string;
  selected?: boolean;
  onToggle?: (id: string) => void;
  project: ProjectSummary; name: string; onOpen: ProjectListProps['onOpen']; onRequestDelete: (target: DeleteTarget) => void;
}) {
  const { t } = useLanguage();
  return <li data-selected={selected || undefined} className="relative min-w-0 rounded-2xl border bg-card p-2.5 transition-colors hover:border-ring data-selected:border-primary data-selected:ring-1 data-selected:ring-primary">
    <button type="button" className="absolute z-0 inset-0 cursor-pointer rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-pressed={selected} aria-label={t(selected === undefined ? 'projects.openNamed' : 'projects.selectNamed', { name })}
      onClick={() => selected === undefined ? onOpen(project) : onToggle?.(project.projectId)} />
    <div className="pointer-events-none relative">
      <ProjectCover projectId={project.projectId} />
      <ProjectCoverStatus sceneStatus={project.sceneStatus} />
    </div>
    {selected !== undefined && <CardSelectionMark selected={selected} />}
    <div className="workspace-card-info mt-2 px-1">
      {selected === undefined ? <InlineProjectName project={project} placement="card" />
        : <span title={name} className="line-clamp-2 text-sm font-bold wrap-break-word">{name}</span>}
      <p className="pointer-events-none text-xs text-muted-foreground">{t('projects.partCount', { count: project.objectCount })}<span aria-hidden="true"> · </span><ProjectTypeLabel project={project} /></p>
      <time className="pointer-events-none text-xs tabular-nums text-muted-foreground" dateTime={new Date(project.updatedAt).toISOString()}>{updatedLabel}</time>
      {selected === undefined && <WorkspaceCardMenu name={name} actions={[
        { label: t('render.gallery'), icon: ImageIcon, onSelect: () => onGallery(project.projectId) },
        { label: t('assets.delete'), icon: Trash2Icon, destructive: true,
          onSelect: trigger => onRequestDelete({ projects: [project], trigger }) }
      ]} />}
    </div>
  </li>;
});

export function RecentProjectCards({ status, onRetry, recent, onOpen, onDelete, onAll }: {
  status: 'loading' | 'failed' | 'ready';
  onRetry(): void;
  recent: ProjectSummary[];
  onOpen: ProjectListProps['onOpen'];
  onDelete: ProjectListProps['onDelete'];
  onAll(): void;
}) {
  const { t, language } = useLanguage();
  const [gallery, setGallery] = useState('');
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  const grid = useRef<HTMLUListElement>(null);
  const [columns, setColumns] = useState(3);
  useLayoutEffect(() => {
    const element = grid.current!;
    function measure() {
      // The shared auto-fill grid includes empty columns, even with fewer projects.
      setColumns(getComputedStyle(element).gridTemplateColumns.split(' ').length);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const items = useMemo(() => homeRecentProjects(recent, columns), [recent, columns]);
  const timestamps = useMemo(() => items.map(project => project.updatedAt), [items]);
  const now = useCardClock(timestamps);
  return <section className="grid gap-4">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="font-heading text-lg font-semibold">{t('navigation.recentProjects')}</h2>
      <Button variant="link" size="sm" onClick={onAll}>{t('start.all')}<ChevronRight /></Button>
    </div>
    {status === 'failed' ? <Alert variant="destructive">
      <AlertDescription>{t('projects.loadFailed')}</AlertDescription>
      <AlertAction><Button variant="outline" size="xs" onClick={onRetry}>{t('common.retry')}</Button></AlertAction>
    </Alert> : status === 'loading' ? <p role="status" className="flex items-center gap-2 text-muted-foreground">
      <Spinner aria-hidden="true" />{t('projects.loading')}
    </p> : !items.length && <p className="text-muted-foreground">{t('projects.empty')}</p>}
    <ul ref={grid} className="workspace-card-grid">
      {items.map(project => <ProjectCard key={project.projectId} project={project}
        name={projectDisplayName(project, t)} updatedLabel={projectUpdateLabel(project.updatedAt, now, language, t)}
        onOpen={onOpen} onGallery={setGallery} onRequestDelete={setTarget} />)}
    </ul>
    {gallery && <LazyGallery projectId={gallery} onClose={() => setGallery('')} />}
    {target && <DeleteProjectDialog projects={target.projects} trigger={target.trigger}
      onClose={() => setTarget(null)} onDelete={onDelete} />}
  </section>;
}
