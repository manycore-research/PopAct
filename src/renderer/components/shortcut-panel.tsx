import { PreviewCard } from '@base-ui/react/preview-card';
import { Keyboard } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './ui/button';
import { noteShortcuts } from '../preview/note-shortcuts';
import { useLanguage } from '../i18n/language';
import type { Message } from '../i18n/locale';
import './shortcut-panel.css';

function Shortcut({ label, keys, children, hint }: {
  label: Message; keys?: string[]; children?: ReactNode; hint?: Message;
}) {
  const { t } = useLanguage();
  return <div className="shortcut-row">
    <dt>{t(label)}</dt>
    <dd>{keys?.map(key => <kbd key={key}>{key}</kbd>)}{children}</dd>
    {hint && <dd className="shortcut-hint">{t(hint)}</dd>}
  </div>;
}

function MouseKey({ gesture }: { gesture: 'wheel' | 'orbit' | 'pan' | 'height' }) {
  const { t } = useLanguage();
  const label = t(({
    wheel: 'shortcuts.wheel', orbit: 'shortcuts.leftDrag', pan: 'shortcuts.panDrag', height: 'shortcuts.heightDrag'
  } as const)[gesture]);
  return <kbd title={label}>
    <span className="sr-only">{label}</span>
    <span aria-hidden="true" className={'shortcut-mouse ' + gesture}><i /></span>
    {gesture !== 'wheel' && <span aria-hidden="true">{gesture === 'height' ? '↕' : '↔↕'}</span>}
  </kbd>;
}

function ShortcutGroup({ heading, children }: { heading: Message; children: ReactNode }) {
  const { t } = useLanguage();
  return <section><h3 className="mb-2 text-sm font-semibold">{t(heading)}</h3><dl>{children}</dl></section>;
}

export function ShortcutPanel({ reviewing = false }: { reviewing?: boolean } = {}) {
  const { t } = useLanguage();
  const mac = window.studio.platform === 'darwin';
  const mod = mac ? '⌘' : 'Ctrl';
  const deletion = mac ? 'Delete / ⌫' : 'Delete / Backspace';
  return <PreviewCard.Root>
    <PreviewCard.Trigger delay={120} closeDelay={180}
      render={<Button type="button" variant="ghost" size="icon-sm" aria-label={t('shortcuts.title')} />}>
      <Keyboard aria-hidden="true"/>
    </PreviewCard.Trigger>
    <PreviewCard.Portal>
      <PreviewCard.Positioner side="bottom" sideOffset={6} collisionPadding={8} className="z-50">
        <PreviewCard.Popup className="w-[min(42rem,var(--available-width))] max-h-[var(--available-height)] overflow-y-auto overscroll-contain rounded-xl border bg-popover p-5 text-popover-foreground shadow-lg">
          <h2 className="mb-4 border-b pb-3 text-sm font-semibold">{t('shortcuts.title')}</h2>
          <div className="shortcut-columns">
            <div>
              <ShortcutGroup heading="shortcuts.view">
                <Shortcut label="shortcuts.forward" keys={['W']} />
                <Shortcut label="shortcuts.back" keys={['S']} />
                <Shortcut label="shortcuts.left" keys={['A']} />
                <Shortcut label="shortcuts.right" keys={['D']} />
                <Shortcut label="shortcuts.up" keys={['Q']} />
                <Shortcut label="shortcuts.down" keys={['E']} />
                <Shortcut label="shortcuts.fast" keys={['Shift']} />
                <Shortcut label="shortcuts.zoom"><MouseKey gesture="wheel" /></Shortcut>
                <Shortcut label="shortcuts.pan"><MouseKey gesture="pan" /></Shortcut>
                <Shortcut label="shortcuts.height"><MouseKey gesture="height" /></Shortcut>
                <Shortcut label="shortcuts.orbit"><MouseKey gesture="orbit" /></Shortcut>
              </ShortcutGroup>
              {!reviewing && <ShortcutGroup heading="shortcuts.edit">
                <Shortcut label="viewport.transformMode" keys={['R']} />
                <Shortcut label="viewport.groundModel" keys={['G']} />
                <Shortcut label="shortcuts.selectPart" keys={[mac ? 'Option' : 'Alt', t('shortcuts.click')]} />
              </ShortcutGroup>}
            </div>
            <div>
              <ShortcutGroup heading="shortcuts.other">
                <Shortcut label="history.undo" keys={[mod, 'Z']} />
                <Shortcut label="history.redo" keys={['Shift', mod, 'Z']} />
                {!reviewing && <Shortcut label="shortcuts.delete" keys={[deletion]} />}
              </ShortcutGroup>
              <ShortcutGroup heading="timeline.title">
                <Shortcut label="shortcuts.play" keys={['Space']} />
                <Shortcut label="shortcuts.zoomTimeline" hint="shortcuts.pinch" keys={[mod]}>
                  <MouseKey gesture="wheel" />
                </Shortcut>
                <Shortcut label="shortcuts.snap" keys={[mac ? 'Option' : 'Alt']} />
                {!reviewing && <Shortcut label="shortcuts.deleteClip" keys={[deletion]} />}
                {reviewing && <>
                  <Shortcut label="shortcuts.reviewFrame" keys={['←', '→']} />
                  <Shortcut label="shortcuts.reviewSecond" keys={['Shift', '←', '→']} />
                  <Shortcut label="shortcuts.reviewBounds" keys={['Home', 'End']} />
                </>}
              </ShortcutGroup>
              {reviewing && <ShortcutGroup heading="note.markTools">
                {(Object.keys(noteShortcuts) as (keyof typeof noteShortcuts)[]).map(kind =>
                  <Shortcut key={kind} label={`note.${kind}`} keys={[noteShortcuts[kind]]} />)}
              </ShortcutGroup>}
              {!reviewing && <ShortcutGroup heading="shortcuts.stations">
                <Shortcut label="camera.finishPlacement"><kbd>{t('shortcuts.keyEsc')}</kbd> / <kbd>{t('shortcuts.keyEnter')}</kbd></Shortcut>
                <Shortcut label="shortcuts.undoPoint" keys={[mod, 'Z']} />
              </ShortcutGroup>}
            </div>
          </div>
        </PreviewCard.Popup>
      </PreviewCard.Positioner>
    </PreviewCard.Portal>
  </PreviewCard.Root>;
}
