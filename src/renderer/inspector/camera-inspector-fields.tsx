import { useState } from 'react';
import type { Message } from '../i18n/locale';
import { InspectorDisabledHint } from './inspector-disabled-hint';
import { cn } from '../lib/utils';

export function NumberField({
  label,
  value,
  min,
  max,
  precision,
  compact = false,
  mixed = false,
  axis,
  prefix,
  unit,
  className,
  disabled,
  disabledReason,
  preview,
  change
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  precision: number;
  compact?: boolean;
  mixed?: boolean;
  axis?: string;
  prefix?: string;
  unit?: string;
  className?: string;
  disabled: boolean;
  disabledReason?: Message;
  preview?(value?: number): void;
  change(value: number): void;
}) {
  const rounded = value.toFixed(precision);
  const formatted = mixed ? '' : compact ? String(Number(rounded)) : rounded;
  return (
    <InspectorDisabledHint disabled={disabled} reason={disabledReason} hint={axis}><label
      className={cn('camera-value', className)} data-axis={axis}>
      {prefix && <span>{prefix}</span>}
      <input
        type="number"
        key={formatted}
        aria-label={label}
        defaultValue={formatted}
        placeholder={mixed ? '—' : undefined}
        disabled={disabled}
        step={10 ** -precision}
        min={min}
        max={max}
        onChange={e => {
          const next = e.currentTarget.valueAsNumber;
          if (Number.isFinite(next) && !e.currentTarget.validity.rangeOverflow && !e.currentTarget.validity.rangeUnderflow) preview?.(next);
          else preview?.();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            e.currentTarget.value = formatted;
            e.currentTarget.blur();
          }
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const n = e.currentTarget.valueAsNumber;
          e.currentTarget.value = formatted;
          preview?.();
          if (!disabled && Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max) && (mixed || n !== Number(formatted))) change(n);
        }}
      />
      {unit && <span>{unit}</span>}
    </label></InspectorDisabledHint>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  unit,
  marks,
  disabled,
  disabledReason,
  change,
  preview
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  marks?: Record<number, string>;
  disabled: boolean;
  disabledReason?: Message;
  change(n: number): void;
  preview(n?: number): void;
}) {
  const [draft, setDraft] = useState<number>();
  function commit() {
    if (draft === undefined) return;
    preview();
    if (!disabled && draft !== value) change(draft);
    setDraft(undefined);
  }
  return (
    <div className="camera-slider">
      <InspectorDisabledHint disabled={disabled} reason={disabledReason}><div>
        <input
          type="range"
          aria-label={label}
          value={draft ?? value}
          min={min}
          max={max}
          step=".1"
          disabled={disabled}
          onChange={(e) => {
            const n = e.target.valueAsNumber;
            setDraft(n);
            preview(n);
          }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerUp={commit}
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              preview();
              setDraft(undefined);
            }
          }}
          onKeyUp={e => { if (e.key !== 'Escape') commit(); }}
          onBlur={commit}
          onPointerCancel={() => {
            preview();
            setDraft(undefined);
          }}
        />
        {marks && (
          <div className="camera-lens-marks" aria-hidden="true">
            {Object.entries(marks).map(([at, label]) => (
              <span key={at} style={{ left: ((Number(at) - min) / (max - min)) * 100 + '%' }}>{label}</span>
            ))}
          </div>
        )}
      </div></InspectorDisabledHint>
      <NumberField
        label={label}
        value={draft ?? value}
        min={min}
        max={max}
        precision={1}
        unit={unit}
        disabled={disabled}
        disabledReason={disabledReason}
        change={change}
      />
    </div>
  );
}

export function ClipTimingField({ label, unit, value, presets, min, max, precision, disabled, disabledReason, change, preview, mixed = false }: {
  label: string;
  unit: string;
  value: number;
  presets: readonly number[];
  mixed?: boolean;
  preview?(n?: number): void;
  min: number;
  max: number;
  precision: number;
  disabled: boolean;
  disabledReason?: Message;
  change(value: number): void;
}) {
  return <div className="camera-field" role="group" aria-label={label}>
    <span>{label}</span>
    <div className="camera-timing-presets">
      {presets.map(preset => {
        const outOfRange = preset < min || preset > max;
        const blocked = disabled || outOfRange;
        return <InspectorDisabledHint key={preset} disabled={blocked}
          reason={disabled ? disabledReason : 'inspector.presetOutOfRange'}>
          <span className="min-w-0">
            <button className="w-full disabled:pointer-events-none" type="button"
              aria-pressed={!mixed && Math.abs(value - preset) < .0005} disabled={blocked}
              onClick={() => { if (mixed || value !== preset) change(preset); }}>
              {preset}
            </button>
          </span>
        </InspectorDisabledHint>;
      })}
      <NumberField label={label} unit={unit} value={value} min={min} max={max}
        precision={precision} mixed={mixed} preview={preview} compact disabled={disabled} disabledReason={disabledReason} change={change} />
    </div>
  </div>;
}
