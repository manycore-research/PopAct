import type { ProjectSummary } from '../../shared/project';
import { useLanguage } from '../i18n/language';

export function ProjectTypeLabel({ project }: { project: Pick<ProjectSummary, 'webRenderer' | 'webRenderers'> }) {
  const { t } = useLanguage();
  const name = project.webRenderers?.join(' · ') || project.webRenderer;
  const label = name ? t('projects.type.web', { name }) : t('projects.type.native');
  return <span className="wrap-break-word text-[11px] font-normal text-muted-foreground"
    title={label}>
    {label}
  </span>;
}
