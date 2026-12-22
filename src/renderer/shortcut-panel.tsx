import type { ReactNode } from 'react';
import { Button } from './components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './components/ui/dialog';
import { useLanguage } from './language';
import { ViewportTooltip } from './viewport-controls/viewport-tooltip';
import type { Message } from './i18n/locale';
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

export function ShortcutPanel() {
  const { t } = useLanguage();
  const mac = window.studio.platform === 'darwin';
  const mod = mac ? '⌘' : 'Ctrl';
  const deletion = mac ? 'Delete / ⌫' : 'Delete / Backspace';
  return <Dialog>
    <ViewportTooltip label={t('shortcuts.title')} delayMs={0}>
      <DialogTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t('shortcuts.title')} />}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M6.66732 5.33317H6.67398M8.00065 7.99984H8.00732M9.33398 5.33317H9.34065M10.6673 7.99984H10.674M12.0007 5.33317H12.0073M4.00065 5.33317H4.00732M4.66732 10.6665H11.334M5.33398 7.99984H5.34065M2.66732 2.6665H13.334C14.0704 2.6665 14.6673 3.26346 14.6673 3.99984V11.9998C14.6673 12.7362 14.0704 13.3332 13.334 13.3332H2.66732C1.93094 13.3332 1.33398 12.7362 1.33398 11.9998V3.99984C1.33398 3.26346 1.93094 2.6665 2.66732 2.6665Z"
            strokeWidth="1.33333" strokeLinecap="round" strokeLinejoin="round" stroke="#09090B" />
        </svg>
      </DialogTrigger>
    </ViewportTooltip>
    <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-2xl">
      <header className="flex min-h-16 shrink-0 items-center border-b py-4 pr-16 pl-5 sm:pl-7"><DialogTitle>{t('shortcuts.title')}</DialogTitle></header>
      <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-5 outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-ring sm:px-7 sm:py-6" tabIndex={0} role="region" aria-label={t('shortcuts.title')}>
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
            <ShortcutGroup heading="shortcuts.edit">
              <Shortcut label="viewport.transformMode" keys={['R']} />
              <Shortcut label="viewport.groundModel" keys={['G']} />
              <Shortcut label="viewport.replaceMaterial" keys={['C']} />
            </ShortcutGroup>
          </div>
          <div>
            <ShortcutGroup heading="shortcuts.other">
              <Shortcut label="history.undo" keys={[mod, 'Z']} />
              <Shortcut label="history.redo" keys={['Shift', mod, 'Z']} />
              <Shortcut label="shortcuts.delete" keys={[deletion]} />
            </ShortcutGroup>
            <ShortcutGroup heading="timeline.title">
              <Shortcut label="shortcuts.play" keys={['Space']} />
              <Shortcut label="shortcuts.zoomTimeline" hint="shortcuts.pinch" keys={[mod]}>
                <MouseKey gesture="wheel" />
              </Shortcut>
              <Shortcut label="shortcuts.snap" keys={[mac ? 'Option' : 'Alt']} />
              <Shortcut label="shortcuts.deleteClip" keys={[deletion]} />
            </ShortcutGroup>
            <ShortcutGroup heading="shortcuts.stations">
              <Shortcut label="shortcuts.insert" keys={['Insert']} />
              <Shortcut label="camera.finishPlacement" keys={['Enter']} />
              <Shortcut label="shortcuts.undoPoint" keys={[mod, 'Z']} />
              <Shortcut label="shortcuts.exitPlacement" keys={['Esc']} />
            </ShortcutGroup>
          </div>
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}
