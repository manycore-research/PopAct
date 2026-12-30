import { XIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';
import { useLanguage } from '../../i18n/language';
import { ViewportTooltip } from '../../viewport-controls/viewport-tooltip';
import { Button } from './button';

interface ToastProps {
  children: ReactNode;
  onClose: () => void;
  className?: string;
  role?: 'status' | 'alert';
}

export function WindowToast(props: ToastProps) {
  const container = typeof document === 'undefined' ? null : document.getElementById('window-toasts');
  return container ? createPortal(<Toast {...props} />, container) : null;
}

export function Toast({ children, onClose, className, role = 'status' }: ToastProps) {
  const { t } = useLanguage();
  const closeLabel = t('common.close');
  return <div data-slot="toast" className={cn(
    'flex max-w-full items-center gap-2 rounded-lg bg-primary py-2 pr-2 pl-4 text-sm text-primary-foreground shadow-md',
    className
  )}>
    <span role={role} aria-atomic="true" className="min-w-0 flex-1 wrap-anywhere">{children}</span>
    <ViewportTooltip label={closeLabel}>
      <Button type="button" variant="ghost" size="icon-xs" aria-label={closeLabel}
        className="pointer-events-auto hover:bg-current/15 hover:text-current dark:hover:bg-current/15"
        onClick={onClose}><XIcon aria-hidden="true" /></Button>
    </ViewportTooltip>
  </div>;
}
