import { createContext, useContext, type ReactElement } from 'react';
import type { Message } from '../i18n/locale';
import { useLanguage } from '../i18n/language';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';

export const InspectorLockReason = createContext<Message | undefined>(undefined);

export function InspectorDisabledHint({ disabled, reason, hint, children }: {
  disabled?: boolean;
  reason?: Message;
  hint?: string;
  children: ReactElement;
}) {
  const { t } = useLanguage();
  const lock = useContext(InspectorLockReason);
  const disabledHint = disabled ? t(lock ?? reason ?? 'inspector.readOnly') : undefined;
  const label = [hint, disabledHint].filter(Boolean).join(' · ');
  if (!label) return children;
  return <ViewportTooltip label={label}>{children}</ViewportTooltip>;
}
