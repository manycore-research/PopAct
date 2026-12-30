import { maxProjectNameLength, projectNameLabel, type StudioProject } from '../../shared/project';
import { InlineEditableName } from '../components/inline-editable-name';
import { useLanguage } from '../i18n/language';
import { projectDisplayName } from './project-display';

export function InlineProjectName({ project, disabled, placement }: {
  project: Pick<StudioProject, 'projectId' | 'name'>;
  disabled?: boolean;
  placement: 'header' | 'card';
}) {
  const { t } = useLanguage();
  const name = projectDisplayName(project, t);
  const card = placement === 'card';
  return <InlineEditableName name={card ? name : projectNameLabel(name)} title={name} initialName={project.name} disabled={disabled} placement={placement} wrap={card}
    maxLength={maxProjectNameLength} renameLabel={t('projects.renameNamed', { name })}
    inputLabel={t('projects.name')} errorLabel={t('projects.renameFailed')}
    saveName={value => window.studio.renameProject(project.projectId, value)} />;
}
