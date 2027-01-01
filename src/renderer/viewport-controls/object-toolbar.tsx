import type { Softbox } from '../../shared/softbox-motion';
import { canScaleLight } from '../../shared/studio-light';
import { Menu } from '@base-ui/react/menu';
import { ArrowDownToLine, Check, ChevronDown, ChevronRight, CircleAlert, Combine, Crosshair, EyeOff, GripVertical, Library, LoaderCircle, Move3d, Scaling, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from 'react';
import { Button } from '../components/ui/button';
import type { CameraPort } from '../preview/shot-preview';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from './viewport-tooltip';

type Transform = 'simple' | 'scale' | 'combined';

const popupClass = 'min-w-40 rounded-2xl border border-border bg-popover p-1 text-popover-foreground shadow-lg outline-none';
const itemClass = 'flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm outline-none select-none data-highlighted:bg-muted data-popup-open:bg-muted [&_svg]:size-4 [&_svg]:shrink-0';

function SaveAssetButton({ save }: { save(): Promise<void> }) {
  const { t } = useLanguage();
  const [status, setStatus] = useState<'saving' | 'saved' | 'failed'>();
  async function saveAsset() {
    if (status === 'saving') return;
    setStatus('saving');
    try {
      await save();
      setStatus('saved');
    } catch {
      setStatus('failed');
    }
  }
  const feedback = {
    saving: { icon: LoaderCircle, message: 'assets.savingSelection' },
    saved: { icon: Check, message: 'assets.selectionSaved' },
    failed: { icon: CircleAlert, message: 'assets.catalogSaveFailed' }
  } as const;
  const Icon = status ? feedback[status].icon : Library;
  const message = status && t(feedback[status].message);
  const label = t('assets.saveSelection');
  return <>
    <ViewportTooltip label={message ? label + ' · ' + message : label} closeOnClick={false}>
      <Button type="button" size="icon-sm" variant="ghost" aria-label={label} disabled={status === 'saving'} onClick={saveAsset}>
        <Icon className={status === 'saving' ? 'animate-spin' : status === 'failed' ? 'text-destructive' : undefined}/>
      </Button>
    </ViewportTooltip>
    <span role="status" className="sr-only">{message}</span>
  </>;
}

export function ObjectToolbar({ preview, port, editor, count, transformId, boundName, light, asset, locked, visible, remove }: {
  preview?: boolean; port: CameraPort | null; editor: RefObject<HTMLDivElement | null>; count: number; transformId?: string; boundName?: string; light?: Softbox;
  asset?: { name: string; save(): Promise<void> };
  locked: boolean; visible: boolean; remove(): void;
}) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<Transform>('simple');
  const [equalRatio, setEqualRatio] = useState(true);
  const controls = port?.objectControls;
  const shortcut = (label: string, key: string) => t('viewport.toolShortcut', { label, key });
  useLayoutEffect(() => {
    controls?.configure(preview ? 'simple' : mode, locked, !!transformId && equalRatio, preview);
  }, [controls, mode, locked, transformId, equalRatio, preview]);
  useLayoutEffect(() => {
    const root = editor.current;
    if (preview || !root || !controls || !count || locked || !visible) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
          event.isComposing || port?.interacting?.() || !(event.target instanceof Element) || !root.contains(event.target) ||
          event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false]),[role=dialog],[role=menu],.editor-box-selection')) return;
      if (event.code === 'KeyR') {
        if (light && !canScaleLight(light)) return;
        if (count > 1) setMode('simple');
        else setMode(mode === 'combined' ? 'simple' : mode === 'simple' ? 'scale' : 'combined');
      } else if (event.code === 'KeyG' && count === 1 && !light) controls.ground();
      else return;
      event.preventDefault();
    };
    root.addEventListener('keydown', key);
    return () => root.removeEventListener('keydown', key);
  }, [editor, controls, count, locked, visible, mode, port, light, preview]);
  const transformMenu = !!transformId && count === 1;
  if (preview || !controls || !visible || locked || (!transformMenu && !asset)) return null;
  const ModeIcon = { combined: Combine, simple: Move3d, scale: Scaling }[mode];
  const transform = shortcut(t('viewport.transformMode'), 'R');
  const ground = shortcut(t('viewport.groundModel'), 'G');
  const actionLabel = t(boundName ? 'viewport.hideObject' : 'viewport.deleteCharacter');
  const menuName = boundName ?? (!transformMenu ? asset?.name : undefined);
  const RemoveIcon = boundName ? EyeOff : Trash2;
  const deletion = shortcut(actionLabel, window.studio.platform === 'darwin' ? '⌫' : 'Del');
  function scale(proportional: boolean) {
    setEqualRatio(proportional);
    setMode('scale');
  }
  return <ObjectToolbarFrame toolbarRef={controls.setToolbar} moveToolbar={controls.moveToolbar}
    label={menuName ? t('assets.moreActionsFor', { name: menuName }) : t('viewport.characterMenu')}>
    {transformMenu && <>
      <ViewportTooltip label={t('viewport.focusModel')}>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t('viewport.focusModel')} onClick={controls.focus}><Crosshair/></Button>
      </ViewportTooltip>
      <Menu.Root modal={false}>
        <ViewportTooltip label={transform}>
          <Menu.Trigger render={<Button size="icon-sm" variant="ghost" className="relative"/>} aria-label={transform}>
            <ModeIcon/><ChevronDown className="absolute right-0.5 bottom-0.5 size-2.5"/>
          </Menu.Trigger>
        </ViewportTooltip>
        <Menu.Portal><Menu.Positioner sideOffset={6} className="z-50"><Menu.Popup className={popupClass}>
          <Menu.Item className={itemClass} onClick={() => setMode('simple')}><Move3d/>{t('viewport.simpleTransform')}{mode === 'simple' && <Check className="ml-auto"/>}</Menu.Item>
          <Menu.SubmenuRoot>
            <Menu.SubmenuTrigger className={itemClass}><Scaling/>{t('scene.scale')}{mode === 'scale' && <Check/>}<ChevronRight className="ml-auto"/></Menu.SubmenuTrigger>
            <Menu.Portal><Menu.Positioner sideOffset={4} className="z-50"><Menu.Popup className={popupClass}>
              <Menu.Item className={itemClass} onClick={() => scale(true)}>{t('viewport.equalScale')}{equalRatio && <Check className="ml-auto"/>}</Menu.Item>
              <Menu.Item className={itemClass} onClick={() => scale(false)}>{t('viewport.axisScale')}{!equalRatio && <Check className="ml-auto"/>}</Menu.Item>
            </Menu.Popup></Menu.Positioner></Menu.Portal>
          </Menu.SubmenuRoot>
          <Menu.Item className={itemClass} onClick={() => setMode('combined')}><Combine/>{t('viewport.combined')}{mode === 'combined' && <Check className="ml-auto"/>}</Menu.Item>
        </Menu.Popup></Menu.Positioner></Menu.Portal>
      </Menu.Root>
      <ViewportTooltip label={deletion}>
        <Button type="button" size="icon-sm" variant="ghost" className="hover:bg-destructive/10 hover:text-destructive"
          aria-label={actionLabel} onClick={remove}><RemoveIcon/></Button>
      </ViewportTooltip>
      <ViewportTooltip label={ground}>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t('viewport.groundModel')} onClick={controls.ground}><ArrowDownToLine/></Button>
      </ViewportTooltip>
    </>}
    {asset && <SaveAssetButton save={asset.save}/>}
  </ObjectToolbarFrame>;
}

export function ObjectToolbarFrame({ toolbarRef, moveToolbar, label, children }: {
  toolbarRef: Ref<HTMLDivElement>; moveToolbar(dx: number, dy: number): void; label: string; children: ReactNode;
}) {
  const { t } = useLanguage();
  const drag = useRef<{ id: number; x: number; y: number }>(undefined);
  return <div ref={toolbarRef} className="object-toolbar gap-1 rounded-full border border-border bg-card p-1 text-card-foreground shadow-sm"
    role="toolbar" aria-label={label}>
    <ViewportTooltip label={t('viewport.dragMenu')}>
      <span className="object-toolbar-grip grid place-items-center self-stretch rounded-full px-1 text-muted-foreground hover:bg-muted hover:text-foreground" onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        event.preventDefault();
      }} onPointerMove={event => {
        const last = drag.current;
        if (last?.id !== event.pointerId) return;
        moveToolbar(event.clientX - last.x, event.clientY - last.y);
        last.x = event.clientX; last.y = event.clientY;
      }} onLostPointerCapture={() => { drag.current = undefined; }}><GripVertical size={14}/></span>
    </ViewportTooltip>
    {children}
  </div>;
}
