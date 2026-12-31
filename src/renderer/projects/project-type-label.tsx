import { Info } from 'lucide-react';
import type { ProjectSummary } from '../../shared/project';
import { Button } from '../components/ui/button';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export function ProjectTypeLabel({ project, hint }: {
  project: Pick<ProjectSummary, 'webRenderer' | 'webRenderers'>;
  hint?: boolean;
}) {
  const { t } = useLanguage();
  const name = project.webRenderers?.join(' · ') || project.webRenderer;
  const label = name ? t('projects.type.web', { name }) : t('projects.type.native');
  if (hint) {
    return <ViewportTooltip label={label}>
      <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" aria-label={label}>
        <Info aria-hidden="true" />
      </Button>
    </ViewportTooltip>;
  }
  return <span className="wrap-break-word text-[11px] font-normal text-muted-foreground"
    title={label}>
    {label}
  </span>;
}
