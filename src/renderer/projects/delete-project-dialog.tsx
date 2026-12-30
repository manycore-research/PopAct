import type { ProjectSummary } from '../../shared/project';
import { useLanguage } from '../i18n/language';
import { projectDisplayName } from './project-display';

import { WorkspaceDeleteDialog } from '../workspace/workspace-delete-dialog';

interface DeleteProjectDialogProps {
  projects: ProjectSummary[];
  trigger: HTMLButtonElement | null;
  onClose: (deleted: boolean) => void;
  onDelete: (id: string) => Promise<void>;
}

export function DeleteProjectDialog({ projects, trigger, onClose, onDelete }: DeleteProjectDialogProps) {
  const { t } = useLanguage();
  return <WorkspaceDeleteDialog items={projects.map(project => ({ id: project.projectId, name: projectDisplayName(project, t) }))}
    trigger={trigger} onClose={onClose} onDelete={onDelete} title={t('projects.delete')}
    confirmOne="projects.confirmDelete" confirmMany="projects.confirmDeleteSelected" errorLabel={t('projects.deleteFailed')} />;
}
