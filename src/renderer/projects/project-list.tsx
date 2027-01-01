import { useLanguage } from '../i18n/language';
import { useDeferredValue, useMemo, useState } from 'react';
import type { ProjectSummary } from '../../shared/project';
import { FileInputIcon, PlusIcon } from 'lucide-react';
import { Alert, AlertAction, AlertDescription } from '../components/ui/alert';
import { SidebarInset } from '../components/ui/sidebar';
import { Spinner } from '../components/ui/spinner';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/select';
import { projectDisplayName, projectUpdateLabel } from './project-display';
import { CreateProjectDialog } from './create-project-dialog';
import { DeleteProjectDialog } from './delete-project-dialog';
import { useCardSelection, WorkspaceBatchActions } from '../workspace/workspace-batch-actions';
import { WorkspacePageHeader } from '../workspace/workspace-page-header';
import { WorkspaceSearch } from '../workspace/workspace-search';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { useCardClock } from '../lib/use-card-clock';
import { ProjectCard, LazyGallery, type DeleteTarget } from './recent-project-cards';

export type ProjectSort = 'default' | 'name';

export interface ProjectListProps {
  draftTabKey?: string;
  projects: ProjectSummary[];
  unavailableFiles: string[];
  sort: ProjectSort;
  onSortChange: (sort: ProjectSort) => void;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onOpen: (project: ProjectSummary) => void;
  onDelete: (id: string) => Promise<void>;
}

export function ProjectList({ projects, unavailableFiles, sort, onSortChange, loading, failed, onRetry, onOpen, onDelete, draftTabKey }: ProjectListProps) {
  const { t, language } = useLanguage();
  const [galleryProject, setGalleryProject] = useState('');
  const [query, setQuery] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);
  const [importState, setImportState] = useState<'idle' | 'importing' | 'failed'>('idle');
  const timestamps = useMemo(() => projects.map(project => project.updatedAt), [projects]);
  const now = useCardClock(timestamps);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const selection = useCardSelection();
  const { selectedIds, setSelectedIds, toggleCard } = selection;
  const term = useDeferredValue(query.trim().toLocaleLowerCase(language));
  const catalog = useMemo(() => {
    const entries = projects.map(project => {
      const name = projectDisplayName(project, t);
      return { project, name, localized: name.toLocaleLowerCase(language), original: project.name.toLocaleLowerCase(language) };
    });
    if (sort === 'name') entries.sort((a, b) => a.name.localeCompare(b.name, language));
    else entries.sort((a, b) => b.project.updatedAt - a.project.updatedAt);
    return entries;
  }, [projects, language, sort, t]);
  const matches = useMemo(() => term
    ? catalog.filter(item => item.localized.includes(term) || item.original.includes(term))
    : catalog, [catalog, term]);
  const selectedProjects = selectedIds ? projects.filter(project => selectedIds.has(project.projectId)) : [];
  async function importFile() {
    setImportState('importing');
    try {
      await window.studio.importProjectFile(draftTabKey);
      setImportState('idle');
    } catch {
      setImportState('failed');
    }
  }

  const projectActions = !selectedIds && <div className="flex items-center gap-2">
    <ViewportTooltip label={t('projects.importFileHint')}>
      <Button variant="outline" className="@max-[52rem]:size-9 @max-[52rem]:p-0"
        aria-label={t('projects.importFile')} disabled={loading || failed || importState === 'importing'} onClick={importFile}>
        {importState === 'importing' ? <Spinner /> : <FileInputIcon />}
        <span className="hidden @min-[52rem]:inline">{t('projects.importFile')}</span>
      </Button>
    </ViewportTooltip>
    <CreateProjectDialog open={creatingProject} onOpenChange={setCreatingProject} draftTabKey={draftTabKey}
      trigger={<Button disabled={loading || failed}><PlusIcon aria-hidden="true" data-icon="inline-start" />{t('projects.new')}</Button>} />
  </div>;
  const listActions = <>
    <WorkspaceSearch label={t('projects.search')} value={query} onChange={setQuery} className="mr-auto w-[18.5rem] min-w-28" />
    <Select<ProjectSort> className="cursor-pointer border-transparent text-muted-foreground"
      label={t('projects.sort')} value={sort} onChange={onSortChange}
      items={[{ value: 'default', label: t('projects.recentFirst') }, { value: 'name', label: t('projects.name') }]} />
    <WorkspaceBatchActions variant="ghost" selection={selection}
      visibleIds={matches.map(({ project }) => project.projectId)}
      selectedCount={selectedProjects.length} countLabel={t('projects.selectedCount', { count: selectedProjects.length })}
      disabled={loading || failed} hasItems={!!projects.length}
      onDelete={trigger => setDeleteTarget({ projects: selectedProjects, trigger })} />
  </>;

  return <SidebarInset className="workspace-page workspace-list-page block">
    <WorkspacePageHeader
      title={loading || failed ? t('navigation.allProjects') : t('projects.titleWithCount', { count: projects.length })}
      description={t('projects.description')}
      actions={projectActions} listActions={listActions} />
    {importState === 'failed' && <Alert variant="destructive" className="mb-4">
      <AlertDescription>{t('projects.importFailed')}</AlertDescription>
    </Alert>}
    {loading ? <p role="status" className="flex items-center gap-2 text-muted-foreground">
      <Spinner aria-hidden="true" />{t('projects.loading')}
    </p> : failed ? <Alert variant="destructive">
      <AlertDescription>{t('projects.loadFailed')}</AlertDescription>
      <AlertAction><Button variant="outline" size="xs" onClick={onRetry}>{t('common.retry')}</Button></AlertAction>
    </Alert> : null}
    {((!loading && !failed) || projects.length > 0) && <>
      {unavailableFiles.length > 0 && <Alert className="mb-4">
        <AlertDescription>
          {t('scene.unavailableProjectFiles')}
          <ul className="mt-1 list-disc ps-5 break-all">{unavailableFiles.map(path => <li key={path}>{path}</li>)}</ul>
        </AlertDescription>
      </Alert>}
      {matches.length ? <ul className="workspace-card-grid">
        {matches.map(({ project, name }) => <ProjectCard key={project.projectId} project={project} name={name}
          updatedLabel={projectUpdateLabel(project.updatedAt, now, language, t)}
          selected={selectedIds?.has(project.projectId)} onToggle={toggleCard}
          onOpen={onOpen} onGallery={setGalleryProject} onRequestDelete={setDeleteTarget} />)}
      </ul> : <p role="status">{projects.length === 0 ? t('projects.empty') : <>
        {t('projects.noMatches')} <Button variant="outline" size="sm" onClick={() => setQuery('')}>{t('projects.clearSearch')}</Button>
      </>}</p>}
    </>}
    {galleryProject && <LazyGallery projectId={galleryProject} onClose={() => setGalleryProject('')} />}
    {deleteTarget && <DeleteProjectDialog projects={deleteTarget.projects} trigger={deleteTarget.trigger}
      onClose={deleted => {
        setDeleteTarget(null);
        if (deleted) setSelectedIds(null);
      }} onDelete={onDelete} />}
  </SidebarInset>;
}
