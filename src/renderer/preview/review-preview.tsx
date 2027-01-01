import { ArrowLeft, RotateCcw } from 'lucide-react';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import type { useShotNote } from './shot-note-editor';
import { aspectRatio, projectAspectPresets, type ProjectAspect } from '../../shared/shot-aspect';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { PreviewChevronIcon } from './preview-toolbar-icons';
import type { ShootingView } from '../../shared/camera-focus';
import type { CameraPort, PreviewTile } from './shot-preview';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/select';
import { useLanguage } from '../i18n/language';

export interface PreviewCamera {
  id: string;
  name: string;
  view: ShootingView;
  binding?: PreviewTile['binding'];
  colorSlot?: number;
  activeShot?: { id: string; name?: string; start: number; end: number };
  clipRange?: { start: number; end: number };
  aspect?: number; noFrame?:boolean; hasTrack?:boolean; hasClip?:boolean;
}

const aspectOptions = projectAspectPresets.map(value => ({ value, label: value }));

export function ProjectAspectControl({ projectAspect, locked, changeAspect }: {
  projectAspect: ProjectAspect; locked: boolean; changeAspect(value: ProjectAspect): void;
}) {
  const { t } = useLanguage();
  return <Select<ProjectAspect> label={t('preview.aspect')} value={projectAspect} disabled={locked}
        showTooltip header={t('preview.aspectValue')} items={aspectOptions} onChange={changeAspect}
        trigger={<Button type="button" variant="ghost" size="sm" className="preview-aspect-trigger">
          <span>{t('preview.aspectWithRatio', { ratio: projectAspect })}</span><PreviewChevronIcon/>
        </Button>}/>;
}

export function ReviewPreview({ note, reviewing, revision, sampleTime, current, port, projectAspect, framing }: {
  note: Pick<ReturnType<typeof useShotNote>, 'layer' | 'plane'>;
  reviewing: boolean;
  revision: number;
  sampleTime: number;
  current: PreviewCamera;
  port: CameraPort;
  projectAspect: ProjectAspect;
  framing?: ReactNode;
}) {
  const { t } = useLanguage();
  const { plane } = note;
  const main = useRef<HTMLCanvasElement>(null);
  const aspect = aspectRatio(projectAspect);
  useLayoutEffect(() => {
    if (framing) return;
    const canvas = main.current;
    port.preview(canvas && !current.noFrame ? [{ canvas, canvasPan: plane?.canvasPan, view: current.view, aspect, binding: current.binding, cameraId: current.id, cover: true }] : []);
    return () => port.preview([]);
  }, [port, current, framing, aspect, revision, sampleTime, plane?.canvasPan]);
  return framing ?? <div className="primary-preview preview-tile">
      <canvas ref={main} data-note-time={Math.round(sampleTime)} data-note-revision={revision} data-camera={current.id}
        aria-label={t('note.film')} hidden={current.noFrame}/>
      {current.noFrame && <div className="preview-no-frame">{t('timeline.noFrame')}</div>}
      {reviewing && note.layer}
      {reviewing && plane?.showControls && (plane.exploring ?
        <div className="exploration-top" data-split>
          <div className="exploration-back">
            <Button type="button" variant="ghost" size="sm" className="exploration-reset" onClick={plane.leave}>
              <ArrowLeft size={16}/>{t('preview.leaveExploration')}
            </Button>
            <ViewportTooltip label={t('preview.backToFilm')} side="bottom">
              <Button type="button" variant="ghost" size="sm" className="exploration-reset" aria-label={t('preview.backToFilm')}
                disabled={!plane.canvasPan} onClick={plane.reset}><RotateCcw size={16}/></Button>
            </ViewportTooltip>
          </div>
        </div> :
        <Button type="button" variant="ghost" size="sm" className="exploration-entry" onClick={plane.enter}>
          <span className="free-view-icon" aria-hidden="true"><i/><i/><i/></span>{t('preview.enterFreeView')}
        </Button>)}
  </div>;
}
