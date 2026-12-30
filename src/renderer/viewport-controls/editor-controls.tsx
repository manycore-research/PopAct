import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { boxZoomView, resetEditorView, type ViewRect, type ViewportSize } from '../../shared/editor-framing';
import type { Vector3 } from '../../shared/project';
import { maxStudioLights } from '../../shared/studio-light';
import { maxEditorCameras } from '../../shared/cinematography';
import { useLanguage } from '../i18n/language';
import type { CameraPort } from '../preview/shot-preview';
import { ViewportTooltip } from './viewport-tooltip';
import { Button } from '../components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover';
import { Select } from '../components/ui/select';
import { bindBoxSelection } from './box-selection';
import { cameraHeightLockKey } from './keyboard-navigation';
import { readPreference, savePreference } from '../lib/preferences';
import { Compass, LockKeyhole, LockKeyholeOpen, PackagePlusIcon } from 'lucide-react';
import { OrientationGizmo } from './orientation-gizmo';
import './editor-controls.css';

function BoxSelection({ finish }: { finish(rect?: ViewRect, size?: ViewportSize): void }) {
  const surface = useRef<HTMLDivElement>(null);
  const selection = useRef<HTMLDivElement>(null);
  const callback = useRef(finish);
  useLayoutEffect(() => { callback.current = finish; });
  useLayoutEffect(() => {
    const element = surface.current!;
    element.focus({ preventScroll: true });
    return bindBoxSelection(element, {
      draw(rect) {
        Object.assign(selection.current!.style, { display: 'block', left: rect.left + 'px', top: rect.top + 'px',
          width: rect.width + 'px', height: rect.height + 'px' });
      },
      finish: rect => callback.current(rect, { width: element.clientWidth, height: element.clientHeight })
    });
  }, []);
  return <div ref={surface} className="editor-box-selection" tabIndex={-1}><div ref={selection} /></div>;
}

function ViewButton({ label, children, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return <ViewportTooltip label={label} closeOnClick={false}>
    <Button {...props} type="button" variant="ghost" size="icon-sm" className="view-tool-button" aria-label={label}>{children}</Button>
  </ViewportTooltip>;
}

function GuideIcon({ visible }: { visible: boolean }) {
  return <svg className="size-5" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4h6v5H3zM9 5l4-2v7L9 8" /><path d="m13 10 4 7" strokeDasharray="2 2" />
    <path d="m12 16 9 5m-9 0 9-5" />{!visible && <path d="m3 3 18 18" strokeWidth="2" />}
  </svg>;
}

type ImportModelAction = 'localModel' | 'libraryModel';

export function EditorControls({ port, disabled, points, names, toggleNames, guides, toggleGuides,
  addCamera, cameraLimitReached, addLight, lightLimitReached, addingDisabled, importModel, importBusy, placing, onPlacementClick }: {
  port: CameraPort; disabled: boolean; points(): Vector3[]; names: boolean; toggleNames(): void;
  guides: boolean; toggleGuides(): void;
  placing: boolean; onPlacementClick?(): void;
  addCamera(): void; cameraLimitReached: boolean; addLight?(): void; lightLimitReached: boolean; addingDisabled: boolean;
  importModel(action: ImportModelAction): void; importBusy: boolean;
}) {
  const { t } = useLanguage();
  const [heightLocked, setHeightLocked] = useState(() => readPreference(cameraHeightLockKey) === 'true');
  const [box, setBox] = useState(false);
  const toolbar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { setBox(false); }, [disabled, port]);
  const namesLabel = t(names ? 'viewport.hideModelNames' : 'viewport.showModelNames');
  const guidesLabel = t(guides ? 'viewport.hideCameraGuides' : 'viewport.showCameraGuides');
  const orientationLabel = t('viewport.orientation');

  return <>
    {box && !disabled && <BoxSelection finish={(rect, size) => {
      setBox(false);
      if (!rect || !size) return;
      const next = boxZoomView(port.read(), rect, size, points());
      if (next) port.apply(next);
    }} />}
    <div className="editor-view-controls" ref={toolbar}>
      <div className="editor-view-actions">
        <div className="editor-view-toolbar rounded-full border border-border bg-card text-card-foreground shadow-sm" role="group">
          <ViewportTooltip label={cameraLimitReached ? t('camera.limitReached', { count: maxEditorCameras }) : t('camera.add')}>
            <Button type="button" variant="ghost" size="icon-sm" className="view-tool-button disabled:pointer-events-auto" aria-label={t('camera.add')}
              disabled={disabled || box || addingDisabled || cameraLimitReached} onClick={addCamera}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8.4 2H4a2.6 2.6 0 0 0-2.6 2.6v6.8A2.6 2.6 0 0 0 4 14h8a2.6 2.6 0 0 0 2.6-2.6V7.6M12.5 1v4.4m-2.2-2.2h4.4" />
                <circle cx="8" cy="8" r="2.6" />
              </svg>
            </Button>
          </ViewportTooltip>
          {addLight && <ViewportTooltip label={lightLimitReached ? t('light.limitReached', { count: maxStudioLights }) : t('light.add')}>
            <Button type="button" variant="ghost" size="icon-sm" className="view-tool-button disabled:pointer-events-auto" aria-label={t('light.add')}
              disabled={disabled || box || addingDisabled || lightLimitReached} onClick={addLight}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
                strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8.2 2.3a4.5 4.5 0 0 0-5.1 7.1c.9 1 1.3 1.7 1.4 2.6h4c.1-.9.5-1.6 1.4-2.6a4.5 4.5 0 0 0 1-2.1M5.2 14.5h2.6" />
                <path d="M12.5 1v4.4m-2.2-2.2h4.4" />
              </svg>
            </Button>
          </ViewportTooltip>}
          <Select<ImportModelAction> label={t('projects.importModel')} value={null} side="top" showTooltip
            disabled={disabled || box || placing || addingDisabled || importBusy} onChange={importModel}
            items={[
              { value: 'localModel', label: t('projects.localModel') },
              { value: 'libraryModel', label: t('projects.libraryModel') }
            ]}
            trigger={
              <Button type="button" size="icon-sm" variant="ghost" className="view-tool-button disabled:pointer-events-auto">
                <PackagePlusIcon aria-hidden="true" />
              </Button>
            } />
        </div>
        {onPlacementClick && <Button type="button" variant="ghost" size="sm" className="editor-create-button" disabled={disabled || box} onClick={onPlacementClick}>
          {t(placing ? 'camera.finishPlacement' : 'camera.placeStations')}
        </Button>}
        <div className="editor-view-toolbar ml-auto rounded-full border border-border bg-card text-card-foreground shadow-sm" role="toolbar" aria-label={t('viewport.controls')}>
          <ViewButton disabled={disabled} label={t('viewport.boxZoom')}
            data-box-zoom-toggle aria-pressed={box} onClick={() => setBox(!box)}>
            <i className="view-box-zoom-icon" aria-hidden="true" />
          </ViewButton>
          <ViewButton disabled={disabled} label={t('viewport.reset')} onClick={() => {
            setBox(false);
            const editor = toolbar.current!.parentElement!;
            const next = resetEditorView(port.read(), points(), { width: editor.clientWidth, height: editor.clientHeight });
            if (next) port.apply(next);
          }}><i className="view-reset-icon" aria-hidden="true" /></ViewButton>
          <ViewButton disabled={disabled || box} label={t('viewport.lockCameraHeight')} aria-pressed={heightLocked}
            onClick={() => { if (savePreference(cameraHeightLockKey, String(!heightLocked))) setHeightLocked(!heightLocked); }}>
            {heightLocked ? <LockKeyhole/> : <LockKeyholeOpen/>}
          </ViewButton>
          <span className="view-controls-divider" aria-hidden="true" />
          <ViewButton disabled={disabled || box} label={namesLabel} aria-pressed={names}
            onClick={toggleNames}><i className="view-names-icon" aria-hidden="true" /></ViewButton>
          <ViewButton disabled={disabled || box} label={guidesLabel} aria-pressed={guides}
            onClick={toggleGuides}><GuideIcon visible={guides} /></ViewButton>
          <Popover>
            <PopoverTrigger openOnHover delay={120} closeDelay={200} disabled={disabled || box}
              data-editor-orientation aria-label={orientationLabel}
              render={<Button type="button" variant="ghost" size="icon-sm" className="view-tool-button" />}>
              <Compass aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent side="top" align="end" sideOffset={8}
              data-editor-orientation aria-label={orientationLabel}
              initialFocus={interaction => interaction === 'keyboard'}
              keepMounted
              className="w-auto gap-0 rounded-full bg-transparent p-0 shadow-none ring-0 dark:ring-0">
              <OrientationGizmo port={port} disabled={disabled || box} />
            </PopoverContent>
          </Popover>
        </div>
      </div>
    </div>
  </>;
}
