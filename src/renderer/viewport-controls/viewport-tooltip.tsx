import { Tooltip } from '@base-ui/react/tooltip';
import type { ReactElement, ReactNode } from 'react';

export function ViewportTooltip({ label, children, preview = false, closeOnClick = true, delayMs = 400, side = 'top', disabled = false, canOpen }: {
  label: ReactNode; children: ReactElement; closeOnClick?: boolean; delayMs?: number; side?: 'top' | 'bottom'; disabled?: boolean;
  canOpen?: () => boolean; preview?: boolean;
}) {
  const collisionBoundary = typeof document === 'undefined' ? undefined : document.getElementById('root') ?? undefined;
  return <Tooltip.Root disabled={disabled} onOpenChange={(open, details) => {
    if (open && canOpen && !canOpen()) details.cancel();
  }}>
    <Tooltip.Trigger render={children} delay={delayMs} closeDelay={150} closeOnClick={closeOnClick} />
    <Tooltip.Portal>
      <Tooltip.Positioner side={side} align="center" sideOffset={preview ? 8 : 4}
        collisionBoundary={collisionBoundary} collisionPadding={4} className="z-50">
        <Tooltip.Popup className={preview
          ? 'max-w-[min(260px,calc(100vw-16px))] rounded-xl border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg'
          : 'max-w-[min(300px,calc(100vw-8px))] rounded-md bg-foreground px-1.5 py-[3px] text-xs text-background shadow-md'}>
          {label}
        </Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
