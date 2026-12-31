import { useLayoutEffect, useRef, useState } from 'react';
import { ViewportTooltip } from '../viewport-controls/viewport-tooltip';
import { Button } from './ui/button';
import { Input } from './ui/input';

export function InlineEditableName({ name, title = name, initialName = name, disabled, placement, maxLength, renameLabel, inputLabel, errorLabel, saveName, wrap = false }: {
  name: string;
  title?: string;
  initialName?: string;
  disabled?: boolean;
  placement: 'header' | 'card';
  maxLength: number;
  renameLabel: string;
  inputLabel: string;
  errorLabel: string;
  saveName(value: string): Promise<unknown>;
  wrap?: boolean;
}) {
  const [draft, setDraft] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const restoreFocus = useRef(false);
  const card = placement === 'card';
  const nameStyle = card ? 'border-x-0 text-sm font-bold' : 'font-heading font-semibold';
  const incomplete = () => {
    const text = label.current;
    return name !== title || !!text && text.scrollWidth > text.clientWidth;
  };

  useLayoutEffect(() => {
    if (draft === undefined && !saving && restoreFocus.current) {
      restoreFocus.current = false;
      if (document.activeElement === document.body) trigger.current?.focus();
    }
  }, [draft, saving]);

  async function save(value: string) {
    setDraft(undefined);
    const nextName = value.trim();
    if (!nextName || nextName === initialName) return;
    setSaving(true);
    try {
      await saveName(nextName);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const triggerButton = <Button
      ref={trigger}
      type="button"
      variant="ghost"
      size="sm"
      className={`pointer-events-auto max-w-full justify-start rounded-md ${nameStyle} ${card ? 'px-0' : 'px-1.5'} ${wrap ? 'h-auto w-full items-start py-0.5 whitespace-normal' : ''}`}
      aria-label={renameLabel}
      title={card ? title : undefined}
      disabled={disabled || saving}
      onClick={() => {
        setFailed(false);
        setDraft(initialName);
      }}
    >
      <span ref={label} className={wrap ? 'line-clamp-2 min-w-0 text-left wrap-break-word' : 'truncate'}>{name}</span>
    </Button>;

  return <span className="pointer-events-none relative z-1 block min-w-0">
    {draft === undefined ? (card ? triggerButton : <ViewportTooltip label={<span className="wrap-anywhere">{title}</span>} canOpen={incomplete}>
      {triggerButton}
    </ViewportTooltip>) : <Input
      autoFocus
      type="text"
      maxLength={maxLength}
      className={`pointer-events-auto h-8 w-56 max-w-full rounded-md ${nameStyle} ${card ? 'px-[8px]' : 'px-1.5'}`}
      aria-label={inputLabel}
      value={draft}
      onFocus={event => event.currentTarget.select()}
      onChange={event => setDraft(event.currentTarget.value)}
      onBlur={event => { void save(event.currentTarget.value); }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        event.stopPropagation();
        restoreFocus.current = true;
        if (event.key === 'Escape') setDraft(undefined);
        else event.currentTarget.blur();
      }}
    />}
    {failed && <span role="alert" className="absolute z-10 top-full left-0 w-max max-w-55 rounded-md border bg-card px-2 py-1 text-xs text-destructive shadow-sm">
      {errorLabel}
    </span>}
  </span>;
}
