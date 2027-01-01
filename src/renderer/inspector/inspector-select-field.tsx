import { useId, type ReactNode } from 'react';
import { Select } from '../components/ui/select';
import type { Message } from '../i18n/locale';
import { InspectorDisabledHint } from './inspector-disabled-hint';

interface InspectorSelectFieldProps<T extends string> {
  label: string;
  value: T;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  disabled?: boolean;
  disabledReason?: Message;
  layout?: 'stacked' | 'inline' | 'control';
  action?: ReactNode;
  onChange(value: T): void;
}

export function InspectorSelectField<T extends string>({
  label, value, options, disabled, disabledReason, onChange, layout = 'stacked', action
}: InspectorSelectFieldProps<T>) {
  const id = useId();
  const selected = options.find(option => option.value === value) ?? options[0];
  const select = <Select id={id} variant="field" className="h-7 rounded-[6px] pl-2 text-xs font-normal" label={label} value={selected?.value ?? value}
    items={options} disabled={disabled} onChange={onChange} />;
  const control = disabled ? <InspectorDisabledHint disabled reason={disabledReason}>
    <div className="min-w-0">{select}</div>
  </InspectorDisabledHint> : select;
  if (layout === 'control') return control;
  return <div className={layout === 'inline' ? 'camera-rule-row' : 'camera-field'}>
    <label htmlFor={id}>{label}</label>
    {action ? <div className="camera-trajectory-choice">{control}{action}</div> : control}
  </div>;
}
